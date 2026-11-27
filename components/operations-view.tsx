"use client";

import { SeoListingsOps } from "@/components/seo-listings";
import { appAlert, appConfirm, appPrompt } from "./app-dialog";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { readFocusClient, setFocusClient, useFocusClient } from "@/lib/focus-client";
import { BrandIcon } from "./brand-icon";
import { ConnectionDots } from "./connection-dots";
import { Briefcase, CircleCheck, Presentation, FileText, Globe, Check, Link2, Mail, MapPin, Megaphone, MessageCircle, Star, Search, type LucideIcon } from "lucide-react";
import { AiVisibilityPanel } from "./ai-visibility-panel";
import { RankTrackingPanel } from "./rank-tracking-panel";
import { SiteFormsPanel } from "./site-forms-panel";
import { LinkBioPanel } from "./link-bio-panel";
import { SetupWizard } from "./setup-wizard";
const SocialPlanner = lazy(() => import("./social-planner").then((module) => ({ default: module.SocialPlanner })));
const DomainsDnsView = lazy(() => import("./domains-dns-view").then((module) => ({ default: module.DomainsDnsView })));
const ClientContracts = lazy(() => import("./client-contracts").then((module) => ({ default: module.ClientContracts })));
const ProposalStudioView = lazy(() => import("./proposal-studio-view").then((module) => ({ default: module.ProposalStudioView })));
const OnboardingAdmin = lazy(() => import("./onboarding-admin").then((module) => ({ default: module.OnboardingAdmin })));
const EmailMarketingView = lazy(() => import("./email-marketing-view").then((module) => ({ default: module.EmailMarketingView })));

// Operations Centre: one admin-only page that reuses existing features (SEO, Google Ads, Websites,
// Domains & DNS, Reports, Tasks). It reads the workspace already loaded in the app, so the
// Overview adds no database reads; Websites & Domains reads one small site registry table once.

type OpsClient = {
  id: string; name: string; status: string; logo?: string; color?: string;
  services?: Array<{ name: string }>;
  googleAdsAccountId?: string; metaAdsAccountId?: string; googleSearchConsoleAccountId?: string; googleAnalyticsAccountId?: string;
  googleBusinessProfileAccountId?: string; googleBusinessProfileLocationId?: string; wordpressSiteUrl?: string; website?: string;
};
type OpsTask = { id: string; clientId: string; title?: string; status: string; due?: string; dueAt?: string; repeat?: string; paused?: boolean; aiRunAt?: string; completedAt?: string; aiDismissedAt?: string; aiApprovals?: Array<{ status?: string }>; aiRunState?: string };

