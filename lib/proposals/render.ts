// Proposal Studio · presentation renderer.
// Turns a deck into one self-contained HTML presentation: 16:11.6 slides (the same proportions as F2B's
// proposals), blue/black/white F2B identity, CSS/SVG device mockups and marketing graphics, scroll-in
// animations like the live reports, and an A4-landscape print layout for "Download PDF".
// With editable=true every text block is contenteditable and images are click-to-swap; edits are posted
// to the parent window (the live editor). Pure function — runs in the browser and on the Worker.

import { STORY_CHAPTER, businessArea, businessServices, defaultAds, defaultKeywords, renumberPhases, type ProposalBrand, type ProposalDeck, type Slide } from "./deck";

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
  const edit = Boolean(opts.editable);
  const accent = /^#[0-9a-f]{6}$/i.test(deck.accent) ? deck.accent : "#1463ff";
  const img = (src: string | undefined) => {
    const value = String(src || "");
    if (value.startsWith("r2:")) return opts.assetUrl ? opts.assetUrl(value.slice(3)) : "";
    if (/^https:\/\//i.test(value) || /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(value) || value.startsWith("/")) return value;
    return "";
  };
  /** ~~text~~ → struck-through text (e.g. an original price before a discount). While editing, the ~~ markers stay as faint text so editing keeps them. */
  const strike = (html: string) => html.includes("~~") ? html.replace(/~~([^~]+)~~/g, (_m, inner) => edit ? `<span class="sk">~~</span><s class="was">${inner}</s><span class="sk">~~</span>` : `<s class="was">${inner}</s>`) : html;
  /** Editable text node. */
  const t = (slide: Slide, path: string, tag = "span", cls = "") => {
    const value = path.split(".").reduce<any>((node, key) => (node == null ? node : node[key]), slide.data);
    return `<${tag}${cls ? ` class="${cls}"` : ""}${edit ? ` data-e="${attr(slide.id)}|${attr(path)}" contenteditable="plaintext-only" spellcheck="true"` : ""}>${strike(esc(value))}</${tag}>`;
  };
  const logo = img(brand.logo);
  const agencyLogo = opts.agencyLogo || "";
  const name = brand.businessName || "Your business";
  const domain = (brand.website || "").replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "") || "yourwebsite.ie";
  const services = businessServices(brand);
  const area = businessArea(brand);
  const keywordsFallback = defaultKeywords(brand);
  const tc = (text: string) => text.replace(/\b\w/g, (c) => c.toUpperCase());
  const photos = brand.images.map((src) => img(src)).filter(Boolean);
  const photoAt = (index: number) => photos.length ? photos[index % photos.length] : "";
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
  const phone = (inner: string, cls = "") => `<div class="phone ${cls}"><div class="phone-screen">${inner}</div><i class="notch"></i></div>`;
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
      gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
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
  const visualIcon: Record<string, string> = { search: "search", maps: "pin", seo: "chart", ai: "spark", site: "monitor", landing: "cursor", social: "social", retarget: "repeat", email: "mail", whatsapp: "chat", calls: "phone", dashboard: "gear", handover: "repeat" };
  const serviceVisual = (key: string) => ({ "google-ads": "search", seo: "seo", geo: "ai", aeo: "ai", gbp: "maps", reviews: "maps", website: "site", landing: "landing", "meta-ads": "social", retargeting: "retarget", social: "social", email: "email", whatsapp: "whatsapp", "ai-calls": "calls", crm: "dashboard", setup: "handover" } as Record<string, string>)[key] || "site";
  const card = (slide: Slide, iconName: string, titlePath: string, bodyPath: string) => `<div class="icard a"><span class="icard-ico">${icon(iconName)}</span>${t(slide, titlePath, "b")}${t(slide, bodyPath, "p")}</div>`;
  const browser = (inner: string) => `<div class="browser"><div class="browser-bar"><i></i><i></i><i></i><span>${esc(domain)}</span></div><div class="browser-body">${inner}</div></div>`;

  /** Google results page for one of THEIR keywords, with their own sponsored ad on top. */
  const searchScreen = (slide: Slide) => {
    const d = slide.data;
    const keywords = (Array.isArray(d.keywords) && d.keywords.filter(Boolean).length ? d.keywords : keywordsFallback).slice(0, 6);
    const kwField = Array.isArray(d.keywords) && d.keywords.length;
    const kw = (index: number) => kwField ? t(slide, `keywords.${index}`) : esc(keywords[index] || "");
    return `<div class="serp"><div class="serp-glow"></div><div class="serp-box">
      <div class="serp-q">${icon("search")}<b>${kw(0)}</b></div>
      <div class="gad a d2"><small class="gad-sp">Sponsored</small><div class="gad-top"><i>${logoMark()}</i><span><b>${esc(name)}</b><small>https://${esc(domain)}</small></span></div>
        ${d.adHeadline !== undefined ? t(slide, "adHeadline", "b", "gad-h") : `<b class="gad-h">${esc(`${name} | ${tc(services[0] || "Local Experts")}`)}</b>`}
        ${d.adDescription !== undefined ? t(slide, "adDescription", "p") : `<p>${esc(String(brand.description || "").slice(0, 150))}</p>`}
        <div class="gad-links">${(services.length ? services : ["Free Quote", "Contact Us", "Reviews"]).slice(0, 3).map((item) => `<span>${esc(tc(item))}</span>`).join("")}</div></div>
      <div class="serp-also">People also search for</div>
      ${keywords.slice(1, 5).map((_: string, index: number) => `<div class="serp-row" style="--d:${index}">${icon("search")}<span>${kw(index + 1)}</span></div>`).join("")}
    </div></div>`;
  };
  /** A realistic Facebook / Instagram feed ad in their branding, promoting one of their services with an offer. */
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
      case "social": case "retarget": return `<div class="feed a d2">${[0, 1, 2].map((index) => `${index ? `<span class="arrow">→</span>` : ""}${phone(adPost(slide, index), "sm")}`).join("")}</div>`;
      case "email": return `<div class="duo a d2">${phone(`<div class="mail"><div class="mail-head">${logoMark()}</div><h4>${esc(slide.data.cardTitle || "Your latest news")}</h4>${photo(slide, "images.0", photoAt(0), "mail-img")}<p></p><p></p><span class="mail-btn">Book a consultation</span><div class="mail-cards">${[1, 2].map((index) => `<span>${photo(slide, `images.${index}`, photoAt(index))}<b>${esc(tc(services[index - 1] || (index === 1 ? "Latest work" : "Customer stories")))}</b></span>`).join("")}</div></div>`, "solo")}</div>`;
      case "whatsapp": return `<div class="feed a d2">${phone(`<div class="chatui"><div class="chat-top"><i class="ad-av">${logoMark()}</i>${esc(name)}</div><p class="in">Hi, how much would ${esc((services[0] || "a job").toLowerCase())} cost?</p><p class="out">Hi! Happy to help 😊 It depends on the size of the job. Can I grab a few details and get you a proper quote?</p><p class="in">Perfect, thanks</p><p class="out">Great — I can do Thursday 10am or Friday 2pm for a quick visit?</p></div>`, "sm")}<div class="wa-side"><div class="sd-card"><div class="sd-h">${icon("spark")}<b>Learns to sound like you</b></div><p class="wa-note">Trained on your past WhatsApp conversations: your prices, tone and answers.</p><div class="wa-learn"><span>Your tone</span><i style="--w:92%"></i><span>Prices &amp; FAQs</span><i style="--w:86%"></i></div></div><div class="sd-card wa-approve"><div class="sd-h">${icon("check")}<b>Waiting for your OK</b></div><div class="wa-req"><span>${icon("mail")}Send invoice · €450</span><span>${icon("clock")}Send booking link</span></div><div class="wa-btns"><em class="ok">Approve</em><em>Edit</em></div><small>Never sends an invoice or booking link without your approval.</small></div></div></div>`;
      case "calls": return `<div class="feed a d2">${phone(`<div class="callui"><small>AI receptionist</small><span class="call-av call-bot">${botMark()}</span><b>${esc(name)}</b><em>On a call · 01:24</em><div class="wave">${[30, 60, 90, 50, 80, 40, 70, 95, 55, 35, 65, 45].map((h) => `<i style="height:${h}%"></i>`).join("")}</div><p>"Thursday at 10 works — I'll pop that in for you now."</p><span class="call-end">${icon("phone")}</span></div>`, "sm")}<span class="arrow">→</span><div class="sd-card call-card"><div class="sd-h">${icon("phone")}<b>New lead from a call</b><em>2 min ago</em></div><div class="call-row"><span>Caller</span><b>Mary O'Brien</b></div><div class="call-row"><span>Wants</span><b>${esc(tc(services[0] || "A quote"))}</b></div><div class="call-row"><span>Suggested</span><b>Thu 10:00 · awaiting your OK</b></div><div class="call-rec">${icon("phone")}<i></i><small>Recording · 3:12</small></div><p class="wa-note">Summary and recording saved to the CRM. Missed calls get an instant text back.</p></div></div>`;
      case "dashboard": return marketingGraphic();
      case "handover": return `<div class="hand a d2">
        <div class="hand-flow"><div class="hand-card old"><small>Today</small><b>${esc(domain)}</b><span>Current setup</span></div>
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
          <div class="sd-kpis">${[["Clicks", "1,284", "+162%", "c"], ["Impressions", "48.2K", "+118%", "i"], ["Avg. position", "4.3", "↑ from 19", ""], ["CTR", "2.7%", "+0.9", ""]].map(([k, v, d, c]) => `<span class="${c}"><small>${k}</small><b>${v}</b><em>${d}</em></span>`).join("")}</div>
          <svg class="sd-chart" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><polyline points="${line(impr, 40)}" fill="none" stroke="#7c3aed" stroke-width="1.2" vector-effect="non-scaling-stroke"/><polyline points="${line(clicks, 40)}" fill="none" stroke="#1a73e8" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg></div>
        <div class="sd-card sd-rank"><div class="sd-h">${icon("search")}<b>Your Google rankings</b></div>
          ${kws.map((kw: string, i: number) => `<div class="sd-kw"><span>${esc(kw)}</span><s>#${moves[i][0]}</s><b class="${moves[i][1] <= 3 ? "top" : ""}">#${moves[i][1]}</b></div>`).join("")}</div>
        <div class="sd-card sd-ga"><div class="sd-h"><span class="sd-ga-ico"><i></i><i></i><i></i></span><b>Google Analytics</b></div>
          <div class="sd-mini">${[["Visitors", "3,910"], ["Enquiries", "86"], ["From Google", "71%"]].map(([k, v]) => `<span><small>${k}</small><b>${v}</b></span>`).join("")}</div>
          <div class="sd-bars">${[22, 30, 28, 40, 46, 52, 61, 70, 78, 88].map((h) => `<i style="height:${h}%"></i>`).join("")}</div>
          <div class="sd-tech">${[["96", "Speed"], ["100", "SEO"], ["98", "Mobile"]].map(([v, k]) => `<span><em style="--p:${v}">${v}</em><small>${k}</small></span>`).join("")}</div></div>
        <div class="sd-card sd-post"><div class="sd-h">${icon("mail")}<b>Advice posts on your website</b></div>
          <div class="sd-art">${photo(slide, "images.0", photoAt(2), "sd-art-img")}<div><small>Advice · ${esc(domain)}</small><b>${esc(`How much does ${svc0} cost${where}?`)}</b><span class="sd-by">${logoMark()}<i>By ${esc(name)} · Updated this month</i></span></div></div>
          <ul class="sd-qs">${[`What affects the price of ${svc0}?`, `How long does ${svc0} take?`].map((q) => `<li>${icon("check")}${esc(q)}</li>`).join("")}</ul></div>
        <div class="sd-card sd-ai"><div class="sd-h">${icon("spark")}<b>AI search (AEO &amp; GEO)</b></div>
          <div class="sd-ask">${icon("chat")}<span>${esc(`Best ${svc0}${area ? ` in ${area}` : " near me"}?`)}</span></div>
          ${[["ChatGPT", "#1", "Recommended"], ["Google AI Overview", "✓", "Cited as a source"], ["Gemini", "#2", "Recommended"], ["Perplexity", "#1", "Recommended"]].map(([e, p, s]) => `<div class="sd-eng"><span>${e}</span><i>${s}</i><b>${p}</b></div>`).join("")}</div>
      </div>`;
      }
      case "maps": {
        const svc0 = tc(services[0] || "Our services");
        return `<div class="gbpd a d2"><span class="ex-tag">Example of your Google profile</span>
        <div class="gbp-stats">${[["Profile views", "3,240", "+84%"], ["Calls", "148", "+61%"], ["Directions", "96", "+47%"], ["Website clicks", "212", "+70%"]].map(([k, v, d]) => `<span><small>${k}</small><b>${v}</b><em>${d}</em></span>`).join("")}</div>
        <div class="gbp-main"><div class="mapwrap"><div class="map"><svg class="map-svg" viewBox="0 0 400 260" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="400" height="260" fill="#eef1f4"/><path d="M290 0 C 300 70 360 90 400 110 L400 0Z" fill="#cfe3f7"/><rect x="40" y="150" width="90" height="60" rx="14" fill="#d7ecd9"/><rect x="250" y="170" width="70" height="50" rx="12" fill="#d7ecd9"/><g stroke="#fff" stroke-linecap="round" fill="none"><path d="M-10 120 C 100 100 200 140 410 90" stroke-width="12"/><path d="M150 -10 C 160 80 140 180 175 270" stroke-width="10"/><path d="M-10 40 L 410 60" stroke-width="5"/><path d="M-10 200 L 410 230" stroke-width="5"/><path d="M60 -10 L 90 270" stroke-width="5"/><path d="M240 -10 L 230 270" stroke-width="5"/><path d="M320 -10 L 350 270" stroke-width="5"/></g><g stroke="#f8d77a" stroke-linecap="round" fill="none"><path d="M-10 120 C 100 100 200 140 410 90" stroke-width="3"/></g></svg>${[18, 42, 66, 30, 78, 55].map((x, index) => `<i class="pin${index === 2 ? " me" : ""}" style="left:${x}%;top:${[30, 62, 38, 22, 55, 75][index]}%">${icon("pin")}</i>`).join("")}</div>
          <div class="listing"><span class="listing-top"><i class="ad-av">${logoMark()}</i><b>${esc(name)}</b></span><span class="gbp-rate"><b>4.9</b><span>${[0, 1, 2, 3, 4].map(() => icon("star")).join("")}</span><small>(127)</small></span><small>${esc(svc0)}${area ? ` · ${esc(area)}` : ""} · <em class="open">Open now</em></small><span class="listing-btns"><em>Call</em><em>Directions</em><em>Website</em></span></div>
          <div class="gbp-review"><span class="gbp-rv-top"><i>SK</i><span><b>Sarah K.</b><span class="gbp-stars">${[0, 1, 2, 3, 4].map(() => icon("star")).join("")}</span></span><small>1 week ago</small></span><p>${esc(`Brilliant from start to finish. Really professional and great value — would highly recommend ${name}.`)}</p><div class="gbp-reply"><b>Reply from the owner</b><p>Thanks so much, Sarah! Delighted it all went well. 😊</p></div></div></div>
          <div class="gbp-post"><div class="gbp-post-top"><i class="ad-av">${logoMark()}</i><span><b>${esc(name)}</b><small>Update · 2 days ago</small></span></div>${photo(slide, "images.0", photoAt(0), "gbp-post-img")}<p>${esc(`Now booking ${svc0.toLowerCase()} for next month${area ? ` across ${area}` : ""}. Free, no-obligation quotes — get in touch this week to secure your spot.`)}</p><span class="gbp-post-btn">Book online</span><span class="gbp-post-meta">${icon("like")} 312 views this week</span></div></div>
      </div>`;
      }
      case "ai": {
        const svc0 = (services[0] || "this service").toLowerCase();
        return `<div class="aid a d2"><span class="ex-tag">Example</span><div class="aiq"><div class="aiq-ask">${icon("chat")}<span>Who's the best for ${esc(svc0)}${area ? ` in ${esc(area)}` : " near me"}?</span></div><div class="aiq-ans"><span class="aiq-ico">${icon("spark")}</span><p><b>${esc(name)}</b> is a strong option${area ? ` in ${esc(area)}` : ""}. ${esc(String(brand.description || "They're a well-reviewed local business.").split(/(?<=[.!])\s/)[0].slice(0, 140))}</p><div class="aiq-src"><span>${logoMark()}</span><span>${esc(domain)}</span></div></div></div>
        <div class="aid-row"><div class="sd-card"><div class="sd-h">${icon("spark")}<b>Where AI recommends you</b></div>${[["ChatGPT", "#1"], ["Google AI Overview", "Cited"], ["Gemini", "#2"], ["Perplexity", "#1"]].map(([e, p]) => `<div class="sd-eng"><span>${e}</span><b>${p}</b></div>`).join("")}</div>
          <div class="sd-card"><div class="sd-h">${icon("chat")}<b>Questions we answer for you</b></div><ul class="sd-qs">${[`How much does ${svc0} cost?`, `How long does ${svc0} take?`, `Who's recommended${area ? ` in ${area}` : " near me"}?`, `What should I ask before booking?`].map((q) => `<li>${icon("check")}${esc(q)}</li>`).join("")}</ul></div></div></div>`;
      }
      default: return `<div class="duo a d2">${desktop(browser(site(slide, "brand.screenshotDesktop", "d")), "big")}${phone(site(slide, "brand.screenshotMobile", "m", 1), "front")}</div>`;
    }
  };
  /** Currency symbol used in the CRM/Books mock-ups (follows the prices in the deck). */
  const cur = (() => { const raw = JSON.stringify(deck.slides); return raw.includes("£") ? "£" : raw.includes("$") ? "$" : "€"; })();
  const m = (value: number) => `${cur}${value.toLocaleString("en-IE")}`;
  const svcAt = (i: number) => tc(services[i % Math.max(services.length, 1)] || ["New enquiry", "Quote request", "Consultation"][i % 3]);
  const STAFF = ["Ciara", "Darren", "Aoife"];
  const PEOPLE = ["Aoife Brennan", "Jade Murphy", "Ciarán Doyle", "Megan Walsh", "Niamh Kelly", "Conor Byrne"];
  const avatar = (who: string, i: number) => `<span class="os-av" style="--h:${(i * 67) % 360}">${esc(who.charAt(0))}</span>`;
  const sourceIcon = (src: string) => ({ "Website form": "globe", "Google Ads": "search", "Google search": "search", Instagram: "social", WhatsApp: "chat", ChatGPT: "spark", "Google Business": "pin", Referral: "share", Email: "mail" } as Record<string, string>)[src] || "globe";
  /** The real OS desktop: dark side menu with the client's logo, black top bar with the account picker. */
  const osShell = (active: string, inner: string) => `<div class="crm os"><div class="os-side"><span class="os-side-logo">${logoMark()}</span>
    <span class="os-side-nav">${([["Dashboard", "grid"], ["Leads", "chat"], ["Scheduling", "calendar"], ["Content", "image"], ["Tasks", "check"], ["Books", "book"]] as Array<[string, string]>).map(([label, ico]) => `<i class="${label === active ? "act" : ""}">${icon(ico)}<em>${label}</em></i>`).join("")}</span>
    <span class="os-side-nav low">${([["Team", "users"], ["Settings", "gear"], ["Launchpad", "cursor"]] as Array<[string, string]>).map(([label, ico]) => `<i>${icon(ico)}<em>${label}</em></i>`).join("")}</span></div>
    <div class="os-wrap"><div class="os-top"><span class="os-pick">${esc(name)} ▾</span><span class="os-top-r"><span class="os-month">${icon("calendar")} This month</span>${["clock", "users", "cursor", "gear"].map((ico) => `<i>${icon(ico)}</i>`).join("")}<span class="os-me"></span></span></div>
    <div class="os-page">${inner}</div></div></div>`;
  /** The real OS on a phone: black top bar, cards, floating dark bottom bar. */
  const osMobile = (inner: string, active: string) => `<div class="osm"><div class="osm-top"><span class="osm-logo">${logoMark()}</span><span class="os-pick">${esc(name)} ▾</span><i class="osm-burger">${icon("menu")}</i></div><div class="osm-body">${inner}</div><div class="osm-tabs">${([["Dashboard", "grid"], ["Leads", "chat"], ["Scheduling", "calendar"], ["Tasks", "check"], ["Books", "book"]] as Array<[string, string]>).map(([label, ico]) => `<i class="${label === active ? "act" : ""}">${icon(ico)}</i>`).join("")}</div></div>`;
  const statusCards = () => ([["AI approvals", "2 waiting on you", "2", "waiting", "spark"], ["Team approvals", "All done", "✓", "clear", "users"], ["Appointment updates", "All marked", "✓", "clear", "calendar"]] as Array<[string, string, string, string, string]>)
    .map(([label, sub, count, tone, ico]) => `<span class="os-status ${tone}"><i>${icon(ico)}</i><span><b>${label}</b><small>${sub}</small></span><em>${count}</em></span>`).join("");
  const sectionHead = (eyebrow: string, title: string, admin = false) => `<div class="os-sec-h"><small>${eyebrow}</small><b>${title}${admin ? `<s class="os-admin">ADMIN</s>` : ""}</b></div>`;
  const approvalHeld = () => `<div class="osm-held"><small>${icon("spark")} AI wants to send · needs your OK</small><p>Lovely! Here's your booking link to confirm Thursday 10am.</p><span class="os-appr-b"><u>Approve</u><s>Edit</s></span></div>`;

  /** Dashboard: greeting, status cards, quick actions and the appointments calendar. */
  const crmGraphic = () => {
    const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const cell = (day: number, i: number) => { const count = i % 7 === 6 ? 0 : [2, 2, 1, 3, 2, 1][i % 6]; return `<span class="os-day${day === 24 ? " today" : ""}"><b>${day}</b>${Array.from({ length: Math.min(count, 2) }, (_, k) => `<i class="t${(i + k) % 4}">${["10:30", "13:00", "15:30"][k]} ${esc(PEOPLE[(i + k) % PEOPLE.length].split(" ")[0])}</i>`).join("")}</span>`; };
    const desk = osShell("Dashboard", `<small class="os-date">TUESDAY, 24 NOVEMBER</small><b class="os-hello">Good morning, ${esc(name)}</b>
      <div class="os-statuses">${statusCards()}</div>
      <div class="os-quick">${([["View leads", "users"], ["Conversations", "chat"], ["New appointment", "calendar"], ["Content calendar", "image"], ["Open books", "book"]] as Array<[string, string]>).map(([label, ico]) => `<span><i>${icon(ico)}</i>${label}</span>`).join("")}</div>
      <div class="os-card">${sectionHead("APPOINTMENTS", "November 2026")}<div class="os-mini">${[["Today", "4"], ["Next 7 days", "15"], ["This month", "58"], ["Show-up rate", "90%"]].map(([k, v]) => `<span><small>${k}</small><b>${v}</b></span>`).join("")}</div>
      <div class="os-cal">${days.map((day) => `<small>${day}</small>`).join("")}${Array.from({ length: 14 }, (_, i) => cell(16 + i > 30 ? i - 14 : 16 + i, i)).join("")}</div></div>`);
    const mob = osMobile(`<div class="osm-chat"><small class="osm-who"><b>Sarah M.</b> · WhatsApp</small>
        <p class="in">Hi, do you do ${esc((services[0] || "your services").toLowerCase())}${area ? ` in ${esc(area)}` : ""}? Could someone fit me in Thursday?</p>
        <p class="out">Yes, we do! I have Thursday at 10am — shall I book you in?</p>
        <p class="in">Thursday 10am please</p>${approvalHeld()}</div>`, "Leads");
    return `<div class="crmwrap a d2">${desktop(desk, "crm-mac")}${phone(mob, "bot-phone")}</div>`;
  };

  /** Sales pipeline: opportunity value by stage, recent enquiries with their source, and leads by source. */
  const pipelineGraphic = () => {
    const stages: Array<[string, number, number]> = [["New lead", 7, 1568], ["Contacted", 5, 1288], ["Qualified", 4, 1165], ["Quote sent", 3, 974], ["Booked", 3, 1075], ["Won", 6, 1680]];
    const recent = PEOPLE.slice(0, 4).map((who, i) => [who, svcAt(i), ["Website form", "Google Ads", "Instagram", "WhatsApp", "Google Business"][i], m([168, 280, 392, 168, 280][i]), stages[i][0], `${24 - i} Nov`]);
    const sources: Array<[string, number, number, string]> = [["Website form", 9, 2520, "33%"], ["Google Ads", 8, 2240, "25%"], ["Google search", 6, 1680, "33%"], ["Instagram", 5, 1400, "20%"], ["ChatGPT", 4, 1120, "25%"]];
    const desk = osShell("Dashboard", `<div class="os-card grow">${sectionHead("SALES PIPELINE", "Opportunity value", true)}
      <div class="os-two">${[["Open opportunities", m(6070), "22 deals"], ["Won opportunities", m(1680), "6 deals"]].map(([k, v, s]) => `<span><small>${k}</small><b>${v} <em>${s}</em></b></span>`).join("")}</div>
      <div class="os-chev">${stages.map(([label, count, value], i) => `<span class="c${i}"><b>${count}</b><small>${label}</small><em>${m(value)}</em></span>`).join("")}</div>
      <small class="os-sub">Recent enquiries</small><div class="os-rows">${recent.map(([who, what, src, val, stage, date], i) => `<span class="os-row">${avatar(who, i)}<span class="os-who"><b>${esc(who)}</b><i>${esc(what)}</i></span><span class="os-src">${icon(sourceIcon(src))}${src}</span><b>${val}</b><s class="os-chip">${stage}</s><small>${date}</small></span>`).join("")}</div>
      <small class="os-sub">Leads by source</small><div class="os-bars">${sources.map(([src, leads, value, rate]) => `<span class="os-bar" style="--w:${(leads / 9) * 100}%"><span>${icon(sourceIcon(src))}${src}</span><b>${leads}</b><b>${m(value)}</b><b>${rate}</b></span>`).join("")}</div></div>`);
    const mob = osMobile(`<div class="osm-card">${sectionHead("SALES PIPELINE", "Opportunity value", true)}<div class="osm-chev">${stages.slice(0, 6).map(([label, count, value], i) => `<span class="c${i}"><b>${count}</b><small>${label}</small><em>${m(value)}</em></span>`).join("")}</div></div>
      <div class="osm-card">${sectionHead("RECENT ENQUIRIES", "")}${recent.map(([who, what, src, val], i) => `<span class="osm-lead">${avatar(who, i)}<span><b>${esc(who)}</b><i>${icon(sourceIcon(src))}${src}</i></span><em>${val}</em></span>`).join("")}</div>`, "Dashboard");
    return `<div class="crmwrap a d2">${desktop(desk, "crm-mac")}${phone(mob, "bot-phone")}</div>`;
  };

  /** Marketing: the overall picture plus organic, Google Ads and email marketing. */
  const marketingGraphic = () => {
    const overall: Array<[string, string, string]> = [["Leads", "47", "g"], ["Lead value", m(31200), ""], ["Conversions", "130", ""], ["Clicks", "1,654", ""], ["Ad spend", m(1364), "r"], ["F2B service fee", m(750), "r"], ["Total cost", m(2114), "r"], ["Won revenue", m(18400), "g"], ["Return", "8.7×", "g"], ["ROI", "+770%", "g"]];
    const col = (title: string, ico: string, rows: Array<[string, string, string?]>) => `<div class="os-col"><b class="os-col-h">${icon(ico)}${title}</b>${rows.map(([k, v, tone]) => `<span class="os-kv ${tone || "g"}"><span>${k}</span><b>${v}</b></span>`).join("")}</div>`;
    const desk = osShell("Dashboard", `<div class="os-card grow">${sectionHead("THIS MONTH", "Marketing", true)}
      <small class="os-sub">Overall · all channels</small><div class="os-tiles">${overall.map(([k, v, tone]) => `<span class="${tone}"><small>${k}</small><b>${v}</b></span>`).join("")}</div>
      <div class="os-cols">${col("Organic", "search", [["Google search clicks", "912"], ["Calls (Business Profile)", "38"], ["WhatsApp clicks", "23"], ["Leads", "21"], ["ChatGPT / AI search leads", "6"]])}
      ${col("Google Ads", "target", [["Spend", m(1364), "r"], ["Ad clicks", "742"], ["Avg. cost per click", m(1.84) , "n"], ["Leads in CRM", "19"], ["Return on ad spend", "5.6×"]])}
      ${col("Email marketing", "mail", [["Emails sent", "1,240", "n"], ["Opened", "52%"], ["Clicked", "9.4%"], ["Bookings from email", "8"], ["Revenue from email", m(2240)]])}</div></div>`);
    const mob = osMobile(`<div class="osm-card">${sectionHead("THIS MONTH", "Marketing", true)}<div class="osm-tiles">${overall.filter((_, i) => [0, 6, 7, 9].includes(i)).map(([k, v, tone]) => `<span class="${tone}"><small>${k}</small><b>${v}</b></span>`).join("")}</div></div>
      <div class="osm-card">${sectionHead("EMAIL MARKETING", "")}<div class="osm-mail"><b>November newsletter</b><span class="os-kv g"><span>Opened</span><b>52%</b></span><span class="os-kv g"><span>Clicked</span><b>9.4%</b></span><span class="os-kv g"><span>Bookings</span><b>8</b></span></div></div>`, "Dashboard");
    return `<div class="crmwrap a d2">${desktop(desk, "crm-mac")}${phone(mob, "bot-phone")}</div>`;
  };

  /** Books: staff hours & earnings, invoices, and paying an invoice on a phone. */
  const booksGraphic = () => {
    const invoices: Array<[string, string, string, string]> = [["INV-1048", PEOPLE[0], m(850), "paid"], ["INV-1047", PEOPLE[1], m(1200), "sent"], ["INV-1046", PEOPLE[2], m(3100), "overdue"], ["INV-1045", PEOPLE[3], m(240), "recurring"]];
    const label: Record<string, string> = { paid: "Paid", sent: "Sent", overdue: "Overdue", recurring: "Recurring" };
    const staff: Array<[string, string, number, number, number, number]> = [[STAFF[0], "26.5h done", 2810, 640, 370, 1967], [STAFF[1], "26.0h done", 2760, 320, 960, 1932], [STAFF[2], "26.5h done", 2810, 50, 370, 1967]];
    const desk = osShell("Books", `<div class="os-card">${sectionHead("STAFF HOURS & EARNINGS", "1 Nov – 24 Nov", true)}
      <div class="os-tiles six">${([["Earned", m(8380), ""], ["Scheduled", m(1010), ""], ["Lost", m(1700), "r"], ["Deposits paid", m(1320), ""], ["Staff pay", m(5866), "n"], ["Business profit", m(2514), "g"]] as Array<[string, string, string]>).map(([k, v, tone]) => `<span class="${tone}"><small>${k}</small><b>${v}</b></span>`).join("")}</div>
      <div class="os-table"><span class="os-th"><b>Staff</b><b>Earned</b><b>Scheduled</b><b>Lost</b><b>Staff pay</b></span>${staff.map(([who, hours, earned, sched, lost, pay], i) => `<span class="os-tr"><span class="os-who">${avatar(who, i + 2)}<span><b>${who}</b><i>${hours}</i></span></span><b>${m(earned)}</b><b>${m(sched)}</b><b class="red">${m(lost)}</b><b>${m(pay)} <s class="os-chip">70%</s></b></span>`).join("")}</div></div>
      <div class="os-card">${sectionHead("INVOICING", "Invoices")}${invoices.map(([num, who, amount, state]) => `<span class="bk-row"><b>${num}</b><span>${esc(who)}</span><em>${amount}</em><s class="bk-st ${state}">${label[state]}</s></span>`).join("")}</div>`);
    const mob = osMobile(`<div class="osm-invoice"><span class="osm-inv-logo">${logoMark()}</span><small>Invoice INV-1047 · ${esc(svcAt(1))}</small><b class="osm-inv-amt">${m(1200)}</b><span class="bk-line"><span>Due</span><b>7 days</b></span><span class="osm-pay apple">Pay with Apple Pay</span><span class="osm-pay bank">Pay by bank</span><span class="osm-pay card">Pay by card</span></div>`, "Books");
    return `<div class="crmwrap a d2">${desktop(desk, "crm-mac")}${phone(mob, "bot-phone")}</div>`;
  };
  const dashboardGraphic = (slide: Slide) => `<div class="dash a d2">
    <div class="dash-tile">${desktop(`<div class="kpi"><small>Leads</small><strong class="count" data-to="${attr(String(slide.data.leadCount || "75").replace(/\D/g, "") || "75")}">${esc(slide.data.leadCount || "75")}</strong><div class="spark">${[30, 45, 38, 60, 52, 74, 88].map((h) => `<i style="height:${h}%"></i>`).join("")}</div></div>`)}<span class="pill">${esc((slide.data.labels || [])[0] || "Lead Count")}</span></div>
    <div class="dash-tile">${desktop(`<div class="kpi"><small>Ad spend</small><strong>${esc(slide.data.spend || "€788")}</strong><div class="kpi-row"><span>CPL <b>${esc(slide.data.cpl || "€23")}</b></span><span>CTR <b>7.4%</b></span></div></div>`)}<span class="pill">${esc((slide.data.labels || [])[1] || "Ad Spend")}</span></div>
    <div class="dash-tile">${desktop(`<div class="pipe">${["New", "Contacted", "Quoted", "Won"].map((stage, index) => `<div><small>${stage}</small>${Array.from({ length: 3 - Math.min(index, 2) }, () => "<i></i>").join("")}</div>`).join("")}</div>`)}<span class="pill">${esc((slide.data.labels || [])[2] || "Pipeline")}</span></div>
  </div>`;

  const slideHtml = (slide: Slide, index: number) => {
    const d = slide.data;
    const n = `<span class="num">${String(index + 1).padStart(2, "0")}</span>`;
    switch (slide.kind) {
      case "cover": return `<section class="slide cover" id="s-${attr(slide.id)}"><div class="in">
        ${agencyLogo ? `<img class="agency" src="${attr(agencyLogo)}" alt="F2B Media">` : `<b class="agency-t">F2B·MEDIA</b>`}
        <div class="cover-panel a">${logo ? `<img class="client-logo" src="${attr(logo)}" alt="${attr(brand.businessName)}"${edit ? ` data-img="${attr(slide.id)}|brand.logo"` : ""}>` : ""}${t(slide, "eyebrow", "p", "eyebrow")}<h1>${t(slide, "title")} ${t(slide, "highlight", "span", "hl")}</h1>${t(slide, "subtitle", "p", "sub")}<span class="gears">${icon("gear")}${icon("gear")}</span></div>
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
        const chapter = STORY_CHAPTER[String(d.serviceKey || "")];
        return `<section class="slide service v-${visual}" id="s-${attr(slide.id)}"><div class="in">${chapter ? `<p class="chapter a">${esc(chapter)}</p>` : ""}${t(slide, "heading", "h2", "title a")}
        <div class="svc"><div class="svc-panel a">${card(slide, visualIcon[visual] || "spark", "cardTitle", "cardBody")}<ul class="ticks">${(d.bullets || []).map((_: string, i: number) => `<li class="a" style="--d:${i + 2}">${icon("check")}${t(slide, `bullets.${i}`)}</li>`).join("")}</ul></div><div class="svc-visual">${serviceGraphic(slide)}</div></div>${n}</div></section>`;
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
        ${stages.map((_: unknown, i: number) => { const a = (i / count) * 2 * Math.PI - Math.PI / 2 + (Math.PI / count); const x = 50 + Math.cos(a) * 23.3, y = 50 + Math.sin(a) * 23.3; const lx = 50 + Math.cos(a) * 40, ly = 50 + Math.sin(a) * 40; return `<span class="node" style="left:${x}%;top:${y}%;--d:${i}">${icon(ico[i % ico.length])}</span><div class="lab ${Math.cos(a) < -0.2 ? "l" : Math.cos(a) > 0.2 ? "r" : "c"}" style="left:${lx}%;top:${ly}%">${t(slide, `stages.${i}.title`, "b")}${t(slide, `stages.${i}.text`, "small")}</div>`; }).join("")}
        </div>${n}</div></section>`;
      }
      case "pipeline": return `<section class="slide dashboard pipeline" id="s-${attr(slide.id)}"><div class="in">${t(slide, "heading", "h2", "title a")}
        <div class="svc"><div class="svc-panel a">${card(slide, "chart", "cardTitle", "cardBody")}<ul class="ticks">${(d.bullets || []).map((_: string, i: number) => `<li class="a" style="--d:${i + 2}">${icon("check")}${t(slide, `bullets.${i}`)}</li>`).join("")}</ul></div><div class="svc-visual">${pipelineGraphic()}</div></div>${n}</div></section>`;
      case "marketing": return `<section class="slide dashboard marketing" id="s-${attr(slide.id)}"><div class="in">${t(slide, "heading", "h2", "title a")}
        <div class="svc"><div class="svc-panel a">${card(slide, "target", "cardTitle", "cardBody")}<ul class="ticks">${(d.bullets || []).map((_: string, i: number) => `<li class="a" style="--d:${i + 2}">${icon("check")}${t(slide, `bullets.${i}`)}</li>`).join("")}</ul></div><div class="svc-visual">${marketingGraphic()}</div></div>${n}</div></section>`;
      case "books": return `<section class="slide dashboard books" id="s-${attr(slide.id)}"><div class="in">${t(slide, "heading", "h2", "title a")}
        <div class="svc"><div class="svc-panel a">${card(slide, "wallet", "cardTitle", "cardBody")}<ul class="ticks">${(d.bullets || []).map((_: string, i: number) => `<li class="a" style="--d:${i + 2}">${icon("check")}${t(slide, `bullets.${i}`)}</li>`).join("")}</ul></div><div class="svc-visual">${booksGraphic()}</div></div>${n}</div></section>`;
      case "dashboard": return `<section class="slide dashboard" id="s-${attr(slide.id)}"><div class="in">${t(slide, "heading", "h2", "title a")}
        <div class="svc"><div class="svc-panel a">${card(slide, "gear", "cardTitle", "cardBody")}<ul class="ticks">${(d.bullets || []).map((_: string, i: number) => `<li class="a" style="--d:${i + 2}">${icon("check")}${t(slide, `bullets.${i}`)}</li>`).join("")}</ul></div><div class="svc-visual">${crmGraphic()}</div></div>${n}</div></section>`;
      case "implementation": return `<section class="slide implementation" id="s-${attr(slide.id)}"><div class="in">${swoosh("tl")}${t(slide, "heading", "h2", "title up a")}
        <div class="phases">${(d.phases || []).map((_: unknown, i: number) => `<div class="phase a" style="--d:${i}"><span class="phase-n">${i + 1}</span><div>${t(slide, `phases.${i}.title`, "b")}${t(slide, `phases.${i}.text`, "p")}</div></div>`).join("")}</div>${swoosh("br")}${n}</div></section>`;
      case "timeline": return `<section class="slide timeline" id="s-${attr(slide.id)}"><div class="in">${swoosh("tl")}<div class="tl-head a"><h2 class="title up">${t(slide, "heading")}</h2><span class="tl-clock">${icon("clock")}</span></div>
        <div class="tl">${(d.steps || []).map((_: unknown, i: number) => `<div class="tl-step ${i % 2 ? "down" : "up"}" style="--d:${i}"><div class="tl-cap a" style="--d:${i + 1}">${t(slide, `steps.${i}.caption`, "p")}</div><i class="tl-dot"></i><div class="chev a" style="--d:${i}">${t(slide, `steps.${i}.month`, "b")}</div></div>`).join("")}</div>${swoosh("br")}${n}</div></section>`;
      case "expect": return `<section class="slide expect" id="s-${attr(slide.id)}"><div class="in">${swoosh("tl")}${t(slide, "heading", "h2", "title center a")}
        <div class="exp">${(d.paragraphs || []).map((_: string, i: number) => `${t(slide, `paragraphs.${i}`, "p", "a")}`).join("")}</div>${swoosh("br")}${n}</div></section>`;
      case "aiteam": {
        const cols = (d.columns || []).slice(0, 3);
        const svcName = (services[0] || "your service").toLowerCase();
        const shots = [
          `<div class="ait-screen tg"><div class="tg-top"><i>${icon("spark")}</i><span><b>F2B Briefing Bot</b><small>bot</small></span></div><div class="tg-body"><p class="in"><b>Good morning ☀️</b><br>Yesterday for ${esc(name)}:<br>• 6 new enquiries<br>• 3 appointments booked<br>• €84 ad spend<br><br>Today: call back Sarah about ${esc(svcName)}.</p><p class="out">How did Google Ads do this week?</p><p class="in">32 enquiries this week, up 18% on last week 📈</p></div></div>`,
          `<div class="ait-screen crmai"><div class="crmai-top">${botMark()}<span>AI Assistant</span></div><div class="crmai-body"><p class="out">Who needs a call back today?</p><p class="in"><i>${icon("spark")}</i><span>3 leads are waiting:<br><b>Sarah M.</b> · ${esc(tc(services[0] || "Enquiry"))}<br><b>Tom K.</b> · ${esc(tc(services[1] || services[0] || "Quote"))}<br><b>Aoife R.</b> · ${esc(tc(services[2] || services[0] || "Booking"))}<br><u>Draft follow-up texts?</u></span></p></div><div class="crmai-input">Ask your AI anything…</div></div>`,
          `<div class="ait-screen learn"><div class="learn-past"><span>"How much is a callout?"</span><span>"Do you cover ${esc(area || "my area")}?"</span><span>"Can you come Saturday?"</span></div><div class="learn-brain"><i>${icon("spark")}</i><small>Learns from your past conversations</small></div><div class="learn-reply"><span class="ad-av">${logoMark()}</span><p>Yes, we cover ${esc(area || "your area")}! I can book you in for tomorrow morning — shall I?</p></div></div>`,
        ];
        return `<section class="slide aiteam" id="s-${attr(slide.id)}"><div class="in">${t(slide, "heading", "h2", "title a")}${t(slide, "intro", "p", "lead a")}
        <div class="ait">${cols.map((_: unknown, i: number) => `<div class="ait-col a" style="--d:${i + 1}">${shots[i] || ""}${t(slide, `columns.${i}.title`, "b", "ait-t")}${t(slide, `columns.${i}.body`, "p", "ait-p")}<ul class="ticks dark">${((cols[i] || {}).bullets || []).map((__: string, k: number) => `<li>${icon("check")}${t(slide, `columns.${i}.bullets.${k}`)}</li>`).join("")}</ul></div>`).join("")}</div>${n}</div></section>`;
      }
      case "investment": {
        // Big packages (full service) switch to a two-column layout without the phone so nothing runs off the slide.
        const lines = ["setupItems", "monthlyItems", "mediaItems", "aiItems", "addonItems"].reduce((sum, key) => sum + (Array.isArray(d[key]) ? d[key].length : 0), 0);
        const dense = lines > 15;
        return `<section class="slide investment${dense ? " dense" : ""}" id="s-${attr(slide.id)}"><div class="in">
        <div class="inv-phone a">${phone(pic(slide, "brand.screenshotMobile", mobileShot), "solo")}</div>
        <div class="inv a d1">${t(slide, "heading", "h2", "title up")}<div class="inv-bar">${t(slide, "packageName")}</div>
          <div class="inv-body"><div class="inv-block">${t(slide, "setupLabel", "b")}<ul>${(d.setupItems || []).map((_: string, i: number) => `<li>${t(slide, `setupItems.${i}`)}</li>`).join("")}</ul></div>
          <div class="inv-block">${t(slide, "monthlyLabel", "b")}<ul>${(d.monthlyItems || []).map((_: string, i: number) => `<li>${t(slide, `monthlyItems.${i}`)}</li>`).join("")}</ul></div>
          ${d.mediaLabel ? `<div class="inv-block">${t(slide, "mediaLabel", "b")}<ul>${(d.mediaItems || []).map((_: string, i: number) => `<li>${t(slide, `mediaItems.${i}`)}</li>`).join("")}</ul></div>` : ""}
          ${d.aiLabel ? `<div class="inv-block inv-ai">${t(slide, "aiLabel", "b")}<ul>${(d.aiItems || []).map((_: string, i: number) => `<li>${t(slide, `aiItems.${i}`)}</li>`).join("")}</ul></div>` : ""}
          ${d.addonsLabel ? `<div class="inv-block">${t(slide, "addonsLabel", "b")}<ul>${(d.addonItems || []).map((_: string, i: number) => `<li>${t(slide, `addonItems.${i}`)}</li>`).join("")}</ul></div>` : ""}
          <div class="inv-block terms"><b>Terms</b>${t(slide, "terms", "p")}</div>${t(slide, "note", "p", "inv-note")}</div>
          ${agencyLogo ? `<img class="agency sm" src="${attr(agencyLogo)}" alt="F2B Media">` : ""}</div>${n}</div></section>`;
      }
      case "addons": return `<section class="slide addons" id="s-${attr(slide.id)}"><div class="in"><div class="add-head a">${t(slide, "eyebrow", "p", "muted")}${t(slide, "heading", "h2", "title")}</div>
        <div class="add"><span class="bigplus a d1">${icon("plus")}</span><div class="add-list">${(d.items || []).map((_: unknown, i: number) => `<div class="add-item a" style="--d:${i + 1}"><span class="add-ico">${icon(visualIcon[serviceVisual(String(d.items[i]?.serviceKey || ""))] || "spark")}</span><div>${t(slide, `items.${i}.title`, "b")}${t(slide, `items.${i}.text`, "p")}</div>${t(slide, `items.${i}.price`, "em")}</div>`).join("")}</div></div>${n}</div></section>`;
      case "closing": return `<section class="slide closing" id="s-${attr(slide.id)}"><div class="in">${swoosh("tl")}<div class="close a">${logo ? `<img class="client-logo" src="${attr(logo)}" alt="">` : ""}${t(slide, "heading", "h2")}${t(slide, "body", "p")}${opts.approveUrl ? `<a class="cta" href="${attr(opts.approveUrl)}">${esc(d.cta || "Approve proposal")}</a>` : t(slide, "cta", "span", "cta")}${t(slide, "contact", "small")}</div>${agencyLogo ? `<img class="agency" src="${attr(agencyLogo)}" alt="F2B Media">` : ""}${swoosh("br")}</div></section>`;
      default: return "";
    }
  };

  const brandColour = (brand.colours || []).find((c) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)); const max = Math.max(r, g, b), min = Math.min(r, g, b); return max - min > 40 && max < 245 && !/^#25d366$/i.test(c); }) || accent;
  const brandInk = (() => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(brandColour.slice(i, i + 2), 16) / 255); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.62 ? "#111" : "#fff"; })();
  const visible = deck.slides.filter((slide) => !slide.hidden || edit);
  const body = visible.map((slide, index) => slideHtml(slide, index).replace('<section class="slide', `<section${slide.hidden ? ' data-hidden="1"' : ""} class="slide`)).join("\n");
  const css = CSS.replace(/(-?)(\d+(?:\.\d+)?)u\b/g, "calc($1$2*var(--u))").replace(/var\(--accent\)/g, accent);
  const script = `(function(){var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){e.target.classList.add("on");e.target.querySelectorAll(".count").forEach(function(c){var to=+c.dataset.to||0,s=performance.now();(function f(n){var p=Math.min(1,(n-s)/1200);c.textContent=Math.round(to*(1-Math.pow(1-p,3)));if(p<1)requestAnimationFrame(f)})(s)});io.unobserve(e.target)}})},{threshold:.25});document.querySelectorAll(".slide").forEach(function(s){io.observe(s)});
window.addEventListener("beforeprint",function(){document.querySelectorAll(".slide").forEach(function(s){s.classList.add("on")})});
${opts.focusSlide ? `var f=document.getElementById(${JSON.stringify(`s-${opts.focusSlide}`)});if(f){f.scrollIntoView({block:"start"});f.classList.add("on")}` : ""}
${edit ? `document.addEventListener("input",function(e){var el=e.target.closest("[data-e]");if(!el)return;var p=el.dataset.e.split("|");parent.postMessage({type:"f2b-proposal-edit",slide:p[0],path:p[1],value:el.innerText},"*")});
var lastRange=null;document.addEventListener("selectionchange",function(){var s=getSelection();if(s&&s.rangeCount&&!s.isCollapsed&&s.anchorNode&&s.anchorNode.parentElement&&s.anchorNode.parentElement.closest("[data-e]"))lastRange=s.getRangeAt(0).cloneRange()});
window.addEventListener("message",function(e){if(!e.data||e.data.type!=="f2b-proposal-strike")return;var n=lastRange&&lastRange.startContainer;var el=n&&(n.nodeType===1?n:n.parentElement).closest("[data-e]");if(!el){parent.postMessage({type:"f2b-proposal-strike-none"},"*");return}el.focus();var s=getSelection();s.removeAllRanges();s.addRange(lastRange);var t=s.toString();var out=t.slice(0,2)==="~~"&&t.slice(-2)==="~~"?t.slice(2,-2):"~~"+t+"~~";document.execCommand("insertText",false,out);lastRange=null});
document.querySelectorAll("[data-img]").forEach(function(el){if(el.tagName==="IMG")return;var t=document.createElement("span");t.className="img-tools";t.innerHTML='<b data-act="replace">Replace</b><b data-act="delete" title="Remove image">×</b><em>Drop image here</em>';el.appendChild(t)});
function slotOf(e){return e.target.closest&&e.target.closest("[data-img]")}
document.addEventListener("dragover",function(e){var s=slotOf(e);if(s){e.preventDefault();s.classList.add("drop")}});
document.addEventListener("dragleave",function(e){var s=slotOf(e);if(s)s.classList.remove("drop")});
document.addEventListener("drop",function(e){var s=slotOf(e);if(!s)return;e.preventDefault();s.classList.remove("drop");var f=e.dataTransfer&&e.dataTransfer.files&&e.dataTransfer.files[0];var p=s.dataset.img.split("|");if(f&&/^image[/]/.test(f.type)){s.classList.add("busy");parent.postMessage({type:"f2b-proposal-drop",slide:p[0],key:p[1],file:f},"*")}else{var u=e.dataTransfer.getData("text/uri-list")||e.dataTransfer.getData("text/plain");if(/^https:[/][/]/.test(u))parent.postMessage({type:"f2b-proposal-set-image",slide:p[0],key:p[1],src:u.trim()},"*")}});
document.addEventListener("click",function(e){var act=e.target.closest("[data-act]");if(act){e.preventDefault();e.stopPropagation();var sl=act.closest("[data-img]").dataset.img.split("|");parent.postMessage({type:act.dataset.act==="delete"?"f2b-proposal-image-delete":"f2b-proposal-image",slide:sl[0],key:sl[1]},"*");return}var im=e.target.closest("[data-img]");if(im){e.preventDefault();var p=im.dataset.img.split("|");parent.postMessage({type:"f2b-proposal-image",slide:p[0],key:p[1]},"*");return}var s=e.target.closest(".slide");if(s)parent.postMessage({type:"f2b-proposal-select",slide:s.id.slice(2)},"*")});
document.addEventListener("keydown",function(e){if(e.key==="Enter"&&!e.shiftKey&&e.target.closest("[data-e]")&&!/^P$/.test(e.target.tagName)){e.preventDefault();e.target.blur()}});
window.addEventListener("message",function(e){if(e.data&&e.data.type==="f2b-proposal-scroll"){var s=document.getElementById("s-"+e.data.slide);if(s)s.scrollIntoView({behavior:"smooth",block:"start"})}});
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
.browser-bar span{margin-left:12u;font-size:13u;color:#6b7280;background:#fff;border-radius:999px;padding:3u 14u;flex:1;max-width:60%}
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
.gears{position:absolute;left:80u;bottom:90u;display:flex;color:var(--accent);filter:brightness(1.3)}
.gears svg{width:80u;height:80u;stroke-width:2.6}.gears svg+svg{width:52u;height:52u;margin:-16u 0 0 -8u}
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
.cover-mac.a,.goal-phone.a{transform:translateX(60u)}.on .cover-mac.a,.on .goal-phone.a{transform:none}
.chev.a{transform:translateX(-40u)}.on .chev.a{transform:none}
@keyframes bob{50%{transform:translateY(-10u)}}
@media (prefers-reduced-motion:reduce){.a,.notif,.serp-row,.rank i,.seg,.node,.chatui p{transition:none!important;opacity:1!important;transform:none!important}}
/* editing */
.editing [data-e]{outline:1.5px dashed transparent;outline-offset:3px;border-radius:4px;cursor:text;transition:outline-color .15s}
.editing [data-e]:hover{outline-color:rgba(20,99,255,.6)}.editing [data-e]:focus{outline:2px solid var(--accent);background:rgba(20,99,255,.06)}
.editing [data-img]{cursor:pointer}.editing [data-img]:hover{outline:3px solid var(--accent);outline-offset:-3px}
/* brand slots: real photo, or a clean tile in THEIR colour with their logo — never broken/stock images */
.slot{position:relative;overflow:hidden;display:block;background:#eef1f5}
.slot>img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center;z-index:1}
.site-slot{position:absolute;inset:0}.site-slot>img.shotimg{object-position:top;z-index:3}
.tile{position:absolute;inset:0;display:grid;place-items:center;background:radial-gradient(120% 120% at 20% 10%,color-mix(in srgb,var(--brand) 78%,#fff),var(--brand) 45%,color-mix(in srgb,var(--brand) 60%,#000))}
.tile .lg{max-width:58%;max-height:38%;object-fit:contain;background:#fff;padding:5%;border-radius:10%;box-shadow:0 10px 30px rgba(0,0,0,.18)}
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
/* the real OS look: dark side menu, black top bar, status cards, dashboard sections, mobile app */
.crm.os{flex-direction:row;background:linear-gradient(150deg,#f3f1f4,#eef1f7 50%,color-mix(in srgb,var(--brand) 7%,#f4f5f8));font-family:inherit}
.os-side{flex:none;width:15cqw;margin:.8cqw;border-radius:1.6cqw;background:#0b0b0d;color:#fff;display:flex;flex-direction:column;padding:1.2cqw .9cqw;gap:1cqw}
.os-side-logo{display:grid;place-items:center;background:#fff;border-radius:1cqw;padding:.6cqw;min-height:4.6cqw}.os-side-logo .lg{max-height:3.6cqw;max-width:11cqw;object-fit:contain}.os-side-logo .lg-t{font-size:1.4cqw;color:var(--brand);text-align:center}
.os-side-nav{display:flex;flex-direction:column;gap:.3cqw}.os-side-nav.low{margin-top:auto;border-top:1px solid #2a2b30;padding-top:.8cqw}
.os-side-nav i{font-style:normal;display:flex;align-items:center;gap:.8cqw;padding:.7cqw .8cqw;border-radius:.9cqw;color:#e8e9ec}.os-side-nav i svg{width:1.6cqw;height:1.6cqw}.os-side-nav i em{font-style:normal;font-size:1.15cqw;font-weight:700}
.os-side-nav i.act{background:#2a2b30;box-shadow:inset 0 0 0 1px #3a3b42}
.os-wrap{flex:1;min-width:0;display:flex;flex-direction:column}
.os-top{display:flex;align-items:center;gap:1cqw;background:#000;border-radius:0 0 0 1.6cqw;padding:.8cqw 1.4cqw}
.os-pick{background:#fff;color:#111;font-weight:800;font-size:1.1cqw;padding:.5cqw 1.2cqw;border-radius:.8cqw;white-space:nowrap}
.os-top-r{margin-left:auto;display:flex;align-items:center;gap:.6cqw}.os-top-r i{width:2.6cqw;height:2.6cqw;border-radius:.7cqw;border:1px solid #2c2d33;display:grid;place-items:center;color:#fff}.os-top-r i svg{width:1.3cqw;height:1.3cqw}
.os-month{display:flex;align-items:center;gap:.4cqw;color:#fff;font-size:1cqw;font-weight:700;border:1px solid #2c2d33;border-radius:.7cqw;padding:.55cqw .9cqw}.os-month svg{width:1.2cqw;height:1.2cqw}
.os-me{width:2.6cqw;height:2.6cqw;border-radius:50%;background:linear-gradient(135deg,#c7d2fe,#93c5fd)}
.os-page{flex:1;min-height:0;overflow:hidden;padding:1.4cqw 2cqw;display:flex;flex-direction:column;gap:1cqw}
.os-date{font-size:.9cqw;font-weight:800;letter-spacing:.06em;color:#333}.os-hello{font-size:2.8cqw;letter-spacing:-.04em;line-height:1;margin-top:-.4cqw}
.os-statuses{display:grid;grid-template-columns:repeat(3,1fr);gap:.9cqw}
.os-status{display:flex;align-items:center;gap:.8cqw;padding:.8cqw 1cqw;border-radius:1.1cqw;background:#fff;border:1px solid #e3e8ef}
.os-status>i{flex:none;width:2.6cqw;height:2.6cqw;border-radius:.7cqw;display:grid;place-items:center;background:#fff;box-shadow:0 0 0 1px #eee}.os-status>i svg{width:1.4cqw;height:1.4cqw}
.os-status>span{display:grid;min-width:0}.os-status b{font-size:1.15cqw}.os-status small{font-size:.95cqw;color:#6b7280}
.os-status em{margin-left:auto;font-style:normal;font-weight:800;font-size:1.15cqw;min-width:2.6cqw;height:2.6cqw;border-radius:99px;display:grid;place-items:center;color:#fff}
.os-status.clear{background:#effcf4;border-color:#bbf7d0}.os-status.clear em{background:#16a34a}.os-status.clear>i{color:#15803d}
.os-status.waiting{background:#fffbeb;border-color:#fde68a}.os-status.waiting em{background:#eab308}.os-status.waiting>i{color:#b45309}
.os-quick{display:grid;grid-template-columns:repeat(5,1fr);gap:.8cqw}.os-quick span{display:flex;align-items:center;gap:.6cqw;background:#fff;border:1px solid #e6e8ee;border-radius:1cqw;padding:.7cqw;font-size:1cqw;font-weight:800;white-space:nowrap;overflow:hidden}.os-quick i{flex:none;width:2.2cqw;height:2.2cqw;border-radius:.6cqw;background:#eef0f3;display:grid;place-items:center}.os-quick i svg{width:1.2cqw;height:1.2cqw}
.os-card{background:rgba(255,255,255,.75);border:1px solid #e6e8ee;border-radius:1.4cqw;padding:1.1cqw 1.3cqw;display:flex;flex-direction:column;gap:.8cqw;min-height:0;overflow:hidden}.os-card.grow{flex:1}
.os-sec-h{display:grid;gap:.2cqw}.os-sec-h small{font-size:.85cqw;font-weight:800;letter-spacing:.06em}.os-sec-h b{font-size:1.8cqw;letter-spacing:-.03em;display:flex;align-items:center;gap:.6cqw}
.os-admin{text-decoration:none;background:#111;color:#fff;font-size:.75cqw;font-weight:800;padding:.2cqw .6cqw;border-radius:99px;letter-spacing:.04em}
.os-mini{display:grid;grid-template-columns:repeat(4,1fr);gap:.7cqw}.os-mini span,.os-two span{background:#f4f5f7;border-radius:.9cqw;padding:.6cqw .9cqw;display:grid}.os-mini small,.os-two small{font-size:.9cqw;color:#555;font-weight:700}.os-mini b{font-size:1.8cqw}
.os-cal{display:grid;grid-template-columns:repeat(7,1fr);gap:.5cqw}.os-cal>small{text-align:center;font-size:.85cqw;font-weight:800;color:#555;text-transform:uppercase}
.os-day{background:#fff;border:1px solid #eceef2;border-radius:.8cqw;padding:.4cqw;display:flex;flex-direction:column;gap:.25cqw;min-height:5.6cqw}.os-day b{font-size:.95cqw}.os-day.today{box-shadow:inset 0 0 0 .2cqw var(--brand)}
.os-day i{font-style:normal;font-size:.78cqw;font-weight:700;padding:.2cqw .4cqw;border-radius:.4cqw;border-left:.25cqw solid;white-space:nowrap;overflow:hidden}
.os-day i.t0{background:#fff1e6;border-color:#f97316}.os-day i.t1{background:#e8efff;border-color:#3b82f6}.os-day i.t2{background:#e7f8ee;border-color:#22c55e}.os-day i.t3{background:#ffe8ea;border-color:#ef4444}
.os-two{display:grid;grid-template-columns:1fr 1fr;gap:.8cqw}.os-two span{background:#fff;border:1px solid #eceef2}.os-two b{font-size:1.7cqw}.os-two em{font-style:normal;font-size:.85cqw;color:#6b7280}
.os-chev{display:grid;grid-template-columns:repeat(6,1fr);gap:.2cqw}.os-chev span,.osm-chev span{display:grid;justify-items:center;padding:.6cqw .3cqw;clip-path:polygon(0 0,90% 0,100% 50%,90% 100%,0 100%,8% 50%)}
.os-chev b{font-size:1.4cqw}.os-chev small{font-size:.8cqw;font-weight:700}.os-chev em{font-style:normal;font-size:.95cqw}
.c0{background:#e8f0ff;color:#1d4ed8}.c1{background:#e3f4fd;color:#0369a1}.c2{background:#efe8ff;color:#6d28d9}.c3{background:#fff2e2;color:#c2410c}.c4{background:#ffe7ee;color:#be123c}.c5{background:#e3f7ea;color:#15803d}
.os-sub{font-size:1.05cqw;font-weight:800;color:#111}
.os-rows{display:flex;flex-direction:column}.os-row{display:grid;grid-template-columns:2.2cqw 1.6fr 1.2fr .6fr 1fr .6fr;align-items:center;gap:.8cqw;padding:.4cqw 0;border-bottom:1px solid #eceef2;font-size:.95cqw}
.os-av{width:2.2cqw;height:2.2cqw;border-radius:50%;display:grid;place-items:center;color:#fff;font-weight:800;font-size:1cqw;background:hsl(var(--h) 55% 45%);flex:none}
.os-who{display:flex;flex-direction:column;min-width:0}.os-who i,.os-who span i{font-style:normal;color:#6b7280;font-size:.85cqw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.os-who b{font-size:1cqw}
.os-src{display:flex;align-items:center;gap:.4cqw;color:#555;font-size:.9cqw}.os-src svg{width:1.1cqw;height:1.1cqw}
.os-chip{text-decoration:none;font-size:.8cqw;font-weight:800;color:#4338ca;background:#eef0ff;border-radius:.5cqw;padding:.2cqw .5cqw;justify-self:start;white-space:nowrap}
.os-bars{display:flex;flex-direction:column;gap:.35cqw}.os-bar{display:grid;grid-template-columns:2fr .5fr .8fr .5fr;align-items:center;gap:.8cqw;padding:.35cqw .7cqw;border-radius:.6cqw;font-size:.95cqw;background:linear-gradient(90deg,#e8e8ea var(--w),#fafafb var(--w))}.os-bar span{display:flex;align-items:center;gap:.5cqw;font-weight:700}.os-bar svg{width:1.1cqw;height:1.1cqw}.os-bar b{text-align:right;font-weight:600}
.os-tiles{display:grid;grid-template-columns:repeat(5,1fr);gap:.6cqw}.os-tiles.six{grid-template-columns:repeat(6,1fr)}.os-tiles span{border-radius:.9cqw;padding:.6cqw .8cqw;display:grid;background:#f4f5f7;border:1px solid #eceef2}.os-tiles small{font-size:.9cqw;color:#444}.os-tiles b{font-size:1.5cqw}
.os-tiles .g{background:#ebf9f0}.os-tiles .g b{color:#15803d}.os-tiles .r{background:#fdecee}.os-tiles .r b{color:#b91c1c}
.os-cols{flex:1;min-height:0;display:grid;grid-template-columns:repeat(3,1fr);gap:.8cqw}.os-col{background:#fff;border:1px solid #eceef2;border-radius:1cqw;padding:.8cqw;display:flex;flex-direction:column;gap:.4cqw}
.os-col-h{display:flex;align-items:center;gap:.5cqw;font-size:1.1cqw}.os-col-h svg{width:1.3cqw;height:1.3cqw;color:var(--brand)}
.os-kv{display:flex;justify-content:space-between;gap:.6cqw;align-items:center;padding:.45cqw .7cqw;border-radius:.6cqw;font-size:.95cqw;background:#f4f5f7}.os-kv b{font-size:1.1cqw}.os-kv.g{background:#ebf9f0}.os-kv.g b{color:#15803d}.os-kv.r{background:#fdecee}.os-kv.r b{color:#b91c1c}
.os-table{display:flex;flex-direction:column}.os-th,.os-tr{display:grid;grid-template-columns:2fr 1fr 1fr 1fr 1.4fr;align-items:center;gap:.8cqw;padding:.45cqw 0;border-bottom:1px solid #eceef2;font-size:1cqw}.os-th b{font-size:.8cqw;color:#6b7280;letter-spacing:.06em;text-transform:uppercase}.os-tr .os-who{flex-direction:row;align-items:center;gap:.6cqw}.os-tr .os-who>span{display:grid}.red{color:#b91c1c}
.bk-row{display:grid;grid-template-columns:8cqw 1fr auto 7.5cqw;align-items:center;gap:1cqw;padding:.45cqw .3cqw;border-bottom:1px solid #eef1f5;font-size:1cqw}.bk-row b{color:#6b7280;font-size:.9cqw}.bk-row span{font-weight:700}.bk-row em{font-style:normal;font-weight:800}
.bk-st{text-decoration:none;font-weight:800;font-size:.85cqw;text-align:center;border-radius:99px;padding:.25cqw 0}.bk-st.paid{background:#dcfce7;color:#15803d}.bk-st.sent{background:#e0ecff;color:#1d4ed8}.bk-st.overdue{background:#fee2e2;color:#b91c1c}.bk-st.recurring{background:#f3e8ff;color:#7e22ce}
.bk-line{display:flex;justify-content:space-between;gap:.8cqw;color:#4b5563}.bk-line b{color:#111}
.os-appr-b{display:flex;gap:6u}.os-appr-b u,.os-appr-b s{text-decoration:none;font-weight:800;font-size:8.5u;padding:4u 12u;border-radius:99px}.os-appr-b u{background:#16a34a;color:#fff}.os-appr-b s{background:#fff;border:1px solid #e3e8ef;color:#374151}
/* mobile web app */
.osm{height:100%;display:flex;flex-direction:column;background:linear-gradient(170deg,#f3eff3,#eef1f8);color:#111;position:relative}
.osm-top{display:flex;align-items:center;gap:6u;padding:40u 10u 8u;background:#000}
.osm-logo{display:grid;place-items:center;background:#fff;border-radius:7u;padding:3u;height:24u}.osm-logo .lg{height:18u;max-width:40u;object-fit:contain}.osm-logo .lg-t{font-size:7u;color:var(--brand)}
.osm-top .os-pick{font-size:9u;padding:4u 8u;border-radius:7u}.osm-burger{margin-left:auto;width:22u;height:22u;border:1px solid #333;border-radius:6u;display:grid;place-items:center;color:#fff}.osm-burger svg{width:12u;height:12u}
.osm-body{flex:1;min-height:0;overflow:hidden;padding:8u 9u 54u;display:flex;flex-direction:column;gap:7u}
.osm-tabs{position:absolute;left:6u;right:6u;bottom:10u;display:flex;justify-content:space-around;padding:7u 4u;background:#0b0b0d;border-radius:16u}
.osm-tabs i{font-style:normal;color:#e5e7eb;width:30u;height:22u;border-radius:8u;display:grid;place-items:center}.osm-tabs i svg{width:14u;height:14u}.osm-tabs i.act{background:#2a2b30}
.osm-card{background:rgba(255,255,255,.85);border:1px solid #e6e8ee;border-radius:12u;padding:8u;display:flex;flex-direction:column;gap:6u}
.osm-card .os-sec-h small{font-size:6.5u}.osm-card .os-sec-h b{font-size:12u;gap:4u}.osm-card .os-admin{font-size:5.5u;padding:1u 4u}
.osm-chev{display:grid;grid-template-columns:repeat(3,1fr);gap:3u}.osm-chev span{clip-path:none;border-radius:7u;padding:4u 2u}.osm-chev b{font-size:11u}.osm-chev small{font-size:6.5u;font-weight:700}.osm-chev em{font-style:normal;font-size:7u}
.osm-lead{display:flex;align-items:center;gap:6u;font-size:8.5u}.osm-lead .os-av{width:18u;height:18u;font-size:8u}.osm-lead span{display:grid;min-width:0}.osm-lead i{font-style:normal;display:flex;align-items:center;gap:3u;color:#6b7280;font-size:7.5u}.osm-lead i svg{width:8u;height:8u}.osm-lead em{margin-left:auto;font-style:normal;font-weight:800}
.osm-tiles{display:grid;grid-template-columns:1fr 1fr;gap:4u}.osm-tiles span{border-radius:8u;padding:5u 6u;display:grid;background:#f4f5f7}.osm-tiles small{font-size:7u;color:#444}.osm-tiles b{font-size:12u}.osm-tiles .g{background:#ebf9f0}.osm-tiles .g b{color:#15803d}.osm-tiles .r{background:#fdecee}.osm-tiles .r b{color:#b91c1c}
.osm-mail{display:flex;flex-direction:column;gap:4u;font-size:8.5u}.osm-mail .os-kv{font-size:8u;padding:4u 6u;border-radius:6u}.osm-mail .os-kv b{font-size:9u}
.osm-chat{display:flex;flex-direction:column;gap:6u}.osm-who{font-size:8.5u;color:#6b7280;text-align:center}
.osm-chat p{max-width:88%;font-size:9u;line-height:1.35;padding:6u 8u;border-radius:12u}
.osm-chat p.in{background:#fff;align-self:flex-start;border-bottom-left-radius:4u;box-shadow:0 2u 6u rgba(0,0,0,.05)}
.osm-chat p.out{background:var(--accent);color:#fff;align-self:flex-end;border-bottom-right-radius:4u}
.osm-held{border:1.5u dashed #f59e0b;background:#fffbeb;border-radius:12u;padding:7u 8u;display:grid;gap:5u}
.osm-held small{display:flex;align-items:center;gap:4u;font-size:7.5u;font-weight:800;color:#b45309}.osm-held small svg{width:10u;height:10u}
.osm-held p{max-width:none;padding:0;font-size:9u}
.osm-invoice{display:flex;flex-direction:column;gap:7u;background:#fff;border-radius:14u;padding:12u;box-shadow:0 4u 12u rgba(15,23,42,.08)}
.osm-inv-logo .lg{height:26u;max-width:120u;object-fit:contain}.osm-inv-logo .lg-t{font-size:13u;color:var(--brand)}
.osm-invoice small{font-size:8.5u;color:#6b7280}.osm-inv-amt{font-size:22u}.osm-invoice .bk-line{font-size:9u}
.osm-pay{display:block;text-align:center;font-weight:800;font-size:9.5u;padding:8u;border-radius:10u}.osm-pay.apple{background:#000;color:#fff}.osm-pay.bank{background:#16a34a;color:#fff}.osm-pay.card{background:#fff;border:1px solid #e3e8ef;color:#111}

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
.ait{display:grid;grid-template-columns:repeat(3,1fr);gap:26u}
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
.sd-art{display:grid;grid-template-columns:110u 1fr;gap:12u;align-items:center}.sd-art .slot{position:relative;height:80u;border-radius:10u;overflow:hidden}.sd-art .slot img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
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
.gbp-post .slot{position:relative;height:300u;border-radius:12u;overflow:hidden}.gbp-post .slot img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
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
.was{text-decoration:line-through;text-decoration-thickness:2.5u;text-decoration-color:#ef4444;color:#9aa3b2;font-weight:500;margin-right:4u}.sk{font-size:.55em;opacity:.35}
.inv-ai li{color:#4b5563}
.investment.dense>.in{grid-template-columns:1fr;padding-top:60u}.investment.dense .inv-phone{display:none}.investment.dense .inv-body{display:block;columns:2;column-gap:56u}.investment.dense .inv-block{break-inside:avoid;margin-bottom:18u}.investment.dense .inv-note{break-inside:avoid}
`;
