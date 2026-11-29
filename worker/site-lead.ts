// Website lead relay for client sites whose edge Worker calls this app through a Cloudflare service binding.
// Service-binding requests never pass Cloudflare Access and carry no `request.cf`; public internet requests
// always have `request.cf` and are stopped by Access before they get here. Both checks are required.
//
// POST /internal/site-lead        JSON lead  → CRM contact + opportunity (+ note, tags, form log) → email to the business
// POST /internal/site-lead/photo  raw image  → R2 (site-leads/<client>/<id>.<ext>)               → { key }
// GET  /api/site-lead-photo?key=  team-only (Access identity required) photo viewer for CRM notes / emails
import { logFormSubmission } from "../lib/form-submission-log";
import { leadSourceLabel } from "../lib/lead-attribution";
import { logSystemEmail } from "../lib/email-log";
import { estimateFor, formSettingsFor, GENERIC_JOB, serviceFrom, serviceEstimate, answerEstimate } from "../lib/site-forms";

type Env = Cloudflare.Env & { DB?: D1Database; BUCKET?: R2Bucket; RESEND_API_KEY?: string; TASK_NOTIFICATION_FROM?: string };

type SiteConfig = { clientId: string; siteKeyId: string; name: string; brandColor: string; dark: string; logoUrl: string; phone: string; website: string; notify: string[] };
// One entry per client site that relays leads here. Pipeline/stage come from the site's lead_site_keys row.
const SITES: Record<string, SiteConfig> = {
  "pro-roofers": {
    clientId: "a93e6dbd-0d34-46ec-ba5a-6be474d15882",
    siteKeyId: "site-pro-roofers",
    name: "Pro Roofers Galway",
    brandColor: "#C22026",
    dark: "#1E2A47",
    logoUrl: "https://proroofersgalway.ie/images/logo.webp",
    phone: "089 953 2637",
    website: "https://proroofersgalway.ie",
    notify: ["proroofersgalway@gmail.com"],
  },
  "aldo-handyman": {
    clientId: "ed835385-b970-4488-86e7-4de67d5015cf",
    siteKeyId: "site-aldo-handyman",
    name: "Aldo Handyman",
    brandColor: "#f5821f",
    dark: "#13213f",
    logoUrl: "https://aldohandyman.ie/img/icon-192.png",
    phone: "083 885 8183",
    website: "https://aldohandyman.ie",
    notify: ["aldobraha7@gmail.com"],
  },
};

// Brand colours per client (header, accent bar, buttons), taken from each client's logo/site.
// Clients not listed use the branding saved on the client in the OS (Settings → Branding).
const BRANDS: Record<string, { brandColor: string; dark: string }> = {
  "10d2bfc5-b0e4-49af-9aac-ad5479f83883": { brandColor: "#f06a00", dark: "#011a33" }, // Heatwise
  "1560822c-81b3-4fa1-96e5-b1a87d341ea9": { brandColor: "#b9806a", dark: "#3b2a23" }, // Lea MUA
  "24e59da5-e0c9-4620-9424-db227dc5c4d0": { brandColor: "#9e917e", dark: "#2b2824" }, // Red Island
  "988256c4-aab8-4dda-92e8-ddcbeacddbcd": { brandColor: "#00839b", dark: "#16204a" }, // ProClean
  "3181dfde-1c89-4b86-b77f-9d7ae0d1f70d": { brandColor: "#7a3f7a", dark: "#2a0a2a" }, // M Project
  "13d946b6-1312-4668-9662-eeac976b7b65": { brandColor: "#3f3f46", dark: "#000000" }, // Apex Ink
  "991f03c6-0584-4b75-8c2d-f88ac6e86b51": { brandColor: "#262626", dark: "#000000" }, // The Black Poppy
  "6947e86d-c9da-44d4-8116-350242af9ac6": { brandColor: "#c03078", dark: "#120008" }, // Beauty Bible
  "77d225b6-88db-4966-b5c3-24a5076d6418": { brandColor: "#e89f00", dark: "#0b2a7a" }, // Renew Electrical
  "18f4d686-369b-4f1f-9d49-a5d7657bafc5": { brandColor: "#5f7a48", dark: "#183018" }, // BM Property Maintenance
  "15c4cc63-074b-4fa0-9094-1f646cedbdc3": { brandColor: "#1878d8", dark: "#0b1220" }, // F2B Media
};
const logoFor = (clientId: string) => `${APP_URL}/api/marketing-public/brand-logo?id=${encodeURIComponent(clientId)}`;

