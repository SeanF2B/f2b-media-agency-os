// Exchange rates (ECB reference rates via frankfurter.app), cached in memory for 12 hours.
// Used to show provider costs billed in US dollars in the account's own currency.
const cache = new Map<string, { rate: number; at: number; date: string }>();
const TTL = 12 * 3_600_000;

export async function fxRate(from: string, to: string): Promise<{ rate: number; date: string } | null> {
  const a = String(from || "").toUpperCase(), b = String(to || "").toUpperCase();
  if (!/^[A-Z]{3}$/.test(a) || !/^[A-Z]{3}$/.test(b)) return null;
  if (a === b) return { rate: 1, date: new Date().toISOString().slice(0, 10) };
  const key = `${a}>${b}`, hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return { rate: hit.rate, date: hit.date };
  try {
    const r = await fetch(`https://api.frankfurter.app/latest?from=${a}&to=${b}`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return hit ? { rate: hit.rate, date: hit.date } : null;
    const j = await r.json() as { rates?: Record<string, number>; date?: string };
    const rate = Number(j.rates?.[b]);
    if (!Number.isFinite(rate) || rate <= 0) return null;
    cache.set(key, { rate, at: Date.now(), date: String(j.date || "") });
    return { rate, date: String(j.date || "") };
  } catch { return hit ? { rate: hit.rate, date: hit.date } : null; }
}
