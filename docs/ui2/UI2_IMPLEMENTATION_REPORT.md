# UI 2.0 — Implementation Report

| Field | Value |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / UI2 / IMPLEMENTATION_REPORT` |
| Date | 2026-12-14 12:30 → 12:45 CST |
| Product version | **UI 2.0.0** |
| Decisions applied | AI = **Assist** · Copilot = **Global** · Priority = **Balanced** |

---

## 1. What was built

UI 1.0 (9 routes, 5 with content) became **UI 2.0 — 26 surfaces across 4 domains**:

| Domain | Pages |
|---|---|
| 工作台 | 企业经营总览 · 我的工作 · 待处理事项 |
| AI 智能 | AI 智能中心 · Enterprise Copilot · Agent 工作空间 · 自动化工作流 · AI 分析与洞察 |
| 企业资源管理 | 财务 · 销售 · 采购 · 库存 · 客户与供应商 · 产品与服务 · 人力资源 · 生产管理 |
| 协作与治理 | 审批中心 · 报表中心 · 审计日志 · 用户与角色 · 企业设置 |
| 全局 | Copilot 侧栏 · 命令面板 ⌘K · 通知 · 租户切换 |

---

## 2. Source layout (final)

```
apps/erp_agent_saas/ui/src/
├── App.tsx                        26-route shell, state, shortcuts
├── App.test.tsx                   35 tests
├── lib/
│   ├── nav.ts                     nav tree (single source of truth)
│   ├── mock.ts                    deterministic synthetic dataset (10 domains)
│   ├── copilot.ts                 6 scenario engine + honest fallback
│   └── theme.ts                   theme persistence
├── hooks/useTheme.ts              light/dark/auto
├── components/
│   ├── shell/Shell.tsx            Sidebar · Topbar · CommandPalette · ThemeSegmented
│   ├── copilot/CopilotPanel.tsx   context · sessions · structured blocks · action confirm
│   └── ui/
│       ├── DataTable.tsx          table · FilterBar · Tabs · Drawer · Modal · Toast · Progress
│       └── Widgets.tsx            StatusBadge · RiskBadge · KpiCard · Breadcrumbs
│                                  · Timeline · BarPairChart · SparkLine
├── pages/
│   ├── workbench/Workbench.tsx    overview · my-work · tasks
│   ├── ai/AIPages.tsx             AI centre · insights · automations · copilot page
│   ├── ai/AgentWorkspace.tsx      run list · plan · tool calls · actions
│   ├── erp/ERPPages.tsx           finance · sales · purchasing · inventory · parties
│   │                              · products · production · hr
│   └── govern/Governance.tsx      approvals · audit · users · reports · settings · notifications
└── styles/                        tokens.ts · theme.css · components.css (46 KB)
```

**Removed** (UI 1.0 orphans, superseded): `pages/{Dashboard,Agent,Approvals,Audit,Settings,ModulePlaceholder}.tsx`,
`components/{Shell,Layout,Badge,States}.tsx`, `hooks/useAsync.ts`, `lib/api.ts`, `lib/types.ts`.
`lib/api.ts` was split so the theme utilities survive as `lib/theme.ts`.

---

## 3. Global Enterprise Copilot (stage D)

| Requirement | Implementation |
|---|---|
| Global entry | sidebar launcher + floating button + `⌘J` + per-page buttons |
| Right-hand rail | 400 px, **pushes** content (never overlays) |
| Expand to workspace | toggle → up to 920 px |
| Sessions | list, switch, new, clear |
| Context display | module · tenant + site · selection · my role |
| Streaming | typing indicator, explicitly marked 模拟 |
| Structured output | KPI grid · table · list · callout · action proposal |
| Evidence | 数据来源 · 统计范围 · 置信度（启发式） |
| Copy | 复制摘要 → clipboard |
| Hand-off | "交给 Agent 工作空间" creates a draft run and navigates |
| Safe actions | action card → confirmation modal (tool/target/params/risk/reversible) → local ack only |

**Six mandated scenarios, all structured:**

| # | Prompt | Output |
|---|---|---|
| 1 | 总结本月企业经营情况。 | KPI grid + 关键变化 list + demo callout |
| 2 | 分析最近的应收账款风险。 | 逾期分布 table + 判断依据 + 2 actions (R2/R3) |
| 3 | 哪些商品存在库存不足风险？ | 低于订货点 table + 补货建议 + R1 action |
| 4 | 帮我整理本周需要跟进的客户。 | 6 行跟进清单 table + R1 action |
| 5 | 解释本月费用变化。 | 费用拆解 table + 解读 list |
| 6 | 生成一份采购建议。 | 采购明细 table + 执行方式 + R2 action |

Free text → honest fallback stating it only handles 6 preset scenarios and
showing the current context; **never fabricates an answer**.

---

## 4. Agent Workspace (stage E)

- Run list with **9 status tabs** (全部/运行中/等待审批/等待输入/已完成/失败/排队/草稿/已取消) and search.
- **All 8 mandated states present**: Draft · Queued · Running · Waiting for Input · Waiting for Approval · Completed · Failed · Cancelled.
- Detail: goal, risk class, creator, timestamps, duration.
- 5-step plan with expandable steps.
- **Tool calls** show name, status, **policy decision** (`ALLOW · R0`, `REQUIRE_APPROVAL · R2`) and duration.
- Actions: 执行（演示）· 暂停 · 取消 · 重试; each writes a toast stating it is front-end only.
- State-specific callouts: waiting-approval, waiting-input, failed (with error), completed (with result).
- Explicit footer: 当前没有真实 Agent Runtime.

---

## 5. AI Intelligence Centre (stage F)

- **经营简报**: lead paragraph, 4 KPIs, 建议关注顺序 (ordered).
- **高风险信号**: derived from insight risk levels.
- **经营指标**: 4 metrics with target comparison bars.
- **AI 能力状态**: 6 capabilities with honest 演示可用 / 待接入 / 未接入.

**6 insight cards** each show: title · conclusion · impact · 计算方法 · 数据来源 ·
统计范围 · 风险等级 · 置信度 · 建议行动 · "让 Copilot 深入分析".

---

## 6. ERP modules (stage G)

| Module | Interactive elements |
|---|---|
| 财务 | tabs, AR aging bars, cashflow chart, invoice table (search + status filter + sort + row select), expense table |
| 销售 | 4 tabs, order table with **detail drawer**, customer table, opportunity cards with probability bars |
| 采购 | 2 tabs implemented + 2 honest pending, PO table, supplier cards with on-time/quality bars |
| 库存 | 4 tabs, stock table with **available-qty risk highlighting**, warehouse cards, movement ledger, alert list |
| 客户与供应商 | unified table with kind filter, **detail drawer** with contacts & rating |
| 产品与服务 | catalogue with margin |
| 人力资源 / 生产管理 | module home with explicit `待接入` badge |

Every table supports sort, search, filter, pagination (8 rows), and row click where a detail view exists.

---

## 7. Governance (stage H)

- **审批中心**: 4 KPIs; cards show 请求人 · 请求时间 · 操作对象 · 操作类型 · 参数摘要 ·
  风险等级 · 审批原因 · 当前状态 · 参数摘要 hash · 策略版本 · 有效期; **详情抽屉 shows 审批历史**;
  approve/reject require a **confirmation modal** that restates object + params + risk.
- **审计日志**: filterable (全部/Agent/人工/系统), table with hash column, detail drawer.
- **用户与角色**: users table + drawer, role cards with risk class, **权限矩阵** table.
- **企业设置**: appearance, tenant context, integration status, about.
- **永久禁止声明** shown prominently on the users page.

---

## 8. Honesty mechanisms (non-negotiable requirement)

| Mechanism | Where |
|---|---|
| `演示数据` badge | every synthetic page header and card that shows numbers |
| `待接入` badge | nav item for 生产管理; module banners; report states; capability matrix |
| Preview banner | AI 中心 top-level explanation |
| Confirmation modals | approvals + Copilot actions explicitly state "不会提交到任何后端" |
| Toasts | every demo action states 演示模式 |
| Fallback answer | free-text Copilot question is refused rather than invented |
| Integration status tables | copilot page + settings + AI centre capability grid |

**No page pretends a write succeeded.**

---

## 9. Defects found and fixed during implementation

| # | Defect | Detection | Fix |
|---|---|---|---|
| 1 | Chart bars invisible (`height:100%` inside auto-height flex child) | visual screenshot review | flex-basis layout + definite plot height |
| 2 | Bar wrapper class typo `"barchart__ bars"` | screenshot still empty after fix 1 | corrected to `barchart__bars` |
| 3 | **"ERPNext API" visible in customer-facing UI** | automated branding test | replaced with neutral "业务系统 API" (+5 more occurrences) |
| 4 | `frappe.db.sql` string in audit demo data | branding test | replaced with 直接 SQL 执行 |
| 5 | Sidebar `aria-label` on `<aside>` instead of `<nav>` | navigation test | moved label to `<nav>` |
| 6 | Agent list test matched detail panel | test failure | scoped list with `aria-label="任务列表"` |
| 7 | Sales drawer ambiguous text match | test failure | scoped assertion to drawer + amount |
| 8 | 17 TypeScript errors (unused imports, wrong module for ProgressBar) | typecheck | all resolved |

---

## 10. Explicit non-implementation (by authorisation boundary)

| Not done | Reason |
|---|---|
| Real API calls | no ERP backend exists (U-3 blocked) |
| Model/LLM calls | not authorised, no endpoint configured |
| Agent execution | no runtime |
| Approval persistence | no approval service |
| Git operations | forbidden |
| Custom app installed to a site | no site |
| Docker / system changes | forbidden |

---

## 11. Verdict

**UI 2.0 delivers a complete, coherent, interactive enterprise surface with an
explicit and pervasive honesty layer about what is and is not connected.**

It is a front-end product demonstration — **not** a functioning ERP, **not** a
working AI runtime, and **not** evidence that multi-tenant deployment succeeded.
