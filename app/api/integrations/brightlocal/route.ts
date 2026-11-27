import { env } from "cloudflare:workers";
import { aiCredentialStorageReady, encryptAiCredential } from "@/lib/ai-credentials";
import { brightLocalCredentials, testBrightLocal } from "@/lib/seo-listings/server";
import { authorizeAdmin, respond } from "@/lib/settings-auth";

export const dynamic = "force-dynamic";

/** Connection status + a free read-only test (lists Citation Tracker reports). The key never leaves the server. */
export async function GET() {
  const auth = await authorizeAdmin("view the BrightLocal connection");
  if (auth.error) return auth.error;
  const creds = await brightLocalCredentials(auth.ownerId);
  if (!creds) return respond({ connected: false, secureStorageReady: aiCredentialStorageReady() });
  const test = await testBrightLocal(creds);
  return respond({ connected: test.ok, saved: true, message: test.message, reports: test.reports, fingerprint: creds.key.slice(-4) });
}

export async function POST(request: Request) {
  const auth = await authorizeAdmin("connect BrightLocal");
  if (auth.error) return auth.error;
  if (!aiCredentialStorageReady()) return respond({ error: "Secure storage needs a one-time server setup before keys can be saved." }, 503);
  let body: { apiKey?: string; apiSecret?: string };
  try { body = await request.json() as typeof body; } catch { return respond({ error: "Send a valid request." }, 400); }
  const key = String(body.apiKey || "").trim();
  const secret = String(body.apiSecret || "").trim();
  if (!key || /\s/.test(key + secret) || key.length > 200 || secret.length > 200) return respond({ error: "Enter your BrightLocal API key (and API secret if your account shows one)." }, 400);
  const test = await testBrightLocal({ key, secret });
  if (!test.ok) return respond({ error: test.message }, 400);
  const db = env.DB!;
  await db.prepare(`CREATE TABLE IF NOT EXISTS agency_custom_api_keys (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, label TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
    encrypted_key TEXT NOT NULL, key_iv TEXT NOT NULL, key_fingerprint TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`).run();
  const encrypted = await encryptAiCredential(secret ? `${key}:${secret}` : key);
  const now = new Date().toISOString();
  const existing = await db.prepare("SELECT id FROM agency_custom_api_keys WHERE owner_id = ?1 AND lower(replace(label, ' ', '')) IN ('brightlocal', 'brightlocalapi', 'brightlocalapikey') ORDER BY updated_at DESC LIMIT 1").bind(auth.ownerId).first<{ id: string }>();
  if (existing) await db.prepare("UPDATE agency_custom_api_keys SET label = 'BrightLocal', encrypted_key = ?3, key_iv = ?4, key_fingerprint = ?5, updated_at = ?6 WHERE id = ?1 AND owner_id = ?2").bind(existing.id, auth.ownerId, encrypted.ciphertext, encrypted.iv, key.slice(-4), now).run();
  else await db.prepare("INSERT INTO agency_custom_api_keys (id, owner_id, label, note, encrypted_key, key_iv, key_fingerprint, created_at, updated_at) VALUES (?1, ?2, 'BrightLocal', 'Directory listings: Citation Tracker (read-only)', ?3, ?4, ?5, ?6, ?6)").bind(crypto.randomUUID(), auth.ownerId, encrypted.ciphertext, encrypted.iv, key.slice(-4), now).run();
  return respond({ connected: true, message: test.message, reports: test.reports });
}
