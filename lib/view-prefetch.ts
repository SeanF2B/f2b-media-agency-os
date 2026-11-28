// Warm the code and data for heavy tabs before they're opened (idle time + nav hover),
// so switching to Scheduling / Conversations / Tasks shows content straight away.
// Kept free of view imports so it doesn't pull those chunks into the main bundle.
import { prefetchView } from "@/lib/view-cache";

const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const mondayOf = (d: Date) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); const wd = (x.getDay() + 6) % 7; return addDays(x, -wd); };

export const schedulingCacheKey = (scope: string, week: Date) => `sch:${scope || "agency"}:${week.toISOString().slice(0, 10)}`;
export const schedulingUrl = (scope: string, week: Date) => `/api/scheduling?clientId=${encodeURIComponent(scope || "agency")}&from=${addDays(week, -35).toISOString()}&to=${addDays(week, 70).toISOString()}`;
export const currentWeek = () => mondayOf(new Date());

export const conversationsCacheKey = (scope: string) => `conv:threads:${scope || "agency"}`;
export const conversationsUrl = (scope: string) => `/api/conversations?view=threads&clientId=${encodeURIComponent(scope || "agency")}`;

const chunks: Record<string, () => Promise<unknown>> = {
  Scheduling: () => import("@/components/scheduling-view"),
  Operations: () => import("@/components/operations-view"),
  Tasks: () => import("@/components/operations-view"),
};
const loadedChunks = new Set<string>();
function warmChunk(page: string) {
  const load = chunks[page];
  if (!load || loadedChunks.has(page)) return;
  loadedChunks.add(page);
  load().catch(() => loadedChunks.delete(page));
}

/** Called on nav hover / focus / pointerdown. Cheap and deduped. */
export function prefetchPage(page: string, scope: string, opts: { conversations?: boolean } = {}) {
  warmChunk(page);
  if (page === "Scheduling") { const w = currentWeek(); void prefetchView(schedulingCacheKey(scope, w), schedulingUrl(scope, w)); }
  if (page === "Conversations" || (page === "CRM" && opts.conversations)) void prefetchView(conversationsCacheKey(scope), conversationsUrl(scope));
}

/** Download the heavy tab code once the app is idle (no data requests, so no extra database reads). */
// Every other tab's code, fetched one by one in the background once the app has settled. With all the code
// already in memory, a deploy made while the app is open can't break a tab later (old files are gone after a
// deploy, which used to force a reload mid-tap).
const background: Array<() => Promise<unknown>> = [
  () => import("@/components/settings-view"), () => import("@/components/integrations-view"), () => import("@/components/sites-view"),
  () => import("@/components/seo-view"), () => import("@/components/google-ads-view"), () => import("@/components/meta-ads-view"),
  () => import("@/components/domains-dns-view"), () => import("@/components/client-contracts"), () => import("@/components/staff-messaging"),
  () => import("@/components/ai-agent-panel"), () => import("@/components/filing-flow"), () => import("@/components/full-marketing-audit"),
  () => import("@/components/onboarding-admin"), () => import("@/components/onboarding-wizard"), () => import("@/components/outreach/outreach-view"),
  () => import("@/components/proposal-studio-view"), () => import("@/components/email-marketing-view"), () => import("@/components/invoicing-view"),
  () => import("@/components/social-planner"), () => import("@/components/whatsapp-setup"), () => import("@/components/bot-trainer"),
  () => import("@/components/chess-view"),
];
let backgroundStarted = false;
// Phones: loading a tab's code (and its stylesheet, which re-styles the whole page) blocks the screen for a moment.
// Done while someone is tapping, iPhone drops or delays the tap ("taps do nothing"). So on touch screens each
// background load waits until the screen has been left alone for 3s, and stops while the app is in the background.
let lastTouch = 0;
const isTouch = () => typeof window !== "undefined" && (window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0);
function warmEverything() {
  if (backgroundStarted) return; backgroundStarted = true;
  const touch = isTouch();
  if (touch) ["pointerdown", "touchstart", "scroll", "keydown"].forEach((type) => window.addEventListener(type, () => { lastTouch = Date.now(); }, { capture: true, passive: true }));
  let i = 0;
  const next = () => {
    if (touch && (document.hidden || Date.now() - lastTouch < 3000)) { window.setTimeout(next, 1000); return; }
    const load = background[i++]; if (!load) return;
    load().catch(() => undefined).finally(() => window.setTimeout(next, touch ? 1200 : 400));
  };
  window.setTimeout(next, touch ? 15000 : 8000);
}

export function warmChunksWhenIdle() {
  const run = () => {
    if (!isTouch()) { warmChunk("Operations"); warmChunk("Scheduling"); warmEverything(); return; }
    // Phones: same, but only once the screen has been left alone (see warmEverything).
    ["pointerdown", "touchstart", "scroll"].forEach((type) => window.addEventListener(type, () => { lastTouch = Date.now(); }, { capture: true, passive: true }));
    const first = () => { if (document.hidden || Date.now() - lastTouch < 3000) { window.setTimeout(first, 1000); return; } warmChunk("Operations"); warmChunk("Scheduling"); warmEverything(); };
    window.setTimeout(first, 6000);
  };
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(run, { timeout: 4000 });
  else window.setTimeout(run, 2500);
}
