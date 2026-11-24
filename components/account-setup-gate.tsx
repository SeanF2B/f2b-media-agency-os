"use client";

import { lazy, Suspense, useCallback, useEffect, useState, type CSSProperties } from "react";
import { BrandIcon } from "./brand-icon";
import { ChannelIcon } from "./channel-icon";

const StaffConnectionIcons = lazy(() => import("./staff-messaging").then((m) => ({ default: m.StaffConnectionIcons })));
type TeamPerson = { id: string; name: string; role?: string; avatar?: string; isBot?: boolean; clientAccessIds?: string[] };
const WhatsAppSetup = lazy(() => import("./whatsapp-setup").then((m) => ({ default: m.WhatsAppSetup })));

type Item = { id: string; section: "operations" | "messaging" | "business" | "account"; name: string; detail: string; linked: boolean; required: boolean; available: boolean; href?: string; action?: "createFeed" | "whatsapp" | "connectLink" };
export type AccountSetup = { name: string; staffId: string; isOwner: boolean; agencyAdmin: boolean; accountAdmin?: boolean; accountId?: string; blocked: boolean; items: Item[] };

const ICONS: Record<string, string> = { calendar: "📅", social: "📣", "google-ads": "📈", "search-console": "🔎", ga4: "📊", "business-profile": "📍", "meta-ads": "📱", "google-drive": "🗂️", gmail: "🧾" };

