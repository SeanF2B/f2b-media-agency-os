// Lead channel attribution for client reports. Every lead gets exactly ONE channel so channels never
// double-count. Precedence (24 Nov): Google Ads → Microsoft Ads → ChatGPT → other AI search
// (Perplexity, Copilot, Gemini, Claude) → organic search (Google / Bing) → the CRM "source" text a
// person picked → "other" / "unknown". Bing and Microsoft Edge organic visits count as organic search ("seo").

export type LeadChannel = "google_ads" | "microsoft_ads" | "chatgpt" | "ai_search" | "seo" | "other" | "unknown";
export type LeadTouch = { gclid?: string; gbraid?: string; wbraid?: string; msclkid?: string; utm_source?: string; utm_medium?: string; utm_campaign?: string; referrer?: string; crmSource?: string };

const PAID_MEDIUM = /^(cpc|ppc|paid|paidsearch|paid[-_ ]search|sem|search[-_ ]ads|google[-_ ]?ads|bing[-_ ]?ads|microsoft[-_ ]?ads)$/i;
const SEARCH_ENGINE = /(^|\.)(google|bing|duckduckgo|yahoo|ecosia|search\.brave|yandex)\./i;
/** ChatGPT: chatgpt.com, chat.openai.com, or utm_source=chatgpt.com (what ChatGPT adds to links it cites). */
export const CHATGPT_HOST = /(^|\.)(chatgpt\.com|chat\.openai\.com)$/i;
/** Other AI answer engines, counted together as "AI search". */
export const AI_HOSTS: Array<[RegExp, string]> = [
  [/(^|\.)perplexity\.ai$/i, "Perplexity"], [/(^|\.)copilot\.microsoft\.com$/i, "Copilot"], [/(^|\.)(gemini\.google\.com|bard\.google\.com)$/i, "Gemini"], [/(^|\.)claude\.ai$/i, "Claude"],
];

const hostOf = (raw?: string) => { try { return raw ? new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.toLowerCase().replace(/^www\./, "") : ""; } catch { return ""; } };
const isChatGpt = (value: string) => Boolean(value) && (CHATGPT_HOST.test(value) || /^chatgpt(\.com)?$/i.test(value));
const aiName = (value: string) => { if (!value) return ""; for (const [re, name] of AI_HOSTS) if (re.test(value)) return name; return /^(perplexity|copilot|gemini|claude)(\.|$)/i.test(value) ? value.split(".")[0].replace(/^./, (c) => c.toUpperCase()) : ""; };

export function classifyLeadChannel(touch: LeadTouch): LeadChannel {
  const source = String(touch.utm_source || "").trim().toLowerCase();
  const medium = String(touch.utm_medium || "").trim().toLowerCase();
  const ref = hostOf(touch.referrer);
  // 1. Google Ads
  if (touch.gclid || touch.gbraid || touch.wbraid) return "google_ads";
  if (PAID_MEDIUM.test(medium) && (!source || /google|adwords/.test(source))) return "google_ads";
  if (/google[-_ ]?ads|adwords/.test(source)) return "google_ads";
  // 2. Microsoft Ads
  if (touch.msclkid) return "microsoft_ads";
  if (PAID_MEDIUM.test(medium) && /bing|microsoft|msn/.test(source)) return "microsoft_ads";
  if (/microsoft[-_ ]?ads|bing[-_ ]?ads/.test(source)) return "microsoft_ads";
  // 3. ChatGPT, then other AI search
  if (isChatGpt(source) || isChatGpt(ref)) return "chatgpt";
  if (aiName(source) || aiName(ref)) return "ai_search";
  // 4. Organic search (Google, Bing / Microsoft Edge, …)
  if (medium === "organic" && (!source || SEARCH_ENGINE.test(`${source}.`) || /google|bing/.test(source))) return "seo";
  if (!source && !medium && ref && SEARCH_ENGINE.test(ref) && !/googleads|doubleclick|googlesyndication/.test(ref)) return "seo";
  // 5. What a person picked on the CRM card
  const crm = String(touch.crmSource || "").toLowerCase();
  if (/google ads|ppc|paid search|adwords/.test(crm)) return "google_ads";
  if (/microsoft ads|bing ads/.test(crm)) return "microsoft_ads";
  if (/chatgpt/.test(crm)) return "chatgpt";
  if (/ai search|perplexity|copilot|gemini|claude/.test(crm)) return "ai_search";
  if (/google search|organic|seo|google business|google maps|\bbing\b/.test(crm)) return "seo";
  if (source || medium || ref || crm && !/^(manual|client|website form|website estimate|form submission)/.test(crm)) return "other";
  return "unknown";
}

export const CHANNEL_LABEL: Record<LeadChannel, string> = { google_ads: "Google Ads", microsoft_ads: "Microsoft Ads", chatgpt: "ChatGPT", ai_search: "AI search", seo: "SEO (organic search)", other: "Other source", unknown: "Source not recorded" };
export const EMPTY_CHANNEL_COUNTS = (): Record<LeadChannel, number> => ({ google_ads: 0, microsoft_ads: 0, chatgpt: 0, ai_search: 0, seo: 0, other: 0, unknown: 0 });

/** The CRM "source" text for a website lead (what shows on the card and in Leads by source). */
export function leadSourceLabel(touch: LeadTouch, fallback = "Website form") {
  const channel = classifyLeadChannel({ ...touch, crmSource: "" });
  const ref = hostOf(touch.referrer), source = String(touch.utm_source || "").toLowerCase();
  if (channel === "google_ads") return "Google Ads";
  if (channel === "microsoft_ads") return "Microsoft Ads";
  if (channel === "chatgpt") return "ChatGPT";
  if (channel === "ai_search") return `AI search · ${aiName(source) || aiName(ref) || "AI"}`;
  if (channel === "seo") return /bing|msn/.test(`${source} ${ref}`) ? "Bing" : /duckduckgo|yahoo|ecosia|brave|yandex/.test(`${source} ${ref}`) ? "Organic search" : "Google search";
  return fallback;
}

/** Parse the attribution JSON a site form sends (first-touch tracker) or individual fields. */
export function readSubmittedTouch(get: (key: string) => string): LeadTouch {
  let parsed: Record<string, unknown> = {};
  try { const raw = get("attribution"); if (raw) parsed = JSON.parse(raw) as Record<string, unknown>; } catch { parsed = {}; }
  const pick = (key: string, alt = "") => String(parsed[key] ?? get(key) ?? (alt ? get(alt) : "") ?? "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 300);
  return { gclid: pick("gclid"), gbraid: pick("gbraid"), wbraid: pick("wbraid"), msclkid: pick("msclkid"), utm_source: pick("utm_source"), utm_medium: pick("utm_medium"), utm_campaign: pick("utm_campaign"), referrer: pick("referrer", "f2b_ref") };
}
