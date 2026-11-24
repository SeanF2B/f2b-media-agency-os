import { env } from "cloudflare:workers";
import { aiHeaders, resolveAiProvider, type AiProvider } from "@/lib/ai-provider";
import { clientWebsite } from "@/lib/client-website";

// Shared engine for AI visibility checks (Operations → AI visibility, and the weekly automatic check).
// Asks ChatGPT- and Claude-family models the questions a customer might ask and records whether the client
// and competitors are mentioned, in what order, and which sites are cited. Sampled API answers, not a ranking.
export const AI_VIS_TABLE = "CREATE TABLE IF NOT EXISTS ai_visibility_tests (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, client_id TEXT NOT NULL, run_id TEXT NOT NULL, created_at TEXT NOT NULL, platform TEXT NOT NULL, model TEXT NOT NULL, prompt TEXT NOT NULL, location TEXT NOT NULL, web_search INTEGER NOT NULL, mentioned INTEGER NOT NULL, position INTEGER, cited INTEGER NOT NULL, competitors_json TEXT NOT NULL, citations_json TEXT NOT NULL, excerpt TEXT NOT NULL, error TEXT)";
export const AI_VIS_INDEX = "CREATE INDEX IF NOT EXISTS ai_visibility_tests_client_idx ON ai_visibility_tests (owner_id, client_id, created_at)";
export const AI_VIS_LIMITS = { promptsPerRun: 5, runsPerDay: 20 };
export type AiVisClient = { id: string; name: string; company?: string; website?: string; wordpressSiteUrl?: string; email?: string; seoLocations?: string[]; seoServices?: string[]; services?: Array<{ name: string }>; status?: string };

