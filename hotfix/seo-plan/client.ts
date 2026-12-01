// Browser side: the Brief's "SEO & AEO focus" section, and the "Keyword strategy" slide drawn after the core
// SEO / GEO slides — in the Proposal Studio live preview (editable), the share link, full screen and PDF.
import { TYPES, defaults, focusAreas, focusServices, generate, limitsOf, planFor, type Ctx, type Row, type SeoData } from "./plan";

declare global { interface Window { __f2bSEO?: Ctx; __f2bSeoMain?: number; __f2bSeoSave?: (patch: SeoData) => void } }

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
const U = (css: string) => css.replace(/(-?)(\d+(?:\.\d+)?)u\b/g, "calc($1$2*var(--u))");
const ICON = {
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  page: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>',
  pen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  ai: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/></svg>',
};
const TYPE_ICON: Record<string, string> = { S: ICON.page, L: ICON.pin, B: ICON.pen, G: ICON.ai };

function css(accent: string) {
  return U(`
.slide.f2b-seo .in{display:flex;flex-direction:column;padding:60u 80u 50u;font-family:inherit}
.sq-head{text-align:center}
.sq-eb{color:${accent};font-size:20u;font-weight:700;letter-spacing:.08em;text-transform:uppercase;margin:0 0 8u}
.sq-h{font-size:46u;line-height:1.1;font-weight:700;margin:0;color:#0b0d12;letter-spacing:-.01em}
.sq-sub{font-size:18u;color:#6b7280;margin:10u 0 0}
.sq-stats{display:grid;gap:14u;margin:24u 0 20u}
.sq-stat{background:#f4f6fa;border-radius:16u;padding:14u 18u;display:flex;align-items:baseline;gap:10u}
.sq-stat b,.sq-stat b span{font-size:34u!important;line-height:1;color:${accent}!important;font-weight:800!important;min-width:20u}
.sq-stat span{font-size:15u;color:#374151;font-weight:600;line-height:1.25}
.sq-t{width:100%;border-collapse:separate;border-spacing:0;font-size:16.5u;color:#111827}
.sq-t th{text-align:left;font-size:12u;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:#9ca3af;padding:0 12u 8u}
.sq-t td{padding:10u 12u;border-top:1px solid #eef0f4;vertical-align:middle;line-height:1.3}
.sq-t.c{font-size:14.5u}.sq-t.c td{padding:7u 12u}
.sq-t.xs{font-size:13u}.sq-t.xs td{padding:5u 10u}
.sq-k{font-weight:600;white-space:nowrap}
.sq-k i{display:inline-flex;width:15u;height:15u;color:#9ca3af;vertical-align:-2u;margin-right:7u}.sq-k i svg,.sq-b svg{width:100%;height:100%}
.sq-b{display:inline-flex;align-items:center;gap:6u;border-radius:999px;padding:4u 11u;font-size:12.5u;font-weight:700;white-space:nowrap}
.sq-b svg{width:13u;height:13u}
.sq-b.S{background:#e8f0fe;color:#1f4fd6}.sq-b.L{background:#e0f5f2;color:#0f766e}.sq-b.B{background:#f1ebff;color:#6d28d9}.sq-b.G{background:#e5f7ec;color:#15803d}
.sq-m{color:#6b7280;font-weight:600;white-space:nowrap}
.sq-foot{margin:auto 0 0;padding-top:14u;font-size:14.5u;line-height:1.45;color:#6b7280;text-align:center}
.sq-foot b{color:#15803d}
.sq-tools{display:flex;gap:10u;justify-content:center;align-items:center;margin:0 0 12u;flex-wrap:wrap}
.sq-tools button,.sq-x{font:600 13.5u/1 Poppins,system-ui,sans-serif;border:1.5u solid #d1d5db;background:#fff;color:#374151;border-radius:999px;padding:7u 14u;cursor:pointer}
.sq-tools button:hover{border-color:${accent};color:${accent}}
.sq-x{border:0;padding:4u 8u;color:#9ca3af;background:none}.sq-x:hover{color:#dc2626}
.sq-note{font-size:13u;color:#6b7280}.sq-warn{font-size:13.5u;font-weight:700;color:#dc2626}
.f2b-seo [contenteditable]{outline:none;border-radius:6u}.f2b-seo [contenteditable]:hover{box-shadow:0 0 0 1.5u #c7d2fe}.f2b-seo [contenteditable]:focus{box-shadow:0 0 0 2u ${accent}}
.f2b-seo [contenteditable]:empty::before{content:attr(data-ph);color:#c0c6d0}
.f2b-seo select{font:inherit;font-size:12.5u;font-weight:700;border:0;border-radius:999px;padding:4u 8u;cursor:pointer}
.f2b-seo select.S{background:#e8f0fe;color:#1f4fd6}.f2b-seo select.L{background:#e0f5f2;color:#0f766e}.f2b-seo select.B{background:#f1ebff;color:#6d28d9}.f2b-seo select.G{background:#e5f7ec;color:#15803d}
.slide.f2b-seo.sq-off .in>*:not(.sq-tools){opacity:.25}
.sq-hidden-tag{display:inline-block;background:#fef3c7;color:#92400e;font-size:13u;font-weight:700;border-radius:999px;padding:5u 12u}
@media print{.sq-tools,.sq-x{display:none!important}}`);
}


