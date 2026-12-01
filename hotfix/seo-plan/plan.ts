// SEO & GEO/AEO keyword strategy for proposals.
// The brief's "SEO & AEO focus" (services to focus on, areas, extra keywords, limits) is saved per proposal in
// D1 table f2b_proposal_seo — outside the proposal record, so it never races the studio's own autosave.
// The keyword slide is built from it: each keyword → the page or blog we'll create → type → month.
import { businessArea, businessServices, industryServices } from "./brand";

export type Row = { k: string; t: string; title: string; m: string };
/** Saved per proposal. rows = null → built from the focus; a list → edited on the slide (reset when the focus changes). */
export type SeoData = { focus?: string; areas?: string; extra?: string; kw?: number | null; blogs?: number | null; geo?: number | null; off?: boolean; rows?: Row[] | null };
export type Plan = { kw: number; blogs: number; geo: number; off: boolean; rows: Row[]; custom: boolean };
export type Ctx = {
  accent?: string;
  slides: Array<{ id: string; kind: string; hidden?: boolean; data?: Record<string, any> }>;
  brand?: { businessName?: string; services?: string; description?: string; areas?: string };
  campaigns?: Array<{ name?: string }>;
  seo?: SeoData | null;
};

export const TYPES: Record<string, string> = { S: "Service page", L: "Area page", B: "SEO blog", G: "GEO blog" };
export const MAX_ROWS = 20;

/** Where the slide goes: after the last core (not add-on) SEO / GEO slide. */
export function placement(ctx: Ctx) {
  const core = (ctx.slides || []).filter((s) => s && s.kind === "service" && !s.hidden && !s.data?.upsell && ["seo", "geo"].includes(String(s.data?.serviceKey || "")));
  if (!core.length) return null;
  const host = core.find((s) => s.data?.serviceKey === "seo") || core[0];
  return { host, after: core[core.length - 1], hasSeo: core.some((s) => s.data?.serviceKey === "seo"), hasGeo: core.some((s) => s.data?.serviceKey === "geo") };
}

/** Recommended limits: SEO (€297) → 10 keywords + 2 blogs/month; GEO & AEO (€247) → 4 GEO blogs/month; both → 15 keywords. */
export function defaults(hasSeo: boolean, hasGeo: boolean) {
  return { kw: hasSeo && hasGeo ? 15 : hasSeo ? 10 : 8, blogs: hasSeo ? 2 : 0, geo: hasGeo ? 4 : 0 };
}

const n0 = (v: unknown, d: number, max = 20) => { const n = Number(v); return v === null || v === undefined || v === "" || !Number.isFinite(n) ? d : Math.max(0, Math.min(max, Math.round(n))); };
export function limitsOf(seo: SeoData | null | undefined, hasSeo: boolean, hasGeo: boolean) {
  const d = defaults(hasSeo, hasGeo);
  return { kw: Math.max(1, n0(seo?.kw, d.kw, MAX_ROWS)), blogs: n0(seo?.blogs, d.blogs), geo: n0(seo?.geo, d.geo) };
}

export const splitList = (s: unknown) => String(s || "").split(/[,\n;•|]+/).map((x) => x.trim()).filter(Boolean);
const tc = (s: string) => s.replace(/\b([a-z])/g, (m) => m.toUpperCase());
const lc = (s: string) => s.toLowerCase();
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The services the plan is built around: the brief's focus list, else the business's services. */
export function focusServices(ctx: Ctx): string[] {
  const focus = splitList(ctx.seo?.focus);
  if (focus.length) return focus.slice(0, 8);
  const brand = { businessName: "", services: "", description: "", areas: "", ...(ctx.brand || {}) };
  const generic = /^(homes?|houses?|businesses|business|customers?|clients?|people|families|homeowners?|companies|landlords?|everyone|you)$/i;
  let services = businessServices(brand).map((s) => s.trim()).filter((s) => s && !generic.test(s));
  if (!services.length) services = (ctx.campaigns || []).map((c) => String(c?.name || "").replace(/\s*campaign$/i, "").trim()).filter(Boolean);
  if (!services.length) services = industryServices(`${brand.businessName} ${brand.description}`);
  if (!services.length) services = [brand.businessName || "Our services"];
  return services.slice(0, 6);
}
export function focusAreas(ctx: Ctx): string[] {
  const own = splitList(ctx.seo?.areas).filter((a) => a.length > 1);
  if (own.length) return own;
  const brand = { areas: "", description: "", ...(ctx.brand || {}) };
  const areas = splitList(brand.areas).filter((a) => a.length > 2);
  if (areas.length) return areas;
  const one = businessArea(brand);
  return one ? [one] : [];
}