// Any other client site (and every future one) can relay with ?client=<client id> or ?site=<client slug>.
// Name, phone and colours come from the client's record; who gets the email comes from Operations → Forms
// (notify list), then the client's own email, then the agency inbox so a lead is never sent nowhere.
async function resolveSite(env: Env, url: URL): Promise<SiteConfig | null> {
  const key = url.searchParams.get("site") || "";
  if (SITES[key]) return SITES[key];
  const db = env.DB; if (!db) return null;
  const byId = url.searchParams.get("client") || "";
  let acct = /^[0-9a-f-]{36}$/.test(byId)
    ? await db.prepare("SELECT client_id, slug FROM client_accounts WHERE client_id=?1").bind(byId).first<{ client_id: string; slug: string }>()
    : key ? await db.prepare("SELECT client_id, slug FROM client_accounts WHERE slug=?1").bind(key).first<{ client_id: string; slug: string }>() : null;
  // Any sub-account (current or future) gets the branded lead email, even before it has a client login account.
  if (!acct && /^[0-9a-f-]{36}$/.test(byId)) acct = { client_id: byId, slug: byId.slice(0, 8) };
  if (!acct) return null;
  const known = Object.values(SITES).find((site) => site.clientId === acct.client_id);
  if (known) return known;
  const doc = await db.prepare("SELECT data FROM workspace_documents WHERE id='f2b-agency'").first<{ data: string }>();
  const clientId = acct.client_id;
  const client = ((doc ? JSON.parse(doc.data) : {}).clients || []).find((c: { id?: string }) => c.id === clientId) as { name?: string; email?: string; phone?: string; color?: string; website?: string; branding?: { primary?: string; accent?: string; secondary?: string } } | undefined;
  if (!client && acct.slug === clientId.slice(0, 8)) return null; // no such sub-account
  const hex = (v?: string) => (v && /^#[0-9a-f]{6}$/i.test(v) ? v : "");
  return {
    clientId: acct.client_id,
    siteKeyId: `site-${acct.slug}`,
    name: client?.name || acct.slug,
    brandColor: BRANDS[acct.client_id]?.brandColor || hex(client?.branding?.accent) || hex(client?.branding?.primary) || "#334155",
    dark: BRANDS[acct.client_id]?.dark || hex(client?.branding?.secondary) || "#0f172a",
    logoUrl: logoFor(acct.client_id),
    phone: client?.phone || "",
    website: client?.website || "",
    // Business email only (the agency is no longer CC'd on client leads). Operations → Forms notify list overrides this.
    notify: client?.email && /@/.test(client.email) ? [client.email] : [],
  };
}
const TEST_INBOX = "sean@f2bmedia.com";
export const DIRECT_LABEL = "Direct (typed in / app link)";
export const MARKETING_TAG = "Email marketing";
const isPdf = (key: string) => key.endsWith(".pdf");
const F2B_CLIENT_ID = "15c4cc63-074b-4fa0-9094-1f646cedbdc3";
const photoUrl = (key: string) => `${APP_URL}/api/marketing-public/lead-photo?key=${encodeURIComponent(key)}`;
const APP_URL = "https://f2b-media-agency-os.f2b-media.workers.dev";

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
const cut = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, "").trim().slice(0, n);
/** Pull the location out of the form answers ("Where is the house?", "Area", "Town"...) so it shows once, as Location. */
function splitLocation(answers: [string, string][], town: string): { location: string; extra: [string, string][] } {
  const i = answers.findIndex(([q]) => /where is|location|area|town|county|address|eircode|where are you/i.test(q));
  const location = town || (i >= 0 ? answers[i][1] : "");
  return { location, extra: answers.filter((_, k) => k !== i) };
}
const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

export function isInternalCall(request: Request) {
  return !(request as Request & { cf?: unknown }).cf && !request.headers.get("cf-access-jwt-assertion") && request.headers.get("x-f2b-relay") === "edge";
}

export async function handleSiteLeadRoutes(request: Request, env: Env, url: URL, identityEmail: string | undefined, internal: boolean): Promise<Response | null> {
  if (url.pathname === "/api/site-lead-photo" && request.method === "GET") {
    if (!identityEmail) return new Response("Not found", { status: 404 });
    const key = url.searchParams.get("key") || "";
    if (!/^site-leads\/[\w-]{6,80}\/[\w.-]{6,120}$/.test(key) || !env.BUCKET) return new Response("Not found", { status: 404 });
    const obj = await env.BUCKET.get(key);
    if (!obj) return new Response("Not found", { status: 404 });
    return new Response(obj.body, { headers: { "content-type": obj.httpMetadata?.contentType || "image/jpeg", "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" } });
  }
  if (!url.pathname.startsWith("/internal/site-lead")) return null;
  if (!internal) return new Response("Not found", { status: 404 });
  if (request.method !== "POST") return json({ ok: false, error: "method" }, 405);
  const site = await resolveSite(env, url);
  if (!site || !env.DB) return json({ ok: false, error: "unknown_site" }, 404);
  if (url.pathname === "/internal/site-lead/photo") return savePhoto(request, env, site);
  if (url.pathname === "/internal/site-lead") return saveLead(request, env, site);
  if (url.pathname === "/internal/site-lead/subscribe") return saveSubscriber(request, env, site);
  return json({ ok: false, error: "not_found" }, 404);
}

/** Website newsletter sign-up (footer "Subscribe"): a CRM contact tagged "Email marketing" – the client's mailing list.
 *  No pipeline card and no lead count: a subscriber isn't an enquiry. An existing contact (same email) just gets the tag. */