// Websites → Templates: every site built in the website builder can be reused as a template for another
// client (the builder offers it when a client's site has no pages yet).
function SiteTemplatesPanel({ clients, onEdit }: { clients: OpsClient[]; onEdit: (client: OpsClient) => void }) {
  const [rows, setRows] = useState<Array<{ clientId: string; pages: number; updatedAt: string; previewUrl: string }> | null>(null);
  const [useFor, setUseFor] = useState<Record<string, string>>({});
  useEffect(() => { void fetch("/api/sites?templates=1", { cache: "no-store" }).then((r) => r.json()).then((j: { templates?: never[] }) => setRows(j.templates || [])).catch(() => setRows([])); }, []);
  const byId = (id: string) => clients.find((c) => c.id === id);
  const empties = clients.filter((c) => !/^agency$/i.test(c.name.trim()) && statusOf(c) === "active");
  if (rows === null) return <div className="page-loading" role="status" aria-label="Loading templates…"><i /></div>;
  return <div className="ops-templates">
    <p className="ops-more">Every site you build is a template. Pick “Use for…” to start another client from it.</p>
    {!rows.length ? <p className="ops-empty">No builder sites yet. Open a client in Sites &amp; domains → Edit website to build the first one.</p>
      : <div className="ops-template-grid">{rows.map((row) => { const client = byId(row.clientId); if (!client) return null; return <article key={row.clientId} className="ops-template-card">
        <a className="ops-template-thumb" href={row.previewUrl || undefined} target="_blank" rel="noreferrer" aria-label={`Open the ${client.name} site`}>{row.previewUrl ? <iframe src={row.previewUrl} title={`${client.name} site preview`} loading="lazy" tabIndex={-1} sandbox="allow-same-origin allow-scripts" /> : <span>No preview yet</span>}</a>
        <header><span className="ops-client">{client.logo ? <img src={client.logo} alt="" /> : <i style={{ background: client.color || "#d9dee3" }} />}<b>{client.name} template</b></span><small>{row.pages} page{row.pages === 1 ? "" : "s"}{row.updatedAt ? ` · edited ${new Date(row.updatedAt).toLocaleDateString("en-IE", { day: "numeric", month: "short" })}` : ""}</small></header>
        <div className="ops-template-actions">
          <button type="button" className="secondary-button" onClick={() => onEdit(client)}>Edit template</button>
          <select aria-label={`Use the ${client.name} template for a client`} value={useFor[row.clientId] || ""} onChange={(event) => setUseFor((cur) => ({ ...cur, [row.clientId]: event.target.value }))}><option value="">Use for…</option>{empties.filter((c) => c.id !== client.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          {useFor[row.clientId] && <button type="button" className="primary-button" onClick={() => { const target = byId(useFor[row.clientId]); if (target) onEdit(target); }}>Open builder</button>}
        </div>
      </article>; })}</div>}
  </div>;
}
type SiteRow = { clientId: string; backend: string; previewUrl: string; repo: string; branch: string; updatedAt: string };
// Where everything lives: Clients · Google Ads (Setup · Manage · Performance) · SEO (Setup · Research ·
// Performance) · Sites (Overview · Funnels · Link in bio · Forms · Email) · Reports. Google Maps listing lives in the client profile.
const OPS_TABS: Array<[OperationsTab, string, LucideIcon]> = [["clients", "Clients", Briefcase], ["tasks", "Tasks", CircleCheck], ["sites", "Sites", Globe], ["seo", "SEO", Search], ["ads", "Google Ads", Megaphone], ["reports", "Reports", FileText], ["proposals", "Proposals", Presentation]];
export type OperationsTab = "overview" | "clients" | "tasks" | "ads" | "seo" | "sites" | "reports" | "proposals" | "onboarding";
type SeoMode = "setup" | "keywords" | "competitors" | "backlinks" | "listings" | "pages" | "overview" | "ranks" | "audit" | "ai";
const SEO_MAIN: Array<{ key: string; label: string; views: Array<[SeoMode, string]> }> = [
  { key: "setup", label: "Setup", views: [["setup", "Setup"]] },
  { key: "research", label: "Research", views: [["keywords", "Keywords"], ["competitors", "Competitors"], ["backlinks", "Backlinks"], ["listings", "Listings & links"]] },
  { key: "performance", label: "Performance", views: [["pages", "Pages"], ["overview", "Search Console"], ["ranks", "Rankings"], ["audit", "Site health"], ["ai", "AI visibility"]] },
];
const seoMainOf = (mode: SeoMode) => SEO_MAIN.find((group) => group.views.some(([key]) => key === mode)) || SEO_MAIN[2];
type AdsMode = "setup" | "manage" | "performance";
type SitesTab = "overview" | "funnels" | "bio" | "forms" | "email" | "automations" | "domains" | "media";
type SiteMode = "sites" | "settings" | "media" | "templates";
/** Older links/state used other tabs; map them onto the current areas (+ the sub-view they opened). */
export function normalizeOpsTab(value: string): { tab: OperationsTab; sub?: string } {
  const legacy: Record<string, { tab: OperationsTab; sub?: string }> = {
    keywords: { tab: "seo", sub: "keywords" }, ai: { tab: "seo", sub: "ai" }, backlinks: { tab: "seo", sub: "backlinks" }, competitors: { tab: "seo", sub: "competitors" }, ranks: { tab: "seo", sub: "ranks" }, pages: { tab: "seo", sub: "pages" },
    local: { tab: "clients", sub: "maps" }, audits: { tab: "reports", sub: "audits" }, proposals: { tab: "proposals", sub: "proposals" }, "report-keywords": { tab: "proposals", sub: "keywords" }, prospecting: { tab: "proposals", sub: "proposals" },
    websites: { tab: "sites", sub: "overview" }, funnels: { tab: "sites", sub: "funnels" }, funnel: { tab: "sites", sub: "funnels" }, bio: { tab: "sites", sub: "bio" }, "link-in-bio": { tab: "sites", sub: "bio" }, media: { tab: "sites", sub: "media" }, "media-library": { tab: "sites", sub: "media" }, templates: { tab: "sites", sub: "templates" }, forms: { tab: "sites", sub: "forms" }, submissions: { tab: "sites", sub: "submissions" },
    email: { tab: "sites", sub: "email" }, emails: { tab: "sites", sub: "email" }, domains: { tab: "sites", sub: "domains" }, dns: { tab: "sites", sub: "domains" }, automations: { tab: "sites", sub: "automations" }, "system-emails": { tab: "sites", sub: "system" }, leadfactory: { tab: "clients" },
  };
  return legacy[value] || { tab: (OPS_TABS.some(([key]) => key === value) ? value : "clients") as OperationsTab }; // Onboarding removed: old links land on Clients
}
export type CommunityResult = { url: string; title: string; snippet: string; platform: string };
type Check = { label: string; ok: boolean; page?: string };

const SERVICE_ALIASES: Record<string, string> = { "Web Design & Development": "Website", Sites: "Website" };
const serviceName = (name: string) => SERVICE_ALIASES[name] || name;

function connectionChecks(client: OpsClient, hasSite: boolean): Check[] {
  const services = new Set((client.services || []).map((service) => serviceName(service.name)));
  const checks: Check[] = [];
  if (services.has("Google Ads")) checks.push({ label: "Google Ads", ok: Boolean(client.googleAdsAccountId), page: "Google Ads" });
  if (services.has("Meta Ads")) checks.push({ label: "Meta Ads", ok: Boolean(client.metaAdsAccountId), page: "Meta Ads" });
  if (services.has("SEO")) {
    checks.push({ label: "Search Console", ok: Boolean(client.googleSearchConsoleAccountId), page: "SEO" });
    checks.push({ label: "Analytics", ok: Boolean(client.googleAnalyticsAccountId), page: "SEO" });
    checks.push({ label: "Business Profile", ok: Boolean(client.googleBusinessProfileLocationId || client.googleBusinessProfileAccountId), page: "SEO" });
  }
  if (services.has("Website")) checks.push({ label: "Website", ok: hasSite || Boolean(client.wordpressSiteUrl), page: "Sites" });
  return checks;
}

const hostOf = (value?: string) => { try { return value ? new URL(/^https?:\/\//.test(value) ? value : `https://${value}`).hostname : ""; } catch { return ""; } };

/** WordPress admin (the WordPress editor) for a client's WordPress site URL. */
function wpAdminUrl(siteUrl: string) {
  try { const url = new URL(/^https?:\/\//i.test(siteUrl) ? siteUrl : `https://${siteUrl}`); return `${url.origin}${url.pathname.replace(/\/+$/, "").replace(/\/wp-admin$/, "")}/wp-admin/`; } catch { return siteUrl; }
}

// Client statuses: Active (live services) · Prospect (pitching — proposals, reports, audits only) · Inactive/Archived (disconnected).
type StatusKey = "active" | "prospect" | "inactive";
const statusOf = (client: { status?: string }): StatusKey => /^prospect$/i.test(client.status || "") ? "prospect" : /^(inactive|archived)$/i.test(client.status || "") ? "inactive" : "active";
const STATUS_LABEL: Record<StatusKey, string> = { active: "Active", prospect: "Prospect", inactive: "Inactive" };

/** Client picker for Reports, Audits, Keywords and Proposals: active clients, prospects and inactive clients, with logos. */
function ReportClientPicker({ clients, value, onChange, onAddProspect }: { clients: OpsClient[]; value?: OpsClient; onChange: (id: string) => void; onAddProspect?: (input: { name: string; website?: string }) => Promise<string | null> }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<StatusKey | "all">(value ? statusOf(value) : "active");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false); const [name, setName] = useState(""); const [website, setWebsite] = useState(""); const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) { setQuery(""); setAdding(false); return; }
    const close = (event: MouseEvent | KeyboardEvent) => { if (event instanceof KeyboardEvent ? event.key === "Escape" : !rootRef.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close); document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);
  const q = query.trim().toLowerCase();
  const shown = clients.filter((client) => (view === "all" || statusOf(client) === view) && (!q || client.name.toLowerCase().includes(q)));
  const mark = (client: OpsClient) => client.logo ? <img src={client.logo} alt="" /> : <i style={{ background: client.color || "#d9dee3" }}>{client.name.slice(0, 1)}</i>;
  const pick = (id: string) => { onChange(id); setOpen(false); };
  const save = async () => { if (!onAddProspect || !name.trim()) return; setBusy(true); const id = await onAddProspect({ name: name.trim(), website: website.trim() || undefined }); setBusy(false); if (id) { setName(""); setWebsite(""); pick(id); } };
  return <div className="ops-rpick" ref={rootRef}>
    <button type="button" className="ops-rpick-trigger" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((state) => !state)}>{value ? <>{mark(value)}<b>{value.name}</b>{statusOf(value) !== "active" && <em className={statusOf(value)}>{STATUS_LABEL[statusOf(value)]}</em>}</> : <b>Pick a client or prospect</b>}<span aria-hidden="true">▾</span></button>
    {open && <div className="ops-rpick-menu" role="dialog" aria-label="Pick a client or prospect">
      <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && shown[0]) pick(shown[0].id); }} placeholder="Search clients & prospects…" aria-label="Search clients and prospects" />
      <span className="ops-status-filter" role="tablist" aria-label="Status">{([["active", "Active"], ["prospect", "Prospects"], ["inactive", "Inactive"], ["all", "All"]] as const).map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={view === key} className={view === key ? "active" : ""} onClick={() => setView(key)}>{label}<span>{clients.filter((client) => key === "all" || statusOf(client) === key).length}</span></button>)}</span>
      <ul role="listbox">{shown.map((client) => <li key={client.id}><button type="button" role="option" aria-selected={value?.id === client.id} className={value?.id === client.id ? "on" : ""} onClick={() => pick(client.id)}>{mark(client)}<b>{client.name}</b>{view === "all" && statusOf(client) !== "active" && <em className={statusOf(client)}>{STATUS_LABEL[statusOf(client)]}</em>}</button></li>)}{!shown.length && <li className="ops-rpick-empty">{view === "prospect" && !q ? "No prospects yet." : "No matches."}</li>}</ul>
      {onAddProspect && (adding ? <div className="ops-rpick-add"><input value={name} onChange={(event) => setName(event.target.value)} placeholder="Business name" aria-label="Business name" autoFocus /><input value={website} onChange={(event) => setWebsite(event.target.value)} placeholder="Website (optional)" aria-label="Website" /><button type="button" className="primary-button" disabled={!name.trim() || busy} onClick={() => void save()}>{busy ? "Adding…" : "Add prospect"}</button></div> : <button type="button" className="text-button ops-rpick-new" onClick={() => setAdding(true)}>＋ New prospect</button>)}
    </div>}
  </div>;
}

