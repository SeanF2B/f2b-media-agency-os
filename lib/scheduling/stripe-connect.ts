// One-click "Connect with Stripe" for client accounts (Stripe Connect OAuth, Standard accounts). The client signs in
// to Stripe (or creates an account), approves, and comes back connected — no keys to copy. The agency's own Stripe
// key (Onboarding → Payments) is the platform key; the Connect client ID (ca_…) is saved once by an agency admin.
// The connected account's access token is stored exactly like a pasted key (client_stripe), so deposits and invoice
// payments work unchanged.
import { env } from "cloudflare:workers";

const db = () => env.DB!;
let ready: Promise<unknown> | null = null;
const ensure = () => (ready ??= db().prepare("CREATE TABLE IF NOT EXISTS app_kv (owner_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (owner_id, key))").run().catch((e) => { ready = null; throw e; }));

// F2B Media's live Stripe Connect platform ID (public, not a secret). Stripe → Settings → Connect → Onboarding options → OAuth.
const F2B_CONNECT_CLIENT_ID = "ca_Vghszca4C5mIgWSAFwjXjX4FpAbjepv5";

export async function connectClientId(ownerId: string) {
  const fromEnv = String((env as unknown as Record<string, string | undefined>).STRIPE_CONNECT_CLIENT_ID || "").trim();
  if (fromEnv) return fromEnv;
  await ensure();
  return (await db().prepare("SELECT value FROM app_kv WHERE owner_id=?1 AND key='stripe_connect_client_id'").bind(ownerId).first<{ value: string }>())?.value || F2B_CONNECT_CLIENT_ID;
}

export async function saveConnectClientId(ownerId: string, value: string) {
  const v = String(value || "").trim();
  if (!/^ca_[A-Za-z0-9]{10,}$/.test(v)) throw new Error("That isn't a Stripe Connect client ID. In Stripe: Settings → Connect → Onboarding options → OAuth, copy the ID that starts with ca_.");
  await ensure();
  await db().prepare("INSERT INTO app_kv (owner_id, key, value, updated_at) VALUES (?1,'stripe_connect_client_id',?2,?3) ON CONFLICT(owner_id, key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at").bind(ownerId, v, new Date().toISOString()).run();
}

// ---- signed state: owner + client + expiry, so the return trip works even in another browser ----
const TTL = 20 * 60_000;
function secret() { return String((env as unknown as Record<string, string | undefined>).GOOGLE_ADS_TOKEN_ENCRYPTION_KEY || (env as unknown as Record<string, string | undefined>).AGENCY_CREDENTIALS_ENCRYPTION_KEY || ""); }
async function mac(body: string) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(`stripe-connect:${secret()}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(body)));
  return btoa(String.fromCharCode(...sig)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, 32);
}
async function makeState(ownerId: string, clientId: string) { const body = `${ownerId}.${clientId}.${(Date.now() + TTL).toString(36)}`; return `${body}.${await mac(body)}`; }
async function readState(state: string) {
  const parts = String(state || "").split(".");
  if (parts.length !== 4 || !secret()) return null;
  const [ownerId, clientId, exp, sig] = parts;
  if (parseInt(exp, 36) < Date.now()) return null;
  const want = await mac(parts.slice(0, 3).join("."));
  if (want.length !== sig.length) return null;
  let diff = 0; for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0 ? { ownerId, clientId } : null;
}

const CALLBACK = "/api/marketing-public/stripe-connect";

/** Redirect to Stripe's connect page for one client account. */
export async function startStripeConnect(request: Request, ownerId: string, clientId: string, prefill: { email?: string; name?: string; url?: string } = {}) {
  const id = await connectClientId(ownerId);
  if (!id) return null;
  const url = new URL("https://connect.stripe.com/oauth/authorize");
  url.search = new URLSearchParams({ response_type: "code", client_id: id, scope: "read_write", state: await makeState(ownerId, clientId), redirect_uri: `${new URL(request.url).origin}${CALLBACK}`,
    ...(prefill.email ? { "stripe_user[email]": prefill.email } : {}), ...(prefill.name ? { "stripe_user[business_name]": prefill.name } : {}), ...(prefill.url ? { "stripe_user[url]": prefill.url } : {}) }).toString();
  return url.toString();
}

/** Stripe sends the person back here: swap the code for the connected account's key and save it on the client. */
export async function finishStripeConnect(request: Request) {
  const url = new URL(request.url);
  const back = (result: string) => Response.redirect(new URL(`/?page=Integrations&stripeConnect=${encodeURIComponent(result)}`, request.url).toString(), 302);
  if (url.searchParams.get("error")) return back(url.searchParams.get("error") === "access_denied" ? "cancelled" : "failed");
  const state = await readState(url.searchParams.get("state") || "");
  const code = url.searchParams.get("code") || "";
  if (!state || !code) return back("failed");
  try {
    const { platformStripeKey } = await import("@/lib/onboarding/server");
    const platform = await platformStripeKey(state.ownerId);
    if (!platform) return back("no-platform-key");
    const res = await fetch("https://connect.stripe.com/oauth/token", { method: "POST", headers: { Authorization: `Bearer ${platform}`, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code }).toString(), signal: AbortSignal.timeout(15_000) });
    const out = await res.json().catch(() => ({})) as { access_token?: string; stripe_user_id?: string; error_description?: string };
    if (!res.ok || !out.access_token) { console.error("Stripe Connect token failed", out.error_description || res.status); return back("failed"); }
    const { saveClientStripe } = await import("./client-stripe");
    await saveClientStripe(state.ownerId, state.clientId, { key: out.access_token });
    return back("connected");
  } catch (e) {
    console.error("Stripe Connect failed", e instanceof Error ? e.message : e);
    return back("failed");
  }
}
