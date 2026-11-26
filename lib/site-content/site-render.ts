// Renders builder pages (JSON blocks) to a complete, responsive, SEO-ready HTML page.
// Used by the public preview route so the visual builder edits are the site itself (no separate site codebase needed).
import { F2B_LEAD_TRACKER } from "./lead-tracker";
import { siteTapTag } from "./site-tap-script";
const esc = (v: any) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const arr = (v: any) => (Array.isArray(v) ? v : []);
const paras = (t: any) => String(t ?? "").split(/\n{2,}/).map((x) => `<p>${esc(x).replace(/\n/g, "<br>")}</p>`).join("");

export type RenderCtx = { clientId: string; base: string; theme: { primary: string; secondary: string; font: string; radius: number; name: string; logo?: string }; pages: Array<{ slug: string; title: string; url: string }>; phone: string; current: string; /** Microsoft Ads UET tag id: loads after cookie consent (lead tracker) */ uetId?: string };

const img = (ctx: RenderCtx, p: any) => { const s = String(p || ""); if (!s) return ""; if (/^https:\/\//.test(s)) return s; return `${ctx.base}?c=${encodeURIComponent(ctx.clientId)}&img=${encodeURIComponent(s)}`; };
const href = (ctx: RenderCtx, link: any) => {
  const l = String(link || "#"); if (!l.startsWith("/")) return esc(l);
  const hit = ctx.pages.find((p) => p.url === l || p.url === (l.endsWith("/") ? l : l + "/"));
  return hit ? esc(`${ctx.base}?c=${encodeURIComponent(ctx.clientId)}&p=${encodeURIComponent(hit.slug)}`) : "#contact";
};

const blocks: Record<string, (p: any, c: RenderCtx) => string> = {
  hero: (p, c) => `<section class="hero"${p.image ? ` style="background-image:linear-gradient(90deg,rgba(0,0,0,.62),rgba(0,0,0,.25)),url('${esc(img(c, p.image))}')"` : ""}><div class="wrap"><p class="eyebrow">${esc(p.eyebrow)}</p><h1>${esc(p.title)}</h1><p class="lead">${esc(p.text)}</p>${p.buttonText ? `<a class="btn" href="${href(c, p.buttonLink)}">${esc(p.buttonText)}</a>` : ""}</div></section>`,
  stats: (p) => `<section class="stats"><div class="wrap grid">${arr(p.items).map((i) => `<div><b>${esc(i.value)}</b><span>${esc(i.label)}</span></div>`).join("")}</div></section>`,
  services: (p, c) => `<section class="sec"><div class="wrap"><h2>${esc(p.title)}</h2>${p.intro ? `<p class="intro">${esc(p.intro)}</p>` : ""}<div class="cards">${arr(p.items).map((i) => `<a class="card" href="${href(c, i.link)}">${i.image ? `<img loading="lazy" src="${esc(img(c, i.image))}" alt="${esc(i.title)}">` : ""}<h3>${esc(i.title)}</h3><p>${esc(i.text)}</p></a>`).join("")}</div></div></section>`,
  features: (p) => `<section class="sec alt"><div class="wrap"><h2>${esc(p.title)}</h2>${p.intro ? `<p class="intro">${esc(p.intro)}</p>` : ""}<div class="cards">${arr(p.items).map((i) => `<div class="card plain"><h3>${esc(i.title)}</h3><p>${esc(i.text)}</p></div>`).join("")}</div></div></section>`,
  steps: (p) => `<section class="sec"><div class="wrap"><h2>${esc(p.title)}</h2><ol class="steps">${arr(p.items).map((i) => `<li><h3>${esc(i.title)}</h3><p>${esc(i.text)}</p></li>`).join("")}</ol></div></section>`,
  text: (p) => `<section class="sec"><div class="wrap narrow">${p.title ? `<h2>${esc(p.title)}</h2>` : ""}${paras(p.text)}</div></section>`,
  imagetext: (p, c) => `<section class="sec"><div class="wrap split ${p.side === "right" ? "rev" : ""}">${p.image ? `<img loading="lazy" src="${esc(img(c, p.image))}" alt="${esc(p.title)}">` : ""}<div><h2>${esc(p.title)}</h2>${paras(p.text)}${p.buttonText ? `<a class="btn" href="${href(c, p.buttonLink)}">${esc(p.buttonText)}</a>` : ""}</div></div></section>`,
  image: (p, c) => `<section class="sec"><div class="wrap">${p.image ? `<figure><img loading="lazy" src="${esc(img(c, p.image))}" alt="${esc(p.caption)}">${p.caption ? `<figcaption>${esc(p.caption)}</figcaption>` : ""}</figure>` : ""}</div></section>`,
  gallery: (p, c) => `<section class="sec alt"><div class="wrap"><h2>${esc(p.title)}</h2><div class="gal">${arr(p.images).filter(Boolean).map((i) => `<img loading="lazy" src="${esc(img(c, i))}" alt="">`).join("")}</div></div></section>`,
  reviews: (p) => `<section class="sec"><div class="wrap"><h2>${esc(p.title)}</h2><div class="cards">${arr(p.items).map((i) => `<blockquote class="card plain"><div class="stars">${"★".repeat(Math.max(1, Math.min(5, +i.rating || 5)))}</div><p>${esc(i.text)}</p><footer>${esc(i.name)}${i.source ? ` · ${esc(i.source)}` : ""}</footer></blockquote>`).join("")}</div></div></section>`,
  faq: (p) => `<section class="sec alt"><div class="wrap narrow"><h2>${esc(p.title)}</h2>${arr(p.items).map((i) => `<details><summary>${esc(i.q)}</summary><p>${esc(i.a)}</p></details>`).join("")}</div></section>`,
  cta: (p, c) => `<section class="cta"><div class="wrap"><h2>${esc(p.title)}</h2><p>${esc(p.text)}</p><a class="btn light" href="${href(c, p.buttonLink)}">${esc(p.buttonText)}</a></div></section>`,
  contact: (p, c) => `<section class="sec" id="contact"><div class="wrap narrow"><h2>${esc(p.title)}</h2><p>${esc(p.text)}</p><form method="post" action="${esc(c.base)}?c=${encodeURIComponent(c.clientId)}&lead=1" class="form"><input name="name" placeholder="Your name" required><input name="phone" placeholder="Phone" required><input name="email" type="email" placeholder="Email"><textarea name="message" rows="4" placeholder="How can we help?"></textarea><input type="hidden" name="page" value=""><input name="website" class="hp" tabindex="-1" autocomplete="off"><button class="btn" type="submit">${esc(p.buttonText || "Send message")}</button></form></div></section>`,
};

/** SEO head tags from builder fields: canonical, robots and Open Graph / Twitter sharing. */
export function seoHeadTags(seo: any, title: string, opts: { preview: boolean; origin?: string }): string {
  const abs = (v: string) => (/^https:\/\//.test(v) ? v : opts.origin && v.startsWith("/") ? opts.origin.replace(/\/$/, "") + v : "");
  const canonical = seo.canonical ? abs(String(seo.canonical)) : "";
  const ogTitle = seo.ogTitle || title, ogDesc = seo.ogDescription || seo.description || "", ogImage = seo.ogImage ? abs(String(seo.ogImage)) : "";
  return [
    canonical ? `<link rel="canonical" href="${esc(canonical)}">` : "",
    opts.preview || seo.noindex ? '<meta name="robots" content="noindex, nofollow">' : "",
    `<meta property="og:type" content="website"><meta property="og:title" content="${esc(ogTitle)}">`,
    ogDesc ? `<meta property="og:description" content="${esc(ogDesc)}">` : "",
    ogImage ? `<meta property="og:image" content="${esc(ogImage)}"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${esc(ogImage)}">` : '<meta name="twitter:card" content="summary">',
    `<meta name="twitter:title" content="${esc(ogTitle)}">`, ogDesc ? `<meta name="twitter:description" content="${esc(ogDesc)}">` : "",
  ].join("");
}

/** Only the SEO tags the builder explicitly sets (used for copied pages that keep their own head). */
export function explicitSeoTags(seo: any): string {
  return [
    seo.canonical && /^https:\/\//.test(seo.canonical) ? `<link rel="canonical" href="${esc(seo.canonical)}">` : "",
    seo.ogTitle ? `<meta property="og:title" content="${esc(seo.ogTitle)}"><meta name="twitter:title" content="${esc(seo.ogTitle)}">` : "",
    seo.ogDescription ? `<meta property="og:description" content="${esc(seo.ogDescription)}"><meta name="twitter:description" content="${esc(seo.ogDescription)}">` : "",
    seo.ogImage && /^https:\/\//.test(seo.ogImage) ? `<meta property="og:image" content="${esc(seo.ogImage)}"><meta name="twitter:image" content="${esc(seo.ogImage)}"><meta name="twitter:card" content="summary_large_image">` : "",
  ].join("");
}
/** Removes tags from a copied head that the builder now overrides, so there are no duplicates. */
export function stripOverridden(head: string, seo: any): string {
  let out = head;
  if (seo.canonical) out = out.replace(/<link[^>]+rel=["']canonical["'][^>]*>/gi, "");
  if (seo.noindex) out = out.replace(/<meta[^>]+name=["']robots["'][^>]*>/gi, "");
  if (seo.ogTitle) out = out.replace(/<meta[^>]+(property|name)=["'](og|twitter):title["'][^>]*>/gi, "");
  if (seo.ogDescription) out = out.replace(/<meta[^>]+(property|name)=["'](og|twitter):description["'][^>]*>/gi, "");
  if (seo.ogImage) out = out.replace(/<meta[^>]+(property|name)=["'](og|twitter):(image|card)["'][^>]*>/gi, "");
  return out;
}

export function renderPage(page: any, ctx: RenderCtx): string {
  const t = ctx.theme, seo = page.seo || {};
  const lux = t.font === "luxury";
  const luxCss = lux ? '@import url("https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@400;500;600&family=Jost:wght@300;400;500&display=swap");body{font-family:Jost,system-ui,sans-serif;font-weight:300;color:#55575c}h1,h2,h3{font-family:"Cormorant Garamond",Georgia,serif;font-weight:500;color:#424448}.hero h1,.cta h2,.stats b{color:inherit}.alt,.sec.alt{background:#f7f4ee}.btn{text-transform:uppercase;letter-spacing:.14em;font-size:12px;font-weight:400;padding:15px 30px;border-radius:0}.eyebrow{letter-spacing:.2em;text-transform:uppercase;font-size:12px}header.top{background:#fff;color:#424448;border-bottom:1px solid #e7e2d8}footer.site{background:#2c2d30}' : "";
  const font = lux ? 'Jost,system-ui,sans-serif' : t.font === "serif" ? "Georgia,serif" : t.font === "rounded" ? 'ui-rounded,"Segoe UI",system-ui,sans-serif' : 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif';
  const nav = ctx.pages.map((p) => `<a href="${esc(`${ctx.base}?c=${encodeURIComponent(ctx.clientId)}&p=${encodeURIComponent(p.slug)}`)}"${p.slug === ctx.current ? ' class="on"' : ""}>${esc(p.title)}</a>`).join("");
  const body = arr(page.blocks).map((b: any) => (blocks[b.type] ? blocks[b.type](b.props || {}, ctx) : "")).join("\n");
  const title = seo.title || `${page.title}${t.name ? " | " + t.name : ""}`;
  return `<!doctype html><html lang="en"><head>${ctx.uetId && /^\d{4,12}$/.test(ctx.uetId) ? `<script>window.F2B_UET_ID="${ctx.uetId}"</script>` : ""}<script>${F2B_LEAD_TRACKER}</script><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>${seo.description ? `<meta name="description" content="${esc(seo.description)}">` : ""}${seoHeadTags(seo, title, { preview: true })}<style>
:root{--p:${t.primary};--s:${t.secondary};--r:${t.radius}px}*{box-sizing:border-box}body{margin:0;font:16px/1.65 ${font};color:#1c2430}img{max-width:100%;display:block}a{color:inherit}
.wrap{max-width:1120px;margin:0 auto;padding:0 20px}.narrow{max-width:760px}header.top{background:var(--s);color:#fff;position:sticky;top:0;z-index:5}header.top .wrap{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:64px;flex-wrap:wrap}header.top b{font-size:18px}header.top nav{display:flex;gap:16px;flex-wrap:wrap}header.top nav a{text-decoration:none;opacity:.85;font-weight:600;font-size:14px}header.top nav a.on,header.top nav a:hover{opacity:1;text-decoration:underline}.call{background:var(--p);color:#fff;padding:8px 16px;border-radius:99px;text-decoration:none;font-weight:700}
.hero{background:var(--s) center/cover;color:#fff;padding:96px 0}.hero h1{font-size:clamp(32px,5vw,56px);line-height:1.1;margin:8px 0 14px;max-width:780px}.lead{font-size:20px;max-width:640px;opacity:.95}.eyebrow{text-transform:uppercase;letter-spacing:.12em;font-weight:800;font-size:12px;opacity:.9}
.btn{display:inline-block;background:var(--p);color:#fff;padding:13px 26px;border-radius:var(--r);font-weight:800;text-decoration:none;border:0;font:inherit;font-weight:800;cursor:pointer;margin-top:12px}.btn.light{background:#fff;color:var(--s)}
.stats{background:var(--p);color:#fff}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;padding:22px 20px;text-align:center}.stats b{display:block;font-size:26px}.stats span{opacity:.9;font-size:14px}
.sec{padding:64px 0}.alt{background:#f4f6f9}h2{font-size:clamp(26px,3.4vw,38px);margin:0 0 12px}.intro{color:#4d5b6a;margin-top:0}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:18px;margin-top:22px}.card{background:#fff;border:1px solid #e3e8ee;border-radius:var(--r);overflow:hidden;text-decoration:none;display:block}.card img{width:100%;aspect-ratio:4/3;object-fit:cover}.card h3,.card p{margin:12px 16px}.card.plain{padding:6px 0}.stars{color:#f5a623;margin:12px 16px 0}blockquote{margin:0}footer{margin:0 16px 14px;font-weight:700;font-size:14px}
.steps{counter-reset:s;list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:18px}.steps li{counter-increment:s;background:#fff;border:1px solid #e3e8ee;border-radius:var(--r);padding:18px}.steps li:before{content:counter(s);display:grid;place-items:center;width:34px;height:34px;border-radius:50%;background:var(--p);color:#fff;font-weight:800;margin-bottom:8px}
.split{display:grid;grid-template-columns:1fr 1fr;gap:32px;align-items:center}.split.rev img{order:2}.split img{border-radius:var(--r)}@media(max-width:760px){.split{grid-template-columns:1fr}.split.rev img{order:0}.hero{padding:64px 0}}
.gal{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px;margin-top:18px}.gal img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:var(--r)}details{background:#fff;border:1px solid #e3e8ee;border-radius:var(--r);padding:14px 18px;margin:10px 0}summary{font-weight:700;cursor:pointer}figure{margin:0}figcaption{color:#4d5b6a;font-size:14px;margin-top:6px}
.cta{background:var(--s);color:#fff;text-align:center;padding:64px 0}.cta p{max-width:560px;margin:0 auto 6px;opacity:.95}.form{display:grid;gap:10px;margin-top:14px}.form input,.form textarea{font:inherit;padding:12px 14px;border:1px solid #cfd8e2;border-radius:var(--r);width:100%}.hp{position:absolute;left:-9999px}
header.top img.logo{max-height:44px;max-width:180px;width:auto;object-fit:contain;background:#fff;border-radius:6px;padding:4px 6px}footer.site{background:#10161d;color:#b9c4d0;padding:28px 0;font-size:14px;text-align:center}
${luxCss}</style></head><body><header class="top"><div class="wrap">${t.logo && /^https:\/\//.test(t.logo) ? `<img class="logo" src="${esc(t.logo)}" alt="${esc(t.name || "")}">` : `<b>${esc(t.name || "")}</b>`}<nav>${nav}</nav>${ctx.phone ? `<a class="call" href="tel:${esc(ctx.phone.replace(/[^+\d]/g, ""))}">${esc(ctx.phone)}</a>` : ""}</div></header>
${body}
<footer class="site"><div class="wrap">© ${new Date().getFullYear()} ${esc(t.name || "")}</div></footer>${siteTapTag(ctx.clientId)}<script>document.querySelectorAll('input[name="page"]').forEach(function(i){if(!i.value)i.value=location.href})</script></body></html>`;
}

const EDIT_SCRIPT = `(function(){var S='h1,h2,h3,h4,h5,h6,p,li,span,a,button,label,small,strong,em,b,i,figcaption,blockquote,dt,dd,td,th,div,summary';
function ht(el){for(var n=el.firstChild;n;n=n.nextSibling)if(n.nodeType===3&&n.nodeValue.trim())return true;return false}
document.querySelectorAll(S).forEach(function(el){if(ht(el)){el.setAttribute('contenteditable','true');el.setAttribute('data-f2b-ed','1')}});
var imgs=[].slice.call(document.images);
document.addEventListener('click',function(e){var im=e.target.closest&&e.target.closest('img');if(im){e.preventDefault();e.stopPropagation();parent.postMessage({f2b:'img',idx:imgs.indexOf(im),src:im.currentSrc||im.src},'*');return}var a=e.target.closest&&e.target.closest('a,button,summary');if(a)e.preventDefault()},true);
document.addEventListener('submit',function(e){e.preventDefault()},true);
document.addEventListener('input',function(){parent.postMessage({f2b:'dirty'},'*')});
document.addEventListener('paste',function(e){e.preventDefault();var t=(e.clipboardData||window.clipboardData).getData('text/plain');document.execCommand('insertText',false,t)});
addEventListener('message',function(e){var d=e.data||{};if(d.f2b==='setimg'){var im=imgs[d.idx];if(im){im.removeAttribute('srcset');im.src=d.src;parent.postMessage({f2b:'dirty'},'*')}}
if(d.f2b==='collect'){var c=document.body.cloneNode(true);c.querySelectorAll('[contenteditable],[data-f2b-ed]').forEach(function(x){x.removeAttribute('contenteditable');x.removeAttribute('data-f2b-ed')});c.querySelectorAll('#f2b-ed-style,#f2b-ed-script').forEach(function(x){x.remove()});parent.postMessage({f2b:'html',body:c.innerHTML},'*')}});
parent.postMessage({f2b:'ready'},'*')})();`;
const EDIT_CSS = '[data-f2b-ed]:hover{outline:2px dashed #4f8cff;outline-offset:2px;cursor:text}[data-f2b-ed]:focus{outline:2px solid #4f8cff;outline-offset:2px}img:hover{outline:2px dashed #4f8cff;cursor:pointer}*{animation:none!important;transition:none!important}svg [style*="opacity:0"],svg [style*="opacity: 0"]{opacity:1!important}svg [style*="stroke-dashoffset"]{stroke-dashoffset:0!important}';

/** Exact copy of an existing website page (stored as raw HTML) rendered for the public preview or for in-place editing. */
const WIDE_CSS = '<style id="f2b-wide">@media(min-width:1024px){.container-x{max-width:min(1640px,92vw)!important}main>section.isolate:first-of-type>.container-x{padding-top:6rem;padding-bottom:6rem}main>section.isolate:first-of-type h1{font-size:4.1rem!important;max-width:46rem!important}.f2b-photo-band{max-width:min(1640px,92vw)!important;padding:14px 0!important}.f2b-photo-band div{gap:14px!important}.f2b-photo-band img{aspect-ratio:3/2!important;height:auto!important}.wa-widget{display:block!important}}main>section.isolate:first-of-type::before{background:linear-gradient(90deg,rgba(18,18,20,.7) 0%,rgba(18,18,20,.42) 52%,rgba(18,18,20,.2) 100%)!important}main>section.isolate:first-of-type .hero-photos img{width:100%!important;height:100%!important;object-fit:cover!important}.f2b-photo-band img{object-fit:cover;width:100%}.wa-widget{z-index:60}@media(max-width:1023px){.f2b-photo-band{padding:10px 20px!important}.f2b-photo-band div{grid-template-columns:1fr!important;gap:10px!important}.f2b-photo-band img{aspect-ratio:3/2!important}#quick-bar,#quick-bar.is-hidden{transform:none!important;visibility:visible!important;opacity:1!important}body{padding-bottom:76px}}</style>';
export function renderRaw(page: any, ctx: RenderCtx & { edit?: boolean; publish?: boolean }): string {
  const r = page.raw, seo = page.seo || {};
  const bySlugUrl = new Map<string, string>(ctx.pages.map((p) => [p.url, p.slug]));
  let body = String(r.body || "").split('sizes="(min-width: 1280px) 700px, (min-width: 1024px) 56vw, calc(100vw - 2.5rem)"').join('sizes="100vw"');
  if (!ctx.edit && !ctx.publish) {
    body = body.replace(/href="(\/[^"#?]*)([^"]*)"/g, (m, path: string, rest: string) => {
      const slug = bySlugUrl.get(path.endsWith("/") ? path : path + "/") || bySlugUrl.get(path);
      return slug ? `href="${esc(`${ctx.base}?c=${encodeURIComponent(ctx.clientId)}&p=${encodeURIComponent(slug)}`)}${rest.replace(/^#/, "#")}"` : m;
    });
  }
  const title = seo.title || page.title || "";
  const desc = seo.description ? `<meta name="description" content="${esc(seo.description)}">` : "";
  const anchors = `document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href^="#"]');if(a){var id=a.getAttribute('href').slice(1);var t=id&&document.getElementById(id);e.preventDefault();if(t)t.scrollIntoView({behavior:'smooth'})}})`;
  return `<!doctype html><html lang="en"><head>${ctx.uetId && /^\d{4,12}$/.test(ctx.uetId) ? `<script>window.F2B_UET_ID="${ctx.uetId}"</script>` : ""}<script>${F2B_LEAD_TRACKER}</script><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${ctx.publish ? "" : `<base href="${esc(r.origin)}/">`}<title>${esc(title)}</title>${desc}${ctx.publish ? (seo.noindex ? '<meta name="robots" content="noindex, nofollow">' : "") : '<meta name="robots" content="noindex">'}${explicitSeoTags(seo)}${stripOverridden(String(r.head || ""), seo)}${WIDE_CSS}<style id="f2b-pbar-css">@keyframes f2b-bell{0%,55%,100%{transform:rotate(0)}6%,18%,30%,42%{transform:rotate(-16deg)}12%,24%,36%,48%{transform:rotate(16deg)}}@keyframes f2b-wapulse{0%{box-shadow:0 0 0 0 rgba(37,211,102,.6)}70%,100%{box-shadow:0 0 0 14px rgba(37,211,102,0)}}#quick-bar{position:fixed!important;bottom:0!important;left:0;right:0}#quick-bar a[href^="tel"] svg{animation:f2b-bell 3.6s ease-in-out infinite;transform-origin:50% 50%}#quick-bar a.call-ring:before,#quick-bar a.call-ring:after{display:block!important;animation:3.6s cubic-bezier(.2,.6,.3,1) infinite ring-out!important}#quick-bar a.call-ring:after{animation-delay:1.8s!important}#quick-bar a[href*="wa.me"],.wa-fab{animation:f2b-wapulse 2.4s ease-out infinite}footer .inline-block.bg-white{justify-self:start!important;width:max-content!important;max-width:100%;padding:.7rem 1rem!important}footer .inline-block.bg-white img{height:2.5rem!important;width:auto!important;max-width:none}@media(max-width:1023px){main>section.isolate:first-of-type>.container-x{padding-bottom:0!important;gap:0!important}main>section.isolate:first-of-type>.container-x>div:first-child{padding-bottom:2rem}main>section.isolate:first-of-type .hero-photos{inset:0 0 var(--qh,560px) 0!important;height:auto!important}main>section.isolate:first-of-type::before{background:linear-gradient(180deg,rgba(10,10,12,.66) 0%,rgba(10,10,12,.6) 100%)!important;bottom:var(--qh,560px)!important}main>section.isolate:first-of-type #quote{position:relative;z-index:2;background:#fff;margin:0 -1.25rem;padding:1.25rem}main>section.isolate:first-of-type{background:#fff!important}}section[data-section="services"] ul>li{grid-column:span 2!important}section[data-section="services"] ul>li .aspect-\[16\/9\],section[data-section="services"] ul>li .aspect-\[3\/2\]{aspect-ratio:3/2!important}section[data-section="services"] ul>li img{width:100%;height:100%;object-fit:cover}@media(min-width:1024px){section[data-section="services"] ul{grid-template-columns:repeat(6,minmax(0,1fr))!important}section[data-section="services"] ul>li{grid-column:span 2!important}section[data-section="services"] ul>li:nth-child(4):nth-last-child(2){grid-column:2/span 2!important}section[data-section="services"] ul>li:nth-child(5):last-child{grid-column:4/span 2!important}}@media(max-width:1023px){#quick-bar{grid-template-columns:1fr 1fr!important}#quick-bar a[href*="wa.me"]{position:absolute!important;right:14px;bottom:calc(100% + 14px);width:56px!important;height:56px!important;z-index:5}#quick-bar a[href*="wa.me"] svg{width:28px;height:28px}}.f2b-pbar{height:4px;background:rgba(255,255,255,.18);position:relative;overflow:hidden}.f2b-pbar i{display:block;height:100%;width:50%;background:#c9bc9c;transition:width .45s ease}</style>${ctx.edit ? `<style id="f2b-ed-style">${EDIT_CSS}</style>` : ""}</head><body>${body}${ctx.edit ? `<script id="f2b-ed-script">${EDIT_SCRIPT}</script>` : `${r.scripts || ""}${siteTapTag(ctx.clientId)}<script id="f2b-hero-js">(function(){function set(){var s=document.querySelector('main>section.isolate'),q=s&&s.querySelector('#quote');if(!q)return;var h=s.getBoundingClientRect().bottom-q.getBoundingClientRect().top;if(h>0)s.style.setProperty('--qh',Math.round(h)+'px')}set();addEventListener('resize',set);addEventListener('load',set);if(window.ResizeObserver){var s=document.querySelector('main>section.isolate'),q=s&&s.querySelector('#quote');if(q)new ResizeObserver(set).observe(q)}setTimeout(set,800);setTimeout(set,2500)})();</script><script id="f2b-qf-js">(function(){var CID='${ctx.clientId}';
var css='.qfv-field{display:block;margin-top:.75rem}.qfv-field span{display:block;font-size:.875rem;color:rgba(255,255,255,.85);margin-bottom:.35rem}.qfv-field input,.qfv-field textarea{width:100%;box-sizing:border-box;border:1px solid rgba(255,255,255,.15);background:#fff;color:#2c2d30;padding:.8rem .75rem;font:inherit;font-size:16px;border-radius:2px}.qfv-err{color:#f3c9b8;font-size:.85rem;margin-top:.6rem;min-height:1.1em}.qfv-back{border:1px solid rgba(255,255,255,.35);padding:.75rem 1rem;font-size:12px;letter-spacing:.22em;text-transform:uppercase;color:#fff;background:transparent}.qfv-sel{background:#f6f2e8!important;border-color:#c9bc9c!important;box-shadow:inset 0 0 0 1px #c9bc9c}.qfv-done{padding:1rem 0;font-size:1.05rem;line-height:1.5}';
css+='.owner-row{display:none!important}.qfv-agent{display:flex;align-items:center;gap:.8rem;padding:.9rem 1.25rem;border-top:1px solid rgba(255,255,255,.14);background:rgba(0,0,0,.14)}.qfv-ph{width:52px;height:52px;border-radius:50%;flex:none;background:#cfc7b8 url(/images/site/about-rachel.webp) no-repeat;background-size:277px auto;background-position:-154px -59px;border:2px solid rgba(255,255,255,.7)}.qfv-who{min-width:0;flex:1;line-height:1.25}.qfv-who small{display:block;font-size:10px;letter-spacing:.22em;text-transform:uppercase;color:rgba(255,255,255,.7)}.qfv-who b{display:block;font-family:var(--font-heading,Cormorant Garamond,serif);font-weight:500;font-size:1.2rem;color:#fff}.qfv-on{display:inline-flex;align-items:center;gap:.4rem;font-size:12px;color:rgba(255,255,255,.85)}.qfv-dot{width:9px;height:9px;border-radius:50%;background:#3ddc84;position:relative}.qfv-dot:after{content:"";position:absolute;inset:0;border-radius:50%;background:#3ddc84;animation:qfv-ping 1.8s ease-out infinite}@keyframes qfv-ping{0%{transform:scale(1);opacity:.7}100%{transform:scale(3);opacity:0}}.qfv-call{position:relative;display:inline-flex;align-items:center;gap:.4rem;border:1px solid rgba(255,255,255,.55);padding:.65rem 1rem;color:#fff;text-decoration:none;font-size:12px;letter-spacing:.2em;text-transform:uppercase;border-radius:999px}.qfv-call svg{animation:f2b-bell 3.6s ease-in-out infinite}.qfv-call:before{content:"";position:absolute;inset:-1px;border-radius:999px;border:1px solid rgba(255,255,255,.7);animation:qfv-ring 2.4s ease-out infinite}@keyframes qfv-ring{0%{transform:scale(1);opacity:.8}100%{transform:scale(1.35,1.6);opacity:0}}';var st=document.createElement('style');st.textContent=css;document.head.appendChild(st);
function wa(){var a=document.querySelector('a[href*="wa.me/"]');return a?a.href.split('?')[0]:'https://wa.me/353830568128'}
function setStep(f,n){var s=f.querySelector('.text-\\\\[11px\\\\]');if(s)s.textContent='Step '+n+' of 2';var t=f.querySelector('[data-step-title]');if(t)t.textContent=n===1?'Your home':'Your details'}
function init(f){
 if(f.__qfv)return;f.__qfv=1;
 var qs=f.querySelector('[data-quick-question]').parentNode,q=qs.parentNode,next=f.querySelector('.qf-next'),row=next.parentNode,answers={},step=1;
 var det=document.createElement('div');det.style.display='none';
 det.innerHTML='<label class="qfv-field"><span>Your name</span><input name="name" autocomplete="name" required></label><label class="qfv-field"><span>Phone</span><input name="phone" type="tel" autocomplete="tel" required></label><label class="qfv-field"><span>Email (optional)</span><input name="email" type="email" autocomplete="email"></label><label class="qfv-field"><span>Anything we should know? (optional)</span><textarea name="msg" rows="3"></textarea></label>';
 q.insertBefore(det,qs.nextSibling);
 var err=document.createElement('p');err.className='qfv-err';err.setAttribute('role','alert');row.parentNode.insertBefore(err,row);
 var back=document.createElement('button');back.type='button';back.className='qfv-back';back.textContent='\\u2190 Back';back.style.display='none';row.insertBefore(back,next);
 var tel=document.querySelector('a[href^="tel:"]'),hr=new Date(new Date().toLocaleString('en-US',{timeZone:'Europe/Dublin'})),dy=hr.getDay(),hh=hr.getHours(),on=dy>0&&dy<6&&hh>=10&&hh<18;
 var ag=document.createElement('div');ag.className='qfv-agent';ag.innerHTML='<span class="qfv-ph" role="img" aria-label="Rachel O\\u2019Loghlen"></span><span class="qfv-who"><small>Your consultation with</small><b>Rachel O\\u2019Loghlen</b><span class="qfv-on"><i class="qfv-dot"'+(on?'':' style="background:#9a9a9a"')+'></i>'+(on?'Online':'Leave a message')+'</span></span><a class="qfv-call" href="'+(tel?tel.getAttribute('href'):'tel:+35316010156')+'"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg>Call</a>';f.appendChild(ag);
 f.addEventListener('click',function(e){var b=e.target.closest('[role=radio]');if(!b||!f.contains(b))return;e.preventDefault();var g=b.closest('[data-quick-question]');g.querySelectorAll('[role=radio]').forEach(function(x){x.setAttribute('aria-checked','false');x.classList.remove('qfv-sel')});b.setAttribute('aria-checked','true');b.classList.add('qfv-sel');answers[g.dataset.quickQuestion]={q:(g.querySelector('.block')||{}).textContent,a:b.textContent.trim()};err.textContent='';if(step===1&&Object.keys(answers).length>=f.querySelectorAll('[data-quick-question]').length)setTimeout(function(){if(step===1)show(2)},380)});
 function show(n){step=n;qs.style.display=n===1?'':'none';det.style.display=n===2?'':'none';back.style.display=n===2?'':'none';next.textContent=n===1?'Next \\u2192':'Book my consultation';setStep(f,n);err.textContent='';var t=f.querySelector('[data-step-title]');if(t&&t.focus)try{t.focus({preventScroll:true})}catch(x){}}
 back.addEventListener('click',function(){show(1)});
 f.addEventListener('submit',function(e){e.preventDefault();
  if(step===1){var need=f.querySelectorAll('[data-quick-question]').length;if(Object.keys(answers).length<need){err.textContent='Please choose an option for both questions.';return}show(2);return}
  var v=function(n){return (f.querySelector('[name='+n+']').value||'').trim()};
  if(v('name').length<2){err.textContent='Please add your name.';return}
  if(v('phone').replace(/[^0-9+]/g,'').length<7){err.textContent='Please add a phone number we can reach you on.';return}
  var lines=['Hi, I\\'d like to get in touch with Red Island Interiors.'];Object.keys(answers).forEach(function(k){lines.push(answers[k].q+' '+answers[k].a)});lines.push('Name: '+v('name'),'Phone: '+v('phone'));if(v('email'))lines.push('Email: '+v('email'));if(v('msg'))lines.push('Notes: '+v('msg'));lines.push('(Sent from '+location.pathname+')');
  var url=wa()+'?text='+encodeURIComponent(lines.join('\\n'));
  try{(window.dataLayer=window.dataLayer||[]).push({event:'generate_lead',form_id:f.dataset.formJob||'',page:location.pathname})}catch(x){}
  q.innerHTML='<p class="qfv-done">Thank you '+v('name').replace(/[<>&]/g,'')+'. Tap below to send your details to Rachel on WhatsApp and we will come straight back to you.</p><a class="lift flex w-full items-center justify-center rounded-full bg-[#25D366] px-4 py-3 text-[14px] font-medium text-white" style="text-decoration:none" target="_blank" rel="noopener" href="'+url+'">Send on WhatsApp</a>';
  row.style.display='none';try{if(CID==='24e59da5-e0c9-4620-9424-db227dc5c4d0'){var fd=new FormData();fd.append('name',v('name'));fd.append('phone',v('phone'));fd.append('email',v('email'));fd.append('message',v('msg'));fd.append('answers',Object.keys(answers).map(function(k){return answers[k].q+' '+answers[k].a}).join('\\n'));fd.append('page',location.href);fd.append('attribution',window.F2B_ATTR?window.F2B_ATTR():'{}');var api='https://f2b-media-agency-os.f2b-media.workers.dev/api/marketing-public/site?lead=site&c='+CID;if(!(navigator.sendBeacon&&navigator.sendBeacon(api,fd)))fetch(api,{method:'POST',body:fd,mode:'no-cors',keepalive:true})}}catch(x){}window.open(url,'_blank','noopener');
 });
}
function go(){document.querySelectorAll('form[data-form-job]').forEach(init)}
go();addEventListener('load',go);setTimeout(go,600);
})();
</script><script id="f2b-trust-js">(function(){
var IC={bolt:'<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',star:'<path d="m12 2.8 2.8 5.8 6.4.9-4.6 4.5 1.1 6.3L12 17.3l-5.7 3 1.1-6.3-4.6-4.5 6.4-.9z"/>',user:'<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>'};
var PTS=[['bolt','Fast turnaround'],['star','5.0 on Google'],['user','1 on 1 experience']];
function run(){document.querySelectorAll('form[data-form-job]').forEach(function(f){
 var sec=f.closest('section');if(!sec||sec.__trust||sec.querySelector('.f2b-trust'))return;
 var hits=[].filter.call(sec.querySelectorAll('div,p,a,span'),function(el){return !f.contains(el)&&/on\\s+google/i.test(el.textContent||'')&&(el.textContent||'').length<80});
 var b=hits.filter(function(el){return !hits.some(function(o){return o!==el&&el.contains(o)})})[0];if(!b)return;
 var t=b.textContent.trim();while(b.parentElement&&b.parentElement!==sec&&b.parentElement.textContent.trim()===t)b=b.parentElement;
 sec.__trust=1;
 var eb=[].filter.call(sec.querySelectorAll('p,span,div'),function(el){return /^founded by/i.test((el.textContent||'').trim())&&el.children.length<3})[0];
 var gold=eb?getComputedStyle(eb).color:'rgba(255,255,255,.9)';
 var ul=document.createElement('ul');ul.className='f2b-trust';ul.setAttribute('aria-label','Why choose us');
 ul.style.cssText='list-style:none;margin:1.1rem 0 0;padding:0;display:flex;flex-wrap:wrap;gap:.6rem 1.5rem;font-size:14px;color:'+getComputedStyle(b).color;
 ul.innerHTML=PTS.map(function(p){return '<li style="display:inline-flex;align-items:center;gap:.5rem;margin:0"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="'+gold+'" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+IC[p[0]]+'</svg>'+p[1]+'</li>'}).join('');
 b.parentNode.insertBefore(ul,b.nextSibling);
})}
run();addEventListener('load',run);setTimeout(run,600);
})();
</script><script id="f2b-pbar-js">(function(){function init(){document.querySelectorAll('form[data-form-job]').forEach(function(f){if(f.__pb)return;f.__pb=1;var isl=f.closest('astro-island')||f,bar=document.createElement('div');bar.className='f2b-pbar';bar.innerHTML='<i></i>';isl.parentNode.insertBefore(bar,isl);function upd(){var t=f.textContent.match(/Step\\s*(\\d+)\\s*of\\s*(\\d+)/i);if(t)bar.firstChild.style.width=(t[1]/t[2]*100)+'%'}upd();new MutationObserver(upd).observe(f,{subtree:true,childList:true,characterData:true})})}init();var n=0,iv=setInterval(function(){init();if(++n>20)clearInterval(iv)},500)})();</script>${ctx.publish ? "" : `<script>${anchors}</script>`}`}</body></html>`;
}
