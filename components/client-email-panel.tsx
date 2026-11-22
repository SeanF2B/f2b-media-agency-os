"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AtSign, Camera, Check, Globe, Loader2, Mail, Megaphone, Plus, RotateCcw, Search, X } from "lucide-react";
import { appConfirm } from "./app-dialog";

// Settings → Email & domains (sub-accounts). Two neat cards:
//  1. Professional inbox — info@theirbusiness.ie with their name and photo; replies in Conversations go out from it.
//  2. Marketing sending domain — campaigns and automations send from mail.theirbusiness.ie.
// Domains can be bought here or brought along. Everything is billed on the monthly invoice.

type Step = { key: string; label: string; status: string; message: string };
type Item = { id: string; kind: "inbox" | "marketing"; domain: string; address: string; displayName: string; buy: boolean; status: string; steps: Step[]; progress: number; hasPhoto: boolean; nameServers: string[]; price: { domainYear: number; monthly: number; currency: string } | null; lastError: string };
type Offer = { domain: string; available: boolean; price: number; renewal: number; currency: string; reason?: string };
type State = { items: Item[]; domains: string[]; inboxPrice?: { monthly: number; currency: string } | null; ready: { inbox: boolean; marketing: boolean; buy: boolean }; missing?: string[] };

const money = (n: number, c: string) => new Intl.NumberFormat("en-IE", { style: "currency", currency: c || "EUR" }).format(n);

