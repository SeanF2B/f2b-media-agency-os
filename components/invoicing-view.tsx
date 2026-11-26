"use client";

import { appAlert, appConfirm, appPrompt } from "./app-dialog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BooksHeadActions } from "./books-head-actions";
import { BooksDock } from "./books-dock";

type Item = { description: string; qty: number; unit: number };
type Invoice = { id: string; clientId: string; clientName: string; clientEmail: string; clientAddress: string; number: string; status: "draft" | "sent" | "paid" | "overdue" | "void"; rawStatus: string; issueDate: string; dueDate: string; currency: string; items: Item[]; vatRate: number; subtotal: number; vat: number; total: number; notes: string; recurringId: string; sentAt: string; paidAt: string; link: string };
type Recurring = { id: string; clientId: string; customerName?: string; customerEmail?: string; title: string; items: Item[]; vatRate: number; currency: string; interval: string; nextDate: string; active: boolean; autoSend: boolean; notes: string };
type ClientInfo = { id: string; name: string; email: string; currency: string; fee: number; services: Array<{ name: string; fee: number }> };
type Settings = { businessName: string; address: string; vatNumber: string; bankDetails: string; paymentTermsDays: number; prefix: string; nextNumber: number; footerNote: string; replyTo: string };
type Payments = { revolut: { connected: boolean; mode: "live" | "sandbox"; webhook: boolean; error: string }; stripe: { ready: boolean }; preferred: "revolut" | "stripe" | "none" };
type Data = { invoices: Invoice[]; recurring: Recurring[]; settings: Settings; payments?: Payments | null; clients: ClientInfo[]; currency: string; mailReady: boolean; account?: { id: string; name: string; onlinePay: boolean } | null };
type Draft = { id?: string; saveEmailToClient?: boolean; clientId: string; clientName: string; clientEmail: string; clientAddress: string; issueDate: string; dueDate: string; items: Item[]; vatRate: number; notes: string; currency: string };
type RecDraft = { id?: string; clientId: string; customerName?: string; customerEmail?: string; title: string; items: Item[]; vatRate: number; interval: string; nextDate: string; autoSend: boolean; notes: string; currency: string };

/** The account this Invoicing screen belongs to: "agency" (F2B's own invoices) or a client account (its own invoices). */
let invoiceScope = "agency";
/** Copy a pay link; if the browser blocks the clipboard, show it so it can be copied by hand. */
async function copyPayLink(link: string) {
  try { await navigator.clipboard.writeText(link); return true; } catch { await appPrompt("Copy this pay link and send it by WhatsApp, text or email. It opens the invoice with a Pay now button (Apple Pay, Google Pay, card and Revolut Pay).", link); return false; }
}
async function call<T>(body?: unknown, qs = ""): Promise<T> {
  const res = await fetch("/api/invoicing" + qs, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ scope: invoiceScope, ...(body as object) }) } : { cache: "no-store" });
  const json = await res.json().catch(() => ({})) as T & { error?: string };
  if (!res.ok) throw new Error(json.error || "Something went wrong.");
  return json;
}
const fmt = (n: number, c = "EUR") => new Intl.NumberFormat("en-IE", { style: "currency", currency: c }).format(n || 0);
const iso = (d = new Date()) => d.toISOString().slice(0, 10);
const plus = (date: string, days: number) => { const d = new Date(date + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const calc = (items: Item[], vat: number) => { const sub = items.reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.unit) || 0), 0), v = sub * (Number(vat) || 0) / 100; return { sub, v, total: sub + v }; };
const LABEL: Record<string, string> = { draft: "Draft", sent: "Sent", paid: "Paid", overdue: "Overdue", void: "Void" };
const EVERY: Record<string, string> = { weekly: "Every week", monthly: "Every month", quarterly: "Every 3 months", yearly: "Every year" };

