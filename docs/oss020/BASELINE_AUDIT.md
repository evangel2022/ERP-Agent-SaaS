# OSS 0.2.0 — Baseline Audit (Stage A, read-only)

| Field | Value |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / OSS020 / BASELINE_AUDIT` |
| Date | 2026-12-14 20:53 CST |
| Baseline | OSS 0.1.0 (PASS_WITH_RESERVATIONS) |
| Mode | Read-only audit — **nothing modified in this stage** |

---

## 1. Services & runtime state

| Item | Value |
|---|---|
| API | listening `127.0.0.1:8787` (PID 21528) |
| UI preview | listening `127.0.0.1:5180` (PID 10456) |
| DB | `apps/erp_agent_saas/server/data/erp-agent-saas.db` (SQLite, WAL) |
| Node | v26.13.0 |

---

## 2. Schema inventory (verified against the live DB)

**22 tables** (19 business tables from the OSS 0.1.0 report + `schema_migrations` + `agent_steps` + `tool_calls`):

```
agent_runs, agent_steps, tool_calls
approvals, approval_history
audit_events
customers, suppliers, products, warehouses
stock_balances, stock_movements
sales_orders, sales_order_lines
purchase_orders, purchase_order_lines
invoices, expenses
tenants, users, sessions
schema_migrations
```

**5 indexes**: `idx_agent_runs_idem`, `idx_agent_runs_tenant`, `idx_approvals_tenant`, `idx_audit_seq`, `idx_stock_movements_tenant`.

**Migrations**: 1 file (`001_init.sql`, 8.7 KB).

> Correction to the OSS 0.1.0 milestone summary: it said "19 tables"; the live DB
> has 22 because the agent tables are separate. Recorded here for accuracy.

---

## 3. API surface (≈40 routes) and page mapping

| Domain | Routes | Pages |
|---|---|---|
| meta/auth | `/api/health`, `/api/meta`, `/api/auth/{login,logout,me}`, `/api/tenants` | login, settings |
| overview | `/api/overview` | overview, my-work, tasks |
| parties | `/api/parties`, `/api/customers[/:id]`, `/api/suppliers` | parties |
| products | `/api/products[/:id]`, `/api/warehouses` | products |
| stock | `/api/inventory`, `/movements`, `/adjust` | inventory |
| sales | `/api/sales/orders[/:id]`, `/confirm`, `/ship`, `/cancel` | sales |
| purchasing | `/api/purchasing/orders[/:id]`, `/receive` | purchasing |
| finance | `/api/finance`, `/api/invoices`, `/api/invoices/:id/pay`, `/api/expenses` | finance |
| approvals | `/api/approvals[/:id]`, `/decide` | approvals |
| agent | `/api/agent/{scenarios,tools,runs[/:id],cancel,retry,advance}` | agent, copilot, ai-center, automations |
| governance | `/api/audit`, `/api/users`, `/api/insights`, `/api/reports`, `/api/copilot/ask` | audit, users, reports, insights, notifications |

**26 nav entries** in `ui/src/lib/nav.ts` (4 groups). All routes verified in OSS 0.1.0 E2E (21 routes rendered, 5 unimplemented).

---

## 4. Six unimplemented capabilities — current state

| Module | Backend route | UI page | Verdict |
|---|---|---|---|
| 生产管理 | **none** | `ProductionPage` (honest `待接入`) | NOT_IMPLEMENTED |
| 人力资源 | **none** | `HRPage` (honest `待接入`) | NOT_IMPLEMENTED |
| 财务报表 | `/api/reports` returns only sales-by-status + top customers + `notImplemented:[利润表,资产负债表,现金流量表]` | `ReportsPage` | PARTIAL |
| 自动化规则编辑器 | none (only fixed agent scenarios) | `AutomationsPage` reads `/api/agent/scenarios` | NOT_IMPLEMENTED |
| 通知中心 | none | `NotificationsPage` reads audit feed | NOT_IMPLEMENTED |
| 全文搜索 | none | command palette = page nav only | NOT_IMPLEMENTED |

---

## 5. Security audit — findings

### 5.1 **CRITICAL — default admin password still valid**

```
POST /api/auth/login {"email":"admin@northwind.local","password":"admin12345"}
→ 200, token issued
```

- Plaintext defaults live in `config.ts` (`ADMIN_PASSWORD ?? "admin12345"`, `DEMO_PASSWORD ?? "demo12345"`)
- `seed.ts` hashes them into `users.password_hash`
- **No forced password change on first login**
- The password is also stated openly in the OSS 0.1.0 README and in the login page hint
- Action (B): rotation + first-login forced change + no plaintext defaults in source

### 5.2 Login protection — **absent**

`lib/auth.ts` does `verifyPassword` only; there is no failed-attempt counter,
no rate limit, no lockout, no generic error message (login returns distinct
"wrong email" vs "wrong password"? — actually single message, acceptable), and
no timing equalisation beyond `timingSafeEqual`.

### 5.3 Token lifecycle — partial

- Tokens: opaque 32-byte, `sha256` at rest, `sessions` table, 7-day expiry, logout revokes.
- **Absent**: rotation, "logout all", per-request revocation check is present via DB lookup (good), session list per user.
- Credentials are **not** sent via cookies (Bearer header) → CSRF risk is low; no cookie handler exists, so nothing to harden. Documented.

### 5.4 Audit chain — partial

- Chain present: `hash = sha256(canonical(row) with prev_hash)`; `verifyAuditChain` recomputes.
- **Absent**: no HMAC key / trusted head anchor. A DB-writer who recomputes the whole chain
  from GENESIS would produce a consistent-looking chain. **Truncation** (deleting the
  newest rows) and **reordering** are not detected. Action (B): add chain-head
  anchor + sequence-count check + optional HMAC with `AUDIT_SECRET`.

### 5.5 Tenant isolation — verified in 0.1.0 tests

Every query carries `tenant_id`; cross-tenant id access → 404. Still to do in B:
check **search**, **notes**, and the new modules follow the same rule; add a
test that scans all routes for a tenant filter.

### 5.6 Input validation — present

`lib/validate.ts` (str/num/int/oneOf/arrayOf/requireId), 2 MB body cap,
parameterised SQL everywhere. Gaps: no explicit JSON depth limit, no `Content-Type`
enforcement.

### 5.7 Path traversal — N/A today

The server has no file-serving routes (only JSON APIs). Must re-check the new
modules (no user-controlled paths). Documented as "no file routes".

### 5.8 Agent forbidden capabilities — present

`FORBIDDEN_CAPABILITIES` checked before allow-list; tests assert `payment`/`sql`/`shell`/`python`
present in `/api/agent/tools`. New tools in C/E must go through the same check.

---

## 6. LLM Provider — **absent (placeholder only)**

`config.ts` has `LLM_PROVIDER`/`LLM_BASE_URL`/`LLM_API_KEY`/`LLM_MODEL`, but **no
code path reads them** except `/api/meta` reporting `llmProvider`. There is no
HTTP client, no timeout, no retry, no usage accounting. `agent/copilot.ts` is
purely rule-based. → Stage D builds the real DeepSeek provider.

---

## 7. Tests, build, install

| Check | Baseline |
|---|---|
| Backend tests | **22 passed** (`src/test/api.test.ts`) |
| UI tests | **102 passed** (3 files) |
| Typecheck | both 0 errors (verified in 0.1.0) |
| Build | server esbuild ~142 KB; UI Vite ~480 KB |
| Install | `scripts/start-dev.ps1` (build+migrate+seed+start), `.env.example`, README |

---

## 8. Licence & dependencies

- `LICENSE` = Apache-2.0（v0.2.1 起）; dependency audit recorded (MIT/ISC/Apache-2.0, no GPL).
- Runtime deps: UI 3 (react, react-dom, lucide-react); server 0.
- No upstream ERPNext/Frappe branding in shipped code (test-verified).
- New dependencies for 0.2.0: **none planned** (DeepSeek provider uses built-in `fetch`,
  timeout via AbortController, retry/rate-limit in-house). Node ≥ 22.5 still required.

---

## 9. Work plan for 0.2.0

| Stage | Work | Migration |
|---|---|---|
| **B** | Credential rotation & forced first-login change; login throttling; token lifecycle; audit chain anchoring (HMAC + count + head); headers/robustness | `002_security.sql` (`users.must_change_password`, `login_attempts`, `audit_state`) |
| **C** | 6 modules | `003_modules.sql` (production: boms, work_orders, work_order_steps; hr: departments, employees, employee_changes; automation: rules, runs; notifications; search handled by LIKE/params or FTS) |
| **D** | DeepSeek provider (`server/src/llm/deepseek.ts`) + config + mock HTTP tests | — |
| **E** | Agent tools + schemas + policy + approval binding + recovery | — |
| **F** | UI truth review + `UI_FUNCTION_MATRIX.md` | — |
| **G** | Full tests: backend, UI, E2E, permissions, tenancy, provider, migrations, fresh install | — |
| **H** | OSS docs (zh/en), RC checklist, milestone summary | — |

### 9.1 Explicitly NOT in scope (must be stated as limits)

- Production-grade TLS, MFA, SSO, WAF, rate-limit at edge
- Real company production data
- Paid API usage (DeepSeek online call only if a local key is already present — otherwise NOT_TESTED)
- Git operations / GitHub release

---

## 10. Stage A conclusion

OSS 0.1.0 is a working local MVP with 22 tables, 26 pages, 22+102 tests.
The **urgent** gap is the still-valid default admin password (B). The six
unimplemented modules (C) and the absent LLM provider (D) are the main
functional work.

**Proceed to Stage B.**

