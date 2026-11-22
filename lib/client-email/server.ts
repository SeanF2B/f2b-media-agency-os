// Sub-account Email & domains (Settings → Email & domains).
//  • Professional inbox: domain (bought or their own) → Cloudflare zone → Microsoft 365 domain + DNS →
//    mailbox on F2B's tenant with their name and photo. Replies in Conversations go out from it and
//    incoming mail lands in the same chat.
//  • Marketing sending domain: mail.<domain> registered with Resend, DNS added automatically, then email
//    campaigns and automations for that sub-account send from it.
// Each setup is a small job of ordered steps, advanced on request and by the 5-minute cron.
// Everything is billed through usage rebilling (domains at the real price, inboxes per month).
import { env } from "cloudflare:workers";
import { applyOutcome, cleanDomain, cleanLocalPart, cleanSubdomain, clientPrice, domainIdeas, dueStep, marketingHost, missingRecords, monthKey, progress, renewalDue, resendRecords, splitName, stepsFor, type SetupStep, type StepOutcome } from "./core.mjs";
import { createResendDomains } from "./resend-domains.mjs";
import { createRegistrar } from "@/lib/outreach/registrar.mjs";
import { buildMessage, newMessageId } from "@/lib/outreach/mime.mjs";
import { cloudflareAccountId, cloudflareToken, getSettings, loadConnection, purchasesEnabled } from "@/lib/outreach/server/store";
import { mailHost, mailboxPassword } from "@/lib/outreach/server/hosts";
import { ensureZone, findZone, planAndApply, zoneRecords } from "@/lib/outreach/server/dns";
import { criticalAlert } from "@/lib/outreach/server/engine";
import { billable, loadBilling, logUsageEvent, markupFor } from "@/lib/usage-meter";
import { addMessage, ensureTables as ensureConvTables } from "@/lib/conversations/core";

type Row = Record<string, any>;
export type EmailItem = {
  id: string; clientId: string; kind: "inbox" | "marketing"; domain: string; address: string; displayName: string;
  buy: boolean; status: string; steps: SetupStep[]; progress: number; hasPhoto: boolean; records: Array<{ type: string; name: string; content: string; priority?: number }>;
  nameServers: string[]; price: { domainYear: number; monthly: number; currency: string } | null; createdAt: string; lastError: string;
};

const db = () => { if (!env.DB) throw new Error("The workspace database is unavailable."); return env.DB; };
const now = () => new Date().toISOString();
const parse = <T,>(text: unknown, fallback: T): T => { try { return text ? JSON.parse(String(text)) as T : fallback; } catch { return fallback; } };

let schema: Promise<unknown> | null = null;
export function ensureClientEmailSchema() {
  schema ||= db().batch([
    db().prepare("CREATE TABLE IF NOT EXISTS client_email_items (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, client_id TEXT NOT NULL, kind TEXT NOT NULL, domain TEXT NOT NULL, address TEXT NOT NULL DEFAULT '', display_name TEXT NOT NULL DEFAULT '', buy INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'setup', steps_json TEXT NOT NULL DEFAULT '[]', offer_json TEXT NOT NULL DEFAULT '{}', host_user_id TEXT NOT NULL DEFAULT '', resend_domain_id TEXT NOT NULL DEFAULT '', records_json TEXT NOT NULL DEFAULT '[]', name_servers TEXT NOT NULL DEFAULT '[]', photo_type TEXT NOT NULL DEFAULT '', photo_applied INTEGER NOT NULL DEFAULT 0, delta_cursor TEXT NOT NULL DEFAULT '', last_polled_at TEXT NOT NULL DEFAULT '', registered_at TEXT NOT NULL DEFAULT '', last_error TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"),
    db().prepare("CREATE INDEX IF NOT EXISTS client_email_items_client ON client_email_items (owner_id, client_id)"),
    db().prepare("CREATE INDEX IF NOT EXISTS client_email_items_status ON client_email_items (status)"),
    db().prepare("CREATE TABLE IF NOT EXISTS client_email_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL DEFAULT '')"),
  ]).catch((e) => { schema = null; throw e; });
  return schema;
}

// ---------- Readiness (what the agency has connected) ----------
export async function readiness(ownerId: string) {
  const [token, microsoft] = await Promise.all([cloudflareToken(ownerId), loadConnection(ownerId, "microsoft").catch(() => null)]);
  return { cloudflare: Boolean(token && cloudflareAccountId()), purchases: purchasesEnabled(), microsoft: Boolean(microsoft), resend: Boolean(env.RESEND_API_KEY) };
}