async function saveSubscriber(request: Request, env: Env, site: SiteConfig) {
  const db = env.DB!;
  let b: Record<string, unknown>;
  try { b = await request.json() as Record<string, unknown>; } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  const email = cut(b.email, 160).toLowerCase(), name = cut(b.name, 120);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json({ ok: false, error: "validation" }, 400);
  const acct = await db.prepare("SELECT owner_id FROM client_accounts WHERE client_id=?1").bind(site.clientId).first<{ owner_id: string }>()
    || await db.prepare("SELECT owner_id FROM workspace_documents WHERE id='f2b-agency'").first<{ owner_id: string }>();
  if (!acct) return json({ ok: false, error: "no_account" }, 500);
  const owner = acct.owner_id, now = new Date().toISOString();
  const existing = await db.prepare("SELECT id FROM crm_contacts WHERE owner_id=?1 AND client_id=?2 AND lower(email)=?3 ORDER BY updated_at DESC LIMIT 1").bind(owner, site.clientId, email).first<{ id: string }>();
  const id = existing?.id || crypto.randomUUID();
  const [first, ...rest] = (name || email.split("@")[0]).split(/\s+/);
  if (existing) await db.prepare("UPDATE crm_contacts SET updated_at=?1 WHERE id=?2 AND owner_id=?3").bind(now, id, owner).run();
  else await db.prepare("INSERT INTO crm_contacts (id, owner_id, client_id, first_name, last_name, email, phone, company, source, notes, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,'','',?7,?8,?9,?9)")
    .bind(id, owner, site.clientId, name ? first : "", name ? rest.join(" ") : "", email, "Website newsletter sign-up", `Subscribed to email updates on the website${b.page ? ` (${cut(b.page, 200)})` : ""} · ${now.slice(0, 10)}`, now).run();
  await db.batch([MARKETING_TAG, "Newsletter"].map((tag) => db.prepare("INSERT OR IGNORE INTO crm_contact_tags (owner_id, contact_id, tag, created_at) VALUES (?1,?2,?3,?4)").bind(owner, id, tag, now))).catch(() => undefined);
  return json({ ok: true, contactId: id, existing: !!existing });
}

async function savePhoto(request: Request, env: Env, site: SiteConfig) {
  if (!env.BUCKET) return json({ ok: false, error: "storage" }, 503);
  const type = (request.headers.get("content-type") || "").split(";")[0].trim();
  // Photos, plus PDFs (architect drawings / floor plans) from forms that offer "supporting documents".
  if (!/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(type)) return json({ ok: false, error: "type" }, 415);
  const body = await request.arrayBuffer();
  if (!body.byteLength || body.byteLength > 10 * 1024 * 1024) return json({ ok: false, error: "size" }, 413);
  const key = `site-leads/${site.clientId}/${crypto.randomUUID()}.${type.split("/")[1].replace("jpeg", "jpg")}`;
  await env.BUCKET.put(key, body, { httpMetadata: { contentType: type } });
  return json({ ok: true, key });
}

const JOB_LABELS: Record<string, string> = { leak: "Roof leak", "roof-repair": "Roof repair", "flat-roof": "Flat roof", "new-roof": "New roof / replacement", gutters: "Gutters", "fascia-soffit": "Fascia & soffit", cleaning: "Roof cleaning", "verge-ridge": "Dry verge / ridge", other: "Something else" };
const URGENCY: Record<string, string> = { emergency: "🚨 Leaking now", urgent: "Urgent (this week)", soon: "Next few weeks", planning: "Planning / getting quotes", asap: "As soon as possible", month: "Within the next month", week: "This week" };
const PROPERTY: Record<string, string> = { detached: "Detached house", "semi-terraced": "Semi-detached / terraced", bungalow: "Bungalow", apartment: "Apartment / multi-unit", commercial: "Commercial / agricultural" };
const QUESTION: Record<string, string> = { leaking: "Leaking now?", problem: "Problem", size: "Size", covering: "Covering", project: "Project", need: "Needs", roof: "Roof covering", part: "Part" };

function normPhone(v: string) {
  let d = v.replace(/[^\d+]/g, "");
  if (d.startsWith("00")) d = "+" + d.slice(2);
  if (d.startsWith("+3530")) d = "+353" + d.slice(5);
  if (/^0\d{8,10}$/.test(d)) d = "+353" + d.slice(1);
  return d;
}
const prettyPhone = (p: string) => (p.startsWith("+353") ? "0" + p.slice(4) : p).replace(/^(0\d{2})(\d{3})(\d+)$/, "$1 $2 $3");

