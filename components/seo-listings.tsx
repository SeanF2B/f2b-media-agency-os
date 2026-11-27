"use client";

// SEO listings & backlinks UI.
//  • SeoListingsResults — client-facing (Dashboard → Marketing → SEO): Directory listings | Backlinks, kept separate.
//  • SeoListingsOps     — internal (Operations → SEO → Listings & links): onboarding, tasks, approvals, runs, log, pause.
// All text shown from providers/external sites is rendered as plain text (React escapes it); links only if http(s).

import { useCallback, useEffect, useState, type FormEvent } from "react";

type Listing = { directory: string; status: string; listingUrl: string; napMatch: boolean | null; authority: number | null; providerStatus: string; evidenceSource: string; evidenceAt: string | null; evidenceNote?: string; submittedAt: string | null };
type Backlink = { urlFrom: string; urlTo: string; domainFrom: string; anchor: string; dofollow: boolean | null; state: string; suspectedAt: string | null; evidenceSource: string; evidenceAt: string | null; firstSeenAt: string };
type Run = { kind: string; trigger: string; state: string; provider: string; providerReportAt: string | null; costUsd: number | null; error: string; startedAt: string };
type Item = { itemId: string; kind: string; status: string; title: string; detail: string; proposedAction: { action?: string; provider?: string; costUsd?: number | null; authorisation?: string; target?: string }; costUsd: number | null; open: boolean; createdAt: string; resolvedAt: string | null; resolvedBy: string };
type Profile = { business: Record<string, string>; website: string; providerIds: { brightlocalLocationId?: string; brightlocalCtReportId?: string; brightlocalCbCampaignIds?: string[] }; authorisedAccounts: Array<{ label: string; note?: string }>; scope: { listings: boolean; backlinks: boolean }; monthlyBudgetUsd: number; approvalThresholdUsd: number; frequency: string; paused: boolean; nextCheckAt: string | null };
type Status = { lastSuccess: { listings: string | null; backlinks: string | null }; latest: { listings: Run | null; backlinks: Run | null }; openIssues: number; pendingApprovals: number; spendThisMonthUsd: number };
type Data = {
  view: "client" | "ops"; configured: boolean; backlinkSnapshot?: { checkedAt: string; target: string; summary: Record<string, number | string | null>; items: Array<{ domainFrom?: string; urlFrom?: string; urlTo?: string; anchor?: string | null; dofollow?: boolean | null; isLost?: boolean; firstSeen?: string | null }> } | null; paused: boolean; listings: Listing[]; backlinks: Backlink[]; backlinkSummary: Record<string, number | string | null> | null; status: Status;
  summary: { month: string; lines: string[] }; completed: Array<{ title: string; resolvedAt: string | null }>; issues: Array<{ title: string; status: string; createdAt: string }>; notes: { listings: string; backlinks: string };
  profile?: Profile | null; prefill?: Record<string, string>; items?: Item[]; runs?: Run[]; log?: Array<{ actor: string; action: string; costUsd: number | null; ok: boolean; error: string; detail: string; createdAt: string }>;
  connections?: { brightlocal: boolean; dataforseo: boolean }; capabilities?: Array<{ provider: string; action: string; endpoint: string; support: string; verified: string; note: string }>;
  error?: string;
};

const STATUS_LABEL: Record<string, string> = { needs_action: "Needs action", in_progress: "In progress", submitted: "Submitted", verified_live: "Verified live", failed: "Failed", done: "Done", approved: "Approved", rejected: "Rejected", live: "Live", suspected_lost: "Suspected lost (rechecking)", confirmed_lost: "Confirmed lost" };
const when = (v: string | null | undefined) => v ? new Date(v).toLocaleString("en-IE", { dateStyle: "medium", timeStyle: "short" }) : "—";
const day = (v: string | null | undefined) => v ? new Date(v).toLocaleDateString("en-IE", { dateStyle: "medium" }) : "—";
const href = (v: string) => /^https?:\/\//i.test(v) ? v : "";
const usd = (v: number | null | undefined) => v == null ? "not reported" : `$${v.toFixed(2)}`;
const sourceLabel = (s: string) => ({ brightlocal_ct: "BrightLocal Citation Tracker", page_check: "Direct page check", dataforseo: "DataForSEO index", manual: "Recorded by staff" } as Record<string, string>)[s] || s || "—";

