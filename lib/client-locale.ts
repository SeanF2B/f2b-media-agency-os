// Currency, country and sample places for a sub-account (24 Nov). Money displays and sample data follow the
// account being viewed — e.g. Apex Ink (Birmingham) shows £ and Birmingham areas, never € and Dublin suburbs.
// Order: the account's own currency → its tax country → its website (.co.uk / .uk) → places named on it → Ireland.
type LooseClient = { name?: string; company?: string; currency?: string; tax?: { country?: string }; website?: string; wordpressSiteUrl?: string; seoLocations?: string[]; phone?: string; email?: string; address?: string } | null | undefined;

const COUNTRY_CURRENCY: Record<string, string> = { IE: "EUR", GB: "GBP", US: "USD" };
const UK_PLACES = /birmingham|london|manchester|leeds|liverpool|bristol|glasgow|edinburgh|cardiff|belfast|sheffield|nottingham|leicester|coventry|newcastle|wolverhampton|solihull|digbeth|apex ink|\buk\b|united kingdom|england|scotland|wales/i;

export function clientCountry(client: LooseClient): "IE" | "GB" | "US" {
  if (!client) return "IE";
  const tax = String(client.tax?.country || "");
  if (tax === "GB" || tax === "US") return tax;
  const cur = String(client.currency || "").toUpperCase();
  if (cur === "GBP") return "GB"; if (cur === "USD") return "US";
  const site = String(client.website || client.wordpressSiteUrl || "").toLowerCase();
  if (/\.(co\.uk|uk)(\/|$)/.test(site.replace(/^https?:\/\//, "").split(/[?#]/)[0] + "/")) return "GB";
  if (/^\+44|^0044/.test(String(client.phone || "").replace(/\s/g, ""))) return "GB";
  if (/\.(co\.uk|uk)$/i.test(String(client.email || "").split("@")[1] || "")) return "GB";
  const blob = [client.name, client.company, client.address, ...(client.seoLocations || [])].filter(Boolean).join(" ");
  if (!tax && UK_PLACES.test(blob)) return "GB";
  return "IE";
}

export function clientCurrency(client: LooseClient, fallback = "EUR"): string {
  if (!client) return fallback;
  const cur = String(client.currency || "").toUpperCase();
  if (/^[A-Z]{3}$/.test(cur)) return cur;
  return COUNTRY_CURRENCY[clientCountry(client)] || fallback;
}

/** Town + local areas used in sample data for this account. */
export function clientSamplePlaces(client: LooseClient): { town: string; areas: string[] } {
  const blob = [client?.name, client?.company, client?.address, ...(client?.seoLocations || [])].filter(Boolean).join(" ").toLowerCase();
  if (/birmingham|apex ink|digbeth/.test(blob) || (clientCountry(client) === "GB" && !/london|manchester/.test(blob))) return { town: "Birmingham", areas: ["Digbeth", "Moseley", "Harborne", "Edgbaston", "Jewellery Quarter", "Kings Heath", "Selly Oak", "Erdington", "Sutton Coldfield", "Solihull"] };
  if (/london/.test(blob)) return { town: "London", areas: ["Camden", "Islington", "Hackney", "Shoreditch", "Brixton", "Clapham", "Greenwich", "Wimbledon"] };
  if (/manchester/.test(blob)) return { town: "Manchester", areas: ["Ancoats", "Didsbury", "Chorlton", "Salford", "Northern Quarter", "Stockport", "Sale", "Altrincham"] };
  if (/cork|poppy/.test(blob)) return { town: "Cork", areas: ["Douglas", "Ballincollig", "Blackrock", "Bishopstown", "Carrigaline", "Glanmire", "Midleton", "Cobh"] };
  if (/galway|roof/.test(blob)) return { town: "Galway", areas: ["Salthill", "Knocknacarra", "Oranmore", "Renmore", "Claregalway", "Barna", "Athenry", "Moycullen"] };
  return { town: "Dublin", areas: ["Rathmines", "Drumcondra", "Clontarf", "Ranelagh", "Swords", "Lucan", "Dún Laoghaire", "Malahide"] };
}

export const currencySign = (code: string) => code === "GBP" ? "£" : code === "USD" ? "$" : code === "EUR" ? "€" : code;
export const countryLabel = (code: string) => code === "GB" ? "UK" : code === "US" ? "US" : "Ireland";
