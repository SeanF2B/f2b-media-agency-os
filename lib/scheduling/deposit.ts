// Booking deposits. When a calendar has a deposit, an online booking creates a small invoice for it and the
// customer is sent to the same Revolut / Stripe checkout that invoices use. Once paid, the booking's
// "Requested deposit" line becomes "Deposit" (which staff earnings already count as taken).
import { env } from "cloudflare:workers";
import { ensureTables, money, today } from "@/lib/invoicing/core";
import { invoicePaymentUrl, loadPaymentSettings, publicLink } from "@/lib/invoicing/payments";
import type { CalendarConfig } from "@/lib/scheduling/core";
import { clientCheckout, clientCheckoutPaid } from "@/lib/scheduling/client-stripe";

const BOOKING_REF = /booking:(bk_[0-9a-f-]{36})/;

/** Creates the deposit invoice for a new booking and returns where the customer pays it (best effort). */
export async function requestBookingDeposit(cal: CalendarConfig, booking: { id: string; name: string; email: string; start: string }, origin: string) {
  if (!(cal.deposit > 0)) return null;
  const db = env.DB!;
  await ensureTables();
  const when = new Date(booking.start).toLocaleString("en-IE", { timeZone: cal.timezone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const amount = money(cal.deposit, cal.currency);
  // Own "DEP-" numbers so deposits never use up the agency's invoice number sequence.
  const id = crypto.randomUUID(), publicToken = (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, ""), now = new Date().toISOString();
  const number = `DEP-${booking.id.slice(3, 11).toUpperCase()}`;
  const items = [{ description: `Deposit · ${cal.name} · ${when}`.slice(0, 300), qty: 1, unit: cal.deposit }];
  const notes = `Booking deposit${cal.price > cal.deposit ? ` — the remaining ${money(cal.price - cal.deposit, cal.currency)} is paid on the day` : ""}. booking:${booking.id}`;
  await db.prepare(`INSERT INTO inv_invoices (id, owner_id, client_id, client_name, client_email, client_address, number, status, issue_date, due_date, currency, items, vat_rate, subtotal, vat, total, notes, recurring_id, public_token, sent_at, created_at, issuer) VALUES (?1,?2,'',?4,?5,'',?6,'sent',?7,?7,?8,?9,0,?10,0,?10,?11,'',?12,?13,?13,?3)`)
    .bind(id, cal.ownerId, cal.clientId, booking.name.slice(0, 160), booking.email.slice(0, 200), number, today(), cal.currency.slice(0, 3).toUpperCase(), JSON.stringify(items), cal.deposit, notes, publicToken, now).run();
  const inv = await db.prepare("SELECT * FROM inv_invoices WHERE id=?1").bind(id).first<any>();
  // Note the requested deposit on the booking (label deliberately doesn't start with "Deposit" until it's paid).
  const row = await db.prepare("SELECT answers FROM sched_bookings WHERE id=?1").bind(booking.id).first<{ answers: string }>();
  const answers = (() => { try { return JSON.parse(row?.answers || "[]") as Array<{ label: string; value: string }>; } catch { return []; } })();
  answers.push({ label: "Requested deposit", value: `${amount} · invoice ${inv?.number || ""}`.trim() });
  await db.prepare("UPDATE sched_bookings SET answers=?2 WHERE id=?1").bind(booking.id, JSON.stringify(answers)).run();
  let payUrl = "";
  if (inv) {
    if (cal.clientId) payUrl = await depositPayUrl(inv, origin).catch((e) => { console.error("deposit checkout", e); return ""; });
    else { const settings = await loadPaymentSettings(cal.ownerId).catch(() => null); if (settings && settings.preferred !== "none") payUrl = await invoicePaymentUrl(inv, origin).catch((e) => { console.error("deposit checkout", e); return ""; }); }
  }
  return { amount, invoiceLink: inv ? publicLink(origin, inv) : "", payUrl };
}

/** True for an invoice issued by a client sub-account (their own customers pay into that client's own Stripe). */
export const isClientDeposit = (inv: { issuer?: string }) => Boolean(inv?.issuer);
export const isClientInvoice = isClientDeposit;

/** Checkout on the issuing client's own Stripe. Throws if they haven't connected Stripe. */
export async function depositPayUrl(inv: any, origin: string) {
  const back = publicLink(origin, inv);
  const c = await clientCheckout(inv.owner_id, inv.issuer, {
    amount: Number(inv.total) || 0, currency: String(inv.currency || "EUR"), name: /^DEP-/.test(String(inv.number)) ? (() => { try { return JSON.parse(inv.items || "[]")[0]?.description || `Deposit ${inv.number}`; } catch { return `Deposit ${inv.number}`; } })() : `Invoice ${inv.number}`,
    email: inv.client_email, ref: `inv_${inv.id}`, cancelUrl: back,
    successUrl: `${origin}/api/marketing-public/scheduling?depositPaid=${encodeURIComponent(inv.public_token)}&session={CHECKOUT_SESSION_ID}`,
  });
  if (!c?.url) throw new Error("Online payment isn't set up for this business yet. Please use the payment details on the invoice or contact them.");
  return c.url;
}

/** Customer came back from the client's Stripe: re-check the session with Stripe, then mark the invoice paid. Returns the invoice link. */
export async function confirmClientDeposit(publicToken: string, sessionId: string, origin: string) {
  if (!/^[a-f0-9]{40,80}$/.test(publicToken)) return "";
  const inv = await env.DB!.prepare("SELECT * FROM inv_invoices WHERE public_token=?1").bind(publicToken).first<any>();
  if (!inv || !isClientDeposit(inv)) return "";
  const paid = await clientCheckoutPaid(inv.owner_id, inv.issuer, sessionId, `inv_${inv.id}`);
  if (paid > 0) { const { markInvoicePaidOnline } = await import("@/lib/invoicing/payments"); await markInvoicePaidOnline(inv.id, inv.owner_id, paid, "card via Stripe"); }
  return `${publicLink(origin, inv)}${paid > 0 ? "&paid=1" : ""}`;
}

/** Called after an invoice is paid online: if it was a booking deposit, mark the deposit paid on the booking. */
export async function markBookingDepositPaid(inv: { notes?: string; total?: number; currency?: string; number?: string }) {
  const m = BOOKING_REF.exec(String(inv?.notes || ""));
  if (!m) return;
  const db = env.DB!;
  const row = await db.prepare("SELECT answers FROM sched_bookings WHERE id=?1").bind(m[1]).first<{ answers: string }>().catch(() => null);
  if (!row) return;
  let answers: Array<{ label: string; value: string }> = [];
  try { answers = JSON.parse(row.answers || "[]"); } catch { /* keep empty */ }
  answers = answers.filter((a) => !/^requested deposit$/i.test(a.label) && !/^deposit$/i.test(a.label));
  answers.push({ label: "Deposit", value: `${money(Number(inv.total) || 0, inv.currency || "EUR")} paid online · ${inv.number || ""}`.trim() });
  await db.prepare("UPDATE sched_bookings SET answers=?2, updated_at=?3 WHERE id=?1").bind(m[1], JSON.stringify(answers), new Date().toISOString()).run();
}
