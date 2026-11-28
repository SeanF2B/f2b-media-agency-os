// Proposal Studio · presentation renderer.
// Turns a deck into one self-contained HTML presentation: 16:11.6 slides (the same proportions as F2B's
// proposals), blue/black/white F2B identity, CSS/SVG device mockups and marketing graphics, scroll-in
// animations like the live reports, and an A4-landscape print layout for "Download PDF".
// With editable=true every text block is contenteditable and images are click-to-swap; edits are posted
// to the parent window (the live editor). Pure function — runs in the browser and on the Worker.

import { STORY_CHAPTER, businessArea, businessModelOf, businessServices, defaultAds, defaultKeywords, renumberPhases, type ProposalBrand, type ProposalDeck, type Slide } from "./deck";

export type RenderOptions = {
  editable?: boolean;
  /** Resolves stored "r2:<name>" assets to a URL (auth API in the app, token route on the share page). */
  assetUrl?: (name: string) => string;
  agencyLogo?: string;
  title?: string;
  /** Slide id to scroll to after load (keeps the editor in place on re-render). */
  focusSlide?: string;
  /** Adds the floating "Download PDF" button (share page / full screen). */
  printButton?: boolean;
  approveUrl?: string;
};

const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const attr = esc;

export function renderProposalHtml(deck: ProposalDeck, brand: ProposalBrand, opts: RenderOptions = {}) {
  deck = renumberPhases(deck);
  const model = deck.model || businessModelOf(undefined, brand);
  const edit = Boolean(opts.editable);
  const accent = /^#[0-9a-f]{6}$/i.test(deck.accent) ? deck.accent : "#1463ff";
  const img = (src: string | undefined) => {
    const value = String(src || "");
    if (value.startsWith("r2:")) return opts.assetUrl ? opts.assetUrl(value.slice(3)) : "";
    if (/^https:\/\//i.test(value) || /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(value) || value.startsWith("/")) return value;
    return "";
  };
  /** Light formatting in any text: ~~strike~~ (e.g. an original price), **bold**, *italic*. While editing, the markers stay as tiny faint characters so editing keeps them. */
  const strike = (html: string) => {
    if (!/[~*]/.test(html)) return html;
    const mk = (m: string) => edit ? `<span class="sk">${m}</span>` : "";
    return html
      .replace(/~~([^~]+)~~/g, (_m, inner) => `${mk("~~")}<s class="was">${inner}</s>${mk("~~")}`)
      .replace(/\*\*([^*]+)\*\*/g, (_m, inner) => `${mk("**")}<strong>${inner}</strong>${mk("**")}`)
      .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, (_m, pre, inner) => `${pre}${mk("*")}<em>${inner}</em>${mk("*")}`);
  };
  /** Editable text node. */
  /** A list line that can be moved up/down while editing (Investment lists). */
  const mvLi = (slide: Slide, key: string, i: number, count: number) => `<li${edit ? ' class="mv"' : ""}>${t(slide, `${key}.${i}`)}${edit ? `<span class="mv-ctl" data-mv="${attr(slide.id)}|${attr(key)}|${i}"><button type="button" data-d="-1" title="Move up"${i ? "" : " disabled"}>↑</button><button type="button" data-d="1" title="Move down"${i < count - 1 ? "" : " disabled"}>↓</button><button type="button" data-d="0" class="mv-x" title="Remove line">✕</button></span>` : ""}</li>`;
  /** Editable text with a built-in default: shows the saved value if the user edited it, otherwise the default (still clickable to edit). */
  const ed = (slide: Slide, path: string, fallback: string, tag = "span", cls = "") => { const v = valueAt(slide, path); if (typeof v === "string" && v.trim()) return t(slide, path, tag, cls); return edit ? `<${tag}${cls ? ` class="${cls}"` : ""} data-e="${attr(slide.id)}|${attr(path)}" contenteditable="plaintext-only">${esc(fallback)}</${tag}>` : `<${tag}${cls ? ` class="${cls}"` : ""}>${esc(fallback)}</${tag}>`; };
  /** An investment list: movable/removable lines plus "+ Add line" in the editor. */
  const invList = (slide: Slide, key: string) => { const items: unknown[] = Array.isArray(slide.data[key]) ? slide.data[key] : []; return `<ul>${items.map((_, i) => mvLi(slide, key, i, items.length)).join("")}${edit ? `<li class="mv-add"><button type="button" data-add="${attr(slide.id)}|${attr(key)}">+ Add line</button></li>` : ""}</ul>`; };
  const t = (slide: Slide, path: string, tag = "span", cls = "") => {
    const value = path.split(".").reduce<any>((node, key) => (node == null ? node : node[key]), slide.data);
    return `<${tag}${cls ? ` class="${cls}"` : ""}${edit ? ` data-e="${attr(slide.id)}|${attr(path)}" contenteditable="plaintext-only" spellcheck="true"` : ""}>${strike(esc(value))}</${tag}>`;
  };
  /** Investment totals follow the lines: the last price on each line (struck-through "was" prices ignored) is added up and put into the heading. */
  const lineAmount = (line: string) => { const clean = String(line || "").replace(/~~[^~]*~~/g, ""); const all = [...clean.matchAll(/[€£$]\s?(\d[\d,]*(?:\.\d+)?)/g)]; return all.length ? Number(all[all.length - 1][1].replace(/,/g, "")) : null; };
  const totalLabel = (label: string, lines: unknown[]) => {
    const amounts = (Array.isArray(lines) ? lines : []).map((line) => lineAmount(String(line)));
    if (!amounts.some((x) => x !== null)) return label;
    const sum = amounts.reduce<number>((acc, x) => acc + (x || 0), 0);
    const sym = (String(label).match(/[€£$]/) || (Array.isArray(lines) ? String(lines.join(" ")).match(/[€£$]/) : null) || ["€"])[0];
    const fmt = `${sym}${sum.toLocaleString("en-IE", { maximumFractionDigits: 2 })}`;
    const parts = String(label).split(/(~~[^~]*~~)/);
    for (let i = parts.length - 1; i >= 0; i--) if (!parts[i].startsWith("~~") && /[€£$]\s?\d/.test(parts[i])) { parts[i] = parts[i].replace(/[€£$]\s?\d[\d,]*(?:\.\d+)?(?![\s\S]*[€£$]\s?\d)/, fmt); return parts.join(""); }
    return label;
  };
  /** An investment heading whose figure is the live total of its list. */
  const totalHead = (slide: Slide, labelKey: string, listKey: string) => { const label = totalLabel(String(slide.data[labelKey] || ""), slide.data[listKey]); return `<b${edit ? ` data-e="${attr(slide.id)}|${attr(labelKey)}" data-total="${attr(listKey)}" contenteditable="plaintext-only" spellcheck="true"` : ""}>${strike(esc(label))}</b>`; };
  const logo = img(brand.logo);
  const agencyLogo = opts.agencyLogo || "";
  const name = brand.businessName || "Your business";
  const domain = (brand.displayDomain || "").trim() || (brand.website || "").replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "") || "yourwebsite.ie";
  const services = businessServices(brand);
  const area = businessArea(brand);
  const keywordsFallback = defaultKeywords(brand);
  const tc = (text: string) => text.replace(/\b\w/g, (c) => c.toUpperCase());
  /** "does" for one thing, "do" for plurals (tattoos, repairs) — "How much do tattoos cost?". */
  const does = (thing: string) => /[^s]s$/i.test(thing.trim()) ? "do" : "does";
  const photos = brand.images.map((src) => img(src)).filter(Boolean);
  // Photos are dealt out across the whole deck in order, so the same picture doesn't keep coming up on slide after slide
  // (it only repeats once every photo has been used). The index a slot asks for just nudges the order.
  let photoCursor = 0;
  const photoAt = (_index: number) => photos.length ? photos[(photoCursor++) % photos.length] : "";
  const valueAt = (slide: Slide, key: string) => key.startsWith("brand.") ? (brand as any)[key.slice(6)] : key.split(".").reduce<any>((node, k) => (node == null ? node : node[k]), slide.data);
  const slotAttr = (slide: Slide, key: string) => edit ? ` data-img="${attr(slide.id)}|${attr(key)}"` : "";
  const logoMark = (cls = "") => logo ? `<img class="lg ${cls}" src="${attr(logo)}" alt="${attr(name)}" onerror="this.hidden=true;this.nextElementSibling.hidden=false"><b class="lg-t ${cls}" hidden>${esc(name)}</b>` : `<b class="lg-t ${cls}">${esc(name)}</b>`;
  /** Clean branded tile (their colour + logo) shown when there's no real photo, or behind one that fails to load. */
  const tile = () => `<span class="tile">${logoMark("on-tile")}</span>`;
  /** The F2B AI bot: the same blue blinking bot used in the OS (never the client's logo, never a photo). */
  const botMark = () => `<svg class="aibot" viewBox="0 0 24 24" aria-label="AI"><defs><linearGradient id="aibg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1d3a55"/><stop offset="1" stop-color="#0d1d2c"/></linearGradient></defs><rect x="11" y="2" width="2" height="5" rx="1" fill="#55baff"/><rect x="3.5" y="6.5" width="17" height="14" rx="5" fill="url(#aibg)" stroke="#69c5ff" stroke-width="1.2"/><rect class="e" x="8" y="10.5" width="2.6" height="6" rx="1.3" fill="#42baff"/><rect class="e e2" x="13.4" y="10.5" width="2.6" height="6" rx="1.3" fill="#42baff"/></svg>`;
  /** A photo slot: a real photo if we have one, otherwise their brand tile. Never a broken or stock image. "none" = deleted. */
  const photo = (slide: Slide, key: string, fallback: string, cls = "") => {
    const own = valueAt(slide, key);
    const src = own === "none" ? "" : img(own) || img(fallback);
    return `<div class="slot ${cls}"${slotAttr(slide, key)}>${tile()}${src ? `<img src="${attr(src)}" alt="" loading="lazy" onerror="this.remove()">` : ""}</div>`;
  };
  /** Their website: the real screenshot when captured, otherwise a clean mock built from their logo, colours, photos and services. */
  const siteMock = (kind: "d" | "m", hero: string, headline?: string) => {
    const head = headline || (services.length ? `${tc(services.slice(0, 2).join(" & "))}${area ? ` in ${area}` : ""}` : name);
    const blurb = String(brand.description || "").split(/(?<=[.!])\s/)[0].slice(0, 120);
    const media = `<div class="s-media">${tile()}${hero ? `<img src="${attr(hero)}" alt="" loading="lazy" onerror="this.remove()">` : ""}</div>`;
    const copy = `<div class="s-copy">${area ? `<small>${esc(area)}</small>` : ""}<h6>${esc(head)}</h6>${blurb ? `<p>${esc(blurb)}</p>` : ""}<span class="s-btns"><b class="s-btn">Get a free quote</b>${kind === "d" ? `<b class="s-ghost">Call us</b>` : ""}</span></div>`;
    return `<div class="site ${kind}"><div class="s-nav">${logoMark()}${kind === "d" ? `<span class="s-links">${(services.length ? services.slice(0, 3).map(tc) : ["Services", "About"]).concat("Contact").map((item) => `<i>${esc(item)}</i>`).join("")}</span><b class="s-btn sm">Get a quote</b>` : `<span class="s-burger"><i></i><i></i><i></i></span>`}</div>
      <div class="s-hero">${kind === "d" ? copy + media : media + copy}</div>
      ${kind === "d" ? `<div class="s-cards">${(services.length ? services : ["Our services", "Why choose us", "Get in touch"]).slice(0, 3).map((item) => `<span><i></i>${esc(tc(item))}</span>`).join("")}</div>` : ""}</div>`;
  };
  /** A dedicated service landing page (like the Red Island examples): photo hero + headline + quote form. */
  const landingMock = (kind: "d" | "m", hero: string, service: string) => {
    const head = `${tc(service)}${area ? ` in ${area}` : ""}`;
    const form = `<div class="lp-form"><b>Request a free quote</b><span class="lp-f">Name</span><span class="lp-f">Phone</span><span class="lp-f">Email</span><span class="lp-f tall">What do you need help with?</span><span class="s-btn">Get my free quote →</span></div>`;
    return `<div class="site lp ${kind}"><div class="s-nav">${logoMark()}${kind === "d" ? `<span class="s-links"><i>Call us today</i></span><b class="s-btn sm">Get a quote</b>` : `<span class="s-burger"><i></i><i></i><i></i></span>`}</div>
      <div class="lp-hero"><div class="lp-photo">${tile()}${hero ? `<img src="${attr(hero)}" alt="" loading="lazy" onerror="this.remove()">` : ""}<div class="lp-copy"><small>${esc(tc(service))}${area ? ` · ${esc(area)}` : ""}</small><h6>${esc(head)}</h6><p>${esc(`Fast, friendly ${service.toLowerCase()} from ${name}. Free quotes, no obligation.`)}</p>${kind === "m" ? `<span class="s-btn">Get my free quote →</span>` : ""}</div></div>${kind === "d" ? form : ""}</div>
      ${kind === "d" ? `<div class="lp-trust">${["Free quote", "Local team", "Fast response"].map((item) => `<span>${icon("check")}${item}</span>`).join("")}</div>` : form}</div>`;
  };
  const landing = (slide: Slide, key: "images.0" | "images.1", kind: "d" | "m", service: string, heroIndex = 0) => {
    const own = valueAt(slide, key);
    const hero = own === "none" ? "" : img(own) || photoAt(heroIndex);
    return `<div class="slot site-slot"${slotAttr(slide, key)}>${landingMock(kind, hero, service)}</div>`;
  };
  const site = (slide: Slide, key: "brand.screenshotDesktop" | "brand.screenshotMobile", kind: "d" | "m", heroIndex = 0) => {
    const shot = img(valueAt(slide, key));
    return `<div class="slot site-slot"${slotAttr(slide, key)}>${siteMock(kind, photoAt(heroIndex))}${shot ? `<img class="shotimg" src="${attr(shot)}" alt="${attr(name)} website" loading="lazy" onerror="this.remove()">` : ""}</div>`;
  };
  // Back-compat name used by slides below.
  const pic = (slide: Slide, key: string, fallback: string, cls = "") => key === "brand.screenshotDesktop" ? site(slide, key, "d") : key === "brand.screenshotMobile" ? site(slide, key, "m") : photo(slide, key, fallback, cls);
  const imageAt = (index: number) => photoAt(index);
  const desktopShot = "", mobileShot = "";
  /** A service page on their site (examples slide): their nav + logo, the service as the headline, a real photo. */
  const pageSlot = (slide: Slide, index: number, headline: string) => {
    const own = valueAt(slide, `images.${index}`);
    const hero = own === "none" ? "" : img(own) || photoAt(index);
    return `<div class="slot site-slot"${slotAttr(slide, `images.${index}`)}>${siteMock("d", hero, headline)}</div>`;
  };

  const desktop = (inner: string, cls = "") => `<div class="mac ${cls}"><div class="mac-screen">${inner}</div><div class="mac-chin"></div><div class="mac-neck"></div><div class="mac-foot"></div></div>`;
  const phone = (inner: string, cls = "") => `<div class="phone ${cls}"><div class="phone-screen">${inner}</div><i class="notch"></i><span class="sbar" aria-hidden="true"><b>9:41</b><i></i></span></div>`;
  const swoosh = (pos: string) => `<svg class="swoosh ${pos}" viewBox="0 0 120 400" aria-hidden="true"><path d="M95 0 C 40 120, 90 260, 18 400" fill="none" stroke="${accent}" stroke-width="26" stroke-linecap="round"/></svg>`;
  const icon = (iconName: string) => {
    const paths: Record<string, string> = {
      search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l5 5"/>',
      target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/>',
      pin: '<path d="M12 21s-6.5-6.2-6.5-11.2A6.5 6.5 0 0 1 18.5 9.8C18.5 14.8 12 21 12 21z"/><circle cx="12" cy="10" r="2.4"/>',
      chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
      spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>',
      monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
      cursor: '<path d="M5 3l14 7-6 2-2 6z"/>',
      social: '<rect x="4" y="4" width="16" height="16" rx="5"/><circle cx="12" cy="12" r="3.5"/><circle cx="17" cy="7" r="1" fill="currentColor"/>',
      repeat: '<path d="M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5"/>',
      mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
      chat: '<path d="M4 18l1.5-4A8 8 0 1 1 9 19z"/><path d="M9 10h6M9 13h4"/>',
      gear: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
      check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
      clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
      plus: '<path d="M12 5v14M5 12h14"/>',
      phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
      star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" fill="currentColor"/>',
      globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>',
      like: '<path d="M7 11v9H4v-9zM7 11l4-8c1.5 0 2.5 1 2.5 2.5V9h5a2 2 0 0 1 2 2.3l-1.2 6.8A2 2 0 0 1 17.3 20H7"/>',
      comment: '<path d="M4 18l1.5-4A8 8 0 1 1 9 19z"/>',
      share: '<path d="M14 5l7 7-7 7M21 12H9a6 6 0 0 0-6 6"/>',
      grid: '<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/>',
      eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
      x: '<path d="M6 6l12 12M18 6L6 18"/>',
      users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6 6 0 0 1 3.5 5.5"/>',
      calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
      image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="M4 18l5-5 4 4 3-3 4 4"/>',
      book: '<path d="M5 4.5h10a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h10"/>',
      file: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h4"/>',
      wallet: '<rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10h18M16 14.5h2"/>',
      menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    };
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[iconName] || paths.spark}</svg>`;
  };
  const visualIcon: Record<string, string> = { ads: "social", search: "search", maps: "pin", reviews: "star", seo: "chart", ai: "spark", site: "monitor", landing: "cursor", social: "social", retarget: "repeat", email: "mail", whatsapp: "chat", calls: "phone", dashboard: "gear", handover: "repeat", referral: "users", offline: "chart", seasonal: "mail", promo: "mail" };
  const serviceVisual = (key: string) => ({ "google-ads": "search", seo: "seo", geo: "ai", aeo: "ai", gbp: "maps", reviews: "reviews", website: "site", landing: "landing", "meta-ads": "ads", retargeting: "retarget", social: "social", email: "email", whatsapp: "whatsapp", "ai-calls": "calls", crm: "dashboard", setup: "handover", referrals: "referral", "offline-conversions": "offline", seasonal: "seasonal", "promo-emails": "promo" } as Record<string, string>)[key] || "site";
  const card = (slide: Slide, iconName: string, titlePath: string, bodyPath: string) => `<div class="icard a"><span class="icard-ico">${icon(iconName)}</span>${t(slide, titlePath, "b")}${t(slide, bodyPath, "p")}</div>`;
  let curSlide: Slide | null = null;
  const browser = (inner: string) => { const own = curSlide && typeof curSlide.data.browserUrl === "string" && curSlide.data.browserUrl.trim() ? curSlide.data.browserUrl : domain; return `<div class="browser"><div class="browser-bar"><i></i><i></i><i></i><span${edit && curSlide ? ` data-e="${attr(curSlide.id)}|browserUrl" contenteditable="plaintext-only" spellcheck="false"` : ""}>${esc(own)}</span></div><div class="browser-body">${inner}</div></div>`; };

  /** Google results page for one of THEIR keywords, with their own sponsored ad on top. */
  const searchScreen = (slide: Slide) => {
    const d = slide.data;
    const keywords = (Array.isArray(d.keywords) && d.keywords.filter(Boolean).length ? d.keywords : keywordsFallback).slice(0, 6);
    const kwField = Array.isArray(d.keywords) && d.keywords.length;
    const kw = (index: number) => kwField ? t(slide, `keywords.${index}`) : esc(keywords[index] || "");
    return `<div class="serp"><div class="serp-glow"></div><div class="serp-box">
      <div class="serp-q">${icon("search")}<b>${kw(0)}</b></div>
      <div class="gad a d2">${photoAt(1) ? `<span class="gad-imgasset">${photo(slide, "images.adImage", photoAt(1), "gad-thumb")}</span>` : ""}<small class="gad-sp">Sponsored</small><div class="gad-top"><i>${logoMark()}</i><span><b>${esc(name)}</b><small${edit ? ` data-e="${attr(slide.id)}|adUrl" contenteditable="plaintext-only" spellcheck="false"` : ""}>${esc(typeof d.adUrl === "string" && d.adUrl.trim() ? d.adUrl : `https://${domain}`)}</small></span></div>
        ${d.adHeadline !== undefined ? t(slide, "adHeadline", "b", "gad-h") : `<b class="gad-h">${esc(`${name} | ${tc(services[0] || "Local Experts")}`)}</b>`}
        ${d.adDescription !== undefined ? t(slide, "adDescription", "p") : `<p>${esc(String(brand.description || "").slice(0, 150))}</p>`}
        <p class="gad-call">${esc((model === "appointments" ? ["Walk-ins welcome", "Book online", "Friendly team", "Local to " + (area || "you")] : ["Free quotes", "Fully insured", "Local team", "Serving " + (area || "your area")]).join(" · "))}</p>
        ${services.length > 1 ? `<p class="gad-snip"><b>Services:</b> ${esc(services.slice(0, 4).map((x) => tc(x)).join(", "))}</p>` : ""}
        <div class="gad-sitelinks">${((model === "appointments" ? [["Book an appointment", "Choose a time that suits you"], [tc(services[0] || "Our work"), "See our latest work"], ["Prices", "Clear, upfront pricing"], ["Reviews", "What our customers say"]] : [["Get a free quote", "Quick reply, no obligation"], [tc(services[0] || "Our services"), "See recent jobs"], ["About us", "Local, insured and trusted"], ["Reviews", "What our customers say"]]) as Array<[string, string]>).map(([h, dsc]) => `<span><b>${esc(h)}</b><small>${esc(dsc)}</small></span>`).join("")}</div>
        <div class="gad-loc">${icon("pin")}<span>${esc(area ? `${area}` : domain)}</span><i>·</i><b class="gad-open">Open today</b>${icon("phone")}<span>Call</span></div></div>
      <div class="serp-also">People also search for</div>
      ${keywords.slice(1, 3).map((_: string, index: number) => `<div class="serp-row" style="--d:${index}">${icon("search")}<span>${kw(index + 1)}</span></div>`).join("")}
    </div></div>`;
  };
  /** A realistic Facebook / Instagram feed ad in their branding, promoting one of their services with an offer. */
  const igBadge = `<span class="of-badge ig"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="#fff" stroke-width="2"/><circle cx="12" cy="12" r="4" fill="none" stroke="#fff" stroke-width="2"/><circle cx="17.3" cy="6.7" r="1.2" fill="#fff"/></svg></span>`;
  const fbBadge = `<span class="of-badge fb"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M13.5 22v-8h2.7l.4-3.2h-3.1V8.8c0-.9.3-1.5 1.6-1.5h1.7V4.4c-.3 0-1.3-.1-2.4-.1-2.4 0-4 1.5-4 4.1v2.4H7.7V14h2.7v8z"/></svg></span>`;
  const adPost = (slide: Slide, index: number) => {
    const ads = Array.isArray(slide.data.ads) && slide.data.ads.length ? slide.data.ads : defaultAds(brand);
    const own = Array.isArray(slide.data.ads) && slide.data.ads.length;
    const field = (key: string, tag: string, cls: string) => own ? t(slide, `ads.${index}.${key}`, tag, cls) : `<${tag} class="${cls}">${esc(ads[index]?.[key] || "")}</${tag}>`;
    return `<div class="ad"><div class="ad-top"><i class="ad-av">${logoMark()}</i><span><b>${esc(name)}</b><small>Sponsored · ${icon("globe")}</small></span><em>···</em></div>
      ${field("primaryText", "p", "ad-copy")}
      <div class="ad-media">${photo(slide, `images.${index}`, photoAt(index))}${field("offer", "span", "ad-offer")}</div>
      <div class="ad-cta"><span><small>${esc(domain.toUpperCase())}</small>${field("headline", "b", "ad-h")}</span>${field("cta", "em", "ad-btn")}</div>
      <div class="ad-react"><span class="ad-r"><i class="r1">${icon("like")}</i><i class="r2">♥</i></span><span>${icon("like")} Like</span><span>${icon("comment")} Comment</span><span>${icon("share")} Share</span></div></div>`;
  };

  const serviceGraphic = (slide: Slide) => {
    const visual = serviceVisual(String(slide.data.serviceKey || ""));
    switch (visual) {
      case "search": return desktop(searchScreen(slide), "big a d2");
      case "ads": return `<div class="feed a d2">${[0, 1, 2].map((index) => `${index ? `<span class="arrow">→</span>` : ""}<div class="of-phone">${index === 1 ? fbBadge : igBadge}${phone(adPost(slide, index), "sm")}</div>`).join("")}</div>`;
      case "retarget": {
        const svc0 = (services[0] || "visit").toLowerCase();
        const appt = model === "appointments";
        return `<div class="rt a d2">
          <div class="rt-step"><span class="rt-n">1</span><b>Someone looks at your website</b>${desktop(browser(site(slide, "brand.screenshotDesktop", "d")), "rt-mac")}</div>
          <span class="arrow">→</span>
          <div class="rt-step"><span class="rt-n">2</span><b>A few days later, on Instagram</b>${phone(`<div class="rad"><div class="rad-top"><i class="ad-av">${logoMark()}</i><span><b>${esc(name)}</b><small>Sponsored</small></span></div>${photo(slide, "images.0", photoAt(3), "rad-img")}<p>${esc(`Still thinking about your ${svc0}? ${appt ? "Spaces this month are filling up." : "We can fit you in this month."}`)}</p><span class="rad-btn">${appt ? "Book now" : "Get a quote"}</span></div>`, "sm")}</div>
          <span class="arrow">→</span>
          <div class="rt-step"><span class="rt-n">3</span><b>They come back and ${appt ? "book" : "enquire"}</b><div class="sd-card rt-card"><div class="sd-h">${icon("check")}<b>${appt ? "New booking" : "New enquiry"}</b><em>just now</em></div><div class="call-row"><span>Came from</span><b>Reminder ad</b></div><div class="call-row"><span>For</span><b>${esc(tc(services[0] || "Our services"))}</b></div><p class="wa-note">Only people who already visited see these ads, so they're cheap and never pushy.</p></div></div>
        </div>`;
      }
      case "social": {
        const days: Array<[string, string, string]> = [["Mon", "Fresh work from this week", "Posted"], ["Wed", `${tc(services[1] || services[0] || "Our work")} — before and after`, "Scheduled"], ["Fri", "Meet the team behind it", "Scheduled"]];
        const handle = brand.instagram || name.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9]+/g, "");
        const bio = String(brand.description || services.slice(0, 3).join(" · ")).split(/(?<=[.!])\s/)[0].slice(0, 90);
        const highlights = model === "appointments" ? ["Our work", "Studio", "Reviews", "Offers"] : ["Our work", "Team", "Reviews", "Offers"];
        const profile = `<div class="igp"><div class="igp-bar">${ed(slide, "ig.handle", handle, "b")}<i>☰</i></div><div class="igp-head"><i class="igp-av">${logoMark()}</i><div class="igp-stats">${([["ig.posts", "128", "posts"], ["ig.followers", "2,431", "followers"], ["ig.following", "312", "following"]] as Array<[string, string, string]>).map(([path, v, k]) => `<span>${ed(slide, path, v, "b")}<small>${k}</small></span>`).join("")}</div></div>${ed(slide, "ig.name", name, "b", "igp-name")}${ed(slide, "ig.bio", bio, "p", "igp-bio")}
          <div class="igp-btns"><span>Following ⌄</span><span>Message</span></div>
          <div class="igp-hl">${highlights.map((h, i) => `<span>${photo(slide, `images.${12 + i}`, photoAt(i + 3), "igp-hl-img")}<small>${esc(h)}</small></span>`).join("")}</div>
          <div class="igp-tabs"><i class="on">▦</i><i>▶</i><i>☺</i></div>
          <div class="igp-grid">${Array.from({ length: 12 }, (_, i) => photo(slide, `images.${i}`, photoAt(i), "igp-cell")).join("")}</div></div>`;
        return `<div class="soc a d2">${phone(profile, "sm")}
          <div class="sd-card soc-cal"><div class="sd-h">${icon("social")}<b>This week's posts</b><em>Instagram · Facebook</em></div>${days.map(([d, c, st], i) => `<div class="soc-row"><span class="soc-day">${d}</span>${photo(slide, `images.${i + 2}`, photoAt(i + 2), "soc-thumb")}<span class="soc-cap">${esc(c)}</span><i class="soc-st ${st === "Posted" ? "on" : ""}">${st}</i></div>`).join("")}<p class="wa-note">Written and designed in your style, posted for you. You can check anything before it goes out.</p></div></div>`;
      }
      case "email": {
        const svc0 = services[0] || "our services";
        const appt = model === "appointments";
        const subject = appt ? `Your next ${svc0.toLowerCase()} starts here` : `${tc(svc0)}, done properly`;
        const headline = appt ? `Your next ${svc0.toLowerCase()}, booked in minutes.` : `${tc(svc0)} you'll be proud of.`;
        const facts = String(brand.description || "").split(/(?<=[.!])\s+/).map((x) => x.trim().replace(/[.!]$/, "")).filter((x) => x && x.length <= 70 && !/^custom .* parlour|^we are/i.test(x)).slice(0, 3);
        const why = facts.length ? facts : services.slice(0, 3).map((x) => tc(x));
        const initials = name.split(/\s+/).filter((w) => !/^the$/i.test(w)).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
        const flows: Array<[string, string, string]> = appt ? [["New enquiry follow-up", "Sent the moment someone gets in touch", "68% open"], ["Appointment reminder", "Day before, with directions", "81% open"], ["Come back soon", "A few weeks after a visit", "54% open"], ["Monthly newsletter", "Your latest work and news", "47% open"]] : [["New enquiry follow-up", "Sent the moment someone gets in touch", "68% open"], ["Quote follow-up", "A friendly nudge after 3 days", "61% open"], ["Past customers", "Seasonal check-ins and offers", "52% open"], ["Monthly newsletter", "Your latest work and news", "47% open"]];
        const rating = String(brand.description || "").match(/(\d(?:\.\d)?)\s*★?\s*(?:stars?\s*)?from\s*([\d,]+\+?)\s*(?:Google\s*)?reviews/i);
        const offer = appt ? "Book this month and your consultation is on us." : "Book a free quote this month — no obligation.";
        const intro = appt ? `It's been a while! Here's some of our latest work — we'd love to see you back at ${name}.` : `Here's some of our latest work — if there's a job on your list, we'd love to help.`;
        const em = `<div class="em2"><div class="em2-mail"><i>‹</i><b>${esc(subject)}</b><i>⋯</i></div><div class="em2-from"><span class="em-av">${esc(initials)}</span><span><b>${esc(name)}</b><small>to me · 9:41</small></span></div>
          <div class="em2-bar">${logoMark()}</div><div class="em2-hero">${photo(slide, "images.0", photoAt(0), "em2-img")}<div class="em2-shade"></div><h4>${esc(headline)}</h4></div>
          <div class="em2-body"><p class="em2-hi">Hi [First Name],</p><p class="em2-p">${esc(intro)}</p>
          <p class="em2-sec">Our latest work</p><div class="em2-grid">${[1, 2, 3].map((n) => photo(slide, `images.${n}`, photoAt(n), "em2-cell")).join("")}</div>
          ${rating ? `<div class="em2-rate"><span class="rv-stars">${[0, 1, 2, 3, 4].map(() => `<i class="on">${icon("star")}</i>`).join("")}</span><b>${esc(rating[1])} from ${esc(rating[2])} Google reviews</b></div>` : `<ul class="em2-why">${why.map((x) => `<li>${icon("check")}${esc(x)}</li>`).join("")}</ul>`}
          <div class="em2-offer">${esc(offer)}</div><span class="em2-btn">${appt ? "Book your appointment" : "Get your free quote"}</span>
          <div class="em2-foot"><b>${esc(name)}</b><span>${esc(domain)}</span><small>Unsubscribe</small></div></div></div>`;
        return `<div class="emx a d2">${phone(em, "em-big")}<div class="sd-card emx-card"><div class="sd-h">${icon("mail")}<b>Emails that send themselves</b><em>in your branding</em></div>${flows.map(([nm, when, rate]) => `<div class="emx-row"><span><b>${esc(nm)}</b><small>${esc(when)}</small></span><i>${rate}</i></div>`).join("")}<p class="wa-note">Every email is written for ${esc(name)} and comes from your own address.</p></div></div>`;
      }
      case "whatsapp": {
        const appt = model === "appointments";
        const one = (services[0] || "").toLowerCase().replace(/([^s])s$/, "$1");
        const what = one ? `${/^[aeiou]/.test(one) ? "an" : "a"} ${one}` : appt ? "an appointment" : "a job";
        const chat = appt
          ? [["in", `Hi, how much would ${what} cost?`], ["out", `Hi! Happy to help 😊 It depends on the size and placement. Have you an idea or photo of what you're after?`], ["in", "Yes, I'll send it over now"], ["out", `Love it! I can book you a free consultation Thursday at 2pm or Saturday at 11am?`]]
          : [["in", `Hi, how much would ${what} cost?`], ["out", "Hi! Happy to help 😊 It depends on the size of the job. Can I grab a few details and get you a proper quote?"], ["in", "Perfect, thanks"], ["out", "Great — I can do Thursday 10am or Friday 2pm for a quick visit?"]];
        const req = appt ? `Send deposit link · ${deckCurrency === "GBP" ? "£" : deckCurrency === "USD" ? "$" : "€"}50` : `Send invoice · ${deckCurrency === "GBP" ? "£" : deckCurrency === "USD" ? "$" : "€"}450`;
        return `<div class="feed a d2">${phone(`<div class="chatui"><div class="chat-top"><i class="ad-av">${logoMark()}</i>${esc(name)}</div>${chat.map(([dir, txt], i) => ed(slide, `chat.${i}`, txt, "p", dir)).join("")}</div>`, "sm")}<div class="wa-side"><div class="sd-card"><div class="sd-h">${icon("spark")}<b>Learns to sound like you</b></div><p class="wa-note">Trained on your past WhatsApp conversations: your prices, tone and answers.</p><div class="wa-learn"><span>Your tone</span><i style="--w:92%"></i><span>Prices &amp; FAQs</span><i style="--w:86%"></i></div></div><div class="sd-card wa-approve"><div class="sd-h">${icon("check")}<b>Waiting for your OK</b></div><div class="wa-req"><span>${icon("mail")}${ed(slide, "waReq.0", req)}</span><span>${icon("clock")}${ed(slide, "waReq.1", "Send booking link")}</span></div><div class="wa-btns"><em class="ok">Approve</em><em>Edit</em></div><small>Never sends ${appt ? "a deposit" : "an invoice"} or booking link without your approval.</small></div></div></div>`;
      }
      case "reviews": {
        const appt = model === "appointments";
        const svcs = services.length ? services : ["Appointment"];
        const appts: Array<[string, string, string, string]> = [["Sarah Murphy", "11:00", "Aoife", tc(svcs[0])], ["Tom Walsh", "12:30", "Ciarán", tc(svcs[1 % svcs.length])], ["Niamh Kelly", "14:00", "Aoife", tc(svcs[2 % svcs.length])]];
        const apptModal = `<div class="rvm"><div class="rvm-h"><span class="rvm-ico">${icon("calendar")}</span><b>Appointment updates</b><i>2</i></div>
          <div class="rvm-stats"><span><b>91%</b> show-up rate</span><span><b>58</b> showed</span><span><b>6</b> no-shows</span></div>
          ${appts.map(([who, at, staff, what], i) => `<div class="rvm-row${i === 0 ? " done" : ""}"><span class="rvm-dot"></span><span class="rvm-main"><b>${esc(who)}</b><small>Today ${at} · ${esc(what)} · ${esc(staff)}</small></span>${i === 0 ? `<em class="rvm-badge">${icon("check")}Showed</em><i class="rvm-cursor"></i>` : `<span class="rvm-acts"><em class="ok">Showed</em><em class="no">No-show</em><em>Cancelled</em></span>`}</div>`).join("")}
          <div class="rvm-toast">${icon("star")}Review request sent to Sarah</div></div>`;
        const crm = appt ? `${osFrame("Overview", "", "d")}<div class="rvm-dim"></div>${apptModal}` : osFrame("CRM", "", "d", "Pipeline");
        const stars = (n: number) => `<span class="rv-stars">${[0, 1, 2, 3, 4].map((i) => `<i class="${i < n ? "on" : ""}">${icon("star")}</i>`).join("")}</span>`;
        return `<div class="rv a d2">
          <div class="rv-crm"><span class="rt-n">1</span><b>${appt ? "Mark the appointment as Showed" : "Drag the job to Won"}</b>${desktop(crm, "rv-mac")}</div>
          <div class="rv-paths">
            <div class="rv-path good"><span class="rv-tag">Happy customer</span><div class="rv-chat"><p class="out">${esc(appt ? `Thanks for coming in today! How did we do?` : `Thanks for choosing ${name}! How did we do?`)}</p><p class="in">${stars(5)}</p><p class="out">${esc("Brilliant, thank you! Would you leave us a quick Google review? It really helps.")} <u>Leave a review</u></p></div><div class="rv-result">${icon("star")}<span><b>New 5-star Google review</b><small>AI drafts your reply for you to approve</small></span></div></div>
            <div class="rv-path bad"><span class="rv-tag">Unhappy customer</span><div class="rv-chat"><p class="in">${stars(2)}</p><p class="out">${esc(`We're so sorry to hear that. We'll email you today to put it right.`)}</p></div><div class="rv-result">${icon("mail")}<span><b>Private email, not a public review</b><small>You hear about it first and can fix it</small></span></div></div>
          </div>
        </div>`;
      }
      case "referral": {
        const sym = deckCurrency === "GBP" ? "£" : deckCurrency === "USD" ? "$" : "€";
        const one = (services[0] || "").toLowerCase().replace(/([^s])s$/, "$1");
        const mail = `<div class="me"><div class="me-bar">${logoMark()}</div><div class="me-art" style="--bg:linear-gradient(160deg,#1e1b4b,#0f172a)"><span class="me-emoji">🎁</span></div><div class="me-body">${ed(slide, "ref.mailH", `Your friend has sent you a ${sym}50 voucher for ${name} 🎉`, "b")}${ed(slide, "ref.mailP", `Hi [First Name], your friend has sent you a ${sym}50 voucher to use on ${one ? `any ${one}` : "your next visit"} at ${name}. We can't wait to see you!`, "p")}${ed(slide, "ref.mailBtn", "Get offer", "span", "me-btn")}</div><div class="me-foot"><b>${esc(name)}</b><small>${esc(domain)}</small></div></div>`;
        const steps: Array<[string, string, string]> = [["users", "ref.s0", "Your friend books"], ["star", "ref.s1", `They get ${sym}50 off`], ["check", "ref.s2", `You get ${sym}50 off`]];
        const page = `<div class="rf"><div class="rf-logo">${logoMark()}</div>${ed(slide, "ref.pageH", "Refer a Friend & Get Rewarded", "h5")}${ed(slide, "ref.pageSub", "Your friend books · you both get a reward", "small")}
          <div class="rf-steps">${steps.map(([ic, path, txt], i) => `${i ? `<i class="rf-arr">→</i>` : ""}<span><em>${icon(ic)}</em>${ed(slide, path, txt)}</span>`).join("")}</div>
          <div class="rf-form"><b>Your friend's details</b>${["First name", "Phone", "Email"].map((f) => `<label>${f}<i></i></label>`).join("")}<span class="rf-next">Next →</span></div></div>`;
        return `<div class="feed rf-wrap a d2">${phone(mail, "sm")}${desktop(browser(page), "rf-mac")}</div>`;
      }
      case "offline": {
        const sym = deckCurrency === "GBP" ? "£" : deckCurrency === "USD" ? "$" : "€";
        const appt = model === "appointments";
        const what = tc(services[0] || (appt ? "Appointment" : "Job"));
        const steps: Array<[string, string, string, string]> = [["search", "off.0", "Lead from Google Ads", `Sarah M. · ${what} enquiry`], ["check", "off.1", appt ? "Booked & paid in your CRM" : "Marked Won in your CRM", `${sym}650 · ${appt ? "appointment showed" : "job won"}`], ["repeat", "off.2", "Sale sent back to Google", "Conversion uploaded automatically"]];
        return `<div class="ofc a d2"><div class="ofc-steps">${steps.map(([ic, path, h, sub], i) => `${i ? `<span class="arrow">→</span>` : ""}<div class="sd-card ofc-step"><span class="ofc-ico">${icon(ic)}</span>${ed(slide, `${path}.h`, h, "b")}${ed(slide, `${path}.s`, sub, "small")}</div>`).join("")}</div>
          <div class="sd-card ofc-res"><div class="sd-h">${icon("chart")}${ed(slide, "off.resH", "Google now chases paying customers, not just clicks", "b")}</div>
          <div class="ofc-bars"><span><small>Cost per ${appt ? "booking" : "job"} · before</small><i style="--w:100%"></i><b>${sym}38</b></span><span><small>After offline tracking</small><i class="good" style="--w:63%"></i><b>${sym}24</b></span></div><p class="wa-note">Example figures. Results depend on budget and volume.</p></div></div>`;
      }
      case "seasonal": case "promo": {
        const sym = deckCurrency === "GBP" ? "£" : deckCurrency === "USD" ? "$" : "€";
        const yr = new Date().getFullYear() + (new Date().getMonth() >= 9 ? 1 : 0);
        const sets: Array<[string, string, string, string, string, string]> = visual === "seasonal"
          ? [["linear-gradient(160deg,#4c1d95,#f97316)", "🎃", "Happy Halloween", "Happy Halloween!", "Hope you have a fun and safe Halloween from all of us.", "Visit our website"], ["linear-gradient(160deg,#0c4a6e,#1e3a8a)", "🎄", "Merry Christmas", "Merry Christmas!", "Wishing you a warm and joyful Christmas. Gift vouchers available now.", "Buy a gift voucher"], ["linear-gradient(160deg,#111827,#b45309)", "🎆", `Happy New Year ${yr}`, "Happy New Year!", "Wishing you a great start to the year. Here's to a fresh start.", "Book your first visit"]]
          : [["linear-gradient(160deg,#f9a8d4,#fde68a)", "🎂", "Happy Birthday", "Happy Birthday [First Name] 🎉", `To celebrate, here's ${sym}50 off your next visit. Enjoy your day!`, "Get offer"], ["linear-gradient(160deg,#0f172a,#475569)", "⭐", "How was your experience?", "Tell us how we did", `Share your feedback and get ${sym}20 off your next visit.`, "Share my experience"], ["linear-gradient(160deg,#000,#1f2937)", "🎁", "BLACK FRIDAY", "Black Friday deals are here!", `${sym}50 off for this week only. Book before Sunday.`, "Get offer"]];
        const key = visual === "seasonal" ? "sea" : "promo";
        return `<div class="trio a d2">${sets.map(([bg, emoji, art, h, p, btn], i) => phone(`<div class="me"><div class="me-bar">${logoMark()}</div><div class="me-art" style="--bg:${bg}"><span class="me-emoji">${emoji}</span>${ed(slide, `${key}.${i}.art`, art, "em", "me-arttxt")}</div><div class="me-body">${ed(slide, `${key}.${i}.h`, h, "b")}${ed(slide, `${key}.${i}.p`, p, "p")}${ed(slide, `${key}.${i}.btn`, btn, "span", "me-btn")}</div><div class="me-foot"><b>${esc(name)}</b><small>${esc(domain)}</small></div></div>`, "sm")).join("")}</div>`;
      }
      case "calls": return `<div class="feed a d2">${phone(`<div class="callui"><small>Missed call · AI receptionist answered</small><span class="call-av call-bot">${botMark()}</span><b>${esc(name)}</b><em>On a call · 01:24</em><div class="wave">${[30, 60, 90, 50, 80, 40, 70, 95, 55, 35, 65, 45].map((h) => `<i style="height:${h}%"></i>`).join("")}</div>${ed(slide, "callQuote", model === "appointments" ? `"I can book you a free consultation Thursday at 10, or get the team to call you back?"` : `"I can book a site visit Thursday at 10, or get the team to call you back?"`, "p")}<span class="call-end">${icon("phone")}</span></div>`, "sm")}<span class="arrow">→</span><div class="sd-card call-card"><div class="sd-h">${icon("phone")}<b>New lead from a call</b><em>2 min ago</em></div><div class="call-row"><span>Caller</span>${ed(slide, "callRows.0", "Mary O'Brien", "b")}</div><div class="call-row"><span>Wants</span>${ed(slide, "callRows.1", tc(services[0] || (model === "appointments" ? "An appointment" : "A quote")), "b")}</div><div class="call-row"><span>Outcome</span>${ed(slide, "callRows.2", `${model === "appointments" ? "Consultation" : "Site visit"} booked · Thu 10:00`, "b")}</div><div class="call-rec">${icon("phone")}<i></i><small>Recording · 3:12</small></div><p class="wa-note">Summary and recording saved to the CRM. Missed calls get an instant text back.</p></div></div>`;
      case "dashboard": return osPair(["Overview", "Opportunity value"], ["Overview", "Marketing"]);
      case "handover": return `<div class="hand a d2">
        <div class="hand-flow"><div class="hand-card old"><small>Today</small>${typeof slide.data.handDomain === "string" && slide.data.handDomain.trim() ? t(slide, "handDomain", "b") : edit ? `<b data-e="${attr(slide.id)}|handDomain" contenteditable="plaintext-only">${esc(domain)}</b>` : `<b>${esc(domain)}</b>`}<span>Current setup</span></div>
          <div class="hand-arrow"><i></i><i></i><i></i><em>${icon("repeat")}</em></div>
          <div class="hand-card new"><small>With F2B</small>${logoMark()}<span>Moved, connected &amp; tracked</span></div></div>
        <div class="hand-grid">${[["globe", "Domain & email", "Moved safely"], ["chart", "Google Analytics (GA4)", "Set up and connected"], ["target", "Call & form tracking", "Every enquiry counted"], ["star", "Your Google rankings", "All SEO work kept"]].map(([ic, title, sub], index) => `<div class="hand-tile" style="--d:${index + 2}"><span class="hand-ico">${icon(ic)}</span><div><b>${title}</b><small>${sub}</small></div><i class="hand-ok">${icon("check")}</i></div>`).join("")}</div>
        <div class="hand-badge">${icon("check")} No downtime · No lost rankings · Done fast</div></div>`;
      case "landing": return `<div class="duo a d2">${desktop(browser(landing(slide, "images.0", "d", services[0] || "Our services", 0)), "big")}${phone(landing(slide, "images.1", "m", services[1] || services[0] || "Our services", 1), "front")}</div>`;
      case "seo": {
        const kws = (Array.isArray(slide.data.keywords) && slide.data.keywords.filter(Boolean).length ? slide.data.keywords : keywordsFallback).slice(0, 4);
        const moves: Array<[number, number]> = [[18, 2], [24, 1], [31, 4], [14, 3]];
        const svc0 = (services[0] || "this service").toLowerCase();
        const where = area ? ` in ${area}` : "";
        const line = (pts: number[], h: number) => pts.map((v, i) => `${(i * 100 / (pts.length - 1)).toFixed(1)},${(h - v * h / 100).toFixed(1)}`).join(" ");
        const clicks = [8, 12, 11, 18, 22, 21, 30, 36, 41, 50, 58, 70], impr = [20, 24, 26, 31, 35, 40, 44, 52, 58, 66, 74, 86];
        return `<div class="seod a d2"><span class="ex-tag">Example of your monthly report</span>
        <div class="sd-card sd-gsc"><div class="sd-h"><span class="sd-g"><i></i><i></i><i></i><i></i></span><b>Google Search Console</b><em>Last 12 months</em></div>
          <div class="sd-kpis">${[["Clicks", "1,284", "+162%", "c"], ["Impressions", "19.8K", "+118%", "i"], ["Avg. position", "4.3", "↑ from 19", ""], ["CTR", "6.5%", "+2.1", ""]].map(([k, v, d, c]) => `<span class="${c}"><small>${k}</small><b>${v}</b><em>${d}</em></span>`).join("")}</div>
          <svg class="sd-chart" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><polyline points="${line(impr, 40)}" fill="none" stroke="#7c3aed" stroke-width="1.2" vector-effect="non-scaling-stroke"/><polyline points="${line(clicks, 40)}" fill="none" stroke="#1a73e8" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg></div>
        <div class="sd-card sd-rank"><div class="sd-h">${icon("search")}<b>Your Google rankings</b></div>
          ${kws.map((kw: string, i: number) => `<div class="sd-kw"><span>${esc(kw)}</span><s>#${moves[i][0]}</s><b class="${moves[i][1] <= 3 ? "top" : ""}">#${moves[i][1]}</b></div>`).join("")}</div>
        <div class="sd-card sd-ga"><div class="sd-h"><span class="sd-ga-ico"><i></i><i></i><i></i></span><b>Google Analytics</b></div>
          <div class="sd-mini">${[["Visitors", "3,910"], ["Enquiries", "86"], ["From Google", "71%"]].map(([k, v]) => `<span><small>${k}</small><b>${v}</b></span>`).join("")}</div>
          <div class="sd-bars">${[22, 30, 28, 40, 46, 52, 61, 70, 78, 88].map((h) => `<i style="height:${h}%"></i>`).join("")}</div>
          <div class="sd-tech">${[["96", "Speed"], ["100", "SEO"], ["98", "Mobile"]].map(([v, k]) => `<span><em style="--p:${v}">${v}</em><small>${k}</small></span>`).join("")}</div></div>
        <div class="sd-card sd-post"><div class="sd-h">${icon("gear")}<b>Website fixes this month</b></div>
          <ul class="sd-qs">${["Pages load twice as fast", "Broken links and errors fixed", "Every page set up for Google", "Address and opening hours checked"].map((q) => `<li>${icon("check")}${esc(q)}</li>`).join("")}</ul></div>
        <div class="sd-card sd-ai"><div class="sd-h">${icon("search")}<b>A page for each of your services</b></div>
          ${(services.length ? services : ["Your main service", "Your second service", "Your third service", "Your fourth service"]).slice(0, 4).map((sv: string, i: number) => `<div class="sd-eng"><span>${esc(tc(sv))}${area ? ` · ${esc(area)}` : ""}</span><i>Google position</i><b>#${[1, 2, 1, 3][i]}</b></div>`).join("")}</div>
      </div>`;
      }
      case "maps": {
        const svc0 = tc(services[0] || "Our services");
        return `<div class="gbpd a d2"><span class="ex-tag">Example of your Google profile</span>
        <div class="gbp-stats">${[["Profile views", "3,240", "+84%"], ["Calls", "148", "+61%"], ["Directions", "96", "+47%"], ["Website clicks", "212", "+70%"]].map(([k, v, d]) => `<span><small>${k}</small><b>${v}</b><em>${d}</em></span>`).join("")}</div>
        <div class="gbp-main"><div class="mapwrap"><div class="map"><svg class="map-svg" viewBox="0 0 400 260" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="400" height="260" fill="#eef1f4"/><path d="M290 0 C 300 70 360 90 400 110 L400 0Z" fill="#cfe3f7"/><rect x="40" y="150" width="90" height="60" rx="14" fill="#d7ecd9"/><rect x="250" y="170" width="70" height="50" rx="12" fill="#d7ecd9"/><g stroke="#fff" stroke-linecap="round" fill="none"><path d="M-10 120 C 100 100 200 140 410 90" stroke-width="12"/><path d="M150 -10 C 160 80 140 180 175 270" stroke-width="10"/><path d="M-10 40 L 410 60" stroke-width="5"/><path d="M-10 200 L 410 230" stroke-width="5"/><path d="M60 -10 L 90 270" stroke-width="5"/><path d="M240 -10 L 230 270" stroke-width="5"/><path d="M320 -10 L 350 270" stroke-width="5"/></g><g stroke="#f8d77a" stroke-linecap="round" fill="none"><path d="M-10 120 C 100 100 200 140 410 90" stroke-width="3"/></g></svg>${[18, 42, 66, 30, 78, 55].map((x, index) => (index === 2 ? `<i class="pin me logo-pin" style="left:${x}%;top:${[30, 62, 38, 22, 55, 75][index]}%"><span class="lp-head">${logoMark()}</span><span class="lp-tail"></span></i>` : `<i class="pin" style="left:${x}%;top:${[30, 62, 38, 22, 55, 75][index]}%">${icon("pin")}</i>`)).join("")}</div>
          <div class="listing"><span class="listing-top"><i class="ad-av">${logoMark()}</i><b>${esc(name)}</b></span>${(() => { const r = String(brand.description || "").match(/(\d(?:\.\d)?)\s*★?\s*(?:stars?\s*)?from\s*([\d,]+)\+?\s*(?:Google\s*)?reviews/i); return `<span class="gbp-rate"><b>${esc(r ? r[1] : "4.9")}</b><span>${[0, 1, 2, 3, 4].map(() => icon("star")).join("")}</span><small>(${esc(r ? r[2] : "127")})</small></span>`; })()}<small>${esc(svc0)}${area ? ` · ${esc(area)}` : ""} · <em class="open">Open now</em></small><span class="listing-btns"><em>Call</em><em>Directions</em><em>Website</em></span></div>
          <div class="gbp-review gbp-check"><b class="gbp-ck-h">${icon("gear")}Profile kept up to date for you</b>${(model === "appointments" ? ["Opening hours & holiday hours", "Every service & price listed", "Fresh photos of your work weekly", "Questions answered on your profile", "Booking link set up"] : ["Opening hours & holiday hours", "Every service & area listed", "Fresh job photos weekly", "Questions answered on your profile", "Quote request link set up"]).map((x, k) => `<span>${icon("check")}${ed(slide, `gbpCheck.${k}`, x)}</span>`).join("")}</div></div>
          <div class="gbp-post"><div class="gbp-post-top"><i class="ad-av">${logoMark()}</i><span><b>${esc(name)}</b><small>Google Business post · 2 days ago</small></span></div>${photo(slide, "images.0", photoAt(0), "gbp-post-img")}<p>${esc(`${model === "appointments" ? `Now taking bookings for next month${area ? ` in ${area}` : ""}. Spaces fill fast — book your appointment online today.` : `Now booking ${svc0.toLowerCase()} for next month${area ? ` across ${area}` : ""}. Free, no-obligation quotes — get in touch this week to secure your spot.`}`)}</p><span class="gbp-post-btn">Book online</span><span class="gbp-post-meta">${icon("like")} 312 views this week</span></div></div>
      </div>`;
      }
      case "ai": {
        const svc0 = (services[0] || "this service").toLowerCase();
        const where = area ? ` in ${area}` : "";
        return `<div class="aid a d2"><span class="ex-tag">Example</span><div class="aiq"><div class="aiq-ask">${icon("chat")}<span>Who's the best for ${esc(svc0)}${area ? ` in ${esc(area)}` : " near me"}?</span></div><div class="aiq-ans"><span class="aiq-ico">${icon("spark")}</span><p><b>${esc(name)}</b> is a strong option${area ? ` in ${esc(area)}` : ""}. ${esc(String(brand.description || "They're a well-reviewed local business.").split(/(?<=[.!])\s/)[0].slice(0, 140))}</p><div class="aiq-src"><span>${logoMark()}</span><span>${esc(domain)}</span></div></div></div>
        <div class="aid-row"><div class="sd-card"><div class="sd-h">${icon("spark")}<b>Where AI recommends you</b></div>${[["ChatGPT", "#1"], ["Google AI Overview", "Cited"], ["Gemini", "#2"], ["Perplexity", "#1"]].map(([e, p]) => `<div class="sd-eng"><span>${e}</span><b>${p}</b></div>`).join("")}</div>
<div class="sd-card sd-post"><div class="sd-h">${icon("mail")}<b>Advice posts on your website</b></div>
          <div class="sd-art">${photo(slide, "images.0", photoAt(2), "sd-art-img")}<div><small>Advice · ${esc(domain)}</small><b>${esc(`How much ${does(svc0)} ${svc0} cost${where}?`)}</b><span class="sd-by">${logoMark()}<i>By ${esc(name)} · Updated this month</i></span></div></div>
          <ul class="sd-qs">${[`What affects the price of ${svc0}?`, `How long ${does(svc0)} ${svc0} take?`].map((q) => `<li>${icon("check")}${esc(q)}</li>`).join("")}</ul></div></div></div>`;
      }
      default: return `<div class="duo a d2">${desktop(browser(site(slide, "brand.screenshotDesktop", "d")), "big")}${phone(site(slide, "brand.screenshotMobile", "m", 1), "front")}</div>`;
    }
  };
  /** Currency of the deck (for the demo app). */
  const deckCurrency = (() => { const raw = JSON.stringify(deck.slides); return raw.includes("£") ? "GBP" : raw.includes("$") ? "USD" : "EUR"; })();
  /** Our REAL app (/f/demo: the live Agency OS in Sample mode) branded for this business, shown inside the device frames. */
  const osFrame = (page: string, section: string, kind: "d" | "m", tab = "", extra: Record<string, string> = {}) => {
    const colours = (brand.colours || []).filter((c) => /^#[0-9a-f]{6}$/i.test(c));
    const lum = (c: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const primary = (brand.colours || []).find((c) => { if (!/^#[0-9a-f]{6}$/i.test(c)) return false; const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)); return Math.max(r, g, b) - Math.min(r, g, b) > 40 && Math.max(r, g, b) < 245 && !/^#25d366$/i.test(c); }) || colours[0] || accent; // all-neutral brands (e.g. black) keep their own colour, never our blue
    const secondary = colours.filter((c) => lum(c) < 70).sort((a, b) => lum(a) - lum(b))[0] || "#111111";
    const inline = logo.startsWith("data:"); // big data: logos ride in the #hash (never sent to the server)
    const query = new URLSearchParams({ n: name, l: inline ? "" : logo, p: primary, s: secondary, sv: services.slice(0, 6).join(","), a: area || "", c: deckCurrency, bm: model, page, sec: section, tab, ...extra });
    return `<iframe class="osf osf-${kind}" ${edit ? "data-src" : "src"}="/f/demo?${attr(query.toString())}${inline ? `#${attr(new URLSearchParams({ l: logo }).toString())}` : ""}" loading="${edit ? "lazy" : "eager"}" tabindex="-1" aria-hidden="true" title="${attr(name)} CRM"></iframe>`;
  };
  const osPair = (desk: [string, string, string?], mob: [string, string, string?]) => `<div class="crmwrap a d2">${desktop(osFrame(desk[0], desk[1], "d", desk[2]), "crm-mac")}${phone(osFrame(mob[0], mob[1], "m", mob[2]), "bot-phone")}</div>`;
  /** Dashboard top: greeting, AI approvals / Team approvals / Appointment updates, quick actions, appointments. */
  const crmGraphic = () => osPair(["Overview", ""], ["Overview", ""]);
  /** Job-based: opportunity value by stage, recent enquiries and leads by source. Appointment-based: the team calendar, with staff hours & earnings on the phone. */
  const pipelineGraphic = () => model === "appointments" ? `<div class="crmwrap a d2">${desktop(osFrame("Overview", "Appointments", "d", "", { find: "Staff hours" }), "crm-mac")}${phone(osFrame("Overview", "Appointments", "m"), "bot-phone")}</div>` : osPair(["Overview", "Opportunity value"], ["Overview", "Opportunity value"]);
  /** Marketing: overall, organic, Google Ads (and email). */
  const marketingGraphic = () => osPair(["Overview", "Marketing"], ["Overview", "Marketing"]);
  const dashboardGraphic = (slide: Slide) => `<div class="dash a d2">
    <div class="dash-tile">${desktop(`<div class="kpi"><small>Leads</small><strong class="count" data-to="${attr(String(slide.data.leadCount || "75").replace(/\D/g, "") || "75")}">${esc(slide.data.leadCount || "75")}</strong><div class="spark">${[30, 45, 38, 60, 52, 74, 88].map((h) => `<i style="height:${h}%"></i>`).join("")}</div></div>`)}<span class="pill">${esc((slide.data.labels || [])[0] || "Lead Count")}</span></div>
    <div class="dash-tile">${desktop(`<div class="kpi"><small>Ad spend</small><strong>${esc(slide.data.spend || "€788")}</strong><div class="kpi-row"><span>CPL <b>${esc(slide.data.cpl || "€23")}</b></span><span>CTR <b>7.4%</b></span></div></div>`)}<span class="pill">${esc((slide.data.labels || [])[1] || "Ad Spend")}</span></div>
    <div class="dash-tile">${desktop(`<div class="pipe">${["New", "Contacted", "Quoted", "Won"].map((stage, index) => `<div><small>${stage}</small>${Array.from({ length: 3 - Math.min(index, 2) }, () => "<i></i>").join("")}</div>`).join("")}</div>`)}<span class="pill">${esc((slide.data.labels || [])[2] || "Pipeline")}</span></div>
  </div>`;

  const slideHtml = (slide: Slide, index: number) => {
    curSlide = slide;
    const d = slide.data;
    const n = `<span class="num">${String(index + 1).padStart(2, "0")}</span>`;
    switch (slide.kind) {
      case "cover": return `<section class="slide cover" id="s-${attr(slide.id)}"><div class="in">
        ${agencyLogo ? `<img class="agency" src="${attr(agencyLogo)}" alt="F2B Media">` : `<b class="agency-t">F2B·MEDIA</b>`}
        <div class="cover-panel a">${logo ? `<img class="client-logo" src="${attr(logo)}" alt="${attr(brand.businessName)}"${edit ? ` data-img="${attr(slide.id)}|brand.logo"` : ""}>` : ""}${t(slide, "eyebrow", "p", "eyebrow")}<h1>${t(slide, "title")} ${t(slide, "highlight", "span", "hl")}</h1>${t(slide, "subtitle", "p", "sub")}</div>
        ${desktop(browser(pic(slide, "brand.screenshotDesktop", desktopShot)), "cover-mac a d2")}
        <small class="copy">© copyright · www.f2bmedia.com</small></div></section>`;
      case "goal": return `<section class="slide goal" id="s-${attr(slide.id)}"><div class="in">
        <div class="goal-panel a"><span class="goal-ico">${icon("target")}</span>${t(slide, "heading", "h2")}${t(slide, "body", "p")}</div>
        ${phone(`<div class="lock"><small>${new Date().toLocaleDateString("en-IE", { weekday: "long", day: "numeric", month: "long" })}</small><strong>9:41</strong>${[0, 1, 2, 3].map((i) => `<div class="notif" style="--d:${i}"><i>${icon("check")}</i><span><b>${esc(d.notification || "New enquiry")}</b><small>${esc(d.notificationText || "You have received a new enquiry.")}</small></span><em>${["now", "3m ago", "9m ago", "14m ago"][i]}</em></div>`).join("")}</div>`, "goal-phone a d2")}${n}</div></section>`;
      case "audience": return `<section class="slide audience" id="s-${attr(slide.id)}"><div class="in">${t(slide, "heading", "h2", "title a")}
        <div class="aud">${(d.items || []).map((_: string, i: number) => `<div class="aud-item a" style="--d:${i}"><span class="aud-ico">${icon(["target", "chat", "star", "pin", "gear", "chart"][i % 6])}</span>${t(slide, `items.${i}`, "b")}</div>`).join("")}</div>${swoosh("br")}${n}</div></section>`;
      case "findings": return `<section class="slide findings" id="s-${attr(slide.id)}"><div class="in">${t(slide, "heading", "h2", "title a")}${t(slide, "intro", "p", "lead a")}
        <div class="find">${(d.items || []).map((_: unknown, i: number) => `<div class="find-card a" style="--d:${i}"><span class="find-n">${String(i + 1).padStart(2, "0")}</span>${t(slide, `items.${i}.title`, "b")}${t(slide, `items.${i}.detail`, "p")}</div>`).join("")}</div>${swoosh("tl")}${n}</div></section>`;
      case "service": {
        const visual = serviceVisual(String(d.serviceKey || ""));
        const chapter = d.upsell ? String(d.eyebrow || "Also available") : STORY_CHAPTER[String(d.serviceKey || "")];
        return `<section class="slide service v-${visual}" id="s-${attr(slide.id)}"><div class="in">${chapter ? `<p class="chapter a">${esc(chapter)}</p>` : ""}${t(slide, "heading", "h2", "title a")}
        <div class="svc"><div class="svc-panel a">${card(slide, visualIcon[visual] || "spark", "cardTitle", "cardBody")}<ul class="ticks">${(d.bullets || []).map((_: string, i: number) => `<li class="a" style="--d:${i + 2}">${icon("check")}${t(slide, `bullets.${i}`)}</li>`).join("")}</ul>${d.upsell && d.price !== undefined ? `<div class="upsell-price">${t(slide, "price")}</div>` : ""}</div><div class="svc-visual">${serviceGraphic(slide)}</div></div>${n}</div></section>`;
      }
      case "examples": return `<section class="slide examples" id="s-${attr(slide.id)}"><div class="in">${t(slide, "heading", "h2", "title a")}
        <div class="ex"><div class="ex-panel a">${card(slide, "search", "cardTitle", "cardBody")}</div>
        <div class="ex-grid">${[0, 1, 2].map((i) => `<div class="ex-item a" style="--d:${i + 1}">${(() => { const raw = String((d.labels || [])[i] || ""); const label = raw && !/^(google ads|seo|geo|aeo|meta ads|retargeting|email|website|landing pages?|social media|crm|google business profile)$/i.test(raw.trim()) ? raw : tc(services[i] || services[0] || name); return `${desktop(browser(pageSlot(slide, i, `${label}${area ? ` in ${area}` : ""}`)))}<span class="pill">${esc(label)}</span>`; })()}</div>`).join("")}</div></div>${n}</div></section>`;
      case "cycle": {
        const stages = (d.stages || []).slice(0, 6);
        const count = Math.max(stages.length, 1), r = 150, c = 2 * Math.PI * r, gap = 14, seg = c / count - gap;
        const blues = [accent, "#2f7bff", "#0a3fd6", "#3d8bff", "#1650e8", "#0b2fa8"];
        const ico = ["search", "target", "cursor", "repeat", "check", "star"];
        return `<section class="slide cycle" id="s-${attr(slide.id)}"><div class="in">${t(slide, "heading", "h2", "title a")}
        <div class="ring a d1"><svg viewBox="-220 -220 440 440">${stages.map((_: unknown, i: number) => `<circle r="${r}" fill="none" stroke="${blues[i % blues.length]}" stroke-width="54" stroke-dasharray="${seg} ${c - seg}" stroke-dashoffset="${-i * (c / count)}" transform="rotate(-90)" class="seg" style="--d:${i}"/>`).join("")}</svg>
        ${stages.map((_: unknown, i: number) => { const a = (i / count) * 2 * Math.PI - Math.PI / 2 + (Math.PI / count); const x = 50 + Math.cos(a) * 23.3, y = 50 + Math.sin(a) * 23.3; const lx = 50 + Math.cos(a) * 40, ly = 50 + Math.sin(a) * 40; const off = Boolean(stages[i] && stages[i].off); return `<span class="node${off ? " off" : ""}" style="left:${x}%;top:${y}%;--d:${i}">${icon((stages[i] && stages[i].icon) || ico[i % ico.length])}${off ? `<i class="node-x"></i>` : ""}</span><div class="lab ${off ? "off " : ""}${Math.cos(a) < -0.2 ? "l" : Math.cos(a) > 0.2 ? "r" : "c"}" style="left:${lx}%;top:${ly}%">${t(slide, `stages.${i}.title`, "b")}${t(slide, `stages.${i}.text`, "small")}</div>`; }).join("")}
        </div>${n}</div></section>`;
      }
      case "pipeline": return `<section class="slide dashboard pipeline" id="s-${attr(slide.id)}"><div class="in">${t(slide, "heading", "h2", "title a")}
        <div class="svc${model === "appointments" ? " flip" : ""}"><div class="svc-panel a">${card(slide, "chart", "cardTitle", "cardBody")}<ul class="ticks">${(d.bullets || []).map((_: string, i: number) => `<li class="a" style="--d:${i + 2}">${icon("check")}${t(slide, `bullets.${i}`)}</li>`).join("")}</ul></div><div class="svc-visual">${pipelineGraphic()}</div></div>${n}</div></section>`;
      case "marketing": return `<section class="slide dashboard marketing" id="s-${attr(slide.id)}"><div class="in">${t(slide, "heading", "h2", "title a")}
        <div class="svc"><div class="svc-panel a">${card(slide, "target", "cardTitle", "cardBody")}<ul class="ticks">${(d.bullets || []).map((_: string, i: number) => `<li class="a" style="--d:${i + 2}">${icon("check")}${t(slide, `bullets.${i}`)}</li>`).join("")}</ul></div><div class="svc-visual">${marketingGraphic()}</div></div>${n}</div></section>`;
      case "books": {
        const cur = deckCurrency === "GBP" ? "£" : deckCurrency === "USD" ? "$" : "€";
        const lines = (services.length ? services : ["Our services"]).slice(0, 2).map((sv, i) => [tc(sv), [180, 90][i]] as [string, number]);
        const total = lines.reduce((sum, [, v]) => sum + v, 0);
        const invoice = `<div class="inv"><div class="inv-head"><div class="inv-logo">${logoMark()}</div><span><b>Invoice</b><small>INV-0042 · Due in 7 days</small></span></div>
          <div class="inv-to"><small>Billed to</small><b>Sarah Murphy</b></div>
          <div class="inv-lines">${lines.map(([nm, v]) => `<div><span>${esc(nm)}</span><b>${cur}${v}.00</b></div>`).join("")}<div class="inv-tot"><span>Total</span><b>${cur}${total}.00</b></div></div>
          <span class="inv-pay apple">Pay with Apple Pay</span><span class="inv-pay">Pay by bank or card</span><small class="inv-from">${esc(name)} · ${esc(domain)}</small></div>`;
        const ie = deckCurrency !== "GBP";
        const pay: Array<[string, string]> = [["Hours worked", "38.5 hrs"], [model === "appointments" ? "Commission (70%)" : "Basic pay", `${cur}2,912.00`], [ie ? "PAYE" : "Income tax", `−${cur}318.40`], [ie ? "USC" : "National Insurance", `−${cur}96.10`], ...(ie ? [["PRSI", `−${cur}116.48`] as [string, string]] : [])];
        const payslip = `<div class="inv pay"><div class="inv-head"><div class="inv-logo">${logoMark()}</div><span><b>Payslip</b><small>Nov 2026 · Week 47</small></span></div>
          <div class="inv-to"><small>Employee</small><b>Elena Rossi</b><small>${ie ? "PPS" : "NI"} •••• 4821</small></div>
          <div class="inv-lines">${pay.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("")}<div class="inv-tot"><span>Net pay</span><b>${cur}${ie ? "2,381.02" : "2,497.50"}</b></div></div>
          <span class="inv-pay apple">Sent to Elena · PDF</span><small class="inv-from">${esc(name)} · made in one click from the hours tracked</small></div>`;
        const items: Array<[string, string]> = [[phone(invoice, "trio-phone"), "Invoices with your logo"], [phone(osFrame("Bookkeeping", "", "m", "Books", { open: ".client-tax-overview", find: "Taxable profit" }), "trio-phone"), "Income, expenses & tax estimate"], [phone(payslip, "trio-phone"), "Payslips for your team"]];
        return `<section class="slide dashboard books trio-slide" id="s-${attr(slide.id)}"><div class="in">${t(slide, "heading", "h2", "title a")}${t(slide, "cardBody", "p", "lead trio-lead a")}
        <div class="trio">${items.map(([ph, cap], i) => `<div class="trio-item a" style="--d:${i + 1}">${ph}<span class="pill">${esc(cap)}</span></div>`).join("")}</div>${n}</div></section>`;
      }
      case "dashboard": return `<section class="slide dashboard" id="s-${attr(slide.id)}"><div class="in">${t(slide, "heading", "h2", "title a")}
        <div class="svc"><div class="svc-panel a">${card(slide, "gear", "cardTitle", "cardBody")}<ul class="ticks">${(d.bullets || []).map((_: string, i: number) => `<li class="a" style="--d:${i + 2}">${icon("check")}${t(slide, `bullets.${i}`)}</li>`).join("")}</ul></div><div class="svc-visual">${crmGraphic()}</div></div>${n}</div></section>`;
      case "implementation": return `<section class="slide implementation" id="s-${attr(slide.id)}"><div class="in">${swoosh("tl")}${t(slide, "heading", "h2", "title up a")}
        <div class="phases">${(d.phases || []).map((_: unknown, i: number) => `<div class="phase a" style="--d:${i}"><span class="phase-n">${i + 1}</span><div>${t(slide, `phases.${i}.title`, "b")}${t(slide, `phases.${i}.text`, "p")}</div></div>`).join("")}</div>${swoosh("br")}${n}</div></section>`;
      case "timeline": return `<section class="slide timeline" id="s-${attr(slide.id)}"><div class="in">${swoosh("tl")}<div class="tl-head a"><h2 class="title up">${t(slide, "heading")}</h2><span class="tl-clock">${icon("clock")}</span></div>
        <div class="tl">${(d.steps || []).map((_: unknown, i: number) => `<div class="tl-step ${i % 2 ? "down" : "up"}" style="--d:${i}"><div class="tl-cap a" style="--d:${i + 1}">${t(slide, `steps.${i}.caption`, "p")}</div><i class="tl-dot"></i><div class="chev a" style="--d:${i}">${t(slide, `steps.${i}.month`, "b")}</div></div>`).join("")}</div>${swoosh("br")}${n}</div></section>`;
      case "expect": return `<section class="slide expect" id="s-${attr(slide.id)}"><div class="in">${swoosh("tl")}${t(slide, "heading", "h2", "title center a")}
        <div class="exp">${(d.paragraphs || []).map((_: string, i: number) => `${t(slide, `paragraphs.${i}`, "p", "a")}`).join("")}</div>${swoosh("br")}${n}</div></section>`;
      case "aiteam": {
        const cols = (d.columns || []).slice(0, 5);
        /** Each helper keeps its own screen, whichever helpers are on the slide. */
        const shotFor = (col: any, i: number) => { const title = String(col?.title || ""); return /Telegram/i.test(title) ? 0 : /CRM/i.test(title) ? 1 : /Conversation/i.test(title) ? 2 : /Receptionist|call/i.test(title) ? 3 : /Review/i.test(title) ? 4 : i; };
        const svcName = (services[0] || "your service").toLowerCase();
        const shots = [
          `<div class="ait-screen tg"><div class="tg-top"><i>${icon("spark")}</i><span><b>F2B Briefing Bot</b><small>bot</small></span></div><div class="tg-body"><p class="in"><b>Good morning ☀️</b><br>Yesterday for ${esc(name)}:<br>• 6 new enquiries<br>• ${model === "appointments" ? "3 appointments booked" : "2 jobs won · 3 site visits booked"}<br>• €84 ad spend<br><br>Today: call back Sarah about ${esc(svcName)}.</p><p class="out">How did Google Ads do this week?</p><p class="in">32 enquiries this week, up 18% on last week 📈</p></div></div>`,
          `<div class="ait-screen crmai"><div class="crmai-top">${botMark()}<span>AI Assistant</span></div><div class="crmai-body"><p class="out">Who needs a call back today?</p><p class="in"><i>${icon("spark")}</i><span>3 leads are waiting:<br><b>Sarah M.</b> · ${esc(tc(services[0] || "Enquiry"))}<br><b>Tom K.</b> · ${esc(tc(services[1] || services[0] || "Quote"))}<br><b>Aoife R.</b> · ${esc(tc(services[2] || services[0] || "Booking"))}<br><u>Draft follow-up texts?</u></span></p></div><div class="crmai-input">Ask your AI anything…</div></div>`,
          `<div class="ait-screen learn"><div class="learn-past"><span>"How much is a callout?"</span><span>"Do you cover ${esc(area || "my area")}?"</span><span>"Can you come Saturday?"</span></div><div class="learn-brain"><i>${icon("spark")}</i><small>Learns from your past conversations</small></div><div class="learn-reply"><span class="ad-av">${logoMark()}</span><p>Yes, we cover ${esc(area || "your area")}! I can book you in for tomorrow morning — shall I?</p></div></div>`,
        ];
        shots.push(`<div class="ait-screen aicall"><div class="callui"><small>Missed call · AI receptionist answered</small><span class="call-av call-bot">${botMark()}</span><b>${esc(name)}</b><em>On a call · 01:24</em><div class="wave">${[30, 60, 90, 50, 80, 40, 70, 95, 55, 35, 65, 45].map((h) => `<i style="height:${h}%"></i>`).join("")}</div><p>"${model === "appointments" ? "Thursday at 10 works — I'll book that appointment in for you now." : "I can get someone out to look at it Thursday at 10 — shall I book that site visit?"}"</p></div></div>`);
        shots.push(`<div class="ait-screen airev"><div class="rv-chat"><p class="out">${esc(model === "appointments" ? "Thanks for coming in! How did we do?" : "Thanks for choosing us! How did we do?")}</p><p class="in"><span class="rv-stars">${[0, 1, 2, 3, 4].map(() => `<i class="on">${icon("star")}</i>`).join("")}</span></p><p class="out">Brilliant! Would you leave us a Google review? <u>Leave a review</u></p></div><div class="airev-bad">${icon("mail")}<span>2 stars? A private email goes to you instead.</span></div><div class="airev-reply"><b>New Google review ★★★★★</b><span>“Brilliant work, so friendly!”</span><i>${icon("spark")} AI reply: Thanks a million — see you next time!</i></div></div>`);
        return `<section class="slide aiteam" id="s-${attr(slide.id)}"><div class="in">${t(slide, "heading", "h2", "title a")}${t(slide, "intro", "p", "lead a")}
        <div class="ait${cols.length >= 5 ? " five" : ""}" style="--cols:${cols.length}">${cols.map((_: unknown, i: number) => `<div class="ait-col a" style="--d:${i + 1}">${shots[shotFor(cols[i], i)] || ""}${t(slide, `columns.${i}.title`, "b", "ait-t")}${t(slide, `columns.${i}.body`, "p", "ait-p")}<ul class="ticks dark">${((cols[i] || {}).bullets || []).map((__: string, k: number) => `<li>${icon("check")}${t(slide, `columns.${i}.bullets.${k}`)}</li>`).join("")}</ul></div>`).join("")}</div>${n}</div></section>`;
      }
      case "offers": {
        const rating = String(brand.description || "").match(/(\d(?:\.\d)?)\s*★?\s*(?:stars?\s*)?from\s*([\d,]+\+?)\s*(?:Google\s*)?reviews/i);
        const field = (i: number, key: string, fallback: string, tag: string, cls: string) => { const v = d.offers?.[i]?.[key]; if (typeof v === "string" && v.trim()) return t(slide, `offers.${i}.${key}`, tag, cls); return edit ? `<${tag} class="${cls}" data-e="${attr(slide.id)}|offers.${i}.${key}" contenteditable="plaintext-only">${esc(fallback)}</${tag}>` : `<${tag} class="${cls}">${esc(fallback)}</${tag}>`; };
        const ratingText = rating ? `${rating[1]} · ${rating[2]} Google reviews` : "";
        const ad = (i: number) => `<div class="of-ad"><div class="of-top"><i class="of-av">${logoMark()}</i><span>${field(i, "page", name, "b", "of-name")}<small>Sponsored</small></span></div><div class="of-creative">${photo(slide, `images.${i}`, photoAt(i), "of-img")}<div class="of-shade"></div>${t(slide, `offers.${i}.tag`, "span", "of-tag")}${t(slide, `offers.${i}.headline`, "b", "of-head")}${t(slide, `offers.${i}.sub`, "small", "of-sub")}${ratingText || d.offers?.[i]?.rating ? `<span class="of-rate">${[0, 1, 2, 3, 4].map(() => icon("star")).join("")}${field(i, "rating", ratingText, "em", "of-rt")}</span>` : ""}</div><div class="of-cta">${field(i, "url", domain, "span", "of-url")}${field(i, "cta", "Get offer", "i", "of-btn")}</div></div>`;
        return `<section class="slide offers" id="s-${attr(slide.id)}"><div class="in">${t(slide, "heading", "h2", "title a")}
          <div class="of3 a d2"><div class="of-step"><b><i>1</i>${ed(slide, "flow.0", "They see your offer")}</b><div class="of-phone">${igBadge}${phone(ad(0), "sm")}</div></div><span class="arrow">→</span>
            <div class="of-step"><b><i>2</i>${ed(slide, "flow.1", "They claim it in 2 taps")}</b><div class="of-phone">${fbBadge}${phone(`<div class="lf"><div class="lf-top"><i class="of-av">${logoMark()}</i><b>${esc(name)}</b></div><div class="lf-card">${ed(slide, "form.h", `Claim: ${String(d.offers?.[0]?.headline || "your offer")}`, "h6")}${ed(slide, "form.p", "Pop in your details and we'll be in touch to book you in.", "p")}${([["form.f0", "Full name", "Sarah Murphy"], ["form.f1", "Phone number", "087 123 4567"], ["form.f2", "Email", "sarah@email.com"]] as Array<[string, string, string]>).map(([path, label, val]) => `<span class="lf-f">${label}${ed(slide, path, val, "em")}</span>`).join("")}${ed(slide, "form.btn", "Claim offer", "span", "lf-btn")}</div><small>Details go straight into your CRM</small></div>`, "sm")}</div></div><span class="arrow">→</span>
            <div class="of-step"><b><i>3</i>${ed(slide, "flow.2", "Instant WhatsApp reply")}</b><div class="of-phone">${phone(`<div class="chatui"><div class="chat-top"><i class="ad-av">${logoMark()}</i>${esc(name)}</div>${ed(slide, "wa.0", `Hi Sarah! 👋 Thanks for claiming ${String(d.offers?.[0]?.headline || "our offer").toLowerCase()}. When suits you to come in?`, "p", "out")}${ed(slide, "wa.1", "Saturday if possible?", "p", "in")}${ed(slide, "wa.2", model === "appointments" ? "Perfect, I can do Saturday at 11am or 2pm. Which works best? 😊" : "Perfect, I can call out Saturday at 10am or 1pm. Which suits?", "p", "out")}</div>`, "sm")}</div></div></div>
          <div class="of-foot a d3"><span class="of-ltd"><b>Limited</b><b>offer</b></span>${t(slide, "body", "p")}${typeof d.price === "string" && d.price.trim() ? t(slide, "price", "span", "of-price") : `<span class="of-price"${edit ? ` data-e="${attr(slide.id)}|price" contenteditable="plaintext-only"` : ""}>${esc(`From ${deckCurrency === "GBP" ? "£" : deckCurrency === "USD" ? "$" : "€"}197/quarter`)}</span>`}</div>${n}</div></section>`;
      }
      case "adcampaign": {
        const kws: Array<Record<string, string>> = Array.isArray(d.keywords) ? d.keywords : [];
        const terms: Array<Record<string, string>> = Array.isArray(d.terms) ? d.terms : [];
        const negs: string[] = Array.isArray(d.negatives) ? d.negatives : [];
        const bids: Array<Record<string, string>> = Array.isArray(d.bids) ? d.bids : [];
        return `<section class="slide adcampaign" id="s-${attr(slide.id)}"><div class="in"><div class="ac-head a">${t(slide, "eyebrow", "p", "eyebrow")}${t(slide, "heading", "h2", "title")}
          <div class="ac-meta"><span>${icon("search")}Google Search</span><span>${icon("target")}${t(slide, "goal")}</span><span>${icon("chart")}Budget ${t(slide, "budget")}</span><span class="ac-live"><i></i>Live</span></div></div>
          <div class="ac-body a d2"><div class="ac-ad"><small class="gad-sp">Sponsored</small><div class="ac-ad-top"><i class="of-av">${logoMark()}</i><span><b>${esc(name)}</b>${ed(slide, "ad.url", `https://${domain}`, "small")}</span></div>
            <div class="ac-ad-main"><div>${ed(slide, "ad.headline", `${name} | ${tc(services[0] || "Local experts")}`, "b", "ac-ad-h")}${ed(slide, "ad.desc", String(brand.description || "").slice(0, 150), "p", "ac-ad-d")}</div>${photo(slide, "images.0", photoAt(slide.data.campaignKey ? Number(String(slide.data.campaignKey).replace(/\D/g, "")) || 0 : 0), "ac-ad-img")}</div>
            ${ed(slide, "ad.callouts", "Walk-ins welcome · Book online · Friendly team", "p", "ac-ad-call")}
            <div class="ac-ad-links">${[0, 1, 2, 3].map((i) => `<span>${ed(slide, `ad.sitelinks.${i}.t`, ["Book now", "Our work", "Prices", "Reviews"][i], "b")}${ed(slide, `ad.sitelinks.${i}.d`, ["Pick a time that suits you", "See our latest work", "Clear, upfront pricing", "What clients say"][i], "small")}</span>`).join("")}</div>
            <div class="ac-ad-loc">${icon("pin")}<span>${esc(area || domain)}</span><b>Open today</b>${icon("phone")}<span>Call</span></div></div>
          <div class="ac-grid">
            <div class="sd-card ac-card"><div class="sd-h">${icon("search")}<b>Keywords we watch</b><em>avg. position</em></div>${kws.map((_, i) => `<div class="ac-row">${t(slide, `keywords.${i}.k`, "span", "ac-k")}${t(slide, `keywords.${i}.pos`, "b")}<i class="ac-tr ${kws[i]?.trend === "▲" ? "up" : kws[i]?.trend === "▼" ? "down" : ""}">${esc(kws[i]?.trend || "■")}</i></div>`).join("")}</div>
            <div class="sd-card ac-card"><div class="sd-h">${icon("eye")}<b>Search terms we act on</b><em>this week</em></div>${terms.map((_, i) => `<div class="ac-row">${t(slide, `terms.${i}.term`, "span", "ac-k")}<small>${t(slide, `terms.${i}.clicks`)} clicks</small>${/negative/i.test(String(terms[i]?.action || "")) ? t(slide, `terms.${i}.action`, "em", "ac-badge neg") : t(slide, `terms.${i}.action`, "em", "ac-badge pos")}</div>`).join("")}</div>
            <div class="sd-card ac-card"><div class="sd-h">${icon("x")}<b>Negative keywords added</b><em>no wasted clicks</em></div><div class="ac-chips">${negs.map((_, i) => t(slide, `negatives.${i}`, "span", "ac-chip")).join("")}</div></div>
            <div class="sd-card ac-card"><div class="sd-h">${icon("gear")}<b>Bid adjustments</b><em>spend where it books</em></div>${bids.map((_, i) => `<div class="ac-row">${t(slide, `bids.${i}.label`, "span", "ac-k")}${t(slide, `bids.${i}.value`, "b", /−|-/.test(String(bids[i]?.value || "")) ? "ac-down" : "ac-up")}</div>`).join("")}</div>
          </div></div>${t(slide, "weekly", "p", "ac-weekly a d3")}${n}</div></section>`;
      }
      case "investment": {
        // Big packages (full service) switch to a two-column layout without the phone so nothing runs off the slide.
        const lines = ["setupItems", "monthlyItems", "mediaItems", "aiItems", "addonItems"].reduce((sum, key) => sum + (Array.isArray(d[key]) ? d[key].length : 0), 0);
        const dense = lines > 15;
        return `<section class="slide investment${dense ? " dense" : ""}" id="s-${attr(slide.id)}"><div class="in">
        <div class="inv-phone a">${phone(pic(slide, "brand.screenshotMobile", mobileShot), "solo")}</div>
        <div class="inv a d1">${t(slide, "heading", "h2", "title up")}<div class="inv-bar">${t(slide, "packageName")}</div>
          <div class="inv-body"><div class="inv-block">${totalHead(slide, "setupLabel", "setupItems")}${invList(slide, "setupItems")}</div>
          <div class="inv-block">${totalHead(slide, "monthlyLabel", "monthlyItems")}${invList(slide, "monthlyItems")}</div>
          ${d.mediaLabel ? `<div class="inv-block">${t(slide, "mediaLabel", "b")}${invList(slide, "mediaItems")}</div>` : ""}
          ${d.aiLabel ? `<div class="inv-block inv-ai">${t(slide, "aiLabel", "b")}${invList(slide, "aiItems")}</div>` : ""}
          ${d.addonsLabel ? `<div class="inv-block">${t(slide, "addonsLabel", "b")}${invList(slide, "addonItems")}</div>` : ""}
          <div class="inv-block terms"><b>Terms</b>${t(slide, "terms", "p")}</div>${t(slide, "note", "p", "inv-note")}</div>
          ${agencyLogo ? `<img class="agency sm" src="${attr(agencyLogo)}" alt="F2B Media">` : ""}</div>${n}</div></section>`;
      }
      case "addons": return `<section class="slide addons" id="s-${attr(slide.id)}"><div class="in"><div class="add-head a">${t(slide, "eyebrow", "p", "muted")}${t(slide, "heading", "h2", "title")}</div>
        <div class="add${(d.items || []).length > 6 ? " many" : ""}"><span class="bigplus a d1">${icon("plus")}</span><div class="add-list">${(d.items || []).map((_: unknown, i: number) => `<div class="add-item a" style="--d:${i + 1}"><span class="add-ico">${icon(visualIcon[serviceVisual(String(d.items[i]?.serviceKey || ""))] || "spark")}</span><div>${t(slide, `items.${i}.title`, "b")}${t(slide, `items.${i}.text`, "p")}</div>${t(slide, `items.${i}.price`, "em")}</div>`).join("")}</div></div>${n}</div></section>`;
      case "closing": return `<section class="slide closing" id="s-${attr(slide.id)}"><div class="in">${swoosh("tl")}<div class="close a">${logo ? `<img class="client-logo" src="${attr(logo)}" alt="">` : ""}${t(slide, "heading", "h2")}${t(slide, "body", "p")}${opts.approveUrl ? `<a class="cta" href="${attr(opts.approveUrl)}">${esc(d.cta || "Approve proposal")}</a>` : t(slide, "cta", "span", "cta")}${t(slide, "contact", "small")}</div>${agencyLogo ? `<img class="agency" src="${attr(agencyLogo)}" alt="F2B Media">` : ""}${swoosh("br")}</div></section>`;
      default: return "";
    }
  };

  const brandColour = (brand.colours || []).find((c) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)); const max = Math.max(r, g, b), min = Math.min(r, g, b); return max - min > 40 && max < 245 && !/^#25d366$/i.test(c); }) || (brand.colours || []).find((c) => /^#[0-9a-f]{6}$/i.test(c)) || accent; // all-neutral brands (e.g. black) keep their own colour, never our blue
  const brandInk = (() => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(brandColour.slice(i, i + 2), 16) / 255); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.62 ? "#111" : "#fff"; })();
  const visible = deck.slides.filter((slide) => !slide.hidden || edit);
  const body = visible.map((slide, index) => slideHtml(slide, index).replace('<section class="slide', `<section${slide.hidden ? ' data-hidden="1"' : ""} class="slide`)).join("\n");
  const css = CSS.replace(/(-?)(\d+(?:\.\d+)?)u\b/g, "calc($1$2*var(--u))").replace(/var\(--accent\)/g, accent);
  const script = `(function(){function fitOs(){document.querySelectorAll(".osf").forEach(function(f){var w=f.classList.contains("osf-m")?390:1440,p=f.parentElement;if(!p||!p.clientWidth)return;var k=p.clientWidth/w;f.style.transform="scale("+k+")";f.style.height=Math.round((p.clientHeight-f.offsetTop)/k)+"px"})}fitOs();addEventListener("resize",fitOs);addEventListener("load",fitOs);addEventListener("beforeprint",fitOs);var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){e.target.classList.add("on");e.target.querySelectorAll(".count").forEach(function(c){var to=+c.dataset.to||0,s=performance.now();(function f(n){var p=Math.min(1,(n-s)/1200);c.textContent=Math.round(to*(1-Math.pow(1-p,3)));if(p<1)requestAnimationFrame(f)})(s)});io.unobserve(e.target)}})},{threshold:.25});document.querySelectorAll(".slide").forEach(function(s){io.observe(s)});
window.addEventListener("beforeprint",function(){document.querySelectorAll(".slide").forEach(function(s){s.classList.add("on")})});
${opts.focusSlide ? `var f=document.getElementById(${JSON.stringify(`s-${opts.focusSlide}`)});if(f){scrollTo(0,f.getBoundingClientRect().top+scrollY);f.classList.add("on")}` : ""}
${edit ? `(function(){var q=[],busy=false;function next(){if(busy)return;q.sort(function(a,b){return Math.abs(a.getBoundingClientRect().top)-Math.abs(b.getBoundingClientRect().top)});var f=q.shift();if(!f)return;busy=true;var done=function(){busy=false;setTimeout(next,250)};f.addEventListener("load",done,{once:true});setTimeout(function(){if(busy&&!f.__ok){done()}},8000);f.addEventListener("load",function(){f.__ok=1},{once:true});f.src=f.dataset.src;f.removeAttribute("data-src")}var lo=new IntersectionObserver(function(es){es.forEach(function(e){if(!e.isIntersecting)return;lo.unobserve(e.target);e.target.querySelectorAll("iframe[data-src]").forEach(function(f){q.push(f)});next()})},{rootMargin:"600px 0px"});document.querySelectorAll(".slide").forEach(function(s){if(s.querySelector("iframe[data-src]"))lo.observe(s)})})();
` : ""}${edit ? `document.addEventListener("input",function(e){var el=e.target.closest("[data-e]");if(!el)return;var p=el.dataset.e.split("|");parent.postMessage({type:"f2b-proposal-edit",slide:p[0],path:p[1],value:el.innerText},"*")});
var lastRange=null;document.addEventListener("selectionchange",function(){var s=getSelection();if(s&&s.rangeCount&&!s.isCollapsed&&s.anchorNode&&s.anchorNode.parentElement&&s.anchorNode.parentElement.closest("[data-e]"))lastRange=s.getRangeAt(0).cloneRange()});
function fmtEl(el){var h=el.innerText.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");var mk=function(m){return '<span class="sk">'+m+'</span>'};h=h.replace(/~~([^~]+)~~/g,function(_,x){return mk("~~")+'<s class="was">'+x+'</s>'+mk("~~")}).replace(/\\*\\*([^*]+)\\*\\*/g,function(_,x){return mk("**")+'<strong>'+x+'</strong>'+mk("**")}).replace(/(^|[^*])\\*([^*\\n]+)\\*(?!\\*)/g,function(_,a,x){return a+mk("*")+'<em>'+x+'</em>'+mk("*")});el.innerHTML=h}
function wrapSel(m,range){var n=range&&range.startContainer;var el=n&&(n.nodeType===1?n:n.parentElement).closest("[data-e]");if(!el||range.collapsed){parent.postMessage({type:"f2b-proposal-strike-none"},"*");return}el.focus();var s=getSelection();s.removeAllRanges();s.addRange(range);var t=s.toString();var L=m.length;var out=t.slice(0,L)===m&&t.slice(-L)===m&&t.length>2*L?t.slice(L,-L):m+t+m;document.execCommand("insertText",false,out);fmtEl(el);var p=el.dataset.e.split("|");parent.postMessage({type:"f2b-proposal-edit",slide:p[0],path:p[1],value:el.innerText},"*")}
window.addEventListener("message",function(e){if(!e.data)return;if(e.data.type==="f2b-proposal-strike"){wrapSel("~~",lastRange);lastRange=null}else if(e.data.type==="f2b-proposal-wrap"&&/^(\\*\\*|\\*|~~)$/.test(e.data.mark)){wrapSel(e.data.mark,lastRange);lastRange=null}});
document.addEventListener("keydown",function(e){if(!(e.ctrlKey||e.metaKey))return;var k=e.key.toLowerCase();if(k!=="b"&&k!=="i")return;var s=getSelection();if(!s.rangeCount||!e.target.closest||!e.target.closest("[data-e]"))return;e.preventDefault();wrapSel(k==="b"?"**":"*",s.getRangeAt(0).cloneRange())});
document.addEventListener("focusout",function(e){var el=e.target.closest&&e.target.closest("[data-e]");if(el&&/[~*]/.test(el.innerText))fmtEl(el)});
function invTotals(blk){var h=blk.querySelector("[data-total]");if(!h)return;var lis=[].slice.call(blk.querySelectorAll("li [data-e]"));var any=false,sum=0,sym="";lis.forEach(function(el){var t=el.innerText.replace(/~~[^~]*~~/g,"");var m=t.match(/[€£$]\\s?\\d[\\d,]*(?:\\.\\d+)?/g);if(m){any=true;var last=m[m.length-1];sym=sym||last[0];sum+=Number(last.replace(/[^\\d.]/g,""))}});if(!any)return;var txt=h.textContent;sym=(txt.match(/[€£$]/)||[sym||"€"])[0];var f=sym+sum.toLocaleString("en-IE",{maximumFractionDigits:2});var parts=txt.split(/(~~[^~]*~~)/);for(var i=parts.length-1;i>=0;i--){if(parts[i].indexOf("~~")!==0&&/[€£$]\\s?\\d/.test(parts[i])){var ms=parts[i].match(/[€£$]\\s?\\d[\\d,]*(?:\\.\\d+)?/g);var lastm=ms[ms.length-1];var at=parts[i].lastIndexOf(lastm);parts[i]=parts[i].slice(0,at)+f+parts[i].slice(at+lastm.length);break}}var next=parts.join("");if(next!==txt){h.textContent=next;if(typeof fmtEl==="function")fmtEl(h);var p=h.dataset.e.split("|");parent.postMessage({type:"f2b-proposal-edit",slide:p[0],path:p[1],value:h.textContent},"*")}}
document.addEventListener("input",function(e){var blk=e.target.closest&&e.target.closest(".inv-block");if(blk&&e.target.closest("li"))invTotals(blk)});
document.addEventListener("click",function(e){var a=e.target.closest&&e.target.closest("[data-add]");if(a){e.preventDefault();var q=a.dataset.add.split("|");parent.postMessage({type:"f2b-proposal-add",slide:q[0],key:q[1]},"*");return}var b=e.target.closest&&e.target.closest("[data-mv] button");if(!b)return;e.preventDefault();var p=b.parentElement.dataset.mv.split("|");parent.postMessage({type:"f2b-proposal-move",slide:p[0],key:p[1],index:+p[2],dir:+b.dataset.d},"*")});
document.querySelectorAll("[data-img]").forEach(function(el){if(el.tagName==="IMG")return;var t=document.createElement("span");t.className="img-tools";t.innerHTML='<b data-act="replace">Replace</b><b data-act="delete" title="Remove image">×</b><em>Drop image here</em>';el.appendChild(t)});
function slotOf(e){return e.target.closest&&e.target.closest("[data-img]")}
document.addEventListener("dragover",function(e){var s=slotOf(e);if(s){e.preventDefault();s.classList.add("drop")}});
document.addEventListener("dragleave",function(e){var s=slotOf(e);if(s)s.classList.remove("drop")});
document.addEventListener("drop",function(e){var s=slotOf(e);if(!s)return;e.preventDefault();s.classList.remove("drop");var f=e.dataTransfer&&e.dataTransfer.files&&e.dataTransfer.files[0];var p=s.dataset.img.split("|");if(f&&/^image[/]/.test(f.type)){s.classList.add("busy");parent.postMessage({type:"f2b-proposal-drop",slide:p[0],key:p[1],file:f},"*")}else{var u=e.dataTransfer.getData("text/uri-list")||e.dataTransfer.getData("text/plain");if(/^https:[/][/]/.test(u))parent.postMessage({type:"f2b-proposal-set-image",slide:p[0],key:p[1],src:u.trim()},"*")}});
document.addEventListener("click",function(e){var act=e.target.closest("[data-act]");if(act){e.preventDefault();e.stopPropagation();var sl=act.closest("[data-img]").dataset.img.split("|");parent.postMessage({type:act.dataset.act==="delete"?"f2b-proposal-image-delete":"f2b-proposal-image",slide:sl[0],key:sl[1]},"*");return}var im=e.target.closest("[data-img]");if(im){e.preventDefault();var p=im.dataset.img.split("|");parent.postMessage({type:"f2b-proposal-image",slide:p[0],key:p[1]},"*");return}var s=e.target.closest(".slide");if(s)parent.postMessage({type:"f2b-proposal-select",slide:s.id.slice(2)},"*")});
document.addEventListener("keydown",function(e){if(e.key==="Enter"&&!e.shiftKey&&e.target.closest("[data-e]")&&!/^P$/.test(e.target.tagName)){e.preventDefault();e.target.blur()}});
window.addEventListener("message",function(e){if(e.data&&e.data.type==="f2b-proposal-scroll"){var s=document.getElementById("s-"+e.data.slide);if(s)scrollTo({top:s.getBoundingClientRect().top+scrollY,behavior:"smooth"})}});
var st;window.addEventListener("scroll",function(){clearTimeout(st);st=setTimeout(function(){var best=null,bd=1e9;document.querySelectorAll(".slide").forEach(function(s){var d=Math.abs(s.getBoundingClientRect().top);if(d<bd){bd=d;best=s}});if(best)parent.postMessage({type:"f2b-proposal-visible",slide:best.id.slice(2)},"*")},150)});` : ""}
})();`;
  return `<!doctype html><html lang="en-IE"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>${esc(opts.title || `${brand.businessName} · Proposal · F2B Media`)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<style>${css}</style></head><body class="${edit ? "editing" : ""}" style="--brand:${brandColour};--brand-ink:${brandInk}">${body}
${opts.printButton ? `<button class="print-btn no-print" onclick="print()">Download PDF</button>` : ""}
<script>${script}</script></body></html>`;
}

// Sizes written as "<n>u" are design pixels on a 1600 × 1160 slide; they scale with the slide width.
const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
html{background:#0d0f14}
body{font-family:Poppins,"Segoe UI",system-ui,-apple-system,sans-serif;color:#0b0d12;-webkit-font-smoothing:antialiased;padding:24px 0;display:grid;gap:24px;justify-items:center}
.slide{width:min(1200px,calc(100vw - 32px));aspect-ratio:1600/1160;container-type:inline-size;background:#fff;border-radius:14px;overflow:hidden;position:relative;box-shadow:0 30px 80px rgba(0,0,0,.35)}
.slide[data-hidden]{opacity:.35;outline:3px dashed #f59e0b}
.slide>.in{--u:calc(100cqw/1600);position:absolute;inset:0;padding:80u 90u}
.num{position:absolute;right:46u;bottom:34u;font-size:18u;font-weight:600;color:#9aa3b2;letter-spacing:.08em}
h1,h2,b{font-weight:800}
.title{font-size:56u;line-height:1.08;letter-spacing:-.01em;text-align:center;margin-bottom:44u}
.title.up{text-transform:uppercase;letter-spacing:.01em}
.lead{text-align:center;font-size:24u;color:#4b5563;max-width:1000u;margin:-26u auto 40u}
.muted{color:#6b7280}
.pill{display:inline-block;background:var(--accent);color:#fff;font-weight:700;font-size:24u;padding:6u 22u;border-radius:12u 12u 0 0;box-shadow:0 6u 18u rgba(20,99,255,.35)}
.swoosh{position:absolute;width:90u;height:300u;pointer-events:none}
.swoosh.tl{left:-10u;top:-40u}.swoosh.br{right:-6u;bottom:-60u}
/* devices */
.mac{position:relative;display:flex;flex-direction:column;align-items:center;filter:drop-shadow(0 30u 40u rgba(0,0,0,.25))}
.mac-screen{width:100%;aspect-ratio:16/10;background:#0b0d12;border:14u solid #111318;border-bottom:0;border-radius:18u 18u 0 0;overflow:hidden;position:relative}
.mac-chin{width:100%;height:40u;background:linear-gradient(#e9ebef,#cfd3da);border-radius:0 0 16u 16u}
.mac-neck{width:22%;height:70u;background:linear-gradient(90deg,#c9cdd4,#eef0f3,#c4c8cf);clip-path:polygon(12% 0,88% 0,100% 100%,0 100%)}
.mac-foot{width:34%;height:14u;background:#d7dae0;border-radius:10u 10u 4u 4u}
.phone{position:relative;width:300u;aspect-ratio:9/19;background:#0b0d12;border-radius:52u;padding:12u;box-shadow:0 0 0 3u #2a2e37,0 40u 60u rgba(0,0,0,.35)}
.phone-screen{width:100%;height:100%;border-radius:42u;overflow:hidden;background:#fff;position:relative}
.phone .notch{position:absolute;top:22u;left:50%;transform:translateX(-50%);width:96u;height:28u;background:#0b0d12;border-radius:20u}
.shot,.post-img,.mail-img{width:100%;height:100%;object-fit:cover;object-position:top;display:block}
.ph{display:grid;place-items:center;background:linear-gradient(135deg,#e7ecf5,#f7f9fc);color:#8a94a6;font-size:20u;font-weight:600;text-align:center;padding:20u}
.browser{display:flex;flex-direction:column;height:100%;background:#fff}
.browser-bar{display:flex;align-items:center;gap:8u;padding:10u 14u;background:#f1f3f6;border-bottom:1px solid #e3e6eb;flex:none}
.browser-bar i{width:11u;height:11u;border-radius:50%;background:#d6dae1}.browser-bar i:first-child{background:#ff5f57}.browser-bar i:nth-child(2){background:#febc2e}.browser-bar i:nth-child(3){background:#28c840}
.browser-bar span{margin-left:12u;font-size:13u;color:#6b7280;background:#fff;border-radius:999px;padding:3u 14u;flex:1;max-width:60%;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.5}
.browser-body{flex:1;min-height:0;position:relative;overflow:hidden}
/* white icon card on black panel */
.icard{background:#fff;border-radius:34u;padding:70u 34u 34u;text-align:center;position:relative;box-shadow:0 20u 50u rgba(0,0,0,.25)}
.icard-ico{position:absolute;top:-46u;left:50%;transform:translateX(-50%);width:92u;height:92u;border-radius:50%;background:#fff;display:grid;place-items:center;color:var(--accent);box-shadow:0 8u 24u rgba(0,0,0,.18)}
.icard-ico svg{width:46u;height:46u}
.icard b{display:block;font-size:24u;margin-bottom:12u}.icard p{font-size:18u;line-height:1.55;color:#374151}
/* cover */
.cover>.in{padding:0}
.cover-panel{position:absolute;left:0;top:90u;width:690u;height:900u;background:#2b2d33;border-radius:0 60u 60u 0;padding:110u 80u;color:#fff}
.client-logo{max-height:90u;max-width:260u;object-fit:contain;margin-bottom:40u;display:block}
.eyebrow{color:var(--accent);font-size:40u;font-weight:600;letter-spacing:.02em;text-transform:uppercase;margin-bottom:18u;filter:brightness(1.35)}
.cover h1{font-size:76u;line-height:1.12}
.cover .hl{display:block}
.cover .sub{margin-top:30u;font-size:24u;color:#c7cbd4;font-weight:500}
.cover-mac{position:absolute;left:740u;top:230u;width:800u}
.agency{position:absolute;right:60u;top:46u;height:46u;object-fit:contain}
.agency-t{position:absolute;right:60u;top:46u;color:var(--accent);font-size:28u;letter-spacing:.1em}
.agency.sm{position:static;height:34u;margin-top:18u;float:right}
.copy{position:absolute;left:30u;bottom:16u;font-size:13u;color:#6b7280}
/* goal */
.goal>.in{padding:0}
.goal-panel{position:absolute;left:0;top:0;bottom:0;width:820u;background:#2b2d33;border-radius:0 70u 70u 0;padding:170u 110u;color:#fff}
.goal-ico{display:grid;place-items:center;width:150u;height:150u;border-radius:50%;background:radial-gradient(circle,#fff 30%,#ffe3e3 31%,#ffe3e3 48%,#fff 49%,#fff 60%,#ffd1d1 61%);color:#e53935;margin-bottom:40u}
.goal-ico svg{width:80u;height:80u;stroke-width:2.4}
.goal h2{font-size:64u;font-weight:600;margin-bottom:26u}.goal-panel p{font-size:30u;line-height:1.6;color:#e5e7eb}
.goal-phone{position:absolute;right:230u;top:110u;width:420u}
.lock{height:100%;background:radial-gradient(120% 80% at 30% 10%,#3b82f6,#0b2f8a 60%,#05112e);color:#fff;text-align:center;padding:90u 16u 0}
.lock small{font-size:16u;opacity:.85}.lock strong{display:block;font-size:96u;font-weight:500;line-height:1.1;margin-bottom:24u}
.notif{display:flex;gap:12u;align-items:center;text-align:left;background:rgba(255,255,255,.88);color:#111;border-radius:20u;padding:12u 14u;margin:10u 0;transform:translateY(20u);opacity:0;transition:.6s cubic-bezier(.2,.8,.2,1) calc(var(--d)*.25s + .5s)}
.notif i{flex:none;width:36u;height:36u;border-radius:10u;background:#22c55e;color:#fff;display:grid;place-items:center}.notif i svg{width:22u;height:22u}
.notif span{flex:1;display:flex;flex-direction:column}.notif b{font-size:16u}.notif small{font-size:13u;opacity:.8}.notif em{font-style:normal;font-size:12u;color:#6b7280}
.on .notif{transform:none;opacity:1}
/* audience */
.aud{display:flex;flex-wrap:wrap;justify-content:center;gap:50u 90u;margin-top:70u}
.aud-item{display:flex;flex-direction:column;align-items:center;gap:20u;width:260u;text-align:center}
.aud-ico{width:150u;height:150u;border-radius:50%;background:#fff;box-shadow:0 14u 40u rgba(15,23,42,.14);display:grid;place-items:center;color:var(--accent)}
.aud-ico svg{width:70u;height:70u}.aud-item b{font-size:26u}
/* findings */
.find{display:grid;grid-template-columns:repeat(2,1fr);gap:30u;max-width:1260u;margin:0 auto}
.find-card{background:#2b2d33;color:#fff;border-radius:28u;padding:40u 44u;position:relative;overflow:hidden}
.find-card:after{content:"";position:absolute;right:-60u;top:-60u;width:180u;height:180u;border-radius:50%;background:var(--accent);opacity:.25}
.find-n{font-size:20u;color:var(--accent);font-weight:800;filter:brightness(1.4)}.find-card b{display:block;font-size:32u;margin:6u 0 10u}.find-card p{font-size:21u;line-height:1.55;color:#d1d5db}
/* service + examples + dashboard */
.svc{display:grid;grid-template-columns:420u 1fr;height:860u;gap:0}
.svc-panel{background:#2b2d33;border-radius:0;margin-left:-90u;padding:110u 50u 40u 90u;display:flex;flex-direction:column;gap:34u}
.svc.flip{grid-template-columns:1fr 420u}.svc.flip .svc-panel{order:2;margin-left:0;margin-right:-90u;padding:110u 90u 40u 50u}.svc.flip .svc-visual{padding-left:0;padding-right:40u}
.inv{height:100%;background:#fff;padding:50u 16u 12u;display:flex;flex-direction:column;gap:10u;font-size:12u;color:#111827}
.inv-head{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid var(--brand);padding-bottom:10u}.inv-logo .lg{height:40u;max-width:110u;object-fit:contain;border-radius:4u}.inv-head span{display:flex;flex-direction:column;align-items:flex-end}.inv-head b{font-size:18u}.inv-head small{font-size:10u;color:#6b7280}
.inv-to small{display:block;font-size:10u;color:#6b7280}.inv-to b{font-size:13u}
.inv-lines{display:flex;flex-direction:column;gap:6u;background:#f8fafc;border-radius:10u;padding:10u}.inv-lines>div{display:flex;justify-content:space-between;font-size:12u}.inv-tot{border-top:1px solid #e5e7eb;padding-top:6u;font-size:14u!important}.inv-tot b{font-size:16u}
.inv-pay{display:block;text-align:center;border-radius:10u;padding:10u;font-weight:700;font-size:12.5u;border:1px solid #e5e7eb}.inv-pay.apple{background:#000;color:#fff;border-color:#000}
.inv-from{margin-top:auto;text-align:center;font-size:10u;color:#9ca3af}
.trio-lead{max-width:1100u;margin:18u auto 0;text-align:center;color:#4b5563;font-size:22u;line-height:1.5}
.trio{display:flex;justify-content:center;align-items:flex-end;gap:70u;margin-top:40u}
.trio-item{display:flex;flex-direction:column;align-items:center;gap:22u}
.trio .phone.trio-phone{width:270u;margin:0}
.trio-item:nth-child(2) .phone.trio-phone{width:300u}
.ticks{list-style:none;display:grid;gap:14u}.ticks li{display:flex;gap:12u;align-items:flex-start;color:#e5e7eb;font-size:19u;line-height:1.35}
.ticks svg{flex:none;width:24u;height:24u;color:#fff;background:var(--accent);border-radius:50%;padding:4u}
.svc-visual{position:relative;display:grid;place-items:center;padding-left:40u}
.big{width:100%}
.serp{position:absolute;inset:0;background:radial-gradient(90% 90% at 20% 0%,#2563eb,#0a1f5c 55%,#030a1f);display:flex;flex-direction:column;align-items:center;justify-content:center;overflow:hidden}
.serp-glow{position:absolute;inset:auto -10% -40% -10%;height:70%;background:radial-gradient(closest-side,rgba(96,165,250,.55),transparent);filter:blur(10u)}
.serp-brand{display:flex;align-items:center;gap:12u;color:#fff;font-size:56u;font-weight:700;margin-bottom:26u;letter-spacing:-.02em}.serp-brand span{width:60u;height:60u;border-radius:50%;background:#fff;color:var(--accent);display:grid;place-items:center}.serp-brand svg{width:34u;height:34u}
.serp-box{position:relative;width:86%;background:#fff;border-radius:22u;padding:8u 0 14u;box-shadow:0 20u 50u rgba(0,0,0,.35)}
.serp-q{display:flex;align-items:center;gap:12u;padding:12u 22u;border-bottom:1px solid #eef0f3;font-size:20u}.serp-q svg,.serp-row svg{width:20u;height:20u;color:#9aa3b2;flex:none}
.serp-row{display:flex;align-items:center;gap:12u;padding:9u 22u;font-size:18u;color:#374151;opacity:0;transform:translateX(-14u);transition:.45s ease calc(var(--d)*.12s + .5s)}
.on .serp-row{opacity:1;transform:none}.serp-row:nth-child(3){background:#f3f6fb}
.duo{position:relative;width:100%;display:flex;align-items:center;gap:34u}.duo>.mac{flex:1;min-width:0}.duo .phone.front{position:relative;flex:none;width:200u}
.duo .phone.solo,.inv-phone .phone{width:340u;margin:auto}
.rank{position:absolute;left:-30u;bottom:120u;width:230u;height:170u;background:#fff;border-radius:20u;box-shadow:0 20u 40u rgba(0,0,0,.2);padding:20u 20u 40u;display:flex;align-items:flex-end;gap:10u}
.rank i{flex:1;background:linear-gradient(var(--accent),#7fb0ff);border-radius:6u 6u 2u 2u;transform-origin:bottom;transform:scaleY(0);transition:.7s cubic-bezier(.2,.8,.2,1) calc(var(--d)*.1s + .6s)}
.on .rank i{transform:none}.rank span{position:absolute;left:20u;bottom:12u;font-size:14u;font-weight:600;color:#6b7280}
.mapwrap{position:relative;width:100%;height:640u}
.map{position:absolute;inset:0;border-radius:30u;background:#e8eef6 repeating-linear-gradient(35deg,transparent 0 70u,#fff 70u 82u),#e8eef6;background-blend-mode:normal;overflow:hidden;box-shadow:inset 0 0 0 2u #dbe3ee}
.map:before{content:"";position:absolute;left:-10%;top:48%;width:120%;height:30u;background:#fff;transform:rotate(-12deg)}
.pin{position:absolute;color:#ef4444;transform:translate(-50%,-100%)}.pin svg{width:44u;height:44u;fill:#fff}
.pin.me{color:var(--accent)}.pin.me svg{width:72u;height:72u;fill:#dbe8ff;animation:bob 2.4s ease-in-out infinite}
.listing{position:absolute;left:40u;bottom:40u;width:430u;background:#fff;border-radius:22u;padding:24u 26u;box-shadow:0 20u 50u rgba(0,0,0,.2);display:grid;gap:6u}
.listing img{max-height:46u;max-width:150u;object-fit:contain}.listing b{font-size:26u}.listing small{font-size:15u;color:#6b7280}
.stars{display:flex;align-items:center;gap:2u;color:#f59e0b}.stars svg{width:20u;height:20u}.stars em{font-style:normal;color:#374151;font-weight:700;margin-left:8u;font-size:16u}
.aiq{width:100%;max-width:820u;display:grid;gap:24u}
.aiq-ask{justify-self:end;display:flex;gap:12u;align-items:center;background:var(--accent);color:#fff;padding:20u 28u;border-radius:28u 28u 6u 28u;font-size:22u;font-weight:600}.aiq-ask svg{width:26u;height:26u}
.aiq-ans{background:#fff;border-radius:28u 28u 28u 6u;padding:30u 34u;box-shadow:0 24u 60u rgba(15,23,42,.16);position:relative}
.aiq-ico{position:absolute;left:-26u;top:-26u;width:56u;height:56u;border-radius:50%;background:#0b0d12;color:#fff;display:grid;place-items:center}.aiq-ico svg{width:30u;height:30u}
.aiq-ans p{font-size:22u;line-height:1.6;color:#1f2937}.aiq-ans b{color:var(--accent)}
.aiq-src{display:flex;gap:10u;margin-top:18u}.aiq-src i{height:34u;flex:1;border-radius:10u;background:#f1f4f9}
.feed{display:flex;align-items:center;gap:20u}.phone.sm{width:250u}
.arrow{font-size:46u;font-weight:800;color:#111}
.post{height:100%;display:flex;flex-direction:column;padding-top:50u}
.post-top{display:flex;align-items:center;gap:8u;padding:0 12u 10u;font-size:13u}.post-top i{width:28u;height:28u;border-radius:50%;background:#eef1f6;overflow:hidden;display:grid;place-items:center}.post-top img{width:100%;height:100%;object-fit:contain}
.post .post-img{flex:none;height:56%}.post-act{display:flex;gap:12u;padding:10u 12u;font-style:normal}.post-act i{font-style:normal;font-size:18u}
.post-lines{padding:0 12u;display:grid;gap:8u}.post-lines i{height:9u;border-radius:9u;background:#e5e7eb}.post-lines i:first-child{background:var(--accent);width:60%;opacity:.6}
.mail{height:100%;padding:56u 18u 18u;display:flex;flex-direction:column;gap:12u;text-align:center;align-items:center}
.mail-logo{max-height:40u;max-width:60%;object-fit:contain}.mail h4{font-size:22u;line-height:1.2}.mail .mail-img{height:180u;border-radius:12u}
.mail p{height:9u;width:90%;background:#e5e7eb;border-radius:9u}.mail-btn{background:var(--accent);color:#fff;font-size:14u;font-weight:700;padding:10u 18u;border-radius:999px;margin-top:6u}
.formui{height:100%;padding:70u 18u;display:grid;align-content:start;gap:12u}.formui b{font-size:22u;line-height:1.2;margin-bottom:6u}.formui i{height:40u;border:2u solid #e5e7eb;border-radius:10u}.formui i.tall{height:80u}.formui span{background:var(--accent);color:#fff;font-size:14u;font-weight:700;padding:12u;border-radius:10u;text-align:center}
.chatui{height:100%;background:#efeae2;padding:0 12u;display:flex;flex-direction:column;gap:10u}.chat-top{margin:0 -12u 8u;padding:56u 14u 12u;background:#075e54;color:#fff;font-weight:700;font-size:15u}
.chatui p{max-width:82%;font-size:14u;line-height:1.4;padding:10u 12u;border-radius:12u;background:#fff;opacity:0;transform:translateY(10u);transition:.4s ease}.chatui p.out{align-self:flex-end;background:#d9fdd3}
.on .chatui p{opacity:1;transform:none}.on .chatui p:nth-of-type(2){transition-delay:.8s}.on .chatui p:nth-of-type(3){transition-delay:1.5s}
.dash{display:grid;grid-template-columns:1fr 1fr;gap:30u 30u;width:100%}
.dash-tile{display:flex;flex-direction:column;align-items:center}.dash-tile:first-child{grid-column:1/-1;width:62%;justify-self:center}
.dash-tile .mac{width:100%}.dash-tile .pill{margin-top:-60u;position:relative;z-index:2}
.kpi{position:absolute;inset:0;background:#fff;padding:18u 24u;display:flex;flex-direction:column}.kpi small{font-size:14u;color:#6b7280;font-weight:600}
.kpi strong{font-size:70u;line-height:1.1}.kpi-row{display:flex;gap:20u;font-size:15u;color:#6b7280;margin-top:auto}.kpi-row b{color:#111}
.spark{display:flex;align-items:flex-end;gap:6u;height:70u;margin-top:auto}.spark i{flex:1;background:linear-gradient(var(--accent),#9cc0ff);border-radius:4u}
.pipe{position:absolute;inset:0;background:#fff;display:grid;grid-template-columns:repeat(4,1fr);gap:8u;padding:16u}.pipe div{background:#f4f6fa;border-radius:8u;padding:8u;display:grid;align-content:start;gap:6u}.pipe small{font-size:11u;font-weight:700;color:#6b7280}.pipe i{height:26u;border-radius:6u;background:#fff;box-shadow:0 2u 6u rgba(0,0,0,.08);border-left:4u solid var(--accent)}
.examples .ex{display:grid;grid-template-columns:420u 1fr;height:860u}
.ex-panel{background:#2b2d33;margin-left:-90u;padding:120u 50u 40u 90u}
.ex-grid{display:grid;grid-template-columns:1fr 1fr;gap:0 30u;padding-left:50u;align-content:center}
.ex-item{display:flex;flex-direction:column;align-items:center;width:92%;justify-self:center}.ex-item:first-child{grid-column:1/-1;width:50%}.ex-item .mac{width:100%}.ex-item .pill{margin-top:-58u;position:relative;z-index:2}
/* cycle */
.cycle{background:#eceef1}
.ring{position:relative;width:820u;height:820u;margin:-10u auto 0}
.ring>svg{position:absolute;inset:130u;width:560u;height:560u}
.seg{opacity:0;transition:opacity .5s ease calc(var(--d)*.18s + .2s)}.on .seg{opacity:1}
.node{position:absolute;width:76u;height:76u;border-radius:50%;background:#fff;box-shadow:0 8u 20u rgba(0,0,0,.18);display:grid;place-items:center;transform:translate(-50%,-50%) scale(0);color:var(--accent);transition:transform .5s cubic-bezier(.3,1.6,.5,1) calc(var(--d)*.18s + .5s)}
.on .node{transform:translate(-50%,-50%) scale(1)}.node svg{width:38u;height:38u}
.lab{position:absolute;width:250u;transform:translate(-50%,-50%);display:grid;gap:4u;text-align:center}.lab.l{text-align:right;transform:translate(-90%,-50%)}.lab.r{text-align:left;transform:translate(-10%,-50%)}
.lab b{font-size:24u}.lab small{font-size:15u;color:#4b5563;line-height:1.4}
/* implementation */
.implementation .title{text-align:left;margin-left:40u}
.phases{display:grid;gap:22u;max-width:1240u;margin-left:40u}
.phase{display:flex;gap:26u;align-items:flex-start}
.phase-n{flex:none;width:58u;height:58u;border-radius:16u;background:var(--accent);color:#fff;display:grid;place-items:center;font-weight:800;font-size:26u}
.phase b{display:block;font-size:26u;margin-bottom:4u}.phase p{font-size:21u;line-height:1.5;color:#374151}
/* timeline */
.tl-head{display:flex;align-items:center;justify-content:center;gap:30u;margin-bottom:10u}.tl-head .title{margin:0;max-width:600u;font-size:72u}
.tl-clock{width:170u;height:170u;color:var(--accent)}.tl-clock svg{width:100%;height:100%;stroke-width:1.6}
.tl{display:grid;grid-template-columns:repeat(4,1fr);gap:12u;margin-top:0}
.tl-step{display:grid;grid-template-rows:190u 50u 140u 50u 190u;justify-items:center}
.tl-step.up .tl-cap{grid-row:1;align-self:end}.tl-step.up .tl-dot{grid-row:2}.tl-step.down .tl-cap{grid-row:5;align-self:start}.tl-step.down .tl-dot{grid-row:4}
.tl-cap{background:#2b2d33;color:#fff;border-radius:22u;padding:22u 26u;width:100%}.tl-cap p{font-size:20u;line-height:1.45}
.tl-dot{width:4u;height:100%;background:#111;position:relative}.tl-dot:after{content:"";position:absolute;left:50%;top:50%;width:14u;height:14u;border-radius:50%;background:#111;transform:translate(-50%,-50%)}
.chev{grid-row:3;justify-self:start;width:118%;height:140u;background:var(--accent);clip-path:polygon(0 0,82% 0,100% 50%,82% 100%,0 100%,16% 50%);display:grid;place-items:center;color:#fff}
.tl-step:first-child .chev{clip-path:polygon(0 0,82% 0,100% 50%,82% 100%,0 100%)}
.chev b{font-size:34u;letter-spacing:.06em;text-transform:uppercase}
/* expect */
.expect .title{font-size:72u;max-width:1000u;margin:40u auto 60u}
.exp{max-width:1080u;margin:0 auto;display:grid;gap:30u;text-align:center}.exp p{font-size:26u;line-height:1.6;color:#1f2937}
/* investment */
.investment>.in{display:grid;grid-template-columns:500u 1fr;gap:70u;align-items:center}
.inv-phone{border-right:3u solid #111;padding-right:40u;height:100%;display:grid;place-items:center}
.inv .title{text-align:center;margin-bottom:20u}
.inv-bar{background:var(--accent);color:#fff;font-weight:600;font-size:30u;padding:16u 26u;text-transform:uppercase;letter-spacing:.02em}
.inv-body{padding:26u 4u;display:grid;gap:18u}
.inv-block b{display:block;font-size:20u;text-transform:uppercase;letter-spacing:.01em}.inv-block ul{list-style:none;margin-top:6u}.inv-block li,.inv-block p{font-size:18u;line-height:1.55;color:#1f2937}
.inv-note{font-size:16u;font-style:italic;color:#4b5563}
/* add-ons */
.add-head{text-align:center}.add-head .muted{font-size:44u;font-weight:500;margin-top:10u}.add-head .title{margin-bottom:40u}
.add{display:grid;grid-template-columns:360u 1fr;gap:70u;align-items:center;max-width:1280u;margin:0 auto}
.bigplus{width:320u;height:320u;border-radius:50%;background:var(--accent);display:grid;place-items:center;color:#fff;box-shadow:0 30u 60u rgba(20,99,255,.4)}.bigplus svg{width:180u;height:180u;stroke-width:2.6}
.add-list{display:grid;gap:18u}
.add-item{display:grid;grid-template-columns:70u 1fr auto;gap:20u;align-items:center;background:#2b2d33;color:#fff;border-radius:22u;padding:20u 28u}
.add-ico{width:62u;height:62u;border-radius:50%;background:#fff;color:var(--accent);display:grid;place-items:center}.add-ico svg{width:32u;height:32u}
.add-item b{font-size:23u}.add-item p{font-size:17u;color:#cbd2dc;line-height:1.4}.add-item em{font-style:normal;font-weight:700;font-size:20u;color:#9ec2ff;white-space:nowrap}
/* closing */
.closing{background:#2b2d33;color:#fff}
.close{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:0 200u;gap:28u}
.close .client-logo{margin:0 0 10u}.close h2{font-size:84u;line-height:1.05}.close p{font-size:28u;line-height:1.6;color:#d1d5db;max-width:1000u}
.cta{display:inline-block;background:var(--accent);color:#fff;font-weight:700;font-size:28u;padding:20u 46u;border-radius:999px;text-decoration:none;box-shadow:0 16u 40u rgba(20,99,255,.45)}
.close small{font-size:20u;color:#9aa3b2}.closing .agency{top:auto;bottom:50u;right:60u}
/* motion */
.a{opacity:0;transform:translateY(28u);transition:opacity .7s cubic-bezier(.2,.8,.2,1),transform .7s cubic-bezier(.2,.8,.2,1);transition-delay:calc(var(--d,0)*.12s)}
.a.d1{--d:1}.a.d2{--d:2}
.on .a{opacity:1;transform:none}
body.editing .a,body.editing .seg{opacity:1!important;transform:none!important;transition:none!important;animation:none!important}
.cover-mac.a,.goal-phone.a{transform:translateX(60u)}.on .cover-mac.a,.on .goal-phone.a{transform:none}
.chev.a{transform:translateX(-40u)}.on .chev.a{transform:none}
@keyframes bob{50%{transform:translateY(-10u)}}
@media (prefers-reduced-motion:reduce){.a,.notif,.serp-row,.rank i,.seg,.node,.chatui p{transition:none!important;opacity:1!important;transform:none!important}}
/* editing */
.editing [data-e]{outline:1.5px dashed transparent;outline-offset:3px;border-radius:4px;cursor:text;transition:outline-color .15s}
.editing [data-e]:hover{outline-color:rgba(20,99,255,.6)}.editing [data-e]:focus{outline:2px solid var(--accent);background:rgba(20,99,255,.06)}
.editing [data-img]{cursor:pointer}.editing [data-img]:hover{outline:3px solid var(--accent);outline-offset:-3px}
/* brand slots: real photo, or a clean tile in THEIR colour with their logo — never broken/stock images */
.lg-t[hidden],.lg[hidden]{display:none!important}
.pin.logo-pin{width:auto;height:auto;display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);z-index:3}
.lp-head{width:58u;height:58u;border-radius:50%;background:#fff;border:4u solid var(--brand);box-shadow:0 10u 24u rgba(0,0,0,.25);overflow:hidden;display:grid;place-items:center}.lp-head .lg{width:100%;height:100%;object-fit:cover}
.lp-tail{width:0;height:0;border-left:10u solid transparent;border-right:10u solid transparent;border-top:14u solid var(--brand);margin-top:-2u}
.phone-screen:has(>.site-slot),.phone-screen:has(.site-slot){background:#0b0d12}.phone-screen .site-slot{inset:44u 0 0 0}

/* Retargeting: the journey runs across the slide, the text sits along the bottom */
.v-retarget .svc{grid-template-columns:1fr;grid-template-rows:1fr auto;height:900u}
.v-retarget .svc-visual{order:1;padding:0 0 10u}
.v-retarget .svc-panel{order:2;margin:0 -90u -80u;padding:28u 90u 34u;flex-direction:row;align-items:center;gap:44u}
.v-retarget .svc-panel>*:first-child{flex:1.2;margin:0}.v-retarget .svc-panel .ticks{flex:1;grid-template-columns:1fr 1fr;gap:12u 24u}
.v-retarget .rt{grid-template-columns:auto auto auto auto auto;grid-template-rows:auto;gap:22u}
.v-retarget .rt>.arrow{display:block}.v-retarget .rt>*{grid-row:1!important;grid-column:auto!important}
.v-retarget .rt-mac{width:440u}.v-retarget .rt .phone.sm{width:240u}.v-retarget .rt-card{width:330u}
.upsell-price{margin-top:6u;align-self:flex-start;background:#fff;color:#111;border-radius:999px;padding:8u 18u;font-weight:800;font-size:18u}
.service .chapter:first-child{letter-spacing:.12em}
.offers .in{display:flex;flex-direction:column;align-items:center}
.of-row{display:flex;align-items:center;justify-content:center;gap:60u;margin-top:24u}.of-phone{position:relative}.phone-screen{overflow:clip!important}.feed .of-badge{width:64u;height:64u;border-radius:18u;top:-18u;right:-22u}.feed .of-badge svg{width:34u;height:34u}.of-phone .phone.sm{width:300u}
.of-badge{position:absolute;top:-26u;right:-34u;z-index:5;width:96u;height:96u;border-radius:26u;display:grid;place-items:center;box-shadow:0 14u 30u rgba(0,0,0,.25)}.of-badge svg{width:58u;height:58u}.of-badge.ig{background:radial-gradient(circle at 30% 107%,#fdf497 0%,#fd5949 45%,#d6249f 60%,#285AEB 90%)}.of-badge.fb{background:#1877f2;border-radius:50%}
.of-ad{height:100%;display:flex;flex-direction:column;padding-top:46u;background:#fff}
.of-top{display:flex;align-items:center;gap:8u;padding:6u 12u 8u;flex:none}.of-av{width:32u;height:32u;border-radius:50%;overflow:hidden;display:grid;place-items:center;background:#111;box-shadow:0 0 0 1px #e5e7eb;flex:none}.of-av .lg{width:100%;height:100%;object-fit:cover}.of-top span{display:flex;flex-direction:column;min-width:0}.of-name{font-size:13u;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.of-top small{font-size:10u;color:#65676b}
.of-url{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-right:8u}.of-btn{white-space:nowrap}
.of-creative{position:relative;flex:1;overflow:hidden;display:flex;flex-direction:column;justify-content:flex-end;gap:6u;padding:14u;color:#fff}
.offers .slot.of-img{position:absolute;inset:0;width:100%;height:100%;border-radius:0}.of-shade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.1),rgba(0,0,0,.2) 40%,rgba(0,0,0,.85));z-index:1}
.of-tag,.of-head,.of-sub,.of-rate{position:relative;z-index:2}
.of-tag{align-self:flex-start;background:var(--brand);color:var(--brand-ink);font-weight:800;text-transform:uppercase;letter-spacing:.06em;font-size:11u;padding:5u 10u;border-radius:6u;box-shadow:0 0 0 1px rgba(255,255,255,.35)}
.of-head{font-size:21u;line-height:1.12;font-weight:800;text-transform:uppercase}.of-sub{font-size:12u;opacity:.9}
.of-rate{display:flex;align-items:center;gap:2u}.of-rate svg{width:13u;height:13u;fill:#fbbc04;color:#fbbc04}.of-rate em{font-style:normal;font-size:10.5u;margin-left:6u}
.of-cta{display:flex;justify-content:space-between;align-items:center;padding:9u 12u;background:#f0f2f5;font-size:11u;color:#65676b}.of-cta .of-btn{font-style:normal;background:var(--brand);color:var(--brand-ink);font-weight:800;padding:7u 12u;border-radius:6u}
.of-foot{display:flex;align-items:center;gap:30u;margin-top:34u;max-width:1200u}.of-price{flex:none;background:#111;color:#fff;border-radius:999px;padding:10u 22u;font-weight:800;font-size:20u;white-space:nowrap}.of-foot p{font-size:24u;line-height:1.4;color:#374151;margin:0}
.of-ltd{display:flex;flex-direction:column;transform:rotate(-8deg);background:#111;color:#fff;padding:10u 20u;border-radius:10u;text-transform:uppercase;font-weight:900;line-height:1;flex:none;box-shadow:6u 6u 0 #1463ff}.of-ltd b{font-size:26u}.of-ltd b+b{color:#60a5fa}
.add.many .bigplus{display:none}.add.many{grid-template-columns:1fr!important}.add.many .add-list{display:grid;grid-template-columns:1fr 1fr;gap:12u 18u}.add.many .add-item{padding:14u 18u}.add.many .add-item p{font-size:14u;line-height:1.35}.add.many .add-item b{font-size:18u}
.node.off svg{opacity:.35}.node-x{position:absolute;inset:14%;pointer-events:none}.node-x::before,.node-x::after{content:"";position:absolute;left:50%;top:50%;width:120%;height:9%;background:#e5332a;border-radius:99px;transform:translate(-50%,-50%) rotate(45deg)}.node-x::after{transform:translate(-50%,-50%) rotate(-45deg)}
.lab.off b,.lab.off small{text-decoration:line-through;text-decoration-color:#e5332a;text-decoration-thickness:2px;opacity:.6}
.slot{position:relative;overflow:hidden;display:block;background:#eef1f5}
.slot>img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center;z-index:1}
.site-slot{position:absolute;inset:0}.site-slot>img.shotimg{object-position:top;z-index:3}
.tile{position:absolute;inset:0;display:grid;place-items:center;background:radial-gradient(120% 120% at 20% 10%,color-mix(in srgb,var(--brand) 78%,#fff),var(--brand) 45%,color-mix(in srgb,var(--brand) 60%,#000))}
.tile .lg{max-width:62%;max-height:46%;object-fit:contain;border-radius:6%;filter:drop-shadow(0 10px 24px rgba(0,0,0,.25))}
.tile .lg-t{color:var(--brand-ink);font-size:clamp(10px,2.4cqw,40px);text-align:center;padding:0 10%}
.lg{display:block}.lg-t{font-weight:800;line-height:1.1}
/* their website (mock built from logo, colours, photos and services; replaced by the live screenshot when captured) */
.site{position:absolute;inset:0;container-type:inline-size;display:flex;flex-direction:column;background:#fff;color:#111;overflow:hidden;font-family:inherit}
.s-nav{display:flex;align-items:center;gap:2.4cqw;padding:1.4cqw 3cqw;border-bottom:1px solid #eef0f3;flex:none}
.s-nav .lg{height:4cqw;max-width:20cqw;object-fit:contain}.s-nav .lg-t{font-size:2.2cqw;color:var(--brand)}
.s-links{display:flex;gap:2.2cqw;margin-left:auto;font-size:1.35cqw;font-weight:600;color:#3f4652;white-space:nowrap}.s-links i{font-style:normal}
.s-btn{display:inline-block;background:var(--brand);color:var(--brand-ink);font-size:1.5cqw;font-weight:700;padding:1cqw 2cqw;border-radius:99px;white-space:nowrap}
.s-btn.sm{font-size:1.25cqw;padding:.8cqw 1.5cqw}
.s-ghost{display:inline-block;border:.25cqw solid var(--brand);color:var(--brand);font-size:1.5cqw;font-weight:700;padding:.8cqw 1.8cqw;border-radius:99px}
.s-hero{flex:1;min-height:0;display:grid;grid-template-columns:1.05fr 1fr;gap:3cqw;padding:3cqw;align-items:center;background:linear-gradient(180deg,color-mix(in srgb,var(--brand) 9%,#fff),#fff)}
.s-copy small{color:var(--brand);font-weight:800;font-size:1.3cqw;text-transform:uppercase;letter-spacing:.1em}
.s-copy h6{font-size:4cqw;line-height:1.08;margin:.8cqw 0 1.2cqw;font-weight:800;letter-spacing:-.01em}
.s-copy p{font-size:1.5cqw;color:#4b5563;line-height:1.5;margin-bottom:2cqw}
.s-btns{display:flex;gap:1.2cqw;flex-wrap:wrap}
.s-media{position:relative;height:100%;min-height:18cqw;border-radius:1.6cqw;overflow:hidden;box-shadow:0 2cqw 4cqw rgba(0,0,0,.12)}
.s-media>img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:1}
.s-cards{display:grid;grid-template-columns:repeat(3,1fr);gap:1.6cqw;padding:0 3cqw 2.2cqw;flex:none}
.s-cards span{display:flex;align-items:center;gap:1cqw;border:1px solid #eceef2;border-radius:1.2cqw;padding:1.3cqw 1.5cqw;font-size:1.35cqw;font-weight:700;box-shadow:0 .6cqw 1.6cqw rgba(0,0,0,.05)}
.s-cards i{width:2.2cqw;height:2.2cqw;border-radius:30%;background:color-mix(in srgb,var(--brand) 18%,#fff);border:.3cqw solid var(--brand);flex:none}
.site.m .s-nav{padding:11cqw 5cqw 3cqw;gap:3cqw}.site.m .s-nav .lg{height:9cqw;max-width:45cqw}.site.m .s-nav .lg-t{font-size:5cqw}
.s-burger{margin-left:auto;display:grid;gap:1.4cqw}.s-burger i{width:7cqw;height:.9cqw;border-radius:1cqw;background:#111;display:block}
.site.m .s-hero{grid-template-columns:1fr;grid-template-rows:42% auto;gap:4cqw;padding:4cqw 5cqw;align-items:start}
.site.m .s-media{min-height:0;border-radius:4cqw}
.site.m .s-copy small{font-size:3.2cqw}.site.m .s-copy h6{font-size:8.4cqw;margin:1.5cqw 0 2.5cqw}.site.m .s-copy p{font-size:3.6cqw;margin-bottom:4cqw}
.site.m .s-btn{font-size:4cqw;padding:3cqw 5cqw;width:100%;text-align:center}
/* Google results: their sponsored ad on their own keywords */
.serp-q b{font-weight:600}
.gad{padding:14u 22u 12u;border-bottom:1px solid #eef0f3}
.gad-sp{font-size:12u;font-weight:800;color:#202124}
.gad-top{display:flex;align-items:center;gap:10u;margin:6u 0 4u}.gad-top i{width:30u;height:30u;border-radius:50%;background:#fff;box-shadow:0 0 0 1px #e5e7eb;display:grid;place-items:center;overflow:hidden}.gad-top i .lg{width:78%;height:78%;object-fit:contain}.gad-top i .lg-t{font-size:8u}
.gad-top span{display:grid}.gad-top b{font-size:14u;font-weight:600}.gad-top small{font-size:12u;color:#4d5156}
.gad-h{display:block;color:#1a0dab;font-size:21u;font-weight:500;line-height:1.3;margin-bottom:3u}
.gad p{font-size:14u;line-height:1.5;color:#4d5156}
.gad-links{display:flex;gap:18u;margin-top:6u}.gad-links span{color:#1a0dab;font-size:14u}
.em2{height:100%;display:flex;flex-direction:column;background:#fff;padding-top:42u;font-size:13u;color:#111827}
.em2-mail{display:flex;align-items:center;gap:8u;padding:4u 14u;font-size:12u}.em2-mail b{flex:1;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.em2-mail i{font-style:normal;color:#9ca3af}
.em2-from{display:flex;align-items:center;gap:8u;padding:4u 14u 8u}.em2-from span:last-child{display:flex;flex-direction:column}.em2-from b{font-size:12u}.em2-from small{font-size:10u;color:#9ca3af}
.em2-bar{background:var(--brand);display:flex;justify-content:center;align-items:center;height:62u;flex:none}.em2-bar .lg{max-height:50u;max-width:170u;object-fit:contain}
.em2-hero{position:relative;height:210u;flex:none;overflow:hidden}.em2 .slot.em2-img{position:absolute;inset:0;width:100%;height:100%;border-radius:0}
.em2-shade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.35),rgba(0,0,0,0) 35%,rgba(0,0,0,.75));z-index:2}
.em2-logo{position:absolute;top:12u;left:50%;transform:translateX(-50%);z-index:3}.em2-logo .lg{height:46u;max-width:150u;object-fit:contain;border-radius:6u}
.em2-hero h4{position:absolute;left:16u;right:16u;bottom:14u;z-index:3;margin:0;color:#fff;font-family:Georgia,serif;font-weight:400;font-size:25u;line-height:1.12;text-align:center}
.em2-body{flex:1;padding:12u 16u 10u;display:flex;flex-direction:column;gap:8u;overflow:hidden}
.em2-hi{margin:0;font-family:Georgia,serif;font-size:14u}.em2-p{margin:0;font-size:12.5u;line-height:1.45;color:#374151}
.em2-sec{margin:2u 0 0;font-family:Georgia,serif;font-size:15u;text-align:center;color:var(--brand)}
.em2-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:5u}.em2 .slot.em2-cell{aspect-ratio:1;height:auto;border-radius:8u}
.em2-rate{display:flex;flex-direction:column;align-items:center;gap:3u;font-size:12u}.em2-rate .rv-stars i{width:17u;height:17u}
.em2-why{list-style:none;margin:0;padding:0;display:grid;gap:4u;font-size:12u}.em2-why li{display:flex;gap:6u;align-items:center}.em2-why svg{width:12u;height:12u;color:var(--brand)}
.em2-offer{background:color-mix(in srgb,var(--brand) 8%,#fff);border:1px dashed color-mix(in srgb,var(--brand) 40%,#ddd);border-radius:10u;padding:8u 10u;text-align:center;font-size:12u;font-weight:600}
.em2-btn{align-self:center;background:var(--brand);color:var(--brand-ink);font-size:14u;font-weight:700;padding:11u 28u;border-radius:999px}
.em2-foot{margin-top:auto;border-top:1px solid #eef0f3;padding-top:8u;display:flex;flex-direction:column;align-items:center;gap:2u;font-size:11u;color:#6b7280}.em2-foot b{color:#111827}.em2-foot small{text-decoration:underline;font-size:10u}
.gad{position:relative}.gad-imgasset{position:absolute;right:22u;top:40u;width:118u;height:118u;border-radius:12u;overflow:hidden}.gad .slot.gad-thumb{width:100%;height:100%;border-radius:12u}
.gad-imgasset~.gad-h,.gad-imgasset~p{margin-right:136u}
.gad-call{margin:4u 0 0!important;font-size:13.5u!important;color:#4d5156}.gad-snip{margin:2u 0 0!important;font-size:13.5u!important}.gad-snip b{font-weight:600;color:#202124}
.gad-sitelinks{display:grid;grid-template-columns:1fr 1fr;gap:6u 26u;margin-top:10u;border-top:1px solid #eef0f3;padding-top:9u}.gad-sitelinks span{display:flex;flex-direction:column}.gad-sitelinks b{color:#1a0dab;font-weight:500;font-size:15u}.gad-sitelinks small{font-size:12.5u;color:#4d5156}
.gad-loc{display:flex;align-items:center;gap:6u;margin-top:9u;font-size:13u;color:#4d5156}.gad-loc svg{width:14u;height:14u}.gad-loc i{font-style:normal}.gad-open{color:#188038;font-weight:600;margin-right:12u}
.serp .serp-box{width:90%;padding:4u 0 8u}.serp .serp-q{padding:9u 20u;font-size:18u}.serp .gad{padding:10u 20u 10u}
.serp .gad p{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:13u;line-height:1.45;margin:2u 0}
.serp .gad-h{font-size:19u}.serp .gad-sitelinks{margin-top:7u;padding-top:7u;gap:4u 24u}.serp .gad-sitelinks b{font-size:14u}.serp .gad-sitelinks small{font-size:11.5u}.serp .gad-loc{margin-top:6u}
.serp .gad-imgasset{top:34u;width:104u;height:104u}.serp .gad-imgasset~.gad-h,.serp .gad-imgasset~p{margin-right:120u}
.serp .serp-row{padding:6u 20u;font-size:15u}.serp .serp-also{padding:7u 20u 0}
.serp-also{font-size:13u;font-weight:700;color:#202124;padding:10u 22u 2u}
/* Meta / Instagram feed ad in their branding */
.ad{height:100%;display:flex;flex-direction:column;background:#fff;padding-top:44u;color:#050505}
.ad-top{display:flex;gap:7u;align-items:center;padding:0 9u 6u}
.ad-av{width:28u;height:28u;border-radius:50%;background:#fff;box-shadow:0 0 0 1px #e4e6eb;display:grid;place-items:center;overflow:hidden;flex:none;font-style:normal}
.ad-av .lg{width:82%;height:82%;object-fit:contain}
.aibot{width:72%;height:72%;display:block;filter:drop-shadow(0 0 3px rgba(66,186,255,.45))}.aibot .e{transform-box:fill-box;transform-origin:center;animation:aiblink 4.2s ease-in-out infinite}.aibot .e2{animation-delay:.12s}@keyframes aiblink{0%,43%,47%,100%{transform:scaleY(1)}45%{transform:scaleY(.12)}}
.call-bot,.ad-bot{background:#0d1d2c!important;box-shadow:0 0 0 1px rgba(105,197,255,.45),0 0 14px rgba(66,186,255,.25)!important;display:grid;place-items:center}.crmai-top .aibot{width:22u;height:22u;flex:none}.ad-av .lg-t{font-size:7u;text-align:center}
.ad-top span{display:grid;min-width:0}.ad-top b{font-size:11.5u;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ad-top small{font-size:9u;color:#65676b;display:flex;gap:3u;align-items:center}.ad-top small svg{width:9u;height:9u}
.ad-top em{margin-left:auto;font-style:normal;color:#65676b;font-weight:800}
.ad-copy{font-size:10.5u;line-height:1.38;padding:0 9u 7u}
.ad-media{position:relative;height:178u;flex:none}.ad-media>.slot{position:absolute;inset:0}
.ad-offer{position:absolute;left:8u;bottom:8u;z-index:4;background:var(--brand);color:var(--brand-ink);font-weight:800;font-size:10.5u;padding:5u 10u;border-radius:99px;box-shadow:0 4u 12u rgba(0,0,0,.25)}
.ad-cta{display:flex;align-items:center;gap:8u;padding:8u 9u;background:#f0f2f5}
.ad-cta span{flex:1;min-width:0;display:grid}.ad-cta small{font-size:8u;color:#65676b;letter-spacing:.02em}.ad-h{font-size:11u;line-height:1.25}
.ad-btn{font-style:normal;background:var(--brand);color:var(--brand-ink);font-weight:800;font-size:9.5u;padding:7u 10u;border-radius:6u;white-space:nowrap}
.ad-react{display:flex;justify-content:space-between;align-items:center;padding:7u 9u;font-size:9u;font-weight:600;color:#65676b}
.ad-react span{display:flex;align-items:center;gap:3u}.ad-react svg{width:10u;height:10u}
.ad-r i{width:15u;height:15u;border-radius:50%;display:grid;place-items:center;color:#fff;font-style:normal;font-size:8u;box-shadow:0 0 0 2u #fff}.ad-r i svg{width:8u;height:8u}.ad-r .r1{background:#1877f2}.ad-r .r2{background:#f33e58;margin-left:-4u}
/* maps listing, AI answer, email, chat — all carry their logo */
.listing-top{display:flex;align-items:center;gap:10u}.listing-top .ad-av{width:46u;height:46u}
.listing-btns{display:flex;gap:8u;margin-top:6u}.listing-btns em{font-style:normal;font-size:13u;font-weight:700;color:var(--brand);border:1.5u solid color-mix(in srgb,var(--brand) 40%,#fff);border-radius:99px;padding:5u 12u}
.aiq-src{align-items:center}.aiq-src span{display:flex;align-items:center;gap:8u;background:#f1f4f9;border-radius:10u;padding:6u 10u;font-size:13u;color:#4b5563}.aiq-src .lg{height:22u;max-width:90u;object-fit:contain}
.mail-head{display:flex;justify-content:center;padding:4u 0 6u}.mail-head .lg{height:34u;max-width:70%;object-fit:contain}.mail-head .lg-t{font-size:16u;color:var(--brand)}
.mail .slot.mail-img{height:170u;width:100%;border-radius:12u;flex:none}.mail-btn,.formui span{background:var(--brand)!important;color:var(--brand-ink)!important}
.chat-top{display:flex;align-items:center;gap:8u}.chat-top .ad-av{width:26u;height:26u}
/* editor: replace / delete / drag-and-drop on every image */
.img-tools{position:absolute;inset:0;z-index:6;display:flex;align-items:flex-start;justify-content:flex-end;gap:6px;padding:8px;opacity:0;transition:opacity .15s;pointer-events:none}
[data-img]:hover>.img-tools{opacity:1}.img-tools b{pointer-events:auto;font:700 12px Poppins,system-ui;background:#fff;color:#111;padding:5px 10px;border-radius:99px;box-shadow:0 4px 14px rgba(0,0,0,.25);cursor:pointer}
.img-tools b[data-act=delete]{background:#e11d48;color:#fff;width:26px;height:26px;padding:0;display:grid;place-items:center;font-size:16px}
.img-tools em{display:none}
[data-img].drop>.img-tools{opacity:1;background:rgba(20,99,255,.55);outline:3px dashed #fff;outline-offset:-10px;align-items:center;justify-content:center}
[data-img].drop>.img-tools b{display:none}[data-img].drop>.img-tools em{display:block;font:800 16px Poppins,system-ui;color:#fff;font-style:normal}
[data-img].busy::after{content:"";position:absolute;z-index:7;left:50%;top:50%;width:34px;height:34px;margin:-17px;border-radius:50%;border:4px solid rgba(255,255,255,.5);border-top-color:#fff;animation:spin .8s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
@media print{.img-tools{display:none}}
.cover-panel .client-logo{background:#fff;padding:16u 22u;border-radius:18u;max-height:84u;max-width:300u;box-sizing:content-box;box-shadow:0 10u 30u rgba(0,0,0,.25)}
.close .client-logo{background:#fff;padding:16u 22u;border-radius:18u;max-height:80u;box-sizing:content-box}
.map{background:#eef1f4}.map:before{display:none}.map-svg{position:absolute;inset:0;width:100%;height:100%}
.feed{gap:10u;max-width:100%}.phone.sm{width:262u;border-radius:52u}
.ad{padding-top:52u}.ad-top{padding:0 12u 8u;gap:9u}.ad-av{width:34u;height:34u}.ad-top b{font-size:14u}.ad-top small{font-size:11u}.ad-top small svg{width:11u;height:11u}
.ad-copy{font-size:12.5u;padding:0 12u 9u}.ad-media{flex:1;height:auto;min-height:200u}.ad-offer{font-size:12.5u;padding:6u 12u;left:10u;bottom:10u}
.ad-cta{padding:10u 12u}.ad-cta small{font-size:9.5u}.ad-h{font-size:13u}.ad-btn{font-size:11.5u;padding:8u 12u}
.ad-react{font-size:10.5u;padding:9u 12u}.ad-react svg{width:12u;height:12u}.ad-r i{width:18u;height:18u}
.listing .ad-av .lg{max-height:none;max-width:none}
.em{height:100%;display:flex;flex-direction:column;background:#fffdf9;font-size:11u;color:#1f2937;padding-top:40u}
.em-top{display:flex;align-items:center;gap:8u;padding:6u 12u;font-size:11.5u}.em-top b{flex:1;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.em-top i{font-style:normal;color:#6b7280}
.em-from{display:flex;align-items:center;gap:8u;padding:6u 12u 8u;border-bottom:1px solid #eee}.em-from>span:nth-child(2){flex:1;display:flex;flex-direction:column}.em-from b{font-size:11u}.em-from small{color:#9ca3af;font-size:8.5u}
.em-av{width:24u;height:24u;border-radius:50%;background:var(--brand);color:var(--brand-ink);display:grid;place-items:center;font-size:9u;font-weight:700}
.em-body{flex:1;overflow:hidden;padding:10u 14u;display:flex;flex-direction:column;align-items:center;text-align:center;gap:6u}
.em-logo{display:flex;justify-content:center;padding-bottom:6u;border-bottom:1px solid color-mix(in srgb,var(--brand) 30%,#ddd);width:100%}.em-logo .lg{max-height:34u;max-width:60%;object-fit:contain}
.em-hi{align-self:flex-start;font-family:Georgia,serif;font-size:10u;margin:2u 0 0}
.em-h{font-family:Georgia,serif;font-weight:400;font-size:19u;line-height:1.1;margin:0;color:var(--brand)}
.em-sub{font-family:Georgia,serif;font-size:9.5u;color:#4b5563;margin:0}
.em .slot.em-img{width:calc(100% + 28u);height:120u;flex:none;margin:2u -14u;border-radius:0}
.em-sec{font-family:Georgia,serif;font-size:12u;color:var(--brand);margin:2u 0 0}
.em-why{list-style:none;margin:0;padding:0;display:grid;gap:3u;font-size:9u;text-align:left}.em-why li{display:flex;gap:5u;align-items:center}.em-why svg{width:10u;height:10u;color:var(--brand);flex:none}
.em-btn{background:var(--brand);color:var(--brand-ink);font-family:Georgia,serif;font-size:11u;padding:7u 26u;border-radius:999px;margin-top:4u}
.em-foot{border-top:1px solid #eee;width:100%;padding-top:5u;font-size:8.5u;color:#4b5563;display:flex;justify-content:center}.em-foot span{display:flex;gap:4u;align-items:center}.em-foot svg{width:10u;height:10u}
.em-unsub{font-size:7.5u;color:#9ca3af;text-decoration:underline}
.rt{display:grid;grid-template-columns:auto auto;grid-template-rows:auto auto;gap:26u 46u;align-items:center;justify-content:center;width:100%}.rt>.arrow{display:none}.rt>.rt-step:nth-of-type(1){grid-column:1;grid-row:1}.rt>.rt-step:nth-of-type(2){grid-column:2;grid-row:1/3}.rt>.rt-step:nth-of-type(3){grid-column:1;grid-row:2}.rt-step{display:flex;flex-direction:column;align-items:center;gap:12u;min-width:0}.rt-step>b{font-size:19u;text-align:center}
.rt-n{width:30u;height:30u;border-radius:50%;background:#111;color:#fff;display:grid;place-items:center;font-size:14u;font-weight:800}
.rt-mac{width:440u}.rt .phone.sm{width:280u}.rt-card{width:400u}.rt-card .call-row{font-size:15u}
.rad{height:100%;display:flex;flex-direction:column;padding-top:44u;background:#fff}.rad-top{display:flex;align-items:center;gap:8u;padding:6u 10u}.rad-top span{display:flex;flex-direction:column}.rad-top b{font-size:12u}.rad-top small{font-size:9u;color:#6b7280}
.rad .slot.rad-img{height:250u;flex:none;border-radius:0}.rad p{font-size:12u;padding:8u 10u 4u;margin:0}.rad-btn{margin:4u 10u;background:var(--brand);color:var(--brand-ink);border-radius:8u;padding:7u;text-align:center;font-size:12u;font-weight:700}
.soc{display:flex;align-items:center;justify-content:center;gap:40u;width:100%}.soc .phone.sm{width:340u;flex:none}
.igp{height:100%;background:#fff;padding:48u 10u 0;display:flex;flex-direction:column;gap:6u}.igp-head{display:flex;align-items:center;gap:10u}.igp-av{width:52u;height:52u;border-radius:50%;overflow:hidden;display:grid;place-items:center;background:#f3f4f6;box-shadow:0 0 0 2px #e1306c;flex:none}.igp-av .lg{max-width:80%;max-height:80%;object-fit:contain}
.igp-stats{flex:1;display:flex;justify-content:space-around}.igp-stats span{display:flex;flex-direction:column;align-items:center}.igp-stats b{font-size:13u}.igp-stats small{font-size:9u;color:#6b7280}
.igp-name{font-size:12u}.igp-bio{font-size:9.5u;color:#374151;margin:0;line-height:1.35}.igp-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:2u;margin:4u -10u 0}.igp .slot.igp-cell{aspect-ratio:1;height:auto;border-radius:0}
.soc-cal{width:500u;padding:22u 24u}.soc-cal .sd-h b{font-size:20u}.soc-row{display:flex;align-items:center;gap:10u;padding:8u 0;border-top:1px solid #f1f2f4}.soc-day{width:36u;font-weight:800;font-size:13u}.soc .slot.soc-thumb{width:70u;height:70u;flex:none;border-radius:10u}.soc-cap{flex:1;font-size:17u}.soc-day{font-size:16u!important;width:46u!important}.soc-row{padding:12u 0!important}.soc-st{font-style:normal;font-size:11u;padding:3u 9u;border-radius:999px;background:#eef2ff;color:#3730a3}.soc-st.on{background:#dcfce7;color:#166534}
.me{height:100%;display:flex;flex-direction:column;background:#fff;padding-top:48u;color:#111827;text-align:center}.me-bar{background:var(--brand);height:54u;display:flex;align-items:center;justify-content:center;flex:none}.me-bar .lg{max-height:42u;max-width:150u;object-fit:contain}.me-art{position:relative;height:190u;flex:none;background:var(--bg);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6u;overflow:hidden}.me-emoji{font-size:84u;line-height:1;filter:drop-shadow(0 8u 14u rgba(0,0,0,.35))}.me-arttxt{font-style:normal;font-weight:900;font-size:21u;letter-spacing:.04em;color:#fff;text-shadow:0 2u 10u rgba(0,0,0,.4);padding:0 10u}.me-body{flex:1;display:flex;flex-direction:column;align-items:center;gap:8u;padding:14u 16u}.me-body b{font-size:15u;line-height:1.25}.me-body p{margin:0;font-size:12.5u;line-height:1.45;color:#4b5563}.me-btn{margin-top:4u;background:var(--brand);color:var(--brand-ink);font-weight:700;font-size:13u;padding:9u 22u;border-radius:999px}.me-foot{margin-top:auto;background:#111;color:#fff;padding:10u 8u 26u;display:flex;flex-direction:column;gap:2u;font-size:11u}.me-foot small{color:#9ca3af}.trio{display:flex;gap:26u;align-items:center;justify-content:center;width:100%}
.rf-wrap{gap:26u}.rf-mac{width:620u;flex:none}.rf{height:100%;background:#f8fafc;display:flex;flex-direction:column;align-items:center;padding:10u 20u;gap:3u;text-align:center;overflow:hidden}.rf-logo .lg{max-height:30u;max-width:120u;object-fit:contain}.rf h5{margin:0;font-size:17u}.rf small{font-size:11u;color:#6b7280}.rf-steps{display:flex;align-items:center;gap:14u;margin:4u 0}.rf-steps span{display:flex;flex-direction:column;align-items:center;gap:4u;font-size:11u;font-weight:600}.rf-steps em{width:28u;height:28u;border-radius:50%;background:color-mix(in srgb,var(--accent) 12%,#fff);color:var(--accent);display:grid;place-items:center}.rf-steps em svg{width:18u;height:18u}.rf-arr{font-style:normal;color:#9ca3af}.rf-form{width:62%;background:#fff;border-radius:10u;box-shadow:0 10u 24u rgba(15,23,42,.12);padding:9u 12u;display:flex;flex-direction:column;gap:4u;text-align:left;font-size:11u}.rf-form b{font-size:13u}.rf-form label{display:flex;flex-direction:column;gap:2u;color:#374151}.rf-form label i{height:12u;border:1px solid #e5e7eb;border-radius:5u;background:#fafafa}.rf-next{align-self:flex-end;margin-top:2u;background:var(--accent);color:#fff;font-weight:700;padding:6u 14u;border-radius:6u}
.ofc{display:flex;flex-direction:column;gap:24u;width:100%;align-items:center}.ofc-steps{display:flex;align-items:center;gap:14u}.ofc-step{width:290u;display:flex;flex-direction:column;align-items:flex-start;gap:8u;padding:20u!important}.ofc-step b{font-size:20u;line-height:1.2}.ofc-step small{font-size:15u;color:#6b7280}.ofc-ico{width:48u;height:48u;border-radius:12u;background:color-mix(in srgb,var(--accent) 12%,#fff);color:var(--accent);display:grid;place-items:center}.ofc-ico svg{width:22u;height:22u}.ofc-res{width:800u;padding:20u!important}.ofc-res .sd-h b{font-size:18u}.ofc-bars{display:grid;gap:10u;margin-top:6u}.ofc-bars span{display:grid;grid-template-columns:240u 1fr 70u;align-items:center;gap:12u;font-size:15u}.ofc-bars i{height:18u;border-radius:999px;background:#cbd5e1;width:var(--w)}.ofc-bars i.good{background:#16a34a}.ofc-bars b{font-size:20u;text-align:right}
.igp{overflow:hidden}.igp-bar{display:flex;justify-content:space-between;align-items:center;padding:0 2u;font-size:14u}.igp-bar i{font-style:normal}.igp-btns{display:grid;grid-template-columns:1fr 1fr;gap:6u}.igp-btns span{background:#efefef;border-radius:8u;text-align:center;font-size:11u;font-weight:700;padding:6u 0}.igp-hl{display:flex;gap:12u;padding:2u 2u}.igp-hl span{display:flex;flex-direction:column;align-items:center;gap:3u;font-size:9u}.igp-hl .slot.igp-hl-img{width:44u;height:44u;border-radius:50%;box-shadow:0 0 0 2u #fff,0 0 0 3u #d1d5db;overflow:hidden}.igp-tabs{display:flex;justify-content:space-around;border-top:1px solid #eee;padding:5u 0 0;margin:0 -10u}.igp-tabs i{font-style:normal;font-size:13u;color:#9ca3af}.igp-tabs i.on{color:#111;border-bottom:2u solid #111;padding-bottom:3u}
.of3{display:flex;align-items:center;gap:14u}.of3 .arrow{font-size:34u}.of-step{display:flex;flex-direction:column;align-items:center;gap:10u}.of-step>b{font-size:14u;display:flex;align-items:center;gap:6u}.of-step>b i{font-style:normal;width:22u;height:22u;border-radius:50%;background:#111;color:#fff;display:grid;place-items:center;font-size:12u}
.lf{height:100%;background:#f0f2f5;padding:48u 12u 12u;display:flex;flex-direction:column;gap:8u;text-align:left}.lf-top{display:flex;align-items:center;gap:7u;font-size:12u}.lf-top .of-av{width:26u;height:26u}.lf-card{background:#fff;border-radius:12u;padding:12u;display:flex;flex-direction:column;gap:7u;box-shadow:0 2u 8u rgba(0,0,0,.06)}.lf-card h6{margin:0;font-size:16u;line-height:1.2}.lf-card p{margin:0;font-size:11u;color:#65676b;line-height:1.4}.lf-f{display:flex;flex-direction:column;gap:2u;font-size:10u;color:#65676b}.lf-f em{font-style:normal;font-size:12u;color:#111;border-bottom:1px solid #ccd0d5;padding:3u 0}.lf-btn{margin-top:4u;background:#1877f2;color:#fff;text-align:center;font-weight:700;font-size:13u;border-radius:8u;padding:9u}.lf small{font-size:9u;color:#8a8d91;text-align:center}
.ac-body{display:grid;grid-template-columns:480u 1fr;gap:18u;width:1230u;align-items:start;zoom:1.2}.ac-ad{background:#fff;border-radius:16u;box-shadow:0 14u 36u rgba(15,23,42,.12);padding:18u 20u;display:flex;flex-direction:column;gap:10u;font-family:Arial,Helvetica,sans-serif;text-align:left}.ac-ad .gad-sp{font-weight:700;font-size:13u;color:#202124}.ac-ad-top{display:flex;align-items:center;gap:10u}.ac-ad-top .of-av{width:30u;height:30u}.ac-ad-top span{display:flex;flex-direction:column}.ac-ad-top b{font-size:14u;color:#202124}.ac-ad-top small{font-size:12u;color:#4d5156}.ac-ad-main{display:flex;gap:12u}.ac-ad-main>div{flex:1;min-width:0}.ac-ad-h{display:block;color:#1a0dab;font-size:21u;line-height:1.25;font-weight:400}.ac-ad-d{margin:6u 0 0;font-size:14u;line-height:1.45;color:#4d5156}.ac-ad .slot.ac-ad-img{width:110u;height:110u;flex:none;border-radius:10u}.ac-ad-call{margin:0;font-size:13.5u;color:#4d5156}.ac-ad-links{display:grid;grid-template-columns:1fr 1fr;gap:10u 18u;border-top:1px solid #eee;padding-top:10u}.ac-ad-links span{display:flex;flex-direction:column;gap:2u}.ac-ad-links b{color:#1a0dab;font-size:15u;font-weight:400}.ac-ad-links small{font-size:12.5u;color:#4d5156}.ac-ad-loc{display:flex;align-items:center;gap:6u;font-size:13u;color:#4d5156;border-top:1px solid #eee;padding-top:9u}.ac-ad-loc svg{width:14u;height:14u}.ac-ad-loc b{color:#188038;font-weight:400;margin-right:8u}
.gbp-check{display:flex;flex-direction:column;gap:7u}.gbp-ck-h{display:flex;align-items:center;gap:6u;font-size:14u}.gbp-ck-h svg{width:15u;height:15u;color:var(--accent)}.gbp-check span{display:flex;align-items:center;gap:7u;font-size:13u;color:#374151}.gbp-check span svg{width:13u;height:13u;color:#16a34a;flex:none}
.adcampaign .in{display:flex;flex-direction:column;align-items:center;gap:16u;padding-top:24u}.ac-head{text-align:center;display:flex;flex-direction:column;align-items:center;gap:6u}.ac-meta{display:flex;gap:10u;flex-wrap:wrap;justify-content:center;margin-top:6u}.ac-meta>span{display:flex;align-items:center;gap:6u;background:#f4f6fa;border-radius:999px;padding:6u 14u;font-size:14u;font-weight:600}.ac-meta svg{width:15u;height:15u;color:var(--accent)}.ac-live i{width:8u;height:8u;border-radius:50%;background:#16a34a;display:inline-block}.ac-grid{display:grid;grid-template-columns:1fr 1fr;gap:14u}.ac-card{padding:14u 16u!important;display:flex;flex-direction:column;gap:6u}.ac-card .sd-h b{font-size:15u}.ac-row{display:flex;align-items:center;gap:8u;font-size:13.5u;padding:6u 0;border-top:1px solid #f0f2f5}.ac-k{flex:1;min-width:0}.ac-row small{color:#6b7280;font-size:11.5u;white-space:nowrap}.ac-tr{font-style:normal;font-size:12u;color:#9ca3af}.ac-tr.up{color:#16a34a}.ac-tr.down{color:#dc2626}.ac-badge{font-style:normal;font-size:11u;font-weight:700;border-radius:999px;padding:4u 10u;white-space:nowrap}.ac-badge.pos{background:#dcfce7;color:#15803d}.ac-badge.neg{background:#fee2e2;color:#b91c1c}.ac-chips{display:flex;flex-wrap:wrap;gap:8u}.ac-chip{background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;border-radius:999px;padding:5u 10u;font-size:13u;font-weight:600}.ac-chip::before{content:"− "}.ac-up{color:#15803d}.ac-down{color:#b91c1c}.ac-weekly{max-width:1100u;text-align:center;font-size:17u;color:#4b5563;margin:0}
.rv{display:flex;align-items:center;gap:26u;width:100%}.rv-crm{display:flex;flex-direction:column;align-items:center;gap:12u;flex:1.15;min-width:0}.rv-crm>b{font-size:15u}.rv-mac{width:100%}.rvm-dim{position:absolute;inset:0;background:rgba(10,12,18,.35);z-index:2}.rvm{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) scale(1.18);width:72%;background:#fff;border-radius:12u;box-shadow:0 18u 40u rgba(0,0,0,.35);padding:12u 14u;z-index:3;font-family:inherit;color:#111827;text-align:left}.rvm-h{display:flex;align-items:center;gap:7u;margin-bottom:8u}.rvm-h b{font-size:11u;flex:1}.rvm-h i{font-style:normal;font-size:9u;font-weight:700;background:#f59e0b;color:#fff;border-radius:999px;padding:1u 6u}.rvm-ico{width:20u;height:20u;border-radius:6u;background:#fef3c7;color:#b45309;display:grid;place-items:center}.rvm-ico svg{width:12u;height:12u}.rvm-stats{display:flex;gap:6u;margin-bottom:8u}.rvm-stats span{flex:1;background:#f4f6fa;border-radius:6u;padding:4u 6u;font-size:7u;color:#6b7280}.rvm-stats b{display:block;font-size:10u;color:#111827}.rvm-row{position:relative;display:flex;align-items:center;gap:7u;padding:6u 4u;border-top:1px solid #eef0f4}.rvm-row.done{background:#f0fdf4;border-radius:6u}.rvm-dot{width:6u;height:6u;border-radius:50%;background:#f59e0b;flex:none}.rvm-row.done .rvm-dot{background:#16a34a}.rvm-main{flex:1;min-width:0;display:flex;flex-direction:column}.rvm-main b{font-size:8.5u}.rvm-main small{font-size:6.5u;color:#6b7280;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.rvm-acts{display:flex;gap:3u}.rvm-acts em,.rvm-badge{font-style:normal;font-size:6.5u;font-weight:700;border-radius:5u;padding:3u 5u;background:#f1f3f7;color:#374151;white-space:nowrap}.rvm-acts em.ok{background:#dcfce7;color:#15803d}.rvm-acts em.no{background:#fee2e2;color:#b91c1c}.rvm-badge{display:flex;align-items:center;gap:3u;background:#16a34a;color:#fff;box-shadow:0 0 0 3u rgba(22,163,74,.2)}.rvm-badge svg{width:8u;height:8u}.rvm-cursor{position:absolute;right:6u;bottom:-4u;width:12u;height:14u;background:#111;clip-path:polygon(0 0,0 100%,30% 72%,55% 100%,70% 92%,45% 65%,85% 62%);border:0}.rvm-toast{margin-top:8u;display:flex;align-items:center;gap:5u;font-size:7.5u;font-weight:600;background:#111827;color:#fff;border-radius:7u;padding:5u 8u}.rvm-toast svg{width:9u;height:9u;color:#facc15}
.rv-paths{flex:1;display:grid;gap:16u;min-width:0}.rv-path{background:#fff;border-radius:18u;padding:14u 16u;box-shadow:0 14u 40u rgba(15,23,42,.12),0 0 0 1px #eef0f3;display:flex;flex-direction:column;gap:8u}
.rv-tag{align-self:flex-start;font-size:11u;font-weight:800;padding:3u 10u;border-radius:999px}.good .rv-tag{background:#dcfce7;color:#166534}.bad .rv-tag{background:#fee2e2;color:#991b1b}
.rv-chat{display:flex;flex-direction:column;gap:6u}.rv-chat p{margin:0;max-width:88%;font-size:12u;line-height:1.35;padding:7u 10u;border-radius:12u;background:#f3f4f6}.rv-chat p.out{align-self:flex-end;background:#d9fdd3}.rv-chat u{color:#1a73e8}
.rv-stars{display:inline-flex;gap:2u}.rv-stars i{width:15u;height:15u;color:#d1d5db;display:inline-flex}.rv-stars i.on{color:#fbbc04}.rv-stars svg{width:100%;height:100%;fill:currentColor}
.rv-result{display:flex;align-items:center;gap:10u;border-top:1px solid #f1f2f4;padding-top:8u}.rv-result>svg{width:20u;height:20u;flex:none}.good .rv-result>svg{color:#fbbc04}.bad .rv-result>svg{color:#dc2626}.rv-result span{display:flex;flex-direction:column}.rv-result b{font-size:13u}.rv-result small{font-size:11u;color:#6b7280}
.airev .rv-chat{gap:4u}.airev .rv-chat p{font-size:10.5u;padding:5u 8u}.airev .rv-stars i{width:12u;height:12u}.airev-bad{font-size:10u!important;padding:5u 7u!important}
.airev-reply{display:flex;flex-direction:column;gap:2u;font-size:10.5u;background:#f8fafc;border-radius:10u;padding:6u 8u}.airev-reply b{font-size:10.5u}.airev-reply b{color:#111}.airev-reply i{font-style:normal;color:#1d4ed8;display:flex;gap:4u;align-items:center}.airev-reply svg{width:11u;height:11u}
.airev{padding:8u;display:flex;flex-direction:column;gap:5u;background:#fff}.airev-bad{display:flex;gap:6u;align-items:center;font-size:11u;color:#991b1b;background:#fee2e2;border-radius:10u;padding:6u 8u}.airev-bad svg{width:14u;height:14u;flex:none}
.emx{display:flex;align-items:center;gap:40u;width:100%;justify-content:center}.phone.em-big{width:380u;flex:none}.em-big .em{padding-top:44u}.em-big .em .slot.em-img{height:150u}
.emx-card{width:480u;padding:22u 24u}.emx-card .sd-h b{font-size:20u}.emx-row b{font-size:17u!important}.emx-row small{font-size:14u!important}.emx-row i{font-size:14u!important}.emx-row{display:flex;align-items:center;gap:10u;padding:10u 0;border-top:1px solid #f1f2f4}.emx-row span{flex:1;display:flex;flex-direction:column}.emx-row b{font-size:14u}.emx-row small{font-size:12u;color:#6b7280}.emx-row i{font-style:normal;font-size:12u;font-weight:700;color:#166534;background:#dcfce7;border-radius:999px;padding:3u 9u}
.mail-cards{display:grid;grid-template-columns:1fr 1fr;gap:10u;width:100%;margin-top:6u}.mail-cards span{display:grid;gap:5u;text-align:left}.mail-cards .slot{height:86u;border-radius:10u}.mail-cards b{font-size:11u}
/* our CRM with their logo + pipeline, and the AI conversation bot */
.crmwrap{position:relative;width:100%;display:flex;align-items:center;gap:30u}.crmwrap>.mac{flex:1;min-width:0}
.crm-mac{width:100%}
.crm{position:absolute;inset:0;container-type:inline-size;background:#f4f6fa;display:flex;flex-direction:column;color:#111}
.crm-top{display:flex;align-items:center;gap:2.4cqw;padding:1.4cqw 2.4cqw;background:#fff;border-bottom:1px solid #e6e9ef}
.crm-logo .lg{height:3.6cqw;max-width:16cqw;object-fit:contain}.crm-logo .lg-t{font-size:2cqw;color:var(--brand)}
.crm-nav{display:flex;gap:.8cqw}.crm-nav i{font-style:normal;font-size:1.35cqw;font-weight:700;color:#5b6475;padding:.7cqw 1.4cqw;border-radius:99px}.crm-nav i.on{background:var(--accent);color:#fff}
.crm-me{margin-left:auto;width:3.4cqw;height:3.4cqw;border-radius:50%;background:linear-gradient(135deg,#c7d2fe,#93c5fd)}
.crm-kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:1.4cqw;padding:1.8cqw 2.4cqw 0}
.crm-kpis span{background:#fff;border-radius:1.2cqw;padding:1.3cqw 1.6cqw;box-shadow:0 .4cqw 1.2cqw rgba(15,23,42,.06);display:grid;gap:.3cqw}
.crm-kpis small{font-size:1.15cqw;color:#6b7280;font-weight:600}.crm-kpis b{font-size:2.6cqw}
.crm-pipe{flex:1;min-height:0;display:grid;grid-template-columns:repeat(4,1fr);gap:1.2cqw;padding:1.6cqw 2.4cqw 2cqw}
.crm-col{background:#eaedf3;border-radius:1.2cqw;padding:1cqw;display:flex;flex-direction:column;gap:.8cqw;overflow:hidden}
.crm-col small{display:flex;justify-content:space-between;font-size:1.2cqw;font-weight:800;color:#374151;padding:.2cqw .3cqw}.crm-col small em{font-style:normal;background:#fff;border-radius:99px;padding:0 .8cqw;color:#6b7280}
.crm-card{background:#fff;border-radius:.9cqw;padding:.9cqw 1cqw;display:grid;gap:.2cqw;border-left:.45cqw solid var(--brand);box-shadow:0 .3cqw .8cqw rgba(15,23,42,.06)}
.crm-card b{font-size:1.25cqw}.crm-card i{font-style:normal;font-size:1.05cqw;color:#6b7280;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.crm-card em{font-style:normal;font-size:1.15cqw;font-weight:800;color:#15803d}
.bot-phone{position:relative;flex:none;width:230u}
/* our real app (/f/demo) inside the device frames, scaled to fit */
.osf{position:absolute;top:0;left:0;border:0;transform-origin:0 0;pointer-events:none;background:#f4f5f8}.osf-d{width:1440px;height:900px}/* Phone status bar: its own little container (never the phone itself — slide sizes use container units) */
.osf-m{width:390px;height:844px;top:6%}
.phone-screen:has(.osf-m),.phone-screen:has(.site-slot){background:#0b0d12}
.phone .sbar{display:none}
.phone:has(.osf-m) .sbar,.phone:has(.site-slot) .sbar{display:block;position:absolute;left:0;right:0;top:0;height:0;container-type:inline-size;z-index:4;pointer-events:none}
.sbar b{position:absolute;top:6cqw;left:13cqw;color:#fff;font-weight:600;font-size:4cqw;line-height:1;font-style:normal}
.sbar i{position:absolute;top:6.2cqw;right:12cqw;width:6.6cqw;height:3cqw;border:.4cqw solid rgba(255,255,255,.9);border-radius:.9cqw;box-sizing:border-box;padding:.35cqw;font-style:normal}.sbar i::after{content:"";display:block;height:100%;width:72%;background:#fff;border-radius:.3cqw}
.phone>.notch{top:2%;width:28%;height:auto;aspect-ratio:3.4;border-radius:999px;z-index:5}
.phone-screen .site-slot{inset:6% 0 0 0!important}.phone-screen:has(.osf-m){background:#000}

.bot{height:100%;background:#f5f7fb;display:flex;flex-direction:column;gap:8u;padding:0 10u}
.bot-top{display:flex;align-items:center;gap:8u;margin:0 -10u 4u;padding:48u 12u 10u;background:#fff;border-bottom:1px solid #e6e9ef}
.bot-top span{display:grid}.bot-top b{font-size:12.5u}.bot-top small{font-size:9.5u;color:#16a34a;display:flex;align-items:center;gap:4u}.bot-top small i{width:7u;height:7u;border-radius:50%;background:#22c55e}
.bot p{max-width:86%;font-size:11u;line-height:1.4;padding:8u 10u;border-radius:14u;opacity:0;transform:translateY(8u);transition:.45s ease}
.bot p.in{background:#fff;align-self:flex-start;border-bottom-left-radius:4u;box-shadow:0 2u 6u rgba(0,0,0,.05)}
.bot p.out{background:var(--accent);color:#fff;align-self:flex-end;border-bottom-right-radius:4u}
.on .bot p{opacity:1;transform:none}.on .bot p:nth-of-type(2){transition-delay:.6s}.on .bot p:nth-of-type(3){transition-delay:1.2s}.on .bot p:nth-of-type(4){transition-delay:1.8s}
.bot-booked{margin-top:auto;margin-bottom:22u;display:flex;align-items:center;gap:6u;justify-content:center;background:#dcfce7;color:#15803d;font-size:10.5u;font-weight:800;padding:8u;border-radius:12u}.bot-booked svg{width:13u;height:13u}
@media print{.bot p{opacity:1!important;transform:none!important}}
/* service landing page (Red Island style) */
.lp-hero{flex:1;min-height:0;display:grid;grid-template-columns:1.55fr 1fr;gap:2.4cqw;padding:2.4cqw 3cqw}
.lp-photo{position:relative;border-radius:1.6cqw;overflow:hidden}
.lp-photo>img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:1}
.lp-copy{position:absolute;inset:0;z-index:2;display:flex;flex-direction:column;justify-content:flex-end;padding:3cqw;color:#fff;background:linear-gradient(180deg,rgba(0,0,0,0) 20%,rgba(0,0,0,.72))}
.lp-copy small{font-size:1.3cqw;font-weight:800;text-transform:uppercase;letter-spacing:.1em;color:#fff;opacity:.9}
.lp-copy h6{font-size:4.4cqw;line-height:1.05;font-weight:800;margin:.6cqw 0 1cqw}
.lp-copy p{font-size:1.5cqw;line-height:1.5;opacity:.92;max-width:90%}
.lp-form{background:#fff;border-radius:1.6cqw;padding:2.2cqw;box-shadow:0 1.4cqw 3.6cqw rgba(15,23,42,.14);display:flex;flex-direction:column;gap:1cqw;border-top:.6cqw solid var(--brand)}
.lp-form b{font-size:2cqw;margin-bottom:.4cqw}
.lp-f{display:block;border:1px solid #e3e6ec;border-radius:.8cqw;padding:1.1cqw 1.2cqw;font-size:1.25cqw;color:#9aa1ad}.lp-f.tall{height:7cqw}
.lp-form .s-btn{text-align:center;margin-top:auto}
.lp-trust{display:flex;justify-content:center;gap:4cqw;padding:0 3cqw 2cqw;font-size:1.4cqw;font-weight:700;color:#374151}
.lp-trust span{display:flex;align-items:center;gap:.8cqw}.lp-trust svg{width:1.8cqw;height:1.8cqw;color:var(--brand)}
.site.lp.m .lp-hero{grid-template-columns:1fr;padding:3cqw 4cqw;flex:none;height:46%}
.site.lp.m .lp-copy{padding:5cqw}.site.lp.m .lp-copy small{font-size:3cqw}.site.lp.m .lp-copy h6{font-size:8cqw}.site.lp.m .lp-copy p{font-size:3.4cqw}.site.lp.m .lp-copy .s-btn{display:none}
.site.lp.m .lp-form{margin:0 4cqw 4cqw;padding:4.5cqw;gap:2.4cqw;border-radius:4cqw;flex:1}.site.lp.m .lp-form b{font-size:5cqw}.site.lp.m .lp-f{font-size:3.4cqw;padding:3cqw;border-radius:2cqw}.site.lp.m .lp-f.tall{height:14cqw}
/* technical setup & handover */
.hand{width:100%;max-width:900u;display:grid;gap:26u}
.hand-flow{display:grid;grid-template-columns:1fr 170u 1fr;align-items:center;gap:10u}
.hand-card{border-radius:24u;padding:26u 28u;display:grid;gap:6u;justify-items:start;min-height:170u;align-content:center}
.hand-card small{font-size:14u;font-weight:800;text-transform:uppercase;letter-spacing:.1em;opacity:.7}
.hand-card b{font-size:24u;word-break:break-all}.hand-card span{font-size:15u;opacity:.8}
.hand-card.old{background:#eef0f4;color:#374151;border:2u dashed #c9ced8}
.hand-card.new{background:#fff;color:#111;box-shadow:0 20u 50u rgba(15,23,42,.14);border:3u solid var(--accent)}
.hand-card.new .lg{height:44u;max-width:240u;object-fit:contain}.hand-card.new .lg-t{font-size:26u;color:var(--brand)}
.hand-arrow{position:relative;display:flex;align-items:center;justify-content:center;gap:12u;height:60u}
.hand-arrow i{width:14u;height:14u;border-radius:50%;background:var(--accent);opacity:.25;animation:handdot 1.4s ease-in-out infinite}
.hand-arrow i:nth-child(2){animation-delay:.2s}.hand-arrow i:nth-child(3){animation-delay:.4s}
.hand-arrow em{position:absolute;top:-46u;width:56u;height:56u;border-radius:50%;background:var(--accent);color:#fff;display:grid;place-items:center;box-shadow:0 10u 24u rgba(20,99,255,.35)}.hand-arrow em svg{width:28u;height:28u}
@keyframes handdot{50%{opacity:1;transform:scale(1.25)}}
.hand-grid{display:grid;grid-template-columns:1fr 1fr;gap:16u}
.hand-tile{display:flex;align-items:center;gap:14u;background:#fff;border-radius:18u;padding:18u 20u;box-shadow:0 10u 30u rgba(15,23,42,.08);opacity:0;transform:translateY(16u);transition:.6s cubic-bezier(.2,.8,.2,1) calc(var(--d)*.12s)}
.on .hand-tile{opacity:1;transform:none}
.hand-ico{flex:none;width:52u;height:52u;border-radius:14u;background:color-mix(in srgb,var(--accent) 12%,#fff);color:var(--accent);display:grid;place-items:center}.hand-ico svg{width:28u;height:28u}
.hand-tile div{flex:1;display:grid}.hand-tile b{font-size:18u}.hand-tile small{font-size:14u;color:#6b7280}
.hand-ok{flex:none;width:30u;height:30u;border-radius:50%;background:#16a34a;color:#fff;display:grid;place-items:center}.hand-ok svg{width:18u;height:18u}
.hand-badge{justify-self:center;display:flex;align-items:center;gap:10u;background:#0b0d12;color:#fff;font-weight:700;font-size:18u;padding:14u 26u;border-radius:999px}.hand-badge svg{width:22u;height:22u;color:#4ade80}
@media print{.hand-tile{opacity:1!important;transform:none!important}}
/* your AI team */
.aiteam{background:#f3f5f9}
.aiteam .title{margin-bottom:20u}.aiteam .lead{margin:0 auto 30u}
.ait{display:grid;grid-template-columns:repeat(var(--cols,3),1fr);gap:22u}
.aiteam .in:has(.ait.five){padding-left:60u;padding-right:60u}
.ait.five{gap:16u}.ait.five .ait-col{padding:16u 16u 18u;gap:8u;border-radius:22u}.ait.five .ait-t{font-size:20u;line-height:1.2}.ait.five .ait-p{font-size:14.5u;line-height:1.45}
.ait.five .ait-screen{height:270u}.ait.five .ticks li{font-size:14u}.ait.five .ticks li:nth-child(n+4){display:none}.ait-screen.aicall .callui{padding:26u 14u 16u;gap:6u}.ait-screen.aicall .call-av{width:64u;height:64u}.ait-screen.aicall .callui p{font-size:12u}
.ait-col .ait-t{min-height:2.5em;display:flex;align-items:flex-end}.ait-col .ait-p{display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;min-height:5.8em}.ait-col .ticks li:nth-child(n+4){display:none}
.ait-col{background:#fff;border-radius:26u;padding:20u 22u 24u;box-shadow:0 16u 40u rgba(15,23,42,.08);display:flex;flex-direction:column;gap:10u}
.ait-t{font-size:23u;margin-top:6u}.ait-p{font-size:16u;line-height:1.5;color:#4b5563}
.ticks.dark li{color:#1f2937;font-size:15.5u}
.ait-screen{height:330u;border-radius:18u;overflow:hidden;display:flex;flex-direction:column;font-size:12.5u;line-height:1.4}
.tg{background:#dfe8ef}.tg-top{display:flex;align-items:center;gap:10u;padding:12u 14u;background:#2aabee;color:#fff}.tg-top i{width:34u;height:34u;border-radius:50%;background:#fff;color:#2aabee;display:grid;place-items:center}.tg-top i svg{width:20u;height:20u}.tg-top span{display:grid}.tg-top b{font-size:14u}.tg-top small{font-size:11u;opacity:.85}
.tg-body,.crmai-body{flex:1;padding:12u;display:flex;flex-direction:column;gap:8u;overflow:hidden}
.tg-body p,.crmai-body p{max-width:88%;padding:9u 11u;border-radius:14u}
.tg-body p.in{background:#fff;align-self:flex-start;border-bottom-left-radius:4u}.tg-body p.out{background:#effdde;align-self:flex-end;border-bottom-right-radius:4u}
.crmai{background:#f7f8fb;border:1px solid #e6e9ef}.crmai-top{display:flex;align-items:center;gap:10u;padding:12u 14u;background:#fff;border-bottom:1px solid #e6e9ef;font-weight:800;font-size:14u}.crmai-top .lg{height:24u;max-width:90u;object-fit:contain}.crmai-top span{margin-left:auto;color:var(--accent)}
.crmai-body p.out{align-self:flex-end;background:var(--accent);color:#fff;border-bottom-right-radius:4u}
.crmai-body p.in{align-self:flex-start;background:#fff;display:flex;gap:8u;box-shadow:0 2u 8u rgba(0,0,0,.05);border-bottom-left-radius:4u}.crmai-body p.in i{flex:none;width:24u;height:24u;border-radius:50%;background:var(--accent);color:#fff;display:grid;place-items:center}.crmai-body p.in i svg{width:14u;height:14u}.crmai-body u{color:var(--accent);text-decoration:none;font-weight:700}
.crmai-input{margin:0 12u 12u;padding:10u 14u;border-radius:99px;background:#fff;border:1px solid #e3e6ec;color:#9aa1ad}
.learn{background:linear-gradient(160deg,#eef3ff,#fff);padding:14u;gap:10u;justify-content:space-between}
.learn-past{display:grid;gap:6u}.learn-past span{background:#fff;border-radius:12u;padding:7u 10u;font-size:12u;color:#4b5563;box-shadow:0 2u 6u rgba(0,0,0,.05);justify-self:start}
.learn-past span:nth-child(2){justify-self:center}.learn-past span:nth-child(3){justify-self:end}
.learn-brain{display:flex;align-items:center;gap:10u;justify-content:center}.learn-brain i{width:46u;height:46u;border-radius:50%;background:var(--accent);color:#fff;display:grid;place-items:center;box-shadow:0 0 0 8u rgba(20,99,255,.15);animation:pulse 2s ease-in-out infinite}.learn-brain i svg{width:26u;height:26u}.learn-brain small{font-size:12u;font-weight:700;color:var(--accent)}
@keyframes pulse{50%{box-shadow:0 0 0 14u rgba(20,99,255,.08)}}
.learn-reply{display:flex;gap:8u;align-items:flex-end}.learn-reply p{background:var(--accent);color:#fff;border-radius:14u;border-bottom-left-radius:4u;padding:9u 11u;font-size:12.5u}.learn-reply .ad-av{width:30u;height:30u}
.print-btn{position:fixed;top:16px;right:16px;padding:12px 20px;border:0;border-radius:12px;background:var(--accent);color:#fff;font:700 15px Poppins,system-ui;cursor:pointer;z-index:9;box-shadow:0 10px 30px rgba(20,99,255,.4)}
@page{size:297mm 215.3mm;margin:0}
@media print{html,body{background:#fff;padding:0;display:block}.slide{width:297mm;border-radius:0;box-shadow:none;page-break-after:always;break-after:page}.slide[data-hidden]{display:none}.no-print{display:none}.a,.notif,.serp-row,.rank i,.seg,.node,.chatui p{opacity:1!important;transform:none!important;transition:none!important}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
/* SEO, Google Business Profile and AI search example dashboards */
.ex-tag{position:absolute;right:0;top:-34u;font-size:13u;font-weight:600;color:#9aa3b2;letter-spacing:.04em;text-transform:uppercase}
.seod,.gbpd,.aid{position:relative;width:100%}
.sd-card{background:#fff;border-radius:18u;padding:16u 18u;box-shadow:0 14u 40u rgba(15,23,42,.12),0 0 0 1px #eef0f3;min-width:0;overflow:hidden}
.sd-h{display:flex;align-items:center;gap:9u;margin-bottom:10u}.sd-h b{font-size:15u;font-weight:700}.sd-h em{margin-left:auto;font-style:normal;font-size:12u;color:#9aa3b2}.sd-h>svg{width:18u;height:18u;color:var(--accent)}
.seod{display:grid;grid-template-columns:1fr 1fr;gap:16u}
.sd-gsc{grid-column:1/-1}
.sd-g{display:grid;grid-template-columns:1fr 1fr;gap:2u;width:18u;height:18u}.sd-g i{border-radius:2u}.sd-g i:nth-child(1){background:#4285f4}.sd-g i:nth-child(2){background:#ea4335}.sd-g i:nth-child(3){background:#fbbc04}.sd-g i:nth-child(4){background:#34a853}
.sd-kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:10u}.sd-kpis span{border-radius:12u;padding:8u 12u;background:#f6f8fb;display:grid}.sd-kpis span.c{background:#1a73e8;color:#fff}.sd-kpis span.i{background:#7c3aed;color:#fff}
.sd-kpis small{font-size:12u;opacity:.8}.sd-kpis b{font-size:24u;line-height:1.2}.sd-kpis em{font-style:normal;font-size:12u;font-weight:600;color:#16a34a}.sd-kpis .c em,.sd-kpis .i em{color:#d1fae5}
.sd-chart{width:100%;height:90u;margin-top:10u;background:repeating-linear-gradient(#fff 0 22u,#eef0f3 22u 23u)}
.sd-kw{display:grid;grid-template-columns:1fr auto auto;gap:10u;align-items:center;padding:7u 0;border-top:1px solid #f1f3f6;font-size:13.5u}.sd-kw span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sd-kw s{color:#9aa3b2;font-size:12u}.sd-kw b{min-width:44u;text-align:center;border-radius:99px;padding:2u 8u;background:#e8f0fe;color:#1a73e8;font-size:13u}.sd-kw b.top{background:#16a34a;color:#fff}
.sd-ga-ico{display:flex;align-items:flex-end;gap:2u;height:18u}.sd-ga-ico i{width:5u;border-radius:3u;background:#f9ab00}.sd-ga-ico i:nth-child(1){height:40%;background:#e37400}.sd-ga-ico i:nth-child(2){height:70%}.sd-ga-ico i:nth-child(3){height:100%}
.sd-mini{display:grid;grid-template-columns:repeat(3,1fr);gap:8u}.sd-mini span{display:grid}.sd-mini small{font-size:11.5u;color:#6b7280}.sd-mini b{font-size:19u}
.sd-bars{display:flex;align-items:flex-end;gap:5u;height:52u;margin:8u 0}.sd-bars i{flex:1;border-radius:4u 4u 0 0;background:linear-gradient(#f9ab00,#e37400)}
.sd-tech{display:flex;justify-content:space-around;border-top:1px solid #f1f3f6;padding-top:8u}.sd-tech span{display:grid;justify-items:center;gap:3u}.sd-tech small{font-size:11u;color:#6b7280}
.sd-tech em{font-style:normal;font-weight:700;font-size:13u;color:#0f9d58;width:40u;height:40u;border-radius:50%;display:grid;place-items:center;background:radial-gradient(closest-side,#fff 76%,transparent 78%),conic-gradient(#0f9d58 calc(var(--p)*1%),#e6f4ea 0)}
.sd-art{display:grid;grid-template-columns:110u 1fr;gap:12u;align-items:center}.sd-art .slot{position:relative;height:80u;border-radius:10u;overflow:hidden}.sd-art .slot>img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.sd-art small{font-size:11u;color:#6b7280}.sd-art b{display:block;font-size:14.5u;line-height:1.3;margin:2u 0 6u}
.sd-by{display:flex;align-items:center;gap:6u}.sd-by .lg{height:18u;max-width:60u;object-fit:contain}.sd-by .lg-t{font-size:11u;color:var(--brand)}.sd-by i{font-style:normal;font-size:11u;color:#6b7280}
.sd-qs{list-style:none;display:grid;gap:5u;margin-top:10u}.sd-qs li{display:flex;gap:7u;align-items:center;font-size:12.5u;color:#374151}.sd-qs svg{width:15u;height:15u;flex:none;color:#fff;background:#16a34a;border-radius:50%;padding:2u}
.sd-ask{display:flex;gap:8u;align-items:center;background:#0b0d12;color:#fff;border-radius:12u;padding:8u 12u;font-size:13u;margin-bottom:6u}.sd-ask svg{width:16u;height:16u;flex:none}
.sd-eng{display:grid;grid-template-columns:1fr auto auto;gap:8u;align-items:center;padding:6u 0;border-top:1px solid #f1f3f6;font-size:13.5u}.sd-eng i{font-style:normal;font-size:11.5u;color:#6b7280}.sd-eng b{min-width:44u;text-align:center;border-radius:99px;padding:2u 8u;background:#16a34a;color:#fff;font-size:12.5u}
.gbpd{display:grid;gap:16u}
.gbp-stats{display:grid;grid-template-columns:repeat(4,1fr);gap:12u}.gbp-stats span{background:#fff;border-radius:14u;padding:10u 14u;box-shadow:0 10u 30u rgba(15,23,42,.1),0 0 0 1px #eef0f3;display:grid}
.gbp-stats small{font-size:12u;color:#6b7280}.gbp-stats b{font-size:24u;line-height:1.2}.gbp-stats em{font-style:normal;font-size:12u;font-weight:600;color:#16a34a}
.gbp-main{display:grid;grid-template-columns:1fr 300u;gap:16u}
.gbpd .mapwrap{height:600u}
.gbpd .listing{left:20u;bottom:20u;width:360u}
.gbp-rate{display:flex;align-items:center;gap:6u}.gbp-rate b{font-size:15u}.gbp-rate span,.gbp-stars{display:flex;color:#fbbc04}.gbp-rate svg,.gbp-stars svg{width:15u;height:15u}.gbp-rate small{font-size:13u;color:#6b7280}
.listing .open{font-style:normal;color:#16a34a;font-weight:600}
.gbp-review{position:absolute;left:20u;top:20u;width:330u;background:#fff;border-radius:16u;padding:14u 16u;box-shadow:0 16u 40u rgba(0,0,0,.18)}
.gbp-rv-top{display:flex;align-items:center;gap:9u}.gbp-rv-top>i{width:34u;height:34u;border-radius:50%;background:#7c3aed;color:#fff;font-style:normal;font-size:13u;font-weight:700;display:grid;place-items:center}.gbp-rv-top b{font-size:13.5u;display:block}.gbp-rv-top small{margin-left:auto;font-size:11u;color:#9aa3b2}
.gbp-review>p{font-size:12.5u;line-height:1.5;color:#374151;margin:8u 0}
.gbp-reply{border-left:3u solid var(--accent);background:#f6f8fb;border-radius:0 10u 10u 0;padding:7u 10u}.gbp-reply b{font-size:11.5u}.gbp-reply p{font-size:12u;color:#4b5563}
.gbp-post{background:#fff;border-radius:18u;padding:14u;box-shadow:0 16u 40u rgba(15,23,42,.14),0 0 0 1px #eef0f3;display:flex;flex-direction:column;gap:10u}
.gbp-post-top{display:flex;align-items:center;gap:9u}.gbp-post-top .ad-av{width:36u;height:36u}.gbp-post-top b{font-size:14u;display:block}.gbp-post-top small{font-size:11.5u;color:#6b7280}
.gbp-post .slot{position:relative;height:300u;border-radius:12u;overflow:hidden}.gbp-post .slot>img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.gbp-post p{font-size:13u;line-height:1.5;color:#1f2937}
.gbp-post-btn{align-self:flex-start;background:#1a73e8;color:#fff;font-size:13u;font-weight:600;border-radius:99px;padding:7u 16u}
.gbp-post-meta{display:flex;gap:6u;align-items:center;font-size:11.5u;color:#6b7280;margin-top:auto}.gbp-post-meta svg{width:14u;height:14u}
.aid{display:grid;gap:22u}.aid .aiq{max-width:none}
.aid-row{display:grid;grid-template-columns:1fr 1fr;gap:16u}
.sd-art .tile .lg-t,.gbp-post .tile .lg-t{font-size:14u}.sd-art .tile .lg{max-width:80%;max-height:60%}
.gbpd .listing-top>b{font-size:20u}
.chapter{text-align:center;font-size:18u;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--accent);margin:-38u 0 8u}
.wa-side{display:grid;gap:14u;width:380u}.wa-note{font-size:12.5u;line-height:1.5;color:#4b5563}
.wa-learn{display:grid;grid-template-columns:auto 1fr;gap:6u 10u;align-items:center;margin-top:10u;font-size:12u;color:#374151}.wa-learn i{height:8u;border-radius:99px;background:#eef0f3;position:relative;overflow:hidden}.wa-learn i:after{content:"";position:absolute;inset:0;width:var(--w);background:#25d366;border-radius:inherit}
.wa-req{display:grid;gap:6u}.wa-req span{display:flex;align-items:center;gap:8u;background:#f6f8fb;border-radius:10u;padding:8u 10u;font-size:13u;font-weight:600}.wa-req svg{width:16u;height:16u;color:var(--accent)}
.wa-btns{display:flex;gap:8u;margin:10u 0 8u}.wa-btns em{font-style:normal;font-size:12.5u;font-weight:700;border-radius:99px;padding:6u 16u;border:1.5u solid #d1d5db;color:#374151}.wa-btns em.ok{background:#16a34a;border-color:#16a34a;color:#fff}
.wa-approve small{display:block;font-size:11.5u;line-height:1.4;color:#6b7280}
.callui{height:100%;background:radial-gradient(120% 80% at 50% 0%,#1f2937,#0b0d12);color:#fff;display:flex;flex-direction:column;align-items:center;padding:70u 16u 24u;gap:8u;text-align:center}
.callui small{font-size:12u;opacity:.7;letter-spacing:.06em;text-transform:uppercase}.call-av{width:84u;height:84u;border-radius:50%;background:#fff;display:grid;place-items:center;overflow:hidden;margin-top:8u}.call-av .lg{max-width:70%;max-height:70%;object-fit:contain}.call-av .lg-t{color:var(--brand);font-size:12u}
.callui>b{font-size:18u}.callui>em{font-style:normal;font-size:13u;color:#4ade80}
.wave{display:flex;align-items:center;gap:4u;height:50u;margin:14u 0}.wave i{width:5u;border-radius:3u;background:#4ade80}
.callui p{font-size:13u;line-height:1.45;opacity:.9;background:rgba(255,255,255,.08);border-radius:12u;padding:10u}
.call-end{margin-top:auto;width:52u;height:52u;border-radius:50%;background:#ef4444;display:grid;place-items:center}.call-end svg{width:24u;height:24u;transform:rotate(135deg)}
.call-card{width:360u}.call-row{display:flex;justify-content:space-between;gap:10u;padding:7u 0;border-top:1px solid #f1f3f6;font-size:13u}.call-row span{color:#6b7280}
.call-rec{display:flex;align-items:center;gap:8u;background:#f6f8fb;border-radius:10u;padding:8u 10u;margin:8u 0}.call-rec svg{width:16u;height:16u;color:var(--accent)}.call-rec i{flex:1;height:6u;border-radius:99px;background:linear-gradient(90deg,var(--accent) 35%,#dbe3ee 0)}.call-rec small{font-size:11.5u;color:#6b7280}
.was{text-decoration:line-through;text-decoration-thickness:2.5u;text-decoration-color:#ef4444;color:#9aa3b2;font-weight:500;margin-right:4u}.sk{font-size:.4em;opacity:.28;letter-spacing:-.05em}
.mv{position:relative}.mv-ctl{position:absolute;left:-68px;top:50%;transform:translateY(-50%);display:none;gap:2px}.mv:hover .mv-ctl{display:inline-flex}.mv-ctl button{width:20px;height:20px;border-radius:6px;border:1px solid #cbd5e1;background:#fff;font-size:12px;line-height:1;cursor:pointer;padding:0}.mv-ctl button:disabled{opacity:.3;cursor:default}.mv-ctl .mv-x{color:#dc2626;border-color:#fecaca}.mv-add{list-style:none}.mv-add button{margin-top:4px;font:600 12px/1 inherit;font-family:inherit;color:#2563eb;background:#eff6ff;border:1px dashed #93c5fd;border-radius:6px;padding:5px 9px;cursor:pointer}@media print{.mv-add{display:none}}
.inv-ai li{color:#4b5563}
.investment.dense>.in{grid-template-columns:1fr;padding-top:60u}.investment.dense .inv-phone{display:none}.investment.dense .inv-body{display:block;columns:2;column-gap:56u}.investment.dense .inv-block{break-inside:avoid;margin-bottom:18u}.investment.dense .inv-note{break-inside:avoid}
`;
