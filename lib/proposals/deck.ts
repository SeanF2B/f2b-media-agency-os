// Proposal Studio · deck model.
// A proposal is a list of slides. Each slide has a kind (which layout/graphic it uses) and plain editable
// text data. buildDeck() always produces a complete, valid deck from the proposal inputs and the catalogue;
// AI copy (when available) is merged on top, so a failed or partial AI reply never breaks a proposal.
// Pure module: used by the API, the public share page and the in-browser live editor.

import { SERVICE_CATALOGUE, catalogueByKey, type CatalogueService } from "./catalogue";

export type SlideKind = "adcampaign" | "offers" | "aiteam" | "books" | "pipeline" | "marketing" | "cover" | "goal" | "audience" | "findings" | "service" | "examples" | "cycle" | "dashboard" | "implementation" | "timeline" | "expect" | "investment" | "addons" | "closing";
export type Slide = { id: string; kind: SlideKind; hidden?: boolean; data: Record<string, any> };
/** "appointments" = booked by appointment (tattoo, salon, clinic…); "jobs" = quoted jobs (trades, building, cleaning…). */
export type BusinessModel = "appointments" | "jobs";
export type ProposalDeck = { version: 1; accent: string; slides: Slide[]; model?: BusinessModel };

export type ProposalBrand = {
  businessName: string; website: string; logo: string; colours: string[];
  description: string; services: string; areas: string; audience: string;
  screenshotDesktop: string; screenshotMobile: string; images: string[];
  /** Instagram handle found on their website (no @). */
  instagram?: string;
  /** The client's real domain, shown on slides when the website read is a preview (e.g. *.workers.dev). */
  displayDomain?: string;
};
export type ProposalSource = { id: string; label: string; kind: "audit" | "report" | "notes" | "crm" | "upload"; text: string };
export type ProposalUpload = { id: string; name: string; kind: string; size: number; image: boolean };
export type ProposalInputs = {
  goal: string; audience: string; discoveryNotes: string; requirements: string; instructions: string;
  startMonth: string; currency: string; terms: string; sources: ProposalSource[];
  /** Monthly AI credits estimate shown on the Investment slide, e.g. "€20–€40". Empty = worked out from the services. */
  aiCredits?: string;
  /** Appointment-based or job-based business. Empty = worked out from the business. */
  businessModel?: BusinessModel | "";
  /** Google Ads campaigns set in the brief (one slide each). Empty = worked out from their services. */
  campaigns?: Array<{ name: string; budget: string; keywords: string; negatives: string }>;
};
/** wasSetupFee / wasMonthlyFee: the original price, shown struck through when it's higher than the price offered (a discount). */
export type SelectedService = { key: string; setupFee: number; monthlyFee: number; addon: boolean; wasSetupFee?: number; wasMonthlyFee?: number };
/** Appointment-based or job-based: the brief's choice, else guessed from the business name, services and description. */
export function businessModelOf(inputs: Partial<ProposalInputs> | undefined, brand: Partial<ProposalBrand> | undefined): BusinessModel {
  if (inputs?.businessModel === "appointments" || inputs?.businessModel === "jobs") return inputs.businessModel;
  const text = `${brand?.businessName || ""} ${brand?.services || ""} ${brand?.description || ""}`.toLowerCase();
  return /tattoo|\bink\b|pierc|salon|hair|barber|beauty|make-?up|\bmua\b|nail|lash|brow|\bspa\b|massage|clinic|dental|dentist|physio|therap|aesthetic|botox|gym|fitness|personal train|coach|photograph|\bvet\b|optician|tutor|groom/.test(text) ? "appointments" : "jobs";
}
/** Copy that depends on appointment-based vs job-based (used when the AI hasn't written its own). */
export function modelCopy(key: string, model: BusinessModel): { summary: string; deliverables: string[] } | null {
  const appt = model === "appointments";
  const trigger = appt ? "as soon as an appointment is marked complete" : "as soon as a job is marked won";
  if (key === "gbp") return { summary: "Weekly Google Business posts and fresh photos keep your Maps listing active, and we keep your hours, services and links up to date, so you're the business locals call first.", deliverables: ["Weekly Google Business posts", "Photos of your latest work", "Hours, services & links kept up to date", appt ? "Booking button set up" : "Quote request button set up"] };
  if (key === "reviews") return { summary: `AI asks for a Google review ${appt ? "as soon as an appointment is marked Showed" : "as soon as a job is marked won"}, follows up if they forget, and sends unhappy customers to you first. More 5-star reviews boost your SEO.`, deliverables: [appt ? "Asks after every appointment" : "Asks after every won job", "Unhappy customers come to you first", "AI replies to every review", "More reviews boost your SEO"] };
  if (key === "ai-calls") return { summary: `No more voicemail. When you can't get to the phone, our AI receptionist picks up, takes the caller's details, answers common questions and ${appt ? "books a consultation or arranges a call back" : "books a site visit or arranges a call back"}.`, deliverables: ["Picks up calls you miss", appt ? "Books consultations or call backs" : "Books site visits or call backs", "Call notes & recordings in your CRM", "No more lost voicemails"] };
  return null;
}
/** GEO and AEO were merged into one service: an old AEO pick becomes GEO (once). */
export function mergeAeo<T extends { key: string }>(services: T[]): T[] {
  const hasGeo = services.some((item) => item.key === "geo");
  let added = false;
  return services.flatMap((item) => { if (item.key !== "aeo") return [item]; if (hasGeo || added) return []; added = true; return [{ ...item, key: "geo" }]; });
}
/** Rough monthly AI usage (credits) for the services picked, as a low–high range in the agency currency. */
export function estimateAiCredits(keys: string[]): [number, number] {
  const per: Record<string, number> = { whatsapp: 20, "ai-calls": 40, seo: 10, geo: 5, aeo: 5, social: 10, email: 5, reviews: 5, "google-ads": 5, crm: 5 };
  const low = 10 + keys.reduce((sum, key) => sum + (per[key] || 0), 0);
  const round = (value: number) => Math.round(value / 5) * 5;
  return [round(low), round(low * 2)];
}
/** "~~€597~~ €497" when discounted, otherwise "€497". ~~text~~ renders as struck-through text on the slides. */
/** "€150 setup + €47/month", "usage credits", "included" — setup and monthly both shown when charged. */
export function feeText(setup: number, monthly: number, usage: boolean | undefined, currency: string, wasMonthly?: number, from = false) {
  const parts: string[] = [];
  if (setup > 0) parts.push(`${money(setup, currency)} setup`);
  if (monthly > 0 || (wasMonthly || 0) > 0) parts.push(`${from ? "From " : ""}${priceWithWas(monthly, wasMonthly, currency)}/month`);
  else if (usage) parts.push("usage credits");
  return parts.join(" + ") || "included";
}
export function priceWithWas(now: number, was: number | undefined, currency: string) {
  const fmt = (value: number) => money(value, currency);
  return was && was > now ? `~~${fmt(was)}~~ ${fmt(now)}` : fmt(now);
}

export const SLIDE_KINDS: Array<{ kind: SlideKind; label: string; hint: string }> = [
  { kind: "cover", label: "Cover", hint: "Welcome slide with their website on a desktop" },
  { kind: "goal", label: "Goal", hint: "What we're setting out to achieve" },
  { kind: "service", label: "Service", hint: "One service with a branded example" },
  { kind: "timeline", label: "Project timeline", hint: "Month-by-month roadmap" },
  { kind: "dashboard", label: "CRM & AI assistant", hint: "Their CRM dashboard, pipeline and AI bot" },
  { kind: "pipeline", label: "Leads & sources", hint: "Opportunity value by stage, recent enquiries and where leads come from" },
  { kind: "marketing", label: "Marketing results", hint: "Overall results, organic, Google Ads and email marketing" },
  { kind: "books", label: "Books, invoicing & payslips", hint: "Invoices, income & expenses, tax estimate and payslips" },
  { kind: "aiteam", label: "Your AI team", hint: "Telegram briefing bot, CRM assistant and Conversation AI" },
  { kind: "cycle", label: "Marketing cycle", hint: "How the chosen services work together, from being found to being booked" },
  { kind: "offers", label: "Offer ads (quarterly)", hint: "Limited-time offer ads on Instagram and Facebook" },
  { kind: "adcampaign", label: "Google Ads campaign", hint: "One campaign: keywords we watch, search terms, negatives and bid changes" },
  { kind: "investment", label: "Investment", hint: "Pricing summary" },
  { kind: "addons", label: "Optional add-ons", hint: "Extras not included" },
  { kind: "closing", label: "Next steps", hint: "Closing slide and call to action" },
];