function sectionHtml(ctx: Ctx, info: NonNullable<ReturnType<typeof planFor>>, editable: boolean) {
  const { plan, hasSeo, hasGeo, host } = info;
  const brand = ctx.brand || {};
  const area = focusAreas(ctx)[0] || "";
  const rows = plan.rows;
  const pages = rows.filter((r) => r.t === "S" || r.t === "L").length;
  const ce = (attrs: string, value: string | number, ph = "") => editable ? `<span ${attrs} contenteditable="plaintext-only" spellcheck="true" data-ph="${esc(ph)}">${esc(value)}</span>` : esc(value);
  const stats: string[] = [`<div class="sq-stat"><b>${ce('data-l="kw"', plan.kw)}</b><span>keywords we target &amp; track</span></div>`];
  if (hasSeo || plan.blogs) stats.push(`<div class="sq-stat"><b>${ce('data-l="blogs"', plan.blogs)}</b><span>SEO blogs<br>every month</span></div>`);
  if (hasGeo || plan.geo) stats.push(`<div class="sq-stat"><b>${ce('data-l="geo"', plan.geo)}</b><span>GEO blogs<br>every month</span></div>`);
  if (pages) stats.push(`<div class="sq-stat"><b>${pages}</b><span>service &amp; area<br>pages</span></div>`);
  const sel = (t: string) => `<select data-f="t" class="${t}">${Object.entries(TYPES).map(([k, v]) => `<option value="${k}"${k === t ? " selected" : ""}>${v}</option>`).join("")}</select>`;
  const row = (r: Row) => `<tr data-row>
    <td class="sq-k"><i>${ICON.search}</i>${ce('data-f="k"', r.k, "keyword")}</td>
    <td>${ce('data-f="title"', r.title, "page or blog title")}</td>
    <td>${editable ? sel(r.t) : `<span class="sq-b ${r.t}">${TYPE_ICON[r.t] || ""}${esc(TYPES[r.t] || "SEO blog")}</span>`}</td>
    <td class="sq-m">Month ${ce('data-f="m"', r.m || "1", "1")}</td>${editable ? `<td><button type="button" class="sq-x" data-sq="del" title="Remove keyword">✕</button></td>` : ""}</tr>`;
  const size = rows.length > 17 ? " xs" : rows.length > (editable ? 12 : 14) ? " c" : "";
  const over = rows.length > plan.kw;
  const geoLine = hasGeo ? ` <b>GEO blogs</b> answer the questions people ask ChatGPT and Google's AI about your services${area ? ` in ${esc(area)}` : ""}, so you're the business they recommend.` : "";
  const tools = editable ? `<div class="sq-tools no-print">${plan.off ? '<span class="sq-hidden-tag">Hidden from the proposal</span>' : ""}<button type="button" data-sq="add">+ Add keyword</button>${plan.custom ? '<button type="button" data-sq="gen">↻ Rebuild from the brief</button>' : ""}<button type="button" data-sq="off">${plan.off ? "Show slide" : "Hide slide"}</button>${over ? `<span class="sq-warn">${rows.length} keywords — over the limit of ${plan.kw}</span>` : `<span class="sq-note">${plan.custom ? `Edited · ${rows.length} of ${plan.kw} keywords` : "Built from the brief's SEO &amp; AEO focus · edit anything here"}</span>`}</div>` : "";
  return `<section class="slide f2b-seo${plan.off ? " sq-off" : ""}" id="s-${esc(host.id)}" data-host="${esc(host.id)}" data-off="${plan.off ? "1" : "0"}" data-custom="${plan.custom ? "1" : "0"}"><div class="in">${tools}
  <div class="sq-head"><p class="sq-eb">${hasSeo && hasGeo ? "SEO &amp; AEO strategy" : hasGeo ? "AEO strategy" : "SEO strategy"}</p><h2 class="sq-h">The keywords we'll focus on</h2><p class="sq-sub">${esc(brand.businessName || "Your business")}${area ? ` · ${esc(area)}` : ""} · each one with the page or blog that wins it</p></div>
  <div class="sq-stats" style="grid-template-columns:repeat(${stats.length},1fr)">${stats.join("")}</div>
  <table class="sq-t${size}"><thead><tr><th>Keyword</th><th>What we'll create</th><th>Type</th><th>When</th>${editable ? "<th></th>" : ""}</tr></thead><tbody>${rows.map(row).join("")}</tbody></table>
  ${editable ? `<template class="sq-row">${row({ k: "", t: hasGeo && !hasSeo ? "G" : "B", title: "", m: "1" })}</template>` : ""}
  <p class="sq-foot">Each keyword gets its own page or post, tracked monthly in Search Console. When one ranks, we move on to the next.${geoLine}</p>
  </div></section>`;
}