async function workspace() {
  const row = await db().prepare("SELECT data FROM workspace_documents WHERE id='f2b-agency'").first<{ data: string }>();
  return parse<Row>(row?.data, {});
}
async function clientInfo(clientId: string) {
  const ws = await workspace();
  const client = (ws.clients || []).find((c: Row) => String(c.id) === clientId) || null;
  return { client, currency: String(client?.currency || ws.settings?.currency || "EUR"), country: String(client?.tax?.country || ws.settings?.taxCountry || "IE") };
}
const hostOf = (url: unknown) => { try { const t = String(url || "").trim(); return t ? new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`).hostname.toLowerCase().replace(/^www\./, "") : ""; } catch { return ""; } };

function registrar(token: string | null) {
  return createRegistrar({ apiToken: token || "", accountId: cloudflareAccountId(), purchasesEnabled: purchasesEnabled() });
}

/** Prices in the client's currency, marked up exactly like the rest of rebilling. */
async function pricer(ownerId: string, clientId: string) {
  const b = await loadBilling(db(), ownerId);
  const unit = (key: "mailbox" | "domain") => b.services.get(key)?.unitUsd ?? (key === "mailbox" ? 4 : 11);
  return {
    domainYear: (usd: number) => billable(usd, b.settings.usdRate, markupFor(b, clientId, "domain")),
    monthly: () => billable(unit("mailbox"), b.settings.usdRate, markupFor(b, clientId, "mailbox")),
    raw: { usdRate: b.settings.usdRate, markup: (k: string) => markupFor(b, clientId, k) },
  };
}

/** What one inbox costs this sub-account per month, in its currency. */
export async function inboxMonthlyPrice(ownerId: string, clientId: string) {
  const [{ currency }, price] = await Promise.all([clientInfo(clientId), pricer(ownerId, clientId)]);
  return { monthly: price.monthly(), currency };
}

// ---------- Listing ----------
function toItem(r: Row): EmailItem {
  const steps = parse<SetupStep[]>(r.steps_json, []);
  const offer = parse<Row>(r.offer_json, {});
  return {
    id: r.id, clientId: r.client_id, kind: r.kind, domain: r.domain, address: r.address, displayName: r.display_name, buy: Boolean(r.buy),
    status: r.status, steps, progress: progress(steps), hasPhoto: Boolean(r.photo_type), records: parse(r.records_json, []), nameServers: parse(r.name_servers, []),
    price: offer.currency ? { domainYear: Number(offer.domainYear || 0), monthly: Number(offer.monthly || 0), currency: String(offer.currency) } : null,
    createdAt: r.created_at, lastError: r.last_error,
  };
}
export async function listItems(ownerId: string, clientId: string) {
  await ensureClientEmailSchema();
  const rows = (await db().prepare("SELECT * FROM client_email_items WHERE owner_id=?1 AND client_id=?2 AND status <> 'removed' ORDER BY created_at").bind(ownerId, clientId).all<Row>()).results || [];
  return rows.map(toItem);
}

/** Domains this sub-account already has (from its website and earlier setups) — offered first in the picker. */
export async function knownDomains(ownerId: string, clientId: string) {
  const { client } = await clientInfo(clientId);
  // www.shop.example.co.uk → example.co.uk; mail.example.ie → example.ie
  const registrable = (h: string) => { const parts = h.split("."); const twoPart = /^(co|com|org|net|ac|gov)\.[a-z]{2}$/.test(parts.slice(-2).join(".")); return parts.slice(twoPart ? -3 : -2).join("."); };
  const fromSite = [client?.website, client?.wordpressSiteUrl, client?.domain].map(hostOf).filter(Boolean).map(registrable);
  const rows = (await db().prepare("SELECT offer_json, domain FROM client_email_items WHERE owner_id=?1 AND client_id=?2 AND status <> 'removed'").bind(ownerId, clientId).all<Row>()).results || [];
  const fromSetups = rows.map((r) => String(parse<Row>(r.offer_json, {}).root || r.domain));
  return [...new Set([...fromSite, ...fromSetups].map(cleanDomain).filter(Boolean))];
}

// ---------- Domain search ----------
export async function searchDomains(ownerId: string, clientId: string, query: string) {
  const token = await cloudflareToken(ownerId);
  if (!token || !cloudflareAccountId()) throw new Error("Buying domains isn't switched on yet. F2B has been told.");
  const { client, country, currency } = await clientInfo(clientId);
  const exact = cleanDomain(query);
  const reg = registrar(token);
  const offers = exact ? await reg.check([exact, ...domainIdeas(exact.split(".")[0], country).filter((d) => d !== exact).slice(0, 5)])
    : query.trim() ? await reg.search(query.trim(), { limit: 10 })
    : await reg.check(domainIdeas(String(client?.company || client?.name || ""), country).slice(0, 6));
  const price = await pricer(ownerId, clientId);
  return offers.filter((o: Row) => o.domain).slice(0, 10).map((o: Row) => ({ domain: o.domain, available: o.available, price: price.domainYear(o.registrationCents / 100), renewal: price.domainYear(o.renewalCents / 100), currency, reason: o.reason }));
}

/** A domain the client says they own: fine if it's new to F2B's Cloudflare, or already theirs. Never another account's. */
async function ownDomainAllowed(ownerId: string, clientId: string, domain: string) {
  const zone = await findZone(ownerId, domain).catch(() => null);
  if (!zone) return { ok: true as const, zone: null };
  const mine = (await knownDomains(ownerId, clientId)).includes(domain);
  if (mine) return { ok: true as const, zone };
  const elsewhere = await db().prepare("SELECT client_id FROM client_email_items WHERE owner_id=?1 AND domain=?2 AND status <> 'removed' LIMIT 1").bind(ownerId, domain).first<{ client_id: string }>();
  if (elsewhere && elsewhere.client_id === clientId) return { ok: true as const, zone };
  return { ok: false as const, error: "F2B already manages that domain for another account, so it can't be added here. Ask F2B if it's yours." };
}

// ---------- Starting a setup ----------
type StartInput = { domain: string; buy: boolean; local?: string; name?: string; subdomain?: string };
export async function startSetup(ownerId: string, clientId: string, actor: string, kind: "inbox" | "marketing", input: StartInput) {
  await ensureClientEmailSchema();
  const ready = await readiness(ownerId);
  if (!ready.cloudflare) throw new Error("Email & domains isn't switched on yet. F2B has been told.");
  if (kind === "inbox" && !ready.microsoft) throw new Error("Professional inboxes aren't switched on yet. F2B has been told.");
  if (kind === "marketing" && !ready.resend) throw new Error("Marketing sending isn't switched on yet. F2B has been told.");
  const domain = cleanDomain(input.domain);
  if (!domain) throw new Error("Enter a domain like yourbusiness.ie.");
  const { currency } = await clientInfo(clientId);
  const price = await pricer(ownerId, clientId);
  let domainYear = 0, renewalUsd = 0, registrationUsd = 0;
  if (input.buy) {
    if (!ready.purchases) throw new Error("Buying domains isn't switched on yet. F2B has been told.");
    // Re-check on the server: never trust a price or availability sent from the browser.
    const [offer] = await registrar(await cloudflareToken(ownerId)).check([domain]);
    if (!offer?.available) throw new Error(`${domain} isn't available any more. Pick another.`);
    registrationUsd = offer.registrationCents / 100; renewalUsd = offer.renewalCents / 100;
    domainYear = price.domainYear(registrationUsd);
    const taken = await db().prepare("SELECT 1 FROM client_email_items WHERE owner_id=?1 AND domain=?2 AND buy=1 AND status <> 'removed' LIMIT 1").bind(ownerId, domain).first();
    if (taken) throw new Error(`${domain} is already being bought.`);
  } else {
    const allowed = await ownDomainAllowed(ownerId, clientId, domain);
    if (!allowed.ok) throw new Error(allowed.error);
  }
  let address = "", displayName = "", itemDomain = domain;
  if (kind === "inbox") {
    const local = cleanLocalPart(input.local);
    if (!local) throw new Error("Pick the first part of the address, like info or hello.");
    const name = splitName(input.name);
    if (!name.firstName) throw new Error("Add the name people will see when you email them.");
    address = `${local}@${domain}`; displayName = name.displayName;
    const dup = await db().prepare("SELECT 1 FROM client_email_items WHERE owner_id=?1 AND address=?2 AND status <> 'removed' LIMIT 1").bind(ownerId, address).first();
    if (dup) throw new Error(`${address} already exists.`);
  } else {
    itemDomain = marketingHost(domain, cleanSubdomain(input.subdomain) || "mail");
    const local = cleanLocalPart(input.local) || "hello";
    address = `${local}@${itemDomain}`; displayName = splitName(input.name).displayName;
    const dup = await db().prepare("SELECT 1 FROM client_email_items WHERE owner_id=?1 AND client_id=?2 AND kind='marketing' AND status <> 'removed' LIMIT 1").bind(ownerId, clientId).first();
    if (dup) throw new Error("This account already has a marketing sending domain. Remove it first to use another.");
  }
  const steps = stepsFor(kind, { buy: input.buy });
  const id = crypto.randomUUID(), at = now();
  const offer = { currency, domainYear, monthly: kind === "inbox" ? price.monthly() : 0, registrationUsd, renewalUsd, root: domain, approvedBy: actor, approvedAt: at };
  await db().prepare("INSERT INTO client_email_items (id, owner_id, client_id, kind, domain, address, display_name, buy, status, steps_json, offer_json, created_by, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,'setup',?9,?10,?11,?12,?12)")
    .bind(id, ownerId, clientId, kind, itemDomain, address, displayName, input.buy ? 1 : 0, JSON.stringify(steps), JSON.stringify(offer), actor.slice(0, 160), at).run();
  await advanceItem(ownerId, id, 3).catch(() => undefined);
  return id;
}

