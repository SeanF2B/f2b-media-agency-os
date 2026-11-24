// CRM contacts import / export / duplicate matching (24 Nov).
// Pure helpers shared by the Contacts tab (browser) and /api/crm (worker) so both sides agree on what a duplicate is.

export type ContactField = "firstName" | "lastName" | "fullName" | "email" | "phone" | "company" | "source" | "notes" | "tags";
export type ImportRow = { firstName: string; lastName: string; email: string; phone: string; company: string; source: string; notes: string; tags: string[] };

export const FIELD_LABELS: Record<ContactField, string> = {
  firstName: "First name", lastName: "Last name", fullName: "Full name (split automatically)", email: "Email", phone: "Phone",
  company: "Business name", source: "Source", notes: "Notes", tags: "Tags (comma separated)",
};

/** Lower-cased, trimmed email — or "" if it doesn't look like an email. */
export function emailKey(value: unknown): string {
  const text = String(value ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? text : "";
}

/**
 * Phone match key: digits only, last 9 digits, so "087 123 4567", "+353 87 123 4567" and "00353871234567"
 * (or "07700 900123" / "+44 7700 900123") all match. Under 7 digits isn't a usable number → "".
 */
export function phoneKey(value: unknown): string {
  const digits = String(value ?? "").replace(/\D+/g, "");
  return digits.length >= 7 ? digits.slice(-9) : "";
}

/** Parse CSV text (Excel, Google Sheets, GoHighLevel exports). Handles quotes, escaped quotes, newlines in cells, BOM, ; or tab delimiters. */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^﻿/, "");
  const firstLine = source.split(/\r?\n/, 1)[0] || "";
  const count = (ch: string) => firstLine.split(ch).length - 1;
  const delimiter = count("\t") > count(",") && count("\t") >= count(";") ? "\t" : count(";") > count(",") ? ";" : ",";
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"') { if (source[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += ch;
      continue;
    }
    if (ch === '"' && cell === "") { quoted = true; continue; }
    if (ch === delimiter) { row.push(cell); cell = ""; continue; }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && source[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((value) => value.trim() !== "")) rows.push(row);
      row = []; continue;
    }
    cell += ch;
  }
  row.push(cell);
  if (row.some((value) => value.trim() !== "")) rows.push(row);
  return rows;
}

const HEADER_GUESSES: Array<[ContactField, RegExp]> = [
  ["firstName", /^(first|given|fore)\s*_?name$|^first$/],
  ["lastName", /^(last|family|sur)\s*_?name$|^surname$|^last$/],
  ["fullName", /^(full\s*_?)?name$|^contact(\s*name)?$|^client\s*name$|^customer(\s*name)?$/],
  ["email", /e\s?mail/],
  ["phone", /phone|mobile|cell|tel|whatsapp|number/],
  ["company", /company|business|organi[sz]ation|account\s*name/],
  ["source", /source|channel|lead\s*source|medium/],
  ["notes", /note|comment|message|description/],
  ["tags", /^tags?$|label|group/],
];

/** Best-guess column → field mapping from a header row ("" = ignore the column). Each field is used once. */
export function guessMapping(headers: string[]): Array<ContactField | ""> {
  const used = new Set<ContactField>();
  return headers.map((raw) => {
    const header = String(raw || "").trim().toLowerCase().replace(/[_\-.]+/g, " ").replace(/\s+/g, " ");
    for (const [field, pattern] of HEADER_GUESSES) {
      if (!used.has(field) && pattern.test(header)) { used.add(field); return field; }
    }
    return "";
  });
}

