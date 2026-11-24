import { env } from "cloudflare:workers";
import { clientWebsite } from "@/lib/client-website";
import { dataForSeoCredentials } from "@/lib/dataforseo-credentials";

// Live "Where you show up" + Google Business data for every active client, refreshed automatically
// (24 Nov): daily Google and Bing positions for each tracked keyword, and the client's public Google
// Business listing (rating, review count and ALL posts, whether or not they were made in the OS).
// Uses the agency DataForSEO login, so no per-client connection is needed. One client per cron tick.
const STATE = "CREATE TABLE IF NOT EXISTS live_presence (owner_id TEXT NOT NULL, client_id TEXT NOT NULL, ranks_at TEXT NOT NULL DEFAULT '', gbp_at TEXT NOT NULL DEFAULT '', gbp_task TEXT NOT NULL DEFAULT '', gbp_task_at TEXT NOT NULL DEFAULT '', gbp_json TEXT NOT NULL DEFAULT '{}', error TEXT NOT NULL DEFAULT '', PRIMARY KEY (owner_id, client_id))";
const BING = "CREATE TABLE IF NOT EXISTS seo_bing_rank_checks (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, keyword_id TEXT NOT NULL, checked_at TEXT NOT NULL, position INTEGER, url TEXT, cost_usd REAL, error TEXT)";
const BING_IDX = "CREATE INDEX IF NOT EXISTS seo_bing_rank_checks_kw_idx ON seo_bing_rank_checks (owner_id, keyword_id, checked_at)";
const GOOGLE = "CREATE TABLE IF NOT EXISTS seo_rank_checks (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, keyword_id TEXT NOT NULL, checked_at TEXT NOT NULL, position INTEGER, url TEXT, competitors_json TEXT NOT NULL DEFAULT '{}', cost_usd REAL, error TEXT)";
const DAY = 20 * 3_600_000; // "daily", with slack so the 5-minute cron doesn't drift
const POSTS_EVERY = 12 * 3_600_000;

type Client = { id: string; name: string; company?: string; status?: string; kind?: string; website?: string; wordpressSiteUrl?: string; email?: string; seoLocations?: string[] };
export type PublicPost = { id: string; summary: string; image: string; at: string; url: string; state: string };
export type PublicGbp = { title?: string; cid?: string; url?: string; rating?: number | null; reviews?: number | null; posts?: PublicPost[]; postsAt?: string; infoAt?: string; note?: string };

