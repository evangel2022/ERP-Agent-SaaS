# OSS 0.2.0 — 功能缺口报告 / FUNCTIONAL_GAP_REPORT

| 字段 | 值 |
|---|---|
| 审计编号 | `OSS020-VERIFICATION-001` |
| 方法 | 逐模块源码审查 + 独立实例实测（不触碰真实 DB） |

---

## 1. 六项业务模块判定总览

| 模块 | 后端 | 数据表 | UI | 实测 | 结论 |
|---|---|---|---|---|---|
| C1 生产管理 | ✅ `production.ts` | 6 表 | ✅ ProductionPage | ✅ 生命周期/并发/库存 | **PASS_WITH_RESERVATIONS**（取消不恢复已领料库存） |
| C2 人力资源 | ✅ `hr.ts` | 4 表 | ✅ HrPage | ✅ RBAC/搜索门 | **PASS** |
| C3 财务报表 | ✅ `reports.ts` | 无新表（聚合） | ✅ ReportsPage | ✅ 口径/数值核对 | **PASS_WITH_RESERVATIONS**（简化口径、无退款/贷项） |
| C4 自动化规则 | ✅ `automation.ts` | 2 表 | ✅ AutomationsPage | ✅ 白名单/幂等/禁止工具 | **PASS** |
| C5 通知中心 | ✅ `notifications.ts` | 1 表 | ✅ NotificationsPage | ✅ 持久化/隔离 | **PASS** |
| C6 全文搜索 | ✅ `search.ts` | 无新表（LIKE） | ✅ SearchResults + 命令面板 | ✅ 租户/权限/转义 | **PASS** |

---

## 2. C1 生产管理（production）

**表**：`boms`、`bom_items`、`work_orders`、`work_order_steps`、`work_order_materials`、`work_order_issues`（6）。

**实测**（隔离实例）：
- BOM → work order（`WO-2026-0001`，draft）→ release ✅
- 领料：issue 满额（required 10）→ ✅；重复领料 → **409** ✅
- 工序：依次 done（备料/加工/质检/完工入库）→ ✅；顺序校验存在（`production.ts` L560 拒绝跳步）
- 完工：complete → status `completed` ✅；重复完工 → **409** ✅
- 并发：两次 release 并行 → 1 成功 1 失败 ✅；两次 complete 并行 → 1 成功 1 409 ✅
- 库存：`PRD-1003` on_hand 260 → +3（并发测试）→ **263**（单次入账）✅；`MAT-0001` 1200 → 1187（扣减正确）✅
- 物料不足：release 时 shortage>0 → **409**（含 `details.shortages`）✅

**缺口/缺陷**：
- ❌ **P2 — 取消工单不恢复已领料库存**：`/api/production/orders/:id/cancel` 仅置 `cancelled`，
  不调用 `applyStockMovement` 归还已领料数量；也未检查是否有已领料。实测 `MAT-0002` 300 → 领料 2 → 298，
  cancel 后仍 298（应恢复 300）。**库存账实不符**。
- ℹ️ 取消也允许已 `in_progress` 的工单（部分领料/部分工序）——与"完工不可取消"一致，但需人工冲回领料。
- ℹ️ BOM 版本自动递增（v1→v2），未要求 BOM 校验（无循环/重复物料检查除自身外）。

---

## 3. C2 人力资源（hr）

**表**：`departments`、`positions`、`employees`、`employee_changes`（4）。

**实测**：
- admin 读/写 employees、summary → 200 ✅
- sales / warehouse 读 → **403**（`requireHrAccess`）✅
- 搜索"审计员甲"：admin 得到 employee ✅；sales/warehouse **0** ✅（权限门有效）
- 字段：无 salary / bank / payroll / wage / account（源码 grep 确认）✅
- 变更记录：`employee_changes` 表 + 审计 ✅

**缺口**：无工资/社保/银行字段（设计如此，任务书要求"不在首版默认范围"）→ **INFO**（如实标注）。

---

## 4. C3 财务报表（reports）

**实测数值与持久化核对**：
| 项 | 值 | 核对 |
|---|---:|---|
| revenue.value | 81,000 | ✅ `sales_orders` fulfilled 81,000（SO-2026-0001） |
| orderCount | 1 | ✅ |
| receivable | 81,000 | ✅ `invoices` open 81,000 未收 |
| cashFlow.inflow | 0 | ✅ `invoices.paid_cents = 0` |
| cashFlow.outflow | 50,600 | ✅ expenses 8,600 + 42,000 |
| distinctions.revenueOrdered | 133,000 | ✅ fulfilled 81,000 + draft 52,000 |
| distinctions.revenueConfirmed | 81,000 | ✅ |
| distinctions.receivable | 81,000 | ✅ 明确标注"非现金" |
| distinctions.cashReceived | 0 | ✅ |

