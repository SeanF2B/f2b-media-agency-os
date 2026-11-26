import { crmScopeFrom } from "@/lib/client-accounts/client-accounts-api";
import { crmClientScope } from "@/lib/access-permissions";
import { env } from "cloudflare:workers";
import { getChatGPTUser } from "../../chatgpt-auth";
import { buildMatchIndex, emailKey, phoneKey } from "@/lib/crm-contact-io";

export const dynamic = "force-dynamic";
const reply = (error: string, status = 400) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
const stages = ["New lead", "Contacted", "Qualified", "Appointment booked", "Proposal sent", "Won", "Lost"] as const;
type StageCategory = "open" | "won" | "lost";
type WorkspaceData = { ownerId?: string; clients?: Array<{ id: string; name: string; company?: string; logo?: string; contact?: string; email?: string; phone?: string }>; staff?: Array<{ id: string; name: string; avatar?: string; email?: string; role?: string; isBot?: boolean }> };
type PipelineRow = { id: string; name: string; description: string; stage_id: string | null; stage_name: string | null; stage_position: number | null; stage_category: StageCategory | null };
type PipelineView = { id: string; name: string; description: string; clientId?: string | null; stages: Array<{ id: string; name: string; position: number; category: StageCategory }> };

async function context(request?: Request) {
  const user = await getChatGPTUser();
  if (!user) return { response: reply("Sign in before opening the CRM.", 401) };
  if (!env.DB) return { response: reply("The private workspace database is unavailable.", 503) };
  const row = await env.DB.prepare(`
    SELECT json_object(
      'ownerId', owner_id,
      'clients', json(COALESCE((SELECT json_group_array(json(value)) FROM json_each(data, '$.clients')), '[]')),
      'staff', json(COALESCE((SELECT json_group_array(json_object(
        'id', json_extract(value, '$.id'), 'name', json_extract(value, '$.name'),
        'avatar', CASE WHEN substr(COALESCE(json_extract(value, '$.avatar'), ''), 1, 11) = 'data:image/' THEN '' ELSE json_extract(value, '$.avatar') END,
        'email', json_extract(value, '$.email'), 'role', json_extract(value, '$.role'), 'isBot', json_extract(value, '$.isBot'),
        'clientAccessIds', json(json_extract(value, '$.clientAccessIds')), 'pageAccess', json(json_extract(value, '$.pageAccess'))
      )) FROM json_each(data, '$.staff')), '[]'))
    ) AS data
    FROM workspace_documents WHERE id = 'f2b-agency'
  `).first<{ data: string }>();
  if (!row?.data) return { response: reply("The agency workspace could not be found.", 503) };
  let workspace: WorkspaceData;
  try { workspace = JSON.parse(row.data); } catch { return { response: reply("The agency workspace data could not be read.", 503) }; }
  const admin = workspace.ownerId === user.userId || workspace.staff?.some((person: { email?: string; role?: string; isBot?: boolean }) => !person.isBot && person.email?.toLowerCase() === user.email.toLowerCase() && ["Owner", "Admin"].includes(person.role || ""));
  if (!admin) {
    // Sub-account staff (Manager / User) may use the CRM, locked to their own sub-account.
    const me = (workspace.staff || []).find((person: any) => !person.isBot && String(person.email || "").toLowerCase() === user.email.toLowerCase());
    const allowed = crmClientScope(me as any, "CRM").filter((id: string) => (workspace.clients || []).some((item) => String(item.id) === id));
    if (!allowed.length) return { response: reply("Only an agency owner or admin can manage CRM records.", 403) };
    const requested = request ? (crmScopeFrom(request) as { clientId: string | null } | null)?.clientId || "" : "";
    const scopeClientId = allowed.includes(requested) ? requested : allowed[0];
    const visibleStaff = (workspace.staff || []).filter((person: any) => person.isBot || (Array.isArray(person.clientAccessIds) && person.clientAccessIds.includes(scopeClientId)));
    return { db: env.DB, ownerId: String(workspace.ownerId || ""), workspace: { ...workspace, clients: (workspace.clients || []).filter((item) => String(item.id) === scopeClientId), staff: visibleStaff } as WorkspaceData, user, scopeClientId };
  }
  return { db: env.DB, ownerId: String(workspace.ownerId || ""), workspace, user, scopeClientId: "" };
}

function withClientScope(request: Request, clientId: string) {
  const url = new URL(request.url); url.searchParams.set("clientId", clientId);
  return new Request(url.toString(), request);
}
/** For sub-account staff: every record an action touches must belong to their sub-account. Returns an error response or null. */
async function scopedGuard(db: D1Database, ownerId: string, clientId: string, action: string, body: Record<string, unknown>): Promise<Response | null> {
  const no = () => reply("That record is not in your sub-account.", 403);
  const str = (v: unknown) => clean(v, 80);
  const list = (v: unknown) => Array.isArray(v) ? [...new Set(v.map(str).filter(Boolean))].slice(0, 500) : [];
  const contactOk = async (id: string, allowNew = false) => { const row = await db.prepare("SELECT client_id FROM crm_contacts WHERE owner_id=?1 AND id=?2").bind(ownerId, id).first<{ client_id: string | null }>(); return row ? row.client_id === clientId : allowNew; };
  const pipelineOk = async (id: string) => { const row = await db.prepare("SELECT client_id FROM crm_pipelines WHERE owner_id=?1 AND id=?2").bind(ownerId, id).first<{ client_id: string | null }>(); return Boolean(row && row.client_id === clientId); };
  const oppOk = async (id: string) => { const row = await db.prepare("SELECT p.client_id FROM crm_opportunities o JOIN crm_pipelines p ON p.id=o.pipeline_id AND p.owner_id=o.owner_id WHERE o.owner_id=?1 AND o.id=?2").bind(ownerId, id).first<{ client_id: string | null }>(); return Boolean(row && row.client_id === clientId); };
  const all = async (ids: string[], check: (id: string) => Promise<boolean>) => { for (const id of ids) if (!await check(id)) return false; return true; };
  if (body.clientId !== undefined && body.clientId !== null && body.clientId !== "" && body.clientId !== clientId) return no();
  switch (action) {
    case "saveContact": return str(body.id) && !await contactOk(str(body.id), true) ? no() : null;
    case "deleteContacts": case "tagContacts": case "flagContacts": return await all(list(body.ids), (id) => contactOk(id)) ? null : no();
    case "importContacts": return null; // scope is forced to their sub-account below
    case "mergeContacts": return await all([str(body.primaryId), ...list(body.ids)].filter(Boolean), (id) => contactOk(id)) ? null : no();
    case "setFlag": return (body.kind === "contact" ? await contactOk(str(body.refId)) : await oppOk(str(body.refId))) ? null : no();
    case "saveSmartList": case "deleteSmartList": {
      if (!str(body.id)) return null;
      const row = await db.prepare("SELECT client_id FROM crm_smart_lists WHERE owner_id=?1 AND id=?2").bind(ownerId, str(body.id)).first<{ client_id: string | null }>().catch(() => null);
      return !row || row.client_id === clientId ? null : no();
    }
    case "createPipeline": return null; // created inside their sub-account (scope is forced)
    case "createStage": case "updateStage": case "swapStages": case "reorderStages": case "deleteStage": case "archivePipeline": return await pipelineOk(str(body.pipelineId)) ? null : no();
    case "createOpportunity": return await pipelineOk(str(body.pipelineId)) && (!str(body.contactId) || await contactOk(str(body.contactId))) ? null : no();
    case "moveOpportunity": case "updateOpportunity": case "deleteOpportunity": case "updateOpportunityValue": case "updateOpportunityMeta":
      if (!await oppOk(str(body.id))) return no();
      if (str(body.pipelineId) && !await pipelineOk(str(body.pipelineId))) return no();
      if (str(body.contactId) && !await contactOk(str(body.contactId))) return no();
      return null;
    case "reorderOpportunities": return await all(list(body.ids), oppOk) ? null : no();
    case "addActivity": return (!str(body.contactId) || await contactOk(str(body.contactId))) && (!str(body.opportunityId) || await oppOk(str(body.opportunityId))) ? null : no();
    case "updateActivity": case "deleteActivity": {
      const row = await db.prepare("SELECT opportunity_id, contact_id FROM crm_activities WHERE owner_id=?1 AND id=?2").bind(ownerId, str(body.id)).first<{ opportunity_id: string | null; contact_id: string | null }>();
      if (!row) return no();
      return (row.opportunity_id && await oppOk(row.opportunity_id)) || (row.contact_id && await contactOk(row.contact_id)) ? null : no();
    }
    default: return reply("Only an agency admin can do that.", 403);
  }
}

function clean(value: unknown, max = 500) { return typeof value === "string" ? value.trim().slice(0, max) : ""; }
function stageCategory(name: string): StageCategory { return /^won$/i.test(name) ? "won" : /^lost$/i.test(name) ? "lost" : "open"; }
// One-time setup is remembered per worker instance so normal CRM loads skip these extra database round trips.
let orderTableReady: Promise<unknown> | null = null;
const pipelineReady = new Set<string>();
function ensureOrderTable(db: D1Database) {
  orderTableReady ||= db.prepare("CREATE TABLE IF NOT EXISTS crm_opportunity_order (owner_id TEXT NOT NULL, opportunity_id TEXT NOT NULL, sort_order REAL NOT NULL, PRIMARY KEY (owner_id, opportunity_id))").run().catch((error: unknown) => { orderTableReady = null; throw error; });
  return orderTableReady;
}

