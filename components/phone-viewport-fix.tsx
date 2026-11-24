"use client";

import { useEffect } from "react";

// iPhone (home-screen app especially): while the keyboard or a date/time wheel is open, the visible area shrinks
// and the bottom tab bar, AI bot and bottom docks ride up into the middle of the screen ("footer jumping around").
// While it's open we hide those (html.kb-open). When it closes, iOS can leave the page shifted, so nudge it back.
export function PhoneViewportFix() {
  useEffect(() => {
    if (!window.matchMedia("(pointer: coarse)").matches && !(navigator.maxTouchPoints > 0)) return;
    const vv = window.visualViewport;
    const root = document.documentElement;
    const textLike = (el: Element | null) => !!el && (el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el as HTMLElement).isContentEditable || (el.tagName === "INPUT" && !/^(checkbox|radio|button|submit|reset|range|color|file|image)$/i.test((el as HTMLInputElement).type)));
    let open = false;
    const set = (next: boolean) => {
      if (next === open) return;
      open = next;
      root.classList.toggle("kb-open", next);
      if (!next) window.setTimeout(() => { const y = window.scrollY; window.scrollTo(0, y + 1); window.scrollTo(0, y); }, 60);
    };
    const update = () => {
      const shrunk = vv ? vv.height < window.innerHeight * 0.82 : false;
      set(shrunk || textLike(document.activeElement));
    };
    const onFocusIn = (event: FocusEvent) => { if (textLike(event.target as Element)) set(true); };
    const onFocusOut = () => window.setTimeout(update, 120);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    vv?.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    return () => {
      document.removeEventListener("focusin", onFocusIn); document.removeEventListener("focusout", onFocusOut);
      vv?.removeEventListener("resize", update); window.removeEventListener("orientationchange", update);
      root.classList.remove("kb-open");
    };
  }, []);
  return null;
}