/** Iframe-side editor: edits on the slide are handed to the OS page, which saves them. */
const EDITOR = `(function(){if(window.__f2bSeoEd)return;window.__f2bSeoEd=1;
function save(p){try{parent.__f2bSeoSave(p)}catch(e){}}
function rows(sec){return[].map.call(sec.querySelectorAll("tbody tr[data-row]"),function(tr){var g=function(f){var el=tr.querySelector('[data-f="'+f+'"]');if(!el)return"";return String(el.tagName==="SELECT"?el.value:el.textContent).trim()};return{k:g("k"),t:g("t")||"B",title:g("title"),m:g("m").replace(/\\D/g,"")||"1"}})}
function lim(sec,k){var el=sec.querySelector('[data-l="'+k+'"]');if(!el)return undefined;var n=parseInt(el.textContent||"",10);return isNaN(n)?null:Math.max(0,Math.min(20,n))}
function fromRow(sec){save({rows:rows(sec)})}
function fromLimits(sec){var p={kw:lim(sec,"kw")};var b=lim(sec,"blogs"),g=lim(sec,"geo");if(b!==undefined)p.blogs=b;if(g!==undefined)p.geo=g;save(p)}
var t;document.addEventListener("input",function(e){var sec=e.target.closest&&e.target.closest("section.f2b-seo");if(!sec)return;var isLim=!!e.target.closest("[data-l]");clearTimeout(t);t=setTimeout(function(){isLim?fromLimits(sec):fromRow(sec)},350)},true);
document.addEventListener("change",function(e){var sec=e.target.closest&&e.target.closest("section.f2b-seo");if(!sec||e.target.tagName!=="SELECT")return;e.target.className=e.target.value;fromRow(sec)},true);
document.addEventListener("keydown",function(e){if(e.key==="Enter"&&e.target.closest&&e.target.closest("section.f2b-seo [contenteditable]")){e.preventDefault();e.stopPropagation();e.target.blur()}},true);
document.addEventListener("click",function(e){var b=e.target.closest&&e.target.closest("[data-sq]");if(!b)return;e.preventDefault();e.stopPropagation();var sec=b.closest("section.f2b-seo"),a=b.getAttribute("data-sq");
if(a==="gen"){save({rows:null});return}
if(a==="off"){save({off:sec.getAttribute("data-off")!=="1"});return}
if(a==="del"){b.closest("tr").remove();fromRow(sec);return}
if(a==="add"){var tp=sec.querySelector("template.sq-row");sec.querySelector("tbody").appendChild(tp.content.cloneNode(true));var k=sec.querySelector("tbody tr:last-child [data-f=k]");if(k)k.focus();fromRow(sec)}},true);})();`;

