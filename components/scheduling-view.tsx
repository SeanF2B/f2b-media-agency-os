"use client";
import { BooksDock } from "./books-dock";
import { isTradeBusiness } from "@/lib/trade-wording";

import { useSampleData } from "@/hooks/use-sample-data";
import { appAlert, appConfirm, appPrompt } from "./app-dialog";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ImagePlus, Sparkles, CalendarDays, ChevronLeft, ChevronRight, Clock, Copy, Link2, MapPin, Plus, RefreshCw, Settings2, Trash2, UserRound, Users, Video, Phone, Building2, LayoutDashboard, ClipboardList, CalendarRange, CalendarClock, History, CircleX, ChevronDown, ChevronUp, Share2, Code2, MousePointerClick, Layers, Tag } from "lucide-react";
import { useAppointmentUpdates } from "@/components/appointment-updates";
import { pendingView, readViewCache, writeViewCache } from "@/lib/view-cache";
import { schedulingCacheKey, schedulingUrl } from "@/lib/view-prefetch";
import "./scheduling.css";
import { ReportGeneratingAnimation, currencySymbolFor } from "./report-generating-animation";
import { computePayslip, maskPps, normalisePps, validPps, DEFAULT_PERSON, EMPTY_YTD, type PayrollEmployer, type PayrollPerson } from "@/lib/scheduling/payroll";
import type { PayLine, PayslipRecord } from "@/lib/scheduling/payroll-store";
import { uploadToMedia } from "@/lib/upload-media";
import { StaffConnectionIcons } from "./staff-messaging";
import { buildPayslipPdf, bytesToBase64, type PdfLogo } from "@/lib/scheduling/payslip-pdf";

type DayKey = "sun" | "mon" | "tue" | "wed" | "thu" | "fri" | "sat";
type Window = [string, string];
type Question = { id: string; label: string; required?: boolean; type?: "text" | "textarea" | "select"; options?: string[] };
type Calendar = { id: string; clientId: string; name: string; slug: string; kind: "service" | "consultation"; description: string; durationMin: number; bufferBefore: number; bufferAfter: number; slotInterval: number; minNoticeMin: number; maxDaysAhead: number; dailyLimit: number; locationType: "onsite" | "phone" | "video" | "office"; locationDetail: string; price: number; deposit?: number; currency: string; color: string; assignMode: "customer_pick" | "round_robin" | "collective"; staffIds: string[]; questions: Question[]; stageId: string; confirmationMessage: string; redirectUrl: string; active: boolean; timezone: string; image?: string };
type BookingGroup = { id: string; clientId: string; slug: string; name: string; intro: string; calendarIds: string[]; images: Record<string, string>; active: boolean };
type StaffReview = { id: string; author: string; rating: number; text: string; source: string; date: string };
type StaffProfile = { showReviews: boolean; showPhotos: boolean; title: string; bio: string; reviews: StaffReview[]; photos: Array<{ url: string; caption: string }>; payType?: "none" | "hourly" | "commission" | "salary"; payRate?: number; color?: string };
type Staff = { id: string; name: string; email?: string; role?: string; avatar?: string; ical?: { label: string; error: string } | null; profile?: StaffProfile | null; timezone?: string; weekly?: Partial<Record<DayKey, Window[]>>; blocked?: string[]; dailyLimit: number; google: string; feedUrl: string; canEdit: boolean };
type Booking = { id: string; clientId: string; calendarId: string; start: string; end: string; status: "booked" | "cancelled" | "completed" | "no_show"; staffIds: string[]; contactId: string | null; name: string; email: string; phone: string; answers: Array<{ label: string; value: string }>; notes: string; source: string; channel: string; meetLink: string; createdBy: string; createdAt: string };
type GoogleEv = { id: string; staffId: string; summary: string; start: string; end: string; allDay: boolean; location: string; link: string };
type Data = { googleEvents?: GoogleEv[]; googleErrors?: Record<string, string>; googleReconnect?: Array<{ staffId: string; name: string; canFix: boolean }>; calendars: Calendar[]; groups?: BookingGroup[]; bookings: Booking[]; staff: Staff[]; clients: Array<{ id: string; name: string; logo: string }>; scope: string | null; canManage: boolean; isAdmin: boolean; ownTeamIds?: string[]; meId: string; googleAvailable: boolean; emailReady: boolean; publicBase: string };
type Slot = { start: string; end: string; staffIds: string[] };

const DAY_LIST: Array<[DayKey, string]> = [["mon", "Monday"], ["tue", "Tuesday"], ["wed", "Wednesday"], ["thu", "Thursday"], ["fri", "Friday"], ["sat", "Saturday"], ["sun", "Sunday"]];
const SHOW_LEGACY_DASH = false as boolean; // old Scheduling dashboard (replaced by the shared appointments panel)
const HOURS_FROM = 7, HOURS_TO = 21, PX_DEFAULT = 0.9;
const STATUS_LABEL: Record<Booking["status"], string> = { booked: "Booked", cancelled: "Cancelled", completed: "Completed", no_show: "No-show" };
// Studio-style businesses (tattoo, piercing) always work from their own studio, so a per-appointment location isn't asked.
const isStudioBusiness = (data: Data, cal?: Calendar) => { const client = data.clients.find((c) => c.id === (cal?.clientId || data.scope || "")); return /tattoo|\bink\b|piercing/i.test(`${client?.name || ""} ${cal?.name || ""}`); };
const MODE_LABEL: Record<Calendar["assignMode"], string> = { customer_pick: "Customer picks the person", round_robin: "Auto-assign (round robin)", collective: "Everyone together" };

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const mondayOf = (d: Date) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); const wd = (x.getDay() + 6) % 7; return addDays(x, -wd); };
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IE", { hour: "2-digit", minute: "2-digit" });
const longDate = (iso: string) => new Date(iso).toLocaleString("en-IE", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const initials = (name: string) => name.split(/\s+/).map((p) => p[0] || "").join("").slice(0, 2).toUpperCase();
const errText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

function scopeQs(scope: string) { return `clientId=${encodeURIComponent(scope || "agency")}`; }
async function api<T>(scope: string, body?: unknown, qs = ""): Promise<T> {
  const res = await fetch(`/api/scheduling?${scopeQs(scope)}${qs}`, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const json = await res.json().catch(() => ({})) as T & { error?: string };
  if (!res.ok) throw new Error(json.error || "Something went wrong.");
  return json;
}

// A reference photo attached to the booking (e.g. the tattoo design), shown on the calendar.
function bookingPhoto(b: Booking): string {
  const v = b.answers.find((a) => /^Photo/i.test(a.label) && /^(https:\/\/|\/media\/|\/api\/marketing-public\/media)/.test(a.value))?.value || "";
  return v;
}

function Avatar({ person, size = 28 }: { person?: { name: string; avatar?: string }; size?: number }) {
  const ok = person?.avatar && /^(https:|data:image\/)/.test(person.avatar);
  return <span className="sch-avatar" style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }} title={person?.name}>{ok ? <img src={person!.avatar} alt="" /> : initials(person?.name || "?")}</span>;
}

function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  return <div className="iv-modal" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className={`iv-dialog sch-dialog${wide ? " wide" : ""}`}><header><h2>{title}</h2><button type="button" className="iv-x" aria-label="Close" onClick={onClose}>✕</button></header>{children}{footer && <footer>{footer}</footer>}</div>
  </div>;
}

