"use client";
// Phones (25 Nov): weapon-wheel section menu on the bottom bar.
// The second row of section tabs (Leads: Contacts · Pipeline · Conversations, Scheduling, Books, Operations, Tasks,
// Content…) no longer sits above the bottom bar. Tap a bottom-bar icon → that page opens and its sections fan out
// above the icon in an arc. Pick one and the wheel closes (so does tapping the centre ✕, outside it, or Escape).
// The page's own tab row stays in the DOM (hidden by CSS via html.msm-on) and is the single source of truth:
// the wheel reads its buttons and clicks the real one, so every page keeps its own tab logic.
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";

const TABS_SEL = ".page-content .crm-tabs, .page-content .ai-task-tabs, .page-content .ops-tabs, .page-content .content-page .cv-seg";
const ITEM_SEL = ".tn-nav .tn-item";

type Entry = { key: string; label: string; count: string; icon: string; selected: boolean; el: HTMLElement };
type Wheel = { entries: Entry[]; hubX: number; hubY: number; cx: number; radius: number };

function readTabs(row: HTMLElement | null): Entry[] {
  if (!row) return [];
  return [...row.children].filter((child): child is HTMLElement => child instanceof HTMLElement && /^(BUTTON|A)$/.test(child.tagName)).map((el, index) => {
    const short = el.querySelector(".lbl-short")?.textContent?.trim();
    const countEl = [...el.children].reverse().find((child) => child.tagName === "SPAN" && /^\d+\+?$/.test(child.textContent?.trim() || ""));
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("svg, .lbl-long").forEach((node) => node.remove());
    if (countEl) [...clone.children].reverse().find((child) => child.tagName === "SPAN" && child.textContent === countEl.textContent)?.remove();
    const label = short || clone.textContent?.replace(/\s+/g, " ").trim() || el.getAttribute("aria-label") || "";
    const svg = el.querySelector("svg");
    const selected = el.getAttribute("aria-selected") === "true" || /\b(active|on|selected)\b/.test(el.className);
    return { key: `${index}-${label}`, label, count: countEl?.textContent?.trim() || "", icon: svg ? svg.outerHTML : "", selected, el };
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
    root.classList.toggle("msm-on", phone);
    return () => root.classList.remove("msm-on");
  }, [phone]);

  // After a tap, wait for the page to show its own tab row (a new one if we navigated), then fan the wheel out.
  const openFor = useCallback((item: HTMLElement, previousRow: HTMLElement | null, wasActive: boolean) => {
    const id = ++attemptId.current;
    const started = performance.now();
    const attempt = () => {
      if (id !== attemptId.current) return;
      const row = document.querySelector<HTMLElement>(TABS_SEL);
      const fresh = row && (wasActive || row !== previousRow) && item.classList.contains("active");
      const entries = fresh ? readTabs(row) : [];
      if (entries.length > 1) {
        const r = item.getBoundingClientRect();
        const vw = window.innerWidth;
        const radius = Math.min(150, Math.max(108, entries.length * 24));
        const hubX = r.left + r.width / 2;
        const hubY = r.top + r.height / 2;
        const cx = Math.min(Math.max(hubX, radius + 40), vw - radius - 40);
        setWheel({ entries, hubX, hubY, cx, radius });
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
      // Tapping the page you're on while its wheel is open closes it.
      if (wasActive && wheelRef.current) { event.preventDefault(); event.stopPropagation(); setWheel(null); attemptId.current++; return; }
      if (wasActive) { event.preventDefault(); event.stopPropagation(); }
      setWheel(null);
      openFor(item, document.querySelector<HTMLElement>(TABS_SEL), wasActive);
    };
    const onContext = (event: Event) => { if ((event.target as HTMLElement | null)?.closest(ITEM_SEL)) event.preventDefault(); };
    document.addEventListener("click", onClick, true);
    document.addEventListener("contextmenu", onContext, true);
    return () => { document.removeEventListener("click", onClick, true); document.removeEventListener("contextmenu", onContext, true); };
  }, [phone, openFor]);

  useEffect(() => {
    if (!wheel) return;
    const close = () => setWheel(null);
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("resize", close); };
  }, [wheel]);

  if (!phone || !wheel) return null;
  const { entries, hubX, hubY, cx, radius } = wheel;
  const n = entries.length;
  // Fan across the top half: 170° (left) → 10° (right), evenly spaced; centred on the hub (nudged in from the edges).
  const start = 170, end = 10;
  const host = document.querySelector(".app-shell") || document.body;
  return createPortal(<>
    <button type="button" className="msm-scrim" aria-label="Close sections" onClick={() => setWheel(null)} />
    <div className="msm-wheel" role="menu" aria-label="Sections" style={{ left: cx, top: hubY } as CSSProperties}>
      <span className="msm-ring" aria-hidden="true" style={{ width: radius * 2 + 92, height: radius * 2 + 92 } as CSSProperties} />
      {entries.map((entry, i) => {
        const angle = (n === 1 ? 90 : start - ((start - end) * i) / (n - 1)) * (Math.PI / 180);
        const x = Math.cos(angle) * radius;
        const y = -Math.sin(angle) * radius;
        return <button key={entry.key} type="button" role="menuitemradio" aria-checked={entry.selected} aria-label={entry.label} className={`msm-spoke${entry.selected ? " on" : ""}`}
          style={{ "--x": `${x}px`, "--y": `${y}px`, "--hx": `${hubX - cx}px`, "--d": `${i * 28}ms` } as CSSProperties}
          onClick={() => { setWheel(null); entry.el.click(); }}>
          <span className="msm-disc">{entry.icon ? <span className="msm-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: entry.icon }} /> : <b aria-hidden="true">{entry.label.slice(0, 1)}</b>}{entry.count && <span className="msm-count">{entry.count}</span>}</span>
          <span className="msm-label">{entry.label}</span>
        </button>;
      })}
      <button type="button" className="msm-hub" aria-label="Close sections" style={{ "--hx": `${hubX - cx}px` } as CSSProperties} onClick={() => setWheel(null)}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
    </div>
  </>, host);
}
