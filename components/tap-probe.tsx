"use client";

import { useEffect } from "react";

// Touch devices only: when a tap doesn't produce a click (or a script error happens), send a small report
// (what was tapped, what was on top, whether something blocked it) so phone-only bugs can be found and fixed.
const describe = (el: Element | null) => {
  if (!el) return "none";
  const out: string[] = [];
  let node: Element | null = el;
  for (let i = 0; node && i < 4; i++, node = node.parentElement) {
    const cls = typeof node.className === "string" ? node.className.trim().split(/\s+/).slice(0, 3).join(".") : "";
    out.push(`${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : ""}${cls ? `.${cls}` : ""}`);
  }
  return out.join(" < ").slice(0, 300);
};

export function TapProbe() {
  useEffect(() => {
    if (!window.matchMedia("(pointer: coarse)").matches && !(navigator.maxTouchPoints > 0)) return;
    let sent = 0;
    const errors: string[] = [];
    const send = (kind: string, data: Record<string, unknown>) => {
      if (sent++ > 60) return;
      const body = JSON.stringify({ kind, path: location.pathname + location.search, vw: innerWidth, vh: innerHeight, vv: window.visualViewport ? [Math.round(window.visualViewport.width), Math.round(window.visualViewport.height), Math.round(window.visualViewport.offsetTop), window.visualViewport.scale] : null, standalone: window.matchMedia("(display-mode: standalone)").matches, errors: errors.slice(-5), ...data });
      try { if (!navigator.sendBeacon?.("/api/tap-probe", new Blob([body], { type: "text/plain" }))) void fetch("/api/tap-probe", { method: "POST", body, keepalive: true }); } catch { /* ignore */ }
    };
    const onError = (event: ErrorEvent) => { errors.push(String(event.message || event.error?.message || "error").slice(0, 200)); if (errors.length <= 3) send("error", { message: errors[errors.length - 1] }); };
    const onRejection = (event: PromiseRejectionEvent) => { errors.push(`rejection: ${String((event.reason as Error)?.message || event.reason).slice(0, 200)}`); };
    let down: { x: number; y: number; at: number; target: string; top: string; control: string; moved: boolean } | null = null;
    let clicked = false, cancelled = false, touchPrevented = false;
    let timer = 0, rescueTimer = 0;
    let downControl: HTMLElement | null = null;
    // iPhone sometimes swallows a tap on a button (no click at all). If a clean tap on a button/link produces no click
    // within 350ms, click it for the user; if the real click turns up late, it's ignored so nothing runs twice.
    let rescued: { el: HTMLElement; until: number } | null = null;
    const onDown = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return;
      window.clearTimeout(timer);
      clicked = false; cancelled = false; touchPrevented = false;
      window.clearTimeout(rescueTimer);
      const ctl = (event.target as Element)?.closest?.<HTMLElement>("button, a[href], [role='button'], [role='tab'], [role='option'], [role='menuitem'], summary");
      downControl = ctl && !(ctl as HTMLButtonElement).disabled && ctl.getAttribute("aria-disabled") !== "true" ? ctl : null;
      down = { x: Math.round(event.clientX), y: Math.round(event.clientY), at: Date.now(), target: describe(event.target as Element), top: describe(document.elementFromPoint(event.clientX, event.clientY)), control: describe((event.target as Element)?.closest?.("button, a, select, input, label, summary, [role='button'], [role='tab'], [role='option'], [role='menuitem']") || null), moved: false };
    };
    const onMove = (event: PointerEvent) => { if (down && event.pointerType === "touch" && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 10) down.moved = true; };
    const onCancel = () => { cancelled = true; };
    const onTouchLate = (event: TouchEvent) => { if (event.defaultPrevented) touchPrevented = true; };
    // Screen freezes: if the page stops responding for over a second (taps can't land while it's frozen), report how
    // long and how soon after the last tap, so the cause can be found.
    let lastTick = Date.now(), lastTapAt = 0, freezeSent = 0;
    const ticker = window.setInterval(() => {
      const now = Date.now(), gap = now - lastTick; lastTick = now;
      if (gap > 1200 && !document.hidden && freezeSent < 15) { freezeSent++; send("freeze", { ms: gap, sinceTap: lastTapAt ? now - gap - lastTapAt : null, active: describe(document.activeElement) }); }
    }, 250);
    const onVisible = () => { lastTick = Date.now(); };
    document.addEventListener("visibilitychange", onVisible);
    // Dead taps: a button was tapped, the click arrived, but nothing on screen changed at all.
    let deadSent = 0;
    const watchDead = (control: Element) => {
      if (deadSent >= 20 || /^(input|select|textarea|label)$/i.test(control.tagName)) return;
      let changed = false;
      const observer = new MutationObserver(() => { changed = true; observer.disconnect(); });
      observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      window.setTimeout(() => { observer.disconnect(); if (!changed && control.isConnected) { deadSent++; send("dead", { control: describe(control), text: (control.textContent || control.getAttribute("aria-label") || "").trim().slice(0, 60) }); } }, 1500);
    };
    const onClick = (event: MouseEvent) => {
      if (rescued && Date.now() < rescued.until && (event.target as Node) && rescued.el.contains(event.target as Node) && event.isTrusted) { event.stopImmediatePropagation(); event.preventDefault(); rescued = null; return; }
      clicked = true;
      lastTapAt = Date.now();
      const ctl = (event.target as Element)?.closest?.("button, a[href], [role='button'], [role='tab'], [role='option'], [role='menuitem'], summary");
      if (ctl && (navigator.maxTouchPoints > 0)) watchDead(ctl);
    };
    const onUp = (event: PointerEvent) => {
      if (event.pointerType !== "touch" || !down) return;
      const d = down; down = null;
      if (d.moved) return; // a scroll, not a tap
      const control = downControl; downControl = null;
      if (control && !cancelled && Date.now() - d.at < 700) {
        rescueTimer = window.setTimeout(() => {
          if (clicked || !control.isConnected) return;
          rescued = { el: control, until: Date.now() + 1000 };
          control.click();
          send("rescued", { control: describe(control), x: d.x, y: d.y });
        }, 350);
      }
      timer = window.setTimeout(() => {
        const state = { url: location.search, scope: document.querySelector(".client-scope-trigger")?.textContent?.trim().slice(0, 40) || "", scopeMenu: Boolean(document.querySelector(".client-scope-menu")), moreMenu: Boolean(document.querySelector(".tn-more-menu")), active: describe(document.activeElement), vv: window.visualViewport ? [Math.round(window.visualViewport.height), Math.round(window.visualViewport.offsetTop)] : null };
        // Taps in the top bar or inside the account menus are always reported for now (sub-account picker bug on iPhone).
        const inBar = /client-scope|tn-bar|tn-left|tn-more|client-focus|client-dot/.test(`${d.control} ${d.target} ${d.top}`);
        if (clicked && !inBar) return;
        if (!clicked && (d.control === "none" || /^(input|select)/.test(d.control)) && !inBar) return;
        send(clicked ? "tap" : "no-click", { ...d, upTarget: describe(event.target as Element), clicked, cancelled, touchPrevented, ms: Date.now() - d.at, state });
      }, 700);
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onCancel, true);
    window.addEventListener("touchstart", onTouchLate, { passive: true });
    window.addEventListener("touchend", onTouchLate, { passive: true });
    window.addEventListener("click", onClick, true);
    const hello = window.setTimeout(() => send("loaded", { ua: navigator.userAgent.slice(0, 200) }), 4000);
    return () => {
      window.clearTimeout(timer); window.clearTimeout(hello); window.clearTimeout(rescueTimer); window.clearInterval(ticker); document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("error", onError); window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("pointerdown", onDown, true); window.removeEventListener("pointermove", onMove, true); window.removeEventListener("pointerup", onUp, true); window.removeEventListener("pointercancel", onCancel, true);
      window.removeEventListener("touchstart", onTouchLate); window.removeEventListener("touchend", onTouchLate); window.removeEventListener("click", onClick, true);
    };
  }, []);
  return null;
}
