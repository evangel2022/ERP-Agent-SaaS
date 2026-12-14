# UI 2.0 — Preview Guide

| Field | Value |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / UI2 / PREVIEW_GUIDE` |
| Status | **Running** |
| URL | **http://127.0.0.1:5180/** |

---

## 1. Open it

**→ http://127.0.0.1:5180/**

Bound to `127.0.0.1` only — not reachable from the LAN or internet.
Port 5180 was verified free before starting; no other port was substituted.

---

## 2. What to try first (5-minute tour)

| Step | Action | What you should see |
|---|---|---|
| 1 | Land on **企业经营总览** | 4 KPIs, revenue-vs-target chart, 4 clickable risk items, my tasks, activity timeline |
| 2 | Press **⌘J** (or click the purple button, bottom-right) | Copilot rail slides in, **pushing** the page (not covering it) |
| 3 | In Copilot click **分析最近的应收账款风险。** | Typing indicator → structured answer: 逾期分布表 + 判断依据 + 证据 + 2 个建议操作 |
| 4 | Click **查看并确认** on an action | Confirmation modal: tool name, target, parameter summary, risk class, reversibility |
| 5 | Click **交给 Agent 工作空间** (if shown) | New draft run created, jumps to Agent 工作空间 |
| 6 | Go to **Agent 工作空间** | 8 runs across 8 states; open 低库存商品补货 → 5-step plan with tool calls and policy decisions |
| 7 | Go to **审批中心** | Cards with 参数摘要 / 策略原因 / 风险等级; click 批准 → confirmation modal → status changes |
| 8 | Toggle theme (sun/moon in topbar) | Whole UI switches; reload keeps the preference |
| 9 | Press **⌘K** | Command palette: search pages, business objects, or ask Copilot |
| 10 | Collapse the sidebar (chevron next to logo) | Icon rail, tooltips keep labels |

---

## 3. Full route map

| Group | Route | Page |
|---|---|---|
| 工作台 | `#/overview` | 企业经营总览 |
| | `#/my-work` | 我的工作 |
| | `#/tasks` | 待处理事项 |
| AI 智能 | `#/ai-center` | AI 智能中心 |
| | `#/copilot` | Enterprise Copilot |
| | `#/agent` | Agent 工作空间 |
| | `#/automations` | 自动化工作流 |
| | `#/insights` | AI 分析与洞察 |
| 企业资源管理 | `#/finance` | 财务管理 |
| | `#/sales` | 销售管理 |
| | `#/purchasing` | 采购管理 |
| | `#/inventory` | 库存管理 |
| | `#/parties` | 客户与供应商 |
| | `#/products` | 产品与服务 |
| | `#/hr` | 人力资源 |
| | `#/production` | 生产管理 |
| 协作与治理 | `#/approvals` | 审批中心 |
| | `#/reports` | 报表中心 |
| | `#/audit` | 审计日志 |
| | `#/users` | 用户与角色 |
| | `#/settings` | 企业设置 |

Every route is deep-linkable. Append `?theme=dark` or `?theme=light` to force a theme
for screenshots, e.g. `http://127.0.0.1:5180/#/overview?theme=dark`.

---

## 4. Keyboard shortcuts

| Key | Action |
|---|---|
| `⌘K` / `Ctrl+K` | Command palette (pages + objects + ask Copilot) |
| `⌘J` / `Ctrl+J` | Toggle Copilot rail |
| `Esc` | Close drawer / modal / palette |
| `Enter` | Send Copilot message (Shift+Enter = newline) |
| `Tab` | Traverse every control (visible focus ring) |

---

## 5. Start / stop the preview

```powershell
# start
cd E:\AI-SAAS\ERP-Agent-SaaS\apps\erp_agent_saas\ui
npm run build
npx vite preview --host 127.0.0.1 --port 5180 --strictPort

# stop
Get-NetTCPConnection -State Listen -LocalPort 5180 |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

**Current process:** `node` PID recorded at launch, listening `127.0.0.1:5180`,
serving `dist/` from the UI 2.0 build.

---

## 6. What is real vs. what is not

### Real (works)
Navigation · routing · theme switching + persistence · sidebar collapse ·
tenant switching · command palette · tables (sort/filter/paginate/select) ·
drawers · modals · toasts · Copilot interaction and structured answers ·
action confirmation · agent workspace state transitions · approval decisions
(in-memory) · audit filtering · all keyboard shortcuts.

### Not real (clearly labelled in the UI)
| Item | Label shown |
|---|---|
| Business numbers | `演示数据` badge |
| AI answers | 演示模式 · 未连接模型服务 |
| Agent execution | 当前没有真实的 Agent Runtime |
| Approvals | 演示模式：不会提交到任何后端 |
| 生产管理 / 人力资源 | `待接入` |
| Copilot free-text | explicit "only 6 preset scenarios" refusal |

**Nothing in this preview writes to a real system.** All actions are local state.

---

## 7. Screenshots

`docs/ui2/screenshots/`

| File | Page |
|---|---|
| `01-overview-light.png` | 企业经营总览（浅色） |
| `02-overview-dark.png` | 企业经营总览（深色） |
| `03-ai-center.png` | AI 智能中心 |
| `04-agent-workspace.png` | Agent 工作空间（含工具调用与策略决策） |
| `05-approvals.png` | 审批中心 |
| `06-insights.png` | AI 分析与洞察 |
| `07-finance.png` | 财务管理 |
| `08-inventory.png` | 库存管理 |
| `09-audit-dark.png` | 审计日志（深色） |
| `10-users.png` | 用户与角色 |
| `11-copilot.png` | Enterprise Copilot 页 |
| `12-sales.png` | 销售管理 |
| `13-ai-center-dark.png` | AI 智能中心（深色） |
| `14-settings.png` | 企业设置 |

---

## 8. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Page blank | stale build | `npm run build` then restart preview |
| Port 5180 in use | another process | per task rules: **report, do not switch ports** |
| Copilot does not answer | only 6 preset prompts resolve | use the suggested chips, or the fallback explains |
| Theme not persisting | localStorage disabled | falls back to `auto` |
