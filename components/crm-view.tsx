"use client";
import { isTradeBusiness } from "@/lib/trade-wording";

import { prefetchPage } from "@/lib/view-prefetch";
import { appAlert, appConfirm, appPrompt } from "./app-dialog";
import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useFocusClient } from "@/lib/focus-client";
import { useSampleData } from "@/hooks/use-sample-data";
import { createCardDragFx, showFxError, type CardDragFx } from "@/lib/card-drag-fx";
import { BooksDock } from "./books-dock";
import { X as CloseX, Image as ImageIcon, CalendarPlus, Check, ArrowUpDown, Copy, Download, GitMerge, Upload, Ban, BellOff, Briefcase, Building2, Columns3, Factory, Filter, Footprints, Globe, Handshake, Mail, MapPin, Megaphone, MessageSquareText, MousePointerClick, NotebookPen, Pencil, Phone, Plus, Search, Send, Share2, SquareKanban, Tag, Trash2, UserRound, Users, Zap, type LucideIcon } from "lucide-react";
import { CrmNotesPanel, type CrmNote } from "@/components/crm-notes-panel";
import { ImportContactsModal, MergeDuplicatesModal, duplicateGroupsOf, exportContactsCsv } from "@/components/crm-contact-io";
import { currencySymbol, getDisplayCurrency } from "@/lib/display-currency";
import { clientCountry, clientCurrency, clientSamplePlaces } from "@/lib/client-locale";
import { EmailActionIcon, PhoneActionIcon, SmsActionIcon, toPhoneHref, toSmsHref, toWhatsAppNumber, WhatsAppActionIcon } from "@/components/contact-action-icons";
const QuickBook = lazy(() => import("./scheduling-view").then((m) => ({ default: m.QuickBook })));
const AiCallButton = lazy(() => import("./ai-agent-panel").then((m) => ({ default: m.AiCallButton })));
const blockCrmDragSelection = (event: Event) => event.preventDefault();

const timeAgo = (iso: string) => { const diff = Date.now() - Date.parse(iso); if (!Number.isFinite(diff)) return ""; const m = Math.round(diff / 60000), h = Math.round(diff / 3600000), d = Math.round(diff / 86400000); if (m < 1) return "just now"; if (m < 60) return `${m} min${m === 1 ? "" : "s"} ago`; if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`; if (d < 7) return `${d} day${d === 1 ? "" : "s"} ago`; if (d < 30) { const w = Math.round(d / 7); return `${w} week${w === 1 ? "" : "s"} ago`; } const mo = Math.round(d / 30); if (mo < 12) return `${mo} month${mo === 1 ? "" : "s"} ago`; const y = Math.round(d / 365); return `${y} year${y === 1 ? "" : "s"} ago`; };
const Ico = ({ icon: C, size = 15 }: { icon: LucideIcon; size?: number }) => <C className="crm-ico" size={size} strokeWidth={1.9} aria-hidden="true" />;
type Contact = { id: string; client_id?: string | null; first_name: string; last_name: string; email: string; phone: string; company: string; source: string; notes: string; created_at?: string; updated_at: string };
type Stage = { id: string; name: string; position: number; category: "open" | "won" | "lost" };
type Pipeline = { id: string; name: string; description: string; stages: Stage[] };
type Opportunity = { id: string; pipeline_id: string; stage_id: string; contact_id?: string | null; client_id?: string | null; title: string; value: number; currency: string; assigned_to?: string | null; expected_close_date?: string | null; notes: string; source?: string; project_type?: string; project_location?: string; sort_order?: number | null; first_name?: string; last_name?: string; email?: string; phone?: string; company?: string; stage_name?: string; photos?: string[]; updated_at: string };
type Flag = { kind: "contact" | "opportunity"; ref_id: string; flag: "spam" | "dnd" };
type SmartFilters = { search?: string; tags?: string[]; tagMode?: "any" | "all"; source?: string; dnd?: "" | "only" | "exclude"; spam?: "" | "only" | "exclude"; hasEmail?: boolean; hasPhone?: boolean };
type SmartList = { id: string; name: string; filters: SmartFilters };
type Payload = { tags?: Array<{ contact_id: string; tag: string }>; smartLists?: SmartList[]; flags?: Flag[]; contacts: Contact[]; pipelines: Pipeline[]; opportunities: Opportunity[]; activities: CrmNote[]; clients: Array<{ id: string; name: string; currency?: string; taxCountry?: string; website?: string; seoLocations?: string[]; company?: string; logo?: string; email?: string; phone?: string; contact?: string }>; staff: Array<{ id: string; name: string; avatar?: string }> };
type OpportunityDrag = { fx?: CardDragFx; id: string; pointerId: number; startX: number; startY: number; offsetX: number; offsetY: number; width: number; source: HTMLElement; preview?: HTMLElement; overStage?: HTMLElement; moved: boolean; removeListeners?: () => void };
type StageDrag = { id: string; pointerId: number; startX: number; startY: number; moved: boolean; overId: string; removeListeners?: () => void };
type DragPointEvent = Pick<PointerEvent, "pointerId" | "clientX" | "clientY" | "preventDefault" | "stopPropagation">;

const empty: Payload = { contacts: [], pipelines: [], opportunities: [], activities: [], clients: [], staff: [] };
// Cards dragged into a manual position keep it; new cards still arrive first.
const sortByCardOrder = <T extends { sort_order?: number | null }>(list: T[]) => [...list.filter((item) => item.sort_order == null), ...list.filter((item) => item.sort_order != null).sort((a, b) => (a.sort_order as number) - (b.sort_order as number))];
const SOURCE_OPTIONS = ["Google Search", "Google Ads", "Bing", "Microsoft Ads", "ChatGPT", "AI search", "Social Media", "Facebook", "Instagram", "Website form", "Referral", "Phone call", "Walk-in", "Client", "Manual"];
const sourceIcon = (source?: string | null): LucideIcon => { const text = String(source || "").toLowerCase(); return /google ads|ppc|paid/.test(text) ? MousePointerClick : /google|search|seo|organic/.test(text) ? Search : /social|facebook|instagram|tiktok|meta|linkedin/.test(text) ? Share2 : /website|form|estimate|web/.test(text) ? Globe : /referr|word of mouth/.test(text) ? Handshake : /phone|call/.test(text) ? Phone : /walk/.test(text) ? Footprints : /email/.test(text) ? Mail : /campaign|ad\b|ads\b/.test(text) ? Megaphone : /client/.test(text) ? Building2 : UserRound; };
const sourceLabel = (source?: string | null) => { const text = String(source || "manual").replace(/[_-]+/g, " ").trim(); return text ? text.charAt(0).toUpperCase() + text.slice(1) : "Manual"; };
const commaNumber = (raw: string) => { const [whole = "", ...rest] = raw.split("."); const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ","); return rest.length ? `${grouped}.${rest.join("")}` : grouped; };
// Money follows the account being viewed (e.g. £ for Apex Ink), else the agency's display currency.
let ACCOUNT_CURRENCY = "";
const accountCurrency = () => ACCOUNT_CURRENCY || getDisplayCurrency();
const money = (value: number, _currency?: string) => new Intl.NumberFormat("en-IE", { style: "currency", currency: accountCurrency(), maximumFractionDigits: 0 }).format(Number(value) || 0);
const accountSymbol = () => currencySymbol(accountCurrency());
// Pipeline source filter groups (same channels as the Dashboard "Leads by source" and client reports).
const SOURCE_GROUPS = ["Google Ads", "Microsoft Ads", "ChatGPT", "AI search", "Google search", "Bing", "Website form", "Social", "WhatsApp", "Referral", "Phone / walk-in", "Manual / other"];
const sourceGroup = (raw?: string | null) => { const t = String(raw || "").toLowerCase(); return /chatgpt/.test(t) ? "ChatGPT" : /ai search|perplexity|copilot|gemini|claude/.test(t) ? "AI search" : /microsoft ads|bing ads/.test(t) ? "Microsoft Ads" : /google ads|ppc|paid/.test(t) ? "Google Ads" : /\bbing\b/.test(t) ? "Bing" : /google|organic|seo/.test(t) ? "Google search" : /whatsapp/.test(t) ? "WhatsApp" : /website|form|estimate|site/.test(t) ? "Website form" : /facebook|instagram|social|meta|tiktok/.test(t) ? "Social" : /referr|word of mouth/.test(t) ? "Referral" : /phone|call|walk/.test(t) ? "Phone / walk-in" : "Manual / other"; };

function QuickContactActions({ name, email, phone, subject, dnd, onClearDnd }: { name: string; email: string; phone: string; subject: string; dnd: boolean; onClearDnd?: () => void }) {
  if (dnd) return <button type="button" className="crm-card-icon crm-dnd-badge" title="Do not disturb is on. Click to allow contact again." aria-label={`Turn off do not disturb for ${name}`} onClick={onClearDnd}><Ico icon={BellOff} /> DND</button>;
  const wa = toWhatsAppNumber(phone);
  return <>
    {phone && <a className="crm-card-icon crm-quick-call" href={toPhoneHref(phone)} title={`Call ${phone}`} aria-label={`Call ${name}`}><PhoneActionIcon className="crm-contact-inline-icon" /></a>}
    {phone && <a className="crm-card-icon crm-quick-sms" href={toSmsHref(phone)} title={`Text ${phone}`} aria-label={`Send SMS to ${name}`}><SmsActionIcon className="crm-contact-inline-icon" /></a>}
    {email && <a className="crm-card-icon crm-quick-email" href={`mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}`} title={`Email ${email}`} aria-label={`Email ${name}`}><EmailActionIcon className="crm-contact-inline-icon" /></a>}
    {phone && wa && <a className="crm-card-icon whatsapp" href={`https://wa.me/${wa}?text=${encodeURIComponent(`Hi ${name}, `)}`} target="_blank" rel="noreferrer" title={`WhatsApp ${phone}`} aria-label={`WhatsApp ${name}`}><WhatsAppActionIcon className="crm-contact-inline-icon" /></a>}
  </>;
}

