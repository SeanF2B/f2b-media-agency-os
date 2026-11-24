"use client";
// AI approvals as visual cards: who asked, what they asked, a preview of the booking the AI wants to send
// (service, length, price, staff faces), and a click-to-open pop-up with the conversation so far, where the
// reply can be edited, approved or dismissed.
import { Linkify } from "@/components/linkify";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { HeldDraftEditor } from "./held-draft-editor";

export type HeldCardItem = { id: string; threadId: string; body: string; name: string; channel: string; clientId: string; reason?: string; ask?: string; demo?: boolean; at?: string; minsAgo?: number };
type Cal = { id: string; name: string; slug: string; durationMin: number; price: number; currency?: string; color?: string; staffIds: string[] };
type Grp = { name: string; slug: string; calendarIds: string[] };
type Person = { id: string; name: string; avatar?: string };
type Preview = { name: string; durationMin?: number; price?: number; currency?: string; color?: string; staff: Person[] };
type Msg = { id: string; direction: string; sender?: string; body: string; created_at?: string };

const CHANNEL: Record<string, string> = { whatsapp: "WhatsApp", instagram: "Instagram", messenger: "Facebook", sms: "SMS", email: "Email" };
const money = (n: number, cur = "EUR") => { try { return new Intl.NumberFormat("en-IE", { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(n); } catch { return `€${n}`; } };
const slugOf = (body: string) => (body.match(/\/f\/book\/([a-z0-9-]+)/i) || [])[1] || "";
const ago = (h: HeldCardItem) => { const mins = h.minsAgo ?? (h.at ? Math.max(0, Math.round((Date.now() - Date.parse(h.at)) / 60000)) : 0); return mins < 60 ? `${mins || 1}m ago` : mins < 1440 ? `${Math.round(mins / 60)}h ago` : `${Math.round(mins / 1440)}d ago`; };
const initials = (n: string) => n.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();

/** Booking calendars + staff for an account (real), or the client's own team from their website (sample). */
function useBookingData(clientId: string, demo: boolean) {
  const [d, setD] = useState<{ calendars: Cal[]; groups: Grp[]; staff: Person[] } | null>(null);
  useEffect(() => {
    let live = true;
    const id = encodeURIComponent(clientId || "agency");
    const load = demo
      ? fetch(`/api/scheduling?clientId=${id}&view=site`).then((r) => r.ok ? r.json() : {}).then((s: { team?: string[]; photos?: Record<string, string> }) => ({ calendars: [], groups: [], staff: (s.team || []).map((n, i) => ({ id: `s${i}`, name: n, avatar: s.photos?.[n] || "" })) }))
      : fetch(`/api/scheduling?clientId=${id}&from=${new Date().toISOString()}&to=${new Date(Date.now() + 86_400_000).toISOString()}`, { cache: "no-store" }).then((r) => r.ok ? r.json() : {}).then((j: { calendars?: Cal[]; groups?: Grp[]; staff?: Person[] }) => ({ calendars: j.calendars || [], groups: j.groups || [], staff: j.staff || [] }));
    load.then((v) => { if (live) setD(v); }).catch(() => { if (live) setD({ calendars: [], groups: [], staff: [] }); });
    return () => { live = false; };
  }, [clientId, demo]);
  return d;
}

// The one staff member the AI is recommending (24 Nov): a staff id/name in the link, else someone named in the
// reply, else the only person on that calendar, else the first available on it (stable per conversation).
function recommended(people: Person[], body: string, seed: string): Person[] {
  if (people.length <= 1) return people;
  const url = (body.match(/https?:\/\/\S+/) || [])[0] || "";
  let param = ""; try { const u = new URL(url); param = (u.searchParams.get("staff") || u.searchParams.get("with") || "").toLowerCase(); } catch { /* no link */ }
  const first = (p: Person) => p.name.split("|")[0].trim().split(/\s+/)[0].toLowerCase();
  const byParam = param ? people.find((p) => p.id.toLowerCase() === param || p.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").includes(param) || first(p) === param) : undefined;
  if (byParam) return [byParam];
  const text = body.replace(/https?:\/\/\S+/g, " ").toLowerCase();
  const named = people.find((p) => first(p).length > 1 && new RegExp(`\\b${first(p).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(text));
  if (named) return [named];
  let h = 0; for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return [people[h % people.length]];
}

function previewFor(body: string, data: { calendars: Cal[]; groups: Grp[]; staff: Person[] } | null, demo: boolean, seed = "", currency = "EUR"): Preview | null {
  const slug = slugOf(body); if (!slug) return null;
  const staffOf = (ids: string[]) => recommended((data?.staff || []).filter((p) => !ids.length || ids.includes(p.id)), body, seed || body);
  const cal = data?.calendars.find((c) => c.slug === slug);
  if (cal) return { name: cal.name, durationMin: cal.durationMin, price: cal.price || undefined, currency: cal.currency || currency, color: cal.color, staff: staffOf(cal.staffIds) };
  const grp = data?.groups.find((g) => g.slug === slug);
  if (grp) { const cals = (data?.calendars || []).filter((c) => grp.calendarIds.includes(c.id)); return { name: grp.name, staff: staffOf([...new Set(cals.flatMap((c) => c.staffIds))]), price: cals.length ? Math.min(...cals.map((c) => c.price || 0)) || undefined : undefined, currency: cals.find((c) => c.currency)?.currency || currency }; }
  if (!demo) return { name: "Booking link", staff: [] };
  // Sample: guess the service from the link (…-consultation, …-piercings, …-free-quote).
  const kind = /consult/.test(slug) ? { name: "Free consultation", durationMin: 30, price: 0 } : /pierc/.test(slug) ? { name: "Piercings", durationMin: 20, price: 40 } : /quote|visit/.test(slug) ? { name: "Free quote visit", durationMin: 60, price: 0 } : { name: "Booking", durationMin: 60, price: 0 };
  return { ...kind, currency, color: "#16a34a", staff: staffOf([]) };
}

function BookingPreview({ p }: { p: Preview }) {
  return <div className="ac-book" style={{ ["--c" as string]: p.color || "var(--brand-primary,#2563eb)" }}>
    <span className="ac-book-ico" aria-hidden="true">📅</span>
    <span className="ac-book-main"><b>{p.name}</b><small>{[p.durationMin ? `${p.durationMin} min` : "", p.price ? money(p.price, p.currency) : p.price === 0 ? "Free" : ""].filter(Boolean).join(" · ") || "Booking page"}</small></span>
    {p.staff.length === 1 && <span className="ac-with">with {p.staff[0].name.split("|")[0].trim().split(/\s+/)[0]}</span>}
    {p.staff.length > 0 && <span className="ac-faces" title={`Recommended: ${p.staff.map((s) => s.name.split("|")[0].trim()).join(", ")}`}>{p.staff.slice(0, 4).map((s) => s.avatar && /^(https:|data:image\/)/.test(s.avatar) ? <img key={s.id} src={s.avatar} alt="" /> : <i key={s.id}>{initials(s.name.split("|")[0])}</i>)}{p.staff.length > 4 && <em>+{p.staff.length - 4}</em>}</span>}
  </div>;
}

export function HeldApprovalCards({ items, scopeClientId, clientLogo, busyId, onApprove, onDismiss, onOpenChat, onError, currency = "EUR" }: {
  items: HeldCardItem[]; scopeClientId: string; currency?: string; clientLogo: (clientId: string) => { name: string; logo?: string } | undefined; busyId: string;
  onApprove: (h: HeldCardItem, text: string) => void; onDismiss: (h: HeldCardItem) => void; onOpenChat: (h: HeldCardItem) => void; onError: (m: string) => void;
}) {
  const [open, setOpen] = useState<HeldCardItem | null>(null);
  const demo = items.some((h) => h.demo);
  const data = useBookingData(items[0]?.clientId || scopeClientId, demo);
  if (!items.length) return null;
  return <>
    <div className="ac-grid">{items.map((h) => { const p = previewFor(h.body, data, Boolean(h.demo), h.threadId || h.id, currency); const client = !scopeClientId ? clientLogo(h.clientId) : undefined;
      return <article key={h.id} className="ac-card" role="button" tabIndex={0} onClick={() => setOpen(h)} onKeyDown={(e) => { if (e.key === "Enter") setOpen(h); }}>
        <header><span className={`ac-ch ${h.channel}`}>{CHANNEL[h.channel] || h.channel}</span><b>{h.name}</b><small>{ago(h)}</small>{client?.logo ? <img className="ac-logo" src={client.logo} alt={client.name} title={client.name} /> : null}</header>
        {h.ask && <p className="ac-ask">“{h.ask}”</p>}
        {p && <BookingPreview p={p} />}
        <p className="ac-reply"><span>AI reply</span>{h.body.replace(/https?:\/\/\S+/g, "🔗 link")}</p>
        <footer onClick={(e) => e.stopPropagation()}>
          <button type="button" className="ac-ok" disabled={busyId === h.id} onClick={() => onApprove(h, h.body)}><span className="lbl-long">Approve &amp; send</span><span className="lbl-short">Approve</span></button>
          <button type="button" className="ac-edit" onClick={() => setOpen(h)}>Edit</button>
          <button type="button" className="ac-no" disabled={busyId === h.id} onClick={() => onDismiss(h)}>Reject</button>
        </footer>
      </article>; })}</div>
    {open && <HeldDetail h={open} preview={previewFor(open.body, data, Boolean(open.demo), open.threadId || open.id, currency)} busy={busyId === open.id} onClose={() => setOpen(null)} onApprove={(t) => { onApprove(open, t); setOpen(null); }} onDismiss={() => { onDismiss(open); setOpen(null); }} onOpenChat={() => onOpenChat(open)} onError={onError} scopeClientId={scopeClientId} />}
  </>;
}

function HeldDetail({ h, preview, busy, onClose, onApprove, onDismiss, onOpenChat, onError, scopeClientId }: { h: HeldCardItem; preview: Preview | null; busy: boolean; onClose: () => void; onApprove: (text: string) => void; onDismiss: () => void; onOpenChat: () => void; onError: (m: string) => void; scopeClientId: string }) {
  const [msgs, setMsgs] = useState<Msg[] | null>(null);
  useEffect(() => {
    if (h.demo) { setMsgs([{ id: "a", direction: "in", body: `Hi! ${h.ask || "Could I book in?"}` }]); return; }
    let live = true;
    fetch(`/api/conversations?view=thread&id=${encodeURIComponent(h.threadId)}`, { cache: "no-store" }).then((r) => r.ok ? r.json() : { messages: [] }).then((j: { messages?: Msg[] }) => { if (live) setMsgs((j.messages || []).filter((m) => m.id !== h.id).slice(-12)); }).catch(() => { if (live) setMsgs([]); });
    return () => { live = false; };
  }, [h]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const history: ReactNode = useMemo(() => !msgs ? <p className="ac-muted">Loading the conversation…</p> : !msgs.length ? <p className="ac-muted">No earlier messages.</p> : msgs.map((m) => <div key={m.id} className={`ac-msg ${m.direction === "in" || m.direction === "inbound" ? "in" : "out"}`}><p><Linkify text={m.body} /></p>{m.created_at && <small>{new Date(m.created_at).toLocaleString("en-IE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small>}</div>), [msgs]);
  return <div className="ac-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="ac-modal" role="dialog" aria-modal="true" aria-label={`Approve reply to ${h.name}`}>
      <header><div><b>Send {h.name} a booking link?</b><small>{CHANNEL[h.channel] || h.channel} · {ago(h)}{h.reason ? ` · ${h.reason}` : ""}</small></div><button type="button" className="ac-x" aria-label="Close" onClick={onClose}>×</button></header>
      <div className="ac-modal-body">
        <section className="ac-history" aria-label="Conversation so far"><b className="ac-label">Conversation</b>{history}</section>
        <section className="ac-side">
          {preview && <><b className="ac-label">Booking they’ll get</b><BookingPreview p={preview} /></>}
          <b className="ac-label">AI reply — edit before sending</b>
          <HeldDraftEditor body={h.body} clientId={h.clientId || scopeClientId} contactName={h.name} demo={h.demo} busy={busy} onApprove={onApprove} onDismiss={onDismiss} onOpenChat={onOpenChat} onError={onError} />
        </section>
      </div>
    </div>
  </div>;
}

// ── Task approvals (agency AI bots + team) as full cards, same look as the held-reply cards (24 Nov) ──
// Each card shows everything needed to decide without opening the task: client logo, who asked,
// service, when, why it stopped, the exact request (e.g. the post text, editable), photos and any
// proposed ad changes, with Approve / Edit / Reject right on the card. "Open" still opens the full task.
export type TaskCardItem = {
  id: string; clientId: string; title: string; assigneeId: string; service?: string; status?: string;
  pendingReason?: string; aiFeedback?: string; aiRunState?: string;
  reviewStatus?: string; reviewSubmissionNote?: string; reviewSubmittedBy?: string; reviewSubmittedAt?: string; reviewApproverId?: string;
  approvalRequest?: { status?: string; reason?: string; request?: string; editedRequest?: string; requestedAt?: string } | null;
  attachments?: Array<{ id: string; name: string; type: string }>;
  aiApprovals?: Array<{ id?: string; status: string; title?: string; actionType?: string; campaignName?: string; keyword?: string; rationale?: string }>;
};
type TaskPerson = { id: string; name: string; avatar?: string; isBot?: boolean };
const agoAt = (iso?: string) => { const t = Date.parse(iso || ""); if (!t) return ""; const mins = Math.max(0, Math.round((Date.now() - t) / 60000)); return mins < 60 ? `${mins || 1}m ago` : mins < 1440 ? `${Math.round(mins / 60)}h ago` : `${Math.round(mins / 1440)}d ago`; };
const tidy = (s = "") => s.replace(/\s+/g, " ").trim();
const short = (s: string, n: number) => s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s;
// What the AI or teammate wants signed off, in plain words (never the raw run log).
function requestText(t: TaskCardItem): string {
  const r = t.approvalRequest;
  if (r?.editedRequest?.trim() || r?.request?.trim()) return (r.editedRequest || r.request || "").trim();
  if (t.reviewStatus === "submitted" && t.reviewSubmissionNote?.trim()) return t.reviewSubmissionNote.trim();
  const proposal = String(t.aiFeedback || "").match(/Proposed for approval only:\s*([\s\S]*?)(?=\n\s*\n|$)/i)?.[1]?.trim();
  if (proposal) return proposal;
  const body = String(t.aiFeedback || "").split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !/^(AI task |Client:|Account:|Task card instructions:)/i.test(p)) || "";
  return body.split(/\n\s*(?:Checklist result:|Google Ads changes awaiting separate approval:|AI feedback:)/i)[0].trim();
}
function reasonText(t: TaskCardItem): string {
  if (t.reviewStatus === "submitted") return "Finished and sent for your review";
  return tidy(t.approvalRequest?.reason || t.pendingReason || (t.aiRunState === "needs_review" ? "Finished — check it before it's closed" : "Waiting for your decision"));
}
function changeText(c: NonNullable<TaskCardItem["aiApprovals"]>[number]): string {
  const a = c.actionType || "";
  if (/KEYWORD/.test(a)) return `${a.startsWith("REMOVE") ? "Remove" : "Add"} ${a.includes("NEGATIVE") ? "negative " : ""}keyword “${c.keyword || ""}”${c.campaignName ? ` · ${c.campaignName}` : ""}`;
  if (/PAUSED$/.test(a)) return `Pause ${c.campaignName || "campaign"}`;
  if (/(ENABLED|ACTIVE)$/.test(a)) return `Turn on ${c.campaignName || "campaign"}`;
  return c.title || a || "Change";
}

export function TaskApprovalCards({ items, kind, people, clientLogo, canDecide, onDecide, onOpen }: {
  items: TaskCardItem[]; kind: "ai" | "human"; people: TaskPerson[];
  clientLogo: (clientId: string) => { name: string; logo?: string; color?: string } | undefined;
  canDecide: (t: TaskCardItem) => boolean;
  onDecide?: (t: TaskCardItem, action: "approve" | "reject" | "request_changes", editedRequest?: string) => Promise<unknown> | void;
  onOpen?: (t: TaskCardItem) => void;
}) {
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState("");
  const [draft, setDraft] = useState("");
  if (!items.length) return null;
  const run = async (t: TaskCardItem, action: "approve" | "reject" | "request_changes", edited?: string) => {
    if (!onDecide) return;
    setBusy(t.id);
    try { await onDecide(t, action, edited); setEditing(""); } finally { setBusy(""); }
  };
  return <div className="ac-grid ac-task-grid">{items.map((t) => {
    const who = people.find((p) => p.id === t.assigneeId);
    const name = (who?.name || (kind === "ai" ? "AI" : "Team")).split("|")[0].trim();
    const client = clientLogo(t.clientId);
    const req = requestText(t);
    const reviewFlow = t.reviewStatus === "submitted";
    const at = t.approvalRequest?.requestedAt || t.reviewSubmittedAt;
    const photos = (t.attachments || []).filter((a) => /^image\//.test(a.type)).slice(0, 4);
    const otherFiles = (t.attachments || []).length - photos.length;
    const changes = (t.aiApprovals || []).filter((c) => c.status === "pending");
    const decide = Boolean(onDecide) && canDecide(t);
    const isEditing = editing === t.id;
    const src = (id: string) => `/api/tasks/files?taskId=${encodeURIComponent(t.id)}&id=${encodeURIComponent(id)}&preview=1`;
    return <article key={t.id} className={`ac-card ac-task ${isEditing ? "editing" : ""}`} role="button" tabIndex={0} onClick={() => { if (!isEditing) onOpen?.(t); }} onKeyDown={(e) => { if (e.key === "Enter" && !isEditing) onOpen?.(t); }}>
      <header>
        <span className={`ac-agent ${who?.isBot ? "bot" : ""}`} aria-hidden="true">{who?.avatar && /^(https:|data:image\/|\/)/.test(who.avatar) ? <img src={who.avatar} alt="" /> : initials(name)}</span>
        <b title={name}>{name}</b>
        {t.service && <span className="ac-ch">{t.service}</span>}
        <small>{agoAt(at)}</small>
        {client && (client.logo ? <img className="ac-logo" src={client.logo} alt={client.name} title={client.name} /> : <span className="ac-logo ac-logo-text" title={client.name} style={{ background: client.color || "#3a393d" }}>{initials(client.name)}</span>)}
      </header>
      <h3 className="ac-task-title">{t.title}</h3>
      <p className="ac-why"><span>Why</span>{short(reasonText(t), 160)}</p>
      {isEditing ? <div className="ac-edit-box" onClick={(e) => e.stopPropagation()}>
        <textarea rows={6} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Edit the request before approving" autoFocus />
        <small>Your edited version goes back to {who?.isBot ? "the AI" : name} when you approve.</small>
      </div> : req ? <p className="ac-request"><span>{kind === "ai" ? (reviewFlow ? "Result" : "Wants to") : reviewFlow ? "Their note" : "Request"}</span>{short(req.replace(/https?:\/\/\S+/g, "🔗 link"), 420)}</p> : null}
      {photos.length > 0 && <div className="ac-thumbs" onClick={(e) => e.stopPropagation()}>{photos.map((p) => <a key={p.id} href={src(p.id)} target="_blank" rel="noreferrer" title={p.name}><img src={src(p.id)} alt={p.name} loading="lazy" /></a>)}{otherFiles > 0 && <em>+{otherFiles} file{otherFiles > 1 ? "s" : ""}</em>}</div>}
      {photos.length === 0 && otherFiles > 0 && <p className="ac-files">📎 {otherFiles} file{otherFiles > 1 ? "s" : ""} attached</p>}
      {changes.length > 0 && <ul className="ac-changes">{changes.slice(0, 4).map((c, i) => <li key={c.id || i} title={c.rationale || ""}>{changeText(c)}</li>)}{changes.length > 4 && <li className="more">+{changes.length - 4} more changes</li>}</ul>}
      <footer onClick={(e) => e.stopPropagation()}>
        {decide && (isEditing ? <>
          <button type="button" className="ac-ok" disabled={busy === t.id || !draft.trim()} onClick={() => void run(t, "approve", draft)}>{busy === t.id ? "Saving…" : "Approve edits"}</button>
          <button type="button" className="ac-edit" onClick={() => setEditing("")}>Cancel</button>
        </> : <>
          <button type="button" className="ac-ok" disabled={busy === t.id} onClick={() => void run(t, "approve")}>{busy === t.id ? "…" : "Approve"}</button>
          {reviewFlow
            ? <button type="button" className="ac-edit" disabled={busy === t.id} onClick={() => void run(t, "request_changes")}>Changes</button>
            : <button type="button" className="ac-edit" disabled={busy === t.id} onClick={() => { setDraft(req); setEditing(t.id); }}>Edit</button>}
          {!reviewFlow && <button type="button" className="ac-no" disabled={busy === t.id} onClick={() => void run(t, "reject")}>Reject</button>}
        </>)}
        {!isEditing && onOpen && <button type="button" className="ac-open" onClick={() => onOpen(t)}>{decide ? "Open" : "Open task"}</button>}
      </footer>
    </article>;
  })}</div>;
}
