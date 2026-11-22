import { env } from "cloudflare:workers";
import { getGhlLocationAccessToken } from "@/lib/gohighlevel-oauth";
import type { Booking } from "@/lib/scheduling/server";

/**
 * Read-through of a client's real GoHighLevel calendar, so appointments booked in
 * GHL (widgets, funnels, the GHL app, AI agents) show on the Scheduling calendar
 * and the Dashboard. Nothing is copied into sched_bookings; GHL stays the source of truth.
 * Booking ids are prefixed "ghl_" so status updates can be sent back to GHL.
 */

const API = "https://services.leadconnectorhq.com";
const CAL_VERSION = "2021-04-15";
const GHL_PREFIX = "ghl_";

export type GhlCalendarView = { id: string; clientId: string; name: string; color: string; source: "ghl" };

type Token = { accessToken: string; locationId: string; until: number };
const tokens = new Map<string, Token>();
const results = new Map<string, { at: number; value: { bookings: Booking[]; calendars: GhlCalendarView[] } }>();
const contacts = new Map<string, { name: string; email: string; phone: string }>();

const COLORS = ["#c2410c", "#7c3aed", "#0891b2", "#be185d", "#15803d", "#b45309", "#4f46e5"];

async function token(ownerId: string, clientId: string): Promise<Token> {
  const key = `${ownerId}:${clientId}`;
  const hit = tokens.get(key);
  if (hit && hit.until > Date.now()) return hit;
  const t = await getGhlLocationAccessToken(ownerId, clientId);
  const value = { accessToken: t.accessToken, locationId: t.locationId, until: Date.now() + 20 * 60_000 };
  tokens.set(key, value);
  return value;
}

async function ghl<T>(t: Token, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: init.method || "GET",
    headers: { Authorization: `Bearer ${t.accessToken}`, Accept: "application/json", Version: CAL_VERSION, ...(init.body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    signal: AbortSignal.timeout(15000),
  });
  const payload = await res.json().catch(() => ({})) as T & { message?: unknown };
  if (!res.ok) throw new Error(`HighLevel ${res.status}: ${String(payload?.message ?? "").slice(0, 200)}`);
  return payload;
}

/** GHL sometimes sends "2026-11-22 10:00:00" (location time, no zone). */
function ghlTimeIso(value: unknown, timeZone: string): string {
  if (typeof value === "number") return new Date(value).toISOString();
  const s = String(value || "").trim();
  if (!s) return "";
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) { const ms = Date.parse(s.replace(" ", "T")); return Number.isFinite(ms) ? new Date(ms).toISOString() : ""; }
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) { const ms = Date.parse(s); return Number.isFinite(ms) ? new Date(ms).toISOString() : ""; }
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(asUtc)).map((p) => [p.type, p.value]));
  const shown = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return new Date(asUtc - (shown - asUtc)).toISOString();
}

function statusOf(s: unknown): Booking["status"] {
  const v = String(s || "").toLowerCase();
  if (v === "showed") return "completed";
  if (v === "noshow" || v === "no_show") return "no_show";
  if (v === "cancelled" || v === "invalid") return "cancelled";
  return "booked";
}

type GhlEvent = { id: string; title?: string; calendarId?: string; contactId?: string; startTime?: string | number; endTime?: string | number; appointmentStatus?: string; notes?: string; address?: string; deleted?: boolean; dateAdded?: string; source?: string };

async function contactFor(t: Token, id: string) {
  const hit = contacts.get(id);
  if (hit) return hit;
  try {
    const r = await ghl<{ contact?: { firstName?: string; lastName?: string; name?: string; contactName?: string; email?: string; phone?: string } }>(t, `/contacts/${encodeURIComponent(id)}`);
    const c = r.contact || {};
    const value = { name: (c.contactName || c.name || [c.firstName, c.lastName].filter(Boolean).join(" ")).trim(), email: c.email || "", phone: c.phone || "" };
    contacts.set(id, value);
    return value;
  } catch { return { name: "", email: "", phone: "" }; }
}

