// SEO & GEO keyword strategy for proposals (1 Dec).
// Stored on the proposal's core SEO slide (or GEO slide when there's no SEO) as one text field, `seoPlan`:
//   #v1|<keyword limit>|<SEO blogs per month>|<GEO blogs per month>|<1 = slide hidden>
//   keyword¦type¦page or post title¦month        (one line per keyword; type S/L/B/G)
// One field means every edit is a single save, so nothing can race. Empty = the suggested plan is shown.
import { businessArea, businessServices, industryServices } from "../../lib/proposals/deck";

export type Row = { k: string; t: string; title: string; m: string };
export type Plan = { kw: number; blogs: number; geo: number; off: boolean; rows: Row[]; saved: boolean };
export type Ctx = {
  accent?: string;
  slides: Array<{ id: string; kind: string; hidden?: boolean; data?: Record<string, any> }>;
  brand?: { businessName?: string; services?: string; description?: string; areas?: string };
  campaigns?: Array<{ name?: string }>;
};

export const TYPES: Record<string, string> = { S: "Service page", L: "Area page", B: "SEO blog", G: "GEO blog" };
const MAX_ROWS = 20;

/** Where the strategy lives: the first core (not add-on) SEO slide, else GEO; shown after the last of them. */
export function placement(ctx: Ctx) {
  const core = (ctx.slides || []).filter((s) => s && s.kind === "service" && !s.hidden && !s.data?.upsell && ["seo", "geo"].includes(String(s.data?.serviceKey || "")));
  if (!core.length) return null;
  const host = core.find((s) => s.data?.serviceKey === "seo") || core[0];
  return { host, after: core[core.length - 1], hasSeo: core.some((s) => s.data?.serviceKey === "seo"), hasGeo: core.some((s) => s.data?.serviceKey === "geo") };
}

/** Recommended limits: SEO €297 → 10 keywords + 2 blogs/month; GEO €247 → 4 GEO blogs/month; both → 15 keywords. */
export function defaults(hasSeo: boolean, hasGeo: boolean) {
  return { kw: hasSeo && hasGeo ? 15 : hasSeo ? 10 : 8, blogs: hasSeo ? 2 : 0, geo: hasGeo ? 4 : 0 };
}

const num = (v: string | undefined, d: number) => { const n = parseInt(String(v ?? ""), 10); return Number.isFinite(n) ? Math.max(0, Math.min(99, n)) : d; };

export function parsePlan(raw: unknown, hasSeo: boolean, hasGeo: boolean): Plan | null {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text.startsWith("#v1")) return null;
  const [head, ...lines] = text.split("\n");
  const h = head.split("|");
  const d = defaults(hasSeo, hasGeo);
  const rows = lines.map((line) => { const [k = "", t = "B", title = "", m = ""] = line.split("¦"); return { k: k.trim(), t: TYPES[t.trim()] ? t.trim() : "B", title: title.trim(), m: m.replace(/\D/g, "") }; }).slice(0, MAX_ROWS);
  return { kw: num(h[1], d.kw), blogs: num(h[2], d.blogs), geo: num(h[3], d.geo), off: h[4] === "1", rows, saved: true };
}

export function serialize(plan: Plan): string {
  const head = `#v1|${plan.kw}|${plan.blogs}|${plan.geo}|${plan.off ? "1" : ""}`;
  const clean = (s: string, n: number) => String(s || "").replace(/[¦\n\r|]+/g, " ").trim().slice(0, n);
  let titleMax = 80;
  for (;;) {
    const out = [head, ...plan.rows.slice(0, MAX_ROWS).map((r) => [clean(r.k, 60), r.t, clean(r.title, titleMax), r.m].join("¦"))].join("\n");
    if (out.length <= 1990 || titleMax <= 30) return out.slice(0, 1990);
    titleMax -= 10; // proposal text fields hold 2,000 characters
  }
}

const tc = (s: string) => s.replace(/\b([a-z])/g, (m) => m.toUpperCase());
const lc = (s: string) => s.toLowerCase();
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function generate(ctx: Ctx, hasSeo: boolean, hasGeo: boolean, limits = defaults(hasSeo, hasGeo)): Row[] {
  const brand = { businessName: "", services: "", description: "", areas: "", ...(ctx.brand || {}) };
  const generic = /^(homes?|houses?|businesses|business|customers?|clients?|people|families|homeowners?|companies|landlords?|everyone|you)$/i;
  let services = businessServices(brand as any).map((s) => s.trim()).filter((s) => s && !generic.test(s));
  if (!services.length) services = (ctx.campaigns || []).map((c) => String(c?.name || "").replace(/\s*campaign$/i, "").trim()).filter(Boolean);
  if (!services.length) services = industryServices(`${brand.businessName} ${brand.description}`);
  if (!services.length) services = [brand.businessName || "Our services"];
  services = services.slice(0, 6);
  const areas = String(brand.areas || "").split(/[,\n;]/).map((a) => a.trim()).filter((a) => a.length > 2);
  const main = areas[0] || businessArea(brand as any) || "";
  const inA = main ? ` in ${main}` : "";
  const aLc = main ? ` ${lc(main)}` : "";
  const now = new Date();
  const y = now.getMonth() >= 10 ? now.getFullYear() + 1 : now.getFullYear();
  const rows: Row[] = [];
  const seen = new Set<string>();
  const push = (r: Row) => { const key = lc(r.k); if (!r.k || seen.has(key)) return; seen.add(key); rows.push(r); };
  const kw = Math.min(MAX_ROWS, Math.max(1, limits.kw || 1));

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
    for (let i = 0; i < limits.blogs && rows.length < kw; i++, bi++) { const s = services[bi % n]; const [k, title] = seoT(s)[Math.floor(bi / n) % 3]; push({ k, t: "B", title, m: String(m) }); }
    for (let i = 0; i < limits.geo && rows.length < kw; i++, gi++) { const s = services[gi % n]; const [k, title] = geoT(s)[Math.floor(gi / n) % 4]; push({ k, t: "G", title, m: String(m) }); }
    if (!limits.blogs && !limits.geo) break;
  }
  return rows.slice(0, kw).map((r, i) => ({ r, i })).sort((a, b) => Number(a.r.m) - Number(b.r.m) || a.i - b.i).map((x) => x.r);
}

/** The plan to show: the saved one, or the suggested one (not saved until edited). */
export function planFor(ctx: Ctx) {
  const where = placement(ctx);
  if (!where) return null;
  const saved = parsePlan(where.host.data?.seoPlan, where.hasSeo, where.hasGeo);
  const d = defaults(where.hasSeo, where.hasGeo);
  const suggested: Plan = { ...d, off: false, rows: generate(ctx, where.hasSeo, where.hasGeo, d), saved: false };
  return { ...where, plan: saved || suggested, suggested };
}
