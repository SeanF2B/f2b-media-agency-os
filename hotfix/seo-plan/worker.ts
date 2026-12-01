// 1 Dec: proposal "SEO & AEO focus" in the brief + the "Keyword strategy" slide (see plan.ts / client.ts).
// Wraps the previous main module. Adds: /api/f2b-seo (read/save the focus for one proposal, same access as the
// proposal itself) and a script on HTML pages. Nothing else changes.
// @ts-ignore — resolved at deploy time to the module that was main before this one
import * as prev from "./f2b-findings.js";
// @ts-ignore
export * from "./f2b-findings.js";
// @ts-ignore — replaced by the bundled browser script at build time
import CLIENT from "client-src";
import { MAX_ROWS, cleanRows, type SeoData } from "./plan";

const base: any = (prev as any).default;
const safe = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");
const scriptTag = `<script>${CLIENT.replace(/<\/script/gi, "<\\/script")}</script>`;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const parse = (s: unknown) => { try { return JSON.parse(String(s || "null")); } catch { return null; } };

let tableReady = false;
async function ensureTable(db: any) {
  if (tableReady) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS f2b_proposal_seo (proposal_id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT NOT NULL)").run();
  tableReady = true;
}
async function readSeo(db: any, id: string): Promise<SeoData | null> {
  await ensureTable(db);
  const row: any = await db.prepare("SELECT data FROM f2b_proposal_seo WHERE proposal_id=?1").bind(id).first();
  return row ? parse(row.data) : null;
}
function cleanSeo(raw: any): SeoData {
  const num = (v: unknown, max: number) => v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.min(max, Math.round(Number(v))));
  return { focus: String(raw?.focus || "").slice(0, 600), areas: String(raw?.areas || "").slice(0, 600), extra: String(raw?.extra || "").slice(0, 1200), kw: num(raw?.kw, MAX_ROWS), blogs: num(raw?.blogs, 20), geo: num(raw?.geo, 20), off: !!raw?.off, rows: cleanRows(raw?.rows) };
}

/** Same access rule as the proposal: ask the app for it with the caller's own sign-in. */
async function canOpen(request: Request, env: any, ctx: any, id: string) {
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(id)) return false;
  const u = new URL(request.url);
  const check = new Request(`${u.origin}/api/proposals?id=${encodeURIComponent(id)}`, { method: "GET", headers: request.headers });
  const res: Response = await base.fetch.call(base, check, env, ctx);
  return res.status === 200;
}

async function api(request: Request, env: any, ctx: any) {
  if (!env.DB) return json({ error: "No database" }, 500);
  if (request.method === "GET") {
    const id = new URL(request.url).searchParams.get("id") || "";
    if (!(await canOpen(request, env, ctx, id))) return json({ error: "Not found" }, 404);
    return json({ seo: (await readSeo(env.DB, id)) || {} });
  }
  if (request.method === "POST") {
    const body: any = await request.json().catch(() => ({}));
    const id = String(body?.id || "");
    if (!(await canOpen(request, env, ctx, id))) return json({ error: "Not found" }, 404);
    await ensureTable(env.DB);
    const seo = cleanSeo(body?.seo);
    await env.DB.prepare("INSERT INTO f2b_proposal_seo (proposal_id, data, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(proposal_id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at").bind(id, JSON.stringify(seo), new Date().toISOString()).run();
    return json({ seo });
  }
  return json({ error: "Method not allowed" }, 405);
}

async function shareCtx(env: any, token: string) {
  if (!env.DB) return null;
  const row: any = await env.DB.prepare("SELECT id, deck, brand, inputs FROM proposals WHERE share_token=?1 LIMIT 1").bind(token).first().catch(() => null);
  if (!row) return null;
  const deck = parse(row.deck), brand = parse(row.brand) || {}, inputs = parse(row.inputs) || {};
  if (!deck || !Array.isArray(deck.slides)) return null;
  const slides = deck.slides.filter((s: any) => s && s.kind === "service").map((s: any) => ({ id: s.id, kind: s.kind, hidden: !!s.hidden, data: { serviceKey: s.data?.serviceKey, upsell: s.data?.upsell } }));
  if (!slides.some((s: any) => ["seo", "geo"].includes(s.data.serviceKey) && !s.hidden && !s.data.upsell)) return null;
  const seo = await readSeo(env.DB, row.id).catch(() => null);
  return { accent: deck.accent, slides, brand: { businessName: brand.businessName, services: brand.services, description: brand.description, areas: brand.areas }, campaigns: (inputs.campaigns || []).map((c: any) => ({ name: c?.name })), seo: seo || {} };
}

export default { ...base,
  async fetch(request: Request, env: any, ctx: any) {
    const url = new URL(request.url);
    if (url.pathname === "/api/f2b-seo") {
      try { return await api(request, env, ctx); } catch (e) { console.error("f2b-seo", e); return json({ error: "Something went wrong" }, 500); }
    }
    const res: Response = await base.fetch.call(base, request, env, ctx);
    try {
      if (request.method !== "GET" || !res) return res;
      const ct = res.headers.get("content-type") || "";
      if (!ct.includes("text/html")) return res;
      const m = url.pathname.match(/^\/f\/proposal\/([^/]+)/);
      if (url.pathname.startsWith("/api/") || (url.pathname.startsWith("/f/") && !m)) return res;
      let tag = scriptTag;
      if (m) {
        const c = await shareCtx(env, decodeURIComponent(m[1])).catch(() => null);
        if (!c) return res;
        tag = `<script>window.__f2bSEO=${safe(c)}</script>` + scriptTag;
      }
      return new HTMLRewriter().on("body", { element(e) { e.append(tag, { html: true }); } }).transform(res);
    } catch (e) { return res; }
  },
};