export function InvoicingView({ scopeClientId }: { scopeClientId: string }) {
  invoiceScope = scopeClientId || "agency";
  const [data, setData] = useState<Data | null>(null);
  const [tab, setTab] = useState<"invoices" | "recurring" | "settings">(() => { try { if (sessionStorage.getItem("iv-open-tab") === "settings") { window.setTimeout(() => { try { sessionStorage.removeItem("iv-open-tab"); } catch { /* storage off */ } }, 2500); return "settings"; } } catch { /* storage off */ } return "invoices"; });
  const [filter, setFilter] = useState<"all" | "unpaid" | "paid" | "draft">("all");
  const [editor, setEditor] = useState<Draft | null>(null);
  const [recEditor, setRecEditor] = useState<RecDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const openPreview = async (id: string) => { setError(""); try { setPreview((await call<{ html: string }>({ action: "preview", id })).html); } catch (e) { setError(e instanceof Error ? e.message : "Could not load the preview."); } };

  const load = useCallback(async () => { try { setData(await call<Data>(undefined, `?clientId=${encodeURIComponent(scopeClientId || "agency")}`)); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "Could not load invoices."); } }, [scopeClientId]);
  useEffect(() => { setData(null); void load(); }, [load]);
  const act = async (body: Record<string, unknown>, ok?: string) => { setBusy(true); setError(""); setNote(""); try { await call(body); if (ok) setNote(ok); await load(); } catch (e) { setError(e instanceof Error ? e.message : "Something went wrong."); } finally { setBusy(false); } };

  const stats = useMemo(() => {
    const inv = data?.invoices || [], cur = data?.currency || "EUR", month = iso().slice(0, 7);
    const sum = (f: (i: Invoice) => boolean) => inv.filter(f).reduce((s, i) => s + i.total, 0);
    const mrr = (data?.recurring || []).filter((r) => r.active).reduce((s, r) => { const t = calc(r.items, r.vatRate).total; return s + (r.interval === "weekly" ? t * 52 / 12 : r.interval === "quarterly" ? t / 3 : r.interval === "yearly" ? t / 12 : t); }, 0);
    return { outstanding: sum((i) => i.status === "sent" || i.status === "overdue"), overdue: sum((i) => i.status === "overdue"), paidMonth: sum((i) => i.status === "paid" && i.paidAt.slice(0, 7) === month), mrr, cur };
  }, [data]);

  const newInvoice = (): Draft => { const c = data?.account ? undefined : data?.clients.find((x) => x.id === scopeClientId); const s = data!.settings; return { clientId: c?.id || "", clientName: c?.name || "", clientEmail: c?.email || "", clientAddress: "", issueDate: iso(), dueDate: plus(iso(), s.paymentTermsDays), items: [{ description: "", qty: 1, unit: 0 }], vatRate: 0, notes: "", currency: c?.currency || data!.currency }; };
  const newRecurring = (): RecDraft => { const c = data?.account ? undefined : data?.clients.find((x) => x.id === scopeClientId); return { customerName: "", customerEmail: "", clientId: c?.id || "", title: "Monthly service", items: c?.services.length ? c.services.map((s) => ({ description: s.name, qty: 1, unit: s.fee })) : [{ description: "", qty: 1, unit: 0 }], vatRate: 0, interval: "monthly", nextDate: iso(), autoSend: false, notes: "", currency: c?.currency || data!.currency }; };
  const shown = (data?.invoices || []).filter((i) => filter === "all" ? true : filter === "unpaid" ? i.status === "sent" || i.status === "overdue" : filter === "paid" ? i.status === "paid" : i.status === "draft");

  if (!data) return <section className="iv"><div className="empty-state" role="status">{error || "Loading invoicing…"}</div></section>;
  return <section className="iv" aria-label="Invoicing">
    <header className="iv-head"><div><p className="eyebrow">💶 INVOICING</p><h1>Invoices &amp; subscriptions</h1><p>Send invoices, set up recurring invoices and subscriptions, and track who has paid.</p></div>
      <BooksHeadActions className="iv-head-actions"><button type="button" className="secondary-button" onClick={() => setRecEditor(newRecurring())}>🔁 New subscription</button><button type="button" className="primary-button" onClick={() => setEditor(newInvoice())}>＋ New invoice</button></BooksHeadActions></header>
    {error && <div className="iv-error" role="alert">{error}</div>}{note && <div className="iv-note" role="status">{note}</div>}
    {!data.mailReady && <div className="iv-warn">Email sending isn’t set up on the server yet, so “Send” won’t work. You can still share each invoice’s link or print it as a PDF.</div>}
    <div className="iv-stats"><div><small>Outstanding</small><b>{fmt(stats.outstanding, stats.cur)}</b></div><div className={stats.overdue ? "bad" : ""}><small>Overdue</small><b>{fmt(stats.overdue, stats.cur)}</b></div><div><small>Paid this month</small><b>{fmt(stats.paidMonth, stats.cur)}</b></div><div><small>Recurring / month</small><b>{fmt(stats.mrr, stats.cur)}</b></div></div>
    {/* Phones: "Create invoice" bar at the bottom, same as New opportunity on Leads */}
    {tab !== "settings" && <BooksDock className="iv-mdock" label="Invoicing actions"><button type="button" className="iv-mdock-add" onClick={() => tab === "recurring" ? setRecEditor(newRecurring()) : setEditor(newInvoice())}><span aria-hidden="true">＋</span> {tab === "recurring" ? "Create subscription" : "Create invoice"}</button></BooksDock>}
    <div className="iv-tabs" role="tablist">{([["invoices", "Invoices"], ["recurring", `Subscriptions${data.recurring.length ? ` (${data.recurring.length})` : ""}`], ["settings", "Settings"]] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>

    {tab === "invoices" && <div className="iv-card">
      <div className="iv-filters">{([["all", "All"], ["unpaid", "Unpaid"], ["paid", "Paid"], ["draft", "Drafts"]] as const).map(([k, l]) => <button key={k} type="button" className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>{l}</button>)}</div>
      {shown.length === 0 ? <div className="iv-empty"><span>🧾</span><p>No invoices here yet.</p><button type="button" className="primary-button" onClick={() => setEditor(newInvoice())}>Create your first invoice</button></div> :
      <div className="iv-table" role="table">{shown.map((i) => <div className="iv-row" role="row" key={i.id}>
        <div className="iv-main"><b>{i.number}</b><span>{i.clientName}{i.recurringId ? " · 🔁" : ""}</span></div>
        <div className="iv-dates"><small>Issued {i.issueDate}</small><small>Due {i.dueDate}</small></div>
        <div className="iv-amount">{fmt(i.total, i.currency)}</div>
        <span className={`iv-pill ${i.status}`}>{LABEL[i.status]}</span>
        <div className="iv-actions">
          {i.rawStatus !== "paid" && i.rawStatus !== "void" && <button type="button" className="iv-btn" disabled={busy} onClick={() => setEditor({ id: i.id, clientId: i.clientId, clientName: i.clientName, clientEmail: i.clientEmail, clientAddress: i.clientAddress, issueDate: i.issueDate, dueDate: i.dueDate, items: i.items, vatRate: i.vatRate, notes: i.notes, currency: i.currency })}>Edit</button>}
          {i.rawStatus !== "void" && <a className="iv-btn" href={i.link} target="_blank" rel="noopener noreferrer" onClick={(e) => { if (i.rawStatus === "draft") { e.preventDefault(); void openPreview(i.id); } }}>{i.rawStatus === "draft" ? "Preview" : "View"}</a>}
          {(i.rawStatus === "draft" || i.rawStatus === "sent") && <button type="button" className="iv-btn" disabled={busy} title="Copies a link to the invoice with a Pay now button (Apple Pay, Google Pay, card, Revolut Pay)" onClick={async () => { if (i.rawStatus === "draft" && !(await appConfirm(`Copying the pay link marks ${i.number} as sent. Continue?`))) return; setBusy(true); setError(""); try { const r = await call<{ link: string }>({ action: "issue-link", id: i.id }); const ok = await copyPayLink(r.link); setNote(ok ? `Pay link for ${i.number} copied. Paste it into WhatsApp, a text or an email.` : ""); await load(); } catch (e) { setError(e instanceof Error ? e.message : "Couldn't get the pay link."); } finally { setBusy(false); } }}>Copy pay link</button>}
          {(i.rawStatus === "draft" || i.rawStatus === "sent") && <button type="button" className="iv-btn" disabled={busy} onClick={() => void act({ action: "send", id: i.id }, `${i.number} sent to ${i.clientEmail || "the client"}.`)}>{i.rawStatus === "draft" ? "Send" : "Resend"}</button>}
          {(i.rawStatus === "sent" || i.rawStatus === "draft") && <button type="button" className="iv-btn ok" disabled={busy} onClick={() => void act({ action: "mark-paid", id: i.id }, `${i.number} marked as paid.`)}>✓ Paid</button>}
          {i.rawStatus === "paid" && <button type="button" className="iv-btn" disabled={busy} onClick={() => void act({ action: "mark-unpaid", id: i.id })}>Undo paid</button>}
          {i.rawStatus === "draft" ? <button type="button" className="iv-btn danger" disabled={busy} onClick={async () => { if ((await appConfirm(`Delete draft ${i.number}?`))) void act({ action: "delete", id: i.id }); }}>Delete</button> : i.rawStatus !== "void" && i.rawStatus !== "paid" ? <button type="button" className="iv-btn danger" disabled={busy} onClick={async () => { if ((await appConfirm(`Void ${i.number}? It will stay in your records.`))) void act({ action: "void", id: i.id }); }}>Void</button> : null}
        </div></div>)}</div>}
    </div>}

    {tab === "recurring" && <div className="iv-card">{data.recurring.length === 0 ? <div className="iv-empty"><span>🔁</span><p>No subscriptions yet. Set one up and invoices are created for you on schedule.</p><button type="button" className="primary-button" onClick={() => setRecEditor(newRecurring())}>New subscription</button></div> :
      <div className="iv-table">{data.recurring.map((r) => { const name = r.customerName || data.clients.find((c) => c.id === r.clientId)?.name || "Client"; return <div className={`iv-row ${r.active ? "" : "off"}`} key={r.id}>
        <div className="iv-main"><b>{r.title || "Subscription"}</b><span>{name}</span></div>
        <div className="iv-dates"><small>{EVERY[r.interval] || r.interval}</small><small>{r.active ? `Next: ${r.nextDate}` : "Paused"}</small></div>
        <div className="iv-amount">{fmt(calc(r.items, r.vatRate).total, r.currency)}</div>
        <span className={`iv-pill ${r.active ? "sent" : "void"}`}>{r.active ? (r.autoSend ? "Auto-sends" : "Creates drafts") : "Paused"}</span>
        <div className="iv-actions"><button type="button" className="iv-btn" onClick={() => setRecEditor({ id: r.id, clientId: r.clientId, customerName: r.customerName || "", customerEmail: r.customerEmail || "", title: r.title, items: r.items, vatRate: r.vatRate, interval: r.interval, nextDate: r.nextDate, autoSend: r.autoSend, notes: r.notes, currency: r.currency })}>Edit</button>
          <button type="button" className="iv-btn" disabled={busy} onClick={() => void act({ action: "toggle-recurring", id: r.id, active: !r.active })}>{r.active ? "Pause" : "Resume"}</button>
          <button type="button" className="iv-btn danger" disabled={busy} onClick={async () => { if ((await appConfirm("Delete this subscription? Invoices already created stay."))) void act({ action: "delete-recurring", id: r.id }); }}>Delete</button></div></div>; })}</div>}
      <p className="iv-hint">Invoices are created automatically on each due date whenever Invoicing is opened, so none are missed. Choose “Auto-sends” to email them straight away, or leave it to create drafts for you to check first.</p></div>}

    {tab === "settings" && data.account && <div className="iv-card iv-settings iv-payments"><div className="iv-pay-head"><div><b>Online payments</b><p>{data.account.onlinePay ? `Invoices from ${data.account.name} have a Pay now button. Payments go straight into ${data.account.name}'s own Stripe.` : `Connect ${data.account.name}'s own Stripe in Launchpad → Stripe to add a Pay now button. Until then customers pay using the details below.`}</p></div></div></div>}
    {tab === "settings" && data.payments && <PaymentsPanel payments={data.payments} onSave={async (body) => { await call({ action: "save-payments", ...body }); await load(); }} />}
    {tab === "settings" && <SettingsPanel settings={data.settings} placeholderName={data.account?.name || "F2B Media"} onSave={async (s) => { await call({ action: "save-settings", settings: s }); await load(); }} />}
    {editor && <InvoiceEditor draft={editor} clients={data.clients} terms={data.settings.paymentTermsDays} onClose={() => setEditor(null)} onCopyLink={async (d) => { const r = await call<{ id: string }>({ action: "save-invoice", ...d }); const l = await call<{ link: string }>({ action: "issue-link", id: d.id || r.id }); const ok = await copyPayLink(l.link); setEditor(null); setNote(ok ? "Invoice saved and pay link copied. Paste it into WhatsApp, a text or an email." : "Invoice saved."); await load(); }} onSave={async (d, send) => { const r = await call<{ id: string }>({ action: "save-invoice", ...d }); let sendErr = ""; if (send) { try { await call({ action: "send", id: d.id || r.id }); } catch (e) { sendErr = e instanceof Error ? e.message : "The email could not be sent."; } } setEditor(null); if (sendErr) { setError(`Saved as a draft, but not sent: ${sendErr} Use Edit on the draft to fix it — no duplicate was created.`); setNote(""); } else setNote(send ? "Invoice saved and sent." : "Invoice saved."); await load(); }} />}
    {preview !== null && <PreviewModal html={preview} onClose={() => setPreview(null)} />}
    {recEditor && <RecurringEditor draft={recEditor} clients={data.clients} onClose={() => setRecEditor(null)} onSave={async (d) => { await call({ action: "save-recurring", ...d }); setRecEditor(null); setNote("Subscription saved."); await load(); }} />}
  </section>;
}

function Lines({ items, onChange, currency }: { items: Item[]; onChange: (i: Item[]) => void; currency: string }) {
  const set = (idx: number, patch: Partial<Item>) => onChange(items.map((it, i) => i === idx ? { ...it, ...patch } : it));
  return <div className="iv-lines"><div className="iv-line head"><span>Description</span><span>Qty</span><span>Price</span><span>Amount</span><span /></div>
    {items.map((it, i) => <div className="iv-line" key={i}><input value={it.description} placeholder="What is this for?" onChange={(e) => set(i, { description: e.target.value })} aria-label="Description" /><input type="number" min="0" step="any" value={it.qty} onChange={(e) => set(i, { qty: Number(e.target.value) })} aria-label="Quantity" /><input type="number" step="any" value={it.unit} onChange={(e) => set(i, { unit: Number(e.target.value) })} aria-label="Unit price" /><span className="iv-linetotal">{fmt((Number(it.qty) || 0) * (Number(it.unit) || 0), currency)}</span><button type="button" className="iv-x" aria-label="Remove line" disabled={items.length < 2} onClick={() => onChange(items.filter((_, j) => j !== i))}>✕</button></div>)}
    <button type="button" className="iv-btn" onClick={() => onChange([...items, { description: "", qty: 1, unit: 0 }])}>＋ Add a line</button></div>;
}
function Totals({ items, vat, currency }: { items: Item[]; vat: number; currency: string }) { const t = calc(items, vat); return <div className="iv-totals"><div><span>Subtotal</span><b>{fmt(t.sub, currency)}</b></div>{vat > 0 && <div><span>VAT {vat}%</span><b>{fmt(t.v, currency)}</b></div>}<div className="g"><span>Total</span><b>{fmt(t.total, currency)}</b></div></div>; }
function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: React.ReactNode; footer: React.ReactNode }) { return <div className="iv-modal" role="dialog" aria-label={title} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><div className="iv-dialog"><header><h2>{title}</h2><button type="button" className="iv-x" aria-label="Close" onClick={onClose}>✕</button></header>{children}<footer>{footer}</footer></div></div>; }