function Popup({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  return createPortal(<div className="cem-scrim" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <section className="cem-pop" role="dialog" aria-modal="true" aria-label={title}>
      <header><h3>{title}</h3><button type="button" className="cem-x" aria-label="Close" onClick={onClose}><X size={18} /></button></header>
      {children}
    </section>
  </div>, document.body);
}

function Progress({ item }: { item: Item }) {
  const current = item.steps.find((s) => s.status !== "done");
  const stopped = item.status === "failed" || item.status === "stuck";
  return <div className="cem-progress">
    <div className="cem-bar"><i style={{ width: `${Math.max(6, item.progress)}%` }} className={stopped ? "bad" : ""} /></div>
    <small>{stopped ? <b>Paused: </b> : null}{current ? `${current.label}${current.message ? ` · ${current.message}` : "…"}` : "Finishing up…"}</small>
    {item.nameServers.length > 0 && !item.buy && current?.key === "zone" && <div className="cem-ns"><small>Nameservers to set where you bought the domain:</small>{item.nameServers.map((n) => <code key={n}>{n}</code>)}</div>}
  </div>;
}

export function ClientEmailPanel({ clientId, clientName }: { clientId: string; clientName: string }) {
  const [state, setState] = useState<State | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [wizard, setWizard] = useState<null | "inbox" | "marketing">(null);
  const [editing, setEditing] = useState<Item | null>(null);

  const load = useCallback(async () => {
    try { const r = await fetch(`/api/client-email?clientId=${encodeURIComponent(clientId)}`, { cache: "no-store" }); const j: any = await r.json(); if (!r.ok) throw new Error(j.error || "Couldn’t load."); setState(j); setErr(""); }
    catch (e) { setErr(e instanceof Error ? e.message : "Couldn’t load."); }
  }, [clientId]);
  useEffect(() => { void load(); }, [load]);
  // While something is setting up, check again every 20 seconds (in place, no reload).
  const busy = Boolean(state?.items.some((i) => i.status === "setup"));
  useEffect(() => { if (!busy) return; const t = window.setInterval(() => void load(), 20_000); return () => window.clearInterval(t); }, [busy, load]);

  const post = async (body: Record<string, unknown>) => {
    setMsg("");
    const r = await fetch("/api/client-email", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientId, ...body }) });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Something went wrong.");
    if (j.items && state) setState({ ...state, items: j.items });
    return j;
  };

  if (err) return <section className="panel cem"><style>{CSS}</style><p className="cem-muted">{err}</p></section>;
  if (!state) return <section className="panel cem"><style>{CSS}</style><p className="cem-muted"><Loader2 size={15} className="cem-spin" /> Loading…</p></section>;
  const inboxes = state.items.filter((i) => i.kind === "inbox");
  const marketing = state.items.find((i) => i.kind === "marketing");

  return <div className="cem-wrap">
    <style>{CSS}</style>
    {state.missing && state.missing.length > 0 && <p className="cem-agency"><b>Agency only:</b> to switch everything on, connect {state.missing.join(", ")}.</p>}

    <section className="panel cem" aria-labelledby="cem-inbox">
      <div className="cem-head">
        <span className="cem-ico"><Mail size={20} /></span>
        <div><h2 id="cem-inbox">Professional inbox</h2><p>An email address on your own domain with your name and photo. Customers reply straight into Conversations.</p></div>
        {state.ready.inbox && <button type="button" className="primary-button cem-add" onClick={() => setWizard("inbox")}><Plus size={16} /> Add inbox</button>}
      </div>
      {!state.ready.inbox && <p className="cem-muted">Coming soon to your account.</p>}
      <ul className="cem-list">{inboxes.map((i) => <li key={i.id} className="cem-row">
        <span className="cem-avatar">{i.hasPhoto ? <img src={`/api/client-email?view=photo&clientId=${encodeURIComponent(clientId)}&id=${i.id}`} alt="" /> : <b>{(i.displayName || i.address).charAt(0).toUpperCase()}</b>}</span>
        <span className="cem-text"><b>{i.displayName || i.address}</b><small>{i.address}</small>{i.status !== "active" && <Progress item={i} />}</span>
        <span className="cem-actions">
          {i.status === "active" ? <><span className="cem-pill on"><Check size={12} /> Live</span><button type="button" className="secondary-button" onClick={() => setEditing(i)}>Edit</button></>
            : i.status === "setup" ? <span className="cem-pill"><Loader2 size={12} className="cem-spin" /> Setting up</span>
            : <button type="button" className="secondary-button" onClick={() => void post({ action: "retry", id: i.id }).catch((e) => setMsg(e.message))}><RotateCcw size={14} /> Try again</button>}
          {i.status !== "active" && <button type="button" className="cem-link" onClick={async () => { if (await appConfirm(`Cancel setting up ${i.address}?`)) void post({ action: "cancel", id: i.id }).catch((e) => setMsg(e.message)); }}>Cancel</button>}
        </span>
      </li>)}</ul>
      {state.ready.inbox && !inboxes.length && <p className="cem-muted">No inbox yet.</p>}
    </section>

    <section className="panel cem" aria-labelledby="cem-mkt">
      <div className="cem-head">
        <span className="cem-ico"><Megaphone size={20} /></span>
        <div><h2 id="cem-mkt">Marketing sending domain</h2><p>Email campaigns and automations go out from your own brand. It uses a sub-address like mail.yourbusiness.ie so your main inbox stays safe.</p></div>
        {state.ready.marketing && !marketing && <button type="button" className="primary-button cem-add" onClick={() => setWizard("marketing")}><Plus size={16} /> Set up</button>}
      </div>
      {!state.ready.marketing && <p className="cem-muted">Coming soon to your account.</p>}
      {marketing && <div className="cem-row">
        <span className="cem-avatar"><Globe size={18} /></span>
        <span className="cem-text"><b>{marketing.displayName ? `${marketing.displayName} · ` : ""}{marketing.address}</b><small>{marketing.status === "active" ? "Campaigns and automations send from this address." : marketing.domain}</small>{marketing.status !== "active" && <Progress item={marketing} />}</span>
        <span className="cem-actions">
          {marketing.status === "active" ? <span className="cem-pill on"><Check size={12} /> Verified</span>
            : marketing.status === "setup" ? <span className="cem-pill"><Loader2 size={12} className="cem-spin" /> Setting up</span>
            : <button type="button" className="secondary-button" onClick={() => void post({ action: "retry", id: marketing.id }).catch((e) => setMsg(e.message))}><RotateCcw size={14} /> Try again</button>}
          <button type="button" className="cem-link" onClick={async () => { if (await appConfirm(marketing.status === "active" ? "Stop sending from this domain? Campaigns go back to the standard address." : "Cancel this setup?")) void post({ action: "cancel", id: marketing.id }).catch((e) => setMsg(e.message)); }}>{marketing.status === "active" ? "Remove" : "Cancel"}</button>
        </span>
      </div>}
    </section>

    {msg && <p className="cem-muted cem-msg">{msg}</p>}
    {wizard && <Wizard kind={wizard} clientId={clientId} clientName={clientName} state={state} onClose={() => setWizard(null)} onDone={(items) => { setState({ ...state, items }); setWizard(null); }} />}
    {editing && <EditInbox item={editing} clientId={clientId} onClose={() => setEditing(null)} onSaved={(items) => { setState({ ...state, items }); setEditing(null); }} />}
  </div>;
}

