# OSS 0.1.0 — Audit Report (Stage A, read-only)

| Field | Value |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / OSS010 / AUDIT_REPORT` |
| Date | 2026-12-14 20:04 CST |
| Baseline | UI 2.2 (accepted by user) |
| Mode | Read-only audit — **nothing modified in this stage** |
| Toolchain | Node v26.13.0 · npm 11.20.0 · Python 3.14.4 · Windows 11 |

---

## 1. FACT — what exists today

### 1.1 Repository shape

```
E:\AI-SAAS\ERP-Agent-SaaS\
├── apps/erp_agent_saas/
│   ├── erp_agent_saas/           Frappe custom-app skeleton (hooks, tenancy, install)
│   ├── ui/                       React 19 + TS + Vite SPA (26 pages)
│   └── public/
├── deploy/compose/               unused ERPNext compose overlay (U-3/M1 source)
├── docs/{wp0,m0,m1,m1-r,u3,wp1,ui2}/  milestone reports
├── .m1/, .m1r/, .research/       historical evidence
└── .gitignore
```

### 1.2 UI (UI 2.2 — accepted)

| Metric | Value |
|---|---|
| Pages / routes | **26** (4 nav domains) |
| Source files | 24 (`.ts/.tsx`), ~310 KB |
| Runtime deps | react 19.3.1 · react-dom 19.3.1 · lucide-react 1.91.0 |
| Build | `tsc -b && vite build` · ~414 KB JS / 49 KB CSS |
| Tests | **101 passing** (3 files: App 35, FloatingCopilot 38, CopilotLifecycle 28) |
| Preview | port **5180** — **currently free** (process stopped) |

### 1.3 Backend

**None.** There is no API service, no database, no migrations, no auth. The Frappe
app skeleton (`hooks.py`, `tenancy.py`) is an *installable Frappe app*, but no
Frappe/ERPNext site exists (blocked earlier by image transfer — U-3).

### 1.4 OSS deliverables

**All missing**: `README.md`, `LICENSE`, `CONTRIBUTING.md`, `SECURITY.md`,
`CHANGELOG.md`, `.env.example`, `docs/oss010/`.

---

## 2. FACT — every page reads synthetic data (`src/lib/mock.ts`, 42 KB)

| Page | Source today | Verdict |
|---|---|---|
| 企业经营总览 | `overview(tenantId)` | **fake KPI + fake chart** |
| 我的工作 / 待处理事项 | `myWork()` | fake tasks |
| AI 智能中心 | `insights()` + hardcoded KPIs | fake insights |
| Enterprise Copilot | `lib/copilot.ts` scenario engine | rule-based, **not** fake-model |
| Agent 工作空间 | `agentRuns()` | **fake runs**, transitions are `setTimeout` |
| 自动化工作流 | hardcoded array in page | fake |
| AI 分析与洞察 | `insights()` | fake |
| 财务管理 | `finance(tenantId)` | fake invoices/AR/expenses |
| 销售管理 | `sales(tenantId)` | fake customers/orders/opportunities |
| 采购管理 | `purchasing(tenantId)` | fake suppliers/POs |
| 库存管理 | `inventory(tenantId)` | fake SKUs/movements |
| 客户与供应商 | `parties(tenantId)` | fake parties |
| 产品与服务 | `products(tenantId)` | fake catalogue |
| 人力资源 / 生产管理 | `hr()`, `production()` | fake + honest `待接入` badge |
| 审批中心 | `approvals()` | fake records, decisions are local state |
| 报表中心 | hardcoded array | fake |
| 审计日志 | `audit()` | fake events |
| 用户与角色 | `users()` | fake |
| 企业设置 | static | honest status |

### 2.1 Fake interactions found

| File:line | Symptom |
|---|---|
| `AIPages.tsx:283` | "新建自动化" button `disabled` |
| `ERPPages.tsx:356` | "查看完整单据" button `disabled` |
| `Governance.tsx:214` | approval decision only updates local state |
| `App.tsx:254,298,310,351` | agent actions are front-end only |
| `Shell.tsx:222` | "未实现真实登录/登出" |
| `CopilotPanel.tsx:186,466` | action confirmation does nothing |
| `AIPages.tsx:158` | capability matrix says `待接入` for tools |

### 2.2 What is already honest (keep, don't break)

- `演示数据` badges, `演示模式` banners — must be **removed where replaced by real data**, kept where still synthetic.
- `待接入` badges for genuinely unimplemented modules (生产管理, 人力资源, 报表, 现金流明细).
- Honesty tests in `App.test.tsx` (`labels demo data`, `no upstream branding`).

---

## 3. FACT — constraints and capabilities

| Item | Status |
|---|---|
| Docker | **forbidden this milestone** |
| SQLite | Node 26 ships `node:sqlite` built in — **no native dependency needed** |
| npm registry | reachable (`registry.npmmirror.com`) |
| Existing preview | 5180 free; restart will be needed |
| Python 3.14 | available; Node preferred to avoid second runtime |

---

## 4. Design decisions for OSS 0.1.0

### 4.1 Backend stack

| Layer | Choice | Rationale |
|---|---|---|
| Runtime | **Node 26 + TypeScript** (compiled to `dist/` with esbuild) | same language as the UI, no Python env, no native build |
| HTTP | **node:http** + tiny router | zero dependency, trivial to run on Windows |
| DB | **SQLite via `node:sqlite`** (`DatabaseSync`) | built into Node 26, file-based, single-process integrity |
| Migrations | ordered SQL files + `schema_migrations` table | repeatable, safe, auditable |
| Validation | hand-rolled schema validators | no zod dependency needed |
| Auth | bearer token (opaque, hashed at rest) + RBAC roles | simple, testable, no session store |
| Logging | JSON lines to stdout + file | structured, greppable |
| Config | `.env` + `.env.example` | standard |

### 4.2 Data model (SQLite)

```
tenants(id, name, slug, created_at)
organisations(id, tenant_id, name, ...)
users(id, tenant_id, email, name, password_hash, role, active)
sessions(token_hash, user_id, tenant_id, expires_at)
customers(id, tenant_id, code, name, industry, owner, credit_limit, status, created_at)
suppliers(id, tenant_id, code, name, category, on_time_rate, status)
products(id, tenant_id, sku, name, category, unit, price, cost, status)
warehouses(id, tenant_id, code, name)
stock_balances(warehouse_id, product_id, on_hand, allocated, reorder_point)
stock_movements(id, tenant_id, warehouse_id, product_id, delta, type, ref, created_at)
sales_orders(id, tenant_id, number, customer_id, status, total, currency, created_at, ...)
sales_order_lines(id, order_id, product_id, qty, unit_price, amount)
purchase_orders(id, tenant_id, number, supplier_id, status, total, ...)
purchase_order_lines(...)
invoices(id, tenant_id, customer_id, number, amount, due_date, status, ...)
approvals(id, tenant_id, tool, object_type, object_ref, args_json, args_digest, risk, reason, status, requested_by, requested_at, decided_by, decided_at)
approval_history(id, approval_id, ts, actor, event)
agent_runs(id, tenant_id, title, goal, status, risk, created_by, created_at, updated_at, result, error)
agent_steps(id, run_id, idx, title, state, detail, started_at, finished_at)
tool_calls(id, run_id, step_id, tool, decision, status, summary, started_at, duration_ms)
audit_events(id, tenant_id, ts, actor, actor_kind, event, object, detail, decision_id, prev_hash, hash)
insights(...)  -- computed, not stored
```

Key invariants:
- money stored as **integer cents** (no float drift)
- all timestamps ISO-8601 UTC with `Z`
- stock mutations wrapped in `BEGIN IMMEDIATE` transactions; `on_hand` never < 0
- approval binds `args_digest = sha256(canonical(args))`; execution re-validates

### 4.3 Agent Runtime

- separate Express-less HTTP service (same Node process as API, separate module) —
  or separate port? Decision: **same backend service, separate module tree** `server/agent/`
  with its own runner loop (`setInterval` tick) that advances persisted runs.
- states: `draft → queued → running → waiting_input | waiting_approval → completed | failed | cancelled`
- tool registry: fixed allow-list with risk classes; execute() → policy check → approval gate → idempotent apply
- forbidden tools hard-blocked: payments, bank account edits, privilege escalation, admin changes, SQL/shell/python, audit deletion
- **no `setTimeout` inside React** — UI polls or SSE-streams run state

### 4.4 UI wiring

- New `ui/src/lib/http.ts` — fetch client with bearer token, error normalisation.
- New `ui/src/lib/api.ts` — typed endpoints per domain (replaces mock imports).
- `mock.ts` is **deleted** after all pages are wired; its types move to `lib/types.ts`.
- Copilot scenarios are re-computed **server-side from real DB rows** (rule-based),
  with a pluggable `LLMProvider` interface (`none | openai-compatible`).
- Every page keeps loading / empty / error states.

### 4.5 What stays explicitly NOT implemented

- 生产管理 (production), 人力资源 (HR) — keep honest `待接入` (optional simple CRUD if time allows; prefer honesty)
- 自动化工作流 (automations) — keep read-only from agent runs + documented as not configurable
- 报表中心 — real aggregates where cheap; balance-sheet etc. marked pending
- LLM provider — interface + fallback, **no real model configured**

---

## 5. Risk register for the milestone

| # | Risk | Mitigation |
|---|---|---|
| R1 | Rewriting 26 pages breaks UI 2.0/2.1/2.2 test expectations | keep component structure; tests updated only where they assert demo-only strings |
| R2 | `node:sqlite` API differences | verify early with a smoke script |
| R3 | Test suite uses `mock.ts` factories | provide a test fixture server or in-memory API |
| R4 | Auth blocks existing tests (no login) | tests run against a test user token; UI keeps a dev-login |
| R5 | Port conflicts (5180 preview, API port) | API on 8787; configurable |
| R6 | Scope explosion (26 pages + agent + auth) | vertical slice first: full sales flow end-to-end, then fill remaining |
| R7 | Fake-success regression | honesty tests + explicit `not_implemented` responses |

---

## 6. Work order (D → H → E → F → G → I → J)

1. **B/C**: server skeleton + migrations + schema + seed
2. **D**: business endpoints + cross-module sale flow
3. **H**: auth/RBAC/tenant guards woven in from the start
4. **E**: wire pages, delete mock usage
5. **F**: agent runtime + tool registry + approval gate + audit
6. **G**: Copilot → real API, pluggable provider
7. **I**: backend tests, API tests, E2E, UI regression
8. **J**: OSS files, docs, final report

---

## 7. Stage A conclusion

The UI is mature and well-tested but **100% synthetic**. OSS 0.1.0 needs a real
backend, real persistence, and real wiring. No architecture can be reused from the
blocked Frappe path, so a lightweight Node + SQLite stack is chosen.

**Proceed to implementation.**
