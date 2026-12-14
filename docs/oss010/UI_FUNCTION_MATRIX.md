# OSS 0.1.0 — 26 页面功能真实性矩阵

| 字段 | 值 |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / OSS010 / UI_FUNCTION_MATRIX` |
| Date | 2026-12-14 |
| Baseline | UI 2.2 (accepted) → wired to real API |

图例：
- ✅ 真实数据（后端持久化，可操作）
- ⚠️ 只读 / 部分实现
- 🚫 未实现（明确标记 `待接入`，无伪造数据）
- 🔒 需要相应角色权限（后端校验）

---

## 1. 工作台

| 页面 | 路由 | 实体 | API | 支持操作 | 持久化 | 加载/空/错误/权限 | E2E |
|---|---|---|---|---|---|---|---|
| 企业经营总览 | `#/overview` | sales_orders, sales_order_lines, invoices, expenses, stock_balances, approvals, audit_events, agent_runs | `GET /api/overview` | 查看 KPI / 6 月趋势 / 风险项（可点击跳转）/ 最近动态 / 刷新 | 只读（由实时 SQL 聚合计算） | 加载骨架 / 空状态 / 错误+重试 / 刷新保留旧数据 | ✅ e2e-check |
| 我的工作 | `#/my-work` | agent_runs, approvals | `GET /api/overview`（myTasks） | 查看待办；可取消运行中任务 | `POST /api/agent/runs/:id/cancel` | 加载 / 空 / 错误 / 权限 | ✅ |
| 待处理事项 | `#/tasks` | agent_runs, approvals, stock_balances, invoices | `GET /api/overview` | 分组查看：待审批 / 低库存 / 逾期 / 运行中任务 | 只读 | 加载 / 空 / 错误 | ✅ |

---

## 2. AI 智能

| 页面 | 路由 | 实体 | API | 支持操作 | 持久化 | 状态 | E2E |
|---|---|---|---|---|---|---|---|
| AI 智能中心 | `#/ai-center` | insights, meta, tools | `GET /api/overview` + `/api/insights` + `/api/meta` + `/api/agent/tools` | 查看洞察、能力矩阵、工具策略；标注规则型（非 LLM） | 只读 | 加载 / 空 / 错误 | ✅ |
| Enterprise Copilot | `#/copilot` | meta, tools | `GET /api/meta` + `/api/agent/tools` | 查看工具白名单、禁止能力、策略判定；`LLM 未配置` 明确标注 | 只读 | 加载 / 错误 | ✅ |
| Agent 工作空间 | `#/agent` | agent_runs, agent_steps, tool_calls, approvals | `GET /api/agent/runs`、`GET /api/agent/runs/:id`、`POST /api/agent/runs`、`/cancel`、`/retry`、`/scenarios` | 列出任务、按状态筛选、查看步骤与工具调用（真实 `decision`）、新建任务（选场景）、取消、重试 | 全部写入 SQLite；状态由服务端 tick 推进 | 加载 / 空 / 错误 / 权限 | ✅ |
| 自动化工作流 | `#/automations` | agent scenarios | `GET /api/agent/scenarios` + `/api/agent/runs` | 查看可用场景与运行历史 | 只读 | **通用规则编辑器 🚫 未实现（`待接入`）** | ✅ |
| AI 分析与洞察 | `#/insights` | insights（实时计算） | `GET /api/insights` | 查看洞察卡片（结论/影响/依据/来源/范围/置信度/建议） | 只读（实时计算） | 加载 / 空 / 错误 | ✅ |

---

## 3. 企业资源管理

| 页面 | 路由 | 实体 | API | 支持操作 | 持久化 | 状态 | E2E |
|---|---|---|---|---|---|---|---|
| 财务管理 | `#/finance` | invoices, expenses | `GET /api/finance`、`POST /api/invoices`、`POST /api/invoices/:id/pay`、`POST /api/expenses` | 新增发票 / 登记收款 / 新增费用 / 查看发票抽屉 | 写入 SQLite | 加载 / 空 / 错误 / 权限 🔒 | ✅ |
| 销售管理 | `#/sales` | sales_orders, sales_order_lines, customers, products, approvals | `GET /api/sales/orders`、`GET /api/sales/orders/:id`、`POST /api/sales/orders`、`/confirm`、`/ship`、`/cancel` | 新建订单、确认（分配库存）、出库（扣减库存）、取消、查看明细抽屉 | 全部持久化；重复出库返回 409 | 加载 / 空 / 错误 / 权限 🔒 | ✅ |
| 采购管理 | `#/purchasing` | purchase_orders, purchase_order_lines, suppliers | `GET /api/purchasing/orders`、`GET /:id`、`POST /api/purchasing/orders`、`/receive` | 新建采购单、收货（入库并写库存流水） | 持久化；仅 `submitted` 状态可收货 | 加载 / 空 / 错误 / 权限 🔒 | ✅ |
| 库存管理 | `#/inventory` | stock_balances, stock_movements, warehouses | `GET /api/inventory`、`/movements`、`POST /api/inventory/adjust` | 查看库存/预警/流水、库存调整（调增/调减） | 事务保护；负库存拒绝（409） | 加载 / 空 / 错误 / 权限 🔒 | ✅ |
| 客户与供应商 | `#/parties` | customers, suppliers, invoices, sales_orders | `GET /api/parties`、`GET /api/customers/:id`、`POST /api/customers`、`/api/suppliers` | 统一列表、类型筛选、客户详情抽屉、新建客户/供应商 | 持久化 | 加载 / 空 / 错误 / 权限 🔒 | ✅ |
| 产品与服务 | `#/products` | products | `GET /api/products`、`POST /api/products`、`PATCH /api/products/:id` | 列表、新建产品 | 持久化 | 加载 / 空 / 错误 / 权限 🔒 | ✅ |
| 生产管理 | `#/production` | — | — | — | — | **🚫 未实现（`待接入`），无伪造数据** | ✅ |
| 人力资源 | `#/hr` | — | — | — | — | **🚫 未实现（`待接入`），无伪造数据** | ✅ |

