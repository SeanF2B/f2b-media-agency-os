// 1 Dec: proposal keyword & blog limits + SEO/GEO keyword strategy slide (see plan.ts / client.ts).
// Wraps the previous main module and only adds a script to HTML pages; nothing else changes.
// @ts-ignore — resolved at deploy time to the module that was main before this one
import * as prev from "./f2b-findings.js";
// @ts-ignore
export * from "./f2b-findings.js";
// @ts-ignore — replaced by the bundled browser script at build time
import CLIENT from "client-src";

const base: any = (prev as any).default;
const safe = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");
const scriptTag = `<script>${CLIENT.replace(/<\/script/gi, "<\\/script")}</script>`;

async function shareCtx(env: any, token: string) {
  if (!env.DB) return null;
  const row: any = await env.DB.prepare("SELECT deck, brand, inputs FROM proposals WHERE share_token=?1 LIMIT 1").bind(token).first().catch(() => null);
  if (!row) return null;
  const parse = (s: string) => { try { return JSON.parse(s || "null"); } catch { return null; } };
  const deck = parse(row.deck), brand = parse(row.brand) || {}, inputs = parse(row.inputs) || {};
  if (!deck || !Array.isArray(deck.slides)) return null;
  const slides = deck.slides.filter((s: any) => s && s.kind === "service").map((s: any) => ({ id: s.id, kind: s.kind, hidden: !!s.hidden, data: { serviceKey: s.data?.serviceKey, upsell: s.data?.upsell, seoPlan: s.data?.seoPlan } }));
  if (!slides.some((s: any) => ["seo", "geo"].includes(s.data.serviceKey) && !s.hidden && !s.data.upsell)) return null;
  return { accent: deck.accent, slides, brand: { businessName: brand.businessName, services: brand.services, description: brand.description, areas: brand.areas }, campaigns: (inputs.campaigns || []).map((c: any) => ({ name: c?.name })) };
}

export default { ...base,
  async fetch(request: Request, env: any, ctx: any) {
    const res: Response = await base.fetch.call(base, request, env, ctx);
    try {
      if (request.method !== "GET" || !res) return res;
      const ct = res.headers.get("content-type") || "";
      if (!ct.includes("text/html")) return res;
      const u = new URL(request.url);
      const m = u.pathname.match(/^\/f\/proposal\/([^/]+)/);
      if (u.pathname.startsWith("/api/") || (u.pathname.startsWith("/f/") && !m)) return res;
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
