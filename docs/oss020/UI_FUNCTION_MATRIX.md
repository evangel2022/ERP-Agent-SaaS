# OSS 0.2.0 — 26+ 页面功能真实性矩阵

| 字段 | 值 |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / OSS020 / UI_FUNCTION_MATRIX` |
| Date | 2026-12-14 |
| Baseline | OSS 0.1.0 + UI 2.2 → wired to real API, six new modules |

**页面总数：22**（21 个原有页面 + 通知中心；导航另含 4 个分组，共 26 个导航 id。生产管理与人力资源由「待接入」变为真实实现）。

图例：✅ 真实数据 · ⚠️ 只读/部分 · 🔒 需要相应角色权限（后端校验） · 🚫 未实现（明确标注）

---

## 1. 工作台

| 页面 | 路由 | 实体 | API | 操作 | 持久化 | 权限 | 状态 | E2E |
|---|---|---|---|---|---|---|---|---|
| 企业经营总览 | `#/overview` | sales_orders, invoices, expenses, stock_balances, approvals, audit_events, agent_runs | `GET /api/overview` | 查看 KPI/趋势/风险/动态/刷新 | 只读（实时 SQL 聚合） | read:all | 加载/空/错误/重试 | ✅ |
| 我的工作 | `#/my-work` | agent_runs, approvals | `GET /api/overview` | 查看待办；取消任务 | `POST /api/agent/runs/:id/cancel` | read:all | 加载/空/错误 | ✅ |
| 待处理事项 | `#/tasks` | 同上 | `GET /api/overview` | 分组查看 | 只读 | read:all | 加载/空/错误 | ✅ |

## 2. AI 智能

| 页面 | 路由 | 实体 | API | 操作 | 持久化 | 权限 | 状态 | E2E |
|---|---|---|---|---|---|---|---|---|
| AI 智能中心 | `#/ai-center` | insights, meta, tools | `/api/overview` `/api/insights` `/api/meta` `/api/agent/tools` | 查看洞察/能力矩阵；**标注规则型（非 LLM）** | 只读 | read:all | 加载/空/错误 | ✅ |
| Enterprise Copilot | `#/copilot` | meta, tools | `/api/meta` `/api/agent/tools` `/api/copilot/ask` | 查看工具白名单/禁止能力；提问 | 只读 | read:all | 加载/错误 | ✅ |
| Agent 工作空间 | `#/agent` | agent_runs/steps/tool_calls | `/api/agent/runs[*]` `/scenarios` `/cancel` `/retry` | 列出/筛选/查看步骤与工具决策/新建（选场景）/取消/重试/轮询 | 全部 SQLite，服务端 tick 推进 | read:all · run:agent | 加载/空/错误 | ✅ |
| 自动化工作流 | `#/automations` | automation_rules, automation_runs | `/api/automation/rules[*]` `/runs` | **真实规则编辑器**：创建/编辑/启用/停用/执行一次/运行历史 | 持久化，幂等去重 | write:automation | 加载/空/错误/权限 | ✅ |
| AI 分析与洞察 | `#/insights` | insights（实时计算） | `/api/insights` | 查看洞察卡片（结论/影响/依据/来源/范围/置信度） | 只读 | read:all | 加载/空/错误 | ✅ |

## 3. 企业资源管理

