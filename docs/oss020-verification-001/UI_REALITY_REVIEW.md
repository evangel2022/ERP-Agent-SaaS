# OSS 0.2.0 — UI 真实性审查 / UI_REALITY_REVIEW

| 字段 | 值 |
|---|---|
| 审计编号 | `OSS020-VERIFICATION-001` |
| 方法 | 源码审查（API 调用、mock/静态数据、按钮 handler、错误处理）+ 独立实例 HTTP 实测 |
| 日期 | 2026-12-14 |

---

## 1. 页面清单（实际 22 个页面 + 4 分组）

`nav.ts` 中 22 个页面项：overview、my-work、tasks、ai-center、copilot、agent、automations、insights、finance、sales、purchasing、inventory、parties、products、hr、production、approvals、reports、audit、notifications、users、settings。
`App.tsx` 有 22 个 `case`（含 `notifications`）。**UI_FUNCTION_MATRIX 声称"27 页面"不准确 → 实际 22**（见 §6）。

---

## 2. 逐页真实性矩阵

| 页面/功能 | UI 存在 | API 调用 | 持久化 | 权限 | 测试 | 结论 |
|---|---|---|---|---|---|---|
| 企业经营总览 | ✅ Workbench | `overviewApi.get()` | 只读 SQL 聚合 | read:all | App 35 内 | PASS |
| 我的工作 | ✅ | `overviewApi.get()` + `agentApi.cancel` | SQLite | run:agent | App | PASS |
| 待处理事项 | ✅ | `overviewApi.get()` | 只读 | read:all | App | PASS |
| AI 智能中心 | ✅ AIPages | `overviewApi`/`insightsApi`/`agentApi`/`authApi` | 只读 | read:all | Oss020Modules/App | PASS（标注规则型） |
| Enterprise Copilot | ✅ | `copilotApi.ask()` | 只读（无会话表） | read:all | App/CopilotLifecycle | PASS（会话仅前端内存） |
| Agent 工作空间 | ✅ | `agentApi.runs/run/create/cancel/retry/scenarios` | SQLite + tick | run:agent | App + 实测 | PASS |
| 自动化工作流 | ✅ AutomationsPage | `automationApi.*` | SQLite | write:automation | Oss020Modules + 实测 | PASS |
| AI 分析与洞察 | ✅ AIPages | `insightsApi.list()` | 只读计算 | read:all | App | PASS |
| 财务管理 | ✅ ERPPages | `financeApi.*` | SQLite | write:invoices | App | PASS |
| 销售管理 | ✅ | `salesApi.*` | SQLite | write:orders/stock | App | PASS |
| 采购管理 | ✅ | `purchasingApi.*` | SQLite | write:orders/stock | App | PASS |
| 库存管理 | ✅ | `inventoryApi.*` | SQLite | write:stock | App | PASS |
| 客户与供应商 | ✅ | `partyApi.*` | SQLite | write:parties | App | PASS |
| 产品与服务 | ✅ | `productApi.*` | SQLite | write:products | App | PASS |
| **生产管理** | ✅ ProductionPage | `productionApi.*` + `productApi` | SQLite | write:production | Oss020Modules + 实测 | PASS_WITH_RESERVATIONS（取消不恢复领料） |
| **人力资源** | ✅ HrPage | `hrApi.*` | SQLite | read:hr/write:hr | Oss020Modules + 实测 | PASS（403 诚实态） |
| 审批中心 | ✅ Governance | `approvalApi.*` | SQLite + audit | write:approvals | App | PASS |
| **报表中心** | ✅ ReportsPage | `reportApi.*` | 只读 SQL 聚合 | read:all | Oss020Modules + 实测 | PASS_WITH_RESERVATIONS（简化口径） |
| 审计日志 | ✅ | `auditApi.list()` | 只读 append-only | read:audit | App | PASS |
| 用户与角色 | ✅ | `usersApi.list()` | 只读 | read:all | App | PASS |
| **通知中心** | ✅ NotificationsPage | `notificationApi.*` | SQLite | write:notifications | Oss020Modules + 实测 | PASS |
| 企业设置 | ✅ | `authApi.me()` + `authApi.meta()` | 只读 / 主题本地 | read:all | App | PASS |
| 全局搜索 | ✅ SearchResults（命令面板） | `searchApi.search()` | 只读 | read:all + read:hr 门 | Oss020Modules | PASS |
| 登录 / 强制改密 | ✅ LoginPage | `authApi.login` + `/api/auth/change-password` | sessions | 公开 | Oss020Login | PASS |

---

## 3. 静态数据 / Mock 检查

| 检查 | 结果 |
|---|---|
| `ui/src/lib/mock.ts` 存在？ | ❌ **已删除** |
| `grep mock|演示数据|演示模式|DemoBadge|fake|hardcoded` | **0 命中** |
| 页面内硬编码 KPI/图表数组 | 未发现（KPI 来自 API） |
| `setTimeout` 假任务进度 | ❌ 无（仅 4.2s 清 banner；轮询用 setInterval 调用真实 API） |
| 本地状态"假成功" | 未发现（写操作均调 API，catch 处理错误） |
| `api.ts` 是否存在且被页面使用 | ✅ 11 page 文件全部引用 |

---

## 4. 无效按钮 / 假成功检查

- 未发现"禁用占位按钮"（0.1.0 的 `新建自动化`/`查看完整单据` 已替换为真实实现）。
- 页面写操作在有 API 错误时通过 `catch` + notify 处理（各 page 有 catch 计数 2-11）。
- `ReportsPage` 显示 `notImplemented` 项（如多币种/增值税）如实标注。

---

## 5. 权限与空状态

- HR 页面：403 → 显示"无权限查看人事数据"诚实态（源码 + 实测）。
- 各页有 loading / empty / error 状态（源码确认：`State`/`StateBlock`/`AsyncState` 等）。
- 通知/报表/自动化有 empty 状态。
- `read:hr` 门在 API 与搜索两端生效（实测）。

---

## 6. 页面数量矛盾

| 来源 | 数量 |
|---|---|
| `nav.ts` 页面项 | **22** |
| `App.tsx` case | **22** |
| `UI_FUNCTION_MATRIX.md` L9 | **27**（"26 原有 + 通知中心"） |

**结论（CONFIRMED 文档缺陷）**：矩阵称 27 页，实际 22 页。可能的来源：0.1.0 也把 nav 的 4 个分组 id + 21 页面 = 25 记为"26"；0.2.0 加入 notifications（22 页 + 4 分组 = 26 id），再错写为 27。**页面数为 22**，矩阵标题 "26+" 与"27"均不准确。（P3 文档）

---

## 7. 截图

`docs/oss020/screenshots/` 共 15 张（oss01-login … oss16-notifications）。审计仅将截图作为**视觉参考**，不作为功能实现证据；功能真实性以 API 与源码为准。

---

## 8. 结论

- UI **已全面接入真实 API**，无 mock/静态演示数据残留；无假成功路径。
- 页面实现与 `UI_FUNCTION_MATRIX` 的**逐页描述一致**，但**页面总数（27）与实现（22）不一致**。
- 生产页的取消流程存在后端一致性缺口（不恢复领料），UI 未提示。
- `ReportsPage` 标注了简化口径与未实现项，属诚实实现。