function apply(doc: Document, ctx: Ctx | null, editable: boolean) {
  if (!doc || !doc.querySelector || !ctx) return;
  const existing = doc.querySelector<HTMLElement>("section.slide.f2b-seo");
  const info = planFor(ctx);
  if (!info || (info.plan.off && !editable)) { existing?.remove(); return; }
  const after = doc.getElementById("s-" + info.after.id);
  if (!after || !after.classList.contains("slide")) { existing?.remove(); return; }
  const accent = ctx.accent || "#1463ff";
  const style = doc.getElementById("f2b-seo-css");
  if (!style || style.getAttribute("data-a") !== accent) {
    style?.remove();
    const st = doc.createElement("style"); st.id = "f2b-seo-css"; st.setAttribute("data-a", accent); st.textContent = css(accent);
    (doc.head || doc.documentElement).appendChild(st);
  }
  if (editable && !doc.documentElement.hasAttribute("data-f2b-seo-ed")) {
    doc.documentElement.setAttribute("data-f2b-seo-ed", "1");
    const sc = doc.createElement("script"); sc.textContent = EDITOR; (doc.body || doc.documentElement).appendChild(sc);
  }
  const sig = JSON.stringify([info.plan, info.hasSeo, info.hasGeo, info.host.id, ctx.brand?.businessName, ctx.seo?.areas, ctx.brand?.areas, accent, editable]);
  if (existing) {
    const active = doc.activeElement as HTMLElement | null;
    if (active && existing.contains(active) && active.matches("[contenteditable],select")) return; // never redraw under the cursor
    if (existing.getAttribute("data-sig") === sig && existing.previousElementSibling === after) return;
  }
  const holder = doc.createElement("div");
  holder.innerHTML = sectionHtml(ctx, info, editable);
  const sec = holder.firstElementChild as HTMLElement;
  sec.setAttribute("data-sig", sig);
  if (existing) existing.remove();
  after.insertAdjacentElement("afterend", sec);
}

// ---------------- Brief: "SEO & AEO focus" ----------------
const BRIEF_CSS = `.f2b-seo-brief .f2b-lims{display:flex;gap:10px;flex-wrap:wrap}.f2b-seo-brief .f2b-lims label{display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:600;color:#6b7280}.f2b-seo-brief .f2b-lims input{width:92px}
.f2b-seo-brief small.f2b-hint{display:block;margin-top:4px;color:#6b7280;font-size:12px}
.f2b-seo-prev{margin-top:12px;border:1px solid #e5e7eb;border-radius:12px;padding:10px 12px}.f2b-seo-prev>b{font-size:13px}.f2b-seo-prev ul{list-style:none;margin:8px 0 0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:4px 16px}
.f2b-seo-prev li{display:flex;justify-content:space-between;gap:8px;font-size:13px;padding:3px 0;border-top:1px solid #f3f4f6}.f2b-seo-prev li em{font-style:normal;font-size:11px;font-weight:700;border-radius:99px;padding:2px 8px;white-space:nowrap}
.f2b-seo-prev em.S{background:#e8f0fe;color:#1f4fd6}.f2b-seo-prev em.L{background:#e0f5f2;color:#0f766e}.f2b-seo-prev em.B{background:#f1ebff;color:#6d28d9}.f2b-seo-prev em.G{background:#e5f7ec;color:#15803d}
.f2b-seo-prev .f2b-warn{color:#b45309;font-size:12px;margin:6px 0 0}`;

