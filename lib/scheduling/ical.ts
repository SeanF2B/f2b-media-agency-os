// Read-only iCal (.ics / webcal://) calendars per staff member: iCloud public calendars, Outlook, Fresha, Booksy,
// Square, Calendly… Events show on the Scheduling calendar and block those times for new bookings.
import { env } from "cloudflare:workers";

export type IcalEvent = { id: string; summary: string; start: string; end: string; allDay: boolean; location: string; link: string };

let ready: Promise<unknown> | null = null;
function ensure(db: D1Database) {
  return (ready ??= db.prepare("CREATE TABLE IF NOT EXISTS sched_ical_feeds (owner_id TEXT NOT NULL, staff_id TEXT NOT NULL, url TEXT NOT NULL, label TEXT NOT NULL DEFAULT '', last_ok_at TEXT, last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (owner_id, staff_id))").run().catch((e) => { ready = null; throw e; }));
}

/** webcal:// → https://, only public http(s) hosts. Returns "" when the link can't be used. */
export function normaliseIcalUrl(raw: string) {
  const v = String(raw || "").trim().replace(/^webcals?:\/\//i, "https://");
  try {
    const u = new URL(v);
    if (!/^https?:$/.test(u.protocol)) return "";
    const h = u.hostname.toLowerCase();
    if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(h) || h.includes(":")) return "";
    u.protocol = "https:";
    return u.toString().slice(0, 1000);
  } catch { return ""; }
}

export async function icalFeeds(ownerId: string, staffIds: string[]) {
  if (!env.DB || !staffIds.length) return {} as Record<string, { url: string; label: string; error: string }>;
  await ensure(env.DB);
  const ids = [...new Set(staffIds)].slice(0, 100);
  const rows = (await env.DB.prepare(`SELECT staff_id, url, label, last_error FROM sched_ical_feeds WHERE owner_id=?1 AND staff_id IN (${ids.map((_, i) => `?${i + 2}`).join(",")})`).bind(ownerId, ...ids).all<{ staff_id: string; url: string; label: string; last_error: string | null }>()).results || [];
  return Object.fromEntries(rows.map((r) => [r.staff_id, { url: r.url, label: r.label || hostLabel(r.url), error: r.last_error || "" }]));
}

const hostLabel = (url: string) => { try { const h = new URL(url).hostname; return /icloud/.test(h) ? "iCloud" : /outlook|office|live\.com/.test(h) ? "Outlook" : /fresha/.test(h) ? "Fresha" : /booksy/.test(h) ? "Booksy" : /calendly/.test(h) ? "Calendly" : /square/.test(h) ? "Square" : /google/.test(h) ? "Google (iCal)" : h.replace(/^www\./, ""); } catch { return "Calendar"; } };

/** Saves a link after checking it really is a calendar. */
export async function saveIcalFeed(ownerId: string, staffId: string, rawUrl: string) {
  if (!env.DB) throw new Error("The database is unavailable.");
  const url = normaliseIcalUrl(rawUrl);
  if (!url) throw new Error("That doesn't look like a calendar link. Paste the link that starts with webcal:// or https:// (often ending .ics).");
  const text = await download(url);
  if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error("That link didn't return a calendar. Check it's the public / subscribe link (iCal, .ics), not the normal web page.");
  await ensure(env.DB);
  const now = new Date().toISOString();
  await env.DB.prepare("INSERT INTO sched_ical_feeds (owner_id, staff_id, url, label, last_ok_at, last_error, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,NULL,?5,?5) ON CONFLICT(owner_id, staff_id) DO UPDATE SET url=excluded.url, label=excluded.label, last_ok_at=excluded.last_ok_at, last_error=NULL, updated_at=excluded.updated_at")
    .bind(ownerId, staffId, url, hostLabel(url), now).run();
  cache.delete(url);
  return { label: hostLabel(url), events: parseIcs(text).length };
}

export async function removeIcalFeed(ownerId: string, staffId: string) {
  if (!env.DB) return;
  await ensure(env.DB);
  await env.DB.prepare("DELETE FROM sched_ical_feeds WHERE owner_id=?1 AND staff_id=?2").bind(ownerId, staffId).run();
}

