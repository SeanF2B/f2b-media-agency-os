import { env } from "cloudflare:workers";
import { settleCreditInvoice } from "@/lib/usage-credits";
import { authorizeAccountAdmin, respond } from "@/lib/settings-auth";
import { loadPaymentSettings, saveRevolutConnection } from "@/lib/invoicing/payments";
import { addDays, addInterval, cleanItems, createInvoice, ensureTables, invoiceBrand, invoiceHtml, loadSettings, runRecurring, saveSettings, sendInvoiceEmail, today, totals, type Interval } from "@/lib/invoicing/core";

export const dynamic = "force-dynamic";
const INTERVALS = ["weekly", "monthly", "quarterly", "yearly"];
const date = (v: unknown, fallback: string) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : fallback;

async function workspaceInfo() {
  const row = await env.DB!.prepare("SELECT data FROM workspace_documents WHERE id='f2b-agency'").first<{ data: string }>();
  let ws: any = {}; try { ws = JSON.parse(row?.data || "{}"); } catch { /* ignore */ }
  const clients = (ws.clients || []).map((c: any) => ({ id: String(c.id), name: String(c.company || c.name || ""), email: String(c.email || ""), currency: String(c.currency || ""), fee: (c.services || []).reduce((n: number, s: any) => n + (Number(s.fee) || 0), 0), services: (c.services || []).filter((s: any) => Number(s.fee) > 0).map((s: any) => ({ name: String(s.name || s.type || "Service"), fee: Number(s.fee) })) }));
  return { clients, currency: String(ws.settings?.currency || "EUR"), adminEmail: String(ws.settings?.adminEmail || "") };
}
/** Who is using Invoicing and for which account. Agency admins: the agency ('' issuer) or any client account picked
 * in the top bar. A sub-account's own Admin: only their own account. Inside a client account everything is that
 * client's OWN invoices to its customers — never the agency's invoices, other clients or agency payment settings. */
async function access(action: string, requested: string | null | undefined) {
  const auth = await authorizeAccountAdmin(action);
  if (auth.error) return { error: auth.error } as const;
  const info = await workspaceInfo();
  const want = requested && requested !== "agency" ? String(requested) : "";
  let issuer = "";
  if (auth.scope === null) issuer = want && info.clients.some((c: any) => c.id === want) ? want : "";
  else issuer = want && auth.scope.includes(want) ? want : auth.scope[0];
  const client = issuer ? info.clients.find((c: any) => c.id === issuer) : null;
  return { ownerId: auth.ownerId, issuer, agencyAdmin: auth.scope === null, info, client } as const;
}
const validEmail = (v: unknown) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || "").trim());
// Saves an email onto the client's profile in the workspace document (compare-and-set so no other edit is overwritten).
async function saveClientEmail(clientId: string, email: string) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await env.DB!.prepare("SELECT data, updated_at FROM workspace_documents WHERE id='f2b-agency'").first<{ data: string; updated_at: string }>();
    if (!row) return false;
    let ws: any; try { ws = JSON.parse(row.data || "{}"); } catch { return false; }
    const client = (ws.clients || []).find((c: any) => String(c.id) === clientId);
    if (!client) return false;
    if (String(client.email || "").trim()) return true; // never overwrite an email that's already on file
    client.email = email;
    const saved = await env.DB!.prepare("UPDATE workspace_documents SET data = ?1, updated_at = ?2 WHERE id = ?3 AND updated_at = ?4").bind(JSON.stringify(ws), `invoice-client-email-${crypto.randomUUID()}`, "f2b-agency", row.updated_at).run();
    if (saved.meta.changes === 1) return true;
  }
  return false;
}
const shape = (r: any) => { const overdue = r.status === "sent" && r.due_date < today(); return { id: r.id, clientId: r.client_id, clientName: r.client_name, clientEmail: r.client_email, clientAddress: r.client_address, number: r.number, status: overdue ? "overdue" : r.status, rawStatus: r.status, issueDate: r.issue_date, dueDate: r.due_date, currency: r.currency, items: JSON.parse(r.items || "[]"), vatRate: r.vat_rate, subtotal: r.subtotal, vat: r.vat, total: r.total, notes: r.notes, recurringId: r.recurring_id, sentAt: r.sent_at, paidAt: r.paid_at, link: `/api/marketing-public/invoice?token=${r.public_token}` }; };

