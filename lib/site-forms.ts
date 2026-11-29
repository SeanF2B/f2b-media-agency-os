// Client website forms managed from Operations → Forms.
// One row per form (client + form key). `definition` holds steps, questions and logic; `settings` holds
// who is notified, where the lead lands, the thank-you page and which pages show the form.
// Forms that only exist in the submission log (not yet registered) are listed too, so nothing is hidden.

export type FormOption = { label: string; value: string; hint?: string };
export type FormField = { id: string; label: string; type: "choice" | "text" | "email" | "tel" | "textarea" | "photos" | "select"; required?: boolean; options?: FormOption[]; step: string; showWhen?: { field: string; equals: string[] } };
export type FormRule = { id: string; when: { field: string; equals: string }; then: Array<{ action: "tag" | "urgent" | "stage" | "notify"; value: string }> };
export type FormDefinition = { steps: Array<{ id: string; title: string }>; fields: FormField[]; rules: FormRule[] };
export type FormSettings = { status: "live" | "paused"; notify: string[]; stageId?: string; thankYouUrl?: string; estimates?: Record<string, number>; pages: { mode: "all" | "include" | "exclude"; paths: string[] } };
export type SiteForm = { id: string; clientId: string; formKey: string; name: string; site: string; definition: FormDefinition; settings: FormSettings; updatedAt: string; updatedBy: string };

export const SITE_FORMS_SQL = [
  "CREATE TABLE IF NOT EXISTS site_forms (id TEXT PRIMARY KEY NOT NULL, owner_id TEXT NOT NULL, client_id TEXT NOT NULL, form_key TEXT NOT NULL, name TEXT NOT NULL, site TEXT NOT NULL DEFAULT '', definition TEXT NOT NULL DEFAULT '{}', settings TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL, updated_by TEXT NOT NULL DEFAULT '')",
  "CREATE UNIQUE INDEX IF NOT EXISTS site_forms_key_idx ON site_forms(owner_id, form_key)",
  "CREATE TABLE IF NOT EXISTS site_form_history (id TEXT PRIMARY KEY NOT NULL, owner_id TEXT NOT NULL, form_id TEXT NOT NULL, summary TEXT NOT NULL, snapshot TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL DEFAULT '')",
  "CREATE INDEX IF NOT EXISTS site_form_history_idx ON site_form_history(owner_id, form_id, created_at DESC)",
];

const PRO_ROOFERS = "a93e6dbd-0d34-46ec-ba5a-6be474d15882";
const opt = (label: string, value = label, hint?: string): FormOption => ({ label, value, ...(hint ? { hint } : {}) });
const jobs: Array<[string, string, string, Array<[string, string, string[]]>]> = [
  ["leak", "Roof leak", "Water coming in", [["leaking", "Is it leaking now?", ["Yes, leaking now", "Only in heavy rain", "Not at the moment"]]]],
  ["roof-repair", "Roof repair", "Slates, tiles, flashing, chimney", [["problem", "What’s the problem?", ["Slipped or missing slates/tiles", "Flashing or chimney", "Storm damage", "Not sure"]]]],
  ["flat-roof", "Flat roof", "Repair or replace", [["size", "Roughly how big?", ["Small (porch / garage)", "Medium (extension)", "Large"]], ["covering", "What’s it covered with?", ["Felt", "EPDM rubber", "Fibreglass (GRP)", "Not sure"]]]],
  ["new-roof", "New roof / replacement", "Full re-roof", [["project", "What’s the project?", ["Replace an existing roof", "New build", "Extension / dormer", "Commercial building"]]]],
  ["gutters", "Gutters", "Repair, replace or new", [["need", "What do you need?", ["Repair", "Replace", "New gutters"]]]],
  ["fascia-soffit", "Fascia & soffit", "uPVC roofline", [["need-fs", "What needs doing?", ["Repair a section", "Replace fascia & soffit", "Fascia, soffit & gutters"]]]],
  ["cleaning", "Roof cleaning", "Moss & algae", [["roof", "What’s the roof covered with?", ["Concrete tiles", "Slates", "Not sure"]]]],
  ["verge-ridge", "Dry verge / ridge", "Roof edges & ridge tiles", [["part", "Which part?", ["Verge (gable edges)", "Ridge tiles", "Both", "Not sure"]]]],
  ["other", "Something else", "Tell us more", []],
];

