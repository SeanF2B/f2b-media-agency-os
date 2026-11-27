# SEO listings & backlinks workflow

Status: **MVP live (read-only)**, shipped 27 Nov 2026. Automated reporting, comparisons and task creation only.
No paid orders, listing edits or outreach are made by the bot.

## Where it lives

| Requested location | In the OS | Audience |
|---|---|---|
| Marketing › SEO › Directory Listings | Dashboard → **Directory listings & backlinks** → *Directory listings* tab | Client-facing (sub-account staff see their own client) |
| Marketing › SEO › Backlinks | Same section → *Backlinks* tab (separate data set) | Client-facing |
| Operations › SEO | Operations → SEO → Research → **Listings & links** | Agency admins: setup, tasks, approvals, runs, log, pause |
| Settings › Integrations | Settings → APIs lists **BrightLocal**; connect/test in the Listings & links panel | Agency admins |

Directory reports are never presented as a backlink audit. Both tabs carry that note.

## Verified API capability map

The official BrightLocal portal (developer.brightlocal.com) **could not be opened from the build environment**.
What was used, and how sure we are:

| Provider | Action | Endpoint | Handled | Confidence |
|---|---|---|---|---|
| BrightLocal | Connection test: list Citation Tracker reports | `GET tools.brightlocal.com/seo-tools/api/v2/ct/get-all` | Automated | Docs mirror; **confirmed only when "Test & save" succeeds** |
| BrightLocal | Read Citation Tracker results | `GET …/v2/ct/get-results?report-id=` | Automated, read-only | Docs mirror; parser tolerant, unknown fields dropped |
| BrightLocal | Re-run a CT report | `POST …/v2/ct/run` | **Not built** (uses plan credits) | Docs mirror |
| BrightLocal | Create / confirm Citation Builder campaign (paid) | Citation Builder API: Create Campaign (POST), Confirm Campaign (PUT) | **Manual task + approval** | Listed in official docs index; paths/bodies unconfirmed |
| BrightLocal | CB campaign status, credit balance | Find/Get Campaign, Get Credit Balance (GET) | **Not built yet**: staff record submissions | Listed in official docs index; paths unconfirmed |
| BrightLocal | Correct listing details | Locations `PATCH /manage/v1/locations/{id}`; CB Update Campaign | **Manual task** (changes master data) | Docs mirror |
| BrightLocal | Directory account verification | n/a | **Manual task** | BrightLocal handles email verification for its own CB campaigns |
| DataForSEO | Backlink summary + sample (top 100 by rank) | `POST /v3/backlinks/summary/live`, `/v3/backlinks/backlinks/live` | Automated, billed, budget-gated | Already in production in the OS |
| DataForSEO | Lost-link detection | `is_lost` on `/v3/backlinks/backlinks/live` | Automated → *suspected* only | In production |
| any | Outreach to win links back | n/a | **Manual + approval** | n/a |

Sources: BrightLocal Management APIs index (developer.brightlocal.com/docs/management-apis/…citation-builder) lists
Citation Builder operations; endpoint paths for the legacy Citation Tracker come from a third-party docs mirror
(github.com/DesignKeyStudio/brightlocal-llm-docs), which marks the old Citation Builder API deprecated.
**Action before write features:** open the official docs, confirm the Citation Builder paths and the Citation Tracker
response shape, then update `CAPABILITIES` in `lib/seo-listings/engine.ts`.

Legacy auth: `api-key` param; if an API secret is saved (`key:secret`), requests also send `expires` and
`sig = base64(HMAC-SHA1(key + expires, secret))` (the scheme the official legacy wrappers used, unconfirmed here).

Backlink provider: BrightLocal is not a backlink index, so backlinks come from **DataForSEO** (already connected).

## Architecture