// ---------- Running steps ----------
async function loadRow(ownerId: string, id: string) { return db().prepare("SELECT * FROM client_email_items WHERE id=?1 AND owner_id=?2").bind(id, ownerId).first<Row>(); }
const rootOf = (r: Row) => String(parse<Row>(r.offer_json, {}).root || r.domain);

/** Runs up to `max` due steps in order for one setup. */
export async function advanceItem(ownerId: string, id: string, max = 2) {
  for (let i = 0; i < max; i += 1) {
    const r = await loadRow(ownerId, id);
    if (!r || r.status !== "setup") return;
    const steps = parse<SetupStep[]>(r.steps_json, []);
    const step = dueStep(steps);
    if (!step) return;
    let outcome: StepOutcome;
    try { outcome = await runStep(ownerId, r, step.key); }
    catch (e: any) { outcome = e?.waiting ? { waiting: true, message: e.message, retryInMinutes: 30 } : { ok: false, permanent: Boolean(e?.permanent), message: e instanceof Error ? e.message : String(e) }; }
    const next = applyOutcome(steps, step.key, outcome);
    const failed = next.steps.find((s) => s.status === "failed" || s.status === "stuck");
    await db().prepare("UPDATE client_email_items SET steps_json=?2, status=?3, last_error=?4, updated_at=?5 WHERE id=?1").bind(id, JSON.stringify(next.steps), next.status, failed ? failed.message.slice(0, 300) : "", now()).run();
    if (failed) {
      const settings = await getSettings(ownerId).catch(() => null);
      if (settings) await criticalAlert(ownerId, settings, `client-email:${id}:${failed.key}`, `Email setup needs you: ${r.address || r.domain}`, `${failed.label}: ${failed.message}`).catch(() => undefined);
    }
    if (!outcome.ok) return;
  }
}

