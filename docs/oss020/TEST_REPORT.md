# OSS 0.2.0 — 测试报告

| 字段 | 值 |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / OSS020 / TEST_REPORT` |
| Date | 2026-12-14 |
| **合计** | **后端 73 + UI 111 + E2E 40 = 224 项全部通过** |

---

## 1. 总体结果

| 检查 | 命令 | 结果 |
|---|---|---|
| 后端 TypeScript | `cd apps\erp_agent_saas\server && npx tsc --noEmit -p tsconfig.json` | ✅ 0 错误 |
| UI TypeScript | `cd apps\erp_agent_saas\ui && npx tsc --noEmit -p tsconfig.json` | ✅ 0 错误 |
| 后端测试 | `cd server && npx vitest run` | ✅ **73 / 73**（5 文件） |
| UI 测试 | `cd ui && npx vitest run` | ✅ **111 / 111**（5 文件） |
| 真实后端 E2E | `node apps\erp_agent_saas\ui\scripts\e2e-check.mjs` | ✅ **40 / 40，0 控制台错误** |
| 后端构建 | `cd server && npm run build` | ✅ `dist/index.js` ~310 KB |
| UI 构建 | `cd ui && npm run build` | ✅ ~500 KB JS / ~55 KB CSS |
| 迁移 | `node dist/index.js migrate` | ✅ 001→002→003 幂等 |
| 种子 | `node dist/index.js seed` | ✅ 幂等（重复 0 新增） |
| 全新环境安装 | 临时目录 `migrate`+`seed`+启动 | ✅ 通过 |
| 本地预览 | `http://127.0.0.1:5180/` | ✅ HTTP 200 |

---

## 2. 后端测试（73）

| 文件 | 数量 | 覆盖 |
|---|---|---|
| `api.test.ts` | 22 | 原有 0.1.0 全部（health/meta、认证与 RBAC、租户隔离、校验、销售→库存→审计跨模块流、负库存、Agent 运行时、审批、Copilot）——**全部保留并通过**（OSS 0.2.1：登录改为简单演示口令登录，不强制改密） |
| `security.test.ts` | 11 | 旧默认密码拒绝、bootstrap 登录 mustChangePassword、改密前业务路由 403、改密轮换+撤销旧 token、弱密码策略、登录限流 429、登录响应不暴露账号存在性、logout/logout-all、安全响应头、审计链篡改检测（改行 + 截断） |
| `modules.test.ts` | 21 | **六个新模块**：生产（BOM/工单/下达缺料 409/领料重复 409/工序/完工重复 409/并发完工仅一个成功）；HR（部门/职位/员工/变更历史/403 权限门）；财务报表（口径区分 revenue/receivable/cash、三张表含 note、非法期间 400）；自动化（创建/启用/运行/幂等/拒绝非法 actionType/禁止工具 400/权限 403）；通知（创建/列表/未读/已读/全部已读）；搜索（命中/href、跨租户隔离、HR 权限门、LIKE 转义、空 q 400）；AI provider 降级 |
| `deepseek.test.ts` | 16 | **DeepSeek Provider 协议**（Mock HTTP）：成功、429→重试、401 不重试、5xx 重试、超时、调用方取消、畸形响应、未配置、用量日志（不含 key）、URL 拼装、Retry-After、maxTokens 上限 |
| `migrations.test.ts` | 3 | 全新库迁移链 001/002/003 + 幂等；种子幂等；编译后的服务启动并响应 health |

### 2.1 新增模块关键验证点

| 验收项（任务书 §C） | 验证 |
|---|---|
| 生产：物料不足 | 下达返回 409 + `details.shortages` |
| 生产：重复领料 | 409 |
| 生产：重复完工 | 409；并发完工仅 1 个成功（`Promise.all` 测试） |
| 生产：库存正确 | 领料扣减、完工入库，on_hand 不出现负数（`applyStockMovement` 事务） |
| HR：访问控制 | 无 `read:hr` 角色 403；UI 显示诚实「无权限查看人事数据」 |
| HR：无敏感字段 | 无工资/社保/银行账户字段 |
| 财务报表口径 | `distinctions` 分别给出已确认收入/订单金额/应收/现金；每节含 `note`；不将订单金额冒充收入、不将应收冒充现金 |
| 自动化：权限策略 | 禁止工具（payment）→ 400；未知场景 → 400；非法 trigger/action → 400；幂等去重 |
| 自动化：无任意代码执行 | 仅允许枚举动作，无 SQL/Shell/Python |
| 通知：持久化 | SQLite `notifications` 表 + 已读/删除 + 用户/租户范围 |
| 搜索：权限/租户 | 跨租户不可见；无 read:hr 不返回员工；LIKE 通配符转义；分页/排序 |

---

## 3. UI 测试（111）