// Spam / do-not-disturb flags live in their own small table so no migration is needed.
const flagTableSql = "CREATE TABLE IF NOT EXISTS crm_flags (owner_id TEXT NOT NULL, kind TEXT NOT NULL, ref_id TEXT NOT NULL, flag TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (owner_id, kind, ref_id, flag))";
async function readFlags(db: D1Database, ownerId: string) {
  try { return ((await db.prepare("SELECT kind, ref_id, flag FROM crm_flags WHERE owner_id = ?1").bind(ownerId).all<{ kind: string; ref_id: string; flag: string }>()).results || []); }
  catch { return []; } // table not created yet — nothing flagged
}

const tagTableSql = "CREATE TABLE IF NOT EXISTS crm_contact_tags (owner_id TEXT NOT NULL, contact_id TEXT NOT NULL, tag TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (owner_id, contact_id, tag))";
const smartListTableSql = "CREATE TABLE IF NOT EXISTS crm_smart_lists (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, client_id TEXT, name TEXT NOT NULL, filters TEXT NOT NULL, created_at TEXT NOT NULL)";
async function readTags(db: D1Database, ownerId: string) {
  try { return ((await db.prepare("SELECT contact_id, tag FROM crm_contact_tags WHERE owner_id = ?1").bind(ownerId).all<{ contact_id: string; tag: string }>()).results || []); }
  catch { return []; }
}
async function readSmartLists(db: D1Database, ownerId: string, clientId: string | null) {
  try { return ((await db.prepare("SELECT id, name, filters FROM crm_smart_lists WHERE owner_id = ?1 AND COALESCE(client_id,'') = ?2 ORDER BY created_at").bind(ownerId, clientId || "").all<{ id: string; name: string; filters: string }>()).results || []).map((row) => { let filters: unknown = {}; try { filters = JSON.parse(row.filters); } catch { /* keep empty */ } return { id: row.id, name: row.name, filters }; }); }
  catch { return []; }
}
const cleanTag = (value: unknown) => clean(value, 40).replace(/\s+/g, " "); // case kept as typed; matching is case-insensitive

async function ensurePipeline(db: D1Database, ownerId: string) {
  if (pipelineReady.has(ownerId)) return;
  const existing = await db.prepare("SELECT id FROM crm_pipelines WHERE owner_id = ?1 AND archived = 0 ORDER BY created_at LIMIT 1").bind(ownerId).first<{ id: string }>();
  if (existing) { pipelineReady.add(ownerId); return; }
  const now = new Date().toISOString(), id = crypto.randomUUID();
  const inserts = [db.prepare("INSERT INTO crm_pipelines (id, owner_id, name, description, created_at, updated_at) VALUES (?1, ?2, 'Sales pipeline', 'Default agency sales pipeline', ?3, ?3)").bind(id, ownerId, now)];
  stages.forEach((name, position) => inserts.push(db.prepare("INSERT INTO crm_pipeline_stages (id, owner_id, pipeline_id, name, position, category, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)").bind(crypto.randomUUID(), ownerId, id, name, position, stageCategory(name), now)));
  await db.batch(inserts);
  pipelineReady.add(ownerId);
}