async function saveLead(request: Request, env: Env, site: SiteConfig) {
  const db = env.DB!;
  let b: Record<string, unknown>;
  try { b = await request.json() as Record<string, unknown>; } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  const kind = b.kind === "contact" ? "contact" : "quote";
  const name = cut(b.name, 120), email = cut(b.email, 160).toLowerCase(), phoneRaw = cut(b.phone, 40), phone = normPhone(phoneRaw);
  if (name.length < 2 || phone.replace(/\D/g, "").length < 7) return json({ ok: false, error: "validation" }, 400);
  // Sites send their own readable labels (jobLabel / service / urgencyLabel); the roofing codes are the fallback.
  const jobType = cut(b.jobType, 40), jobRaw = cut(b.jobLabel || b.service, 80) || JOB_LABELS[jobType] || (jobType && jobType !== "other" ? titleCase(jobType.replace(/[-_]+/g, " ").replace(/\b(cork|dublin|galway)\b/gi, "").trim()) : "") || (kind === "contact" ? "General enquiry" : "Website enquiry");
  const town = cut(b.town, 80), urgency = cut(b.urgencyLabel, 80) || URGENCY[cut(b.urgency, 20)] || "", property = PROPERTY[cut(b.propertyType, 20)] || "";
  const details = cut(b.details || b.message, 2000), page = cut(b.page, 500);
  const answers = (b.answers && typeof b.answers === "object" && !Array.isArray(b.answers)) ? Object.entries(b.answers as Record<string, unknown>).slice(0, 10).map(([k, v]) => [QUESTION[k] || titleCase(k.replace(/[-_]/g, " ")), cut(v, 120)] as [string, string]).filter(([, v]) => v) : [];
  // The service, never a generic form label: "Get in touch" etc. → worked out from the page, then the form answers.
  const job = jobRaw && !GENERIC_JOB.test(jobRaw.trim()) ? jobRaw : (serviceFrom(page.replace(/^https?:\/\/[^/]+/, ""), ...answers.map(([, a]) => a)) || jobRaw);
  const photos = Array.isArray(b.photos) ? (b.photos as unknown[]).map((p) => String(p)).filter((p) => p.startsWith(`site-leads/${site.clientId}/`)).slice(0, 6) : [];
  const touch = (b.attribution && typeof b.attribution === "object" ? b.attribution : {}) as Record<string, string>;
  const t = (k: string) => cut(touch[k], 300);
  // Opt-in for email marketing (unticked by default on the form) → tagged "Email marketing" = the mailing list.
  const marketing = b.marketingConsent === true || b.marketingConsent === "true" || b.marketingConsent === "yes";
  const privacy = b.privacyConsent === true || b.privacyConsent === "true" || b.privacyConsent === "yes";
  const submissionId = cut(b.submissionId, 80).replace(/[^\w.-]/g, "") || crypto.randomUUID();
  const subKey = `site:${site.siteKeyId}:${submissionId}`;

  const keyRow = await db.prepare("SELECT pipeline_id, stage_id FROM lead_site_keys WHERE id=?1").bind(site.siteKeyId).first<{ pipeline_id: string; stage_id: string }>();
  // Sub-accounts without a client login record still belong to the agency workspace owner.
  const acct = await db.prepare("SELECT owner_id FROM client_accounts WHERE client_id=?1").bind(site.clientId).first<{ owner_id: string }>()
    || await db.prepare("SELECT owner_id FROM workspace_documents WHERE id='f2b-agency'").first<{ owner_id: string }>();
  if (!acct) return json({ ok: false, error: "no_account" }, 500);
  const owner = acct.owner_id;
  const dup = await db.prepare("SELECT id, contact_id FROM crm_opportunities WHERE owner_id=?1 AND source_submission_id=?2").bind(owner, subKey).first<{ id: string; contact_id: string }>();
  if (dup) return json({ ok: true, duplicate: true, id: dup.id, delivered: true });

  // Settings saved in Operations → Forms (notify list, landing stage) override the built-in defaults.
  // One form per client: every submission (quote or contact) uses the client's main form settings.
  const formCfg = (await formSettingsFor(db, owner, `site:${site.clientId}:quote`)) || (kind === "contact" ? await formSettingsFor(db, owner, `site:${site.clientId}:contact`) : null);
  const notifyTo = formCfg?.notify?.length ? formCfg.notify : site.notify.length ? site.notify : [TEST_INBOX];
  const cfgStage = formCfg?.stageId ? await db.prepare("SELECT s.id, s.pipeline_id FROM crm_pipeline_stages s JOIN crm_pipelines p ON p.id=s.pipeline_id AND p.owner_id=s.owner_id WHERE s.owner_id=?1 AND s.id=?2 AND p.archived=0").bind(owner, formCfg.stageId).first<{ id: string; pipeline_id: string }>() : null;
  let stage = cfgStage || (keyRow ? await db.prepare("SELECT s.id, s.pipeline_id FROM crm_pipeline_stages s JOIN crm_pipelines p ON p.id=s.pipeline_id AND p.owner_id=s.owner_id WHERE s.owner_id=?1 AND s.id=?2 AND p.archived=0").bind(owner, keyRow.stage_id).first<{ id: string; pipeline_id: string }>() : null);
  if (!stage) {
    const pipe = await db.prepare("SELECT id FROM crm_pipelines WHERE owner_id=?1 AND client_id=?2 AND archived=0 ORDER BY created_at LIMIT 1").bind(owner, site.clientId).first<{ id: string }>();
    const st = pipe ? await db.prepare("SELECT id FROM crm_pipeline_stages WHERE owner_id=?1 AND pipeline_id=?2 AND category='open' ORDER BY position LIMIT 1").bind(owner, pipe.id).first<{ id: string }>() : null;
    stage = pipe && st ? { id: st.id, pipeline_id: pipe.id } : null;
  }
  if (!stage) {
    // New sub-account with no pipeline yet: give it a simple website-leads pipeline so no lead is ever card-less.
    const pid = crypto.randomUUID(), at = new Date().toISOString();
    const names: Array<[string, string]> = [["New lead", "open"], ["Contacted", "open"], ["Quote sent", "open"], ["Won", "won"], ["Lost", "lost"]];
    const ids = names.map(() => crypto.randomUUID());
    await db.batch([
      db.prepare("INSERT INTO crm_pipelines (id, owner_id, client_id, name, description, created_at, updated_at) VALUES (?1,?2,?3,?4,'Created automatically for website leads',?5,?5)").bind(pid, owner, site.clientId, `${site.name} – Website Leads`.slice(0, 120), at),
      ...names.map(([n, cat], i) => db.prepare("INSERT INTO crm_pipeline_stages (id, owner_id, pipeline_id, name, position, category, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7)").bind(ids[i], owner, pid, n, i, cat, at)),
    ]).then(() => { stage = { id: ids[0], pipeline_id: pid }; }).catch((e) => console.error("Auto pipeline failed", site.clientId, e instanceof Error ? e.message : e));
  }

  const estimate = (jobType ? estimateFor(formCfg, jobType) : 0) || answerEstimate(formCfg, answers) || serviceEstimate(formCfg, job);
  const now = new Date().toISOString();
  const existing = await db.prepare("SELECT id FROM crm_contacts WHERE owner_id=?1 AND client_id=?2 AND ((?3<>'' AND lower(email)=?3) OR phone=?4 OR phone=?5) ORDER BY updated_at DESC LIMIT 1").bind(owner, site.clientId, email, phone, phoneRaw).first<{ id: string }>();
  const contactId = existing?.id || crypto.randomUUID();
  const oppId = crypto.randomUUID();
  const [first, ...rest] = name.split(/\s+/);
  const formSource = kind === "contact" ? "Website contact form" : "Website quote form";
  const leadTouch = { gclid: t("gclid"), gbraid: t("gbraid"), wbraid: t("wbraid"), msclkid: t("msclkid"), utm_source: t("utm_source"), utm_medium: t("utm_medium"), utm_campaign: t("utm_campaign"), referrer: t("referrer") };
  // Source on the card: paid ads / ChatGPT / AI search as tracked (those are certain), then what the visitor
  // picked for "Where did you hear about us?" on the form, then tracked organic search (Google / Bing), else the form.
  const tracked = leadSourceLabel(leadTouch, formSource);
  const heard = heardAboutSource(answers.find(([q]) => /hear|heard|find us|found us|source/i.test(q))?.[1] || cut(b.source || b.heardAbout, 80));
  // No answer and no search/ads click: name the site they came from (Linktree, Instagram, Facebook...) rather than "Website form".
  const fromSite = tracked === formSource ? referrerSource(t("referrer"), site.website) : "";
  // No referrer, no UTM and no form answer: the visitor typed the address, used a bookmark, or tapped a link inside an app
  // that hides where it came from (WhatsApp, email, Messages, some social apps). Say that instead of a bare "Direct".
  const direct = tracked === formSource && !t("referrer") && !t("utm_source") ? DIRECT_LABEL : "";
  const source = /^(Google Ads|Microsoft Ads|ChatGPT|AI search)/.test(tracked) ? tracked : heard || fromSite || direct || tracked;
  // Title is the person (and town); the service is on the card as its own chip + tag, so it isn't repeated.
  const title = `${name}${town ? ` · ${town}` : ""}`.slice(0, 200);
  const channel = source !== formSource ? (heard && source === heard && tracked !== formSource && tracked !== heard ? `${heard} (said on the form) · visit from ${tracked}` : source) : t("utm_source") ? titleCase(t("utm_source")) : t("referrer") ? "Referral" : DIRECT_LABEL;

  // Same layout as the lead email: contact details, then job details (est. value, service, location, other answers),
  // then the customer's description.
  const { location, extra } = splitLocation(answers, town);
  const lines = [
    `${kind === "contact" ? "📨 Contact form" : "🏠 Quote request"} · ${site.name} website`,
    "",
    "Contact details",
    `Name: ${name}`,
    `Phone: ${prettyPhone(phone)}`,
    email && `Email: ${email}`,
    "",
    "Job details",
    estimate ? `Est. value: €${estimate.toLocaleString("en-IE")} (rough · only you can see this)` : "",
    `Service: ${job}`,
    location && `Location: ${location}`,
    ...extra.map(([q, a]) => `${q.replace(/\?$/, "")}: ${a}`),
    urgency && `When: ${urgency}`,
    property && `Property: ${property}`,
    details && `\nDescription:\n${details}`,
    photos.length ? `\n${photos.some(isPdf) ? "Files" : "Photos"}: ${photos.length} attached (see email / links below)` : "",
    ...photos.map((k, i) => `  ${isPdf(k) ? "File" : "Photo"} ${i + 1}: ${photoUrl(k)}`),
    marketing ? "\nEmail marketing: yes – ticked \"keep me updated\" on the form" : "",
    privacy ? "Privacy policy: accepted on the form" : "",
    "",
    `Source: ${channel}${t("utm_campaign") ? ` · ${t("utm_campaign")}` : ""}`,
    page && `Page: ${page}`,
  ].filter((x): x is string => typeof x === "string");
  const notes = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 4000);
  const tags = ["Website lead", job, urgency.includes("Leaking") ? "Emergency" : "", channel, marketing ? MARKETING_TAG : ""].filter(Boolean);

  const stmts = [
    db.prepare("INSERT INTO crm_contacts (id, owner_id, client_id, first_name, last_name, email, phone, company, source, notes, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,'',?8,?9,?10,?10) ON CONFLICT(id) DO UPDATE SET first_name=CASE WHEN excluded.first_name<>'' THEN excluded.first_name ELSE crm_contacts.first_name END, last_name=CASE WHEN excluded.last_name<>'' THEN excluded.last_name ELSE crm_contacts.last_name END, email=CASE WHEN excluded.email<>'' THEN excluded.email ELSE crm_contacts.email END, phone=excluded.phone, source=excluded.source, updated_at=excluded.updated_at WHERE crm_contacts.owner_id=excluded.owner_id")
      .bind(contactId, owner, site.clientId, first || name, rest.join(" "), email, phone, source, town ? `Location: ${town}` : "", now),
  ];
  if (stage) {
    stmts.push(db.prepare("INSERT INTO crm_opportunities (id, owner_id, pipeline_id, stage_id, contact_id, client_id, title, value, currency, source, source_submission_id, notes, created_at, updated_at, project_type, project_location) VALUES (?1,?2,?3,?4,?5,?6,?7,?14,'EUR',?8,?9,?10,?11,?11,?12,?13)")
      .bind(oppId, owner, stage.pipeline_id, stage.id, contactId, site.clientId, title, source, subKey, notes, now, job, town, estimate));
    stmts.push(db.prepare("INSERT INTO crm_activities (id, owner_id, opportunity_id, contact_id, activity_type, body, created_by, created_at) VALUES (?1,?2,?3,?4,'note',?5,?6,?7)")
      .bind(crypto.randomUUID(), owner, oppId, contactId, notes, `${site.name} website`, now));
  }
  await db.batch(stmts);
  await db.batch(tags.map((tag) => db.prepare("INSERT OR IGNORE INTO crm_contact_tags (owner_id, contact_id, tag, created_at) VALUES (?1,?2,?3,?4)").bind(owner, contactId, tag.slice(0, 60), now))).catch(() => undefined);
  await logFormSubmission(db, { id: `site-${submissionId}`, ownerId: owner, clientId: site.clientId, source: "site-form", formKey: `site:${site.clientId}:${kind === "contact" ? "contact" : "quote"}`, formName: kind === "contact" ? "Contact form" : "Free quote form", pageUrl: page, name, email, phone, message: notes, contactId, touch: { gclid: t("gclid"), gbraid: t("gbraid"), wbraid: t("wbraid"), msclkid: t("msclkid"), utm_source: t("utm_source"), utm_medium: t("utm_medium"), utm_campaign: t("utm_campaign"), referrer: t("referrer") }, createdAt: now });

  // Email the business. The lead is already saved, so an email failure never loses it.
  const emailStatus = b.skipEmail === true ? "not sent: the website already emailed this lead"
    : await emailBusiness(env, site, { ownerId: owner, to: notifyTo, test: b.test === true, testToClient: b.testToClient === true, idempotencyKey: `site-lead/${subKey}`, replyTo: email, mail: { kind, job, estimate, answers, urgency, property, town, details, name, phone, email, photos, channel, page, when: now } });
  if (stage) await db.prepare("INSERT INTO crm_activities (id, owner_id, opportunity_id, contact_id, activity_type, body, created_by, created_at) VALUES (?1,?2,?3,?4,'note',?5,?6,?7)")
    .bind(crypto.randomUUID(), owner, oppId, contactId, `✉️ Lead email ${emailStatus}`, `${site.name} website`, new Date().toISOString()).run().catch(() => undefined);
  return json({ ok: true, id: oppId, contactId, delivered: true, email: emailStatus });
}