export function OperationsView({ tasksView, clientsView, clients, tasks, tab: rawTab, onTab, onOpenPage, onOpenWebsite, onOpenDns, onStartOnboarding, onboarding, onCreateGbpTask, onCreateCommunityTask, renderTool, automations, onStartReviews, onEditClient, onPickClient, onOnboardFromProposal, onAddProspect }: { tasksView?: ReactNode; onAddProspect?: (input: { name: string; website?: string; logo?: string }) => Promise<string | null>; clientsView?: ReactNode; onPickClient?: (clientId: string) => void; 
  onStartReviews?: (clientId: string) => string; onEditClient?: (clientId: string) => void;
  onOnboardFromProposal?: (input: import("./proposal-studio-view").OnboardFromProposal) => Promise<string | null>;
  clients: OpsClient[]; tasks: OpsTask[]; tab: string; onTab: (tab: OperationsTab) => void;
  onOpenPage: (page: string, clientId?: string) => void; onOpenWebsite: (client: OpsClient) => void; onOpenDns: () => void;
  onStartOnboarding?: (clientId: string) => void; onboarding?: React.ReactNode; automations?: React.ReactNode; hasLeadFactory?: boolean;
  onCreateGbpTask?: (clientId: string) => string; onCreateCommunityTask?: (clientId: string, results: CommunityResult[]) => string;
  renderTool?: (tool: "keywords" | "seo-keywords" | "seo-overview" | "seo-content" | "seo-competitors" | "seo-backlinks" | "seo-audit" | "audits" | "reports" | "report-keywords" | "media" | "ads" | "site-settings" | "landing" | "surveys" | "funnels" | "submissions" | "seo-pages", clientId: string, opts?: { mode?: "setup" | "manage" | "performance"; onModeChange?: (mode: "setup" | "manage" | "performance") => void }) => React.ReactNode;
}) {
  const [toolClientId, setToolClientIdState] = useState(() => { try { return window.localStorage.getItem("f2b-ops-client") || ""; } catch { return ""; } });
  useFocusClient((id) => { if (id) setToolClientIdState(id); });
  const setToolClientId = (id: string) => { setToolClientIdState(id); if (id) setFocusClient(id); try { window.localStorage.setItem("f2b-ops-client", id); } catch { /* storage unavailable */ } };
  const { tab, sub } = normalizeOpsTab(rawTab === "overview" ? "clients" : rawTab);
  const [workroom, setWorkroom] = useState(false); // client workroom (full client profile) open inside the Clients tab
  const [siteMode, setSiteMode] = useState<SiteMode>("sites");
  const [reportMode, setReportMode] = useState<"audits" | "reports">("reports");
  const [proposalMode, setProposalMode] = useState<"report-keywords" | "proposals" | "contracts">("proposals");
  const [seoMode, setSeoMode] = useState<SeoMode>("pages");
  const [adsMode, setAdsMode] = useState<AdsMode | null>(null); // null = Performance for connected accounts, Setup otherwise
  const [sitesTab, setSitesTab] = useState<SitesTab>("overview");
  const [formsView, setFormsView] = useState<"forms" | "submissions">("forms");
  const [emailStart, setEmailStart] = useState<"campaigns" | "automations" | "system">("campaigns");
  // Old links (e.g. "forms", "local", "automations") land on the right section inside the new tabs.
  useEffect(() => {
    if (!sub) return;
    if (tab === "seo") setSeoMode(sub as SeoMode);
    else if (tab === "reports") setReportMode(sub === "audits" ? "audits" : "reports");
    else if (tab === "proposals") setProposalMode(sub === "keywords" ? "report-keywords" : "proposals");
    else if (tab === "sites") {
      if (sub === "forms" || sub === "submissions") { setSitesTab("forms"); setFormsView(sub); }
      else if (sub === "domains" || sub === "dns") setSitesTab("domains");
      else if (sub === "media") setSitesTab("media");
      else if (sub === "funnels" || sub === "bio") setSitesTab(sub);
      else if (sub === "automations") setSitesTab(automations ? "automations" : "email");
      else if (sub === "email" || sub === "system") { setSitesTab("email"); setEmailStart(sub === "email" ? "campaigns" : sub); }
      else { setSitesTab("overview"); setSiteMode(sub === "media" || sub === "templates" ? sub : "sites"); }
    }
    onTab(tab);
  }, [rawTab]); // eslint-disable-line react-hooks/exhaustive-deps
  const [sites, setSites] = useState<SiteRow[] | null>(null);
  const [siteError, setSiteError] = useState("");
  const [query, setQuery] = useState("");
  const [onbView, setOnbView] = useState<"wizard" | "online">("wizard");
  const [statusView, setStatusView] = useState<StatusKey | "all">("active");
  const active = useMemo(() => clients.filter((client) => statusOf(client) === "active" && !/^agency$/i.test(client.name.trim())), [clients]);
  // Reports, Audits, Keywords and Proposals also work for prospects and inactive clients.
  const reportClients = useMemo(() => clients.filter((client) => !/^agency$/i.test(client.name.trim())), [clients]);
  const [reportClientId, setReportClientId] = useState("");
  useFocusClient(() => setReportClientId(""));
  useEffect(() => {
    if (!(tab === "clients" || tab === "sites") || sites) return;
    fetch("/api/sites?siteRegistry=1", { cache: "no-store" }).then(async (response) => {
      const json = await response.json().catch(() => ({})) as { sites?: SiteRow[]; error?: string };
      if (!response.ok) throw new Error(json.error || "Website list unavailable.");
      setSites(json.sites || []);
    }).catch((reason) => { setSites([]); setSiteError(reason instanceof Error ? reason.message : "Website list unavailable."); });
  }, [tab, seoMode, sites]);
  const siteFor = (id: string) => (sites || []).find((row) => row.clientId === id);
  const isActiveClient = (client: OpsClient) => statusOf(client) === "active";
  const listed = clients.filter((client) => !/^agency$/i.test(client.name.trim()) && (statusView === "all" || statusOf(client) === statusView));
  const rows = listed.filter((client) => !query.trim() || client.name.toLowerCase().includes(query.trim().toLowerCase())).map((client) => {
    const openTasks = tasks.filter((task) => task.clientId === client.id && task.status !== "Done" && !task.aiDismissedAt);
    const approvals = openTasks.filter((task) => (task.aiApprovals || []).some((item) => item.status === "pending") || task.aiRunState === "needs_review").length;
    const checks = connectionChecks(client, Boolean(siteFor(client.id)));
    return { client, openTasks: openTasks.length, approvals, checks, missing: checks.filter((check) => !check.ok) };
  });
  const issues = rows.reduce((sum, row) => sum + row.missing.length, 0);
  const totalApprovals = rows.reduce((sum, row) => sum + row.approvals, 0);

  const selected = active.find((client) => client.id === toolClientId) || active[0];
  const reportSelected = reportClients.find((client) => client.id === reportClientId) || reportClients.find((client) => client.id === toolClientId) || selected;
  const reportPicker = <ReportClientPicker clients={reportClients} value={reportSelected} onChange={setReportClientId} onAddProspect={onAddProspect} />;
  // The top-bar client picker drives every Operations tool; when it's on "All clients", show the client being used there.
  const needsClient = tab !== "clients" && tab !== "tasks" && tab !== "onboarding";
  // Email also works for the agency's own contacts when the agency is picked in the top bar.
  const agencyClient = clients.find((client) => /^agency$/i.test(client.name.trim()));
  const emailClient = agencyClient && toolClientId === agencyClient.id ? { ...agencyClient, id: "", name: "F2B Media (agency)" } : selected;
  useEffect(() => { if (needsClient && selected && !readFocusClient()) setFocusClient(selected.id); }, [needsClient, selected?.id]);
  const seg = <K extends string>(value: K, set: (key: K) => void, items: Array<[K, string]>, label: string) => <span className="ops-seg" role="tablist" aria-label={label}>{items.map(([key, text]) => <button type="button" role="tab" key={key} aria-selected={value === key} className={value === key ? "active" : ""} onClick={() => set(key)}>{text}</button>)}</span>;
  const seoLocation = ((selected as OpsClient & { seoLocations?: string[] } | undefined)?.seoLocations || [])[0] || "Ireland";

  return <section className="ops-centre">
    <div className="page-heading ops-heading"><div><p className="eyebrow">Agency</p><h1>Operations</h1></div>
    </div>
    <div className="ops-tabs" role="tablist" aria-label="Operations sections">
      {OPS_TABS.filter(([key]) => (key !== "clients" || clientsView) && (key !== "tasks" || tasksView) && (!["seo", "ads", "reports", "proposals"].includes(key) || renderTool)).map(([key, label, Icon]) => { const on = tab === key || (key === "clients" && tab === "onboarding"); return <button type="button" role="tab" key={key} aria-selected={on} className={on ? "active" : ""} onClick={() => { if (key === "clients") setWorkroom(false); onTab(key); }}><Icon size={16} strokeWidth={1.9} aria-hidden="true" className="ops-tab-icon" />{label}</button>; })}
    </div>

    {tab === "clients" && <p className="ops-more">Also: {[["Meta Ads", "Meta Ads"], ["Proposals", "Proposals"]].map(([page, label], index) => <span key={page}>{index ? " · " : ""}<button type="button" className="text-button" onClick={() => { if (page === "Proposals") { setProposalMode("proposals"); onTab("proposals"); } else onOpenPage(page); }}>{label}</button></span>)}</p>}
    {tab === "clients" && <>
      <div className="ops-summary">
        <div><b>{active.length}</b><span>Active clients</span></div>
        <button type="button" onClick={() => tasksView ? onTab("tasks") : onOpenPage("Tasks")}><b>{rows.reduce((sum, row) => sum + row.openTasks, 0)}</b><span>Open tasks</span></button>
        <button type="button" onClick={() => tasksView ? onTab("tasks") : onOpenPage("Tasks")}><b>{totalApprovals}</b><span>Waiting for review</span></button>
        <div className={issues ? "warn" : ""}><b>{issues}</b><span>Missing connections</span></div>
      </div>
      {clientsView ? clientsView : <>
      <div className="ops-toolbar"><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search clients…" aria-label="Search clients" /><span className="ops-status-filter" role="tablist" aria-label="Client status">{([["active", "Active"], ["prospect", "Prospects"], ["inactive", "Inactive"], ["all", "All"]] as const).map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={statusView === key} className={statusView === key ? "active" : ""} onClick={() => setStatusView(key)}>{label}<span>{reportClients.filter((c) => key === "all" || statusOf(c) === key).length}</span></button>)}</span>{onStartOnboarding && <button type="button" className="primary-button" onClick={() => onStartOnboarding("")}>＋ Onboard a client</button>}</div>
      <div className="ops-cards">{rows.map(({ client, openTasks, approvals }) => { const services = [...new Set((client.services || []).map((service) => serviceName(service.name)))]; const open = () => { if (clientsView && onPickClient) { onPickClient(client.id); setWorkroom(true); } else onEditClient?.(client.id); }; return <article key={client.id} className={`ops-card${isActiveClient(client) ? "" : " inactive"}`}>
        <button type="button" className="ops-card-head" onClick={open} title={`Open ${client.name}`}>{client.logo ? <img src={client.logo} alt="" /> : <i style={{ background: client.color || "#d9dee3" }}>{client.name.slice(0, 1)}</i>}<span><b>{client.name}</b><small>{services.length ? services.join(" · ") : "No services yet"}</small></span><em className={isActiveClient(client) ? "on" : statusOf(client)}>{STATUS_LABEL[statusOf(client)]}</em></button>
        <div className="ops-card-conn"><small>Integrations</small><ConnectionDots client={client} hasSite={Boolean(siteFor(client.id))} onOpen={(page) => onOpenPage(page, client.id)} /></div>
        <div className="ops-card-stats">
          <button type="button" onClick={() => tasksView ? onTab("tasks") : onOpenPage("Tasks")}><b>{openTasks}</b><small>Open tasks</small></button>
          <button type="button" className={approvals ? "warn" : ""} onClick={() => tasksView ? onTab("tasks") : onOpenPage("Tasks")}><b>{approvals}</b><small>To review</small></button>
          <div><b>{(client.services || []).length}</b><small>Services</small></div>
        </div>
        <div className="ops-card-actions">{clientsView && onPickClient && <button type="button" className="primary-button" onClick={open}>Open client</button>}{onStartOnboarding && <button type="button" className="secondary-button" onClick={() => onStartOnboarding(client.id)}>Onboard</button>}<select aria-label={`Open a tool for ${client.name}`} value="" onChange={(event) => { const value = event.target.value; if (value === "website") onOpenWebsite(client); else if (value.startsWith("tab:")) { setToolClientId(client.id); onTab(value.slice(4) as OperationsTab); } else if (value === "profile") onEditClient?.(client.id); else if (value) onOpenPage(value, client.id); }}><option value="">Tools…</option><option value="website">Website builder</option><option value="tab:ads">Google Ads</option><option value="tab:seo">SEO &amp; AI</option><option value="tab:email">Email</option><option value="tab:reports">Reports</option><option value="Meta Ads">Meta Ads</option>{onEditClient && <option value="profile">Edit profile</option>}</select></div>
      </article>; })}</div>{!rows.length && <p className="ops-empty">No clients match.</p>}</>}
    </>}

    {tab === "ads" && selected && <div className="ops-subbar">{seg(adsMode || (selected.googleAdsAccountId ? "performance" : "setup"), setAdsMode, [["setup", "Setup"], ["manage", "Manage"], ["performance", "Performance"]], "Google Ads sections")}</div>}
    {tab === "seo" && selected && <div className="ops-subbar">{seg(seoMainOf(seoMode).key, (key: string) => setSeoMode(SEO_MAIN.find((group) => group.key === key)!.views[0][0]), SEO_MAIN.map((group) => [group.key, group.label] as [string, string]), "SEO sections")}</div>}
    {tab === "sites" && <div className="ops-subbar">{seg(sitesTab, (key: SitesTab) => { setSitesTab(key); if (key === "overview") setSiteMode("sites"); }, [["overview", "Overview"], ["funnels", "Funnels"], ["bio", "Link in bio"], ["forms", "Forms"], ["email", "Email"], ...(automations ? [["automations", "Automations"]] as Array<[SitesTab, string]> : []), ["domains", "Domains"], ["media", "Media"]], "Sites sections")}</div>}
    {(tab === "seo" || tab === "ads") && selected && (() => { const site = hostOf(selected.website || selected.wordpressSiteUrl); const chips: Array<[string, boolean]> = tab === "ads" ? [["Google Ads account", Boolean(selected.googleAdsAccountId)], ["Website", Boolean(site)]] : [["Website", Boolean(site)], ["Search Console", Boolean(selected.googleSearchConsoleAccountId)], ["Analytics", Boolean(selected.googleAnalyticsAccountId)], ["Business Profile", Boolean(selected.googleBusinessProfileLocationId || selected.googleBusinessProfileAccountId)]]; return <div className="ops-client-strip">
      {site ? <a href={`https://${site}`} target="_blank" rel="noreferrer" className="ops-strip-site">{site}</a> : onEditClient && <button type="button" className="text-button" onClick={() => onEditClient(selected.id)}>Add client website</button>}
      <span className="ops-strip-chips">{chips.map(([label, ok]) => <span key={label} className={ok ? "ok" : "missing"} title={ok ? `${label} connected` : `${label} not connected`}>{ok ? "✓" : "○"} {label}</span>)}</span>
      {chips.some(([, ok]) => !ok) && <button type="button" className="text-button" onClick={() => onOpenPage("Integrations", selected.id)}>Connect ↗</button>}
    </div>; })()}
    {tab === "ads" && renderTool && selected && <div className="ops-embed">{renderTool("ads", selected.id, { mode: adsMode || (selected.googleAdsAccountId ? "performance" : "setup"), onModeChange: setAdsMode })}</div>}
    {tab === "seo" && renderTool && selected && <>
      {seoMainOf(seoMode).views.length > 1 && <div className="ops-forms-toggle">{seg(seoMode, setSeoMode, seoMainOf(seoMode).views, "View")}</div>}
      {!["ai", "setup"].includes(seoMode) && <div className="ops-embed" key={`seo-${seoMode}`}>{seoMode === "listings" ? <SeoListingsOps clientId={selected.id} clientName={selected.name} /> : seoMode === "ranks" ? <RankTrackingPanel clientId={selected.id} clientName={selected.name} defaultLocation={seoLocation} /> : renderTool(seoMode === "competitors" ? "seo-competitors" : seoMode === "audit" ? "seo-audit" : seoMode === "backlinks" ? "seo-backlinks" : seoMode === "overview" ? "seo-overview" : seoMode === "pages" ? "seo-pages" : "seo-keywords", selected.id)}</div>}
      {seoMode === "setup" && <SetupWizard key={`seo-setup-${selected.id}`} kind="seo" clientId={selected.id} clientName={selected.name} onOpenTab={(target) => setSeoMode(target as SeoMode)} onEditClient={onEditClient ? () => onEditClient(selected.id) : undefined} />}
    </>}
    {tab === "sites" && sitesTab === "overview" && siteMode === "sites" && <>
      <div className="ops-toolbar"><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search sites…" aria-label="Search sites" /></div>
      {siteError && <p className="ops-empty" role="alert">{siteError}</p>}
      <div className="ops-table-wrap"><table className="ops-table">
        <thead><tr><th>Client</th><th>Domain</th><th>Site status</th><th></th></tr></thead>
        <tbody>{rows.map(({ client }) => { const site = siteFor(client.id); const domain = hostOf(client.wordpressSiteUrl || client.website); return <tr key={client.id}>
          <td><span className="ops-client">{client.logo ? <img src={client.logo} alt="" /> : <i style={{ background: client.color || "#d9dee3" }} />}<b>{client.name}</b></span></td>
          <td>{domain ? <a href={`https://${domain}`} target="_blank" rel="noreferrer">{domain}</a> : <span className="muted">No domain</span>}{site?.previewUrl && <small><a href={site.previewUrl} target="_blank" rel="noreferrer">Preview</a></small>}</td>
          <td>{sites === null ? <span className="muted">Loading…</span> : site ? <span className="ops-site-status ok">{site.backend === "github" ? "Built · Astro (GitHub)" : "Built in Sites"}{site.updatedAt ? ` · edited ${new Date(site.updatedAt).toLocaleDateString("en-IE", { day: "numeric", month: "short" })}` : ""}</span> : client.wordpressSiteUrl ? <span className="ops-site-status wp">WordPress</span> : <span className="ops-site-status none">Not set up</span>}</td>
          <td className="ops-actions">{site ? <button type="button" className="primary-button" onClick={() => onOpenWebsite(client)}>Edit site</button> : client.wordpressSiteUrl ? <a className="secondary-button" href={wpAdminUrl(client.wordpressSiteUrl)} target="_blank" rel="noreferrer" title="Opens the WordPress editor in a new tab">Open WordPress</a> : <button type="button" className="secondary-button" onClick={() => onOpenWebsite(client)} title="Opens the builder: start from a template, import the current site or build with AI">Set up site</button>}<button type="button" className="ops-icon-button" onClick={() => { setToolClientId(client.id); setSiteMode("settings"); }} aria-label={`Site settings for ${client.name}`} title="Site settings"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg></button></td>
        </tr>; })}</tbody>
      </table></div>
    </>}
    {tab === "sites" && sitesTab === "overview" && siteMode !== "sites" && selected && <>
      <button type="button" className="text-button ops-back" onClick={() => setSiteMode("sites")}>← All sites</button>
      <div className="ops-forms-toggle">{seg(siteMode, setSiteMode, [["settings", "Site settings"], ["templates", "Templates"]], `${selected.name} site`)}<button type="button" className="secondary-button" onClick={() => setSitesTab("domains")}>Domains &amp; DNS</button></div>
      {siteMode === "settings" && renderTool && <div className="ops-embed" key={`site-settings-${selected.id}`}>{renderTool("site-settings", selected.id)}</div>}
      {siteMode === "media" && renderTool && <div className="ops-embed">{renderTool("media", selected.id)}</div>}
      {siteMode === "templates" && <SiteTemplatesPanel clients={clients} onEdit={(client) => onOpenWebsite(client)} />}
    </>}
    {tab === "sites" && sitesTab === "forms" && <div className="ops-forms-toggle">{seg(formsView, setFormsView, [["forms", "Forms"], ["submissions", "Submissions"]], "Forms view")}</div>}
    {tab === "sites" && sitesTab === "forms" && formsView === "forms" && <SiteFormsPanel clients={clients.filter((client) => !/^agency$/i.test(client.name.trim()))} clientId={toolClientId && clients.some((c) => c.id === toolClientId) ? toolClientId : ""} onClient={setToolClientId} />}
    {tab === "sites" && sitesTab === "forms" && formsView === "submissions" && renderTool && <div className="ops-embed" key={`subs-${selected?.id || "all"}`}>{renderTool("submissions", selected?.id || "")}</div>}
    {tab === "sites" && sitesTab === "funnels" && renderTool && <div className="ops-embed ops-funnels" key={`funnels-${selected?.id || "all"}`}>{renderTool("funnels", selected?.id || "")}</div>}
    {tab === "sites" && sitesTab === "bio" && <div className="ops-embed" key={`bio-${selected?.id || "none"}`}><LinkBioPanel clients={clients} clientId={selected?.id || ""} /></div>}
    {tab === "sites" && sitesTab === "media" && renderTool && <div className="ops-embed" key={`media-${selected?.id || "all"}`}>{renderTool("media", selected?.id || "")}</div>}
    {tab === "sites" && sitesTab === "domains" && <div className="ops-embed ops-domains"><Suspense fallback={<div className="page-loading" role="status" aria-label="Loading domains…"><i /></div>}><DomainsDnsView /></Suspense></div>}
    {tab === "sites" && sitesTab === "email" && emailClient && <Suspense fallback={<div className="page-loading" role="status" aria-label="Loading email…"><i /></div>}><EmailMarketingView key={emailStart} initialMode={emailStart} clientId={emailClient.id} clientName={emailClient.name} clientLogo={emailClient.logo} clientColor={emailClient.color} /></Suspense>}
    {tab === "tasks" && tasksView}
    {tab === "sites" && sitesTab === "automations" && automations && <div className="ops-embed ops-automations">{automations}</div>}


    {tab === "onboarding" && <><div className="ops-onb-switch"><button type="button" className="text-button ops-back" onClick={() => onTab("clients")}>← Back to clients</button><span className="ops-status-filter" role="tablist" aria-label="Onboarding view">{(["wizard", "online"] as const).map((key) => <button key={key} type="button" role="tab" aria-selected={onbView === key} className={onbView === key ? "on" : ""} onClick={() => setOnbView(key)}>{key === "wizard" ? "Onboard a client" : "Online onboarding"}</button>)}</span></div>{onbView === "wizard" ? onboarding : <Suspense fallback={<div className="page-loading" role="status" aria-label="Loading online onboarding…"><i /></div>}><OnboardingAdmin /></Suspense>}</>}

    {tab === "reports" && renderTool && <>
      <div className="ops-subbar">{seg(reportMode, setReportMode, [["reports", "Client reports"], ["audits", "Audits"]], "Reports sections")}{reportPicker}</div>
      {reportSelected && <div className="ops-embed" key={`rep-${reportMode}-${reportSelected.id}`}>{renderTool(reportMode, reportSelected.id)}</div>}
    </>}
    {tab === "proposals" && renderTool && <>
      <div className="ops-subbar">{seg(proposalMode, setProposalMode, [["report-keywords", "Keywords"], ["proposals", "Proposals"], ["contracts", "Contracts"]], "Proposals sections")}{(proposalMode === "report-keywords" || proposalMode === "contracts") && reportPicker}</div>
      {proposalMode === "proposals"
        ? <div className="ops-embed ops-proposals"><Suspense fallback={<div className="page-loading" role="status" aria-label="Loading proposals…"><i /></div>}><ProposalStudioView clients={clients} defaultClientId={reportClientId || selected?.id} onOnboard={onOnboardFromProposal} onAddProspect={onAddProspect} /></Suspense></div>
        : proposalMode === "contracts"
          ? reportSelected && <div className="ops-embed" key={`ct-${reportSelected.id}`}><Suspense fallback={<div className="page-loading" role="status" aria-label="Loading contracts…"><i /></div>}><ClientContracts clientId={reportSelected.id} clientName={reportSelected.name} /></Suspense></div>
          : reportSelected && <div className="ops-embed" key={`kw-${reportSelected.id}`}>{renderTool("report-keywords", reportSelected.id)}</div>}
    </>}
    {tab === "seo" && seoMode === "ai" && selected && <>
      <div className="ops-embed" key={`ai-${selected.id}`}><AiVisibilityPanel clientId={selected.id} clientName={selected.name} area={seoLocation} services={(selected.services || []).map((service) => service.name).concat((selected as OpsClient & { seoServices?: string[] }).seoServices || [])} /></div>
    </>}
    {!selected && ["seo", "ads"].includes(tab) && <p className="ops-empty">No active clients.</p>}
    {!reportSelected && (tab === "reports" || (tab === "proposals" && proposalMode === "report-keywords")) && <p className="ops-empty">No clients or prospects yet — add a prospect from the picker above.</p>}

  </section>;
}