async function runStep(ownerId: string, r: Row, key: string): Promise<StepOutcome> {
  const root = rootOf(r);
  const offer = parse<Row>(r.offer_json, {});
  switch (key) {
    case "purchase": {
      const reg = registrar(await cloudflareToken(ownerId));
      try {
        const result = await reg.register(root, { approval: { approvedBy: String(offer.approvedBy || ""), approvedAt: String(offer.approvedAt || ""), domains: [root] }, autoRenew: true });
        if (!result.alreadyOwned || !r.registered_at) {
          await db().prepare("UPDATE client_email_items SET registered_at=?2 WHERE id=?1").bind(r.id, now()).run();
          await logUsageEvent(db(), { id: `domain:${r.id}:${new Date().getUTCFullYear()}`, clientId: r.client_id, kind: "domain", units: 1, costUsd: Number(offer.registrationUsd || 0), provider: "Cloudflare Registrar", feature: `Domain ${root}`, actor: String(offer.approvedBy || "") });
        }
        return { ok: true, message: result.alreadyOwned ? "Already yours." : "Bought." };
      } catch (e: any) {
        if (e?.code === "purchases-disabled" || e?.code === "not-approved") return { waiting: true, message: e.message, retryInMinutes: 60 };
        throw e;
      }
    }
    case "zone": {
      const zone = await ensureZone(ownerId, root);
      await db().prepare("UPDATE client_email_items SET name_servers=?2 WHERE id=?1").bind(r.id, JSON.stringify(zone.nameServers || [])).run();
      if (zone.status === "active") return { ok: true, message: "Connected." };
      return r.buy ? { waiting: true, message: "Your new domain is being activated.", retryInMinutes: 10 }
        : { waiting: true, message: `Change your domain's nameservers to ${zone.nameServers.join(" and ")} where you bought it. We'll carry on by ourselves once that's done.`, retryInMinutes: 15 };
    }
    case "host-domain": { const host = await mailHost(ownerId, "microsoft"); await host.addDomain(root); return { ok: true, message: "Added." }; }
    case "host-verify": {
      const host = await mailHost(ownerId, "microsoft");
      const records = await host.verificationRecords(root);
      const zone = await findZone(ownerId, root);
      if (!zone) return { waiting: true, message: "Waiting for the domain to connect.", retryInMinutes: 10 };
      if (records[0]) await addRecords(ownerId, zone.id, [{ type: "TXT", name: root, content: records[0].content }]);
      try { await host.verifyDomain(root); return { ok: true, message: "Verified." }; }
      catch { return { waiting: true, message: "Waiting for the record to go live (usually a few minutes).", retryInMinutes: 5 }; }
    }
    case "mail-dns": {
      const host = await mailHost(ownerId, "microsoft");
      const service = await host.serviceRecords(root);
      const mx = service.filter((x) => x.type === "MX").map((x) => ({ host: x.content, priority: x.priority ?? 0 }));
      const { plan } = await planAndApply(ownerId, { domain: root, desired: { mx, spfIncludes: [host.spfInclude], dmarc: { policy: "none" } }, apply: true, actor: `client-email:${r.client_id}`, reason: "Professional inbox" });
      if (plan.conflicts.length) return { permanent: true, message: `This domain already gets email somewhere else (${plan.conflicts.map((c: Row) => c.found?.[0] || c.name).join(", ")}). F2B will sort it with you so nothing gets lost.` };
      const zone = await findZone(ownerId, root);
      const cname = service.filter((x) => x.type === "CNAME" && /autodiscover/i.test(x.name)).map((x) => ({ type: "CNAME", name: x.name.includes(".") ? x.name : `${x.name}.${root}`, content: x.content }));
      if (zone && cname.length) await addRecords(ownerId, zone.id, cname).catch(() => undefined);
      return { ok: true, message: "Email now points at your inbox." };
    }
    case "mailbox": {
      const host = await mailHost(ownerId, "microsoft");
      const name = splitName(r.display_name);
      const created = await host.createMailbox({ email: r.address, displayName: name.displayName, firstName: name.firstName, lastName: name.lastName, password: mailboxPassword() });
      await db().prepare("UPDATE client_email_items SET host_user_id=?2 WHERE id=?1").bind(r.id, String(created.id || created.userPrincipalName || r.address)).run();
      return { ok: true, message: "Created." };
    }
    case "license": {
      const host = await mailHost(ownerId, "microsoft");
      try { await host.assignSeat(r.host_user_id || r.address); }
      catch (e: any) {
        if (e?.waiting) {
          const settings = await getSettings(ownerId).catch(() => null);
          if (settings) await criticalAlert(ownerId, settings, "client-email:seats", "Buy one more Exchange Online seat", `A client inbox (${r.address}) is waiting for a free Microsoft 365 seat. Add one in the Microsoft admin centre and it finishes by itself.`).catch(() => undefined);
          return { waiting: true, message: "Almost there: Microsoft is getting your inbox licence ready.", retryInMinutes: 15 };
        }
        throw e;
      }
      await logUsageEvent(db(), { id: `mailbox:${r.id}:${monthKey()}`, clientId: r.client_id, kind: "mailbox", units: 1, provider: "Microsoft 365", feature: `Inbox ${r.address}`, actor: String(offer.approvedBy || "") });
      return { ok: true, message: "Licence on." };
    }
    case "ready": {
      const host = await mailHost(ownerId, "microsoft");
      return await host.mailboxReady(r.host_user_id || r.address) ? { ok: true, message: "Ready." } : { waiting: true, message: "Microsoft is creating the inbox (can take up to an hour).", retryInMinutes: 5 };
    }
    case "profile": {
      await applyProfile(ownerId, r);
      return { ok: true, message: "Done." };
    }
    case "sender": {
      const resend = createResendDomains(String(env.RESEND_API_KEY || ""));
      const domain = await resend.ensure(r.domain);
      const records = resendRecords(domain.records, r.domain);
      await db().prepare("UPDATE client_email_items SET resend_domain_id=?2, records_json=?3 WHERE id=?1").bind(r.id, domain.id, JSON.stringify(records.map(({ status: _s, ...x }) => x))).run();
      return { ok: true, message: "Registered." };
    }
    case "dns": {
      const zone = await findZone(ownerId, root);
      if (!zone) return { waiting: true, message: "Waiting for the domain to connect.", retryInMinutes: 10 };
      const wanted = parse<Row[]>(r.records_json, []).map((x) => ({ type: x.type, name: x.name, content: x.content, ...(x.priority !== undefined ? { priority: x.priority } : {}) }));
      // DMARC on the sending subdomain keeps receivers happy without touching the main domain's policy.
      wanted.push({ type: "TXT", name: `_dmarc.${r.domain}`, content: "v=DMARC1; p=none; aspf=r; adkim=r" });
      const result = await addRecords(ownerId, zone.id, wanted);
      if (result.conflicts.length) return { permanent: true, message: result.conflicts.map((c) => c.message).join(" ") };
      return { ok: true, message: "Records added." };
    }
    case "verify": {
      const resend = createResendDomains(String(env.RESEND_API_KEY || ""));
      const d = await resend.get(r.resend_domain_id);
      if (d.status === "verified") { senderCache.delete(`${ownerId}:${r.client_id}`); return { ok: true, message: "Verified." }; }
      if (d.status === "not_started" || d.status === "failed" || d.status === "temporary_failure") await resend.verify(r.resend_domain_id).catch(() => undefined);
      return { waiting: true, message: "Checking the records are live (usually under 30 minutes).", retryInMinutes: 5 };
    }
    default: return { permanent: true, message: `Unknown step ${key}.` };
  }
}