/** Sends the branded lead email to the business and copies the exact email into System emails + Conversations. */
export async function emailBusiness(env: Env, site: SiteConfig, o: { ownerId: string; to: string[]; test?: boolean; testToClient?: boolean; idempotencyKey: string; replyTo?: string; mail: MailIn }) {
  if (!env.RESEND_API_KEY || !env.TASK_NOTIFICATION_FROM) return "not sent: email is not configured on the server";
  try {
    const mail = leadEmail(site, o.mail);
    // Test leads go to the agency only — unless an admin asked to send the test to the client's own recipients.
    const clientOnly = o.to.filter((a) => a.toLowerCase() !== TEST_INBOX);
    if (o.test && o.testToClient && !clientOnly.length) return "not sent: this client has no lead email address";
    // Real client leads never CC the agency inbox (24 Nov) — it only gets them for F2B Media's own account,
    // or as the last-resort fallback when a client has no lead address at all (a lead is never sent nowhere).
    const live = site.clientId === F2B_CLIENT_ID ? o.to : clientOnly;
    const to = o.test ? (o.testToClient ? clientOnly : [TEST_INBOX]) : live.length ? live : [TEST_INBOX];
    if (o.test) mail.subject = `TEST – ${mail.subject}`;
    const fromAddr = (env.TASK_NOTIFICATION_FROM.match(/<([^>]+)>/)?.[1] || env.TASK_NOTIFICATION_FROM).trim();
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": o.idempotencyKey },
      body: JSON.stringify({ from: `${site.name.replace(/[<>"]/g, "")} Website <${fromAddr}>`, to, subject: mail.subject, html: mail.html, text: mail.text, ...(o.replyTo ? { reply_to: o.replyTo } : {}) }),
      signal: AbortSignal.timeout(20_000),
    });
    const out = await res.json().catch(() => null) as { id?: string; message?: string } | null;
    if (res.ok && env.DB) await logSystemEmail(env.DB as never, { ownerId: o.ownerId, clientId: site.clientId, to: to.join(", "), subject: mail.subject, text: mail.text, html: mail.html, kind: "Leads & forms" }).catch(() => undefined);
    return res.ok ? `sent to ${to.join(", ")} (${out?.id || "accepted"})` : `failed: HTTP ${res.status} ${out?.message || ""}`.trim();
  } catch (e) { return `failed: ${e instanceof Error ? e.message : "error"}`; }
}
/** Admin "send test lead": the full real flow (contact, pipeline card, branded email filed in the client's own
 * Conversations / System emails) but the email goes only to the agency test inbox and the card is tagged TEST. */