/** Forms we built ourselves, registered with their real structure the first time Forms is opened. */
export function builtInForms(): Array<Omit<SiteForm, "id" | "updatedAt" | "updatedBy">> {
  const quoteFields: FormField[] = [
    { id: "jobType", label: "What do you need?", type: "choice", required: true, step: "job", options: jobs.map(([value, label, hint]) => opt(label, value, hint)) },
    ...jobs.flatMap(([value, , , questions]) => questions.map(([id, label, options]): FormField => ({ id, label, type: "choice", step: "job", options: options.map((item) => opt(item)), showWhen: { field: "jobType", equals: [value] } }))),
    { id: "urgency", label: "How soon?", type: "choice", step: "job", options: [opt("Leaking now", "emergency"), opt("Urgent", "urgent"), opt("In the next few weeks", "soon"), opt("Planning / getting quotes", "planning")] },
    { id: "name", label: "Your name", type: "text", required: true, step: "contact" },
    { id: "phone", label: "Phone", type: "tel", required: true, step: "contact" },
    { id: "email", label: "Email", type: "email", step: "contact" },
    { id: "town", label: "Town / area", type: "text", step: "contact" },
    { id: "propertyType", label: "Property type", type: "select", step: "contact", options: [opt("Detached house", "detached"), opt("Semi-detached / terraced", "semi-terraced"), opt("Bungalow", "bungalow"), opt("Apartment / multi-unit", "apartment"), opt("Commercial / agricultural", "commercial")] },
    { id: "details", label: "Anything else?", type: "textarea", step: "contact" },
    { id: "photos", label: "Photos (up to 4)", type: "photos", step: "contact" },
  ];
  const base: FormSettings = { status: "live", notify: ["proroofersgalway@gmail.com"], thankYouUrl: "", pages: { mode: "all", paths: [] } };
  return [
    { clientId: PRO_ROOFERS, formKey: `site:${PRO_ROOFERS}:quote`, name: "Free quote form", site: "proroofersgalway.ie", settings: base,
      definition: { steps: [{ id: "job", title: "What needs doing?" }, { id: "contact", title: "Where should we call you back?" }], fields: quoteFields,
        rules: [
          { id: "r-emergency", when: { field: "urgency", equals: "emergency" }, then: [{ action: "tag", value: "Emergency" }, { action: "urgent", value: "" }] },
          { id: "r-leaking", when: { field: "leaking", equals: "Yes, leaking now" }, then: [{ action: "tag", value: "Emergency" }, { action: "urgent", value: "" }] },
        ] } },
    { clientId: PRO_ROOFERS, formKey: `site:${PRO_ROOFERS}:contact`, name: "Contact form", site: "proroofersgalway.ie", settings: { ...base, pages: { mode: "include", paths: ["/contact/"] } },
      definition: { steps: [{ id: "main", title: "Contact" }], fields: [
        { id: "name", label: "Name", type: "text", required: true, step: "main" }, { id: "phone", label: "Phone", type: "tel", required: true, step: "main" },
        { id: "email", label: "Email", type: "email", step: "main" }, { id: "message", label: "Message", type: "textarea", required: true, step: "main" }], rules: [] } },
  ];
}

/** Rough starting estimates (EUR) for the built-in roofing quote form, used until the client sets their own in Forms → Settings. */
export const DEFAULT_JOB_ESTIMATES: Record<string, number> = { leak: 350, "roof-repair": 600, "flat-roof": 3500, "new-roof": 12000, gutters: 900, "fascia-soffit": 3000, cleaning: 600, "verge-ridge": 1200 };

/** Rough value for a lead: the form's saved estimate for the chosen job, else the built-in default. */
export function estimateFor(settings: FormSettings | null, jobType: string): number {
  const own = settings?.estimates?.[jobType];
  if (typeof own === "number" && own >= 0) return own;
  return DEFAULT_JOB_ESTIMATES[jobType] || 0;
}

/** Service names worked out from the page / form answers when a site sends a generic label ("Get in touch", "Contact").
 *  Shared by every client site: first match wins, so the more specific patterns come first. */
