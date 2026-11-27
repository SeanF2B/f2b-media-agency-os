// SEO listings & backlinks — server side: credentials (server only), provider calls, scheduled job, storage.
//
// MVP scope (by design): read-only checks, comparisons and task creation. No paid orders or listing edits are made
// by the bot; those are routed to people as tasks/approvals with the proposed action and cost.
import { env } from "cloudflare:workers";
import { decryptAiCredential } from "@/lib/ai-credentials";
import { dataForSeoCredentials } from "@/lib/dataforseo-credentials";
import { parseDataForSeoBacklinkItems, parseDataForSeoBacklinkSummary } from "@/lib/dataforseo-backlinks";
import { SEO_LISTINGS_STATEMENTS } from "./schema";
import {
  budgetDecision, canSubmitToDirectory, checkPeriodKey, normaliseDirectory, classifyFreshness, diffBacklinks, diffListings, htmlLinksTo, htmlShowsBusiness, idempotencyKey,
  monthlySummary, newDrafts, nextCheckAt, parseCitationTrackerResults, resolveRecheck, retryAt, safePublicUrl, untrustedText,
  type ProviderBacklink, type RunState, type StoredBacklink, type StoredListing, type WorkItemDraft,
} from "./engine";

const BL_LEGACY = "https://tools.brightlocal.com/seo-tools/api";
const DFS = "https://api.dataforseo.com/v3/backlinks";
const CLIENTS_PER_TICK = 2;
const LEASE_MS = 10 * 60_000;
const RECHECKS_PER_RUN = 5;
const PAGE_BYTES = 1_500_000;

export type Profile = {
  ownerId: string; clientId: string;
  business: { name?: string; address?: string; city?: string; postcode?: string; country?: string; phone?: string; category?: string };
  website: string;
  providerIds: { brightlocalLocationId?: string; brightlocalCtReportId?: string; brightlocalCbCampaignIds?: string[] };
  authorisedAccounts: Array<{ label: string; note?: string }>;
  scope: { listings: boolean; backlinks: boolean; autoCorrections: boolean };
  monthlyBudgetUsd: number; approvalThresholdUsd: number; frequency: "daily" | "weekly" | "monthly";
  paused: boolean; nextCheckAt: string | null; lastSuccessListingsAt: string | null; lastSuccessBacklinksAt: string | null;
};

function db(): D1Database {
  if (!env.DB) throw new Error("The workspace database is not available.");
  return env.DB;
}

let schemaReady: Promise<void> | null = null;
export function ensureSeoListingsSchema(): Promise<void> {
  if (!schemaReady) {
    const d = db();
    schemaReady = d.batch(SEO_LISTINGS_STATEMENTS.map((s) => d.prepare(s))).then(() => undefined).catch((error: unknown) => { schemaReady = null; throw error; });
  }
  return schemaReady;
}

const parse = <T,>(value: string | null | undefined, fallback: T): T => { try { return value ? JSON.parse(value) as T : fallback; } catch { return fallback; } };
const iso = () => new Date().toISOString();

// ------------------------------------------------------------------ credentials (never sent to the browser)

/** BrightLocal API key (+ optional secret for legacy signed calls). Worker secrets win; else Settings → APIs "BrightLocal" ("key" or "key:secret"). */
export async function brightLocalCredentials(ownerId: string): Promise<{ key: string; secret: string } | null> {
  const e = env as unknown as Record<string, string | undefined>;
  if (e.BRIGHTLOCAL_API_KEY) return { key: e.BRIGHTLOCAL_API_KEY, secret: e.BRIGHTLOCAL_API_SECRET || "" };
  try {
    const row = await db().prepare("SELECT encrypted_key, key_iv FROM agency_custom_api_keys WHERE owner_id = ?1 AND lower(replace(label, ' ', '')) IN ('brightlocal', 'brightlocalapi', 'brightlocalapikey') ORDER BY updated_at DESC LIMIT 1")
      .bind(ownerId).first<{ encrypted_key: string; key_iv: string }>();
    if (!row) return null;
    const value = String(await decryptAiCredential(row.key_iv, row.encrypted_key) || "").trim();
    const [key, secret = ""] = value.split(/\s*[:|]\s*/);
    return key ? { key, secret } : null;
  } catch { return null; }
}

async function hmacSha1Base64(secret: string, message: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(message)));
  return btoa(String.fromCharCode(...sig));
}