/** Any other lead path in the OS (builder pages, OS forms) saves through here so every sub-account gets the same card, notes and email. */
export async function saveSiteLead(env: Env, clientId: string, body: Record<string, unknown>) {
  const site = await resolveSite(env, new URL(`https://x/?client=${encodeURIComponent(clientId)}`));
  if (!site || !env.DB) return { ok: false, error: "unknown_site" } as Record<string, unknown>;
  const res = await saveLead(new Request("https://x/internal/site-lead", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }), env, site);
  return await res.json().catch(() => ({ ok: false })) as Record<string, unknown>;
}

export async function runTestLead(env: Env, clientId: string, toClient = false) {
  const site = await resolveSite(env, new URL(`https://x/?client=${encodeURIComponent(clientId)}`));
  if (!site || !env.DB) return { ok: false, error: "unknown_site" };
  const id = `test-${Date.now().toString(36)}`;
  const body = { kind: "quote", test: true, testToClient: toClient, submissionId: id, name: "TEST Lead (F2B check)", email: "sean@f2bmedia.com", phone: "0870000000", jobLabel: "Test quote request", town: "Test town",
    details: "This is a test from F2B Media to check your website leads reach you. No action needed.", answers: { "Heard About": "Google" }, page: site.website || "", attribution: { utm_source: "f2b-test" } };
  const res = await saveLead(new Request("https://x/internal/site-lead", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }), env, site);
  return { site: site.name, ...(await res.json().catch(() => ({ ok: false }))) as Record<string, unknown> };
}

