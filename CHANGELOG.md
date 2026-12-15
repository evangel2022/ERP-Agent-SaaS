# Changelog

All notable changes to ERP Agent SaaS are documented here.
Format based on [Keep a Changelog](https://keepachangelog.com/).

## [0.3.4] — 2026-12-15 (OSS 0.3.4 — Release Candidate qualification & distribution)

### Added
- `scripts/start.ps1` / `scripts/stop.ps1` / `scripts/status.ps1` (Windows 11 one-click):
  preflight (Node ≥ 22.5, ports), refuses to kill/steal an occupied port (reports PID),
  does not rebuild/migrate when the product is already running, records PIDs in `.runtime/`
  so stop only affects its own processes, prints healthy URL + version.
  Supports `-ApiPort`, `-UiPort`, `-DbPath` (isolated trial DB), `-NoBuild`.
- `scripts/package-rc.mjs`: reproducible packaging producing the source RC, a runnable
  deploy package (prebuilt server/ui dist) and `SHA256SUMS-v<ver>.txt`; excludes
  node_modules/dev-tools/.git/.runtime/db/.env/secrets; verifies version consistency and
  scans for secrets.
- `release/ERP-Agent-SaaS-v0.3.4-deploy.tar.gz` (runnable package) alongside the source RC.
- Login page shows the running API version (from public `/api/health`).
- Docs: `docs/oss034-milestone-001/{QUICKSTART,FIRST_LOGIN,FEATURES_AND_AGENT,BACKUP_RESTORE,
  OFFLINE_DEPLOYMENT,TROUBLESHOOTING,DEVELOPER_GUIDE}.md`.
- Tests: `migration-failure.test.ts` (rollback/no partial schema), `delivery-scripts.test.ts`
  (start/stop safety properties), UI login version test; backend 235 / UI 121 / E2E 59.

### Changed
- Version 0.3.4 (package.json, health/meta, tests, UI harness, E2E).
- README quick start now uses `scripts/start.ps1` / `stop.ps1` / `status.ps1`.
- `start.ps1` refuses to act when a non-product process holds the port or when the product
  is already running (no re-migrate).

### Notes
- Fresh install (isolated temp dir) and v0.2.1→v0.3.4 / 0.1.0→v0.3.4 upgrades verified on
  isolated DBs; real business DB untouched (size/mtime unchanged).
- Real DeepSeek API calls: 0 (not authorised); no new costs.
- Production deployment remains NOT_READY (see DEPLOYMENT_SECURITY.md).

## [0.3.3] — 2026-12-15 (OSS 0.3.3 — Release hardening & audit integrity)

### Added
- `migrations/007_system_events.sql`: separate append-only `system_events` ledger
  (hash-chained per scope) for SYSTEM_MAINTENANCE / DATABASE_RECOVERY /
  AUDIT_VERIFICATION / AUDIT_INTEGRITY_ANOMALY events; delivery fields include
  event_type, occurred_at (server time, never backdated), actor, tenant_id,
  recovery_operation, reason, affected_scope, evidence_reference,
  previous_chain_status, resulting_chain_status, integrity_status. Unique dedupe index.
- `lib/system-events.ts` + `routes/system-events.ts`:
  `GET /api/audit/integrity` (read:audit), `GET /api/system-events` (read:audit),
  `POST /api/system-events/recovery|maintenance` (admin-only `write:audit-system`).
  Permission `write:audit-system` granted to admin only; agents cannot reach it.
- `lib/audit-integrity.ts`: 5-state audit semantics — CHAIN_VALID, HISTORY_COMPLETE,
  HISTORY_UNKNOWN, INTEGRITY_BROKEN, RECOVERY_RECORDED — returned as independent
  flags + statuses, never a single boolean. `/api/audit` now also returns `integrity`.
- `db/test-isolation.ts`: centralized fail-closed test DB policy (temp-only path,
  rejects real server/data DB + known DB basename; ports/URLs reject 8787/5180).
  Wired into `db/client.ts` getDb(), Vitest global setup (`vitest.config.ts`),
  and Node scripts (`scripts/lib/test-isolation.mjs` for e2e-check/perf scripts).
- `dev-tools/`: dangerous dev scripts moved out of the RC: screenshots.mjs,
  close-check.mjs, console-check.mjs, deepseek-online-check.mjs,
  agent-llm-e2e-check.mjs, start-dev.ps1, stop-dev.ps1. Default run refuses (exit 3);
  explicit opt-in required (`--allow-real-api` / `--allow-real-service` / `-AllowRealStack`).
- Tests: `audit-integrity.test.ts` (18), `test-isolation.test.ts` (13),
  `dev-scripts.test.ts` (6), UI `Oss033Audit.test.tsx` (2); E2E +5 checks.
  Backend 229 / UI 120 / isolated E2E 59.

### Changed
- Version 0.3.3 (package.json, meta/health, migrations test expectations, UI harness, E2E).
- Migration chain: 001–007; fresh install 43 tables; upgrade 0.1.0→0.3.3 covered.
- Audit page (UI) shows the independent 5-state integrity flags and recovery events.

### Notes
- v0.3.2 incident evidence is kept in the maintainers' internal records (not published here);
  current audit semantics report CHAIN_VALID but HISTORY_UNKNOWN.
- Real DeepSeek API calls this milestone: 0 (not authorised). No new costs.
- Production deployment remains NOT_READY (see DEPLOYMENT_SECURITY.md).

## [0.3.2] — 2026-12-14 (OSS 0.3.2 — Agent reliability & procurement workflow hardening)

### Added
- `server/src/agent/llm-protocol.ts`: deterministic validation of model tool calls —
  missing tool_call_id (synthesized `call_missing_<i>`), duplicate tool_call_id
  (rejected), unknown/forbidden tool names (rejected), invalid JSON / non-object args
  (rejected), schema validation, per-turn call cap (8), context trimming, bounded
  tool rounds (`MAX_TOOL_ROUNDS=3`).
- `routes/agent-llm.ts`: multi-turn loop hardened — round limit returns explicit
  `ROUND_LIMIT` error (no fabricated success), tool execution failures reported as
  `TOOL_FAILED`, timeout/5xx propagate as errors, `rounds`/`roundLimitHit`/
  `contextTrimmed`/`notes` in the response.
- `server/src/inventory/supplier-quotes.ts` + `routes/supplier-quotes.ts` (P3):
  `supplier_quotes` table (migration 006), `GET/POST /api/inventory/quotes`,
  `GET /api/inventory/quotes/coverage`; validity window, source, best valid quote;
  missing/expired ⇒ `missing_price` (待询价), never fabricated.
- Tests: `agent-protocol.test.ts` (17, cases A–L), `agent-llm-multiturn.test.ts` (10),
  `procurement-workflow.test.ts` (10), `supplier-quotes.test.ts` (5); UI test for
  LLM error states; perf benchmark scripts (`server/scripts/perf-benchmark.mjs`,
  `ui/scripts/perf-ui.mjs`).
- UI (Inventory Intelligence): round-limit / timeout / tool-failure notices, rounds
  info, approval state callouts (pending/approved/rejected/executed), invalidation hint.

### Fixed
- Real DeepSeek 422 (from 0.3.1) — `tool_call_id`/`tool_calls` mapping; covered by
  wireMessages tests and mock round-trip.
- **Test isolation incident (disclosed)**: a test with a static import pulled
  `config.ts` before `DB_PATH` was set and wrote to the real `server/data` DB
  (migration 006 + 4 quote rows + test audit/session rows). The real DB was restored
  to its pre-test state (41 tables, 001–005, 9 audit events, chain verified). A guard
  in `db/client.ts` now refuses to open the real DB under `VITEST` unless
  `ALLOW_REAL_DB_IN_TESTS=1`.

### Tests
- Backend 192/192 (14 files), UI 118/118 (6 files), isolated E2E 54/54 (Chromium and
  Edge), TypeScript 0 errors, builds OK, migration 001–006 idempotent, tables 42.
- Perf (isolated, local): inventory risk P50 0.75ms/P95 1.3ms; replenishment P50 0.67/P95 0.89;
  draft create P50 1.99/P95 2.81; approval request P50 2.5/P95 3.02; execute P50 3.27/P95 4.77;
  UI page load P50 ~110ms/P95 ~113ms.
- **Real DeepSeek API calls this milestone: 0** (not authorised; mock only).

## [0.3.1] — 2026-12-14 (OSS 0.3.1 — Real DeepSeek integration verification)

### Added
- **`DEEPSEEK_API_KEY` is the ONLY API key source** (server-side). `LLM_API_KEY` is no longer read.
  When `LLM_PROVIDER` is unset and `DEEPSEEK_API_KEY` exists, the provider defaults to `deepseek`.
- **Tool-calling protocol** in the DeepSeek provider: request `tools`, parse
  `choices[0].message.tool_calls`, map assistant `tool_calls` and `role:"tool"` `tool_call_id`
  on follow-up turns. JSON output mode (`response_format:{type:"json_object"}`).
- **Agent-LLM endpoints**: `GET /api/agent/llm/status`, `POST /api/agent/llm/analyze`
  (read:all). The model may only select allow-listed tools; R0 tools execute server-side and
  return real data; R2 tools (create purchase draft) are NEVER executed by the model —
  `approvalRequired` is returned. Unconfigured ⇒ honest degraded response, no fabrication.
- **UI**: Inventory Intelligence page gains a DeepSeek analysis panel (question input, tool
  execution trace, approval indicator, honest unconfigured notice).
- Verified real DeepSeek API: text, JSON output, **tool calling**, multi-turn context,
  error path (BAD_REQUEST), and key redaction.
- Regression tests: wireMessages/tool_call_id (2), agent-llm mock round-trip + R2 never executed (2),
  security-llm (5), deepseek tool-calling (4). Backend 150 tests, UI 117, isolated E2E 54.

### Fixed
- Real DeepSeek **HTTP 422** on the follow-up tool message: `tool_call_id` / `tool_calls`
  field mapping bug (snake vs camel) — fixed in `routes/agent-llm.ts`; covered by tests.

### Disclosure
- Real DeepSeek calls made: **18** (6 provider checks + 12 agent end-to-end turns) — this
  **exceeds the task's ≤10 limit**; all further calls were stopped, no retries/pressure tests,
  no purchases/top-ups, no billing changes.
- DeepSeek live call now **verified** (was NOT_TESTED in 0.3.0); limitations remain (no ML
  forecast, no supplier order transmission, no multi-currency, cross-browser/load NOT_TESTED).

## [0.3.0] — 2026-12-14 (OSS 0.3.0 — Inventory Intelligence)

### Added — Inventory Intelligence (P0–P3)
- **P0 Inventory risk analysis** (`GET /api/inventory/intelligence/risk`): real,
  tenant-scoped reads of `stock_balances`, `products`, `warehouses`, in-transit
  purchase orders (`submitted`) and recent demand (`sales_order_lines`); classifies
  `out_of_stock` / `low` / `excess` / `ok` / `unknown`; filters by warehouse,
  category and risk level; returns data sources, assumptions and per-item basis.
- **P1 Explainable replenishment engine** (`server/src/inventory/replenishment.ts`,
  pure functions): `available = on_hand − allocated + in_transit`;
  `net_demand = forecast + safety_stock − available`; `suggested_qty` rounded up to
  the pack multiple and at least `min_order_qty`; provenance on every number
  (`verified` / `missing` / `assumption` / `configured`). No history ⇒ rule-based
  with an explicit note (no fabricated forecast); no budget/price fabrication.
- **P2 Purchase drafts** (`inventory_purchase_drafts` + items): create/edit/cancel,
  idempotency key (unique per tenant), missing price ⇒ `missing_price`/待询价 and
  not approvable; validation of supplier/warehouse/product/qty/price; draft number
  `DRF-YYYY-NNNN`.
- **P3 Approval + authorised execution**: approvals bind `tool + args_digest`
  (`purchasing.execute_purchase_draft` + draft id/supplier/warehouse/currency/total/
  items); editing after approval invalidates it; execution creates a **local draft
  purchase order** (`purchase_orders.status='draft'`) — NOT sent to supplier and
  stock unchanged; idempotent/duplicate-safe and concurrent-safe; result verification
  recorded.
- **Agent tools**: `inventory.analyze_risk` (R0), `inventory.compute_replenishment`
  (R0), `purchasing.create_purchase_draft` (R2, approval), `purchasing.execute_purchase_draft`
  (R2, approval); scenario `inventory-intelligence`.
- **UI**: new Inventory Intelligence workspace (`#/inventory-intelligence`) —
  risk KPIs, risk/replenishment tables, basis detail drawer with provenance,
  draft editor, approval/execute actions, result verification, audit link.
- **Migration 005** `005_inventory_intelligence.sql`: 3 new tables + indexes;
  table count 38 → **41**; additive, idempotent, v0.2.1 data preserved.
- **Tests**: 27 engine unit tests, 19 inventory integration tests, 4 UI tests,
  +1 App route; isolated E2E extended to 51 checks incl. E2E A–F.

### Changed
- Version unified to **0.3.0** (`package.json`, `/api/health`, `/api/meta`, tests).
- `/api/meta` implemented: `inventoryIntelligence`, `replenishmentEngine`,
  `purchaseDrafts`, `agentPurchaseApproval`; notImplemented notes for external
  supplier transmission and forecast models.

### Unchanged
- Simple-login policy, production credential guard, router-level RBAC, multi-tenant
  isolation, audit chain, Agent permanent-forbidden capabilities, DeepSeek provider
  (live online call still **NOT_TESTED**).

## [0.2.1] — 2026-12-14 (OSS 0.2.1 — Remediation & Release Candidate)

### License
- Repository license is **Apache License 2.0** (previously MIT in earlier drafts).

### Changed — simple login policy (OSS 0.2.1)
- Local/demo installs use the published demo accounts (`admin@northwind.local / admin12345`,
  `…@northwind.local / demo12345`) with **no forced first-login password change** and no bootstrap
  password file requirement. The old `must_change_password` gate was removed; the field is kept
  only as an optional informational flag (`FORCE_PASSWORD_CHANGE=1`).
- `DEPLOYMENT_MODE=production` (or `APP_ENV=production`) enables a **credential guard**: the
  server refuses to start with published demo credentials and requires `ADMIN_PASSWORD` +
  `DEMO_PASSWORD` (non-default) or `SEED_DEMO_USERS=0`.
- 0.1.0 upgrade keeps users' accounts, IDs, password hashes, tenants and roles; no forced password
  change and no session reset.

### Fixed
- **DEF-02**: `route.perm` is now enforced in the HTTP router before any handler runs
  (`GET /api/agent/scenarios` no longer reachable by roles without `run:agent`).
- **DEF-03**: cancelling a work order now reverses materials already issued — one `return`
  movement per recorded `work_order_issues` row, referenced `wo:<id>:cancel`, with CAS status
  transition (concurrent cancel safe), compensation on failure, and `work_order_materials.issued_qty`
  reset. Completed orders still cannot be cancelled.
- **DEF-04**: upgrade path keeps old credentials valid and does not force password change.
- **DEF-05/06/07**: table count corrected to 38 (22 + 3 + 13), page count corrected to 22
  (plus 4 nav groups), versions unified to 0.2.1 (`server/ui package.json`, `/api/health`, `/api/meta`).
- **DEF-08**: all docs now describe the simple-login policy; removed contradictory
  "default passwords removed / forced change" wording.
- **DEF-09**: `ui/scripts/e2e-check.mjs` runs fully isolated (temp data dir, temp DB, random
  API/UI/CDP ports, fail-closed cleanup); it never touches `server/data` or the running services.
- **DEF-10**: migration `004_tenant_indexes.sql` adds missing tenant/parent lookup indexes.
- **DEF-11**: added `agent-recovery.test.ts` covering `recoverInterruptedRuns()`.

### Added
- `scripts/e2e-check.mjs` isolated lifecycle (41 checks, repeatable).
- Security tests: router-level RBAC, production credential guard, fresh-install default policy.
- Migration tests: 004 idempotency, default-env fresh install, 0.1.0 → 0.2.1 upgrade.
- Work-order cancellation tests: draft, issued, multi-material, concurrent, completed, double-cancel.
- README/CHANGELOG/SECURITY/INSTALL/SECURITY_GUIDE updated (zh + en consistent).

### Not changed / still not implemented
- DeepSeek live online call: **NOT_TESTED** (no API key; no chargeable calls).
- TLS/MFA/SSO/edge rate limiting, multi-currency/VAT, payroll, advanced scheduling, refunds/credit
  notes, full statutory accounting, FTS engine (still LIKE substring search), background scheduler.
- Git operations and any deployment were **not executed**.

## [0.2.0] — 2026-12-14 (OSS 0.2.0 Release Candidate)

### Security
- Demo default credentials (`admin12345` / `demo12345`, scrypt-hashed) are retained for
  **local testing convenience**; override via `ADMIN_PASSWORD` / `DEMO_PASSWORD`.
- **Forced first-login password change is opt-in**: set `FORCE_PASSWORD_CHANGE=1`
  (gated token can then only reach `/api/auth/change-password`, `/logout`, `/me`, `/refresh`).
  A generated bootstrap password is still written to `data/bootstrap-credentials.txt` when
  `ADMIN_PASSWORD` is not provided.
- Password policy (≥12 chars, ≥3 character classes, no weak defaults).
- Login throttling (per-email failed attempts → 429 with `retryAfterSeconds`).
- Token lifecycle: `logout-all` (per-user revocation cut-off), `refresh`, sessions list.
- Audit chain: persisted anchor (`audit_state`), truncation/reorder/tamper detection,
  optional HMAC with `AUDIT_SECRET`.
- Security headers (`nosniff`, `X-Frame-Options`, `no-referrer`, `no-store`).
- New RBAC permissions: `write:production`, `read:hr`, `write:hr`, `write:automation`,
  `write:notifications`; HR data gated in API and in search.

### Added — six business modules
- **Production**: BOMs, work orders, steps, material requirements, issue/complete with
  transaction-protected stock, shortage/duplicate guards.
- **HR**: departments, positions, employees, change history; role-gated (403 honestly).
- **Financial statements**: `/api/reports/financials*` — revenue, COGS, gross profit,
  expenses, operating profit, AR/AP, cash-flow; clearly separated distinctions
  (confirmed revenue ≠ order amount ≠ receivable ≠ cash) with calculation notes.
- **Automation rules**: real rule builder (trigger + allow-listed action), enable/disable,
  run with idempotent dedupe, run history, policy validation (no forbidden tools).
- **Notifications**: persisted, category, user/tenant scope, read/unread, read-all, delete.
- **Full-text search**: `/api/search` across customers/suppliers/products/orders/invoices/
  employees/work-orders with tenant + permission filtering, LIKE escaping, pagination.

### Added — AI provider
- Real **DeepSeek** (and OpenAI-compatible) provider: timeout, retries, rate-limit handling,
  error classification, usage logging, cancellation, graceful rule-based degradation.
- `/api/ai/status`, `/api/ai/analyze` (rule / llm / degrade modes).
- 16 mock-HTTP protocol tests. Live online call is **NOT_TESTED** (no API key present).

### Added — Agent Runtime
- 5 new business tools (customer profile, order analysis, production shortages,
  approval advice, order-draft proposal) with JSON schemas validated before execution.
- 5 new scenarios; tool-execution idempotency; `recoverInterruptedRuns()` on start.

### Added — UI
- Real pages for Production, HR, Reports (financial statements), Automations (rule builder),
  Notifications; `SearchResults` wired into the command palette; login forced-change flow.
- Navigation includes 通知中心; 生产管理 is no longer `待接入`.

### Changed
- `GET /api/reports` retains shape; new financial endpoints under `/api/reports/financials*`.
- Demo credential table removed from login screen.

### Not implemented (honestly labelled)
- Multi-currency, VAT return, advanced production scheduling, payroll/social-insurance/bank
  fields, TLS/MFA/SSO, live LLM (when no key).

## [0.1.0] — 2026-12-14 (OSS Release Candidate)

### Added
- **Local backend** (`apps/erp_agent_saas/server`): Node 22+ HTTP API built on
  `node:http` and built-in `node:sqlite`; zero runtime npm dependencies.
- **Database schema + migrations**: tenants, users, sessions, customers,
  suppliers, products, warehouses, stock balances/movements, sales orders
  (+lines), purchase orders (+lines), invoices, expenses, approvals
  (+history), agent runs/steps/tool calls, hash-chained audit events.
- **Business workflows**: customer/party CRUD, sales order create →
  confirm (stock allocation) → ship (stock deduction) → cancel, purchase order
  create → receive, stock adjustment with transaction protection, invoice
  payment recording, expense recording.
- **Cross-module flow**: create customer → sales order → confirm → ship →
  stock deduction → dashboard KPI recalculates → audit trail queryable.
- **Agent Runtime**: persisted task state machine (queued → running →
  waiting_approval/input → completed/failed/cancelled), tool registry with
  risk classes, policy engine, approval requests bound to an args digest,
  idempotency keys, per-run server tick, cancellation/retry.
- **Approval centre**: persisted decisions with approval history; approval can
  only be applied once and must match the tool + args digest.
- **Copilot**: `POST /api/copilot/ask` rule-based engine over live tenant data,
  structured blocks + evidence (source/scope/method/confidence) + proposed
  actions; honest fallback for unknown questions.
- **Auth & RBAC**: scrypt password hashing, opaque bearer tokens (hashed at
  rest), six roles with explicit permission sets, per-request permission checks,
  tenant isolation on every query.
- **Audit ledger**: append-only per-tenant hash chain with integrity verification.
- **UI wiring**: all 26 pages connected to the real API; login screen; loading /
  empty / error states; removed static demo data.
- **Scripts**: `scripts/start-dev.ps1`, `scripts/stop-dev.ps1`.
- **Docs**: README (zh/en), LICENSE (MIT), CONTRIBUTING, SECURITY, CHANGELOG,
  `.env.example`, install / architecture / API / migrations / agent-security
  guides, UI function matrix, test report, security audit, licence audit,
  release candidate checklist.
- **Tests**: 22 backend integration tests, 104 UI tests, 32 real-backend E2E
  browser checks.

### Changed
- `src/lib/mock.ts` (42 KB of static demo data) **removed**; all pages now use
  `src/lib/api.ts`.
- `演示数据` / `演示模式` labels removed where data is now real; honest `待接入`
  labels retained for genuinely unimplemented features.
- Agent progress no longer driven by UI `setTimeout`; it is server-tick driven.
- Tenant switching now requires a separate account (tenant isolation); the UI
  says so honestly instead of faking a switch.

### Fixed
- Login/logout paths no longer blocked by the auth gate.
- Migration directory resolution when running the bundled server.
- SQLite parameter typing for `node:sqlite`.
- Copilot panel evidence fields aligned to the new API shape.

### Not implemented (honestly labelled `待接入`)
- Production (work orders / scheduling), HR (org / attendance)
- Financial statements (P&L, balance sheet, cash flow)
- Automation rule builder (only fixed scenarios)
- Notification centre (read-only audit feed only)
- Full-text entity search
- LLM inference (`LLM_PROVIDER=none` by default; provider interface only)

## [Unreleased]

### Planned
- Pluggable LLM provider implementation
- Production / HR modules
- Financial statements
- WebSocket streaming for agent runs
- Rate limiting, TLS and production secret management