// Short project facts pulled from a website-form note (job, answers, timing, property, location, rough estimate).
/** Photo URLs attached to a lead (website-form uploads, media links) — shared by the card strip and the details gallery. */
const LEAD_IMAGE_RE = /https?:\/\/[^\s"'<>]+?(?:\/api\/site-lead-photo\?key=[^\s"'<>]+|\.(?:jpe?g|png|webp|gif)(?:\?[^\s"'<>]*)?)|\/media\/[^\s"'<>]+\.(?:jpe?g|png|webp|gif)/gi;
const leadImageCache = new Map<string, string[]>();
function leadImages(notes?: string | null): string[] {
  const text = notes || "";
  if (!text) return [];
  const hit = leadImageCache.get(text);
  if (hit) return hit;
  const found = [...new Set(text.match(LEAD_IMAGE_RE) || [])];
  if (leadImageCache.size > 500) leadImageCache.clear();
  leadImageCache.set(text, found);
  return found;
}
const photosOf = (item: { photos?: string[]; notes?: string | null }) => (item.photos?.length ? item.photos : leadImages(item.notes));
const HIDDEN_FACTS = /^(name|phone|email|photos?|photo \d+|source|page|details|description|job|service|project)$/i;
/** The customer's own words from a website lead note ("Details:" block), for the card and the details pop-up. */
function leadDetails(notes?: string | null): string {
  const m = (notes || "").match(/\n(?:Description|Details):\n([\s\S]*?)(?:\n\n|$)/);
  return m ? m[1].trim() : "";
}
function projectFacts(notes?: string | null): Array<[string, string]> {
  if (!notes) return [];
  const out: Array<[string, string]> = [];
  for (const line of notes.split("\n")) {
    const m = line.match(/^([A-Za-z][\w .?/&-]{1,28}):\s+(.+)$/);
    if (!m || HIDDEN_FACTS.test(m[1].trim())) continue;
    out.push([m[1].trim().replace(/\?$/, ""), m[2].trim()]);
    if (out.length >= 6) break;
  }
  return out;
}

// Last CRM payload per sub-account, kept for this browser tab so reopening the CRM paints instantly while fresh data loads.
const crmCache = new Map<string, Payload>();
// The client→CRM card sync is idempotent: run it at most every 5 minutes, not on every Leads visit.
let crmClientsSyncedAt = 0;

export type LeadsTab = "Pipeline" | "Contacts" | "Conversations" | "Media" | "Outreach";
export function CrmView({ onOpenClient, scopeClientId = "", conversations, initialTab = "Pipeline", onOpenClients, onOpenLeadFactory, outreach, media, onTabChange }: { media?: ReactNode; onOpenClient: (clientId: string) => void; scopeClientId?: string; conversations?: ReactNode; onOpenClients?: () => void; onOpenLeadFactory?: () => void; initialTab?: LeadsTab; outreach?: ReactNode; onTabChange?: (tab: LeadsTab) => void }) {
  const [realData, setDataState] = useState<Payload>(() => crmCache.get(scopeClientId || "agency") || empty);
  const setData = useCallback((next: Payload | ((current: Payload) => Payload)) => setDataState((current) => { const value = typeof next === "function" ? (next as (c: Payload) => Payload)(current) : next; crmCache.set(scopeClientId || "agency", value); return value; }), [scopeClientId]);
  // "Sample data" on: demo leads spread across this account's pipeline stages (nothing is saved).
  const [sampleOn] = useSampleData();
  const [sampleMoves, setSampleMoves] = useState<Record<string, string>>({});
  const [sampleGone, setSampleGone] = useState<string[]>([]);
  const sampleGallery = useSampleGallery(scopeClientId, sampleOn);
  // Phones: one stage at a time, swipe left/right between stages (snap scrolling), pills show where you are.
  const kanbanRef = useRef<HTMLDivElement | null>(null);
  const [phoneStage, setPhoneStage] = useState(0);
  const phoneStageRef = useRef(0);
  const onKanbanScroll = useCallback(() => {
    const el = kanbanRef.current; if (!el || el.scrollWidth <= el.clientWidth + 4) return;
    const first = el.firstElementChild as HTMLElement | null; const width = first ? first.getBoundingClientRect().width + 10 : el.clientWidth;
    const index = Math.max(0, Math.round(el.scrollLeft / Math.max(1, width)));
    if (index !== phoneStageRef.current) { phoneStageRef.current = index; setPhoneStage(index); try { navigator.vibrate?.(8); } catch { /* not supported */ } }
  }, []);
  const goPhoneStage = useCallback((index: number) => {
    const el = kanbanRef.current; const target = el?.children[index] as HTMLElement | undefined;
    if (el && target) el.scrollTo({ left: el.scrollLeft + target.getBoundingClientRect().left - el.getBoundingClientRect().left, behavior: "smooth" });
    phoneStageRef.current = index; setPhoneStage(index);
  }, []);
  // Money on this board follows the account being viewed (24 Nov).
  { const c = realData.clients.find((x) => x.id === scopeClientId) || (scopeClientId ? realData.clients[0] : undefined); ACCOUNT_CURRENCY = scopeClientId && c ? clientCurrency({ ...c, tax: { country: c.taxCountry } }, getDisplayCurrency()) : ""; }
  const data = useMemo(() => sampleOn ? withSampleLeads(realData, scopeClientId, sampleMoves, sampleGone, sampleGallery) : realData, [sampleOn, realData, scopeClientId, sampleMoves, sampleGone, sampleGallery]);
  const [tab, setTabState] = useState<LeadsTab>((initialTab === "Conversations" && !conversations) || (initialTab === "Outreach" && !outreach) || (initialTab === "Media" && !media) ? "Pipeline" : initialTab);
  const setTab = (next: LeadsTab) => { setTabState(next); onTabChange?.(next); };
  const crmTab = tab === "Pipeline" || tab === "Contacts";
  // "Ask AI" bar → new lead: opens the New opportunity form pre-filled.
  const [aiPrefill, setAiPrefill] = useState<Record<string, string>>({});
  useEffect(() => {
    const open = (detail: Record<string, string>) => { setAiPrefill(detail); setTab("Pipeline"); setModal("opportunity"); };
    const pending = (window as unknown as { __f2bCrmPrefill?: Record<string, string> }).__f2bCrmPrefill;
    if (pending) { (window as unknown as { __f2bCrmPrefill?: Record<string, string> }).__f2bCrmPrefill = undefined; window.setTimeout(() => open(pending), 300); }
    const on = (event: Event) => open((event as CustomEvent).detail || {});
    window.addEventListener("f2b-crm-prefill", on);
    return () => window.removeEventListener("f2b-crm-prefill", on);
  }, []);
  const [pipelineId, setPipelineId] = useState("");
  const [search, setSearch] = useState("");
  const [mSearchOpen, setMSearchOpen] = useState(false); // phones: search opens from an icon beside New opportunity
  const [clientFilterState, setClientFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  useFocusClient(setClientFilter, !scopeClientId);
  // When a client sub-account is selected the server already returns only that client's pipelines, deals and contacts.
  const clientFilter = scopeClientId ? "" : clientFilterState;
  const [modal, setModal] = useState<"contact" | "contact-details" | "opportunity" | "opportunity-edit" | "opportunity-notes" | "pipeline" | "stage" | "edit-stage" | "delete-stage" | "" > ("");
  const [editingContact, setEditingContact] = useState<Contact | null>(null);
  const [editingStage, setEditingStage] = useState<Stage | null>(null);
  const [viewingContact, setViewingContact] = useState<Opportunity | null>(null);
  const [editingOpp, setEditingOpp] = useState<Opportunity | null>(null);
  const [detailId, setDetailId] = useState("");
  const [stagePickId, setStagePickId] = useState("");
  const [lightbox, setLightbox] = useState<{ images: string[]; index: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [valueEditId, setValueEditId] = useState("");
  const [valueDraft, setValueDraft] = useState("");
  const [draggingId, setDraggingId] = useState("");
  const [droppedId, setDroppedId] = useState("");
  const [dropAction, setDropAction] = useState<"" | "spam" | "dnd">("");
  const [notice, setNotice] = useState<{ text: string; undo?: () => void } | null>(null);
  const [bookFor, setBookFor] = useState<{ clientId: string; prefill: { name?: string; phone?: string; email?: string; notes?: string; images?: string[] } } | null>(null);
  const [selectedContactIds, setSelectedContactIds] = useState<string[]>([]);
  const [contactFilters, setContactFilters] = useState<SmartFilters>({});
  const [contactSort, setContactSort] = useState<"created-desc" | "created-asc" | "name-asc" | "name-desc" | "activity-desc">("created-desc");
  // Contacts table pages (26 Nov): big accounts (e.g. Lea MUA ~2.5k from GHL) render 50 rows at a time so the table stays fast and fits the frame.
  const [contactPage, setContactPage] = useState(0);
  const [contactPageSize, setContactPageSize] = useState(50);
  const [showContactFilters, setShowContactFilters] = useState(false);
  const [notesContact, setNotesContact] = useState<Contact | null>(null);
  const [contactCols, setContactCols] = useState<Record<string, boolean>>({ phone: true, email: true, company: true, client: true, created: true, activity: true, tags: true, source: false });
  const [showColPicker, setShowColPicker] = useState(false);
  const [activeListId, setActiveListId] = useState("");
  const [bulkTag, setBulkTag] = useState("");
  const [workflows, setWorkflows] = useState<Array<{ id: string; name: string; status: string }>>([]);
  const [bulkWorkflow, setBulkWorkflow] = useState("");
  useEffect(() => { let off = false; fetch(`/api/crm-automations?scope=${encodeURIComponent(scopeClientId)}`, { cache: "no-store" }).then((r) => r.json()).then((j) => { if (!off && Array.isArray(j?.automations)) setWorkflows(j.automations.map((a: { id: string; name: string; status: string }) => ({ id: a.id, name: a.name, status: a.status }))); }).catch(() => undefined); return () => { off = true; }; }, [scopeClientId]);
  const enrollSelected = async (ids: string[]) => {
    if (!bulkWorkflow) return;
    setError("");
    try {
      const response = await fetch("/api/crm-automations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "enroll", scope: scopeClientId, id: bulkWorkflow, contactIds: ids }) });
      const result = await response.json() as { error?: string; added?: number; skipped?: number };
      if (!response.ok) throw new Error(result.error || "Could not add contacts to the workflow.");
      setNotice({ text: `Added ${result.added} contact(s) to “${workflows.find((w) => w.id === bulkWorkflow)?.name || "workflow"}”.${result.skipped ? ` ${result.skipped} skipped (other account).` : ""} It starts within 5 minutes.` });
      setBulkWorkflow("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not add contacts to the workflow."); }
  };
  const [tagDraft, setTagDraft] = useState("");
  const [draggingStageId, setDraggingStageId] = useState("");
  const [stageDropTargetId, setStageDropTargetId] = useState("");
  const dragRef = useRef<OpportunityDrag | null>(null);
  const stageDragRef = useRef<StageDrag | null>(null);
  useEffect(() => {
    const clearDragSelection = () => document.removeEventListener("selectstart", blockCrmDragSelection, true);
    window.addEventListener("blur", clearDragSelection);
    document.addEventListener("pointercancel", clearDragSelection, true);
    return () => {
      window.removeEventListener("blur", clearDragSelection);
      document.removeEventListener("pointercancel", clearDragSelection, true);
      clearDragSelection();
    };
  }, []);

  const load = useCallback(async () => {
    const params = new URLSearchParams(); params.set("clientId", scopeClientId || "agency");
    const response = await fetch(`/api/crm?${params}`, { cache: "no-store" });
    const result = await response.json() as Payload & { error?: string };
    if (!response.ok) throw new Error(result.error || "CRM could not be loaded.");
    setData(result); setPipelineId((current: string) => result.pipelines.some((item) => item.id === current) ? current : result.pipelines[0]?.id || "");
  }, [scopeClientId, setData]);
  const syncedRef = useRef(false);
  useEffect(() => {
    let current = true;
    const params = new URLSearchParams(); params.set("clientId", scopeClientId || "agency");
    const cached = crmCache.get(scopeClientId || "agency");
    if (cached) setPipelineId((selected: string) => cached.pipelines.some((item) => item.id === selected) ? selected : cached.pipelines[0]?.id || "");
    const apply = (result: Payload) => { if (current) { setData(result); setPipelineId((selected: string) => result.pipelines.some((item) => item.id === selected) ? selected : result.pipelines[0]?.id || ""); } };
    // Load straight away; the one-off client sync runs alongside and only triggers a reload if it actually added cards.
    fetch(`/api/crm?${params}`, { cache: "no-store" }).then(async (response) => {
      const result = await response.json() as Payload & { error?: string };
      if (!response.ok) throw new Error(result.error || "CRM could not be loaded.");
      apply(result);
    }).catch((reason) => { if (current) setError(reason instanceof Error ? reason.message : "CRM could not be loaded."); });
    if (!syncedRef.current && Date.now() - crmClientsSyncedAt > 5 * 60_000) {
      syncedRef.current = true; crmClientsSyncedAt = Date.now();
      fetch("/api/crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "syncClients" }) })
        .then((response) => response.json()).then((sync: { created?: number }) => { if (current && Number(sync?.created) > 0) void load().catch(() => undefined); })
        .catch(() => { /* sync is best-effort */ });
    }
    return () => { current = false; };
  }, [scopeClientId, setData, load]);

  // Suggestions for "Project type": the client's services plus types already used on cards.
  const projectTypeList = (clientId?: string | null) => {
    const client = data.clients.find((item) => item.id === clientId) as { services?: Array<{ name?: string }> } | undefined;
    const options = [...new Set([...(client?.services || []).map((service) => String(service.name || "").trim()), ...data.opportunities.map((item) => String(item.project_type || "").trim())].filter(Boolean))].slice(0, 60);
    return <datalist id="crm-project-types">{options.map((option) => <option key={option} value={option} />)}</datalist>;
  };
  const save = async (payload: Record<string, unknown>) => {
    setBusy(true); setError("");
    try { const response = await fetch("/api/crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }); const result = await response.json() as { error?: string }; if (!response.ok) throw new Error(result.error || "Could not save this CRM change."); await load(); setModal(""); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save this CRM change."); }
    finally { setBusy(false); }
  };

  const flagSet = useMemo(() => new Set((data.flags || []).map((entry) => `${entry.kind}|${entry.ref_id}|${entry.flag}`)), [data.flags]);
  const notesByOpportunity = useMemo(() => { const map = new Map<string, number>(); data.activities.forEach((note) => { if (note.opportunity_id) map.set(note.opportunity_id, (map.get(note.opportunity_id) || 0) + 1); }); return map; }, [data.activities]);
  const searchText = useDeferredValue(search.trim().toLowerCase());
  const pipeline = data.pipelines.find((item) => item.id === pipelineId) || data.pipelines[0];
  const viewingClient = data.clients.find((client) => client.id === viewingContact?.client_id);
  const opportunities = useMemo(() => data.opportunities.filter((item) => (!pipeline || item.pipeline_id === pipeline.id) && (!clientFilter || item.client_id === clientFilter) && (!sourceFilter || sourceGroup(item.source) === sourceFilter) && !flagSet.has(`opportunity|${item.id}|spam`) && (!searchText || [item.title, item.first_name, item.last_name, item.email, item.company].some((value) => String(value || "").toLowerCase().includes(searchText)))), [data.opportunities, flagSet, pipeline, clientFilter, searchText, sourceFilter]);
  const tagsByContact = useMemo(() => { const map = new Map<string, string[]>(); (data.tags || []).forEach((row) => map.set(row.contact_id, [...(map.get(row.contact_id) || []), row.tag])); return map; }, [data.tags]);
  const allTags = useMemo(() => [...new Set((data.tags || []).map((row) => row.tag))].sort(), [data.tags]);
  const allSources = useMemo(() => [...new Set(data.contacts.map((item) => item.source).filter(Boolean))].sort(), [data.contacts]);
  const visibleContacts = useMemo(() => {
    const f = contactFilters, q = (f.search || "").trim().toLowerCase(), flagged = (id: string, flag: Flag["flag"]) => flagSet.has(`contact|${id}|${flag}`);
    return data.contacts.filter((item) => {
      if (clientFilter && item.client_id !== clientFilter) return false;
      if (searchText && ![item.first_name, item.last_name, item.email, item.company, item.phone].some((value) => String(value || "").toLowerCase().includes(searchText))) return false;
      if (q && ![item.first_name, item.last_name, item.email, item.company, item.phone, item.notes].some((value) => String(value || "").toLowerCase().includes(q))) return false;
      const tags = tagsByContact.get(item.id) || [];
      if (f.tags?.length && !(f.tagMode === "all" ? f.tags.every((tag) => tags.includes(tag)) : f.tags.some((tag) => tags.includes(tag)))) return false;
      if (f.source && item.source !== f.source) return false;
      if (f.dnd === "only" && !flagged(item.id, "dnd")) return false;
      if (f.dnd === "exclude" && flagged(item.id, "dnd")) return false;
      if (f.spam === "only" && !flagged(item.id, "spam")) return false;
      if (f.spam === "exclude" && flagged(item.id, "spam")) return false;
      if (f.hasEmail && !item.email) return false;
      if (f.hasPhone && !item.phone) return false;
      return true;
    });
  }, [data.contacts, flagSet, clientFilter, searchText, contactFilters, tagsByContact]);
  const lastActivityByContact = useMemo(() => { const map = new Map<string, string>(); const bump = (id: string | null | undefined, at: string | undefined) => { if (!id || !at) return; const prev = map.get(id); if (!prev || at > prev) map.set(id, at); }; const oppContact = new Map<string, string>(); data.opportunities.forEach((item) => { bump(item.contact_id, item.updated_at); if (item.contact_id) oppContact.set(item.id, item.contact_id); }); data.activities.forEach((note) => { bump(note.contact_id, note.created_at); if (note.opportunity_id) bump(oppContact.get(note.opportunity_id), note.created_at); }); return map; }, [data.activities, data.opportunities]);
  const sortedContacts = useMemo(() => { const name = (c: Contact) => ([c.first_name, c.last_name].filter(Boolean).join(" ") || c.company || c.email || "").toLowerCase(); const created = (c: Contact) => c.created_at || c.updated_at || ""; const list = [...visibleContacts]; list.sort((a, b) => contactSort === "name-asc" ? name(a).localeCompare(name(b)) : contactSort === "name-desc" ? name(b).localeCompare(name(a)) : contactSort === "created-asc" ? created(a).localeCompare(created(b)) : contactSort === "activity-desc" ? (lastActivityByContact.get(b.id) || "").localeCompare(lastActivityByContact.get(a.id) || "") : created(b).localeCompare(created(a))); return list; }, [visibleContacts, contactSort, lastActivityByContact]);
  const hasContactFilters = Boolean(contactFilters.search || contactFilters.tags?.length || contactFilters.source || contactFilters.dnd || contactFilters.spam || contactFilters.hasEmail || contactFilters.hasPhone);
  const visibleContactIds = useMemo(() => new Set(visibleContacts.map((item) => item.id)), [visibleContacts]);
  const contactPages = Math.max(1, Math.ceil(sortedContacts.length / contactPageSize));
  const contactPageSafe = Math.min(contactPage, contactPages - 1);
  const pagedContacts = useMemo(() => sortedContacts.slice(contactPageSafe * contactPageSize, (contactPageSafe + 1) * contactPageSize), [sortedContacts, contactPageSafe, contactPageSize]);
  useEffect(() => { setContactPage(0); }, [contactFilters, contactSort, activeListId, scopeClientId]);
  const selectedVisible = selectedContactIds.filter((id) => visibleContactIds.has(id));
  // Import / export / duplicates (24 Nov) — always on the real contacts, never sample data.
  const [ioModal, setIoModal] = useState<"" | "import" | "dupes" | "merge-selected">("");
  const duplicateGroups = useMemo(() => duplicateGroupsOf(realData.contacts), [realData.contacts]);
  const duplicateIds = useMemo(() => new Set(duplicateGroups.flatMap((g) => g.contacts.map((c) => c.id))), [duplicateGroups]);
  const oppCountByContact = useMemo(() => { const m = new Map<string, number>(); realData.opportunities.forEach((o) => { if (o.contact_id) m.set(o.contact_id, (m.get(o.contact_id) || 0) + 1); }); return m; }, [realData.opportunities]);
  const accountName = scopeClientId ? (realData.clients.find((c) => c.id === scopeClientId)?.name || "client") : "agency";
  const exportContacts = () => {
    const ids = new Set(selectedVisible); const list = (ids.size ? sortedContacts.filter((c) => ids.has(c.id)) : sortedContacts).filter((c) => !c.id.startsWith("sample-"));
    if (!list.length) { setNotice({ text: "No contacts to export." }); return; }
    exportContactsCsv(list, tagsByContact, realData.clients, accountName, !scopeClientId);
    setNotice({ text: `Exported ${list.length} contact${list.length === 1 ? "" : "s"}${ids.size ? " (selected)" : hasContactFilters || searchText ? " (current filter)" : ""}.` });
  };
  const selectedForMerge = realData.contacts.filter((c) => selectedVisible.includes(c.id));
  const canMergeSelected = selectedForMerge.length >= 2 && selectedForMerge.length <= 20 && new Set(selectedForMerge.map((c) => c.client_id || "")).size === 1;
  const bulk = async (payload: Record<string, unknown>, message: string) => {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const result = await response.json().catch(() => ({})) as { error?: string; count?: number };
      if (!response.ok) throw new Error(result.error || "Could not update these contacts.");
      await load(); setNotice({ text: message.replace("{n}", String(result.count ?? "")) }); return true;
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update these contacts."); return false; }
    finally { setBusy(false); }
  };
  const deleteContacts = async (ids: string[]) => {
    if (!ids.length || !(await appConfirm(`Delete ${ids.length} contact${ids.length === 1 ? "" : "s"}? Their notes and tags are removed and any pipeline cards are unlinked. This cannot be undone.`))) return;
    if (await bulk({ action: "deleteContacts", ids }, "{n} contact(s) deleted.")) setSelectedContactIds((current) => current.filter((id) => !ids.includes(id)));
  };
  const applySmartList = (list?: SmartList) => { setActiveListId(list?.id || ""); setContactFilters(list ? { ...list.filters } : {}); setSelectedContactIds([]); };
  // Add a tag to one or more contacts (from a lead card or the contacts table).
  const addTagTo = async (ids: string[]) => {
    const tag = (await appPrompt(`Add a tag${ids.length > 1 ? ` to ${ids.length} contacts` : ""}${allTags.length ? `\nExisting: ${allTags.slice(0, 12).join(", ")}` : ""}`, ""))?.trim();
    if (!tag) return;
    await bulk({ action: "tagContacts", ids, tag, on: true }, `Tag “${tag}” added.`);
  };
  // Groups: a group is a tag plus a saved list tab for it, so the group shows up next to "All".
  const addToGroup = async (ids: string[]) => {
    const groups = (data.smartLists || []).filter((list) => (list.filters?.tags || []).length === 1 && list.filters?.tags?.[0]?.toLowerCase() === list.name.toLowerCase()).map((list) => list.name);
    const name = (await appPrompt(`Add ${ids.length} contact${ids.length === 1 ? "" : "s"} to a group${groups.length ? `\nYour groups: ${groups.join(", ")}` : "\nType a new group name to create it."}`, groups[0] || ""))?.trim().slice(0, 40);
    if (!name) return;
    const ok = await bulk({ action: "tagContacts", ids, tag: name, on: true }, `Added {n} contact(s) to “${name}”.`);
    if (ok && !(data.smartLists || []).some((list) => list.name.toLowerCase() === name.toLowerCase())) {
      await fetch("/api/crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "saveSmartList", id: "", name, filters: { tags: [name] } }) });
      await load();
    }
  };
  const saveSmartList = async () => {
    const current = data.smartLists?.find((item) => item.id === activeListId);
    const name = (await appPrompt(current ? "Update this smart list's name" : "Name this smart list", current?.name || ""));
    if (!name?.trim()) return;
    setError("");
    const response = await fetch("/api/crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "saveSmartList", id: current?.id || "", name: name.trim(), filters: contactFilters }) });
    const result = await response.json().catch(() => ({})) as { error?: string; id?: string };
    if (!response.ok) { setError(result.error || "Could not save this smart list."); return; }
    await load(); if (result.id) setActiveListId(result.id);
  };
  const deleteSmartList = async (list: SmartList) => {
    if (!(await appConfirm(`Delete the smart list “${list.name}”? Contacts are not affected.`))) return;
    await fetch("/api/crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "deleteSmartList", id: list.id }) });
    await load(); applySmartList();
  };
  const personName = (item: Opportunity) => [item.first_name, item.last_name].filter(Boolean).join(" ") || item.email || "No contact linked";
  const hasFlag = (kind: Flag["kind"], id: string | null | undefined, flag: Flag["flag"]) => Boolean(id) && flagSet.has(`${kind}|${id}|${flag}`);
  const setFlag = async (kind: Flag["kind"], id: string, flag: Flag["flag"], on: boolean) => {
    setError("");
    const apply = (value: boolean) => setData((current) => ({ ...current, flags: [...(current.flags || []).filter((entry) => !(entry.kind === kind && entry.ref_id === id && entry.flag === flag)), ...(value ? [{ kind, ref_id: id, flag }] : [])] }));
    apply(on);
    try {
      const response = await fetch("/api/crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setFlag", kind, refId: id, flag, on }) });
      const result = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not update this contact.");
      return true;
    } catch (reason) { apply(!on); setError(reason instanceof Error ? reason.message : "Could not update this contact."); return false; }
  };
  const markSpam = async (item: Opportunity, on: boolean) => {
    const ok = await setFlag("opportunity", item.id, "spam", on);
    if (ok && item.contact_id) await setFlag("contact", item.contact_id, "spam", on);
    // Spam always switches do-not-disturb on (undo switches it back off).
    if (ok) await setFlag(item.contact_id ? "contact" : "opportunity", item.contact_id || item.id, "dnd", on);
    if (ok && on) setNotice({ text: `“${item.title}” marked as spam and removed from the pipeline.`, undo: () => { setNotice(null); void markSpam(item, false); } });
  };
  const markDnd = async (item: Opportunity, on: boolean) => {
    const ok = await setFlag(item.contact_id ? "contact" : "opportunity", item.contact_id || item.id, "dnd", on);
    if (ok && on) setNotice({ text: `Do not disturb is on for “${item.title}”.`, undo: () => { setNotice(null); void markDnd(item, false); } });
  };
  const itemDnd = (item: Opportunity) => hasFlag("contact", item.contact_id, "dnd") || hasFlag("opportunity", item.id, "dnd");

  const moveOpportunity = async (id: string, stageId: string) => {
    if (id.startsWith("sample-")) { setSampleMoves((m) => ({ ...m, [id]: stageId })); return; }
    const previousStage = data.opportunities.find((item) => item.id === id)?.stage_id;
    if (!previousStage || previousStage === stageId) return;
    setError("");
    setData((current) => ({ ...current, opportunities: current.opportunities.map((item) => item.id === id ? { ...item, stage_id: stageId, updated_at: new Date().toISOString() } : item) }));
    try {
      const response = await fetch("/api/crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "moveOpportunity", id, stageId }) });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not move this opportunity.");
    } catch (reason) {
      setData((current) => ({ ...current, opportunities: current.opportunities.map((item) => item.id === id && item.stage_id === stageId ? { ...item, stage_id: previousStage } : item) }));
      setError(reason instanceof Error ? reason.message : "Could not move this opportunity.");
    }
  };
  const deleteOpportunity = async (item: Opportunity) => {
    if (!(await appConfirm(`Delete “${item.title}”? This removes the card and its notes and cannot be undone.`))) return;
    if (item.id.startsWith("sample-")) { setSampleGone((g) => [...g, item.id]); return; }
    const snapshot = data;
    setError("");
    setData((current) => ({ ...current, opportunities: current.opportunities.filter((entry) => entry.id !== item.id), activities: current.activities.filter((note) => note.opportunity_id !== item.id) }));
    try {
      const response = await fetch("/api/crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "deleteOpportunity", id: item.id }) });
      const result = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not delete this opportunity.");
    } catch (reason) {
      setData(snapshot);
      setError(reason instanceof Error ? reason.message : "Could not delete this opportunity.");
    }
  };
  const saveCardOrder = async (ids: string[]) => {
    const rank = new Map(ids.map((id, index) => [id, index] as const));
    setData((current) => ({ ...current, opportunities: current.opportunities.map((entry) => rank.has(entry.id) ? { ...entry, sort_order: rank.get(entry.id) } : entry) }));
    try {
      const response = await fetch("/api/crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reorderOpportunities", ids }) });
      if (!response.ok) { const result = await response.json().catch(() => ({})) as { error?: string }; throw new Error(result.error || "Could not save the card order."); }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the card order.");
    }
  };
  const saveOpportunityValue = async (item: Opportunity) => {
    const parsed = Number(valueDraft.replace(/[^0-9.]/g, "") || "0");
    setValueEditId("");
    if (!Number.isFinite(parsed) || parsed < 0 || parsed === Number(item.value || 0)) return;
    const previous = item.value;
    setError("");
    setData((current) => ({ ...current, opportunities: current.opportunities.map((entry) => entry.id === item.id ? { ...entry, value: parsed, source: entry.source === "website estimate" ? "website form" : entry.source, updated_at: new Date().toISOString() } : entry) }));
    try {
      const response = await fetch("/api/crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "updateOpportunityValue", id: item.id, value: parsed }) });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not update the value.");
    } catch (reason) {
      setData((current) => ({ ...current, opportunities: current.opportunities.map((entry) => entry.id === item.id ? { ...entry, value: previous, source: item.source } : entry) }));
      setError(reason instanceof Error ? reason.message : "Could not update the value.");
    }
  };

  const updateOpportunityMeta = async (item: Opportunity, patch: { assigned_to?: string | null; expected_close_date?: string | null }) => {
    const previous = { assigned_to: item.assigned_to, expected_close_date: item.expected_close_date };
    setError("");
    setData((current) => ({ ...current, opportunities: current.opportunities.map((entry) => entry.id === item.id ? { ...entry, ...patch, updated_at: new Date().toISOString() } : entry) }));
    try {
      const response = await fetch("/api/crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "updateOpportunityMeta", id: item.id, assignedTo: Object.hasOwn(patch, "assigned_to") ? patch.assigned_to || "" : item.assigned_to || "", expectedCloseDate: Object.hasOwn(patch, "expected_close_date") ? patch.expected_close_date || "" : item.expected_close_date || "" }) });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not update this opportunity.");
    } catch (reason) {
      setData((current) => ({ ...current, opportunities: current.opportunities.map((entry) => entry.id === item.id ? { ...entry, ...previous } : entry) }));
      setError(reason instanceof Error ? reason.message : "Could not update this opportunity.");
    }
  };

  const swapStages = async (stage: Stage, other: Stage) => {
    if (!pipeline) return;
    setError("");
    const original = pipeline.stages;
    const next = [...original];
    const from = next.findIndex((item) => item.id === stage.id), to = next.findIndex((item) => item.id === other.id);
    if (from < 0 || to < 0) return;
    [next[from], next[to]] = [next[to], next[from]];
    setData((current) => ({ ...current, pipelines: current.pipelines.map((item) => item.id === pipeline.id ? { ...item, stages: next.map((entry, position) => ({ ...entry, position })) } : item) }));
    try {
      const response = await fetch("/api/crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "swapStages", pipelineId: pipeline.id, stageId: stage.id, otherStageId: other.id }) });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not reorder these stages.");
    } catch (reason) {
      setData((current) => ({ ...current, pipelines: current.pipelines.map((item) => item.id === pipeline.id ? { ...item, stages: original } : item) }));
      setError(reason instanceof Error ? reason.message : "Could not reorder these stages.");
    }
  };

  const reorderStages = async (sourceId: string, targetId: string) => {
    if (!pipeline || !sourceId || sourceId === targetId) return;
    const original = pipeline.stages;
    const next = [...original];
    const from = next.findIndex((item) => item.id === sourceId);
    const to = next.findIndex((item) => item.id === targetId);
    if (from < 0 || to < 0) return;
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    const ordered = next.map((entry, position) => ({ ...entry, position }));
    setData((current) => ({ ...current, pipelines: current.pipelines.map((item) => item.id === pipeline.id ? { ...item, stages: ordered } : item) }));
    setError("");
    try {
      const response = await fetch("/api/crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reorderStages", pipelineId: pipeline.id, stageIds: ordered.map((entry) => entry.id) }) });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not reorder these stages.");
    } catch (reason) {
      setData((current) => ({ ...current, pipelines: current.pipelines.map((item) => item.id === pipeline.id ? { ...item, stages: original } : item) }));
      setError(reason instanceof Error ? reason.message : "Could not reorder these stages.");
    }
  };

  const beginStagePointerDrag = (event: ReactPointerEvent<HTMLButtonElement>, stageId: string) => {
    if (event.button !== 0 || stageDragRef.current) return;
    event.preventDefault();
    const drag: StageDrag = { id: stageId, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false, overId: "" };
    stageDragRef.current = drag;
    // Lift the whole column like a card: a floating copy follows the pointer and tilts with the movement.
    const sourceEl = event.currentTarget.closest<HTMLElement>(".crm-stage");
    const sourceRect = sourceEl?.getBoundingClientRect();
    const grabX = sourceRect ? event.clientX - sourceRect.left : 0, grabY = sourceRect ? event.clientY - sourceRect.top : 0;
    let ghost: HTMLElement | null = null, lastX = event.clientX, tilt = 0, settle = 0;
    const placeGhost = (x: number, y: number) => {
      if (!ghost) return;
      tilt = Math.max(-7, Math.min(7, tilt * 0.75 + (x - lastX) * 0.6)); lastX = x;
      ghost.style.left = `${x - grabX}px`; ghost.style.top = `${y - grabY}px`;
      ghost.style.transform = `rotate(${tilt.toFixed(2)}deg) scale(1.03)`;
      window.clearTimeout(settle); settle = window.setTimeout(() => { if (ghost) { tilt = 0; ghost.style.transform = "rotate(0deg) scale(1.03)"; } }, 90);
      const board = sourceEl?.closest<HTMLElement>(".crm-kanban");
      if (board) { const b = board.getBoundingClientRect(); if (x > b.right - 60) board.scrollLeft += 18; else if (x < b.left + 60) board.scrollLeft -= 18; }
    };
    const onMove = (pointerEvent: PointerEvent) => {
      if (stageDragRef.current !== drag || pointerEvent.pointerId !== drag.pointerId) return;
      if (!drag.moved && Math.hypot(pointerEvent.clientX - drag.startX, pointerEvent.clientY - drag.startY) < 6) return;
      pointerEvent.preventDefault();
      if (!drag.moved) {
        drag.moved = true; setDraggingStageId(drag.id);
        if (sourceEl && sourceRect) {
          ghost = sourceEl.cloneNode(true) as HTMLElement;
          ghost.classList.add("crm-stage-ghost");
          Object.assign(ghost.style, { position: "fixed", left: `${sourceRect.left}px`, top: `${sourceRect.top}px`, width: `${sourceRect.width}px`, height: `${sourceRect.height}px`, margin: "0", zIndex: "2147483000", pointerEvents: "none", transformOrigin: `${grabX}px ${Math.min(grabY, 80)}px`, transition: "transform 110ms ease-out, box-shadow 160ms ease-out" });
          document.body.appendChild(ghost);
          sourceEl.classList.add("crm-stage-lifted");
        }
      }
      placeGhost(pointerEvent.clientX, pointerEvent.clientY);
      const target = document.elementFromPoint(pointerEvent.clientX, pointerEvent.clientY)?.closest<HTMLElement>(".crm-stage[data-crm-stage]");
      const nextTargetId = target?.dataset.crmStage || "";
      if (drag.overId !== nextTargetId) { drag.overId = nextTargetId; setStageDropTargetId(nextTargetId); }
    };
    const clear = () => {
      drag.removeListeners?.();
      window.clearTimeout(settle);
      sourceEl?.classList.remove("crm-stage-lifted");
      if (ghost) { const g = ghost; ghost = null; const target = document.querySelector<HTMLElement>(`.crm-stage[data-crm-stage="${CSS.escape(drag.overId || drag.id)}"]`)?.getBoundingClientRect(); g.style.transition = "left 180ms ease, top 180ms ease, transform 180ms ease, opacity 180ms ease"; if (target) { g.style.left = `${target.left}px`; g.style.top = `${target.top}px`; } g.style.transform = "rotate(0deg) scale(1)"; g.style.opacity = "0"; window.setTimeout(() => g.remove(), 200); }
      if (stageDragRef.current === drag) stageDragRef.current = null;
      setDraggingStageId("");
      setStageDropTargetId("");
    };
    const onUp = (pointerEvent: PointerEvent) => {
      if (stageDragRef.current !== drag || pointerEvent.pointerId !== drag.pointerId) return;
      if (drag.moved && drag.overId && drag.overId !== drag.id) void reorderStages(drag.id, drag.overId);
      clear();
    };
    const onCancel = (pointerEvent: PointerEvent) => { if (pointerEvent.pointerId === drag.pointerId) clear(); };
    window.addEventListener("pointermove", onMove, { capture: true, passive: false });
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onCancel, true);
    drag.removeListeners = () => { window.removeEventListener("pointermove", onMove, true); window.removeEventListener("pointerup", onUp, true); window.removeEventListener("pointercancel", onCancel, true); };
  };

  const initializeDrag = (card: HTMLElement, pointerId: number, clientX: number, clientY: number) => {
    const rect = card.getBoundingClientRect();
    dragRef.current = { id: card.dataset.opportunityId || "", pointerId, startX: clientX, startY: clientY, offsetX: clientX - rect.left, offsetY: clientY - rect.top, width: rect.width, source: card, moved: false };
  };
  const isOpportunityControl = (target: EventTarget | null) => target instanceof HTMLElement && Boolean(target.closest("button,select,a,input,textarea,label,details,summary"));
  const moveDrag = (event: DragPointEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 7) return;
    event.preventDefault();
    if (!drag.moved) {
      drag.moved = true;
      window.getSelection()?.removeAllRanges();
      document.addEventListener("selectstart", blockCrmDragSelection, true);
      const preview = drag.source.cloneNode(true) as HTMLElement;
      preview.setAttribute("data-f2b-ico", "drag");
      preview.classList.remove("is-dragging", "is-just-dropped");
      preview.classList.add("crm-opportunity-drag-preview");
      preview.removeAttribute("draggable");
      preview.setAttribute("aria-hidden", "true");
      preview.querySelectorAll<HTMLElement>("[id]").forEach((node) => node.removeAttribute("id"));
      const originalNodes = [drag.source, ...Array.from(drag.source.querySelectorAll<HTMLElement>("*"))];
      const previewNodes = [preview, ...Array.from(preview.querySelectorAll<HTMLElement>("*"))];
      originalNodes.forEach((node, index) => {
        const target = previewNodes[index];
        if (!target) return;
        const style = window.getComputedStyle(node);
        for (let i = 0; i < style.length; i += 1) {
          const property = style.item(i);
          target.style.setProperty(property, style.getPropertyValue(property));
        }
      });
      drag.source.classList.add("is-dragging");
      preview.style.position = "fixed";
      preview.style.left = `${event.clientX - drag.offsetX}px`;
      preview.style.top = `${event.clientY - drag.offsetY}px`;
      preview.style.width = `${drag.width}px`;
      preview.style.margin = "0";
      preview.style.zIndex = "2147483000";
      preview.style.pointerEvents = "none";
      preview.style.opacity = "1";
      document.body.appendChild(preview);
      drag.preview = preview;
      try { drag.fx = createCardDragFx(preview, drag.source, { x: drag.offsetX, y: drag.offsetY }, { cardSelector: ".crm-opportunity" }); } catch (error) { showFxError(error); }
      setDraggingId(drag.id);
    }
    if (drag.preview) {
      drag.preview.style.left = `${event.clientX - drag.offsetX}px`;
      drag.preview.style.top = `${event.clientY - drag.offsetY}px`;
    }
    const overStage = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>(".crm-stage[data-crm-stage]") || undefined;
    if (drag.overStage !== overStage) {
      drag.overStage?.classList.remove("is-drop-target");
      overStage?.classList.add("is-drop-target");
      drag.overStage = overStage;
    }
    const overAction = (document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-crm-drop-action]")?.dataset.crmDropAction || "") as "" | "spam" | "dnd";
    setDropAction((current) => current === overAction ? current : overAction);
    drag.fx?.move(event.clientX, event.clientY, overAction ? null : overStage || null);
  };
  const finishDrag = (event: DragPointEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    const placement = drag.fx?.dropPlacement();
    drag.fx?.end();
    const action = drag.moved ? document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-crm-drop-action]")?.dataset.crmDropAction : "";
    setDropAction("");
    const dropped = action ? data.opportunities.find((entry) => entry.id === drag.id) : undefined;
    if (drag.moved && action && dropped) {
      event.preventDefault();
      event.stopPropagation();
      if (action === "spam") void markSpam(dropped, true); else void markDnd(dropped, true);
    } else if (drag.moved) {
      event.preventDefault();
      event.stopPropagation();
      const stage = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>(".crm-stage[data-crm-stage]") || drag.overStage || Array.from(document.querySelectorAll<HTMLElement>(".crm-stage[data-crm-stage]")).find((column) => {
        const rect = column.getBoundingClientRect();
        return event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
      });
      const stageId = stage?.dataset.crmStage;
      if (stageId) {
        setDroppedId(drag.id);
        window.setTimeout(() => setDroppedId((current) => current === drag.id ? "" : current), 450);
        const ids = stage && placement && placement.column === stage
          ? Array.from(stage.querySelectorAll<HTMLElement>(".crm-opportunity")).map((card) => card.dataset.opportunityId || "").filter((id) => id && id !== drag.id)
          : null;
        if (ids) ids.splice(placement?.beforeId && ids.includes(placement.beforeId) ? ids.indexOf(placement.beforeId) : ids.length, 0, drag.id);
        void moveOpportunity(drag.id, stageId).then(() => { if (ids) void saveCardOrder(ids); });
      }
    }
    drag.removeListeners?.();
    drag.preview?.remove();
    drag.source.classList.remove("is-dragging");
    drag.overStage?.classList.remove("is-drop-target");
    document.removeEventListener("selectstart", blockCrmDragSelection, true);
    setDraggingId("");
  };
  const cancelDrag = (event: DragPointEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    drag.fx?.end();
    drag.removeListeners?.();
    drag.preview?.remove();
    drag.source.classList.remove("is-dragging");
    drag.overStage?.classList.remove("is-drop-target");
    document.removeEventListener("selectstart", blockCrmDragSelection, true);
    setDraggingId("");
    setDropAction("");
  };
  const beginMouseDrag = (event: ReactMouseEvent<HTMLElement>) => {
    if (event.button !== 0 || isOpportunityControl(event.target)) return;
    initializeDrag(event.currentTarget, -1, event.clientX, event.clientY);
    const asDragPoint = (mouseEvent: MouseEvent): DragPointEvent => ({ pointerId: -1, clientX: mouseEvent.clientX, clientY: mouseEvent.clientY, preventDefault: () => mouseEvent.preventDefault(), stopPropagation: () => mouseEvent.stopPropagation() });
    const onMove = (mouseEvent: MouseEvent) => moveDrag(asDragPoint(mouseEvent));
    const onUp = (mouseEvent: MouseEvent) => finishDrag(asDragPoint(mouseEvent));
    window.addEventListener("mousemove", onMove, { capture: true, passive: false });
    window.addEventListener("mouseup", onUp, true);
    dragRef.current!.removeListeners = () => { window.removeEventListener("mousemove", onMove, true); window.removeEventListener("mouseup", onUp, true); };
  };
  const beginPointerDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType === "mouse" || event.button !== 0 || isOpportunityControl(event.target)) return;
    initializeDrag(event.currentTarget, event.pointerId, event.clientX, event.clientY);
    const onMove = (pointerEvent: PointerEvent) => moveDrag(pointerEvent);
    const onUp = (pointerEvent: PointerEvent) => finishDrag(pointerEvent);
    const onCancel = (pointerEvent: PointerEvent) => cancelDrag(pointerEvent);
    window.addEventListener("pointermove", onMove, { capture: true, passive: false });
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onCancel, true);
    dragRef.current!.removeListeners = () => { window.removeEventListener("pointermove", onMove, true); window.removeEventListener("pointerup", onUp, true); window.removeEventListener("pointercancel", onCancel, true); };
  };

  useEffect(() => { if (modal !== "opportunity") setAiPrefill((current) => Object.keys(current).length ? {} : current); }, [modal]);
  return <section className={`crm-workspace is-compact${tab === "Conversations" ? " is-conv" : ""}`}>
    <header className="crm-heading"><div><span className="crm-eyebrow">LEADS</span><h1>{tab}</h1><p>{tab === "Pipeline" ? "Every opportunity by stage. Drag cards to move them." : tab === "Contacts" ? "Everyone who has enquired, with tags, lists and quick actions." : tab === "Outreach" ? "Cold email from your own domains and mailboxes. Replies land in Conversations and positive ones become opportunities." : tab === "Media" ? "Job photos and videos for this account." : "SMS, WhatsApp and every email the system sends, in one inbox."}</p></div>{tab === "Conversations" && <div id="crm-head-status" className="head-status-slot" />}{tab !== "Outreach" && tab !== "Media" && <div className={`crm-actions${crmTab ? " has-mdock" : ""}`}><button type="button" className="primary-button" onClick={() => { if (tab === "Conversations") { window.dispatchEvent(new Event("f2b-new-conversation")); return; } setEditingContact(null); setTagDraft(""); setModal(tab === "Contacts" ? "contact" : "opportunity"); }}>＋ {tab === "Contacts" ? "Add contact" : tab === "Conversations" ? "New conversation" : "New opportunity"}</button></div>}</header>
    <nav className="crm-tabs" role="tablist" aria-label="Leads sections">{onOpenLeadFactory && <button type="button" role="tab" aria-selected={false} onClick={onOpenLeadFactory}><Ico icon={Factory} /> Lead Factory</button>}{onOpenClients && <button type="button" role="tab" aria-selected={false} onClick={onOpenClients}><Ico icon={Briefcase} /> Clients</button>}{([...(outreach ? ["Outreach"] : []), "Contacts", "Pipeline", ...(conversations ? ["Conversations"] : [])] as LeadsTab[]).map((item) => <button type="button" role="tab" aria-selected={tab === item} className={tab === item ? "active" : ""} key={item} onPointerEnter={item === "Conversations" ? () => prefetchPage("Conversations", scopeClientId) : undefined} onClick={() => setTab(item)}>{item === "Contacts" ? <Ico icon={Users} /> : item === "Conversations" ? <Ico icon={MessageSquareText} /> : item === "Outreach" ? <Ico icon={Send} /> : item === "Media" ? <Ico icon={ImageIcon} /> : <Ico icon={SquareKanban} />} {item}</button>)}</nav>
    {tab === "Conversations" && conversations}
    {tab === "Media" && media}
    {tab === "Outreach" && outreach}
    {crmTab && <BooksDock className="crm-mdock" label={`${tab} actions`}>{mSearchOpen || search ? <><Search size={16} aria-hidden="true" className="crm-mdock-sicon" /><input autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, email, company…" aria-label="Search" /><button type="button" className="crm-mdock-icon" aria-label="Close search" onClick={() => { setSearch(""); setMSearchOpen(false); }}><CloseX size={18} /></button></> : <><button type="button" className="crm-mdock-new" onClick={() => { setEditingContact(null); setTagDraft(""); setModal(tab === "Contacts" ? "contact" : "opportunity"); }}><Plus size={16} strokeWidth={2.4} /> {tab === "Contacts" ? "Add contact" : "New opportunity"}</button><button type="button" className="crm-mdock-icon" aria-label="Search" title="Search" onClick={() => setMSearchOpen(true)}><Search size={18} /></button></>}</BooksDock>}
    {crmTab && (tab !== "Contacts" || !scopeClientId) && <div className="crm-toolbar">{tab !== "Contacts" && <label>Search<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, email, company…" /></label>}{!scopeClientId && <label className="client-filter">Client<select value={clientFilter} onChange={(event) => setClientFilter(event.target.value)}><option value="">All clients</option>{data.clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}</select></label>}{tab === "Pipeline" && <><label>Pipeline<select value={pipeline?.id || ""} onChange={(event) => setPipelineId(event.target.value)}>{data.pipelines.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label className="crm-source-filter">Source<select value={sourceFilter} onChange={(event) => setSourceFilter(event.target.value)}><option value="">All sources</option>{SOURCE_GROUPS.map((g) => <option key={g} value={g}>{g}</option>)}</select></label><button type="button" className="secondary-button" onClick={() => setModal("stage")} disabled={!pipeline}>＋ Add stage</button><button type="button" className="secondary-button" onClick={() => setModal("pipeline")}>＋ New pipeline</button></>}</div>}
    {error && <div className="crm-error" role="alert">{error}</div>}
    {notice && <div className="crm-notice" role="status"><span>{notice.text}</span>{notice.undo && <button type="button" className="text-button" onClick={notice.undo}>Undo</button>}<button type="button" className="text-button" aria-label="Dismiss" onClick={() => setNotice(null)}>✕</button></div>}
    {draggingId && <div className="crm-drop-tray" aria-label="Drop the card here to flag it"><div data-crm-drop-action="spam" className={`crm-drop-action spam ${dropAction === "spam" ? "is-over" : ""}`}><span aria-hidden="true"><Ico icon={Ban} size={18} /></span><b>Spam</b><small>Remove from the pipeline</small></div><div data-crm-drop-action="dnd" className={`crm-drop-action dnd ${dropAction === "dnd" ? "is-over" : ""}`}><span aria-hidden="true"><Ico icon={BellOff} size={18} /></span><b>Enable DND</b><small>Do not disturb this contact</small></div></div>}
    {tab === "Pipeline" && pipeline && pipeline.stages.length > 1 && <div className="crm-stage-pills" role="tablist" aria-label="Stages (swipe the board to move between them)">{pipeline.stages.map((stage, index) => <button key={stage.id} type="button" role="tab" aria-selected={phoneStage === index} className={`crm-stage-pill ${stage.category} ${phoneStage === index ? "on" : ""}`} ref={(node) => { const bar = node?.parentElement; if (node && bar && phoneStage === index && bar.scrollWidth > bar.clientWidth) bar.scrollLeft = node.offsetLeft - (bar.clientWidth - node.offsetWidth) / 2; }} onClick={() => goPhoneStage(index)}><span>{stage.name}</span><b>{opportunities.filter((item) => item.stage_id === stage.id).length}</b></button>)}</div>}
    {tab === "Pipeline" && <div className="crm-kanban" ref={kanbanRef} onScroll={onKanbanScroll} style={{ "--crm-stage-count": Math.max(pipeline?.stages.length || 1, 1) } as CSSProperties}>{pipeline?.stages.map((stage, stageIndex) => <section className={`crm-stage ${stage.category} ${draggingStageId === stage.id ? "is-stage-being-dragged" : ""} ${stageDropTargetId === stage.id ? "is-stage-drop-target" : ""}`} data-crm-stage={stage.id} key={stage.id}><header className={`crm-stage-header ${stageDropTargetId === stage.id ? "is-stage-drop-target" : ""}`} onDragOver={(event) => { if (!draggingStageId) return; event.preventDefault(); event.dataTransfer.dropEffect = "move"; setStageDropTargetId(stage.id); }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setStageDropTargetId(""); }} onDrop={(event) => { if (!draggingStageId) return; event.preventDefault(); const sourceId = event.dataTransfer.getData("text/plain") || draggingStageId; setDraggingStageId(""); setStageDropTargetId(""); void reorderStages(sourceId, stage.id); }}><div className="crm-stage-title"><div className="crm-stage-heading"><button type="button" className="crm-stage-drag-handle" onPointerDown={(event) => beginStagePointerDrag(event, stage.id)} aria-label={`Drag to reorder ${stage.name}`} title="Drag to reorder stage">⠿</button><h2>{stage.name}</h2></div><span>{opportunities.filter((item) => item.stage_id === stage.id).length}</span></div>{(() => { const total = opportunities.filter((item) => item.stage_id === stage.id).reduce((sum, item) => sum + (Number(item.value) || 0), 0); return <div className="crm-stage-total" title={`Total value in ${stage.name}`}>{accountSymbol()}{commaNumber(String(Math.round(total)))}</div>; })()}<div className="crm-stage-actions"><button type="button" className="crm-stage-action" aria-label={`Move ${stage.name} left`} title="Move stage left" disabled={stageIndex === 0} onClick={() => { const other = pipeline!.stages[stageIndex - 1]; if (other) void swapStages(stage, other); }}>←</button><button type="button" className="crm-stage-action" aria-label={`Move ${stage.name} right`} title="Move stage right" disabled={stageIndex === (pipeline?.stages.length || 1) - 1} onClick={() => { const other = pipeline!.stages[stageIndex + 1]; if (other) void swapStages(stage, other); }}>→</button><button type="button" className="crm-stage-action" aria-label={`Rename ${stage.name}`} title="Rename stage" onClick={() => { setEditingStage(stage); setModal("edit-stage"); }}><Ico icon={Pencil} size={13} /></button><button type="button" className="crm-stage-action danger" aria-label={`Delete ${stage.name}`} title="Delete stage" onClick={() => { setEditingStage(stage); setModal("delete-stage"); }}>×</button></div></header><div className="crm-stage-body" data-scroll-body="">{sortByCardOrder(opportunities.filter((item) => item.stage_id === stage.id)).map((item) => { const linkedClient = data.clients.find((client) => client.id === item.client_id); const linkedPerson = item.contact_id ? [item.first_name, item.last_name].filter(Boolean).join(" ") : ""; const contact = linkedPerson || linkedClient?.contact?.trim() || personName(item); const companyName = item.company?.trim() || linkedClient?.company?.trim() || linkedClient?.name || ""; const email = (item.contact_id && item.email) || linkedClient?.email?.trim() || item.email || ""; const phoneValue = (item.contact_id && item.phone) || linkedClient?.phone?.trim() || item.phone || ""; const dnd = itemDnd(item); const assignedStaff = data.staff.find((member) => member.id === item.assigned_to); const hasContactDetails = Boolean(companyName || contact || email || phoneValue || linkedClient?.logo); return <article data-opportunity-id={item.id} className={`crm-opportunity ${draggingId === item.id ? "is-dragging" : ""} ${droppedId === item.id ? "is-just-dropped" : ""}`} key={item.id} draggable={false} onClick={() => { if (!draggingId && droppedId !== item.id) setDetailId(item.id); }} onMouseDown={beginMouseDrag} onPointerDown={beginPointerDrag}><div className="crm-card-top">{linkedClient?.logo ? <span className="crm-card-logo" aria-hidden="true"><img src={linkedClient.logo} alt="" /></span> : <span className="crm-card-logo crm-card-initials" aria-hidden="true" style={{ background: `hsl(${[...(item.title || "?")].reduce((n, ch) => n + ch.charCodeAt(0), 0) % 360} 55% 46%)` }}>{(item.title || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || "").join("")}</span>}<b className="crm-card-title" title={item.title}>{item.title}</b>{dnd && <span className="crm-card-dnd" title="Do not disturb">🔕</span>}</div>
      {(() => { const type = (item.project_type || "").trim(); const src = (item.source || "").trim(); const srcLabel = /chatgpt/i.test(src) ? "ChatGPT" : /^ai search/i.test(src) ? "AI search" : /microsoft ads|bing ads/i.test(src) ? "Microsoft Ads" : /^bing$/i.test(src) ? "Bing" : /google search/i.test(src) ? "Google search" : /estimate/i.test(src) ? "Website estimate" : /form|site/i.test(src) ? "Website form" : /ads|google/i.test(src) ? "Google Ads" : /meta|facebook|instagram/i.test(src) ? "Meta" : /referr/i.test(src) ? "Referral" : /client/i.test(src) ? "Client" : src && !/^manual$/i.test(src) ? src : "Manual"; const days = Math.max(0, Math.floor((Date.now() - Date.parse(item.updated_at || "")) / 86_400_000));
        // Where the lead really came from: the form's "Where did you hear about us?" answer (the "Source:" line in the lead note) wins over a generic "website form".
        const noted = (/(?:^|\n)Source:\s*([^\n]+)/.exec(String((item as { notes?: string | null }).notes || ""))?.[1] || "").trim();
        const shownSrc = !/^(website form|website estimate|manual)$/i.test(srcLabel) ? srcLabel : noted && !/^(website( quote| contact)? form|site form|form|unknown|other|direct)$/i.test(noted) ? noted : srcLabel;
        const genericType = /\b(get in touch|contact|enquir\w*|quote|book\w*|general|form)\b/i.test(type);
        const answerType = genericType ? (/(?:^|\n)(?:Where Can We Help|What do you need|Service needed|Type of (?:work|job|project)):\s*([^\n]+)/i.exec(String((item as { notes?: string | null }).notes || ""))?.[1] || "").trim() : "";
        const typeShown = genericType ? (/^design (only|and delivery)$/i.test(answerType) ? "Interior design" : answerType) : type;
        return <div className="crm-card-tags">
        {typeShown ? <span className="crm-card-type" title="Service type"><Ico icon={Tag} size={11} />{typeShown}</span> : null}
        <span className={`crm-card-src src-${sourceGroup(shownSrc).toLowerCase().replace(/[^a-z]+/g, "-")}`} title={`Source: ${shownSrc}`}>Source: {shownSrc}</span>
        {(() => { const photos = photosOf(item); const shown = photos.slice(0, 3); return <span className="crm-card-metaline">{shown.length > 0 ? <span className="crm-card-thumbs" onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()}>{shown.map((src, i) => <button type="button" key={src} className="crm-card-thumb" title={`View photo ${i + 1} of ${photos.length}`} aria-label={`View photo ${i + 1} of ${photos.length}`} onClick={(event) => { event.stopPropagation(); setLightbox({ images: photos, index: i }); }}><img src={src} alt="" loading="lazy" decoding="async" draggable={false} /></button>)}{photos.length > 3 ? <button type="button" className="crm-card-thumb more" aria-label={`View all ${photos.length} photos`} onClick={(event) => { event.stopPropagation(); setLightbox({ images: photos, index: 3 }); }}>+{photos.length - 3}</button> : null}</span> : null}<span className="crm-card-icons">{item.project_location ? <span title={item.project_location}><Ico icon={MapPin} size={12} />{item.project_location.split(",")[0].slice(0, 18)}</span> : null}{item.phone ? <span title={item.phone}><Ico icon={Phone} size={12} /></span> : null}{item.email ? <span title={item.email}><Ico icon={Mail} size={12} /></span> : null}{Number.isFinite(days) ? <span title="Last updated">{days === 0 ? "today" : `${days}d`}</span> : null}</span></span>; })()}
      </div>; })()}
      <div className="crm-card-mini">{(() => { const who = contact && contact !== "No contact linked" && contact !== item.title ? contact : companyName && companyName !== item.title ? companyName : ""; return who ? <span className="crm-card-who">{who}</span> : null; })()}<b className={`crm-card-val ${item.value ? "" : "empty"}`}>{item.value ? `${accountSymbol()}${commaNumber(String(Math.round(Number(item.value))))}` : "No value yet"}{item.source === "website estimate" && item.value ? <small> est.</small> : null}</b></div>
      <div className="crm-card-actions" onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()}>
        <button type="button" className="crm-card-view" onClick={(event) => { event.stopPropagation(); setDetailId(item.id); }}>View details</button>
        <button type="button" className={`crm-card-stage-btn ${stage.category}`} aria-haspopup="dialog" aria-label={`Stage: ${stage.name}. Change stage`} onClick={(event) => { event.stopPropagation(); setStagePickId(item.id); }}><span>{stage.name}</span> ›</button>
      </div>
    </article>; })}{!opportunities.some((item) => item.stage_id === stage.id) && <div className="crm-empty-stage">Drop an opportunity here</div>}</div></section>)}</div>}
    {tab === "Contacts" && <div className="crm-contacts-manager">
      <div className="cm-lists" role="tablist" aria-label="Smart lists"><button type="button" role="tab" aria-selected={!activeListId} className={!activeListId ? "active" : ""} onClick={() => applySmartList()}>All</button>{(data.smartLists || []).map((list) => <span className={`cm-list ${activeListId === list.id ? "active" : ""}`} key={list.id}><button type="button" role="tab" aria-selected={activeListId === list.id} title={list.name} onClick={() => applySmartList(list)}>{list.name}</button>{activeListId === list.id && <button type="button" className="cm-list-delete" aria-label={`Delete smart list ${list.name}`} title="Delete smart list" onClick={() => void deleteSmartList(list)}>×</button>}</span>)}<button type="button" className="cm-list-add" title={hasContactFilters ? (activeListId ? "Update this smart list with the current filters" : "Save the current filters as a smart list") : "Pick some filters, then click Add again to save them as a smart list"} onClick={() => { if (!hasContactFilters) { setShowContactFilters(true); setNotice({ text: "Choose the filters for your new smart list below (tags, source, DND…), then click + Add again to name and save it." }); return; } void saveSmartList(); }}><Ico icon={Plus} /> {activeListId ? "Update" : "Add"}</button></div>
      <div className="cm-card">
        <div className="cm-toolbar">
          <button type="button" className={`cm-tool ${showContactFilters || hasContactFilters ? "on" : ""}`} aria-expanded={showContactFilters} onClick={() => setShowContactFilters((v) => !v)}><Ico icon={Filter} /> Filters{hasContactFilters ? " •" : ""}</button>
          <label className="cm-tool cm-sort"><Ico icon={ArrowUpDown} /><select aria-label="Sort contacts" value={contactSort} onChange={(event) => setContactSort(event.target.value as typeof contactSort)}><option value="created-desc">Newest first</option><option value="created-asc">Oldest first</option><option value="name-asc">Name A–Z</option><option value="name-desc">Name Z–A</option><option value="activity-desc">Last activity</option></select></label>
          <span className="cm-count" title={hasContactFilters ? `${sortedContacts.length.toLocaleString("en-IE")} of ${data.contacts.length.toLocaleString("en-IE")} contacts match` : undefined}>{sortedContacts.length.toLocaleString("en-IE")}{hasContactFilters && sortedContacts.length !== data.contacts.length ? ` of ${data.contacts.length.toLocaleString("en-IE")}` : ""} Contact{sortedContacts.length === 1 ? "" : "s"}</span>
          <span className="cm-spacer" />
          <button type="button" className="cm-tool" onClick={() => setIoModal("import")}><Ico icon={Upload} /> Import</button>
          <button type="button" className="cm-tool" onClick={exportContacts} title={selectedVisible.length ? "Export the selected contacts as CSV" : "Export the contacts shown as CSV"}><Ico icon={Download} /> Export{selectedVisible.length ? ` (${selectedVisible.length})` : ""}</button>
          <button type="button" className={`cm-tool ${duplicateGroups.length ? "cm-dupes-on" : ""}`} onClick={() => setIoModal("dupes")} title="Contacts sharing an email or phone number"><Ico icon={Copy} /> Duplicates{duplicateGroups.length ? ` (${duplicateGroups.length})` : ""}</button>
          <div className="cm-cols"><button type="button" className="cm-tool" aria-expanded={showColPicker} onClick={() => setShowColPicker((v) => !v)}><Ico icon={Columns3} /> {Object.entries(contactCols).filter(([key, on]) => on && (key !== "client" || !scopeClientId)).length + 1} columns</button>{showColPicker && <div className="cm-col-menu">{([["phone", "Phone"], ["email", "Email"], ["company", "Business name"], ...(scopeClientId ? [] : [["client", "Client"]]), ["created", "Created"], ["activity", "Last activity"], ["tags", "Tags"], ["source", "Source"]] as Array<[string, string]>).map(([key, label]) => <label key={key}><input type="checkbox" checked={Boolean(contactCols[key])} onChange={(event) => setContactCols((cols) => ({ ...cols, [key]: event.target.checked }))} /> {label}</label>)}</div>}</div>
          <label className="cm-search"><Ico icon={Search} /><input type="search" placeholder="Search contacts" value={contactFilters.search || ""} onChange={(event) => setContactFilters((f) => ({ ...f, search: event.target.value }))} /></label>
        </div>
        {showContactFilters && <div className="crm-contact-filters cm-filters" aria-label="Contact filters">
          <label>Tags<select value="" onChange={(event) => { const tag = event.target.value; if (tag) setContactFilters((f) => ({ ...f, tags: [...new Set([...(f.tags || []), tag])] })); }}><option value="">{allTags.length ? "Add tag filter…" : "No tags yet"}</option>{allTags.filter((tag) => !contactFilters.tags?.includes(tag)).map((tag) => <option key={tag} value={tag}>{tag}</option>)}</select></label>
          {(contactFilters.tags?.length || 0) > 1 && <label>Match<select value={contactFilters.tagMode || "any"} onChange={(event) => setContactFilters((f) => ({ ...f, tagMode: event.target.value as "any" | "all" }))}><option value="any">Any tag</option><option value="all">All tags</option></select></label>}
          <label>Source<select value={contactFilters.source || ""} onChange={(event) => setContactFilters((f) => ({ ...f, source: event.target.value }))}><option value="">Any source</option>{allSources.map((source) => <option key={source} value={source}>{source}</option>)}</select></label>
          <label>DND<select value={contactFilters.dnd || ""} onChange={(event) => setContactFilters((f) => ({ ...f, dnd: event.target.value as SmartFilters["dnd"] }))}><option value="">Any</option><option value="only">DND only</option><option value="exclude">Exclude DND</option></select></label>
          <label>Spam<select value={contactFilters.spam || ""} onChange={(event) => setContactFilters((f) => ({ ...f, spam: event.target.value as SmartFilters["spam"] }))}><option value="">Any</option><option value="only">Spam only</option><option value="exclude">Exclude spam</option></select></label>
          <label className="crm-check"><input type="checkbox" checked={Boolean(contactFilters.hasEmail)} onChange={(event) => setContactFilters((f) => ({ ...f, hasEmail: event.target.checked }))} /> Has email</label>
          <label className="crm-check"><input type="checkbox" checked={Boolean(contactFilters.hasPhone)} onChange={(event) => setContactFilters((f) => ({ ...f, hasPhone: event.target.checked }))} /> Has phone</label>
          {hasContactFilters && <button type="button" className="text-button" onClick={() => { setContactFilters({}); setActiveListId(""); }}>Clear filters</button>}
          {(contactFilters.tags || []).length > 0 && <span className="crm-tag-list">{(contactFilters.tags || []).map((tag) => <span className="crm-tag" key={tag}>{tag}<button type="button" aria-label={`Stop filtering by ${tag}`} onClick={() => setContactFilters((f) => ({ ...f, tags: (f.tags || []).filter((item) => item !== tag) }))}>×</button></span>)}</span>}
        </div>}
        {selectedVisible.length > 0 && <div className="crm-bulk-bar" role="region" aria-label="Bulk actions"><b>{selectedVisible.length} selected</b><input list="crm-tag-options" value={bulkTag} onChange={(event) => setBulkTag(event.target.value)} placeholder="Tag name" aria-label="Tag for selected contacts" /><datalist id="crm-tag-options">{allTags.map((tag) => <option key={tag} value={tag} />)}</datalist><button type="button" className="secondary-button" disabled={busy || !bulkTag.trim()} onClick={() => void bulk({ action: "tagContacts", ids: selectedVisible, tag: bulkTag, on: true }, `Tag “${bulkTag.trim()}” added to {n} contact(s).`).then((ok) => { if (ok) setBulkTag(""); })}><Ico icon={Tag} /> Add tag</button><button type="button" className="secondary-button" disabled={busy || !bulkTag.trim()} onClick={() => void bulk({ action: "tagContacts", ids: selectedVisible, tag: bulkTag, on: false }, `Tag “${bulkTag.trim()}” removed from {n} contact(s).`)}>Remove tag</button><button type="button" className="secondary-button" disabled={busy} onClick={() => void addToGroup(selectedVisible)}><Ico icon={Users} /> Add to group</button><button type="button" className="secondary-button" disabled={busy} onClick={() => void bulk({ action: "flagContacts", ids: selectedVisible, flag: "dnd", on: true }, "DND on for {n} contact(s).")}><Ico icon={BellOff} /> DND on</button><button type="button" className="secondary-button" disabled={busy} onClick={() => void bulk({ action: "flagContacts", ids: selectedVisible, flag: "dnd", on: false }, "DND off for {n} contact(s).")}>DND off</button>{workflows.length > 0 && <><select className="crm-bulk-workflow" value={bulkWorkflow} onChange={(event) => setBulkWorkflow(event.target.value)} aria-label="Add selected contacts to a workflow"><option value="">Add to workflow…</option>{workflows.map((w) => <option key={w.id} value={w.id} disabled={w.status !== "on"}>{w.name}{w.status !== "on" ? " (off)" : ""}</option>)}</select><button type="button" className="secondary-button" disabled={busy || !bulkWorkflow} onClick={() => void enrollSelected(selectedVisible)}><Ico icon={Zap} /> Add</button></>}{canMergeSelected && <button type="button" className="secondary-button" disabled={busy} onClick={() => setIoModal("merge-selected")}><Ico icon={GitMerge} /> Merge</button>}<button type="button" className="danger-button" disabled={busy} onClick={() => void deleteContacts(selectedVisible)}><Ico icon={Trash2} /> Delete</button><button type="button" className="text-button" onClick={() => setSelectedContactIds([])}>Clear selection</button></div>}
        <div className="cm-table-wrap"><table className="cm-table"><thead><tr>
          <th className="cm-check"><input type="checkbox" aria-label="Select all shown contacts" checked={sortedContacts.length > 0 && selectedVisible.length === sortedContacts.length} ref={(el) => { if (el) el.indeterminate = selectedVisible.length > 0 && selectedVisible.length < sortedContacts.length; }} onChange={(event) => setSelectedContactIds(event.target.checked ? sortedContacts.map((item) => item.id) : [])} /></th>
          <th><button type="button" className="cm-th-sort" onClick={() => setContactSort((v) => v === "name-asc" ? "name-desc" : "name-asc")}>Contact name <Ico icon={ArrowUpDown} size={12} /></button></th>
          {contactCols.phone && <th>Phone</th>}{contactCols.email && <th>Email</th>}{contactCols.company && <th>Business name</th>}{contactCols.client && !scopeClientId && <th>Client</th>}{contactCols.source && <th>Source</th>}
          {contactCols.created && <th><button type="button" className="cm-th-sort" onClick={() => setContactSort((v) => v === "created-desc" ? "created-asc" : "created-desc")}>Created <Ico icon={ArrowUpDown} size={12} /></button></th>}
          {contactCols.activity && <th><button type="button" className="cm-th-sort" onClick={() => setContactSort("activity-desc")}>Last activity <Ico icon={ArrowUpDown} size={12} /></button></th>}
          {contactCols.tags && <th>Tags</th>}<th className="cm-actions-col"><span className="sr-only">Actions</span></th>
        </tr></thead><tbody>{pagedContacts.map((contact) => { const name = [contact.first_name, contact.last_name].filter(Boolean).join(" "); const tags = tagsByContact.get(contact.id) || []; const last = lastActivityByContact.get(contact.id); const created = contact.created_at || contact.updated_at; const dnd = hasFlag("contact", contact.id, "dnd"); const spam = hasFlag("contact", contact.id, "spam"); const initialsText = (name || contact.company || contact.email || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "?"; const hue = [...contact.id].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 360; return <tr key={contact.id} className={selectedContactIds.includes(contact.id) ? "is-selected" : ""}>
          <td className="cm-check"><input type="checkbox" aria-label={`Select ${name || "contact"}`} checked={selectedContactIds.includes(contact.id)} onChange={(event) => setSelectedContactIds((current) => event.target.checked ? [...current, contact.id] : current.filter((id) => id !== contact.id))} /></td>
          <td className="cm-c-name"><button type="button" className="cm-name" onClick={() => { setEditingContact(contact); setTagDraft(tags.join(", ")); setModal("contact"); }} title="Open contact"><span className="cm-avatar" style={{ background: `hsl(${hue} 70% 92%)`, color: `hsl(${hue} 45% 35%)` }}>{name || contact.company ? initialsText : "?"}</span><span className="cm-name-text">{name || contact.company || "-"}</span>{dnd && <span className="cm-pill dnd" title="Do not disturb">DND</span>}{spam && <span className="cm-pill spam">Spam</span>}{duplicateIds.has(contact.id) && <span className="cm-pill dupe" title="Shares an email or phone with another contact — open Duplicates to merge">Duplicate</span>}</button></td>
          {contactCols.phone && <td className="cm-c-phone">{contact.phone ? <a className="cm-link" href={`tel:${contact.phone.replace(/[^+\d]/g, "")}`}><Ico icon={Phone} size={14} /> {contact.phone}</a> : null}</td>}
          {contactCols.email && <td className="cm-c-email">{contact.email ? <a className="cm-link" href={`mailto:${contact.email}`}><Ico icon={Mail} size={14} /> {contact.email}</a> : null}</td>}
          {contactCols.company && <td className="cm-c-company">{contact.company}</td>}
          {contactCols.client && !scopeClientId && <td className="cm-c-client">{data.clients.find((item) => item.id === contact.client_id)?.name || ""}</td>}
          {contactCols.source && <td className="cm-c-source">{contact.source}</td>}
          {contactCols.created && <td className="cm-date">{created ? new Date(created).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" }) : ""}</td>}
          {contactCols.activity && <td className="cm-c-activity">{last ? <button type="button" className="cm-activity" onClick={() => setNotesContact(contact)} title="Open notes"><Ico icon={MessageSquareText} size={14} /> {timeAgo(last)}</button> : null}</td>}
          {contactCols.tags && <td className="cm-c-tags"><span className="cm-tags">{tags.slice(0, 2).map((tag) => <span className="cm-tag" key={tag}>{tag}<button type="button" aria-label={`Remove tag ${tag}`} onClick={() => void bulk({ action: "tagContacts", ids: [contact.id], tag, on: false }, `Tag “${tag}” removed.`)}>×</button></span>)}{tags.length > 2 && <span className="cm-tag more" title={tags.slice(2).join(", ")}>+{tags.length - 2}</span>}<button type="button" className="cm-tag cm-tag-add" title="Add a tag" aria-label={`Add a tag to ${name || "contact"}`} onClick={() => void addTagTo([contact.id])}>＋</button></span></td>}
          <td className="cm-actions"><div className="cm-row-actions"><QuickContactActions name={name || contact.company || "there"} email={contact.email} phone={contact.phone} subject={`Hi ${contact.first_name || ""}`.trim()} dnd={dnd} onClearDnd={() => void setFlag("contact", contact.id, "dnd", false)} /><button type="button" className="crm-card-icon" title="Notes" aria-label={`Notes for ${name || "contact"}`} onClick={() => setNotesContact(contact)}><Ico icon={NotebookPen} /></button>{!dnd && <button type="button" className="crm-card-icon" title="Turn on do not disturb" aria-label="Turn on do not disturb" onClick={() => void setFlag("contact", contact.id, "dnd", true)}><Ico icon={BellOff} /></button>}{spam && <button type="button" className="crm-card-icon" title="Not spam" aria-label="Mark as not spam" onClick={() => void setFlag("contact", contact.id, "spam", false)}><Ico icon={Ban} /></button>}<button type="button" className="crm-card-icon" title="Edit contact" aria-label="Edit contact" onClick={() => { setEditingContact(contact); setTagDraft(tags.join(", ")); setModal("contact"); }}><Ico icon={Pencil} /></button><button type="button" className="crm-card-icon crm-card-delete" aria-label="Delete contact" title="Delete contact" onClick={() => void deleteContacts([contact.id])}><Ico icon={Trash2} /></button></div></td>
        </tr>; })}</tbody></table>{!sortedContacts.length && <p className="crm-empty">{data.contacts.length ? "No contacts match these filters." : "No contacts yet. Add a contact or connect a form to start building your list."}</p>}</div>
        {sortedContacts.length > 20 && <div className="cm-pager" aria-label="Contact pages"><span className="cm-pager-info">{(contactPageSafe * contactPageSize + 1).toLocaleString("en-IE")}–{Math.min(sortedContacts.length, (contactPageSafe + 1) * contactPageSize).toLocaleString("en-IE")} of {sortedContacts.length.toLocaleString("en-IE")}</span><label className="cm-pager-size"><select aria-label="Contacts per page" value={contactPageSize} onChange={(event) => { setContactPageSize(Number(event.target.value)); setContactPage(0); }}>{[20, 50, 100].map((n) => <option key={n} value={n}>{n} per page</option>)}</select></label><button type="button" className="cm-tool" disabled={contactPageSafe === 0} onClick={() => setContactPage(contactPageSafe - 1)}>Prev</button><span className="cm-pager-page">Page {contactPageSafe + 1} of {contactPages}</span><button type="button" className="cm-tool" disabled={contactPageSafe >= contactPages - 1} onClick={() => setContactPage(contactPageSafe + 1)}>Next</button></div>}
      </div>
    </div>}
    {notesContact && <CrmNotesPanel title={[notesContact.first_name, notesContact.last_name].filter(Boolean).join(" ") || notesContact.company || "Contact"} subtitle="Notes and follow-ups for this contact." formAnswers={notesContact.notes || ""} formDate={notesContact.created_at || notesContact.updated_at} notes={data.activities.filter((note) => note.contact_id === notesContact.id)} onClose={() => setNotesContact(null)} onChanged={async (payload) => { setError(""); try { const response = await fetch("/api/crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload.action === "addActivity" ? { ...payload, contactId: notesContact.id } : payload) }); const result = await response.json() as { error?: string }; if (!response.ok) throw new Error(result.error || "Could not save this note."); await load(); return true; } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save this note."); return false; } }} />}
    {!data.pipelines.length && tab === "Pipeline" && <p className="crm-empty">Loading your first sales pipeline…</p>}

    {stagePickId && (() => { const item = data.opportunities.find((o) => o.id === stagePickId); const stages = pipeline?.stages || []; if (!item) return null; return <div className="crm-stage-pop-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setStagePickId(""); }}>
      <div className="crm-stage-pop" role="dialog" aria-modal="true" aria-label={`Move ${item.title} to a stage`}><header><b>Move “{item.title}”</b><button type="button" className="crm-x" aria-label="Close" onClick={() => setStagePickId("")}>×</button></header>
        <div className="crm-stage-pop-list">{stages.map((st, i) => <button type="button" key={st.id} className={`${st.category} ${st.id === item.stage_id ? "current" : ""}`} onClick={() => { setStagePickId(""); if (st.id !== item.stage_id) void moveOpportunity(item.id, st.id); }}><span className="crm-stage-pop-n">{i + 1}</span><span>{st.name}</span>{st.id === item.stage_id ? <em>Current</em> : <i>›</i>}</button>)}</div>
      </div></div>; })()}
    {detailId && (() => { const item = data.opportunities.find((o) => o.id === detailId); if (!item) return null;
      const linkedClient = data.clients.find((client) => client.id === item.client_id); const linkedPerson = item.contact_id ? [item.first_name, item.last_name].filter(Boolean).join(" ") : "";
      const contact = linkedPerson || linkedClient?.contact?.trim() || personName(item); const companyName = item.company?.trim() || linkedClient?.company?.trim() || linkedClient?.name || "";
      const email = (item.contact_id && item.email) || linkedClient?.email?.trim() || item.email || ""; const phoneValue = (item.contact_id && item.phone) || linkedClient?.phone?.trim() || item.phone || "";
      const dnd = itemDnd(item); const stage = pipeline?.stages.find((st) => st.id === item.stage_id); const tags = item.contact_id ? tagsByContact.get(item.contact_id) || [] : [];
      const images = photosOf(item);
      const facts = projectFacts(item.notes); const person = contact && contact !== "No contact linked" ? contact : "";
      const notesCount = notesByOpportunity.get(item.id) || 0;
      return <div className="crm-detail-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setDetailId(""); }}>
        <aside className="crm-detail" role="dialog" aria-modal="true" aria-label={`${item.title} details`}>
          <header className="crm-detail-head">{linkedClient?.logo && <img className="crm-detail-logo" src={linkedClient.logo} alt="" />}<div><b>{item.title}</b><small>{[companyName && companyName !== item.title ? companyName : "", (item as { created_at?: string }).created_at ? `Added ${new Date((item as { created_at?: string }).created_at as string).toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric" })}` : ""].filter(Boolean).join(" · ")}</small></div>
            <button type="button" className="crm-detail-icon" title="Edit" aria-label="Edit this lead" onClick={() => { setDetailId(""); setEditingOpp(item); setModal("opportunity-edit"); }}><Ico icon={Pencil} size={15} /></button><button type="button" className="crm-detail-icon danger" title="Delete" aria-label="Delete this lead" onClick={() => void deleteOpportunity(item)}><Ico icon={Trash2} size={15} /></button><button type="button" className="crm-x" aria-label="Close" onClick={() => setDetailId("")}>×</button></header>
          <div className="crm-detail-body">
            <section className="crm-detail-top">
              <label className="crm-detail-value"><span>Value</span><span className="crm-value-field"><span aria-hidden="true">{accountSymbol()}</span><input type="text" inputMode="decimal" placeholder="Add value" aria-label="Value" value={commaNumber(valueEditId === item.id ? valueDraft : (item.value ? String(item.value) : ""))} onFocus={() => { setValueEditId(item.id); setValueDraft(item.value ? String(item.value) : ""); }} onChange={(event) => setValueDraft(event.target.value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1"))} onBlur={() => void saveOpportunityValue(item)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }} /></span>{item.source === "website estimate" && <small>Rough website estimate</small>}</label>
              <div className="crm-detail-stage"><span>Stage</span><button type="button" className={`crm-card-stage-btn ${stage?.category || "open"}`} onClick={() => setStagePickId(item.id)}><span>{stage?.name || "Choose stage"}</span> ›</button></div>
              <label className="crm-detail-assign"><span>Assigned to</span><select value={item.assigned_to || ""} onChange={(event) => void updateOpportunityMeta(item, { assigned_to: event.target.value || null })}><option value="">Unassigned</option>{data.staff.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}</select></label>
              <label className="crm-detail-assign"><span>Follow-up date</span><input type="date" value={(item.expected_close_date || "").slice(0, 10)} onChange={(event) => void updateOpportunityMeta(item, { expected_close_date: event.target.value || null })} /></label>
            </section>
            <section className="crm-detail-sec"><h3>Contact</h3>
              <dl><div><dt>Name</dt><dd>{person || "—"}{!person && <button type="button" className="text-button" onClick={() => { setDetailId(""); setEditingOpp(item); setModal("opportunity-edit"); }}> ＋ Add contact</button>}</dd></div>
                {companyName && <div><dt>Company</dt><dd>{companyName}</dd></div>}
                <div><dt>Phone</dt><dd>{phoneValue ? <a href={`tel:${phoneValue.replace(/\s+/g, "")}`}>{phoneValue}</a> : "—"}</dd></div>
                <div><dt>Email</dt><dd>{email ? <a href={`mailto:${email}`}>{email}</a> : "—"}</dd></div></dl>
              <div className="crm-detail-actions"><QuickContactActions name={person || companyName || item.title} email={email} phone={phoneValue} subject={`Following up: ${item.title}`} dnd={dnd} onClearDnd={() => void markDnd(item, false)} />{!dnd && (email || phoneValue) && <button type="button" className="crm-card-icon crm-dnd-on" title="Turn on do not disturb" aria-label={`Turn on do not disturb for ${person || companyName || item.title}`} onClick={() => void markDnd(item, true)}><Ico icon={BellOff} size={15} /></button>}</div>
            </section>
            <section className="crm-detail-sec"><h3>Project</h3>
              <dl><div><dt>Source</dt><dd className="crm-source"><Ico icon={sourceIcon(item.source)} size={14} />{sourceLabel(item.source)}</dd></div>
                {item.project_type && <div><dt>Service</dt><dd>{item.project_type}</dd></div>}
                {item.project_location && <div><dt>Location</dt><dd>{item.project_location}</dd></div>}
                {facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
                {leadDetails(item.notes) && <div className="crm-detail-msg"><dt>Details</dt><dd>{leadDetails(item.notes)}</dd></div>}</dl>
            </section>
            {images.length > 0 && <section className="crm-detail-sec"><h3>Photos ({images.length})</h3><div className="crm-gallery">{images.map((src, i) => <button type="button" key={src} onClick={() => setLightbox({ images, index: i })} aria-label={`Open photo ${i + 1}`}><img src={src} alt={`Photo ${i + 1}`} loading="lazy" /></button>)}</div></section>}
            {item.contact_id && <section className="crm-detail-sec"><h3>Tags</h3><div className="crm-card-tags">{tags.map((tag) => <span key={tag} className="crm-card-tag"><Ico icon={Tag} size={11} />{tag}<button type="button" className="crm-card-tag-x" aria-label={`Remove tag ${tag}`} onClick={() => void bulk({ action: "tagContacts", ids: [item.contact_id!], tag, on: false }, `Tag “${tag}” removed.`)}>×</button></span>)}<button type="button" className="crm-card-tag add" onClick={() => void addTagTo([item.contact_id!])}>＋ Tag</button></div></section>}
            <section className="crm-detail-sec"><h3>Notes</h3><button type="button" className="crm-detail-notes-btn" onClick={() => { setDetailId(""); setEditingOpp(item); setModal("opportunity-notes"); }}><Ico icon={NotebookPen} size={14} /> {notesCount ? `${notesCount} note${notesCount === 1 ? "" : "s"} · add or view` : "Add a note"}</button>
              {item.notes && <details className="crm-card-answers"><summary>Full form answers &amp; website visit</summary><pre>{item.notes}</pre></details>}</section>
          </div>
          <footer className="crm-detail-foot">
            <button type="button" className="crm-detail-book" onClick={() => { setDetailId(""); setBookFor({ clientId: item.client_id || scopeClientId || "", prefill: { name: person || companyName || item.title, phone: phoneValue, email, notes: [item.title, item.project_type, item.project_location].filter(Boolean).join(" · "), images } }); }}><Ico icon={CalendarPlus} size={16} /> {(() => { const c = data.clients.find((x) => x.id === (item.client_id || scopeClientId)) as { name?: string; services?: Array<{ name?: string }> } | undefined; return isTradeBusiness(c?.name || "", c?.services || []) ? "Book job" : "Schedule appointment"; })()}</button>
            {phoneValue && <Suspense fallback={null}><AiCallButton className="crm-detail-book va-callbtn" clientId={item.client_id || scopeClientId || ""} phone={phoneValue} name={person || companyName || item.title} contactId={item.contact_id || undefined} /></Suspense>}
            <button type="button" className="crm-detail-save" onClick={async () => { if (valueEditId === item.id) await saveOpportunityValue(item); setDetailId(""); setNotice({ text: `“${item.title}” saved.` }); }}><Ico icon={Check} size={16} /> Save</button>
          </footer>
        </aside>
      </div>; })()}
    {bookFor && <Suspense fallback={null}><QuickBook scopeClientId={bookFor.clientId} prefill={bookFor.prefill} onClose={() => setBookFor(null)} onBooked={(msg) => setNotice({ text: msg || "Appointment booked." })} /></Suspense>}
    {lightbox && <div className="crm-lightbox" role="dialog" aria-modal="true" aria-label="Photo" onMouseDown={(event) => { if (event.target === event.currentTarget) setLightbox(null); }} onKeyDown={(event) => { if (event.key === "Escape") setLightbox(null); if (event.key === "ArrowRight") setLightbox({ ...lightbox, index: (lightbox.index + 1) % lightbox.images.length }); if (event.key === "ArrowLeft") setLightbox({ ...lightbox, index: (lightbox.index - 1 + lightbox.images.length) % lightbox.images.length }); }} tabIndex={-1} ref={(el) => el?.focus()}>
      <img src={lightbox.images[lightbox.index]} alt={`Photo ${lightbox.index + 1}`} />
      {lightbox.images.length > 1 && <><button type="button" className="crm-lb-nav prev" aria-label="Previous photo" onClick={() => setLightbox({ ...lightbox, index: (lightbox.index - 1 + lightbox.images.length) % lightbox.images.length })}>‹</button><button type="button" className="crm-lb-nav next" aria-label="Next photo" onClick={() => setLightbox({ ...lightbox, index: (lightbox.index + 1) % lightbox.images.length })}>›</button></>}
      <div className="crm-lb-bar"><span>{lightbox.index + 1} / {lightbox.images.length}</span><a href={lightbox.images[lightbox.index]} target="_blank" rel="noopener noreferrer">Open full size</a><button type="button" onClick={() => setLightbox(null)}>Close</button></div>
    </div>}
    {modal === "opportunity-notes" && editingOpp && <CrmNotesPanel title={editingOpp.title} formAnswers={editingOpp.notes || ""} formDate={(editingOpp as { created_at?: string }).created_at || editingOpp.updated_at} notes={data.activities.filter((note) => note.opportunity_id === editingOpp.id)} onClose={() => setModal("")} onChanged={async (payload) => { setError(""); try { const response = await fetch("/api/crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload.action === "addActivity" ? { ...payload, opportunityId: editingOpp.id } : payload) }); const result = await response.json() as { error?: string }; if (!response.ok) throw new Error(result.error || "Could not save this note."); await load(); return true; } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save this note."); return false; } }} />}
    {modal && modal !== "opportunity-notes" && <div className="crm-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setModal(""); }}><form className="crm-modal" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); const read = (key: string) => String(form.get(key) || ""); if (modal === "contact") void save({ action: "saveContact", id: read("id"), firstName: read("firstName"), lastName: read("lastName"), email: read("email"), phone: read("phone"), company: read("company"), clientId: read("clientId"), notes: read("notes"), tags: tagDraft.split(",").map((tag) => tag.trim()).filter(Boolean) }); if (modal === "opportunity") void save({ action: "createOpportunity", title: read("title"), pipelineId: pipeline?.id, stageId: read("stageId"), contactId: read("contactId"), clientId: read("clientId"), assignedTo: read("assignedTo"), value: read("value"), expectedCloseDate: read("expectedCloseDate"), notes: read("notes"), source: read("source"), projectType: read("projectType"), projectLocation: read("projectLocation"), newContact: { firstName: read("ncFirst"), lastName: read("ncLast"), email: read("ncEmail"), phone: read("ncPhone") } }); if (modal === "opportunity-edit" && editingOpp) void save({ action: "updateOpportunity", id: editingOpp.id, title: read("title"), projectType: read("projectType"), projectLocation: read("projectLocation"), value: read("value"), notes: read("notes"), assignedTo: read("assignedTo"), expectedCloseDate: read("expectedCloseDate"), contactId: read("contactId"), clientId: read("clientId"), newContact: { firstName: read("ncFirst"), lastName: read("ncLast"), email: read("ncEmail"), phone: read("ncPhone"), company: read("ncCompany") } }); if (modal === "opportunity-notes" && editingOpp) { const text = read("body").trim(); if (text) void save({ action: "addActivity", opportunityId: editingOpp.id, body: text }); else setModal(""); } if (modal === "pipeline") void save({ action: "createPipeline", name: read("name"), description: read("description"), stages: read("stages").split(",").map((x) => x.trim()).filter(Boolean) }); if (modal === "stage") void save({ action: "createStage", pipelineId: pipeline?.id, name: read("name") }); if (modal === "edit-stage" && editingStage) void save({ action: "updateStage", pipelineId: pipeline?.id, stageId: editingStage.id, name: read("name") }); if (modal === "delete-stage" && editingStage) void save({ action: "deleteStage", pipelineId: pipeline?.id, stageId: editingStage.id, moveToStageId: read("moveToStageId") }); }}>
      <h2>{modal === "contact" ? "Add contact" : modal === "contact-details" ? "Contact details" : modal === "opportunity" ? "New opportunity" : modal === "opportunity-edit" ? "Edit card" : modal === "opportunity-notes" ? "Notes" : modal === "pipeline" ? "Create pipeline" : modal === "stage" ? "Add pipeline stage" : modal === "edit-stage" ? "Rename stage" : "Delete stage"}</h2>
      {modal === "contact" && <><input type="hidden" name="id" value={editingContact?.id || ""} /><div className="crm-form-grid"><label>First name<input name="firstName" defaultValue={editingContact?.first_name} /></label><label>Last name<input name="lastName" defaultValue={editingContact?.last_name} /></label><label>Email<input type="email" name="email" defaultValue={editingContact?.email} /></label><label>Phone<input name="phone" defaultValue={editingContact?.phone} /></label><label>Company<input name="company" defaultValue={editingContact?.company} /></label>{scopeClientId ? <input type="hidden" name="clientId" value={scopeClientId} /> : <label>Client<select name="clientId" defaultValue={editingContact?.client_id || ""}><option value="">No client</option>{data.clients.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}</div><label>Tags<input list="crm-tag-options-modal" value={tagDraft} onChange={(event) => setTagDraft(event.target.value)} placeholder="e.g. hot lead, kitchen, newsletter" /><datalist id="crm-tag-options-modal">{allTags.map((tag) => <option key={tag} value={tagDraft.includes(",") ? `${tagDraft.slice(0, tagDraft.lastIndexOf(",") + 1)} ${tag}` : tag} />)}</datalist><small>Separate tags with commas.</small></label><label>Notes<textarea name="notes" rows={3} defaultValue={editingContact?.notes} /></label></>}
      {modal === "contact-details" && viewingContact && <div className="crm-contact-detail-card"><b>{viewingClient?.contact || personName(viewingContact)}</b>{viewingClient?.name && <p>{viewingClient.name}</p>}{viewingClient?.email || viewingContact.email ? <p><span>Email</span><a href={`mailto:${encodeURIComponent(viewingClient?.email || viewingContact.email || "")}`}>{viewingClient?.email || viewingContact.email}</a></p> : null}{viewingClient?.phone || viewingContact.phone ? <p><span>Phone</span><a href={`tel:${(viewingClient?.phone || viewingContact.phone || "").replace(/[^+\d]/g, "")}`}>{viewingClient?.phone || viewingContact.phone}</a></p> : null}{viewingContact.notes && <p><span>Notes</span>{viewingContact.notes}</p>}{viewingContact.client_id && <button type="button" className="secondary-button" onClick={() => { setModal(""); onOpenClient(viewingContact.client_id!); }}><Ico icon={Building2} /> Open {data.clients.find((item) => item.id === viewingContact.client_id)?.name || "client"}</button>}</div>}
      {modal === "opportunity-edit" && editingOpp && <><label>Name<input name="title" required defaultValue={editingOpp.title} /></label><div className="crm-form-grid"><label>Contact<select name="contactId" defaultValue={editingOpp.contact_id || ""}><option value="">No contact linked</option>{data.contacts.map((item) => <option key={item.id} value={item.id}>{[item.first_name, item.last_name].filter(Boolean).join(" ") || item.email}</option>)}</select></label>{scopeClientId ? <input type="hidden" name="clientId" value={scopeClientId} /> : <label>Client<select name="clientId" defaultValue={editingOpp.client_id || ""}><option value="">No client</option>{data.clients.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}<label>Assigned to<select name="assignedTo" defaultValue={editingOpp.assigned_to || ""}><option value="">Unassigned</option>{data.staff.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Value ({accountSymbol()})<input type="number" name="value" min="0" step="0.01" defaultValue={editingOpp.value || 0} /></label><label>Target date<input type="date" name="expectedCloseDate" defaultValue={editingOpp.expected_close_date?.slice(0, 10) || ""} /></label><label>Project type<input name="projectType" list="crm-project-types" placeholder="e.g. Full renovation" defaultValue={editingOpp.project_type || ""} /></label><label>Project location<input name="projectLocation" placeholder="e.g. Galway city" defaultValue={editingOpp.project_location || ""} /></label></div>{projectTypeList(editingOpp.client_id || scopeClientId)}<label>Notes<textarea name="notes" rows={3} defaultValue={editingOpp.notes} /></label><details className="crm-new-contact"><summary>＋ Add a new contact to this card</summary><div className="crm-form-grid"><label>First name<input name="ncFirst" /></label><label>Last name<input name="ncLast" /></label><label>Email<input type="email" name="ncEmail" /></label><label>Phone<input name="ncPhone" /></label><label>Company<input name="ncCompany" /></label></div><small>Filling this in creates the contact and links it to this card.</small></details></>}
      {modal === "opportunity" && <><label>Opportunity name<input name="title" required defaultValue={aiPrefill.title || ""} /></label><div className="crm-form-grid"><label>Contact<select name="contactId"><option value="">No contact linked</option>{data.contacts.map((item) => <option key={item.id} value={item.id}>{[item.first_name, item.last_name].filter(Boolean).join(" ") || item.email}</option>)}</select></label>{scopeClientId ? <input type="hidden" name="clientId" value={scopeClientId} /> : <label>Client<select name="clientId"><option value="">No client</option>{data.clients.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}<label>Stage<select name="stageId">{pipeline?.stages.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Assigned to<select name="assignedTo"><option value="">Unassigned</option>{data.staff.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Value ({accountSymbol()})<input type="number" name="value" min="0" step="0.01" defaultValue={aiPrefill.value || "0"} /></label><label>Target close date<input type="date" name="expectedCloseDate" /></label><label>Source<select name="source" defaultValue="Manual">{SOURCE_OPTIONS.map((option) => <option key={option}>{option}</option>)}</select></label><label>Project type<input name="projectType" list="crm-project-types" placeholder="e.g. Full renovation" /></label><label>Project location<input name="projectLocation" placeholder="e.g. Galway city" /></label></div>{projectTypeList(scopeClientId || clientFilter)}<fieldset className="crm-new-contact"><legend>New contact details (used when no contact is linked)</legend><div className="crm-form-grid"><label>First name<input name="ncFirst" placeholder="Defaults to the opportunity name" defaultValue={(aiPrefill.name || "").split(" ")[0] || ""} /></label><label>Last name<input name="ncLast" defaultValue={(aiPrefill.name || "").split(" ").slice(1).join(" ")} /></label><label>Email<input type="email" name="ncEmail" defaultValue={aiPrefill.email || ""} /></label><label>Phone<input name="ncPhone" defaultValue={aiPrefill.phone || ""} /></label></div></fieldset><label>Notes<textarea name="notes" rows={3} /></label></>}
      {modal === "pipeline" && <><label>Name<input name="name" required /></label><label>Description<input name="description" /></label><label>Stages, in order<input name="stages" defaultValue="New lead, Contacted, Qualified, Appointment booked, Proposal sent, Won, Lost" /><small>Separate stages with commas. Won and Lost stages are added if missing.</small></label></>}
      {modal === "stage" && <><p>Add a stage to {pipeline?.name || "this pipeline"}. You can name it anything that fits your sales process.</p><label>Stage name<input name="name" maxLength={80} placeholder="e.g. Needs follow-up" required autoFocus /></label></>}
      {modal === "edit-stage" && editingStage && <><p>Change the name of this stage. Opportunities already in it will stay in place.</p><label>Stage name<input name="name" maxLength={80} defaultValue={editingStage.name} required autoFocus /></label></>}
      {modal === "delete-stage" && editingStage && <>{(() => { const count = opportunities.filter((item) => item.stage_id === editingStage.id).length; const targets = pipeline?.stages.filter((item) => item.id !== editingStage.id) || []; return <><p>Delete <b>{editingStage.name}</b> from {pipeline?.name || "this pipeline"}?{count ? ` Its ${count} ${count === 1 ? "opportunity will" : "opportunities will"} be moved first.` : " This stage is empty."}</p>{count > 0 && <label>Move opportunities to<select name="moveToStageId" defaultValue={targets[0]?.id} required>{targets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}</>; })()}</>}
      <footer>{modal === "opportunity-edit" && editingOpp && <button type="button" className="modal-delete-button" onClick={() => { const target = editingOpp; setModal(""); void deleteOpportunity(target); }}><Ico icon={Trash2} size={14} /> Delete</button>}<button type="button" className="secondary-button" onClick={() => setModal("")}>{modal === "contact-details" ? "Close" : "Cancel"}</button>{modal !== "contact-details" && <button type="submit" className={modal === "delete-stage" ? "danger-button" : "primary-button"} disabled={busy}>{busy ? "Saving…" : modal === "delete-stage" ? "Delete stage" : "Save"}</button>}</footer>
    </form></div>}
    {ioModal === "import" && <ImportContactsModal existing={realData.contacts} clients={realData.clients} scopeClientId={scopeClientId} onClose={() => setIoModal("")} onDone={(message) => { setNotice({ text: message }); void load().catch(() => undefined); }} />}
    {(ioModal === "dupes" || ioModal === "merge-selected") && <MergeDuplicatesModal title={ioModal === "dupes" ? "Duplicate contacts" : "Merge selected contacts"} groups={ioModal === "dupes" ? duplicateGroups : (canMergeSelected ? [{ reason: "Selected", contacts: selectedForMerge }] : [])} tagsByContact={tagsByContact} opportunityCount={(id) => oppCountByContact.get(id) || 0} onClose={() => setIoModal("")} onMerged={async (message) => { setNotice({ text: message }); if (ioModal === "merge-selected") { setSelectedContactIds([]); setIoModal(""); } await load().catch(() => undefined); }} />}
  </section>;
}

/** Demo leads for "Sample data": 2–4 cards in each open stage plus a couple won, in the account's own pipeline. */
/** The client's own work photos (same source + cache Scheduling's sample data uses) so sample leads can show real photo previews. */
function useSampleGallery(scope: string, enabled: boolean): string[] {
  const read = (): string[] => { try { const v = scope ? window.localStorage.getItem(`f2b-site-sample-${scope}`) : null; if (!v) return []; const site = JSON.parse(v) as { gallery?: string[]; work?: Record<string, string[]> }; return [...new Set([...(site.gallery || []), ...Object.values(site.work || {}).flat()])].filter((u) => typeof u === "string" && u).slice(0, 24); } catch { return []; } };
  const [gallery, setGallery] = useState<string[]>(() => (enabled ? read() : []));
  useEffect(() => {
    if (!enabled || !scope) { setGallery((g) => (g.length ? [] : g)); return; }
    setGallery(read());
    let live = true;
    fetch(`/api/scheduling?clientId=${encodeURIComponent(scope)}&view=site`, { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).then((v: { services?: string[]; locations?: string[]; team?: string[]; photos?: Record<string, string>; work?: Record<string, string[]>; gallery?: string[] } | null) => {
      if (!v || !live) return;
      const next = { services: v.services || [], locations: v.locations || [], team: v.team || [], photos: v.photos || {}, work: v.work || {}, gallery: v.gallery || [] };
      try { window.localStorage.setItem(`f2b-site-sample-${scope}`, JSON.stringify(next)); } catch { /* storage blocked */ }
      setGallery([...new Set([...next.gallery, ...Object.values(next.work).flat()])].filter(Boolean).slice(0, 24));
    }).catch(() => { /* keep cached photos */ });
    return () => { live = false; };
  }, [scope, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return gallery;
}

function withSampleLeads(real: Payload, scopeClientId: string, moves: Record<string, string>, gone: string[], gallery: string[] = []): Payload {
  const pipelines: Pipeline[] = real.pipelines.length ? real.pipelines : [{ id: "sample-pipeline", name: "Sales pipeline", description: "", stages: ["New lead", "Contacted", "Qualified", "Proposal sent", "Appointment booked", "Won", "Lost"].map((name, i) => ({ id: `sample-stage-${i}`, name, position: i, category: name === "Won" ? "won" as const : name === "Lost" ? "lost" as const : "open" as const })) }];
  const clientName = real.clients.find((c) => c.id === scopeClientId)?.name || real.clients[0]?.name || "";
  const tattoo = /tattoo|ink|poppy|piercing/i.test(clientName), roof = /roof/i.test(clientName);
  const avg = tattoo ? 280 : roof ? 4200 : 1500;
  const people: Array<[string, string, string, string, string]> = tattoo ? [
    ["Aoife", "Brennan", "Fine line floral · forearm", "Instagram", "Fine line"], ["Jade", "Murphy", "Helix piercing", "Instagram", "Piercing"], ["Ciarán", "Doyle", "Cover-up · shoulder", "Website form", "Cover-up"],
    ["Megan", "Walsh", "Lobe piercings x2", "WhatsApp", "Piercing"], ["Niamh", "Kelly", "Realism portrait · calf", "Google Ads", "Realism"], ["Conor", "Byrne", "Blackwork sleeve", "Website form", "Blackwork"],
    ["Sophie", "Ryan", "Matching tattoos x2", "Instagram", "Fine line"], ["Liam", "O'Neill", "Script · ribs", "ChatGPT", "Lettering"], ["Ella", "Fitzgerald", "Floral half sleeve", "Referral", "Colour"],
    ["Darragh", "Quinn", "Geometric chest piece", "Google Ads", "Geometric"], ["Chloe", "Nolan", "Septum piercing", "WhatsApp", "Piercing"], ["Sean", "Kavanagh", "Memorial piece · wrist", "Website form", "Fine line"],
  ] : [
    ["Mary", "Burke", roof ? "Storm leak · kitchen" : "New enquiry", "Website form", roof ? "Repair" : "Enquiry"], ["John", "Doyle", roof ? "Gutter cleaning" : "Quote request", "Google Ads", "Maintenance"], ["Sinéad", "Kelly", roof ? "New flat roof" : "Site visit", "WhatsApp", "New build"],
    ["Tom", "Walsh", roof ? "Chimney repair" : "Callback", "Google Business", "Repair"], ["Paul", "Ryan", roof ? "Full re-roof" : "Price check", "Website form", "Replacement"], ["Áine", "Murphy", roof ? "Velux install" : "Consultation", "Referral", "Install"],
    ["Declan", "Moore", roof ? "Fascia & soffit" : "Follow-up", "Google Ads", "Maintenance"], ["Orla", "Byrne", roof ? "Slate replacement" : "New enquiry", "ChatGPT", "Repair"], ["Kevin", "Brady", roof ? "Moss removal" : "Quote request", "Bing", "Maintenance"],
    ["Emma", "Healy", roof ? "Extension roof" : "Site visit", "Google Ads", "New build"], ["Mark", "Daly", roof ? "Leadwork" : "Callback", "WhatsApp", "Repair"], ["Ruth", "Power", roof ? "Roof survey" : "Consultation", "Referral", "Survey"],
  ];
  const scopeClient = real.clients.find((c) => c.id === scopeClientId) || (scopeClientId ? real.clients[0] : undefined);
  const localeClient = scopeClient ? { ...scopeClient, tax: { country: scopeClient.taxCountry } } : undefined;
  const towns = clientSamplePlaces(localeClient).areas; const uk = clientCountry(localeClient) === "GB";
  const contacts: Contact[] = []; const opportunities: Opportunity[] = [];
  const now = Date.now();
  // About two in three sample leads carry 1–5 of the client's own work photos, like real website-form uploads.
  const samplePhotos = (i: number): string[] => { if (!gallery.length || i % 3 === 2) return []; const n = [2, 1, 4, 3, 5, 1][i % 6]; return Array.from({ length: Math.min(n, gallery.length) }, (_, k) => gallery[(i * 3 + k) % gallery.length]); };
  for (const pipe of pipelines.slice(0, 1)) {
    const open = pipe.stages.filter((x) => x.category === "open").sort((a, b) => a.position - b.position);
    const won = pipe.stages.find((x) => x.category === "won");
    const slots = [...open.flatMap((st, i) => Array.from({ length: Math.max(1, 4 - Math.floor(i / 2)) }, () => st.id)), ...(won ? [won.id, won.id] : [])];
    slots.slice(0, people.length).forEach((stageId, i) => {
      const [first, last, title, source, type] = people[i];
      const id = `sample-opp-${i}`, cid = `sample-contact-${i}`, at = new Date(now - (i * 19 + 2) * 3_600_000).toISOString();
      if (gone.includes(id)) return;
      contacts.push({ id: cid, client_id: scopeClientId || null, first_name: first, last_name: last, email: `${first.toLowerCase().replace(/[^a-z]/g, "")}.${last.toLowerCase().replace(/[^a-z]/g, "")}@example.com`, phone: uk ? `+447700${String(900000 + i * 731).slice(0, 6)}` : `+35387${String(1000000 + i * 137531).slice(0, 7)}`, company: "", source, notes: "", created_at: at, updated_at: at });
      opportunities.push({ id, pipeline_id: pipe.id, stage_id: moves[id] || stageId, contact_id: cid, client_id: scopeClientId || null, title, value: Math.round(avg * (0.6 + (i % 4) * 0.35)), currency: "", notes: "", source, project_type: type, project_location: towns[i % towns.length], sort_order: i, first_name: first, last_name: last, email: "", phone: "", company: "", photos: samplePhotos(i), updated_at: at } as Opportunity);
    });
  }
  return { ...real, pipelines, contacts: [...contacts, ...real.contacts], opportunities: [...opportunities, ...real.opportunities] };
}