---

## 4. 协作与治理

| 页面 | 路由 | 实体 | API | 支持操作 | 持久化 | 状态 | E2E |
|---|---|---|---|---|---|---|---|
| 审批中心 | `#/approvals` | approvals, approval_history | `GET /api/approvals`、`GET /:id`、`POST /:id/decide` | 查看卡片（参数摘要/风险/原因）、详情抽屉（审批历史）、批准/驳回（确认弹窗） | 持久化 + 写入审计 | 加载 / 空 / 错误 / 权限 🔒 | ✅ |
| 报表中心 | `#/reports` | sales_orders, customers | `GET /api/reports` | 销售状态分布、Top 客户 | 只读（实时 SQL 聚合） | 利润表/资产负债表/现金流量表 **🚫 未实现（`待接入`）** | ✅ |
| 审计日志 | `#/audit` | audit_events | `GET /api/audit` | 查看事件、哈希链完整性、按 actor 类型筛选、详情抽屉 | 只读（append-only） | 加载 / 空 / 错误 / 权限 🔒 | ✅ |
| 用户与角色 | `#/users` | users, roles | `GET /api/users` | 查看用户、角色权限矩阵、**永久禁止**能力清单 | 只读 | 加载 / 错误 | ✅ |
| 企业设置 | `#/settings` | tenants, users, meta | `GET /api/auth/me` + `/api/meta` | 查看租户/用户/集成状态；主题与减少动效 | 主题本地持久化；其余只读 | 加载 / 错误 | ✅ |

---

## 5. 全局能力

| 能力 | 实现 | API / 存储 | 状态 |
|---|---|---|---|
| 登录 / 登出 | 真实登录表单 | `POST /api/auth/login`、`/logout`、`GET /api/auth/me` | ✅ |
| 会话恢复 | 刷新后恢复 token | `localStorage` + 服务端 sessions 表 | ✅ |
| 租户上下文 | 登录账号绑定租户；跨租户需独立账号 | 服务端每次查询按 `tenant_id` 过滤 | ✅（不支持同会话切租户，已如实提示） |
| 主题切换 | light/dark/auto + 持久化 | `localStorage` | ✅ |
| 命令面板 ⌘K | 页面导航 + 提问 Copilot | 客户端 + `POST /api/copilot/ask` | ✅ |
| Global Copilot | 自由定位/拖动/toggle + 真实 API | `POST /api/copilot/ask`（规则型） | ✅ |
| 通知中心 | 以审计事件为只读信息流 | `GET /api/audit` | **🚫 未实现（`待接入`），无伪造未读数** |
| 全局搜索 | 命令面板 | — | ⚠️ 仅页面导航，不含实体全文搜索 |

---

## 6. 已清除的虚假内容

| 原内容 | 处置 |
|---|---|
| `lib/mock.ts`（42 KB 全部演示数据） | **删除** |
| 硬编码 KPI（¥482 万 / ¥185 万 等） | 改为 `/api/overview` 实时 SQL 聚合 |
| 假图表（固定 6 月序列） | 改为真实订单按月聚合 |
| 假客户/供应商/订单/库存/发票 | 改为真实数据库查询 |
| 假 AI 洞察（预置数组） | 改为 `/api/insights` 基于真实数据计算 |
| 假 Agent 任务与 `setTimeout` 状态流转 | 改为服务端持久化状态机 + tick |
| `演示数据` / `演示模式` 标签 | 已移除（数据已真实） |
| 假审批状态（仅前端） | 改为持久化决策 + 审计 |
| "查看完整单据" 禁用按钮 | 移除，改为真实详情抽屉 |
| "新建自动化" 禁用按钮 | 保留禁用 + `待接入` 说明（功能确实未实现） |
| 硬编码集成状态 | 改为 `/api/meta` 真实汇报 |

**仍然诚实保留的 `待接入`**：生产管理、人力资源、报表（利润表/资产负债表/现金流量表）、自动化规则编辑器、通知中心、实体全文搜索。

---

## 7. 一致性

同一实体只有一个数据来源（SQLite），所有页面通过同一套 API 读取：
- 客户在 `parties` / `sales` / `finance` / `overview` 均来自 `customers` 表
- 库存在 `inventory` / `products/:id` / `overview` / `sales confirm` 均来自 `stock_balances`
- 审批在 `approvals` / `agent` / `sales` 均来自 `approvals` 表
- 审计事件唯一写入 `audit_events`，链式哈希
