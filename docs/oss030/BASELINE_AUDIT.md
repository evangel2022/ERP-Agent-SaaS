# OSS 0.3.0 — 只读基线审计 / BASELINE AUDIT

| 字段 | 值 |
|---|---|
| 任务 | `DSH-ERP-AGENT-SAAS-V030-MILESTONE-001` |
| 日期 | 2026-12-14 22:48 CST |
| 基线 | v0.2.1 (`0ccbe601f9c27c94341b3859fb4c4616467b1951`, tag `v0.2.1`) |
| 类型 | 只读审计（实施前） |

---

## 1. 工作区与版本基线

| 项 | 值 |
|---|---|
| HEAD | `0ccbe601f9c27c94341b3859fb4c4616467b1951` |
| 分支 | `master` |
| 标签 | `v0.2.1` |
| 远程 | `https://github.com/evangel2022/ERP-Agent-SaaS.git`（private） |
| 已跟踪文件改动 | 无（clean） |
| 未跟踪（遗留、保留不删） | `.m1*`, `.research`, `deploy/`, `docs/{m0,m1,m1-r,u3,wp0,wp1}`, `docs/oss020.zip`, 旧 Frappe 骨架, `docs/oss020-release-001/` |
| 版本 | server/ui package.json = 0.2.1；`/api/health` & `/api/meta` = 0.2.1 |
| 服务 | API 8787 (PID 19504)、UI preview 5180 (PID 10456) |
| 数据表 | 38（迁移 001–004） |
| 页面 | 22（+4 导航分组） |

---

## 2. 现有可复用能力

| 能力 | 位置 | 可复用点 |
|---|---|---|
| 库存余额/流水 | `routes/stock.ts` | `/api/inventory`（items+summary+alerts）、`/api/inventory/movements`、`applyStockMovement`（事务+负库存保护） |
| 采购单 | `routes/purchasing.ts` | `purchase_orders` / `purchase_order_lines`；`POST /api/purchasing/orders`（draft 采购单）、`POST .../receive` |
| 供应商 | `routes/parties.ts` | `suppliers`（code/name/category/contact/on_time_rate/quality_rate/lead_days/status） |
| 审批 | `routes/approvals.ts` | `createApproval`（tool/args_digest/risk/ttl）、`decideApproval`、`consumeApproval`（tool+digest 一次性校验）、`approval_history` |
| Agent Runtime | `agent/runtime.ts` | `SCENARIOS`、`createRun`（幂等）、`advanceRun` 状态机、approval gate、`tick`、`recoverInterruptedRuns` |
| 工具注册表 | `agent/tools.ts` | 12 工具、`evaluatePolicy`（R0/R1/R2+禁止列表优先）、`validateToolArgs`（JSON schema）、`executeTool`、`requestToolApproval` |
| 审计链 | `lib/audit.ts` | `appendAudit`、`verifyAuditChain`（锚点/HMAC） |
| RBAC | `lib/auth.ts` | `PERMISSIONS`、`requirePermission`；router 级 `route.perm`（`http.ts`） |
| 租户隔离 | 全部路由 | 以 `ctx.session.tenantId` 过滤，跨租户 404 |

**现状缺口（v0.3.0 要补）**：
- `inventory.create_replenishment_draft` 只返回摘要，**不持久化**、不生成采购草稿。
- 无补货计算引擎、无库存风险分析 API、无采购草稿实体、无审批→草稿执行的状态机与结果验证。
- `resolveStepArgs` 对 replenishment 仅按最小 on_hand 简单计算 `reorder_point - on_hand`。
- 前端无 Inventory Intelligence 工作区。

---

## 3. 现有数据模型（相关表）

- `suppliers`(id, tenant_id, code, name, category, contact, on_time_rate, quality_rate, lead_days, status, created_at)
- `products`(id, tenant_id, sku, name, category, unit, price_cents, cost_cents, status, created_at)
- `warehouses`(id, tenant_id, code, name)
- `stock_balances`(product_id*, warehouse_id*, tenant_id, on_hand, allocated, reorder_point, updated_at)
- `stock_movements`(id, tenant_id, product_id, warehouse_id, delta, kind[receipt|issue|adjustment|return], reference, created_at)
- `purchase_orders`(id, tenant_id, number, supplier_id, status, currency, total_cents, owner, order_date, arrival_date, note, created_at, updated_at)
- `purchase_order_lines`(id, order_id, product_id, qty, unit_price_cents, amount_cents)
- `approvals`(id, tenant_id, title, tool, object_type, object_ref, args_json, args_digest, risk, reason, status, requested_by, requested_at, expires_at, decided_by, decided_at, policy_revision, run_id, step_id)
- `agent_runs/agent_steps/tool_calls`

