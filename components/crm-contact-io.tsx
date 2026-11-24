"use client";
// Contacts tab: CSV import (with duplicate handling), CSV export and duplicate merging (24 Nov).
import { useMemo, useRef, useState } from "react";
import { ArrowRight, Check, Copy, FileUp, GitMerge, Upload, X as CloseX } from "lucide-react";
import { FIELD_LABELS, buildMatchIndex, findDuplicateGroups, guessMapping, parseCsv, phoneKey, emailKey, rowsFromCsv, toCsv, type ContactField, type ImportRow } from "@/lib/crm-contact-io";

export type IoContact = { id: string; client_id?: string | null; first_name: string; last_name: string; email: string; phone: string; company: string; source: string; notes: string; created_at?: string; updated_at: string };
type IoClient = { id: string; name: string; logo?: string };

const post = async (payload: Record<string, unknown>) => {
  const response = await fetch("/api/crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const result = await response.json().catch(() => ({})) as Record<string, unknown> & { error?: string };
  if (!response.ok) throw new Error(result.error || "Something went wrong — please try again.");
  return result;
};
const fullName = (c: Pick<IoContact, "first_name" | "last_name" | "email" | "phone" | "company">) => [c.first_name, c.last_name].filter(Boolean).join(" ") || c.company || c.email || c.phone || "Unnamed contact";
const today = () => new Date().toISOString().slice(0, 10);
const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "contacts";

/** Download contacts as a CSV (headers match GoHighLevel's export so files move cleanly between the two). */
export function exportContactsCsv(contacts: IoContact[], tagsByContact: Map<string, string[]>, clients: IoClient[], accountName: string, includeClient: boolean) {
  const clientName = (id?: string | null) => clients.find((c) => c.id === id)?.name || "";
  const header = ["First Name", "Last Name", "Email", "Phone", "Business Name", "Source", "Tags", "Notes", "Created", ...(includeClient ? ["Client"] : [])];
  const rows = contacts.map((c) => [c.first_name, c.last_name, c.email, c.phone, c.company, c.source, (tagsByContact.get(c.id) || []).join(", "), c.notes, (c.created_at || c.updated_at || "").slice(0, 10), ...(includeClient ? [clientName(c.client_id)] : [])]);
  const blob = new Blob(["﻿" + toCsv(header, rows)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob); const a = document.createElement("a");
  a.href = url; a.download = `contacts-${slug(accountName)}-${today()}.csv`; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Duplicate groups within each account (contacts are never matched across sub-accounts). */
export function duplicateGroupsOf(contacts: IoContact[]) {
  const byAccount = new Map<string, IoContact[]>();
  contacts.forEach((c) => byAccount.set(c.client_id || "", [...(byAccount.get(c.client_id || "") || []), c]));
  return [...byAccount.values()].flatMap((list) => findDuplicateGroups(list));
}

// ───────────────────────────────── Import ─────────────────────────────────
export function ImportContactsModal({ existing, clients, scopeClientId, onClose, onDone }: { existing: IoContact[]; clients: IoClient[]; scopeClientId: string; onClose: () => void; onDone: (message: string) => void }) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [body, setBody] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Array<ContactField | "">>([]);
  const [mode, setMode] = useState<"merge" | "skip" | "create">("merge");
  const [clientId, setClientId] = useState(scopeClientId);
  const [tag, setTag] = useState(`Imported ${new Date().toLocaleDateString("en-IE", { day: "numeric", month: "short" })}`);
  const [busy, setBusy] = useState(false); const [progress, setProgress] = useState(0);
  const [error, setError] = useState(""); const [drag, setDrag] = useState(false);
  const [result, setResult] = useState<{ created: number; merged: number; skipped: number; invalid: number } | null>(null);

  const read = async (file?: File | null) => {
    if (!file) return; setError("");
    if (!/\.(csv|tsv|txt)$/i.test(file.name) && !/csv|text/.test(file.type)) { setError("Please choose a CSV file. In Excel or Google Sheets use File → Save as / Download → CSV."); return; }
    if (file.size > 10 * 1024 * 1024) { setError("That file is over 10 MB — split it into smaller files."); return; }
    const rows = parseCsv(await file.text());
    if (rows.length < 2) { setError("That file has no contact rows under the header."); return; }
    setFileName(file.name); setHeaders(rows[0]); setBody(rows.slice(1, 20001)); setMapping(guessMapping(rows[0]));
  };
  const rows: ImportRow[] = useMemo(() => rowsFromCsv(body, mapping), [body, mapping]);
  // Preview only — the server re-checks against the target account when importing.
  const preview = useMemo(() => {
    const index = buildMatchIndex(existing.filter((c) => (c.client_id || "") === (clientId || "")));
    const seen = new Set<string>(); let dupes = 0, inFile = 0;
    for (const row of rows) {
      const keys = [emailKey(row.email) && `e:${emailKey(row.email)}`, phoneKey(row.phone) && `p:${phoneKey(row.phone)}`].filter(Boolean) as string[];
      if (keys.some((k) => seen.has(k))) inFile++; else if (index.find(row)) dupes++;
      keys.forEach((k) => seen.add(k));
    }
    return { dupes, inFile };
  }, [rows, existing, clientId]);
  const mapped = new Set(mapping.filter(Boolean));
  const canImport = rows.length > 0 && (mapped.has("email") || mapped.has("phone") || mapped.has("firstName") || mapped.has("fullName"));

  const run = async () => {
    setBusy(true); setError(""); setProgress(0);
    const total = { created: 0, merged: 0, skipped: 0, invalid: 0 };
    try {
      for (let i = 0; i < rows.length; i += 250) {
        const r = await post({ action: "importContacts", rows: rows.slice(i, i + 250), mode, clientId: clientId || "", tag: tag.trim() });
        total.created += Number(r.created) || 0; total.merged += Number(r.merged) || 0; total.skipped += Number(r.skipped) || 0; total.invalid += Number(r.invalid) || 0;
        setProgress(Math.min(rows.length, i + 250));
      }
      setResult(total);
      onDone(`Imported: ${total.created} new${total.merged ? `, ${total.merged} merged into existing` : ""}${total.skipped ? `, ${total.skipped} skipped as duplicates` : ""}.`);
    } catch (reason) {
      setError(`${reason instanceof Error ? reason.message : "Import failed."}${total.created + total.merged ? ` (${total.created + total.merged} were saved before it stopped — importing the same file again with “Merge” won't duplicate them.)` : ""}`);
    } finally { setBusy(false); }
  };

  return <div className="crm-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div className="crm-modal cio-modal" role="dialog" aria-modal="true" aria-label="Import contacts">
      <header className="cio-head"><h2>Import contacts</h2><button type="button" className="cio-x" aria-label="Close" disabled={busy} onClick={onClose}><CloseX size={18} /></button></header>
      {result ? <div className="cio-done">
        <span className="cio-done-ico"><Check size={26} /></span>
        <b>Import finished</b>
        <ul><li><strong>{result.created}</strong> new contacts</li>{result.merged > 0 && <li><strong>{result.merged}</strong> merged into existing contacts</li>}{result.skipped > 0 && <li><strong>{result.skipped}</strong> skipped (already in the CRM)</li>}{result.invalid > 0 && <li><strong>{result.invalid}</strong> rows had no name, email or phone</li>}</ul>
        <footer><button type="button" className="primary-button" onClick={onClose}>Done</button></footer>
      </div> : !headers.length ? <>
        <label className={`cio-drop ${drag ? "drag" : ""}`} onDragOver={(event) => { event.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(event) => { event.preventDefault(); setDrag(false); void read(event.dataTransfer.files?.[0]); }}>
          <FileUp size={30} aria-hidden="true" />
          <b>Drop a CSV file here or click to choose</b>
          <small>Works with exports from Excel, Google Sheets, GoHighLevel, Mailchimp and most CRMs.</small>
          <input ref={fileRef} type="file" accept=".csv,.tsv,.txt,text/csv" onChange={(event) => void read(event.target.files?.[0])} />
        </label>
        {error && <p className="crm-error">{error}</p>}
      </> : <>
        <p className="cio-file"><b>{fileName}</b> · {body.length} row{body.length === 1 ? "" : "s"} <button type="button" className="text-button" disabled={busy} onClick={() => { setHeaders([]); setBody([]); setFileName(""); if (fileRef.current) fileRef.current.value = ""; }}>Choose another file</button></p>
        <div className="cio-map" role="table" aria-label="Match your columns">
          <div className="cio-map-row cio-map-head" role="row"><span>Column in your file</span><span className="cio-ex">Example</span><span>Save as</span></div>
          {headers.map((header, index) => <div className="cio-map-row" role="row" key={index}>
            <span title={header}>{header || `Column ${index + 1}`}</span>
            <span className="cio-ex" title={body.find((r) => r[index])?.[index] || ""}>{body.find((r) => r[index])?.[index] || "—"}</span>
            <select value={mapping[index] || ""} aria-label={`Save ${header} as`} onChange={(event) => { const next = event.target.value as ContactField | ""; setMapping((m) => m.map((v, i) => i === index ? next : next && v === next ? "" : v)); }}>
              <option value="">Don't import</option>
              {(Object.keys(FIELD_LABELS) as ContactField[]).map((field) => <option key={field} value={field}>{FIELD_LABELS[field]}</option>)}
            </select>
          </div>)}
        </div>
        <div className="crm-form-grid">
          {!scopeClientId && <label>Add to account<select value={clientId} onChange={(event) => setClientId(event.target.value)}><option value="">Agency (F2B Media)</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
          <label>Tag every imported contact<input value={tag} onChange={(event) => setTag(event.target.value)} placeholder="Optional" maxLength={40} /></label>
        </div>
        <fieldset className="cio-mode">
          <legend>If a contact is already in the CRM <small>(same email or phone)</small></legend>
          <label><input type="radio" name="cio-mode" checked={mode === "merge"} onChange={() => setMode("merge")} /> <span><b>Merge</b> — fill in missing details, add tags & notes <em>Recommended</em></span></label>
          <label><input type="radio" name="cio-mode" checked={mode === "skip"} onChange={() => setMode("skip")} /> <span><b>Skip</b> — leave the existing contact untouched</span></label>
          <label><input type="radio" name="cio-mode" checked={mode === "create"} onChange={() => setMode("create")} /> <span><b>Create anyway</b> — add as a new contact</span></label>
        </fieldset>
        <div className="cio-summary">
          <span><strong>{rows.length}</strong> contacts ready</span>
          {preview.dupes > 0 && <span className="warn"><Copy size={13} /> {preview.dupes} already in the CRM</span>}
          {preview.inFile > 0 && <span className="warn"><Copy size={13} /> {preview.inFile} repeated in the file</span>}
          {body.length > rows.length && <span>{body.length - rows.length} empty rows ignored</span>}
        </div>
        {!canImport && <p className="crm-error">Match at least a name, email or phone column to import.</p>}
        {error && <p className="crm-error">{error}</p>}
        {busy && <div className="cio-progress" aria-live="polite"><i style={{ width: `${Math.round((progress / Math.max(1, rows.length)) * 100)}%` }} /><span>Importing {progress} / {rows.length}…</span></div>}
        <footer><button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancel</button><button type="button" className="primary-button" disabled={busy || !canImport} onClick={() => void run()}><Upload size={15} /> Import {rows.length} contact{rows.length === 1 ? "" : "s"}</button></footer>
      </>}
    </div>
  </div>;
}

// ───────────────────────────────── Merge ─────────────────────────────────
const MERGE_FIELDS: Array<[keyof IoContact & ("first_name" | "last_name" | "email" | "phone" | "company" | "source"), string]> = [["first_name", "First name"], ["last_name", "Last name"], ["email", "Email"], ["phone", "Phone"], ["company", "Business name"], ["source", "Source"]];
const completeness = (c: IoContact) => MERGE_FIELDS.filter(([key]) => String(c[key] || "").trim()).length + (c.notes ? 1 : 0);
/** Default contact to keep: the most complete one, oldest first on a tie. */
export const defaultKeep = (list: IoContact[]) => [...list].sort((a, b) => completeness(b) - completeness(a) || String(a.created_at || a.updated_at).localeCompare(String(b.created_at || b.updated_at)))[0];

function MergeGroup({ group, reason, tagsByContact, opportunityCount, onMerge, busy }: { group: IoContact[]; reason: string; tagsByContact: Map<string, string[]>; opportunityCount: (id: string) => number; onMerge: (keepId: string, ids: string[], fields: Record<string, string>) => void; busy: boolean }) {
  const [keepId, setKeepId] = useState(() => defaultKeep(group).id);
  const keep = group.find((c) => c.id === keepId) || group[0];
  const [picks, setPicks] = useState<Record<string, string>>({});
  const valueOf = (key: (typeof MERGE_FIELDS)[number][0]) => picks[key] ?? (keep[key] || group.map((c) => c[key]).find(Boolean) || "");
  const tags = [...new Set(group.flatMap((c) => tagsByContact.get(c.id) || []))];
  const cards = group.reduce((n, c) => n + opportunityCount(c.id), 0);
  return <article className="cio-group">
    <header><span className="cio-reason"><Copy size={12} /> {reason}</span><small>{group.length} contacts</small></header>
    <div className="cio-pick">{group.map((c) => <label key={c.id} className={c.id === keepId ? "keep" : ""}>
      <input type="radio" name={`keep-${group[0].id}`} checked={c.id === keepId} onChange={() => { setKeepId(c.id); setPicks({}); }} />
      <span><b>{fullName(c)}</b><small>{[c.email, c.phone].filter(Boolean).join(" · ") || "No email or phone"}</small><small>Added {(c.created_at || c.updated_at || "").slice(0, 10)}{opportunityCount(c.id) ? ` · ${opportunityCount(c.id)} card${opportunityCount(c.id) === 1 ? "" : "s"}` : ""}</small></span>
      {c.id === keepId && <em>Keep</em>}
    </label>)}</div>
    <div className="cio-result">
      <b>Merged contact</b>
      {MERGE_FIELDS.map(([key, label]) => {
        const options = [...new Set(group.map((c) => String(c[key] || "").trim()).filter(Boolean))];
        return <div key={key} className="cio-field"><span>{label}</span>{options.length > 1
          ? <select value={valueOf(key)} onChange={(event) => setPicks((p) => ({ ...p, [key]: event.target.value }))}>{options.map((o) => <option key={o} value={o}>{o}</option>)}</select>
          : <span className="cio-val">{options[0] || "—"}</span>}</div>;
      })}
      {tags.length > 0 && <div className="cio-field"><span>Tags</span><span className="cio-val">{tags.join(", ")}</span></div>}
      <small className="cio-note">Pipeline cards{cards ? ` (${cards})` : ""}, notes, tags, bookings, forms and automations all move to the kept contact. Notes are combined. The others are removed.</small>
    </div>
    <footer><button type="button" className="primary-button" disabled={busy} onClick={() => onMerge(keepId, group.filter((c) => c.id !== keepId).map((c) => c.id), picks)}><GitMerge size={15} /> Merge {group.length} into one</button></footer>
  </article>;
}

export function MergeDuplicatesModal({ groups, tagsByContact, opportunityCount, onClose, onMerged, title = "Duplicate contacts" }: { groups: Array<{ reason: string; contacts: IoContact[] }>; tagsByContact: Map<string, string[]>; opportunityCount: (id: string) => number; onClose: () => void; onMerged: (message: string) => Promise<void> | void; title?: string }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const [done, setDone] = useState<Set<string>>(new Set());
  const open = groups.filter((g) => !done.has(g.contacts[0].id));
  const mergeOne = async (keepId: string, ids: string[], fields: Record<string, string>, groupKey: string) => {
    setBusy(true); setError("");
    try { await post({ action: "mergeContacts", primaryId: keepId, ids, fields }); setDone((d) => new Set(d).add(groupKey)); await onMerged(`Merged ${ids.length + 1} contacts into one.`); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not merge these contacts."); }
    finally { setBusy(false); }
  };
  const mergeAll = async () => {
    setBusy(true); setError(""); let n = 0;
    try {
      for (const g of open) { const keep = defaultKeep(g.contacts); await post({ action: "mergeContacts", primaryId: keep.id, ids: g.contacts.filter((c) => c.id !== keep.id).map((c) => c.id) }); n++; setDone((d) => new Set(d).add(g.contacts[0].id)); }
      await onMerged(`Merged ${n} duplicate group${n === 1 ? "" : "s"}.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not merge every group."); if (n) await onMerged(`Merged ${n} group${n === 1 ? "" : "s"} before it stopped.`); }
    finally { setBusy(false); }
  };
  return <div className="crm-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div className="crm-modal cio-modal cio-merge" role="dialog" aria-modal="true" aria-label={title}>
      <header className="cio-head"><h2>{title}</h2><button type="button" className="cio-x" aria-label="Close" disabled={busy} onClick={onClose}><CloseX size={18} /></button></header>
      {!open.length ? <div className="cio-done"><span className="cio-done-ico"><Check size={26} /></span><b>No duplicates left</b><small>Contacts are matched by email address or phone number.</small><footer><button type="button" className="primary-button" onClick={onClose}>Done</button></footer></div> : <>
        <p className="cio-intro">{open.length} group{open.length === 1 ? "" : "s"} share an email address or phone number. Pick which contact to keep and which details win, then merge.</p>
        {open.length > 1 && <button type="button" className="secondary-button cio-all" disabled={busy} onClick={() => void mergeAll()}><GitMerge size={15} /> Merge all {open.length} groups <ArrowRight size={14} /> keep the most complete</button>}
        {error && <p className="crm-error">{error}</p>}
        <div className="cio-groups">{open.map((g) => <MergeGroup key={g.contacts.map((c) => c.id).join("|")} group={g.contacts} reason={g.reason} tagsByContact={tagsByContact} opportunityCount={opportunityCount} busy={busy} onMerge={(keepId, ids, fields) => void mergeOne(keepId, ids, fields, g.contacts[0].id)} />)}</div>
      </>}
    </div>
  </div>;
}
