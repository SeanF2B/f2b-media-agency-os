// F2B's Meta (Facebook) app: App ID, App Secret and Graph API version. Read from the worker's secrets when set,
// otherwise from Settings → APIs → Meta app (saved encrypted in D1). One place for every Meta feature:
// Facebook / Instagram posting and messages, the Meta webhook, Meta Ads and WhatsApp embedded signup.
import { env } from "cloudflare:workers";
import { aiCredentialStorageReady, decryptAiCredential, encryptAiCredential } from "@/lib/ai-credentials";

type Cfg = { appId: string; secret: string; version: string };
let cache: Cfg = { appId: "", secret: "", version: "" };
let loadedAt = 0;
const DEFAULT_VERSION = "v23.0";
const e = () => env as unknown as Record<string, string | undefined>;

async function ensure() {
  await env.DB!.prepare("CREATE TABLE IF NOT EXISTS meta_app_config (id TEXT PRIMARY KEY, app_id TEXT NOT NULL, secret TEXT NOT NULL, secret_iv TEXT NOT NULL, version TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL)").run();
}

/** Loads the saved Meta app into memory (cheap: one indexed read per minute per isolate). Call before handling a request. */
export async function loadMetaApp(force = false) {
  if (!env.DB || (!force && Date.now() - loadedAt < 60_000)) return;
  loadedAt = Date.now();
  if (e().META_APP_ID && e().META_APP_SECRET) return;
  try {
    await ensure();
    const row = await env.DB.prepare("SELECT app_id, secret, secret_iv, version FROM meta_app_config WHERE id='agency'").first<{ app_id: string; secret: string; secret_iv: string; version: string }>();
    if (!row) { cache = { appId: "", secret: "", version: "" }; return; }
    cache = { appId: row.app_id, secret: await decryptAiCredential(row.secret_iv, row.secret).catch(() => ""), version: row.version };
  } catch { /* keep the last good copy */ }
}

export const metaAppId = () => String(e().META_APP_ID || cache.appId || "").trim();
export const metaAppSecret = () => String(e().META_APP_SECRET || cache.secret || "").trim();
export const metaApiVersion = () => { const v = String(e().META_MARKETING_API_VERSION || cache.version || DEFAULT_VERSION).trim(); return /^v\d+\.\d+$/.test(v) ? v : DEFAULT_VERSION; };
export const metaEncryptionReady = () => Boolean(e().META_TOKEN_ENCRYPTION_KEY);
export const metaAppReady = () => Boolean(metaAppId() && metaAppSecret() && metaEncryptionReady());

export function metaAppStatus() {
  return { ready: metaAppReady(), appId: metaAppId(), hasSecret: Boolean(metaAppSecret()), version: metaApiVersion(), fromServer: Boolean(e().META_APP_ID && e().META_APP_SECRET), encryptionReady: metaEncryptionReady() };
}

/** Checks the ID + secret with Meta (app access token), then saves them encrypted. */
export async function saveMetaApp(input: { appId: string; secret?: string; version?: string }) {
  if (!env.DB) throw new Error("The database isn't available.");
  if (!aiCredentialStorageReady()) throw new Error("Secure storage needs a one-time server setup first.");
  const appId = String(input.appId || "").trim();
  if (!/^\d{6,25}$/.test(appId)) throw new Error("The App ID is the long number at the top of your Meta app (App settings → Basic).");
  const version = String(input.version || "").trim() || DEFAULT_VERSION;
  if (!/^v\d+\.\d+$/.test(version)) throw new Error("API version looks like v23.0.");
  await ensure();
  let secret = String(input.secret || "").trim();
  if (!secret) { await loadMetaApp(true); secret = cache.appId === appId ? cache.secret : ""; }
  if (!/^[a-f0-9]{32}$/i.test(secret)) throw new Error("Paste the App Secret (32 letters and numbers) from App settings → Basic → Show.");
  const check = await fetch(`https://graph.facebook.com/${version}/oauth/access_token?client_id=${appId}&client_secret=${secret}&grant_type=client_credentials`, { signal: AbortSignal.timeout(12_000) });
  if (!check.ok) { const j = await check.json().catch(() => null) as { error?: { message?: string } } | null; throw new Error(`Meta didn't accept that App ID and Secret${j?.error?.message ? `: ${j.error.message}` : "."}`); }
  const enc = await encryptAiCredential(secret);
  await env.DB.prepare("INSERT INTO meta_app_config (id, app_id, secret, secret_iv, version, updated_at) VALUES ('agency',?1,?2,?3,?4,?5) ON CONFLICT(id) DO UPDATE SET app_id=excluded.app_id, secret=excluded.secret, secret_iv=excluded.secret_iv, version=excluded.version, updated_at=excluded.updated_at")
    .bind(appId, enc.ciphertext, enc.iv, version, new Date().toISOString()).run();
  await loadMetaApp(true);
  return metaAppStatus();
}