export function generate(ctx: Ctx, hasSeo: boolean, hasGeo: boolean, limits = limitsOf(ctx.seo, hasSeo, hasGeo)): Row[] {
  const services = focusServices(ctx);
  const areas = focusAreas(ctx);
  const main = areas[0] || "";
  const inA = main ? ` in ${main}` : "";
  const aLc = main ? ` ${lc(main)}` : "";
  const now = new Date();
  const y = now.getMonth() >= 10 ? now.getFullYear() + 1 : now.getFullYear();
  const rows: Row[] = [];
  const seen = new Set<string>();
  const kw = Math.min(MAX_ROWS, Math.max(1, limits.kw || 1));
  const push = (r: Row) => { const key = lc(r.k); if (!r.k || seen.has(key) || rows.length >= kw) return; seen.add(key); rows.push(r); };

  // Keywords typed into the brief come first: questions become blogs, the rest get their own page.
  for (const raw of splitList(String(ctx.seo?.extra || "").replace(/,/g, "\n"))) {
    const k = lc(raw).replace(/\?+$/, "");
    const question = /^(who|what|whats|what's|how|why|when|where|which|is|are|can|do|does|should|best)\b/.test(k);
    if (question) push({ k, t: hasGeo ? "G" : "B", title: cap(k) + (/^best\b/.test(k) ? `: what to look for` : "?"), m: "1" });
    else push({ k, t: hasSeo ? "S" : "G", title: hasSeo ? tc(k) : `${cap(k)}: what you need to know`, m: "1" });
  }
  if (hasSeo) {
    services.forEach((s) => push({ k: lc(s) + aLc, t: "S", title: `${tc(s)}${inA}`, m: "1" }));
    areas.slice(1, 3).forEach((a) => push({ k: `${lc(services[0])} ${lc(a)}`, t: "L", title: `${tc(services[0])} in ${a}`, m: "2" }));
  }
  const seoT = (s: string): [string, string][] => [
    [`${lc(s)} prices${aLc}`, `${tc(s)} prices${inA}: what to expect in ${y}`],
    [`${lc(s)} near me`, `Choosing ${lc(s)}${inA}: a local guide`],
    [`${lc(s)} checklist`, `${cap(s)}: a simple checklist before you book`],
  ];
  const geoT = (s: string): [string, string][] => [
    [`best ${lc(s)}${main ? ` in ${lc(main)}` : " near me"}`, `Who's the best for ${lc(s)}${inA}? What to look for`],
    [`how long does ${lc(s)} take`, `${cap(s)}: how long does it take?`],
    [`questions before booking ${lc(s)}`, `Questions to ask before booking ${lc(s)}${inA}`],
    [`is ${lc(s)} worth it`, `${cap(s)}: is it worth it? Honest answers`],
  ];
  let bi = 0, gi = 0;
  const n = services.length;
  for (let m = 1; m <= 12 && rows.length < kw; m++) {
    if (!limits.blogs && !limits.geo) break;
    for (let i = 0; i < limits.blogs; i++, bi++) { const s = services[bi % n]; const [k, title] = seoT(s)[Math.floor(bi / n) % 3]; push({ k, t: "B", title, m: String(m) }); }
    for (let i = 0; i < limits.geo; i++, gi++) { const s = services[gi % n]; const [k, title] = geoT(s)[Math.floor(gi / n) % 4]; push({ k, t: "G", title, m: String(m) }); }
  }
  return rows.map((r, i) => ({ r, i })).sort((a, b) => Number(a.r.m) - Number(b.r.m) || a.i - b.i).map((x) => x.r);
}

export function cleanRows(rows: unknown): Row[] | null {
  if (!Array.isArray(rows)) return null;
  return rows.slice(0, MAX_ROWS).map((r: any) => ({ k: String(r?.k || "").slice(0, 80), t: TYPES[String(r?.t)] ? String(r.t) : "B", title: String(r?.title || "").slice(0, 140), m: String(r?.m || "1").replace(/\D/g, "").slice(0, 2) || "1" }));
}

/** Everything needed to draw the slide (null = no core SEO/GEO slide). */
export function planFor(ctx: Ctx) {
  const where = placement(ctx);
  if (!where) return null;
  const limits = limitsOf(ctx.seo, where.hasSeo, where.hasGeo);
  const saved = cleanRows(ctx.seo?.rows);
  const plan: Plan = { ...limits, off: !!ctx.seo?.off, rows: saved && saved.length ? saved : generate(ctx, where.hasSeo, where.hasGeo, limits), custom: !!(saved && saved.length) };
  return { ...where, plan };
}