function useSeoListings(clientId: string, ops: boolean) {
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    if (!clientId || clientId === "all") return;
    setLoading(true);
    try { const r = await fetch(`/api/seo-listings?clientId=${encodeURIComponent(clientId)}${ops ? "&view=ops" : ""}`, { cache: "no-store" }); setData(await r.json() as Data); }
    catch { setData((d) => d ? { ...d, error: "Couldn't load SEO listings." } : null); }
    finally { setLoading(false); }
  }, [clientId, ops]);
  useEffect(() => { setData(null); void load(); }, [load]);
  return { data, loading, reload: load };
}

function SyncBadge({ label, last, latest }: { label: string; last: string | null; latest: Run | null }) {
  const state = latest?.state;
  const tone = state === "failed" ? "bad" : state === "stale" ? "warn" : last ? "ok" : "none";
  const text = state === "failed" ? `Last attempt failed ${when(latest?.startedAt)} — showing data from the last successful sync` : state === "stale" ? "Provider hasn't produced a newer report yet" : last ? "Up to date" : "Not synced yet";
  return <article className={`seo-metric sl-sync sl-${tone}`}><span>{label}</span><b>{last ? day(last) : "—"}</b><small>{text}</small></article>;
}

// ------------------------------------------------------------------ client-facing

export function SeoListingsResults({ clientId, initialTab = "Directory listings" }: { clientId: string; initialTab?: "Directory listings" | "Backlinks" }) {
  const { data, loading } = useSeoListings(clientId, false);
  const [tab, setTab] = useState(initialTab);
  const [picked, setPicked] = useState(false);
  useEffect(() => { if (!picked && data && !data.listings.length && (data.backlinks.length || data.backlinkSnapshot)) setTab("Backlinks"); }, [data, picked]);
  if (!clientId || clientId === "all") return null;
  if (loading && !data) return <p className="dh-muted">Loading listings…</p>;
  if (!data || data.error) return <p className="dh-muted">{data?.error || "SEO listings aren't available."}</p>;
  if (!data.configured) return data.backlinkSnapshot ? <div className="sl-results"><BacklinksBlock data={data} /><p className="seo-data-footnote">Directory listings and scheduled backlink monitoring aren't set up for this business yet. Figures above are from the last saved backlink check.</p></div> : <p className="dh-muted">No backlink check saved for this business yet, and directory listings aren't set up. Run one in Operations → SEO → Backlinks, or set up monitoring in Listings & links.</p>;
  const s = data.status;
  return <div className="sl-results">
    <nav className="seo-tabs" role="tablist" aria-label="SEO results">{(["Directory listings", "Backlinks"] as const).map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "active" : ""} onClick={() => { setPicked(true); setTab(t); }}>{t}</button>)}</nav>
    <div className="seo-metric-grid">
      <SyncBadge label={tab === "Backlinks" ? "Last backlink sync" : "Last listings sync"} last={tab === "Backlinks" ? s.lastSuccess.backlinks : s.lastSuccess.listings} latest={tab === "Backlinks" ? s.latest.backlinks : s.latest.listings} />
      <article className="seo-metric"><span>Completed (last 60 days)</span><b>{data.completed.length}</b><small>Closed with a recorded result</small></article>
      <article className="seo-metric"><span>Open issues</span><b>{s.openIssues}</b><small>Being worked on</small></article>
      <article className="seo-metric"><span>Spend this month</span><b>${s.spendThisMonthUsd.toFixed(2)}</b><small>Provider costs actually reported</small></article>
    </div>
    {data.paused && <p className="seo-data-message">Monitoring is paused for this business.</p>}
    {tab === "Directory listings" ? <ListingsTable listings={data.listings} note={data.notes.listings} /> : <BacklinksBlock data={data} />}
    <section className="sl-summary"><h3>{new Date(`${data.summary.month}-01`).toLocaleDateString("en-IE", { month: "long", year: "numeric" })} summary</h3><ul>{data.summary.lines.map((l) => <li key={l}>{l}</li>)}</ul><p className="seo-data-footnote">Built only from recorded checks and evidence. Nothing is estimated.</p></section>
    {data.issues.length > 0 && <section className="sl-summary"><h3>Being worked on</h3><ul>{data.issues.slice(0, 12).map((i) => <li key={i.title + i.createdAt}>{i.title} <small>· {STATUS_LABEL[i.status] || i.status}</small></li>)}</ul></section>}
  </div>;
}