/** One question at a time: domain → address & name → price check. */
function Wizard({ kind, clientId, clientName, state, onClose, onDone }: { kind: "inbox" | "marketing"; clientId: string; clientName: string; state: State; onClose: () => void; onDone: (items: Item[]) => void }) {
  const [step, setStep] = useState<"domain" | "details" | "confirm">("domain");
  const [mode, setMode] = useState<"own" | "buy">(state.domains.length ? "own" : state.ready.buy ? "buy" : "own");
  const [domain, setDomain] = useState(state.domains[0] || "");
  const [query, setQuery] = useState("");
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [picked, setPicked] = useState<Offer | null>(null);
  const [local, setLocal] = useState(kind === "inbox" ? "info" : "hello");
  const [name, setName] = useState(kind === "marketing" ? clientName : "");
  const [sub, setSub] = useState("mail");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const firstSearch = useRef(false);

  const search = useCallback(async (q: string) => {
    setBusy(true); setError("");
    try { const r = await fetch(`/api/client-email?view=search&clientId=${encodeURIComponent(clientId)}&q=${encodeURIComponent(q)}`, { cache: "no-store" }); const j: any = await r.json(); if (!r.ok) throw new Error(j.error || "Search failed."); setOffers(j.offers); }
    catch (e) { setError(e instanceof Error ? e.message : "Search failed."); }
    finally { setBusy(false); }
  }, [clientId]);
  useEffect(() => { if (mode === "buy" && !firstSearch.current) { firstSearch.current = true; void search(""); } }, [mode, search]);

  const chosen = mode === "buy" ? picked?.domain || "" : domain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
  const fullAddress = kind === "inbox" ? `${local || "info"}@${chosen}` : `${local || "hello"}@${sub || "mail"}.${chosen}`;
  const existingPrice = state.inboxPrice || state.items.find((i) => i.kind === "inbox" && i.price)?.price;

  const submit = async () => {
    setBusy(true); setError("");
    try {
      const r = await fetch("/api/client-email", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientId, action: "start", kind, domain: chosen, buy: mode === "buy", local, name, subdomain: sub, confirm: true }) });
      const j: any = await r.json(); if (!r.ok) throw new Error(j.error || "Couldn’t start.");
      onDone(j.items);
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn’t start."); setBusy(false); }
  };

  return <Popup title={kind === "inbox" ? "New professional inbox" : "Marketing sending domain"} onClose={onClose}>
    <div className="cem-steps" aria-hidden="true">{["domain", "details", "confirm"].map((s, i) => <i key={s} className={["domain", "details", "confirm"].indexOf(step) >= i ? "on" : ""} />)}</div>

    {step === "domain" && <div className="cem-body">
      <p className="cem-q">Which domain should it use?</p>
      <div className="cem-seg">
        <button type="button" className={mode === "own" ? "on" : ""} onClick={() => setMode("own")}>I have a domain</button>
        {state.ready.buy && <button type="button" className={mode === "buy" ? "on" : ""} onClick={() => setMode("buy")}>Buy a new one</button>}
      </div>
      {mode === "own" ? <>
        {state.domains.length > 0 && <div className="cem-chips">{state.domains.map((d) => <button type="button" key={d} className={domain === d ? "on" : ""} onClick={() => setDomain(d)}>{d}</button>)}</div>}
        <label className="cem-field"><span>Domain</span><input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="yourbusiness.ie" autoCapitalize="none" inputMode="url" /></label>
        <small className="cem-muted">If it isn’t with F2B yet, we’ll show you two nameservers to set where you bought it. That’s the only step on your side.</small>
      </> : <>
        <form className="cem-search" onSubmit={(e) => { e.preventDefault(); void search(query); }}><Search size={16} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search a name, e.g. murphyplumbing" autoCapitalize="none" /><button type="submit" className="secondary-button" disabled={busy}>Search</button></form>
        {busy && !offers && <p className="cem-muted"><Loader2 size={14} className="cem-spin" /> Finding domains…</p>}
        {offers && <ul className="cem-offers">{offers.map((o) => <li key={o.domain}><button type="button" disabled={!o.available} className={picked?.domain === o.domain ? "on" : ""} onClick={() => setPicked(o)}><b>{o.domain}</b><span>{o.available ? `${money(o.price, o.currency)} / year` : "Taken"}</span></button></li>)}{!offers.length && <li className="cem-muted">Nothing found. Try another name.</li>}</ul>}
      </>}
      <div className="cem-foot"><button type="button" className="primary-button" disabled={!chosen || !/\./.test(chosen)} onClick={() => setStep("details")}>Next</button></div>
    </div>}

    {step === "details" && <div className="cem-body">
      <p className="cem-q">{kind === "inbox" ? "What should the address and name be?" : "Who should campaigns come from?"}</p>
      {kind === "marketing" && <label className="cem-field"><span>Sending sub-address</span><span className="cem-affix"><input value={sub} onChange={(e) => setSub(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} /><em>.{chosen}</em></span></label>}
      <label className="cem-field"><span>Email address</span><span className="cem-affix"><input value={local} onChange={(e) => setLocal(e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ""))} autoCapitalize="none" /><em><AtSign size={13} />{kind === "inbox" ? chosen : `${sub || "mail"}.${chosen}`}</em></span></label>
      <label className="cem-field"><span>{kind === "inbox" ? "Your name (what people see)" : "Sender name"}</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === "inbox" ? "Aoife Murphy" : clientName} /></label>
      {kind === "inbox" && <small className="cem-muted">You can add your photo once the inbox is live.</small>}
      <div className="cem-foot"><button type="button" className="cem-link" onClick={() => setStep("domain")}>Back</button><button type="button" className="primary-button" disabled={!local || (kind === "inbox" && !name.trim())} onClick={() => setStep("confirm")}>Next</button></div>
    </div>}

    {step === "confirm" && <div className="cem-body">
      <p className="cem-q">All good?</p>
      <div className="cem-summary">
        <div><small>Address</small><b>{name ? `${name} <${fullAddress}>` : fullAddress}</b></div>
        {mode === "buy" && picked && <div><small>New domain</small><b>{picked.domain} · {money(picked.price, picked.currency)} for the first year</b><small>Renews at {money(picked.renewal, picked.currency)} a year</small></div>}
        {kind === "inbox" && <div><small>Inbox</small><b>{existingPrice ? `${money(existingPrice.monthly, existingPrice.currency)} a month` : "Monthly fee"}</b><small>Exact amount shows on your invoice</small></div>}
        {kind === "marketing" && <div><small>Sending</small><b>No setup fee</b><small>Emails are billed per send, as now</small></div>}
      </div>
      <small className="cem-muted">Charges go on your monthly invoice (or come off your credit). We set everything up for you: no codes or settings needed.</small>
      {error && <p className="cem-error">{error}</p>}
      <div className="cem-foot"><button type="button" className="cem-link" onClick={() => setStep("details")} disabled={busy}>Back</button><button type="button" className="primary-button" disabled={busy} onClick={() => void submit()}>{busy ? <Loader2 size={15} className="cem-spin" /> : null}{mode === "buy" ? "Buy and set up" : "Set it up"}</button></div>
    </div>}
    {error && step !== "confirm" && <p className="cem-error">{error}</p>}
  </Popup>;
}

