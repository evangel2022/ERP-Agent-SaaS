# ERP Agent SaaS

**English** | [简体中文](README.zh-CN.md)

![ERP Agent SaaS — Your ERP. Smarter with AI.](assets/images/hero-banner.svg)

> ### Your ERP. Smarter with AI.
> Connect business operations, simplify workflows, and bring AI assistance into everyday ERP management.

**AI-powered Open Source ERP for Small and Medium Businesses.**

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22.5-brightgreen.svg)](https://nodejs.org/)
[![Version](https://img.shields.io/badge/version-v0.3.4-informational.svg)](CHANGELOG.md)
![Status](https://img.shields.io/badge/status-open--source%20beta-orange.svg)

**Author:** Lei Meng · **Email:** [evangel2022@163.com](mailto:evangel2022@163.com)

---

## Why ERP Agent SaaS

Small and medium businesses run their operations across scattered spreadsheets, chat threads and disconnected tools. ERP Agent SaaS brings the core operations into **one locally runnable ERP**, and adds an **AI assistant and agent runtime with human-in-the-loop approval and audit** — so AI helps with the everyday work without taking uncontrolled actions.

| Pain point | How ERP Agent SaaS addresses it |
|---|---|
| **1. Scattered business data and workflows** | One ERP database and one UI for customers/suppliers, products, sales, purchasing, inventory, finance, HR, production, approvals and audit — every page reads real data from the backend. |
| **2. Slow inventory analysis, replenishment and purchasing** | **Inventory Intelligence**: real stock risk analysis → explainable replenishment suggestions (with formula, provenance and assumptions) → purchase draft → approval → execution as a **local draft purchase order**. |
| **3. Repetitive business queries and actions** | **Global Copilot** answers operational questions in natural language on top of the current tenant's live data, with source, scope, method and confidence shown (rule-based by default; LLM optional). |
| **4. AI automation without approval and audit control** | **Agent Runtime** with a tool allow-list, a policy engine (R0/R1/R2 + permanently forbidden capabilities), a human approval gate bound to exact parameters, idempotency and a **hash-chained audit trail**. |
| **5. High barrier to using and deploying traditional ERP** | Single-file SQLite (Node built-in `node:sqlite`), **no Docker, no external database, no native build step**; one-command Windows 11 start (`scripts/start.ps1`) and clear manual steps for macOS/Linux. |

---

## Screenshots

Real screenshots captured from a running **v0.3.4** instance (isolated demo database, demo data).

### Main workspace
![Main UI](assets/images/01-main-ui.png)

### Global Copilot
![Global Copilot](assets/images/02-global-copilot.png)

### Inventory & procurement workflow
![Inventory Intelligence](assets/images/03-inventory-procurement.png)

### Agent — approval gate and audit
![Agent workspace](assets/images/07-agent-workspace.png)

### Approvals
![Approvals](assets/images/06-approvals.png)

### Audit log & integrity
![Audit log](assets/images/04-audit-integrity.png)

---

## Features

### ERP business operations
- **Master data**: customers, suppliers, products (SKU), warehouses.
- **Sales**: sales order → confirm (stock allocation) → ship (stock deduction); duplicate ship is rejected (409).
- **Purchasing**: suppliers, purchase orders, receiving.
- **Inventory**: stock balances, stock movements, stock adjustments (negative stock rejected).
- **Finance**: invoices, expenses, financial statements.
- **HR**: employees, departments, positions, change records.
- **Production**: work orders, steps, BOM, material issues.
- **Governance**: approvals, reports, audit log, notifications, users & roles, settings.
- **23 pages** in 4 navigation groups; macOS-inspired UI with light and dark themes.

### Inventory Intelligence
- **Real stock risk analysis**: out-of-stock / low / excess / ok, per-item basis.
- **Explainable replenishment**: `available = on_hand - allocated + in_transit`, `net_demand = forecast + safety_stock - available`, quantity rounded up to `pack_multiple` and at least `min_order_qty`; provenance labelled `verified / missing / assumption / configured`.
- **Purchase draft** with multi-line items, supplier/warehouse validation, price completeness check.
- **Approval bound to exact parameters** (supplier, quantities, unit prices, currency, total) — any change invalidates the approval.
- **Execution is idempotent** and creates only a **local draft purchase order** (`status = draft`); it does **not** send anything to a supplier and does **not** change stock.
- **Supplier quotes** (manual data): unit price, currency, validity window, source; missing/expired quote ⇒ "awaiting quote" (`missing_price`) — never fabricated, never auto-inquired.

### Global Copilot
- Answers operational questions over the current tenant's real data (revenue, margin, receivables, low stock, pending approvals, expenses, …).
- Shows **data sources, scope, method and confidence**; rule-based engine by default.
- An optional DeepSeek LLM provider can be enabled with `DEEPSEEK_API_KEY`; when not configured it **degrades honestly** (says so, never fabricates).

### Agent Runtime
- Scenario-based state machine (e.g. `inventory-intelligence`), persisted in the database.
- **Tool allow-list** — e.g. `inventory.analyze_risk`, `inventory.compute_replenishment`, `inventory.query_low_stock`, `purchasing.create_purchase_draft`.
- **Policy engine**: R0 read-only tools run server-side; **R2 actions (creating a purchase draft) are never executed by the model** — they require human approval; the approved action is bound to an argument digest.
- **Bounded multi-turn tool calling** (max 3 rounds), explicit failure states (timeout, provider error, tool failure, round limit).
- **Permanently forbidden** (blocked before the allow-list, regardless of approval): payments/transfers, bank account edits, privilege escalation, admin changes, arbitrary SQL/shell/Python, deleting or tampering with audit records.

### Audit & integrity
- Per-tenant **hash-chained audit ledger** (append-only; `audit_events` + `audit_state` anchor).
- **Audit integrity as 5 independent flags** (never one boolean): `CHAIN_VALID`, `HISTORY_COMPLETE`, `HISTORY_UNKNOWN`, `INTEGRITY_BROKEN`, `RECOVERY_RECORDED` — exposed at `GET /api/audit/integrity`.
- Separate **system event ledger** (`system_events`) for maintenance/recovery events — never inserted into the business audit history, never overwriting its anchor; admin-only (`write:audit-system`), never reachable by agents or normal users.

### Security
- Login with scrypt-hashed passwords, login throttling, revocable sessions (`logout` / `logout-all`), RBAC with 7 roles and **multi-tenant isolation** enforced server-side.
- Production guard: `DEPLOYMENT_MODE=production` refuses to start with the published demo credentials.
- API keys are read only from environment variables (`DEEPSEEK_API_KEY`); never written to the repo, logs, browser or release packages.

---

## Quick start (Windows 11)

Requires **Node.js ≥ 22.5** (uses the built-in `node:sqlite`; no Docker, no external database).

```powershell
# 1. verify and extract the source package (or clone the repo)
#    check the SHA-256 against SHA256SUMS-v0.3.4.txt first
tar -xzf .\ERP-Agent-SaaS-v0.3.4-rc.tar.gz
cd .\ERP-Agent-SaaS-v0.3.4-rc

# 2. one-command start: installs deps if needed, builds, migrates, seeds, starts API + UI
.\scripts\start.ps1

# status / stop (stop only affects processes this script started)
.\scripts\status.ps1
.\scripts\stop.ps1
```

Open **http://127.0.0.1:5180/** and log in with the **local demo accounts** below.

Port already in use? `start.ps1` will **not** kill the other process — it reports the PID and asks you to pick another port:

```powershell
.\scripts\start.ps1 -ApiPort 8888 -UiPort 5280
```

Try it without touching the project database:

```powershell
.\scripts\start.ps1 -DbPath C:\temp\trial.db
```

## Quick start (macOS / Linux / manual)

```bash
# 1. install dependencies
cd apps/erp_agent_saas/server && npm install
cd ../ui && npm install && cd ../../..

# 2. build & initialise the backend
cd apps/erp_agent_saas/server
npm run build
node dist/index.js migrate     # applies migrations 001–007 (idempotent; fresh install = 43 tables)
node dist/index.js seed        # seeds demo data (idempotent)
node dist/index.js             # API on http://127.0.0.1:8787

# 3. in another terminal: build & preview the UI
cd apps/erp_agent_saas/ui
npm run build
npx vite preview --host 127.0.0.1 --port 5180 --strictPort
```

Health check: `GET http://127.0.0.1:8787/api/health` → `{"ok":true,"service":"erp-agent-saas-api","version":"0.3.4"}`.

---

## First login

The login page lists the local demo accounts (and shows the running API version).

| Role | Email | Password |
|---|---|---|
| Admin (all permissions) | `admin@northwind.local` | `admin12345` |
| Sales | `sales@northwind.local` | `demo12345` |
| Finance | `finance@northwind.local` | `demo12345` |
| Procurement | `buyer@northwind.local` | `demo12345` |
| Warehouse | `warehouse@northwind.local` | `demo12345` |
| Agent operator | `agent@northwind.local` | `demo12345` |
| Admin of second tenant (Contoso) | `admin@contoso.local` | `admin12345` |

> These are **local demonstration defaults** (stored as scrypt hashes), intended for local development and testing — **never use them on a public network or with real customer data**.
> There is no forced first-login password change (simple-login policy for the open-source beta). Override with `ADMIN_PASSWORD` / `DEMO_PASSWORD`. With `DEPLOYMENT_MODE=production` the server refuses to start using the published demo values.

---

## Configuration

Copy `.env.example` to `.env` (or set environment variables). Key variables:

| Variable | Default | Purpose |
|---|---|---|
| `API_PORT` | `8787` | API listen port (bound to `127.0.0.1`) |
| `DB_PATH` | `apps/erp_agent_saas/server/data/erp-agent-saas.db` | SQLite database file |
| `AUTH_REQUIRED` | `1` | Require authentication |
| `DEPLOYMENT_MODE` | `development` | `production` enables the demo-credential guard |
| `ADMIN_PASSWORD` / `DEMO_PASSWORD` | demo defaults | Override demo credentials |
| `AUDIT_SECRET` | empty | Optional HMAC key for the audit chain |
| `LLM_PROVIDER` | `none` | Set to `deepseek` to enable the optional LLM provider |
| `DEEPSEEK_API_KEY` | — | **Only** supported LLM API key source (server-side env var) |
| `LLM_BASE_URL` / `LLM_MODEL` | `https://api.deepseek.com` / `deepseek-chat` | DeepSeek provider settings |
| `LLM_MAX_OUTPUT_TOKENS` | `512` | Output cap for LLM calls |
| `LOGIN_MAX_ATTEMPTS` / `LOGIN_WINDOW_MINUTES` / `LOGIN_LOCK_MINUTES` | `8` / `15` / `15` | Login throttling |
| `SESSION_DAYS` | `7` | Session lifetime |

**Do not put real secrets in `.env` or any repository file.** `DEEPSEEK_API_KEY` is read from the server process environment only.

---

## Release packages and checksum verification

Official v0.3.4 release assets (attached to the GitHub Release):

| Asset | Description |
|---|---|
| `ERP-Agent-SaaS-v0.3.4-rc.tar.gz` | **Source release** — source code, migrations, docs, product scripts |
| `ERP-Agent-SaaS-v0.3.4-deploy.tar.gz` | **Runnable package** — source release + prebuilt `server/dist` and `ui/dist` (use `start.ps1 -NoBuild` for a faster start) |
| `SHA256SUMS-v0.3.4.txt` | SHA-256 checksums for both packages |

> At official v0.3.4 release, the packages keep their built file name (`-rc.tar.gz`) but are referenced as **v0.3.4** (not as a release candidate). The deployment package provides a faster start; the source release is the full source.

Verify on Windows:

```powershell
Get-FileHash .\ERP-Agent-SaaS-v0.3.4-rc.tar.gz -Algorithm SHA256
Get-FileHash .\ERP-Agent-SaaS-v0.3.4-deploy.tar.gz -Algorithm SHA256
# compare with the values in SHA256SUMS-v0.3.4.txt
```

On macOS/Linux:

```bash
sha256sum -c SHA256SUMS-v0.3.4.txt
```

---

## Offline deployment

| Scenario | Status |
|---|---|
| **Runtime after installation** | ✅ Fully offline — local services + SQLite; no telemetry, no auto-update; default `LLM_PROVIDER=none` |
| **LAN deployment** | ✅ With prerequisites — bind to `127.0.0.1` by default; add your own HTTPS reverse proxy and access control |
| **Install-time offline** | ⚠️ Feasible — `npm install` needs network unless you pre-seed `node_modules` or an npm cache; the deploy package ships prebuilt `dist` (`-NoBuild`) |
| **External network needed** | Only the optional LLM features (DeepSeek) when `DEEPSEEK_API_KEY` is configured |

Details: [`docs/oss034-milestone-001/OFFLINE_DEPLOYMENT.md`](docs/oss034-milestone-001/OFFLINE_DEPLOYMENT.md).

---

## Deployment safety

This is a **local HTTP service on 127.0.0.1**, not production-grade HTTPS:
- No TLS, MFA, SSO or enterprise gateway rate limiting.
- Single-machine SQLite — limited concurrency and no horizontal scaling.
- **Do not expose it directly to the public internet.**

| Deployment class | Status |
|---|---|
| 1. Local run | ✅ Supported |
| 2. Trusted test environment | ✅ Supported (set strong `ADMIN_PASSWORD`/`DEMO_PASSWORD`, isolated DB) |
| 3. Internal deployment | ⚠️ Conditional — put HTTPS reverse proxy, strong credentials, backups and network isolation in front |
| 4. Production deployment | ❌ **NOT_READY** — TLS, MFA/SSO, gateway limiting, HA and backup/restore drills are not implemented |

Production deployment requires you to configure HTTPS, access control and backups yourself. Full details: [`docs/oss033-milestone-001/DEPLOYMENT_SECURITY.md`](docs/oss033-milestone-001/DEPLOYMENT_SECURITY.md).

---

## Known limitations and NOT_TESTED items

- **This is an open-source beta, not a production-grade SaaS.**
- **DeepSeek live multi-turn online verification: NOT_TESTED** — all multi-turn / tool-calling tests are verified against a local mock HTTP server; the live online multi-turn flow has not been re-verified as of v0.3.4.
- **Firefox / WebKit: NOT_TESTED** — verified with Chromium (Chrome) and Edge (Chromium); Firefox and WebKit have not been tested.
- **Supplier external order sending, automatic RFQ, payments, ML forecasting, multi-currency, background scheduler: not implemented.**
- **Production readiness: NOT_READY** (see above).
- **Offline installer: not built in** (no-network `npm ci --offline` not tested).
- **Not implemented:** TLS/MFA/SSO/gateway rate limiting/multi-instance HA/backup scheduling.
- **v0.3.2 data incident:** a test once wrote to the real local DB and was restored under audited procedures; recovery could not prove byte-level equality or complete audit history — see [`docs/oss032-post-audit-001/`](docs/oss032-post-audit-001/POST_AUDIT_REPORT.md). The audit semantics report `CHAIN_VALID + HISTORY_UNKNOWN`, never "history complete".

---

## Documentation

- [Quick Start](docs/oss034-milestone-001/QUICKSTART.md)
- [First Login](docs/oss034-milestone-001/FIRST_LOGIN.md)
- [Features & Agent / Approvals](docs/oss034-milestone-001/FEATURES_AND_AGENT.md)
- [Backup & Restore](docs/oss034-milestone-001/BACKUP_RESTORE.md)
- [Troubleshooting](docs/oss034-milestone-001/TROUBLESHOOTING.md)
- [Developer Guide](docs/oss034-milestone-001/DEVELOPER_GUIDE.md)
- [Offline Deployment](docs/oss034-milestone-001/OFFLINE_DEPLOYMENT.md)
- [Deployment Security](docs/oss033-milestone-001/DEPLOYMENT_SECURITY.md)
- [v0.3.4 Milestone Report](docs/oss034-milestone-001/MILESTONE_SUMMARY.md)
- [Audit Integrity & Recovery Events](docs/oss033-milestone-001/AUDIT_INTEGRITY.md)
- [Test Isolation](docs/oss033-milestone-001/TEST_ISOLATION.md)
- [Dev Scripts Governance](docs/oss033-milestone-001/DEV_SCRIPTS.md)
- [Changelog](CHANGELOG.md) · [Security](SECURITY.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)

---

## Testing

```bash
# Backend (isolated temp DB; fail-closed guard refuses the real DB in test mode)
cd apps/erp_agent_saas/server && npx vitest run

# UI
cd apps/erp_agent_saas/ui && npx vitest run

# Isolated E2E (temp DB + random ports + independent directory; never touches real services/DB)
cd apps/erp_agent_saas/ui && node scripts/e2e-check.mjs
```

Latest verified results for v0.3.4: backend **235 tests**, UI **121 tests**, isolated E2E **59 checks** (Chromium and Edge).

---

## Repository layout

```
apps/erp_agent_saas/
  server/           Node API + Agent Runtime (Node 22+, built-in SQLite)
    src/            routes, agent runtime, auth, audit, inventory intelligence, db
    migrations/     numbered SQL migrations 001–007
    scripts/        build script, perf benchmark, shared test-isolation guard
    src/test/       vitest tests (isolated temp DB)
  ui/               React 19 + TypeScript + Vite SPA (23 pages)
    scripts/        isolated E2E and perf scripts
scripts/            start.ps1 / stop.ps1 / status.ps1 / package-rc.mjs
assets/images/      Hero banner and real product screenshots
docs/               milestone reports, audit and design documents
dev-tools/          developer-only scripts (not shipped in the release; refuse to run by default)
release/            local release candidates and checksum files
```

---

## License

Apache License 2.0 — see [LICENSE](LICENSE). Third-party dependency notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

**Author:** Lei Meng · **Email:** [evangel2022@163.com](mailto:evangel2022@163.com)

[简体中文](README.zh-CN.md)
