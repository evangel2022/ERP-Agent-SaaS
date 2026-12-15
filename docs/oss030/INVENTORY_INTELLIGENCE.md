# OSS 0.3.0 — Inventory Intelligence：计算规则与业务闭环

| 字段 | 值 |
|---|---|
| 版本 | 0.3.0 |
| 任务 | `DSH-ERP-AGENT-SAAS-V030-MILESTONE-001` |
| 日期 | 2026-12-14 |

---

## 1. 业务闭环

```
真实库存数据（stock_balances / products / warehouses）
  → 库存风险分析（P0：缺货 / 低库存 / 积压 / 正常 / 未知）
  → 可解释补货建议（P1：可用量、净需求、建议补货量、依据与来源标注）
  → 采购草稿（P2：内部可编辑建议，持久化、支持编辑/取消/幂等）
  → 人工审批（P3：approvals 绑定 tool + args_digest）
  → 授权执行（P3：审批通过且参数未变才可执行）
  → 结果验证（P3：本地采购单草稿已创建、库存未改变）
  → 审计追踪（audit_events 哈希链）
```

**`InventoryIntelligencePage`（`#/inventory-intelligence`）** 把上述每一步接到真实 API；
Agent Runtime 也提供同一条链路（`inventory-intelligence` 场景 + 4 个工具）。

---

## 2. 数据来源（全部租户隔离）

| 数据 | 来源 | 标注 |
|---|---|---|
| 现有库存 `on_hand` | `stock_balances` | 已验证 |
| 已分配 `allocated` | `stock_balances` | 已验证 |
| 安全线 `reorder_point` | `stock_balances` | 已验证 |
| 在途采购 | `purchase_orders` + `purchase_order_lines`（status=`submitted` 未收货） | 已验证 |
| 近期需求 | `sales_order_lines`（confirmed/fulfilled/invoiced，近 30 天） | 已验证（≥30 天窗口才用；否则规则型） |
| 安全库存 / 最低采购量 / 包装倍数 / 供货周期 | `inventory_procurement_policies` | 用户配置（未配置时系统假设） |
| 供应商 | `suppliers` | 已验证 |
| 单价 | 仅用户输入；无可靠报价时 `unit_price_cents = NULL` + `待询价` | 不虚构 |

> 所有查询都以 `ctx.session.tenantId` 过滤；跨租户 id → 404。

---

## 3. 计算公式（`server/src/inventory/replenishment.ts`，纯函数）

```
可用库存 available      = on_hand − allocated + in_transit
（同时提供 on_hand_only = on_hand − allocated，用于风险判定）

规则型需求 forecast     = max(0, reorder_point − on_hand + allocated)   （默认，无足够历史）
历史型需求 forecast     = recent_demand_qty                              （需求窗口 ≥ 30 天才使用）

净需求 net_demand       = forecast + safety_stock − available

建议补货 suggested_qty  = 0                              if net_demand ≤ 0
                          max(min_order_qty, round_up(net_demand, pack_multiple))  otherwise
```

- `safety_stock`：有策略配置用配置值（`configured`）；否则回退为 `reorder_point`（`assumption`）。
- `min_order_qty`：有配置用配置（`configured`）；否则默认 1（`assumption`）。
- `pack_multiple`：有配置用配置（`configured`）；否则默认 1（`assumption`）。
- `lead_days`：策略覆盖（`configured`）否则默认 7 天（`assumption`）。
- 无足够历史需求时 **`demandBasis = "rule"`**，并在 `missing[]` 中标注；**不伪造预测**。
- **不做任何预算/单价估算**：`budgetEstimateYuan = null`。

### 风险等级判定

| 等级 | 条件 |
|---|---|
| `unknown` | `reorder_point ≤ 0` |
| `out_of_stock` | `on_hand_only ≤ 0` |
| `low` | `on_hand_only < reorder_point` |
| `excess` | `on_hand_only > 3 × reorder_point` |
| `ok` | 其他 |

### 输出可解释性

每个建议带 `basis: [{key,label,value,unit,provenance,note}]`，`provenance ∈ {verified, missing, assumption, configured}`，
UI 每条都显示来源标签，不把假设伪装成已验证数据。

---

## 4. 采购草稿（`inventory_purchase_drafts` + `inventory_purchase_draft_items`）

| 状态 | 说明 |
|---|---|
| `draft` | 草稿，可编辑、可提交审批、可取消 |
| `pending_approval` | 已绑定审批单（`approval_id` + `approval_digest`） |
| `approved` | 审批通过，可执行（不可再编辑） |
| `executed` | 已执行并创建本地采购单草稿（幂等，重复执行返回同一结果） |
| `rejected` | 已驳回（可编辑后重新走流程） |
| `cancelled` | 已取消 |

