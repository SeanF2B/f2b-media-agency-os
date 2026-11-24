import { env } from "cloudflare:workers";
import { decryptAiCredential } from "./ai-credentials";

// Bing Webmaster Tools, connected once at agency level (24 Nov): one API key covers every client site.
// The key comes from the Worker secret BING_WEBMASTER_API_KEY, else Settings → APIs under the name
// "Bing Webmaster" (or "Bing"). Client sites are added to the account automatically; Bing lets you import
// them from Search Console in its own dashboard, or verify them by DNS (Cloudflare).
const API = "https://ssl.bing.com/webmaster/api.svc/json";

export async function bingWebmasterKey(db: D1Database | undefined, ownerId: string): Promise<string> {
  const secret = (env as unknown as { BING_WEBMASTER_API_KEY?: string }).BING_WEBMASTER_API_KEY;
  if (secret) return secret;
  if (!db || !ownerId) return "";
  try {
    const row = await db.prepare("SELECT encrypted_key, key_iv FROM agency_custom_api_keys WHERE owner_id = ?1 AND lower(replace(label, ' ', '')) IN ('bingwebmaster', 'bingwebmastertools', 'bing', 'bingapi', 'bingwebmasterapi') ORDER BY updated_at DESC LIMIT 1")
      .bind(ownerId).first<{ encrypted_key: string; key_iv: string }>();
    return row ? String(await decryptAiCredential(row.key_iv, row.encrypted_key) || "").trim() : "";
  } catch { return ""; }
}

const bingDate = (raw: unknown) => { const m = /\/Date\((\d+)/.exec(String(raw || "")); return m ? new Date(Number(m[1])).toISOString().slice(0, 10) : String(raw || "").slice(0, 10); };
async function call<T>(key: string, method: string, params: Record<string, string> = {}, body?: unknown): Promise<T> {
  const q = new URLSearchParams({ ...params, apikey: key });
  const r = await fetch(`${API}/${method}?${q}`, body ? { method: "POST", headers: { "Content-Type": "application/json; charset=utf-8" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) } : { signal: AbortSignal.timeout(10_000) });
  const j = await r.json().catch(() => ({})) as { d?: T; Message?: string; ErrorCode?: number };
  if (!r.ok) throw new Error(j.Message || `Bing Webmaster Tools returned HTTP ${r.status}.`);
  return j.d as T;
}

export type BingStats = { site: string; clicks: number; impressions: number; ctr: number | null; position: number | null; queries: Array<{ query: string; clicks: number; impressions: number; position: number | null }>; verified: boolean; note?: string };

/** Bing clicks, impressions, CTR and top queries for one site in [start, end]. Adds the site to Bing if missing. */
export async function readBingStats(key: string, website: string, start: string, end: string): Promise<BingStats> {
  let host = ""; try { host = new URL(/^https?:/i.test(website) ? website : `https://${website}`).hostname.toLowerCase(); } catch { /* none */ }
  if (!host) throw new Error("Add the client's website to see Bing data.");
  const sites = await call<Array<{ Url: string; IsVerified: boolean }>>(key, "GetUserSites").catch(() => [] as Array<{ Url: string; IsVerified: boolean }>);
  const bare = host.replace(/^www\./, "");
  let site = sites.find((s) => { try { return new URL(s.Url).hostname.replace(/^www\./, "") === bare; } catch { return false; } });
  if (!site) {
    const url = `https://${host}/`;
    await call(key, "AddSite", {}, { siteUrl: url }).catch(() => undefined);
    return { site: url, clicks: 0, impressions: 0, ctr: null, position: null, queries: [], verified: false, note: "Site added to Bing Webmaster Tools — verify it (import from Search Console in Bing, or the DNS record) to see data." };
  }
  if (!site.IsVerified) return { site: site.Url, clicks: 0, impressions: 0, ctr: null, position: null, queries: [], verified: false, note: "Waiting for Bing to verify this site (import it from Search Console in Bing Webmaster Tools, or add the DNS record)." };
  const [traffic, queries] = await Promise.all([
    call<Array<{ Date: string; Clicks: number; Impressions: number }>>(key, "GetRankAndTrafficStats", { siteUrl: site.Url }).catch(() => []),
    call<Array<{ Query: string; Date: string; Clicks: number; Impressions: number; AvgImpressionPosition?: number; AvgClickPosition?: number }>>(key, "GetQueryStats", { siteUrl: site.Url }).catch(() => []),
  ]);
  const inRange = (d: string) => d >= start && d <= end;
  const days = (traffic || []).filter((r) => inRange(bingDate(r.Date)));
  const clicks = days.reduce((n, r) => n + (Number(r.Clicks) || 0), 0), impressions = days.reduce((n, r) => n + (Number(r.Impressions) || 0), 0);
  const byQuery = new Map<string, { query: string; clicks: number; impressions: number; posSum: number; posN: number }>();
  for (const r of queries || []) {
    if (!inRange(bingDate(r.Date))) continue;
    const q = byQuery.get(r.Query) || { query: r.Query, clicks: 0, impressions: 0, posSum: 0, posN: 0 };
    q.clicks += Number(r.Clicks) || 0; q.impressions += Number(r.Impressions) || 0;
    const pos = Number(r.AvgImpressionPosition ?? r.AvgClickPosition); if (pos > 0) { q.posSum += pos * Math.max(1, Number(r.Impressions) || 1); q.posN += Math.max(1, Number(r.Impressions) || 1); }
    byQuery.set(r.Query, q);
  }
  const top = [...byQuery.values()].sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions).slice(0, 10).map((q) => ({ query: q.query, clicks: q.clicks, impressions: q.impressions, position: q.posN ? Math.round(q.posSum / q.posN * 10) / 10 : null }));
  const posAll = [...byQuery.values()].reduce((a, q) => ({ s: a.s + q.posSum, n: a.n + q.posN }), { s: 0, n: 0 });
  return { site: site.Url, clicks, impressions, ctr: impressions ? Math.round(clicks / impressions * 1000) / 10 : null, position: posAll.n ? Math.round(posAll.s / posAll.n * 10) / 10 : null, queries: top, verified: true };
}