const sid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10));
const money = (value: number, currency: string) => {
  const symbol = currency === "GBP" ? "£" : currency === "USD" ? "$" : "€";
  return `${symbol}${Math.round(value).toLocaleString("en-IE")}`;
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function monthsFrom(start: string, count: number) {
  const [y, m] = /^\d{4}-\d{2}$/.test(start) ? start.split("-").map(Number) : [new Date().getFullYear(), new Date().getMonth() + 2];
  return Array.from({ length: count }, (_, index) => MONTHS[(m - 1 + index) % 12]);
}
const first = (text: string, fallback: string) => (String(text || "").trim() || fallback);

/** AI copy shape — every field is plain text; merged onto the deterministic deck. */
export type AiCopy = {
  coverEyebrow: string; coverTitle: string; coverHighlight: string; coverSubtitle: string;
  goalHeading: string; goal: string;
  audienceHeading: string; audience: string[];
  findingsIntro: string; findings: Array<{ title: string; detail: string }>;
  services: Array<{ key: string; heading: string; cardTitle: string; cardBody: string; bullets: string[]; labels: string[] }>;
  phases: Array<{ title: string; text: string }>;
  timeline: Array<{ caption: string }>;
  expectHeading: string; expect: string[];
  closingHeading: string; closing: string;
  /** What people type into Google to find this business (their services + area), e.g. "boiler repair dublin". */
  keywords: string[];
  searchAd: { headline: string; description: string };
  /** Example Meta/Instagram ads: each promotes one of THEIR services with an offer. */
  ads: Array<{ service: string; primaryText: string; headline: string; offer: string; cta: string }>;
};

const F2B_SERVICE_NAMES = /^(google ads|seo|geo|aeo|google business profile|gbp|meta ads|facebook ads|retargeting|social media( management)?|email( marketing)?|website( design)?|landing pages?|cro|crm|whatsapp)$/i;
const titleCase = (text: string) => text.replace(/\b\w/g, (c) => c.toUpperCase());
/** The business's OWN services (never F2B's), from the extracted services field or their description. */
export function businessServices(brand: Pick<ProposalBrand, "services" | "description">): string[] {
  const listed = String(brand.services || "").split(/[,\n;•|]+/).map((item) => item.trim()).filter((item) => item && !F2B_SERVICE_NAMES.test(item));
  if (listed.length) return listed.slice(0, 8);
  const industry = industryServices(`${(brand as { businessName?: string }).businessName || ""} ${brand.description || ""}`);
  const match = String(brand.description || "").match(/(?:provides?|offers?|specialis\w* in|delivers?|does|for)\s+(.+?)(?:\s+(?:across|in|throughout|for|to)\s+[A-Z]|[.!]|$)/);
  const found = match ? match[1].split(/,|\band\b|&/).map((item) => item.trim().replace(/^(?:all|professional|expert|reliable)\s+/i, "")).filter((item) => item.length > 2 && item.length < 40).slice(0, 6) : [];
  return found.length >= 2 ? found : industry.length ? industry : found;
}
/** Sensible services for the trade when the website/brief lists none, so slides never fall back to "a job". */
export function industryServices(text: string): string[] {
  const t = text.toLowerCase();
  const table: Array<[RegExp, string[]]> = [
    [/tattoo|\bink\b/, ["Custom tattoos", "Fine line tattoos", "Cover-up tattoos", "Piercings"]],
    [/pierc/, ["Piercings", "Ear piercing", "Jewellery"]],
    [/barber/, ["Haircuts", "Skin fades", "Beard trims"]],
    [/hair|salon/, ["Cut & blow-dry", "Colour", "Balayage", "Treatments"]],
    [/make-?up|\bmua\b/, ["Bridal makeup", "Occasion makeup", "Makeup lessons"]],
    [/nail/, ["Gel nails", "Nail extensions", "Manicures"]],
    [/lash|brow/, ["Lash extensions", "Brow lamination", "Lash lift"]],
    [/beauty|aesthetic|skin clinic/, ["Facials", "Skin treatments", "Consultations"]],
    [/dental|dentist/, ["Check-ups", "Teeth whitening", "Invisalign"]],
    [/physio/, ["Physiotherapy", "Sports massage", "Injury rehab"]],
    [/massage|\bspa\b/, ["Massage", "Spa treatments", "Gift vouchers"]],
    [/gym|fitness|personal train/, ["Personal training", "Classes", "Memberships"]],
    [/roof/, ["Roof repairs", "New roofs", "Flat roofs", "Gutters"]],
    [/plumb|heating|boiler/, ["Boiler service", "Heating repairs", "Bathrooms"]],
    [/electric/, ["Rewiring", "Fuse boards", "EV chargers"]],
    [/handyman|maintenance/, ["Repairs", "Painting", "Odd jobs"]],
    [/clean/, ["Power washing", "Window cleaning", "Gutter cleaning"]],
    [/interior|kitchen|renovat/, ["Kitchens", "Renovations", "Fitted wardrobes"]],
  ];
  for (const [re, list] of table) if (re.test(t)) return list;
  return [];
}
export function businessArea(brand: Pick<ProposalBrand, "areas" | "description">): string {
  const area = String(brand.areas || "").split(/[,\n;]/)[0].trim();
  if (area && area.length > 2) return area;
  return String(brand.description || "").match(/(?:across|in|throughout|serving)\s+((?:County |Co\. )?[A-Z][a-z]+(?:\s[A-Z][a-z]+)?)/)?.[1] || "";
}
/** Fallback search keywords from their services + area. */
export function defaultKeywords(brand: ProposalBrand): string[] {
  const area = businessArea(brand).toLowerCase();
  const services = businessServices(brand).map((item) => item.toLowerCase());
  const base = services.length ? services : [String(brand.businessName || "local service").toLowerCase()];
  const out = base.flatMap((service) => [area ? `${service} ${area}` : service, `${service} near me`]);
  return [...new Set(out)].slice(0, 6);
}
export function defaultAds(brand: ProposalBrand) {
  const services = businessServices(brand);
  const area = businessArea(brand);
  const picks = (services.length ? services : ["Our services"]).slice(0, 3);
  while (picks.length < 3) picks.push(picks[picks.length - 1]);
  const offers = ["Free quote in 24 hours", "10% off your first job", "Limited slots this month"];
  const ctas = ["Get Quote", "Book Now", "Learn More"];
  return picks.map((service, index) => ({
    service: titleCase(service),
    primaryText: index === 0 ? `Need ${service.toLowerCase()}${area ? ` in ${area}` : ""}? ${brand.businessName || "We"} can help — fast, friendly and fully sorted.` : index === 1 ? `${titleCase(service)} done right, first time. Trusted by homeowners${area ? ` across ${area}` : ""}.` : `Planning ${service.toLowerCase()}? Talk to the local team at ${brand.businessName || "our team"}.`,
    headline: titleCase(service) + (area ? ` · ${area}` : ""),
    offer: offers[index],
    cta: ctas[index],
  }));
}

/** Negative keywords that suit the trade (so the campaign slides look like real account work). */
function tradeNegatives(text: string): string[] {
  const t = text.toLowerCase();
  if (/tattoo|\bink\b/.test(t)) return ["tattoo removal", "temporary tattoo", "tattoo jobs", "tattoo course", "henna", "free"];
  if (/hair|salon|barber/.test(t)) return ["hairdressing course", "salon jobs", "at home kit", "wholesale", "free", "diy"];
  if (/make-?up|\bmua\b|beauty|lash|brow|nail/.test(t)) return ["course", "jobs", "products", "wholesale", "free", "diy"];
  if (/roof|plumb|electric|clean|handyman|interior|kitchen|renovat|build/.test(t)) return ["jobs", "apprenticeship", "course", "diy", "wholesale", "free"];
  return ["jobs", "course", "free", "diy", "wholesale", "training"];
}
/** Google Ads, one slide per campaign: the keywords we watch, search terms we act on, negatives and bid changes. */
/** Default campaigns for the brief: one per main service. */
export function defaultCampaigns(brand: ProposalBrand, currency = "EUR"): Array<{ name: string; budget: string; keywords: string; negatives: string }> {
  const area = businessArea(brand).toLowerCase();
  const list = businessServices(brand).slice(0, 3);
  const negatives = tradeNegatives(`${brand.businessName} ${brand.description} ${brand.services}`).join(", ");
  return (list.length ? list : ["Main services"]).map((svc, i) => {
    const s = svc.toLowerCase().replace(/([^s])s$/, "$1");
    return { name: titleCase(svc), budget: `${money([15, 10, 8][i] || 8, currency)}/day`, keywords: [area ? `${s} ${area}` : s, `${s} near me`, `best ${s}${area ? ` ${area}` : ""}`, `${s} prices`].join(", "), negatives };
  });
}
export function campaignsData(brand: ProposalBrand, model: BusinessModel = "jobs", currency = "EUR", brief?: ProposalInputs["campaigns"]): Array<Record<string, any>> {
  const area = businessArea(brand);
  const camps = (Array.isArray(brief) && brief.filter((c) => c && String(c.name || "").trim()).length ? brief.filter((c) => c && String(c.name || "").trim()) : defaultCampaigns(brand, currency)).slice(0, 8);
  const appt = model === "appointments";
  const services = businessServices(brand);
  const desc = String(brand.description || "").split(/(?<=[.!])\s+/)[0].slice(0, 90);
  const rating = String(brand.description || "").match(/(\d(?:\.\d)?)\s*★?\s*(?:stars?\s*)?from\s*([\d,]+\+?)\s*(?:Google\s*)?reviews/i);
  return camps.map((camp, i) => {
    const svc = String(camp.name).trim();
    const s = svc.toLowerCase().replace(/([^s])s$/, "$1");
    const split = (v: string) => String(v || "").split(/[,\n]+/).map((x) => x.trim()).filter(Boolean);
    const kw = split(camp.keywords).length ? split(camp.keywords).slice(0, 6) : [area ? `${s} ${area.toLowerCase()}` : s, `${s} near me`, `best ${s}`, `${s} prices`];
    const negatives = split(camp.negatives).slice(0, 8);
    return {
      campaignKey: `c${i + 1}`,
      eyebrow: "Google Ads campaign",
      heading: `${titleCase(svc)} campaign`,
      budget: String(camp.budget || `${money(10, currency)}/day`),
      ad: {
        url: "",
        headline: `${titleCase(svc)}${area ? ` in ${area}` : ""} | ${brand.businessName || "Book today"}`.slice(0, 90),
        desc: `${desc || `${titleCase(svc)} by a friendly local team.`} ${appt ? "Book your consultation online today." : "Get your free quote today."}`.slice(0, 160),
        callouts: (appt ? ["Walk-ins welcome", "Book online", rating ? `${rating[1]}★ from ${rating[2]} reviews` : "Friendly team", area ? `Local to ${area}` : "Open 7 days"] : ["Free quotes", "Fully insured", rating ? `${rating[1]}★ from ${rating[2]} reviews` : "Local team", area ? `Serving ${area}` : "Fast response"]).join(" · "),
        sitelinks: appt
          ? [{ t: "Book a consultation", d: "Pick a time that suits you" }, { t: `${titleCase(svc)} gallery`, d: "See our latest work" }, { t: "Prices", d: "Clear, upfront pricing" }, { t: "Reviews", d: "What our clients say" }]
          : [{ t: "Get a free quote", d: "Reply within the hour" }, { t: "Our work", d: "Recent jobs near you" }, { t: titleCase(services[1] || "Services"), d: "Everything we do" }, { t: "Reviews", d: "What customers say" }],
      },
      goal: appt ? "Bookings & enquiries" : "Calls & quote requests",
      keywords: kw.slice(0, 4).map((k, j) => ({ k, pos: ["1.4", "1.8", "2.1", "2.6"][j], trend: ["▲", "▲", "■", "▼"][j] })),
      terms: [
        { term: `${s} ${area ? area.toLowerCase() : "near me"} price`, clicks: "14", action: "Added as keyword" },
        { term: `${s} open today`, clicks: "9", action: "Added as keyword" },
        { term: negatives[0] || `free ${s}`, clicks: "6", action: "Added as negative" },
        { term: negatives[2] || `${s} jobs`, clicks: "3", action: "Added as negative" },
      ],
      negatives: negatives.slice(0, 6),
      fromBrief: Array.isArray(brief) && brief.length > 0,
      bids: [
        { label: "Mobile", value: "+15%" },
        { label: area ? `Within 10km of ${area}` : "Close to you", value: "+20%" },
        { label: appt ? "Evenings & weekends" : "Weekday mornings", value: "+10%" },
        { label: "Late night (11pm–6am)", value: "−40%" },
      ],
      weekly: "Every week we check search terms, add negatives, move budget to what books and test new ads.",
    };
  });
}
export function buildDeck(input: {
  brand: ProposalBrand; inputs: ProposalInputs; services: SelectedService[]; catalogue?: CatalogueService[]; ai?: Partial<AiCopy> | null; agencyContact?: string;
}): ProposalDeck {
  const { brand, inputs } = input;
  const ai = input.ai || {};
  const catalogue = catalogueByKey(input.catalogue || SERVICE_CATALOGUE);
  const name = first(brand.businessName, "Your business");
  const model = businessModelOf(inputs, brand);
  const picked = mergeAeo(input.services).map((item) => ({ ...item, def: catalogue.get(item.key) })).filter((item): item is SelectedService & { def: CatalogueService } => Boolean(item.def));
  const core = picked.filter((item) => !item.addon);
  const handover = core.find((item) => item.key === "setup");
  const coreServices = core.filter((item) => item.key !== "setup").sort((a, b) => storyRank(a.key) - storyRank(b.key));
  const addons = picked.filter((item) => item.addon);
  const currency = inputs.currency || "EUR";
  const aiService = (key: string) => (ai.services || []).find((item) => item?.key === key);
  const slides: Slide[] = [];
  const add = (kind: SlideKind, data: Record<string, any>) => slides.push({ id: sid(), kind, data });

  add("cover", {
    eyebrow: first(ai.coverEyebrow || "", "Welcome to"),
    title: first(ai.coverTitle || "", "Your Client"),
    highlight: first(ai.coverHighlight || "", "Acquisition System"),
    subtitle: first(ai.coverSubtitle || "", `Prepared for ${name}`),
  });
  add("goal", {
    heading: first(ai.goalHeading || "", "Goal:"),
    body: first(ai.goal || inputs.goal, `Build a more predictable pipeline of enquiries for ${name} through ${core.map((item) => item.def.name).slice(0, 3).join(", ") || "search and your website"}, with a website journey that makes it easy for the right people to get in touch.`),
    notification: "New enquiry",
    notificationText: "You have received a new enquiry.",
  });
  // Kept simple like the original proposals: cover, goal, one slide per service, timeline, CRM, investment.
  // Every selected service gets its own page, in story order — except AI Reviews, WhatsApp and AI call answering, which appear together on the one AI Team slide.
  const slideServices = coreServices.filter((item) => !["whatsapp", "ai-calls", "reviews"].includes(item.key));
  const chosen = new Set(coreServices.map((item) => item.key));
  slideServices.forEach((item, index) => {
    const copy = aiService(item.key);
    add("service", {
      serviceKey: item.key,
      eyebrow: `Phase ${index + 1}`,
      heading: first(copy?.heading || "", `Phase ${index + 1}: ${item.def.name}`),
      cardTitle: first(copy?.cardTitle || "", item.def.name),
      cardBody: shortCopy(first(copy?.cardBody || "", modelCopy(item.key, model)?.summary || item.def.summary)),
      bullets: (copy?.bullets?.length ? copy.bullets : modelCopy(item.key, model)?.deliverables || item.def.deliverables).slice(0, 4),
      ...(item.def.visual === "search" ? {
        keywords: (ai.keywords?.filter(Boolean).length ? ai.keywords : defaultKeywords(brand)).slice(0, 6),
        adHeadline: first(ai.searchAd?.headline || "", `${brand.businessName || name} | ${titleCase(businessServices(brand)[0] || "Local Experts")}`),
        adDescription: first(ai.searchAd?.description || "", String(brand.description || "").slice(0, 150)),
      } : {}),
      ...(["social", "retarget"].includes(item.def.visual) ? { ads: (ai.ads?.filter((ad) => ad?.primaryText).length ? ai.ads : defaultAds(brand)).slice(0, 3) } : {}),
    });
    if (item.key === "meta-ads") add("offers", offersData(brand, model, currency));
    if (item.key === "google-ads") campaignsData(brand, model, currency, inputs.campaigns).forEach((campaign) => add("adcampaign", campaign));
  });
  const months = monthsFrom(inputs.startMonth, 4);
  const captions = ["In this stage we will be working together closely", "Launch — testing & optimising", "Starting to see an increase in enquiries", "Organic growth supports paid campaigns with a steady flow of enquiries"];
  add("timeline", { heading: "Project Timeline", steps: months.map((month, index) => ({ month, caption: first(ai.timeline?.[index]?.caption || "", captions[index]) })) });
  if (!coreServices.some((item) => item.key === "crm")) add("dashboard", { heading: "Your CRM & AI Assistant", cardTitle: "One place for every lead", cardBody: `Every call, form and message lands in one simple app with the ${name} logo. Our AI assistant replies straight away and answers questions day or night, and anything it wants to send, like a ${model === "appointments" ? "booking link" : "site visit booking or quote"}, waits for your OK in AI approvals.`, bullets: ["See every enquiry in one place", "AI replies, you approve", "Calls, forms & WhatsApp together", "Simple monthly results"], labels: ["Lead Count", "Ad Spend", "Pipeline"] });
  add("pipeline", pipelineData(name, model));
  if (!coreServices.some((item) => item.key === "crm")) add("marketing", marketingData());
  add("books", booksData(name));
  {
    const team = aiTeamData(name, model);
    // The AI Team shows the helpers that come with every plan, plus Conversation AI / the receptionist when WhatsApp / AI call answering are chosen.
    team.columns = team.columns.filter((col) => (col.title !== "Conversation AI" || chosen.has("whatsapp")) && (!/^AI Receptionist/.test(col.title) || chosen.has("ai-calls")));
    if (chosen.has("reviews")) team.columns.splice(2, 0, aiReviewsColumn(model));
    team.intro = team.intro.replace(/^Four AI helpers/, ["", "One AI helper", "Two AI helpers", "Three AI helpers", "Four AI helpers", "Five AI helpers"][team.columns.length] || "Your AI helpers");
    add("aiteam", team);
  }
  add("cycle", cycleData(coreServices.map((item) => item.key), model));
  const setup = core.reduce((sum, item) => sum + item.setupFee, 0);
  const monthly = core.reduce((sum, item) => sum + item.monthlyFee, 0);
  if (handover) {
    const copy = aiService("setup");
    add("service", { serviceKey: "setup", heading: "Technical Setup & Handover", cardTitle: first(copy?.cardTitle || "", "We handle everything"), cardBody: shortCopy(first(copy?.cardBody || "", handover.def.summary)), bullets: (copy?.bullets?.length ? copy.bullets : handover.def.deliverables).slice(0, 4) });
  }
  add("investment", {
    heading: "Investment",
    packageName: "Client Acquisition System",
    setupLabel: `Initial setup: ${priceWithWas(setup, core.reduce((sum, item) => sum + Math.max(item.setupFee, item.wasSetupFee || 0), 0), currency)} / one time`,
    setupItems: core.filter((item) => item.setupFee > 0 || (item.wasSetupFee || 0) > 0).map((item) => `${item.def.name} setup — ${priceWithWas(item.setupFee, item.wasSetupFee, currency)}`),
    monthlyLabel: `Ongoing: ${priceWithWas(monthly, core.reduce((sum, item) => sum + Math.max(item.monthlyFee, item.wasMonthlyFee || 0), 0), currency)} / month`,
    monthlyItems: core.map((item) => `${item.def.name} — ${item.def.usage && !item.monthlyFee ? "usage credits" : item.monthlyFee || item.setupFee || item.wasMonthlyFee ? priceWithWas(item.monthlyFee, item.wasMonthlyFee, currency) : "included"}`),
    aiLabel: "Usage credits",
    aiItems: [`AI, phone calls and WhatsApp messages run on credits, billed monthly based on usage — estimated ${inputs.aiCredits?.trim() || (() => { const [low, high] = estimateAiCredits(picked.map((item) => item.key)); return `${money(low, currency)}–${money(high, currency)}`; })()} / month`],
    mediaLabel: core.some((item) => item.def.mediaNote) ? "Ad spend" : "",
    mediaItems: core.map((item) => item.def.mediaNote).filter(Boolean),
    addonsLabel: addons.length ? "Optional add-ons (see below)" : "",
    addonItems: addons.map((item) => `${item.def.name} — ${feeText(item.setupFee, item.monthlyFee, item.def.usage, currency, item.wasMonthlyFee)}`),
    terms: first(inputs.terms, "3-month minimum. Onboarding begins once the setup fee is received. Monthly fee billed every 30 days thereafter."),
    note: "Additional website pages, SEO or larger development work are scoped separately.",
  });
  // Optional Add-ons page: the add-ons picked, then every service not picked (each also gets its full page at the end).
  const upsell = [...catalogue.values()].filter((def) => !picked.some((item) => item.key === def.key) && !["setup", "aeo", "landing"].includes(def.key));
  const addonRows = [
    ...addons.map((item) => ({ serviceKey: item.key, title: item.def.name, text: item.def.tagline, price: feeText(item.setupFee, item.monthlyFee, item.def.usage, currency).replace(/^usage/, "Usage") })),
    ...upsell.map((def) => ({ serviceKey: def.key, title: def.name, text: def.tagline, price: def.usage && !def.monthlyFee ? "Usage credits" : `${money(def.monthlyFee, currency)}/month` })),
  ];
  if (addonRows.length) add("addons", { heading: "Optional Add-ons", eyebrow: "(Not included)", items: addonRows });
  // Services they didn't pick still get a page after the add-ons ("Also available"), so the client can see what else we do.
  // After the add-ons page: a full page for each optional add-on, then one for each service not picked ("Also available").
  addons.filter((item) => item.key !== "setup").forEach((item) => add("service", {
    serviceKey: item.key, upsell: true, eyebrow: "Optional add-on", heading: item.def.name,
    cardTitle: item.def.name, cardBody: shortCopy(modelCopy(item.key, model)?.summary || item.def.summary),
    bullets: (modelCopy(item.key, model)?.deliverables || item.def.deliverables).slice(0, 4),
    price: feeText(item.setupFee, item.monthlyFee, item.def.usage, currency).replace(/^usage/, "Usage"),
    ...(item.def.visual === "search" ? { keywords: defaultKeywords(brand).slice(0, 6) } : {}),
    ...(["social", "retarget"].includes(item.def.visual) ? { ads: defaultAds(brand).slice(0, 3) } : {}),
  }));
  if (addons.some((item) => item.key === "meta-ads") && !coreServices.some((item) => item.key === "meta-ads")) {
    const at = slides.findIndex((slide) => slide.kind === "service" && slide.data.serviceKey === "meta-ads" && slide.data.upsell);
    if (at >= 0) slides.splice(at + 1, 0, { id: sid(), kind: "offers", data: offersData(brand, model, currency) });
  }
  upsell.forEach((def) => add("service", {
    serviceKey: def.key, upsell: true, eyebrow: "Also available", heading: def.name,
    cardTitle: def.name, cardBody: shortCopy(modelCopy(def.key, model)?.summary || def.summary),
    bullets: (modelCopy(def.key, model)?.deliverables || def.deliverables).slice(0, 4),
    price: def.usage && !def.monthlyFee ? "Usage credits" : `From ${money(def.monthlyFee, currency)}/month`,
    ...(def.visual === "search" ? { keywords: defaultKeywords(brand).slice(0, 6) } : {}),
  }));
  add("closing", {
    heading: first(ai.closingHeading || "", "Let's get started"),
    body: first(ai.closing || "", `We're excited to help ${name} grow. Approve this proposal and we'll book your onboarding call this week.`),
    cta: "Approve & get started",
    contact: input.agencyContact || "hello@f2bmedia.com · f2bmedia.com",
  });
  return { version: 1, accent: "#1463ff", slides, model };
}

/** JSON schema for the AI copy reply (strict structured output). */
export const AI_COPY_SCHEMA = {
  type: "object", additionalProperties: false,
  properties: {
    coverEyebrow: { type: "string" }, coverTitle: { type: "string" }, coverHighlight: { type: "string" }, coverSubtitle: { type: "string" },
    goalHeading: { type: "string" }, goal: { type: "string" },
    audienceHeading: { type: "string" }, audience: { type: "array", items: { type: "string" } },
    findingsIntro: { type: "string" },
    findings: { type: "array", items: { type: "object", additionalProperties: false, properties: { title: { type: "string" }, detail: { type: "string" } }, required: ["title", "detail"] } },
    services: { type: "array", items: { type: "object", additionalProperties: false, properties: { key: { type: "string" }, heading: { type: "string" }, cardTitle: { type: "string" }, cardBody: { type: "string" }, bullets: { type: "array", items: { type: "string" } }, labels: { type: "array", items: { type: "string" } } }, required: ["key", "heading", "cardTitle", "cardBody", "bullets", "labels"] } },
    phases: { type: "array", items: { type: "object", additionalProperties: false, properties: { title: { type: "string" }, text: { type: "string" } }, required: ["title", "text"] } },
    timeline: { type: "array", items: { type: "object", additionalProperties: false, properties: { caption: { type: "string" } }, required: ["caption"] } },
    expectHeading: { type: "string" }, expect: { type: "array", items: { type: "string" } },
    closingHeading: { type: "string" }, closing: { type: "string" },
    keywords: { type: "array", items: { type: "string" } },
    searchAd: { type: "object", additionalProperties: false, properties: { headline: { type: "string" }, description: { type: "string" } }, required: ["headline", "description"] },
    ads: { type: "array", items: { type: "object", additionalProperties: false, properties: { service: { type: "string" }, primaryText: { type: "string" }, headline: { type: "string" }, offer: { type: "string" }, cta: { type: "string" } }, required: ["service", "primaryText", "headline", "offer", "cta"] } },
  },
  required: ["coverEyebrow", "coverTitle", "coverHighlight", "coverSubtitle", "goalHeading", "goal", "audienceHeading", "audience", "findingsIntro", "findings", "services", "phases", "timeline", "expectHeading", "expect", "closingHeading", "closing", "keywords", "searchAd", "ads"],
} as const;

export const AI_COPY_INSTRUCTIONS = [
  "You write premium, personalised marketing proposals for F2B Media, a digital marketing agency in Ireland. UK/Irish English.",
  "The reader is a busy business owner, not a marketer. Write in plain, everyday English: say what they get and why it helps them win more customers.",
  "NO jargon or acronyms: never say CRO, CTR, CPC, ROAS, conversion rate, A/B testing, pixel, schema, SERP, funnel, optimisation, KPIs, negative keywords, impressions or similar. Say 'enquiries', 'calls', 'customers', 'top of Google' instead.",
  "Tone: confident, warm, specific to this business. Short punchy slide copy — never generic AI filler, no buzzwords, no emojis, no exclamation marks.",
  "Use ONLY facts from the business profile, website text, imported audits/reports, discovery notes, requirements and uploaded documents. Never invent statistics, results, awards, client names, prices or guarantees.",
  "Findings: up to 4, only from the supplied audits/reports/notes (empty array if none). Each title 2–4 words; detail one sentence with the real number if given.",
  "services: one entry for every selected core service key, in the order given. heading like 'Phase 1: Paid Search' (max 6 words). cardTitle 1–3 words. cardBody 15–25 words (one or two short sentences) saying simply what this service does for THIS business — no lists, no jargon. bullets: 3–4 plain-English benefits, max 7 words each (e.g. 'Your ads at the top of Google'). labels: up to 3 of the business's own services/pages (1–3 words each) to label example screenshots.",
  "coverTitle + coverHighlight read as one headline split in two (e.g. 'Your Client' + 'Acquisition System', or 'Bringing Digital Support' + 'to Your Existing Pipeline'). coverSubtitle max 10 words.",
  "goal: 35–55 words. audience: 2–5 short audience groups. phases: one per core service plus tracking and optimisation, title like 'Phase 1 - Google Ads Launch', text one or two sentences.",
  "timeline: exactly 4 captions, max 12 words each, for months 1–4. expect: 2–4 short realistic paragraphs (max 35 words each), no guaranteed numbers unless supplied.",
  "Respect businessModel: appointment-based businesses talk about appointments and bookings; job-based businesses talk about quotes, site visits and jobs won. When Google Business Profile or AI Reviews is selected, say that AI asks every customer for a review automatically (after a completed appointment or a won job), follows up, and drafts review replies for approval, and mention weekly Google Business posts.",
  "The SEO service is about Google search only (technical fixes, a page per service): never mention ChatGPT, AI answers, advice posts, AEO or GEO in it — advice posts and AI answers belong to the separate GEO & AEO service.",
  "closing: 20–35 words inviting them to approve and book onboarding. Follow any extra instructions from the agency.",
  "keywords: 6 real Google searches a customer would type to find THIS business — their own services plus their town/area where known (e.g. 'boiler repair dublin', 'emergency plumber near me'). Never marketing terms like 'google ads' or 'seo'.",
  "searchAd: a Google search ad for the business itself — headline max 30 chars per part, can use ' | ' (e.g. 'Heatwise | Boiler Repairs Dublin'); description max 90 chars about their service.",
  "ads: exactly 3 Facebook/Instagram ads, each promoting a DIFFERENT one of the business's own services. primaryText: 1–2 short sentences in their voice. headline max 40 chars. offer: a short, realistic promotional hook to suggest (e.g. 'Free quote in 24 hours', '10% off first service') — never claim discounts are already running. cta: one of Get Quote, Book Now, Learn More, Call Now, Send Message.",
].join("\n");


/** Wording from the first catalogue (too technical). Saved decks still using it unedited get today's plain-English copy. */
const LEGACY_COPY: Record<string, { summary: string; deliverables: string[] }> = {"google-ads": {"summary": "Search campaigns built around high-intent keywords, with landing pages that match what people are actually searching for, so your budget goes on enquiries rather than browsing.", "deliverables": ["Keyword research & campaign structure", "Ad copy and assets written for each service", "Conversion tracking on calls and forms", "Weekly optimisation and negative keyword management", "Monthly performance report"]}, "seo": {"summary": "Technical fixes, service and location pages and ongoing content that help you rank for the searches your customers make, using real search data to decide what to write.", "deliverables": ["Technical SEO audit & fixes", "Service and location pages", "Keyword tracking (15 priority keywords)", "On-page optimisation", "Monthly ranking report"]}, "geo": {"summary": "We structure your content, reviews and brand mentions so AI assistants understand who you are and recommend you when people ask for a business like yours.", "deliverables": ["AI visibility baseline test", "Entity & brand consistency fixes", "Content written for AI citation", "Structured data (schema)", "Monthly AI visibility tracking"]}, "aeo": {"summary": "Clear, expert answers to the questions your customers ask, formatted for Google's AI Overviews, featured snippets and voice search.", "deliverables": ["Customer question research", "FAQ and answer content", "FAQ / HowTo schema", "Featured snippet targeting", "Answer visibility tracking"]}, "gbp": {"summary": "A fully optimised Google Business Profile with regular posts, photos and a steady flow of reviews, so you show up in the map pack when locals search.", "deliverables": ["Profile audit & full optimisation", "Weekly Google posts", "Review request automation", "Review reply drafts", "Local ranking grid tracking"]}, "website": {"summary": "A custom-designed, mobile-first website with clear service pages, strong calls to action and lead capture connected straight into your CRM.", "deliverables": ["Custom design in your branding", "Up to 8 pages incl. service pages", "Mobile-first, fast loading", "Forms connected to your CRM", "Hosting, SSL & care plan"]}, "landing": {"summary": "Dedicated landing pages for each campaign and service, with one clear action, social proof and ongoing conversion testing to lower your cost per lead.", "deliverables": ["Campaign landing pages", "Lead forms with thank-you tracking", "Heatmap & behaviour review", "A/B testing", "Monthly conversion report"]}, "meta-ads": {"summary": "Scroll-stopping Facebook and Instagram campaigns aimed at your ideal customers, with lead forms and tracking that connect straight into your pipeline.", "deliverables": ["Audience research & targeting", "Ad creative and copy", "Lead form or landing page setup", "Pixel & conversion tracking", "Weekly optimisation"]}, "retargeting": {"summary": "Light-touch ads that follow up with people who visited your website, keeping your work in front of them without pushing too hard.", "deliverables": ["Website visitor audiences", "Instagram, Facebook & Google retargeting", "Creative refreshed monthly", "Frequency caps", "Assisted conversion reporting"]}, "social": {"summary": "A planned content calendar with posts, reels and stories written and designed in your brand voice, published for you every week.", "deliverables": ["Monthly content calendar", "12 posts / month", "Stories & reels", "Community replies", "Monthly engagement report"]}, "email": {"summary": "Automated follow-ups and regular newsletters that keep you front of mind, share your latest work and make the next step easy.", "deliverables": ["Welcome & follow-up sequences", "Monthly newsletter", "List segmentation", "Templates in your branding", "Open & click reporting"]}, "whatsapp": {"summary": "When someone submits a form they get an instant WhatsApp follow-up, and an AI assistant can answer questions and book them in.", "deliverables": ["Instant WhatsApp follow-up", "AI replies to common questions", "Appointment booking", "Missed-call text back", "Hand-over to your team"]}, "crm": {"summary": "Every enquiry, call and sale tracked in one CRM and mobile app, with a live dashboard showing ad spend, leads, cost per lead and revenue.", "deliverables": ["CRM & mobile app", "Call and form tracking", "Live reporting dashboard", "Pipeline & stage values", "Monthly review call"]}};
/** Phase numbers always follow slide order (1, 2, 3…) — after removing, hiding or reordering service slides. */
/** Phases follow one story: build the base → get found now → get found for free → stay front of mind → never miss a lead → see the results. */
export const STORY_ORDER = ["website", "gbp", "reviews", "seo", "aeo", "geo", "google-ads", "offline-conversions", "meta-ads", "retargeting", "social", "whatsapp", "ai-calls", "email", "seasonal", "promo-emails", "referrals", "crm"];
export const STORY_CHAPTER: Record<string, string> = { website: "Build the base", gbp: "Get found now", reviews: "Get found now", "google-ads": "Get found now", seo: "Get found for free", aeo: "Get found for free", geo: "Get found for free", "meta-ads": "Stay front of mind", retargeting: "Stay front of mind", social: "Stay front of mind", whatsapp: "Never miss a lead", "ai-calls": "Never miss a lead", email: "Never miss a lead", seasonal: "Keep them coming back", "promo-emails": "Keep them coming back", referrals: "Keep them coming back", "offline-conversions": "Get found now", crm: "See the results", setup: "We handle the switch" };
function storyRank(key: string) { const index = STORY_ORDER.indexOf(key); return index < 0 ? STORY_ORDER.length : index; }
export function renumberPhases(deck: ProposalDeck): ProposalDeck {
  let phase = 0;
  const slides = deck.slides.map((slide) => {
    if (slide.kind !== "service" || slide.hidden || slide.data.upsell) return slide;
    phase += 1;
    const data = { ...slide.data };
    if (typeof data.heading === "string") data.heading = /^\s*Phase\s*\d+/i.test(data.heading) ? data.heading.replace(/^\s*Phase\s*\d+/i, `Phase ${phase}`) : data.heading;
    if (typeof data.eyebrow === "string" && /^\s*Phase\s*\d+/i.test(data.eyebrow)) data.eyebrow = `Phase ${phase}`;
    return { ...slide, data };
  });
  return { ...deck, slides };
}
/** "Leads & sources" slide: the sales pipeline (job-based) or the shared diary + staff earnings (appointment-based). */
export function pipelineData(name: string, model: BusinessModel = "jobs") {
  if (model === "appointments") return {
    heading: "Your Diary & Team Earnings",
    cardTitle: "Your diary & earnings",
    cardBody: `Track every appointment${name ? ` at ${name}` : ""}, the revenue you've won, what each of your team earns and what no-shows and cancellations cost you.`,
    bullets: ["Every appointment in one calendar", "Won revenue tracked", "Staff earnings worked out for you", "Lost earnings from no-shows & cancellations"],
  };
  return {
    heading: "Every Lead, Every Source",
    cardTitle: "See what every lead is worth",
    cardBody: `Every enquiry${name ? ` for ${name}` : ""} lands on your pipeline with its value and where it came from: your website, Google, Instagram, WhatsApp, ChatGPT or a referral. You see at a glance what's open, what's booked and what's won.`,
    bullets: ["Value of every lead and stage", "Where each lead came from", "Which channels win the most work", "Open, booked and won at a glance"],
  };
}
/** Card text stays short and simple: anything longer than ~32 words is cut back to its first sentence or two. */
export function shortCopy(text: string, max = 32) {
  const clean = String(text || "").trim();
  if (clean.split(/\s+/).length <= max) return clean;
  const sentences = clean.match(/[^.!?]+[.!?]+/g) || [clean];
  let out = "";
  for (const sentence of sentences) { if ((out + sentence).trim().split(/\s+/).length > max && out) break; out += sentence; }
  return out.trim() || clean.split(/\s+/).slice(0, max).join(" ") + "…";
}
/** "Offer ads (quarterly)": two limited-time offer ads (Instagram + Facebook) in their branding. */
export function offersData(brand: ProposalBrand, model: BusinessModel = "jobs", currency = "EUR") {
  const svc0 = titleCase(businessServices(brand)[0] || (model === "appointments" ? "Your next appointment" : "Your next job"));
  const appt = model === "appointments";
  return {
    heading: "Offer Ads (Quarterly)",
    offers: appt
      ? [{ tag: "Special offer", headline: `${money(100, currency)} off a full-day session`, sub: "Limited spaces this quarter", cta: "Get offer" }, { tag: "Limited-time offer", headline: `Free consultation + 10% off your first ${svc0.toLowerCase()}`, sub: "Book before the end of the month", cta: "Get offer" }]
      : [{ tag: "Special offer", headline: `Free quote + 10% off ${svc0.toLowerCase()}`, sub: "This quarter only", cta: "Get offer" }, { tag: "Limited-time offer", headline: "Book before the 30th for a priority start date", sub: "Limited slots", cta: "Get offer" }],
    price: `From ${money(197, currency)}/quarter`,
    body: "Quarterly offers give both new and existing audiences an easy next step and a low barrier to entry into your business, so every lead costs less.",
  };
}
/** "Marketing Cycle" slide: only the stages the chosen services cover, in order (found → seen → enquire → reminded → kept warm → won). */
export function cycleData(keys: string[], model: BusinessModel = "jobs") {
  const has = (...k: string[]) => k.some((key) => keys.includes(key));
  const appt = model === "appointments";
  // The full cycle is always shown; stages the chosen services don't cover are crossed out.
  const nurture = [has("email", "seasonal", "promo-emails") && "email", has("whatsapp") && "WhatsApp", has("social") && "social posts"].filter(Boolean).join(" & ");
  const stages: Array<{ title: string; text: string; icon: string; off?: boolean }> = [
    { title: "Discovery", text: "People find you on Google, Maps and AI", icon: "search", off: !has("seo", "geo", "aeo", "gbp", "reviews") },
    { title: "Paid Visibility", text: "Your ads appear at the right moment", icon: "target", off: !has("google-ads", "meta-ads", "offline-conversions") },
    { title: "Capture", text: has("website") ? "Enquiries come in through your website" : "Every enquiry lands in your CRM", icon: "cursor", off: !has("website", "crm") },
    { title: "Retarget", text: "Reminder ads for people who visited", icon: "repeat", off: !has("retargeting") },
    { title: "Nurture", text: `AI follow-ups by ${nurture || "email & WhatsApp"} keep you front of mind`, icon: "mail", off: !has("email", "whatsapp", "social", "seasonal", "promo-emails", "referrals") },
    { title: "Conversion", text: appt ? "Enquiries are turned into bookings" : "Enquiries are turned into jobs won", icon: "check", off: !has("crm", "ai-calls", "whatsapp") },
  ];
  return { heading: "Marketing Cycle", stages };
}
/** "Marketing results" slide: the marketing section of the dashboard. */
export function marketingData() {
  return {
    heading: "See What Your Marketing Brings In",
    cardTitle: "Know what's working",
    cardBody: "One screen shows what you spent, how many leads came in, what they're worth and what you won back, across Google, your website, social and email marketing. No spreadsheets, no guesswork.",
    bullets: ["Spend, leads and revenue together", "Google search, Maps and Ads", "Email marketing results", "Your return on every channel"],
  };
}
/** "Books, Invoicing & Payslips" slide: the money side of the OS. */
export function booksData(name: string) {
  return {
    heading: "Books, Invoicing & Payslips",
    cardTitle: "Your money, sorted",
    cardBody: `Send invoices from the same app${name ? ` with ${/^the\s/i.test(name) ? "" : "the "}${name} logo` : ""}, get paid by bank, card or Apple Pay, and see your income, expenses and tax estimate all year. Ad spend and our fees are logged for you, and payslips for your team take one click.`,
    bullets: ["Invoices with your logo", "Paid by bank, card or Apple Pay", "Expenses logged for you", "Payslips for your team"],
  };
}
/** "Your AI Team" slide: Telegram briefing bot, AI assistant in the CRM, and Conversation AI that learns from past chats. */
export function aiTeamData(name: string, model: BusinessModel = "jobs") {
  const appt = model === "appointments";
  return {
    heading: "Your AI Team",
    intro: `Four AI helpers working for ${name || "you"} around the clock — so nothing slips through the cracks.`,
    columns: [
      { title: "AI Briefing Bot on Telegram", body: "Every morning you get a short message with everything that matters — no logging in needed.", bullets: [appt ? "New enquiries and bookings" : "New enquiries and jobs won", "Ad spend and results", "Who needs a call back", "Ask it questions any time"] },
      { title: "AI Assistant in your CRM", body: "Ask it anything about your business in plain English and it gets it done.", bullets: ["'Who hasn't been called back?'", "Writes follow-up messages", "Summarises calls and chats", "Creates tasks and reminders"] },
      { title: "Conversation AI", body: `Replies to customers on your website chat, WhatsApp and Facebook in seconds — day or night — and ${appt ? "books them in" : "lines up site visits and quotes"}.`, bullets: ["Learns from your past conversations", "Picks up your prices, tone and FAQs", "You approve what it learns", "Gets smarter every week"] },
      aiCallColumn(model),
    ],
  };
}
/** AI Reviews on the AI Team slide. */
export function aiReviewsColumn(model: BusinessModel = "jobs") {
  const appt = model === "appointments";
  return { title: "AI Reviews", body: `${appt ? "When an appointment is marked complete" : "When a job is marked won"} it asks how it went. Happy customers get your Google review link, unhappy ones get a private email so you can put it right, and it replies to every Google review for you. More reviews also lift your Google ranking.`, bullets: ["Asks every customer automatically", "Happy → Google review link", "Unhappy → private email to you", "More reviews boost your SEO"] };
}
/** The inbound AI call agent column on the AI Team slide. */
export function aiCallColumn(model: BusinessModel = "jobs") {
  const appt = model === "appointments";
  return { title: "AI Receptionist for missed calls", body: `When you can't pick up, it answers instead of voicemail, takes the caller's details and ${appt ? "books a consultation or arranges a call back" : "books a site visit or arranges a call back"} — so a busy day never costs you a customer.`, bullets: ["Picks up calls you miss", appt ? "Books consultations or call backs" : "Books site visits or call backs", "Recordings & notes in your CRM", "No more lost voicemails"] };
}
/** Validates a stored deck from the database/browser. Unknown kinds are dropped; text is clipped. */
export function sanitizeDeck(value: unknown): ProposalDeck | null {
  const raw = value as Partial<ProposalDeck> | null;
  if (!raw || !Array.isArray(raw.slides)) return null;
  const kinds = new Set(SLIDE_KINDS.map((item) => item.kind));
  const clip = (input: unknown, depth = 0): unknown => {
    if (depth > 4) return null;
    if (typeof input === "string") return input.slice(0, 2000);
    if (typeof input === "number" || typeof input === "boolean") return input;
    if (Array.isArray(input)) return input.slice(0, 20).map((item) => clip(item, depth + 1));
    if (input && typeof input === "object") return Object.fromEntries(Object.entries(input).slice(0, 30).map(([key, item]) => [key.slice(0, 40), clip(item, depth + 1)]));
    return null;
  };
  const slides = raw.slides.slice(0, 60).filter((slide) => slide && kinds.has(slide.kind as SlideKind) && !(slide.kind === "service" && (slide.data as Record<string, unknown>)?.serviceKey === "landing")).map((slide) => ({ id: String(slide.id || sid()).slice(0, 20), kind: slide.kind as SlideKind, hidden: Boolean(slide.hidden), data: (clip(slide.data) || {}) as Record<string, any> }));
  const current = catalogueByKey(SERVICE_CATALOGUE);
  // Copy that was the default before the latest catalogue update (upgraded automatically if untouched).
  const PREV_COPY: Record<string, { summary: string; deliverables: string[] }> = { gbp: { summary: "Your Google Maps listing kept fresh with posts, photos and a steady stream of 5-star reviews, so you're the business locals call first.", deliverables: ["Your Maps listing fully set up", "Weekly posts and photos", "More 5-star reviews", "Replies to every review"] }, whatsapp: { summary: "When someone gets in touch they get an instant, friendly reply on WhatsApp, and our AI assistant can answer questions and book them in for you.", deliverables: ["Instant WhatsApp replies", "Answers common questions", "Books appointments for you", "Hands over to you anytime"] }, crm: { summary: "Every call, form and message lands in one simple app with an estimated value the moment it arrives, and you see exactly where it came from: Google, Instagram, your website, ChatGPT or a referral. What your marketing costs and what it earns, side by side.", deliverables: ["Every enquiry in one app", "An estimated value on every lead", "Exactly where each lead came from", "What you spend vs what you earn"] }, setup: { summary: "We take care of the entire handover: your domain, Google Analytics (GA4) and call & form tracking. Your Google rankings belong to your domain, so all your existing SEO work is kept. It's done quickly, with no downtime and no setbacks.", deliverables: ["Domain and email moved safely", "Google Analytics (GA4) set up", "Call & form tracking working", "All your SEO work kept"] }, seo: { summary: "We fix the technical side of your website, add a page for each of your services and write advice posts that answer your customers' questions, so you climb Google's free results. All tracked in Search Console and Analytics.", deliverables: ["Technical fixes and faster pages", "A page for each of your services", "Advice posts answering real questions", "Search Console & Analytics reports"] }, geo: { summary: "More people now ask ChatGPT and Google's AI who to call. We make sure your business is the one they recommend, and we write clear answers to your customers' questions so Google and voice search show you as the answer.", deliverables: ["Recommended by ChatGPT & Google AI", "Answers to real customer questions", "Your details correct everywhere", "Monthly AI check-up"] } };
  for (const slide of slides) {
    const key = String(slide.data.serviceKey || "");
    const prev = PREV_COPY[key], next = current.get(key);
    if (slide.kind === "service" && prev && next) {
      if (slide.data.cardBody === prev.summary) slide.data.cardBody = next.summary;
      if (Array.isArray(slide.data.bullets) && slide.data.bullets.every((item: unknown) => prev.deliverables.includes(String(item)))) slide.data.bullets = next.deliverables.slice(0, 4);
    }
    const old = LEGACY_COPY[key], now = current.get(key);
    if (slide.kind !== "service" || !old || !now) continue;
    if (slide.data.cardBody === old.summary) slide.data.cardBody = now.summary;
    if (Array.isArray(slide.data.bullets) && slide.data.bullets.every((item: unknown) => old.deliverables.includes(String(item)))) slide.data.bullets = now.deliverables.slice(0, 4);
    if (typeof slide.data.heading === "string") slide.data.heading = slide.data.heading.replace(/Landing Pages & CRO|Website Design & Development/, now.name).replace(/: Meta Ads$/, ": Facebook & Instagram Ads");
    if (typeof slide.data.cardTitle === "string" && /^(Website Design & Development|Meta Ads|CRM, Tracking & Reporting|Social Media Management|WhatsApp & AI Automation)$/.test(slide.data.cardTitle)) slide.data.cardTitle = now.name;
  }
  // AI Reviews: old default copy (before "Showed" + SEO wording) upgrades automatically if untouched.
  for (const slide of slides) {
    if (slide.kind !== "service" || slide.data.serviceKey !== "reviews") continue;
    const isAppt = typeof slide.data.cardBody === "string" && slide.data.cardBody.includes("appointment");
    const oldBodies = ["as soon as an appointment is marked complete", "as soon as a job is marked won"].map((tr) => `AI sends a friendly text or email asking for a Google review ${tr}, follows up if they don't reply, and sends unhappy customers to you first. It drafts a reply to every review for you to approve.`);
    const fresh = modelCopy("reviews", isAppt ? "appointments" : "jobs");
    if (!fresh) continue;
    if (oldBodies.some((b) => slide.data.cardBody === b || (typeof slide.data.cardBody === "string" && b.startsWith(slide.data.cardBody.replace(/…$/, ""))))) slide.data.cardBody = fresh.summary;
    const oldBullets = ["Asks after every appointment", "Asks after every won job", "Follows up if they forget", "Unhappy customers come to you first", "AI-drafted review replies"];
    if (Array.isArray(slide.data.bullets) && slide.data.bullets.every((item: unknown) => oldBullets.includes(String(item)))) slide.data.bullets = fresh.deliverables.slice(0, 4);
  }
  // AI Call Answering: old default copy upgrades to "consultation or call back" wording if untouched.
  for (const slide of slides) {
    if (slide.kind !== "service" || slide.data.serviceKey !== "ai-calls") continue;
    const body = String(slide.data.cardBody || "");
    const isAppt = /appointment|consultation/.test(body);
    const fresh = modelCopy("ai-calls", isAppt ? "appointments" : "jobs");
    if (!fresh) continue;
    if (/^No more voicemail\. When you can't get to the phone, our AI receptionist picks up instead/.test(body)) slide.data.cardBody = fresh.summary;
    if (Array.isArray(slide.data.bullets)) slide.data.bullets = slide.data.bullets.map((item: unknown) => item === "Books appointments for you" ? "Books consultations or call backs" : item === "Books site visits & quote calls" ? "Books site visits or call backs" : item);
  }
  // Google Business Profile: reviews belong to AI Reviews, so old GBP copy that pitched reviews is upgraded if untouched.
  for (const slide of slides) {
    if (slide.kind !== "service" || slide.data.serviceKey !== "gbp") continue;
    const appt = /appointment/.test(JSON.stringify(slide.data));
    const fresh = modelCopy("gbp", appt ? "appointments" : "jobs");
    if (!fresh) continue;
    if (/AI asks every customer for a review/.test(String(slide.data.cardBody || ""))) slide.data.cardBody = fresh.summary;
    if (Array.isArray(slide.data.bullets) && slide.data.bullets.some((b: unknown) => /review/i.test(String(b)))) slide.data.bullets = fresh.deliverables.slice(0, 4);
  }
  const accent = /^#[0-9a-f]{6}$/i.test(String(raw.accent || "")) ? String(raw.accent) : "#1463ff";
  const model: BusinessModel | undefined = raw.model === "appointments" || raw.model === "jobs" ? raw.model : undefined;
  for (const slide of slides) {
    // Books: no recurring payments in the default copy (clients don't send them).
    if (slide.kind === "books") {
      if (typeof slide.data.cardBody === "string") slide.data.cardBody = slide.data.cardBody.replace("Send invoices and recurring payments from the same app", "Send invoices from the same app");
      if (Array.isArray(slide.data.bullets)) slide.data.bullets = slide.data.bullets.map((item: unknown) => item === "Invoices & recurring payments" ? "Invoices with your logo" : item);
    }
    // Appointment businesses: the untouched "Every Lead, Every Source" slide becomes the diary + staff earnings slide.
    if (slide.kind === "pipeline" && slide.data.cardTitle === "Every booking in one calendar") { const owner = String(slide.data.cardBody || "").match(/^Every booking for (.+?) lands/)?.[1] || ""; slide.data = pipelineData(owner, "appointments"); }
    if (slide.kind === "pipeline" && model === "appointments" && slide.data.heading === "Every Lead, Every Source" && slide.data.cardTitle === "See what every lead is worth") {
      const owner = String(slide.data.cardBody || "").match(/^Every enquiry for (.+?) lands on your pipeline/)?.[1] || "";
      slide.data = pipelineData(owner, "appointments");
    }
  }
  for (const slide of slides) {
    if (slide.kind === "aiteam" && Array.isArray(slide.data.columns)) slide.data.columns = slide.data.columns.map((col: any) => col && col.title === "AI Receptionist for calls" ? aiCallColumn(model) : col && col.title === "AI Reviews" && Array.isArray(col.bullets) && col.bullets[3] === "Drafts every review reply" ? aiReviewsColumn(model) : col);
    if (slide.kind === "service" && slide.data.serviceKey === "ai-calls" && typeof slide.data.cardBody === "string" && /^A friendly AI receptionist answers your (inbound )?calls/.test(slide.data.cardBody)) { const m = modelCopy("ai-calls", model || "jobs"); if (m) { slide.data.cardBody = m.summary; slide.data.bullets = m.deliverables; } }
    // The CRM & Reporting phase slide already shows the app, so the separate "Your CRM & AI Assistant" slide is hidden (no near-identical slides).
    if (slide.kind === "dashboard" && slides.some((other) => other.kind === "service" && other.data.serviceKey === "crm" && !other.hidden)) slide.hidden = true;
  }
  const crmIndex = slides.findIndex((slide) => slide.kind === "dashboard");
  if (crmIndex >= 0 && !slides.some((slide) => slide.kind === "aiteam")) slides.splice(crmIndex + 1, 0, { id: sid(), kind: "aiteam", hidden: false, data: aiTeamData("", model) });
  if (crmIndex >= 0 && !slides.some((slide) => slide.kind === "books")) slides.splice(crmIndex + 1, 0, { id: sid(), kind: "books", hidden: false, data: booksData("") });
  if (crmIndex >= 0 && !slides.some((slide) => slide.kind === "marketing") && !slides.some((slide) => slide.kind === "service" && slide.data.serviceKey === "crm")) slides.splice(crmIndex + 1, 0, { id: sid(), kind: "marketing", hidden: false, data: marketingData() });
  if (crmIndex >= 0 && !slides.some((slide) => slide.kind === "pipeline")) slides.splice(crmIndex + 1, 0, { id: sid(), kind: "pipeline", hidden: false, data: pipelineData("", model) });
  // GEO and AEO are one service now: old AEO slides go, and the GEO slide takes the combined name.
  const merged = current.get("geo");
  for (let i = slides.length - 1; i >= 0; i--) {
    const slide = slides[i];
    if (slide.kind === "service" && slide.data.serviceKey === "aeo") { if (slides.some((other) => other.kind === "service" && other.data.serviceKey === "geo")) slides.splice(i, 1); else if (merged) { slide.data.serviceKey = "geo"; slide.data.heading = String(slide.data.heading || "").replace(/AEO[^:]*$/i, merged.name); slide.data.cardTitle = merged.name; } }
    else if (slide.kind === "service" && slide.data.serviceKey === "geo" && merged && /^GEO — Get recommended by AI$/.test(String(slide.data.cardTitle || ""))) { slide.data.cardTitle = merged.name; slide.data.heading = String(slide.data.heading || "").replace("GEO — Get recommended by AI", merged.name); }
    if (slide.kind === "addons" && Array.isArray(slide.data.items)) slide.data.items = slide.data.items.filter((item: any) => item?.serviceKey !== "aeo");
  }
  // SEO (and GEO/AEO) come before Google Ads in every proposal: free visibility first, then paid.
  const isCore = (slide: Slide, key: string) => slide.kind === "service" && !slide.data.upsell && slide.data.serviceKey === key;
  const adsAt = slides.findIndex((slide) => isCore(slide, "google-ads"));
  if (adsAt >= 0) {
    const organic = slides.filter((slide, i) => i > adsAt && ["seo", "aeo", "geo"].some((key) => isCore(slide, key)));
    if (organic.length) { const rest = slides.filter((slide) => !organic.includes(slide)); rest.splice(rest.indexOf(slides[adsAt]), 0, ...organic); slides.splice(0, slides.length, ...rest); }
  }
  return renumberPhases({ version: 1, accent, slides, ...(model ? { model } : {}) });
}

/** A blank slide of a kind (used by "Add slide" in the editor). */
export function blankSlide(kind: SlideKind, brand: ProposalBrand, currency = "EUR"): Slide {
  const deck = buildDeck({ brand, inputs: { goal: "", audience: "Homeowners, Local businesses", discoveryNotes: "", requirements: "", instructions: "", startMonth: "", currency, terms: "", sources: [{ id: "x", label: "", kind: "audit", text: "" }] }, services: [{ key: "google-ads", setupFee: 497, monthlyFee: 597, addon: false }, { key: "meta-ads", setupFee: 297, monthlyFee: 397, addon: false }, { key: "email", setupFee: 0, monthlyFee: 85, addon: true }] });
  const found = deck.slides.find((slide) => slide.kind === kind);
  return { id: sid(), kind, data: found ? JSON.parse(JSON.stringify(found.data)) : { heading: "New slide" } };
}

/**
 * Services changed in the brief (ticked, unticked, made optional, re-priced): rebuild the deck's structure from the
 * new services but keep everything the user wrote. Slides that are worked out from the services — Investment lines,
 * the Optional Add-ons list, the Marketing Cycle, and each service page's place/eyebrow/price — follow the new services;
 * every other text, image and hidden flag on an existing slide is kept.
 */
export function syncDeckServices(old: ProposalDeck, built: ProposalDeck): ProposalDeck {
  const keyOf = (slide: Slide) => `${slide.kind}:${String(slide.data?.serviceKey || slide.data?.campaignKey || "")}`;
  const pool = new Map<string, Slide[]>();
  for (const slide of old.slides) { const k = keyOf(slide); pool.set(k, [...(pool.get(k) || []), slide]); }
  const take = (slide: Slide) => { const list = pool.get(keyOf(slide)); return list && list.length ? list.shift()! : null; };
  const derived = new Set(["investment", "addons", "cycle", "aiteam"]);
  const slides: Slide[] = built.slides.map((fresh) => {
    const prev = take(fresh);
    if (!prev) return fresh;
    if (fresh.kind === "investment") {
      const keep = ["heading", "packageName", "terms", "note", "mediaLabel", "mediaItems", "aiLabel", "aiItems"];
      const data = { ...fresh.data };
      for (const k of keep) if (prev.data[k] !== undefined) data[k] = prev.data[k];
      return { ...fresh, id: prev.id, hidden: prev.hidden, data };
    }
    if (derived.has(fresh.kind)) return { ...fresh, id: prev.id, hidden: prev.hidden, data: { ...fresh.data, heading: prev.data.heading ?? fresh.data.heading, ...(prev.data.eyebrow !== undefined && fresh.kind === "addons" ? { eyebrow: prev.data.eyebrow } : {}) } };
    if (fresh.kind === "adcampaign") {
      // Name, budget, keywords and negatives follow the brief; everything else edited on the slide is kept.
      return { ...fresh, id: prev.id, hidden: prev.hidden, data: { ...prev.data, heading: fresh.data.heading, budget: fresh.data.budget, keywords: fresh.data.keywords, negatives: fresh.data.negatives, ...(prev.data.ad ? {} : { ad: fresh.data.ad }) } };
    }
    if (fresh.kind === "service") {
      const data = { ...prev.data, upsell: fresh.data.upsell, eyebrow: fresh.data.eyebrow, price: fresh.data.price };
      if (!fresh.data.upsell) { delete data.upsell; delete data.price; if (fresh.data.eyebrow === undefined) delete data.eyebrow; }
      // A page moving between the plan and the add-ons gets the matching heading (Phase n is renumbered below).
      if (fresh.data.upsell && /^Phase \d+:/.test(String(prev.data.heading || ""))) data.heading = fresh.data.heading;
      if (!fresh.data.upsell && prev.data.upsell) data.heading = fresh.data.heading;
      return { ...fresh, id: prev.id, hidden: prev.hidden, data };
    }
    return { ...prev, kind: fresh.kind };
  });
  // Slides the user added themselves (not built from services) stay, just before the closing slide.
  const left = new Set([...pool.values()].flat());
  const extras = old.slides.filter((slide) => left.has(slide) && slide.kind !== "service" && !derived.has(slide.kind) && slide.kind !== "offers" && slide.kind !== "adcampaign");
  const closing = slides.findIndex((slide) => slide.kind === "closing");
  slides.splice(closing >= 0 ? closing : slides.length, 0, ...extras);
  return renumberPhases({ ...old, slides });
}
