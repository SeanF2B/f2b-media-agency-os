import { env } from "cloudflare:workers";
import { loadCachedMarketingData } from "@/lib/marketing-data-history";

// Google Business posts and reviews through Windsor.ai: the same connector that already syncs each client's Business
// Profile calls / views / website clicks. Used whenever the OS's own Google Business connection isn't connected (or
// doesn't manage the profile), so posts and reviews show for every client Windsor can see. Cached 3 hours per client.
type Row = Record<string, unknown>;
type WClient = { id: string; googleBusinessProfileAccountId?: string; googleBusinessProfileLocationId?: string };

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && v !== null && v !== "" ? n : null; };
const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
const stars = (v: unknown) => STARS[String(v || "").toUpperCase()] ?? num(v);

async function windsor(accountId: string, fields: string, from: string, to: string, maxRows = "500") {
  const key = env.WINDSOR_API_KEY;
  if (!key) throw new Error("Windsor isn’t connected.");
  const params = new URLSearchParams({ api_key: key, fields, select_accounts: accountId, date_from: from, date_to: to, _max_rows: maxRows, _renderer: "json" });
  const res = await fetch(`https://connectors.windsor.ai/google_my_business?${params}`, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Windsor Business Profile read failed (HTTP ${res.status}).`);
  const payload = await res.json() as { data?: Row[] };
  if (!Array.isArray(payload.data)) throw new Error("Windsor returned an unexpected Business Profile response.");
  return payload.data;
}
const mine = (rows: Row[], locationId: string) => {
  const id = locationId.replace(/^locations\//, "");
  return rows.filter((r) => !r.location_id || String(r.location_id).replace(/^locations\//, "") === id);
};

async function clientOf(clientId: string): Promise<WClient | null> {
  const row = await env.DB!.prepare("SELECT json_extract(j.value,'$.googleBusinessProfileAccountId') AS a, json_extract(j.value,'$.googleBusinessProfileLocationId') AS l FROM workspace_documents w, json_each(w.data,'$.clients') j WHERE w.id='f2b-agency' AND json_extract(j.value,'$.id')=?1").bind(clientId).first<{ a: string | null; l: string | null }>();
  return row ? { id: clientId, googleBusinessProfileAccountId: String(row.a || ""), googleBusinessProfileLocationId: String(row.l || "") } : null;
}

export type WindsorPost = { id: string; summary: string; image: string; at: string; url: string; state: string };
/** Every post on the client's profile in the last year, newest first. Null when the client has no mapped profile. */
export async function windsorGbpPosts(ownerId: string, clientId: string): Promise<WindsorPost[] | null> {
  const c = await clientOf(clientId);
  const account = c?.googleBusinessProfileAccountId || c?.googleBusinessProfileLocationId || "";
  const location = c?.googleBusinessProfileLocationId || account;
  if (!account || !env.WINDSOR_API_KEY) return null;
  return (await loadCachedMarketingData({ db: env.DB! as never, ownerId, clientId, service: "Google Business Profile", key: JSON.stringify({ report: "windsor-gbp-posts", account }), ttlMs: 3 * 3600_000 }, async () => {
    const rows = mine(await windsor(account, "location_id,post_id,post_summary,post_create_time,post_update_time,post_media_google_url,post_search_url,post_state,post_topic_type", day(-365), day(0)), location);
    const byId = new Map<string, WindsorPost>();
    for (const r of rows) {
      const id = String(r.post_id || ""); if (!id) continue;
      const prev = byId.get(id);
      const image = String(r.post_media_google_url || "");
      byId.set(id, { id, summary: String(r.post_summary || prev?.summary || ""), image: prev?.image || (/^https:\/\//.test(image) ? image : ""), at: String(r.post_create_time || r.post_update_time || prev?.at || ""), url: String(r.post_search_url || prev?.url || ""), state: String(r.post_state || prev?.state || "LIVE") });
    }
    return [...byId.values()].filter((p) => p.summary || p.image).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 20);
  })).data;
}

export type WindsorReviews = { total: number | null; averageRating: number | null; recent: Array<{ reviewer: string; rating: string; comment: string; createdAt: string; reply: string }> };
/** All-time rating and review count plus the latest reviews. Null when the client has no mapped profile. */
export async function windsorGbpReviews(ownerId: string, clientId: string): Promise<WindsorReviews | null> {
  const c = await clientOf(clientId);
  const account = c?.googleBusinessProfileAccountId || c?.googleBusinessProfileLocationId || "";
  const location = c?.googleBusinessProfileLocationId || account;
  if (!account || !env.WINDSOR_API_KEY) return null;
  return (await loadCachedMarketingData({ db: env.DB! as never, ownerId, clientId, service: "Google Business Profile", key: JSON.stringify({ report: "windsor-gbp-reviews", account }), ttlMs: 3 * 3600_000 }, async () => {
    // Reviews are dated rows, so read from 2010 to today to get the lifetime total / rating on every row.
    const rows = mine(await windsor(account, "location_id,review_id,review_reviewer,review_comment,review_star_rating,review_create_time,review_reply_comment,review_total_count,review_average_rating_total", "2010-01-01", day(0), "1000"), location);
    const totals = rows.map((r) => num(r.review_total_count)).filter((n): n is number => n != null);
    const avgs = rows.map((r) => num(r.review_average_rating_total)).filter((n): n is number => n != null && n > 0);
    const seen = new Set<string>();
    const list = rows.filter((r) => { const id = String(r.review_id || `${r.review_reviewer}|${r.review_create_time}`); if (!r.review_star_rating && !r.review_comment || seen.has(id)) return false; seen.add(id); return true; });
    const rated = list.map((r) => stars(r.review_star_rating)).filter((n): n is number => n != null);
    return {
      total: totals.length ? Math.max(...totals) : list.length || null,
      averageRating: avgs.length ? avgs[0] : rated.length ? Math.round(rated.reduce((a, b) => a + b, 0) / rated.length * 10) / 10 : null,
      recent: list.sort((a, b) => String(b.review_create_time || "").localeCompare(String(a.review_create_time || ""))).slice(0, 20).map((r) => ({ reviewer: String(r.review_reviewer || "Google user"), rating: String(stars(r.review_star_rating) ?? ""), comment: String(r.review_comment || ""), createdAt: String(r.review_create_time || ""), reply: String(r.review_reply_comment || "") })),
    };
  })).data;
}

/** Cron (every 12h): give every active client a Business Profile location automatically. For each client with no
 *  location, or whose location Windsor can't read, find the Windsor location whose website (or name) matches the
 *  client's and save it on the client record, so calls, views, posts and reviews work the same for every account. */
export async function autoMapGbpLocations(now = new Date()) {
  const db = env.DB as D1Database | undefined;
  const key = env.WINDSOR_API_KEY;
  if (!db || !key) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS gbp_automap_state (id TEXT PRIMARY KEY, ran_at TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '')").run();
  const last = await db.prepare("SELECT ran_at FROM gbp_automap_state WHERE id='last'").first<{ ran_at: string }>();
  if (last && now.getTime() - Date.parse(last.ran_at) < 12 * 3_600_000) return;
  await db.prepare("INSERT INTO gbp_automap_state (id, ran_at) VALUES ('last', ?1) ON CONFLICT(id) DO UPDATE SET ran_at=excluded.ran_at").bind(now.toISOString()).run();
  const row = await db.prepare("SELECT data FROM workspace_documents WHERE id='f2b-agency'").first<{ data: string }>();
  if (!row?.data) return;
  const ws = JSON.parse(row.data) as { clients?: Array<{ id: string; name?: string; status?: string; website?: string; wordpressSiteUrl?: string; googleSearchConsoleAccountId?: string; googleBusinessProfileAccountId?: string; googleBusinessProfileLocationId?: string }> };
  const host = (v?: string) => { try { return v ? new URL(/^https?:/.test(v) ? v : `https://${v}`).hostname.replace(/^www\./, "").toLowerCase() : ""; } catch { return ""; } };
  const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, "");
  // Every location Windsor can read.
  const accRes = await fetch(`https://onboard.windsor.ai/api/common/ds-accounts?${new URLSearchParams({ datasource: "google_my_business", api_key: key })}`, { signal: AbortSignal.timeout(15_000) });
  if (!accRes.ok) return;
  const accPayload = await accRes.json() as Array<{ account_id?: string; datasource?: string; status?: string }> | { data?: Array<{ account_id?: string; datasource?: string; status?: string }> };
  const accounts = (Array.isArray(accPayload) ? accPayload : accPayload.data || []).filter((a) => a.account_id && (!a.datasource || a.datasource === "google_my_business") && String(a.status || "active").toLowerCase() !== "inactive");
  const locations = new Map<string, { account: string; location: string; title: string; site: string }>();
  for (const a of accounts.slice(0, 40)) {
    const rows = await windsor(String(a.account_id), "account_id,location_id,location_title,location_website_uri", new Date(now.getTime() - 30 * 86_400_000).toISOString().slice(0, 10), now.toISOString().slice(0, 10), "200").catch(() => []);
    for (const r of rows) { const loc = String(r.location_id || ""); if (loc && !locations.has(loc)) locations.set(loc, { account: String(a.account_id), location: loc.startsWith("locations/") ? loc : `locations/${loc}`, title: String(r.location_title || ""), site: host(String(r.location_website_uri || "")) }); }
  }
  if (!locations.size) return;
  const readable = new Set([...locations.values()].map((l) => l.location));
  const changes: string[] = [];
  for (const [index, c] of (ws.clients || []).entries()) {
    if (!/^active$/i.test(String(c.status || "Active"))) continue;
    const mapped = String(c.googleBusinessProfileLocationId || "");
    if (mapped && readable.has(mapped.startsWith("locations/") ? mapped : `locations/${mapped}`)) continue;
    const sites = [host(c.website), host(c.wordpressSiteUrl), host(String(c.googleSearchConsoleAccountId || "").replace(/^sc-domain:/, ""))].filter(Boolean);
    const name = norm(String(c.name || ""));
    const hit = [...locations.values()].find((l) => l.site && sites.includes(l.site)) || (name.length >= 5 ? [...locations.values()].find((l) => norm(l.title).includes(name) || (norm(l.title).length >= 5 && name.includes(norm(l.title)))) : undefined);
    if (!hit) continue;
    // Update just this client inside the workspace JSON (no full-document rewrite, so nothing else is overwritten).
    await db.prepare("UPDATE workspace_documents SET data = json_set(data, '$.clients[' || ?1 || '].googleBusinessProfileLocationId', ?2, '$.clients[' || ?1 || '].googleBusinessProfileAccountId', ?3) WHERE id='f2b-agency' AND json_extract(data, '$.clients[' || ?1 || '].id') = ?4")
      .bind(index, hit.location, hit.account, c.id).run();
    changes.push(`${c.name}: ${hit.title} (${hit.location})`);
  }
  await db.prepare("UPDATE gbp_automap_state SET detail=?1 WHERE id='last'").bind(JSON.stringify({ readable: [...locations.values()].map((l) => `${l.title} ${l.site}`), changes }).slice(0, 4000)).run();
}