function ListingsTable({ listings, note, ops = false }: { listings: Listing[]; note: string; ops?: boolean }) {
  const counts = listings.reduce<Record<string, number>>((m, l) => ({ ...m, [l.status]: (m[l.status] || 0) + 1 }), {});
  return <section className="seo-data-panel sl-panel">
    <div className="seo-data-heading"><div><h2>Directory listings</h2><p>{note}</p></div><span className="seo-connection-state connected">{counts.verified_live || 0} verified live</span></div>
    <div className="sl-chips">{["needs_action", "submitted", "in_progress", "verified_live", "failed"].map((k) => <span key={k} className={`sl-chip sl-st-${k}`}>{STATUS_LABEL[k]} · {counts[k] || 0}</span>)}</div>
    {listings.length ? <div className="seo-table-wrap"><table className="seo-data-table"><thead><tr><th>Directory</th><th>Status</th><th>Details match</th><th>Evidence</th>{ops && <th>Submitted</th>}</tr></thead><tbody>
      {listings.map((l) => <tr key={l.directory}><td>{href(l.listingUrl) ? <a href={href(l.listingUrl)} target="_blank" rel="noreferrer noopener">{l.directory}</a> : l.directory}{l.authority != null && <small> · authority {l.authority}</small>}</td>
        <td><span className={`sl-chip sl-st-${l.status}`}>{STATUS_LABEL[l.status] || l.status}</span></td>
        <td>{l.napMatch == null ? "—" : l.napMatch ? "Yes" : "No — needs fixing"}</td>
        <td>{l.evidenceAt ? <>{sourceLabel(l.evidenceSource)}<small> · {when(l.evidenceAt)}</small></> : "—"}{ops && l.evidenceNote ? <small> · {l.evidenceNote}</small> : null}</td>
        {ops && <td>{day(l.submittedAt)}</td>}</tr>)}
    </tbody></table></div> : <p className="seo-data-message">No directory data yet. It appears after the first successful Citation Tracker sync.</p>}
  </section>;
}

function BacklinksBlock({ data }: { data: Data }) {
  const snap = data.backlinkSnapshot;
  const sum = data.backlinkSummary || snap?.summary || {};
  const fromSnap: Backlink[] = !data.backlinks.length && snap ? snap.items.filter((x) => x.urlFrom && x.urlTo).map((x) => ({ urlFrom: String(x.urlFrom), urlTo: String(x.urlTo), domainFrom: String(x.domainFrom || ""), anchor: String(x.anchor || ""), dofollow: x.dofollow ?? null, state: "live", suspectedAt: null, evidenceSource: "dataforseo", evidenceAt: snap.checkedAt, firstSeenAt: String(x.firstSeen || snap.checkedAt) })).filter((x) => !snap.items.find((i) => i.urlFrom === x.urlFrom && i.isLost)) : [];
  const rows = data.backlinks.length ? data.backlinks : fromSnap;
  const lost = rows.filter((b) => b.state !== "live");
  return <section className="seo-data-panel sl-panel">
    <div className="seo-data-heading"><div><h2>Backlinks</h2><p>{data.notes.backlinks}</p></div><span className="seo-connection-state">{data.backlinks.length ? "Monitoring" : snap ? `Last check ${day(snap.checkedAt)}` : "No data yet"}</span></div>
    <div className="seo-metric-grid">{[["Backlinks (index)", sum.backlinks], ["Referring domains", sum.referringDomains], ["Suspected lost", rows.filter((b) => b.state === "suspected_lost").length], ["Confirmed lost", rows.filter((b) => b.state === "confirmed_lost").length]].map(([k, v]) => <article className="seo-metric" key={String(k)}><span>{k}</span><b>{v == null ? "—" : Number(v).toLocaleString("en-IE")}</b><small>{String(k).includes("lost") ? "Confirmed only after a recheck" : "DataForSEO estimate"}</small></article>)}</div>
    {lost.length > 0 && <><h3>Changes needing attention</h3><div className="seo-table-wrap"><table className="seo-data-table"><thead><tr><th>Linking page</th><th>State</th><th>Checked</th></tr></thead><tbody>{lost.map((b) => <tr key={b.urlFrom + b.urlTo}><td>{href(b.urlFrom) ? <a href={href(b.urlFrom)} target="_blank" rel="noreferrer noopener">{b.domainFrom}</a> : b.domainFrom}<small>{b.urlFrom}</small></td><td><span className={`sl-chip sl-st-${b.state}`}>{STATUS_LABEL[b.state]}</span></td><td>{sourceLabel(b.evidenceSource)} · {when(b.evidenceAt)}</td></tr>)}</tbody></table></div></>}
    <h3>Live links in the latest sample</h3>
    {rows.some((b) => b.state === "live") ? <div className="seo-table-wrap"><table className="seo-data-table"><thead><tr><th>Linking page</th><th>Anchor</th><th>Follow</th><th>First seen</th></tr></thead><tbody>{rows.filter((b) => b.state === "live").slice(0, 100).map((b) => <tr key={b.urlFrom + b.urlTo}><td>{href(b.urlFrom) ? <a href={href(b.urlFrom)} target="_blank" rel="noreferrer noopener">{b.domainFrom}</a> : b.domainFrom}</td><td>{b.anchor || "—"}</td><td>{b.dofollow == null ? "—" : b.dofollow ? "Follow" : "Nofollow"}</td><td>{day(b.firstSeenAt)}</td></tr>)}</tbody></table></div> : <p className="seo-data-message">No backlink sample yet.</p>}
  </section>;
}