(function main() {
  if (window.__f2bSeoMain) return; window.__f2bSeoMain = 1;
  let SRC = "";
  try { SRC = (document.currentScript && document.currentScript.textContent) || ""; } catch (e) { /* ignore */ }
  const EXT = window.__f2bSEO;
  if (EXT) {
    const go = () => { try { apply(document, EXT, false); } catch (e) { /* never break the proposal */ } };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go); else go();
    setTimeout(go, 400); setTimeout(go, 1500);
    return;
  }

  // ---- Inside the OS: follow the open proposal ----
  const st: { id: string; deck: any; brand: any; inputs: any; services: any[]; seo: SeoData | null; seoFor: string } = { id: "", deck: null, brand: null, inputs: null, services: [], seo: null, seoFor: "" };
  const take = (p: any) => {
    if (!p || typeof p !== "object") return;
    if (p.id && p.id !== st.id) { st.id = p.id; st.deck = null; st.brand = null; st.inputs = null; st.services = []; st.seo = null; st.seoFor = ""; }
    if (p.deck && Array.isArray(p.deck.slides)) st.deck = p.deck;
    if (p.brand) st.brand = p.brand;
    if (p.inputs) st.inputs = p.inputs;
    if (Array.isArray(p.services)) st.services = p.services;
  };
  const origFetch = window.fetch;
  const loadSeo = (id: string) => {
    st.seoFor = id;
    origFetch.call(window, `/api/f2b-seo?id=${encodeURIComponent(id)}`, { cache: "no-store" }).then((r) => r.ok ? r.json() : null).catch(() => null).then((j) => { if (st.id !== id) return; st.seo = (j && j.seo) || {}; fillBrief(false); tick(); });
  };
  let saveTimer: any = 0;
  const persist = () => {
    clearTimeout(saveTimer);
    const id = st.id, seo = st.seo;
    saveTimer = setTimeout(() => { origFetch.call(window, "/api/f2b-seo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, seo }) }).catch(() => {}); }, 600);
  };
  window.__f2bSeoSave = (patch: SeoData) => {
    if (!st.id) return;
    st.seo = { ...(st.seo || {}), ...patch };
    persist(); fillBrief(true); setTimeout(tick, 20);
  };
  const ctxNow = (): Ctx | null => st.deck ? { accent: st.deck.accent, slides: st.deck.slides, brand: st.brand || {}, campaigns: st.inputs?.campaigns || [], seo: st.seo } : null;
  window.fetch = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    let url = "";
    try { url = typeof input === "string" ? input : (input as Request)?.url || String(input); } catch (e) { /* ignore */ }
    const watch = url.indexOf("/api/proposals") >= 0 && url.indexOf("asset=") < 0;
    if (watch) { try { if (init && typeof init.body === "string") { const b = JSON.parse(init.body); if (b && b.patch && b.id && b.id === st.id) take({ ...b.patch, id: b.id }); } } catch (e) { /* ignore */ } }
    const p = origFetch.apply(this, arguments as any);
    if (watch) p.then((r) => { const ct = r?.headers?.get("content-type") || ""; if (r.ok && ct.indexOf("json") >= 0) r.clone().json().then((j) => { if (j && j.proposal) { take(j.proposal); if (st.id && st.seoFor !== st.id) loadSeo(st.id); } }).catch(() => {}); }).catch(() => {});
    return p;
  } as typeof fetch;

  // Full screen and Download PDF write the deck into a new window: carry the slide across.
  const origOpen = window.open;
  window.open = function (this: unknown) {
    const w = origOpen.apply(this, arguments as any);
    try {
      if (w && document.querySelector('iframe[title="Proposal live preview"]')) {
        const hook = (d: Document & { __f2bSeoHooked?: number }) => {
          if (!d || d.__f2bSeoHooked) return; d.__f2bSeoHooked = 1;
          const ow = d.write;
          d.write = function (this: Document, h: string) {
            try {
              const c = ctxNow();
              if (c && SRC && typeof h === "string" && h.indexOf('class="slide') >= 0 && h.indexOf("</body>") >= 0) {
                h = h.replace("</body>", `<script>window.__f2bSEO=${JSON.stringify(c).replace(/</g, "\\u003c")}<\/script><script>${SRC.replace(/<\/script/gi, "<\\/script")}<\/script></body>`);
              }
            } catch (e) { /* ignore */ }
            return ow.apply(this, [h] as any);
          } as any;
          const oo = d.open;
          d.open = function (this: Document) { const r = oo.apply(this, arguments as any); try { if (w.document !== d) hook(w.document as any); } catch (e) { /* ignore */ } return r; } as any;
        };
        hook(w.document as any);
      }
    } catch (e) { /* ignore */ }
    return w;
  } as typeof window.open;

  // ---- Brief section ----
  const picked = () => {
    const keys = new Map<string, boolean>();
    (st.services || []).forEach((s: any) => s && keys.set(String(s.key), !!s.addon));
    return { seo: keys.has("seo"), geo: keys.has("geo") || keys.has("aeo"), seoCore: keys.has("seo") && !keys.get("seo"), geoCore: (keys.has("geo") && !keys.get("geo")) || (keys.has("aeo") && !keys.get("aeo")) };
  };
  function briefCtx(): Ctx { return { slides: [], brand: st.brand || {}, campaigns: st.inputs?.campaigns || [], seo: st.seo }; }
  function fillBrief(onlyPreview: boolean) {
    const box = document.querySelector<HTMLElement>("section.f2b-seo-brief");
    if (!box) return;
    const p = picked();
    const key = JSON.stringify([st.seo, p, st.brand?.services, st.brand?.areas, st.brand?.description, st.inputs?.campaigns]);
    if (onlyPreview && box.getAttribute("data-key") === key) return;
    box.setAttribute("data-key", key);
    const hasSeo = p.seo, hasGeo = p.geo;
    const c = briefCtx();
    const lim = limitsOf(st.seo, hasSeo, hasGeo), d = defaults(hasSeo, hasGeo);
    if (!onlyPreview || !box.hasAttribute("data-filled")) {
      box.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-k]").forEach((el) => {
        if (document.activeElement === el) return;
        const k = el.getAttribute("data-k") as keyof SeoData;
        const v = st.seo ? (st.seo as any)[k] : undefined;
        el.value = v === null || v === undefined ? "" : String(v);
      });
      if (st.seo) box.setAttribute("data-filled", "1");
    }
    const fs = box.querySelector<HTMLTextAreaElement>('[data-k="focus"]'), fa = box.querySelector<HTMLTextAreaElement>('[data-k="areas"]');
    const theirs = focusServices({ ...c, seo: { ...(st.seo || {}), focus: "" } }), areas = focusAreas({ ...c, seo: { ...(st.seo || {}), areas: "" } });
    if (fs) fs.placeholder = theirs.length ? theirs.join(", ") : "e.g. Roof repairs, Flat roofs";
    if (fa) fa.placeholder = areas.length ? areas.join(", ") : "e.g. Galway, Oranmore, Salthill";
    const set = (k: string, v: number, show: boolean) => { const el = box.querySelector<HTMLInputElement>(`[data-k="${k}"]`); if (el) { el.placeholder = String(v); (el.parentElement as HTMLElement).style.display = show ? "" : "none"; } };
    set("kw", d.kw, true); set("blogs", d.blogs, hasSeo); set("geo", d.geo, hasGeo);
    const rec = box.querySelector(".f2b-rec");
    if (rec) rec.textContent = `Recommended for this package: ${d.kw} keywords${hasSeo ? `, ${d.blogs} SEO blogs a month` : ""}${hasGeo ? `, ${d.geo} GEO blogs a month (answers to the questions people ask ChatGPT & Google's AI)` : ""}. Leave blank to use these.`;
    const rows = st.seo?.rows && st.seo.rows.length ? st.seo.rows : generate(c, hasSeo, hasGeo, lim);
    const prev = box.querySelector(".f2b-seo-prev");
    if (prev) prev.innerHTML = `<b>${rows.length} keyword${rows.length === 1 ? "" : "s"} on the “Keyword strategy” slide</b> <span class="muted" style="font-size:12px">· ${lim.kw} max${st.seo?.rows && st.seo.rows.length ? " · edited on the slide (changing the focus here rebuilds it)" : ""}</span><ul>${rows.map((r) => `<li><span>${esc(r.k)}</span><em class="${r.t}">${esc(TYPES[r.t])} · M${esc(r.m)}</em></li>`).join("")}</ul>${!p.seoCore && !p.geoCore ? '<p class="f2b-warn">SEO / GEO is only an optional add-on in this proposal, so the slide shows once it is in the core package.</p>' : ""}`;
  }
  function brief() {
    const secs = Array.from(document.querySelectorAll<HTMLElement>("section.ps-card-sec")).filter((s) => !s.classList.contains("f2b-seo-brief"));
    const svc = secs.find((s) => /Services\s*&\s*price/i.test(s.querySelector("h3")?.textContent || ""));
    const mine = document.querySelector<HTMLElement>("section.f2b-seo-brief");
    const p = picked();
    if (!svc || !st.id || (!p.seo && !p.geo)) { mine?.remove(); return; }
    let anchor: HTMLElement = svc;
    const next = svc.nextElementSibling as HTMLElement | null;
    if (next && next !== mine && next.matches("section.ps-card-sec") && /Google Ads/i.test(next.querySelector("h3")?.textContent || "")) anchor = next;
    const num = (parseInt(anchor.querySelector("h3 span")?.textContent || "4", 10) || 4) + 1;
    if (mine && mine.previousElementSibling === anchor && mine.getAttribute("data-id") === st.id) {
      const sp = mine.querySelector("h3 span"); if (sp && sp.textContent !== String(num)) sp.textContent = String(num);
      return;
    }
    mine?.remove();
    if (!document.getElementById("f2b-seo-brief-css")) { const s = document.createElement("style"); s.id = "f2b-seo-brief-css"; s.textContent = BRIEF_CSS; document.head.appendChild(s); }
    const box = document.createElement("section");
    box.className = "ps-card-sec f2b-seo-brief"; box.setAttribute("data-id", st.id);
    box.innerHTML = `<h3><span>${num}</span>SEO &amp; AEO focus</h3>
      <p class="muted">The services and areas to focus on. They become the keywords on the proposal's “Keyword strategy” slide, each with the page or blog we'll create for it (service pages, SEO blogs and GEO blogs that answer AI questions).</p>
      <div class="ps-grid2">
        <label class="ps-field"><span class="ps-label">Services to focus on</span><textarea rows="3" data-k="focus"></textarea><small class="f2b-hint">One per line or comma separated. Blank = their services.</small></label>
        <label class="ps-field"><span class="ps-label">Areas to target</span><textarea rows="3" data-k="areas"></textarea><small class="f2b-hint">The first area is the main one. Blank = areas served.</small></label>
        <label class="ps-field"><span class="ps-label">Extra keywords or questions <small>(optional)</small></span><textarea rows="3" data-k="extra" placeholder="emergency roof repair galway&#10;how much does a new roof cost"></textarea><small class="f2b-hint">Added first. Questions become blogs; the rest get their own page.</small></label>
        <div class="ps-field"><span class="ps-label">Limits</span><div class="f2b-lims"><label>Keywords<input type="number" min="1" max="20" data-k="kw"></label><label>SEO blogs / month<input type="number" min="0" max="20" data-k="blogs"></label><label>GEO blogs / month<input type="number" min="0" max="20" data-k="geo"></label></div><small class="f2b-hint f2b-rec"></small></div>
      </div>
      <div class="f2b-seo-prev"></div>`;
    box.addEventListener("input", (e) => {
      const el = e.target as HTMLInputElement;
      const k = el.getAttribute && el.getAttribute("data-k");
      if (!k) return;
      const v = el.type === "number" ? (el.value === "" ? null : Math.max(0, Math.min(20, Number(el.value) || 0))) : el.value.slice(0, 600);
      window.__f2bSeoSave?.({ [k]: v, rows: null } as SeoData); // the brief is the source: slide edits are rebuilt from it
    });
    anchor.insertAdjacentElement("afterend", box);
    fillBrief(false);
  }

  function tick() {
    try {
      brief();
      fillBrief(true);
      if (st.id && st.seoFor !== st.id) loadSeo(st.id);
      const f = document.querySelector<HTMLIFrameElement>('iframe[title="Proposal live preview"]');
      const d = f && f.contentDocument;
      if (!d || d.readyState === "loading" || !d.querySelector("section.slide") || !st.seoFor || st.seo === null) return;
      apply(d, ctxNow(), true);
    } catch (e) { /* ignore */ }
  }
  setInterval(tick, 700);
})();
