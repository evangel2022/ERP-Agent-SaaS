# UI 2.0 — Information Architecture

| Field | Value |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / UI2 / INFORMATION_ARCHITECTURE` |
| Date | 2026-12-14 |
| Routes | **26 pages** across 4 domains |

Source of truth: `apps/erp_agent_saas/ui/src/lib/nav.ts`

---

## 1. Domain structure

```
工作台 WORKBENCH ──── 企业经营总览 · 我的工作 · 待处理事项
AI 智能 AI ───────── AI 智能中心 · Enterprise Copilot · Agent 工作空间
                     自动化工作流 · AI 分析与洞察
企业资源管理 ERP ─── 财务管理 · 销售管理 · 采购管理 · 库存管理
                     客户与供应商 · 产品与服务 · 人力资源 · 生产管理
协作与治理 GOVERN ── 审批中心 · 报表中心 · 审计日志 · 用户与角色 · 企业设置
```

Plus global surfaces: **Copilot rail** (any page), **Command palette** (⌘K),
**Notification centre**, **Tenant switcher**, **Theme control**.

---

## 2. Page inventory and completeness

Legend — **✅** full · **◐** partial · **⏳** structure only (backend pending)

### 工作台

| Page | Route | Content | Completeness |
|---|---|---|---|
| 企业经营总览 | `#/overview` | 4 KPIs · revenue-vs-target chart · attention list (4 risk items, clickable) · my-tasks · activity timeline | ✅ |
| 我的工作 | `#/my-work` | 4 personal KPIs · task list with source, due, priority, jump-to-page | ✅ |
| 待处理事项 | `#/tasks` | grouped by 今天 / 明天 / 本周 / 下周, priority badges | ✅ |

### AI 智能

| Page | Route | Content | Completeness |
|---|---|---|---|
| AI 智能中心 | `#/ai-center` | operating briefing · 4 KPI · high-risk signals · efficiency metrics vs target · AI capability status (6 capabilities with接入状态) | ✅ |
| Enterprise Copilot | `#/copilot` | capability boundary list, integration status table, 6 suggested prompts | ✅ |
| Agent 工作空间 | `#/agent` | run list + status tabs + search · detail (goal, risk, meta) · 5-step plan · tool calls with policy decisions · start/pause/cancel/retry | ✅ |
| 自动化工作流 | `#/automations` | 5 automations with trigger/last run/count, 启用/暂停 state | ◐ |
| AI 分析与洞察 | `#/insights` | 6 insight cards: conclusion, impact, method, source, period, confidence, risk, recommended action | ✅ |

### 企业资源管理

| Page | Route | Content | Completeness |
|---|---|---|---|
| 财务管理 | `#/finance` | 4 KPI · tabs 概览/应收/费用/现金流/报表 · AR aging bars · cash in/out chart · invoice table (filter+sort+select) · expense breakdown | ✅ (现金流/报表 ⏳) |
| 销售管理 | `#/sales` | 4 KPI · tabs 订单/客户/机会/报价 · order table (filter, row drawer) · customer table · opportunity cards with probability | ✅ (报价 ⏳) |
| 采购管理 | `#/purchasing` | 4 KPI · tabs 订单/供应商/申请/到货 · PO table · supplier cards with on-time & quality bars | ✅ (申请/到货 ⏳) |
| 库存管理 | `#/inventory` | 4 KPI · tabs 商品/仓库/流水/预警 · table with available qty highlighting · warehouse cards · movement ledger · alert list | ✅ |
| 客户与供应商 | `#/parties` | unified entity table (customer/supplier filter) · detail drawer with contacts, balance, rating | ✅ |
| 产品与服务 | `#/products` | material/service catalogue with price, cost, margin, status | ✅ |
| 人力资源 | `#/hr` | 4 KPI · department distribution · explicit "后端待接入" banner | ⏳ |
| 生产管理 | `#/production` | 4 KPI · work order table · explicit "后端待接入" banner | ⏳ |

### 协作与治理

| Page | Route | Content | Completeness |
|---|---|---|---|
| 审批中心 | `#/approvals` | 4 KPI · tabs 待审批/已批准/已驳回 · approval cards (requester, time, object, action, params, risk, reason, digest, expiry) · detail drawer with history · approve/reject with confirmation modal | ✅ |
| 报表中心 | `#/reports` | 6 reports with availability state | ◐ |
| 审计日志 | `#/audit` | filterable event table (time, actor, event, object, risk, hash) · detail drawer | ✅ |
| 用户与角色 | `#/users` | tabs 用户/角色/权限矩阵 · user table + drawer · role cards · forbidden-capabilities notice | ✅ |
| 企业设置 | `#/settings` | appearance, tenant context, integration status, about | ✅ |

**Count: 23 routed pages + Copilot rail + command palette + notifications = 26 distinct surfaces.**

---

## 3. Navigation behaviour

| Interaction | Behaviour |
|---|---|
| Sidebar groups | collapsible, all open by default, chevron rotates |
| Sidebar collapse | 244 → 64 px icon rail; tooltips carry the label |
| Active state | `aria-current="page"`, elevated surface |
| Badges | 我的工作 6 · 待处理 3 · Agent 3 · 审批 2 (live count from approval state) |
| Breadcrumbs | group › page, group link returns to 企业经营总览 |
| Deep links | every page is addressable via `#/<route>`; hash is kept in sync |
| Back/forward | `hashchange` listener keeps UI in sync |

---

## 4. Cross-page journeys (all implemented)

1. **Overview → risk → action**
   `企业经营总览` → click "Horizon Retail 逾期 22 天" → `客户与供应商`.
2. **AI insight → Copilot → Agent**
   `AI 分析与洞察` → "让 Copilot 深入分析" → structured answer → "交给 Agent 工作空间" → new draft run appears in `Agent 工作空间`.
3. **Approval loop**
   `审批中心` → 批准 → 确认弹窗（展示对象/参数/风险）→ 状态更新为已批准 → 侧栏徽标数 -1。
4. **Search → anywhere**
   `⌘K` → type "Horizon" → jump to 客户与供应商; or type a question → "向 Copilot 询问".
5. **Copilot from any page**
   Sidebar launcher / `⌘J` / floating button → context strip shows current module + tenant.

---

## 5. Context propagation to Copilot

`CopilotContext` is derived on every render:

| Field | Source | Example |
|---|---|---|
| `page` | current route | `财务管理` |
| `module` | route → domain | `finance` |
| `tenant` / `tenantSite` | tenant switcher state | `Northwind Trading` / `tenant-a.local` |
| `role` | session label (demo) | `销售经理（演示会话）` |
| `selection` | reserved for detail views | — |

The Copilot **never** claims to have read enterprise data beyond these known
fields; the fallback answer states that explicitly.

---

## 6. Deliberate IA decisions

| Decision | Rationale |
|---|---|
| Workbench first, ERP second | The product positions AI assistance as primary; business modules are the system of record beneath it |
| Approvals live under 治理, not AI | Approvals are a governance control, not an AI feature |
| Copilot has **both** a rail and a page | Rail for in-context use, page for explaining capability boundaries |
| Business modules show honest "待接入" tabs | Prevents an empty-shell impression while remaining truthful |
| No module invented purely to fill navigation | 生产/HR have single, clearly-marked pages rather than many hollow sub-pages |
