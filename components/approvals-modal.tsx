"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

// One shared pop-up for approvals lists (24 Nov): Conversations AI approvals, Dashboard status cards
// (AI approvals, Team approvals, Appointment updates) and the same cards on the Scheduling dashboard.
// Modal on desktop, bottom sheet on phones. Closes with ✕, Esc, a tap outside or a swipe down (phones).
// The page underneath never changes or reloads; approving inside updates the counts straight away.
export type ApprovalTone = "clear" | "waiting" | "overload";

export function ApprovalsModal({ title, icon, count, tone = "clear", onClose, children, label }: { title: string; icon?: ReactNode; count?: number; tone?: ApprovalTone; onClose: () => void; children: ReactNode; label?: string }) {
  const sheet = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ y: number; dy: number } | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onClose]);
  const start = (y: number) => { drag.current = { y, dy: 0 }; };
  const move = (y: number) => { const d = drag.current; if (!d || !sheet.current) return; d.dy = Math.max(0, y - d.y); sheet.current.style.transform = `translateY(${d.dy}px)`; sheet.current.style.transition = "none"; };
  const end = () => { const d = drag.current; drag.current = null; if (!sheet.current) return; sheet.current.style.transition = "transform .18s ease-out"; if (d && d.dy > 90) onClose(); else sheet.current.style.transform = ""; };
  if (typeof document === "undefined") return null;
  return createPortal(<div className="apm-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div ref={sheet} className="apm" role="dialog" aria-modal="true" aria-label={label || title}>
      <div className="apm-grip" aria-hidden="true" onTouchStart={(e) => start(e.touches[0].clientY)} onTouchMove={(e) => move(e.touches[0].clientY)} onTouchEnd={end} />
      <header className="apm-head" onTouchStart={(e) => start(e.touches[0].clientY)} onTouchMove={(e) => move(e.touches[0].clientY)} onTouchEnd={end}>
        <h2>{icon}{title}{typeof count === "number" && <span className={`apm-count ${tone}`}>{count ? count : "All done"}</span>}</h2>
        <button type="button" className="apm-close" aria-label="Close" onClick={onClose}>✕</button>
      </header>
      <div className="apm-body">{children}</div>
    </div>
  </div>, (document.querySelector(".app-shell") as HTMLElement | null) || document.body); // inside the app shell so the app's own styles (and dark mode) apply
}