let lastBrightLocalCall = 0;
/** Legacy BrightLocal GET with key (+ signature when a secret is saved), rate-limited and retried on 429/5xx. */
export async function brightLocalLegacyGet(creds: { key: string; secret: string }, path: string, params: Record<string, string>): Promise<{ ok: boolean; status: number; body: unknown; error: string }> {
  const query = new URLSearchParams({ "api-key": creds.key, ...params });
  if (creds.secret) { const expires = String(Math.floor(Date.now() / 1000) + 1800); query.set("expires", expires); query.set("sig", await hmacSha1Base64(creds.secret, creds.key + expires)); }
  for (let attempt = 0; attempt < 3; attempt++) {
    const wait = Math.max(0, lastBrightLocalCall + 700 - Date.now()); if (wait) await new Promise((r) => setTimeout(r, wait));
    lastBrightLocalCall = Date.now();
    try {
      const res = await fetch(`${BL_LEGACY}${path}?${query}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
      const body = await res.json().catch(() => null) as Record<string, unknown> | null;
      if ((res.status === 429 || res.status >= 500) && attempt < 2) { await new Promise((r) => setTimeout(r, 1500 * (attempt + 1))); continue; }
      const errors = body && typeof body === "object" ? (body.errors ?? (body.response as Record<string, unknown> | undefined)?.errors) : null;
      const errorText = errors ? untrustedText(typeof errors === "string" ? errors : JSON.stringify(errors), 200) : "";
      return { ok: res.ok && !errorText && Boolean(body), status: res.status, body, error: errorText || (res.ok ? "" : `HTTP ${res.status}`) };
    } catch (error) {
      if (attempt < 2) continue;
      return { ok: false, status: 0, body: null, error: error instanceof Error && error.name === "TimeoutError" ? "BrightLocal timed out" : "BrightLocal unreachable" };
    }
  }
  return { ok: false, status: 0, body: null, error: "BrightLocal unreachable" };
}

/** Free, read-only connection test (lists Citation Tracker reports). */
export async function testBrightLocal(creds: { key: string; secret: string }): Promise<{ ok: boolean; message: string; reports: Array<{ reportId: string; locationId: string; name: string }> }> {
  const r = await brightLocalLegacyGet(creds, "/v2/ct/get-all", {});
  if (!r.ok) return { ok: false, message: r.status === 401 || /api key/i.test(r.error) ? "BrightLocal rejected the API key (or the key isn't enabled for Citation Tracker). If your account has an API secret, save it as key:secret." : `BrightLocal: ${r.error || "no response"}`, reports: [] };
  const root = ((r.body as Record<string, unknown>)?.response ?? r.body) as Record<string, unknown>;
  const list = Array.isArray(root?.results) ? root.results as Array<Record<string, unknown>> : [];
  return { ok: true, message: `Connected. ${list.length} Citation Tracker report${list.length === 1 ? "" : "s"} found.`, reports: list.slice(0, 200).map((x) => ({ reportId: untrustedText(x["report-id"] ?? x.report_id, 20), locationId: untrustedText(x["location-id"] ?? x.location_id, 20), name: untrustedText(x["report-name"] ?? x.name ?? x["business-type"], 80) })) };
}

// ------------------------------------------------------------------ external page checks (untrusted content)

/** Fetch a public page as untrusted text (size/time capped). null = inconclusive (blocked, timed out, not HTML). */
async function fetchPage(url: string): Promise<string | null> {
  const safe = safePublicUrl(url); if (!safe) return null;
  try {
    const res = await fetch(safe, { redirect: "follow", headers: { "User-Agent": "F2B-Listing-Check/1.0 (+https://f2bmedia.com)", Accept: "text/html" }, signal: AbortSignal.timeout(10_000) });
    if (res.status === 404 || res.status === 410) return ""; // definitely gone
    if (!res.ok || !/html/i.test(res.headers.get("content-type") || "")) return null;
    const reader = res.body?.getReader(); if (!reader) return null;
    let size = 0; const parts: Uint8Array[] = [];
    while (size < PAGE_BYTES) { const { done, value } = await reader.read(); if (done || !value) break; parts.push(value); size += value.length; }
    reader.cancel().catch(() => undefined);
    const all = new Uint8Array(Math.min(size, PAGE_BYTES)); let offset = 0;
    for (const part of parts) { const room = all.length - offset; if (room <= 0) break; all.set(part.subarray(0, room), offset); offset += Math.min(part.length, room); }
    return new TextDecoder().decode(all);
  } catch { return null; }
}

// ------------------------------------------------------------------ storage

type ProfileRow = Record<string, unknown>;
function toProfile(r: ProfileRow): Profile {
  return {
    ownerId: String(r.owner_id), clientId: String(r.client_id),
    business: parse(r.business_json as string, {}), website: String(r.website || ""),
    providerIds: parse(r.provider_ids_json as string, {}), authorisedAccounts: parse(r.authorised_accounts_json as string, []),
    scope: { listings: true, backlinks: true, autoCorrections: false, ...parse(r.scope_json as string, {}) },
    monthlyBudgetUsd: Number(r.monthly_budget_usd || 0), approvalThresholdUsd: Number(r.approval_threshold_usd || 0),
    frequency: (["daily", "weekly", "monthly"].includes(String(r.frequency)) ? r.frequency : "weekly") as Profile["frequency"],
    paused: Number(r.paused) === 1, nextCheckAt: (r.next_check_at as string) || null,
    lastSuccessListingsAt: (r.last_success_listings_at as string) || null, lastSuccessBacklinksAt: (r.last_success_backlinks_at as string) || null,
  };
}

export async function getProfile(ownerId: string, clientId: string): Promise<Profile | null> {
  await ensureSeoListingsSchema();
  const r = await db().prepare("SELECT * FROM seo_client_profiles WHERE owner_id = ?1 AND client_id = ?2").bind(ownerId, clientId).first<ProfileRow>();
  return r ? toProfile(r) : null;
}

export async function saveProfile(ownerId: string, clientId: string, input: Partial<Profile>): Promise<Profile> {
  await ensureSeoListingsSchema();
  const prior = await getProfile(ownerId, clientId);
  const now = iso();
  const clean = (v: unknown, n = 200) => untrustedText(v, n);
  const business = Object.fromEntries(Object.entries({ ...(prior?.business || {}), ...(input.business || {}) }).map(([k, v]) => [k, clean(v)]));
  const providerIds = { ...(prior?.providerIds || {}), ...(input.providerIds || {}) };
  const ids = { brightlocalLocationId: clean(providerIds.brightlocalLocationId, 20).replace(/\D/g, ""), brightlocalCtReportId: clean(providerIds.brightlocalCtReportId, 20).replace(/\D/g, ""), brightlocalCbCampaignIds: (Array.isArray(providerIds.brightlocalCbCampaignIds) ? providerIds.brightlocalCbCampaignIds : []).map((x) => clean(x, 20).replace(/\D/g, "")).filter(Boolean).slice(0, 20) };
  const accounts = (input.authorisedAccounts ?? prior?.authorisedAccounts ?? []).slice(0, 30).map((a) => ({ label: clean(a?.label, 80), note: clean(a?.note, 200) })).filter((a) => a.label);
  const scope = { listings: true, backlinks: true, autoCorrections: false, ...(prior?.scope || {}), ...(input.scope || {}) };
  const money = (v: unknown, d: number) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n < 100_000 ? Math.round(n * 100) / 100 : d; };
  const frequency = ["daily", "weekly", "monthly"].includes(String(input.frequency)) ? input.frequency! : prior?.frequency || "weekly";
  const website = safePublicUrl(input.website ?? prior?.website ?? "") || "";
  const paused = input.paused ?? prior?.paused ?? false;
  await db().prepare(`INSERT INTO seo_client_profiles (owner_id, client_id, business_json, website, provider_ids_json, authorised_accounts_json, scope_json, monthly_budget_usd, approval_threshold_usd, frequency, paused, next_check_at, created_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13)
    ON CONFLICT(owner_id, client_id) DO UPDATE SET business_json = excluded.business_json, website = excluded.website, provider_ids_json = excluded.provider_ids_json, authorised_accounts_json = excluded.authorised_accounts_json, scope_json = excluded.scope_json, monthly_budget_usd = excluded.monthly_budget_usd, approval_threshold_usd = excluded.approval_threshold_usd, frequency = excluded.frequency, paused = excluded.paused, next_check_at = COALESCE(seo_client_profiles.next_check_at, excluded.next_check_at), updated_at = excluded.updated_at`)
    .bind(ownerId, clientId, JSON.stringify(business), website, JSON.stringify(ids), JSON.stringify(accounts), JSON.stringify({ listings: Boolean(scope.listings), backlinks: Boolean(scope.backlinks), autoCorrections: false /* MVP: corrections are never automatic */ }),
      money(input.monthlyBudgetUsd, prior?.monthlyBudgetUsd ?? 0), money(input.approvalThresholdUsd, prior?.approvalThresholdUsd ?? 0), frequency, paused ? 1 : 0, now, now).run();
  await log(ownerId, clientId, "user", prior ? "profile.update" : "profile.create", { ok: true, detail: paused !== prior?.paused ? `paused=${paused}` : "" });
  return (await getProfile(ownerId, clientId))!;
}

async function log(ownerId: string, clientId: string, actor: string, action: string, o: { ok: boolean; costUsd?: number | null; error?: string; detail?: string; idempotencyKey?: string }): Promise<boolean> {
  try {
    const r = await db().prepare("INSERT OR IGNORE INTO seo_action_log (log_id, owner_id, client_id, actor, action, idempotency_key, cost_usd, ok, error, detail, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)")
      .bind(crypto.randomUUID(), ownerId, clientId, actor.slice(0, 120), action.slice(0, 80), o.idempotencyKey || null, o.costUsd ?? null, o.ok ? 1 : 0, untrustedText(o.error || "", 300), untrustedText(o.detail || "", 500), iso()).run();
    return r.meta.changes === 1;
  } catch { return false; }
}

async function openKeys(ownerId: string, clientId: string): Promise<string[]> {
  const r = await db().prepare("SELECT dedupe_key FROM seo_work_items WHERE owner_id = ?1 AND client_id = ?2 AND open = 1").bind(ownerId, clientId).all<{ dedupe_key: string }>();
  return (r.results || []).map((x) => x.dedupe_key);
}

async function addItems(ownerId: string, clientId: string, drafts: WorkItemDraft[], extra: { proposedAction?: unknown; costUsd?: number | null } = {}): Promise<number> {
  const fresh = newDrafts(drafts, await openKeys(ownerId, clientId));
  if (!fresh.length) return 0;
  const now = iso();
  const d = db();
  await d.batch(fresh.map((t) => d.prepare("INSERT OR IGNORE INTO seo_work_items (item_id, owner_id, client_id, kind, status, dedupe_key, title, detail, proposed_action_json, cost_usd, open, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1, ?11, ?11)")
    .bind(crypto.randomUUID(), ownerId, clientId, t.kind, t.status, t.dedupeKey, untrustedText(t.title, 160), untrustedText(t.detail, 1000), JSON.stringify(extra.proposedAction || {}), extra.costUsd ?? null, now)));
  return fresh.length;
}

async function closeItems(ownerId: string, clientId: string, keys: string[], note: string, actor = "bot") {
  if (!keys.length) return;
  const d = db(); const now = iso();
  await d.batch(keys.map((k) => d.prepare("UPDATE seo_work_items SET open = 0, status = 'done', resolved_at = ?4, resolved_by = ?5, detail = detail || ?6, updated_at = ?4 WHERE owner_id = ?1 AND client_id = ?2 AND dedupe_key = ?3 AND open = 1").bind(ownerId, clientId, k, now, actor, `\n\nClosed: ${note}`)));
}

async function startRun(p: Profile, kind: "listings" | "backlinks", trigger: string, provider: string, attempt: number): Promise<string> {
  const id = crypto.randomUUID();
  await db().prepare("INSERT INTO seo_check_runs (run_id, owner_id, client_id, kind, trigger, state, provider, attempt, started_at) VALUES (?1, ?2, ?3, ?4, ?5, 'failed', ?6, ?7, ?8)").bind(id, p.ownerId, p.clientId, kind, trigger, provider, attempt, iso()).run();
  return id;
}
async function finishRun(runId: string, state: RunState, o: { reportAt?: string | null; costUsd?: number | null; error?: string; summary?: unknown }) {
  await db().prepare("UPDATE seo_check_runs SET state = ?2, provider_report_at = ?3, cost_usd = ?4, error = ?5, summary_json = ?6, finished_at = ?7 WHERE run_id = ?1")
    .bind(runId, state, o.reportAt ?? null, o.costUsd ?? null, untrustedText(o.error || "", 300), JSON.stringify(o.summary || {}), iso()).run();
}

async function spentThisMonth(ownerId: string, clientId: string): Promise<number> {
  const r = await db().prepare("SELECT COALESCE(SUM(cost_usd), 0) AS s FROM seo_check_runs WHERE owner_id = ?1 AND client_id = ?2 AND started_at >= ?3").bind(ownerId, clientId, `${iso().slice(0, 7)}-01`).first<{ s: number }>();
  return Number(r?.s || 0);
}

// ------------------------------------------------------------------ listings check (BrightLocal Citation Tracker, read-only)

async function runListings(p: Profile, trigger: string, attempt: number): Promise<"ok" | "failed" | "skipped"> {
  const reportId = p.providerIds.brightlocalCtReportId;
  if (!reportId) return "skipped";
  const creds = await brightLocalCredentials(p.ownerId);
  if (!creds) { await addItems(p.ownerId, p.clientId, [{ kind: "provider_failure", dedupeKey: "provider:brightlocal:missing", title: "Connect BrightLocal", detail: "A Citation Tracker report is set for this client, but no BrightLocal API key is saved. Add it in Settings → APIs.", status: "needs_action" }]); return "skipped"; }
  const runId = await startRun(p, "listings", trigger, "brightlocal_ct", attempt);
  const r = await brightLocalLegacyGet(creds, "/v2/ct/get-results", { "report-id": reportId });
  const parsed = r.ok ? parseCitationTrackerResults(r.body) : null;
  if (!parsed) {
    const error = r.error || "Citation Tracker returned data in an unexpected shape";
    await finishRun(runId, "failed", { error });
    await log(p.ownerId, p.clientId, "bot", "listings.check", { ok: false, error });
    if (!retryAt(attempt + 1, new Date())) await addItems(p.ownerId, p.clientId, [{ kind: "provider_failure", dedupeKey: "provider:brightlocal:ct", title: "Directory listings check keeps failing", detail: `BrightLocal Citation Tracker report ${reportId}: ${error}. Shown data is from the last successful check.`, status: "needs_action" }]);
    return "failed";
  }
  const prev = await db().prepare("SELECT provider_report_at FROM seo_check_runs WHERE owner_id = ?1 AND client_id = ?2 AND kind = 'listings' AND state IN ('fresh','stale') ORDER BY started_at DESC LIMIT 1").bind(p.ownerId, p.clientId).first<{ provider_report_at: string | null }>();
  const freshness = classifyFreshness(parsed.reportAt, prev?.provider_report_at ?? null);
  const checkedAt = iso();
  await closeItems(p.ownerId, p.clientId, ["provider:brightlocal:ct", "provider:brightlocal:missing"], "listings check succeeded");
  if (freshness === "stale") {
    await finishRun(runId, "stale", { reportAt: parsed.reportAt ?? prev?.provider_report_at ?? null, costUsd: null, summary: { citations: parsed.citations.length, note: "Citation Tracker hasn't produced a newer report; nothing compared." } });
    await db().prepare("UPDATE seo_client_profiles SET last_success_listings_at = ?3 WHERE owner_id = ?1 AND client_id = ?2").bind(p.ownerId, p.clientId, checkedAt).run();
    await log(p.ownerId, p.clientId, "bot", "listings.check", { ok: true, detail: "stale report" });
    return "ok";
  }
  const prevRows = await db().prepare("SELECT directory, status, listing_url, nap_match, provider_status, evidence_source, evidence_at, submitted_at FROM seo_listings WHERE owner_id = ?1 AND client_id = ?2").bind(p.ownerId, p.clientId).all<Record<string, unknown>>();
  const previous: StoredListing[] = (prevRows.results || []).map((x) => ({ directory: String(x.directory), status: x.status as StoredListing["status"], listingUrl: String(x.listing_url || ""), napMatch: x.nap_match == null ? null : Number(x.nap_match) === 1, providerStatus: String(x.provider_status || ""), evidenceSource: String(x.evidence_source || ""), evidenceAt: (x.evidence_at as string) || null, submittedAt: (x.submitted_at as string) || null }));
  const diff = diffListings(previous, parsed.citations, checkedAt);
  const d = db();
  if (diff.upserts.length) await d.batch(diff.upserts.map((u) => d.prepare(`INSERT INTO seo_listings (owner_id, client_id, directory, status, listing_url, nap_match, authority, provider_status, evidence_source, evidence_at, evidence_note, submitted_at, first_seen_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13)
    ON CONFLICT(owner_id, client_id, directory) DO UPDATE SET status = excluded.status, listing_url = excluded.listing_url, nap_match = excluded.nap_match, authority = excluded.authority, provider_status = excluded.provider_status, evidence_source = excluded.evidence_source, evidence_at = excluded.evidence_at, evidence_note = excluded.evidence_note, updated_at = excluded.updated_at`)
    .bind(p.ownerId, p.clientId, u.directory, u.status, u.listingUrl, u.napMatch == null ? null : u.napMatch ? 1 : 0, u.authority, u.providerStatus, u.evidenceSource, u.evidenceAt, u.evidenceNote, u.submittedAt, checkedAt)));
  // Tasks resolved by this fresh report: mismatches now matching, missing listings that came back.
  const nowMatching = diff.upserts.filter((u) => u.napMatch === true).map((u) => `nap:${u.directory}`);
  const back = diff.upserts.filter((u) => u.status === "verified_live").map((u) => `listing-missing:${u.directory}`);
  await closeItems(p.ownerId, p.clientId, [...nowMatching, ...back], "Citation Tracker now reports this listing as correct/live");
  const created = await addItems(p.ownerId, p.clientId, diff.tasks);
  // Recheck "missing" listings directly (free page check). Found → evidence; never mark lost from one report.
  for (const directory of diff.disappeared.slice(0, RECHECKS_PER_RUN)) {
    const prior = previous.find((x) => x.directory === directory); if (!prior?.listingUrl) continue;
    const html = await fetchPage(prior.listingUrl);
    if (html && htmlShowsBusiness(html, p.business)) {
      await d.prepare("UPDATE seo_listings SET evidence_source = 'page_check', evidence_at = ?4, evidence_note = 'Listing page still shows the business (direct page check)', updated_at = ?4 WHERE owner_id = ?1 AND client_id = ?2 AND directory = ?3").bind(p.ownerId, p.clientId, directory, iso()).run();
      await closeItems(p.ownerId, p.clientId, [`listing-missing:${directory}`], "direct page check found the listing");
    }
  }
  await finishRun(runId, "fresh", { reportAt: parsed.reportAt, costUsd: null, summary: { citations: parsed.citations.length, newlyLive: diff.newlyLive, disappeared: diff.disappeared, tasksCreated: created } });
  await d.prepare("UPDATE seo_client_profiles SET last_success_listings_at = ?3 WHERE owner_id = ?1 AND client_id = ?2").bind(p.ownerId, p.clientId, checkedAt).run();
  await log(p.ownerId, p.clientId, "bot", "listings.check", { ok: true, detail: `${parsed.citations.length} citations, ${created} new tasks` });
  return "ok";
}

// ------------------------------------------------------------------ backlinks check (DataForSEO, read-only, billed)

async function runBacklinks(p: Profile, trigger: string, attempt: number, periodKey: string): Promise<"ok" | "failed" | "skipped"> {
  let target = ""; try { target = new URL(p.website).hostname.replace(/^www\./, ""); } catch { return "skipped"; }
  const creds = await dataForSeoCredentials(db(), p.ownerId);
  if (!creds) { await addItems(p.ownerId, p.clientId, [{ kind: "provider_failure", dedupeKey: "provider:dataforseo:missing", title: "Connect DataForSEO", detail: "Backlink monitoring is on for this client but DataForSEO isn't connected (Operations → SEO).", status: "needs_action" }]); return "skipped"; }
  // Budget: estimate from the last successful run's reported cost.
  const last = await db().prepare("SELECT cost_usd FROM seo_check_runs WHERE owner_id = ?1 AND client_id = ?2 AND kind = 'backlinks' AND cost_usd IS NOT NULL ORDER BY started_at DESC LIMIT 1").bind(p.ownerId, p.clientId).first<{ cost_usd: number }>();
  const estimate = last ? Number(last.cost_usd) : null;
  const approvalKey = `approval:backlinks:${periodKey}`;
  const approved = await db().prepare("SELECT item_id FROM seo_work_items WHERE owner_id = ?1 AND client_id = ?2 AND dedupe_key = ?3 AND status = 'approved' AND open = 0 ORDER BY resolved_at DESC LIMIT 1").bind(p.ownerId, p.clientId, approvalKey).first<{ item_id: string }>();
  const decision = budgetDecision({ monthlyBudgetUsd: p.monthlyBudgetUsd, spentThisMonthUsd: await spentThisMonth(p.ownerId, p.clientId), estimateUsd: estimate, approvalThresholdUsd: p.approvalThresholdUsd });
  if (!decision.allowed && !approved) {
    await addItems(p.ownerId, p.clientId, [{ kind: "approval", dedupeKey: approvalKey, title: "Approve backlink check", detail: `${decision.reason} Proposed: one DataForSEO backlink check for ${target}.`, status: "needs_action" }], { proposedAction: { action: "DataForSEO backlink check", provider: "DataForSEO", target, costUsd: estimate, authorisation: "Owner/admin approval (outside agreed budget)" }, costUsd: estimate });
    const runId = await startRun(p, "backlinks", trigger, "dataforseo", attempt); await finishRun(runId, "skipped", { error: `Waiting for approval: ${decision.reason}` });
    return "skipped";
  }
  if (approved) await db().prepare("UPDATE seo_work_items SET status = 'done', detail = detail || ?4, updated_at = ?5 WHERE owner_id = ?1 AND client_id = ?2 AND item_id = ?3").bind(p.ownerId, p.clientId, approved.item_id, "\n\nApproval used for one check.", iso()).run();
  // Idempotency: one billed check per client per period per attempt; a duplicate tick is refused here.
  if (!(await log(p.ownerId, p.clientId, "bot", "backlinks.check.claim", { ok: true, idempotencyKey: idempotencyKey(p.clientId, `backlinks:${trigger}:a${attempt}`, periodKey) }))) return "skipped";
  const runId = await startRun(p, "backlinks", trigger, "dataforseo", attempt);
  const auth = `Basic ${btoa(`${creds.login}:${creds.password}`)}`;
  const call = async (path: string, body: unknown) => { const res = await fetch(`${DFS}/${path}`, { method: "POST", headers: { Authorization: auth, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) }); if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.json() as Promise<unknown>; };
  const common = { target, include_subdomains: true, exclude_internal_backlinks: true, backlinks_status_type: "all" };
  const [sumR, itemsR] = await Promise.allSettled([call("summary/live", [{ ...common, internal_list_limit: 10 }]), call("backlinks/live", [{ ...common, limit: 100, order_by: ["rank,desc"] }])]);
  const summary = sumR.status === "fulfilled" ? parseDataForSeoBacklinkSummary(sumR.value) : null;
  const items = itemsR.status === "fulfilled" ? parseDataForSeoBacklinkItems(itemsR.value) : null;
  const costs = [summary?.cost, items?.cost].filter((c): c is number => typeof c === "number");
  const cost = costs.length ? costs.reduce((a, b) => a + b, 0) : null;
  if (!summary || !items) {
    const error = sumR.status === "rejected" ? String(sumR.reason?.message || sumR.reason) : itemsR.status === "rejected" ? String(itemsR.reason?.message || itemsR.reason) : "DataForSEO returned no usable data";
    await finishRun(runId, "failed", { error, costUsd: cost });
    await log(p.ownerId, p.clientId, "bot", "backlinks.check", { ok: false, error, costUsd: cost });
    if (!retryAt(attempt + 1, new Date())) await addItems(p.ownerId, p.clientId, [{ kind: "provider_failure", dedupeKey: "provider:dataforseo:backlinks", title: "Backlink check keeps failing", detail: `DataForSEO: ${error}. Shown data is from the last successful check.`, status: "needs_action" }]);
    return "failed";
  }
  const checkedAt = iso();
  const current: ProviderBacklink[] = items.items.map((x) => ({ urlFrom: safePublicUrl(x.urlFrom), urlTo: safePublicUrl(x.urlTo), domainFrom: untrustedText(x.domainFrom, 253), anchor: untrustedText(x.anchor || "", 200), dofollow: x.dofollow, isLost: x.isLost })).filter((x) => x.urlFrom && x.urlTo);
  const prevRows = await db().prepare("SELECT url_from, url_to, domain_from, state, suspected_at, recheck_count FROM seo_backlinks WHERE owner_id = ?1 AND client_id = ?2 AND state != 'confirmed_lost'").bind(p.ownerId, p.clientId).all<Record<string, unknown>>();
  const previous: StoredBacklink[] = (prevRows.results || []).map((x) => ({ urlFrom: String(x.url_from), urlTo: String(x.url_to), domainFrom: String(x.domain_from), state: x.state as StoredBacklink["state"], suspectedAt: (x.suspected_at as string) || null, recheckCount: Number(x.recheck_count || 0) }));
  const diff = diffBacklinks(previous, current, checkedAt);
  const d = db();
  const anchors = new Map(current.map((c) => [`${c.urlFrom}→${c.urlTo}`, c]));
  if (diff.upserts.length) await d.batch(diff.upserts.map((u) => { const c = anchors.get(`${u.urlFrom}→${u.urlTo}`); return d.prepare(`INSERT INTO seo_backlinks (owner_id, client_id, url_from, url_to, domain_from, anchor, dofollow, state, suspected_at, recheck_count, evidence_source, evidence_at, first_seen_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'dataforseo', ?11, ?11, ?11)
    ON CONFLICT(owner_id, client_id, url_from, url_to) DO UPDATE SET anchor = excluded.anchor, dofollow = excluded.dofollow, state = excluded.state, suspected_at = excluded.suspected_at, recheck_count = excluded.recheck_count, evidence_source = 'dataforseo', evidence_at = excluded.evidence_at, updated_at = excluded.updated_at`)
    .bind(p.ownerId, p.clientId, u.urlFrom, u.urlTo, u.domainFrom, c?.anchor || "", c?.dofollow == null ? null : c.dofollow ? 1 : 0, u.state, u.suspectedAt, u.recheckCount, checkedAt); }));
  let created = await addItems(p.ownerId, p.clientId, diff.tasks);
  // Recheck suspected losses with a direct page fetch (free). Inconclusive fetches never confirm a loss.
  for (const link of diff.recheckDue.slice(0, RECHECKS_PER_RUN)) {
    const html = await fetchPage(link.urlFrom);
    const found = html === null ? null : html === "" ? false : htmlLinksTo(html, target);
    const outcome = resolveRecheck(link, found);
    await d.prepare("UPDATE seo_backlinks SET state = ?5, recheck_count = ?6, evidence_source = 'page_check', evidence_at = ?7, updated_at = ?7 WHERE owner_id = ?1 AND client_id = ?2 AND url_from = ?3 AND url_to = ?4").bind(p.ownerId, p.clientId, link.urlFrom, link.urlTo, outcome.state, outcome.recheckCount, iso()).run();
    if (outcome.closeSuspectedTask) await closeItems(p.ownerId, p.clientId, [`link-suspected:${link.urlFrom}`], found ? "page recheck found the link" : "confirmed lost after recheck");
    if (outcome.task) created += await addItems(p.ownerId, p.clientId, [outcome.task]);
  }
  await closeItems(p.ownerId, p.clientId, ["provider:dataforseo:backlinks", "provider:dataforseo:missing"], "backlink check succeeded");
  await finishRun(runId, "fresh", { reportAt: checkedAt, costUsd: cost, summary: { summary: summary.summary, sampleSize: current.length, suspected: diff.suspected.length, tasksCreated: created } });
  await d.prepare("UPDATE seo_client_profiles SET last_success_backlinks_at = ?3 WHERE owner_id = ?1 AND client_id = ?2").bind(p.ownerId, p.clientId, checkedAt).run();
  await log(p.ownerId, p.clientId, "bot", "backlinks.check", { ok: true, costUsd: cost, detail: `${current.length} links in sample, ${diff.suspected.length} suspected lost` });
  return "ok";
}

// ------------------------------------------------------------------ orchestration

export async function runClientChecks(p: Profile, trigger: "schedule" | "manual", only?: "listings" | "backlinks"): Promise<{ listings?: string; backlinks?: string }> {
  if (p.paused) return {};
  const now = new Date();
  const periodKey = trigger === "manual" ? `m${now.toISOString().slice(0, 16)}` : checkPeriodKey(p.frequency, now);
  const attemptRow = await db().prepare("SELECT COUNT(*) AS n FROM seo_check_runs WHERE owner_id = ?1 AND client_id = ?2 AND state = 'failed' AND started_at >= ?3").bind(p.ownerId, p.clientId, new Date(now.getTime() - 12 * 3_600_000).toISOString()).first<{ n: number }>();
  const attempt = Math.min(4, Number(attemptRow?.n || 0) + 1);
  const out: { listings?: string; backlinks?: string } = {};
  if (p.scope.listings && only !== "backlinks") out.listings = await runListings(p, trigger, attempt).catch((e) => { console.error("seo listings", e); return "failed"; });
  if (p.scope.backlinks && only !== "listings") out.backlinks = await runBacklinks(p, trigger, attempt, periodKey).catch((e) => { console.error("seo backlinks", e); return "failed"; });
  return out;
}

/** 5-minute cron: claim up to two due, unpaused clients (lease prevents double runs), run read-only checks, reschedule. */
export async function processSeoListings(now = new Date()): Promise<void> {
  if (!env.DB) return;
  await ensureSeoListingsSchema();
  const nowIso = now.toISOString();
  const due = await db().prepare("SELECT * FROM seo_client_profiles WHERE paused = 0 AND next_check_at <= ?1 AND (lease_until IS NULL OR lease_until < ?1) ORDER BY next_check_at LIMIT ?2").bind(nowIso, CLIENTS_PER_TICK).all<ProfileRow>();
  for (const row of due.results || []) {
    const claim = await db().prepare("UPDATE seo_client_profiles SET lease_until = ?3 WHERE owner_id = ?1 AND client_id = ?2 AND paused = 0 AND (lease_until IS NULL OR lease_until < ?4)").bind(row.owner_id, row.client_id, new Date(now.getTime() + LEASE_MS).toISOString(), nowIso).run();
    if (claim.meta.changes !== 1) continue;
    const p = toProfile(row);
    const result = await runClientChecks(p, "schedule");
    const failed = Object.values(result).includes("failed");
    const attempts = await db().prepare("SELECT COUNT(*) AS n FROM seo_check_runs WHERE owner_id = ?1 AND client_id = ?2 AND state = 'failed' AND started_at >= ?3").bind(p.ownerId, p.clientId, new Date(now.getTime() - 12 * 3_600_000).toISOString()).first<{ n: number }>();
    const next = (failed && retryAt(Number(attempts?.n || 1), now)) || nextCheckAt(p.frequency, now);
    await db().prepare("UPDATE seo_client_profiles SET next_check_at = ?3, lease_until = NULL WHERE owner_id = ?1 AND client_id = ?2").bind(p.ownerId, p.clientId, next).run();
  }
}

// ------------------------------------------------------------------ actions from the UI

export async function decideItem(ownerId: string, clientId: string, itemId: string, actor: string, input: { status: string; note?: string; evidenceUrl?: string; evidenceSource?: string }): Promise<{ ok: boolean; message: string }> {
  await ensureSeoListingsSchema();
  const item = await db().prepare("SELECT * FROM seo_work_items WHERE owner_id = ?1 AND client_id = ?2 AND item_id = ?3").bind(ownerId, clientId, itemId).first<Record<string, unknown>>();
  if (!item) return { ok: false, message: "That item doesn't exist for this client." };
  const status = String(input.status);
  const allowed = item.kind === "approval" ? ["approved", "rejected"] : ["needs_action", "in_progress", "submitted", "verified_live", "failed", "done"];
  if (!allowed.includes(status)) return { ok: false, message: "That status isn't allowed here." };
  if (status === "verified_live" && (!safePublicUrl(input.evidenceUrl) || !input.evidenceSource)) return { ok: false, message: "Verified live needs evidence: the public URL and where it was checked." };
  const closing = ["approved", "rejected", "done", "verified_live", "failed"].includes(status);
  const now = iso();
  const note = untrustedText(input.note || "", 500);
  const evidence = status === "verified_live" ? `\n\nEvidence: ${safePublicUrl(input.evidenceUrl)} (${untrustedText(input.evidenceSource, 60)}, ${now})` : "";
  await db().prepare("UPDATE seo_work_items SET status = ?4, open = ?5, resolved_at = ?6, resolved_by = ?7, detail = detail || ?8, updated_at = ?9 WHERE owner_id = ?1 AND client_id = ?2 AND item_id = ?3")
    .bind(ownerId, clientId, itemId, status, closing ? 0 : 1, closing ? now : null, closing ? actor : "", `${note ? `\n\n${actor}: ${note}` : ""}${evidence}`, now).run();
  await log(ownerId, clientId, actor, `item.${status}`, { ok: true, detail: `${item.kind} ${item.dedupe_key}` });
  if (item.kind === "approval" && status === "approved") await db().prepare("UPDATE seo_client_profiles SET next_check_at = ?3 WHERE owner_id = ?1 AND client_id = ?2").bind(ownerId, clientId, now).run();
  return { ok: true, message: "Saved." };
}

/** Staff record a directory submission (made in BrightLocal or by hand). Refuses duplicates. */
export async function recordSubmission(ownerId: string, clientId: string, actor: string, input: { directory: string; submittedAt?: string; note?: string }): Promise<{ ok: boolean; message: string }> {
  await ensureSeoListingsSchema();
  const directory = normaliseDirectory(input.directory);
  if (!directory) return { ok: false, message: "Enter the directory's web address, e.g. goldenpages.ie" };
  const row = await db().prepare("SELECT directory, status FROM seo_listings WHERE owner_id = ?1 AND client_id = ?2 AND directory = ?3").bind(ownerId, clientId, directory).first<{ directory: string; status: StoredListing["status"] }>();
  const check = canSubmitToDirectory(row ? { ...row, listingUrl: "", napMatch: null, providerStatus: "", evidenceSource: "", evidenceAt: null, submittedAt: null } : undefined);
  if (!check.ok) return { ok: false, message: check.reason };
  const at = input.submittedAt && !Number.isNaN(Date.parse(input.submittedAt)) ? new Date(input.submittedAt).toISOString() : iso();
  const now = iso();
  await db().prepare(`INSERT INTO seo_listings (owner_id, client_id, directory, status, evidence_source, evidence_note, submitted_at, first_seen_at, updated_at) VALUES (?1, ?2, ?3, 'submitted', 'manual', ?4, ?5, ?6, ?6)
    ON CONFLICT(owner_id, client_id, directory) DO UPDATE SET status = 'submitted', submitted_at = excluded.submitted_at, evidence_note = excluded.evidence_note, updated_at = excluded.updated_at`).bind(ownerId, clientId, directory, untrustedText(input.note || "Submission recorded by staff", 300), at, now).run();
  await log(ownerId, clientId, actor, "listing.submission", { ok: true, detail: directory });
  return { ok: true, message: `Recorded. It will be checked against Citation Tracker; overdue after 42 days without evidence.` };
}

// ------------------------------------------------------------------ read models

export async function clientView(ownerId: string, clientId: string) {
  await ensureSeoListingsSchema();
  const d = db();
  const [profile, listings, backlinks, items, runs] = await Promise.all([
    getProfile(ownerId, clientId),
    d.prepare("SELECT directory, status, listing_url, nap_match, authority, provider_status, evidence_source, evidence_at, evidence_note, submitted_at, updated_at FROM seo_listings WHERE owner_id = ?1 AND client_id = ?2 ORDER BY CASE status WHEN 'needs_action' THEN 0 WHEN 'submitted' THEN 1 WHEN 'in_progress' THEN 2 WHEN 'verified_live' THEN 3 ELSE 4 END, authority DESC LIMIT 300").bind(ownerId, clientId).all<Record<string, unknown>>(),
    d.prepare("SELECT url_from, url_to, domain_from, anchor, dofollow, state, suspected_at, evidence_source, evidence_at, first_seen_at FROM seo_backlinks WHERE owner_id = ?1 AND client_id = ?2 ORDER BY CASE state WHEN 'confirmed_lost' THEN 0 WHEN 'suspected_lost' THEN 1 ELSE 2 END, updated_at DESC LIMIT 200").bind(ownerId, clientId).all<Record<string, unknown>>(),
    d.prepare("SELECT item_id, kind, status, title, detail, proposed_action_json, cost_usd, open, created_at, resolved_at, resolved_by FROM seo_work_items WHERE owner_id = ?1 AND client_id = ?2 AND (open = 1 OR resolved_at >= ?3) ORDER BY open DESC, created_at DESC LIMIT 200").bind(ownerId, clientId, new Date(Date.now() - 62 * 86_400_000).toISOString()).all<Record<string, unknown>>(),
    d.prepare("SELECT kind, trigger, state, provider, provider_report_at, cost_usd, error, summary_json, started_at, finished_at FROM seo_check_runs WHERE owner_id = ?1 AND client_id = ?2 ORDER BY started_at DESC LIMIT 60").bind(ownerId, clientId).all<Record<string, unknown>>(),
  ]);
  const L = (listings.results || []).map((x) => ({ directory: String(x.directory), status: String(x.status), listingUrl: String(x.listing_url || ""), napMatch: x.nap_match == null ? null : Number(x.nap_match) === 1, authority: x.authority == null ? null : Number(x.authority), providerStatus: String(x.provider_status || ""), evidenceSource: String(x.evidence_source || ""), evidenceAt: (x.evidence_at as string) || null, evidenceNote: String(x.evidence_note || ""), submittedAt: (x.submitted_at as string) || null }));
  const B = (backlinks.results || []).map((x) => ({ urlFrom: String(x.url_from), urlTo: String(x.url_to), domainFrom: String(x.domain_from), anchor: String(x.anchor || ""), dofollow: x.dofollow == null ? null : Number(x.dofollow) === 1, state: String(x.state), suspectedAt: (x.suspected_at as string) || null, evidenceSource: String(x.evidence_source || ""), evidenceAt: (x.evidence_at as string) || null, firstSeenAt: String(x.first_seen_at) }));
  const I = (items.results || []).map((x) => ({ itemId: String(x.item_id), kind: String(x.kind), status: String(x.status), title: String(x.title), detail: String(x.detail || ""), proposedAction: parse(x.proposed_action_json as string, {}), costUsd: x.cost_usd == null ? null : Number(x.cost_usd), open: Number(x.open) === 1, createdAt: String(x.created_at), resolvedAt: (x.resolved_at as string) || null, resolvedBy: String(x.resolved_by || "") }));
  const R = (runs.results || []).map((x) => ({ kind: String(x.kind), trigger: String(x.trigger), state: String(x.state), provider: String(x.provider), providerReportAt: (x.provider_report_at as string) || null, costUsd: x.cost_usd == null ? null : Number(x.cost_usd), error: String(x.error || ""), summary: parse(x.summary_json as string, {} as Record<string, unknown>), startedAt: String(x.started_at), finishedAt: (x.finished_at as string) || null }));
  const month = iso().slice(0, 7);
  const latestBacklinkRun = R.find((r) => r.kind === "backlinks" && r.state === "fresh");
  const snapshot = latestBacklinkRun ? null : await latestBacklinkSnapshot(ownerId, clientId);
  const latest = (kind: string) => R.find((r) => r.kind === kind && r.state !== "skipped") || null;
  return {
    profile,
    listings: L,
    backlinks: B,
    backlinkSummary: (latestBacklinkRun?.summary as { summary?: unknown })?.summary ?? snapshot?.summary ?? null,
    backlinkSnapshot: snapshot, // saved manual check, shown when monitoring isn't set up
    items: I,
    runs: R,
    status: {
      lastSuccess: { listings: profile?.lastSuccessListingsAt || null, backlinks: profile?.lastSuccessBacklinksAt || null },
      latest: { listings: latest("listings"), backlinks: latest("backlinks") },
      openIssues: I.filter((i) => i.open && i.kind !== "approval").length,
      pendingApprovals: I.filter((i) => i.open && i.kind === "approval").length,
      spendThisMonthUsd: Number(R.filter((r) => r.startedAt.startsWith(month)).reduce((s, r) => s + (r.costUsd || 0), 0).toFixed(4)),
    },
    summary: monthlySummary({ month, listings: L, backlinks: B, items: I, runs: R }),
  };
}

/** Latest saved backlink check from Operations → SEO → Backlinks (no provider call, no cost). */
export async function latestBacklinkSnapshot(ownerId: string, clientId: string): Promise<{ checkedAt: string; target: string; summary: Record<string, unknown>; items: Array<Record<string, unknown>> } | null> {
  try {
    const row = await db().prepare("SELECT target, created_at, result_json FROM seo_backlink_snapshots WHERE owner_id = ?1 AND client_id = ?2 ORDER BY created_at DESC LIMIT 1").bind(ownerId, clientId).first<{ target: string; created_at: string; result_json: string }>();
    if (!row) return null;
    const saved = parse<Record<string, unknown>>(row.result_json, {});
    const summary = (saved.summary && typeof saved.summary === "object" ? saved.summary : saved) as Record<string, unknown>;
    const items = Array.isArray(saved.items) ? (saved.items as Array<Record<string, unknown>>).slice(0, 100) : [];
    return { checkedAt: row.created_at, target: row.target, summary, items };
  } catch { return null; } // table only exists once a manual check has been run
}

/** One row per client for the agency Dashboard: latest backlink figures + listings status. Reads stored data only. */
export async function backlinksOverview(ownerId: string, clients: Array<{ id: string; name: string; logo?: string }>) {
  await ensureSeoListingsSchema();
  const d = db();
  const [runs, snaps, live, lost, issues, profiles] = await Promise.all([
    d.prepare("SELECT client_id, summary_json, started_at FROM seo_check_runs WHERE owner_id = ?1 AND kind = 'backlinks' AND state = 'fresh' ORDER BY started_at DESC LIMIT 400").bind(ownerId).all<{ client_id: string; summary_json: string; started_at: string }>(),
    d.prepare("SELECT client_id, result_json, created_at FROM seo_backlink_snapshots WHERE owner_id = ?1 ORDER BY created_at DESC LIMIT 400").bind(ownerId).all<{ client_id: string; result_json: string; created_at: string }>().catch(() => ({ results: [] as Array<{ client_id: string; result_json: string; created_at: string }> })),
    d.prepare("SELECT client_id, COUNT(*) AS n FROM seo_listings WHERE owner_id = ?1 AND status = 'verified_live' GROUP BY client_id").bind(ownerId).all<{ client_id: string; n: number }>(),
    d.prepare("SELECT client_id, SUM(state = 'confirmed_lost') AS lost, SUM(state = 'suspected_lost') AS suspected FROM seo_backlinks WHERE owner_id = ?1 GROUP BY client_id").bind(ownerId).all<{ client_id: string; lost: number; suspected: number }>(),
    d.prepare("SELECT client_id, COUNT(*) AS n FROM seo_work_items WHERE owner_id = ?1 AND open = 1 AND kind != 'approval' GROUP BY client_id").bind(ownerId).all<{ client_id: string; n: number }>(),
    d.prepare("SELECT client_id, paused FROM seo_client_profiles WHERE owner_id = ?1").bind(ownerId).all<{ client_id: string; paused: number }>(),
  ]);
  const latest = new Map<string, { at: string; summary: Record<string, unknown>; source: "monitoring" | "manual check" }>();
  for (const r of runs.results || []) if (!latest.has(r.client_id)) { const s = parse<{ summary?: Record<string, unknown> }>(r.summary_json, {}); if (s.summary) latest.set(r.client_id, { at: r.started_at, summary: s.summary, source: "monitoring" }); }
  for (const r of snaps.results || []) { const prior = latest.get(r.client_id); if (prior && prior.at >= r.created_at) continue; const s = parse<Record<string, unknown>>(r.result_json, {}); latest.set(r.client_id, { at: r.created_at, summary: (s.summary && typeof s.summary === "object" ? s.summary : s) as Record<string, unknown>, source: "manual check" }); }
  const by = <T extends { client_id: string }>(rows: T[] | undefined) => new Map((rows || []).map((r) => [r.client_id, r]));
  const L = by(live.results), X = by(lost.results), I = by(issues.results), P = by(profiles.results);
  const n = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? v : null;
  return clients.map((c) => { const b = latest.get(c.id); return {
    clientId: c.id, name: c.name, logo: c.logo || "",
    backlinks: n(b?.summary.backlinks), referringDomains: n(b?.summary.referringDomains), brokenBacklinks: n(b?.summary.brokenBacklinks), rank: n(b?.summary.rank),
    checkedAt: b?.at || null, source: b?.source || null,
    suspectedLost: Number(X.get(c.id)?.suspected || 0), confirmedLost: Number(X.get(c.id)?.lost || 0),
    listingsLive: Number(L.get(c.id)?.n || 0), openIssues: Number(I.get(c.id)?.n || 0),
    monitoring: P.has(c.id) ? (Number(P.get(c.id)!.paused) === 1 ? "paused" : "on") : "off",
  }; });
}

export async function actionLog(ownerId: string, clientId: string) {
  await ensureSeoListingsSchema();
  const r = await db().prepare("SELECT actor, action, cost_usd, ok, error, detail, created_at FROM seo_action_log WHERE owner_id = ?1 AND client_id = ?2 ORDER BY created_at DESC LIMIT 80").bind(ownerId, clientId).all<Record<string, unknown>>();
  return (r.results || []).map((x) => ({ actor: String(x.actor), action: String(x.action), costUsd: x.cost_usd == null ? null : Number(x.cost_usd), ok: Number(x.ok) === 1, error: String(x.error || ""), detail: String(x.detail || ""), createdAt: String(x.created_at) }));
}
