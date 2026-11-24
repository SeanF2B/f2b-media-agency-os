// Settings → APIs → Meta app: F2B's Facebook app (App ID + App Secret) for Facebook / Instagram posting and
// messages, Meta Ads and WhatsApp signup. Agency admins only. The secret is stored encrypted and never sent back.
import { authorizeAdmin, respond } from "@/lib/settings-auth";
import { loadMetaApp, metaAppStatus, saveMetaApp } from "@/lib/meta-app-config";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await authorizeAdmin("manage the Meta app");
  if (auth.error) return auth.error;
  await loadMetaApp(true);
  const origin = new URL(request.url).origin;
  return respond({ ...metaAppStatus(), redirects: [`${origin}/api/meta-messaging/callback`, `${origin}/api/meta-ads/callback`], webhook: `${origin}/api/marketing-public/meta` });
}

export async function POST(request: Request) {
  const auth = await authorizeAdmin("manage the Meta app");
  if (auth.error) return auth.error;
  const body = await request.json().catch(() => null) as { appId?: string; secret?: string; version?: string } | null;
  try { return respond(await saveMetaApp({ appId: String(body?.appId || ""), secret: String(body?.secret || ""), version: String(body?.version || "") })); }
  catch (e) { return respond({ error: e instanceof Error ? e.message : "Couldn't save the Meta app." }, 400); }
}
