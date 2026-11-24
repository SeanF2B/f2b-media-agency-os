// Each client sub-account connects its OWN Stripe account (Launchpad → Stripe), so deposits and payments from
// their customers go straight to that business — never to the agency's Stripe or Revolut. The secret key is
// stored encrypted (AES-GCM, same as other credentials). Payments are confirmed by fetching the Checkout
// Session from Stripe with the client's key when the customer comes back (no per-client webhook needed).
import { env } from "cloudflare:workers";
import { aiCredentialStorageReady, decryptAiCredential, encryptAiCredential } from "@/lib/ai-credentials";

const db = () => env.DB!;
let ready = false;
async function ensure() {
  if (ready) return;
  await db().prepare("CREATE TABLE IF NOT EXISTS client_stripe (owner_id TEXT NOT NULL, client_id TEXT NOT NULL, secret TEXT NOT NULL, secret_iv TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'live', account_name TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL, PRIMARY KEY (owner_id, client_id))").run();
  ready = true;
}

export type ClientStripeStatus = { connected: boolean; mode: "live" | "test"; account: string };

async function stripe(secret: string, path: string, form?: Array<[string, string]>, idem?: string) {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: form ? "POST" : "GET",
    headers: { Authorization: `Bearer ${secret}`, ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}), ...(idem ? { "Idempotency-Key": idem.slice(0, 255) } : {}) },
    body: form ? new URLSearchParams(form).toString() : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const json = await res.json().catch(() => null) as any;
  if (!res.ok) throw new Error(res.status === 401 ? "Stripe didn't accept that key. Copy the Secret key (sk_live_…) or a Restricted key (rk_live_…) from Stripe → Developers → API keys." : String(json?.error?.message || `Stripe returned HTTP ${res.status}.`));
  return json;
}

export async function clientStripeStatus(ownerId: string, clientId: string): Promise<ClientStripeStatus> {
  await ensure();
  const r = await db().prepare("SELECT mode, account_name FROM client_stripe WHERE owner_id=?1 AND client_id=?2").bind(ownerId, clientId).first<{ mode: string; account_name: string }>();
  return { connected: Boolean(r), mode: r?.mode === "test" ? "test" : "live", account: r?.account_name || "" };
}

async function clientSecret(ownerId: string, clientId: string) {
  await ensure();
  const r = await db().prepare("SELECT secret, secret_iv FROM client_stripe WHERE owner_id=?1 AND client_id=?2").bind(ownerId, clientId).first<{ secret: string; secret_iv: string }>();
  if (!r) return "";
  try { return await decryptAiCredential(r.secret_iv, r.secret); } catch { return ""; }
}

export async function saveClientStripe(ownerId: string, clientId: string, input: { key?: string; disconnect?: boolean }) {
  await ensure();
  if (!clientId) throw new Error("Open the client's account first.");
  if (input.disconnect) { await db().prepare("DELETE FROM client_stripe WHERE owner_id=?1 AND client_id=?2").bind(ownerId, clientId).run(); return clientStripeStatus(ownerId, clientId); }
  if (!aiCredentialStorageReady()) throw new Error("Secure key storage isn't set up on the server.");
  const key = String(input.key || "").trim();
  if (!/^(sk|rk)_(live|test)_[A-Za-z0-9]{10,}$/.test(key)) throw new Error("That doesn't look like a Stripe secret key. It starts with sk_live_ (or rk_live_ for a restricted key).");
  const mode = /_test_/.test(key) ? "test" : "live";
  // Check the key works for Checkout before saving it.
  let name = "";
  try { const acct = await stripe(key, "account"); name = String(acct?.settings?.dashboard?.display_name || acct?.business_profile?.name || acct?.email || ""); }
  catch { await stripe(key, "checkout/sessions?limit=1"); }
  const enc = await encryptAiCredential(key);
  await db().prepare("INSERT INTO client_stripe (owner_id, client_id, secret, secret_iv, mode, account_name, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(owner_id, client_id) DO UPDATE SET secret=excluded.secret, secret_iv=excluded.secret_iv, mode=excluded.mode, account_name=excluded.account_name, updated_at=excluded.updated_at")
    .bind(ownerId, clientId, enc.ciphertext, enc.iv, mode, name.slice(0, 120), new Date().toISOString()).run();
  return clientStripeStatus(ownerId, clientId);
}

/** One-off Checkout on the client's own Stripe account. Returns null if the client hasn't connected Stripe. */
export async function clientCheckout(ownerId: string, clientId: string, p: { amount: number; currency: string; name: string; email?: string; successUrl: string; cancelUrl: string; ref: string }) {
  const secret = await clientSecret(ownerId, clientId);
  if (!secret) return null;
  const minor = Math.round(p.amount * 100);
  const form: Array<[string, string]> = [
    ["mode", "payment"], ["success_url", p.successUrl], ["cancel_url", p.cancelUrl],
    ["line_items[0][quantity]", "1"], ["line_items[0][price_data][currency]", p.currency.toLowerCase()], ["line_items[0][price_data][unit_amount]", String(minor)],
    ["line_items[0][price_data][product_data][name]", p.name.slice(0, 250)], ["client_reference_id", p.ref.slice(0, 200)], ["metadata[os_ref]", p.ref.slice(0, 200)],
  ];
  if (p.email && p.email.includes("@")) form.push(["customer_email", p.email]);
  const s = await stripe(secret, "checkout/sessions", form, `${p.ref}_${minor}`);
  return { id: String(s?.id || ""), url: String(s?.url || "") };
}

/** Re-checks a Checkout Session with Stripe (never trusts the browser). Returns the paid amount in minor units, or 0. */
export async function clientCheckoutPaid(ownerId: string, clientId: string, sessionId: string, ref: string) {
  if (!/^cs_(live|test)_[A-Za-z0-9]+$/.test(sessionId)) return 0;
  const secret = await clientSecret(ownerId, clientId);
  if (!secret) return 0;
  const s = await stripe(secret, `checkout/sessions/${encodeURIComponent(sessionId)}`).catch(() => null);
  if (!s || s.payment_status !== "paid" || String(s.client_reference_id || "") !== ref) return 0;
  return Number(s.amount_total || 0);
}
