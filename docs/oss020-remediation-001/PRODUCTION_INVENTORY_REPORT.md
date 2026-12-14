# OSS 0.2.1 — 生产管理库存冲回报告 / PRODUCTION_INVENTORY_REPORT

| 字段 | 值 |
|---|---|
| 任务 | `OSS020-REMEDIATION-001`（DEF-03） |
| 日期 | 2026-12-14 |

---

## 1. 缺陷与修复

**修复前**：`POST /api/production/orders/:id/cancel` 只把工单状态改成 `cancelled`，不归还已领料库存。实测 `MAT-0002` 300 → 领料 2 → 298，取消后仍 298（应为 300）。

**修复后**（`server/src/routes/production.ts`）：

1. **原子状态认领**：短事务内 `UPDATE work_orders SET status='cancelled', cancelled_at=? WHERE tenant_id=? AND id=? AND status=?`（CAS）→ 并发取消只有一个成功，重复取消在触碰库存前就返回 409。
2. **按实际领料记录冲回**：读取 `work_order_issues`（每行 = 一次实际领料）→ 逐行 `applyStockMovement({delta: +qty, kind: "return", reference: "wo:<id>:cancel"})`。
   - 原 `issue` 流水保留不动（不删除/不修改）；新增 `return` 流水关联工单（`wo:<id>:cancel`）。
   - 不根据 `issued_qty` 重新推算，避免重复/漂移。
3. **失败补偿**：冲回过程中任一步失败 → 对已应用冲回逐条反向冲销（`kind:"adjustment"`, `reference:"wo:<id>:cancel-rollback"`）并恢复工单原状态（`cancelled_at=NULL`）。原错误重新抛出。
4. **物料镜像复位**：全部冲回成功后，把 `work_order_materials.issued_qty` 按冲回量扣减为 `MAX(0, issued_qty - qty)`。
5. **审计**：`PRODUCTION_ORDER_CANCELLED` 记录 `previousStatus`、`reversedIssues`、`reversedQty`。
6. **状态规则**：`completed` 工单仍 `409` 不可取消；`draft`/`released`/`in_progress` 可取消。

**事务说明**：`applyStockMovement` 自带 `BEGIN IMMEDIATE`，不能嵌套。因此改用"短事务 CAS → 事务外逐条冲回 → 失败补偿 + 状态回滚"的模式（与原 issue 路由的补偿模式一致）。

---

## 2. 测试结果（`modules.test.ts`，26 项，全部通过）

| 场景 | 结果 |
|---|---|
| 未领料（draft）工单取消 | 200，status=cancelled，reversed=[]，库存不变 |
| 已领料工单取消 | 库存恢复 +2；`reversedQty=2`；产生 `return` 流水（reference=`wo:<id>:cancel`） |
| 重复取消 | 409，库存**不再**恢复 |
| 部分领料 / 多物料取消 | 两个物料均恢复到领料前；`reversed.length=2`；`issued_qty` 归零 |
| 并发取消 | 恰好一个 200；库存只恢复一次 |
| 已完工工单取消 | 409，库存不变 |
| 原 21 项（BOM/工单/缺料 409/重复领料 409/工序/完工/并发完工） | 全部通过 |

## 3. 库存一致性

- 库存余额（`stock_balances.on_hand`）、流水（`stock_movements`）、工单状态（`work_orders`）、物料镜像（`work_order_materials.issued_qty`）、审计（`audit_events`）保持一致。
- 冲回流水与原始领料流水通过 `reference` 关联：原 `issue` 为 `wo:<id>`，冲回为 `wo:<id>:cancel`。
- 并发安全：CAS + `BEGIN IMMEDIATE` 保证只有一个取消成功。
- 失败回滚：补偿后恢复原状态。

## 4. 前置实测对照

| | 领料前 | 领料后 | 取消后（修复前） | 取消后（修复后） |
|---|---:|---:|---:|---:|
| MAT-0002 | 300 | 298 | **298** ❌ | **300** ✅ |