// ------------------------------------------------------------------ internal ops

export function SeoListingsOps({ clientId, clientName }: { clientId: string; clientName: string }) {
  const { data, loading, reload } = useSeoListings(clientId, true);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const post = async (payload: Record<string, unknown>, label: string) => {
    setBusy(label); setMsg("");
    try { const r = await fetch("/api/seo-listings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientId, ...payload }) }); const j = await r.json() as { error?: string; message?: string; result?: Record<string, string> }; setMsg(j.error || j.message || (j.result ? `Done: ${Object.entries(j.result).map(([k, v]) => `${k} ${v}`).join(", ") || "nothing to run (check scope and IDs)"}` : "Saved.")); await reload(); }
    catch { setMsg("That didn't save. Try again."); } finally { setBusy(""); }
  };
  if (!clientId || clientId === "all") return <p className="seo-data-message">Choose a client to manage listings and backlinks.</p>;
  if (loading && !data) return <p className="seo-data-message">Loading…</p>;
  if (!data || data.error) return <p className="seo-data-message">{data?.error || "Couldn't load."}</p>;
  if (data.view !== "ops") return <SeoListingsResults clientId={clientId} />;
  const items = data.items || [];
  const approvals = items.filter((i) => i.kind === "approval" && i.open);
  const tasks = items.filter((i) => i.kind !== "approval" && i.open);
  return <div className="sl-ops">
    <BrightLocalConnect connected={Boolean(data.connections?.brightlocal)} dataForSeo={Boolean(data.connections?.dataforseo)} onSaved={reload} />
    <section className="seo-data-panel sl-panel">
      <div className="seo-data-heading"><div><h2>{clientName}: listings & links</h2><p>Read-only checks run on schedule; tasks are created from changes. Paid orders, listing edits and outreach are never done automatically.</p></div>
        <div className="sl-actions">{data.profile && <button type="button" className={data.profile.paused ? "primary-button" : "secondary-button"} disabled={Boolean(busy)} onClick={() => void post({ action: "setPaused", paused: !data.profile!.paused }, "pause")}>{data.profile.paused ? "▶ Resume" : "⏸ Pause client"}</button>}
          {data.profile && !data.profile.paused && <><button type="button" className="secondary-button" disabled={Boolean(busy)} onClick={() => void post({ action: "runNow", kind: "listings" }, "run")}>Check listings now</button><button type="button" className="secondary-button" disabled={Boolean(busy)} onClick={() => void post({ action: "runNow", kind: "backlinks" }, "run")} title="Uses DataForSEO credits (budget rules apply)">Check backlinks now</button></>}</div></div>
      {msg && <p className="seo-data-message" role="status">{msg}</p>}
      <div className="seo-metric-grid">
        <SyncBadge label="Listings sync" last={data.status.lastSuccess.listings} latest={data.status.latest.listings} />
        <SyncBadge label="Backlinks sync" last={data.status.lastSuccess.backlinks} latest={data.status.latest.backlinks} />
        <article className="seo-metric"><span>Pending approvals</span><b>{data.status.pendingApprovals}</b><small>Need an owner/admin</small></article>
        <article className="seo-metric"><span>Spend this month</span><b>${data.status.spendThisMonthUsd.toFixed(2)}</b><small>Budget {data.profile ? `$${data.profile.monthlyBudgetUsd.toFixed(2)}` : "not set"}</small></article>
      </div>
      {data.profile?.nextCheckAt && !data.profile.paused && <p className="seo-data-footnote">Next scheduled check: {when(data.profile.nextCheckAt)} ({data.profile.frequency}).</p>}
    </section>

    {approvals.length > 0 && <section className="seo-data-panel sl-panel"><h2>Approvals</h2>{approvals.map((a) => <article key={a.itemId} className="sl-approval"><div><b>{a.title}</b><p>{a.detail}</p><dl><dt>Proposed action</dt><dd>{a.proposedAction.action || "—"}{a.proposedAction.target ? ` (${a.proposedAction.target})` : ""}</dd><dt>Estimated cost</dt><dd>{usd(a.proposedAction.costUsd ?? a.costUsd)}</dd><dt>Authorisation needed</dt><dd>{a.proposedAction.authorisation || "Owner/admin"}</dd></dl></div><div className="sl-actions"><button type="button" className="primary-button" disabled={Boolean(busy)} onClick={() => void post({ action: "updateItem", itemId: a.itemId, status: "approved" }, "approve")}>Approve</button><button type="button" className="secondary-button" disabled={Boolean(busy)} onClick={() => void post({ action: "updateItem", itemId: a.itemId, status: "rejected" }, "reject")}>Reject</button></div></article>)}</section>}

    <section className="seo-data-panel sl-panel"><h2>Tasks & exceptions <small>({tasks.length} open)</small></h2>
      {tasks.length ? <div className="sl-tasks">{tasks.map((t) => <TaskRow key={t.itemId} item={t} busy={Boolean(busy)} onSave={(p) => void post({ action: "updateItem", itemId: t.itemId, ...p }, "task")} />)}</div> : <p className="seo-data-message">Nothing open.</p>}
    </section>

    <ListingsTable listings={data.listings} note={data.notes.listings} ops />
    <SubmissionForm busy={Boolean(busy)} onSave={(p) => void post({ action: "recordSubmission", ...p }, "submission")} />
    <BacklinksBlock data={data} />
    <ProfileForm profile={data.profile || null} prefill={data.prefill || {}} busy={Boolean(busy)} onSave={(profile) => void post({ action: "saveProfile", profile }, "profile")} />

    <details className="seo-data-panel sl-panel"><summary><b>Check history</b></summary><div className="seo-table-wrap"><table className="seo-data-table"><thead><tr><th>When</th><th>Check</th><th>Result</th><th>Provider report</th><th>Cost</th><th>Error</th></tr></thead><tbody>{(data.runs || []).map((r, i) => <tr key={i}><td>{when(r.startedAt)}</td><td>{r.kind} · {r.trigger}</td><td><span className={`sl-chip sl-run-${r.state}`}>{r.state}</span></td><td>{when(r.providerReportAt)}</td><td>{usd(r.costUsd)}</td><td>{r.error || "—"}</td></tr>)}</tbody></table></div></details>
    <details className="seo-data-panel sl-panel"><summary><b>Bot & user action log</b></summary><div className="seo-table-wrap"><table className="seo-data-table"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>OK</th><th>Cost</th><th>Detail / error</th></tr></thead><tbody>{(data.log || []).map((l, i) => <tr key={i}><td>{when(l.createdAt)}</td><td>{l.actor}</td><td>{l.action}</td><td>{l.ok ? "✓" : "✗"}</td><td>{usd(l.costUsd)}</td><td>{l.error || l.detail || "—"}</td></tr>)}</tbody></table></div></details>
    <details className="seo-data-panel sl-panel"><summary><b>What's automated vs manual (API capability map)</b></summary><div className="seo-table-wrap"><table className="seo-data-table"><thead><tr><th>Provider</th><th>Action</th><th>Handled</th><th>Endpoint</th><th>Confidence</th><th>Note</th></tr></thead><tbody>{(data.capabilities || []).map((c) => <tr key={c.provider + c.action}><td>{c.provider}</td><td>{c.action}</td><td>{c.support === "automated" ? "Automated (read-only)" : c.support === "manual_task" ? "Manual task" : "Not built yet"}</td><td><small>{c.endpoint}</small></td><td>{({ in_production: "Already live in the OS", docs_mirror: "Docs mirror — confirm with test", official_listing_only: "Listed in official docs; details unconfirmed", unverified: "Unverified" } as Record<string, string>)[c.verified]}</td><td>{c.note}</td></tr>)}</tbody></table></div></details>
  </div>;
}

function TaskRow({ item, busy, onSave }: { item: Item; busy: boolean; onSave: (p: Record<string, string>) => void }) {
  const [status, setStatus] = useState(item.status);
  const [evidenceUrl, setEvidenceUrl] = useState("");
  const [note, setNote] = useState("");
  const needsEvidence = status === "verified_live";
  return <article className="sl-task"><div><b>{item.title}</b> <span className={`sl-chip sl-st-${item.status}`}>{STATUS_LABEL[item.status] || item.status}</span><p>{item.detail}</p><small>Opened {when(item.createdAt)}</small></div>
    <form className="sl-task-form" onSubmit={(e) => { e.preventDefault(); onSave({ status, note, ...(needsEvidence ? { evidenceUrl, evidenceSource: "manual" } : {}) }); }}>
      <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">{["needs_action", "in_progress", "submitted", "verified_live", "failed", "done"].map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
      {needsEvidence && <input required type="url" placeholder="Public URL that proves it's live" value={evidenceUrl} onChange={(e) => setEvidenceUrl(e.target.value)} />}
      <input placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
      <button type="submit" className="secondary-button" disabled={busy || (status === item.status && !note)}>Save</button>
    </form></article>;
}

function SubmissionForm({ busy, onSave }: { busy: boolean; onSave: (p: Record<string, string>) => void }) {
  const [directory, setDirectory] = useState(""); const [date, setDate] = useState(""); const [note, setNote] = useState("");
  return <form className="seo-data-panel sl-panel sl-inline-form" onSubmit={(e) => { e.preventDefault(); onSave({ directory, submittedAt: date, note }); setDirectory(""); setNote(""); }}>
    <div><h3>Record a directory submission</h3><p className="seo-data-footnote">For submissions made in BrightLocal Citation Builder or by hand. Duplicates are refused; it's only marked live when evidence comes in.</p></div>
    <input required placeholder="Directory, e.g. goldenpages.ie" value={directory} onChange={(e) => setDirectory(e.target.value)} />
    <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Submitted on" />
    <input placeholder="Note (campaign ID, who submitted)" value={note} onChange={(e) => setNote(e.target.value)} />
    <button type="submit" className="secondary-button" disabled={busy}>Record</button>
  </form>;
}

function ProfileForm({ profile, prefill, busy, onSave }: { profile: Profile | null; prefill: Record<string, string>; busy: boolean; onSave: (p: Partial<Profile>) => void }) {
  const b = profile?.business || {};
  const [f, setF] = useState(() => ({
    name: b.name || prefill.name || "", phone: b.phone || prefill.phone || "", address: b.address || prefill.address || "", city: b.city || prefill.city || "", postcode: b.postcode || prefill.postcode || "", country: b.country || "IRL", category: b.category || prefill.category || "",
    website: profile?.website || prefill.website || "", locationId: profile?.providerIds.brightlocalLocationId || "", ctReportId: profile?.providerIds.brightlocalCtReportId || "", cbIds: (profile?.providerIds.brightlocalCbCampaignIds || []).join(", "),
    accounts: (profile?.authorisedAccounts || []).map((a) => a.label).join("\n"), listings: profile?.scope.listings ?? true, backlinks: profile?.scope.backlinks ?? true,
    budget: String(profile?.monthlyBudgetUsd ?? 5), threshold: String(profile?.approvalThresholdUsd ?? 1), frequency: profile?.frequency || "weekly",
  }));
  const set = (k: keyof typeof f) => (e: { target: { value: string; checked?: boolean; type?: string } }) => setF((x) => ({ ...x, [k]: e.target.type === "checkbox" ? Boolean(e.target.checked) : e.target.value }));
  const submit = (e: FormEvent) => { e.preventDefault(); onSave({ business: { name: f.name, phone: f.phone, address: f.address, city: f.city, postcode: f.postcode, country: f.country, category: f.category }, website: /^https?:\/\//.test(f.website) ? f.website : f.website ? `https://${f.website}` : "", providerIds: { brightlocalLocationId: f.locationId, brightlocalCtReportId: f.ctReportId, brightlocalCbCampaignIds: f.cbIds.split(/[\s,]+/).filter(Boolean) }, authorisedAccounts: f.accounts.split("\n").map((label) => ({ label: label.trim() })).filter((a) => a.label), scope: { listings: f.listings, backlinks: f.backlinks }, monthlyBudgetUsd: Number(f.budget), approvalThresholdUsd: Number(f.threshold), frequency: f.frequency } as Partial<Profile>); };
  return <form className="seo-data-panel sl-panel sl-profile" onSubmit={submit}>
    <div className="seo-data-heading"><div><h2>{profile ? "Client setup" : "Set up this client"}</h2><p>The details listings must match, the provider IDs to read, what's in scope and how much may be spent without asking.</p></div></div>
    <fieldset><legend>Business details (what listings must match)</legend>
      <label>Business name<input value={f.name} onChange={set("name")} required /></label><label>Phone<input value={f.phone} onChange={set("phone")} /></label>
      <label>Address<input value={f.address} onChange={set("address")} /></label><label>Town/city<input value={f.city} onChange={set("city")} /></label>
      <label>Postcode / Eircode<input value={f.postcode} onChange={set("postcode")} /></label><label>Country<select value={f.country} onChange={set("country")}><option value="IRL">Ireland</option><option value="GBR">United Kingdom</option><option value="USA">United States</option></select></label>
      <label>Category<input value={f.category} onChange={set("category")} /></label><label>Website<input value={f.website} onChange={set("website")} placeholder="https://" /></label></fieldset>
    <fieldset><legend>Provider IDs</legend>
      <label>BrightLocal location ID<input value={f.locationId} onChange={set("locationId")} inputMode="numeric" /></label>
      <label>Citation Tracker report ID<input value={f.ctReportId} onChange={set("ctReportId")} inputMode="numeric" /><small>Needed for automated listing checks. Shown in the BrightLocal connection box above.</small></label>
      <label>Citation Builder campaign IDs<input value={f.cbIds} onChange={set("cbIds")} placeholder="comma separated" /><small>For reference; campaign status isn't read automatically yet.</small></label></fieldset>
    <fieldset><legend>Authorised accounts</legend><label>Accounts the client has authorised us to use (one per line, labels only, never passwords)<textarea rows={3} value={f.accounts} onChange={set("accounts")} /></label></fieldset>
    <fieldset><legend>Scope & spending</legend>
      <label className="sl-check"><input type="checkbox" checked={f.listings} onChange={set("listings")} /> Directory listings</label><label className="sl-check"><input type="checkbox" checked={f.backlinks} onChange={set("backlinks")} /> Backlink monitoring</label>
      <label>Monthly provider budget (USD)<input type="number" min="0" step="0.5" value={f.budget} onChange={set("budget")} /></label>
      <label>Approval needed above (USD per action)<input type="number" min="0" step="0.1" value={f.threshold} onChange={set("threshold")} /></label>
      <label>Check frequency<select value={f.frequency} onChange={set("frequency")}><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label></fieldset>
    <p className="seo-data-footnote">Automatic corrections are off: any change to live listings goes to a person.</p>
    <div><button type="submit" className="primary-button" disabled={busy}>{profile ? "Save setup" : "Start monitoring"}</button></div>
  </form>;
}

export function BrightLocalConnect({ connected, dataForSeo, onSaved }: { connected: boolean; dataForSeo: boolean; onSaved: () => void }) {
  const [open, setOpen] = useState(!connected);
  const [key, setKey] = useState(""); const [secret, setSecret] = useState("");
  const [state, setState] = useState<{ message?: string; error?: string; reports?: Array<{ reportId: string; locationId: string; name: string }> }>({});
  const [busy, setBusy] = useState(false);
  const test = async () => { setBusy(true); try { const r = await fetch("/api/integrations/brightlocal", { cache: "no-store" }); setState(await r.json()); } finally { setBusy(false); } };
  const save = async (e: FormEvent) => { e.preventDefault(); setBusy(true); try { const r = await fetch("/api/integrations/brightlocal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ apiKey: key, apiSecret: secret }) }); const j = await r.json(); setState(j); if (r.ok) { setKey(""); setSecret(""); onSaved(); } } finally { setBusy(false); } };
  return <section className="seo-data-panel sl-panel sl-connect">
    <div className="seo-data-heading"><div><h2>Connections</h2><p>Keys are stored encrypted on the server and never sent to the browser.</p></div>
      <div className="sl-actions"><span className={`seo-connection-state ${connected ? "connected" : ""}`}>BrightLocal {connected ? "connected" : "not connected"}</span><span className={`seo-connection-state ${dataForSeo ? "connected" : ""}`}>DataForSEO {dataForSeo ? "connected" : "not connected"}</span></div></div>
    <div className="sl-actions">{connected && <button type="button" className="secondary-button" disabled={busy} onClick={() => void test()}>Test BrightLocal & list reports</button>}<button type="button" className="secondary-button" onClick={() => setOpen(!open)}>{open ? "Hide" : connected ? "Replace key" : "Connect BrightLocal"}</button></div>
    {open && <form className="sl-inline-form" onSubmit={save}><input required placeholder="BrightLocal API key" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" /><input placeholder="API secret (only if your account shows one)" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" type="password" /><button className="primary-button" type="submit" disabled={busy}>{busy ? "Testing…" : "Test & save"}</button></form>}
    {(state.error || state.message) && <p className="seo-data-message" role="status">{state.error || state.message}</p>}
    {state.reports && state.reports.length > 0 && <div className="seo-table-wrap"><table className="seo-data-table"><thead><tr><th>Citation Tracker report ID</th><th>Location ID</th><th>Name</th></tr></thead><tbody>{state.reports.map((r) => <tr key={r.reportId}><td>{r.reportId}</td><td>{r.locationId}</td><td>{r.name}</td></tr>)}</tbody></table></div>}
    {!dataForSeo && <p className="seo-data-footnote">Backlink monitoring uses DataForSEO. Connect it in Operations → SEO (Backlinks tab).</p>}
  </section>;
}

// ------------------------------------------------------------------ agency Dashboard (All accounts): backlinks per client

type OverviewRow = { clientId: string; name: string; logo: string; backlinks: number | null; referringDomains: number | null; brokenBacklinks: number | null; rank: number | null; checkedAt: string | null; source: string | null; suspectedLost: number; confirmedLost: number; listingsLive: number; openIssues: number; monitoring: "on" | "paused" | "off" };

export function BacklinksOverview({ onPickClient }: { onPickClient?: (clientId: string) => void }) {
  const [rows, setRows] = useState<OverviewRow[] | null>(null);
  const [note, setNote] = useState("");
  const [sort, setSort] = useState<"referringDomains" | "backlinks" | "name">("referringDomains");
  useEffect(() => { let live = true; fetch("/api/seo-listings?overview=backlinks", { cache: "no-store" }).then((r) => r.ok ? r.json() : null).then((j: { rows?: OverviewRow[]; note?: string } | null) => { if (live) { setRows(j?.rows || []); setNote(j?.note || ""); } }).catch(() => { if (live) setRows([]); }); return () => { live = false; }; }, []);
  if (!rows) return <p className="dh-muted">Loading backlinks…</p>;
  if (!rows.length) return <p className="dh-muted">No clients yet.</p>;
  const sorted = [...rows].sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) : (b[sort] ?? -1) - (a[sort] ?? -1));
  const n = (v: number | null) => v == null ? "—" : v.toLocaleString("en-IE");
  return <div className="sl-overview">
    <div className="seo-table-wrap"><table className="seo-data-table"><thead><tr>
      <th><button type="button" className="sl-sort" onClick={() => setSort("name")}>Client{sort === "name" ? " ▾" : ""}</button></th>
      <th><button type="button" className="sl-sort" onClick={() => setSort("backlinks")}>Backlinks{sort === "backlinks" ? " ▾" : ""}</button></th>
      <th><button type="button" className="sl-sort" onClick={() => setSort("referringDomains")}>Referring domains{sort === "referringDomains" ? " ▾" : ""}</button></th>
      <th>Lost</th><th>Listings live</th><th>Open issues</th><th>Last check</th><th>Monitoring</th></tr></thead><tbody>
      {sorted.map((r) => <tr key={r.clientId} className={onPickClient ? "sl-click" : ""} onClick={onPickClient ? () => onPickClient(r.clientId) : undefined}>
        <td><span className="sl-client">{r.logo ? <img src={r.logo} alt="" /> : null}{r.name}</span></td>
        <td>{n(r.backlinks)}</td><td>{n(r.referringDomains)}</td>
        <td>{r.confirmedLost || r.suspectedLost ? <span className={`sl-chip ${r.confirmedLost ? "sl-st-confirmed_lost" : "sl-st-suspected_lost"}`}>{r.confirmedLost ? `${r.confirmedLost} lost` : ""}{r.confirmedLost && r.suspectedLost ? " · " : ""}{r.suspectedLost ? `${r.suspectedLost} checking` : ""}</span> : "—"}</td>
        <td>{r.listingsLive || "—"}</td><td>{r.openIssues || "—"}</td>
        <td>{r.checkedAt ? <>{day(r.checkedAt)}<small> · {r.source}</small></> : <small>Never checked</small>}</td>
        <td><span className={`sl-chip ${r.monitoring === "on" ? "sl-st-verified_live" : r.monitoring === "paused" ? "sl-st-submitted" : ""}`}>{r.monitoring === "on" ? "On" : r.monitoring === "paused" ? "Paused" : "Off"}</span></td></tr>)}
    </tbody></table></div>
    <p className="seo-data-footnote">{note}</p>
  </div>;
}