**可推断的现有业务定义**：
- `reorder_point` = 每 (product, warehouse) 行的安全库存下限（既有 `belowReorder = on_hand < reorder_point`）。
- `allocated` = 已分配（销售确认占用）。
- `on_hand - allocated` = 现有"available"。
- 在途：**无独立在途表**；`purchase_orders` 状态 `submitted` 表示已下单未收货 → 可作为在途数量来源（按 supplier 的采购行 qty）。
- 供货周期：`suppliers.lead_days`（存在但无供应商-产品映射；按采购单/物料分类匹配时需明确假设）。
- 最小采购量与包装倍数：**现有模型无字段** → 需要新增（迁移）或作为配置参数（用户配置）。
- 币种：`purchase_orders.currency` 默认 CNY；无多币种。
- 无退款/贷项模型；无后台调度器。

---

## 4. 主要设计决策（进入实施前确定）

1. **补货计算引擎**：纯函数模块 `server/src/inventory/replenishment.ts`，可单测；所有输入显式标注来源（verified / missing / assumption / configured），输出 `basis` 供 UI 展示。预测需求在无足够历史时**降级为规则型**（明确标注），不假装有预测。
2. **采购草稿**：新表 `purchase_drafts`(+items) 或复用 `purchase_orders` status='draft'？→ 选择 **新表 `inventory_purchase_drafts`**：因为需要独立状态机（draft→pending_approval→approved→executed/cancelled/rejected）、`idempotency_key`、审批绑定、执行结果，且不能把"草稿"误当"已向供应商下单"。执行成功后才在 `purchase_orders` 创建 draft 采购单（本地），并记录 `purchase_order_id`。
3. **审批**：复用 `approvals` 表 + `args_digest`，绑定 tool=`purchasing.execute_purchase_draft`、args={draftId, tenantId, supplierId, items[{productId,qty,unitPriceCents}], totalCents, currency}。参数变化→digest 不匹配→审批失效。
4. **Agent 工具**：新增 R0 `inventory.analyze_risk`、`inventory.compute_replenishment`、`purchasing.suggest_draft`（R0 只读/草稿建议不落库？）—— 实际落库草稿需要 R2 审批。设计：
   - `inventory.analyze_risk` (R0) 读取真实库存并返回风险列表
   - `inventory.compute_replenishment` (R0) 计算补货建议（不落库）
   - `purchasing.create_purchase_draft` (R2, 需审批) 创建持久化采购草稿
   - `purchasing.execute_purchase_draft` (R2, 需审批) 将已批准草稿执行成采购单
   - `purchasing.cancel_purchase_draft` (R2, 需审批)
5. **UI**：新增 `InventoryIntelligencePage`（导航 `inventory-intelligence`，归 AI 智能组），含风险概览、补货建议计算依据、采购草稿编辑器、审批/执行、审计入口。复用现有组件风格与 API client。
6. **多租户/权限**：所有新 API 用 `ctx.session.tenantId`；写操作用 `requirePermission`；draft/execute 走审批 digest；IDOR 防护（跨租户 404）。
7. **DeepSeek 真实调用**：无 Key → 保持 Mock 协议测试 + NOT_TESTED；不改 Provider 接口。

---

## 5. 迁移规划（005）

- `inventory_purchase_drafts`：id, tenant_id, supplier_id, warehouse_id, status(draft|pending_approval|approved|executed|cancelled|rejected), currency, total_cents, note, idempotency_key, approval_id, purchase_order_id, result_json, error, created_by, created_at, updated_at, executed_at
  - UNIQUE(tenant_id, idempotency_key)
- `inventory_purchase_draft_items`：id, draft_id, product_id, qty, unit_price_cents (NULL=待询价), amount_cents, note
- 可选：`product_procurement`（min_order_qty, pack_multiple, safety_stock / lead_days override）→ 如需要"用户配置参数"。设计为 `inventory_procurement_policies`(tenant_id, product_id, warehouse_id, safety_stock, min_order_qty, pack_multiple, updated_at)，可选配置；缺失时用假设值并在输出标注。
- 索引：tenant_id 等。

**兼容 v0.2.1 既有数据**：仅新增表/索引，不改旧表结构（除必要列可选）；迁移幂等；回滚不需要（向前兼容）。

---

## 6. 范围与阻断

- 真实 DeepSeek 在线调用：无 Key → NOT_TESTED（不阻断）。
- 前端无新框架，复用 React/Vite。
- 不执行 Git 任何写操作；不做远程/Release；不碰真实业务库（隔离测试库 + 临时目录）。
- 遗留未跟踪文件保持不动。

---

## 7. 实施顺序

A. 只读审计（本文件） → B. 迁移 005 + 计算引擎 + 单测 → C. 后端 API + 草稿/审批/执行 → D. Agent 工具/场景 → E. UI → F. 测试矩阵（单测/集成/安全/E2E A–F）→ G. 文档 + 版本 0.3.0 → H. RC 包 + 报告。
