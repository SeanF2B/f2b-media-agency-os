// The sub-account currently open in the OS (f2b_client cookie set by the top-bar client switch).
// House rule (24 Nov): inside a sub-account nothing may read or write another client's data, even for
// agency admins. Pop-ups lock to this account and the server rejects any request for a different id.
export function viewedClientId(request: Request): string {
  const m = /(?:^|;\s*)f2b_client=([^;]*)/.exec(request.headers.get("cookie") || "");
  const v = m ? decodeURIComponent(m[1]).trim().slice(0, 120) : "";
  return v && v !== "agency" && v !== "all" ? v : "";
}

/** A 403 when a request names a different sub-account than the one being viewed, else null. */
export function crossAccountError(request: Request, clientId: unknown): Response | null {
  const viewed = viewedClientId(request); const asked = String(clientId ?? "").trim();
  if (!viewed || !asked || asked === viewed) return null;
  return Response.json({ error: "That belongs to a different account. Switch to that account first." }, { status: 403, headers: { "Cache-Control": "no-store" } });
}