/** Turn parsed CSV rows (without the header) into import rows using a mapping. Rows with no name, email or phone are dropped. */
export function rowsFromCsv(rows: string[][], mapping: Array<ContactField | "">): ImportRow[] {
  const out: ImportRow[] = [];
  for (const cells of rows) {
    const item: ImportRow = { firstName: "", lastName: "", email: "", phone: "", company: "", source: "", notes: "", tags: [] };
    let fullName = "";
    mapping.forEach((field, index) => {
      const value = String(cells[index] ?? "").trim(); if (!field || !value) return;
      if (field === "fullName") fullName = value;
      else if (field === "tags") item.tags.push(...value.split(/[,;|]/).map((tag) => tag.trim()).filter(Boolean));
      else if (field === "email") item.email = value.toLowerCase();
      else item[field] = value;
    });
    if (fullName && !item.firstName && !item.lastName) {
      const parts = fullName.split(/\s+/); item.firstName = parts.shift() || ""; item.lastName = parts.join(" ");
    }
    item.tags = [...new Set(item.tags.map((tag) => tag.slice(0, 40)))].slice(0, 30);
    if (item.firstName || item.lastName || item.email || phoneKey(item.phone) || item.phone) out.push(item);
  }
  return out;
}

type Matchable = { id: string; email?: string | null; phone?: string | null };

/** Index existing contacts by email and phone key for fast duplicate lookups. */
export function buildMatchIndex<T extends Matchable>(contacts: T[]) {
  const byEmail = new Map<string, T>(), byPhone = new Map<string, T>();
  for (const contact of contacts) {
    const e = emailKey(contact.email), p = phoneKey(contact.phone);
    if (e && !byEmail.has(e)) byEmail.set(e, contact);
    if (p && !byPhone.has(p)) byPhone.set(p, contact);
  }
  return { find: (row: { email?: string | null; phone?: string | null }): T | undefined => (emailKey(row.email) && byEmail.get(emailKey(row.email))) || (phoneKey(row.phone) && byPhone.get(phoneKey(row.phone))) || undefined, byEmail, byPhone };
}

/** Group contacts that share an email or phone number (transitively). Only groups of 2+ are returned. */
export function findDuplicateGroups<T extends Matchable>(contacts: T[]): Array<{ reason: string; contacts: T[] }> {
  const parent = new Map<string, string>();
  const root = (id: string): string => { let r = id; while (parent.get(r) !== r) r = parent.get(r) as string; parent.set(id, r); return r; };
  const join = (a: string, b: string) => { const ra = root(a), rb = root(b); if (ra !== rb) parent.set(rb, ra); };
  contacts.forEach((contact) => parent.set(contact.id, contact.id));
  const seenEmail = new Map<string, string>(), seenPhone = new Map<string, string>();
  for (const contact of contacts) {
    const e = emailKey(contact.email), p = phoneKey(contact.phone);
    if (e) { const other = seenEmail.get(e); if (other) join(other, contact.id); else seenEmail.set(e, contact.id); }
    if (p) { const other = seenPhone.get(p); if (other) join(other, contact.id); else seenPhone.set(p, contact.id); }
  }
  const groups = new Map<string, T[]>();
  for (const contact of contacts) { const r = root(contact.id); groups.set(r, [...(groups.get(r) || []), contact]); }
  return [...groups.values()].filter((list) => list.length > 1).map((list) => {
    const emails = new Set(list.map((c) => emailKey(c.email)).filter(Boolean)), phones = new Set(list.map((c) => phoneKey(c.phone)).filter(Boolean));
    const sameEmail = emails.size > 0 && list.filter((c) => emailKey(c.email)).length > emails.size;
    const samePhone = phones.size > 0 && list.filter((c) => phoneKey(c.phone)).length > phones.size;
    return { reason: sameEmail && samePhone ? "Same email & phone" : sameEmail ? "Same email" : "Same phone", contacts: list };
  });
}

const FORMULA = /^[=@\t\r]|^[+\-](?![\d\s(])/; // "+353 87…" phones stay as they are; "=SUM(…)" / "+cmd" are neutralised
const csvCell = (value: unknown) => { let text = String(value ?? ""); if (FORMULA.test(text)) text = `'${text}`; return /[",\n\r]/.test(text) || text.startsWith("'") ? `"${text.replace(/"/g, '""')}"` : text; };

/** CSV text from rows of values (formula-looking cells are escaped so spreadsheets don't run them). */
export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
}
