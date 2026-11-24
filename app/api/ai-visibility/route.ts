import { env } from "cloudflare:workers";
import { getChatGPTUser } from "../../chatgpt-auth";
import { resolveAiProvider } from "@/lib/ai-provider";
import { runAiVisibilityCheck, suggestAiVisibility } from "@/lib/ai-visibility-run";

// Operations → AI visibility. Asks ChatGPT- and Claude-family models (through the agency's AI provider API) the
// questions a customer might ask, and records whether the client and competitors are mentioned, in what order,
// and which sites are cited. These are sampled API answers — not a fixed ranking and not the consumer apps.
export const dynamic = "force-dynamic";
const respond = (body: Record<string, unknown>, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const TABLE = "CREATE TABLE IF NOT EXISTS ai_visibility_tests (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, client_id TEXT NOT NULL, run_id TEXT NOT NULL, created_at TEXT NOT NULL, platform TEXT NOT NULL, model TEXT NOT NULL, prompt TEXT NOT NULL, location TEXT NOT NULL, web_search INTEGER NOT NULL, mentioned INTEGER NOT NULL, position INTEGER, cited INTEGER NOT NULL, competitors_json TEXT NOT NULL, citations_json TEXT NOT NULL, excerpt TEXT NOT NULL, error TEXT)";
const INDEX = "CREATE INDEX IF NOT EXISTS ai_visibility_tests_client_idx ON ai_visibility_tests (owner_id, client_id, created_at)";
const LIMITS = { promptsPerRun: 5, runsPerDay: 20 };
type Client = { id: string; name: string; company?: string; website?: string; wordpressSiteUrl?: string; email?: string; seoLocations?: string[]; seoServices?: string[]; services?: Array<{ name: string }> };

async function context(clientId: string) {
  const user = await getChatGPTUser();
  if (!user) return { response: respond({ error: "Sign in first." }, 401) };
  if (!env.DB) return { response: respond({ error: "The workspace database is unavailable." }, 503) };
  const row = await env.DB.prepare("SELECT owner_id, json_extract(data, '$.ownerId') AS owner, json_extract(data, '$.staff') AS staff, json_extract(data, '$.clients') AS clients FROM workspace_documents WHERE id = ?1").bind("f2b-agency").first<{ owner_id: string; owner: string; staff: string; clients: string }>();
  if (!row) return { response: respond({ error: "The workspace is unavailable." }, 503) };
  const staff = JSON.parse(row.staff || "[]") as Array<{ id?: string; email?: string; role?: string; isBot?: boolean }>;
  const profile = staff.find((item) => !item.isBot && (item.id === user.userId || item.email?.toLowerCase() === user.email.toLowerCase()));
  if (!(row.owner === user.userId || row.owner_id === user.userId || ["Owner", "Admin"].includes(profile?.role || ""))) return { response: respond({ error: "Only an owner or admin can run AI visibility checks." }, 403) };
  const client = (JSON.parse(row.clients || "[]") as Client[]).find((item) => item.id === clientId);
  if (!client) return { response: respond({ error: "Choose a client in this workspace." }, 404) };
  return { ownerId: String(row.owner || row.owner_id), storeOwner: row.owner_id, client, db: env.DB };
}

export async function GET(request: Request) {
  const ctx = await context(new URL(request.url).searchParams.get("clientId") || "");
  if ("response" in ctx) return ctx.response;
  if (new URL(request.url).searchParams.get("suggest")) return respond(await suggestAiVisibility(ctx.db, await resolveAiProvider(env, ctx.storeOwner), ctx.ownerId, ctx.client));
  try {
    const rows = await ctx.db.prepare("SELECT run_id, created_at, platform, model, prompt, location, web_search, mentioned, position, cited, competitors_json, citations_json, excerpt, error FROM ai_visibility_tests WHERE owner_id = ?1 AND client_id = ?2 ORDER BY created_at DESC LIMIT 120").bind(ctx.ownerId, ctx.client.id).all();
    return respond({ checks: (rows.results || []).map((row: any) => ({ ...row, competitors: JSON.parse(row.competitors_json || "[]"), citations: JSON.parse(row.citations_json || "[]") })), limits: LIMITS });
  } catch { return respond({ checks: [], limits: LIMITS }); }
}

export async function POST(request: Request) {
  let body: { clientId?: string; prompts?: string[]; competitors?: string[]; location?: string; webSearch?: boolean; platforms?: string[] };
  try { body = await request.json() as typeof body; } catch { return respond({ error: "Invalid request." }, 400); }
  const ctx = await context(String(body.clientId || ""));
  if ("response" in ctx) return ctx.response;
  const provider = await resolveAiProvider(env, ctx.storeOwner);
  if (!provider) return respond({ error: "Connect an AI provider (OpenRouter) in Settings → API Keys first." }, 503);
  const prompts = (Array.isArray(body.prompts) ? body.prompts : []).map((item) => String(item).trim().slice(0, 300)).filter(Boolean).slice(0, LIMITS.promptsPerRun);
  if (!prompts.length) return respond({ error: "Add at least one question to test." }, 400);
  const competitors = (Array.isArray(body.competitors) ? body.competitors : []).map((item) => String(item).trim().slice(0, 80)).filter(Boolean).slice(0, 8);
  const location = String(body.location || ctx.client.seoLocations?.[0] || "Ireland").trim().slice(0, 80);
  const webSearch = body.webSearch !== false;
  await ctx.db.prepare(TABLE).run(); await ctx.db.prepare(INDEX).run();
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const today = await ctx.db.prepare("SELECT COUNT(DISTINCT run_id) AS runs FROM ai_visibility_tests WHERE owner_id = ?1 AND created_at >= ?2").bind(ctx.ownerId, since).first<{ runs: number }>();
  if (Number(today?.runs || 0) >= LIMITS.runsPerDay) return respond({ error: `Daily limit reached (${LIMITS.runsPerDay} checks in 24 hours).` }, 429);

  return respond(await runAiVisibilityCheck({ db: ctx.db, provider, ownerId: ctx.ownerId, client: ctx.client, prompts, competitors, location, webSearch, platforms: body.platforms }));
}
