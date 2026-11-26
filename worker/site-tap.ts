// First-party call / WhatsApp tap logging for every client website (current and future).
//
// Why: GA4 only records taps when the visitor accepts cookies (Consent Mode denies analytics by default), and
// Business Profile calls need a separate connection, so the Dashboard showed "—" even when customers were calling
// and WhatsApping. This counts every tap on a tel: / WhatsApp link without cookies or personal data (no IP, no
// name, no phone): just the kind of tap, the page and the first-touch source (Google Ads click id / UTM / referrer).
//
// POST /api/marketing-public/site-tap?client=<client id>   body: {"kind":"call"|"whatsapp", "page", "text", "attr":{...}}
// Called by navigator.sendBeacon from the client site (text/plain, so no CORS pre-flight) or through a site
// worker's service binding. The browser's Origin must be one of that client's own domains.
type Env = { DB?: D1Database };

// Domains each client site is served on. Clients not listed fall back to the website saved on the client record.
const HOSTS: Record<string, string[]> = {
  "1560822c-81b3-4fa1-96e5-b1a87d341ea9": ["leamua.ie", "leamua.com"], // Lea MUA
  "24e59da5-e0c9-4620-9424-db227dc5c4d0": ["redislandinteriors.ie"], // Red Island
  "a93e6dbd-0d34-46ec-ba5a-6be474d15882": ["proroofersgalway.ie"], // Pro Roofers Galway
  "ed835385-b970-4488-86e7-4de67d5015cf": ["aldohandyman.ie"], // Aldo Handy Man
  "10d2bfc5-b0e4-49af-9aac-ad5479f83883": ["heatwiseplumbing.ie"], // Heatwise
  "3181dfde-1c89-4b86-b77f-9d7ae0d1f70d": ["mproject.ie"], // M Project
  "988256c4-aab8-4dda-92e8-ddcbeacddbcd": ["proclean.ie", "proclena.ie"], // ProClean
  "13d946b6-1312-4668-9662-eeac976b7b65": ["apexink.co.uk"], // Apex Ink
  "991f03c6-0584-4b75-8c2d-f88ac6e86b51": ["theblackpoppycork.com"], // The Black Poppy
  "15c4cc63-074b-4fa0-9094-1f646cedbdc3": ["f2bmedia.com"], // F2B Media
};
const PREVIEW = /(^|\.)f2b-media\.workers\.dev$|(^|\.)f2bmedia\.com$/; // preview links of client sites

const done = () => new Response(null, { status: 204, headers: { "cache-control": "no-store", "access-control-allow-origin": "*" } });
const cut = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, n);
const bare = (h: string) => h.toLowerCase().replace(/^www\./, "");
let ready = false;
let ws: { at: number; ownerId: string; sites: Map<string, string> } | null = null;

async function workspace(db: D1Database) {
  if (ws && Date.now() - ws.at < 10 * 60_000) return ws;
  const row = await db.prepare("SELECT data FROM workspace_documents WHERE id='f2b-agency'").first<{ data: string }>();
  const data = row?.data ? JSON.parse(row.data) as { ownerId?: string; clients?: Array<{ id: string; website?: string; wordpressSiteUrl?: string }> } : {};
  const sites = new Map<string, string>();
  for (const c of data.clients || []) {
    try { const raw = c.website || c.wordpressSiteUrl || ""; if (raw) sites.set(c.id, bare(new URL(/^https?:/.test(raw) ? raw : `https://${raw}`).hostname)); } catch { /* skip */ }
  }
  ws = { at: Date.now(), ownerId: String(data.ownerId || ""), sites };
  return ws;
}

/** Google Ads if the visit carried a Google click id or a paid UTM; organic if it came from a search engine. */
export function tapChannel(attr: Record<string, unknown>) {
  const s = (k: string) => String(attr[k] || "").toLowerCase();
  if (s("gclid") || s("gbraid") || s("wbraid") || (/^(cpc|ppc|paid|paidsearch|paid_search)$/.test(s("utm_medium")) && /google|adwords/.test(s("utm_source") || "google"))) return "google_ads";
  if (/^(cpc|ppc|paid|paid_social)$/.test(s("utm_medium")) || s("fbclid")) return "paid_other";
  if (/organic/.test(s("utm_medium")) || /(^|\.)(google|bing|duckduckgo|yahoo|ecosia)\./.test(s("referrer"))) return "organic";
  if (/chatgpt|openai|perplexity|copilot|gemini|claude\.ai/.test(s("utm_source") + s("referrer"))) return "ai";
  return "unknown";
}

