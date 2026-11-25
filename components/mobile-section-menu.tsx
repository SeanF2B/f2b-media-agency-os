"use client";
// Phones (25 Nov): pop-up section row on the bottom bar.
// The second row of section tabs (Leads: Contacts · Pipeline · Conversations, Scheduling, Books, Operations, Tasks,
// Content…) no longer sits above the bottom bar. Tap a bottom-bar icon → that page opens and its sections pop up in a
// straight row just above the bar. Pick one and the row closes (so does tapping outside it, the icon again, or Escape).
// The page's own tab row stays in the DOM (hidden by CSS via html.msm-on) and is the single source of truth:
// the row reads its buttons and clicks the real one, so every page keeps its own tab logic.
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";

const TABS_SEL = ".page-content .crm-tabs, .page-content .ai-task-tabs, .page-content .ops-tabs, .page-content .content-page .cv-seg";
const ITEM_SEL = ".tn-nav .tn-item";
// 25 Nov: the pop-up row froze taps on iPhone — off until it can be tested on a real device. Tabs stay above the bar.
const ROW_ENABLED = false;

// Tabs that don't carry their own icon get one by name, so every pop-up button has an icon.
const svg = (d: string) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const FALLBACK_ICONS: Array<[RegExp, string]> = [
  [/table|list/i, svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16"/>')],
  [/board|kanban|pipeline/i, svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 8v6M12 8v9M16 8v4"/>')],
  [/approv|review/i, svg('<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>')],
  [/history|done|finished|completed/i, svg('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>')],
  [/schedul|calendar|recurring/i, svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>')],
  [/open|todo|to do/i, svg('<circle cx="12" cy="12" r="9"/>')],
  [/setting/i, svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>')],
  [/client|team|staff|contact|people/i, svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6 6 0 0 1 3.5 5.5"/>')],
  [/report|stat|analytic|ads|seo/i, svg('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>')],
  [/post|content|media|photo/i, svg('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>')],
];
const iconFor = (label: string) => FALLBACK_ICONS.find(([re]) => re.test(label))?.[1] || svg('<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="9"/>');

// The page's own tab row is hidden (display:none), so pick the one whose parent is actually on screen —
// other screens can keep a copy mounted out of view.
function currentRow(): HTMLElement | null {
  const rows = [...document.querySelectorAll<HTMLElement>(TABS_SEL)];
  return rows.find((row) => (row.parentElement?.getClientRects().length || 0) > 0) || rows[0] || null;
}
// Small report for debugging phone taps on the pop-up (same endpoint as the tap probe).
function report(data: Record<string, unknown>) {
  try { const body = JSON.stringify({ kind: "msm", ...data }); if (!navigator.sendBeacon?.("/api/tap-probe", new Blob([body], { type: "text/plain" }))) void fetch("/api/tap-probe", { method: "POST", body, keepalive: true }); } catch { /* ignore */ }
}

// iPhone sometimes leaves part of a page unpainted (a blank block) after an overlay closes or the page changes.
// Nudging the page onto a new layer for two frames makes WebKit repaint it.
function repaint() {
  const el = document.querySelector<HTMLElement>(".page-content");
  if (!el) return;
  el.style.transform = "translateZ(0)";
  requestAnimationFrame(() => requestAnimationFrame(() => { el.style.transform = ""; }));
}

type Entry = { key: string; label: string; count: string; icon: string; selected: boolean; el: HTMLElement };
type Wheel = { entries: Entry[]; bottom: number };

function readTabs(row: HTMLElement | null): Entry[] {
  if (!row) return [];
  return [...row.children].filter((child): child is HTMLElement => child instanceof HTMLElement && /^(BUTTON|A)$/.test(child.tagName)).map((el, index) => {
    const short = el.querySelector(".lbl-short")?.textContent?.trim();
    const countEl = [...el.children].reverse().find((child) => child.tagName === "SPAN" && /^\d+\+?$/.test(child.textContent?.trim() || ""));
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("svg, .lbl-long").forEach((node) => node.remove());
    if (countEl) [...clone.children].reverse().find((child) => child.tagName === "SPAN" && child.textContent === countEl.textContent)?.remove();
    const label = short || clone.textContent?.replace(/\s+/g, " ").trim() || el.getAttribute("aria-label") || "";
    const own = el.querySelector("svg");
    const selected = el.getAttribute("aria-selected") === "true" || /\b(active|on|selected)\b/.test(el.className);
    return { key: `${index}-${label}`, label, count: countEl && countEl.textContent?.trim() !== "0" ? countEl.textContent!.trim() : "", icon: own ? own.outerHTML : iconFor(label), selected, el };
  }).filter((entry) => entry.label);
}

export function MobileSectionMenu() {
  const [phone, setPhone] = useState(false);
  const [wheel, setWheel] = useState<Wheel | null>(null);
  const wheelRef = useRef<Wheel | null>(null);
  wheelRef.current = wheel;
  const attemptId = useRef(0);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 860px)");
    const sync = () => setPhone(mq.matches);
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("msm-on", phone && ROW_ENABLED);
    return () => root.classList.remove("msm-on");
  }, [phone]);

  // After a tap, wait for the page to show its own tab row (a new one if we navigated), then pop the row up.
  const openFor = useCallback((item: HTMLElement, previousRow: HTMLElement | null, wasActive: boolean) => {
    const id = ++attemptId.current;
    const started = performance.now();
    const attempt = () => {
      if (id !== attemptId.current) return;
      const row = currentRow();
      const fresh = row && (wasActive || row !== previousRow) && item.classList.contains("active");
      const entries = fresh ? readTabs(row) : [];
      if (entries.length > 1) {
        const bar = document.querySelector<HTMLElement>(".tn-nav")?.getBoundingClientRect();
        const bottom = bar && bar.height > 0 && bar.top > window.innerHeight / 2 ? Math.round(window.innerHeight - bar.top + 10) : 96;
        setWheel({ entries, bottom });
        try { navigator.vibrate?.(10); } catch { /* not supported */ }
        return;
      }
      if (performance.now() - started < 2500) requestAnimationFrame(attempt);
    };
    requestAnimationFrame(attempt);
  }, []);

  useEffect(() => {
    if (!phone) return;
    const onClick = (event: MouseEvent) => {
      const item = (event.target as HTMLElement | null)?.closest<HTMLElement>(ITEM_SEL);
      if (!item) return;
      const wasActive = item.classList.contains("active");
      // Tapping the page you're on while its row is open closes it.
      if (wasActive && wheelRef.current) { event.preventDefault(); event.stopPropagation(); setWheel(null); attemptId.current++; return; }
      // Only the page you're on AND that has sections opens the row instead of its normal tap.
      if (wasActive && readTabs(currentRow()).length > 1) { event.preventDefault(); event.stopPropagation(); }
      setWheel(null);
      openFor(item, currentRow(), wasActive);
      [250, 800, 1600].forEach((ms) => window.setTimeout(repaint, ms));
    };
    // The row's own buttons and the scrim are handled natively (capture phase), and the page's tab is looked up
    // again at tap time — a page can re-render its tab row while the pop-up is open, leaving a stale button.
    const onRow = (event: MouseEvent) => {
      const t = event.target as HTMLElement | null;
      if (!t || !wheelRef.current) return;
      if (t.closest(".msm-scrim")) { event.preventDefault(); event.stopPropagation(); setWheel(null); return; }
      const btn = t.closest<HTMLElement>(".msm-row button[data-label]");
      if (!btn) return;
      event.preventDefault(); event.stopPropagation();
      const label = btn.dataset.label || "";
      const index = Number(btn.dataset.i || -1);
      setWheel(null);
      const fresh = readTabs(currentRow());
      const target = fresh.find((entry) => entry.label === label) || fresh[index];
      if (target) target.el.click();
      window.setTimeout(() => { const now = readTabs(currentRow()); report({ label, found: Boolean(target), connected: Boolean(target?.el.isConnected), labels: fresh.map((e) => e.label), selectedAfter: now.find((e) => e.selected)?.label || "" }); }, 400);
    };
    document.addEventListener("click", onRow, true);
    // Tasks filters sheet (opened from the bottom dock's Filters icon): a tap outside it closes it.
    const onOutside = (event: MouseEvent) => {
      if (!document.body.classList.contains("tasks-filters-open")) return;
      const t = event.target as HTMLElement | null;
      if (t && !t.closest(".pipeline-toolbar-filters, .task-mdock, .tasks-mobile-dock")) document.body.classList.remove("tasks-filters-open");
    };
    document.addEventListener("click", onOutside, true);
    const onContext = (event: Event) => { if ((event.target as HTMLElement | null)?.closest(ITEM_SEL)) event.preventDefault(); };
    if (ROW_ENABLED) document.addEventListener("click", onClick, true);
    document.addEventListener("contextmenu", onContext, true);
    return () => { document.removeEventListener("click", onClick, true); document.removeEventListener("click", onRow, true); document.removeEventListener("click", onOutside, true); document.removeEventListener("contextmenu", onContext, true); };
  }, [phone, openFor]);

  useEffect(() => {
    if (!wheel) return;
    document.documentElement.classList.add("msm-open");
    const close = () => setWheel(null);
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("resize", close); document.documentElement.classList.remove("msm-open"); [60, 400].forEach((ms) => window.setTimeout(repaint, ms)); };
  }, [wheel]);

  if (!ROW_ENABLED || !phone || !wheel) return null;
  const host = document.querySelector(".app-shell") || document.body;
  return createPortal(<>
    <button type="button" className="msm-scrim" aria-label="Close sections" />
    <div className="msm-row" role="menu" aria-label="Sections" style={{ bottom: wheel.bottom } as CSSProperties}>
      {wheel.entries.map((entry, i) => <button key={entry.key} type="button" role="menuitemradio" aria-checked={entry.selected} className={entry.selected ? "on" : ""} style={{ "--d": `${i * 35}ms` } as CSSProperties} data-label={entry.label} data-i={i}>
        <span className="msm-icon" aria-hidden="true">{entry.icon ? <span dangerouslySetInnerHTML={{ __html: entry.icon }} /> : <b>{entry.label.slice(0, 1)}</b>}{entry.count && <span className="msm-count">{entry.count}</span>}</span>
        <span className="msm-label">{entry.label}</span>
      </button>)}
    </div>
  </>, host);
}
