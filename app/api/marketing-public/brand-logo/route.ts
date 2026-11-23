import { env } from "cloudflare:workers";

export const dynamic = "force-dynamic";

// Public client logo for branded emails (lead alerts etc.). Gmail/Outlook block data: images, so emails point here.
// Serves R2 brand-logos/<client id>.png when uploaded, otherwise the logo saved on the client in the OS.
const ID_RE = /^[0-9a-f-]{36}$/;
export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id") || "";
  if (!ID_RE.test(id)) return new Response("Not found", { status: 404 });
  const headers = (type: string) => ({ "Content-Type": type, "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex", "Content-Security-Policy": "default-src 'none'; sandbox" });
  const stored = env.BUCKET ? await env.BUCKET.get(`brand-logos/${id}.png`).catch(() => null) : null;
  if (stored) return new Response(stored.body, { headers: headers(stored.httpMetadata?.contentType || "image/png") });
  if (!env.DB) return new Response("Not found", { status: 404 });
  const doc = await env.DB.prepare("SELECT data FROM workspace_documents WHERE id='f2b-agency'").first<{ data: string }>().catch(() => null);
  const client = ((doc ? JSON.parse(doc.data) : {}).clients || []).find((c: { id?: string }) => c.id === id) as { logo?: string; branding?: { logo?: string } } | undefined;
  const uri = String(client?.branding?.logo || client?.logo || "");
  const m = uri.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/);
  if (!m) return new Response("Not found", { status: 404 });
  const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
  return new Response(bytes, { headers: headers(m[1]) });
}