- 利润表：营业收入 81,000 / 营业成本 56,250 / 毛利 24,750 / 期间费用 50,600 / 营业利润 −25,850 ✅
- 资产负债表：资产 609,702 = 权益 609,702，`balanced:true`；标注"简化口径，非法定资产负债表" ✅
- 现金流量表：简化口径 + `notIncluded:[投资,筹资,现金余额变动]` 标注 ✅
- 期间筛选：`from`/`to` 生效（11 月 vs 12 月结果不同）✅；非法期间 → 400 ✅

**缺口/限制（如实）**：
- ℹ️ 无退款/贷项（credit note）模型（迁移无 refund/credit 表）；`stock_movements.kind` 有 `return` 但发票无退款。
- ℹ️ `invoices.paid_cents` 无收款日期 → 期间现金按"发票到期日"切分（源码注释 L268 + note 说明）→ 简化口径。
- ℹ️ 收入按 `order_date` 落入期间（非发货/开票日）→ 权责发生简化；源码 note 明示。
- ℹ️ 成本按产品当前 `cost_cents` 估算，非移动加权/先进先出。
- **结论**：不是完整会计准则实现，但所有数字真实来自持久化记录，且"收入/订单金额/应收/现金"四口径明确区分，未混用。

---

## 5. C4 自动化规则编辑器（automation）

**表**：`automation_rules`、`automation_runs`（2）。

**实测**：
- 触发类型白名单 4 个（low_stock / overdue_invoice / pending_approval / order_created）✅
- 动作类型白名单 3 个（create_agent_run / create_notification / create_approval_request）✅
- `actionType=run_shell` → **400**；`tool=payment.execute` → **400**；`scenario=nope` → **400** ✅
- 创建规则 → enable → run → **executed:true**；再次 run → **duplicate:true**，`automation_runs` 仅 1 行 ✅
- 历史 `GET /api/automation/runs` ✅
- 无任意代码执行（仅枚举动作）✅

**缺口**：触发条件为轮询式（手动 `/run` 或外部触发），无后台调度器自动触发（INFO；文档称"幂等去重"未称自动调度）。
**备注**：无"后台任务"定时执行已实现 → 与 `automation_rules.last_run_at` 字段一致但需手动 run/脚本调用。

---

## 6. C5 通知中心（notifications）

**表**：`notifications`（1）。

**实测**：
- 创建通知 → 列表可见 → unreadCount 1 → 标记已读 → 删除 ✅
- 租户范围（user_id NULL 对同租户可见；跨租户 0）✅
- 个人通知可见性（user_id = 自己）✅
- 删除他人个人通知 → 非 admin 403 ✅（源码 L181-186）

**缺口**：无后台通知生成器（仅 API/自动化 create_notification 触发）→ INFO。

---

## 7. C6 全文搜索（search）

**实现**：无 FTS 表，使用 `LIKE ... ESCAPE '\'` 跨表（customers/suppliers/products/sales_orders/purchase_orders/invoices/employees/work_orders）（源码 `search.ts`）。
**实测**：
- `?q=Horizon` -> 1 结果（customer）✅
- 跨租户 `?q=Horizon`（contoso）-> 0 ✅
- `%` -> 0（转义）✅；空 q -> 400 ✅
- employee 结果：admin 可见，sales/warehouse 0（`hasPermission(role,'read:hr')`）✅
- 分页/排序：limit/page/type 优先级存在于源码 ✅
- 命令面板接入：`SearchResults` 在 `Shell.tsx` 中渲染 ✅

**缺口**：非真正"全文检索"（无 FTS5、无权重、无中文分词），仅子串匹配。UI_FUNCTION_MATRIX 称"全文搜索"→ 属**substring search**，应如实标注（P3/INFO）。

---

## 8. UI / API / 数据库对应关系

| 模块 | Page | API | 表 |
|---|---|---|---|
| 生产 | ProductionPage → productionApi | /api/production/* | 6 |
| HR | HrPage → hrApi | /api/hr/* | 4 |
| 报表 | ReportsPage → reportApi | /api/reports/financials* | 无新表 |
| 自动化 | AutomationsPage → automationApi | /api/automation/* | 2 |
| 通知 | NotificationsPage → notificationApi | /api/notifications/* | 1 |
| 搜索 | SearchResults → searchApi | /api/search | 无新表 |

---

## 9. 未实现功能（NOT_IMPLEMENTED / INFO）

- 多币种折算、增值税申报表（`/api/reports/overview` 的 `notImplemented` 如实列出）
- 生产高级排产优化（基础工单已实现）
- 工资/社保/银行账户（首版范围外）
- 退款/贷项、完整法定会计
- 自动化后台调度器（仅手动/API 触发）
- 通知后台生成器
- 真正 FTS（当前为 LIKE 子串）
- TLS/MFA/SSO/网关限流

---

## 10. 结论

六项模块均有**真实后端 + 数据库 + API + UI 接线**，核心业务可运行（生产/HR/报表/自动化/通知/搜索）。
存在 **1 项 P2 业务一致性缺口**（工单取消不恢复领料），以及若干如实标注的简化口径（会计、FTS、调度）。
