// Copied from lib/proposals/deck.ts (kept in sync by hand) so the browser bundle stays small.
const F2B_SERVICE_NAMES = /^(google ads|seo|geo|aeo|google business profile|gbp|meta ads|facebook ads|retargeting|social media( management)?|email( marketing)?|website( design)?|landing pages?|cro|crm|whatsapp)$/i;
export function businessServices(brand: { services?: string; description?: string; businessName?: string }): string[] {
  const listed = String(brand.services || "").split(/[,\n;•|]+/).map((item) => item.trim()).filter((item) => item && !F2B_SERVICE_NAMES.test(item));
  if (listed.length) return listed.slice(0, 8);
  const industry = industryServices(`${(brand as { businessName?: string }).businessName || ""} ${brand.description || ""}`);
  const match = String(brand.description || "").match(/(?:provides?|offers?|specialis\w* in|delivers?|does|for)\s+(.+?)(?:\s+(?:across|in|throughout|for|to)\s+[A-Z]|[.!]|$)/);
  const found = match ? match[1].split(/,|\band\b|&/).map((item) => item.trim().replace(/^(?:all|professional|expert|reliable)\s+/i, "")).filter((item) => item.length > 2 && item.length < 40).slice(0, 6) : [];
  return found.length >= 2 ? found : industry.length ? industry : found;
}
export function industryServices(text: string): string[] {
  const t = text.toLowerCase();
  const table: Array<[RegExp, string[]]> = [
    [/tattoo|\bink\b/, ["Custom tattoos", "Fine line tattoos", "Cover-up tattoos", "Piercings"]],
    [/pierc/, ["Piercings", "Ear piercing", "Jewellery"]],
    [/barber/, ["Haircuts", "Skin fades", "Beard trims"]],
    [/hair|salon/, ["Cut & blow-dry", "Colour", "Balayage", "Treatments"]],
    [/make-?up|\bmua\b/, ["Bridal makeup", "Occasion makeup", "Makeup lessons"]],
    [/nail/, ["Gel nails", "Nail extensions", "Manicures"]],
    [/lash|brow/, ["Lash extensions", "Brow lamination", "Lash lift"]],
    [/beauty|aesthetic|skin clinic/, ["Facials", "Skin treatments", "Consultations"]],
    [/dental|dentist/, ["Check-ups", "Teeth whitening", "Invisalign"]],
    [/physio/, ["Physiotherapy", "Sports massage", "Injury rehab"]],
    [/massage|\bspa\b/, ["Massage", "Spa treatments", "Gift vouchers"]],
    [/gym|fitness|personal train/, ["Personal training", "Classes", "Memberships"]],
    [/roof/, ["Roof repairs", "New roofs", "Flat roofs", "Gutters"]],
    [/plumb|heating|boiler/, ["Boiler service", "Heating repairs", "Bathrooms"]],
    [/electric/, ["Rewiring", "Fuse boards", "EV chargers"]],
    [/handyman|maintenance/, ["Repairs", "Painting", "Odd jobs"]],
    [/clean/, ["Power washing", "Window cleaning", "Gutter cleaning"]],
    [/interior|kitchen|renovat/, ["Kitchens", "Renovations", "Fitted wardrobes"]],
  ];
  for (const [re, list] of table) if (re.test(t)) return list;
  return [];
}
export function businessArea(brand: { areas?: string; description?: string }): string {
  const area = String(brand.areas || "").split(/[,\n;]/)[0].trim();
  if (area && area.length > 2) return area;
  return String(brand.description || "").match(/(?:across|in|throughout|serving)\s+((?:County |Co\. )?[A-Z][a-z]+(?:\s[A-Z][a-z]+)?)/)?.[1] || "";
}