async function download(url: string) {
  const res = await fetch(url, { headers: { Accept: "text/calendar, text/plain, */*", "User-Agent": "F2B-Scheduling/1.0 (+calendar sync)" }, redirect: "follow", signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`The calendar link answered HTTP ${res.status}. If it's iCloud, make sure "Public Calendar" is switched on.`);
  const text = await res.text();
  if (text.length > 6_000_000) throw new Error("That calendar is too large to read.");
  return text;
}

// ---------- parsing ----------
type Raw = { uid: string; summary: string; location: string; url: string; start: Date; end: Date; allDay: boolean; rrule: string; exdates: Set<number>; status: string; transp: string; recurrenceId?: number };

function unfold(text: string) { return text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, ""); }
function unescape(v: string) { return v.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim(); }

/** Wall-clock time in an IANA zone → UTC Date. */
function zoned(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(guess));
    const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    const asTz = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour") % 24, g("minute"), g("second"));
    return new Date(guess - (asTz - guess));
  } catch { return new Date(guess); }
}

function parseDate(value: string, params: string): { date: Date; allDay: boolean } | null {
  const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (!h) return { date: new Date(Date.UTC(+y, +mo - 1, +d)), allDay: true };
  if (z) return { date: new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s || 0))), allDay: false };
  const tz = params.match(/TZID=("?)([^";:]+)\1/i)?.[2] || "Europe/Dublin";
  return { date: zoned(+y, +mo, +d, +h, +mi, +(s || 0), tz.replace(/^\/.*?\//, "")), allDay: false };
}

export function parseIcs(text: string): Raw[] {
  const out: Raw[] = [];
  const blocks = unfold(text).split(/BEGIN:VEVENT/i).slice(1);
  for (const block of blocks.slice(0, 5000)) {
    const body = block.split(/END:VEVENT/i)[0];
    const r: Partial<Raw> & { exdates: Set<number> } = { exdates: new Set(), summary: "", location: "", url: "", rrule: "", status: "", transp: "", uid: "" };
    let duration = "";
    for (const line of body.split("\n")) {
      const at = line.indexOf(":"); if (at < 0) continue;
      const head = line.slice(0, at), value = line.slice(at + 1).trim();
      const name = head.split(";")[0].toUpperCase(), params = head.slice(name.length);
      if (name === "UID") r.uid = value;
      else if (name === "SUMMARY") r.summary = unescape(value);
      else if (name === "LOCATION") r.location = unescape(value);
      else if (name === "URL") r.url = value;
      else if (name === "STATUS") r.status = value.toUpperCase();
      else if (name === "TRANSP") r.transp = value.toUpperCase();
      else if (name === "RRULE") r.rrule = value;
      else if (name === "DURATION") duration = value;
      else if (name === "DTSTART") { const p = parseDate(value, params); if (p) { r.start = p.date; r.allDay = p.allDay; } }
      else if (name === "DTEND") { const p = parseDate(value, params); if (p) r.end = p.date; }
      else if (name === "RECURRENCE-ID") { const p = parseDate(value, params); if (p) r.recurrenceId = p.date.getTime(); }
      else if (name === "EXDATE") for (const v of value.split(",")) { const p = parseDate(v.trim(), params); if (p) r.exdates.add(p.date.getTime()); }
    }
    if (!r.start) continue;
    if (!r.end) {
      const dm = duration.match(/^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
      const ms = dm ? ((+(dm[1] || 0) * 7 + +(dm[2] || 0)) * 86400 + +(dm[3] || 0) * 3600 + +(dm[4] || 0) * 60 + +(dm[5] || 0)) * 1000 : r.allDay ? 86_400_000 : 3_600_000;
      r.end = new Date(r.start.getTime() + ms);
    }
    out.push(r as Raw);
  }
  return out;
}

/** Occurrences of one (possibly recurring) event that overlap [from, to). Supports DAILY / WEEKLY (BYDAY) / MONTHLY / YEARLY with INTERVAL, COUNT, UNTIL. */
function occurrences(ev: Raw, from: number, to: number): Array<[number, number]> {
  const len = ev.end.getTime() - ev.start.getTime();
  const first = ev.start.getTime();
  if (!ev.rrule) return first < to && first + len > from ? [[first, first + len]] : [];
  const rule = Object.fromEntries(ev.rrule.split(";").map((p) => p.split("=")).map(([k, v]) => [k.toUpperCase(), v || ""]));
  const freq = rule.FREQ, interval = Math.max(1, Number(rule.INTERVAL) || 1), count = Number(rule.COUNT) || 0;
  const until = rule.UNTIL ? parseDate(rule.UNTIL, "")?.date.getTime() ?? Infinity : Infinity;
  const days = rule.BYDAY ? rule.BYDAY.split(",").map((d: string) => ["SU", "MO", "TU", "WE", "TH", "FR", "SA"].indexOf(d.slice(-2))).filter((d: number) => d >= 0) : [];
  const out: Array<[number, number]> = [];
  const base = new Date(first);
  let n = 0;
  const push = (t: number) => { n++; if (t >= first && t <= until && !ev.exdates.has(t) && t < to && t + len > from) out.push([t, t + len]); };
  for (let i = 0; i < 2000 && out.length < 400; i++) {
    let stepStarts: number[] = [];
    if (freq === "DAILY") stepStarts = [first + i * interval * 86_400_000];
    else if (freq === "WEEKLY") {
      const weekStart = first + i * interval * 7 * 86_400_000;
      if (!days.length) stepStarts = [weekStart];
      else { const dow = base.getUTCDay(); stepStarts = days.map((d: number) => weekStart + (((d - dow) + 7) % 7) * 86_400_000).sort((a: number, b: number) => a - b); }
    } else if (freq === "MONTHLY") { const d = new Date(base); d.setUTCMonth(base.getUTCMonth() + i * interval); if (d.getUTCDate() === base.getUTCDate()) stepStarts = [d.getTime()]; }
    else if (freq === "YEARLY") { const d = new Date(base); d.setUTCFullYear(base.getUTCFullYear() + i * interval); stepStarts = [d.getTime()]; }
    else break;
    let stop = false;
    for (const t of stepStarts) { if (t > until || t >= to || (count && n >= count)) { stop = true; break; } push(t); }
    if (stop) break;
  }
  return out;
}

const cache = new Map<string, { at: number; events: Raw[] }>();
async function loadFeed(url: string) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.events;
  const events = parseIcs(await download(url));
  cache.set(url, { at: Date.now(), events });
  if (cache.size > 100) cache.delete(cache.keys().next().value as string);
  return events;
}

/** Events from a staff member's iCal link between from and to (ISO). Cancelled ones skipped. */
export async function icalEventsFor(ownerId: string, staffId: string, url: string, fromIso: string, toIso: string): Promise<IcalEvent[]> {
  const from = Date.parse(fromIso), to = Date.parse(toIso);
  let raw: Raw[];
  try { raw = await loadFeed(url); }
  catch (e) {
    const msg = e instanceof Error ? e.message : "Calendar link couldn't be read.";
    if (env.DB) await env.DB.prepare("UPDATE sched_ical_feeds SET last_error=?3 WHERE owner_id=?1 AND staff_id=?2").bind(ownerId, staffId, msg.slice(0, 300)).run().catch(() => undefined);
    throw e;
  }
  // Moved single occurrences (RECURRENCE-ID) replace the original slot of their series.
  const moved = new Map<string, Set<number>>();
  for (const ev of raw) if (ev.recurrenceId) { const s = moved.get(ev.uid) || new Set(); s.add(ev.recurrenceId); moved.set(ev.uid, s); }
  const out: IcalEvent[] = [];
  for (const ev of raw) {
    if (ev.status === "CANCELLED") continue;
    const skip = !ev.recurrenceId ? moved.get(ev.uid) : undefined;
    for (const [s, e] of occurrences(ev, from, to)) {
      if (skip?.has(s)) continue;
      const iso = (t: number) => ev.allDay ? new Date(t).toISOString().slice(0, 10) + "T00:00:00" : new Date(t).toISOString();
      out.push({ id: `ical-${ev.uid || ev.summary}-${s}`.slice(0, 200), summary: (ev.summary || "Busy").slice(0, 140), start: iso(s), end: iso(e), allDay: ev.allDay, location: ev.location.slice(0, 140), link: /^https?:\/\//.test(ev.url) ? ev.url : "" });
      if (out.length >= 500) break;
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

/** Busy windows (ms) for slot checks: events marked free (TRANSP:TRANSPARENT) don't block. */
export async function icalBusyFor(ownerId: string, staffId: string, url: string, fromIso: string, toIso: string) {
  const from = Date.parse(fromIso), to = Date.parse(toIso);
  const raw = await loadFeed(url).catch(() => [] as Raw[]);
  const out: Array<{ start: number; end: number }> = [];
  for (const ev of raw) { if (ev.status === "CANCELLED" || ev.transp === "TRANSPARENT") continue; for (const [s, e] of occurrences(ev, from, to)) out.push({ start: s, end: e }); }
  return out;
}
