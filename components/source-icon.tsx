"use client";
import { Building2, Footprints, Globe, Handshake, Mail, Megaphone, MousePointerClick, Phone, Search, Share2, Sparkles, UserRound, type LucideIcon } from "lucide-react";
import { BrandIcon } from "./brand-icon";
import { ChannelIcon } from "./channel-icon";

/** Icon for a lead source — shared by lead cards and the dashboard source report. */
export const sourceIcon = (source?: string | null): LucideIcon => { const text = String(source || "").toLowerCase(); return /chatgpt|ai search|perplexity|copilot|gemini|claude/.test(text) ? Sparkles : /google ads|microsoft ads|bing ads|ppc|paid/.test(text) ? MousePointerClick : /google|bing|search|seo|organic/.test(text) ? Search : /social|facebook|instagram|tiktok|meta|linkedin/.test(text) ? Share2 : /website|form|estimate|web/.test(text) ? Globe : /referr|word of mouth/.test(text) ? Handshake : /phone|call/.test(text) ? Phone : /walk/.test(text) ? Footprints : /email/.test(text) ? Mail : /campaign|ad\b|ads\b/.test(text) ? Megaphone : /client/.test(text) ? Building2 : UserRound; };
/** Real product logo for sources that have one (ChatGPT, Bing, Microsoft Ads, Google Ads, WhatsApp…), else a plain icon. */
export const sourceBrand = (source?: string | null): string => { const text = String(source || "").toLowerCase(); return /chatgpt/.test(text) ? "chatgpt" : /microsoft ads|bing ads/.test(text) ? "microsoft-ads" : /\bbing\b/.test(text) ? "bing" : /google ads/.test(text) ? "google-ads" : /google (search|business|maps)/.test(text) ? "google" : /whatsapp/.test(text) ? "whatsapp" : /instagram/.test(text) ? "instagram" : /facebook|messenger/.test(text) ? "facebook" : ""; };
export function SourceIcon({ source, size = 14 }: { source?: string | null; size?: number }) {
  const Icon = sourceIcon(source); const brand = sourceBrand(source); const plain = <Icon size={size} aria-hidden="true" />;
  if (brand === "whatsapp" || brand === "instagram") return <ChannelIcon channel={brand} size={size} />;
  return brand ? <BrandIcon id={brand} size={size} fallback={plain} /> : plain;
}