/** Client profile → Google Maps listing: Business Profile posts & review replies, AI Reviews, community questions. */
export function GoogleMapsListing({ client, tasks, onCreateGbpTask, onStartReviews, onEditClient, onOpenPage, onCreateCommunityTask }: { client: OpsClient; tasks: OpsTask[]; onCreateGbpTask?: (clientId: string) => string; onStartReviews?: (clientId: string) => string; onEditClient?: (clientId: string) => void; onOpenPage: (page: string, clientId?: string) => void; onCreateCommunityTask?: (clientId: string, results: CommunityResult[]) => string }) {
  const [community, setCommunity] = useState<Record<string, { busy?: boolean; error?: string; results?: CommunityResult[]; cost?: number | null; note?: string; usage?: { clientRuns: number; lastRun: string | null; workspaceRuns: number; monthCostUsd: number } }>>({});
  const [notice, setNotice] = useState("");
  const findQuestions = async (client: OpsClient) => {
    const set = (patch: Record<string, unknown>) => setCommunity((current) => ({ ...current, [client.id]: { ...current[client.id], ...patch } }));
    set({ busy: true, error: "", note: "" });
    try {
      const first = await fetch("/api/community-leads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientId: client.id }) });
      const preview = await first.json().catch(() => ({})) as { status?: string; queries?: string[]; message?: string; error?: string; usage?: never };
      if (first.status === 409 && preview.status === "confirmation_required") {
        if (!(await appConfirm(`${preview.message}\n\nSearches:\n${(preview.queries || []).join("\n")}`))) { set({ busy: false }); return; }
      } else if (!first.ok) throw Object.assign(new Error(preview.error || "Search unavailable."), { usage: preview.usage });
      const response = await fetch("/api/community-leads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientId: client.id, acknowledgeCost: true }) });
      const json = await response.json().catch(() => ({})) as { results?: CommunityResult[]; costUsd?: number | null; error?: string; usage?: never; failed?: string[] };
      if (!response.ok) throw Object.assign(new Error(json.error || "Search failed."), { usage: json.usage });
      set({ busy: false, results: json.results || [], cost: json.costUsd ?? null, usage: json.usage, note: json.failed?.length ? `${json.failed.length} search(es) failed.` : "" });
    } catch (reason) { set({ busy: false, error: reason instanceof Error ? reason.message : "Search failed.", ...((reason as { usage?: unknown })?.usage ? { usage: (reason as { usage: never }).usage } : {}) }); }
  };
  return <div className="ops-maps-listing">
      {notice && <p className="ops-notice" role="status">{notice}</p>}
      {(() => { const c = community[client.id] || {}; const gbp = Boolean(client.googleBusinessProfileLocationId || client.googleBusinessProfileAccountId); return <><Suspense fallback={null}><SocialPlanner key={client.id} clientId={client.id} clientName={client.name} /></Suspense><details className="ops-local-more"><summary>Business Profile · AI Reviews · Community questions</summary><div className="ops-local-grid">
        <section className="ops-local-card">
          <header><MapPin size={18} aria-hidden="true" /><div><h3>Google Business Profile</h3><p>{gbp ? "Connected. AI drafts posts and replies to new reviews; nothing is posted until you approve it." : `Link ${client.name}’s Business Profile to draft posts and review replies.`}</p></div><span className={`ops-local-status ${gbp ? "ok" : "off"}`}>{gbp ? "Connected" : "Not linked"}</span></header>
          <div className="ops-local-actions">{gbp ? onCreateGbpTask && <button type="button" className="primary-button" onClick={() => setNotice(onCreateGbpTask(client.id))}>Draft posts &amp; review replies</button> : <button type="button" className="primary-button" onClick={() => onOpenPage("Integrations", client.id)}>Link Business Profile</button>}</div>
        </section>
        {(() => { const reviewsOn = (client.services || []).some((service) => /ai reviews?/i.test(service.name)); const running = tasks.some((task) => (task as { localKey?: string }).localKey === `${client.id}:reviews` && task.status !== "Done" && !(task as { paused?: boolean }).paused); return <section className="ops-local-card">
          <header><Star size={18} aria-hidden="true" /><div><h3>AI Reviews</h3><p>{reviewsOn ? "Every week the AI drafts replies to new Google reviews, plus a review-request message for happy customers. Nothing is posted until you approve it." : `Add the “AI Reviews” service to ${client.name} to switch this on.`}</p></div><span className={`ops-local-status ${reviewsOn && running ? "ok" : "off"}`}>{reviewsOn ? (running ? "Running weekly" : "Service on") : "Off"}</span></header>
          <div className="ops-local-actions">{!reviewsOn ? onEditClient && <button type="button" className="primary-button" onClick={() => onEditClient(client.id)}>Add AI Reviews service</button> : !running ? onStartReviews && <button type="button" className="primary-button" disabled={!gbp} title={gbp ? "" : "Link the Business Profile first"} onClick={() => setNotice(onStartReviews(client.id))}>Start weekly review replies</button> : <span className="muted">Drafts appear in Tasks each week for approval.</span>}{reviewsOn && !gbp && <span className="muted">Link the Business Profile first.</span>}</div>
        </section>; })()}
        <section className="ops-local-card">
          <header><MessageCircle size={18} aria-hidden="true" /><div><h3>Community questions</h3><p>Find recent questions on Reddit, Boards.ie and forums where {client.name} could genuinely help, then have AI draft answers for your approval.</p></div></header>
          <div className="ops-local-actions"><button type="button" className="secondary-button" disabled={c.busy} onClick={() => void findQuestions(client)}>{c.busy ? "Searching…" : "Find questions"}</button>{c.results && c.results.length > 0 && onCreateCommunityTask && <button type="button" className="primary-button" onClick={() => { setNotice(onCreateCommunityTask(client.id, c.results || [])); setCommunity((current) => ({ ...current, [client.id]: { ...current[client.id], results: [] } })); }}>Draft answers for {c.results.length}</button>}<span className="muted">{c.error ? <span className="ops-error">{c.error}</span> : c.results ? `${c.results.length} found${c.cost != null ? ` · $${c.cost.toFixed(3)}` : ""}${c.note ? ` · ${c.note}` : ""}` : c.usage?.lastRun ? `Last search ${new Date(c.usage.lastRun).toLocaleDateString("en-IE")}` : ""}</span></div>
          {c.results && c.results.length > 0 && <ul className="ops-local-results">{c.results.map((item) => <li key={item.url}><a href={item.url} target="_blank" rel="noreferrer"><b>{item.platform}</b> {item.title}</a></li>)}</ul>}
        </section>
      </div></details></>; })()}
  </div>;
}