function EditInbox({ item, clientId, onClose, onSaved }: { item: Item; clientId: string; onClose: () => void; onSaved: (items: Item[]) => void }) {
  const [name, setName] = useState(item.displayName);
  const [preview, setPreview] = useState(item.hasPhoto ? `/api/client-email?view=photo&clientId=${encodeURIComponent(clientId)}&id=${item.id}&v=${Date.now()}` : "");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const save = async () => {
    setBusy(true); setError("");
    try {
      let items: Item[] | null = null;
      if (name.trim() !== item.displayName) { const r = await fetch("/api/client-email", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientId, action: "rename", id: item.id, name }) }); const j: any = await r.json(); if (!r.ok) throw new Error(j.error || "Couldn’t save the name."); items = j.items; }
      if (file) { const f = new FormData(); f.set("clientId", clientId); f.set("id", item.id); f.set("photo", file); const r = await fetch("/api/client-email", { method: "POST", body: f }); const j: any = await r.json(); if (!r.ok) throw new Error(j.error || "Couldn’t save the photo."); items = j.items; }
      if (items) onSaved(items); else onClose();
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn’t save."); setBusy(false); }
  };
  return <Popup title={item.address} onClose={onClose}>
    <div className="cem-body">
      <button type="button" className="cem-photo" onClick={() => input.current?.click()} aria-label="Change photo">{preview ? <img src={preview} alt="" /> : <b>{(name || item.address).charAt(0).toUpperCase()}</b>}<span><Camera size={14} /></span></button>
      <input ref={input} type="file" accept="image/jpeg,image/png" hidden onChange={(e) => { const f = e.target.files?.[0]; if (!f) return; if (f.size > 4_000_000) { setError("That photo is too big (4 MB max)."); return; } setFile(f); setPreview(URL.createObjectURL(f)); }} />
      <label className="cem-field"><span>Name people see</span><input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <small className="cem-muted">Shows in Outlook, Gmail and anywhere your emails land. Photos can take a few hours to appear for others.</small>
      {error && <p className="cem-error">{error}</p>}
      <div className="cem-foot"><button type="button" className="cem-link" onClick={onClose}>Cancel</button><button type="button" className="primary-button" disabled={busy || !name.trim()} onClick={() => void save()}>{busy ? <Loader2 size={15} className="cem-spin" /> : null}Save</button></div>
    </div>
  </Popup>;
}