export async function GET(request: Request) {
  const url = new URL(request.url);
  if (url.searchParams.get("view") === "billed") {
    // Settings → Billing (agency admins): what one client is billed BY the agency — agency-issued invoices and
    // subscriptions for that client. Never the client's own invoices to its customers.
    const a = await access("open Billing", null);
    if ("error" in a) return a.error;
    if (!a.agencyAdmin) return respond({ error: "Only the agency can see this." }, 403);
    await ensureTables();
    const cid = String(url.searchParams.get("clientId") || "");
    const where = cid ? "owner_id=?1 AND issuer='' AND client_id=?2" : "owner_id=?1 AND issuer=''";
    const bindIt = (st: D1PreparedStatement) => cid ? st.bind(a.ownerId, cid) : st.bind(a.ownerId);
    const invoices = ((await bindIt(env.DB!.prepare(`SELECT * FROM inv_invoices WHERE ${where} ORDER BY issue_date DESC LIMIT 100`)).all<any>()).results || []).map(shape);
    const recurring = ((await bindIt(env.DB!.prepare(`SELECT * FROM inv_recurring WHERE ${where} ORDER BY next_date`)).all<any>()).results || []).map((r: any) => ({ id: r.id, clientId: r.client_id, title: r.title, items: JSON.parse(r.items || "[]"), vatRate: r.vat_rate, currency: r.currency, interval: r.interval, nextDate: r.next_date, active: r.active === 1 }));
    return respond({ invoices, recurring });
  }
  const a = await access("open Invoicing", url.searchParams.get("clientId"));
  if ("error" in a) return a.error;
  try {
    await ensureTables();
    const { ownerId, issuer, info, client } = a;
    const settings = await loadSettings(ownerId, issuer, client?.name || ""), mailReady = Boolean(env.RESEND_API_KEY && env.TASK_NOTIFICATION_FROM);
    const made = await runRecurring(ownerId, info.clients);
    const payments = issuer ? null : await loadPaymentSettings(ownerId);
    const payOnline = issuer ? (await import("@/lib/scheduling/client-stripe").then((m) => m.clientStripeStatus(ownerId, issuer)).catch(() => ({ connected: false }))).connected : payments!.preferred !== "none";
    for (const entry of made) if (entry.endsWith(":send")) { const id = entry.slice(0, -5); const inv = await env.DB!.prepare("SELECT * FROM inv_invoices WHERE id=?1").bind(id).first<any>(); try { const s = await loadSettings(ownerId, inv.issuer || "", inv.issuer ? info.clients.find((c: any) => c.id === inv.issuer)?.name || "" : ""); const online = inv.issuer ? (await import("@/lib/scheduling/client-stripe").then((m) => m.clientStripeStatus(ownerId, inv.issuer)).catch(() => ({ connected: false }))).connected : (await loadPaymentSettings(ownerId)).preferred !== "none"; await sendInvoiceEmail(inv, s, url.origin, info.adminEmail, online); await env.DB!.prepare("UPDATE inv_invoices SET status='sent', sent_at=?2 WHERE id=?1").bind(id, new Date().toISOString()).run(); } catch (e) { console.error("auto-send", e); } }
    // Only the invoices this account issued (index: owner_id, issuer, issue_date).
    const invoices = ((await env.DB!.prepare("SELECT * FROM inv_invoices WHERE owner_id=?1 AND issuer=?2 ORDER BY issue_date DESC, number DESC LIMIT 500").bind(ownerId, issuer).all<any>()).results || []).map(shape);
    const recurring = ((await env.DB!.prepare("SELECT * FROM inv_recurring WHERE owner_id=?1 AND issuer=?2 ORDER BY next_date").bind(ownerId, issuer).all<any>()).results || []).map((r: any) => ({ id: r.id, clientId: r.client_id, customerName: r.customer_name || "", customerEmail: r.customer_email || "", title: r.title, items: JSON.parse(r.items || "[]"), vatRate: r.vat_rate, currency: r.currency, interval: r.interval, nextDate: r.next_date, active: r.active === 1, autoSend: r.auto_send === 1, notes: r.notes }));
    // A client account never receives the agency's client list (names, emails, what each pays F2B).
    return respond({ invoices, recurring, settings, payments, clients: issuer ? [] : info.clients, currency: issuer ? (client?.currency || info.currency) : info.currency, mailReady, generated: made.length, account: issuer ? { id: issuer, name: client?.name || "", onlinePay: payOnline } : null });
  } catch (e) { console.error("invoicing GET", e); return respond({ error: "Could not load invoices." }, 503); }
}

