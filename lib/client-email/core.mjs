// Sub-account Email & domains: pure helpers shared by the server, the API and the tests.
// No imports, no I/O — the server module does the Cloudflare / Microsoft / Resend calls.
//
// Two things a sub-account can set up from Settings → Email & domains:
//   inbox     — a professional mailbox (info@theirbusiness.ie) on F2B's Microsoft 365 tenant,
//               with their own sender name and photo. It becomes the email channel in Conversations.
//   marketing — a sending domain (mail.theirbusiness.ie) verified with Resend, so email campaigns
//               and automations go out from their own brand instead of the agency address.

const DOMAIN_RE = /^(?=.{4,253}$)(?!-)([a-z0-9-]{1,63}(?<!-)\.)+[a-z]{2,24}$/;
const LOCAL_RE = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?$/;
// Addresses a business shouldn't be given (abuse handling, mail-system names).
const RESERVED = new Set(["postmaster", "abuse", "hostmaster", "webmaster", "mailer-daemon", "noreply-dmarc", "root", "admin.f2b"]);

export function cleanDomain(value) {
  const text = String(value || "").trim().toLowerCase()
    .replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "").replace(/\.$/, "");
  return DOMAIN_RE.test(text) ? text : "";
}

export function cleanLocalPart(value) {
  const text = String(value || "").trim().toLowerCase();
  return LOCAL_RE.test(text) && !text.includes("..") && !RESERVED.has(text) ? text : "";
}

export function cleanSubdomain(value) {
  const text = String(value || "").trim().toLowerCase();
  return LABEL_RE.test(text) ? text : "";
}