export async function GET(request: Request) {
  const access = await context(request); if (access.response) return access.response;
  if (access.scopeClientId) request = withClientScope(request, access.scopeClientId);
  const { db, ownerId, workspace } = access;
  try {
    await Promise.all([ensurePipeline(db, ownerId), ensureOrderTable(db)]);
    const url = new URL(request.url);
    if (url.searchParams.get("summary") === "1") {
      // Strict: a sub-account only sees its own pipelines; the agency only sees agency pipelines.
      const rawScope = clean(url.searchParams.get("clientId"), 80);
      const scopeClient = rawScope === "agency" ? "" : rawScope;
      // Agency dashboard can ask for every client's pipelines at once (all=1); sub-accounts stay strict.
      const allClients = !scopeClient && url.searchParams.get("all") === "1" && !access.scopeClientId ? "1" : "";
      const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get("from") || "") ? String(url.searchParams.get("from")) : "";
      const toDate = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get("to") || "") ? `${url.searchParams.get("to")}T23:59:59.999Z` : "";
      const rows = await db.prepare("SELECT s.category, o.currency, COUNT(*) AS total, SUM(o.value) AS value FROM crm_opportunities o JOIN crm_pipeline_stages s ON s.id=o.stage_id AND s.owner_id=o.owner_id JOIN crm_pipelines p ON p.id=o.pipeline_id AND p.owner_id=o.owner_id WHERE o.owner_id=?1 AND p.archived=0 AND s.category IN ('open','won') AND (?5='1' OR COALESCE(p.client_id,'')=?2) AND (?3='' OR o.created_at>=?3) AND (?4='' OR o.created_at<=?4) GROUP BY s.category, o.currency").bind(ownerId, scopeClient, fromDate, toDate, allClients).all<{ category: string; currency: string; total: number; value: number }>();
      const groups = (rows.results || []).map((row) => ({ category: row.category, currency: clean(row.currency, 3) || "EUR", count: Number(row.total) || 0, value: Number(row.value) || 0 }));
      const stageRows = await db.prepare(`SELECT s.name, s.category, s.position, o.currency, COUNT(o.id) AS total, COALESCE(SUM(o.value),0) AS value FROM crm_pipeline_stages s JOIN crm_pipelines p ON p.id=s.pipeline_id AND p.owner_id=s.owner_id LEFT JOIN crm_opportunities o ON o.stage_id=s.id AND o.owner_id=s.owner_id AND (?3='' OR o.created_at>=?3) AND (?4='' OR o.created_at<=?4) WHERE s.owner_id=?1 AND p.archived=0 AND (?5='1' OR COALESCE(p.client_id,'')=?2) GROUP BY ${allClients ? "s.category, s.name" : "s.id"}, o.currency ORDER BY ${allClients ? "MIN(s.position)" : "p.created_at, s.position"}`).bind(ownerId, scopeClient, fromDate, toDate, allClients).all<{ name: string; category: string; position: number; currency: string | null; total: number; value: number }>();
      // One entry per stage name: the same stage in several pipelines (or "Proposal Sent" vs "Proposal sent",
      // or empty stages with no currency) is merged, so the strip shows the real counts in pipeline order.
      const stageMap = new Map<string, { name: string; category: string; currency: string; count: number; value: number }>();
      for (const row of stageRows.results || []) {
        const name = String(row.name || "").trim(); if (!name) continue;
        const key = `${String(row.category)}|${name.toLowerCase().replace(/\s+/g, " ")}`;
        const item = stageMap.get(key) || { name, category: String(row.category), currency: "", count: 0, value: 0 };
        item.count += Number(row.total) || 0; item.value += Number(row.value) || 0;
        if (!item.currency && row.currency) item.currency = clean(row.currency, 3);
        stageMap.set(key, item);
      }
      const stages = [...stageMap.values()].map((item) => ({ ...item, currency: item.currency || "EUR" }));
      // Where leads come from: opportunity count and value per source, split into open / won / lost.
      const sourceRows = await db.prepare("SELECT COALESCE(NULLIF(TRIM(o.source),''),'Unknown') AS source, s.category, COUNT(*) AS total, COALESCE(SUM(o.value),0) AS value FROM crm_opportunities o JOIN crm_pipeline_stages s ON s.id=o.stage_id AND s.owner_id=o.owner_id JOIN crm_pipelines p ON p.id=o.pipeline_id AND p.owner_id=o.owner_id WHERE o.owner_id=?1 AND p.archived=0 AND (?5='1' OR COALESCE(p.client_id,'')=?2) AND (?3='' OR o.created_at>=?3) AND (?4='' OR o.created_at<=?4) GROUP BY 1, s.category").bind(ownerId, scopeClient, fromDate, toDate, allClients).all<{ source: string; category: string; total: number; value: number }>();
      const sourceMap = new Map<string, { source: string; count: number; value: number; won: number; wonValue: number; open: number }>();
      for (const row of sourceRows.results || []) {
        const key = clean(row.source, 80) || "Unknown";
        const item = sourceMap.get(key) || { source: key, count: 0, value: 0, won: 0, wonValue: 0, open: 0 };
        const n = Number(row.total) || 0, v = Number(row.value) || 0;
        item.count += n; item.value += v;
        if (row.category === "won") { item.won += n; item.wonValue += v; }
        if (row.category === "open") item.open += n;
        sourceMap.set(key, item);
      }
      // Website sources: which page the enquiry came from (URL in the form notes, e.g. "Came from: ... (https://site/page/)").
      const pageRows = await db.prepare("SELECT COALESCE(NULLIF(TRIM(o.source),''),'Unknown') AS source, o.notes FROM crm_opportunities o JOIN crm_pipelines p ON p.id=o.pipeline_id AND p.owner_id=o.owner_id WHERE o.owner_id=?1 AND p.archived=0 AND (?3='1' OR COALESCE(p.client_id,'')=?2) AND o.notes LIKE '%http%' ORDER BY o.created_at DESC LIMIT 400").bind(ownerId, scopeClient, allClients).all<{ source: string; notes: string }>().catch(() => ({ results: [] as Array<{ source: string; notes: string }> }));
      const pagesBySource = new Map<string, Map<string, number>>();
      for (const row of pageRows.results || []) {
        const url = /came from[^\n]*?(https?:\/\/[^\s)]+)/i.exec(row.notes || "")?.[1] || /(https?:\/\/[^\s)]+)/.exec(row.notes || "")?.[1];
        if (!url) continue;
        let path = ""; try { const u = new URL(url); path = `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/$/, "") || "/"}`; } catch { continue; }
        const key = clean(row.source, 80) || "Unknown"; const m = pagesBySource.get(key) || new Map<string, number>(); m.set(path, (m.get(path) || 0) + 1); pagesBySource.set(key, m);
      }
      for (const item of sourceMap.values()) { const m = pagesBySource.get(item.source); if (m) (item as typeof item & { pages?: Array<{ path: string; count: number }> }).pages = [...m].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([path, count]) => ({ path, count })); }
      const ranked = [...sourceMap.values()].sort((a, b) => b.count - a.count || b.value - a.value).slice(0, 10);
      // ChatGPT and Bing always get a row (24 Nov), even before their first lead, so the table shows they're tracked.
      for (const name of ["ChatGPT", "Bing"]) if (!ranked.some((row) => row.source.toLowerCase() === name.toLowerCase())) ranked.push(sourceMap.get(name) || { source: name, count: 0, value: 0, won: 0, wonValue: 0, open: 0 });
      const sources = ranked;
      // Latest enquiries for the dashboard table.
      const recentRows = await db.prepare("SELECT o.id, o.title, o.value, o.currency, o.source, o.created_at, o.client_id, o.project_type, s.name AS stage, s.category, TRIM(COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'')) AS contact FROM crm_opportunities o JOIN crm_pipeline_stages s ON s.id=o.stage_id AND s.owner_id=o.owner_id JOIN crm_pipelines p ON p.id=o.pipeline_id AND p.owner_id=o.owner_id LEFT JOIN crm_contacts c ON c.id=o.contact_id AND c.owner_id=o.owner_id WHERE o.owner_id=?1 AND p.archived=0 AND (?3='1' OR COALESCE(p.client_id,'')=?2) ORDER BY o.created_at DESC LIMIT 6").bind(ownerId, scopeClient, allClients).all<Record<string, unknown>>().catch(() => ({ results: [] as Record<string, unknown>[] }));
      const recent = (recentRows.results || []).map((r) => ({ id: String(r.id), title: String(r.title || ""), contact: String(r.contact || ""), value: Number(r.value) || 0, currency: clean(r.currency, 3) || "EUR", source: String(r.source || ""), createdAt: String(r.created_at || ""), clientId: String(r.client_id || ""), project: String(r.project_type || ""), stage: String(r.stage || ""), category: String(r.category || "") }));
      return Response.json({ open: groups.filter((row) => row.category === "open"), won: groups.filter((row) => row.category === "won"), stages, sources, recent }, { headers: { "Cache-Control": "no-store" } });
    }
    // Light contact lookup for name boxes (e.g. New invoice): up to 8 matches in the current account, index-backed.
    if (url.searchParams.has("suggest")) {
      const q = clean(url.searchParams.get("suggest"), 80).toLowerCase().replace(/[%_]/g, "");
      if (q.length < 2) return Response.json({ contacts: [] });
      const sc = crmScopeFrom(request) as { clientId: string | null } | null;
      // Sub-account: its own contacts (never the agency's record of that client). Agency: its own contacts + its clients.
      const where = !sc ? "" : sc.clientId ? " AND client_id = ?3 AND COALESCE(source,'') <> 'client'" : " AND (client_id IS NULL OR source = 'client')";
      const like = `%${q}%`;
      const rows = await db.prepare(`SELECT id, first_name, last_name, email, phone, company FROM crm_contacts WHERE owner_id = ?1${where} AND (LOWER(TRIM(COALESCE(first_name,'') || ' ' || COALESCE(last_name,''))) LIKE ?2 OR LOWER(COALESCE(email,'')) LIKE ?2 OR LOWER(COALESCE(company,'')) LIKE ?2) ORDER BY (email IS NULL OR email = ''), updated_at DESC LIMIT 8`)
        .bind(...(sc?.clientId ? [ownerId, like, sc.clientId] : [ownerId, like])).all<Record<string, unknown>>();
      const contacts = (rows.results || []).map((r) => ({ id: String(r.id), name: `${String(r.first_name || "")} ${String(r.last_name || "")}`.trim(), email: String(r.email || ""), phone: String(r.phone || ""), company: String(r.company || "") }));
      return Response.json({ contacts }, { headers: { "Cache-Control": "no-store" } });
    }
    const search = clean(url.searchParams.get("search"), 120).toLowerCase();
    // Server-side client scope (f2b_client cookie or ?clientId=). No scope = everything (legacy behaviour).
    // Sub-account contact list cap 5000 (26 Nov): Lea MUA has ~2.5k contacts imported from GoHighLevel.
    const scope = crmScopeFrom(request) as { clientId: string | null } | null;
    const pipeWhere = !scope ? "" : scope.clientId ? " AND p.client_id = ?2" : " AND p.client_id IS NULL";
    const scopeArgs: string[] = scope?.clientId ? [ownerId, scope.clientId] : [ownerId];
    const contactSql = !scope
      ? "SELECT * FROM crm_contacts WHERE owner_id = ?1 ORDER BY updated_at DESC LIMIT 1000"
      : scope.clientId
        ? "SELECT * FROM crm_contacts WHERE owner_id = ?1 AND ((client_id = ?2 AND source <> 'client' AND id NOT IN (SELECT o.contact_id FROM crm_opportunities o JOIN crm_pipelines p ON p.id = o.pipeline_id WHERE o.owner_id = ?1 AND o.contact_id IS NOT NULL AND p.client_id IS NULL)) OR id IN (SELECT o.contact_id FROM crm_opportunities o JOIN crm_pipelines p ON p.id = o.pipeline_id WHERE o.owner_id = ?1 AND p.client_id = ?2)) ORDER BY updated_at DESC LIMIT 5000"
        : "SELECT * FROM crm_contacts WHERE owner_id = ?1 AND (client_id IS NULL OR id IN (SELECT o.contact_id FROM crm_opportunities o JOIN crm_pipelines p ON p.id = o.pipeline_id WHERE o.owner_id = ?1 AND p.client_id IS NULL)) ORDER BY updated_at DESC LIMIT 1000";
    const [contacts, pipelineRows, opportunityRows, activityRows, flags, tags, smartLists] = await Promise.all([
      db.prepare(contactSql).bind(...scopeArgs).all<Record<string, unknown>>(),
      db.prepare(`SELECT p.*, s.id AS stage_id, s.name AS stage_name, s.position AS stage_position, s.category AS stage_category FROM crm_pipelines p LEFT JOIN crm_pipeline_stages s ON s.owner_id = p.owner_id AND s.pipeline_id = p.id WHERE p.owner_id = ?1 AND p.archived = 0${pipeWhere} ORDER BY p.created_at, s.position`).bind(...scopeArgs).all<PipelineRow & { client_id?: string | null }>(),
      db.prepare(`SELECT o.*, oo.sort_order, c.first_name, c.last_name, c.email, c.phone, c.company, s.name AS stage_name FROM crm_opportunities o LEFT JOIN crm_contacts c ON c.id = o.contact_id AND c.owner_id = o.owner_id LEFT JOIN crm_pipeline_stages s ON s.id = o.stage_id AND s.owner_id = o.owner_id LEFT JOIN crm_opportunity_order oo ON oo.owner_id = o.owner_id AND oo.opportunity_id = o.id WHERE o.owner_id = ?1 AND o.pipeline_id IN (SELECT p.id FROM crm_pipelines p WHERE p.owner_id = ?1${pipeWhere}) ORDER BY o.updated_at DESC LIMIT 2000`).bind(...scopeArgs).all<Record<string, unknown>>(),
      db.prepare("SELECT * FROM crm_activities WHERE owner_id = ?1 ORDER BY created_at DESC LIMIT 1000").bind(ownerId).all<Record<string, unknown>>(),
      readFlags(db, ownerId), readTags(db, ownerId), readSmartLists(db, ownerId, scope?.clientId || null),
    ]);
    const pipelines = new Map<string, PipelineView>();
    for (const r of pipelineRows.results || []) {
      if (!pipelines.has(r.id)) pipelines.set(r.id, { id: r.id, name: r.name, description: r.description, clientId: (r as { client_id?: string | null }).client_id ?? null, stages: [] } as PipelineView);
      if (r.stage_id && r.stage_name && r.stage_position !== null && r.stage_category) pipelines.get(r.id)?.stages.push({ id: r.stage_id, name: r.stage_name, position: r.stage_position, category: r.stage_category });
    }
    const visibleOpps = new Set((opportunityRows.results || []).map((row) => String(row.id))), visibleContacts = new Set((contacts.results || []).map((row) => String(row.id)));
    const matches = (item: Record<string, unknown>) => !search || [item.title, item.first_name, item.last_name, item.email, item.company].some((value) => String(value || "").toLowerCase().includes(search));
    return Response.json({ flags: flags.filter((row) => row.kind === "contact" ? visibleContacts.has(String(row.ref_id)) : visibleOpps.has(String(row.ref_id))), tags: tags.filter((row) => visibleContacts.has(String(row.contact_id))), smartLists, contacts: contacts.results || [], pipelines: [...pipelines.values()], opportunities: (opportunityRows.results || []).map((row) => ({ ...row, sort_order: row.sort_order ?? null })).filter(matches), activities: (activityRows.results || []).filter((a) => !scope || visibleOpps.has(String(a.opportunity_id)) || visibleContacts.has(String(a.contact_id))).map((a) => { const by = String(a.created_by || "").toLowerCase(); const person = by ? (workspace.staff || []).find((item: { email?: string; isBot?: boolean }) => !item.isBot && String(item.email || "").toLowerCase() === by) : undefined; return { ...a, created_by_name: person ? String((person as { name?: string }).name || "") : by ? (by === String(access.user?.email || "").toLowerCase() && access.user?.displayName ? String(access.user.displayName) : by.split("@")[0]) : "API" }; }), clients: (workspace.clients || []).filter((item) => !scope?.clientId || String(item.id) === scope.clientId).map((item) => ({ id: String(item.id), name: String(item.name), currency: String((item as { currency?: string }).currency || ""), taxCountry: String((item as { tax?: { country?: string } }).tax?.country || ""), website: String((item as { website?: string; wordpressSiteUrl?: string }).website || (item as { wordpressSiteUrl?: string }).wordpressSiteUrl || ""), seoLocations: ((item as { seoLocations?: string[] }).seoLocations || []).slice(0, 8), company: String(item.company || ""), logo: String(item.logo || ""), contact: String(item.contact || ""), email: String(item.email || ""), phone: String(item.phone || "") })), staff: (workspace.staff || []).filter((item) => !item.isBot).map((item) => ({ id: String(item.id), name: String(item.name), avatar: String(item.avatar || "") })) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return reply(error instanceof Error ? error.message : "Could not load CRM records.", 500); }
}