/** Signed-in person's setup status. Re-checks when the tab comes back (after an OAuth round trip). */
export function useAccountSetup(enabled: boolean) {
  const [setup, setSetup] = useState<AccountSetup | null>(null);
  const load = useCallback(async () => {
    if (!enabled) { setSetup(null); return; }
    try {
      const res = await fetch("/api/account-setup", { cache: "no-store", credentials: "same-origin" });
      if (!res.ok) throw new Error();
      setSetup(await res.json() as AccountSetup);
    } catch { setSetup(null); } // a failed check never locks anyone out
  }, [enabled]);
  useEffect(() => {
    void load();
    const again = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [load]);
  return { setup, reload: load };
}

/** "Your setup" panel at the top of Launchpad. Everyone has it; staff come back here any time. */
export function AccountSetupPanel({ setup, reload, clients, compact = false, team = [], onOpenPerson }: { setup: AccountSetup; reload: () => void; clients: Array<{ id: string; name: string }>; team?: TeamPerson[]; onOpenPerson?: (id: string) => void; /** Admin Launchpad: only your own links; the tiles and Messaging table below cover the rest. */ compact?: boolean }) {
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [waOpen, setWaOpen] = useState(false);
  // Google refuses sign-in inside apps' built-in browsers (Instagram, Facebook, TikTok…): tell people to open Safari / Chrome.
  const [inAppBrowser, setInAppBrowser] = useState(false);
  useEffect(() => { setInAppBrowser(isInAppBrowser(navigator.userAgent)); }, []);
  const required = setup.items.filter((i) => i.required);
  const left = required.filter((i) => !i.linked).length;
  const pct = required.length ? Math.round(((required.length - left) / required.length) * 100) : 100;
  // Business Google accounts: open the business's own connect page (same one the agency sends clients).
  const openConnect = async (id: string) => {
    setBusy(id); setNote("");
    try { const r = await fetch(`/api/client-connect-link?clientId=${encodeURIComponent(setup.accountId || "")}`, { cache: "no-store" }); const j = await r.json() as { url?: string; error?: string }; if (!r.ok || !j.url) throw new Error(j.error || "Couldn’t open the connect page."); window.location.href = j.url; }
    catch (e) { setNote(e instanceof Error ? e.message : "Couldn’t open the connect page."); setBusy(""); }
  };
  const [icalOpen, setIcalOpen] = useState(false);
  const [icalUrl, setIcalUrl] = useState("");
  const saveIcal = async () => {
    setBusy("ical"); setNote("");
    try {
      const r = await fetch("/api/scheduling", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "saveIcal", staffId: setup.staffId, url: icalUrl.trim() }) });
      const j = await r.json() as { label?: string; error?: string };
      if (!r.ok) throw new Error(j.error || "That calendar link couldn’t be saved.");
      setNote(`${j.label || "Calendar"} linked ✓ — your appointments will show in Scheduling and on the Dashboard.`); setIcalOpen(false); setIcalUrl(""); reload();
    } catch (e) { setNote(e instanceof Error ? e.message : "That calendar link couldn’t be saved."); }
    finally { setBusy(""); }
  };
  const makeFeed = async () => {
    setBusy("calendar"); setNote("");
    try {
      const r = await fetch("/api/scheduling", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "createFeed", staffId: setup.staffId }) });
      const j = await r.json() as { feedUrl?: string; error?: string };
      if (!r.ok || !j.feedUrl) throw new Error(j.error || "Couldn’t create your calendar link.");
      if (/iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent)) window.location.href = j.feedUrl.replace(/^https?:/, "webcal:");
      else {
        // Phones often refuse clipboard writes after a network wait, so show the link when copying didn't work.
        const copied = await (navigator.clipboard?.writeText(j.feedUrl).then(() => true, () => false) ?? Promise.resolve(false));
        setNote(copied ? "Calendar link copied. In Outlook: Add calendar → Subscribe from web → paste." : `Your calendar link: ${j.feedUrl} — copy it, then in Outlook: Add calendar → Subscribe from web → paste.`);
      }
      reload();
    } catch (e) { setNote(e instanceof Error ? e.message : "Couldn’t create your calendar link."); }
    setBusy("");
  };
  const row = (item: Item) => <li key={item.id} className={item.linked ? "on" : !item.available ? "off" : ""}>
    <span className="asp-ico" aria-hidden="true">{item.section === "messaging" ? <ChannelIcon channel={item.id === "msg-whatsapp" ? "whatsapp" : item.id === "msg-instagram" ? "instagram" : "messenger"} size={18} /> : ICONS[item.id] || "🔗"}</span>
    <div className="asp-txt"><b>{item.name}{item.required && !item.linked && <em>Recommended</em>}</b><small>{item.detail}</small></div>
    <div className="asp-act">
      {item.linked ? <span className="asp-ok">✓ Linked</span> : <>
        {item.href && <a className="asp-btn" href={item.href}>{item.id === "calendar" ? "Google Calendar" : "Connect"}</a>}
        {item.action === "createFeed" && <button type="button" className="asp-ghost" disabled={busy === "calendar"} onClick={() => void makeFeed()}>{busy === "calendar" ? "…" : "Apple / Outlook"}</button>}
        {item.action === "whatsapp" && <button type="button" className="asp-btn" onClick={() => setWaOpen(true)}>Link or buy number</button>}
      </>}
    </div>
  </li>;
  const ops = setup.items.filter((i) => i.section === "operations");
  const biz = setup.items.filter((i) => i.section === "business" && !i.linked);
  const msg = setup.items.filter((i) => i.section === "messaging");
  const acct = setup.items.filter((i) => i.section === "account");
  if (compact) {
    const mine = ops.filter((i) => !i.linked && i.available);
    const bizLeft = setup.items.filter((i) => i.section === "business" && i.required && !i.linked).map((i) => i.name);
    if (!mine.length && !bizLeft.length) return null;
    return <section className="asp asp-compact" aria-label="Your setup">
      <style>{CSS}</style>
      <p className="asp-line"><b>Your setup · {left} left</b>{bizLeft.length > 0 && <span> Also connect below: {bizLeft.join(", ")}.</span>}</p>
      {mine.length > 0 && <ul>{mine.map(row)}</ul>}
      {note && <p className="asp-note" role="status">{note}</p>}
    </section>;
  }
  // Same look as the agency Launchpad: progress ring, then a grid of tool cards per section.
  const brandFor: Record<string, string> = { calendar: "google-calendar", social: "facebook", "msg-whatsapp": "whatsapp", "msg-instagram": "instagram", "msg-messenger": "messenger", gmail: "gmail" };
  const card = (item: Item, index: number) => <article className={`lp-card asp-card ${item.linked ? "status-ready" : ""} ${!item.available && !item.linked ? "asp-card-off" : ""}`} style={{ "--lp-delay": `${index * 55}ms` } as CSSProperties} key={item.id}>
    <div className="lp-icon" aria-hidden="true">{item.section === "messaging" ? <ChannelIcon channel={item.id === "msg-whatsapp" ? "whatsapp" : item.id === "msg-instagram" ? "instagram" : "messenger"} size={24} /> : <BrandIcon id={brandFor[item.id] || item.id} size={24} fallback={ICONS[item.id] || "🔗"} />}</div>
    <div className="lp-body"><h3>{item.name}</h3><p>{item.detail}</p>{item.required && !item.linked && <small className="lp-chip asp-rec">Recommended</small>}</div>
    <div className="lp-action asp-actions">{item.linked ? <><span className="lp-done" role="img" aria-label="Connected">✓ Connected</span>
      {/* Calendar stays open for more: a second calendar by iCal link (iPhone / iCloud, Outlook, booking apps). */}
      {item.action === "ical" && <button type="button" className="lp-button asp-ghost-btn" onClick={() => setIcalOpen((v) => !v)}>Change link</button>}
      {item.action === "ical" && icalOpen && <div className="asp-ical"><input value={icalUrl} onChange={(e) => setIcalUrl(e.target.value)} placeholder="Paste iCal link (webcal:// or .ics)" inputMode="url" autoComplete="off" /><button type="button" className="lp-button" disabled={!icalUrl.trim() || busy === "ical"} onClick={() => void saveIcal()}>{busy === "ical" ? "…" : "Link"}</button><small>iPhone: Calendar → Calendars → ⓘ next to the calendar → Public Calendar → Share Link. Outlook / Fresha / Booksy: copy their iCal or “subscribe” link.</small></div>}
    </> : !item.available ? <span className="asp-soon">Waiting on F2B</span> : <>
      {item.href && <a className="lp-button" href={item.href}>{item.id === "calendar" ? "Google Calendar" : "Connect"}</a>}
      {item.action === "ical" && <button type="button" className="lp-button" onClick={() => setIcalOpen((v) => !v)}>Paste iCal link</button>}
      {item.action === "createFeed" && <button type="button" className="lp-button asp-ghost-btn" disabled={busy === "calendar"} onClick={() => void makeFeed()}>{busy === "calendar" ? "…" : "Apple / Outlook"}</button>}
      {item.action === "ical" && icalOpen && <div className="asp-ical"><input value={icalUrl} onChange={(e) => setIcalUrl(e.target.value)} placeholder="Paste iCal link (webcal:// or .ics)" inputMode="url" autoComplete="off" /><button type="button" className="lp-button" disabled={!icalUrl.trim() || busy === "ical"} onClick={() => void saveIcal()}>{busy === "ical" ? "…" : "Link"}</button><small>iPhone: Calendar → Calendars → ⓘ next to the calendar → Public Calendar → Share Link. Outlook / Fresha / Booksy: copy their iCal or “subscribe” link.</small></div>}
      {item.action === "whatsapp" && <button type="button" className="lp-button" onClick={() => setWaOpen(true)}>Link or buy number</button>}
      {item.action === "connectLink" && <button type="button" className="lp-button" disabled={busy === item.id} onClick={() => void openConnect(item.id)}>{busy === item.id ? "…" : "Connect"}</button>}
    </>}</div>
  </article>;
  // Two kinds: each person's OWN connections (their calendars), and the BUSINESS's connections (shared by the team).
  const mineList = ops.filter((i) => i.id === "calendar" || i.id === "ical");
  const businessList = [...ops.filter((i) => i.id !== "calendar" && i.id !== "ical"), ...(setup.agencyAdmin ? biz : []), ...acct];
  const groups: Array<[string, string, Item[], boolean?]> = [
    ["Your connections", "Just for you: your calendars, so your appointments show in Scheduling and nobody double-books you.", mineList],
    ["Business connections", "Shared by the whole business: social media, Google accounts and payments.", businessList],
    ["Business messaging", "WhatsApp, Instagram and Facebook chats in one inbox.", msg, true],
  ];
  let n = 0;
  return <section className="asp asp-launchpad" aria-label="Your setup">
    <style>{CSS}</style>
    <header className="launchpad-heading"><div><p className="eyebrow">🚀 YOUR SETUP</p><h1>{left ? `Hi ${setup.name.split(" ")[0] || "there"}, let’s get you set up` : "You’re all set up"}</h1><p className="muted">{left ? "Link these when you’re ready so bookings and messages land in the right place. Everything else works in the meantime." : "Come back here any time to add or change a connection."}</p></div></header>
    <section className="lp-hero" aria-label="Setup progress">
      <div className="lp-ring" style={{ "--lp-percent": `${pct}%` } as CSSProperties}><span>{pct}%</span></div>
      <div><b>{required.length - left} of {required.length} recommended connections linked</b><p>{left ? `${left} left — the rest are optional.` : "You’re all set 🎉"}</p></div>
    </section>
    {inAppBrowser && left > 0 && <p className="asp-warn" role="alert"><b>Open this page in Safari or Chrome.</b> Google won’t let you sign in from inside another app’s browser. Tap ⋯ or the share icon, then “Open in browser”.</p>}
    {groups.filter(([, , list]) => list.length).map(([title, sub, list, optional]) => <div className="asp-group" key={title + sub}>
      <h2 className="asp-group-title">{title}{optional && <span className="asp-opt">Optional · add later</span>}</h2><p className="asp-group-sub">{sub}</p>
      <div className="lp-grid">{list.map((item) => card(item, n++))}</div>
    </div>)}
    {setup.accountAdmin && team.length > 0 && <div className="asp-group">
      <h2 className="asp-group-title">Team connections</h2><p className="asp-group-sub">Each person on your team: their calendars and the channels they reply on. Tap someone to set theirs up.</p>
      <div className="asp-team">{team.map((p) => <div key={p.id} className="asp-team-row">
        <button type="button" className="asp-team-who" onClick={() => onOpenPerson?.(p.id)}>{p.avatar && /^(data:image\/|https:\/\/)/.test(p.avatar) ? <img src={p.avatar} alt="" /> : <i>{p.name.charAt(0)}</i>}<span><b>{p.name.split("|")[0].trim()}</b><small>{p.role || ""}</small></span></button>
        <Suspense fallback={null}><StaffConnectionIcons member={p} onOpen={onOpenPerson ? () => onOpenPerson(p.id) : undefined} /></Suspense>
      </div>)}</div>
    </div>}
    {setup.agencyAdmin && !biz.length && <p className="asp-note">✓ All business connections are linked.</p>}
    {note && <p className="asp-note" role="status">{note}</p>}
    {waOpen && <Suspense fallback={null}><WhatsAppSetup clients={setup.accountId ? clients.filter((c) => c.id === setup.accountId) : clients} initialClientId={setup.accountId || ""} onClose={() => { setWaOpen(false); reload(); }} onLive={reload} /></Suspense>}
  </section>;
}