async function forClient(ownerId: string, clientId: string, fromIso: string, toIso: string, timeZone: string) {
  const t = await token(ownerId, clientId);
  const { calendars = [] } = await ghl<{ calendars?: Array<{ id: string; name?: string; eventColor?: string }> }>(t, `/calendars/?locationId=${encodeURIComponent(t.locationId)}`);
  const cals: GhlCalendarView[] = calendars.slice(0, 30).map((c, i) => ({ id: `${GHL_PREFIX}cal_${c.id}`, clientId, name: c.name || "Appointment", color: /^#[0-9a-f]{6}$/i.test(c.eventColor || "") ? c.eventColor! : COLORS[i % COLORS.length], source: "ghl" }));
  const start = Date.parse(fromIso), end = Date.parse(toIso);
  const lists = await Promise.all(calendars.slice(0, 30).map((c) =>
    ghl<{ events?: GhlEvent[] }>(t, `/calendars/events?locationId=${encodeURIComponent(t.locationId)}&calendarId=${encodeURIComponent(c.id)}&startTime=${start}&endTime=${end}`)
      .then((r) => (r.events || []).map((e) => ({ ...e, calendarId: e.calendarId || c.id })))
      .catch(() => [] as GhlEvent[])));
  const seen = new Set<string>();
  const events = lists.flat().filter((e) => e.id && !e.deleted && !seen.has(e.id) && seen.add(e.id));
  const needed = [...new Set(events.map((e) => e.contactId).filter(Boolean) as string[])].slice(0, 60);
  await Promise.all(needed.map((id) => contactFor(t, id)));
  const bookings: Booking[] = events.map((e) => {
    const who = (e.contactId && contacts.get(e.contactId)) || { name: "", email: "", phone: "" };
    const s = ghlTimeIso(e.startTime, timeZone), en = ghlTimeIso(e.endTime, timeZone) || s;
    const answers = [...(e.address ? [{ label: "Location", value: String(e.address) }] : []), ...(e.title && who.name && e.title !== who.name ? [{ label: "Appointment", value: String(e.title) }] : [])];
    return {
      id: `${GHL_PREFIX}${e.id}`, clientId, calendarId: `${GHL_PREFIX}cal_${e.calendarId}`, start: s, end: en, status: statusOf(e.appointmentStatus),
      staffIds: [], contactId: e.contactId || null, opportunityId: null, name: who.name || e.title || "Appointment", email: who.email, phone: who.phone,
      answers, notes: e.notes || "", source: "ghl", channel: "GoHighLevel", meetLink: "", createdBy: "GoHighLevel", createdAt: e.dateAdded || s, updatedAt: e.dateAdded || s,
    } as Booking;
  }).filter((b) => b.start);
  return { bookings, calendars: cals };
}

/** GHL appointments for one client, or (agency view) every client linked to a GHL sub-account. Never throws. */
export async function listGhlAppointments(ownerId: string, clientId: string | null, fromIso: string, toIso: string, timeZone = "Europe/Dublin") {
  const empty = { bookings: [] as Booking[], calendars: [] as GhlCalendarView[] };
  if (!env.DB) return empty;
  let clientIds: string[];
  try {
    const rows = clientId === null
      ? (await env.DB.prepare("SELECT client_id FROM gohighlevel_location_links WHERE owner_id=?1").bind(ownerId).all<{ client_id: string }>()).results || []
      : (await env.DB.prepare("SELECT client_id FROM gohighlevel_location_links WHERE owner_id=?1 AND client_id=?2").bind(ownerId, clientId).all<{ client_id: string }>()).results || [];
    clientIds = rows.map((r) => r.client_id).filter(Boolean);
  } catch { return empty; }
  const parts = await Promise.all(clientIds.map(async (id) => {
    const key = `${ownerId}:${id}:${fromIso.slice(0, 13)}:${toIso.slice(0, 13)}`;
    const hit = results.get(key);
    if (hit && hit.at > Date.now() - 60_000) return hit.value;
    try {
      const value = await Promise.race([forClient(ownerId, id, fromIso, toIso, timeZone), new Promise<never>((_, no) => setTimeout(() => no(new Error("timeout")), 12000))]);
      results.set(key, { at: Date.now(), value });
      if (results.size > 200) results.delete(results.keys().next().value!);
      return value;
    } catch (error) {
      console.warn("GHL appointments unavailable", id, error instanceof Error ? error.message : error);
      return empty;
    }
  }));
  return { bookings: parts.flatMap((p) => p.bookings), calendars: parts.flatMap((p) => p.calendars) };
}

export const isGhlBookingId = (id: string) => id.startsWith(GHL_PREFIX);

/** Which client a GHL booking belongs to (from the recently loaded calendars). */
export function ghlBookingClient(ownerId: string, bookingId: string) {
  for (const [k, v] of results) if (k.startsWith(`${ownerId}:`)) { const b = v.value.bookings.find((x) => x.id === bookingId); if (b) return b.clientId; }
  return null;
}

/** Mark a GHL appointment showed / no-show / cancelled from the app. */
export async function updateGhlAppointmentStatus(ownerId: string, clientId: string, bookingId: string, status: string) {
  const map: Record<string, string> = { completed: "showed", no_show: "noshow", cancelled: "cancelled", booked: "confirmed" };
  const appointmentStatus = map[status];
  if (!appointmentStatus) throw new Error("That change has to be made in GoHighLevel.");
  const t = await token(ownerId, clientId);
  await ghl(t, `/calendars/events/appointments/${encodeURIComponent(bookingId.slice(GHL_PREFIX.length))}`, { method: "PUT", body: { appointmentStatus } });
  for (const k of results.keys()) if (k.startsWith(`${ownerId}:${clientId}:`)) results.delete(k);
}
