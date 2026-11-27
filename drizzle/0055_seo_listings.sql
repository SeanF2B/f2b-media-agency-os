-- SEO listings & backlink workflow (Directory Listings via BrightLocal, Backlinks via DataForSEO).
-- Every table is keyed by owner_id + client_id; every query filters by both (client isolation).
-- Directory listings and backlink monitoring are stored separately on purpose: a directory report is
-- never a backlink audit.

-- 1. Onboarding: one row per client.
CREATE TABLE IF NOT EXISTS seo_client_profiles (
  owner_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  business_json TEXT NOT NULL DEFAULT '{}',        -- name, address, phone, website, category (what listings must match)
  website TEXT NOT NULL DEFAULT '',
  provider_ids_json TEXT NOT NULL DEFAULT '{}',    -- {"brightlocalLocationId":..,"brightlocalCtReportId":..,"brightlocalCbCampaignIds":[..]}
  authorised_accounts_json TEXT NOT NULL DEFAULT '[]', -- accounts the client has authorised us to use (labels only, never passwords)
  scope_json TEXT NOT NULL DEFAULT '{}',           -- {"listings":true,"backlinks":true,"autoCorrections":false}
  monthly_budget_usd REAL NOT NULL DEFAULT 0,      -- provider spend allowed per month without approval
  approval_threshold_usd REAL NOT NULL DEFAULT 0,  -- any single paid action above this needs approval
  frequency TEXT NOT NULL DEFAULT 'weekly',        -- daily | weekly | monthly
  paused INTEGER NOT NULL DEFAULT 0,               -- pause switch: no scheduled or bot actions while 1
  next_check_at TEXT,
  lease_until TEXT,                                -- job claim lock (prevents two ticks running the same client)
  last_success_listings_at TEXT,
  last_success_backlinks_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, client_id)
);
CREATE INDEX IF NOT EXISTS seo_client_profiles_due ON seo_client_profiles (paused, next_check_at);

-- 2. Check runs (one per client per run). Distinguishes fresh / stale / failed per source.
CREATE TABLE IF NOT EXISTS seo_check_runs (
  run_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  kind TEXT NOT NULL,                  -- listings | backlinks
  trigger TEXT NOT NULL,               -- schedule | manual | recheck
  state TEXT NOT NULL,                 -- fresh | stale | failed | skipped
  provider TEXT NOT NULL,              -- brightlocal_ct | dataforseo
  provider_report_at TEXT,             -- when the provider produced the report (stale if unchanged)
  attempt INTEGER NOT NULL DEFAULT 1,
  cost_usd REAL,                       -- null = provider did not report a cost
  error TEXT NOT NULL DEFAULT '',
  summary_json TEXT NOT NULL DEFAULT '{}',
  started_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX IF NOT EXISTS seo_check_runs_client ON seo_check_runs (owner_id, client_id, kind, started_at DESC);

-- 3. Directory listings (latest known state per directory). Status is the workflow status.
CREATE TABLE IF NOT EXISTS seo_listings (
  owner_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  directory TEXT NOT NULL,             -- normalised directory host, e.g. yelp.com
  status TEXT NOT NULL,                -- needs_action | in_progress | submitted | verified_live | failed
  listing_url TEXT NOT NULL DEFAULT '',
  nap_match INTEGER,                   -- 1 match, 0 mismatch, null unknown
  authority INTEGER,
  provider_status TEXT NOT NULL DEFAULT '',  -- raw provider status (sanitised), e.g. active / pending / possible
  evidence_source TEXT NOT NULL DEFAULT '',  -- brightlocal_ct | page_check | manual
  evidence_at TEXT,
  evidence_note TEXT NOT NULL DEFAULT '',
  submitted_at TEXT,                   -- when a submission was made (manual record or provider campaign)
  first_seen_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, client_id, directory)
);

-- 4. Backlinks (sample from the provider index; separate from listings).
CREATE TABLE IF NOT EXISTS seo_backlinks (
  owner_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  url_from TEXT NOT NULL,
  url_to TEXT NOT NULL,
  domain_from TEXT NOT NULL,
  anchor TEXT NOT NULL DEFAULT '',
  dofollow INTEGER,
  state TEXT NOT NULL,                 -- live | suspected_lost | confirmed_lost
  suspected_at TEXT,
  recheck_count INTEGER NOT NULL DEFAULT 0,
  evidence_source TEXT NOT NULL DEFAULT '',  -- dataforseo | page_check
  evidence_at TEXT,
  first_seen_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, client_id, url_from, url_to)
);
CREATE INDEX IF NOT EXISTS seo_backlinks_state ON seo_backlinks (owner_id, client_id, state);

-- 5. Work items: tasks, exceptions and approvals. dedupe_key is unique while open → no duplicate tasks.
CREATE TABLE IF NOT EXISTS seo_work_items (
  item_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  kind TEXT NOT NULL,                  -- incorrect_details | overdue_submission | suspected_lost_link | confirmed_lost_link | provider_failure | manual_action | approval
  status TEXT NOT NULL,                -- needs_action | in_progress | submitted | verified_live | failed | approved | rejected | done
  dedupe_key TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  proposed_action_json TEXT NOT NULL DEFAULT '{}', -- approvals: {action, provider, costUsd, authorisation}
  cost_usd REAL,
  open INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_by TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS seo_work_items_open_dedupe ON seo_work_items (owner_id, client_id, dedupe_key) WHERE open = 1;
CREATE INDEX IF NOT EXISTS seo_work_items_client ON seo_work_items (owner_id, client_id, open, created_at DESC);

-- 6. Action log: every bot/user action, its cost and any error. Also the idempotency ledger for paid actions.
CREATE TABLE IF NOT EXISTS seo_action_log (
  log_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  actor TEXT NOT NULL,                 -- bot | user email
  action TEXT NOT NULL,
  idempotency_key TEXT,                -- set for anything that could charge money; unique
  cost_usd REAL,
  ok INTEGER NOT NULL,
  error TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS seo_action_log_idem ON seo_action_log (owner_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS seo_action_log_client ON seo_action_log (owner_id, client_id, created_at DESC);
