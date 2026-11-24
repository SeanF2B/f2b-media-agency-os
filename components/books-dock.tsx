"use client";
// Books (24 Nov): page actions sit at the bottom left. On desktop they're a row at the bottom of the section;
// on phones the same row is pinned just above the Books tab bar, within thumb reach (CSS: .books-dock).
// Export for filing is a single icon that asks for confirmation (and the format) before anything downloads.
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Download } from "lucide-react";

// On phones the dock is moved to the app shell so glass panels (backdrop-filter) can't trap the fixed position.
export function BooksDock({ children, className = "", label = "Page actions" }: { children: ReactNode; className?: string; label?: string }) {
  const [host, setHost] = useState<Element | null>(null);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 860px)");
    const pick = () => setHost(mq.matches ? document.querySelector(".app-shell") : null);
    pick();
    mq.addEventListener?.("change", pick);
    return () => mq.removeEventListener?.("change", pick);
  }, []);
  const dock = <div className={`books-dock ${host ? "is-docked" : ""} ${className}`} role="toolbar" aria-label={label}>{children}</div>;
  return host ? createPortal(dock, host) : dock;
}

type Format = "pdf" | "xls" | "csv";
const FORMATS: Array<[Format, string, string]> = [
  ["pdf", "PDF", "Print or save"],
  ["xls", "Excel", ".xls"],
  ["csv", "CSV", "Any accounts software"],
];

export function ExportFilingButton({ onExport, periodLabel }: { onExport: (format: Format) => void; periodLabel?: string }) {
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<Format>("pdf");
  const host = typeof document !== "undefined" ? document.querySelector(".app-shell") || document.body : null;
  return <>
    <button type="button" className="bk-add-icon bk-export-icon" aria-label="Export for filing" title="Export for filing" onClick={() => setOpen(true)}><Download size={18} strokeWidth={2.2} aria-hidden="true" /></button>
    {open && host && createPortal(<div className="modal-backdrop bk-export-confirm-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
      <section className="modal bk-export-confirm" role="dialog" aria-modal="true" aria-labelledby="bk-export-confirm-title">
        <h2 id="bk-export-confirm-title">Export for filing?</h2>
        <p>Downloads {periodLabel ? `${periodLabel.toLowerCase()}’s` : "these"} income and expenses for your accountant or tax return.</p>
        <div className="bk-export-formats" role="radiogroup" aria-label="File type">{FORMATS.map(([key, label, hint]) => <button key={key} type="button" role="radio" aria-checked={format === key} className={format === key ? "on" : ""} onClick={() => setFormat(key)}><b>{label}</b><small>{hint}</small></button>)}</div>
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setOpen(false)}>Cancel</button><button type="button" className="primary-button" onClick={() => { setOpen(false); onExport(format); }}>Export</button></div>
      </section>
    </div>, host)}
  </>;
}
