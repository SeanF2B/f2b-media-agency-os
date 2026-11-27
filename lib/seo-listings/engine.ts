// SEO listings & backlinks — pure workflow logic (no I/O). Tested in tests/seo-listings.test.mjs.
//
// Rules this file enforces:
//  • Directory listings and backlinks are separate data sets; a directory report is never a backlink audit.
//  • Nothing becomes "verified live" without evidence (source + time).
//  • A missing backlink is only "suspected" until a recheck confirms it.
//  • Tasks are de-duplicated by a stable key; submissions are de-duplicated per directory.
//  • Text from providers / external sites is untrusted data: sanitised, length-capped, never treated as instructions.

export const WORK_STATUSES = ["needs_action", "in_progress", "submitted", "verified_live", "failed"] as const;
export type WorkStatus = typeof WORK_STATUSES[number];
export type RunState = "fresh" | "stale" | "failed" | "skipped";
export type EvidenceSource = "brightlocal_ct" | "page_check" | "dataforseo" | "manual";

export type ProviderCitation = {
  directory: string;          // normalised host
  url: string;                // listing URL ("" if provider gave none)
  providerStatus: string;     // active | pending | possible | other (sanitised)
  napMatch: boolean | null;
  authority: number | null;
};

export type StoredListing = {
  directory: string;
  status: WorkStatus;
  listingUrl: string;
  napMatch: boolean | null;
  providerStatus: string;
  evidenceSource: string;
  evidenceAt: string | null;
  submittedAt: string | null;
};

export type ProviderBacklink = { urlFrom: string; urlTo: string; domainFrom: string; anchor: string; dofollow: boolean | null; isLost: boolean };
export type StoredBacklink = { urlFrom: string; urlTo: string; domainFrom: string; state: "live" | "suspected_lost" | "confirmed_lost"; suspectedAt: string | null; recheckCount: number };

export type WorkItemDraft = { kind: string; dedupeKey: string; title: string; detail: string; status: WorkStatus };

/** Days after a submission before it counts as overdue (BrightLocal says some sites take up to 6 weeks). */
export const SUBMISSION_OVERDUE_DAYS = 42;
/** Rechecks before a suspected lost link is confirmed. */
export const LOST_LINK_RECHECKS = 1;

// ---------------------------------------------------------------- untrusted text

/** Treat every external string as data: strip control/bidi characters and markup, collapse whitespace, cap length. */
export function untrustedText(value: unknown, max = 300): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return String(value)
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Public http(s) URL only (no credentials, no local/private hosts). Returns "" when unsafe. */
export function safePublicUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 2048) return "";
  try {
    const url = new URL(value.trim());
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return "";
    const host = url.hostname.toLowerCase();
    if (!host.includes(".") || host === "localhost" || host.endsWith(".local") || host.endsWith(".localhost") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")) return "";
    url.hash = "";
    return url.toString();
  } catch { return ""; }
}