/** Creates only missing records. Anything already there that differs is reported, never overwritten. */
async function addRecords(ownerId: string, zoneId: string, wanted: Array<{ type: string; name: string; content: string; priority?: number }>) {
  const token = await cloudflareToken(ownerId);
  if (!token) throw new Error("The Cloudflare connection is missing.");
  const existing = await zoneRecords(ownerId, zoneId);
  const plan = missingRecords(wanted, existing);
  for (const rec of plan.create) {
    const response = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/dns_records`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ type: rec.type, name: rec.name, content: rec.content, ttl: 1, ...(rec.priority !== undefined ? { priority: rec.priority } : {}), ...(rec.type === "CNAME" ? { proxied: false } : {}) }), signal: AbortSignal.timeout(20_000) });
    const payload = await response.json().catch(() => ({})) as Row;
    if (!response.ok || payload?.success === false) throw new Error(`Cloudflare: ${String(payload?.errors?.[0]?.message || response.status).slice(0, 200)}`);
  }
  return plan;
}

// ---------- Name & photo ----------
const photoKey = (ownerId: string, id: string) => `client-email/${ownerId}/${id}`;
async function applyProfile(ownerId: string, r: Row) {
  const host = await mailHost(ownerId, "microsoft");
  const name = splitName(r.display_name);
  if (name.firstName) await host.updateName(r.host_user_id || r.address, { firstName: name.firstName, lastName: name.lastName });
  if (r.photo_type && env.BUCKET) {
    const obj = await env.BUCKET.get(photoKey(ownerId, r.id));
    if (obj) { await host.setPhoto(r.host_user_id || r.address, new Uint8Array(await obj.arrayBuffer()), r.photo_type); await db().prepare("UPDATE client_email_items SET photo_applied=1 WHERE id=?1").bind(r.id).run(); }
  }
}

export async function updateProfile(ownerId: string, clientId: string, id: string, input: { name?: string; photo?: { bytes: Uint8Array; type: string } }) {
  await ensureClientEmailSchema();
  const r = await loadRow(ownerId, id);
  if (!r || r.client_id !== clientId || r.kind !== "inbox") throw new Error("That inbox wasn't found.");
  if (input.name !== undefined) {
    const name = splitName(input.name);
    if (!name.firstName) throw new Error("Add a name.");
    await db().prepare("UPDATE client_email_items SET display_name=?2, updated_at=?3 WHERE id=?1").bind(id, name.displayName, now()).run();
  }
  if (input.photo) {
    if (!env.BUCKET) throw new Error("Photo storage isn't available.");
    if (!/^image\/(jpeg|png)$/.test(input.photo.type)) throw new Error("Use a JPG or PNG photo.");
    if (input.photo.bytes.byteLength > 4_000_000) throw new Error("That photo is too big (4 MB max).");
    await env.BUCKET.put(photoKey(ownerId, id), input.photo.bytes, { httpMetadata: { contentType: input.photo.type } });
    await db().prepare("UPDATE client_email_items SET photo_type=?2, photo_applied=0, updated_at=?3 WHERE id=?1").bind(id, input.photo.type, now()).run();
  }
  const fresh = await loadRow(ownerId, id);
  if (fresh?.status === "active") await applyProfile(ownerId, fresh);
}

export async function readPhoto(ownerId: string, clientId: string, id: string) {
  const r = await loadRow(ownerId, id);
  if (!r || r.client_id !== clientId || !r.photo_type || !env.BUCKET) return null;
  const obj = await env.BUCKET.get(photoKey(ownerId, id));
  return obj ? { body: obj.body, type: r.photo_type as string } : null;
}

/** Retry a stopped setup from the step that failed. */
export async function retryItem(ownerId: string, clientId: string, id: string) {
  const r = await loadRow(ownerId, id);
  if (!r || r.client_id !== clientId) throw new Error("That setup wasn't found.");
  const steps = parse<SetupStep[]>(r.steps_json, []).map((s) => s.status === "failed" || s.status === "stuck" ? { ...s, status: "pending" as const, attempts: 0, nextAt: "", message: "" } : s);
  await db().prepare("UPDATE client_email_items SET steps_json=?2, status='setup', last_error='', updated_at=?3 WHERE id=?1").bind(id, JSON.stringify(steps), now()).run();
  await advanceItem(ownerId, id, 3).catch(() => undefined);
}

/** Cancel a setup that hasn't finished. Live inboxes and bought domains are kept (F2B removes those by hand). */
export async function cancelItem(ownerId: string, clientId: string, id: string) {
  const r = await loadRow(ownerId, id);
  if (!r || r.client_id !== clientId) throw new Error("That setup wasn't found.");
  if (r.kind === "inbox" && (r.status === "active" || parse<SetupStep[]>(r.steps_json, []).some((s) => s.key === "license" && s.status === "done"))) throw new Error("This inbox is live. Ask F2B to close it so no emails are lost.");
  if (r.buy && r.registered_at) throw new Error("The domain is already bought, so this can't be cancelled here. Ask F2B.");
  await db().prepare("UPDATE client_email_items SET status='removed', updated_at=?2 WHERE id=?1").bind(id, now()).run();
  senderCache.delete(`${ownerId}:${clientId}`);
}

// ---------- Sending & receiving ----------
export async function activeInbox(ownerId: string, clientId: string) {
  if (!clientId) return null;
  await ensureClientEmailSchema();
  const r = await db().prepare("SELECT * FROM client_email_items WHERE owner_id=?1 AND client_id=?2 AND kind='inbox' AND status='active' ORDER BY created_at LIMIT 1").bind(ownerId, clientId).first<Row>();
  return r ? { id: String(r.id), address: String(r.address), displayName: String(r.display_name), userRef: String(r.host_user_id || r.address) } : null;
}

/** Sends a Conversations reply from the sub-account's own inbox (keeps the email thread together). */
export async function sendFromInbox(ownerId: string, inbox: { address: string; displayName: string; userRef: string }, m: { to: string; subject: string; text: string; html?: string; inReplyTo?: string }) {
  const host = await mailHost(ownerId, "microsoft");
  const messageId = newMessageId(inbox.address);
  const raw = buildMessage({ from: { name: inbox.displayName, email: inbox.address }, to: { email: m.to }, subject: m.subject, text: m.text, html: m.html, messageId, ...(m.inReplyTo ? { inReplyTo: m.inReplyTo, references: [m.inReplyTo] } : {}) });
  await host.sendMime(inbox.userRef, raw);
  return { messageId };
}

// Marketing "From" per sub-account, cached per isolate for 5 minutes (keeps D1 reads low on the campaign cron).
const senderCache = new Map<string, { at: number; value: { address: string; name: string; replyTo: string } | null }>();
export async function marketingSender(ownerId: string, clientId: string) {
  if (!clientId || !env.DB) return null;
  const key = `${ownerId}:${clientId}`;
  const hit = senderCache.get(key);
  if (hit && Date.now() - hit.at < 300_000) return hit.value;
  let value: { address: string; name: string; replyTo: string } | null = null;
  try {
    await ensureClientEmailSchema();
    // One read: the verified sending address, plus their inbox (if any) so replies reach a real mailbox.
    const rows = (await db().prepare("SELECT kind, address, display_name FROM client_email_items WHERE owner_id=?1 AND client_id=?2 AND status='active' ORDER BY created_at").bind(ownerId, clientId).all<Row>()).results || [];
    const m = rows.find((r) => r.kind === "marketing"), inbox = rows.find((r) => r.kind === "inbox");
    // No inbox yet: replies go to the business email on their profile (the sending sub-address has no mailbox).
    const profileEmail = m && !inbox ? String((await clientInfo(clientId)).client?.email || "").trim() : "";
    if (m) value = { address: String(m.address), name: String(m.display_name || ""), replyTo: inbox ? String(inbox.address) : /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(profileEmail) ? profileEmail : "" };
  } catch { value = null; }
  senderCache.set(key, { at: Date.now(), value });
  return value;
}
/** Where replies to marketing emails should go: the sub-account's inbox when it has one ("" = leave as is). */
export async function marketingReplyTo(ownerId: string, clientId: string) { return (await marketingSender(ownerId, clientId))?.replyTo || ""; }
/** "Name <address>" for a sub-account's verified marketing domain, or the fallback. */
export async function marketingFrom(ownerId: string, clientId: string, fallback: string, fromName = "") {
  const s = await marketingSender(ownerId, clientId);
  if (!s) return fallback;
  const name = (fromName || s.name).replace(/[<>"\r\n]/g, "").trim();
  return name ? `${name} <${s.address}>` : s.address;
}

/** New mail in each live inbox → the sub-account's Conversations (one chat per sender). */
async function pollInboxes(ownerId: string) {
  const rows = (await db().prepare("SELECT * FROM client_email_items WHERE owner_id=?1 AND kind='inbox' AND status='active' ORDER BY last_polled_at LIMIT 10").bind(ownerId).all<Row>()).results || [];
  if (!rows.length) return 0;
  await ensureConvTables();
  const host = await mailHost(ownerId, "microsoft");
  let received = 0;
  for (const r of rows) {
    try {
      const delta = await host.inboxDelta(r.host_user_id || r.address, r.delta_cursor || "");
      for (const m of delta.items) {
        if (!m.from || m.from === String(r.address).toLowerCase()) continue;
        if (m.messageId && await db().prepare("SELECT 1 FROM conv_messages WHERE owner_id=?1 AND twilio_sid=?2 LIMIT 1").bind(ownerId, m.messageId).first()) continue;
        let thread = await db().prepare("SELECT id FROM conv_threads WHERE owner_id=?1 AND channel='email' AND client_id=?2 AND contact=?3 ORDER BY last_at DESC LIMIT 1").bind(ownerId, r.client_id, m.from).first<{ id: string }>();
        if (!thread) {
          const tid = crypto.randomUUID(), at = now();
          await db().prepare("INSERT INTO conv_threads (id, owner_id, client_id, channel, our_number, contact, contact_name, bot_on, status, unread, last_at, last_preview, created_at) VALUES (?1,?2,?3,'email','email',?4,?5,0,'open',0,?6,'',?6)").bind(tid, ownerId, r.client_id, m.from, String(m.fromName || "").slice(0, 80), at).run();
          thread = { id: tid };
        }
        const body = `Subject: ${m.subject || "(no subject)"}\n\n${String(m.text || "").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim()}`;
        await addMessage(ownerId, thread.id, { direction: "in", sender: "customer", body, sid: m.messageId || "" });
        received += 1;
      }
      await db().prepare("UPDATE client_email_items SET delta_cursor=?2, last_polled_at=?3 WHERE id=?1").bind(r.id, delta.cursor || r.delta_cursor || "", now()).run();
    } catch (e) {
      await db().prepare("UPDATE client_email_items SET last_polled_at=?2, last_error=?3 WHERE id=?1").bind(r.id, now(), (e instanceof Error ? e.message : String(e)).slice(0, 300)).run();
    }
  }
  return received;
}

/** Latest customer email's Message-ID in a chat, so replies thread properly in their mail app. */
export async function lastInboundMessageId(ownerId: string, threadId: string) {
  const r = await db().prepare("SELECT twilio_sid FROM conv_messages WHERE owner_id=?1 AND thread_id=?2 AND direction='in' AND twilio_sid LIKE '<%' ORDER BY created_at DESC LIMIT 1").bind(ownerId, threadId).first<{ twilio_sid: string }>().catch(() => null);
  return r?.twilio_sid || "";
}

/** Once a month: each live inbox's monthly charge, and renewals for domains bought a year (or more) ago. */
async function monthlyBilling(ownerId: string, date: Date) {
  const month = monthKey(date);
  const done = await db().prepare("SELECT v FROM client_email_meta WHERE k='billed-month'").first<{ v: string }>();
  if (done?.v === month) return;
  const rows = (await db().prepare("SELECT * FROM client_email_items WHERE owner_id=?1 AND (status='active' OR (buy=1 AND registered_at <> '')) AND status <> 'removed'").bind(ownerId).all<Row>()).results || [];
  for (const r of rows) {
    if (r.kind === "inbox" && r.status === "active") await logUsageEvent(db(), { id: `mailbox:${r.id}:${month}`, clientId: r.client_id, kind: "mailbox", units: 1, provider: "Microsoft 365", feature: `Inbox ${r.address}` });
    if (r.buy && r.registered_at && renewalDue(r.registered_at, date)) {
      const offer = parse<Row>(r.offer_json, {});
      await logUsageEvent(db(), { id: `domain:${r.id}:${date.getUTCFullYear()}`, clientId: r.client_id, kind: "domain", units: 1, costUsd: Number(offer.renewalUsd || offer.registrationUsd || 0), provider: "Cloudflare Registrar", feature: `Domain renewal ${rootOf(r)}` });
    }
  }
  await db().prepare("INSERT INTO client_email_meta (k, v) VALUES ('billed-month', ?1) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(month).run();
}

/** Cron (every 5 minutes): move setups along, pull new mail into Conversations, monthly charges. */
export async function processClientEmail(date = new Date()) {
  if (!env.DB) return;
  try { await ensureClientEmailSchema(); } catch { return; }
  const owner = await db().prepare("SELECT owner_id FROM workspace_documents WHERE id='f2b-agency'").first<{ owner_id: string }>();
  const ownerId = String(owner?.owner_id || "");
  if (!ownerId) return;
  const setups = (await db().prepare("SELECT id FROM client_email_items WHERE status='setup' AND owner_id=?1 ORDER BY updated_at LIMIT 8").bind(ownerId).all<{ id: string }>()).results || [];
  for (const s of setups) await advanceItem(ownerId, s.id, 2).catch(() => undefined);
  await pollInboxes(ownerId).catch(() => undefined);
  await monthlyBilling(ownerId, date).catch(() => undefined);
}