/** Site settings for a client by id (any client, including future ones). */
export function siteForClient(env: Env, clientId: string) {
  return resolveSite(env, new URL(`https://x/?client=${encodeURIComponent(clientId)}`));
}
export type { MailIn as SiteLeadMail };
type MailIn = { kind: string; job: string; estimate?: number; answers: [string, string][]; urgency: string; property: string; town: string; details: string; name: string; phone: string; email: string; photos: string[]; channel: string; page: string; when: string };
function leadEmail(site: SiteConfig, m: MailIn) {
  const urgent = /leaking|as soon as possible|emergency|urgent/i.test(m.urgency);
  const subject = `${/leaking/i.test(m.urgency) ? "🚨 URGENT – " : urgent ? "⚡ " : ""}New ${m.kind === "contact" ? "enquiry" : "quote request"}: ${m.job}${m.town ? ` in ${m.town}` : ""} – ${m.name}`;
  const when = new Date(m.when).toLocaleString("en-IE", { timeZone: "Europe/Dublin", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const tel = m.phone.replace(/[^\d+]/g, "");
  const wa = tel.replace(/^\+/, "");
  const { location, extra } = splitLocation(m.answers, m.town);
  const rows: [string, string][] = [...(m.estimate ? [["Est. value", `€${m.estimate.toLocaleString("en-IE")} (rough · only you can see this)`] as [string, string]] : []), ["Service", m.job], ...(location ? [["Location", location] as [string, string]] : []), ...extra.map(([q, a]) => [q.replace(/\?$/, ""), a] as [string, string]), ...(m.urgency ? [["When", m.urgency] as [string, string]] : []), ...(m.property ? [["Property", m.property] as [string, string]] : [])];
  const row = ([k, v]: [string, string]) => `<tr><td style="padding:9px 0;color:#64748b;font-size:14px;width:120px;vertical-align:top">${esc(k)}</td><td style="padding:9px 0;color:#0f172a;font-size:15px;font-weight:600">${esc(v)}</td></tr>`;
  const btn = (href: string, label: string, bg: string) => `<a href="${href}" style="display:inline-block;background:${bg};color:#fff;text-decoration:none;font-weight:700;font-size:15px;padding:12px 20px;border-radius:999px;margin:0 8px 8px 0">${label}</a>`;
  const html = `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
<div style="max-width:560px;margin:0 auto;padding:24px 14px">
<div style="background:${site.dark};border-radius:18px 18px 0 0;padding:20px 24px;color:#fff;border-bottom:4px solid ${site.brandColor}">
${site.logoUrl ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 14px"><tr><td style="background:#fff;border-radius:14px;padding:6px;line-height:0"><img src="${esc(site.logoUrl)}" alt="${esc(site.name)}" height="44" style="display:block;height:44px;max-width:180px;width:auto;border:0;border-radius:8px"></td></tr></table>` : ""}
<div style="font-size:12px;letter-spacing:.12em;text-transform:uppercase;opacity:.75">${esc(site.name)} · Website</div>
<div style="font-size:22px;font-weight:800;margin-top:6px">${/leaking/i.test(m.urgency) ? "🚨 " : urgent ? "⚡ " : ""}New ${m.kind === "contact" ? "enquiry" : "quote request"}</div>
<div style="font-size:14px;opacity:.85;margin-top:4px">${esc(when)}</div></div>
${urgent ? `<div style="background:#fff7ed;color:#b45309;font-weight:700;padding:12px 24px;border-left:4px solid ${site.brandColor}">${/leaking/i.test(m.urgency) ? "Customer says it is leaking now – call back as soon as you can." : "Customer wants this done as soon as possible – a quick call back wins the job."}</div>` : ""}
<div style="background:#fff;padding:22px 24px">
<div style="font-size:20px;font-weight:800;color:#0f172a">${esc(m.name)}</div>
<div style="font-size:16px;margin:4px 0 16px"><a href="tel:${esc(tel)}" style="color:${site.brandColor};font-weight:700;text-decoration:none">${esc(prettyPhone(m.phone))}</a>${m.email ? ` · <a href="mailto:${esc(m.email)}" style="color:#334155">${esc(m.email)}</a>` : ""}</div>
${btn(`tel:${esc(tel)}`, "📞 Call now", site.brandColor)}${btn(`https://wa.me/${esc(wa)}`, "WhatsApp", "#16a34a")}${m.email ? btn(`mailto:${esc(m.email)}?subject=${encodeURIComponent(`Your ${m.job.toLowerCase()} quote – ${site.name}`)}`, "Reply by email", "#334155") : ""}
<div style="border-top:1px solid #e2e8f0;margin-top:14px;padding-top:12px"><div style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#64748b;font-weight:700">Job details</div><table style="width:100%;border-collapse:collapse">${rows.map(row).join("")}</table></div>
${m.details ? `<div style="margin-top:16px;font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#64748b;font-weight:700">Description</div><div style="margin-top:6px;background:#f8fafc;border-radius:12px;padding:14px 16px;color:#0f172a;font-size:15px;line-height:1.55;white-space:pre-wrap">${esc(m.details)}</div>` : ""}
${m.photos.length ? `<div style="margin-top:14px"><div style="font-size:13px;color:#64748b;margin-bottom:8px">${m.photos.some(isPdf) ? "Files" : "Photos"} from the customer (tap to open)</div>${m.photos.map((k, i) => isPdf(k) ? `<a href="${esc(photoUrl(k))}" style="display:inline-block;margin:0 6px 6px 0;padding:10px 14px;border-radius:10px;background:#f1f5f9;color:#0f172a;font-weight:700;text-decoration:none">📄 Document ${i + 1} (PDF)</a>` : `<a href="${esc(photoUrl(k))}"><img src="${esc(photoUrl(k))}" width="120" height="120" alt="Job photo" style="width:120px;height:120px;object-fit:cover;border-radius:10px;margin:0 6px 6px 0;border:0"></a>`).join("")}</div>` : ""}
</div>
<div style="background:#fff;border-top:1px solid #e2e8f0;border-radius:0 0 18px 18px;padding:14px 24px;color:#64748b;font-size:12px;line-height:1.6">
Source: <b style="color:#334155">${esc(m.channel)}</b><br>${m.page ? `Page: <a href="${esc(m.page)}" style="color:#64748b">${esc(m.page.replace(/^https?:\/\/(www\.)?/, "").split("?")[0])}</a><br>` : ""}
Saved to your CRM as a new lead. Reply to this email to answer the customer directly.</div>
<div style="text-align:center;color:#94a3b8;font-size:11px;padding:14px 0">Sent by your website${site.website ? ` · ${esc(site.website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""))}` : ""}</div>
</div></body></html>`;
  const text = [subject, "", `${m.name} – ${prettyPhone(m.phone)}${m.email ? ` – ${m.email}` : ""}`, "", "Job details", ...rows.map(([k, v]) => `${k}: ${v}`), m.details ? `\nDescription:\n${m.details}` : "", m.photos.length ? `\nFiles:\n${m.photos.map((k, i) => `${isPdf(k) ? "Document" : "Photo"} ${i + 1}: ${photoUrl(k)}`).join("\n")}` : "", "", `Source: ${m.channel}`, m.page ? `Page: ${m.page}` : ""].join("\n");
  return { subject, html, text };
}

/** Map a "Where did you hear about us?" answer to the CRM source shown on the card and in Leads by source. */
/** A readable source from the referring site, e.g. "Linktree", "Instagram", "Facebook"; "" for none / the client's own site. */
export function referrerSource(referrer: string, ownSite = "") {
  let host = ""; try { host = new URL(referrer).hostname.replace(/^(www|m|l|lm)\./, "").toLowerCase(); } catch { return ""; }
  let own = ""; try { own = new URL(ownSite).hostname.replace(/^www\./, "").toLowerCase(); } catch { /* none */ }
  if (!host || (own && host.endsWith(own))) return "";
  const known: Array<[RegExp, string]> = [[/linktr\.ee|linkin\.bio|beacons\.ai/, "Linktree"], [/instagram\./, "Instagram"], [/facebook\.|fb\.com|messenger\./, "Facebook"], [/tiktok\./, "TikTok"], [/linkedin\.|lnkd\.in/, "LinkedIn"], [/youtube\.|youtu\.be/, "YouTube"], [/pinterest\./, "Pinterest"], [/houzz\./, "Houzz"], [/whatsapp\.|wa\.me|^wl\.co$/, "WhatsApp"], [/mail\.google|outlook\.|yahoo\.com\/mail/, "Email"], [/google\.|bing\.|duckduckgo/, ""]];
  for (const [re, label] of known) if (re.test(host)) return label;
  return `Referral · ${host}`.slice(0, 60);
}
export function heardAboutSource(answer: string) {
  const a = String(answer || "").trim().toLowerCase();
  if (!a || /^(other|not sure|n\/a|-)$/.test(a)) return "";
  if (/chatgpt|openai/.test(a)) return "ChatGPT";
  if (/\bai\b|perplexity|copilot|gemini|claude/.test(a)) return "AI search";
  if (/instagram|\binsta\b|\big\b/.test(a)) return "Instagram";
  if (/tiktok|tik tok/.test(a)) return "TikTok";
  if (/facebook|\bfb\b|meta/.test(a)) return "Facebook";
  if (/google ads|advert|sponsored/.test(a)) return "Google Ads";
  if (/google business|google maps|maps/.test(a)) return "Google Business";
  if (/google|search/.test(a)) return "Google search";
  if (/bing/.test(a)) return "Bing";
  if (/venue|photographer|hotel|supplier/.test(a)) return "Referral · Venue / photographer";
  if (/friend|family|word of mouth|referr|recommend/.test(a)) return "Referral · Friend / family";
  if (/whatsapp/.test(a)) return "WhatsApp";
  return answer.trim().slice(0, 60);
}