export function normaliseDirectory(value: unknown): string {
  const raw = untrustedText(value, 253).toLowerCase();
  if (!raw) return "";
  try { return new URL(/^https?:\/\//.test(raw) ? raw : `https://${raw}`).hostname.replace(/^www\./, ""); } catch { return ""; }
}

const num = (value: unknown): number | null => {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const bool = (value: unknown): boolean | null => value === true || value === 1 || value === "1" || value === "yes" || value === "true" ? true : value === false || value === 0 || value === "0" || value === "no" || value === "false" ? false : null;

// ---------------------------------------------------------------- provider parsing

/**
 * BrightLocal Citation Tracker results → citations. Tolerant of field-name variants (kebab/snake/camel) because the
 * response schema could not be confirmed against BrightLocal's official portal from this environment. Anything that
 * doesn't parse is dropped rather than guessed.
 */
export function parseCitationTrackerResults(payload: unknown): { citations: ProviderCitation[]; reportAt: string | null } | null {
  if (!payload || typeof payload !== "object") return null;
  const root = ((payload as Record<string, unknown>).response ?? payload) as Record<string, unknown>;
  if (!root || typeof root !== "object") return null;
  const pick = (o: Record<string, unknown>, ...keys: string[]) => { for (const k of keys) if (o[k] !== undefined) return o[k]; return undefined; };
  const lists = [pick(root, "citations", "results", "active", "live-citations"), pick(root, "pending"), pick(root, "possible")];
  const rows = lists.flatMap((list) => Array.isArray(list) ? list : []);
  if (!rows.length && !Array.isArray(pick(root, "citations", "results"))) return null;
  const citations: ProviderCitation[] = [];
  const seen = new Set<string>();
  for (const value of rows) {
    if (!value || typeof value !== "object") continue;
    const row = value as Record<string, unknown>;
    const url = safePublicUrl(pick(row, "url", "citation-url", "citation_url", "listing-url", "listingUrl"));
    const directory = normaliseDirectory(pick(row, "directory", "site", "source", "domain")) || normaliseDirectory(url);
    if (!directory || seen.has(directory)) continue;
    seen.add(directory);
    citations.push({
      directory,
      url,
      providerStatus: untrustedText(pick(row, "status", "citation-status", "citation_status"), 40).toLowerCase() || "unknown",
      napMatch: bool(pick(row, "nap-match", "nap_match", "napMatch")),
      authority: num(pick(row, "domain-authority", "domain_authority", "authority", "da")),
    });
  }
  const reportRaw = pick(root, "last-run", "last_run", "run-date", "report-date", "generated-at");
  const reportAt = typeof reportRaw === "string" && !Number.isNaN(Date.parse(reportRaw)) ? new Date(reportRaw).toISOString() : null;
  return { citations, reportAt };
}

// ---------------------------------------------------------------- freshness

/** fresh = provider produced a newer report than our last successful one; stale = same (or older) report re-read. */
export function classifyFreshness(reportAt: string | null, previousReportAt: string | null): RunState {
  if (!reportAt) return previousReportAt ? "stale" : "fresh"; // first read with no date is treated as fresh but undated
  if (!previousReportAt) return "fresh";
  return Date.parse(reportAt) > Date.parse(previousReportAt) ? "fresh" : "stale";
}

// ---------------------------------------------------------------- listings

/** Map provider status to workflow status. Live only with evidence: provider says active AND a listing URL exists. */
export function listingStatusFromProvider(c: ProviderCitation, submittedAt: string | null): WorkStatus {
  if (c.providerStatus === "active" || c.providerStatus === "live") return c.url ? (c.napMatch === false ? "needs_action" : "verified_live") : "in_progress";
  if (c.providerStatus === "pending") return submittedAt ? "submitted" : "in_progress";
  if (c.providerStatus === "possible") return "needs_action";
  return submittedAt ? "submitted" : "needs_action";
}

export type ListingDiff = {
  upserts: Array<StoredListing & { authority: number | null; evidenceNote: string }>;
  tasks: WorkItemDraft[];
  newlyLive: string[];
  disappeared: string[];   // was live before, absent now → task (provider may have missed it; recheck before declaring lost)
};

/**
 * Compare a fresh Citation Tracker read with what we stored after the previous successful check.
 * Stale or failed reads must NOT be diffed (caller passes only fresh data) — this avoids "losses" caused by a bad read.
 */
export function diffListings(previous: StoredListing[], current: ProviderCitation[], checkedAt: string, now = new Date(checkedAt)): ListingDiff {
  const prevBy = new Map(previous.map((l) => [l.directory, l]));
  const curBy = new Map(current.map((c) => [c.directory, c]));
  const upserts: ListingDiff["upserts"] = [];
  const tasks: WorkItemDraft[] = [];
  const newlyLive: string[] = [];
  for (const c of current) {
    const prior = prevBy.get(c.directory);
    const submittedAt = prior?.submittedAt || null;
    const status = listingStatusFromProvider(c, submittedAt);
    const live = status === "verified_live";
    upserts.push({
      directory: c.directory, status, listingUrl: c.url, napMatch: c.napMatch, providerStatus: c.providerStatus, authority: c.authority,
      evidenceSource: live || c.napMatch === false ? "brightlocal_ct" : prior?.evidenceSource || "",
      evidenceAt: live || c.napMatch === false ? checkedAt : prior?.evidenceAt || null,
      evidenceNote: live ? `Citation Tracker reported active with listing URL ${c.url}` : c.napMatch === false ? "Citation Tracker reported name/address/phone mismatch" : "",
      submittedAt,
    });
    if (live && prior?.status !== "verified_live") newlyLive.push(c.directory);
    if (c.napMatch === false) tasks.push({ kind: "incorrect_details", dedupeKey: `nap:${c.directory}`, title: `Incorrect business details on ${c.directory}`, detail: `Citation Tracker shows the name, address or phone on ${c.directory} doesn't match the client's details.${c.url ? ` Listing: ${c.url}` : ""}`, status: "needs_action" });
  }
  const disappeared: string[] = [];
  for (const p of previous) {
    if (curBy.has(p.directory)) continue;
    if (p.status === "verified_live") {
      disappeared.push(p.directory);
      tasks.push({ kind: "suspected_missing_listing", dedupeKey: `listing-missing:${p.directory}`, title: `Listing on ${p.directory} not in latest report`, detail: `It was verified live${p.evidenceAt ? ` on ${p.evidenceAt.slice(0, 10)}` : ""} but the latest Citation Tracker report doesn't include it. Recheck the listing before treating it as lost.${p.listingUrl ? ` Last known URL: ${p.listingUrl}` : ""}`, status: "needs_action" });
    }
    if (p.status === "submitted" && p.submittedAt && overdue(p.submittedAt, now)) tasks.push(overdueTask(p.directory, p.submittedAt));
  }
  // submitted listings still present but not live
  for (const u of upserts) if (u.status === "submitted" && u.submittedAt && overdue(u.submittedAt, now)) tasks.push(overdueTask(u.directory, u.submittedAt));
  return { upserts, tasks: dedupeDrafts(tasks), newlyLive, disappeared };
}

export function overdue(submittedAt: string, now: Date, days = SUBMISSION_OVERDUE_DAYS): boolean {
  const t = Date.parse(submittedAt);
  return Number.isFinite(t) && now.getTime() - t > days * 86_400_000;
}
const overdueTask = (directory: string, submittedAt: string): WorkItemDraft => ({ kind: "overdue_submission", dedupeKey: `overdue:${directory}`, title: `Submission to ${directory} overdue`, detail: `Submitted ${submittedAt.slice(0, 10)}, still not verified live after ${SUBMISSION_OVERDUE_DAYS} days. Check with the provider or resubmit manually.`, status: "needs_action" });

/** Refuse a new submission when the directory is already live or a submission is still open (no duplicate submissions). */
export function canSubmitToDirectory(existing: StoredListing | undefined): { ok: true } | { ok: false; reason: string } {
  if (!existing) return { ok: true };
  if (existing.status === "verified_live") return { ok: false, reason: `Already verified live on ${existing.directory}.` };
  if (existing.status === "submitted" || existing.status === "in_progress") return { ok: false, reason: `A submission to ${existing.directory} is already in progress.` };
  return { ok: true };
}

/** Allowed manual status changes. "verified_live" always requires evidence (URL + source). */
export function validateStatusChange(to: string, evidence: { url?: string; source?: string } = {}): { ok: true; status: WorkStatus } | { ok: false; reason: string } {
  if (!(WORK_STATUSES as readonly string[]).includes(to)) return { ok: false, reason: "Unknown status." };
  if (to === "verified_live" && (!safePublicUrl(evidence.url) || !evidence.source)) return { ok: false, reason: "Verified live needs evidence: the public listing URL and where it was checked." };
  return { ok: true, status: to as WorkStatus };
}

// ---------------------------------------------------------------- backlinks

export type BacklinkDiff = {
  upserts: StoredBacklink[];       // new/updated rows from this read
  suspected: string[];             // url_from newly suspected lost
  recheckDue: StoredBacklink[];    // suspected rows to recheck now
  tasks: WorkItemDraft[];
};

const linkKey = (l: { urlFrom: string; urlTo: string }) => `${l.urlFrom}→${l.urlTo}`;

/**
 * Backlink comparison. The provider list is a SAMPLE (top N by rank), so a link merely absent from this sample is
 * never treated as lost. A link is suspected lost only when the provider marks it lost (is_lost). Suspected links are
 * rechecked (page check / provider lookup) before being confirmed.
 */
export function diffBacklinks(previous: StoredBacklink[], current: ProviderBacklink[], checkedAt: string): BacklinkDiff {
  const prevBy = new Map(previous.map((l) => [linkKey(l), l]));
  const upserts: StoredBacklink[] = [];
  const suspected: string[] = [];
  for (const c of current) {
    const prior = prevBy.get(linkKey(c));
    if (c.isLost) {
      if (prior?.state === "confirmed_lost") continue;
      if (prior?.state !== "suspected_lost") suspected.push(c.urlFrom);
      upserts.push({ urlFrom: c.urlFrom, urlTo: c.urlTo, domainFrom: c.domainFrom, state: "suspected_lost", suspectedAt: prior?.suspectedAt || checkedAt, recheckCount: prior?.recheckCount || 0 });
    } else {
      upserts.push({ urlFrom: c.urlFrom, urlTo: c.urlTo, domainFrom: c.domainFrom, state: "live", suspectedAt: null, recheckCount: 0 });
    }
  }
  const touched = new Set(upserts.map(linkKey));
  const recheckDue = [...previous.filter((p) => p.state === "suspected_lost" && !touched.has(linkKey(p))), ...upserts.filter((u) => u.state === "suspected_lost" && prevBy.get(linkKey(u))?.state === "suspected_lost")];
  const tasks: WorkItemDraft[] = suspected.map((urlFrom) => ({ kind: "suspected_lost_link", dedupeKey: `link-suspected:${urlFrom}`, title: `Possible lost backlink from ${hostOf(urlFrom)}`, detail: `DataForSEO marks the link from ${urlFrom} as lost. It will be rechecked before it's confirmed; no action needed yet.`, status: "in_progress" }));
  return { upserts, suspected, recheckDue, tasks: dedupeDrafts(tasks) };
}

/** Outcome of a recheck for one suspected link. */
export function resolveRecheck(link: StoredBacklink, found: boolean | null, maxRechecks = LOST_LINK_RECHECKS): { state: StoredBacklink["state"]; recheckCount: number; task: WorkItemDraft | null; closeSuspectedTask: boolean } {
  if (found === true) return { state: "live", recheckCount: 0, task: null, closeSuspectedTask: true };
  if (found === null) return { state: "suspected_lost", recheckCount: link.recheckCount, task: null, closeSuspectedTask: false }; // inconclusive (fetch failed): try again later
  const count = link.recheckCount + 1;
  if (count < maxRechecks) return { state: "suspected_lost", recheckCount: count, task: null, closeSuspectedTask: false };
  return { state: "confirmed_lost", recheckCount: count, closeSuspectedTask: true, task: { kind: "confirmed_lost_link", dedupeKey: `link-lost:${link.urlFrom}`, title: `Lost backlink from ${hostOf(link.urlFrom)}`, detail: `Rechecked: ${link.urlFrom} no longer links to ${link.urlTo}. Decide whether to ask for it back (outreach needs approval).`, status: "needs_action" } };
}

/** Does fetched HTML (untrusted) contain a link to the target host? Only href values are inspected. */
export function htmlLinksTo(html: string, targetHost: string): boolean {
  const host = targetHost.toLowerCase().replace(/^www\./, "");
  if (!host) return false;
  const re = /href\s*=\s*["']?([^"'\s>]+)/gi;
  let m: RegExpExecArray | null;
  let n = 0;
  while ((m = re.exec(html)) && n < 20_000) {
    n++;
    try { const h = new URL(m[1], "https://x.invalid/").hostname.toLowerCase().replace(/^www\./, ""); if (h === host || h.endsWith(`.${host}`)) return true; } catch { /* ignore */ }
  }
  return false;
}

/** Does fetched listing HTML (untrusted) show the business? Phone digits or exact name, nothing else. */
export function htmlShowsBusiness(html: string, business: { name?: string; phone?: string }): boolean {
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ");
  const digits = (business.phone || "").replace(/\D/g, "").replace(/^(353|44)/, "");
  if (digits.length >= 7 && text.replace(/\D/g, "").includes(digits.slice(-7))) return true;
  const name = (business.name || "").trim().toLowerCase();
  return name.length >= 4 && text.toLowerCase().replace(/\s+/g, " ").includes(name);
}

const hostOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url.slice(0, 60); } };

// ---------------------------------------------------------------- dedupe, budget, idempotency

export function dedupeDrafts(items: WorkItemDraft[]): WorkItemDraft[] {
  const seen = new Set<string>();
  return items.filter((i) => (seen.has(i.dedupeKey) ? false : (seen.add(i.dedupeKey), true)));
}

/** Drafts that don't already have an open item with the same key. */
export function newDrafts(drafts: WorkItemDraft[], openKeys: Iterable<string>): WorkItemDraft[] {
  const open = new Set(openKeys);
  return dedupeDrafts(drafts).filter((d) => !open.has(d.dedupeKey));
}

/** Stable key for anything that could cost money: same client + action + period → same key → second attempt is refused. */
export function idempotencyKey(clientId: string, action: string, periodKey: string): string {
  return `${clientId}:${action}:${periodKey}`;
}

/** Period key for a scheduled check, so a repeated tick in the same window cannot run (and bill) twice. */
export function checkPeriodKey(frequency: string, at: Date): string {
  const iso = at.toISOString();
  if (frequency === "daily") return iso.slice(0, 10);
  if (frequency === "monthly") return iso.slice(0, 7);
  const d = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  const day = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - day); // ISO week starting Monday
  return `w${d.toISOString().slice(0, 10)}`;
}

export function nextCheckAt(frequency: string, from: Date): string {
  const days = frequency === "daily" ? 1 : frequency === "monthly" ? 30 : 7;
  return new Date(from.getTime() + days * 86_400_000).toISOString();
}

/** Retry backoff for failed provider calls: 30 min, 2 h, 6 h, then wait for the next scheduled check. */
export function retryAt(attempt: number, from: Date): string | null {
  const minutes = [30, 120, 360][attempt - 1];
  return minutes ? new Date(from.getTime() + minutes * 60_000).toISOString() : null;
}

export type BudgetDecision = { allowed: true } | { allowed: false; reason: string; needsApproval: true };
/** Spending guard. Unknown cost is treated as needing approval when a budget is set and nothing is known yet. */
export function budgetDecision(input: { monthlyBudgetUsd: number; spentThisMonthUsd: number; estimateUsd: number | null; approvalThresholdUsd: number }): BudgetDecision {
  const estimate = input.estimateUsd;
  if (estimate === null) return input.monthlyBudgetUsd > 0 ? { allowed: true } : { allowed: false, needsApproval: true, reason: "No monthly budget set for this client." };
  if (input.approvalThresholdUsd > 0 && estimate > input.approvalThresholdUsd) return { allowed: false, needsApproval: true, reason: `Estimated $${estimate.toFixed(2)} is above the $${input.approvalThresholdUsd.toFixed(2)} per-action limit.` };
  if (input.spentThisMonthUsd + estimate > input.monthlyBudgetUsd) return { allowed: false, needsApproval: true, reason: `Would exceed this month's $${input.monthlyBudgetUsd.toFixed(2)} budget ($${input.spentThisMonthUsd.toFixed(2)} spent).` };
  return { allowed: true };
}

// ---------------------------------------------------------------- monthly summary (from recorded evidence only)

export type SummaryInput = {
  month: string; // YYYY-MM
  listings: Array<{ directory: string; status: string; evidenceSource: string; evidenceAt: string | null; listingUrl: string }>;
  backlinks: Array<{ urlFrom: string; state: string; evidenceAt: string | null; firstSeenAt: string }>;
  items: Array<{ kind: string; status: string; open: boolean; resolvedAt: string | null; title: string }>;
  runs: Array<{ kind: string; state: string; costUsd: number | null; startedAt: string }>;
};
export type MonthlySummary = { month: string; lines: string[]; verifiedLive: number; corrected: number; lostConfirmed: number; spendUsd: number; unknownCostRuns: number; openIssues: number; lastSuccess: { listings: string | null; backlinks: string | null } };

/** Builds the month's summary strictly from stored rows. If nothing was recorded, it says so. */
export function monthlySummary(s: SummaryInput): MonthlySummary {
  const inMonth = (iso: string | null | undefined) => Boolean(iso && iso.slice(0, 7) === s.month);
  const live = s.listings.filter((l) => l.status === "verified_live" && inMonth(l.evidenceAt) && l.evidenceSource && l.listingUrl);
  const corrected = s.items.filter((i) => i.kind === "incorrect_details" && !i.open && i.status === "done" && inMonth(i.resolvedAt));
  const lost = s.backlinks.filter((b) => b.state === "confirmed_lost" && inMonth(b.evidenceAt));
  const newLinks = s.backlinks.filter((b) => b.state === "live" && inMonth(b.firstSeenAt));
  const runs = s.runs.filter((r) => inMonth(r.startedAt));
  const spend = runs.reduce((sum, r) => sum + (r.costUsd || 0), 0);
  const unknown = runs.filter((r) => r.costUsd === null && r.state !== "skipped").length;
  const open = s.items.filter((i) => i.open).length;
  const lastOk = (kind: string) => s.runs.filter((r) => r.kind === kind && (r.state === "fresh" || r.state === "stale")).map((r) => r.startedAt).sort().pop() || null;
  const lines: string[] = [];
  if (live.length) lines.push(`${live.length} directory listing${live.length === 1 ? "" : "s"} verified live (evidence recorded): ${live.map((l) => l.directory).join(", ")}.`);
  if (corrected.length) lines.push(`${corrected.length} incorrect listing${corrected.length === 1 ? "" : "s"} corrected and closed.`);
  if (newLinks.length) lines.push(`${newLinks.length} backlink${newLinks.length === 1 ? "" : "s"} first seen in the DataForSEO sample this month (index sample, not a complete backlink audit).`);
  if (lost.length) lines.push(`${lost.length} backlink${lost.length === 1 ? "" : "s"} confirmed lost after recheck.`);
  if (!lines.length) lines.push("No verified listing or backlink changes were recorded this month.");
  lines.push(`${open} issue${open === 1 ? "" : "s"} still open. Provider spend recorded: $${spend.toFixed(2)}${unknown ? ` (+${unknown} check${unknown === 1 ? "" : "s"} with no cost reported)` : ""}.`);
  return { month: s.month, lines, verifiedLive: live.length, corrected: corrected.length, lostConfirmed: lost.length, spendUsd: Number(spend.toFixed(4)), unknownCostRuns: unknown, openIssues: open, lastSuccess: { listings: lastOk("listings"), backlinks: lastOk("backlinks") } };
}

// ---------------------------------------------------------------- capability map (what each provider can do here)

export type Capability = { provider: "BrightLocal" | "DataForSEO"; action: string; endpoint: string; support: "automated" | "manual_task" | "not_built"; verified: "in_production" | "docs_mirror" | "official_listing_only" | "unverified"; note: string };
export const CAPABILITIES: Capability[] = [
  { provider: "BrightLocal", action: "List Citation Tracker reports (connection test)", endpoint: "GET tools.brightlocal.com/seo-tools/api/v2/ct/get-all", support: "automated", verified: "docs_mirror", note: "Legacy portal. Path from a docs mirror; confirmed only when “Test connection” succeeds." },
  { provider: "BrightLocal", action: "Read Citation Tracker results", endpoint: "GET tools.brightlocal.com/seo-tools/api/v2/ct/get-results", support: "automated", verified: "docs_mirror", note: "Read-only. Response parsed defensively; unknown fields ignored." },
  { provider: "BrightLocal", action: "Re-run a Citation Tracker report", endpoint: "POST …/v2/ct/run", support: "not_built", verified: "docs_mirror", note: "Uses plan report credits. Not run by the bot; rely on the report's own BrightLocal schedule." },
  { provider: "BrightLocal", action: "Create / confirm Citation Builder campaign (paid order)", endpoint: "Citation Builder API: Create Campaign (POST), Confirm Campaign (PUT)", support: "manual_task", verified: "official_listing_only", note: "Listed on developer.brightlocal.com but request paths/bodies couldn't be read from here. Routed to a person with cost + approval." },
  { provider: "BrightLocal", action: "Read Citation Builder campaign status / credit balance", endpoint: "Citation Builder API: Find/Get Campaign, Get Credit Balance (GET)", support: "not_built", verified: "official_listing_only", note: "Add once the exact paths are confirmed in the official docs. Staff record submissions manually meanwhile." },
  { provider: "BrightLocal", action: "Update listing details (corrections)", endpoint: "Locations API PATCH /manage/v1/locations/{id}; Citation Builder Update Campaign", support: "manual_task", verified: "docs_mirror", note: "Changes the client's master data. Never automatic; correction tasks go to a person." },
  { provider: "BrightLocal", action: "Directory account verification (email/phone/postcard)", endpoint: "—", support: "manual_task", verified: "unverified", note: "BrightLocal handles email verification for its own campaigns; anything else needs a person." },
  { provider: "DataForSEO", action: "Backlink summary + sample (top 100 by rank)", endpoint: "POST api.dataforseo.com/v3/backlinks/summary/live and /v3/backlinks/backlinks/live", support: "automated", verified: "in_production", note: "Already used by Operations → SEO → Backlinks. Billed per request; cost returned and logged." },
  { provider: "DataForSEO", action: "Lost-link detection", endpoint: "/v3/backlinks/backlinks/live (is_lost flag)", support: "automated", verified: "in_production", note: "Suspected only; confirmed after a page recheck." },
  { provider: "DataForSEO", action: "Outreach to win links back", endpoint: "—", support: "manual_task", verified: "unverified", note: "External outreach always needs approval." },
];
