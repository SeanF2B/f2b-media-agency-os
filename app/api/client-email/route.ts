// Settings → Email & domains for a sub-account: professional inboxes and a marketing sending domain.
// Agency admins: any sub-account. Sub-account Admins: only their own.
import { authorizeAccountAdmin, respond } from "@/lib/settings-auth";
import { getChatGPTUser } from "../../chatgpt-auth";
import { advanceItem, cancelItem, inboxMonthlyPrice, knownDomains, listItems, readPhoto, readiness, retryItem, searchDomains, startSetup, updateProfile } from "@/lib/client-email/server";

export const dynamic = "force-dynamic";
const str = (v: unknown, n = 200) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const fail = (e: unknown, fallback: string) => respond({ error: e instanceof Error ? e.message : fallback }, 400);

async function gate(clientIdRaw: unknown) {
  const auth = await authorizeAccountAdmin("manage email and domains");
  if (auth.error) return { error: auth.error };
  const requested = str(clientIdRaw, 100);
  const clientId = auth.scope ? (auth.scope.includes(requested) ? requested : auth.scope[0]) : requested;
  if (!clientId || clientId === "agency") return { error: respond({ error: "Pick a sub-account first." }, 400) };
  return { ownerId: auth.ownerId, clientId, agency: !auth.scope };
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const g = await gate(url.searchParams.get("clientId"));
  if ("error" in g && g.error) return g.error;
  const { ownerId, clientId, agency } = g as { ownerId: string; clientId: string; agency: boolean };
  try {
    const view = url.searchParams.get("view") || "state";
    if (view === "photo") {
      const photo = await readPhoto(ownerId, clientId, str(url.searchParams.get("id"), 60));
      return photo ? new Response(photo.body, { headers: { "Content-Type": photo.type, "Cache-Control": "private, max-age=300" } }) : new Response(null, { status: 404 });
    }
    if (view === "search") return respond({ offers: await searchDomains(ownerId, clientId, str(url.searchParams.get("q"), 80)) });
    // Opening the page nudges any setup along, so people see progress without waiting for the cron.
    let items = await listItems(ownerId, clientId);
    const moving = items.filter((i) => i.status === "setup");
    if (moving.length) { await Promise.all(moving.slice(0, 3).map((i) => advanceItem(ownerId, i.id, 1).catch(() => undefined))); items = await listItems(ownerId, clientId); }
    const ready = await readiness(ownerId);
    return respond({ items, domains: await knownDomains(ownerId, clientId), inboxPrice: await inboxMonthlyPrice(ownerId, clientId).catch(() => null), ready: { inbox: ready.cloudflare && ready.microsoft, marketing: ready.cloudflare && ready.resend, buy: ready.cloudflare && ready.purchases }, ...(agency ? { missing: [!ready.cloudflare && "Cloudflare token / account ID", !ready.microsoft && "Microsoft 365 (Outreach → Infrastructure)", !ready.resend && "Resend key", !ready.purchases && "OUTREACH_PURCHASES_ENABLED=true (to buy domains)"].filter(Boolean) } : {}) });
  } catch (e) { return fail(e, "Couldn’t load email and domains."); }
}

export async function POST(request: Request) {
  const type = request.headers.get("content-type") || "";
  // Photo upload: multipart (clientId, id, photo).
  if (type.includes("multipart/form-data")) {
    let form: FormData; try { form = await request.formData(); } catch { return respond({ error: "Send the photo again." }, 400); }
    const g = await gate(form.get("clientId"));
    if ("error" in g && g.error) return g.error;
    const { ownerId, clientId } = g as { ownerId: string; clientId: string };
    const file = form.get("photo");
    if (!file || typeof file === "string") return respond({ error: "Choose a photo." }, 400);
    try { await updateProfile(ownerId, clientId, str(form.get("id"), 60), { photo: { bytes: new Uint8Array(await file.arrayBuffer()), type: file.type } }); return respond({ ok: true, items: await listItems(ownerId, clientId) }); }
    catch (e) { return fail(e, "Couldn’t save the photo."); }
  }
  let b: Record<string, unknown>; try { b = await request.json(); } catch { return respond({ error: "Send a valid request." }, 400); }
  const g = await gate(b.clientId);
  if ("error" in g && g.error) return g.error;
  const { ownerId, clientId } = g as { ownerId: string; clientId: string };
  const user = await getChatGPTUser();
  const actor = user?.email || "unknown";
  const action = str(b.action, 30);
  try {
    if (action === "start") {
      const kind = b.kind === "marketing" ? "marketing" : "inbox";
      if (b.confirm !== true) return respond({ error: "Confirm the price first." }, 400);
      const id = await startSetup(ownerId, clientId, actor, kind, { domain: str(b.domain, 120), buy: b.buy === true, local: str(b.local, 64), name: str(b.name, 64), subdomain: str(b.subdomain, 40) });
      return respond({ ok: true, id, items: await listItems(ownerId, clientId) });
    }
    const id = str(b.id, 60);
    if (action === "rename") await updateProfile(ownerId, clientId, id, { name: str(b.name, 64) });
    else if (action === "retry") await retryItem(ownerId, clientId, id);
    else if (action === "cancel") await cancelItem(ownerId, clientId, id);
    else return respond({ error: "Unknown action." }, 400);
    return respond({ ok: true, items: await listItems(ownerId, clientId) });
  } catch (e) { return fail(e, "Something went wrong."); }
}