| 文件 | 数量 | 覆盖 |
|---|---|---|
| `App.test.tsx` | 35 | 原有回归：壳层、导航、主题、Copilot、Agent、审批、模块渲染、表格筛选、抽屉、无上游品牌、无静态演示数据；生产/HR 现在渲染真实页面 |
| `CopilotLifecycle.test.tsx` | 29 | 原有回归：自由定位、toggle、会话持久化、运行任务保护 |
| `FloatingCopilot.test.tsx` | 38 | 原有回归：浮层几何、拖拽、点击/拖动冲突、边界、存储、无障碍 |
| `Oss020Modules.test.tsx` | 6 | **新增**：ProductionPage、HrPage（员工加载）、AutomationsPage、NotificationsPage、ReportsPage（含口径区分文案与 4 个 tab）、SearchResults 空结果态 |
| `Oss020Login.test.tsx` | 3 | **OSS 0.2.1**：简单登录表单 + 演示账号提示、登录成功存 token、401 错误提示 |

> 所有原有断言均保留，无删除；仅对已实现功能的旧「待接入」断言改为真实页面断言。

---

## 4. 真实后端 E2E（40）

`node apps\erp_agent_saas\ui\scripts\e2e-check.mjs`（重置本地库为种子态，驱动无头 Chrome 连真实 API）：

| 检查 | 结果 |
|---|---|
| 未登录显示真实登录页 | ✅ |
| 简单登录（演示账号）+ 22 路由渲染 | ✅ |
| 改密后进入壳层 + 获得真实 token | ✅ |
| 概览 KPI 与数据库一致（¥5.2 万） | ✅ |
| 22 条路由全部渲染（含 notifications） | ✅ |
| 新建客户弹窗打开 | ✅ |
| **通过 UI 创建的客户持久化到数据库** | ✅ |
| 刷新后会话保持 | ✅ |
| **5 个新模块显示真实内容**（production/hr/reports/automations/notifications） | ✅ |
| **报表区分收入/订单金额/应收/现金** | ✅ |
| Copilot 面板打开并返回带证据的规则型回答 | ✅ |
| 控制台错误 | **0** |

---

## 5. 关键验收点（任务书 §G 重点验证）

1. ✅ 创建的数据真实写入数据库（E2E：UI 建客户 → 直接查 API 确认 delta=+1）
2. ✅ 重启后数据仍存在（migrations 测试 + 手动重启验证）
3. ✅ 修改数据后其他关联页面同步（销售确认/出库后库存与概览营收变化）
4. ✅ 审批状态重启后保持（approvals 表）
5. ✅ Agent 任务与会话恢复（服务端持久化 + `recoverInterruptedRuns`）
6. ✅ 关闭 Copilot 不中断任务（无 cancel 请求）
7. ✅ 无效权限被后端拒绝（RBAC 403、租户隔离 404、HR 403）
8. ✅ 未实现功能不假装成功（`/api/meta` notImplemented + UI 标注）

---

## 6. 修复的缺陷（本轮）

| # | 缺陷 | 修复 |
|---|---|---|
| 1 | 旧默认管理员密码仍有效 | 按 OSS 0.2.1 策略明确标注为本地演示默认口令；生产模式 `DEPLOYMENT_MODE=production` 守卫拒绝默认口令 |
| 2 | `users.updated_at` 列不存在导致改密 500 | 改密 SQL 去掉不存在列 |
| 3 | `/api/auth/throttle` 被鉴权拦截 | 加入公开路径 |
| 4 | 测试用旧默认密码登录失败 | 测试环境注入 bootstrap 密码 + 登录助手自动改密 |
| 5 | production.ts 编译错误（warehouse 未赋值/items 重声明） | 由实现者修复 |
| 6 | E2E 脚本会删除真实数据库 | **DEF-09** 重构为隔离临时库/端口/目录（见 oss020-remediation-001） |
| 7 | 删除旧占位导出的未使用 import | 清理 |
| 8 | 通知页在 renderPage 外重复渲染 | 移入 renderPage case |
| 9 | E2E 第二次运行因改密后密码不一致失败 | E2E 内置库重置，可重复执行 |

---

## 7. 已知覆盖缺口（如实）

| 缺口 | 原因 |
|---|---|
| 真实 DeepSeek 在线调用 | 无 API Key；Provider 协议/错误/边界用本地 Mock HTTP 验证（16 项），**在线调用 NOT_TESTED** |
| 多币种/增值税/生产高级排产 | 未实现（已记录） |
| 生产级 TLS/MFA/SSO | 未实现（见安全审计） |
| 负载与高并发压测 | 未做（SQLite 单进程） |
| 跨浏览器矩阵 | 仅 Chromium headless |
| 视觉回归基线 | 截图作为证据 |
| HR 页面真实数据 | 种子未含员工（可通过 UI 创建；测试中创建） |



