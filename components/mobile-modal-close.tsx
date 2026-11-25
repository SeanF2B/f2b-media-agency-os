"use client";
// Phones (25 Nov): every pop-up gets the same ✕ in its top-right corner, pinned while the pop-up scrolls.
// It closes the pop-up the way the pop-up already knows how: its own close/cancel button, else a tap on its
// backdrop, else Escape. Pop-ups that already have a close button in the corner keep theirs (no second ✕).
import { useEffect } from "react";

const DIALOG_SEL = ".modal, .crm-modal, .app-dialog, [role='dialog'], [aria-modal='true']";
const SKIP_SEL = ".msm-row, .ai-chat-panel, .tn-more-menu, .client-scope-menu, .books-dock";
const X_CLASS = "mmc-x";

const isVisible = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return r.width > 120 && r.height > 80; };

function closeTarget(dialog: HTMLElement): (() => void) {
  const buttons = [...dialog.querySelectorAll<HTMLElement>("button, a[role='button']")].filter((b) => !b.classList.contains(X_CLASS) && !(b as HTMLButtonElement).disabled);
  const own = buttons.find((b) => /^(close|dismiss)/i.test(b.getAttribute("aria-label") || "") || /^[✕×✖xX]$/.test(b.textContent?.trim() || "") || /\b(modal-close|close-button|close-btn|dialog-close)\b/.test(b.className));
  if (own) return () => own.click();
  const cancel = buttons.find((b) => /^(cancel|close|not now|no thanks|done|back)$/i.test(b.textContent?.replace(/\s+/g, " ").trim() || ""));
  if (cancel) return () => cancel.click();
  return () => {
    const backdrop = dialog.parentElement && /backdrop|overlay|scrim/i.test(dialog.parentElement.className) ? dialog.parentElement : null;
    if (backdrop) {
      for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) backdrop.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
      if (!document.body.contains(dialog)) return;
    }
    for (const target of [dialog, document]) target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true }));
  };
}

function hasCornerClose(dialog: HTMLElement) {
  const box = dialog.getBoundingClientRect();
  return [...dialog.querySelectorAll<HTMLElement>("button")].some((b) => {
    if (b.classList.contains(X_CLASS)) return false;
    const label = `${b.getAttribute("aria-label") || ""} ${b.textContent?.trim() || ""}`;
    if (!/^(close|dismiss)|^\s*[✕×✖]\s*$/i.test(label.trim())) return false;
    const r = b.getBoundingClientRect();
    return r.width > 0 && r.top - box.top < 70 && box.right - r.right < 70;
  });
}

export function MobileModalClose() {
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 860px)");
    let queued = false;
    const scan = () => {
      queued = false;
      if (!mq.matches) return;
      document.querySelectorAll<HTMLElement>(DIALOG_SEL).forEach((dialog) => {
        if (dialog.closest(SKIP_SEL) || dialog.parentElement?.closest(DIALOG_SEL)) return;
        if (dialog.querySelector(`:scope > .${X_CLASS}`) || !isVisible(dialog) || hasCornerClose(dialog)) return;
        const x = document.createElement("button");
        x.type = "button"; x.className = X_CLASS; x.setAttribute("aria-label", "Close");
        x.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
        x.addEventListener("click", (event) => { event.preventDefault(); event.stopPropagation(); closeTarget(dialog)(); });
        dialog.classList.add("mmc-has-x");
        dialog.prepend(x);
      });
    };
    const queue = () => { if (!queued) { queued = true; requestAnimationFrame(scan); } };
    const observer = new MutationObserver(queue);
    observer.observe(document.body, { childList: true, subtree: true });
    queue();
    mq.addEventListener?.("change", queue);
    return () => { observer.disconnect(); mq.removeEventListener?.("change", queue); };
  }, []);
  return null;
}
