// F2B Agency OS · client login fence. Runs before every page and API route.
// Team members pass through untouched. An Access email listed in client_users (and not on the team) only gets
// /client-portal, /f2b-site-editor.js, /api/client-portal/me and /api/client-site for their own client; everything else is 403.
import { env } from 'cloudflare:workers';
import { NextResponse, type NextRequest } from 'next/server';
import { clientGate } from '@/lib/client-portal/client-portal-gate';
import { teamIdentity } from '@/lib/client-accounts/client-users-core';

// Last team list this isolate read successfully: lets the team keep working through a brief database hiccup
// without ever letting a client login past the fence.
let knownTeam: { emails: Set<string>; at: number } | null = null;
async function isKnownTeam(db: D1Database, email: string) {
  try {
    const t = await teamIdentity(db);
    knownTeam = { emails: t.emails as Set<string>, at: Date.now() };
  } catch { /* fall back to the last good list below */ }
  return Boolean(knownTeam && Date.now() - knownTeam.at < 30 * 60_000 && knownTeam.emails.has(email));
}

export async function middleware(request: NextRequest) {
  const email = (request.headers.get('cf-access-authenticated-user-email') ?? request.headers.get('oai-authenticated-user-email'))?.trim().toLowerCase();
  if (!email) return NextResponse.next();
  const user = { userId: request.headers.get('oai-authenticated-user-id') ?? `cloudflare-access:${email}`, email };
  const e = env as unknown as { DB?: D1Database; BUCKET?: R2Bucket };
  if (!e.DB) return NextResponse.json({ error: 'The workspace is temporarily unavailable. Try again in a moment.' }, { status: 503, headers: { 'cache-control': 'no-store' } });
  try {
    const res = await clientGate(request, { DB: e.DB, BUCKET: e.BUCKET }, user);
    return res ?? NextResponse.next();
  } catch (error) {
    // Fail closed: only a confirmed team member passes when the gate can't run. A client login never falls through.
    console.error('client gate failed', error);
    if (await isKnownTeam(e.DB, email)) return NextResponse.next();
    return NextResponse.json({ error: 'The workspace is temporarily unavailable. Try again in a moment.' }, { status: 503, headers: { 'cache-control': 'no-store', 'retry-after': '5' } });
  }
}
// Every path except Next's build chunks (static code only, no data).
export const config = { matcher: ['/((?!_next/static|_next/image).*)'] };