| 页面 | 路由 | 实体 | API | 操作 | 持久化 | 权限 | 状态 | E2E |
|---|---|---|---|---|---|---|---|---|
| 财务管理 | `#/finance` | invoices, expenses | `/api/finance` `/invoices` `/expenses` | 新增发票/登记收款/新增费用/详情抽屉 | SQLite | write:invoices | 加载/空/错误/权限 | ✅ |
| 销售管理 | `#/sales` | sales_orders(+lines), customers, products | `/api/sales/orders[*]` `/confirm` `/ship` `/cancel` | 新建/确认(分配)/出库(扣减)/取消/详情抽屉 | SQLite；重复出库 409 | write:orders/stock | 加载/空/错误/权限 | ✅ |
| 采购管理 | `#/purchasing` | purchase_orders, suppliers | `/api/purchasing/orders[*]` `/receive` | 新建/收货入库 | SQLite | write:orders/stock | 加载/空/错误/权限 | ✅ |
| 库存管理 | `#/inventory` | stock_balances/movements, warehouses | `/api/inventory` `/movements` `/adjust` | 查看/预警/流水/库存调整 | 事务保护，负库存 409 | write:stock | 加载/空/错误/权限 | ✅ |
| 客户与供应商 | `#/parties` | customers, suppliers | `/api/parties` `/customers[/:id]` `/suppliers` | 统一列表/筛选/详情/新建 | SQLite | write:parties | 加载/空/错误/权限 | ✅ |
| 产品与服务 | `#/products` | products | `/api/products[/:id]` `/warehouses` | 列表/新建/编辑 | SQLite | write:products | 加载/空/错误/权限 | ✅ |
| **生产管理** | `#/production` | boms, bom_items, work_orders, work_order_steps, work_order_materials, work_order_issues | `/api/production/boms[*]` `/orders[*]` `/release` `/step` `/issue` `/complete` `/cancel` `/summary` | BOM 创建、工单创建、下达（缺料 409）、领料（重复 409）、工序推进、完工入库（重复 409）、取消 | SQLite + 库存事务 | write:production（admin/warehouse/agent_operator） | 加载/空/错误/权限 | ✅ |
| **人力资源** | `#/hr` | departments, positions, employees, employee_changes | `/api/hr/departments` `/positions` `/employees[*]` `/summary` | 员工档案 CRUD、部门、职位、人事变更记录、组织分布 | SQLite | **read:hr / write:hr（admin/hr/agent_operator）**；其他角色 403 显示「无权限查看人事数据」 | 加载/空/错误/**403 诚实态** | ✅ |

## 4. 协作与治理

| 页面 | 路由 | 实体 | API | 操作 | 持久化 | 权限 | 状态 | E2E |
|---|---|---|---|---|---|---|---|---|
| 审批中心 | `#/approvals` | approvals, approval_history | `/api/approvals[*]` `/decide` | 查看/详情（审批历史）/批准·驳回（确认弹窗） | 持久化 + 审计 | write:approvals | 加载/空/错误/权限 | ✅ |
| **报表中心** | `#/reports` | invoices, expenses, sales_orders, purchase_orders, stock_balances | `/api/reports/financials*` `/aging` `/overview` | **真实财务报表**：财务汇总/利润表/资产负债表/现金流量表 + 期间选择 + 口径说明 + 区分（已确认收入/订单金额/应收/已收款） | 只读（实时 SQL 聚合） | read:all | 加载/空/错误；每条含 `note` 计算口径 | ✅ |
| 审计日志 | `#/audit` | audit_events, audit_state | `/api/audit` | 查看/链完整性/筛选/详情 | append-only + 哈希链 + 锚点 | read:audit | 加载/空/错误 | ✅ |
| 用户与角色 | `#/users` | users, roles | `/api/users` | 查看/权限矩阵/永久禁止能力清单 | 只读 | read:all | 加载/错误 | ✅ |
| **通知中心** | `#/notifications` | notifications | `/api/notifications[*]` `/unread-count` `/read-all` | 列表/分类筛选/未读/标记已读/全部已读/删除/创建通知 | SQLite，按用户与租户 | write:notifications | 加载/空/错误 | ✅ |
| 企业设置 | `#/settings` | tenants, users, meta | `/api/auth/me` `/api/meta` | 查看租户/用户/集成状态/主题 | 主题本地持久化 | read:all | 加载/错误 | ✅ |

## 5. 全局能力

| 能力 | 实现 | API / 存储 | 状态 |
|---|---|---|---|
| 登录 / 登出 | 简单登录（本地演示账号）+ 改密接口 | `/api/auth/login` `/logout` `/me` `/change-password` `/logout-all` | ✅ |
| 会话恢复 | 刷新恢复 token | localStorage + sessions 表 | ✅ |
| 密码策略 | ≥12 位、≥3 类字符、禁弱口令 | 服务端 `checkPasswordPolicy` | ✅ |
| 登录限流 | 失败次数窗口锁定（429） | `login_attempts` | ✅ |
| 租户上下文 | 账号绑定租户；跨租户需独立账号 | 服务端 `tenant_id` 过滤 | ✅ |
| 主题切换 | light/dark/auto + 持久化 | localStorage | ✅ |
| 命令面板 ⌘K | 页面导航 + **真实业务搜索**（SearchResults） + 提问 | `/api/search` `/api/copilot/ask` | ✅ |
| Global Copilot | 自由定位/拖动/toggle + 真实 API（规则型，可接 LLM） | `/api/copilot/ask` `/api/ai/analyze` | ✅ |
| 通知中心 | 真实持久化通知 | `/api/notifications` | ✅ |
| 全文搜索 | 跨模块搜索（权限+租户过滤） | `/api/search` | ✅ |
| 审计链完整性 | 哈希链 + 锚点 + 可选 HMAC | `verifyAuditChain` | ✅ |

## 6. 已清除的虚假内容（↔ OSS 0.1.0 相比新增）

| 项 | 处置 |
|---|---|
| 生产管理「待接入」占位 | → 真实 BOM/工单/工序/领料/完工 |
| 人力资源「待接入」占位 | → 真实员工/部门/职位/变更记录 + 权限门 |
| 报表「利润表/资产负债表/现金流量表未实现」 | → 真实计算（含口径说明） |
| 自动化「仅固定场景」 | → 真实规则编辑器 + 幂等执行 |
| 通知中心「审计只读流」 | → 真实持久化通知 + 已读/删除 |
| 命令面板「仅页面导航」 | → 真实跨模块搜索 |
| 登录页演示账号表 | → 保留并明确标注为**本地演示**默认口令（OSS 0.2.1 策略） |
| 默认管理员密码 `admin12345` | → 保留为本地演示默认口令；生产模式 `DEPLOYMENT_MODE=production` 守卫拒绝默认口令 |

**仍诚实保留的未实现**：多币种折算、增值税申报表、生产高级排产优化、工资/社保/银行账户（不在首版范围）、TLS/MFA/SSO（生产化项）、LLM 实时调用（未配置 Key 时降级为规则型）。

## 7. 一致性

同一实体单一来源（SQLite），所有页面经同一套 API 读取：
- 客户/供应商 `customers`/`suppliers` → parties/sales/finance/overview/search
- 库存 `stock_balances` → inventory/products/overview/sales confirm/生产领料·完工/search
- 订单 `sales_orders` → sales/overview/reports/生产（无）
- 审批 `approvals` → approvals/agent/automation
- 审计 `audit_events` → audit/notifications派生/overview


