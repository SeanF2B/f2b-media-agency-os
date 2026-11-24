// Public invoice page (unguessable token). Lives under /api/marketing-public so the existing public Access bypass already covers it.
// ?pay=1 (or ?pay=card for the Stripe backup) sends the client straight to the payment page; ?paid=1 is the return from it.
import { env } from "cloudflare:workers";
import { ensureTables, invoiceHtml, loadSettings } from "@/lib/invoicing/core";
import { invoicePaymentUrl, loadPaymentSettings, payable } from "@/lib/invoicing/payments";

export const dynamic = "force-dynamic";
const HEADERS = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" };

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token") || "";
  if (!/^[a-f0-9]{64}$/.test(token) || !env.DB) return new Response("Not found", { status: 404 });
  await ensureTables();
  const inv = await env.DB.prepare("SELECT * FROM inv_invoices WHERE public_token=?1 AND status<>'draft'").bind(token).first<any>();
  if (!inv) return new Response("Not found", { status: 404 });
  // A client's booking deposit is that business's own invoice: show their name, never the agency's bank details.
  const dep = await import("@/lib/scheduling/deposit");
  const clientDeposit = dep.isClientDeposit(inv);
  let settings = await loadSettings(inv.owner_id);
  let clientPay = false;
  if (clientDeposit) {
    const biz = await env.DB.prepare("SELECT json_extract(value, '$.name') AS name FROM workspace_documents, json_each(data, '$.clients') WHERE id='f2b-agency' AND json_extract(value, '$.id')=?1").bind(inv.client_id).first<{ name: string }>().catch(() => null);
    settings = { ...settings, businessName: biz?.name || "", address: "", vatNumber: "", bankDetails: "", footerNote: "" };
    clientPay = (await import("@/lib/scheduling/client-stripe").then((m) => m.clientStripeStatus(inv.owner_id, inv.client_id)).catch(() => ({ connected: false }))).connected;
  }
  const pay = url.searchParams.get("pay");
  let payError = "";
  if (pay && payable(inv)) {
    try { return Response.redirect(await invoicePaymentUrl(inv, url.origin, pay === "card" ? "stripe" : undefined), 303); }
    catch (e) { payError = e instanceof Error ? e.message : "Online payment is unavailable right now."; console.error("invoice-pay", e); }
  }
  const ps = payable(inv) && !clientDeposit ? await loadPaymentSettings(inv.owner_id) : null;
  const base = `${url.origin}/api/marketing-public/invoice?token=${token}`;
  return new Response(invoiceHtml(inv, settings, inv.status, {
    payUrl: (ps && ps.preferred !== "none") || (clientDeposit && clientPay && payable(inv)) ? `${base}&pay=1` : "",
    cardUrl: ps && ps.revolut.connected && ps.stripe.ready ? `${base}&pay=card` : "",
    returned: url.searchParams.get("paid") === "1" && inv.status !== "paid",
    payError,
  }), { headers: HEADERS });
}