/** "Seán O'Brien" → { firstName: "Seán", lastName: "O'Brien" }; the display name keeps exactly what was typed. */
export function splitName(value) {
  const name = String(value || "").replace(/[<>"\r\n\t]/g, " ").replace(/\s+/g, " ").trim().slice(0, 64);
  const parts = name.split(" ");
  return { displayName: name, firstName: parts[0] || "", lastName: parts.slice(1).join(" ") };
}

/** Business name → a few domains worth checking (theirname.ie / .com first for Irish & UK clients). */
export function domainIdeas(businessName, country = "IE") {
  const base = String(businessName || "").toLowerCase().replace(/&/g, "and")
    .replace(/\b(ltd|limited|llc|inc|plc|co|company|the|t\/a)\b/g, "").replace(/[^a-z0-9]+/g, "").slice(0, 30);
  if (base.length < 2) return [];
  const local = String(country).toUpperCase() === "GB" || String(country).toUpperCase() === "UK" ? [".co.uk", ".uk"] : [".ie"];
  return [...new Set([...local.map((tld) => `${base}${tld}`), `${base}.com`, `get${base}.com`, `${base}hq.com`, `${base}.co`])];
}

/** Marketing mail goes from a subdomain so campaign reputation can never hurt the main inbox. */
export function marketingHost(domain, subdomain = "mail") {
  const root = cleanDomain(domain);
  const label = cleanSubdomain(subdomain) || "mail";
  return root ? `${label}.${root}` : "";
}

/** Resend DNS record names come back relative to the zone ("send.mail"); make them absolute. */
export function absoluteName(name, zone) {
  const n = String(name || "").toLowerCase().replace(/\.$/, "");
  const z = String(zone || "").toLowerCase();
  if (!n || n === "@") return z;
  return n === z || n.endsWith(`.${z}`) ? n : `${n}.${z}`;
}

/** Turns Resend's domain records into plain DNS records for the zone. */
export function resendRecords(records, zone) {
  return (Array.isArray(records) ? records : []).map((r) => ({
    type: String(r?.type || r?.record || "").toUpperCase() === "SPF" ? "TXT" : String(r?.type || "").toUpperCase(),
    name: absoluteName(r?.name, zone),
    content: String(r?.value || ""),
    ...(r?.priority !== undefined && r?.priority !== null ? { priority: Number(r.priority) } : {}),
    status: String(r?.status || ""),
  })).filter((r) => ["TXT", "MX", "CNAME"].includes(r.type) && r.name && r.content);
}

/**
 * Which records still need creating. Never touches a record someone else made:
 *  - identical record already there → nothing to do
 *  - same name + type with different content → conflict (except TXT, where several can live side by side,
 *    and MX on a name that already has MX, which is a conflict because mail would split)
 */
export function missingRecords(wanted, existing) {
  const norm = (v) => String(v || "").toLowerCase().replace(/^"|"$/g, "").replace(/"\s*"/g, "").replace(/\.$/, "").trim();
  const create = []; const conflicts = []; const ok = [];
  for (const w of wanted) {
    const same = existing.filter((e) => e.type === w.type && norm(e.name) === norm(w.name));
    if (same.some((e) => norm(e.content) === norm(w.content) && (w.type !== "MX" || Number(e.priority ?? 0) === Number(w.priority ?? 0) || w.priority === undefined))) { ok.push(w); continue; }
    if (w.type === "TXT") {
      // Only one SPF record may exist on a name.
      if (/^v=spf1/i.test(w.content) && same.some((e) => /^v=spf1/i.test(norm(e.content)))) { conflicts.push({ ...w, found: same.map((e) => e.content), message: `${w.name} already has an SPF record.` }); continue; }
      create.push(w); continue;
    }
    if (same.length || (w.type === "CNAME" && existing.some((e) => norm(e.name) === norm(w.name)))) { conflicts.push({ ...w, found: same.map((e) => e.content), message: `${w.name} already has a ${w.type} record pointing somewhere else.` }); continue; }
    if (w.type !== "CNAME" && existing.some((e) => e.type === "CNAME" && norm(e.name) === norm(w.name))) { conflicts.push({ ...w, found: [], message: `${w.name} is a CNAME, so a ${w.type} record can't be added.` }); continue; }
    create.push(w);
  }
  return { create, conflicts, ok };
}

// ---------- Setup steps ----------
// Each job runs these in order; a step either finishes, waits (tries again on the next 5-minute tick) or fails.
export const INBOX_STEPS = [
  { key: "purchase", label: "Buying your domain", onlyIf: "buy" },
  { key: "zone", label: "Connecting the domain" },
  { key: "host-domain", label: "Adding it to Microsoft 365" },
  { key: "host-verify", label: "Proving you own it" },
  { key: "mail-dns", label: "Pointing email at your inbox" },
  { key: "mailbox", label: "Creating your inbox" },
  { key: "license", label: "Turning the inbox on" },
  { key: "ready", label: "Waiting for Microsoft" },
  { key: "profile", label: "Adding your name and photo" },
];
export const MARKETING_STEPS = [
  { key: "purchase", label: "Buying your domain", onlyIf: "buy" },
  { key: "zone", label: "Connecting the domain" },
  { key: "sender", label: "Registering your sending address" },
  { key: "dns", label: "Adding the security records" },
  { key: "verify", label: "Checking the records are live" },
];

export function stepsFor(kind, { buy = false } = {}) {
  return (kind === "marketing" ? MARKETING_STEPS : INBOX_STEPS).filter((s) => !s.onlyIf || (s.onlyIf === "buy" && buy)).map((s) => ({ key: s.key, label: s.label, status: "pending", message: "", attempts: 0, nextAt: "" }));
}

const WAIT_CAP = 288; // ≈ one day of 5-minute ticks before a waiting step counts as stuck

/** Applies one step outcome and returns the new step list plus the job status. */
export function applyOutcome(steps, key, outcome, now = Date.now()) {
  const next = steps.map((s) => {
    if (s.key !== key) return s;
    const attempts = (s.attempts || 0) + 1;
    if (outcome.ok) return { ...s, status: "done", message: outcome.message || "", attempts, nextAt: "" };
    if (outcome.waiting) return { ...s, status: attempts >= WAIT_CAP ? "stuck" : "waiting", message: outcome.message || "", attempts, nextAt: new Date(now + (outcome.retryInMinutes || 5) * 60_000).toISOString() };
    // Ordinary errors retry a few times (network blips), then stop for a human.
    return { ...s, status: outcome.permanent || attempts >= 4 ? "failed" : "waiting", message: outcome.message || "Something went wrong.", attempts, nextAt: new Date(now + Math.min(60, 5 * attempts) * 60_000).toISOString() };
  });
  return { steps: next, status: jobStatus(next) };
}

export function jobStatus(steps) {
  if (steps.every((s) => s.status === "done")) return "active";
  if (steps.some((s) => s.status === "failed")) return "failed";
  if (steps.some((s) => s.status === "stuck")) return "stuck";
  return "setup";
}

/** The step to run now: the first unfinished one, if its wait is over. Steps always run in order. */
export function dueStep(steps, now = Date.now()) {
  const step = steps.find((s) => s.status !== "done");
  if (!step || step.status === "failed") return null;
  if (step.nextAt && Date.parse(step.nextAt) > now) return null;
  return step;
}

/** 0–100 for the progress bar. */
export function progress(steps) {
  if (!steps.length) return 0;
  return Math.round((steps.filter((s) => s.status === "done").length / steps.length) * 100);
}

// ---------- Prices ----------
/** Cost in USD → what the client pays in their currency, using the agency's markup (same maths as rebilling). */
export function clientPrice(costUsd, usdRate, markupPct) {
  return Math.round(Number(costUsd || 0) * Number(usdRate || 1) * (1 + Number(markupPct || 0) / 100) * 100) / 100;
}

/** The 1st of the month after `iso` — renewals and monthly inbox charges are logged once per month. */
export function monthKey(date = new Date()) { return new Date(date).toISOString().slice(0, 7); }

/** A domain bought on 2026-03-14 renews each March from 2027. */
export function renewalDue(registeredAt, date = new Date()) {
  const reg = new Date(registeredAt);
  if (Number.isNaN(reg.getTime())) return false;
  const d = new Date(date);
  return d.getUTCMonth() === reg.getUTCMonth() && d.getUTCFullYear() > reg.getUTCFullYear();
}