const hostOf = (v?: string) => { try { return v ? new URL(/^https?:\/\//.test(v) ? v : `https://${v}`).hostname.replace(/^www\./, "").toLowerCase() : ""; } catch { return ""; } };
const norm = (v: string) => v.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();
const UK = /\b(uk|united kingdom|england|scotland|wales|northern ireland|london|birmingham|manchester|leeds|liverpool|bristol|glasgow|belfast)\b/i;
function locationCode(client: Client, keywordLocation = "") {
  const text = `${keywordLocation} ${(client.seoLocations || []).join(" ")}`;
  return UK.test(text) || /\.(co\.)?uk$/.test(hostOf(clientWebsite(client))) ? 2826 : 2372;
}

async function dfs(auth: string, path: string, body?: unknown) {
  const res = await fetch(`https://api.dataforseo.com/v3/${path}`, body ? { method: "POST", headers: { Authorization: auth, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(40_000) } : { headers: { Authorization: auth }, signal: AbortSignal.timeout(40_000) });
  const json = await res.json().catch(() => null) as any;
  const task = json?.tasks?.[0];
  if (!task) throw new Error(json?.status_message || `DataForSEO HTTP ${res.status}`);
  return task as { id: string; status_code: number; status_message: string; cost?: number; result?: any[] };
}

async function checkRanks(db: D1Database, ownerId: string, client: Client, auth: string, now: string) {
  const host = hostOf(clientWebsite(client));
  if (!host) return;
  // Clients with few tracked keywords get their top saved keywords (by monthly searches) added, up to 10.
  try {
    await db.prepare("CREATE TABLE IF NOT EXISTS seo_rank_keywords (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, client_id TEXT NOT NULL, keyword TEXT NOT NULL, location TEXT NOT NULL, device TEXT NOT NULL, grp TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, UNIQUE (owner_id, client_id, keyword, location, device))").run();
    const have = await db.prepare("SELECT COUNT(*) AS n FROM seo_rank_keywords WHERE owner_id = ?1 AND client_id = ?2").bind(ownerId, client.id).first<{ n: number }>();
    if (Number(have?.n || 0) < 5) {
      const saved = (await db.prepare("SELECT keyword FROM seo_saved_keywords WHERE owner_id = ?1 AND client_id = ?2 AND COALESCE(status,'') NOT IN ('negative','archived','deleted') ORDER BY COALESCE(avg_monthly_searches,0) DESC LIMIT 10").bind(ownerId, client.id).all<{ keyword: string }>().catch(() => ({ results: [] as Array<{ keyword: string }> }))).results || [];
      const location = String(client.seoLocations?.[0] || (locationCode(client) === 2826 ? "United Kingdom" : "Ireland"));
      const add = saved.map((r) => String(r.keyword || "").trim().toLowerCase()).filter(Boolean).slice(0, 10 - Number(have?.n || 0));
      if (add.length) await db.batch(add.map((keyword) => db.prepare("INSERT OR IGNORE INTO seo_rank_keywords (id, owner_id, client_id, keyword, location, device, grp, created_at) VALUES (?1,?2,?3,?4,?5,'desktop','Auto',?6)").bind(crypto.randomUUID(), ownerId, client.id, keyword, location, now)));
    }
  } catch { /* saved keywords optional */ }
  const kws = (await db.prepare("SELECT id, keyword, location, device FROM seo_rank_keywords WHERE owner_id = ?1 AND client_id = ?2 LIMIT 50").bind(ownerId, client.id).all<{ id: string; keyword: string; location: string; device: string }>().catch(() => ({ results: [] as never[] }))).results || [];
  if (!kws.length) return;
  const since = new Date(Date.now() - DAY).toISOString();
  const ids = kws.map((k) => k.id), marks = ids.map((_, i) => `?${i + 3}`).join(",");
  const doneG = new Set(((await db.prepare(`SELECT DISTINCT keyword_id FROM seo_rank_checks WHERE owner_id = ?1 AND checked_at >= ?2 AND error IS NULL AND keyword_id IN (${marks})`).bind(ownerId, since, ...ids).all<{ keyword_id: string }>()).results || []).map((r) => r.keyword_id));
  const doneB = new Set(((await db.prepare(`SELECT DISTINCT keyword_id FROM seo_bing_rank_checks WHERE owner_id = ?1 AND checked_at >= ?2 AND error IS NULL AND keyword_id IN (${marks})`).bind(ownerId, since, ...ids).all<{ keyword_id: string }>()).results || []).map((r) => r.keyword_id));
  const google: D1PreparedStatement[] = [], bing: D1PreparedStatement[] = [];
  const serp = async (engine: "google" | "bing", kw: (typeof kws)[number]) => {
    const task: Record<string, unknown> = { keyword: kw.keyword, language_code: "en", device: kw.device === "mobile" ? "mobile" : "desktop", depth: engine === "google" ? 100 : 50, location_code: locationCode(client, kw.location) };
    try {
      const t = await dfs(auth, `serp/${engine}/organic/live/regular`, [task]);
      if (t.status_code !== 20000) throw new Error(t.status_message);
      const mine = (t.result?.[0]?.items || []).find((it: any) => it?.type === "organic" && hostOf(it.url).endsWith(host));
      return { position: mine ? Number(mine.rank_group) : null, url: mine ? String(mine.url) : null, cost: typeof t.cost === "number" ? t.cost : null, error: null as string | null };
    } catch (e) { return { position: null, url: null, cost: null, error: e instanceof Error ? e.message.slice(0, 200) : "Failed" }; }
  };
  for (let i = 0; i < kws.length; i += 8) {
    await Promise.all(kws.slice(i, i + 8).flatMap((kw) => [
      doneG.has(kw.id) ? null : serp("google", kw).then((r) => { google.push(db.prepare("INSERT INTO seo_rank_checks (id, owner_id, keyword_id, checked_at, position, url, competitors_json, cost_usd, error) VALUES (?1,?2,?3,?4,?5,?6,'{}',?7,?8)").bind(crypto.randomUUID(), ownerId, kw.id, now, r.position, r.url, r.cost, r.error)); }),
      doneB.has(kw.id) ? null : serp("bing", kw).then((r) => { bing.push(db.prepare("INSERT INTO seo_bing_rank_checks (id, owner_id, keyword_id, checked_at, position, url, cost_usd, error) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)").bind(crypto.randomUUID(), ownerId, kw.id, now, r.position, r.url, r.cost, r.error)); }),
    ].filter(Boolean)));
  }
  if (google.length || bing.length) await db.batch([...google, ...bing]);
}

async function refreshGbp(db: D1Database, ownerId: string, client: Client, auth: string, state: { gbp_task: string; gbp_task_at: string; gbp_json: string; gbp_at: string }, now: string) {
  let gbp: PublicGbp = {}; try { gbp = JSON.parse(state.gbp_json || "{}"); } catch { /* reset */ }
  let task = state.gbp_task, taskAt = state.gbp_task_at;
  const code = locationCode(client);
  // 1) Finish a posts task posted on an earlier tick.
  if (task) {
    try {
      const t = await dfs(auth, `business_data/google/my_business_updates/task_get/${encodeURIComponent(task)}`);
      if (t.status_code === 20000) {
        const items = (t.result?.[0]?.items || []) as any[];
        gbp.posts = items.filter((it) => it && (it.type === "google_business_post" || it.post_text || it.snippet)).slice(0, 20).map((it, i) => {
          const img = Array.isArray(it.images_url) ? it.images_url[0] : it.images_url || it.image_url || "";
          const at = it.timestamp ? new Date(String(it.timestamp).replace(" +00:00", "Z").replace(" ", "T")).toISOString() : it.post_date ? new Date(it.post_date).toISOString() : "";
          return { id: String(it.post_id || it.url || `${task}-${i}`), summary: String(it.post_text || it.snippet || it.description || ""), image: String(img || ""), at: /Invalid/.test(at) ? "" : at, url: String(it.url || it.links?.[0]?.url || gbp.url || ""), state: "LIVE" };
        });
        gbp.postsAt = now; task = ""; taskAt = "";
      } else if (t.status_code !== 40601 && t.status_code !== 40602) { gbp.note = t.status_message; task = ""; taskAt = ""; } // 4060x = still queued
      else if (Date.now() - Date.parse(taskAt || now) > 6 * 3_600_000) { task = ""; taskAt = ""; }
    } catch (e) { gbp.note = e instanceof Error ? e.message.slice(0, 160) : "Posts couldn't be read"; }
  }
  // 2) Listing info (rating, reviews, cid) once a day.
  if (!gbp.infoAt || Date.now() - Date.parse(gbp.infoAt) > DAY) {
    const host = hostOf(clientWebsite(client));
    const area = String(client.seoLocations?.[0] || "").trim();
    const names = [client.company, client.name].filter((v): v is string => Boolean(v && v.trim()));
    for (const name of names.length ? names : [host]) {
      try {
        const t = await dfs(auth, "business_data/google/my_business_info/live", [{ keyword: `${name}${area ? ` ${area}` : ""}`, location_code: code, language_code: "en" }]);
        if (t.status_code !== 20000) throw new Error(t.status_message);
        const items = (t.result?.[0]?.items || []) as any[];
        const hit = items.find((it) => host && hostOf(it.url || it.domain).endsWith(host)) || items.find((it) => norm(String(it.title || "")).includes(norm(name)) || norm(name).includes(norm(String(it.title || ""))));
        if (hit) { gbp = { ...gbp, title: String(hit.title || ""), cid: String(hit.cid || ""), url: hit.cid ? `https://maps.google.com/?cid=${hit.cid}` : String(hit.check_url || ""), rating: hit.rating?.value ?? null, reviews: hit.rating?.votes_count ?? null, infoAt: now, note: "" }; break; }
        gbp.note = "No matching Google Business listing found"; gbp.infoAt = now;
      } catch (e) { gbp.note = e instanceof Error ? e.message.slice(0, 160) : "Listing couldn't be read"; }
    }
  }
  // 3) Ask for fresh posts every 12 hours (results collected on a later tick).
  if (!task && gbp.cid && (!gbp.postsAt || Date.now() - Date.parse(gbp.postsAt) > POSTS_EVERY)) {
    try {
      const t = await dfs(auth, "business_data/google/my_business_updates/task_post", [{ keyword: `cid:${gbp.cid}`, location_code: code, language_code: "en", depth: 20 }]);
      if (t.status_code === 20100 || t.status_code === 20000) { task = t.id; taskAt = now; } else gbp.note = t.status_message;
    } catch (e) { gbp.note = e instanceof Error ? e.message.slice(0, 160) : "Posts couldn't be requested"; }
  }
  await db.prepare("UPDATE live_presence SET gbp_at = ?3, gbp_task = ?4, gbp_task_at = ?5, gbp_json = ?6 WHERE owner_id = ?1 AND client_id = ?2").bind(ownerId, client.id, now, task, taskAt, JSON.stringify(gbp)).run();
}

/** Cron: refresh the client most overdue (ranks daily, Google Business every few hours). */
export async function processLivePresence(now = new Date()) {
  const db = env.DB as D1Database | undefined;
  if (!db) return;
  const row = await db.prepare("SELECT owner_id, json_extract(data, '$.ownerId') AS owner, json_extract(data, '$.clients') AS clients FROM workspace_documents WHERE id = 'f2b-agency'").first<{ owner_id: string; owner: string | null; clients: string | null }>();
  if (!row) return;
  const ownerId = String(row.owner || row.owner_id);
  const creds = await dataForSeoCredentials(db, ownerId) || await dataForSeoCredentials(db, row.owner_id);
  if (!creds) return;
  for (const sql of [STATE, BING, BING_IDX, GOOGLE]) await db.prepare(sql).run();
  const clients = (JSON.parse(row.clients || "[]") as Client[]).filter((c) => c?.id && String(c.status || "Active") === "Active" && !/prospect/i.test(String(c.kind || "")) && clientWebsite(c));
  if (!clients.length) return;
  const states = new Map(((await db.prepare("SELECT client_id, ranks_at, gbp_at, gbp_task, gbp_task_at, gbp_json FROM live_presence WHERE owner_id = ?1").bind(ownerId).all<{ client_id: string; ranks_at: string; gbp_at: string; gbp_task: string; gbp_task_at: string; gbp_json: string }>()).results || []).map((r) => [r.client_id, r]));
  const t = now.getTime();
  const pending = (c: Client) => { const s = states.get(c.id); return Boolean(s?.gbp_task) && t - Date.parse(s!.gbp_task_at || "1970") > 4 * 60_000; };
  const ranksDue = (c: Client) => { const s = states.get(c.id); return !s?.ranks_at || t - Date.parse(s.ranks_at) > DAY; };
  const gbpDue = (c: Client) => { const s = states.get(c.id); return !s?.gbp_at || t - Date.parse(s.gbp_at) > 3 * 3_600_000; };
  const client = clients.find(pending) || clients.filter((c) => ranksDue(c) || gbpDue(c)).sort((a, b) => String(states.get(a.id)?.ranks_at || "").localeCompare(String(states.get(b.id)?.ranks_at || "")))[0];
  if (!client) return;
  const iso = now.toISOString();
  await db.prepare("INSERT OR IGNORE INTO live_presence (owner_id, client_id) VALUES (?1, ?2)").bind(ownerId, client.id).run();
  const auth = `Basic ${btoa(`${creds.login}:${creds.password}`)}`;
  const state = states.get(client.id) || { client_id: client.id, ranks_at: "", gbp_at: "", gbp_task: "", gbp_task_at: "", gbp_json: "{}" };
  if (ranksDue(client)) {
    await checkRanks(db, ownerId, client, auth, iso).catch((e) => console.error("Live ranks failed", client.id, e instanceof Error ? e.message : e));
    await db.prepare("UPDATE live_presence SET ranks_at = ?3 WHERE owner_id = ?1 AND client_id = ?2").bind(ownerId, client.id, iso).run();
  }
  if (gbpDue(client) || pending(client)) await refreshGbp(db, ownerId, client, auth, state, iso).catch((e) => console.error("Live Google Business failed", client.id, e instanceof Error ? e.message : e));
}

/** Public Google Business listing (rating, reviews, posts) for one client, or null if none yet. */
export async function readPublicGbp(db: D1Database, ownerId: string, clientId: string): Promise<PublicGbp | null> {
  try {
    const r = await db.prepare("SELECT gbp_json FROM live_presence WHERE owner_id = ?1 AND client_id = ?2").bind(ownerId, clientId).first<{ gbp_json: string }>();
    const g = r ? JSON.parse(r.gbp_json || "{}") as PublicGbp : null;
    return g && (g.cid || g.posts?.length) ? g : null;
  } catch { return null; }
}

/** Latest Bing positions for the client's tracked keywords (from the daily checks), or null. */
export async function readBingRanks(db: D1Database, ownerId: string, clientId: string) {
  try {
    const kws = (await db.prepare("SELECT id, keyword FROM seo_rank_keywords WHERE owner_id = ?1 AND client_id = ?2 LIMIT 50").bind(ownerId, clientId).all<{ id: string; keyword: string }>()).results || [];
    if (!kws.length) return null;
    const rows = (await db.prepare(`SELECT keyword_id, checked_at, position FROM seo_bing_rank_checks WHERE owner_id = ?1 AND error IS NULL AND keyword_id IN (${kws.map((_, i) => `?${i + 2}`).join(",")}) ORDER BY checked_at DESC LIMIT 600`).bind(ownerId, ...kws.map((k) => k.id)).all<{ keyword_id: string; checked_at: string; position: number | null }>()).results || [];
    if (!rows.length) return null;
    const keywords = kws.map((k) => { const mine = rows.filter((r) => r.keyword_id === k.id); return { keyword: k.keyword, position: mine[0]?.position ?? null, previous: mine.find((r) => r.checked_at.slice(0, 10) < (mine[0]?.checked_at || "").slice(0, 10))?.position ?? null }; }).filter((k) => rows.some((r) => r.keyword_id === kws.find((x) => x.keyword === k.keyword)?.id));
    const ranked = keywords.map((k) => k.position).filter((p): p is number => typeof p === "number" && p > 0);
    const before = keywords.map((k) => k.previous).filter((p): p is number => typeof p === "number" && p > 0);
    const avg = (v: number[]) => v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) / 10 : null;
    return { position: avg(ranked), previous: avg(before), tracked: keywords.length, ranked: ranked.length, top3: ranked.filter((p) => p <= 3).length, checkedAt: rows[0].checked_at, keywords: keywords.sort((a, b) => (a.position ?? 999) - (b.position ?? 999)) };
  } catch { return null; }
}