export async function handleSiteTap(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type", "access-control-max-age": "86400" } });
  if (request.method !== "POST" || !env.DB) return done();
  if (Number(request.headers.get("content-length") || 0) > 3000) return done();
  const clientId = url.searchParams.get("client") || "";
  if (!/^[0-9a-f-]{36}$/.test(clientId)) return done();
  let body: Record<string, unknown> = {};
  try { body = JSON.parse((await request.text()).slice(0, 3000)); } catch { return done(); }
  const kind = body.kind === "whatsapp" ? "whatsapp" : body.kind === "call" ? "call" : "";
  if (!kind) return done();
  const db = env.DB;
  const w = await workspace(db).catch(() => null);
  if (!w?.ownerId) return done();
  // Browsers always send Origin on a beacon; service-binding relays (no request.cf) are trusted site workers.
  const external = Boolean((request as Request & { cf?: unknown }).cf);
  if (external) {
    let host = ""; try { host = bare(new URL(request.headers.get("origin") || request.headers.get("referer") || "").hostname); } catch { /* none */ }
    const allowed = new Set([...(HOSTS[clientId] || []), w.sites.get(clientId) || ""].filter(Boolean));
    if (!host || !(allowed.has(host) || PREVIEW.test(host))) return done();
  }
  if (!ready) {
    await db.batch([
      db.prepare("CREATE TABLE IF NOT EXISTS site_click_log (id TEXT PRIMARY KEY NOT NULL, owner_id TEXT NOT NULL, client_id TEXT NOT NULL, kind TEXT NOT NULL, channel TEXT NOT NULL, page_path TEXT NOT NULL DEFAULT '', link_text TEXT NOT NULL DEFAULT '', utm_source TEXT NOT NULL DEFAULT '', utm_medium TEXT NOT NULL DEFAULT '', utm_campaign TEXT NOT NULL DEFAULT '', utm_content TEXT NOT NULL DEFAULT '', utm_term TEXT NOT NULL DEFAULT '', click_id TEXT NOT NULL DEFAULT '', referrer TEXT NOT NULL DEFAULT '', landing TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)"),
      db.prepare("CREATE INDEX IF NOT EXISTS site_click_log_client_created_idx ON site_click_log(owner_id, client_id, created_at DESC)"),
    ]);
    ready = true;
  }
  const now = new Date().toISOString();
  // Flood guard: at most 60 taps a minute per client (indexed count).
  const recent = await db.prepare("SELECT COUNT(*) AS n FROM site_click_log WHERE owner_id=?1 AND client_id=?2 AND created_at>?3").bind(w.ownerId, clientId, new Date(Date.now() - 60_000).toISOString()).first<{ n: number }>();
  if (Number(recent?.n || 0) >= 60) return done();
  const attr = (body.attr && typeof body.attr === "object" ? body.attr : {}) as Record<string, unknown>;
  const clickId = cut(attr.gclid || attr.gbraid || attr.wbraid || attr.fbclid, 300);
  await db.prepare("INSERT INTO site_click_log (id, owner_id, client_id, kind, channel, page_path, link_text, utm_source, utm_medium, utm_campaign, utm_content, utm_term, click_id, referrer, landing, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)")
    .bind(crypto.randomUUID(), w.ownerId, clientId, kind, tapChannel(attr), cut(body.page, 300), cut(body.text, 80), cut(attr.utm_source, 120), cut(attr.utm_medium, 120), cut(attr.utm_campaign, 200), cut(attr.utm_content, 200), cut(attr.utm_term, 200), clickId, cut(attr.referrer, 300), cut(attr.landing, 300), now).run();
  return done();
}

/** The script every client site loads (/api/marketing-public/site-tap.js?client=<id>): counts tel: and WhatsApp taps,
 *  including WhatsApp widgets that open wa.me with window.open. No cookies; first-touch source kept in localStorage. */
export function siteTapScript(clientId: string, origin: string) {
  const endpoint = `${origin}/api/marketing-public/site-tap?client=${clientId}`;
  return `(function(){if(window.__f2bTap)return;window.__f2bTap=1;var E=${JSON.stringify(endpoint)},K='f2b_ft',a={};
try{a=JSON.parse(localStorage.getItem(K)||'{}')||{}}catch(e){}
try{var q=new URLSearchParams(location.search),f=0;['gclid','gbraid','wbraid','fbclid','utm_source','utm_medium','utm_campaign','utm_content','utm_term'].forEach(function(k){var v=q.get(k);if(v&&!a[k]){a[k]=v;f=1}});
if(!a.landing){a.landing=location.pathname;a.referrer=document.referrer&&document.referrer.indexOf(location.host)<0?document.referrer.slice(0,300):'';f=1}
if(f)localStorage.setItem(K,JSON.stringify(a))}catch(e){}
var last={};function send(k,t){var n=Date.now();if(last[k]&&n-last[k]<1500)return;last[k]=n;var b=JSON.stringify({kind:k,page:location.pathname,text:(t||'').slice(0,80),attr:a});
try{if(navigator.sendBeacon&&navigator.sendBeacon(E,new Blob([b],{type:'text/plain'})))return}catch(e){}
try{fetch(E,{method:'POST',body:b,keepalive:true,mode:'no-cors',headers:{'content-type':'text/plain'}})}catch(e){}}
function kindOf(h){h=String(h||'');if(/^tel:/i.test(h))return 'call';if(/wa\\.me\\/|api\\.whatsapp\\.com|whatsapp:\\/\\/|web\\.whatsapp\\.com/i.test(h))return 'whatsapp';return ''}
document.addEventListener('click',function(e){var el=e.target&&e.target.closest&&e.target.closest('a[href]');if(!el)return;var k=kindOf(el.getAttribute('href'));if(k)send(k,(el.textContent||'').trim())},true);
var o=window.open;window.open=function(u){var k=kindOf(u);if(k)send(k,'widget');return o.apply(window,arguments)};
})();`;
}
