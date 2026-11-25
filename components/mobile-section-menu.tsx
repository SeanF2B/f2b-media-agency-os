"use client";
// Phones (25 Nov): the second row of section tabs (Leads: Contacts · Pipeline · Conversations, Scheduling, Books,
// Operations, Tasks, Content…) no longer sits above the bottom bar on every page. Instead:
//   • press and hold a bottom-bar icon → that page opens and its sections pop up; pick one and the pop-up closes
//   • tap the icon of the page you're already on → the same pop-up
// The page's own tab row stays in the DOM (hidden by CSS via html.msm-on) and is the single source of truth:
// this menu reads its buttons and clicks the real one, so every page keeps its own tab logic.
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const TABS_SEL = ".page-content .crm-tabs, .page-content .ai-task-tabs, .page-content .ops-tabs, .page-content .content-page .cv-seg";
const ITEM_SEL = ".tn-nav .tn-item";
const HOLD_MS = 420;

type Entry = { key: string; label: string; count: string; icon: string; selected: boolean; el: HTMLElement };

function readTabs(): Entry[] {
  const row = document.querySelector<HTMLElement>(TABS_SEL);
  if (!row) return [];
  return [...row.children].filter((child): child is HTMLElement => child instanceof HTMLElement && /^(BUTTON|A)$/.test(child.tagName)).map((el, index) => {
    const long = el.querySelector(".lbl-long")?.textContent?.trim();
    const countEl = [...el.children].reverse().find((child) => child.tagName === "SPAN" && /^\d+\+?$/.test(child.textContent?.trim() || ""));
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("svg, .lbl-short").forEach((node) => node.remove());
    if (countEl) [...clone.children].reverse().find((child) => child.tagName === "SPAN" && child.textContent === countEl.textContent)?.remove();
    const label = long || clone.textContent?.replace(/\s+/g, " ").trim() || el.getAttribute("aria-label") || "";
    const svg = el.querySelector("svg");
    const selected = el.getAttribute("aria-selected") === "true" || /\b(active|on|selected)\b/.test(el.className);
    return { key: `${index}-${label}`, label, count: countEl?.textContent?.trim() || "", icon: svg ? svg.outerHTML : "", selected, el };
  }).filter((entry) => entry.label);
}

export function MobileSectionMenu() {
  const [phone, setPhone] = useState(false);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [bottom, setBottom] = useState(96);
  const hold = useRef<{ timer: number; x: number; y: number; item: HTMLElement | null; fired: boolean }>({ timer: 0, x: 0, y: 0, item: null, fired: false });
  const passClick = useRef(false);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 860px)");
    const sync = () => setPhone(mq.matches);
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("msm-on", phone);
    return () => root.classList.remove("msm-on");
  }, [phone]);

  // Waits (briefly) for the page to render its tab row after navigating, then opens the pop-up.
  const openMenu = useCallback(() => {
    const started = performance.now();
    const attempt = () => {
      const found = readTabs();
      if (found.length > 1) {
        const bar = document.querySelector<HTMLElement>(".tn-nav")?.getBoundingClientRect();
        setBottom(bar && bar.height > 0 ? Math.max(12, Math.round(window.innerHeight - bar.top + 10)) : 96);
        setEntries(found);
        return;
      }
      if (performance.now() - started < 1500) requestAnimationFrame(attempt);
    };
    attempt();
  }, []);

  useEffect(() => {
    if (!phone) return;
    const state = hold.current;
    const clear = () => { window.clearTimeout(state.timer); state.timer = 0; };
    const onDown = (event: PointerEvent) => {
      const item = (event.target as HTMLElement | null)?.closest<HTMLElement>(ITEM_SEL);
      if (!item) return;
      clear();
      state.item = item; state.x = event.clientX; state.y = event.clientY; state.fired = false;
      state.timer = window.setTimeout(() => {
        state.timer = 0; state.fired = true;
        try { navigator.vibrate?.(12); } catch { /* not supported */ }
        if (!item.classList.contains("active")) { passClick.current = true; item.click(); passClick.current = false; }
        openMenu();
      }, HOLD_MS);
    };
    const onMove = (event: PointerEvent) => { if (state.timer && Math.hypot(event.clientX - state.x, event.clientY - state.y) > 10) clear(); };
    const onUp = () => clear();
    const onClick = (event: MouseEvent) => {
      if (passClick.current) return;
      const item = (event.target as HTMLElement | null)?.closest<HTMLElement>(ITEM_SEL);
      if (!item) return;
      // The release after a long press is not a second tap.
      if (state.fired && state.item === item) { state.fired = false; event.preventDefault(); event.stopPropagation(); return; }
      // Tapping the page you're already on opens its sections.
      if (item.classList.contains("active") && readTabs().length > 1) { event.preventDefault(); event.stopPropagation(); openMenu(); }
    };
    const onContext = (event: Event) => { if ((event.target as HTMLElement | null)?.closest(ITEM_SEL)) event.preventDefault(); };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("pointermove", onMove, true);
    document.addEventListener("pointerup", onUp, true);
    document.addEventListener("pointercancel", onUp, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("contextmenu", onContext, true);
    return () => {
      clear();
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("pointermove", onMove, true);
      document.removeEventListener("pointerup", onUp, true);
      document.removeEventListener("pointercancel", onUp, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("contextmenu", onContext, true);
    };
  }, [phone, openMenu]);

  useEffect(() => {
    if (!entries) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setEntries(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [entries]);

  if (!phone || !entries) return null;
  const host = document.querySelector(".app-shell") || document.body;
  return createPortal(<>
    <button type="button" className="msm-scrim" aria-label="Close sections" onClick={() => setEntries(null)} />
    <div className="msm-sheet" role="menu" aria-label="Sections" style={{ bottom }}>
      {entries.map((entry) => <button key={entry.key} type="button" role="menuitemradio" aria-checked={entry.selected} className={entry.selected ? "on" : ""} onClick={() => { setEntries(null); entry.el.click(); }}>
        {entry.icon ? <span className="msm-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: entry.icon }} /> : <span className="msm-icon" aria-hidden="true" />}
        <span className="msm-label">{entry.label}</span>
        {entry.count && <span className="msm-count">{entry.count}</span>}
      </button>)}
    </div>
  </>, host);
}
