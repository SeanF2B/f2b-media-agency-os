// Resend Domains API — registers a client's marketing sending domain and reports its DNS status.
// Needs a Resend API key with full access (a "sending only" key can't manage domains).

const API = "https://api.resend.com";

export function createResendDomains(apiKey, { fetchImpl } = {}) {
  if (!apiKey) throw new Error("Email sending isn't set up on the server (RESEND_API_KEY).");
  const doFetch = fetchImpl || fetch;
  async function call(path, init = {}) {
    const response = await doFetch(`${API}${path}`, { method: init.method || "GET", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" }, body: init.body === undefined ? undefined : JSON.stringify(init.body), signal: AbortSignal.timeout(20_000) });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = String(payload?.message || payload?.error || `HTTP ${response.status}`);
      if (response.status === 401 || response.status === 403 || /restricted|permission|sending access/i.test(message)) throw Object.assign(new Error("The Resend key on the server can only send emails. Swap it for a full-access key so sending domains can be added."), { status: response.status, permanent: true });
      throw Object.assign(new Error(`Resend: ${message.slice(0, 200)}`), { status: response.status });
    }
    return payload;
  }
  const shape = (d) => ({ id: String(d?.id || ""), name: String(d?.name || ""), status: String(d?.status || ""), records: Array.isArray(d?.records) ? d.records : [] });
  return {
    async list() { const r = await call("/domains"); return (r?.data || []).map(shape); },
    /** Adds the domain, or returns the existing one with that name (safe to repeat). */
    async ensure(name, region = "eu-west-1") {
      const found = (await this.list()).find((d) => d.name === name);
      if (found) return this.get(found.id);
      return shape(await call("/domains", { method: "POST", body: { name, region } }));
    },
    async get(id) { return shape(await call(`/domains/${encodeURIComponent(id)}`)); },
    async verify(id) { await call(`/domains/${encodeURIComponent(id)}/verify`, { method: "POST" }); },
  };
}
