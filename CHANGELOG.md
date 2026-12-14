# Changelog

All notable changes to ERP Agent SaaS are documented here.
Format based on [Keep a Changelog](https://keepachangelog.com/).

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




