import { env } from "cloudflare:workers";
import { getChatGPTUser } from "../../chatgpt-auth";
import { actionLog, backlinksOverview, brightLocalCredentials, clientView, decideItem, getProfile, recordSubmission, runClientChecks, saveProfile } from "@/lib/seo-listings/server";
import { CAPABILITIES } from "@/lib/seo-listings/engine";
import { dataForSeoCredentials } from "@/lib/dataforseo-credentials";

export const dynamic = "force-dynamic";
const respond = (body: Record<string, unknown>, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Admins: full ops access. Sub-account staff: read-only results for their own client only. */
async function access(clientId: string) {
  const user = await getChatGPTUser();
  if (!user) return { error: respond({ error: "Sign in to view SEO listings." }, 401) };
  if (!env.DB) return { error: respond({ error: "The workspace database is unavailable." }, 503) };
  const row = await env.DB.prepare("SELECT owner_id, data FROM workspace_documents WHERE id = ?1").bind("f2b-agency").first<{ owner_id: string; data: string }>();
  let ws: any = {}; try { ws = JSON.parse(row?.data || "{}"); } catch { return { error: respond({ error: "The workspace could not be read." }, 503) }; }
  const client = (ws.clients || []).find((c: any) => String(c.id) === clientId);
  if (!client) return { error: respond({ error: "Choose a client in this workspace." }, 404) };
  const ownerId = String(row?.owner_id || ws.ownerId || "");
  const profile = (ws.staff || []).find((m: any) => !m?.isBot && (m?.id === user.userId || String(m?.email || "").toLowerCase() === user.email.toLowerCase()));
  const owner = ownerId === user.userId || ws.ownerId === user.userId || String(ws.settings?.adminEmail || "").toLowerCase() === user.email.toLowerCase();
  const agencyAdmin = owner || (profile && profile.staffType !== "subaccount" && !/^Sub-account /.test(String(profile.role || "")) && ["Owner", "Admin"].includes(String(profile.role || "")));
  const clientMember = Boolean(profile && Array.isArray(profile.clientAccessIds) && profile.clientAccessIds.map(String).includes(clientId));
  if (!agencyAdmin && !clientMember) return { error: respond({ error: "You don't have access to this client." }, 403) };
  return { ownerId, client, admin: Boolean(agencyAdmin), actor: user.email || user.userId };
}

/** Agency Dashboard (All accounts): backlinks per client from stored checks only. Admins only. */
async function overview() {
  const user = await getChatGPTUser();
  if (!user || !env.DB) return respond({ error: "Sign in to view this." }, 401);
  const row = await env.DB.prepare("SELECT owner_id, data FROM workspace_documents WHERE id = ?1").bind("f2b-agency").first<{ owner_id: string; data: string }>();
  let ws: any = {}; try { ws = JSON.parse(row?.data || "{}"); } catch { return respond({ error: "The workspace could not be read." }, 503); }
  const ownerId = String(row?.owner_id || ws.ownerId || "");
  const profile = (ws.staff || []).find((m: any) => !m?.isBot && (m?.id === user.userId || String(m?.email || "").toLowerCase() === user.email.toLowerCase()));
  const owner = ownerId === user.userId || String(ws.settings?.adminEmail || "").toLowerCase() === user.email.toLowerCase();
  const admin = owner || (profile && profile.staffType !== "subaccount" && !/^Sub-account /.test(String(profile.role || "")) && ["Owner", "Admin"].includes(String(profile.role || "")));
  if (!admin) return respond({ error: "Agency admins only." }, 403);
  const clients = (ws.clients || []).filter((c: any) => c && c.status !== "Inactive" && !/^agency$/i.test(String(c.name || "").trim())).map((c: any) => ({ id: String(c.id), name: String(c.name || "Client"), logo: typeof c.logo === "string" && /^(https?:|\/|data:image\/)/.test(c.logo) ? c.logo : "" }));
  return respond({ rows: await backlinksOverview(ownerId, clients), note: "Latest stored backlink figures per client (DataForSEO index estimates; not a complete backlink audit). No new checks are run from this view." });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  if (url.searchParams.get("overview") === "backlinks") return overview();
  const clientId = url.searchParams.get("clientId") || "";
  const a = await access(clientId);
  if ("error" in a) return a.error;
  const view = await clientView(a.ownerId, clientId);
  // Client-facing payload: results and status only. Internal notes, approvals' details and logs are agency-only.
  const client = {
    configured: Boolean(view.profile),
    backlinkSnapshot: view.backlinkSnapshot,
    paused: Boolean(view.profile?.paused),
    listings: view.listings.map(({ evidenceNote: _n, ...l }) => l),
    backlinks: view.backlinks,
    backlinkSummary: view.backlinkSummary,
    status: view.status,
    summary: view.summary,
    completed: view.items.filter((i) => !i.open && ["done", "verified_live"].includes(i.status) && i.kind !== "approval").map((i) => ({ title: i.title, resolvedAt: i.resolvedAt })),
    issues: view.items.filter((i) => i.open && i.kind !== "approval" && i.kind !== "provider_failure").map((i) => ({ title: i.title, status: i.status, createdAt: i.createdAt })),
    notes: { listings: "Directory listings come from BrightLocal Citation Tracker. This is a directory check, not a backlink audit.", backlinks: "Backlinks are a sample (top 100 by rank) from DataForSEO's index. They are estimates, not a complete backlink audit or Google data." },
  };
  if (!a.admin || url.searchParams.get("view") !== "ops") return respond({ view: "client", ...client });
  const [bl, dfs, log] = await Promise.all([brightLocalCredentials(a.ownerId), dataForSeoCredentials(env.DB, a.ownerId), actionLog(a.ownerId, clientId)]);
  const c = a.client;
  return respond({
    view: "ops", ...client,
    profile: view.profile,
    prefill: { name: String(c.company || c.name || ""), website: String(c.website || c.wordpressSiteUrl || ""), phone: String(c.phone || ""), address: String(c.address || ""), city: String(c.city || ""), postcode: String(c.postcode || c.eircode || ""), category: String(c.industry || c.businessType || "") },
    items: view.items, runs: view.runs, log,
    connections: { brightlocal: Boolean(bl), dataforseo: Boolean(dfs) },
    capabilities: CAPABILITIES,
  });
}

export async function POST(request: Request) {
  let body: Record<string, any>;
  try { body = await request.json() as Record<string, any>; } catch { return respond({ error: "Send a valid request." }, 400); }
  const clientId = String(body.clientId || "");
  const a = await access(clientId);
  if ("error" in a) return a.error;
  if (!a.admin) return respond({ error: "Only agency admins can change SEO listings work." }, 403);
  const action = String(body.action || "");
  if (action === "saveProfile") return respond({ ok: true, profile: await saveProfile(a.ownerId, clientId, body.profile || {}) });
  if (action === "setPaused") return respond({ ok: true, profile: await saveProfile(a.ownerId, clientId, { paused: Boolean(body.paused) }) });
  if (action === "runNow") {
    const profile = await getProfile(a.ownerId, clientId);
    if (!profile) return respond({ error: "Set this client up first." }, 400);
    if (profile.paused) return respond({ error: "This client is paused. Resume it to run checks." }, 409);
    const kind = body.kind === "listings" || body.kind === "backlinks" ? body.kind : undefined;
    return respond({ ok: true, result: await runClientChecks(profile, "manual", kind) });
  }
  if (action === "updateItem") { const r = await decideItem(a.ownerId, clientId, String(body.itemId || ""), a.actor, { status: String(body.status || ""), note: body.note, evidenceUrl: body.evidenceUrl, evidenceSource: body.evidenceSource }); return respond(r, r.ok ? 200 : 400); }
  if (action === "recordSubmission") { const r = await recordSubmission(a.ownerId, clientId, a.actor, { directory: String(body.directory || ""), submittedAt: body.submittedAt, note: body.note }); return respond(r, r.ok ? 200 : 409); }
  return respond({ error: "Unknown action." }, 400);
}
