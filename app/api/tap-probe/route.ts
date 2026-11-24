import { env } from "cloudflare:workers";
import { getChatGPTUser } from "../../chatgpt-auth";

export const dynamic = "force-dynamic";

// Phone tap diagnostics: the app reports taps that didn't turn into a click (and script errors) so they can be fixed.
// Signed-in users only, small payloads, last 500 kept.
export async function POST(request: Request) {
  const user = await getChatGPTUser().catch(() => null);
  if (!user || !env.DB) return new Response(null, { status: 204 });
  const text = (await request.text().catch(() => "")).slice(0, 8000);
  if (!text) return new Response(null, { status: 204 });
  const now = new Date().toISOString();
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS client_tap_probe (id TEXT PRIMARY KEY, at TEXT NOT NULL, email TEXT NOT NULL, ua TEXT NOT NULL, data TEXT NOT NULL)").run();
  await env.DB.prepare("INSERT INTO client_tap_probe (id, at, email, ua, data) VALUES (?1,?2,?3,?4,?5)").bind(crypto.randomUUID(), now, String(user.email || "").slice(0, 200), (request.headers.get("user-agent") || "").slice(0, 300), text).run();
  await env.DB.prepare("DELETE FROM client_tap_probe WHERE id IN (SELECT id FROM client_tap_probe ORDER BY at DESC LIMIT -1 OFFSET 500)").run().catch(() => undefined);
  return new Response(null, { status: 204 });
}