- **幂等**：`idempotencyKey` + `UNIQUE(tenant_id, idempotency_key)`；重复请求返回同一草稿（`duplicate:true`）。
- **草稿号**：`DRF-YYYY-NNNN`（按租户最大序号 +1，避免碰撞）。
- **定价**：单价可选；缺失时 `pricing_status='missing_price'`、`amount=0`、不进合计；
  **存在待询价明细时不能提交审批**（409 `PRICING_INCOMPLETE`）。
- **编辑**：仅 `draft/pending_approval/rejected` 可编辑；编辑会把状态重置为 `draft` 并**解除原审批绑定**。
- **校验**：供应商/仓库/产品必须属于本租户；数量正整数；单价非负；同一草稿不得重复产品行。

## 5. 审批与执行

- 审批内容绑定：`tool = purchasing.execute_purchase_draft` +
  `args = {draftId, supplierId, warehouseId, currency, totalCents, items[{productId, qty, unitPriceCents}]（按 productId 排序）}`。
- `args_digest = digestArgs(args)`；审批通过后若草稿被改（数量/供应商/明细）→ 状态重置、审批解绑 → 原审批不可执行。
- 执行 `POST /api/inventory/drafts/:id/execute`：
  1. 要求草稿 `approved` 且全部明细已定价；
  2. `consumeApproval(approvalId, tenantId, tool, currentArgs)` —— 校验 tool + digest + approved 状态，一次性消费；
  3. 事务内 CAS：`approved → executed`，同时创建**本地采购单草稿**（`purchase_orders.status='draft'`）；
  4. 记录 `result_json`（执行结果验证：采购单草稿已创建、库存未改变）；
  5. 审计：`PURCHASE_DRAFT_EXECUTED` + `PURCHASE_ORDER_CREATED`。
- 重复执行：`status='executed'` 时直接返回已有 `purchaseOrderId`（`duplicate:true`），不重复创建。
- 并发执行：`consumeApproval` 与草稿 CAS 保证只有一个成功。
- **边界声明**：执行只创建**本地采购单草稿**；**未向供应商发送任何订单**，不改变库存，也不产生付款/转账。

## 6. Agent 工具（白名单）

| 工具 | 风险 | 审批 | 说明 |
|---|---|---|---|
| `inventory.analyze_risk` | R0 | 否 | 库存风险分析（只读） |
| `inventory.compute_replenishment` | R0 | 否 | 补货建议（纯计算，不落库） |
| `purchasing.create_purchase_draft` | R2 | **是** | 创建持久化采购草稿 |
| `purchasing.execute_purchase_draft` | R2 | **是** | 执行已审批草稿（本地采购单草稿） |

场景 `inventory-intelligence`：`analyze_risk` → `compute_replenishment` → `create_purchase_draft`（审批门）。
Agent 生成的草稿未带单价 → 标记待询价，不会自动填入虚构价格。

**永久禁止不变**（先于白名单硬阻断）：payment / transfer / bank / privilege / escalate / admin /
sql / shell / python / exec / delete_audit / tamper。

## 7. 多租户与权限

- 所有查询/更新以 `ctx.session.tenantId` 过滤；跨租户 draft → 404，跨租户 supplier/product/warehouse → 404。
- 读：`read:all`；写草稿：`write:orders`；提交/驳回：`write:approvals` 或 `write:orders`；策略：`write:stock`。
- 服务端逐请求校验（router `route.perm` + handler `requirePermission`）。
- 审计链完整性沿用 v0.2.1。

## 8. 迁移与兼容（005）

- `005_inventory_intelligence.sql`：新增 3 张表（`inventory_procurement_policies`、`inventory_purchase_drafts`、`inventory_purchase_draft_items`），不改动既有表。
- 表数：38 → **41**；000–005 迁移幂等、事务化。
- 0.1.0/0.2.1 升级：保留既有账号/密码/租户/角色；旧表数据不动。

## 9. UI

`#/inventory-intelligence`（导航：AI 智能 → 库存智能分析）：
- 库存风险 KPI（缺货/低库存/积压/正常/未知）+ 过滤（风险级别、仓库、分类）
- 库存风险表 + 补货建议表（建议补货量、依据）
- 详情抽屉：计算依据表（值 + 来源标注）+ 缺失/假设说明
- 采购草稿：列表、详情、创建/编辑（供应商/仓库/明细/单价可选）、提交审批、审批状态、执行（已审批）、取消、执行结果验证
- 审计入口；真实 API，无静态假数据；加载/空/错误/403 状态诚实呈现

## 10. 已知限制

- 无统计/ML 需求预测；历史不足时规则型。
- 无供应商-产品报价表；价格由人工输入，缺失为"待询价"。
- 不向供应商发送外部订单；无采购单 EDI/邮件。
- 无多币种（CNY）；无部分收款/退款；无后台调度器。
- DeepSeek 真实在线调用 **NOT_TESTED**（无 Key；Mock 协议测试通过）。