export const hostOf = (value?: string) => { try { return value ? new URL(/^https?:\/\//.test(value) ? value : `https://${value}`).hostname.replace(/^www\./, "") : ""; } catch { return ""; } };
const norm = (value: string) => value.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[’']/g, "");
function findFirst(text: string, names: string[]) {
  const hay = norm(text); let best = -1;
  for (const name of names.map((item) => norm(item.trim())).filter((item) => item.length >= 3)) { const at = hay.indexOf(name); if (at >= 0 && (best < 0 || at < best)) best = at; }
  return best;
}
function outputText(payload: any) {
  if (typeof payload?.output_text === "string") return payload.output_text;
  const parts: string[] = [];
  for (const item of payload?.output || []) for (const content of item?.content || []) if (typeof content?.text === "string") parts.push(content.text);
  return parts.join("\n");
}
function citationsOf(payload: any, text: string) {
  const urls = new Set<string>();
  for (const item of payload?.output || []) for (const content of item?.content || []) for (const note of content?.annotations || []) if (note?.url) urls.add(String(note.url));
  for (const match of text.matchAll(/https?:\/\/[^\s)\]>"']+/g)) urls.add(match[0].replace(/[.,;]+$/, ""));
  return [...urls].slice(0, 20);
}

export async function runAiVisibilityCheck(o: { db: D1Database; provider: AiProvider; ownerId: string; client: AiVisClient; prompts: string[]; competitors?: string[]; location?: string; webSearch?: boolean; platforms?: string[] }) {
  const { db, provider, ownerId, client } = o;
  const prompts = o.prompts.map((item) => String(item).trim().slice(0, 300)).filter(Boolean).slice(0, AI_VIS_LIMITS.promptsPerRun);
  const competitors = (o.competitors || []).map((item) => String(item).trim().slice(0, 80)).filter(Boolean).slice(0, 8);
  const location = String(o.location || client.seoLocations?.[0] || "Ireland").trim().slice(0, 80);
  const webSearch = o.webSearch !== false;
  await db.prepare(AI_VIS_TABLE).run(); await db.prepare(AI_VIS_INDEX).run();
  // Through OpenRouter both families are available; with a direct OpenAI key only ChatGPT models.
  const platforms = [
    { key: "chatgpt", label: "ChatGPT (OpenAI API)", model: provider.name === "OpenRouter" ? String((env as any).AI_VISIBILITY_OPENAI_MODEL || "openai/gpt-chat-latest") : provider.model },
    ...(provider.name === "OpenRouter" ? [{ key: "claude", label: "Claude (Anthropic API)", model: String((env as any).AI_VISIBILITY_CLAUDE_MODEL || "anthropic/claude-sonnet-5.5") }] : []),
  ].filter((platform) => !o.platforms?.length || o.platforms.includes(platform.key));
  const clientHost = hostOf(clientWebsite(client));
  const clientNames = [client.name, client.company || "", clientHost].filter(Boolean);
  const runId = crypto.randomUUID(); const at = new Date().toISOString();
  const jobs = prompts.flatMap((prompt) => platforms.map((platform) => ({ prompt, platform })));
  const results = await Promise.all(jobs.map(async ({ prompt, platform }) => {
    const model = webSearch && provider.name === "OpenRouter" ? `${platform.model}:online` : platform.model;
    try {
      const response = await fetch(`${provider.baseUrl}/responses`, { method: "POST", headers: aiHeaders(env as never, provider)!, body: JSON.stringify({ model, input: `${prompt}\n\n(I'm based in ${location}.)`, max_output_tokens: 900, store: false }), signal: AbortSignal.timeout(45_000) });
      const payload = await response.json().catch(() => null) as any;
      if (!response.ok) throw new Error(payload?.error?.message || `HTTP ${response.status}`);
      const text = outputText(payload);
      if (!text.trim()) throw new Error("Empty answer");
      const citations = citationsOf(payload, text);
      const clientAt = findFirst(text, clientNames);
      const comp = competitors.map((name) => ({ name, at: findFirst(text, [name, hostOf(name)].filter(Boolean)) })).filter((item) => item.at >= 0);
      const order = [...(clientAt >= 0 ? [{ name: "__client", at: clientAt }] : []), ...comp].sort((a, b) => a.at - b.at);
      const position = clientAt >= 0 ? order.findIndex((item) => item.name === "__client") + 1 : null;
      const cited = Boolean(clientHost) && citations.some((url) => hostOf(url).endsWith(clientHost));
      return { platform: platform.key, label: platform.label, model: String(payload?.model || model), prompt, mentioned: clientAt >= 0, position, cited, competitors: comp.sort((a, b) => a.at - b.at).map((item) => item.name), citations, excerpt: text.slice(0, 1500), error: "" };
    } catch (error) {
      return { platform: platform.key, label: platform.label, model, prompt, mentioned: false, position: null, cited: false, competitors: [] as string[], citations: [] as string[], excerpt: "", error: error instanceof Error ? error.message.slice(0, 200) : "Failed" };
    }
  }));
  if (results.length) await db.batch(results.map((r) => db.prepare("INSERT INTO ai_visibility_tests (id, owner_id, client_id, run_id, created_at, platform, model, prompt, location, web_search, mentioned, position, cited, competitors_json, citations_json, excerpt, error) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)").bind(crypto.randomUUID(), ownerId, client.id, runId, at, r.platform, r.model, r.prompt, location, webSearch ? 1 : 0, r.mentioned ? 1 : 0, r.position, r.cited ? 1 : 0, JSON.stringify(r.competitors), JSON.stringify(r.citations), r.excerpt, r.error || null)));
  return { runId, location, webSearch, results };
}

const NOT_TRADE = /ads|seo|crm|marketing|web ?design|website|sites|automation|audit|research|setup|social|email|meta|geo|aeo|google business|gbp|reviews|content|landing|technical|proposal|ai |chat|phone|whatsapp/i;
export type AiVisSuggestion = { questions: string[]; area: string; competitors: string[]; source: "last-check" | "website" | "services" | "none"; note?: string };
/** Questions, area and competitors for a client: the last check's when there is one, otherwise read from their website. */
export async function suggestAiVisibility(db: D1Database, provider: AiProvider | null, ownerId: string, client: AiVisClient): Promise<AiVisSuggestion> {
  const savedArea = String(client.seoLocations?.[0] || "").trim();
  try {
    const last = await db.prepare("SELECT run_id, location FROM ai_visibility_tests WHERE owner_id = ?1 AND client_id = ?2 ORDER BY created_at DESC LIMIT 1").bind(ownerId, client.id).first<{ run_id: string; location: string }>();
    if (last?.run_id) {
      const rows = ((await db.prepare("SELECT DISTINCT prompt FROM ai_visibility_tests WHERE run_id = ?1 LIMIT 5").bind(last.run_id).all<{ prompt: string }>()).results || []).map((r) => r.prompt).filter(Boolean);
      if (rows.length) return { questions: rows, area: last.location || savedArea || "Ireland", competitors: [], source: "last-check" };
    }
  } catch { /* table not created yet */ }
  const site = clientWebsite(client);
  let readError = provider ? "" : "No AI provider connected";
  if (provider) {
    try {
      // Read the client's own website (web search model) to learn what they do and where.
      const model = provider.name === "OpenRouter" ? `${String((env as any).AI_VISIBILITY_OPENAI_MODEL || "openai/gpt-chat-latest")}:online` : provider.model;
      const res = await fetch(`${provider.baseUrl}/responses`, { method: "POST", headers: aiHeaders(env as never, provider)!, body: JSON.stringify({ model, input: `Look at this business and its website.\nBusiness: ${client.name}${client.company && client.company !== client.name ? ` (${client.company})` : ""}\nWebsite: ${site || "unknown"}${savedArea ? `\nArea: ${savedArea}` : ""}\n\nReply with JSON only: {"area": "main town or city they serve, e.g. Dublin", "questions": ["3 questions a real customer would type into ChatGPT when looking for a business like this, natural phrasing, include the town, never the business name"], "competitors": ["up to 3 real local competitor business names"]}`, max_output_tokens: 1500, store: false }), signal: AbortSignal.timeout(45_000) });
      const payload = await res.json().catch(() => null) as any;
      if (!res.ok) throw new Error(payload?.error?.message || `HTTP ${res.status}`);
      const text = outputText(payload);
      const json = JSON.parse((text.match(/\{[\s\S]*\}/) || ["{}"])[0]) as { area?: string; questions?: string[]; competitors?: string[] };
      const questions = (json.questions || []).map((q) => String(q).trim()).filter((q) => q.length > 10).slice(0, 3);
      if (questions.length) return { questions, area: savedArea || String(json.area || "").trim() || "Ireland", competitors: (json.competitors || []).map((c) => String(c).trim()).filter(Boolean).slice(0, 3), source: "website" };
      readError = "The AI didn't return questions";
    } catch (error) { readError = error instanceof Error ? error.message.slice(0, 160) : "Website read failed"; }
  }
  const area = savedArea || "Ireland";
  const topics = [...(client.seoServices || []), ...(client.services || []).map((s) => s.name)].map((t) => String(t).trim()).filter((t) => t && !NOT_TRADE.test(t));
  if (topics.length) return { questions: [...new Set(topics)].slice(0, 2).flatMap((t) => [`Who is the best ${t.toLowerCase()} in ${area}?`, `Can you recommend a ${t.toLowerCase()} near ${area}?`]).slice(0, 3), area, competitors: [], source: "services" };
  return { questions: [], area, competitors: [], source: "none", note: readError };
}

const WEEK = 7 * 86_400_000;
/** Weekly automatic AI visibility check for every active client with a website (hourly tick, a few clients per tick). */
export async function processWeeklyAiVisibility(now = new Date(), perTick = 2) {
  if (now.getUTCMinutes() >= 5) return; // once an hour on the 5-minute cron
  const db = env.DB as D1Database | undefined;
  if (!db) return;
  const row = await db.prepare("SELECT owner_id, json_extract(data, '$.ownerId') AS owner, json_extract(data, '$.clients') AS clients FROM workspace_documents WHERE id = ?1").bind("f2b-agency").first<{ owner_id: string; owner: string; clients: string }>();
  if (!row) return;
  const ownerId = String(row.owner || row.owner_id);
  const provider = await resolveAiProvider(env as never, row.owner_id);
  if (!provider) return;
  await db.prepare(AI_VIS_TABLE).run(); await db.prepare(AI_VIS_INDEX).run();
  const clients = (JSON.parse(row.clients || "[]") as AiVisClient[]).filter((c) => c.id && !/^(inactive|archived|lost|paused|prospect)$/i.test(c.status || "") && hostOf(clientWebsite(c)) && !/^(agency|f2b ?media)$/i.test(c.name.trim()));
  if (!clients.length) return;
  const lastRows = ((await db.prepare("SELECT client_id, MAX(created_at) AS last FROM ai_visibility_tests WHERE owner_id = ?1 GROUP BY client_id").bind(ownerId).all<{ client_id: string; last: string }>()).results || []);
  const lastBy = new Map(lastRows.map((r) => [r.client_id, Date.parse(r.last) || 0]));
  const due = clients.filter((c) => now.getTime() - (lastBy.get(c.id) || 0) >= WEEK).sort((a, b) => (lastBy.get(a.id) || 0) - (lastBy.get(b.id) || 0)).slice(0, perTick);
  for (const client of due) {
    try {
      const pick = await suggestAiVisibility(db, provider, ownerId, client);
      if (pick.questions.length) await runAiVisibilityCheck({ db, provider, ownerId, client, prompts: pick.questions, competitors: pick.competitors, location: pick.area, webSearch: true });
    } catch (error) { console.warn("Weekly AI visibility check failed", client.id, error); }
  }
}

/** Weekly automatic check (cron): the active client with a website whose last check is oldest (or never) and more
 * than 7 days old gets one run — at most one client per cron tick, within the daily limit. Same engine as the button. */
export async function processWeeklyAiVisibility(now = new Date()) {
  const db = env.DB as D1Database | undefined;
  if (!db) return;
  const { resolveAiProvider: resolve } = await import("@/lib/ai-provider");
  const row = await db.prepare("SELECT owner_id, json_extract(data, '$.ownerId') AS owner, json_extract(data, '$.clients') AS clients FROM workspace_documents WHERE id = 'f2b-agency'").first<{ owner_id: string; owner: string | null; clients: string | null }>();
  if (!row) return;
  const ownerId = String(row.owner || row.owner_id);
  const provider = await resolve(env as never, row.owner_id);
  if (!provider) return;
  await db.prepare(AI_VIS_TABLE).run(); await db.prepare(AI_VIS_INDEX).run();
  const since = new Date(now.getTime() - 86_400_000).toISOString();
  const today = await db.prepare("SELECT COUNT(DISTINCT run_id) AS runs FROM ai_visibility_tests WHERE owner_id = ?1 AND created_at >= ?2").bind(ownerId, since).first<{ runs: number }>();
  if (Number(today?.runs || 0) >= AI_VIS_LIMITS.runsPerDay - 5) return; // leave room for manual checks
  const clients = (JSON.parse(row.clients || "[]") as AiVisClient[]).filter((c) => c?.id && String(c.status || "Active") === "Active" && !/prospect/i.test(String((c as { kind?: string }).kind || "")) && clientWebsite(c));
  const last = new Map(((await db.prepare("SELECT client_id, MAX(created_at) AS at FROM ai_visibility_tests WHERE owner_id = ?1 GROUP BY client_id").bind(ownerId).all<{ client_id: string; at: string }>()).results || []).map((r) => [r.client_id, r.at]));
  // A client whose automatic run just failed outright is retried after 6 hours, not every tick.
  const recentFail = new Set(((await db.prepare("SELECT client_id FROM ai_visibility_tests WHERE owner_id = ?1 AND created_at >= ?2 AND error IS NOT NULL").bind(ownerId, new Date(now.getTime() - 6 * 3_600_000).toISOString()).all<{ client_id: string }>()).results || []).map((r) => r.client_id));
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const due = clients.filter((c) => (!last.has(c.id) || String(last.get(c.id)) < weekAgo) && !recentFail.has(c.id)).sort((a, b) => String(last.get(a.id) || "").localeCompare(String(last.get(b.id) || "")));
  const client = due[0];
  if (!client) return;
  const suggestion = await suggestAiVisibility(db, provider, ownerId, client).catch(() => null);
  const prompts = (suggestion?.questions || []).slice(0, AI_VIS_LIMITS.promptsPerRun);
  if (!prompts.length) return;
  await runAiVisibilityCheck({ db, provider, ownerId, client, prompts, competitors: suggestion?.competitors || [], location: suggestion?.area || client.seoLocations?.[0] || "Ireland", webSearch: true });
}