/** True for apps' built-in browsers where Google blocks sign-in ("disallowed_useragent"). */
export function isInAppBrowser(ua: string) {
  return /FBAN|FBAV|FB_IAB|Instagram|LinkedInApp|Snapchat|musical_ly|TikTok|Bytedance|Line\/|MicroMessenger|Pinterest|GSA\/|; wv\)/i.test(ua || "");
}

const CSS = `
.asp-team{display:grid;gap:8px}.asp-team-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:10px 12px;border-radius:14px;border:1px solid rgba(15,23,42,.08);background:rgba(255,255,255,.7)}.asp-team-who{display:flex;align-items:center;gap:10px;border:0;background:none;padding:0;font:inherit;color:inherit;cursor:pointer;text-align:left}.asp-team-who img,.asp-team-who i{width:34px;height:34px;border-radius:50%;object-fit:cover;display:grid;place-items:center;background:rgba(127,138,160,.18);font-style:normal;font-weight:800}.asp-team-who small{display:block;color:#64748b;font-size:12px}
.asp-ical{flex-basis:100%;display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}.asp-ical input{flex:1;min-width:0;font-size:16px;padding:8px 10px;border-radius:10px;border:1px solid rgba(15,23,42,.15)}.asp-ical small{flex-basis:100%;color:#64748b;font-size:12px;line-height:1.4}
.asp{border:1px solid rgba(127,127,127,.22);border-radius:18px;padding:20px;margin:0 0 18px;background:rgba(127,127,127,.04)}
.asp-head{display:flex;justify-content:space-between;gap:16px;align-items:flex-start}.asp-head h2{margin:2px 0 4px;font-size:20px}.asp-head .muted{margin:0;font-size:13.5px}
.asp-meter{text-align:right;flex:none}.asp-meter b{display:block;font-size:22px}.asp-meter span{font-size:12px;opacity:.7}
.asp-bar{margin:14px 0 4px;height:6px;border-radius:99px;background:rgba(127,127,127,.18);overflow:hidden}.asp-bar i{display:block;height:100%;background:var(--brand-primary,#287cac);border-radius:99px;transition:width .4s}
.asp-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:18px;margin-top:12px}
.asp h3{font-size:14.5px;margin:0;display:flex;align-items:center;gap:8px}.asp-cols p{margin:2px 0 8px;font-size:12.5px;opacity:.7}.asp-opt{font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:99px;background:rgba(127,127,127,.15)}
.asp ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.asp li{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:12px;border:1px solid rgba(127,127,127,.2);transition:transform .15s,border-color .15s}.asp li:hover{transform:translateY(-1px);border-color:var(--brand-secondary,var(--brand-primary,#287cac))}
.asp li.on{border-color:rgba(34,197,94,.5);background:rgba(34,197,94,.08)}.asp li.off{opacity:.55}
.asp-ico{width:32px;height:32px;border-radius:9px;background:rgba(127,127,127,.12);display:grid;place-items:center;font-size:16px;flex:none}
.asp-txt{flex:1;min-width:0}.asp-txt b{font-size:13.5px;display:flex;align-items:center;gap:6px;flex-wrap:wrap}.asp-txt em{font-style:normal;font-size:10px;font-weight:800;color:#b45309;border:1px solid rgba(217,119,6,.45);border-radius:99px;padding:1px 6px}.asp-txt small{display:block;margin-top:2px;font-size:12px;opacity:.72;line-height:1.4}
.asp-act{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.asp-btn{display:inline-flex;align-items:center;padding:7px 12px;border-radius:9px;border:0;background:var(--brand-primary,#287cac);color:#fff !important;font:inherit;font-size:12.5px;font-weight:700;text-decoration:none;cursor:pointer;white-space:nowrap;transition:transform .15s}.asp-btn:hover{transform:translateY(-1px)}
.asp-ghost{padding:6px 11px;border-radius:9px;border:1px solid rgba(127,127,127,.3);background:transparent;color:inherit;font:inherit;font-size:12.5px;font-weight:600;cursor:pointer;white-space:nowrap}
.asp-ok{font-size:12.5px;font-weight:800;color:#16a34a;white-space:nowrap}.asp-note{margin:12px 0 0;font-size:13px}
.asp-compact{padding:12px 14px}.asp-line{margin:0 0 8px;font-size:13px}.asp-line span{opacity:.75}
.asp-launchpad{border:0;padding:0;background:none;margin:0}
.asp-group{margin:0 0 22px}.asp-group-title{display:flex;align-items:center;gap:8px;margin:0;font-size:16px}.asp-group-sub{margin:2px 0 12px;font-size:12.5px;opacity:.7}
.asp-actions{display:flex;flex-wrap:wrap;gap:8px}.asp-ghost-btn{background:transparent !important;color:inherit !important;border:1px solid rgba(127,127,127,.35) !important;box-shadow:none !important}
.asp-rec{color:#b45309;background:rgba(217,119,6,.12)}.asp-card-off{opacity:.55}.asp-soon{font-size:12px;font-weight:700;opacity:.7}
.asp-warn{margin:0 0 16px;padding:12px 14px;border-radius:12px;border:1px solid rgba(217,119,6,.45);background:rgba(217,119,6,.1);font-size:13.5px;line-height:1.45}
.asp-launchpad .lp-grid{grid-template-columns:repeat(auto-fill,minmax(min(280px,100%),1fr))}
@media (max-width:600px){.asp-launchpad .lp-grid{grid-template-columns:1fr;gap:10px}.asp-launchpad .asp-actions{width:100%}.asp-launchpad .asp-actions>.lp-button{flex:1 1 auto;min-height:44px;justify-content:center;text-align:center}.asp-launchpad .launchpad-heading h1{font-size:24px;line-height:1.2}}
@media (max-width:600px){.asp{padding:14px}.asp-launchpad{padding:0}.asp li{flex-wrap:wrap}.asp-act{width:100%}.asp-act>*{flex:1;justify-content:center}}
`;