type Suggestion = { id: string; name: string; email: string; phone: string; company: string };
/** Customer name box that suggests CRM contacts from the current account as you type; picking one fills name + email. */
function ContactSuggest({ value, onType, onPick }: { value: string; onType: (v: string) => void; onPick: (c: Suggestion) => void }) {
  const [list, setList] = useState<Suggestion[]>([]); const [open, setOpen] = useState(false); const [hi, setHi] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null); const skip = useRef(false);
  useEffect(() => {
    if (skip.current) { skip.current = false; return; }
    if (timer.current) clearTimeout(timer.current);
    const q = value.trim(); if (q.length < 2) { setList([]); return; }
    let off = false;
    timer.current = setTimeout(() => { fetch(`/api/crm?suggest=${encodeURIComponent(q)}`, { cache: "no-store" }).then((r) => r.json()).then((j: { contacts?: Suggestion[] }) => { if (!off) { setList(j.contacts || []); setHi(0); setOpen(true); } }).catch(() => undefined); }, 200);
    return () => { off = true; };
  }, [value]);
  const pick = (c: Suggestion) => { skip.current = true; onPick(c); setOpen(false); setList([]); };
  return <span className="iv-suggest"><input value={value} autoComplete="off" role="combobox" aria-expanded={open && list.length > 0} aria-autocomplete="list" placeholder="Start typing a name…"
      onChange={(e) => { onType(e.target.value); setOpen(true); }} onFocus={() => list.length && setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
      onKeyDown={(e) => { if (!open || !list.length) return; if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => (h + 1) % list.length); } else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => (h - 1 + list.length) % list.length); } else if (e.key === "Enter") { e.preventDefault(); pick(list[hi]); } else if (e.key === "Escape") setOpen(false); }} />
    {open && list.length > 0 && <ul className="iv-suggest-list" role="listbox">{list.map((c, i) => <li key={c.id} role="option" aria-selected={i === hi} className={i === hi ? "on" : ""} onMouseDown={(e) => { e.preventDefault(); pick(c); }} onMouseEnter={() => setHi(i)}>
      <b>{c.name || c.company || c.email}</b><small>{[c.email || "No email on file", c.company && c.name ? c.company : ""].filter(Boolean).join(" · ")}</small></li>)}</ul>}</span>;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function PreviewModal({ html, onClose, closeLabel = "Close", extra }: { html: string; onClose: () => void; closeLabel?: string; extra?: React.ReactNode }) {
  return <Modal title="Invoice preview" onClose={onClose} footer={<><button type="button" className="secondary-button" onClick={onClose}>{closeLabel}</button>{extra}</>}>
    <p className="iv-small">This is exactly what your client will see. Drafts aren’t visible to anyone until you send them.</p>
    <iframe className="iv-preview" title="Invoice preview" srcDoc={html} sandbox="allow-scripts allow-modals" /></Modal>;
}
function InvoiceEditor({ draft, clients, terms, onClose, onSave, onChatLink, onCopyLink }: { draft: Draft; clients: ClientInfo[]; terms: number; onClose: () => void; onCopyLink?: (d: Draft) => Promise<void>; onSave: (d: Draft, send: boolean) => Promise<void>; /** From a conversation: save and drop the invoice link into the chat instead of (or as well as) emailing. */ onChatLink?: (d: Draft) => Promise<void> }) {
  const [d, setD] = useState<Draft>(draft); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const pick = (id: string) => { const c = clients.find((x) => x.id === id); setD({ ...d, clientId: id, clientName: c?.name || d.clientName, clientEmail: c?.email || d.clientEmail, currency: c?.currency || d.currency }); };
  const client = clients.find((x) => x.id === d.clientId);
  const missingOnFile = Boolean(client && !client.email.trim());
  const emailOk = EMAIL_RE.test(d.clientEmail.trim());
  const [preview, setPreview] = useState<string | null>(null);
  const go = async (send: boolean) => {
    if (send && !emailOk) { setErr(d.clientEmail.trim() ? "That email address doesn’t look right. Check it before sending." : `Add an email address to send this invoice to${client ? ` — ${client.name} has none on file yet` : ""}.`); return; }
    setBusy(true); setErr(""); try { await onSave({ ...d, clientEmail: d.clientEmail.trim(), saveEmailToClient: missingOnFile && emailOk && d.saveEmailToClient !== false }, send); } catch (e) { setErr(e instanceof Error ? e.message : "Could not save."); setBusy(false); }
  };
  const showPreview = async () => { setErr(""); try { setPreview((await call<{ html: string }>({ action: "preview", ...d })).html); } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the preview."); } };
  // Live preview beside the form (desktop): refreshes a moment after you stop typing.
  const [live, setLive] = useState("");
  const liveKey = JSON.stringify(d);
  useEffect(() => { let off = false; const t = setTimeout(() => { call<{ html: string }>({ action: "preview", ...d }).then((r) => { if (!off) setLive(r.html); }).catch(() => undefined); }, 700); return () => { off = true; clearTimeout(t); }; }, [liveKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (preview !== null) return <PreviewModal html={preview} onClose={() => setPreview(null)} closeLabel="Back to editing" extra={<><button type="button" className="secondary-button" disabled={busy} onClick={() => void go(false)}>Save draft</button><button type="button" className="primary-button" disabled={busy} onClick={() => { setPreview(null); void go(true); }}>{busy ? "Working…" : "Save & send"}</button></>} />;
  return <Modal title={d.id ? "Edit invoice" : "New invoice"} onClose={onClose} footer={<><button type="button" className="secondary-button" onClick={onClose}>Cancel</button><button type="button" className="secondary-button" disabled={busy} onClick={() => void showPreview()}>Preview</button><button type="button" className="secondary-button" disabled={busy} onClick={() => void go(false)}>Save draft</button>{onCopyLink && <button type="button" className="secondary-button" disabled={busy} title="Saves the invoice and copies a link with a Pay now button (Apple Pay, Google Pay, card, Revolut Pay)" onClick={async () => { setBusy(true); setErr(""); try { await onCopyLink({ ...d, clientEmail: d.clientEmail.trim() }); } catch (e) { setErr(e instanceof Error ? e.message : "Could not save."); setBusy(false); } }}>Save & copy pay link</button>}{onChatLink && <button type="button" className="secondary-button" disabled={busy} onClick={async () => { setBusy(true); setErr(""); try { await onChatLink({ ...d, clientEmail: d.clientEmail.trim() }); } catch (e) { setErr(e instanceof Error ? e.message : "Could not save."); setBusy(false); } }}>Send link in chat</button>}<button type="button" className="primary-button" disabled={busy} onClick={() => void go(true)}>{busy ? "Working…" : onChatLink ? "Save & email" : "Save & send"}</button></>}>
    <div className="iv-split"><div className="iv-split-form">
    <div className="iv-grid">{clients.length > 0 && <label>Client<select value={d.clientId} onChange={(e) => pick(e.target.value)}><option value="">Someone else…</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
      <label className="iv-suggest-wrap">{clients.length ? "Name on invoice" : "Customer name"}<ContactSuggest value={d.clientName} onType={(v) => setD({ ...d, clientName: v })} onPick={(c) => setD({ ...d, clientName: c.company && !c.name ? c.company : c.name || c.company, clientEmail: c.email || d.clientEmail })} /></label>
      <label>Email to send to<input type="email" value={d.clientEmail} onChange={(e) => setD({ ...d, clientEmail: e.target.value })} placeholder="client@example.com" className={missingOnFile && !d.clientEmail.trim() ? "iv-need" : undefined} />
        {missingOnFile && (d.clientEmail.trim() ? <span className="iv-check iv-small"><input type="checkbox" checked={d.saveEmailToClient !== false} onChange={(e) => setD({ ...d, saveEmailToClient: e.target.checked })} /> Save to {client!.name}’s profile</span> : <span className="iv-small iv-need-text">No email on file for {client!.name} — add one here</span>)}</label>
      <label>Issue date<input type="date" value={d.issueDate} onChange={(e) => setD({ ...d, issueDate: e.target.value, dueDate: plus(e.target.value, terms) })} /></label>
      <label>Due date<input type="date" value={d.dueDate} onChange={(e) => setD({ ...d, dueDate: e.target.value })} /></label>
      <label>VAT %<input type="number" min="0" max="100" step="any" value={d.vatRate} onChange={(e) => setD({ ...d, vatRate: Number(e.target.value) })} /></label></div>
    <Lines items={d.items} currency={d.currency} onChange={(items) => setD({ ...d, items })} /><Totals items={d.items} vat={d.vatRate} currency={d.currency} />
    <label>Note on the invoice (optional)<textarea rows={2} value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} /></label>{err && <p className="iv-error">{err}</p>}</div>
    <aside className="iv-split-preview" aria-label="Live invoice preview"><span className="iv-small">Live preview: exactly what your customer will see</span>{live ? <iframe className="iv-preview" title="Live invoice preview" srcDoc={live} sandbox="allow-scripts allow-modals" /> : <div className="iv-preview iv-preview-wait" />}</aside></div></Modal>;
}
function RecurringEditor({ draft, clients, onClose, onSave }: { draft: RecDraft; clients: ClientInfo[]; onClose: () => void; onSave: (d: RecDraft) => Promise<void> }) {
  const [d, setD] = useState<RecDraft>(draft); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const c = clients.find((x) => x.id === d.clientId);
  const go = async () => { setBusy(true); setErr(""); try { await onSave(d); } catch (e) { setErr(e instanceof Error ? e.message : "Could not save."); setBusy(false); } };
  return <Modal title={d.id ? "Edit subscription" : "New subscription"} onClose={onClose} footer={<><button type="button" className="secondary-button" onClick={onClose}>Cancel</button><button type="button" className="primary-button" disabled={busy} onClick={() => void go()}>{busy ? "Saving…" : "Save subscription"}</button></>}>
    <div className="iv-grid">{clients.length > 0 ? <label>Client<select value={d.clientId} onChange={(e) => { const cl = clients.find((x) => x.id === e.target.value); setD({ ...d, clientId: e.target.value, currency: cl?.currency || d.currency }); }}><option value="">Choose a client…</option>{clients.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      : <><label>Customer name<input value={d.customerName || ""} onChange={(e) => setD({ ...d, customerName: e.target.value })} /></label><label>Customer email<input type="email" value={d.customerEmail || ""} onChange={(e) => setD({ ...d, customerEmail: e.target.value })} placeholder="customer@example.com" /></label></>}
      <label>Name<input value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} placeholder="e.g. Monthly marketing retainer" /></label>
      <label>Repeats<select value={d.interval} onChange={(e) => setD({ ...d, interval: e.target.value })}>{Object.entries(EVERY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label>First / next invoice date<input type="date" value={d.nextDate} onChange={(e) => setD({ ...d, nextDate: e.target.value })} /></label>
      <label>VAT %<input type="number" min="0" max="100" step="any" value={d.vatRate} onChange={(e) => setD({ ...d, vatRate: Number(e.target.value) })} /></label></div>
    {c && c.services.length > 0 && <button type="button" className="iv-btn" onClick={() => setD({ ...d, items: c.services.map((s) => ({ description: s.name, qty: 1, unit: s.fee })) })}>↺ Use {c.name}’s current monthly services ({fmt(c.fee, d.currency)})</button>}
    <Lines items={d.items} currency={d.currency} onChange={(items) => setD({ ...d, items })} /><Totals items={d.items} vat={d.vatRate} currency={d.currency} />
    <label className="iv-check"><input type="checkbox" checked={d.autoSend} onChange={(e) => setD({ ...d, autoSend: e.target.checked })} /> Email each invoice to the client automatically (otherwise it’s created as a draft for you to check)</label>{err && <p className="iv-error">{err}</p>}</Modal>;
}
function PaymentsPanel({ payments, onSave }: { payments: Payments; onSave: (b: Record<string, unknown>) => Promise<void> }) {
  const [key, setKey] = useState(""); const [mode, setMode] = useState<"live" | "sandbox">(payments.revolut.mode); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState("");
  const run = async (body: Record<string, unknown>, ok: string) => { setBusy(true); setMsg(""); try { await onSave(body); setKey(""); setMsg(ok); } catch (e) { setMsg(e instanceof Error ? e.message : "Could not save."); } finally { setBusy(false); } };
  const r = payments.revolut;
  return <div className="iv-card iv-settings iv-payments">
    <div className="iv-pay-head"><div><b>Online payments</b><p>Every invoice gets a <b>Pay now</b> button: Apple Pay, Google Pay, Revolut Pay, card, or pay by bank from AIB, Bank of Ireland, PTSB, UK banks and more. Invoices mark themselves paid. Bank transfer details stay on the invoice too.</p></div></div>
    <div className="iv-pay-row">
      <div className="iv-pay-title"><span className="iv-pay-logo" aria-hidden="true">R</span><div><b>Revolut Business</b><small>Main option · Apple Pay · Google Pay · pay by bank (capped fee)</small></div>{r.connected ? <span className="iv-pay-on">Connected{r.mode === "sandbox" ? " · sandbox" : ""}</span> : <span className="iv-pay-off">Not connected</span>}</div>
      {r.connected && !r.webhook && <p className="iv-warn">Connected, but Revolut didn't return a webhook signing secret, so invoices won't mark themselves paid. Reconnect to fix.</p>}
      <div className="iv-grid"><label>Merchant API secret key<input type="password" autoComplete="off" value={key} placeholder={r.connected ? "•••••••• saved (paste a new key to replace)" : "sk_…"} onChange={(e) => { setMsg(""); setKey(e.target.value); }} /></label>
        <label>Mode<select value={mode} onChange={(e) => setMode(e.target.value as "live" | "sandbox")}><option value="live">Live</option><option value="sandbox">Sandbox (testing)</option></select></label></div>
      <p className="iv-hint">In the Revolut Business app: turn on online payments (Merchant), then APIs → Merchant API → copy the secret key. The OS registers its payment notifications with Revolut by itself.</p>
      <div className="iv-foot">{msg && <span className="iv-ok">{msg}</span>}{r.connected && <button type="button" className="secondary-button" disabled={busy} onClick={() => void run({ disconnect: true }, "Revolut disconnected.")}>Disconnect</button>}<button type="button" className="primary-button" disabled={busy || !key.trim()} onClick={() => void run({ revolutKey: key, revolutMode: mode }, "Revolut connected. New invoices now have a Pay now button.")}>{busy ? "Connecting…" : r.connected ? "Replace key" : "Connect Revolut"}</button></div>
    </div>
    <div className="iv-pay-row">
      <div className="iv-pay-title"><span className="iv-pay-logo stripe" aria-hidden="true">S</span><div><b>Stripe</b><small>Card backup · uses the Stripe keys in Launchpad</small></div>{payments.stripe.ready ? <span className="iv-pay-on">Ready</span> : <span className="iv-pay-off">Not set up</span>}</div>
      <p className="iv-hint">{payments.stripe.ready ? (r.connected ? "Shown as a small \"Pay with Stripe\" link under the Revolut button." : "Used for the Pay now button until Revolut is connected.") : "Optional. Add Stripe keys in Onboarding → Payments to offer it as a backup."}</p>
    </div>
  </div>;
}

function SettingsPanel({ settings, onSave, placeholderName = "F2B Media" }: { settings: Settings; onSave: (s: Settings) => Promise<void>; placeholderName?: string }) {
  const [s, setS] = useState(settings); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState("");
  const set = (p: Partial<Settings>) => { setMsg(""); setS({ ...s, ...p }); };
  return <div className="iv-card iv-settings"><div className="iv-grid"><label>Your business name<input value={s.businessName} placeholder={placeholderName} onChange={(e) => set({ businessName: e.target.value })} /></label><label>VAT number (optional)<input value={s.vatNumber} onChange={(e) => set({ vatNumber: e.target.value })} /></label>
    <label>Invoice prefix<input value={s.prefix} maxLength={12} onChange={(e) => set({ prefix: e.target.value })} /></label><label>Next invoice number<input type="number" min="1" value={s.nextNumber} onChange={(e) => set({ nextNumber: Number(e.target.value) })} /></label>
    <label>Payment terms (days)<input type="number" min="0" max="120" value={s.paymentTermsDays} onChange={(e) => set({ paymentTermsDays: Number(e.target.value) })} /></label><label>Replies go to (email)<input type="email" value={s.replyTo} placeholder="you@yourbusiness.com" onChange={(e) => set({ replyTo: e.target.value })} /></label></div>
    <label>Business address<textarea rows={3} value={s.address} onChange={(e) => set({ address: e.target.value })} /></label>
    <label>How clients should pay (bank details, IBAN, etc.)<textarea rows={3} value={s.bankDetails} onChange={(e) => set({ bankDetails: e.target.value })} /></label>
    <label>Footer note (optional)<input value={s.footerNote} onChange={(e) => set({ footerNote: e.target.value })} placeholder="Thanks for your business!" /></label>
    <div className="iv-foot">{msg && <span className="iv-ok">{msg}</span>}<button type="button" className="primary-button" disabled={busy} onClick={async () => { setBusy(true); try { await onSave(s); setMsg("Saved."); } catch (e) { setMsg(e instanceof Error ? e.message : "Could not save."); } finally { setBusy(false); } }}>{busy ? "Saving…" : "Save settings"}</button></div></div>;
}

/** Send invoice from a conversation: the normal invoice editor, pre-filled with the customer, for that account. */
export function QuickInvoice({ scopeClientId, name, email, onClose, onLink, onDone }: { scopeClientId: string; name: string; email: string; onClose: () => void; onLink: (text: string) => void; onDone: (note: string) => void }) {
  invoiceScope = scopeClientId || "agency";
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { void call<Data>(undefined, `?clientId=${encodeURIComponent(scopeClientId || "agency")}`).then(setData).catch((e) => setError(e instanceof Error ? e.message : "Could not load invoicing.")); }, [scopeClientId]);
  if (!data) return <Modal title="Send invoice" onClose={onClose}><p className="iv-small">{error || "Loading…"}</p></Modal>;
  const c = data.clients.find((x) => x.id === scopeClientId);
  const draft: Draft = { clientId: data.account ? "" : scopeClientId, clientName: name, clientEmail: email, clientAddress: "", issueDate: iso(), dueDate: plus(iso(), data.settings.paymentTermsDays), items: [{ description: "", qty: 1, unit: 0 }], vatRate: 0, notes: "", currency: c?.currency || data.currency };
  const save = async (d: Draft) => (await call<{ id: string }>({ action: "save-invoice", ...d, saveEmailToClient: false })).id;
  return <InvoiceEditor draft={draft} clients={data.clients} terms={data.settings.paymentTermsDays}
    onClose={onClose}
    onSave={async (d, send) => { const id = await save(d); if (send) await call({ action: "send", id }); onDone(send ? `Invoice emailed to ${d.clientEmail}.` : "Invoice saved as a draft in Invoicing."); }}
    onChatLink={async (d) => { const id = await save(d); const r = await call<{ link: string; number: string; total: number; currency: string }>({ action: "issue-link", id }); onLink(`Here's your invoice ${r.number} for ${fmt(r.total, r.currency)}: ${r.link}`); onDone("Invoice saved. The link is in your reply box, ready to send."); }} />;
}