export const SERVICE_PATTERNS: Array<[RegExp, string]> = [
  [/full[- ]house[- ]renovation|whole[- ]house/i, "Full house renovation"],
  [/renovation[- ]and[- ]extension|renovate[- ]and[- ]extend/i, "Renovation & extension"],
  [/extension/i, "House extension"],
  [/renovation|refurb/i, "House renovation"],
  [/project[- ]management/i, "Project management"],
  [/turnkey|full[- ]service|luxury[- ]interior/i, "Full-service interior design"],
  [/bespoke|joinery/i, "Bespoke joinery"],
  [/makeover/i, "Interior makeover"],
  [/consultancy|consultation/i, "Design consultation"],
  [/interior[- ]design|^design (only|and delivery)$/i, "Interior design"],
  [/kitchen/i, "Kitchen"],
  [/bathroom/i, "Bathroom"],
  [/flat[- ]roof/i, "Flat roof"],
  [/new[- ]roof|roof[- ]replacement|re-?roof/i, "New roof"],
  [/roof[- ]clean|moss/i, "Roof cleaning"],
  [/roof|leak/i, "Roof repair"],
  [/gutter/i, "Gutters"],
  [/fascia|soffit/i, "Fascia & soffit"],
  [/immersion/i, "Immersion"],
  [/boiler/i, "Boiler"],
  [/heat[- ]pump/i, "Heat pump"],
  [/heating|radiator/i, "Heating"],
  [/plumb/i, "Plumbing"],
  [/power[- ]wash|pressure[- ]wash/i, "Power washing"],
  [/driveway|patio/i, "Driveway & patio cleaning"],
  [/window[- ]clean/i, "Window cleaning"],
  [/clean/i, "Exterior cleaning"],
  [/handyman|handy[- ]man/i, "Handyman job"],
  [/tattoo/i, "Tattoo"],
  [/bridal|wedding/i, "Bridal makeup"],
  [/make-?up|mua/i, "Makeup"],
  [/electric/i, "Electrical"],
];
/** Rough starting values per service (€), used when the form has no estimate of its own. Always shown as an estimate. */
export const SERVICE_ESTIMATES: Record<string, number> = {
  "full house renovation": 80000, "renovation & extension": 120000, "house extension": 70000, "house renovation": 45000,
  "project management": 10000, "full-service interior design": 30000, "bespoke joinery": 8000, "interior makeover": 6000,
  "design consultation": 500, "interior design": 15000, kitchen: 20000, bathroom: 12000,
  "flat roof": 3500, "new roof": 12000, "roof cleaning": 600, "roof repair": 600, gutters: 900, "fascia & soffit": 3000,
  immersion: 250, boiler: 2500, "heat pump": 12000, heating: 3000, plumbing: 250,
  "power washing": 300, "driveway & patio cleaning": 350, "window cleaning": 120, "exterior cleaning": 400,
  "handyman job": 250, tattoo: 250, "bridal makeup": 450, makeup: 120, electrical: 400,
};
export const GENERIC_JOB = /\b(get in touch|contact|enquir\w*|quote|book\w*|consult\w*|hero|footer|form|lead)\b|^(something else|other|website|home)$/i;
/** Value picked from a form answer (e.g. Red Island's "Design and delivery"), before the per-service fallback. */
export const ANSWER_ESTIMATES: Record<string, number> = {
  "design only": 3000, "design and delivery": 15000, "not sure yet": 6000, "one-off self-build": 20000, "bought off-plan": 10000,
  "whole house": 25000, "main living spaces": 12000, "joinery and storage": 8000, "kitchen & living": 12000, "kitchen and living": 12000,
  "bedrooms & bathrooms": 8000, "bedroom suite": 8000, "the whole home": 25000, "full renovation": 15000, "interior revamp": 6000,
  "extension build": 10000, "renovation / extension": 15000, "new build": 20000, "every room": 20000, "key living areas": 10000,
  "ground floor": 12000, "refurbishment": 8000, "reconfiguration": 12000,
  // Overall project budget bands (Red Island "anticipated overall project investment") → the low end of the band.
  "under €100,000": 50000, "€100,000 – €250,000": 100000, "€250,000 – €500,000": 250000, "€500,000 – €750,000": 500000,
  "€750,000 – €1 million": 750000, "€1 million +": 1000000,
};
export function answerEstimate(settings: FormSettings | null, answers: Array<[string, string]>): number {
  for (const [, a] of answers) { const k = a.trim().toLowerCase(); const own = settings?.estimates?.[k]; if (typeof own === "number" && own > 0) return own; if (ANSWER_ESTIMATES[k]) return ANSWER_ESTIMATES[k]; }
  return 0;
}
export function serviceFrom(...texts: string[]): string {
  for (const t of texts) { if (!t) continue; for (const [re, label] of SERVICE_PATTERNS) if (re.test(t)) return label; }
  return "";
}
/** Estimate for a service label: the form's own figure (by label) first, then the built-in rough value. */
export function serviceEstimate(settings: FormSettings | null, service: string): number {
  const key = service.trim().toLowerCase();
  const own = settings?.estimates?.[key] ?? settings?.estimates?.[service];
  if (typeof own === "number" && own >= 0) return own;
  return SERVICE_ESTIMATES[key] || 0;
}

export const emptyDefinition = (): FormDefinition => ({ steps: [{ id: "main", title: "Form" }], fields: [], rules: [] });
export const defaultSettings = (): FormSettings => ({ status: "live", notify: [], thankYouUrl: "", pages: { mode: "all", paths: [] } });

export function parseJson<T>(raw: string | null | undefined, fallback: T): T { try { const value = JSON.parse(raw || ""); return value && typeof value === "object" ? value as T : fallback; } catch { return fallback; } }

/** Settings for a form key, used by the live lead relay (one indexed read). */
export async function formSettingsFor(db: D1Database, ownerId: string, formKey: string): Promise<FormSettings | null> {
  try {
    const row = await db.prepare("SELECT settings FROM site_forms WHERE owner_id=?1 AND form_key=?2").bind(ownerId, formKey).first<{ settings: string }>();
    return row ? parseJson<FormSettings>(row.settings, defaultSettings()) : null;
  } catch { return null; }
}