export async function POST(request: Request) {
  const access = await context(request); if (access.response) return access.response;
  if (access.scopeClientId) request = withClientScope(request, access.scopeClientId);
  const { db, ownerId, user } = access;
  let body: Record<string, unknown>; try { body = await request.json() as Record<string, unknown>; } catch { return reply("Send valid CRM details."); }
  const action = clean(body.action, 40), now = new Date().toISOString();
  if (access.scopeClientId) {
    const denied = await scopedGuard(db, ownerId, access.scopeClientId, action, body);
    if (denied) return denied;
    if (["saveContact", "createOpportunity", "importContacts"].includes(action)) body.clientId = access.scopeClientId;
  }
  try {
    if (action === "syncClients") {
      await db.prepare("CREATE TABLE IF NOT EXISTS crm_client_sync_done (owner_id TEXT NOT NULL, client_id TEXT NOT NULL, PRIMARY KEY (owner_id, client_id))").run();
      await ensurePipeline(db, ownerId);
      const pipeline = await db.prepare("SELECT id FROM crm_pipelines WHERE owner_id=?1 AND archived=0 ORDER BY created_at LIMIT 1").bind(ownerId).first<{ id: string }>();
      if (!pipeline) return Response.json({ ok: true, created: 0 });
      const stageRows = await db.prepare("SELECT id, category FROM crm_pipeline_stages WHERE owner_id=?1 AND pipeline_id=?2 AND category IN ('won','lost')").bind(ownerId, pipeline.id).all<{ id: string; category: string }>();
      const wonStage = (stageRows.results || []).find((row) => row.category === "won")?.id, lostStage = (stageRows.results || []).find((row) => row.category === "lost")?.id;
      const doneRows = await db.prepare("SELECT client_id FROM crm_client_sync_done WHERE owner_id=?1").bind(ownerId).all<{ client_id: string }>();
      const done = new Set((doneRows.results || []).map((row) => row.client_id));
      let created = 0;
      for (const client of (access.workspace.clients || []) as Array<Record<string, unknown>>) {
        const clientId = String(client.id || ""); if (!clientId || done.has(clientId)) continue;
        const status = String(client.status || "Active");
        if (/^prospect$/i.test(status)) continue; // prospects sync into the pipeline once they sign (become Active)
        const stageId = /lost|churn|cancel|inactive|ended|former|archiv/i.test(status) ? lostStage : wonStage;
        const name = clean(client.name, 200) || clean(client.company, 200) || "Client";
        const email = clean(client.email, 254).toLowerCase(), phone = clean(client.phone, 40), company = clean(client.company, 200) || name;
        const person = clean(client.contact, 200) || name; const parts = person.split(/\s+/);
        let contact = await db.prepare("SELECT id FROM crm_contacts WHERE owner_id=?1 AND (client_id=?2 OR (?3<>'' AND email=?3)) LIMIT 1").bind(ownerId, clientId, email).first<{ id: string }>();
        if (!contact) {
          const id = crypto.randomUUID();
          await db.prepare("INSERT INTO crm_contacts (id, owner_id, client_id, first_name, last_name, email, phone, company, source, notes, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,'client','',?9,?9)").bind(id, ownerId, clientId, parts[0] || "", parts.slice(1).join(" "), email, phone, company, now).run();
          contact = { id };
        }
        const existing = await db.prepare("SELECT id FROM crm_opportunities WHERE owner_id=?1 AND client_id=?2 LIMIT 1").bind(ownerId, clientId).first();
        if (!existing && stageId) {
          const fee = Array.isArray(client.services) ? (client.services as Array<{ fee?: number }>).reduce((sum, service) => sum + (Number(service.fee) || 0), 0) : 0;
          await db.prepare("INSERT INTO crm_opportunities (id, owner_id, pipeline_id, stage_id, contact_id, client_id, title, value, currency, source, notes, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,'EUR','client','',?9,?9)").bind(crypto.randomUUID(), ownerId, pipeline.id, stageId, contact.id, clientId, name, Math.max(0, fee), now).run();
          created += 1;
        }
        await db.prepare("INSERT OR IGNORE INTO crm_client_sync_done (owner_id, client_id) VALUES (?1,?2)").bind(ownerId, clientId).run();
      }
      return Response.json({ ok: true, created });
    }
    if (action === "saveContact") {
      const id = clean(body.id, 80) || crypto.randomUUID(), email = clean(body.email, 254).toLowerCase();
      const firstName = clean(body.firstName, 100), lastName = clean(body.lastName, 100);
      if (!firstName && !lastName && !email && !clean(body.phone, 40)) return reply("Add at least a name, email, or phone number.");
      // Inside a client sub-account, new contacts belong to that client so they show in its list.
      const clientId = clean(body.clientId, 100) || (crmScopeFrom(request) as { clientId: string | null } | null)?.clientId || null;
      if (clientId && !(access.workspace.clients || []).some((item) => String(item.id) === clientId)) return reply("Choose a client in this workspace.");
      const sql = "INSERT INTO crm_contacts (id, owner_id, client_id, first_name, last_name, email, phone, company, source, notes, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11) ON CONFLICT(id) DO UPDATE SET client_id=excluded.client_id, first_name=excluded.first_name, last_name=excluded.last_name, email=excluded.email, phone=excluded.phone, company=excluded.company, notes=excluded.notes, updated_at=excluded.updated_at WHERE crm_contacts.owner_id=excluded.owner_id";
      await db.prepare(sql).bind(id, ownerId, clientId, firstName, lastName, email, clean(body.phone, 40), clean(body.company, 200), clean(body.source, 100) || "manual", clean(body.notes, 4000), now).run();
      if (Array.isArray(body.tags)) {
        const tags = [...new Set(body.tags.map(cleanTag).filter(Boolean))].slice(0, 30);
        await db.prepare(tagTableSql).run();
        await db.batch([db.prepare("DELETE FROM crm_contact_tags WHERE owner_id=?1 AND contact_id=?2").bind(ownerId, id), ...tags.map((tag) => db.prepare("INSERT OR IGNORE INTO crm_contact_tags (owner_id, contact_id, tag, created_at) VALUES (?1,?2,?3,?4)").bind(ownerId, id, tag, now))]);
      }
      return Response.json({ ok: true, id });
    }
    if (action === "importContacts") {
      // CSV import (24 Nov). Duplicates are matched by email or phone inside the target account only (never across sub-accounts).
      // mode: "merge" = fill blank fields + add tags/notes on the existing contact · "skip" = leave existing alone · "create" = always add.
      const mode = ["merge", "skip", "create"].includes(String(body.mode)) ? String(body.mode) : "merge";
      const clientId = clean(body.clientId, 100) || null;
      if (clientId && !(access.workspace.clients || []).some((item) => String(item.id) === clientId)) return reply("Choose a client in this workspace.");
      const rows = (Array.isArray(body.rows) ? body.rows : []).slice(0, 500) as Array<Record<string, unknown>>;
      if (!rows.length) return reply("There are no contacts to import.");
      const extraTag = cleanTag(body.tag);
      // One indexed read of this account's contacts (owner_id, client_id) for duplicate matching.
      const existing = ((await db.prepare("SELECT id, email, phone, first_name, last_name, company, notes FROM crm_contacts WHERE owner_id=?1 AND COALESCE(client_id,'')=?2").bind(ownerId, clientId || "").all<{ id: string; email: string; phone: string; first_name: string; last_name: string; company: string; notes: string }>()).results || []);
      const index = buildMatchIndex(existing);
      const seenEmail = new Map<string, string>(), seenPhone = new Map<string, string>();
      const statements: D1PreparedStatement[] = []; let created = 0, merged = 0, skipped = 0, invalid = 0;
      await db.prepare(tagTableSql).run();
      for (const raw of rows) {
        const row = { firstName: clean(raw.firstName, 100), lastName: clean(raw.lastName, 100), email: emailKey(raw.email), phone: clean(raw.phone, 40), company: clean(raw.company, 200), source: clean(raw.source, 100), notes: clean(raw.notes, 4000) };
        if (!row.firstName && !row.lastName && !row.email && !row.phone) { invalid++; continue; }
        const tags = [...new Set([...(Array.isArray(raw.tags) ? raw.tags : []).map(cleanTag), extraTag].filter(Boolean))].slice(0, 30);
        const e = row.email, p = phoneKey(row.phone);
        // Same person twice in the file → treat the second as a duplicate of the first.
        const inFile = (e && seenEmail.get(e)) || (p && seenPhone.get(p)) || "";
        const match = mode === "create" ? undefined : (inFile ? { id: inFile } : index.find(row));
        let id: string;
        if (match && mode === "skip") { skipped++; continue; }
        if (match) {
          id = match.id; merged++;
          statements.push(db.prepare(`UPDATE crm_contacts SET first_name=CASE WHEN first_name='' THEN ?3 ELSE first_name END, last_name=CASE WHEN last_name='' THEN ?4 ELSE last_name END, email=CASE WHEN email='' THEN ?5 ELSE email END, phone=CASE WHEN phone='' THEN ?6 ELSE phone END, company=CASE WHEN company='' THEN ?7 ELSE company END, notes=CASE WHEN ?8='' OR instr(notes, ?8)>0 THEN notes WHEN notes='' THEN ?8 ELSE notes || char(10) || char(10) || ?8 END, updated_at=?9 WHERE owner_id=?1 AND id=?2`).bind(ownerId, id, row.firstName, row.lastName, row.email, row.phone, row.company, row.notes, now));
        } else {
          id = crypto.randomUUID(); created++;
          statements.push(db.prepare("INSERT INTO crm_contacts (id, owner_id, client_id, first_name, last_name, email, phone, company, source, notes, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?11)").bind(id, ownerId, clientId, row.firstName, row.lastName, row.email, row.phone, row.company, row.source || "import", row.notes, now));
        }
        if (e && !seenEmail.has(e)) seenEmail.set(e, id);
        if (p && !seenPhone.has(p)) seenPhone.set(p, id);
        for (const tag of tags) statements.push(db.prepare("INSERT INTO crm_contact_tags (owner_id, contact_id, tag, created_at) SELECT ?1,?2,?3,?4 WHERE NOT EXISTS (SELECT 1 FROM crm_contact_tags WHERE owner_id=?1 AND contact_id=?2 AND lower(tag)=lower(?3))").bind(ownerId, id, tag, now));
      }
      for (let i = 0; i < statements.length; i += 50) await db.batch(statements.slice(i, i + 50));
      return Response.json({ ok: true, created, merged, skipped, invalid });
    }
    if (action === "mergeContacts") {
      // Merge duplicates (24 Nov): everything linked to the duplicates (pipeline cards, notes, tags, flags, bookings,
      // automations, outreach, forms, calls, proposals) moves onto the kept contact, then the duplicates are deleted.
      const primaryId = clean(body.primaryId, 80);
      const otherIds = Array.isArray(body.ids) ? [...new Set(body.ids.map((x: unknown) => clean(x, 80)).filter((x) => x && x !== primaryId))].slice(0, 20) : [];
      if (!primaryId || !otherIds.length) return reply("Choose the contact to keep and at least one duplicate.");
      const ids = [primaryId, ...otherIds];
      type Row = { id: string; client_id: string | null; first_name: string; last_name: string; email: string; phone: string; company: string; source: string; notes: string; created_at: string; updated_at: string };
      const found = ((await db.prepare(`SELECT id, client_id, first_name, last_name, email, phone, company, source, notes, created_at, updated_at FROM crm_contacts WHERE owner_id=?1 AND id IN (${ids.map((_, n) => `?${n + 2}`).join(",")})`).bind(ownerId, ...ids).all<Row>()).results || []);
      const primary = found.find((row) => row.id === primaryId);
      const others = found.filter((row) => row.id !== primaryId).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
      if (!primary || !others.length) return reply("Those contacts are no longer available.", 404);
      // Never merge across accounts — each sub-account's contacts stay private to it.
      if (others.some((row) => (row.client_id || "") !== (primary.client_id || ""))) return reply("Only contacts in the same account can be merged.");
      const group = [primary, ...others];
      const picks = body.fields && typeof body.fields === "object" ? body.fields as Record<string, unknown> : {};
      const pick = (key: "first_name" | "last_name" | "email" | "phone" | "company" | "source") => {
        const chosen = typeof picks[key] === "string" ? String(picks[key]) : "";
        if (chosen && group.some((row) => row[key] === chosen)) return chosen; // only values that already exist on one of the contacts
        return primary[key] || group.map((row) => row[key]).find(Boolean) || "";
      };
      const notes = [...new Set(group.map((row) => String(row.notes || "").trim()).filter(Boolean))].join("\n\n").slice(0, 8000);
      const createdAt = group.map((row) => row.created_at).filter(Boolean).sort()[0] || primary.created_at;
      const run = async (sql: string, ...args: unknown[]) => { try { await db.prepare(sql).bind(...args).run(); } catch { /* table not created yet on this database — nothing to move */ } };
      await db.prepare(tagTableSql).run(); await db.prepare(flagTableSql).run();
      for (const dup of others) {
        const d = dup.id;
        await run("UPDATE crm_opportunities SET contact_id=?2, updated_at=?4 WHERE owner_id=?1 AND contact_id=?3", ownerId, primaryId, d, now);
        await run("UPDATE crm_activities SET contact_id=?2 WHERE owner_id=?1 AND contact_id=?3", ownerId, primaryId, d);
        await run("INSERT INTO crm_contact_tags (owner_id, contact_id, tag, created_at) SELECT t.owner_id, ?2, t.tag, t.created_at FROM crm_contact_tags t WHERE t.owner_id=?1 AND t.contact_id=?3 AND NOT EXISTS (SELECT 1 FROM crm_contact_tags k WHERE k.owner_id=?1 AND k.contact_id=?2 AND lower(k.tag)=lower(t.tag))", ownerId, primaryId, d);
        await run("DELETE FROM crm_contact_tags WHERE owner_id=?1 AND contact_id=?2", ownerId, d);
        await run("INSERT OR IGNORE INTO crm_flags (owner_id, kind, ref_id, flag, created_at) SELECT owner_id, kind, ?2, flag, created_at FROM crm_flags WHERE owner_id=?1 AND kind='contact' AND ref_id=?3", ownerId, primaryId, d);
        await run("DELETE FROM crm_flags WHERE owner_id=?1 AND kind='contact' AND ref_id=?2", ownerId, d);
        for (const table of ["crm_automation_events", "crm_automation_notifications", "form_submission_log", "outreach_replies", "onboarding_sessions", "proposals", "sched_bookings", "voice_calls"])
          await run(`UPDATE ${table} SET contact_id=?2 WHERE owner_id=?1 AND contact_id=?3`, ownerId, primaryId, d);
        // Tables with one-row-per-contact rules: move what fits, then tidy what would clash.
        await run("UPDATE OR IGNORE crm_automation_runs SET contact_id=?2 WHERE owner_id=?1 AND contact_id=?3", ownerId, primaryId, d);
        await run("UPDATE crm_automation_runs SET status='cancelled', contact_id=?2 WHERE owner_id=?1 AND contact_id=?3", ownerId, primaryId, d);
        await run("UPDATE OR IGNORE outreach_enrollments SET contact_id=?2 WHERE owner_id=?1 AND contact_id=?3", ownerId, primaryId, d);
        // Left over = the same campaign on both contacts: keep the send history but make sure it can never send again.
        await run("UPDATE outreach_enrollments SET status='stopped' WHERE owner_id=?1 AND contact_id=?2 AND status IN ('active','paused')", ownerId, d);
        await run("UPDATE OR IGNORE email_campaign_recipients SET contact_id=?2 WHERE owner_id=?1 AND contact_id=?3", ownerId, primaryId, d);
        await run("DELETE FROM email_campaign_recipients WHERE owner_id=?1 AND contact_id=?2", ownerId, d);
      }
      await db.batch([
        db.prepare("UPDATE crm_contacts SET first_name=?3, last_name=?4, email=?5, phone=?6, company=?7, source=?8, notes=?9, created_at=?10, updated_at=?11 WHERE owner_id=?1 AND id=?2").bind(ownerId, primaryId, pick("first_name"), pick("last_name"), pick("email").toLowerCase(), pick("phone"), pick("company"), pick("source") || "manual", notes, createdAt, now),
        ...others.map((dup) => db.prepare("DELETE FROM crm_contacts WHERE owner_id=?1 AND id=?2").bind(ownerId, dup.id)),
      ]);
      return Response.json({ ok: true, id: primaryId, merged: others.length });
    }
    if (action === "deleteContacts" || action === "tagContacts" || action === "flagContacts") {
      const ids = Array.isArray(body.ids) ? [...new Set(body.ids.map((x: unknown) => clean(x, 80)).filter(Boolean))].slice(0, 500) : [];
      if (!ids.length) return reply("Select at least one contact.");
      const owned = new Set<string>();
      for (let i = 0; i < ids.length; i += 90) {
        const chunk = ids.slice(i, i + 90);
        const rows = await db.prepare(`SELECT id FROM crm_contacts WHERE owner_id=?1 AND id IN (${chunk.map((_, n) => `?${n + 2}`).join(",")})`).bind(ownerId, ...chunk).all<{ id: string }>();
        (rows.results || []).forEach((row) => owned.add(row.id));
      }
      const valid = ids.filter((id) => owned.has(id));
      if (!valid.length) return reply("Those contacts are no longer available.", 404);
      const statements: D1PreparedStatement[] = [];
      if (action === "deleteContacts") {
        await db.prepare(tagTableSql).run(); await db.prepare(flagTableSql).run();
        for (const id of valid) statements.push(
          db.prepare("UPDATE crm_opportunities SET contact_id=NULL, updated_at=?3 WHERE owner_id=?1 AND contact_id=?2").bind(ownerId, id, now),
          db.prepare("DELETE FROM crm_activities WHERE owner_id=?1 AND contact_id=?2").bind(ownerId, id),
          db.prepare("DELETE FROM crm_contact_tags WHERE owner_id=?1 AND contact_id=?2").bind(ownerId, id),
          db.prepare("DELETE FROM crm_flags WHERE owner_id=?1 AND kind='contact' AND ref_id=?2").bind(ownerId, id),
          db.prepare("DELETE FROM crm_contacts WHERE owner_id=?1 AND id=?2").bind(ownerId, id));
      } else if (action === "tagContacts") {
        const tag = cleanTag(body.tag); if (!tag) return reply("Enter a tag.");
        await db.prepare(tagTableSql).run();
        for (const id of valid) statements.push(body.on === false
          ? db.prepare("DELETE FROM crm_contact_tags WHERE owner_id=?1 AND contact_id=?2 AND lower(tag)=lower(?3)").bind(ownerId, id, tag)
          : db.prepare("INSERT INTO crm_contact_tags (owner_id, contact_id, tag, created_at) SELECT ?1,?2,?3,?4 WHERE NOT EXISTS (SELECT 1 FROM crm_contact_tags WHERE owner_id=?1 AND contact_id=?2 AND lower(tag)=lower(?3))").bind(ownerId, id, tag, now));
      } else {
        const flag = clean(body.flag, 20); if (!["spam", "dnd"].includes(flag)) return reply("Choose a flag.");
        await db.prepare(flagTableSql).run();
        for (const id of valid) statements.push(body.on === false
          ? db.prepare("DELETE FROM crm_flags WHERE owner_id=?1 AND kind='contact' AND ref_id=?2 AND flag=?3").bind(ownerId, id, flag)
          : db.prepare("INSERT OR IGNORE INTO crm_flags (owner_id, kind, ref_id, flag, created_at) VALUES (?1,'contact',?2,?3,?4)").bind(ownerId, id, flag, now));
      }
      for (let i = 0; i < statements.length; i += 50) await db.batch(statements.slice(i, i + 50));
      return Response.json({ ok: true, count: valid.length });
    }
    if (action === "saveSmartList" || action === "deleteSmartList") {
      await db.prepare(smartListTableSql).run();
      const scopeClient = (crmScopeFrom(request) as { clientId: string | null } | null)?.clientId || null;
      if (action === "deleteSmartList") { await db.prepare("DELETE FROM crm_smart_lists WHERE owner_id=?1 AND id=?2").bind(ownerId, clean(body.id, 80)).run(); return Response.json({ ok: true }); }
      const name = clean(body.name, 80); if (!name) return reply("Name the smart list.");
      const f = body.filters && typeof body.filters === "object" ? body.filters as Record<string, unknown> : {};
      const filters = { search: clean(f.search, 120), tags: Array.isArray(f.tags) ? f.tags.map(cleanTag).filter(Boolean).slice(0, 20) : [], tagMode: f.tagMode === "all" ? "all" : "any", source: clean(f.source, 100), dnd: ["only", "exclude"].includes(String(f.dnd)) ? String(f.dnd) : "", spam: ["only", "exclude"].includes(String(f.spam)) ? String(f.spam) : "", hasEmail: f.hasEmail === true, hasPhone: f.hasPhone === true };
      const id = clean(body.id, 80) || crypto.randomUUID();
      await db.prepare("INSERT INTO crm_smart_lists (id, owner_id, client_id, name, filters, created_at) VALUES (?1,?2,?3,?4,?5,?6) ON CONFLICT(id) DO UPDATE SET name=excluded.name, filters=excluded.filters WHERE crm_smart_lists.owner_id=excluded.owner_id").bind(id, ownerId, scopeClient, name, JSON.stringify(filters), now).run();
      return Response.json({ ok: true, id });
    }
    if (action === "setFlag") {
      const kind = clean(body.kind, 20), refId = clean(body.refId, 80), flag = clean(body.flag, 20);
      if (!["contact", "opportunity"].includes(kind) || !["spam", "dnd"].includes(flag) || !refId) return reply("Choose a contact or card and a flag.");
      const table = kind === "contact" ? "crm_contacts" : "crm_opportunities";
      if (!await db.prepare(`SELECT id FROM ${table} WHERE owner_id=?1 AND id=?2`).bind(ownerId, refId).first()) return reply("That record is no longer available.", 404);
      await db.prepare(flagTableSql).run();
      if (body.on === false) await db.prepare("DELETE FROM crm_flags WHERE owner_id=?1 AND kind=?2 AND ref_id=?3 AND flag=?4").bind(ownerId, kind, refId, flag).run();
      else await db.prepare("INSERT OR IGNORE INTO crm_flags (owner_id, kind, ref_id, flag, created_at) VALUES (?1,?2,?3,?4,?5)").bind(ownerId, kind, refId, flag, now).run();
      return Response.json({ ok: true });
    }
    if (action === "createPipeline") {
      const name = clean(body.name, 120); if (!name) return reply("Enter a pipeline name.");
      const id = crypto.randomUUID(), names: string[] = Array.isArray(body.stages) ? body.stages.map((x: unknown) => clean(x, 80)).filter(Boolean).slice(0, 30) : [...stages];
      if (!names.some((x) => stageCategory(x) === "open")) names.unshift("New lead");
      if (!names.some((x) => stageCategory(x) === "won")) names.push("Won");
      if (!names.some((x) => stageCategory(x) === "lost")) names.push("Lost");
      await db.batch([db.prepare("INSERT INTO crm_pipelines (id, owner_id, client_id, name, description, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)").bind(id, ownerId, (crmScopeFrom(request) as { clientId: string | null } | null)?.clientId ?? null, name, clean(body.description, 500), now), ...names.map((stageName: string, position: number) => db.prepare("INSERT INTO crm_pipeline_stages (id, owner_id, pipeline_id, name, position, category, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)").bind(crypto.randomUUID(), ownerId, id, stageName, position, stageCategory(stageName), now))]);
      return Response.json({ ok: true, id });
    }
    if (action === "createStage") {
      const pipelineId = clean(body.pipelineId, 80), name = clean(body.name, 80);
      if (!pipelineId || !name) return reply("Choose a pipeline and enter a stage name.");
      const pipeline = await db.prepare("SELECT id FROM crm_pipelines WHERE owner_id=?1 AND id=?2 AND archived=0").bind(ownerId, pipelineId).first();
      if (!pipeline) return reply("That pipeline is no longer available.", 404);
      const [countRow, duplicate, positionRow] = await Promise.all([
        db.prepare("SELECT COUNT(*) AS total FROM crm_pipeline_stages WHERE owner_id=?1 AND pipeline_id=?2").bind(ownerId, pipelineId).first<{ total: number }>(),
        db.prepare("SELECT id FROM crm_pipeline_stages WHERE owner_id=?1 AND pipeline_id=?2 AND lower(name)=lower(?3) LIMIT 1").bind(ownerId, pipelineId, name).first(),
        db.prepare("SELECT COALESCE(MAX(position), -1) + 1 AS position FROM crm_pipeline_stages WHERE owner_id=?1 AND pipeline_id=?2").bind(ownerId, pipelineId).first<{ position: number }>(),
      ]);
      if (duplicate) return reply("A stage with that name already exists in this pipeline.", 409);
      if (Number(countRow?.total || 0) >= 30) return reply("This pipeline already has 30 stages, the maximum allowed.", 409);
      const id = crypto.randomUUID();
      await db.batch([
        db.prepare("INSERT INTO crm_pipeline_stages (id, owner_id, pipeline_id, name, position, category, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)").bind(id, ownerId, pipelineId, name, Number(positionRow?.position || 0), stageCategory(name), now),
        db.prepare("UPDATE crm_pipelines SET updated_at=?1 WHERE owner_id=?2 AND id=?3").bind(now, ownerId, pipelineId),
      ]);
      return Response.json({ ok: true, id });
    }
    if (action === "updateStage") {
      const pipelineId = clean(body.pipelineId, 80), stageId = clean(body.stageId, 80), name = clean(body.name, 80);
      if (!pipelineId || !stageId || !name) return reply("Enter a name for this stage.");
      const current = await db.prepare("SELECT id FROM crm_pipeline_stages WHERE owner_id=?1 AND pipeline_id=?2 AND id=?3").bind(ownerId, pipelineId, stageId).first();
      if (!current) return reply("That stage is no longer available.", 404);
      const duplicate = await db.prepare("SELECT id FROM crm_pipeline_stages WHERE owner_id=?1 AND pipeline_id=?2 AND lower(name)=lower(?3) AND id<>?4 LIMIT 1").bind(ownerId, pipelineId, name, stageId).first();
      if (duplicate) return reply("A stage with that name already exists in this pipeline.", 409);
      await db.batch([
        db.prepare("UPDATE crm_pipeline_stages SET name=?1 WHERE owner_id=?2 AND pipeline_id=?3 AND id=?4").bind(name, ownerId, pipelineId, stageId),
        db.prepare("UPDATE crm_pipelines SET updated_at=?1 WHERE owner_id=?2 AND id=?3").bind(now, ownerId, pipelineId),
      ]);
      return Response.json({ ok: true, id: stageId });
    }
    if (action === "swapStages") {
      const pipelineId = clean(body.pipelineId, 80), stageId = clean(body.stageId, 80), otherStageId = clean(body.otherStageId, 80);
      if (!pipelineId || !stageId || !otherStageId || stageId === otherStageId) return reply("Choose a neighbouring stage to swap with.");
      const [current, other] = await Promise.all([
        db.prepare("SELECT id, position FROM crm_pipeline_stages WHERE owner_id=?1 AND pipeline_id=?2 AND id=?3").bind(ownerId, pipelineId, stageId).first<{ id: string; position: number }>(),
        db.prepare("SELECT id, position FROM crm_pipeline_stages WHERE owner_id=?1 AND pipeline_id=?2 AND id=?3").bind(ownerId, pipelineId, otherStageId).first<{ id: string; position: number }>(),
      ]);
      if (!current || !other) return reply("Those stages are no longer available.", 404);
      await db.batch([
        db.prepare("UPDATE crm_pipeline_stages SET position=CASE id WHEN ?1 THEN ?2 WHEN ?3 THEN ?4 END WHERE owner_id=?5 AND pipeline_id=?6 AND id IN (?1, ?3)").bind(stageId, other.position, otherStageId, current.position, ownerId, pipelineId),
        db.prepare("UPDATE crm_pipelines SET updated_at=?1 WHERE owner_id=?2 AND id=?3").bind(now, ownerId, pipelineId),
      ]);
      return Response.json({ ok: true });
    }
    if (action === "reorderStages") {
      const pipelineId = clean(body.pipelineId, 80);
      const stageIds = Array.isArray(body.stageIds) ? body.stageIds.map((value) => clean(value, 80)) : [];
      const existing = await db.prepare("SELECT id FROM crm_pipeline_stages WHERE owner_id=?1 AND pipeline_id=?2 ORDER BY position").bind(ownerId, pipelineId).all<{ id: string }>();
      const existingIds = new Set((existing.results || []).map((stage) => stage.id));
      if (!existingIds.size || stageIds.length !== existingIds.size || new Set(stageIds).size !== existingIds.size || stageIds.some((id) => !existingIds.has(id))) return reply("The stage order is out of date. Refresh and try again.");
      await db.batch(stageIds.map((id, position) => db.prepare("UPDATE crm_pipeline_stages SET position=?1 WHERE owner_id=?2 AND pipeline_id=?3 AND id=?4").bind(position, ownerId, pipelineId, id)));
      return Response.json({ ok: true });
    }
    if (action === "deleteStage") {
      const pipelineId = clean(body.pipelineId, 80), stageId = clean(body.stageId, 80);
      if (!pipelineId || !stageId) return reply("Choose a stage to delete.");
      const current = await db.prepare("SELECT id, position FROM crm_pipeline_stages WHERE owner_id=?1 AND pipeline_id=?2 AND id=?3").bind(ownerId, pipelineId, stageId).first<{ id: string; position: number }>();
      if (!current) return reply("That stage is no longer available.", 404);
      const occupied = await db.prepare("SELECT COUNT(*) AS total FROM crm_opportunities WHERE owner_id=?1 AND pipeline_id=?2 AND stage_id=?3").bind(ownerId, pipelineId, stageId).first<{ total: number }>();
      const targetStageId = clean(body.moveToStageId, 80);
      if (Number(occupied?.total || 0) > 0) {
        if (!targetStageId || targetStageId === stageId || !await db.prepare("SELECT id FROM crm_pipeline_stages WHERE owner_id=?1 AND pipeline_id=?2 AND id=?3").bind(ownerId, pipelineId, targetStageId).first()) return reply("Choose another stage to move these opportunities into before deleting this stage.");
      }
      await db.batch([
        ...(Number(occupied?.total || 0) > 0 ? [db.prepare("UPDATE crm_opportunities SET stage_id=?1, updated_at=?2 WHERE owner_id=?3 AND pipeline_id=?4 AND stage_id=?5").bind(targetStageId, now, ownerId, pipelineId, stageId)] : []),
        db.prepare("UPDATE crm_pipeline_stages SET position=position-1 WHERE owner_id=?1 AND pipeline_id=?2 AND position>?3").bind(ownerId, pipelineId, current.position),
        db.prepare("DELETE FROM crm_pipeline_stages WHERE owner_id=?1 AND pipeline_id=?2 AND id=?3").bind(ownerId, pipelineId, stageId),
        db.prepare("UPDATE crm_pipelines SET updated_at=?1 WHERE owner_id=?2 AND id=?3").bind(now, ownerId, pipelineId),
      ]);
      return Response.json({ ok: true });
    }
    if (action === "deleteOpportunity") {
      const id = clean(body.id, 80);
      const current = await db.prepare("SELECT id FROM crm_opportunities WHERE owner_id=?1 AND id=?2").bind(ownerId, id).first();
      if (!current) return reply("That opportunity is no longer available.", 404);
      await ensureOrderTable(db);
      await db.batch([
        db.prepare("DELETE FROM crm_activities WHERE owner_id=?1 AND opportunity_id=?2").bind(ownerId, id),
        db.prepare("DELETE FROM crm_opportunity_order WHERE owner_id=?1 AND opportunity_id=?2").bind(ownerId, id),
        db.prepare("DELETE FROM crm_opportunities WHERE owner_id=?1 AND id=?2").bind(ownerId, id),
      ]);
      return Response.json({ ok: true, id });
    }
    if (action === "reorderOpportunities") {
      const ids = Array.isArray(body.ids) ? body.ids.map((value: unknown) => clean(value, 80)).filter(Boolean).slice(0, 500) : [];
      if (!ids.length) return reply("Nothing to reorder.");
      const placeholders = ids.map((_, index) => `?${index + 2}`).join(",");
      const owned = await db.prepare(`SELECT id FROM crm_opportunities WHERE owner_id=?1 AND id IN (${placeholders})`).bind(ownerId, ...ids).all<{ id: string }>();
      const ownedIds = new Set((owned.results || []).map((row) => row.id));
      await ensureOrderTable(db);
      const statements = ids.filter((id) => ownedIds.has(id)).map((id, index) => db.prepare("INSERT INTO crm_opportunity_order (owner_id, opportunity_id, sort_order) VALUES (?1, ?2, ?3) ON CONFLICT(owner_id, opportunity_id) DO UPDATE SET sort_order = excluded.sort_order").bind(ownerId, id, index));
      if (statements.length) await db.batch(statements);
      return Response.json({ ok: true });
    }
    if (action === "updateOpportunityValue") {
      const id = clean(body.id, 80);
      const value = Math.round(Number(body.value) * 100) / 100;
      if (!Number.isFinite(value) || value < 0 || value > 1_000_000_000) return reply("Enter a valid amount.");
      const current = await db.prepare("SELECT id FROM crm_opportunities WHERE owner_id=?1 AND id=?2").bind(ownerId, id).first();
      if (!current) return reply("That opportunity is no longer available.", 404);
      await db.prepare("UPDATE crm_opportunities SET value=?1, source=CASE WHEN source='website estimate' THEN 'website form' ELSE source END, updated_at=?2 WHERE owner_id=?3 AND id=?4").bind(value, now, ownerId, id).run();
      return Response.json({ ok: true, id, value });
    }
    if (action === "updateOpportunityMeta") {
      const id = clean(body.id, 80);
      const current = await db.prepare("SELECT id FROM crm_opportunities WHERE owner_id=?1 AND id=?2").bind(ownerId, id).first();
      if (!current) return reply("That opportunity is no longer available.", 404);
      const assignedTo = clean(body.assignedTo, 80) || null;
      if (assignedTo && !(access.workspace.staff || []).some((item) => item.id === assignedTo)) return reply("Choose a teammate in this workspace.");
      const expectedCloseDate = clean(body.expectedCloseDate, 20) || null;
      if (expectedCloseDate && !/^\d{4}-\d{2}-\d{2}$/.test(expectedCloseDate)) return reply("Choose a valid target date.");
      await db.prepare("UPDATE crm_opportunities SET assigned_to=?1, expected_close_date=?2, updated_at=?3 WHERE owner_id=?4 AND id=?5").bind(assignedTo, expectedCloseDate, now, ownerId, id).run();
      return Response.json({ ok: true, id });
    }
    if (action === "createOpportunity" || action === "moveOpportunity" || action === "updateOpportunity") {
      const id = clean(body.id, 80) || crypto.randomUUID();
      if (action === "createOpportunity") {
        const pipeline = await db.prepare("SELECT id FROM crm_pipelines WHERE owner_id=?1 AND id=?2 AND archived=0").bind(ownerId, clean(body.pipelineId, 80)).first();
        const stage = await db.prepare("SELECT id FROM crm_pipeline_stages WHERE owner_id=?1 AND pipeline_id=?2 AND id=?3").bind(ownerId, clean(body.pipelineId, 80), clean(body.stageId, 80)).first();
        if (!pipeline || !stage || !clean(body.title, 200)) return reply("Choose a pipeline, stage, and opportunity name.");
        let contactId = clean(body.contactId, 80) || null;
        if (contactId && !await db.prepare("SELECT id FROM crm_contacts WHERE owner_id=?1 AND id=?2").bind(ownerId, contactId).first()) return reply("That contact is not in this workspace.");
        const clientId = clean(body.clientId, 100) || (crmScopeFrom(request) as { clientId: string | null } | null)?.clientId || null;
        if (clientId && !(access.workspace.clients || []).some((item) => String(item.id) === clientId)) return reply("Choose a client in this workspace.");
        if (!contactId) {
          // Every manually added opportunity also becomes a contact.
          const nc = body.newContact && typeof body.newContact === "object" ? body.newContact as Record<string, unknown> : {};
          const email = clean(nc.email, 254).toLowerCase(), phone = clean(nc.phone, 40);
          const existing = email || phone ? await db.prepare("SELECT id FROM crm_contacts WHERE owner_id=?1 AND COALESCE(client_id,'')=COALESCE(?2,'') AND ((?3<>'' AND lower(email)=?3) OR (?4<>'' AND phone=?4)) LIMIT 1").bind(ownerId, clientId, email, phone).first<{ id: string }>() : null;
          if (existing) contactId = existing.id;
          else {
            const typed = [clean(nc.firstName, 100), clean(nc.lastName, 100)].filter(Boolean);
            const parts = typed.length ? typed : clean(body.title, 200).split(/\s+/).filter(Boolean);
            contactId = crypto.randomUUID();
            await db.prepare("INSERT INTO crm_contacts (id, owner_id, client_id, first_name, last_name, email, phone, company, source, notes, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'manual', '', ?9, ?9)").bind(contactId, ownerId, clientId, (typed.length ? typed[0] : parts[0] || "").slice(0, 100), (typed.length ? typed.slice(1).join(" ") : parts.slice(1).join(" ")).slice(0, 100), email, phone, clean(nc.company, 200), now).run();
          }
        }
        const assignedTo = clean(body.assignedTo, 80) || null;
        if (assignedTo && !(access.workspace.staff || []).some((item) => item.id === assignedTo)) return reply("Choose a teammate in this workspace.");
        await db.prepare("INSERT INTO crm_opportunities (id, owner_id, pipeline_id, stage_id, contact_id, client_id, title, value, currency, assigned_to, expected_close_date, source, notes, created_at, updated_at, project_type, project_location) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?14, ?12, ?13, ?13, ?15, ?16)").bind(id, ownerId, clean(body.pipelineId, 80), clean(body.stageId, 80), contactId, clientId, clean(body.title, 200), Math.max(0, Number(body.value) || 0), clean(body.currency, 3) || "EUR", assignedTo, clean(body.expectedCloseDate, 20) || null, clean(body.notes, 4000), now, clean(body.source, 60) || "manual", clean(body.projectType, 120), clean(body.projectLocation, 160)).run();
        return Response.json({ ok: true, id });
      }
      const current = await db.prepare("SELECT id, pipeline_id FROM crm_opportunities WHERE owner_id=?1 AND id=?2").bind(ownerId, id).first<{ id: string; pipeline_id: string }>();
      if (!current) return reply("That opportunity is no longer available.", 404);
      if (action === "moveOpportunity") {
        const stage = await db.prepare("SELECT id FROM crm_pipeline_stages WHERE owner_id=?1 AND pipeline_id=?2 AND id=?3").bind(ownerId, current.pipeline_id, clean(body.stageId, 80)).first();
        if (!stage) return reply("Choose a stage in this pipeline.");
        await db.prepare("UPDATE crm_opportunities SET stage_id=?1, updated_at=?2 WHERE owner_id=?3 AND id=?4").bind(clean(body.stageId, 80), now, ownerId, id).run();
      } else {
        let contactId: string | null = clean(body.contactId, 80) || null;
        const nc = body.newContact && typeof body.newContact === "object" ? body.newContact as Record<string, unknown> : null;
        if (nc && (clean(nc.firstName, 100) || clean(nc.lastName, 100) || clean(nc.email, 254) || clean(nc.phone, 40))) {
          contactId = crypto.randomUUID();
          await db.prepare("INSERT INTO crm_contacts (id, owner_id, client_id, first_name, last_name, email, phone, company, source, notes, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'manual', '', ?9, ?9)").bind(contactId, ownerId, clean(body.clientId, 100) || (crmScopeFrom(request) as { clientId: string | null } | null)?.clientId || null, clean(nc.firstName, 100), clean(nc.lastName, 100), clean(nc.email, 254).toLowerCase(), clean(nc.phone, 40), clean(nc.company, 200), now).run();
        } else if (contactId && !await db.prepare("SELECT id FROM crm_contacts WHERE owner_id=?1 AND id=?2").bind(ownerId, contactId).first()) return reply("That contact is not in this workspace.");
        const clientId = clean(body.clientId, 100) || (crmScopeFrom(request) as { clientId: string | null } | null)?.clientId || null;
        if (clientId && !(access.workspace.clients || []).some((item) => String(item.id) === clientId)) return reply("Choose a client in this workspace.");
        await db.prepare("UPDATE crm_opportunities SET contact_id=?1, client_id=?2 WHERE owner_id=?3 AND id=?4").bind(contactId, clientId, ownerId, id).run();
      }
      if (action === "updateOpportunity") await db.prepare("UPDATE crm_opportunities SET title=?1, source=CASE WHEN source='website estimate' AND value<>?2 THEN 'website form' ELSE source END, value=?2, notes=?3, assigned_to=?4, expected_close_date=?5, updated_at=?6, project_type=COALESCE(?9, project_type), project_location=COALESCE(?10, project_location) WHERE owner_id=?7 AND id=?8").bind(clean(body.title, 200) || "Untitled opportunity", Math.max(0, Number(body.value) || 0), clean(body.notes, 4000), clean(body.assignedTo, 80) || null, clean(body.expectedCloseDate, 20) || null, now, ownerId, id, typeof body.projectType === "string" ? clean(body.projectType, 120) : null, typeof body.projectLocation === "string" ? clean(body.projectLocation, 160) : null).run();
      return Response.json({ ok: true, id });
    }
    if (action === "addActivity") {
      const bodyText = clean(body.body, 4000), contactId = clean(body.contactId, 80) || null, opportunityId = clean(body.opportunityId, 80) || null;
      if (!bodyText || (!contactId && !opportunityId)) return reply("Add a note to a contact or opportunity.");
      if (contactId && !await db.prepare("SELECT id FROM crm_contacts WHERE owner_id=?1 AND id=?2").bind(ownerId, contactId).first()) return reply("That contact is not in this workspace.");
      if (opportunityId && !await db.prepare("SELECT id FROM crm_opportunities WHERE owner_id=?1 AND id=?2").bind(ownerId, opportunityId).first()) return reply("That opportunity is not in this workspace.");
      const id = crypto.randomUUID();
      await db.prepare("INSERT INTO crm_activities (id, owner_id, opportunity_id, contact_id, activity_type, body, created_by, created_at) VALUES (?1, ?2, ?3, ?4, 'note', ?5, ?6, ?7)").bind(id, ownerId, opportunityId, contactId, bodyText, clean(user.email, 254), now).run();
      return Response.json({ ok: true, id });
    }
    if (action === "updateActivity" || action === "deleteActivity") {
      const id = clean(body.id, 80);
      if (!id || !await db.prepare("SELECT id FROM crm_activities WHERE owner_id=?1 AND id=?2").bind(ownerId, id).first()) return reply("That note could not be found.", 404);
      if (action === "deleteActivity") { await db.prepare("DELETE FROM crm_activities WHERE owner_id=?1 AND id=?2").bind(ownerId, id).run(); return Response.json({ ok: true }); }
      const bodyText = clean(body.body, 4000);
      if (!bodyText) return reply("A note can't be empty.");
      await db.prepare("UPDATE crm_activities SET body=?1 WHERE owner_id=?2 AND id=?3").bind(bodyText, ownerId, id).run();
      return Response.json({ ok: true, id });
    }
    if (action === "archivePipeline") {
      const pipelineId = clean(body.pipelineId, 80);
      if (await db.prepare("SELECT id FROM crm_opportunities WHERE owner_id=?1 AND pipeline_id=?2 LIMIT 1").bind(ownerId, pipelineId).first()) return reply("Move or close its opportunities before archiving this pipeline.", 409);
      await db.prepare("UPDATE crm_pipelines SET archived=1, updated_at=?1 WHERE owner_id=?2 AND id=?3").bind(now, ownerId, pipelineId).run(); pipelineReady.delete(ownerId);
      return Response.json({ ok: true });
    }
    return reply("Choose a supported CRM action.");
  } catch (error) { return reply(error instanceof Error ? error.message : "The CRM change could not be saved.", 500); }
}