const CSS = `
.cem-wrap{display:flex;flex-direction:column;gap:14px}
.cem{display:flex;flex-direction:column;gap:12px;padding:20px 22px !important;margin:0}
@media (max-width:700px){.cem{padding:16px !important}}
.cem-head{display:flex;gap:12px;align-items:flex-start}
.cem-head>div{flex:1;min-width:0}.cem-head h2{margin:0;font-size:17px}.cem-head p{margin:3px 0 0;font-size:13px;opacity:.72;max-width:640px}
.cem-ico{flex:none;width:38px;height:38px;border-radius:12px;display:grid;place-items:center;background:var(--brand-primary,#1677c8);color:var(--brand-primary-fg,#fff)}
.cem-add{flex:none;display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
@media (max-width:560px){.cem-head{flex-wrap:wrap}.cem-add{width:100%;justify-content:center}}
.cem-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.cem-row{display:flex;gap:12px;align-items:center;padding:10px 12px;border:1px solid rgba(127,127,127,.2);border-radius:14px;transition:transform .15s,box-shadow .15s,border-color .15s}
.cem-row:hover{transform:translateY(-1px);border-color:var(--brand-secondary,#1677c8);box-shadow:0 4px 14px rgba(0,0,0,.08)}
@media (max-width:560px){.cem-row{flex-wrap:wrap}.cem-actions{width:100%;justify-content:flex-end}}
.cem-avatar{flex:none;width:40px;height:40px;border-radius:50%;overflow:hidden;display:grid;place-items:center;background:rgba(127,127,127,.15);font-size:16px}
.cem-avatar img{width:100%;height:100%;object-fit:cover}
.cem-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}.cem-text b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.cem-text small{opacity:.7;overflow-wrap:anywhere}
.cem-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.cem-pill{display:inline-flex;align-items:center;gap:4px;font-size:12px;font-weight:800;padding:4px 10px;border-radius:999px;background:rgba(127,127,127,.15);white-space:nowrap}
.cem-pill.on{background:#16a34a;color:#fff}
.cem-link{background:none;border:0;padding:4px 6px;font:inherit;font-size:13px;font-weight:700;color:inherit;opacity:.7;cursor:pointer}.cem-link:hover{opacity:1;color:var(--brand-secondary,inherit)}
.cem-muted{margin:0;font-size:13px;opacity:.7;display:flex;align-items:center;gap:6px}
.cem-msg{color:#b91c1c;opacity:1}
.cem-agency{margin:0;padding:10px 14px;border-radius:12px;background:#fef3c7;color:#78350f;font-size:13px}
.cem-progress{display:flex;flex-direction:column;gap:5px;margin-top:6px}
.cem-bar{height:6px;border-radius:999px;background:rgba(127,127,127,.18);overflow:hidden}.cem-bar i{display:block;height:100%;background:var(--brand-primary,#1677c8);border-radius:inherit;transition:width .6s}.cem-bar i.bad{background:#d97706}
.cem-progress small{opacity:.8;font-size:12px}
.cem-ns{display:flex;flex-wrap:wrap;gap:6px;align-items:center}.cem-ns code{font-size:12px;padding:2px 8px;border-radius:8px;background:rgba(127,127,127,.15);user-select:all}
.cem-spin{animation:cem-spin 1s linear infinite}@keyframes cem-spin{to{transform:rotate(360deg)}}
.cem-scrim{position:fixed;inset:0;z-index:2000;background:rgba(10,14,20,.45);display:grid;place-items:center;padding:16px}
.cem-pop{width:min(520px,100%);max-height:calc(100dvh - 32px);overflow:auto;background:#fff;color:#14181c;border-radius:20px;box-shadow:0 24px 60px rgba(0,0,0,.3)}
.cem-pop header{display:flex;justify-content:space-between;align-items:center;padding:16px 18px 4px}.cem-pop h3{margin:0;font-size:17px;overflow-wrap:anywhere}
.cem-x{background:none;border:0;cursor:pointer;color:#14181c;padding:6px;border-radius:10px}.cem-x:hover{background:rgba(0,0,0,.06)}
.cem-steps{display:flex;gap:6px;padding:6px 18px 0}.cem-steps i{flex:1;height:4px;border-radius:999px;background:#e5e7eb}.cem-steps i.on{background:var(--brand-primary,#1677c8)}
.cem-body{display:flex;flex-direction:column;gap:12px;padding:14px 18px 18px}
.cem-pop .cem-muted{color:#4b5563;opacity:1}
.cem-q{margin:0;font-size:16px;font-weight:800}
.cem-seg{display:flex;gap:6px;background:#f1f3f5;padding:4px;border-radius:12px}.cem-seg button{flex:1;border:0;background:transparent;padding:8px;border-radius:9px;font:inherit;font-weight:700;color:#14181c;cursor:pointer}.cem-seg button.on{background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.12)}
.cem-chips{display:flex;flex-wrap:wrap;gap:6px}.cem-chips button{border:1px solid #d1d5db;background:#fff;color:#14181c;border-radius:999px;padding:5px 12px;font:inherit;font-size:13px;font-weight:700;cursor:pointer}.cem-chips button.on{background:var(--brand-primary,#1677c8);border-color:transparent;color:var(--brand-primary-fg,#fff)}
.cem-field{display:flex;flex-direction:column;gap:5px;font-size:13px;font-weight:700;color:#14181c}
.cem-field input,.cem-search input,.cem-affix input{font:inherit;font-size:16px;font-weight:500;padding:10px 12px;border:1px solid #d1d5db;border-radius:12px;background:#fff;color:#14181c;min-width:0;transition:border-color .15s,box-shadow .15s,transform .15s}
.cem-field input:hover,.cem-field input:focus,.cem-affix input:focus,.cem-search input:focus{border-color:var(--brand-secondary,#1677c8);box-shadow:0 0 0 3px rgba(22,119,200,.12);outline:none}
.cem-affix{display:flex;align-items:center;gap:0}.cem-affix input{flex:1;border-radius:12px 0 0 12px}.cem-affix em{font-style:normal;display:inline-flex;align-items:center;gap:2px;padding:10px 12px;border:1px solid #d1d5db;border-left:0;border-radius:0 12px 12px 0;background:#f8f9fa;color:#374151;font-size:14px;font-weight:600;max-width:60%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cem-search{display:flex;align-items:center;gap:8px;color:#4b5563}.cem-search input{flex:1}
.cem-offers{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px;max-height:280px;overflow:auto}
.cem-offers button{width:100%;display:flex;justify-content:space-between;gap:10px;align-items:center;padding:10px 12px;border:1px solid #e5e7eb;border-radius:12px;background:#fff;color:#14181c;font:inherit;cursor:pointer;text-align:left;transition:transform .15s,border-color .15s}
.cem-offers button:hover:not(:disabled){transform:translateY(-1px);border-color:var(--brand-secondary,#1677c8)}
.cem-offers button.on{border-color:var(--brand-primary,#1677c8);box-shadow:0 0 0 2px var(--brand-primary,#1677c8) inset}
.cem-offers button:disabled{opacity:.45;cursor:not-allowed}.cem-offers b{overflow-wrap:anywhere}.cem-offers span{font-size:13px;font-weight:700;white-space:nowrap}
.cem-summary{display:flex;flex-direction:column;gap:10px;padding:12px 14px;border-radius:14px;background:#f8f9fa}
.cem-summary div{display:flex;flex-direction:column;gap:2px}.cem-summary small{color:#4b5563;font-size:12px}.cem-summary b{overflow-wrap:anywhere}
.cem-foot{display:flex;justify-content:flex-end;gap:10px;align-items:center;margin-top:4px}
.cem-foot .primary-button{display:inline-flex;align-items:center;gap:6px}
.cem-error{margin:0;padding:8px 12px;border-radius:10px;background:#fee2e2;color:#991b1b;font-size:13px}
.cem-photo{position:relative;align-self:center;width:84px;height:84px;border-radius:50%;border:0;padding:0;background:#e5e7eb;color:#14181c;font-size:30px;cursor:pointer;overflow:visible}
.cem-photo img{width:100%;height:100%;border-radius:50%;object-fit:cover}.cem-photo span{position:absolute;right:0;bottom:0;width:28px;height:28px;border-radius:50%;display:grid;place-items:center;background:var(--brand-primary,#1677c8);color:var(--brand-primary-fg,#fff);box-shadow:0 2px 6px rgba(0,0,0,.25)}
`;