export async function POST(request: Request) {
  let b: any; try { b = await request.json(); } catch { return respond({ error: "Send a valid request." }, 400); }
  const a = await access("use Invoicing", b?.scope ?? new URL(request.url).searchParams.get("clientId"));
  if ("error" in a) return a.error;
  const { ownerId, issuer, agencyAdmin, info, client } = a;
  try {
    await ensureTables();
    const origin = new URL(request.url).origin, action = String(b.action || ""), now = new Date().toISOString();
    const bizName = client?.name || "";
    const settingsNow = () => loadSettings(ownerId, issuer, bizName);
    // Every invoice action is limited to invoices this account issued.
    const mine = (id: unknown) => env.DB!.prepare("SELECT * FROM inv_invoices WHERE id=?1 AND owner_id=?2 AND issuer=?3").bind(String(id || ""), ownerId, issuer).first<any>();
    const onlinePay = async () => issuer ? (await import("@/lib/scheduling/client-stripe").then((m) => m.clientStripeStatus(ownerId, issuer)).catch(() => ({ connected: false }))).connected : (await loadPaymentSettings(ownerId)).preferred !== "none";
    if (action === "save-payments") {
      // Agency payment accounts (Revolut / Stripe) are agency-level only. Clients connect their own Stripe in Launchpad.
      if (issuer || !agencyAdmin) return respond({ error: "Payments for this account are connected in Launchpad → Stripe." }, 403);
      return respond({ payments: await saveRevolutConnection(ownerId, { key: b.revolutKey, mode: b.revolutMode, disconnect: Boolean(b.disconnect) }, origin) });
    }
    if (action === "save-settings") { await saveSettings(ownerId, b.settings || {}, issuer); return respond({ settings: await settingsNow() }); }
    // Agency invoices pick one of the agency's clients; a client account's invoices go to its own customers (typed in).
    const agencyClient = (id: unknown) => issuer ? null : info.clients.find((c: any) => c.id === id);
    if (action === "preview") {
      const settings = await settingsNow();
      if (b.id && !Array.isArray(b.items)) {
        const inv = await mine(b.id);
        if (!inv) return respond({ error: "Invoice not found." }, 404);
        return respond({ html: invoiceHtml(inv, settings, inv.status, { brand: await invoiceBrand(inv, origin) }) });
      }
      const items = cleanItems(b.items), t = totals(items, b.vatRate), c = agencyClient(b.clientId);
      const existing = b.id ? await mine(b.id) : null;
      const number = existing?.number || `${settings.prefix}${String(settings.nextNumber).padStart(4, "0")} (preview)`;
      const issue = date(b.issueDate, today());
      const inv = { number, client_name: String(b.clientName || c?.name || ""), client_email: String(b.clientEmail || ""), client_address: String(b.clientAddress || ""), issue_date: issue, due_date: date(b.dueDate, addDays(issue, settings.paymentTermsDays)), currency: String(b.currency || c?.currency || (issuer ? client?.currency : "") || info.currency).slice(0, 3).toUpperCase(), items: JSON.stringify(items), vat_rate: t.vatRate, subtotal: t.subtotal, vat: t.vat, total: t.total, notes: String(b.notes || "") };
      return respond({ html: invoiceHtml(inv, settings, "draft", { brand: await invoiceBrand({ issuer }, origin) }) });
    }
    if (action === "save-invoice") {
      if (!issuer && b.saveEmailToClient && b.clientId && validEmail(b.clientEmail)) await saveClientEmail(String(b.clientId), String(b.clientEmail).trim().slice(0, 200));
      const items = cleanItems(b.items); if (!items.length) return respond({ error: "Add at least one line item." }, 400);
      const c = agencyClient(b.clientId); const s = await settingsNow();
      const issue = date(b.issueDate, today()), due = date(b.dueDate, addDays(issue, s.paymentTermsDays));
      const name = String(b.clientName || c?.name || "").trim(); if (!name) return respond({ error: issuer ? "Type who the invoice is for." : "Choose a client or type a name." }, 400);
      const clientId = issuer ? "" : String(c?.id || "");
      const currency = String(b.currency || c?.currency || (issuer ? client?.currency : "") || info.currency).slice(0, 3).toUpperCase();
      if (b.id) {
        const cur = await mine(b.id);
        if (!cur) return respond({ error: "Invoice not found." }, 404);
        if (cur.status === "paid" || cur.status === "void") return respond({ error: "Paid or void invoices can't be edited." }, 400);
        const t = totals(items, b.vatRate);
        await env.DB!.prepare("UPDATE inv_invoices SET client_id=?4, client_name=?5, client_email=?6, client_address=?7, issue_date=?8, due_date=?9, currency=?10, items=?11, vat_rate=?12, subtotal=?13, vat=?14, total=?15, notes=?16 WHERE id=?1 AND owner_id=?2 AND issuer=?3")
          .bind(b.id, ownerId, issuer, clientId, name.slice(0, 160), String(b.clientEmail || "").slice(0, 200), String(b.clientAddress || "").slice(0, 400), issue, due, currency, JSON.stringify(items), t.vatRate, t.subtotal, t.vat, t.total, String(b.notes || "").slice(0, 1000)).run();
        return respond({ id: b.id });
      }
      const id = await createInvoice(ownerId, { issuer, clientId, clientName: name, clientEmail: String(b.clientEmail || c?.email || ""), clientAddress: String(b.clientAddress || ""), issueDate: issue, dueDate: due, currency, items, vatRate: Number(b.vatRate) || 0, notes: String(b.notes || "") });
      return respond({ id });
    }
    if (action === "issue-link") {
      // Send in a chat instead of (or as well as) email: mark it sent and return its public link.
      const inv = await mine(b.id);
      if (!inv) return respond({ error: "Invoice not found." }, 404);
      if (inv.status === "void") return respond({ error: "That invoice is void." }, 400);
      await env.DB!.prepare("UPDATE inv_invoices SET status=CASE WHEN status='draft' THEN 'sent' ELSE status END, sent_at=CASE WHEN sent_at='' THEN ?2 ELSE sent_at END WHERE id=?1").bind(inv.id, now).run();
      return respond({ link: `${origin}/api/marketing-public/invoice?token=${inv.public_token}`, number: inv.number, total: inv.total, currency: inv.currency });
    }
    if (["send", "mark-paid", "void", "delete", "mark-unpaid"].includes(action)) {
      const inv = await mine(b.id);
      if (!inv) return respond({ error: "Invoice not found." }, 404);
      if (action === "send") { await sendInvoiceEmail(inv, await settingsNow(), origin, issuer ? "" : info.adminEmail, await onlinePay()); await env.DB!.prepare("UPDATE inv_invoices SET status=CASE WHEN status='draft' THEN 'sent' ELSE status END, sent_at=?2 WHERE id=?1").bind(inv.id, now).run(); }
      if (action === "mark-paid") { await env.DB!.prepare("UPDATE inv_invoices SET status='paid', paid_at=?2 WHERE id=?1").bind(inv.id, date(b.paidAt, today())).run(); if (!issuer) await settleCreditInvoice(env.DB!, inv.id, true); }
      if (action === "mark-unpaid") { await env.DB!.prepare("UPDATE inv_invoices SET status=CASE WHEN sent_at<>'' THEN 'sent' ELSE 'draft' END, paid_at='' WHERE id=?1").bind(inv.id).run(); if (!issuer) await settleCreditInvoice(env.DB!, inv.id, false); }
      if (action === "void") await env.DB!.prepare("UPDATE inv_invoices SET status='void' WHERE id=?1").bind(inv.id).run();
      if (action === "delete") { if (inv.status !== "draft") return respond({ error: "Only drafts can be deleted. Void it instead." }, 400); await env.DB!.prepare("DELETE FROM inv_invoices WHERE id=?1").bind(inv.id).run(); }
      return respond({ ok: true });
    }
    if (action === "save-recurring") {
      const items = cleanItems(b.items); if (!items.length) return respond({ error: "Add at least one line item." }, 400);
      const c = agencyClient(b.clientId);
      if (!issuer && !c) return respond({ error: "Choose a client." }, 400);
      const customerName = issuer ? String(b.customerName || "").trim().slice(0, 160) : "", customerEmail = issuer ? String(b.customerEmail || "").trim().slice(0, 200) : "";
      if (issuer && !customerName) return respond({ error: "Type who the subscription is for." }, 400);
      const interval = INTERVALS.includes(b.interval) ? b.interval as Interval : "monthly", next = date(b.nextDate, today());
      const vals = [issuer ? "" : String(c!.id), String(b.title || "").slice(0, 120), JSON.stringify(items), Math.max(0, Math.min(100, Number(b.vatRate) || 0)), String(b.currency || c?.currency || (issuer ? client?.currency : "") || info.currency).slice(0, 3).toUpperCase(), interval, next, b.active === false ? 0 : 1, b.autoSend ? 1 : 0, String(b.notes || "").slice(0, 1000), customerName, customerEmail];
      if (b.id) await env.DB!.prepare("UPDATE inv_recurring SET client_id=?4, title=?5, items=?6, vat_rate=?7, currency=?8, interval=?9, next_date=?10, active=?11, auto_send=?12, notes=?13, customer_name=?14, customer_email=?15 WHERE id=?1 AND owner_id=?2 AND issuer=?3").bind(b.id, ownerId, issuer, ...vals).run();
      else await env.DB!.prepare("INSERT INTO inv_recurring (id, owner_id, issuer, client_id, title, items, vat_rate, currency, interval, next_date, active, auto_send, notes, customer_name, customer_email, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)").bind(crypto.randomUUID(), ownerId, issuer, ...vals, now).run();
      return respond({ ok: true });
    }
    if (action === "toggle-recurring") { await env.DB!.prepare("UPDATE inv_recurring SET active=?4 WHERE id=?1 AND owner_id=?2 AND issuer=?3").bind(b.id, ownerId, issuer, b.active ? 1 : 0).run(); return respond({ ok: true }); }
    if (action === "delete-recurring") { await env.DB!.prepare("DELETE FROM inv_recurring WHERE id=?1 AND owner_id=?2 AND issuer=?3").bind(b.id, ownerId, issuer).run(); return respond({ ok: true }); }
    return respond({ error: "Unknown action." }, 400);
  } catch (e) { console.error("invoicing POST", e); return respond({ error: e instanceof Error ? e.message : "Something went wrong." }, 400); }
}
void addInterval;