- `lib/seo-listings/engine.ts`: pure logic (tested): parsing, freshness, diffs, statuses, dedupe, budget, idempotency, monthly summary, untrusted-text handling, capability map.
- `lib/seo-listings/server.ts`: credentials (server-only), BrightLocal and DataForSEO calls (rate limit, retries, timeouts), page checks, storage, `processSeoListings` cron, UI actions.
- `lib/seo-listings/schema.ts` = `drizzle/0055_seo_listings.sql` (a test keeps them identical; applied at runtime as well).
- `app/api/seo-listings`: GET (client or ops view), POST actions (admin only). `app/api/integrations/brightlocal`: test/save key.
- `components/seo-listings.tsx`: `SeoListingsResults` (client), `SeoListingsOps` (internal), `BrightLocalConnect`.
- `worker/index.ts`: 5-minute cron calls `processSeoListings` (2 clients per tick, indexed query).

### Database (all keyed by owner_id + client_id)

`seo_client_profiles` (onboarding, budget, frequency, pause, lease, last success) · `seo_check_runs` (fresh/stale/failed/skipped,
provider report time, cost, error) · `seo_listings` (status + evidence source/time) · `seo_backlinks` (live / suspected_lost /
confirmed_lost + evidence) · `seo_work_items` (tasks, exceptions, approvals; **unique open dedupe_key**) · `seo_action_log`
(every bot/user action, cost, error; **unique idempotency_key** for anything billable).

### Workflow rules as built

1. **Onboard**: business details (what listings must match), website, BrightLocal location / CT report / CB campaign IDs, authorised accounts (labels only), scope, monthly budget, per-action approval limit, frequency.
2. **Scheduled checks**: lease-claimed; listings compared only when Citation Tracker produced a *newer* report (otherwise "stale", nothing diffed); failures keep the last good data visible, retry at 30 min / 2 h / 6 h, then raise a provider-failure task.
3. **Tasks**: incorrect details (NAP mismatch), listing missing from report (rechecked by direct page fetch first), overdue submission (42 days), suspected lost link (rechecked), confirmed lost link, provider failure. Auto-closed when a later fresh check resolves them. No duplicates (unique open key). Duplicate submissions refused per directory.
4. **Actions**: only read-only checks run automatically. Backlink checks are billed: blocked when the month's budget or per-action limit would be exceeded → approval item showing action, estimated cost and required authorisation. Corrections, paid orders, outreach and verification go to people.
5. **Verification**: statuses needs action / in progress / submitted / verified live / failed. "Verified live" requires a listing URL plus source (Citation Tracker active + URL, a direct page check, or staff-entered public URL). Source and time are stored.
6. **Dashboard**: last successful sync per source (with stale/failed states), completed work, open issues, pending approvals, actual reported spend, monthly summary built only from stored rows.

Security: keys encrypted server-side (Settings → APIs store), never returned to the browser. Every query is filtered by
owner + client; sub-account users get read-only results for their own client only. Provider/page text is sanitised,
length-capped, rendered as text, and never passed to an AI or treated as instructions. Page checks only inspect `href`
values or phone/name text, and are size/time capped. The pause switch stops scheduled and manual runs per client.

## Reviewable implementation steps

1. Migration + engine + tests (done)
2. Server module + cron (done, read-only)
3. API routes + BrightLocal connect (done)
4. UI: Dashboard results, Operations panel (done)
5. **Next:** confirm official BrightLocal paths → add read-only CB campaign status + credit balance
6. **Next:** paid CB orders behind approval: proposal card (directories, cost in credits/$, authorisation) → idempotent create + confirm → status polling
7. **Later:** Locations PATCH corrections for clients with `autoCorrections` pre-authorised (currently forced off)

## Setup

1. Operations → SEO → Research → **Listings & links** → *Connect BrightLocal*: paste the API key (and secret if your account shows one) → **Test & save**. The test lists your Citation Tracker reports and IDs.
2. Make sure DataForSEO is connected (Backlinks tab) for backlink monitoring.
3. Pick a client → fill **Set up this client** (Citation Tracker report ID, website, budget e.g. $5/month, approval limit e.g. $1) → *Start monitoring*. The first check runs on the next cron tick; *Check listings now* / *Check backlinks now* run immediately.
4. Optional server secrets instead of the saved key: `BRIGHTLOCAL_API_KEY`, `BRIGHTLOCAL_API_SECRET`.

Tests: `node --test tests/seo-listings.test.mjs` (14 tests: parsing, freshness, evidence rule, dedupe, duplicate
submissions, sample-vs-lost logic, untrusted HTML, budget, idempotency, retries, summary, migration indexes).