export function SchedulingView({ scopeClientId, onAddStaff, onEditStaff, contentTab, initialTab }: { scopeClientId: string; onAddStaff?: () => void; onEditStaff?: (staffId: string) => boolean | void; /** Content scheduling (social calendar) shown as a Scheduling tab. */ contentTab?: ReactNode; initialTab?: string }) {
  // Stretch the day so 07:00–21:00 fills the window (calendar always in full view).
  const weekRef = useRef<HTMLDivElement>(null);
  const [PX_PER_MIN, setPpm] = useState(PX_DEFAULT);
  // Show the last calendar for this account instantly, then refresh in the background.
  const [realData, setData] = useState<Data | null>(() => readViewCache<Data>(schedulingCacheKey(scopeClientId, mondayOf(new Date())) ) || null);
  const [sample] = useSampleData();
  // Same "Appointment updates" card as the Dashboard (mark finished appointments)
  const appt = useAppointmentUpdates({ scopeClientId, sample, enabled: true });
  const [sampleMoves, setSampleMoves] = useState<Record<string, string>>({});
  const site = useSiteSample(scopeClientId, sample);
  const sampleClientName = realData?.clients.find((c) => c.id === scopeClientId)?.name || "";
  const data = useMemo(() => {
    if (!sample || !realData) return realData;
    if (!site.loaded) return null; // wait for the client's own team instead of flashing placeholder names
    const demo = sampleSchedule(realData, mondayOf(new Date()), sampleClientName, site);
    // Real Google Calendar appointments still show with Sample on (they're the person's real diary, not demo data).
    return { ...demo, googleEvents: realData.googleEvents, googleErrors: realData.googleErrors, googleReconnect: realData.googleReconnect, canManage: realData.canManage, isAdmin: realData.isAdmin, meId: realData.meId, googleAvailable: realData.googleAvailable, bookings: demo.bookings.map((b) => sampleMoves[b.id] ? { ...b, start: sampleMoves[b.id], end: new Date(Date.parse(sampleMoves[b.id]) + Date.parse(b.end) - Date.parse(b.start)).toISOString() } : b) };
  }, [sample, realData, sampleClientName, site, sampleMoves]);
  const [tab, setTab] = useState<"dashboard" | "calendar" | "appointments" | "calendars" | "availability" | "content">(initialTab === "content" && contentTab ? "content" : "calendar"); // Scheduling opens on the calendar
  // Phones: booking only — one day at a time, no drag-to-create or drag-to-move (it fights with scrolling).
  const [isPhone, setIsPhone] = useState(false);
  const [phoneDay, setPhoneDay] = useState(() => new Date());
  const [phoneView, setPhoneView] = useState<"day" | "week" | "month">("day");
  useEffect(() => { const mq = window.matchMedia("(max-width: 860px)"); const on = () => setIsPhone(mq.matches); on(); mq.addEventListener("change", on); return () => mq.removeEventListener("change", on); }, []);
  useEffect(() => { if (isPhone && tab !== "calendar" && tab !== "content") setTab("calendar"); }, [isPhone]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // Fill the screen: the whole working day (07:00–21:00) fits inside the window on every device, no page scroll needed.
    const fit = () => { const el = weekRef.current; if (!el) return; const top = el.getBoundingClientRect().top + window.scrollY; const room = window.innerHeight - top - 52 - (isPhone ? 146 : 24); setPpm(Math.round(Math.max(isPhone ? 0.26 : 0.42, Math.min(2.2, room / ((HOURS_TO - HOURS_FROM) * 60))) * 100) / 100); };
    // Re-fit whenever the page layout changes (appointments finishing loading, banners appearing, window resizing).
    fit(); const t = window.setTimeout(fit, 250); window.addEventListener("resize", fit);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => window.requestAnimationFrame(fit)) : null; ro?.observe(document.body);
    return () => { window.clearTimeout(t); window.removeEventListener("resize", fit); ro?.disconnect(); };
  }, [tab, isPhone, phoneView]); // eslint-disable-line react-hooks/exhaustive-deps
  const [dashDate, setDashDate] = useState(() => new Date());
  const [week, setWeek] = useState(() => mondayOf(new Date()));
  const [staffFilter, setStaffFilter] = useState("");
  const [calFilter, setCalFilter] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [newAppt, setNewAppt] = useState<ApptDraft | null>(null);
  const [catchUpOpen, setCatchUpOpen] = useState(true);
  const [detail, setDetail] = useState<Booking | null>(null);
  const [editCal, setEditCal] = useState<Partial<Calendar> | null>(null);
  const [editGroup, setEditGroup] = useState<Partial<BookingGroup> | null>(null);
  const [calView, setCalView] = useState<"calendars" | "groups">("calendars");
  const [share, setShare] = useState<{ name: string; url: string; kind: "calendar" | "group"; color: string } | null>(null);
  const [editAvail, setEditAvail] = useState<Staff | null>(null);
  const [editProfile, setEditProfile] = useState<Staff | null>(null);
  const [listMode, setListMode] = useState<"upcoming" | "past" | "cancelled">("upcoming");
  const [mFilters, setMFilters] = useState(false); // phones: Everyone / All calendars open from the dock's filter icon
  const dragRef = useRef<{ id: string; grabMin: number } | null>(null);
  const [sel, setSel] = useState<{ day: string; a: number; b: number; moved: boolean } | null>(null); // drag on empty time to create
  const [dropHint, setDropHint] = useState<{ day: string; min: number } | null>(null);
  const moveBooking = async (b: Booking, dayKey: string, minOfDay: number) => {
    const start = new Date(`${dayKey}T00:00:00`); start.setMinutes(minOfDay);
    if (start.toISOString() === new Date(b.start).toISOString()) return;
    const dur = Date.parse(b.end) - Date.parse(b.start);
    if (b.id.startsWith("sample-")) { setSampleMoves((m) => ({ ...m, [b.id]: start.toISOString() })); setNote(`Sample: moved ${b.name} to ${time(start.toISOString())} (not saved).`); return; }
    setData((d) => d ? { ...d, bookings: d.bookings.map((x) => x.id === b.id ? { ...x, start: start.toISOString(), end: new Date(start.getTime() + dur).toISOString() } : x) } : d);
    try { await api(scopeClientId, { action: "updateBooking", id: b.id, start: start.toISOString() }); setNote(`Moved ${b.name} to ${start.toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short" })} at ${time(start.toISOString())}.`); }
    catch (e) { setError(errText(e, "Couldn't move that appointment.")); }
    void load();
  };

  const load = useCallback(async () => {
    try {
      const key = schedulingCacheKey(scopeClientId, week);
      const hit = readViewCache<Data>(key);
      if (hit) setData(hit);
      const pending = await pendingView<Data>(key);
      const next = pending || await (async () => { const res = await fetch(schedulingUrl(scopeClientId, week), { cache: "no-store" }); const json = await res.json().catch(() => ({})) as Data & { error?: string }; if (!res.ok) throw new Error(json.error || "Something went wrong."); return json; })();
      writeViewCache(key, next);
      setData(next);
      setError("");
    } catch (e) { setError(errText(e, "Scheduling could not load.")); }
  }, [scopeClientId, week]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("schedulingGoogle");
    if (!p) return;
    if (p === "connected") { setNote("Google Calendar connected. Busy times now block bookings, and new bookings appear in Google."); setTab("availability"); }
    else setError(p === "refresh-token-missing" ? "Google didn't return long-term access. Remove F2B from your Google account's third-party access, then connect again." : p === "not-allowed" ? "You can only connect your own calendar." : p === "not-configured" ? "Google sign-in isn't set up on the server yet." : p === "cancelled" ? "Google Calendar connection was cancelled." : "Google Calendar couldn't be connected. Please try again.");
    const url = new URL(window.location.href); url.searchParams.delete("schedulingGoogle"); window.history.replaceState(null, "", url.toString());
  }, []);

  const act = async (body: Record<string, unknown>, ok?: string) => {
    setBusy(true); setError(""); setNote("");
    try { const out = await api<Record<string, unknown>>(scopeClientId, body); if (ok) setNote(ok); await load(); return out; }
    catch (e) { setError(errText(e, "Something went wrong.")); return null; }
    finally { setBusy(false); }
  };

  const calById = useMemo(() => new Map((data?.calendars || []).map((c) => [c.id, c])), [data]);
  const staffById = useMemo(() => new Map((data?.staff || []).map((s) => [s.id, s])), [data]);
  staffColourMap = new Map((data?.staff || []).filter((p) => p.profile?.color).map((p) => [p.id, p.profile!.color!]));
  const personOf = (id: string) => { const p = staffById.get(id); return p ? { name: p.name.split("|")[0].trim(), avatar: p.avatar } : { name: "?" }; };
  const clientName = (id: string) => (id ? data?.clients.find((c) => c.id === id)?.name || "Client" : "Agency");
  const visible = useMemo(() => (data?.bookings || []).filter((b) => (!staffFilter || b.staffIds.includes(staffFilter)) && (!calFilter || b.calendarId === calFilter)), [data, staffFilter, calFilter]);
  // Staff members' own Google Calendar events (read-only), hidden when filtering to one booking calendar.
  const gVisible = useMemo(() => calFilter ? [] : (data?.googleEvents || []).filter((g) => !staffFilter || g.staffId === staffFilter), [data, staffFilter, calFilter]);

  const stats = useMemo(() => {
    const now = Date.now(), monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
    const list = visible;
    const upcoming = list.filter((b) => b.status === "booked" && Date.parse(b.start) >= now && Date.parse(b.start) < now + 7 * 86_400_000).length;
    const month = list.filter((b) => b.status !== "cancelled" && Date.parse(b.start) >= monthStart);
    const done = list.filter((b) => b.status === "completed").length, noShow = list.filter((b) => b.status === "no_show").length;
    const perStaff = (data?.staff || []).map((s) => ({ s, n: month.filter((b) => b.staffIds.includes(s.id)).length })).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 4);
    return { upcoming, month: month.length, showRate: done + noShow ? Math.round((done / (done + noShow)) * 100) : null, noShow, perStaff };
  }, [visible, data]);

  if (!data) return <section className="sch" aria-label="Scheduling"><div className="empty-state" role="status">{error || "Loading Scheduling…"}</div></section>;
  const days = isPhone ? (phoneView === "week" ? Array.from({ length: 7 }, (_, i) => addDays(mondayOf(phoneDay), i)) : [phoneDay]) : Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const todayKey = ymd(new Date());

  // Calendars | Groups switch and New calendar/group: under the list on phones (no buttons up top on mobile).
  const calViewBar = tab === "calendars" ? <div className={`sch-calview-bar${isPhone ? " is-bottom" : ""}`}><div className="iv-filters" role="tablist" aria-label="Calendars or groups"><button type="button" role="tab" aria-selected={calView === "calendars"} className={calView === "calendars" ? "on" : ""} onClick={() => setCalView("calendars")}><CalendarRange size={15} strokeWidth={1.9} aria-hidden="true" />Calendars <small>{data.calendars.length}</small></button><button type="button" role="tab" aria-selected={calView === "groups"} className={calView === "groups" ? "on" : ""} onClick={() => setCalView("groups")}><Layers size={15} strokeWidth={1.9} aria-hidden="true" />Groups <small>{(data.groups || []).length}</small></button></div>
      {data.canManage && (calView === "calendars" ? <button type="button" className="primary-button" onClick={() => setEditCal(blankCalendar(data))}><Plus size={15} /> New calendar</button> : data.calendars.length > 0 && <button type="button" className="primary-button" onClick={() => setEditGroup({ name: "Book an appointment", slug: "", intro: "", calendarIds: data.calendars.filter((c) => c.active && (c.clientId || "") === (data.scope ?? "")).map((c) => c.id), images: {}, active: true, clientId: data.scope ?? "" })}><Plus size={15} /> New group</button>)}</div> : null;
  return <section className={`sch${isPhone ? ` is-phone m-${phoneView}` : ""} t-${tab}`} aria-label="Scheduling">
    <header className="iv-head"><div><p className="eyebrow">SCHEDULING</p><h1>Appointments &amp; bookings</h1><p>Service calendars, consultations and staff availability, synced with Google Calendar and Apple / Outlook.</p></div>
      <div className="iv-head-actions">{!isPhone && appt.card(undefined, true)}{data.canManage && <button type="button" className="secondary-button" onClick={() => setEditCal(blankCalendar(data))}><Plus size={15} /> New booking calendar</button>}{!(isPhone && (tab === "appointments" || tab === "calendars")) && <button type="button" className="primary-button" onClick={() => setNewAppt({ date: ymd(new Date()), time: "" })}><Plus size={15} /> <span className="lbl-long">{isTradeBusiness(data.clients.find((c) => c.id === (data.scope || scopeClientId))?.name || "") ? "Book job" : "New appointment"}</span><span className="lbl-short">Book</span></button>}</div></header>
    {error && <div className="iv-error" role="alert">{error}</div>}{note && <div className="iv-note" role="status">{note}</div>}
    {sample && <div className="dh-sample-banner">Showing sample appointments{site.team.length ? ` with ${sampleClientName || "the client"}’s own team${site.gallery?.length || Object.keys(site.work || {}).length ? " and photos of their work" : ""}` : site.services.length ? ` built from ${sampleClientName || "the client"}’s website` : ""} — drag, open and demo freely; nothing is saved. Turn off “Sample data” for real bookings.{scopeClientId && !site.team.length && !site.services.length ? " Add the client’s website to their profile to show their real team and services." : ""}</div>}
    {!data.emailReady && <div className="iv-warn">Email isn't set up on the server, so confirmations and reminders won't send yet. Bookings still save.</div>}

    {!isPhone && <AiBar scope={scopeClientId} data={data} onCalendar={(c) => setEditCal(c)} onCreateCalendar={async (c) => Boolean(await act({ action: "saveCalendar", calendar: c }, `“${c.name}” created. Copy its booking link from Booking calendars.`))} onAppointment={(a) => setNewAppt(a)} onHours={async (hours) => { for (const h of hours) { const person = data.staff.find((x) => x.id === h.staffId); await act({ action: "saveAvailability", staffId: h.staffId, weekly: h.weekly, blocked: [...new Set([...(person?.blocked || []), ...h.daysOff])], dailyLimit: h.dailyLimit || person?.dailyLimit || 0, timezone: person?.timezone || "Europe/Dublin" }); } setNote("Working hours updated."); setTab("availability"); }} />}

    <div className="sch-toolbar">
      <div className="iv-tabs crm-tabs sch-tabs" role="tablist" aria-label="Scheduling sections">{([...(isPhone ? [] : [["dashboard", "Dashboard", LayoutDashboard, "Home"] as const]), ["calendar", "Calendar", CalendarDays, "Calendar"], ["appointments", "Appointments", ClipboardList, "Bookings"], ["calendars", "Calendars", CalendarRange, "Calendars"], ["availability", "Staff & availability", Users, "Team"], ...(contentTab ? [["content", "Content", CalendarClock, "Content"] as const] : [])] as const).map(([k, l, Icon, short]) => <button key={k} type="button" role="tab" aria-label={l} aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}><Icon size={16} strokeWidth={1.9} aria-hidden="true" /><span className="lbl-long">{l}</span><span className="lbl-short">{short}</span></button>)}</div>
      {(tab === "calendar" || tab === "appointments") && <div className="sch-filters">
        <label className="sch-select"><Users size={14} /><select aria-label="Filter by staff member" value={staffFilter} onChange={(e) => setStaffFilter(e.target.value)}><option value="">Everyone</option>{data.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label className="sch-select"><CalendarDays size={14} /><select aria-label="Filter by booking calendar" value={calFilter} onChange={(e) => setCalFilter(e.target.value)}><option value="">All calendars</option>{data.calendars.map((c) => <option key={c.id} value={c.id}>{data.scope === null && c.clientId ? `${clientName(c.clientId)} · ` : ""}{c.name}</option>)}</select></label>
      </div>}
    </div>
    {tab === "content" && contentTab && <div className="sch-content-tab">{contentTab}</div>}
    {appt.list /* shared approvals pop-up: modal on desktop, bottom sheet on phones */}
    {tab === "dashboard" && <div className="iv-stats sch-stats-under"><div><small>Next 7 days</small><b>{stats.upcoming}</b></div><div><small>Booked this month</small><b>{stats.month}</b></div><div><small>Show-up rate</small><b>{stats.showRate === null ? "—" : `${stats.showRate}%`}</b></div><div className={stats.noShow ? "bad" : ""}><small>No-shows</small><b>{stats.noShow}</b></div>
      <div className="sch-perstaff"><small>This month by person</small>{stats.perStaff.length ? stats.perStaff.map(({ s, n }) => <span key={s.id}><Avatar person={s} size={20} /> {s.name.split(" ")[0]} <b>{n}</b></span>) : <span className="iv-small">No bookings yet</span>}</div></div>}

    {tab === "dashboard" && <AppointmentsDashboard scopeClientId={scopeClientId} sample={sample} clientName={sampleClientName} onOpen={() => setTab("calendar")} />}
    {SHOW_LEGACY_DASH && (() => {
      const key = ymd(dashDate); const isToday = key === todayKey;
      const dayList = visible.filter((b) => ymd(new Date(b.start)) === key && b.status !== "cancelled").sort((x, y) => x.start.localeCompare(y.start));
      const statusOf = (b: Booking): [string, string] => { const now = Date.now(), st = Date.parse(b.start), en = Date.parse(b.end); if (b.status === "no_show") return ["No-show", "bad"]; if (b.status === "completed" || en < now) return ["Done", "done"]; if (st <= now && now <= en) return ["In progress", "live"]; return ["Confirmed", "ok"]; };
      const dayKeyName = (["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as DayKey[])[dashDate.getDay()];
      const mins = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + (m || 0); };
      const hm = (n: number) => `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
      const staffSlots = (st: Staff) => {
        if (st.blocked?.includes(key)) return [{ from: "", to: "", state: "off" as const }];
        const windows = st.weekly?.[dayKeyName] || [];
        const booked = dayList.filter((b) => b.staffIds.includes(st.id)).map((b) => { const s0 = new Date(b.start), e0 = new Date(b.end); return [s0.getHours() * 60 + s0.getMinutes(), e0.getHours() * 60 + e0.getMinutes(), b] as const; });
        const out: Array<{ from: string; to: string; state: "booked" | "free" | "off"; who?: string }> = [];
        for (const w of windows) { let cur = mins(w[0]); const end = mins(w[1]); for (const [bs, be, b] of booked.filter(([bs, be]) => be > cur && bs < end).sort((x, y) => x[0] - y[0])) { if (bs > cur) out.push({ from: hm(cur), to: hm(bs), state: "free" }); out.push({ from: hm(Math.max(bs, cur)), to: hm(Math.min(be, end)), state: "booked", who: b.name }); cur = Math.max(cur, be); } if (cur < end) out.push({ from: hm(cur), to: hm(end), state: "free" }); }
        return out;
      };
      return <div className="sch-dash">
        <div className="iv-card sch-dash-appts">
          <div className="sch-dash-head"><h3>{isToday ? "Today’s appointments" : dashDate.toLocaleDateString("en-IE", { weekday: "long", day: "numeric", month: "short" })}</h3><div className="sch-dash-nav"><button type="button" className="iv-btn" aria-label="Previous day" onClick={() => setDashDate(addDays(dashDate, -1))}><ChevronLeft size={15} /></button><input type="date" value={key} onChange={(e) => e.target.value && setDashDate(new Date(`${e.target.value}T12:00:00`))} aria-label="Pick a date" /><button type="button" className="iv-btn" aria-label="Next day" onClick={() => setDashDate(addDays(dashDate, 1))}><ChevronRight size={15} /></button><button type="button" className="iv-btn" style={{ visibility: isToday ? "hidden" : "visible" }} onClick={() => setDashDate(new Date())}>Today</button></div></div>
          <div className="sch-dash-stats"><span><b>{dayList.length}</b> booked</span><span><b>{dayList.filter((b) => statusOf(b)[0] === "Confirmed").length}</b> to come</span><span><b>{dayList.filter((b) => statusOf(b)[0] === "Done").length}</b> done</span>{dayList.some((b) => b.status === "no_show") && <span><b>{dayList.filter((b) => b.status === "no_show").length}</b> no-show</span>}</div>
          {dayList.length ? <ul className="sch-dash-list">{dayList.map((b) => { const [label, tone] = statusOf(b); const cal = calById.get(b.calendarId); return <li key={b.id} onClick={() => setDetail(b)}><time>{time(b.start)}</time>{b.staffIds.length ? <span className="sch-dash-avs">{b.staffIds.slice(0, 2).map((id) => <Avatar key={id} person={personOf(id)} size={30} />)}</span> : <span className="sch-dash-av" style={{ ["--c" as string]: bookingColour(b, cal) }}>{(b.name || "?").slice(0, 1).toUpperCase()}</span>}<span className="sch-dash-who"><b>{b.name}</b><small>{cal?.name || ""}</small><small className="sch-dash-staff">{b.staffIds.map((id) => staffById.get(id)?.name.split(" ")[0]).filter(Boolean).join(", ")}</small></span><span className={`sch-dash-status ${tone}`}>{label}</span></li>; })}</ul> : <p className="iv-small sch-dash-empty">Nothing booked{isToday ? " today" : " on this day"}.</p>}
        </div>
        <div className="iv-card sch-dash-staff-card">
          <div className="sch-dash-head"><h3>Staff availability</h3><span className="iv-small">{dashDate.toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short" })}</span></div>
          <div className="sch-avail-list">{data.staff.map((st) => {
            const slots = staffSlots(st);
            const off = !slots.length || slots[0].state === "off";
            const working = slots.filter((x) => x.state !== "off");
            const dayStart = working.length ? mins(working[0].from) : 0, dayEnd = working.length ? mins(working[working.length - 1].to) : 1;
            const freeMins = working.filter((x) => x.state === "free").reduce((n, x) => n + mins(x.to) - mins(x.from), 0);
            const bookedCount = working.filter((x) => x.state === "booked").length;
            const summary = off ? (slots[0]?.state === "off" ? "Day off" : "Not working") : !bookedCount ? "Free all day" : freeMins ? `${Math.floor(freeMins / 60)}h${freeMins % 60 ? ` ${freeMins % 60}m` : ""} free` : "Fully booked";
            return <div key={st.id} className={`sch-avail-row${off ? " off" : ""}`}>
              <Avatar person={st} size={32} />
              <div className="sch-avail-name"><b>{st.name.split("|")[0].trim()}</b><small>{working.length ? `${working[0].from}–${working[working.length - 1].to}` : st.role}</small></div>
              <div className="sch-avail-track" aria-hidden="true">{working.map((x, i) => <i key={i} className={x.state} title={x.state === "booked" ? `${x.from}–${x.to} · ${x.who || "Booked"}` : `${x.from}–${x.to} free`} style={{ left: `${((mins(x.from) - dayStart) / Math.max(1, dayEnd - dayStart)) * 100}%`, width: `${((mins(x.to) - mins(x.from)) / Math.max(1, dayEnd - dayStart)) * 100}%` }} />)}</div>
              <span className={`sch-avail-pill ${off ? "off" : !bookedCount ? "free" : freeMins ? "some" : "full"}`}>{summary}</span>
            </div>; })}</div>
        </div>
      </div>;
    })()}
    {tab === "calendar" && <GoogleReconnectNote data={data} scope={scopeClientId} />}
    {tab === "calendar" && <div className="iv-card sch-week-card">
      <div className="sch-week-nav"><button type="button" className="iv-btn" aria-label={isPhone ? `Previous ${phoneView}` : "Previous week"} onClick={() => isPhone ? setPhoneDay(phoneView === "month" ? new Date(phoneDay.getFullYear(), phoneDay.getMonth() - 1, 1) : addDays(phoneDay, phoneView === "week" ? -7 : -1)) : setWeek(addDays(week, -7))}><ChevronLeft size={15} /></button><button type="button" className="iv-btn" onClick={() => isPhone ? setPhoneDay(new Date()) : setWeek(mondayOf(new Date()))}>Today</button><button type="button" className="iv-btn" aria-label={isPhone ? `Next ${phoneView}` : "Next week"} onClick={() => isPhone ? setPhoneDay(phoneView === "month" ? new Date(phoneDay.getFullYear(), phoneDay.getMonth() + 1, 1) : addDays(phoneDay, phoneView === "week" ? 7 : 1)) : setWeek(addDays(week, 7))}><ChevronRight size={15} /></button>
        <b>{isPhone ? (phoneView === "month" ? phoneDay.toLocaleDateString("en-IE", { month: "long", year: "numeric" }) : phoneView === "week" ? `${mondayOf(phoneDay).toLocaleDateString("en-IE", { day: "numeric", month: "short" })} – ${addDays(mondayOf(phoneDay), 6).toLocaleDateString("en-IE", { day: "numeric", month: "short" })}` : phoneDay.toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short" })) : <>{week.toLocaleDateString("en-IE", { day: "numeric", month: "short" })} – {addDays(week, 6).toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric" })}</>}</b>
        {isPhone && appt.card(undefined, true)}<button type="button" className="iv-btn" aria-label="Refresh" onClick={() => void load()}><RefreshCw size={14} /></button></div>
      {isPhone && <div className="sch-m-views" role="tablist" aria-label="Calendar view">{(["day", "week", "month"] as const).map((v) => <button key={v} type="button" role="tab" aria-selected={phoneView === v} className={phoneView === v ? "on" : ""} onClick={() => setPhoneView(v)}>{v === "day" ? "Day" : v === "week" ? "Week" : "Month"}</button>)}</div>}
      {isPhone && phoneView === "month" && (() => {
        const first = new Date(phoneDay.getFullYear(), phoneDay.getMonth(), 1); const start = mondayOf(first);
        const counts = new Map<string, number>(); for (const b of visible) { if (b.status === "cancelled") continue; const k = ymd(new Date(b.start)); counts.set(k, (counts.get(k) || 0) + 1); } for (const g of gVisible) { const k = ymd(new Date(g.start)); counts.set(k, (counts.get(k) || 0) + 1); }
        return <div className="sch-month" role="grid" aria-label="Month">
          {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <span key={`h${i}`} className="sch-month-h">{d}</span>)}
          {Array.from({ length: 42 }, (_, i) => addDays(start, i)).map((d) => { const k = ymd(d); const n = counts.get(k) || 0; const out = d.getMonth() !== first.getMonth();
            return <button key={k} type="button" role="gridcell" className={`sch-month-d${out ? " out" : ""}${k === todayKey ? " today" : ""}${n ? " has" : ""}`} onClick={() => { setPhoneDay(d); setPhoneView("day"); }} aria-label={`${d.toLocaleDateString("en-IE", { weekday: "long", day: "numeric", month: "long" })}${n ? `, ${n} appointment${n === 1 ? "" : "s"}` : ""}`}><b>{d.getDate()}</b>{n > 0 && <i>{n}</i>}</button>; })}
        </div>;
      })()}
      <div className="sch-week" ref={weekRef} style={{ ["--sch-h" as string]: `${(HOURS_TO - HOURS_FROM) * 60 * PX_PER_MIN}px` }}>
        <div className="sch-hours">{Array.from({ length: HOURS_TO - HOURS_FROM }, (_, i) => <span key={i} style={{ top: i * 60 * PX_PER_MIN }}>{String(HOURS_FROM + i).padStart(2, "0")}:00</span>)}</div>
        {days.map((d) => { const key = ymd(d); const dayBookings = visible.filter((b) => ymd(new Date(b.start)) === key);
          const dayStartMs = new Date(`${key}T00:00:00`).getTime(), dayEndMs = dayStartMs + 86_400_000;
          const gDay = gVisible.filter((g) => g.allDay ? new Date(g.start).getTime() < dayEndMs && new Date(g.end).getTime() > dayStartMs : ymd(new Date(g.start)) === key);
          return <div key={key} className={`sch-day${key === todayKey ? " today" : ""}`}>
            <div className="sch-day-head"><small>{d.toLocaleDateString("en-IE", { weekday: "short" })}</small><b>{d.getDate()}</b>{gDay.filter((g) => g.allDay).map((g) => <a key={g.id} className="sch-gday" href={g.link || undefined} target="_blank" rel="noopener noreferrer" title={`Google Calendar · ${g.summary} · ${staffById.get(g.staffId)?.name || ""}`}>{g.summary}</a>)}</div>
            <div className="sch-day-body"
              onDragOver={(e) => { if (!dragRef.current) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect(); const m = Math.max(HOURS_FROM * 60, Math.min(HOURS_TO * 60 - 15, Math.round(((e.clientY - rect.top) / PX_PER_MIN - dragRef.current.grabMin) / 15) * 15 + HOURS_FROM * 60)); if (!dropHint || dropHint.day !== key || dropHint.min !== m) setDropHint({ day: key, min: m }); }}
              onDragLeave={(e) => { if (e.currentTarget === e.target) setDropHint(null); }}
              onDrop={(e) => { e.preventDefault(); const drag = dragRef.current; dragRef.current = null; const hint = dropHint; setDropHint(null); const b = drag && data?.bookings.find((x) => x.id === drag.id); if (b && hint) void moveBooking(b, hint.day, hint.min); }}
              onPointerDown={(e) => { if (isPhone || e.target !== e.currentTarget || e.button !== 0) return; const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect(); const m = Math.max(HOURS_FROM * 60, Math.min(HOURS_TO * 60 - 15, Math.floor(((e.clientY - rect.top) / PX_PER_MIN) / 15) * 15 + HOURS_FROM * 60)); (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId); setSel({ day: key, a: m, b: m + 30, moved: false }); }}
              onPointerMove={(e) => { if (!sel || sel.day !== key) return; const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect(); const m = Math.max(HOURS_FROM * 60, Math.min(HOURS_TO * 60, Math.ceil(((e.clientY - rect.top) / PX_PER_MIN) / 15) * 15 + HOURS_FROM * 60)); const b = Math.max(sel.a + 15, m); if (b !== sel.b) setSel({ ...sel, b, moved: true }); }}
              onPointerUp={() => { if (!sel || sel.day !== key) return; const { a, b, moved } = sel; setSel(null); setNewAppt({ date: key, time: `${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`, durationMin: moved ? b - a : undefined }); }}
              onPointerCancel={() => setSel(null)}
              title={isPhone ? undefined : "Click or drag on an empty time to add an appointment"}>
              {sel?.day === key && <div className="sch-sel" style={{ top: (sel.a - HOURS_FROM * 60) * PX_PER_MIN, height: Math.max(14, (sel.b - sel.a) * PX_PER_MIN) }}><b>{String(Math.floor(sel.a / 60)).padStart(2, "0")}:{String(sel.a % 60).padStart(2, "0")} – {String(Math.floor(sel.b / 60)).padStart(2, "0")}:{String(sel.b % 60).padStart(2, "0")}</b><small>{sel.b - sel.a >= 60 ? `${Math.floor((sel.b - sel.a) / 60)}h${(sel.b - sel.a) % 60 ? ` ${(sel.b - sel.a) % 60}m` : ""}` : `${sel.b - sel.a} min`}</small></div>}
              {Array.from({ length: HOURS_TO - HOURS_FROM }, (_, i) => <i key={i} className="sch-line" style={{ top: i * 60 * PX_PER_MIN }} />)}
              {key === todayKey && (() => { const n = new Date(); const m = n.getHours() * 60 + n.getMinutes() - HOURS_FROM * 60; return m > 0 && m < (HOURS_TO - HOURS_FROM) * 60 ? <i className="sch-now" style={{ top: m * PX_PER_MIN }} /> : null; })()}
              {dropHint?.day === key && <i className="sch-drop-hint" style={{ top: (dropHint.min - HOURS_FROM * 60) * PX_PER_MIN }}><b>{String(Math.floor(dropHint.min / 60)).padStart(2, "0")}:{String(dropHint.min % 60).padStart(2, "0")}</b></i>}
              {(() => { // side-by-side lanes for overlapping appointments
                const sorted = [...dayBookings].sort((a, z) => a.start.localeCompare(z.start)); const laneEnd: number[] = []; const lane = new Map<string, number>(); const groupOf = new Map<string, number>(); let group = 0, groupEnd = 0; const groupLanes: number[] = [];
                for (const b of sorted) { const st = Date.parse(b.start), en = Date.parse(b.end); if (st >= groupEnd) { group++; laneEnd.length = 0; } groupEnd = Math.max(groupEnd, en); let l = laneEnd.findIndex((x) => x <= st); if (l < 0) { l = laneEnd.length; laneEnd.push(en); } else laneEnd[l] = en; lane.set(b.id, l); groupOf.set(b.id, group); groupLanes[group] = Math.max(groupLanes[group] || 0, l + 1); }
                (dayBookings as Array<Booking & { _lane?: number; _lanes?: number }>).forEach((b) => { b._lane = lane.get(b.id) || 0; b._lanes = groupLanes[groupOf.get(b.id) || 0] || 1; });
                return null; })()}
              {dayBookings.map((b) => { const s = new Date(b.start), e = new Date(b.end); const top = Math.max(0, (s.getHours() * 60 + s.getMinutes() - HOURS_FROM * 60) * PX_PER_MIN); const height = Math.max(22, ((e.getTime() - s.getTime()) / 60000) * PX_PER_MIN - 2); const cal = calById.get(b.calendarId);
                const canDrag = !isPhone && b.status === "booked" && (data?.canManage || b.staffIds.includes(data?.meId || ""));
                return <button key={b.id} type="button" className={`sch-block ${b.status}${canDrag ? " draggable" : ""}${height < 44 ? " short" : ""}`} style={{ top, height, left: `calc(${((b as Booking & { _lane?: number })._lane || 0) * 100 / ((b as Booking & { _lanes?: number })._lanes || 1)}% + 3px)`, width: `calc(${100 / ((b as Booking & { _lanes?: number })._lanes || 1)}% - 6px)`, right: "auto", ["--c" as string]: bookingColour(b, cal) }} draggable={canDrag}
                  onDragStart={(ev) => { const r = (ev.currentTarget as HTMLElement).getBoundingClientRect(); dragRef.current = { id: b.id, grabMin: (ev.clientY - r.top) / PX_PER_MIN }; ev.dataTransfer.effectAllowed = "move"; ev.dataTransfer.setData("text/plain", b.id); (ev.currentTarget as HTMLElement).classList.add("dragging"); }}
                  onDragEnd={(ev) => { (ev.currentTarget as HTMLElement).classList.remove("dragging"); dragRef.current = null; setDropHint(null); }}
                  onClick={() => setDetail(b)} title={`${time(b.start)} ${cal?.name || ""} · ${b.name}`}>
                  <span className="sch-block-avs">{b.staffIds.slice(0, 3).map((id) => <Avatar key={id} person={staffById.get(id) || { name: "?" }} size={20} />)}</span><b>{time(b.start)} {b.name}</b><span>{cal?.name}</span><em>{b.staffIds.map((id) => staffById.get(id)?.name.split(" ")[0]).filter(Boolean).join(", ")}</em>{height >= 72 && (() => { const pic = bookingPhoto(b); return pic ? <img className="sch-block-img" src={pic} alt="" loading="lazy" draggable={false} onError={(ev) => { (ev.currentTarget as HTMLImageElement).style.display = "none"; }} /> : null; })()}</button>; })}
              {gDay.filter((g) => !g.allDay).map((g) => { const s = new Date(g.start), e = new Date(g.end); const top = Math.max(0, (s.getHours() * 60 + s.getMinutes() - HOURS_FROM * 60) * PX_PER_MIN); const height = Math.max(22, ((e.getTime() - s.getTime()) / 60000) * PX_PER_MIN - 2); const who = staffById.get(g.staffId);
                return <a key={`g-${g.staffId}-${g.id}`} className={`sch-block sch-gblock${height < 44 ? " short" : ""}`} style={{ top, height }} href={g.link || undefined} target="_blank" rel="noopener noreferrer" title={`Google Calendar · ${time(g.start)}–${time(g.end)} ${g.summary}${who ? ` · ${who.name}` : ""}`}>
                  <span className="sch-block-avs">{who && <Avatar person={who} size={20} />}</span><b>{time(g.start)} {g.summary}</b><span>Google Calendar{g.location ? ` · ${g.location}` : ""}</span>
                </a>; })}
            </div></div>; })}
      </div>
    </div>}

    {tab === "appointments" && <div className="iv-card">
      <div className="iv-filters">{(["upcoming", "past", "cancelled"] as const).map((m) => <button key={m} type="button" className={listMode === m ? "on" : ""} onClick={() => setListMode(m)}>{m === "upcoming" ? <><CalendarClock size={15} strokeWidth={1.9} aria-hidden="true" />Upcoming</> : m === "past" ? <><History size={15} strokeWidth={1.9} aria-hidden="true" />Past</> : <><CircleX size={15} strokeWidth={1.9} aria-hidden="true" />Cancelled</>}</button>)}</div>
      {(() => { const now = Date.now(); const rows = visible.filter((b) => listMode === "cancelled" ? b.status === "cancelled" : listMode === "upcoming" ? b.status !== "cancelled" && Date.parse(b.end) >= now : b.status !== "cancelled" && Date.parse(b.end) < now).sort((a, b) => listMode === "upcoming" ? a.start.localeCompare(b.start) : b.start.localeCompare(a.start));
        return rows.length ? <div className="sch-list">{rows.map((b) => { const cal = calById.get(b.calendarId); return <button key={b.id} type="button" className="sch-row" onClick={() => setDetail(b)}>
          <span className="sch-dot" style={{ background: cal?.color }} /><span className="sch-when"><b>{new Date(b.start).toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short" })}</b><small>{time(b.start)}–{time(b.end)}</small></span>
          <span className="sch-what"><b>{b.name}</b><small>{cal?.name || "Deleted calendar"}{data.scope === null ? ` · ${clientName(b.clientId)}` : ""}{b.channel ? ` · ${b.channel}` : ""}</small></span>
          <span className="sch-who">{b.staffIds.map((id) => <Avatar key={id} person={staffById.get(id) || { name: "?" }} size={24} />)}</span>
          <span className={`iv-pill sch-status ${b.status}`}>{STATUS_LABEL[b.status]}</span></button>; })}</div> : <div className="iv-empty">No {listMode} appointments in this range.</div>; })()}
    </div>}

    {!isPhone && calViewBar}
    {tab === "calendars" && calView === "groups" && <section className="sch-pages" aria-label="Calendar groups">
      <div className="sch-pages-head"><div><h3>Calendar groups</h3><p className="iv-small">Group calendars under one link, like GHL: customers pick a service (with its picture), then a team member and a time. Share or embed each group anywhere.</p></div></div>
      {(data.groups || []).length > 0 ? <div className="sch-pages-list">{(data.groups || []).map((g) => { const url = `${data.publicBase}${g.slug}`; const cals = g.calendarIds.map((id) => data.calendars.find((c) => c.id === id)).filter(Boolean) as Calendar[]; return <div key={g.id} className={`iv-card sch-page${g.active ? "" : " off"}`}>
        <div className="sch-page-thumbs">{cals.slice(0, 4).map((c) => { const img = g.images[c.id] || c.image; return <span key={c.id} style={{ ["--c" as string]: c.color }}>{img ? <img src={img} alt="" /> : c.name.slice(0, 1)}</span>; })}</div>
        <div className="sch-page-main"><b>{g.name}</b><small>{cals.length} service{cals.length === 1 ? "" : "s"}{data.scope === null ? ` · ${clientName(g.clientId)}` : ""}{g.active ? "" : " · Off"}</small><code>{url.replace(/^https?:\/\//, "")}</code></div>
        <div className="iv-actions"><button type="button" className="iv-btn" onClick={() => { void navigator.clipboard?.writeText(url); setNote(`Group link copied: ${url}`); }}><Link2 size={13} /> Copy link</button><button type="button" className="iv-btn" onClick={() => setShare({ name: g.name, url, kind: "group", color: cals[0]?.color || "#2563eb" })}><Code2 size={13} /> Share / embed</button><a className="iv-btn" href={url} target="_blank" rel="noopener noreferrer">Preview</a>{data.canManage && <button type="button" className="iv-btn" onClick={() => setEditGroup(g)}><Settings2 size={13} /> Edit</button>}</div>
      </div>; })}</div> : <p className="iv-small sch-pages-empty">No groups yet.{data.calendars.length ? " Put calendars together under one link with “New group”." : " Create a calendar first."}</p>}
    </section>}
    {tab === "calendars" && calView === "calendars" && <div className="sch-cal-grid">
      {data.calendars.map((c) => <div key={c.id} className={`iv-card sch-cal${c.active ? "" : " off"}`} style={{ ["--c" as string]: c.color }}>
        <div className="sch-cal-top"><span className="sch-cal-kind">{c.kind === "consultation" ? "Consultation" : "Service"}</span>{data.scope === null && <span className="iv-small">{clientName(c.clientId)}</span>}{!c.active && <span className="iv-pill">Off</span>}</div>
        <h3>{c.name}</h3>
        <div className="sch-cal-meta"><span><Clock size={13} /> {c.durationMin} min{c.bufferBefore || c.bufferAfter ? ` · buffer ${c.bufferBefore}/${c.bufferAfter}` : ""}</span><span>{c.locationType === "video" ? <Video size={13} /> : c.locationType === "phone" ? <Phone size={13} /> : c.locationType === "office" ? <Building2 size={13} /> : <MapPin size={13} />} {c.locationType === "onsite" ? "On-site" : c.locationType === "phone" ? "Phone" : c.locationType === "video" ? "Google Meet" : "Office"}</span><span><UserRound size={13} /> {MODE_LABEL[c.assignMode]}</span>{c.price > 0 && <span><Tag size={13} /> {new Intl.NumberFormat("en-IE", { style: "currency", currency: c.currency || "EUR" }).format(c.price)}{(c.deposit || 0) > 0 ? ` · ${new Intl.NumberFormat("en-IE", { style: "currency", currency: c.currency || "EUR" }).format(c.deposit || 0)} deposit` : ""}</span>}{!(c.price > 0) && (c.deposit || 0) > 0 && <span><Tag size={13} /> {new Intl.NumberFormat("en-IE", { style: "currency", currency: c.currency || "EUR" }).format(c.deposit || 0)} deposit</span>}</div>
        {(() => { const inGroups = (data.groups || []).filter((g) => g.calendarIds.includes(c.id)); return inGroups.length ? <div className="sch-cal-groups"><Layers size={12} aria-hidden="true" />{inGroups.map((g) => <button key={g.id} type="button" className="sch-group-chip" onClick={() => { setCalView("groups"); }}>{g.name}</button>)}</div> : null; })()}
        {(() => { const known = c.staffIds.map((id) => staffById.get(id)).filter(Boolean) as Staff[]; return <div className="sch-cal-staff">{known.map((p) => <Avatar key={p.id} person={p} size={26} />)}{!known.length && <span className="iv-need-text iv-small">{c.staffIds.length ? "Team not set for this account yet — open Edit to pick staff" : "No staff added yet"}</span>}</div>; })()}
        <div className="iv-actions">
          <button type="button" className="iv-btn" onClick={() => { void navigator.clipboard?.writeText(`${data.publicBase}${c.slug}`); setNote(`Booking link copied: ${data.publicBase}${c.slug}`); }}><Link2 size={13} /> Copy link</button>
          <button type="button" className="iv-btn" onClick={() => setShare({ name: c.name, url: `${data.publicBase}${c.slug}`, kind: "calendar", color: c.color })}><Code2 size={13} /> Share / embed</button>
          <a className="iv-btn" href={`${data.publicBase}${c.slug}`} target="_blank" rel="noopener noreferrer">Preview</a>
          {data.canManage && <button type="button" className="iv-btn" onClick={() => setEditCal(c)}><Settings2 size={13} /> Edit</button>}
        </div></div>)}
      {!data.calendars.length && <div className="iv-card sch-empty"><CalendarDays size={28} /><b>No booking calendars yet</b><p className="iv-small">Create one for each service (e.g. “Roof survey”) or consultation. Each gets its own booking link and website widget.</p>{data.canManage && <button type="button" className="primary-button" onClick={() => setEditCal(blankCalendar(data))}><Plus size={15} /> New booking calendar</button>}</div>}
    </div>}
    {/* Phones: Calendar + Bookings controls sit in one dock by the thumb — ＋ Book, view/list icons, filters */}
    {isPhone && (tab === "calendar" || tab === "appointments") && <BooksDock className="crm-mdock sch-mdock" label="Booking actions">
      <button type="button" className="crm-mdock-new" onClick={() => setNewAppt({ date: ymd(new Date()), time: "" })}><Plus size={16} strokeWidth={2.4} /> Book</button>
      {tab === "appointments"
        ? (["upcoming", "past", "cancelled"] as const).map((m) => <button key={m} type="button" className={`crm-mdock-icon${listMode === m ? " on" : ""}`} aria-pressed={listMode === m} aria-label={m === "upcoming" ? "Upcoming" : m === "past" ? "Past" : "Cancelled"} title={m === "upcoming" ? "Upcoming" : m === "past" ? "Past" : "Cancelled"} onClick={() => setListMode(m)}>{m === "upcoming" ? <CalendarClock size={18} strokeWidth={1.9} /> : m === "past" ? <History size={18} strokeWidth={1.9} /> : <CircleX size={18} strokeWidth={1.9} />}</button>)
        : (["day", "week", "month"] as const).map((v) => <button key={v} type="button" className={`crm-mdock-icon sch-mdock-view${phoneView === v ? " on" : ""}`} aria-pressed={phoneView === v} aria-label={v === "day" ? "Day" : v === "week" ? "Week" : "Month"} title={v === "day" ? "Day" : v === "week" ? "Week" : "Month"} onClick={() => setPhoneView(v)}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" />{v === "day" ? <rect x="10" y="13" width="4" height="4" rx="1" fill="currentColor" stroke="none" /> : v === "week" ? <path d="M6 15h12" strokeWidth="3" /> : <path d="M7.5 14h1M11.5 14h1M15.5 14h1M7.5 17.5h1M11.5 17.5h1M15.5 17.5h1" strokeWidth="2.4" />}</svg></button>)}
      <button type="button" className={`crm-mdock-icon${mFilters || staffFilter || calFilter ? " on" : ""}`} aria-label="Filters" title="Filters" aria-expanded={mFilters} onClick={() => setMFilters((v) => !v)}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 5h18M6 12h12M10 19h4" /></svg></button>
    </BooksDock>}
    {isPhone && mFilters && (tab === "calendar" || tab === "appointments") && typeof document !== "undefined" && createPortal(<>
      <button type="button" className="sch-mfilter-scrim" aria-label="Close filters" onClick={() => setMFilters(false)} />
      <div className="sch-mfilter-sheet" role="dialog" aria-label="Filters">
        <b>Filters</b>
        <label className="sch-select"><Users size={14} /><select aria-label="Filter by staff member" value={staffFilter} onChange={(e) => setStaffFilter(e.target.value)}><option value="">Everyone</option>{data.staff.map((st) => <option key={st.id} value={st.id}>{st.name}</option>)}</select></label>
        <label className="sch-select"><CalendarDays size={14} /><select aria-label="Filter by booking calendar" value={calFilter} onChange={(e) => setCalFilter(e.target.value)}><option value="">All calendars</option>{data.calendars.map((c) => <option key={c.id} value={c.id}>{data.scope === null && c.clientId ? `${clientName(c.clientId)} · ` : ""}{c.name}</option>)}</select></label>
        <button type="button" className="primary-button" onClick={() => setMFilters(false)}>Done</button>
      </div>
    </>, document.querySelector(".app-shell") || document.body)}
    {isPhone && tab === "calendars" && <BooksDock className="sch-cal-dock" label="Calendars actions">
      <div className="sch-cal-dock-seg" role="tablist" aria-label="Calendars or groups"><button type="button" role="tab" aria-selected={calView === "calendars"} className={calView === "calendars" ? "on" : ""} onClick={() => setCalView("calendars")}>Calendars <small>{data.calendars.length}</small></button><button type="button" role="tab" aria-selected={calView === "groups"} className={calView === "groups" ? "on" : ""} onClick={() => setCalView("groups")}>Groups <small>{data.groups?.length ?? 0}</small></button></div>
      {data.canManage && (calView === "calendars" || data.calendars.length > 0) && <button type="button" className="sch-cal-dock-add" aria-label={calView === "calendars" ? "New calendar" : "New group"} title={calView === "calendars" ? "New calendar" : "New group"} onClick={() => calView === "calendars" ? setEditCal(blankCalendar(data)) : setEditGroup({ name: "Book an appointment", slug: "", intro: "", calendarIds: data.calendars.filter((c) => c.active && (c.clientId || "") === (data.scope ?? "")).map((c) => c.id), images: {}, active: true, clientId: data.scope ?? "" })}><Plus size={20} strokeWidth={2.4} /></button>}
    </BooksDock>}

    {tab === "availability" && <div className="sch-staff-grid">
      {data.staff.map((s) => { const days = DAY_LIST.filter(([k]) => s.weekly?.[k]?.length);
        const groups: Array<[string, string]> = []; // e.g. ["Mon–Fri", "09:00–17:00"]
        for (const [k, l] of days) { const hours = (s.weekly?.[k] || []).map((w) => `${w[0]}–${w[1]}`).join(", "); const last = groups[groups.length - 1]; const prevKey = days[days.findIndex(([x]) => x === k) - 1]?.[0]; if (last && last[1] === hours && prevKey && DAY_LIST.findIndex(([x]) => x === k) - DAY_LIST.findIndex(([x]) => x === prevKey) === 1) last[0] = `${last[0].split("–")[0]}–${l.slice(0, 3)}`; else groups.push([l.slice(0, 3), hours]); }
        const rating = s.profile?.reviews.length ? (s.profile.reviews.reduce((n, r) => n + r.rating, 0) / s.profile.reviews.length).toFixed(1) : "";
        const offSoon = s.blocked?.filter((d) => d >= todayKey).length || 0;
        return <div key={s.id} className="iv-card sch-staff sch-staff-clean">
          <div className="sch-staff-top"><Avatar person={s} size={42} /><div><b>{s.name.split("|")[0].trim()}</b><small>{s.profile?.title || (s.name.includes("|") ? s.name.split("|")[1].trim() : s.role)}</small></div>
            {(onEditStaff || s.canEdit || data.canManage) && <button type="button" className="iv-btn sch-edit-btn" onClick={() => { if (onEditStaff?.(s.id) !== true) setEditAvail(s); }}><Settings2 size={13} /> Edit</button>}</div>
          <div className="sch-staff-lines">
            <span><Clock size={13} /> {groups.length ? groups.map(([d, h]) => `${d} ${h}`).join(" · ") : <span className="iv-need-text">No working hours, so nobody can book them</span>}</span>
            {offSoon > 0 && <span className="iv-small">🏖 {offSoon} day{offSoon === 1 ? "" : "s"} off coming up</span>}
          </div>
          <div className="sch-staff-chips">
            <StaffConnectionIcons member={{ id: s.id, name: s.name, clientAccessIds: undefined }} onOpen={onEditStaff ? () => onEditStaff(s.id) : undefined} />
            {rating && <span className={`sch-chip-status ${s.profile?.showReviews ? "on gold" : ""}`}>★ {rating} · {s.profile?.reviews.length}</span>}
          </div>
        </div>; })}
      {onAddStaff && <button type="button" className="iv-card sch-staff sch-add-staff" onClick={onAddStaff}><span className="sch-add-plus">＋</span><b>Add staff</b><small>Invite a team member, then connect their calendar</small></button>}
    </div>}

    {newAppt && realData && <NewAppointment data={realData} scope={scopeClientId} initial={newAppt} onClose={() => setNewAppt(null)} onSaved={async (msg) => { setNewAppt(null); setNote(msg); await load(); }} onCalendarsChanged={() => void load()} />}
    {catchUpOpen && !detail && !newAppt && <CatchUp data={data} scope={scopeClientId} onClose={() => setCatchUpOpen(false)} onChanged={() => void load()} />}
    {detail && <AppointmentDetail key={detail.id} data={data} scope={scopeClientId} booking={detail} onClose={() => setDetail(null)} onSaved={async (msg) => { setDetail(null); setNote(msg); await load(); }} />}
    {editGroup && <GroupEditor data={data} value={editGroup} busy={busy} clientName={clientName} onClose={() => setEditGroup(null)} onSave={async (g) => { const out = await act({ action: "saveGroup", group: g }, g.id ? "Booking page saved." : "Booking page created. Copy its link or embed code."); if (out) setEditGroup(null); }} onDelete={editGroup.id ? async () => { if (!(await appConfirm(`Delete the booking page “${editGroup.name}”? Its link will stop working (the calendars stay).`))) return; const out = await act({ action: "deleteGroup", id: editGroup.id }, "Booking page deleted."); if (out) setEditGroup(null); } : undefined} />}
    {share && <ShareModal item={share} onClose={() => setShare(null)} onCopied={(m) => setNote(m)} />}
    {editCal && <CalendarEditor data={data} value={editCal} busy={busy} onClose={() => setEditCal(null)} onSave={async (cal) => { const out = await act({ action: "saveCalendar", calendar: cal }, cal.id ? "Booking calendar saved." : "Booking calendar created. Copy its link or embed code to start taking bookings."); if (out) setEditCal(null); }} onDelete={editCal.id ? async () => { if (!(await appConfirm("Delete this booking calendar? Its booking link will stop working."))) return; const out = await act({ action: "deleteCalendar", id: editCal.id }, "Booking calendar deleted."); if (out) setEditCal(null); } : undefined} />}
    {editProfile && <Modal title={`${editProfile.name.split("|")[0].trim()}: booking profile`} wide onClose={() => { setEditProfile(null); void load(); }} footer={<button type="button" className="primary-button" onClick={() => { setEditProfile(null); void load(); }}>Done</button>}><StaffShowcaseEditor staffId={editProfile.id} scope={scopeClientId} staffName={editProfile.name} /></Modal>}
    {editAvail && <AvailabilityEditor staff={editAvail} busy={busy} onClose={() => setEditAvail(null)} onSave={async (v) => { if (sample || /^(s\d+|site-staff-\d+)$/.test(editAvail.id)) { setNote(`Sample: ${editAvail.name}'s hours changed (not saved — turn off Sample data to make real changes).`); setEditAvail(null); return; } const out = await act({ action: "saveAvailability", staffId: editAvail.id, ...v }, `${editAvail.name}'s availability saved.`); if (out) setEditAvail(null); }} />}
  </section>;
}

function embedUrl(url: string) { return url + (url.includes("?") ? "&" : "?") + "embed=1"; }
function embedCode(url: string, minHeight = 720) {
  const src = embedUrl(url);
  return `<iframe src="${src}" title="Book an appointment" style="width:100%;min-height:${minHeight}px;border:0;overflow:hidden" scrolling="no" loading="lazy"></iframe>\n<script>window.addEventListener("message",function(e){if(e.data&&e.data.type==="f2b-booking-height"){document.querySelectorAll('iframe[src^="${src}"]').forEach(function(f){f.style.height=(e.data.height+20)+"px"})}});</script>`;
}
function popupCode(url: string, text: string, color: string, mode: "float" | "inline") {
  const cfg = JSON.stringify({ u: embedUrl(url), t: text || "Book now", c: color || "#2563eb", f: mode === "float" }).replace(/</g, "\\u003c");
  return `<!-- Booking pop-up button -->\n<script>(function(o){var s=document.currentScript,b=document.createElement("button");b.type="button";b.textContent=o.t;b.style.cssText="background:"+o.c+";color:#fff;border:0;border-radius:999px;padding:14px 22px;font:700 15px/1 -apple-system,Segoe UI,Roboto,Arial,sans-serif;cursor:pointer;box-shadow:0 10px 28px rgba(0,0,0,.18)"+(o.f?";position:fixed;right:20px;bottom:20px;z-index:2147483000":"");function open(){var w=document.createElement("div");w.style.cssText="position:fixed;inset:0;z-index:2147483001;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:16px";var box=document.createElement("div");box.style.cssText="position:relative;width:100%;max-width:880px;height:min(92vh,860px);background:#fff;border-radius:18px;overflow:hidden;box-shadow:0 24px 70px rgba(0,0,0,.35)";var x=document.createElement("button");x.type="button";x.setAttribute("aria-label","Close");x.textContent="\\u00d7";x.style.cssText="position:absolute;top:8px;right:10px;z-index:2;width:36px;height:36px;border-radius:50%;border:0;background:#f1f5f9;font-size:22px;cursor:pointer";var f=document.createElement("iframe");f.src=o.u;f.title="Book an appointment";f.style.cssText="width:100%;height:100%;border:0";box.appendChild(x);box.appendChild(f);w.appendChild(box);function close(){w.remove();document.removeEventListener("keydown",esc)}function esc(e){if(e.key==="Escape")close()}x.onclick=close;w.onclick=function(e){if(e.target===w)close()};document.addEventListener("keydown",esc);document.body.appendChild(w)}b.onclick=open;if(o.f||!s||!s.parentNode)document.body.appendChild(b);else s.parentNode.insertBefore(b,s)})(${cfg});</script>`;
}
function linkButtonCode(url: string, text: string, color: string) {
  return `<a href="${url}" target="_blank" rel="noopener" style="display:inline-block;background:${color || "#2563eb"};color:#fff;text-decoration:none;border-radius:999px;padding:14px 22px;font:700 15px/1 -apple-system,Segoe UI,Roboto,Arial,sans-serif">${(text || "Book now").replace(/</g, "&lt;")}</a>`;
}

function ShareModal({ item, onClose, onCopied }: { item: { name: string; url: string; kind: "calendar" | "group"; color: string }; onClose: () => void; onCopied: (msg: string) => void }) {
  const [mode, setMode] = useState<"link" | "inline" | "popup" | "button">("link");
  const [text, setText] = useState("Book now");
  const [color, setColor] = useState(/^#[0-9a-f]{6}$/i.test(item.color) ? item.color : "#2563eb");
  const [placement, setPlacement] = useState<"float" | "inline">("float");
  const [height, setHeight] = useState(720);
  const [copied, setCopied] = useState(false);
  const code = mode === "link" ? item.url : mode === "inline" ? embedCode(item.url, height) : mode === "popup" ? popupCode(item.url, text, color, placement) : linkButtonCode(item.url, text, color);
  const copy = () => { void navigator.clipboard?.writeText(code); setCopied(true); window.setTimeout(() => setCopied(false), 1600); onCopied(mode === "link" ? `Link copied: ${item.url}` : "Embed code copied. Paste it into the website (an HTML / custom code block) where it should appear."); };
  const tabs: Array<[typeof mode, string, typeof Link2]> = [["link", "Link", Link2], ["inline", "Inline embed", Code2], ["popup", "Pop-up button", MousePointerClick], ["button", "Button link", Share2]];
  const help = mode === "link" ? "Send this in emails, WhatsApp, social bios or ads." : mode === "inline" ? "Shows the booking form right on the page. It resizes itself to fit, so there are no scroll bars." : mode === "popup" ? "Adds a button that opens the booking form in a pop-up over the page, without leaving the site." : "A plain styled button that opens the booking page in a new tab. Works in email builders and any site that blocks scripts.";
  return <Modal title={`Share “${item.name}”`} wide onClose={onClose} footer={<><a className="iv-btn" href={item.url} target="_blank" rel="noopener noreferrer">Preview page</a><span style={{ flex: 1 }} /><button type="button" className="secondary-button" onClick={onClose}>Close</button><button type="button" className="primary-button" onClick={copy}><Copy size={14} /> {copied ? "Copied" : mode === "link" ? "Copy link" : "Copy code"}</button></>}>
    <p className="iv-small sch-share-kind">{item.kind === "group" ? "Group: customers choose a service, then a team member and a time." : "Calendar: customers go straight to picking a time."}</p>
    <div className="iv-filters sch-share-tabs" role="tablist">{tabs.map(([k, l, Icon]) => <button key={k} type="button" role="tab" aria-selected={mode === k} className={mode === k ? "on" : ""} onClick={() => setMode(k)}><Icon size={15} strokeWidth={1.9} aria-hidden="true" />{l}</button>)}</div>
    {(mode === "popup" || mode === "button") && <div className="iv-grid sch-share-opts">
      <Field label="Button text"><input value={text} maxLength={40} onChange={(e) => setText(e.target.value)} /></Field>
      <Field label="Button colour"><div className="sch-share-color"><input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Button colour" /><input value={color} maxLength={7} onChange={(e) => setColor(e.target.value)} /></div></Field>
      {mode === "popup" && <Field label="Where the button sits"><select value={placement} onChange={(e) => setPlacement(e.target.value as "float" | "inline")}><option value="float">Floating, bottom-right of every page</option><option value="inline">In the page, where the code is pasted</option></select></Field>}
    </div>}
    {mode === "inline" && <div className="iv-grid sch-share-opts"><Field label="Starting height" hint="It grows to fit once loaded"><select value={height} onChange={(e) => setHeight(Number(e.target.value))}>{[560, 640, 720, 820, 960].map((h) => <option key={h} value={h}>{h}px</option>)}</select></Field></div>}
    {(mode === "popup" || mode === "button") && <div className="sch-share-preview"><small className="iv-small">Preview</small><span style={{ background: color }}>{text || "Book now"}</span></div>}
    <p className="iv-small">{help}</p>
    <button type="button" className={`sch-share-codebox${copied ? " copied" : ""}`} onClick={copy} title="Click to copy"><textarea className="sch-share-code" readOnly value={code} rows={mode === "link" ? 2 : 7} tabIndex={-1} spellCheck={false} /><span className="sch-share-copytag"><Copy size={12} /> {copied ? "Copied!" : "Click to copy"}</span></button>
  </Modal>;
}

function blankCalendar(data: Data): Partial<Calendar> {
  return { name: "", kind: "service", clientId: data.scope || "", durationMin: 60, bufferBefore: 0, bufferAfter: 15, slotInterval: 30, minNoticeMin: 240, maxDaysAhead: 60, dailyLimit: 0, locationType: "onsite", locationDetail: "", price: 0, currency: "EUR", color: "#2563eb", assignMode: "customer_pick", staffIds: data.meId ? [data.meId] : [], questions: [{ id: "address", label: "Address / Eircode", required: true }], confirmationMessage: "", redirectUrl: "", active: true };
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) { return <label>{label}{children}{hint && <small className="iv-hint">{hint}</small>}</label>; }

/** Picture picker: upload to the account's Media Library, or remove. */
function ImagePick({ value, scope, onChange }: { value: string; scope: string; onChange: (url: string) => void }) {
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const pick = async (file?: File) => { if (!file) return; if (!file.type.startsWith("image/")) { void appAlert("Choose an image (JPG, PNG or WebP)."); return; } setBusy(true); try { onChange((await uploadToMedia(file, scope, "Booking pages")).url); } catch (e) { void appAlert(e instanceof Error ? e.message : "The upload failed."); } finally { setBusy(false); } };
  return <span className="sch-img-pick">{value ? <img src={value} alt="" /> : <i><ImagePlus size={16} /></i>}<button type="button" className="iv-btn" disabled={busy} onClick={() => ref.current?.click()}>{busy ? "Uploading…" : value ? "Change" : "Upload"}</button>{value && <button type="button" className="iv-btn" onClick={() => onChange("")}>Remove</button>}<input ref={ref} type="file" accept="image/*" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} /></span>;
}

/** Booking page editor: name, own link, intro, which services (calendars) and a picture for each. */
function GroupEditor({ data, value, busy, clientName, onClose, onSave, onDelete }: { data: Data; value: Partial<BookingGroup>; busy: boolean; clientName: (id: string) => string; onClose: () => void; onSave: (g: Partial<BookingGroup>) => void; onDelete?: () => void }) {
  const [g, setG] = useState<Partial<BookingGroup>>(value);
  const set = (p: Partial<BookingGroup>) => setG((x) => ({ ...x, ...p }));
  const account = g.clientId ?? data.scope ?? "";
  const pool = data.calendars.filter((c) => (c.clientId || "") === account);
  const chosen = g.calendarIds || [];
  const toggle = (id: string, on: boolean) => set({ calendarIds: on ? [...chosen, id] : chosen.filter((x) => x !== id) });
  const move = (id: string, d: number) => { const i = chosen.indexOf(id), j = i + d; if (i < 0 || j < 0 || j >= chosen.length) return; const next = [...chosen]; [next[i], next[j]] = [next[j], next[i]]; set({ calendarIds: next }); };
  const ordered = [...chosen.map((id) => pool.find((c) => c.id === id)).filter(Boolean) as Calendar[], ...pool.filter((c) => !chosen.includes(c.id))];
  return <Modal title={g.id ? "Edit booking page" : "New booking page"} wide onClose={onClose} footer={<>{onDelete && <button type="button" className="iv-btn danger" onClick={onDelete}><Trash2 size={13} /> Delete</button>}<span style={{ flex: 1 }} /><button type="button" className="secondary-button" onClick={onClose}>Cancel</button><button type="button" className="primary-button" disabled={busy || !chosen.length || !(g.name || "").trim()} onClick={() => onSave(g)}>{busy ? "Saving…" : "Save booking page"}</button></>}>
    <div className="iv-grid">
      <Field label="Page title"><input value={g.name || ""} maxLength={120} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Book a roofing appointment" autoFocus /></Field>
      <Field label="Link" hint="Pick your own, e.g. book-pro-roofers"><div className="sch-slug"><span>{data.publicBase.replace(/^https?:\/\//, "")}</span><input value={g.slug || ""} onChange={(e) => set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 60) })} placeholder="made from the title" /></div></Field>
      {data.scope === null && !g.id && <Field label="Account"><select value={account} onChange={(e) => set({ clientId: e.target.value, calendarIds: data.calendars.filter((c) => (c.clientId || "") === e.target.value && c.active).map((c) => c.id) })}><option value="">Agency (F2B)</option>{data.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
      {g.id && data.scope === null && <Field label="Account"><input value={clientName(account)} disabled /></Field>}
    </div>
    <Field label="Intro (optional)"><textarea rows={2} maxLength={1500} value={g.intro || ""} onChange={(e) => set({ intro: e.target.value })} placeholder="A line above the services, e.g. Pick what you need and we'll confirm straight away." /></Field>
    <div className="sch-group-cals"><b>Services on this page</b><small className="iv-small">Tick the calendars to show, in the order customers will see them. Each one keeps its own staff, hours and length.</small>
      {ordered.map((c) => { const on = chosen.includes(c.id); return <div key={c.id} className={`sch-group-cal${on ? " on" : ""}`}>
        <label className="iv-check"><input type="checkbox" checked={on} onChange={(e) => toggle(c.id, e.target.checked)} /> <span className="sch-dot" style={{ background: c.color }} /> <b>{c.name}</b> <small>{c.durationMin} min{c.active ? "" : " · off"}</small></label>
        {on && <><ImagePick value={(g.images || {})[c.id] || c.image || ""} scope={account} onChange={(url) => set({ images: { ...(g.images || {}), [c.id]: url } })} /><span className="sch-group-order"><button type="button" className="iv-btn" aria-label="Move up" onClick={() => move(c.id, -1)}>↑</button><button type="button" className="iv-btn" aria-label="Move down" onClick={() => move(c.id, 1)}>↓</button></span></>}
      </div>; })}
      {!pool.length && <p className="iv-small">This account has no booking calendars yet.</p>}
    </div>
    <Field label="Status"><label className="iv-check"><input type="checkbox" checked={g.active !== false} onChange={(e) => set({ active: e.target.checked })} /> Taking bookings</label></Field>
  </Modal>;
}

function CalendarEditor({ data, value, busy, onClose, onSave, onDelete }: { data: Data; value: Partial<Calendar>; busy: boolean; onClose: () => void; onSave: (c: Partial<Calendar>) => void; onDelete?: () => void }) {
  const [c, setC] = useState<Partial<Calendar>>(value);
  const set = (p: Partial<Calendar>) => setC((x) => ({ ...x, ...p }));
  const questions = c.questions || [];
  const staffPool = data.staff;
  return <Modal title={c.id ? "Edit booking calendar" : "New booking calendar"} wide onClose={onClose} footer={<>{onDelete && <button type="button" className="iv-btn danger" onClick={onDelete}><Trash2 size={13} /> Delete</button>}<span style={{ flex: 1 }} /><button type="button" className="secondary-button" onClick={onClose}>Cancel</button><button type="button" className="primary-button" disabled={busy || !String(c.name || "").trim()} onClick={() => onSave(c)}>{busy ? "Saving…" : "Save"}</button></>}>
    <div className="iv-grid">
      <Field label="Name"><input value={c.name || ""} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Free roof survey" maxLength={120} autoFocus /></Field>
      <Field label="Type"><select value={c.kind} onChange={(e) => set({ kind: e.target.value as Calendar["kind"] })}><option value="service">Service appointment</option><option value="consultation">Consultation</option></select></Field>
      {data.scope === null && !c.id ? <Field label="Account"><select value={c.clientId || ""} onChange={(e) => set({ clientId: e.target.value })}><option value="">Agency (F2B)</option>{data.clients.map((cl) => <option key={cl.id} value={cl.id}>{cl.name}</option>)}</select></Field> : <Field label="Colour"><input type="color" value={c.color || "#2563eb"} onChange={(e) => set({ color: e.target.value })} /></Field>}
    </div>
    <div className="iv-grid">
      <Field label="Booking link" hint="Your own link, e.g. free-roof-survey"><div className="sch-slug"><span>{data.publicBase.replace(/^https?:\/\//, "")}</span><input value={c.slug || ""} onChange={(e) => set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 60) })} placeholder="made from the name" /></div></Field>
      <Field label="Service picture" hint="Shown on booking pages"><ImagePick value={c.image || ""} scope={c.clientId || data.scope || ""} onChange={(image) => set({ image })} /></Field>
    </div>
    <Field label="Description (shown on the booking page)"><textarea rows={2} value={c.description || ""} onChange={(e) => set({ description: e.target.value })} maxLength={1500} placeholder="What happens at this appointment?" /></Field>
    <h3 className="sch-h3">Timing</h3>
    <div className="iv-grid">
      <Field label="Length (minutes)"><input type="number" min={5} max={720} value={c.durationMin ?? 60} onChange={(e) => set({ durationMin: Number(e.target.value) })} /></Field>
      <Field label="Buffer before (min)" hint="Prep / travel time blocked before"><input type="number" min={0} max={240} value={c.bufferBefore ?? 0} onChange={(e) => set({ bufferBefore: Number(e.target.value) })} /></Field>
      <Field label="Buffer after (min)" hint="Wrap-up / travel time blocked after"><input type="number" min={0} max={240} value={c.bufferAfter ?? 0} onChange={(e) => set({ bufferAfter: Number(e.target.value) })} /></Field>
      <Field label="Start times every"><select value={c.slotInterval ?? 30} onChange={(e) => set({ slotInterval: Number(e.target.value) })}>{[15, 20, 30, 45, 60, 90, 120].map((n) => <option key={n} value={n}>{n} minutes</option>)}</select></Field>
      <Field label="Minimum notice"><select value={c.minNoticeMin ?? 240} onChange={(e) => set({ minNoticeMin: Number(e.target.value) })}>{[[0, "None"], [60, "1 hour"], [120, "2 hours"], [240, "4 hours"], [720, "12 hours"], [1440, "1 day"], [2880, "2 days"], [10080, "1 week"]].map(([n, l]) => <option key={n} value={n}>{l}</option>)}</select></Field>
      <Field label="Bookable up to (days ahead)"><input type="number" min={1} max={365} value={c.maxDaysAhead ?? 60} onChange={(e) => set({ maxDaysAhead: Number(e.target.value) })} /></Field>
      <Field label="Max bookings per day" hint="0 = no limit"><input type="number" min={0} max={100} value={c.dailyLimit ?? 0} onChange={(e) => set({ dailyLimit: Number(e.target.value) })} /></Field>
      <Field label="Location"><select value={c.locationType} onChange={(e) => set({ locationType: e.target.value as Calendar["locationType"] })}><option value="onsite">On-site at the customer's address</option><option value="phone">Phone call</option><option value="video">Video call (Google Meet)</option><option value="office">At our office</option></select></Field>
      <Field label={c.locationType === "office" ? "Office address" : c.locationType === "phone" ? "Who calls who?" : "Location note"}><input value={c.locationDetail || ""} onChange={(e) => set({ locationDetail: e.target.value })} maxLength={300} placeholder={c.locationType === "phone" ? "We'll call you" : c.locationType === "office" ? "Unit 4, Galway" : "Optional"} /></Field>
      <Field label="Price (optional)" hint="Shown on the booking page and set as the deal value"><input type="number" min={0} step="0.01" value={c.price ?? 0} onChange={(e) => set({ price: Number(e.target.value) })} /></Field>
      <Field label="Deposit to book (optional)" hint={(c.deposit || 0) > 0 ? `Customers pay ${c.currency || "EUR"} ${c.deposit} online when they book${c.clientId ? " — into this business's own Stripe (Launchpad → Stripe)" : ""}. It comes off the price.` : "Leave at 0 for no deposit. Taken online when someone books."}><input type="number" min={0} max={(c.price || 0) > 0 ? c.price : undefined} step="0.01" value={c.deposit ?? 0} onChange={(e) => set({ deposit: Number(e.target.value) })} /></Field>
    </div>
    <h3 className="sch-h3">Who takes these bookings</h3>
    <Field label="How people are assigned"><select value={c.assignMode} onChange={(e) => set({ assignMode: e.target.value as Calendar["assignMode"] })}><option value="customer_pick">Customer picks the person (or “Anyone available”)</option><option value="round_robin">Auto-assign: least busy person first</option><option value="collective">Everyone together (only times when all are free)</option></select></Field>
    <div className="sch-staff-pick">{staffPool.map((s) => { const on = (c.staffIds || []).includes(s.id); return <button key={s.id} type="button" className={on ? "on" : ""} aria-pressed={on} onClick={() => set({ staffIds: on ? (c.staffIds || []).filter((x) => x !== s.id) : [...(c.staffIds || []), s.id] })}><Avatar person={s} size={30} /><span><b>{s.name}</b><small>{s.role}</small></span></button>; })}</div>
    <h3 className="sch-h3">Booking form questions</h3>
    <div className="sch-questions">{questions.map((q, i) => <div key={i} className="sch-q">
      <input value={q.label} onChange={(e) => set({ questions: questions.map((x, j) => j === i ? { ...x, label: e.target.value } : x) })} placeholder="Question" maxLength={140} />
      <select value={q.type || "text"} onChange={(e) => set({ questions: questions.map((x, j) => j === i ? { ...x, type: e.target.value as Question["type"] } : x) })}><option value="text">Short answer</option><option value="textarea">Long answer</option><option value="select">Dropdown</option></select>
      {q.type === "select" && <input value={(q.options || []).join(", ")} onChange={(e) => set({ questions: questions.map((x, j) => j === i ? { ...x, options: e.target.value.split(",").map((o) => o.trim()) } : x) })} placeholder="Options, comma separated" />}
      <label className="iv-check iv-small"><input type="checkbox" checked={Boolean(q.required)} onChange={(e) => set({ questions: questions.map((x, j) => j === i ? { ...x, required: e.target.checked } : x) })} /> Required</label>
      <button type="button" className="iv-btn danger" aria-label="Remove question" onClick={() => set({ questions: questions.filter((_, j) => j !== i) })}><Trash2 size={13} /></button></div>)}
      <button type="button" className="iv-btn" onClick={() => set({ questions: [...questions, { id: `q${Date.now().toString(36)}`, label: "", required: false, type: "text" }] })}><Plus size={13} /> Add question</button></div>
    <h3 className="sch-h3">After booking</h3>
    <div className="iv-grid">
      <Field label="Confirmation message" hint="Shown on screen and in the confirmation email"><textarea rows={2} value={c.confirmationMessage || ""} onChange={(e) => set({ confirmationMessage: e.target.value })} maxLength={1000} placeholder="Thanks! We'll text you the day before." /></Field>
      <Field label="Thank-you page (optional)" hint="Send people to this https:// page so conversions can be tracked"><input value={c.redirectUrl || ""} onChange={(e) => set({ redirectUrl: e.target.value })} placeholder="https://client.ie/thank-you" maxLength={500} /></Field>
      <Field label="Status"><label className="iv-check"><input type="checkbox" checked={c.active !== false} onChange={(e) => set({ active: e.target.checked })} /> Taking bookings</label></Field>
    </div>
    <p className="iv-small">Bookings create or update the contact in this account's CRM, move their deal to the “Appointment booked” stage (or the first open stage), and can trigger Automations.</p>
  </Modal>;
}

/** Booking colour: the staff member's own calendar colour when set (Staff & availability → Edit), else the calendar's. */
const STAFF_COLOURS = ["#2563eb", "#16a34a", "#dc2626", "#9333ea", "#ea580c", "#0891b2", "#db2777", "#ca8a04", "#111827", "#64748b"];
let staffColourMap = new Map<string, string>();
function bookingColour(b: { staffIds: string[] }, cal: { color?: string } | undefined, fallback = "#2563eb") { for (const id of b.staffIds) { const c = staffColourMap.get(id); if (c) return c; } return cal?.color || fallback; }
type HoursValue = { weekly: Partial<Record<DayKey, Window[]>>; blocked: string[]; dailyLimit: number; timezone: string; color?: string };
function HoursForm({ staff, onChange }: { staff: Staff; onChange: (v: HoursValue) => void }) {
  const [weekly, setWeekly] = useState<Partial<Record<DayKey, Window[]>>>(staff.weekly || {});
  const [blocked, setBlocked] = useState<string[]>(staff.blocked || []);
  const [limit, setLimit] = useState(staff.dailyLimit || 0);
  const [tz, setTz] = useState(staff.timezone || "Europe/Dublin");
  const [off, setOff] = useState("");
  const [color, setColor] = useState(staff.profile?.color || "");
  useEffect(() => { onChange({ weekly, blocked, dailyLimit: limit, timezone: tz, color }); }, [weekly, blocked, limit, tz, color]); // eslint-disable-line react-hooks/exhaustive-deps
  const setDay = (k: DayKey, w: Window[]) => setWeekly((x) => ({ ...x, [k]: w }));
  const today = ymd(new Date());
  return <>
    <div className="sch-weekly">{DAY_LIST.map(([k, l]) => { const w = weekly[k] || []; return <div key={k} className={`sch-wrow${w.length ? "" : " off"}`}>
      <label className="iv-check"><input type="checkbox" checked={w.length > 0} onChange={(e) => setDay(k, e.target.checked ? [["09:00", "17:00"]] : [])} /> <b>{l}</b></label>
      <div className="sch-windows">{w.length ? w.map((win, i) => <span key={i} className="sch-win"><input type="time" value={win[0]} onChange={(e) => setDay(k, w.map((x, j) => j === i ? [e.target.value, x[1]] : x))} /> – <input type="time" value={win[1]} onChange={(e) => setDay(k, w.map((x, j) => j === i ? [x[0], e.target.value] : x))} />{i > 0 && <button type="button" className="iv-btn danger" aria-label="Remove time block" onClick={() => setDay(k, w.filter((_, j) => j !== i))}>✕</button>}</span>) : <span className="iv-small">Unavailable</span>}
        {w.length > 0 && w.length < 4 && <button type="button" className="iv-btn" title="Add another time block (e.g. after lunch)" onClick={() => setDay(k, [...w, [w[w.length - 1][1] < "17:00" ? w[w.length - 1][1] : "13:00", "17:00"]])}><Plus size={12} /></button>}</div>
    </div>; })}</div>
    <div className="sch-colour-row"><b>Calendar colour</b><div className="sch-colours" role="radiogroup" aria-label="Calendar colour">{STAFF_COLOURS.map((c) => <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={`Colour ${c}`} className={color === c ? "on" : ""} style={{ background: c }} onClick={() => setColor(color === c ? "" : c)} />)}<label className="sch-colour-custom" title="Custom colour"><input type="color" value={color || "#2563eb"} onChange={(e) => setColor(e.target.value)} /></label></div><small className="iv-small">{color ? "Their appointments show in this colour on the calendar." : "No colour: appointments use the booking calendar's colour."}</small></div>
    <div className="iv-grid sch-hours-extra">
      <Field label="Max appointments per day" hint="0 = no limit"><input type="number" min={0} max={100} value={limit} onChange={(e) => setLimit(Number(e.target.value))} /></Field>
      <Field label="Time zone"><select value={tz} onChange={(e) => setTz(e.target.value)}>{["Europe/Dublin", "Europe/London", "Europe/Madrid", "Europe/Paris", "America/New_York", "Australia/Sydney"].map((z) => <option key={z} value={z}>{z.replace("_", " ")}</option>)}</select></Field>
      <Field label="Add a day off"><span className="sch-inline"><input type="date" min={today} value={off} onChange={(e) => setOff(e.target.value)} /><button type="button" className="iv-btn" disabled={!off} onClick={() => { if (off && !blocked.includes(off)) setBlocked([...blocked, off].sort()); setOff(""); }}>Add</button></span></Field>
    </div>
    {blocked.filter((d) => d >= today).length > 0 && <div className="sch-chips">{blocked.filter((d) => d >= today).map((d) => <span key={d} className="sch-chip">{new Date(`${d}T12:00:00`).toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short" })}<button type="button" aria-label={`Remove ${d}`} onClick={() => setBlocked(blocked.filter((x) => x !== d))}>✕</button></span>)}</div>}
  </>;
}

function AvailabilityEditor({ staff, busy, onClose, onSave }: { staff: Staff; busy: boolean; onClose: () => void; onSave: (v: HoursValue) => void }) {
  const [value, setValue] = useState<HoursValue | null>(null);
  return <Modal title={`${staff.name}: hours & days off`} onClose={onClose} footer={<><button type="button" className="secondary-button" onClick={onClose}>Cancel</button><button type="button" className="primary-button" disabled={busy || !value} onClick={() => value && onSave(value)}>{busy ? "Saving…" : "Save"}</button></>}>
    <HoursForm staff={staff} onChange={setValue} />
    <p className="iv-small">Times already busy in a connected Google Calendar are blocked automatically.</p>
  </Modal>;
}

function SlotPicker({ data, scope, calendarId, staffIds, date, exclude, value, onPick }: { data: Data; scope: string; calendarId: string; staffIds: string[]; date: string; exclude?: string; value: string; onPick: (s: Slot) => void }) {
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!calendarId || !date) return;
    let live = true; setSlots(null); setErr("");
    const staffQ = staffIds.length === 1 ? `&staffId=${encodeURIComponent(staffIds[0])}` : "";
    api<{ slots: Slot[] }>(scope, undefined, `&view=slots&calendarId=${encodeURIComponent(calendarId)}&date=${date}${staffQ}${exclude ? `&exclude=${encodeURIComponent(exclude)}` : ""}`).then((r) => { if (live) setSlots(staffIds.length > 1 ? r.slots.filter((s) => staffIds.every((id) => s.staffIds.includes(id))) : r.slots); }).catch((e) => { if (live) setErr(errText(e, "Couldn't load free times.")); });
    return () => { live = false; };
  }, [scope, calendarId, staffIds.join(","), date, exclude]); // eslint-disable-line react-hooks/exhaustive-deps
  void data;
  if (err) return <div className="iv-error">{err}</div>;
  if (!slots) return <div className="iv-small">Finding free times…</div>;
  if (!slots.length) return <div className="iv-small sch-noslots">No free times that day{staffIds.length ? " for the people selected" : ""}. Try another day, or pick any time below.</div>;
  return <div className="sch-times">{slots.map((s) => <button key={s.start} type="button" className={value === s.start ? "on" : ""} onClick={() => onPick(s)}>{time(s.start)}</button>)}</div>;
}

type ApptDraft = { date: string; time: string; durationMin?: number; images?: string[]; calendarId?: string; staffIds?: string[]; name?: string; email?: string; phone?: string; notes?: string };

function NewAppointment({ data, scope, initial, onClose, onSaved, onCalendarsChanged }: { data: Data; scope: string; initial: ApptDraft; onClose: () => void; onSaved: (msg: string) => void; onCalendarsChanged: () => void }) {
  const [calendars, setCalendars] = useState<Calendar[]>(data.calendars);
  const [calendarId, setCalendarId] = useState(initial.calendarId || data.calendars.find((c) => c.active)?.id || data.calendars[0]?.id || "");
  const cal = calendars.find((c) => c.id === calendarId);
  const [staffIds, setStaffIds] = useState<string[]>(initial.staffIds || []);
  const [date, setDate] = useState(initial.date || ymd(new Date()));
  const [slot, setSlot] = useState("");
  const [custom, setCustom] = useState(Boolean(initial.time));
  const [customTime, setCustomTime] = useState(initial.time || "09:00");
  const [form, setForm] = useState({ name: initial.name || "", email: initial.email || "", phone: initial.phone || "", notes: initial.notes || "" });
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [location, setLocation] = useState("");
  const [duration, setDuration] = useState(initial.durationMin || 0); // 0 = the appointment type's own length
  const DURATION_PRESETS = [15, 20, 30, 45, ...Array.from({ length: 23 }, (_, i) => 60 + i * 30)]; // 15m–45m, then every half hour from 1h to 12h
  const [customDur, setCustomDur] = useState(() => !!initial.durationMin && ![15, 20, 30, 45].includes(initial.durationMin) && (initial.durationMin < 60 || initial.durationMin > 600 || initial.durationMin % 30 !== 0));
  const fmtDur = (m: number) => { const h = Math.floor(m / 60), r = m % 60; return h ? `${h} hr${r ? ` ${r} min` : h === 1 ? "" : "s"}` : `${r} min`; };
  const [price, setPrice] = useState("");
  const [images, setImages] = useState<string[]>(() => (initial.images || []).slice(0, 3));
  const [uploading, setUploading] = useState(0);
  const uploadImages = async (files: FileList | null) => {
    const list = [...(files || [])].filter((f) => f.type.startsWith("image/")).slice(0, 3 - images.length);
    for (const file of list) {
      setUploading((n) => n + 1);
      try {
        const q = new URLSearchParams({ scope: scope || "agency", folder: "Appointment photos", name: file.name.slice(0, 120) });
        const res = await fetch(`/api/media-library?${q}`, { method: "PUT", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file });
        const out = await res.json().catch(() => ({})) as { item?: { url: string }; error?: string };
        if (!res.ok || !out.item?.url) throw new Error(out.error || "Upload failed");
        setImages((cur) => [...cur, out.item!.url].slice(0, 3));
      } catch (e) { setErr(errText(e, "That image couldn't be uploaded.")); }
      finally { setUploading((n) => n - 1); }
    }
  };
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // No appointment types yet? Make a simple "General appointment" so booking always works.
  useEffect(() => {
    if (calendars.length) return;
    let live = true;
    api<{ calendar: Calendar }>(scope, { action: "quickCalendar" }).then((r) => { if (!live) return; setCalendars([r.calendar]); setCalendarId(r.calendar.id); onCalendarsChanged(); }).catch((e) => { if (live) setErr(errText(e, "Couldn't get booking ready.")); });
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const firstRender = useState(true);
  useEffect(() => { if (firstRender[0]) { firstRender[1](false); return; } setStaffIds([]); setSlot(""); }, [calendarId]); // eslint-disable-line react-hooks/exhaustive-deps
  const pool = data.staff.filter((s) => cal?.staffIds.includes(s.id) || custom || staffIds.includes(s.id));
  const days = Array.from({ length: 14 }, (_, i) => addDays(new Date(), i));
  const useAnyTime = () => { setCustom(true); if (!staffIds.length) setStaffIds(data.meId && data.staff.some((s) => s.id === data.meId) ? [data.meId] : data.staff[0] ? [data.staff[0].id] : []); };
  const showLocation = Boolean(cal) && !isStudioBusiness(data, cal) && !cal!.questions.some((q) => /address|eircode|location/i.test(q.label)) && cal!.locationType !== "video";
  const when = custom ? (customTime ? `${new Date(`${date}T12:00:00`).toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short" })} at ${customTime}` : "") : slot ? longDate(slot) : "";
  const save = async () => {
    setBusy(true); setErr("");
    try {
      const start = custom ? new Date(`${date}T${customTime}:00`).toISOString() : slot;
      if (!form.name.trim()) throw new Error("Add the customer's name.");
      if (!start) throw new Error("Pick a time.");
      if (custom && !staffIds.length) throw new Error("Choose who the appointment is with.");
      await api(scope, { action: "book", calendarId, start, staffIds, force: custom, ...form, answers, location: showLocation ? location : "", durationMin: duration || undefined, price: Number(price) || undefined, images, notify });
      onSaved(`Booked: ${form.name} · ${when}.`);
    } catch (e) { setErr(errText(e, "Couldn't book this appointment.")); }
    finally { setBusy(false); }
  };
  return <Modal title="New appointment" wide onClose={onClose} footer={<><span className="sch-foot-summary">{when ? <>📅 {when}</> : "Pick a time"}</span><span style={{ flex: 1 }} /><button type="button" className="secondary-button" onClick={onClose}>Cancel</button><button type="button" className="primary-button" disabled={busy || uploading > 0 || !form.name.trim() || !calendarId || (!custom && !slot)} onClick={() => void save()}>{busy ? "Booking…" : "Book appointment"}</button></>}>
    {err && <div className="iv-error" role="alert">{err}</div>}
    <h3 className="sch-h3">1 · Who's it for?</h3>
    <div className="iv-grid">
      <Field label="Name"><ContactSearch scope={scope} value={form.name} onChange={(name) => setForm({ ...form, name })} onPick={(c) => setForm({ ...form, name: c.name || form.name, phone: c.phone || form.phone, email: c.email || form.email })} /></Field>
      <Field label="Phone"><input type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} maxLength={40} /></Field>
      <Field label="Email"><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} maxLength={160} /></Field>
    </div>
    <h3 className="sch-h3">2 · What and with who?</h3>
    {!calendars.length ? <div className="iv-small">Getting things ready…</div> : <>
      <div className="sch-type-pick">{calendars.map((c) => <button key={c.id} type="button" className={c.id === calendarId ? "on" : ""} style={{ ["--c" as string]: c.color }} onClick={() => setCalendarId(c.id)}><b>{c.name}</b><small>{c.id === calendarId && duration ? (duration >= 60 ? `${duration / 60 % 1 ? (duration / 60).toFixed(1) : duration / 60} h` : `${duration} min`) : `${c.durationMin} min`}{data.scope === null && c.clientId ? ` · ${data.clients.find((x) => x.id === c.clientId)?.name || ""}` : ""}</small></button>)}</div>
      <div className="sch-staff-pick compact">
        {!custom && <button type="button" className={staffIds.length ? "" : "on"} aria-pressed={!staffIds.length} onClick={() => { setStaffIds([]); setSlot(""); }}><span className="sch-avatar" style={{ width: 26, height: 26, fontSize: 12 }}>★</span><span><b>{cal?.assignMode === "collective" ? "Everyone on this type" : "Anyone free"}</b></span></button>}
        {pool.map((s) => { const on = staffIds.includes(s.id); return <button key={s.id} type="button" className={on ? "on" : ""} aria-pressed={on} onClick={() => { setStaffIds(on ? staffIds.filter((x) => x !== s.id) : [...staffIds, s.id]); setSlot(""); }}><Avatar person={s} size={26} /><span><b>{s.name}</b></span></button>; })}
      </div>
      {staffIds.length > 1 && !custom && <div className="iv-small">They'll all be booked together, so only times when everyone is free are shown.</div>}
    </>}
    <h3 className="sch-h3">3 · When?</h3>
    <div className="sch-daystrip">{days.map((d) => { const k = ymd(d); return <button key={k} type="button" className={date === k ? "on" : ""} onClick={() => { setDate(k); setSlot(""); }}><small>{d.toLocaleDateString("en-IE", { weekday: "short" })}</small><b>{d.getDate()}</b><small>{d.toLocaleDateString("en-IE", { month: "short" })}</small></button>; })}
      <label className="sch-otherdate" title="Pick another date"><CalendarDays size={15} /><input type="date" aria-label="Other date" value={date} onChange={(e) => { setDate(e.target.value); setSlot(""); }} /></label></div>
    {custom ? <div className="sch-inline"><input type="time" aria-label="Time" value={customTime} onChange={(e) => setCustomTime(e.target.value)} /><button type="button" className="iv-btn" onClick={() => setCustom(false)}>Show free times instead</button></div>
      : cal ? <><SlotPicker data={data} scope={scope} calendarId={calendarId} staffIds={staffIds} date={date} value={slot} onPick={(s) => setSlot(s.start)} /><button type="button" className="sch-linkbtn" onClick={useAnyTime}>Need a time that isn't listed? Pick any time</button></> : null}
    {cal?.questions.length ? <><h3 className="sch-h3">Details</h3><div className="iv-grid">{cal.questions.map((q) => <Field key={q.id} label={q.label}>{q.type === "select" ? <select value={answers[q.id] || ""} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}><option value="">Choose…</option>{(q.options || []).map((o) => <option key={o}>{o}</option>)}</select> : <input value={answers[q.id] || ""} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} />}</Field>)}</div></> : null}
    {cal && <><h3 className="sch-h3">Length, price &amp; photos</h3><div className="iv-grid">
      <Field label="How long?"><select value={customDur ? -1 : duration} onChange={(e) => { const v = Number(e.target.value); if (v === -1) { setCustomDur(true); if (!duration) setDuration(cal.durationMin); } else { setCustomDur(false); setDuration(v); } }}><option value={0}>Default ({fmtDur(cal.durationMin)})</option>{DURATION_PRESETS.filter((m) => m !== cal.durationMin).map((m) => <option key={m} value={m}>{fmtDur(m)}</option>)}<option value={-1}>Custom…</option></select>
        {customDur && <div className="sch-inline sch-custom-dur"><input type="number" inputMode="numeric" min={0} max={12} aria-label="Hours" value={Math.floor((duration || cal.durationMin) / 60)} onChange={(e) => { const h = Math.max(0, Math.min(12, Math.floor(Number(e.target.value) || 0))); setDuration(Math.max(5, Math.min(720, h * 60 + ((duration || cal.durationMin) % 60)))); }} /><span>hrs</span><input type="number" inputMode="numeric" min={0} max={59} step={5} aria-label="Minutes" value={(duration || cal.durationMin) % 60} onChange={(e) => { const mm = Math.max(0, Math.min(59, Math.floor(Number(e.target.value) || 0))); setDuration(Math.max(5, Math.min(720, Math.floor((duration || cal.durationMin) / 60) * 60 + mm))); }} /><span>mins</span></div>}</Field>
      <Field label={`Price (${cal.currency || "EUR"})`}><input type="number" inputMode="decimal" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} placeholder={cal.price ? String(cal.price) : "Optional"} /></Field>
    </div>
    <div className="sch-appt-photos">{images.map((u) => <span key={u} className="sch-appt-photo"><img src={u} alt="" /><button type="button" aria-label="Remove photo" onClick={() => setImages(images.filter((x) => x !== u))}>×</button></span>)}
      {images.length < 3 && <label className="sch-appt-photo add">{uploading ? "Uploading…" : <><ImagePlus size={18} /><small>Add image</small></>}<input type="file" accept="image/*" multiple hidden onChange={(e) => { void uploadImages(e.target.files); e.target.value = ""; }} /></label>}</div></>}
    {showLocation && <Field label={cal!.locationType === "phone" ? "Location (optional)" : cal!.locationType === "office" ? "Location (leave blank for your office)" : "Location / site address"}><input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={300} placeholder={cal!.locationType === "office" ? cal!.locationDetail || "Your office" : "e.g. 12 Main St, Oranmore, H91 X2Y3"} /></Field>}
    <Field label="Notes (only your team sees these)"><textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} maxLength={2000} /></Field>
    {(form.email.trim() || !form.phone) && <label className="iv-check iv-small"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Email the customer a confirmation</label>}
  </Modal>;
}

function AppointmentDetail({ data, scope, booking, onClose, onSaved }: { data: Data; scope: string; booking: Booking; onClose: () => void; onSaved: (msg: string) => void }) {
  const cal = data.calendars.find((c) => c.id === booking.calendarId);
  const [staffIds, setStaffIds] = useState<string[]>(booking.staffIds);
  const [moving, setMoving] = useState(false);
  const [date, setDate] = useState(ymd(new Date(booking.start)));
  const [slot, setSlot] = useState("");
  const [custom, setCustom] = useState(false);
  const [customTime, setCustomTime] = useState(time(booking.start));
  const [notes, setNotes] = useState(booking.notes);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const live = booking.status === "booked";
  const send = async (body: Record<string, unknown>, msg: string) => {
    setBusy(true); setErr("");
    try { if (booking.id.startsWith("sample-")) { onSaved("Sample appointment — nothing was saved (turn off Sample data to make real changes)."); return; } await api(scope, { action: "updateBooking", id: booking.id, ...body }); onSaved(msg); }
    catch (e) { setErr(errText(e, "Couldn't update this appointment.")); }
    finally { setBusy(false); }
  };
  const staffChanged = staffIds.join(",") !== booking.staffIds.join(",");
  const [photos, setPhotos] = useState<string[]>(() => booking.answers.filter((a) => /^Photo/i.test(a.label) && /^(https:\/\/|\/media\/|\/api\/marketing-public\/media)/.test(a.value)).map((a) => a.value));
  const [zoom, setZoom] = useState<number | null>(null);
  const [uploading, setUploading] = useState(0);
  const isSample = booking.id.startsWith("sample-");
  const addPhotos = async (files: FileList | null) => {
    const list = [...(files || [])].filter((f) => f.type.startsWith("image/")).slice(0, 12 - photos.length);
    const urls: string[] = [];
    for (const file of list) {
      setUploading((n) => n + 1);
      try {
        if (isSample) { urls.push(URL.createObjectURL(file)); continue; }
        const q = new URLSearchParams({ scope: scope || "agency", folder: "Appointment photos", name: file.name.slice(0, 120) });
        const res = await fetch(`/api/media-library?${q}`, { method: "PUT", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file });
        const out = await res.json().catch(() => ({})) as { item?: { url: string }; error?: string };
        if (!res.ok || !out.item?.url) throw new Error(out.error || "Upload failed");
        urls.push(out.item.url);
      } catch (e) { setErr(errText(e, "A photo couldn't be uploaded.")); }
      finally { setUploading((n) => n - 1); }
    }
    if (!urls.length) return;
    setPhotos((cur) => [...cur, ...urls]);
    if (!isSample) { try { await api(scope, { action: "updateBooking", id: booking.id, addPhotos: urls }); } catch (e) { setErr(errText(e, "Couldn't save the photos.")); } }
  };
  const removePhoto = async (u: string) => {
    setPhotos((cur) => cur.filter((x) => x !== u));
    if (!isSample && !u.startsWith("blob:")) { try { await api(scope, { action: "updateBooking", id: booking.id, removePhoto: u }); } catch (e) { setErr(errText(e, "Couldn't remove the photo.")); } }
  };
  return <Modal title={`${cal?.name || "Appointment"} · ${booking.name}`} wide onClose={onClose}>
    {err && <div className="iv-error" role="alert">{err}</div>}
    <div className="sch-detail">
      <div><small>When</small><b>{longDate(booking.start)}–{time(booking.end)}</b></div>
      <div><small>Status</small><b className={`sch-status-text ${booking.status}`}>{STATUS_LABEL[booking.status]}</b></div>
      <div><small>Customer</small><b>{booking.name}</b>{booking.phone && <a href={`tel:${booking.phone}`}>{booking.phone}</a>}{booking.email && <a href={`mailto:${booking.email}`}>{booking.email}</a>}</div>
      <div><small>Where</small><b>{cal ? (cal.locationType === "onsite" ? "On-site" : cal.locationType === "video" ? "Google Meet" : cal.locationType === "phone" ? "Phone call" : "Office") : "—"}</b>{booking.meetLink && <a href={booking.meetLink} target="_blank" rel="noopener noreferrer">Join Meet</a>}</div>
      <div><small>Source</small><b>{booking.source === "public" ? "Online booking" : `Added by ${booking.createdBy || "team"}`}</b>{booking.channel && <span className="iv-small">{booking.channel}</span>}</div>
      {booking.answers.filter((a) => a.value && !/^Photo/i.test(a.label)).map((a) => <div key={a.label}><small>{a.label}</small><b>{a.value}</b></div>)}
    </div>
    <h3 className="sch-h3">Photos</h3>
    <div className="sch-appt-photos">{photos.map((u, i) => <span key={u} className="sch-appt-photo"><button type="button" className="sch-photo-open" aria-label="View photo" onClick={() => setZoom(i)}><img src={u} alt="" /></button><button type="button" aria-label="Remove photo" onClick={() => void removePhoto(u)}>×</button></span>)}
      {photos.length < 12 && <label className="sch-appt-photo add">{uploading ? "Uploading…" : <><ImagePlus size={18} /><small>Add photos</small></>}<input type="file" accept="image/*" multiple hidden onChange={(e) => { void addPhotos(e.target.files); e.target.value = ""; }} /></label>}</div>
    {zoom !== null && photos[zoom] && <div className="sch-lightbox" role="dialog" aria-modal="true" onMouseDown={(e) => { if (e.target === e.currentTarget) setZoom(null); }}><button type="button" className="sch-lb-close" aria-label="Close" onClick={() => setZoom(null)}>×</button>{photos.length > 1 && <button type="button" className="sch-lb-nav prev" aria-label="Previous" onClick={() => setZoom((zoom - 1 + photos.length) % photos.length)}>‹</button>}<img src={photos[zoom]} alt="" />{photos.length > 1 && <button type="button" className="sch-lb-nav next" aria-label="Next" onClick={() => setZoom((zoom + 1) % photos.length)}>›</button>}</div>}
    <h3 className="sch-h3">With</h3>
    <div className="sch-staff-pick compact">{data.staff.filter((s) => cal?.staffIds.includes(s.id) || staffIds.includes(s.id) || data.isAdmin).map((s) => { const on = staffIds.includes(s.id); return <button key={s.id} type="button" disabled={!live} className={on ? "on" : ""} aria-pressed={on} onClick={() => setStaffIds(on ? staffIds.filter((x) => x !== s.id) : [...staffIds, s.id])}><Avatar person={s} size={26} /><span><b>{s.name}</b></span></button>; })}</div>
    {live && staffChanged && <div className="iv-actions" style={{ justifyContent: "flex-start" }}><button type="button" className="primary-button" disabled={busy || !staffIds.length} onClick={() => void send({ staffIds }, "Appointment reassigned. Calendars updated.")}>Save new assignment</button><button type="button" className="iv-btn" onClick={() => setStaffIds(booking.staffIds)}>Undo</button></div>}
    {live && <>
      <h3 className="sch-h3">Reschedule</h3>
      {!moving ? <button type="button" className="iv-btn" onClick={() => setMoving(true)}><CalendarDays size={13} /> Pick a new time</button> : <>
        <div className="iv-grid"><Field label="New date"><input type="date" value={date} onChange={(e) => { setDate(e.target.value); setSlot(""); }} /></Field><Field label="Time"><label className="iv-check iv-small"><input type="checkbox" checked={custom} onChange={(e) => setCustom(e.target.checked)} /> Custom time</label>{custom && <input type="time" value={customTime} onChange={(e) => setCustomTime(e.target.value)} />}</Field></div>
        {!custom && <SlotPicker data={data} scope={scope} calendarId={booking.calendarId} staffIds={staffIds} date={date} exclude={booking.id} value={slot} onPick={(s) => setSlot(s.start)} />}
        <div className="iv-actions" style={{ justifyContent: "flex-start" }}><button type="button" className="primary-button" disabled={busy || (!custom && !slot)} onClick={() => void send({ start: custom ? new Date(`${date}T${customTime}:00`).toISOString() : slot, staffIds }, "Appointment moved. The customer has been emailed.")}>Move appointment</button></div>
      </>}
    </>}
    <Field label="Internal notes"><textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} /></Field>
    <footer>
      {notes !== booking.notes && <button type="button" className="iv-btn" disabled={busy} onClick={() => void send({ notes }, "Notes saved.")}>Save notes</button>}
      <span style={{ flex: 1 }} />
      {booking.status !== "cancelled" && Date.parse(booking.start) <= Date.now() + 3_600_000 && <>
        <button type="button" className="iv-btn ok" disabled={busy || booking.status === "completed"} onClick={() => void send({ status: "completed" }, "Marked as completed.")}>Completed</button>
        <button type="button" className="iv-btn danger" disabled={busy || booking.status === "no_show"} onClick={() => void send({ status: "no_show" }, "Marked as a no-show.")}>No-show</button></>}
      {live && <button type="button" className="iv-btn danger" disabled={busy} onClick={async () => { if ((await appConfirm("Cancel this appointment? The customer will be emailed."))) void send({ status: "cancelled" }, "Appointment cancelled."); }}>Cancel appointment</button>}
    </footer>
  </Modal>;
}

/** Small dashboard card: next appointments for the current account. */
export function SchedulingDashboardCard({ scopeClientId, onOpen }: { scopeClientId: string; onOpen: () => void }) {
  const [rows, setRows] = useState<Array<Booking & { calName: string; staffNames: string }> | null>(null);
  useEffect(() => {
    let live = true;
    const from = new Date(), to = addDays(from, 14);
    api<Data>(scopeClientId, undefined, `&from=${from.toISOString()}&to=${to.toISOString()}`).then((d) => {
      if (!live) return;
      const cals = new Map(d.calendars.map((c) => [c.id, c.name])), staff = new Map(d.staff.map((s) => [s.id, s.name]));
      setRows(d.bookings.filter((b) => b.status === "booked" && Date.parse(b.end) >= Date.now()).slice(0, 5).map((b) => ({ ...b, calName: cals.get(b.calendarId) || "", staffNames: b.staffIds.map((id) => staff.get(id)?.split(" ")[0]).filter(Boolean).join(", ") })));
    }).catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [scopeClientId]);
  if (rows === null || !rows.length) return null;
  return <div className="iv-card sch-dash"><div className="sch-dash-head"><b><CalendarDays size={15} /> Upcoming appointments</b><button type="button" className="iv-btn" onClick={onOpen}>Open Scheduling</button></div>
    {rows.map((b) => <button key={b.id} type="button" className="sch-dash-row" onClick={onOpen}><span className="sch-when"><b>{new Date(b.start).toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short" })}</b><small>{time(b.start)}</small></span><span className="sch-what"><b>{b.name}</b><small>{b.calName}{b.staffNames ? ` · ${b.staffNames}` : ""}</small></span></button>)}
  </div>;
}

type AiResult = { action: "calendar" | "appointment" | "hours" | "answer" | "clarify"; reply: string; options?: string[]; calendar?: Partial<Calendar>; appointment?: ApptDraft & { contactId?: string; address?: string }; hours?: Array<{ staffId: string; weekly: Partial<Record<DayKey, Window[]>>; daysOff: string[]; dailyLimit: number }> };
type AiTurn = { role: "user" | "ai"; text: string };
const AI_EXAMPLES = ["Free 60 min roof survey with Pat and Mick, customer picks who, 30 min travel buffer", "Book John Murphy 087 123 4567 for a survey Tuesday at 10am with Pat", "I work Mon–Thu 8 till 4, off on 24 and 26 December", "15 min discovery call for F2B on Google Meet, round robin"];

/** "Ask AI" — a short conversation: describe what you need, answer any questions, then create, edit or change the draft. */
function AiBar({ scope, data, onCalendar, onCreateCalendar, onAppointment, onHours }: { scope: string; data: Data; onCalendar: (c: Partial<Calendar>) => void; onCreateCalendar: (c: Partial<Calendar>) => Promise<boolean>; onAppointment: (a: ApptDraft) => void; onHours: (h: NonNullable<AiResult["hours"]>) => Promise<void> }) {
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [thread, setThread] = useState<AiTurn[]>([]);
  const [result, setResult] = useState<AiResult | null>(null);
  const [draft, setDraft] = useState<AiResult | null>(null); // last real draft, for "change something"
  const [err, setErr] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [placeholder] = useState(() => AI_EXAMPLES[Math.floor(Math.random() * AI_EXAMPLES.length)]);
  const [suggestions, setSuggestions] = useState<Array<{ label: string; prompt: string; why: string }> | null>(null);
  useEffect(() => { let live = true; api<{ suggestions: Array<{ label: string; prompt: string; why: string }> }>(scope, { action: "suggest" }).then((r) => { if (live) setSuggestions(r.suggestions || []); }).catch(() => { if (live) setSuggestions([]); }); return () => { live = false; }; }, [scope]);
  const reset = () => { setThread([]); setResult(null); setDraft(null); setPrompt(""); setFollowUp(""); setErr(""); };
  const ask = async (text: string, keepThread = true) => {
    const clean = text.trim();
    if (!clean) return;
    const history = keepThread ? thread : [];
    setBusy(true); setErr("");
    try {
      const out = await api<AiResult>(scope, { action: "ai", prompt: clean, history, draft: keepThread && draft ? { action: draft.action, calendar: draft.calendar, appointment: draft.appointment, hours: draft.hours } : undefined });
      setThread([...history, { role: "user", text: clean }, { role: "ai", text: out.reply }]);
      setResult(out);
      if (out.action === "calendar" || out.action === "appointment" || out.action === "hours") setDraft(out);
      setFollowUp("");
    } catch (e) { setErr(errText(e, "The AI couldn't help with that.")); }
    finally { setBusy(false); }
  };
  const staffName = (id: string) => data.staff.find((s) => s.id === id)?.name || "Someone";
  const finish = async (mode: "create" | "edit") => {
    if (!result) return;
    if (result.action === "calendar" && result.calendar) { if (mode === "edit") { onCalendar(result.calendar); reset(); } else { setBusy(true); const ok = await onCreateCalendar(result.calendar); setBusy(false); if (ok) reset(); } return; }
    if (result.action === "appointment" && result.appointment) { onAppointment(result.appointment); reset(); return; }
    if (result.action === "hours" && result.hours) { setBusy(true); await onHours(result.hours); setBusy(false); reset(); }
  };
  const started = thread.length > 0;
  return <div className="sch-ai">
    {!started && <form className="sch-ai-bar" onSubmit={(e) => { e.preventDefault(); void ask(prompt, false); }}>
      <span className="sch-ai-icon"><Sparkles size={18} /></span>
      <input value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={`Ask AI to set up or book anything… e.g. “${placeholder}”`} aria-label="Ask AI to set up or book anything" maxLength={1500} />
      <button type="submit" className="primary-button" disabled={busy || !prompt.trim()}>{busy ? "Thinking…" : "Ask AI"}</button>
    </form>}
    {!started && !prompt && !busy && (suggestions === null ? <div className="sch-ai-chips"><span className="iv-small">Checking recent conversations for people to book…</span></div>
      : suggestions.length ? <div className="sch-ai-suggest"><small><Sparkles size={12} /> Suggested from your conversations &amp; new leads</small><div className="sch-ai-chips">{suggestions.map((x) => <button key={x.label} type="button" className="suggested" title={x.why} onClick={() => { setPrompt(x.prompt); void ask(x.prompt, false); }}><b>{x.label}</b>{x.why && <span>{x.why}</span>}</button>)}</div></div>
      : <div className="sch-ai-chips">{AI_EXAMPLES.map((x) => <button key={x} type="button" onClick={() => { setPrompt(x); void ask(x, false); }}>{x}</button>)}</div>)}
    {started && <div className="sch-ai-chat">
      <div className="sch-ai-chat-head"><span className="sch-ai-icon"><Sparkles size={16} /></span><b>Scheduling assistant</b><button type="button" className="iv-btn" onClick={reset}>Start over</button></div>
      <div className="sch-ai-turns">{thread.map((t, i) => <div key={i} className={`sch-ai-turn ${t.role}`}>{t.text}</div>)}{busy && <div className="sch-ai-turn ai typing"><i /><i /><i /></div>}</div>
      {result && !busy && result.action === "clarify" && <>
        {!!result.options?.length && <div className="sch-ai-options">{result.options.map((o) => <button key={o} type="button" onClick={() => void ask(o)}>{o}</button>)}</div>}
      </>}
      {result && !busy && (result.action === "calendar" || result.action === "appointment" || result.action === "hours") && <div className="sch-ai-result">
        {result.action === "calendar" && result.calendar && <ul><li><b>{result.calendar.name}</b> · {result.calendar.durationMin} min · {result.calendar.kind === "consultation" ? "Consultation" : "Service"} · {result.calendar.locationType === "video" ? "Google Meet" : result.calendar.locationType === "phone" ? "Phone" : result.calendar.locationType === "office" ? "Office" : "On-site"}</li><li>With: {(result.calendar.staffIds || []).map(staffName).join(", ") || "nobody yet"} · {MODE_LABEL[result.calendar.assignMode || "customer_pick"]}</li>{(result.calendar.bufferBefore || result.calendar.bufferAfter) ? <li>Buffers: {result.calendar.bufferBefore || 0} min before, {result.calendar.bufferAfter || 0} min after</li> : null}{result.calendar.questions?.length ? <li>Asks: {result.calendar.questions.map((q) => q.label).join(" · ")}</li> : null}</ul>}
        {result.action === "appointment" && result.appointment && <ul><li><b>{result.appointment.name || "Customer"}</b>{result.appointment.contactId ? " (existing contact)" : " (new contact)"}{result.appointment.phone ? ` · ${result.appointment.phone}` : ""}{result.appointment.email ? ` · ${result.appointment.email}` : ""}</li>{result.appointment.address ? <li>Site: {result.appointment.address}</li> : null}<li>{new Date(`${result.appointment.date}T12:00:00`).toLocaleDateString("en-IE", { weekday: "long", day: "numeric", month: "long" })}{result.appointment.time ? ` at ${result.appointment.time}` : ""}{result.appointment.staffIds?.length ? ` · with ${result.appointment.staffIds.map(staffName).join(", ")}` : ""}</li></ul>}
        {result.action === "hours" && result.hours && <ul>{result.hours.map((h) => <li key={h.staffId}><b>{staffName(h.staffId)}</b>: {DAY_LIST.filter(([k]) => h.weekly[k]?.length).map(([k, l]) => `${l.slice(0, 3)} ${(h.weekly[k] || []).map((w) => w.join("–")).join(", ")}`).join(" · ") || "no change to hours"}{h.daysOff.length ? ` · off ${h.daysOff.join(", ")}` : ""}</li>)}</ul>}
        <div className="iv-actions" style={{ justifyContent: "flex-start" }}>
          <button type="button" className="primary-button" onClick={() => void finish("create")}>{result.action === "calendar" ? "Create now" : result.action === "appointment" ? "Choose time & book" : "Apply hours"}</button>
          {result.action === "calendar" && <button type="button" className="secondary-button" onClick={() => void finish("edit")}>Edit all details</button>}
        </div>
      </div>}
      {result?.action !== "answer" || started ? <form className="sch-ai-reply" onSubmit={(e) => { e.preventDefault(); void ask(followUp); }}>
        <input value={followUp} onChange={(e) => setFollowUp(e.target.value)} placeholder={result?.action === "clarify" ? "Type your answer…" : "Change something… e.g. “make it 30 min and add Mick”"} aria-label="Reply to the assistant" maxLength={800} disabled={busy} autoFocus />
        <button type="submit" className="primary-button" disabled={busy || !followUp.trim()}>Send</button>
      </form> : null}
    </div>}
    {err && <div className="iv-error" role="alert">{err}</div>}
  </div>;
}

/** Pops up on entry: asks about past appointments nobody has updated (showed / no-show / cancelled). */
function CatchUp({ data, scope, onClose, onChanged }: { data: Data; scope: string; onClose: () => void; onChanged: () => void }) {
  const [done, setDone] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [snoozed] = useState(() => { try { return sessionStorage.getItem("f2b-sched-catchup") === "later"; } catch { return false; } });
  const pending = data.bookings.filter((b) => b.status === "booked" && Date.parse(b.end) < Date.now() - 15 * 60_000 && !done.includes(b.id)).sort((a, b) => b.start.localeCompare(a.start));
  if (snoozed || !pending.length) return null;
  const b = pending[0];
  const cal = data.calendars.find((c) => c.id === b.calendarId);
  const staff = b.staffIds.map((id) => data.staff.find((s) => s.id === id)?.name.split(" ")[0]).filter(Boolean).join(" & ");
  const mark = async (status: string) => {
    setBusy(true); setErr("");
    try { await api(scope, { action: "updateBooking", id: b.id, status, notify: false }); setDone((d) => [...d, b.id]); onChanged(); }
    catch (e) { setErr(errText(e, "Couldn't update that appointment.")); }
    finally { setBusy(false); }
  };
  const later = () => { try { sessionStorage.setItem("f2b-sched-catchup", "later"); } catch { /* optional */ } onClose(); };
  return <div className="sch-catchup" role="dialog" aria-label="Appointment catch-up">
    <div className="sch-catchup-head"><span className="sch-star" aria-hidden="true">✦</span><div><b>Quick catch-up</b><small>{pending.length} past appointment{pending.length === 1 ? "" : "s"} still need{pending.length === 1 ? "s" : ""} an update</small></div><button type="button" className="iv-x" aria-label="Close" onClick={later}>✕</button></div>
    <p>Did <b>{b.name}</b> turn up for <b>{cal?.name || "their appointment"}</b> on {new Date(b.start).toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short" })} at {time(b.start)}{staff ? ` with ${staff}` : ""}?</p>
    {err && <div className="iv-error">{err}</div>}
    <div className="sch-catchup-actions">
      <button type="button" className="iv-btn ok" disabled={busy} onClick={() => void mark("completed")}>✓ Showed up</button>
      <button type="button" className="iv-btn danger" disabled={busy} onClick={() => void mark("no_show")}>No-show</button>
      <button type="button" className="iv-btn" disabled={busy} onClick={() => void mark("cancelled")}>It was cancelled</button>
      <button type="button" className="sch-linkbtn" onClick={() => setDone((d) => [...d, b.id])}>Skip</button>
    </div>
    <small className="iv-small">No-shows and completed visits can trigger your Automations (e.g. a review request).</small>
  </div>;
}

/** Reviews + photos customers see on the booking page. Used in the Team staff form and in Scheduling. Saves automatically. */
export function StaffShowcaseEditor({ staffId, scope = "", staffName = "" }: { staffId: string; scope?: string; staffName?: string }) {
  const [p, setP] = useState<StaffProfile | null>(null);
  const [status, setStatus] = useState("");
  const [paste, setPaste] = useState("");
  const [showPaste, setShowPaste] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [draft, setDraft] = useState<StaffReview>({ id: "", author: "", rating: 5, text: "", source: "Google", date: "" });
  const dirty = useState(0);
  useEffect(() => {
    if (!staffId) return;
    let live = true;
    api<{ profile: StaffProfile | null }>(scope, { action: "getProfile", staffId }).then((r) => { if (live) setP(r.profile || { showReviews: false, showPhotos: false, title: "", bio: "", reviews: [], photos: [] }); }).catch((e) => { if (live) setStatus(errText(e, "Couldn't load the profile.")); });
    return () => { live = false; };
  }, [staffId, scope]);
  useEffect(() => {
    if (!p || !dirty[0]) return;
    setStatus("Saving…");
    const t = window.setTimeout(() => { api(scope, { action: "saveProfile", staffId, profile: p }).then(() => setStatus("Saved ✓")).catch((e) => setStatus(errText(e, "Couldn't save."))); }, 700);
    return () => window.clearTimeout(t);
  }, [p]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!staffId) return <div className="sch-showcase"><div className="sch-showcase-head"><b>Booking profile</b></div><p className="iv-small">Save this person first, then you can add reviews and photos customers see when booking.</p></div>;
  if (!p) return <div className="sch-showcase"><p className="iv-small">{status || "Loading booking profile…"}</p></div>;
  const update = (patch: Partial<StaffProfile>) => { dirty[1](dirty[0] + 1); setP({ ...p, ...patch }); };
  const addReview = () => { if (!draft.author.trim() && !draft.text.trim()) return; update({ reviews: [{ ...draft, id: `rv${Date.now().toString(36)}` }, ...p.reviews] }); setDraft({ id: "", author: "", rating: 5, text: "", source: draft.source, date: "" }); };
  const importPaste = () => {
    // One review per line: Name | stars | review text | source (optional)
    const rows = paste.split(/\n+/).map((l) => l.trim()).filter(Boolean).map((line, i) => {
      const parts = line.split(/\s*[|\t]\s*/);
      const stars = Number((parts[1] || "").replace(/[^\d.]/g, "")) || (line.match(/★/g) || []).length || 5;
      return { id: `rv${Date.now().toString(36)}${i}`, author: parts[0] || "Customer", rating: Math.max(1, Math.min(5, Math.round(stars))), text: parts.slice(2, parts.length > 3 ? -1 : undefined).join(" ") || (parts.length === 1 ? "" : ""), source: parts.length > 3 ? parts[parts.length - 1] : "Google", date: "" };
    });
    if (rows.length) update({ reviews: [...rows, ...p.reviews].slice(0, 60), showReviews: true });
    setPaste(""); setShowPaste(false);
  };
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = [...files].filter((f) => f.type.startsWith("image/")).slice(0, 16 - p.photos.length);
    setUploading(list.length);
    const added: Array<{ url: string; caption: string }> = [];
    for (const file of list) {
      try {
        const q = new URLSearchParams({ scope: scope || "agency", folder: "Staff photos", name: file.name.slice(0, 120) });
        const res = await fetch(`/api/media-library?${q}`, { method: "PUT", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file });
        const out = await res.json().catch(() => ({})) as { item?: { url: string }; error?: string };
        if (!res.ok || !out.item?.url) throw new Error(out.error || "Upload failed");
        added.push({ url: out.item.url, caption: "" });
      } catch (e) { setStatus(errText(e, "A photo couldn't be uploaded.")); }
      setUploading((n) => n - 1);
    }
    if (added.length) update({ photos: [...p.photos, ...added], showPhotos: true });
  };
  const avg = p.reviews.length ? (p.reviews.reduce((n, r) => n + r.rating, 0) / p.reviews.length).toFixed(1) : "";
  return <div className="sch-showcase">
    <div className="sch-showcase-head"><b>Booking profile</b><small>What customers see when picking who to book</small><span className="sch-showcase-status">{status}</span></div>
    <div className="iv-grid"><Field label="Job title on booking page"><input value={p.title} onChange={(e) => update({ title: e.target.value })} maxLength={60} placeholder="e.g. Senior roofer" /></Field><Field label="Short intro (optional)"><input value={p.bio} onChange={(e) => update({ bio: e.target.value })} maxLength={400} placeholder="15 years fixing roofs across Galway" /></Field></div>
    <div className="sch-toggles">
      <label className="sch-toggle"><input type="checkbox" checked={p.showReviews} onChange={(e) => update({ showReviews: e.target.checked })} /><span /> <b>Show reviews</b>{avg && <small>★ {avg} · {p.reviews.length}</small>}</label>
      <label className="sch-toggle"><input type="checkbox" checked={p.showPhotos} onChange={(e) => update({ showPhotos: e.target.checked })} /><span /> <b>Show photos</b>{p.photos.length > 0 && <small>{p.photos.length}</small>}</label>
    </div>
    <ReviewLinkBar staffId={staffId} staffName={staffName || "this person"} scope={scope} />
    {p.showReviews && <div className="sch-showcase-block">
      <div className="sch-review-add">
        <input value={draft.author} onChange={(e) => setDraft({ ...draft, author: e.target.value })} placeholder="Customer name" maxLength={80} aria-label="Reviewer name" />
        <select value={draft.rating} onChange={(e) => setDraft({ ...draft, rating: Number(e.target.value) })} aria-label="Stars">{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{"★".repeat(n)}</option>)}</select>
        <select value={draft.source} onChange={(e) => setDraft({ ...draft, source: e.target.value })} aria-label="Where the review is from">{["Google", "Facebook", "Trustpilot", "Checkatrade", "Website", "Other"].map((x) => <option key={x}>{x}</option>)}</select>
        <textarea value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} placeholder="What they said" rows={2} maxLength={800} aria-label="Review text" />
        <div className="sch-inline"><button type="button" className="iv-btn" onClick={addReview} disabled={!draft.author.trim() && !draft.text.trim()}><Plus size={13} /> Add review</button><button type="button" className="sch-linkbtn" onClick={() => setShowPaste(!showPaste)}>Paste lots at once</button></div>
      </div>
      {showPaste && <div className="sch-paste"><textarea value={paste} onChange={(e) => setPaste(e.target.value)} rows={5} placeholder={"One per line:  Name | stars | review | source\nMary Burke | 5 | Pat fixed our leak the same day | Google\nTom Walsh | 5 | Brilliant job on the chimney"} /><button type="button" className="iv-btn" onClick={importPaste} disabled={!paste.trim()}>Import reviews</button></div>}
      {p.reviews.length > 0 && <ul className="sch-reviews">{p.reviews.map((r) => <li key={r.id}><div><b>{r.author || "Customer"}</b> <span className="sch-stars">{"★".repeat(r.rating)}<i>{"★".repeat(5 - r.rating)}</i></span>{r.source && <small>{r.source}</small>}</div>{r.text && <p>{r.text}</p>}<button type="button" className="iv-x" aria-label="Remove review" onClick={() => update({ reviews: p.reviews.filter((x) => x.id !== r.id) })}>✕</button></li>)}</ul>}
    </div>}
    {p.showPhotos && <div className="sch-showcase-block">
      <div className="sch-photos">{p.photos.map((ph, i) => <figure key={ph.url + i}><img src={ph.url} alt={ph.caption || ""} loading="lazy" /><input value={ph.caption} onChange={(e) => update({ photos: p.photos.map((x, j) => j === i ? { ...x, caption: e.target.value } : x) })} placeholder="Caption" maxLength={120} aria-label="Photo caption" /><button type="button" className="iv-x" aria-label="Remove photo" onClick={() => update({ photos: p.photos.filter((_, j) => j !== i) })}>✕</button></figure>)}
        {p.photos.length < 16 && <label className="sch-photo-add"><input type="file" accept="image/*" multiple onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />{uploading ? `Uploading ${uploading}…` : <><Plus size={18} /><span>Add photos</span></>}</label>}</div>
      <small className="iv-small">Photos are saved to the Media Library (Staff photos folder).</small>
    </div>}
  </div>;
}

/** "Request a review": a personal link per staff member, shared by copy / email / WhatsApp / text. */
export function ReviewLinkBar({ staffId, staffName, scope = "" }: { staffId: string; staffName: string; scope?: string }) {
  const [url, setUrl] = useState("");
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState("");
  const first = staffName.split("|")[0].trim().split(" ")[0] || "us";
  const load = async () => {
    setOpen(true); setErr("");
    if (url) return;
    try { setUrl((await api<{ url: string }>(scope, { action: "reviewLink", staffId })).url); } catch (e) { setErr(errText(e, "Couldn't create the review link.")); }
  };
  const message = `Hi! Thanks for choosing us. Would you mind leaving a quick review for ${first}? It takes 30 seconds: ${url}`;
  const copy = async () => { try { await navigator.clipboard.writeText(url); } catch { const t = document.createElement("textarea"); t.value = url; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove(); } setCopied(true); window.setTimeout(() => setCopied(false), 1800); };
  if (!open) return <button type="button" className="iv-btn" onClick={() => void load()}>⭐ Request a review</button>;
  return <div className="sch-revlink">
    <span className="sch-revlink-label">Review link for {first}</span>
    {err ? <span className="iv-error">{err}</span> : !url ? <span className="iv-small">Creating link…</span> : <>
      <code title={url}>{url.replace(/^https?:\/\//, "")}</code>
      <div className="sch-revlink-actions">
        <button type="button" className="iv-btn" onClick={() => void copy()}>{copied ? "✓ Copied" : "Copy link"}</button>
        <a className="iv-btn" href={`mailto:?subject=${encodeURIComponent(`Could you review ${first}?`)}&body=${encodeURIComponent(message)}`}>Email</a>
        <a className="iv-btn" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">WhatsApp</a>
        <a className="iv-btn" href={`sms:?&body=${encodeURIComponent(message)}`}>Text</a>
        <a className="iv-btn" href={url} target="_blank" rel="noopener noreferrer">Preview</a>
      </div>
      <small className="iv-small">Reviews left here appear on {first}'s booking profile straight away{""} and {first} gets an email.</small>
    </>}
  </div>;
}

/** Everything Scheduling-related for one person, shown inside the Team "edit staff" window. */
export function StaffSchedulingPanel({ staffId, staffName = "", scope = "" }: { staffId: string; staffName?: string; scope?: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [hours, setHours] = useState<HoursValue | null>(null);
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<"hours" | "sync" | "">("");
  const load = useCallback(async () => { try { setData(await api<Data>(scope, undefined, `&from=${new Date().toISOString()}&to=${addDays(new Date(), 1).toISOString()}`)); } catch (e) { setStatus(errText(e, "Scheduling couldn't load.")); } }, [scope]);
  useEffect(() => { if (staffId) void load(); }, [staffId, load]);
  if (!staffId) return <section className="sch-panel"><div className="sch-panel-head"><b>📅 Scheduling</b></div><p className="iv-small">Save this person first, then set their working hours, connect their calendar and add reviews & photos.</p></section>;
  const person = data?.staff.find((x) => x.id === staffId);
  const act = async (body: Record<string, unknown>, ok: string) => { setStatus("Saving…"); try { await api(scope, body); setStatus(ok); await load(); } catch (e) { setStatus(errText(e, "Couldn't save.")); } };
  return <section className="sch-panel">
    <div className="sch-panel-head"><b>📅 Scheduling</b><small>Hours, calendar sync, reviews and photos for bookings</small><span className="sch-showcase-status">{status}</span></div>
    {!data ? <p className="iv-small">{status || "Loading…"}</p> : !person ? <p className="iv-small">This person isn't bookable in this account (AI teammates and people without an email can't take appointments).</p> : <>
      <div className="sch-panel-row">
        <button type="button" className={`sch-panel-toggle${open === "hours" ? " on" : ""}`} onClick={() => setOpen(open === "hours" ? "" : "hours")}><Clock size={14} /> <b>Working hours &amp; days off</b><small>{DAY_LIST.filter(([k]) => person.weekly?.[k]?.length).length} days a week</small></button>
        <button type="button" className={`sch-panel-toggle${open === "sync" ? " on" : ""}`} onClick={() => setOpen(open === "sync" ? "" : "sync")}><CalendarDays size={14} /> <b>Calendar sync</b><small>{[person.google ? "Google" : "", person.ical ? person.ical.label : ""].filter(Boolean).join(" + ") || "Not connected"}{person.google || person.ical ? " connected" : ""}</small></button>
      </div>
      {open === "hours" && <div className="sch-panel-body"><HoursForm staff={person} onChange={setHours} /><div className="iv-actions" style={{ justifyContent: "flex-start" }}><button type="button" className="primary-button" disabled={!hours} onClick={() => hours && void act({ action: "saveAvailability", staffId, ...hours }, "Hours saved ✓")}>Save hours</button></div></div>}
      {open === "sync" && <div className="sch-panel-body sch-sync">
        <div><img src="https://www.gstatic.com/images/branding/product/1x/calendar_2020q4_48dp.png" alt="" width={18} height={18} /><span>{person.google ? <>Google: <b>{person.google}</b></> : "Google Calendar not connected"}</span>
          {person.canEdit && (person.google ? <button type="button" className="iv-btn danger" onClick={() => void act({ action: "disconnectGoogle", staffId }, "Google disconnected.")}>Disconnect</button> : data.googleAvailable ? <><a className="iv-btn" href={`/api/scheduling?${scopeQs(scope)}&connect=${encodeURIComponent(staffId)}`}>Connect</a><button type="button" className="iv-btn" onClick={() => { void navigator.clipboard?.writeText(`${window.location.origin}/api/scheduling?${scopeQs(scope)}&connect=${encodeURIComponent(staffId)}`); setStatus("Connect link copied ✓"); }}>Copy link</button></> : null)}</div>
        <IcalRow person={person} canEdit={Boolean(person.canEdit)} act={act} />
        <div><span>📅</span><span>Apple / Outlook calendar feed</span>{person.canEdit && (person.feedUrl ? <button type="button" className="iv-btn" onClick={() => { void navigator.clipboard?.writeText(person.feedUrl); setStatus("Feed link copied ✓"); }}>Copy feed link</button> : <button type="button" className="iv-btn" onClick={() => void act({ action: "createFeed", staffId }, "Feed link ready ✓")}>Create feed link</button>)}</div>
      </div>}
      <StaffShowcaseEditor staffId={staffId} scope={scope} staffName={staffName || person.name} />
    </>}
  </section>;
}

/** Dashboard panel for appointment-based businesses: staff selector, Day (appointments + availability) and Week calendar. */
/** Shown when a linked Google Calendar can only share its main calendar (connected before 24 Nov). */
function GoogleReconnectNote({ data, scope }: { data: Data | null; scope: string }) {
  const list = data?.googleReconnect || [];
  // A linked calendar that couldn't be read at all: say so (with the reason) instead of looking empty.
  const errors = Object.entries(data?.googleErrors || {}).filter(([id]) => !list.some((r) => r.staffId === id));
  if (!list.length && !errors.length) return null;
  const nameOf = (id: string) => (data?.staff.find((p) => p.id === id)?.name || "A teammate").split("|")[0].trim();
  const canFix = (id: string) => Boolean(data?.isAdmin || data?.meId === id);
  return <div className="sch-greconnect" role="status">{errors.map(([id, why]) => <span key={`e-${id}`}><b>{nameOf(id)}</b>’s Google Calendar couldn’t be read, so its appointments aren’t showing ({why.replace(/\.$/, "")}). {canFix(id) ? <a href={`/api/scheduling?connect=${encodeURIComponent(id)}${scope ? `&clientId=${encodeURIComponent(scope)}` : ""}`}>Reconnect Google Calendar →</a> : "Ask them to reconnect Google Calendar in Launchpad."}</span>)}{list.map((r) => <span key={r.staffId}><b>{r.name}</b>’s Google Calendar is only sharing its main calendar, so appointments on her other calendars aren’t showing. {r.canFix ? <a href={`/api/scheduling?connect=${encodeURIComponent(r.staffId)}${scope ? `&clientId=${encodeURIComponent(scope)}` : ""}`}>Reconnect Google Calendar →</a> : "Ask them to reconnect Google Calendar in Launchpad."}</span>)}</div>;
}

export function AppointmentsDashboard({ scopeClientId, onOpen, sample = false, clientName = "", periodStart = "", periodEnd = "", periodLabel = "", showStaffHours = false }: { scopeClientId: string; onOpen: () => void; sample?: boolean; clientName?: string; periodStart?: string; periodEnd?: string; periodLabel?: string; /** Staff hours & earnings only on the main Dashboard, never inside the Scheduling tab. */ showStaffHours?: boolean }) {
  const [realData, setData] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [view, setView] = useState<"day" | "week" | "month">(() => { try { const v = localStorage.getItem("f2b-dash-appt-view"); return v === "week" || v === "month" ? v : "day"; } catch { return "day"; } });
  const [staffId, setStaffId] = useState("");
  const [day, setDay] = useState(() => new Date());
  const week = mondayOf(day);
  const monthFirst = new Date(day.getFullYear(), day.getMonth(), 1); const gridStart = mondayOf(monthFirst); // month view: 6 weeks from the Monday on/before the 1st
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let live = true;
    const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const from = new Date(Math.min(addDays(week, -1).getTime(), monthStart.getTime(), addDays(gridStart, -1).getTime())), to = new Date(Math.max(addDays(week, 8).getTime(), addDays(new Date(), 8).getTime(), addDays(gridStart, 43).getTime()));
    api<Data>(scopeClientId, undefined, `&from=${from.toISOString()}&to=${to.toISOString()}`).then((d) => { if (live) { setData(d); setErr(""); } }).catch((e) => { if (live) setErr(errText(e, "Appointments couldn't load.")); });
    return () => { live = false; };
  }, [scopeClientId, ymd(week), ymd(gridStart), refresh]); // eslint-disable-line react-hooks/exhaustive-deps
  const [detail, setDetail] = useState<Booking | null>(null);
  const site = useSiteSample(scopeClientId, sample);
  const data = useMemo(() => sample ? (!site.loaded ? null : { ...sampleSchedule(realData, mondayOf(new Date()), clientName, site), googleEvents: realData?.googleEvents, googleErrors: realData?.googleErrors, googleReconnect: realData?.googleReconnect }) : realData, [sample, realData, clientName, site]); // eslint-disable-line react-hooks/exhaustive-deps
  if (err && !realData && !sample) return null; // no Scheduling access: hide quietly
  const setMode = (m: "day" | "week" | "month") => { setView(m); try { localStorage.setItem("f2b-dash-appt-view", m); } catch { /* optional */ } };
  // Staff members' own Google Calendar appointments, shown alongside OS bookings (read-only; open in Google).
  const gBookings: Booking[] = (data?.googleEvents || []).map((g) => ({ id: `g-${g.staffId}-${g.id}-${g.start}`, clientId: "", calendarId: "__google", start: new Date(g.start).toISOString(), end: new Date(g.end).toISOString(), status: Date.parse(g.end) < Date.now() ? "completed" : "booked", staffIds: [g.staffId], contactId: null, name: g.summary, email: "", phone: "", answers: [], notes: g.location, source: "Google Calendar", channel: "google", meetLink: g.link, createdBy: "", createdAt: "" }));
  const bookings = [...(data?.bookings || []), ...gBookings].filter((b) => b.status !== "cancelled" && (!staffId || b.staffIds.includes(staffId)));
  const openB = (b: Booking) => { if (b.calendarId === "__google") { if (b.meetLink) window.open(b.meetLink, "_blank", "noopener"); return; } setDetail(b); };
  const staff = (data?.staff || []).filter((p) => !staffId || p.id === staffId);
  staffColourMap = new Map((data?.staff || []).filter((p) => p.profile?.color).map((p) => [p.id, p.profile!.color!]));
  const calById = new Map([...(data?.calendars || []).map((c) => [c.id, c] as const), ["__google", { id: "__google", name: "Google Calendar", color: "#94a3b8" } as unknown as Calendar] as const]);
  const nameOf = (id: string) => data?.staff.find((p) => p.id === id)?.name.split("|")[0].trim().split(" ")[0] || "";
  const personOf = (id: string) => { const p = data?.staff.find((x) => x.id === id); return p ? { name: p.name.split("|")[0].trim(), avatar: (p as { avatar?: string }).avatar } : { name: "?" }; };
  const key = ymd(day); const isToday = key === ymd(new Date());
  const dayList = bookings.filter((b) => ymd(new Date(b.start)) === key).sort((a, b) => a.start.localeCompare(b.start));
  const mins = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + (m || 0); };
  const dk = (["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as DayKey[])[day.getDay()];
  const all = [...(data?.bookings || []), ...gBookings].filter((b) => !staffId || b.staffIds.includes(staffId));
  const nowMs = Date.now(), monthStartMs = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  const todayKey = ymd(new Date());
  const ov = {
    today: all.filter((b) => b.status !== "cancelled" && ymd(new Date(b.start)) === todayKey).length,
    week: all.filter((b) => b.status === "booked" && Date.parse(b.start) >= nowMs && Date.parse(b.start) < nowMs + 7 * 86_400_000).length,
    month: all.filter((b) => b.status !== "cancelled" && Date.parse(b.start) >= monthStartMs && Date.parse(b.start) < new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1).getTime()).length,
    done: all.filter((b) => b.status === "completed").length, noShow: all.filter((b) => b.status === "no_show").length,
    cancelled: all.filter((b) => b.status === "cancelled" && Date.parse(b.start) >= monthStartMs && Date.parse(b.start) < new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1).getTime()).length,
    next: all.filter((b) => b.status === "booked" && Date.parse(b.start) >= nowMs).sort((a, b) => a.start.localeCompare(b.start))[0],
  };
  const step = (dir: 1 | -1) => setDay(view === "month" ? new Date(day.getFullYear(), day.getMonth() + dir, 1) : addDays(day, (view === "day" ? 1 : 7) * dir));
  const showRate = ov.done + ov.noShow ? Math.round((ov.done / (ov.done + ov.noShow)) * 100) : null;
  return <><section className="panel sch-dash-panel" aria-label="Appointments">
    <GoogleReconnectNote data={data} scope={scopeClientId} />
    <div className="sch-dash-panel-head">
      <div><p className="eyebrow">📅 APPOINTMENTS{sample && <span className="sch-sample-tag">Sample data</span>}</p><h2>{view === "day" ? (isToday ? "Today" : day.toLocaleDateString("en-IE", { weekday: "long", day: "numeric", month: "short" })) : view === "month" ? monthFirst.toLocaleDateString("en-IE", { month: "long", year: "numeric" }) : `Week of ${week.toLocaleDateString("en-IE", { day: "numeric", month: "short" })}`}</h2></div>
      <div className="sch-dash-panel-tools">
        <label className="sch-select"><Users size={14} /><select aria-label="Staff member" value={staffId} onChange={(e) => setStaffId(e.target.value)}><option value="">Everyone</option>{(data?.staff || []).map((p) => <option key={p.id} value={p.id}>{p.name.split("|")[0].trim()}</option>)}</select></label>
        <div className="sch-seg" role="tablist" aria-label="View"><button type="button" role="tab" aria-selected={view === "day"} className={view === "day" ? "on" : ""} onClick={() => setMode("day")}>Day</button><button type="button" role="tab" aria-selected={view === "week"} className={view === "week" ? "on" : ""} onClick={() => setMode("week")}>Week</button><button type="button" role="tab" aria-selected={view === "month"} className={view === "month" ? "on" : ""} onClick={() => setMode("month")}>Month</button></div>
        <button type="button" className="iv-btn" aria-label="Previous" onClick={() => step(-1)}><ChevronLeft size={15} /></button>
        <button type="button" className={`iv-btn sch-date-btn${isToday && view === "day" ? "" : " off-today"}`} title="Back to today" onClick={() => setDay(new Date())}>{view === "day" ? (isToday ? "Today" : day.toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short" })) : view === "month" ? monthFirst.toLocaleDateString("en-IE", { month: "short", year: "numeric" }) : (() => { const end = new Date(week); end.setDate(end.getDate() + 6); return `${week.getDate()}${week.getMonth() !== end.getMonth() ? ` ${week.toLocaleDateString("en-IE", { month: "short" })}` : ""}–${end.getDate()} ${end.toLocaleDateString("en-IE", { month: "short" })}`; })()}</button>
        <button type="button" className="iv-btn" aria-label="Next" onClick={() => step(1)}><ChevronRight size={15} /></button>
        <button type="button" className="text-button" onClick={onOpen}>Open Scheduling ↗</button>
      </div>
    </div>
    {data && <div className="sch-dash-overview">
      <div><small>Today</small><b>{ov.today}</b></div>
      <div><small>Next 7 days</small><b>{ov.week}</b></div>
      <div><small>This month</small><b>{ov.month}</b>{ov.cancelled ? <em>{ov.cancelled} cancelled</em> : null}</div>
      <div><small>Show-up rate</small><b>{showRate === null ? "—" : `${showRate}%`}</b></div>
      <div className={ov.noShow ? "bad" : ""}><small>No-shows</small><b>{ov.noShow}</b></div>
      <div className="sch-dash-next"><small>Next appointment</small>{ov.next ? <><b>{ov.next.name}</b><em>{new Date(ov.next.start).toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short" })} · {time(ov.next.start)}{ov.next.staffIds.length ? ` · ${ov.next.staffIds.map(nameOf).filter(Boolean).join(", ")}` : ""}</em></> : <b className="muted">None booked</b>}</div>
    </div>}
    {!data ? <p className="dh-muted">Loading appointments…</p> : view === "day" ? <div className="sch-dash-day">
      <div className="sch-dash-day-list">
        <div className="sch-dash-stats"><span><b>{dayList.length}</b> booked</span><span><b>{dayList.filter((b) => Date.parse(b.start) > Date.now()).length}</b> to come</span><span><b>{dayList.filter((b) => b.status === "completed" || Date.parse(b.end) < Date.now()).length}</b> done</span></div>
        {dayList.length ? <ul className="sch-dash-list">{dayList.map((b) => { const cal = calById.get(b.calendarId); return <li key={b.id} onClick={() => openB(b)}><time>{time(b.start)}</time>{b.staffIds.length ? <span className="sch-dash-avs">{b.staffIds.slice(0, 2).map((id) => <Avatar key={id} person={personOf(id)} size={30} />)}</span> : <span className="sch-dash-av" style={{ ["--c" as string]: bookingColour(b, cal) }}>{(b.name || "?").slice(0, 1).toUpperCase()}</span>}<span className="sch-dash-who"><b>{b.name}</b><small>{cal?.name || ""}{b.staffIds.length ? ` · ${b.staffIds.map(nameOf).filter(Boolean).join(", ")}` : ""}</small></span>{bookingPhoto(b) ? <img className="sch-dash-thumb" src={bookingPhoto(b)} alt="" loading="lazy" /> : null}</li>; })}</ul> : <p className="dh-muted">Nothing booked{isToday ? " today" : " this day"}.</p>}
      </div>
      {(() => { // Staff timeline: shared hour axis, each booking drawn on its own row
        const rows = staff.map((p) => { const off = p.blocked?.includes(key); const windows = off ? [] : p.weekly?.[dk] || []; const items = dayList.filter((b) => b.staffIds.includes(p.id)); return { p, off, windows, items }; });
        const starts = rows.flatMap((r) => r.windows.map((w) => mins(w[0]))).concat(dayList.map((b) => { const d = new Date(b.start); return d.getHours() * 60 + d.getMinutes(); }));
        const ends = rows.flatMap((r) => r.windows.map((w) => mins(w[1]))).concat(dayList.map((b) => { const d = new Date(b.end); return d.getHours() * 60 + d.getMinutes(); }));
        const from = Math.floor((starts.length ? Math.min(...starts) : 540) / 60) * 60, to = Math.ceil((ends.length ? Math.max(...ends) : 1050) / 60) * 60;
        const span = Math.max(60, to - from); const pct = (m: number) => `${Math.max(0, Math.min(100, ((m - from) / span) * 100))}%`;
        const hours = Array.from({ length: span / 60 + 1 }, (_, i) => from + i * 60);
        const nowM = new Date().getHours() * 60 + new Date().getMinutes();
        return <div className="sch-tl">
          <div className="sch-tl-axis"><span /><div className="sch-tl-hours">{hours.map((h, i) => <em key={h} className={`${i === 0 ? "first" : i === hours.length - 1 ? "last" : ""}${hours.length > 8 && i % 2 === 1 && i !== hours.length - 1 ? " skip" : ""}${hours.length > 8 && i === hours.length - 2 ? " skip" : ""}`} style={{ left: pct(h) }}>{String(Math.floor(h / 60)).padStart(2, "0")}:00</em>)}</div><span /></div>
          {rows.map(({ p, off, windows, items }) => {
            const total = windows.reduce((n, w) => n + mins(w[1]) - mins(w[0]), 0);
            const used = items.reduce((n, b) => n + (Date.parse(b.end) - Date.parse(b.start)) / 60000, 0); const free = Math.max(0, total - used);
            const next = items.find((b) => Date.parse(b.start) > Date.now());
            const apptTimes = items.map((b) => `${time(b.start)}–${time(b.end)}`).join(", ");
            const summary = items.length && !windows.length ? apptTimes : off ? "Day off" : !windows.length ? "Not working" : !items.length ? "Free all day" : free ? `${Math.floor(free / 60)}h${free % 60 ? ` ${Math.round(free % 60)}m` : ""} free` : "Fully booked";
            return <div key={p.id} className={`sch-tl-row${!windows.length && !items.length ? " off" : ""}`}>
              <div className="sch-tl-who"><Avatar person={p} size={34} /><span><b>{p.name.split("|")[0].trim()}</b><small>{windows.length ? `${windows[0][0]}–${windows[windows.length - 1][1]}` : items.length ? "Booked" : off ? "Day off" : "Not working"}{items.length ? ` · ${items.length} booking${items.length === 1 ? "" : "s"}` : ""}</small>{items.length ? <small className="sch-tl-next">{items.length === 1 ? `${apptTimes} · ${items[0].name.split(" ")[0]}` : next && isToday ? `Next ${time(next.start)}–${time(next.end)} · ${next.name.split(" ")[0]}` : apptTimes}</small> : null}</span></div>
              <div className="sch-tl-track">
                {hours.map((h) => <i key={h} className="sch-tl-grid" style={{ left: pct(h) }} />)}
                {windows.map((w, i) => <i key={`w${i}`} className="sch-tl-free" style={{ left: pct(mins(w[0])), width: `calc(${pct(mins(w[1]))} - ${pct(mins(w[0]))})` }} />)}
                {items.map((b) => { const s0 = new Date(b.start), e0 = new Date(b.end); const a0 = s0.getHours() * 60 + s0.getMinutes(), z0 = e0.getHours() * 60 + e0.getMinutes(); const cal = calById.get(b.calendarId); const frac = (z0 - a0) / span; const label = "full"; void frac; // always show the appointment time and name (the bar grows to fit)
                  return <button key={b.id} type="button" className={`sch-tl-item ${b.status} lbl-${label}${Date.parse(b.end) < Date.now() && b.status !== "no_show" ? " past" : ""}`} style={{ left: pct(a0), width: `calc(${pct(z0)} - ${pct(a0)})`, ["--c" as string]: bookingColour(b, cal, "var(--brand-primary,#2563eb)") }} title={`${time(b.start)}–${time(b.end)} · ${b.name} · ${cal?.name || ""}`} onClick={() => openB(b)} aria-label={`${time(b.start)} ${b.name}`}><span className="sch-tl-label">{time(b.start)}–{time(b.end)} · {b.name.split(" ")[0]}</span><b className="sch-tl-dur">{(() => { const h = (z0 - a0) / 60; return h < 1 ? `${Math.round(z0 - a0)} min` : `${Number.isInteger(h) ? h : h.toFixed(1).replace(/\.0$/, "")} hr${h === 1 ? "" : "s"}`; })()}</b></button>; })}
                {isToday && nowM > from && nowM < to && <i className="sch-tl-now" style={{ left: pct(nowM) }} />}
              </div>
              <span className={`sch-avail-pill ${!windows.length ? (items.length ? "some" : "off") : !items.length ? "free" : free ? "some" : "full"}`}>{summary}</span>
            </div>; })}
        </div>; })()}
    </div> : view === "month" ? (() => { const weeks = Math.ceil((Math.round((monthFirst.getTime() - gridStart.getTime()) / 86_400_000) + new Date(monthFirst.getFullYear(), monthFirst.getMonth() + 1, 0).getDate()) / 7); return <div className="sch-dash-month" style={{ ["--weeks" as string]: weeks }}>
      {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((w) => <small key={w} className="sch-month-dow">{w}</small>)}
      {Array.from({ length: weeks * 7 }, (_, i) => addDays(gridStart, i)).map((d) => { const k = ymd(d); const list = bookings.filter((b) => ymd(new Date(b.start)) === k).sort((a, b) => a.start.localeCompare(b.start)); const other = d.getMonth() !== monthFirst.getMonth();
        return <div key={k} className={`sch-month-cell${other ? " other" : ""}${k === todayKey ? " today" : ""}`}>
          <button type="button" className="sch-month-date" onClick={() => { setDay(d); setMode("day"); }} aria-label={`Open ${d.toLocaleDateString("en-IE", { weekday: "long", day: "numeric", month: "long" })}`}><b>{d.getDate()}</b>{list.length > 0 && <em>{list.length}</em>}</button>
          <div className="sch-month-chips">{list.slice(0, 3).map((b) => { const cal = calById.get(b.calendarId); return <button type="button" key={b.id} className={`sch-month-chip ${b.status}`} style={{ ["--c" as string]: bookingColour(b, cal) }} onClick={() => openB(b)} title={`${time(b.start)} ${b.name} · ${cal?.name || ""}${b.staffIds.length ? ` · ${b.staffIds.map(nameOf).filter(Boolean).join(", ")}` : ""}`}>{b.staffIds[0] ? <Avatar person={personOf(b.staffIds[0])} size={16} /> : null}<b>{time(b.start)}</b><span>{b.name.split(" ")[0]}</span></button>; })}</div>
          {list.length > 3 && <button type="button" className="sch-month-more" onClick={() => { setDay(d); setMode("day"); }}>+{list.length - 3} more</button>}
        </div>; })}
    </div>; })() : <div className="sch-dash-week">{Array.from({ length: 7 }, (_, i) => addDays(week, i)).map((d) => { const k = ymd(d); const list = bookings.filter((b) => ymd(new Date(b.start)) === k).sort((a, b) => a.start.localeCompare(b.start)); return <div key={k} className={`sch-dash-wday${k === ymd(new Date()) ? " today" : ""}`}>
      <button type="button" className="sch-dash-wday-head" onClick={() => { setDay(d); setMode("day"); }}><small>{d.toLocaleDateString("en-IE", { weekday: "short" })}</small><b>{d.getDate()}</b>{list.length > 0 && <em>{list.length}</em>}</button>
      <div className="sch-dash-wday-body">{list.length ? list.slice(0, 6).map((b) => { const cal = calById.get(b.calendarId); return <button type="button" key={b.id} className="sch-dash-chip" style={{ ["--c" as string]: bookingColour(b, cal) }} onClick={() => openB(b)} title={`${time(b.start)} ${b.name} · ${cal?.name || ""}`}><span className="sch-chip-top"><b>{time(b.start)}</b><span className="sch-chip-avs">{b.staffIds.slice(0, 2).map((id) => <Avatar key={id} person={personOf(id)} size={20} />)}</span></span><span>{b.name}</span>{(() => { const pic = bookingPhoto(b); return pic ? <img className="sch-chip-img" src={pic} alt="" loading="lazy" onError={(ev) => { (ev.currentTarget as HTMLImageElement).style.display = "none"; }} /> : null; })()}</button>; }) : <span className="sch-dash-free">Free</span>}{list.length > 6 && <small className="iv-small">+{list.length - 6} more</small>}</div>
    </div>; })}</div>}
    {detail && data && <AppointmentDetail key={detail.id} data={data} scope={scopeClientId} booking={detail} onClose={() => setDetail(null)} onSaved={(msg) => { setDetail(null); void msg; setRefresh((n) => n + 1); }} />}
  </section>
  {/* Staff hours & earnings: its own Dashboard section (folds open/closed like the others) */}
  {showStaffHours && data && realData?.isAdmin && <StaffHoursPanel data={data} scopeClientId={scopeClientId} sample={sample} periodStart={periodStart} periodEnd={periodEnd} periodLabel={periodLabel} />}
  </>;
}

// Demo schedule for the Dashboard "Sample data" toggle (never saved). Uses the account's real team when there is one.
type SiteSample = { loaded?: boolean; services: string[]; locations: string[]; team: string[]; photos?: Record<string, string>; work?: Record<string, string[]>; gallery?: string[] };
const EMPTY_SITE: SiteSample = { services: [], locations: [], team: [], photos: {}, work: {}, gallery: [] };
// The client's real services, areas and team (from their profile + website) to make demo data look like their business.
function useSiteSample(scope: string, enabled: boolean): SiteSample {
  // The client's team/services come from their own website, which can take a few seconds to read.
  // Keep the last result per account so sample data shows the client's real people straight away
  // (instead of flashing placeholder names first), then refresh quietly in the background.
  const cacheKey = `f2b-site-sample-${scope}`;
  const readCache = (): SiteSample => { try { const v = scope ? window.localStorage.getItem(cacheKey) : null; return v ? { ...EMPTY_SITE, ...(JSON.parse(v) as SiteSample), loaded: true } : EMPTY_SITE; } catch { return EMPTY_SITE; } };
  const [site, setSite] = useState<SiteSample>(() => (enabled ? readCache() : EMPTY_SITE));
  useEffect(() => {
    if (!enabled || !scope) { setSite(EMPTY_SITE); return; }
    setSite(readCache());
    let live = true;
    fetch(`/api/scheduling?clientId=${encodeURIComponent(scope)}&view=site`, { credentials: "same-origin" }).then((r) => r.ok ? r.json() : EMPTY_SITE).then((v: SiteSample) => {
      const next: SiteSample = { services: v.services || [], locations: v.locations || [], team: v.team || [], photos: v.photos || {}, work: v.work || {}, gallery: v.gallery || [] };
      try { window.localStorage.setItem(cacheKey, JSON.stringify(next)); } catch { /* storage full or blocked */ }
      if (live) setSite({ ...next, loaded: true });
    }).catch(() => { if (live) setSite((cur) => ({ ...cur, loaded: true })); });
    return () => { live = false; };
  }, [scope, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return site;
}
function sampleSchedule(real: Data | null, week: Date, clientName: string, site: SiteSample = EMPTY_SITE): Data {
  const fallbackStaff: Staff[] = (/tattoo|\bink\b|piercing/i.test(clientName) ? [["s1", "Aoife Murphy", "Tattoo artist"], ["s2", "Ciarán Walsh", "Tattoo artist"], ["s3", "Niamh Byrne", "Piercer"]] : [["s1", "Aoife Murphy", "Senior consultant"], ["s2", "Ciarán Walsh", "Technician"], ["s3", "Niamh Byrne", "Bookings"]]).map(([id, name, role]) => ({ id, name, role, dailyLimit: 0, google: "", feedUrl: "", canEdit: false, weekly: { mon: [["09:00", "17:30"]], tue: [["09:00", "17:30"]], wed: [["09:00", "17:30"]], thu: [["09:00", "17:30"]], fri: [["09:00", "16:00"]], sat: [["10:00", "16:00"]] } as Partial<Record<DayKey, Window[]>>, blocked: [] }));
  const siteStaff: Staff[] = site.team.map((name, i) => ({ ...fallbackStaff[0], id: `site-staff-${i}`, name, role: /tattoo|ink/i.test(clientName) ? "Artist" : "", avatar: site.photos?.[name] || "" }));
  // The team named on the client's website wins; otherwise their account team; otherwise demo names.
  // Inside a client sub-account, agency staff never appear in sample data: only that client's own people (or demo names).
  const realTeam = real?.scope ? (real.staff || []).filter((p) => (real.ownTeamIds || []).includes(p.id)) : (real?.staff || []);
  // The account's own team (added in Team) wins, with their website portrait when they have none; then website names; then demo names.
  const ownTeam = realTeam.map((p) => { const first = p.name.split("|")[0].trim(); const hit = site.team.find((n) => n.toLowerCase() === first.toLowerCase() || n.split(" ")[0].toLowerCase() === first.split(" ")[0].toLowerCase()); return hit && !p.avatar && site.photos?.[hit] ? { ...p, avatar: site.photos[hit] } : p; });
  const picked = (ownTeam.length >= 2 ? ownTeam : siteStaff.length >= 2 ? siteStaff : ownTeam.length ? ownTeam : siteStaff.length ? siteStaff : fallbackStaff).slice(0, 6).map((p) => ({ ...p, weekly: p.weekly && Object.keys(p.weekly).length ? p.weekly : fallbackStaff[0].weekly }));
  // Demo only: if nobody works Saturdays, open Saturday 10–4 so the sample week isn't empty at the weekend.
  const staff = picked.some((p) => (p.weekly?.sat || []).length) ? picked : picked.map((p) => ({ ...p, weekly: { ...p.weekly, sat: [["10:00", "16:00"]] as Window[] } }));
  const trade = site.services.length >= 2 ? site.services.slice(0, 3) : /roof/i.test(clientName) ? ["Roof survey", "Repair quote", "Gutter check"] : /interior|kitchen|design/i.test(clientName) ? ["Design consultation", "Site measure", "Showroom visit"] : /ink|tattoo/i.test(clientName) ? ["Tattoo consultation", "Session", "Touch-up"] : ["Consultation", "Site visit", "Follow-up call"];
  const colours = ["#2563eb", "#16a34a", "#d97706"];
  const calendars = trade.map((name, i) => ({ id: `sample-cal-${i}`, clientId: "", name, slug: `sample-${i}`, kind: i === 0 ? "consultation" : "service", description: "", durationMin: /consult|touch|check|call|piercing|quote|measure/i.test(name) ? 30 : /tattoo|session|sleeve|realism|cover|black|colour|color|fine line|anime|portrait/i.test(name) ? 180 : /survey|visit|install|repair/i.test(name) ? 90 : 60, bufferBefore: 0, bufferAfter: 15, slotInterval: 30, minNoticeMin: 0, maxDaysAhead: 60, dailyLimit: 0, locationType: "onsite", locationDetail: "", price: 0, currency: "EUR", color: colours[i], assignMode: "customer_pick", staffIds: staff.map((p) => p.id), questions: [], stageId: "", confirmationMessage: "", redirectUrl: "", active: true, timezone: "Europe/Dublin" } as Calendar));
  const people = ["Mary Burke", "Tom Walsh", "Sinéad Kelly", "John Doyle", "Emma Ryan", "Patrick Nolan", "Orla Gallagher", "Dave Kennedy", "Ciara Moran", "Liam O'Brien", "Grace Lynch", "Seán Fitzgerald"];
  const bookings: Booking[] = [];
  const now = Date.now();
  let seed = Number(ymd(week).replace(/-/g, "")) % 9973;
  const rand = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
  for (let d = -35; d < 49; d++) {
    const day = addDays(week, d); if (day.getDay() === 0) continue;
    const count = day.getDay() === 6 ? 1 : 2 + Math.floor(rand() * 3);
    for (let n = 0; n < count; n++) {
      // Only people who actually work that day get sample bookings (nobody is booked on a day they're "Not working").
      const dayName = (["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as DayKey[])[day.getDay()];
      const onDuty = staff.filter((p) => (p.weekly?.[dayName] || []).length);
      const cal = calendars[Math.floor(rand() * calendars.length)]; const pickR = rand(); if (!onDuty.length) continue; const person = onDuty[Math.floor(pickR * onDuty.length)];
      // Starts on the half hour and always finishes within that person's working day (no sessions running past closing).
      const win = (person.weekly?.[dayName] || [])[0] || ["09:00", "17:30"];
      const toM = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
      const open = toM(win[0]), latest = Math.max(open, toM(win[1]) - cal.durationMin);
      const startM = open + Math.floor(rand() * (Math.floor((latest - open) / 30) + 1)) * 30;
      const start = new Date(day); start.setHours(Math.floor(startM / 60), startM % 60, 0, 0);
      const end = new Date(start.getTime() + cal.durationMin * 60_000);
      const past = end.getTime() < now; const r = rand();
      const pics = site.work?.[person.name]?.length ? site.work[person.name] : site.gallery || [];
      const photo = pics.length ? pics[Math.floor(rand() * pics.length)] : "";
      const where = site.locations.length && !/tattoo|ink|piercing/i.test(clientName) ? [{ label: "Location", value: site.locations[Math.floor(rand() * site.locations.length)] }] : [];
      bookings.push({ id: `sample-${d}-${n}`, clientId: "", calendarId: cal.id, start: start.toISOString(), end: end.toISOString(), status: past ? (r < 0.08 ? "no_show" : r < 0.13 ? "cancelled" : "completed") : (r < 0.05 ? "cancelled" : "booked"), staffIds: [person.id], contactId: null, name: people[Math.floor(rand() * people.length)], email: "", phone: "", answers: [...where, ...(photo ? [{ label: /tattoo|ink|piercing/i.test(clientName + trade.join(" ")) ? "Photo of the design" : "Photo", value: photo }] : [])], notes: "", source: "public", channel: rand() < 0.5 ? "Google Ads" : "Google search", meetLink: "", createdBy: "", createdAt: start.toISOString() });
    }
  }
  calendars.forEach((c) => { if (!c.price) c.price = c.durationMin >= 180 ? 320 : c.durationMin >= 90 ? 150 : c.durationMin >= 60 ? 90 : 50; });
  // Deposits on most bookings (kept on no-shows), so the earnings panel has something real to show.
  bookings.forEach((b, i) => { const price = calendars.find((c) => c.id === b.calendarId)?.price || 0; if (price >= 80 && i % 3 !== 2) b.answers = [...b.answers, { label: "Deposit", value: `€${Math.max(20, Math.round(price * 0.2 / 10) * 10)}` }]; });
  return { calendars, bookings, staff, clients: real?.clients || [], scope: real?.scope ?? null, canManage: false, isAdmin: false, meId: "", googleAvailable: false, emailReady: true, publicBase: real?.publicBase || "" };
}

// Book straight from somewhere else (e.g. a conversation): loads the account's calendars, then the usual New appointment form.
export function QuickBook({ scopeClientId, prefill, onClose, onBooked }: { scopeClientId: string; prefill: { name?: string; phone?: string; email?: string; notes?: string; images?: string[] }; onClose: () => void; onBooked?: (msg: string) => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { let live = true; api<Data>(scopeClientId, undefined, `&from=${new Date().toISOString()}&to=${addDays(new Date(), 14).toISOString()}`).then((d) => { if (live) setData(d); }).catch((e) => { if (live) setErr(errText(e, "Scheduling couldn't load.")); }); return () => { live = false; }; }, [scopeClientId]);
  if (err) return <Modal title="Book appointment" onClose={onClose}><div className="iv-error" role="alert">{err}</div></Modal>;
  if (!data) return <Modal title="Book appointment" onClose={onClose}><p className="iv-small">Loading calendars…</p></Modal>;
  return <NewAppointment data={data} scope={scopeClientId} initial={{ date: ymd(new Date()), time: "", ...prefill }} onClose={onClose} onSaved={(msg) => { onBooked?.(msg); onClose(); }} onCalendarsChanged={() => undefined} />;
}

// Staff hours & earnings from appointments: pick a period (day / week / month / custom dates) and a person.
// Earnings use each person's pay setting (hourly rate or % commission of the appointment price).
/** Books → bottom of the Books tab: the same Staff hours & earnings panel as the Dashboard (admins only), collapsible. */
export function BooksStaffHours({ scopeClientId, sample = false, clientName = "" }: { scopeClientId: string; sample?: boolean; clientName?: string }) {
  const [realData, setData] = useState<Data | null>(null);
  const [open, setOpen] = useState(() => { try { return localStorage.getItem("f2b-books-staff-hours") !== "0"; } catch { return true; } });
  useEffect(() => { let live = true; const now = new Date(); api<Data>(scopeClientId, undefined, `&from=${addDays(now, -40).toISOString()}&to=${addDays(now, 40).toISOString()}`).then((d) => { if (live) setData(d); }).catch(() => { /* no Scheduling access: hide quietly */ }); return () => { live = false; }; }, [scopeClientId]);
  const site = useSiteSample(scopeClientId, sample);
  const data = useMemo(() => sample ? (!site.loaded ? null : sampleSchedule(realData, mondayOf(new Date()), clientName, site)) : realData, [sample, realData, clientName, site]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data || !realData?.isAdmin) return null;
  const toggle = () => { const v = !open; setOpen(v); try { localStorage.setItem("f2b-books-staff-hours", v ? "1" : "0"); } catch { /* optional */ } };
  return <div className={`books-staff-hours ${open ? "open" : "closed"}`}>
    {!open ? <section className="panel books-staff-hours-bar" role="button" tabIndex={0} onClick={toggle} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggle(); } }} aria-expanded={false} aria-label="Staff hours and earnings"><span className="eyebrow">⏱ STAFF HOURS &amp; EARNINGS <span className="admin-badge">ADMIN</span></span><ChevronDown size={16} /></section>
      : <><button type="button" className="books-staff-hours-close" onClick={toggle} aria-label="Collapse staff hours" aria-expanded><ChevronUp size={16} /></button><StaffHoursPanel data={data} scopeClientId={scopeClientId} sample={sample} /></>}
  </div>;
}

function StaffHoursPanel({ data: base, scopeClientId, sample, periodStart = "", periodEnd = "", periodLabel = "" }: { data: Data; scopeClientId: string; sample: boolean; periodStart?: string; periodEnd?: string; periodLabel?: string }) {
  const [period, setPeriod] = useState<"day" | "week" | "month" | "custom">(() => { try { const v = localStorage.getItem("f2b-staff-hours-period2"); return v === "day" || v === "week" || v === "custom" ? v : "month"; } catch { return "month"; } });
  const [anchor, setAnchor] = useState(() => new Date());
  const [from, setFrom] = useState(() => ymd(addDays(new Date(), -30)));
  const [to, setTo] = useState(() => ymd(new Date()));
  // On the Dashboard this follows the top-bar period; the Day / Week / Month / Dates buttons still work until it changes again.
  useEffect(() => {
    if (!periodEnd) return;
    const end = periodEnd, start = periodStart || ymd(addDays(new Date(`${periodEnd}T00:00:00`), -365 * 3));
    setFrom(start); setTo(end); setPeriod("custom");
  }, [periodStart, periodEnd]); // eslint-disable-line react-hooks/exhaustive-deps
  const [who, setWho] = useState("");
  const [own, setOwn] = useState<Data | null>(null);
  const [pay, setPay] = useState<Record<string, { payType: "none" | "hourly" | "commission" | "salary"; payRate: number }>>({});
  const [editPay, setEditPay] = useState("");
  const [cover, setCover] = useState<null | { staffId: string; to: string; from: string; until: string; dayOff: boolean }>(null);
  const [coverMsg, setCoverMsg] = useState("");
  const [covering, setCovering] = useState(false);
  const [tick, setTick] = useState(0);
  const [std, setStd] = useState<{ payType: "none" | "hourly" | "commission" | "salary"; payRate: number }>({ payType: "commission", payRate: 70 });
  const [editStd, setEditStd] = useState(false);
  useEffect(() => { if (sample) return; let live = true; api<{ payType: "none" | "hourly" | "commission" | "salary"; payRate: number }>(scopeClientId, { action: "getDefaultPay" }).then((r) => { if (live) setStd({ payType: r.payType, payRate: r.payRate }); }).catch(() => undefined); return () => { live = false; }; }, [sample, scopeClientId]);
  const range = useMemo(() => {
    if (period === "custom") { const a = new Date(`${from}T00:00:00`), b = addDays(new Date(`${to}T00:00:00`), 1); return { a, b: b > a ? b : addDays(a, 1) }; }
    if (period === "day") { const a = new Date(anchor); a.setHours(0, 0, 0, 0); return { a, b: addDays(a, 1) }; }
    if (period === "week") { const a = mondayOf(anchor); return { a, b: addDays(a, 7) }; }
    const a = new Date(anchor.getFullYear(), anchor.getMonth(), 1); return { a, b: new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1) };
  }, [period, anchor, from, to]);
  // Real data: fetch exactly the chosen period (it can be further back than the dashboard loads).
  useEffect(() => {
    if (sample) { setOwn(null); return; }
    let live = true;
    api<Data>(scopeClientId, undefined, `&from=${range.a.toISOString()}&to=${range.b.toISOString()}`).then((d) => { if (live) setOwn(d); }).catch(() => undefined);
    return () => { live = false; };
  }, [sample, scopeClientId, range.a.getTime(), range.b.getTime(), tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const data = own || base;
  const cal = new Map(data.calendars.map((c) => [c.id, c]));
  const money = (n: number) => new Intl.NumberFormat("en-IE", { style: "currency", currency: data.calendars[0]?.currency || "EUR", maximumFractionDigits: 0 }).format(n);
  const priceOf = (b: Booking) => { const a = b.answers.find((x) => /^price$/i.test(x.label))?.value || ""; const n = Number(a.replace(/[^0-9.]/g, "")); return n > 0 ? n : (cal.get(b.calendarId)?.price || 0); };
  const payOf = (p: Staff) => pay[p.id] || (p.profile?.payType && p.profile.payType !== "none" ? { payType: p.profile.payType, payRate: p.profile.payRate || 0 } : { ...std, standard: true } as { payType: "none" | "hourly" | "commission" | "salary"; payRate: number; standard?: boolean });
  const inRangeAll = data.bookings.filter((b) => Date.parse(b.start) >= range.a.getTime() && Date.parse(b.start) < range.b.getTime());
  const inRange = inRangeAll.filter((b) => b.status !== "cancelled");
  const depositOf = (b: Booking) => { const v = b.answers.find((x) => /^deposit/i.test(x.label))?.value || ""; const n = Number(v.replace(/[^0-9.]/g, "")); return n > 0 ? n : 0; };
  const people = data.staff.filter((p) => !who || p.id === who);
  const rows = people.map((p) => {
    const share = (b: Booking) => 1 / Math.max(1, b.staffIds.length);
    const mineAll = inRangeAll.filter((b) => b.staffIds.includes(p.id));
    const mine = mineAll.filter((b) => b.status !== "cancelled");
    const hrs = (list: Booking[]) => list.reduce((n, b) => n + (Date.parse(b.end) - Date.parse(b.start)) / 3_600_000, 0);
    const worked = mine.filter((b) => b.status === "completed" || (b.status === "booked" && Date.parse(b.end) < Date.now()));
    const upcoming = mine.filter((b) => b.status === "booked" && Date.parse(b.end) >= Date.now());
    const lostList = mineAll.filter((b) => b.status === "no_show" || b.status === "cancelled");
    const value = (list: Booking[]) => list.reduce((n, b) => n + priceOf(b) * share(b), 0);
    const revenue = value(worked), aheadRevenue = value(upcoming), lost = value(lostList);
    const deposits = mineAll.reduce((n, b) => n + depositOf(b) * share(b), 0);
    const pr = payOf(p); const workedH = hrs(worked), upcomingH = hrs(upcoming);
    const cut = (v: number, h: number) => pr.payType === "hourly" ? h * pr.payRate : pr.payType === "commission" ? v * pr.payRate / 100 : 0;
    if (pr.payType === "salary") { const span = range.b.getTime() - range.a.getTime(); const done = Math.max(0, Math.min(span, Date.now() - range.a.getTime())); const perMs = pr.payRate / (365 * 86_400_000); return { p, count: mine.length, workedH, upcomingH, noShows: lostList.filter((b) => b.status === "no_show").length, revenue, aheadRevenue, lost, deposits, earned: perMs * done, scheduledPay: perMs * (span - done), pr }; }
    return { p, count: mine.length, workedH, upcomingH, noShows: lostList.filter((b) => b.status === "no_show").length, revenue, aheadRevenue, lost, deposits, earned: cut(revenue, workedH), scheduledPay: cut(aheadRevenue, upcomingH), pr };
  });
  const tot = rows.reduce((t, r) => ({ h: t.h + r.workedH, u: t.u + r.upcomingH, n: t.n + r.count, rev: t.rev + r.revenue, sched: t.sched + r.aheadRevenue, lost: t.lost + r.lost, dep: t.dep + r.deposits, earn: t.earn + r.earned, earnS: t.earnS + r.scheduledPay }), { h: 0, u: 0, n: 0, rev: 0, sched: 0, lost: 0, dep: 0, earn: 0, earnS: 0 });
  const maxH = Math.max(1, ...rows.map((r) => r.workedH + r.upcomingH));
  const label = period === "custom" ? `${new Date(`${from}T12:00:00`).toLocaleDateString("en-IE", { day: "numeric", month: "short" })} – ${new Date(`${to}T12:00:00`).toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric" })}` : period === "day" ? range.a.toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short" }) : period === "week" ? `Week of ${range.a.toLocaleDateString("en-IE", { day: "numeric", month: "short" })}` : range.a.toLocaleDateString("en-IE", { month: "long", year: "numeric" });
  const setP = (v: typeof period) => { setPeriod(v); try { localStorage.setItem("f2b-staff-hours-period2", v); } catch { /* optional */ } };
  const step = (dir: 1 | -1) => setAnchor(period === "month" ? new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1) : addDays(anchor, (period === "day" ? 1 : 7) * dir));
  const savePay = async (p: Staff, v: { payType: "none" | "hourly" | "commission" | "salary"; payRate: number }) => {
    setPay((cur) => ({ ...cur, [p.id]: v })); setEditPay("");
    if (sample) return;
    try { await api(scopeClientId, { action: "saveProfile", staffId: p.id, profile: { ...(p.profile || { showReviews: false, showPhotos: false, title: "", bio: "", reviews: [], photos: [] }), ...v } }); } catch { /* keeps the local value */ }
  };
  const saveStd = async (v: { payType: "none" | "hourly" | "commission" | "salary"; payRate: number }) => { setStd(v); setEditStd(false); if (!sample) { try { await api(scopeClientId, { action: "saveDefaultPay", ...v }); } catch { /* keeps the local value */ } } };
  const rule = (pr: { payType: string; payRate: number; standard?: boolean }) => pr.payType === "hourly" ? `${money(pr.payRate)}/h` : pr.payType === "salary" ? `${money(pr.payRate)}/year` : pr.payType === "commission" ? `${pr.payRate}% / ${100 - pr.payRate}%${pr.standard ? " · standard" : ""}` : "No pay set";
  return <section className="panel sch-earn" aria-label="Staff hours and earnings">
    <div className="sch-earn-head">
      <div><p className="eyebrow">⏱ STAFF HOURS &amp; EARNINGS <span className="admin-badge" title="Only admins can see staff pay and business profit">ADMIN</span></p><h2>{label}</h2></div>
      <div className="sch-dash-panel-tools">
        <label className="sch-select"><Users size={14} /><select aria-label="Staff member" value={who} onChange={(e) => setWho(e.target.value)}><option value="">Everyone</option>{data.staff.map((p) => <option key={p.id} value={p.id}>{p.name.split("|")[0].trim()}</option>)}</select></label>
        <div className="sch-seg" role="tablist" aria-label="Period">{(["day", "week", "month", "custom"] as const).map((k) => <button key={k} type="button" role="tab" aria-selected={period === k} className={period === k ? "on" : ""} onClick={() => setP(k)}>{k === "custom" ? "Dates" : k[0].toUpperCase() + k.slice(1)}</button>)}</div>
        {period === "custom" ? <span className="sch-earn-dates"><input type="date" aria-label="From" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /><span>→</span><input type="date" aria-label="To" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></span>
          : <><button type="button" className="iv-btn" aria-label="Previous" onClick={() => step(-1)}><ChevronLeft size={15} /></button><button type="button" className="iv-btn" onClick={() => setAnchor(new Date())}>Now</button><button type="button" className="iv-btn" aria-label="Next" onClick={() => step(1)}><ChevronRight size={15} /></button></>}
      </div>
    </div>
    <div className="sch-earn-totals">
      <div><small>Earned</small><b>{money(tot.rev)}</b><em>{tot.h.toFixed(1)}h done</em></div>
      <div><small>Scheduled</small><b>{money(tot.sched)}</b><em>{tot.u.toFixed(1)}h booked · {tot.n} appts</em></div>
      <div className="lost"><small>Lost</small><b>{money(tot.lost)}</b><em>no-shows &amp; cancellations</em></div>
      <div><small>Deposits paid</small><b>{money(tot.dep)}</b><em>held on bookings</em></div>
      <div className="earn"><small>Staff pay</small><b>{money(tot.earn)}</b><em>+{money(tot.earnS)} when scheduled work is done</em></div>
      <div className="profit"><small>Business profit <span className="admin-badge" title="Only admins see this">ADMIN</span></small><b>{money(tot.rev - tot.earn)}</b><em>{tot.rev > 0 ? `${Math.round(((tot.rev - tot.earn) / tot.rev) * 100)}% of earned · ` : ""}+{money(Math.max(0, tot.sched - tot.earnS))} scheduled</em></div>
    </div>
    <div className="sch-earn-split"><span>Standard pay</span>{editStd ? <PayEditor value={std} onSave={(v) => void saveStd(v)} onCancel={() => setEditStd(false)} /> : <button type="button" className="sch-earn-chip" onClick={() => setEditStd(true)}>{std.payType === "commission" ? `Staff ${std.payRate}% · Business ${100 - std.payRate}%` : std.payType === "hourly" ? `Hourly only · ${money(std.payRate)}/h` : std.payType === "salary" ? `Salary · ${money(std.payRate)}/year` : "Set pay"} ✎</button>}<small>Commission split or hourly rate only. Used for everyone unless you set their own.</small><span style={{ flex: 1 }} /><button type="button" className="sch-earn-chip" onClick={() => window.dispatchEvent(new CustomEvent("f2b-open-books-tab", { detail: "payslips" }))} title="Open Books → Payslips">🧾 Payslips →</button><button type="button" className="sch-earn-chip" disabled={!tot.earn} onClick={() => { if (sample) { setCoverMsg("Sample data — nothing added to Books."); return; } window.dispatchEvent(new CustomEvent("f2b-staff-pay-expense", { detail: { entries: rows.filter((r) => r.earned > 0).map((r) => ({ id: `staffpay-${r.p.id}-${ymd(range.a)}-${ymd(range.b)}`, description: `Staff pay · ${r.p.name.split("|")[0].trim()} · ${label}`, amount: r.earned, date: ymd(addDays(range.b, -1) < new Date() ? addDays(range.b, -1) : new Date()), clientId: data.scope || scopeClientId || "" })) } })); setCoverMsg(`Staff pay for ${label} sent to Books (Staff wages).`); }}>➕ Add pay to Books</button></div>
    {coverMsg && <p className="sch-earn-note" role="status">{coverMsg}</p>}
    {cover && (() => { const person = data.staff.find((p) => p.id === cover.staffId); const a = new Date(`${cover.from}T00:00:00`).getTime(), z = addDays(new Date(`${cover.until}T00:00:00`), 1).getTime();
      const affected = data.bookings.filter((b) => b.status === "booked" && b.staffIds.includes(cover.staffId) && Date.parse(b.start) >= a && Date.parse(b.start) < z);
      const run = async () => {
        if (!cover.to) return; setCovering(true); let moved = 0, failed = 0;
        for (const b of affected) {
          if (sample || b.id.startsWith("sample-")) { moved++; continue; }
          try { await api(scopeClientId, { action: "updateBooking", id: b.id, staffIds: [...new Set(b.staffIds.map((x) => x === cover.staffId ? cover.to : x))], notify: false }); moved++; } catch { failed++; }
        }
        if (cover.dayOff && person && !sample) {
          const days: string[] = []; for (let d = new Date(`${cover.from}T12:00:00`); d.getTime() < z; d = addDays(d, 1)) days.push(ymd(d));
          try { await api(scopeClientId, { action: "saveAvailability", staffId: person.id, weekly: person.weekly || {}, blocked: [...new Set([...(person.blocked || []), ...days])], dailyLimit: person.dailyLimit || 0, timezone: person.timezone }); } catch { /* the move still stands */ }
        }
        const coverName = data.staff.find((p) => p.id === cover.to)?.name.split("|")[0].trim() || "cover";
        setCoverMsg(`${coverName} now has ${moved} of the appointment${moved === 1 ? "" : "s"} for ${person?.name.split("|")[0].trim()}${failed ? ` · ${failed} couldn't move (that person may be busy)` : ""}${sample ? " (sample — nothing saved)" : ""}.`);
        setCovering(false); setCover(null); if (!sample) setTick((t) => t + 1);
      };
      return <div className="sch-cover" role="dialog" aria-label="Arrange cover">
        <b>Reassign {person?.name.split("|")[0].trim()}'s bookings</b><small className="iv-small">Off sick or away? Their booked appointments move to someone else for these dates.</small>
        <div className="sch-cover-grid">
          <label>From<input type="date" value={cover.from} onChange={(e) => e.target.value && setCover({ ...cover, from: e.target.value, until: e.target.value > cover.until ? e.target.value : cover.until })} /></label>
          <label>Until<input type="date" value={cover.until} min={cover.from} onChange={(e) => e.target.value && setCover({ ...cover, until: e.target.value })} /></label>
          <label>Covered by<select value={cover.to} onChange={(e) => setCover({ ...cover, to: e.target.value })}><option value="">Choose…</option>{data.staff.filter((p) => p.id !== cover.staffId).map((p) => <option key={p.id} value={p.id}>{p.name.split("|")[0].trim()}</option>)}</select></label>
        </div>
        <label className="iv-check iv-small"><input type="checkbox" checked={cover.dayOff} onChange={(e) => setCover({ ...cover, dayOff: e.target.checked })} /> Mark {person?.name.split("|")[0].trim()} as off these days (no new bookings)</label>
        <p className="iv-small">{affected.length ? `${affected.length} booked appointment${affected.length === 1 ? "" : "s"} will move to the cover person. Customers aren't emailed.` : "No booked appointments in these dates."}</p>
        <div className="sch-cover-actions"><button type="button" className="secondary-button" onClick={() => setCover(null)}>Cancel</button><button type="button" className="primary-button" disabled={!cover.to || covering} onClick={() => void run()}>{covering ? "Moving…" : `Move ${affected.length} booking${affected.length === 1 ? "" : "s"}`}</button></div>
      </div>; })()}
    <div className="sch-earn-table">
      <div className="sch-earn-row head"><span>Staff</span><span>Earned</span><span>Scheduled</span><span>Lost</span><span>Deposits</span><span>Staff pay</span><span /></div>
      {rows.map((r) => <div key={r.p.id} className="sch-earn-row">
        <div className="sch-tl-who"><Avatar person={r.p} size={32} /><span><b>{r.p.name.split("|")[0].trim()}</b><small>{r.workedH.toFixed(1)}h done · {r.upcomingH.toFixed(1)}h booked</small></span></div>
        <div className="sch-earn-cell"><b>{money(r.revenue)}</b></div>
        <div className="sch-earn-cell"><b>{money(r.aheadRevenue)}</b></div>
        <div className="sch-earn-cell lost"><b>{money(r.lost)}</b>{r.noShows > 0 && <em>{r.noShows} no-show{r.noShows === 1 ? "" : "s"}</em>}</div>
        <div className="sch-earn-cell"><b>{money(r.deposits)}</b></div>
        <div className="sch-earn-cell earn">{editPay === r.p.id ? <PayEditor value={r.pr} onSave={(v) => void savePay(r.p, v)} onCancel={() => setEditPay("")} /> : <><b>{money(r.earned)}{r.scheduledPay > 0 && <small> +{money(r.scheduledPay)}</small>}</b><button type="button" className="sch-earn-chip sm" onClick={() => setEditPay(r.p.id)} title="Set this person's own commission or pay">{r.pr.payType === "hourly" ? `${money(r.pr.payRate)}/h` : r.pr.payType === "salary" ? `${money(r.pr.payRate)}/yr` : r.pr.payType === "commission" ? `${r.pr.payRate}%${(r.pr as { standard?: boolean }).standard ? "" : " (own)"} ✎` : "Set pay"}</button></>}</div>
        <button type="button" className="sch-earn-cover" title={`Off sick or away? Move ${r.p.name.split("|")[0].trim()}'s bookings to someone else`} onClick={() => setCover({ staffId: r.p.id, to: "", from: ymd(new Date()), until: ymd(new Date()), dayOff: true })}>Reassign</button>
      </div>)}
      {!rows.length && <p className="dh-muted">No staff to show.</p>}
    </div>
  </section>;
}

function PayEditor({ value, onSave, onCancel }: { value: { payType: "none" | "hourly" | "commission" | "salary"; payRate: number }; onSave: (v: { payType: "none" | "hourly" | "commission" | "salary"; payRate: number }) => void; onCancel: () => void }) {
  const [t, setT] = useState(value.payType === "none" ? "commission" : value.payType);
  const [rate, setRate] = useState(value.payRate ? String(value.payRate) : "");
  return <span className="sch-pay-edit"><select value={t} onChange={(e) => setT(e.target.value as "hourly" | "commission" | "salary")}><option value="commission">Commission split (% of price)</option><option value="hourly">Hourly rate only</option><option value="salary">Salary / year</option></select><input type="number" min={0} step="0.5" value={rate} placeholder={t === "hourly" ? "€/h" : t === "salary" ? "€/year" : "%"} onChange={(e) => setRate(e.target.value)} autoFocus /><button type="button" className="iv-btn ok" onClick={() => onSave({ payType: Number(rate) > 0 ? t : "none", payRate: Number(rate) || 0 })}>Save</button><button type="button" className="iv-btn" onClick={onCancel}>×</button></span>;
}


// ================= Payslips (Books → Payslips, admins only) =================
// Built from each person's finished appointments and pay split, with Irish PAYE / USC / PRSI worked out from their
// payroll details (PPS number, RPN tax credits and cut-off point). Issued payslips go into a register for year-to-date figures.
type PayRule = { payType: "none" | "hourly" | "commission" | "salary"; payRate: number };
type Business = { name: string; logo: string };
const PERIOD_PRESETS = [["thisMonth", "This month"], ["lastMonth", "Last month"], ["thisWeek", "This week"], ["lastWeek", "Last week"], ["custom", "Custom dates"]] as const;
type PeriodKey = typeof PERIOD_PRESETS[number][0];
const fmtDate = (s: string) => s ? new Date(`${s}T12:00:00`).toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric" }) : "";
const firstName = (n: string) => n.split("|")[0].trim();
// Demo PPS numbers with a correct check letter (sample mode only).
const demoPps = (i: number) => { const d = String(2345678 + i * 1111).slice(0, 7); let sum = 0; for (let k = 0; k < 7; k++) sum += Number(d[k]) * (8 - k); const rem = sum % 23; return `${d}${rem === 0 ? "W" : String.fromCharCode(64 + rem)}`; };

function periodRange(key: PeriodKey, from: string, to: string) {
  const now = new Date(); const wk = mondayOf(now);
  if (key === "thisWeek") return { a: wk, b: addDays(wk, 6) };
  if (key === "lastWeek") return { a: addDays(wk, -7), b: addDays(wk, -1) };
  if (key === "thisMonth") return { a: new Date(now.getFullYear(), now.getMonth(), 1), b: new Date(now.getFullYear(), now.getMonth() + 1, 0) };
  if (key === "lastMonth") return { a: new Date(now.getFullYear(), now.getMonth() - 1, 1), b: new Date(now.getFullYear(), now.getMonth(), 0) };
  const a = new Date(`${from}T00:00:00`), b = new Date(`${to}T00:00:00`); return { a, b: b < a ? a : b };
}

export type TimeEntryLite = { staffId: string; taskId: string; startAt: string; seconds: number };
export function PayslipsView({ scopeClientId, business, timeEntries = [], country = "" }: { scopeClientId: string; business: Business; timeEntries?: TimeEntryLite[]; country?: string }) {
  const [sample] = useSampleData();
  const [real, setReal] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [payroll, setPayroll] = useState<{ employer: PayrollEmployer; people: Record<string, PayrollPerson>; slips: PayslipRecord[] } | null>(null);
  const [std, setStd] = useState<PayRule>({ payType: "commission", payRate: 70 });
  const [demoSlips, setDemoSlips] = useState<PayslipRecord[]>([]);
  const [demoPeople] = useState<Record<string, PayrollPerson>>({});
  const [demoEmployer, setDemoEmployer] = useState<PayrollEmployer | null>(null);
  const [view, setView] = useState<PayslipRecord | null>(null);
  const [editPerson, setEditPerson] = useState("");
  const [editEmployer, setEditEmployer] = useState(false);
  const year = new Date().getFullYear();
  const site = useSiteSample(scopeClientId, sample);
  const load = useCallback(async () => {
    try {
      const from = new Date(year - 1, 11, 1), to = addDays(new Date(), 2);
      const [d, p, s] = await Promise.all([
        api<Data>(scopeClientId, undefined, `&from=${from.toISOString()}&to=${to.toISOString()}`),
        api<{ employer: PayrollEmployer; people: Record<string, PayrollPerson>; slips: PayslipRecord[] }>(scopeClientId, { action: "getPayroll", year }),
        api<PayRule>(scopeClientId, { action: "getDefaultPay" }).catch(() => null),
      ]);
      setReal(d); setPayroll(p); if (s) setStd({ payType: s.payType, payRate: s.payRate }); setErr("");
    } catch (e) { setErr(errText(e, "Payroll couldn't load.")); }
  }, [scopeClientId, year]);
  useEffect(() => { void load(); }, [load]);
  const data = useMemo(() => sample ? (!site.loaded ? null : sampleSchedule(real, mondayOf(new Date()), business.name, site)) : real, [sample, real, business.name, site]); // eslint-disable-line react-hooks/exhaustive-deps
  const head = <header className="crv-head ps-head"><div><h2>Payslips <span className="admin-badge" title="Only admins can see payroll">ADMIN</span></h2><p>Branded payslips for <b>{business.name}</b>, built from each person&apos;s finished appointments and pay split, with PAYE, USC and PRSI.</p></div>{data && (payroll || sample) && <button type="button" className="secondary-button" onClick={() => setEditEmployer(true)}>Employer details</button>}</header>;
  if (err && !sample) return <section className="crv ps-view">{head}<p className="dh-muted">{err}</p></section>;
  if (!data || (!payroll && !sample)) return <section className="crv ps-view">{head}<p className="dh-muted">Loading payroll…</p></section>;
  const employer: PayrollEmployer = sample ? (demoEmployer || { name: business.name, address: "12 Main Street, Galway, H91 X2Y3", employerNo: "1234567FA", phone: "091 555 0100", email: "" }) : { ...payroll!.employer, name: payroll!.employer.name || business.name };
  const people: Record<string, PayrollPerson> = sample ? Object.fromEntries(data.staff.map((p, i) => [p.id, demoPeople[p.id] || { ...DEFAULT_PERSON, pps: demoPps(i), employeeNo: `E${String(i + 1).padStart(3, "0")}` }])) : payroll!.people;
  const slips = sample ? demoSlips : payroll!.slips;
  const payOf = (p: Staff): PayRule => p.profile?.payType && p.profile.payType !== "none" ? { payType: p.profile.payType, payRate: p.profile.payRate || 0 } : std;
  const currency = data.calendars[0]?.currency || "EUR";
  const removeSlip = async (s: PayslipRecord) => { if (!(await appConfirm(`Delete payslip #${s.number} for ${s.staffName}?`))) return; if (sample) { setDemoSlips((l) => l.filter((x) => x.key !== s.key)); return; } try { await api(scopeClientId, { action: "deletePayslip", key: s.key }); setPayroll((cur) => cur ? { ...cur, slips: cur.slips.filter((x) => x.key !== s.key) } : cur); } catch (e) { await appAlert(errText(e, "Couldn't delete it.")); } };
  return <section className="crv ps-view" aria-label="Payslips">
    {head}
    {sample && <p className="ps-banner">Sample data: demo PPS numbers and figures. Nothing is saved.</p>}
    {!sample && !employer.employerNo && <p className="ps-banner warn">Add your Revenue employer registration number under <button type="button" className="text-button" onClick={() => setEditEmployer(true)}>Employer details</button>.</p>}
    <PayslipCreator symbol={currencySymbolFor(country, currency)} timeEntries={timeEntries} onEmailed={(rec) => setPayroll((cur) => cur ? { ...cur, slips: cur.slips.map((s) => s.key === rec.key ? rec : s) } : cur)} data={data} people={people} employer={employer} business={business} slips={slips} payOf={payOf} currency={currency} sample={sample} scopeClientId={scopeClientId} onEditPerson={setEditPerson}
      onIssued={(rec) => { if (sample) setDemoSlips((list) => [rec, ...list.filter((s) => s.key !== rec.key)]); else setPayroll((cur) => cur ? { ...cur, slips: [rec, ...cur.slips.filter((s) => s.key !== rec.key)] } : cur); }} />
    <div className="crv-history">
      <h3>Saved payslips</h3>
      <p className="crv-sub">Every payslip you issue is kept here for {year}; year-to-date figures come from this list.</p>
      {slips.length ? <ul>{[...slips].sort((a, b) => b.payDate.localeCompare(a.payDate) || b.number - a.number).map((s) => { const p = data.staff.find((x) => x.id === s.staffId); return <li key={s.key}>
        <Avatar person={p || { name: s.staffName }} size={34} />
        <span><b>{s.staffName} · {fmtDate(s.periodStart)} – {fmtDate(s.periodEnd)}</b><small>Payslip #{s.number} · paid {fmtDate(s.payDate)} · gross {moneyOf(s.result.gross, currency)} · net <b>{moneyOf(s.result.net, currency)}</b></small></span>
        <button type="button" className="secondary-button" onClick={() => setView(s)}>View</button>
        <button type="button" className="secondary-button" onClick={() => void downloadPayslipPdf(s, business, currency)}>PDF</button><button type="button" className="secondary-button" title={s.emailedAt ? `Emailed to ${s.emailedTo} on ${fmtDate(s.emailedAt.slice(0, 10))}` : "Email the PDF to them"} onClick={async () => { if (sample) { await appAlert("Sample data: nothing is emailed."); return; } try { const rec = await emailPayslip(s, business, currency, scopeClientId); setPayroll((cur) => cur ? { ...cur, slips: cur.slips.map((x) => x.key === rec.key ? rec : x) } : cur); await appAlert(`Payslip emailed to ${rec.emailedTo}.`); } catch (e) { await appAlert(errText(e, "Couldn't email it.")); } }}>{s.emailedAt ? "Emailed ✓" : "Email"}</button>
        <button type="button" className="text-button ps-del" aria-label={`Delete payslip ${s.number}`} onClick={() => void removeSlip(s)}>Delete</button>
      </li>; })}</ul> : <p className="muted">No saved payslips for {business.name} yet.</p>}
    </div>
    {view && <div className="bt-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setView(null); }}><div className="bt ps" role="dialog" aria-modal="true" aria-label="Payslip">
      <header className="bt-head"><div><p className="eyebrow">🧾 PAYSLIP #{view.number}</p><h2>{view.staffName}</h2></div><button type="button" className="bt-x" aria-label="Close" onClick={() => setView(null)}>×</button></header>
      <div className="ps-body"><PayslipDoc rec={view} business={business} currency={currency} /></div>
      <footer className="bt-foot"><span style={{ flex: 1 }} /><button type="button" className="secondary-button" onClick={() => printPayslip(view, business, currency)}>Print</button><button type="button" className="primary-button" onClick={() => void downloadPayslipPdf(view, business, currency)}>Download PDF</button></footer>
    </div></div>}
    {editPerson && data.staff.find((p) => p.id === editPerson) && <PaySettingsModal staff={data.staff.find((p) => p.id === editPerson)!} scope={scopeClientId} sample={sample} onClose={() => setEditPerson("")} onSaved={() => void load()} />}
    {editEmployer && <div className="bt-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setEditEmployer(false); }}><div className="bt ps ps-form" role="dialog" aria-modal="true" aria-label="Employer details">
      <header className="bt-head"><div><p className="eyebrow">EMPLOYER DETAILS <span className="admin-badge">ADMIN</span></p><h2>{employer.name || business.name}</h2><p>Shown at the top of every payslip.</p></div><button type="button" className="bt-x" aria-label="Close" onClick={() => setEditEmployer(false)}>×</button></header>
      <div className="ps-body"><PayrollEmployerForm value={employer} business={business} onSave={async (v) => { if (sample) setDemoEmployer(v); else { const r = await api<{ employer: PayrollEmployer }>(scopeClientId, { action: "savePayrollEmployer", employer: v }); setPayroll((cur) => cur ? { ...cur, employer: r.employer } : cur); } setEditEmployer(false); }} /></div>
    </div></div>}
  </section>;
}

const moneyOf = (n: number, currency: string) => { try { return new Intl.NumberFormat("en-IE", { style: "currency", currency }).format(n); } catch { return `€${n.toFixed(2)}`; } };

function PayslipCreator({ symbol = "€", data, people, employer, business, slips, payOf, currency, sample, scopeClientId, onIssued, onEditPerson, timeEntries, onEmailed }: { symbol?: string; timeEntries: TimeEntryLite[]; onEmailed: (rec: PayslipRecord) => void; data: Data; people: Record<string, PayrollPerson>; employer: PayrollEmployer; business: Business; slips: PayslipRecord[]; payOf: (p: Staff) => PayRule; currency: string; sample: boolean; scopeClientId: string; onIssued: (rec: PayslipRecord) => void; onEditPerson: (id: string) => void }) {
  const [who, setWho] = useState(data.staff[0]?.id || "");
  const [period, setPeriod] = useState<PeriodKey>(sample ? "thisMonth" : "lastMonth");
  const [from, setFrom] = useState(() => ymd(addDays(new Date(), -30)));
  const [to, setTo] = useState(() => ymd(new Date()));
  const range = periodRange(period, from, to);
  const [payDate, setPayDate] = useState("");
  const [extras, setExtras] = useState<PayLine[]>([]);
  const [cuts, setCuts] = useState<PayLine[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [shown, setShown] = useState(false);
  const [adjust, setAdjust] = useState(false);
  const [hoursOverride, setHoursOverride] = useState("");
  const [customAmount, setCustomAmount] = useState("");
  const [generating, setGenerating] = useState(false);
  const genTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(genTimer.current), []);
  const whoName = firstName(data.staff.find((p) => p.id === who)?.name || "");
  const genSteps = useMemo(() => ["Gathering details…", `Finding ${whoName}'s finished appointments…`, "Working out PAYE, USC and PRSI…", "Adding your logo and year-to-date totals…"], [whoName]);
  const generate = () => { setMsg(""); setShown(false); setGenerating(true); window.clearTimeout(genTimer.current); genTimer.current = window.setTimeout(() => { setGenerating(false); setShown(true); }, 4600); };
  useEffect(() => { if (!data.staff.some((p) => p.id === who)) setWho(data.staff[0]?.id || ""); }, [data.staff, who]);
  const reset = () => { window.clearTimeout(genTimer.current); setGenerating(false); setShown(false); setMsg(""); setExtras([]); setCuts([]); setAdjust(false); setHoursOverride(""); setCustomAmount(""); };
  const person = data.staff.find((p) => p.id === who);
  const details = people[who] || { ...DEFAULT_PERSON };
  const periodStart = ymd(range.a), periodEnd = ymd(range.b), pay = payDate || periodEnd;
  const cal = new Map(data.calendars.map((c) => [c.id, c]));
  const priceOf = (b: Booking) => { const n = Number((b.answers.find((x) => /^price$/i.test(x.label))?.value || "").replace(/[^0-9.]/g, "")); return n > 0 ? n : (cal.get(b.calendarId)?.price || 0); };
  const rule = person ? payOf(person) : { payType: "none" as const, payRate: 0 };
  const done = person ? data.bookings.filter((b) => b.staffIds.includes(who) && ymd(new Date(b.start)) >= periodStart && ymd(new Date(b.start)) <= periodEnd && (b.status === "completed" || (b.status === "booked" && Date.parse(b.end) < Date.now()))) : [];
  // One earnings line per service: count, hours and value at this person's split.
  const groups = new Map<string, { n: number; h: number; v: number }>();
  for (const b of done) { const share = 1 / Math.max(1, b.staffIds.length); const k = cal.get(b.calendarId)?.name || "Appointments"; const g = groups.get(k) || { n: 0, h: 0, v: 0 }; g.n++; g.h += (Date.parse(b.end) - Date.parse(b.start)) / 3_600_000 * share; g.v += priceOf(b) * share; groups.set(k, g); }
  // Hours for hourly staff: clock-ins first, then the task timer, then finished appointments (or typed in by hand).
  const inPeriod = (iso: string) => { const d = ymd(new Date(iso)); return d >= periodStart && d <= periodEnd; };
  const mine = timeEntries.filter((e) => e.staffId === who && inPeriod(e.startAt));
  const clockH = mine.filter((e) => e.taskId === "clock").reduce((n, e) => n + e.seconds / 3600, 0);
  const timerH = mine.filter((e) => e.taskId !== "clock").reduce((n, e) => n + e.seconds / 3600, 0);
  const apptH = [...groups.values()].reduce((n, g) => n + g.h, 0);
  const auto = clockH > 0 ? { h: clockH, src: "clocked in" } : timerH > 0 ? { h: timerH, src: "task timer" } : { h: apptH, src: "appointments" };
  const manualH = hoursOverride.trim() === "" ? null : Math.max(0, Number(hoursOverride) || 0);
  const hours = Math.round((manualH ?? auto.h) * 100) / 100;
  const days = Math.round((range.b.getTime() - range.a.getTime()) / 86_400_000) + 1;
  const isMonth = range.a.getDate() === 1 && addDays(range.b, 1).getDate() === 1 && range.a.getMonth() === range.b.getMonth();
  const salaryPart = isMonth ? 1 / 12 : days === 7 ? 1 / 52 : days === 14 ? 1 / 26 : days / 365;
  const workLines: PayLine[] = rule.payType === "hourly"
    ? (hours > 0 ? [{ label: "Hours worked", detail: `${hours.toFixed(2)}h @ ${moneyOf(rule.payRate, currency)}/h · ${manualH !== null ? "entered by hand" : auto.src}`, amount: Math.round(hours * rule.payRate * 100) / 100 }] : [])
    : rule.payType === "salary"
      ? [{ label: "Salary", detail: `${moneyOf(rule.payRate, currency)} a year · ${isMonth ? "monthly" : days === 7 ? "weekly" : days === 14 ? "fortnightly" : `${days} days`}`, amount: Math.round(rule.payRate * salaryPart * 100) / 100 }]
      : [...groups.entries()].map(([k, g]) => ({ label: k, detail: `${g.n} appt${g.n === 1 ? "" : "s"} · ${g.h.toFixed(1)}h · ${moneyOf(g.v, currency)} work @ ${rule.payRate}%`, amount: Math.round((rule.payType === "commission" ? g.v * rule.payRate / 100 : 0) * 100) / 100 })).filter((l) => l.amount > 0);
  // A custom amount typed in replaces the worked-out pay with one line.
  const calcTotal = Math.round(workLines.reduce((n, l) => n + l.amount, 0) * 100) / 100;
  const custom = customAmount.trim() === "" ? null : Math.max(0, Math.round((Number(customAmount) || 0) * 100) / 100);
  const baseLines: PayLine[] = custom === null ? workLines : custom > 0 ? [{ label: rule.payType === "salary" ? "Salary" : rule.payType === "hourly" ? "Wages" : "Pay", detail: "Amount entered by hand", amount: custom }] : [];
  const earnings = [...baseLines, ...extras.filter((l) => l.label && l.amount)];
  const deductions = cuts.filter((l) => l.label && l.amount);
  const key = `${who}:${periodStart}:${periodEnd}`;
  const already = slips.find((s) => s.key === key);
  const localCompute = (): PayslipRecord => {
    const ytd = slips.filter((s) => s.staffId === who && s.key !== key && s.payDate.slice(0, 4) === pay.slice(0, 4) && (s.payDate < pay || (s.payDate === pay && s.key < key))).reduce((t, s) => ({ gross: t.gross + s.result.gross, taxable: t.taxable + s.result.taxable, paye: t.paye + s.result.paye, usc: t.usc + s.result.usc, prsi: t.prsi + s.result.prsiEE, net: t.net + s.result.net, pension: t.pension + s.result.pension }), { ...EMPTY_YTD });
    const result = computePayslip({ person: details, gross: earnings.reduce((n, l) => n + l.amount, 0), otherDeductions: deductions.reduce((n, l) => n + Math.abs(l.amount), 0), payDate: pay, periodStart, periodEnd, ytd });
    return { key, number: already?.number || slips.reduce((m, s) => Math.max(m, s.number || 0), 0) + 1, staffId: who, staffName: firstName(person?.name || ""), role: person?.role || "", payDate: pay, periodStart, periodEnd, issuedAt: new Date().toISOString(), note, earnings, deductions, employer, person: details, result };
  };
  const preview = shown && person ? localCompute() : null;
  const issue = async (andEmail = false) => {
    if (!person) return; setBusy(true); setMsg("");
    try {
      const rec = sample ? localCompute() : (await api<{ slip: PayslipRecord }>(scopeClientId, { action: "issuePayslip", staffId: who, payDate: pay, periodStart, periodEnd, earnings, deductions, note })).slip;
      onIssued(rec);
      if (!sample && rec.result.gross > 0) {
        const entries = [{ id: `payslip-${rec.key}`, description: `Wages · ${rec.staffName} · payslip #${rec.number} (${fmtDate(periodStart)} – ${fmtDate(periodEnd)})`, amount: rec.result.gross, date: rec.payDate, clientId: data.scope || scopeClientId || "" }];
        if (rec.result.prsiER > 0) entries.push({ id: `payslip-er-${rec.key}`, description: `Employer PRSI · ${rec.staffName} · payslip #${rec.number}`, amount: rec.result.prsiER, date: rec.payDate, clientId: data.scope || scopeClientId || "" });
        window.dispatchEvent(new CustomEvent("f2b-staff-pay-expense", { detail: { entries } }));
      }
      let mailed = "";
      if (andEmail && !sample) { try { const sent = await emailPayslip(rec, business, currency, scopeClientId); onEmailed(sent); mailed = ` Emailed to ${sent.emailedTo}.`; } catch (e) { mailed = ` Not emailed: ${errText(e, "email failed")}`; } }
      setMsg(sample ? `Sample: saved on this screen only (nothing added to Books${andEmail ? " or emailed" : ""}).` : `Payslip #${rec.number} saved and added to Books (wages${rec.result.prsiER > 0 ? " + employer PRSI" : ""}).${mailed}`);
    } catch (e) { setMsg(errText(e, "Couldn't save the payslip.")); }
    setBusy(false);
  };
  const lineEditor = (list: PayLine[], set: (l: PayLine[]) => void, kind: "pay" | "cut") => <div className="ps-lines">
    {list.map((l, i) => <div key={i} className="ps-line"><input aria-label="Description" value={l.label} placeholder={kind === "pay" ? "e.g. Tips, bonus, holiday pay" : "e.g. Advance repaid"} maxLength={120} onChange={(e) => set(list.map((x, j) => j === i ? { ...x, label: e.target.value } : x))} /><input aria-label="Amount" type="number" step="0.01" min={0} value={l.amount || ""} placeholder="0.00" onChange={(e) => set(list.map((x, j) => j === i ? { ...x, amount: Number(e.target.value) || 0 } : x))} /><button type="button" className="iv-btn" aria-label="Remove" onClick={() => set(list.filter((_, j) => j !== i))}>×</button></div>)}
    <button type="button" className="text-button" onClick={() => set([...list, { label: "", detail: "", amount: 0 }])}>+ {kind === "pay" ? "Add pay" : "Add deduction"}</button>
  </div>;
  return <>
    <div className="crv-types ps-staff" role="radiogroup" aria-label="Staff member">
      {data.staff.map((p) => { const d = people[p.id]; const r = payOf(p); const ppsOk = d?.employment === "contractor" || validPps(d?.pps || ""); return <div key={p.id} role="radio" tabIndex={0} aria-checked={who === p.id} className={`crv-type ps-card ${who === p.id ? "on" : ""}`} onClick={() => { if (who !== p.id) { setWho(p.id); reset(); } }} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setWho(p.id); reset(); } }}>
        <Avatar person={p} size={40} />
        <span><b>{firstName(p.name)}</b><small>{r.payType === "hourly" ? `${moneyOf(r.payRate, currency)}/h` : r.payType === "salary" ? `${moneyOf(r.payRate, currency)}/yr` : r.payType === "commission" ? `${r.payRate}% commission` : "No pay set"} · {d?.employment === "contractor" ? "Contractor" : ppsOk ? `PPS ${maskPps(d!.pps)}` : <em className="ps-missing">PPS missing</em>}</small></span>
        <button type="button" className="ps-card-edit" title={`Edit ${firstName(p.name)}'s pay and tax settings`} aria-label={`Edit ${firstName(p.name)}'s pay settings`} onClick={(e) => { e.stopPropagation(); onEditPerson(p.id); }}><Settings2 size={15} /></button>
      </div>; })}
      {!data.staff.length && <p className="dh-muted">No staff in this account yet.</p>}
    </div>
    <div className="crv-controls">
      <label className="crv-field"><span>Period</span><select value={period} onChange={(e) => { setPeriod(e.target.value as PeriodKey); reset(); }}>{PERIOD_PRESETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      {period === "custom" && <><label className="crv-field"><span>From</span><input type="date" value={from} max={to} onChange={(e) => { if (e.target.value) { setFrom(e.target.value); reset(); } }} /></label><label className="crv-field"><span>To</span><input type="date" value={to} min={from} onChange={(e) => { if (e.target.value) { setTo(e.target.value); reset(); } }} /></label></>}
      <label className="crv-field"><span>Pay date</span><input type="date" value={pay} onChange={(e) => setPayDate(e.target.value)} /></label>
      {rule.payType === "hourly" && <label className="crv-field ps-hours"><span>Hours</span><input type="number" min={0} step="0.25" value={hoursOverride} placeholder={auto.h.toFixed(2)} onChange={(e) => setHoursOverride(e.target.value)} title={`Leave empty to use ${auto.h.toFixed(2)}h from ${auto.src}`} /></label>}
      <label className="crv-field ps-hours"><span>Custom amount</span><input type="number" min={0} step="0.01" value={customAmount} placeholder={calcTotal ? calcTotal.toFixed(2) : "0.00"} onChange={(e) => setCustomAmount(e.target.value)} title={calcTotal ? `Leave empty to use ${moneyOf(calcTotal, currency)} worked out for this period` : "Type the gross pay for this payslip"} /></label>
      <span className="crv-range">{fmtDate(periodStart)} – {fmtDate(periodEnd)} · {rule.payType === "hourly" ? `${hours.toFixed(2)}h ${manualH !== null ? "entered by hand" : `from ${auto.src}`}` : rule.payType === "salary" ? "Salary" : `${done.length} finished appointment${done.length === 1 ? "" : "s"}`}{person ? <> · <button type="button" className="text-button" onClick={() => onEditPerson(who)}>{firstName(person.name)}&apos;s pay settings</button></> : null}</span>
      <button type="button" className="primary-button crv-go" disabled={!person || generating} onClick={generate}>{generating ? "Generating…" : shown ? "Regenerate" : "Generate preview"}</button>
    </div>
    {generating && person && <ReportGeneratingAnimation variant="payslip" symbol={symbol} title={`Generating ${firstName(person.name)}'s payslip`} steps={genSteps} />}
    {preview && <div className="crv-preview ps-preview" ref={(el) => { if (el && !el.dataset.seen) { el.dataset.seen = "1"; requestAnimationFrame(() => el.scrollIntoView({ behavior: "smooth", block: "start" })); } }}>
      <div className="crv-bar">
        <span className="crv-live">{already ? `Payslip #${already.number} already saved for this period — saving again replaces it` : "Preview · not saved yet"}</span>
        <span className="crv-spacer" />
        <button type="button" className={`secondary-button ${adjust ? "on" : ""}`} onClick={() => setAdjust((v) => !v)}>{adjust ? "Hide extras" : "Add pay or deductions"}</button>
        <button type="button" className="secondary-button" onClick={() => void downloadPayslipPdf(preview, business, currency)}>Download PDF</button>
        <button type="button" className="secondary-button" disabled={busy || !earnings.length} onClick={() => void issue(true)} title="Saves the payslip and emails the PDF to them">Save &amp; email</button>
        <button type="button" className="primary-button" disabled={busy || !earnings.length} onClick={() => void issue()}>{busy ? "Saving…" : already ? "Save again" : "Save payslip"}</button>
      </div>
      {msg && <p className="crv-notice" role="status">{msg}</p>}
      {adjust && <div className="ps-two">
        <div><h4>Extra pay</h4>{lineEditor(extras, setExtras, "pay")}</div>
        <div><h4>Other deductions</h4>{lineEditor(cuts, setCuts, "cut")}<label className="ps-notelabel">Note on the payslip<input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Paid by bank transfer" /></label></div>
      </div>}
      {!earnings.length && <p className="dh-muted">No pay worked out for {firstName(person!.name)} in this period. Type a <b>Custom amount</b> above, or use “Add pay or deductions”.</p>}
      <PayslipDoc rec={preview} business={business} currency={currency} />
    </div>}
  </>;
}

function PayslipDoc({ rec, business, currency }: { rec: PayslipRecord; business: Business; currency: string }) {
  const r = rec.result; const m = (n: number) => moneyOf(n, currency);
  const contractor = r.employment === "contractor";
  const basisLabel = r.basis === "cumulative" ? "Cumulative" : r.basis === "week1" ? (rec.person.frequency === "monthly" ? "Month 1" : "Week 1") : "Emergency";
  const logo = business.logo && /^(https?:|data:image\/|\/)/.test(business.logo) ? business.logo : "";
  return <div className="ps-doc" id={`payslip-${rec.key}`}>
    <div className="ps-top">
      <div className="ps-brand">{logo ? <img src={logo} alt={rec.employer.name || business.name} data-keep-logo="" /> : null}<div><b>{rec.employer.name || business.name}</b>{rec.employer.address && <div>{rec.employer.address}</div>}{rec.employer.employerNo && <div>Employer reg. no. {rec.employer.employerNo}</div>}</div></div>
      <div className="ps-title"><h1>{contractor ? "Payment statement" : "Payslip"}</h1><div>No. {rec.number}</div><div>Pay date {fmtDate(rec.payDate)}</div></div>
    </div>
    <div className="ps-meta">
      <div><small>Employee</small><b>{rec.staffName}</b>{rec.role && <em>{rec.role}</em>}</div>
      <div><small>PPS number</small><b>{contractor ? "n/a" : (rec.person.pps || "Not provided")}</b>{rec.person.employeeNo && <em>Employee no. {rec.person.employeeNo}</em>}</div>
      <div><small>Pay period</small><b>{fmtDate(rec.periodStart)} – {fmtDate(rec.periodEnd)}</b><em>{contractor ? "Self-employed" : `${rec.person.frequency[0].toUpperCase()}${rec.person.frequency.slice(1)} · period ${r.period} of ${r.periods}`}</em></div>
      <div><small>Tax details</small><b>{contractor ? "Not on PAYE" : `${basisLabel} basis · PRSI ${r.prsiClass}${r.prsiWeeks ? ` (${r.prsiWeeks} wk${r.prsiWeeks === 1 ? "" : "s"})` : ""}`}</b><em>{contractor ? "" : `USC ${rec.person.uscStatus}`}</em></div>
    </div>
    <div className="ps-cols">
      <table><thead><tr><th>Earnings</th><th className="r">Amount</th></tr></thead><tbody>
        {rec.earnings.map((l, i) => <tr key={i}><td>{l.label}{l.detail && <small>{l.detail}</small>}</td><td className="r">{m(l.amount)}</td></tr>)}
        <tr className="tot"><td>Gross pay</td><td className="r">{m(r.gross)}</td></tr>
      </tbody></table>
      <table><thead><tr><th>Deductions</th><th className="r">Amount</th></tr></thead><tbody>
        {!contractor && <><tr><td>PAYE income tax{r.payeHigher > 0 && r.payeStandard > 0 ? <small>20%: {m(r.payeStandard)} · 40%: {m(r.payeHigher)}</small> : null}</td><td className="r">{m(r.paye)}</td></tr>
        <tr><td>USC</td><td className="r">{m(r.usc)}</td></tr>
        <tr><td>PRSI (employee, class {r.prsiClass})</td><td className="r">{m(r.prsiEE)}</td></tr>
        {r.pension > 0 && <tr><td>Pension ({rec.person.pensionPct}%)</td><td className="r">{m(r.pension)}</td></tr>}</>}
        {rec.deductions.map((l, i) => <tr key={i}><td>{l.label}</td><td className="r">{m(Math.abs(l.amount))}</td></tr>)}
        <tr className="tot"><td>Total deductions</td><td className="r">{m(r.totalDeductions)}</td></tr>
      </tbody></table>
    </div>
    <div className="ps-net"><div><small>Net pay</small><b>{m(r.net)}</b><em>{rec.person.paymentMethod}</em></div></div>
    {!contractor && <div className="ps-cols ps-small">
      <table><thead><tr><th colSpan={2}>This period</th></tr></thead><tbody>
        <tr><td>Tax credits</td><td className="r">{m(r.taxCredits)}</td></tr>
        <tr><td>Standard rate cut-off point</td><td className="r">{m(r.srcop)}</td></tr>
        <tr><td>Taxable pay</td><td className="r">{m(r.taxable)}</td></tr>
        <tr><td>Employer PRSI (paid by employer)</td><td className="r">{m(r.prsiER)}</td></tr>
      </tbody></table>
      <table><thead><tr><th colSpan={2}>Year to date ({rec.payDate.slice(0, 4)})</th></tr></thead><tbody>
        <tr><td>Gross pay</td><td className="r">{m(r.ytd.gross)}</td></tr>
        <tr><td>PAYE</td><td className="r">{m(r.ytd.paye)}</td></tr>
        <tr><td>USC</td><td className="r">{m(r.ytd.usc)}</td></tr>
        <tr><td>Employee PRSI</td><td className="r">{m(r.ytd.prsi)}</td></tr>
        <tr><td>Net pay</td><td className="r">{m(r.ytd.net)}</td></tr>
      </tbody></table>
    </div>}
    {rec.note && <p className="ps-note">{rec.note}</p>}
    {r.notes.map((n, i) => <p key={i} className="ps-note warn">{n}</p>)}
    <p className="ps-foot">Issued {new Date(rec.issuedAt).toLocaleDateString("en-IE", { day: "numeric", month: "long", year: "numeric" })} · {rec.earnings.some((l) => /by hand/i.test(l.detail || "")) ? "Earnings entered by hand." : "Earnings from appointment records."} {contractor ? "" : `PAYE, USC and PRSI worked out with ${rec.payDate.slice(0, 4)} Irish rates from the tax credits and cut-off point on file. Check them against the employee's Revenue Payroll Notification (RPN) and report each payment to Revenue.`}</p>
  </div>;
}

function printPayslip(rec: PayslipRecord, business: Business, currency: string) {
  const host = document.createElement("div"); host.style.position = "fixed"; host.style.left = "-10000px"; document.body.appendChild(host);
  import("react-dom/client").then(({ createRoot }) => {
    const root = createRoot(host); root.render(<PayslipDoc rec={rec} business={business} currency={currency} />);
    window.setTimeout(() => {
      const html = host.innerHTML; root.unmount(); host.remove();
      const w = window.open("", "_blank", "width=860,height=1100"); if (!w) { void appAlert("Allow pop-ups to print the payslip."); return; }
      w.document.write(`<!doctype html><html><head><title>Payslip ${rec.number} · ${rec.staffName.replace(/[<>]/g, "")}</title><style>${PAYSLIP_PRINT_CSS}</style></head><body>${html}<script>window.onload=()=>{setTimeout(()=>window.print(),250)}<\/script></body></html>`);
      w.document.close();
    }, 60);
  }).catch(() => { host.remove(); });
}

// Logo → JPEG (white background) so it can go inside the PDF.
async function logoForPdf(src: string): Promise<PdfLogo | null> {
  if (!src || !/^(https?:|data:image\/|\/)/.test(src)) return null;
  try {
    const img = new Image(); img.crossOrigin = "anonymous";
    await new Promise<void>((ok, bad) => { img.onload = () => ok(); img.onerror = () => bad(new Error("logo")); img.src = src; });
    const scale = Math.min(1, 360 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale)), h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d"); if (!g) return null;
    g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
    const bin = atob(c.toDataURL("image/jpeg", 0.92).split(",")[1]); const jpeg = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) jpeg[i] = bin.charCodeAt(i);
    return { jpeg, width: w, height: h };
  } catch { return null; }
}
async function payslipPdf(rec: PayslipRecord, business: Business, currency: string) { return buildPayslipPdf(rec, { currency, businessName: business.name, logo: await logoForPdf(business.logo) }); }
const pdfName = (rec: PayslipRecord) => `Payslip-${rec.number}-${rec.staffName.replace(/[^A-Za-z0-9]+/g, "-")}-${rec.periodEnd}.pdf`;
async function downloadPayslipPdf(rec: PayslipRecord, business: Business, currency: string) {
  const bytes = await payslipPdf(rec, business, currency);
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
  const a = document.createElement("a"); a.href = url; a.download = pdfName(rec); document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
async function emailPayslip(rec: PayslipRecord, business: Business, currency: string, scope: string): Promise<PayslipRecord> {
  const pdf = bytesToBase64(await payslipPdf(rec, business, currency));
  return (await api<{ slip: PayslipRecord }>(scope, { action: "emailPayslip", key: rec.key, pdf, currency, businessName: business.name })).slip;
}

const PAYSLIP_PRINT_CSS = `body{font-family:Inter,Arial,sans-serif;color:#101828;margin:28px;font-size:12px}.ps-doc{max-width:780px;margin:0 auto}.ps-top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;border-bottom:2px solid #101828;padding-bottom:12px}.ps-brand{display:flex;gap:12px;align-items:center}.ps-brand img{max-height:56px;max-width:160px;object-fit:contain}.ps-brand b{font-size:15px}.ps-title{text-align:right}.ps-title h1{font-size:22px;margin:0 0 4px}.ps-meta{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:14px 0}.ps-meta div{border:1px solid #e4e7ec;border-radius:8px;padding:8px}.ps-meta small{display:block;font-size:9.5px;color:#667085;text-transform:uppercase;letter-spacing:.04em}.ps-meta b{display:block;font-size:12px}.ps-meta em{display:block;font-style:normal;color:#667085;font-size:10.5px}.ps-cols{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:6px}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #eaecf0;vertical-align:top}th{font-size:9.5px;text-transform:uppercase;color:#667085;letter-spacing:.04em}td small{display:block;color:#667085;font-size:10px}.r{text-align:right;white-space:nowrap}tr.tot td{font-weight:700;border-top:1.5px solid #101828}.ps-net{display:flex;justify-content:flex-end;margin:14px 0}.ps-net div{border:2px solid #101828;border-radius:10px;padding:10px 18px;text-align:right}.ps-net small{display:block;font-size:10px;text-transform:uppercase;color:#667085}.ps-net b{font-size:24px}.ps-net em{display:block;font-style:normal;color:#667085;font-size:10.5px}.ps-small td,.ps-small th{font-size:11px}.ps-note{margin:10px 0 0;color:#475467}.ps-note.warn{color:#b54708}.ps-foot{margin-top:20px;font-size:9.5px;color:#98a2b3}`;

// Pay & tax settings for one person: commission toggle (own split or the standard split), otherwise hourly or salary,
// plus PPS and Revenue (RPN) details. Used in Team → staff settings, Books → Settings and on the Payslips page.
type PayKind = "commission" | "hourly" | "salary";
export function StaffPaySettings({ staffId, scope = "", staffName = "", sample = false, onSaved, onCancel }: { staffId: string; scope?: string; staffName?: string; sample?: boolean; onSaved?: () => void; onCancel?: () => void }) {
  const [loaded, setLoaded] = useState(false);
  const [profile, setProfile] = useState<StaffProfile | null>(null);
  const [std, setStd] = useState<PayRule>({ payType: "commission", payRate: 70 });
  const [kind, setKind] = useState<PayKind>("commission");
  const [ownSplit, setOwnSplit] = useState(false);
  const [rate, setRate] = useState("");
  const [form, setForm] = useState<PayrollPerson>({ ...DEFAULT_PERSON });
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    if (sample || !staffId) { setLoaded(true); return; }
    Promise.all([
      api<{ profile: StaffProfile | null }>(scope, { action: "getProfile", staffId }).catch(() => ({ profile: null })),
      api<PayRule>(scope, { action: "getDefaultPay" }).catch(() => null),
      api<{ people: Record<string, PayrollPerson> }>(scope, { action: "getPayroll", year: new Date().getFullYear() }),
    ]).then(([p, d, pr]) => {
      if (!live) return;
      setProfile(p.profile); if (d) setStd({ payType: d.payType, payRate: d.payRate });
      const t = p.profile?.payType;
      if (t === "hourly" || t === "salary") { setKind(t); setRate(String(p.profile?.payRate || "")); }
      else if (t === "commission") { setKind("commission"); setOwnSplit(true); setRate(String(p.profile?.payRate || "")); }
      else { setKind(d?.payType === "hourly" ? "hourly" : "commission"); setOwnSplit(false); setRate(d?.payType === "hourly" ? String(d.payRate) : ""); }
      setForm({ ...DEFAULT_PERSON, ...(pr.people[staffId] || {}) }); setLoaded(true);
    }).catch((e) => { if (live) { setErr(errText(e, "Pay settings couldn't load.")); setLoaded(true); } });
    return () => { live = false; };
  }, [staffId, scope, sample]);
  const set = <K extends keyof PayrollPerson>(k: K, v: PayrollPerson[K]) => setForm((f) => ({ ...f, [k]: v }));
  const save = async () => {
    const pps = normalisePps(form.pps);
    if (form.employment === "employee" && pps && !validPps(pps)) { setMsg("That PPS number isn't valid. It's 7 digits then one or two letters, e.g. 1234567TA."); return; }
    const n = Number(rate) || 0;
    if (kind === "commission" && ownSplit && (n <= 0 || n > 100)) { setMsg("Enter the staff share as a % between 1 and 100."); return; }
    if (kind !== "commission" && n <= 0) { setMsg(kind === "hourly" ? "Enter the hourly rate." : "Enter the yearly salary."); return; }
    if (sample) { setMsg("Sample data: nothing saved."); return; }
    setBusy(true); setMsg("");
    try {
      const pay = kind === "commission" ? (ownSplit ? { payType: "commission" as const, payRate: n } : { payType: "none" as const, payRate: 0 }) : { payType: kind, payRate: n };
      await api(scope, { action: "saveProfile", staffId, profile: { ...(profile || { showReviews: false, showPhotos: false, title: "", bio: "", reviews: [], photos: [] }), ...pay } });
      await api(scope, { action: "savePayrollPerson", staffId, person: { ...form, pps } });
      // The hourly rate is also this person's cost rate, so tracked task time is costed the same way.
      if (kind === "hourly") window.dispatchEvent(new CustomEvent("f2b-staff-rate", { detail: { staffId, rate: n } }));
      setMsg("Saved."); onSaved?.();
    } catch (e) { setMsg(errText(e, "Couldn't save.")); }
    setBusy(false);
  };
  if (!loaded) return <p className="dh-muted">Loading pay settings…</p>;
  if (err) return <p className="dh-muted">{err}</p>;
  const n = Number(rate) || 0;
  return <div className="ps-paysettings" aria-label={`Pay settings for ${staffName}`}>
    <div className="ps-pay-row">
      <div className="sch-seg ps-paytype" role="tablist" aria-label="Pay type">{(["commission", "hourly", "salary"] as const).map((k) => <button key={k} type="button" role="tab" aria-selected={kind === k} className={kind === k ? "on" : ""} onClick={() => { if (k === kind) return; setKind(k); setRate(""); setOwnSplit(false); }}>{k === "commission" ? "Commission split" : k === "hourly" ? "Hourly rate only" : "Salary"}</button>)}</div>
    </div>
    {kind === "commission" ? <div className="ps-pay-row">
      <label className="ps-check"><input type="checkbox" checked={!ownSplit} onChange={(e) => { setOwnSplit(!e.target.checked); setRate(""); }} /> Use the standard split{std.payType === "commission" ? ` (staff ${std.payRate}% · business ${100 - std.payRate}%)` : ""}</label>
      {ownSplit && <label className="ps-inline">Staff share<input type="number" min={1} max={100} step="1" value={rate} placeholder="70" onChange={(e) => setRate(e.target.value)} />%<small>{n > 0 && n <= 100 ? `Business keeps ${100 - n}%` : ""}</small></label>}
    </div> : <div className="ps-pay-row">
      <label className="ps-inline">{kind === "hourly" ? "Hourly rate" : "Yearly salary"}<span className="ps-cur">€</span><input type="number" min={0} step={kind === "hourly" ? "0.5" : "100"} value={rate} placeholder={kind === "hourly" ? "15.00" : "38000"} onChange={(e) => setRate(e.target.value)} /><small>{kind === "hourly" ? "Hours come from clock-ins, otherwise the task timer, otherwise finished appointments." : n > 0 ? `≈ €${(n / 12).toFixed(2)} a month` : ""}</small></label>
    </div>}
    <h4 className="ps-sub">Payroll &amp; tax</h4>
    <div className="form-grid ps-grid">
      <label>Employment<select value={form.employment} onChange={(e) => set("employment", e.target.value as PayrollPerson["employment"])}><option value="employee">Employee (PAYE)</option><option value="contractor">Self-employed contractor</option></select></label>
      <label>PPS number<input value={form.pps} maxLength={12} autoComplete="off" placeholder="1234567TA" onChange={(e) => set("pps", e.target.value.toUpperCase())} /></label>
      <label>Employee / works no.<input value={form.employeeNo} maxLength={30} onChange={(e) => set("employeeNo", e.target.value)} /></label>
      <label>Pay frequency<select value={form.frequency} onChange={(e) => set("frequency", e.target.value as PayrollPerson["frequency"])}><option value="weekly">Weekly</option><option value="fortnightly">Fortnightly</option><option value="monthly">Monthly</option></select></label>
      {form.employment === "employee" && <>
        <label>Tax basis<select value={form.basis} onChange={(e) => set("basis", e.target.value as PayrollPerson["basis"])}><option value="cumulative">Cumulative</option><option value="week1">Week 1 / Month 1</option><option value="emergency">Emergency</option></select></label>
        <label>Annual tax credits (€)<input type="number" min={0} step="1" value={form.taxCredits} onChange={(e) => set("taxCredits", Number(e.target.value) || 0)} /></label>
        <label>Annual cut-off point (€)<input type="number" min={0} step="1" value={form.srcop} onChange={(e) => set("srcop", Number(e.target.value) || 0)} /></label>
        <label>USC status<select value={form.uscStatus} onChange={(e) => set("uscStatus", e.target.value as PayrollPerson["uscStatus"])}><option value="ordinary">Ordinary</option><option value="reduced">Reduced (medical card)</option><option value="exempt">Exempt</option></select></label>
        <label>PRSI class<select value={form.prsiClass} onChange={(e) => set("prsiClass", e.target.value as PayrollPerson["prsiClass"])}><option value="A">A (most employees)</option><option value="S">S (proprietary director)</option><option value="M">M (no PRSI)</option></select></label>
        <label>Pension contribution (%)<input type="number" min={0} max={100} step="0.5" value={form.pensionPct} onChange={(e) => set("pensionPct", Number(e.target.value) || 0)} /></label>
      </>}
      <label>Start date<input type="date" value={form.startDate} onChange={(e) => set("startDate", e.target.value)} /></label>
      <label>Payment method<input value={form.paymentMethod} maxLength={60} onChange={(e) => set("paymentMethod", e.target.value)} /></label>
    </div>
    <p className="iv-small">Tax credits, cut-off point and USC status come from the employee&apos;s Revenue Payroll Notification (RPN).</p>
    <div className="ps-actions"><span className="bt-status" role="status">{msg}</span><span style={{ flex: 1 }} />{onCancel && <button type="button" className="secondary-button" onClick={onCancel}>Cancel</button>}<button type="button" className="primary-button" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save pay settings"}</button></div>
  </div>;
}

function PaySettingsModal({ staff, scope, sample, onClose, onSaved }: { staff: Staff; scope: string; sample: boolean; onClose: () => void; onSaved: () => void }) {
  return <div className="bt-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><div className="bt ps ps-form" role="dialog" aria-modal="true" aria-label="Pay settings">
    <header className="bt-head"><div><p className="eyebrow">PAY SETTINGS <span className="admin-badge">ADMIN</span></p><h2>{firstName(staff.name)}</h2></div><button type="button" className="bt-x" aria-label="Close" onClick={onClose}>×</button></header>
    <div className="ps-body"><StaffPaySettings staffId={staff.id} scope={scope} staffName={firstName(staff.name)} sample={sample} onCancel={onClose} onSaved={() => { onSaved(); onClose(); }} /></div>
  </div></div>;
}

function StdSplitEditor({ value, msg, onSave }: { value: PayRule; msg: string; onSave: (v: PayRule) => void }) {
  const [t, setT] = useState<"commission" | "hourly">(value.payType === "hourly" ? "hourly" : "commission");
  const [rate, setRate] = useState(String(value.payRate || ""));
  useEffect(() => { setT(value.payType === "hourly" ? "hourly" : "commission"); setRate(String(value.payRate || "")); }, [value.payType, value.payRate]);
  const n = Number(rate) || 0;
  // Switching type clears the number so a 70% split never turns into €70 an hour by accident.
  const pick = (next: "commission" | "hourly") => { if (next === t) return; setT(next); setRate(next === value.payType ? String(value.payRate || "") : ""); };
  return <div className="ps-std">
    <select aria-label="Standard pay type" value={t} onChange={(e) => pick(e.target.value as "commission" | "hourly")}><option value="commission">Commission split (% of price)</option><option value="hourly">Hourly rate only</option></select>
    {t === "hourly"
      ? <label className="ps-inline">Hourly rate<span className="ps-cur">€</span><input type="number" aria-label="Hourly rate in euro" min={0} step="0.5" placeholder="15.00" value={rate} onChange={(e) => setRate(e.target.value)} /><small>per hour, no split</small></label>
      : <label className="ps-inline">Staff share<input type="number" aria-label="Staff share %" min={1} max={100} step="1" placeholder="70" value={rate} onChange={(e) => setRate(e.target.value)} />%<small>{n > 0 && n <= 100 ? `Business keeps ${100 - n}%` : ""}</small></label>}
    <button type="button" className="secondary-button" disabled={!(n > 0) || (t === "commission" && n > 100)} onClick={() => onSave({ payType: t, payRate: n })}>{t === "hourly" ? "Save hourly rate" : "Save split"}</button>
    {msg && <small className="bt-status">{msg}</small>}
    <p className="muted">{t === "hourly" ? "Staff are paid hours × this rate (hours from the task timer, or entered on the payslip). Used for anyone without their own pay setting." : "Used for anyone without their own pay setting."}</p>
  </div>;
}

// Books → Settings: payroll & tax (employer details for payslips, the standard commission split, everyone's pay settings).
export function PayrollSettingsPanel({ scopeClientId, business }: { scopeClientId: string; business: Business }) {
  const [sample] = useSampleData();
  const [data, setData] = useState<Data | null>(null);
  const [employer, setEmployer] = useState<PayrollEmployer | null>(null);
  const [people, setPeople] = useState<Record<string, PayrollPerson>>({});
  const [std, setStd] = useState<PayRule>({ payType: "commission", payRate: 70 });
  const [stdMsg, setStdMsg] = useState("");
  const [edit, setEdit] = useState<Staff | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    try {
      const [d, p, s] = await Promise.all([api<Data>(scopeClientId), api<{ employer: PayrollEmployer; people: Record<string, PayrollPerson> }>(scopeClientId, { action: "getPayroll", year: new Date().getFullYear() }), api<PayRule>(scopeClientId, { action: "getDefaultPay" }).catch(() => null)]);
      setData(d); setEmployer(p.employer); setPeople(p.people); if (s) setStd({ payType: s.payType, payRate: s.payRate }); setErr("");
    } catch (e) { setErr(errText(e, "Payroll settings couldn't load.")); }
  }, [scopeClientId]);
  useEffect(() => { void load(); }, [load]);
  const payLabel = (p: Staff) => { const t = p.profile?.payType; const r = p.profile?.payRate || 0; return t === "hourly" ? `€${r}/hour` : t === "salary" ? `€${r.toLocaleString("en-IE")}/year` : t === "commission" ? `${r}% commission (own)` : std.payType === "commission" ? `${std.payRate}% commission (standard)` : `€${std.payRate}/hour (standard)`; };
  return <section className="panel ps-settings" aria-label="Payroll and tax settings">
    <div className="panel-heading"><div><p className="eyebrow">🧾 PAYROLL &amp; TAX <span className="admin-badge">ADMIN</span></p><h2>Payroll &amp; tax</h2><p className="muted">Employer details shown on payslips, the standard commission split and each person&apos;s pay.</p></div></div>
    {err ? <p className="dh-muted">{err}</p> : !data || !employer ? <p className="dh-muted">Loading…</p> : <>
      <h4 className="ps-sub">Employer details (on every payslip)</h4>
      <PayrollEmployerForm value={{ ...employer, name: employer.name }} business={business} onSave={async (v) => { if (sample) return; const r = await api<{ employer: PayrollEmployer }>(scopeClientId, { action: "savePayrollEmployer", employer: v }); setEmployer(r.employer); }} />
      <h4 className="ps-sub">Standard pay</h4>
      <StdSplitEditor value={std} msg={stdMsg} onSave={async (v) => { setStd(v); if (sample) { setStdMsg("Sample data: nothing saved."); return; } try { await api(scopeClientId, { action: "saveDefaultPay", ...v }); setStdMsg("Saved."); } catch (e) { setStdMsg(errText(e, "Couldn't save.")); } }} />
      <h4 className="ps-sub">Staff pay</h4>
      <div className="ps-staff-list">{data.staff.map((p) => { const d = people[p.id]; return <div key={p.id} className="ps-staff-line">
        <Avatar person={p} size={30} /><span><b>{firstName(p.name)}</b><small>{payLabel(p)} · {d?.employment === "contractor" ? "Contractor" : validPps(d?.pps || "") ? `PPS ${maskPps(d!.pps)}` : <em className="ps-missing">PPS missing</em>}</small></span>
        <button type="button" className="secondary-button" onClick={() => setEdit(p)}>Edit pay</button>
      </div>; })}{!data.staff.length && <p className="dh-muted">No staff in this account yet.</p>}</div>
    </>}
    {edit && <PaySettingsModal staff={edit} scope={scopeClientId} sample={sample} onClose={() => setEdit(null)} onSaved={() => void load()} />}
  </section>;
}

function PayrollEmployerForm({ value, business, onSave }: { value: PayrollEmployer; business: Business; onSave: (v: PayrollEmployer) => Promise<void> }) {
  const [form, setForm] = useState<PayrollEmployer>(value);
  const [msg, setMsg] = useState("");
  const set = (k: keyof PayrollEmployer, v: string) => setForm((f) => ({ ...f, [k]: v }));
  return <div className="ps-employer">
    <div className="ps-brand-preview">{business.logo ? <img src={business.logo} alt="" data-keep-logo="" /> : <span className="dh-muted">No logo</span>}<small>The logo comes from this account's branding.</small></div>
    <div className="form-grid ps-grid">
      <label>Business name on payslips<input value={form.name} placeholder={business.name} maxLength={120} onChange={(e) => set("name", e.target.value)} /></label>
      <label>Employer registration no. (Revenue)<input value={form.employerNo} placeholder="e.g. 1234567FA" maxLength={20} onChange={(e) => set("employerNo", e.target.value.toUpperCase())} /></label>
      <label className="span2">Business address<input value={form.address} maxLength={300} onChange={(e) => set("address", e.target.value)} /></label>
      <label>Phone<input value={form.phone} maxLength={40} onChange={(e) => set("phone", e.target.value)} /></label>
      <label>Email<input type="email" value={form.email} maxLength={120} onChange={(e) => set("email", e.target.value)} /></label>
    </div>
    <div className="ps-actions"><span className="bt-status" role="status">{msg}</span><span style={{ flex: 1 }} /><button type="button" className="primary-button" onClick={async () => { try { await onSave(form); setMsg("Saved."); } catch (e) { setMsg(errText(e, "Couldn't save.")); } }}>Save employer details</button></div>
  </div>;
}

// Name field that searches the account's CRM contacts as you type; picking one fills phone and email too.
type ContactHit = { id: string; name: string; phone: string; email: string };
function ContactSearch({ scope, value, onChange, onPick }: { scope: string; value: string; onChange: (v: string) => void; onPick: (c: ContactHit) => void }) {
  const [hits, setHits] = useState<ContactHit[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const picked = useRef("");
  useEffect(() => {
    const q = value.trim();
    if (q.length < 2 || q === picked.current) { setHits([]); return; }
    let live = true;
    const t = setTimeout(() => { api<{ contacts: ContactHit[] }>(scope, undefined, `&view=contactSearch&q=${encodeURIComponent(q)}`).then((r) => { if (live) { setHits(r.contacts || []); setActive(-1); } }).catch(() => { if (live) setHits([]); }); }, 220);
    return () => { live = false; clearTimeout(t); };
  }, [value, scope]);
  const pick = (c: ContactHit) => { picked.current = c.name; onPick(c); setHits([]); setOpen(false); };
  const show = open && hits.length > 0;
  return <div className="sch-contact-search">
    <input value={value} maxLength={120} autoFocus autoComplete="off" placeholder="Search contacts or type a new name" role="combobox" aria-expanded={show} aria-autocomplete="list"
      onChange={(e) => { picked.current = ""; onChange(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
      onKeyDown={(e) => { if (!show) return; if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(hits.length - 1, a + 1)); } else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); } else if (e.key === "Enter" && active >= 0) { e.preventDefault(); pick(hits[active]); } else if (e.key === "Escape") setOpen(false); }} />
    {show && <ul className="sch-contact-hits" role="listbox">{hits.map((c, i) => <li key={c.id} role="option" aria-selected={i === active} className={i === active ? "on" : ""} onMouseDown={(e) => { e.preventDefault(); pick(c); }}>
      <b>{c.name || c.email || c.phone}</b><small>{[c.phone, c.email].filter(Boolean).join(" · ") || "No phone or email saved"}</small>
    </li>)}</ul>}
  </div>;
}

/** Link an iCal calendar (iCloud, Outlook, Fresha, Booksy…): its events show on the calendar and block those times. */
function IcalRow({ person, canEdit, act }: { person: Staff; canEdit: boolean; act: (body: Record<string, unknown>, ok: string) => Promise<void> }) {
  const [url, setUrl] = useState("");
  const [help, setHelp] = useState(false);
  if (person.ical) return <div><span>🗓️</span><span>iCal: <b>{person.ical.label}</b>{person.ical.error ? <small className="sch-ical-err"> · {person.ical.error}</small> : null}</span>
    {canEdit && <button type="button" className="iv-btn danger" onClick={() => void act({ action: "removeIcal", staffId: person.id }, "iCal calendar removed.")}>Remove</button>}</div>;
  if (!canEdit) return <div><span>🗓️</span><span>iCal calendar not linked</span></div>;
  return <div className="sch-ical-add">
    <span>🗓️</span>
    <span className="sch-ical-field"><input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Paste iCal link (webcal:// or .ics) — iCloud, Outlook, Fresha…" inputMode="url" autoComplete="off" />
      <button type="button" className="text-button" onClick={() => setHelp(!help)}>{help ? "Hide help" : "Where do I find it?"}</button>
      {help && <small className="sch-ical-help"><b>iPhone / iCloud:</b> Calendar app → Calendars → tap ⓘ next to the calendar → turn on <b>Public Calendar</b> → Share Link → Copy.<br /><b>Outlook:</b> Settings → Calendar → Shared calendars → Publish a calendar → copy the ICS link.<br /><b>Fresha / Booksy / Square / Calendly:</b> look for "Sync to calendar", "iCal" or "Subscribe" in their settings.</small>}
    </span>
    <button type="button" className="iv-btn" disabled={!url.trim()} onClick={() => void act({ action: "saveIcal", staffId: person.id, url: url.trim() }, "iCal calendar linked ✓").then(() => setUrl(""))}>Link</button>
  </div>;
}
