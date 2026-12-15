# OSS 0.3.2 — 采购工作流与供应商报价 / PROCUREMENT_WORKFLOW

| 字段 | 值 |
|---|---|
| 日期 | 2026-12-14 |
| 版本 | 0.3.2 |

---

## 1. 状态模型（严格区分）

| 状态 | 表 | 说明 |
|---|---|---|
| 采购草稿 | `inventory_purchase_drafts` (+items) | 状态 `draft / pending_approval / approved / executed / rejected / cancelled` |
| 审批 | `approvals` | 绑定工具名 + 参数摘要 (`args_digest`)；已批准/已拒绝/过期 |
| 本地采购单 | `purchase_orders`（status=`draft`） | 执行草稿后创建；**未向供应商发送**，不改变库存 |
| 供应商订单（外部） | — | **未实现/不声称具备** |
| 供应商报价 | `supplier_quotes`（迁移 006） | 人工/导入的报价数据；非外部系统连接 |

> 模型生成的文字不能证明任何业务操作已完成；以后端状态为准。

---

## 2. 采购草稿（P2 覆盖）

- 创建、编辑、取消、持久化、恢复。
- 多物料明细（每行 `amount = qty × unitPrice`，分单位 `amountCents` 一致）。
- 供应商/产品必须属于当前租户（否则 404）。
- 数量 > 0、单价 ≥ 0、重复行拒绝。
- **缺价**：`pricingComplete=false`，不能提交审批（409）。
- 重复创建保护：`idempotencyKey` 相同不产生第二份草稿。

## 3. 审批（P2 覆盖）

- 审批绑定**具体采购参数**（`buildDraftApprovalArgs`：supplier/warehouse/currency/total/items(qty,unitPrice)）。
- 任一参数变化 → 摘要不一致 → 审批失效：
  - 待审批时编辑（如改价）→ 草稿 `approvalId=null`，旧审批不可执行；
  - 已审批草稿禁止编辑（409），审批保持有效。
- 重复审批 → 409；并发审批 → 恰好 1 个成功。
- 已拒绝审批不可执行；已过期审批不可决策/不可执行。
- 跨租户审批/执行 → 404。

## 4. 执行（P2 覆盖）

- 幂等：相同 `approvalId` 重复执行只产生 1 个采购单。
- CAS/状态机：`approved → executed`；重复/并发只成功一次。
- 失败补偿：状态不一致时拒绝执行（409）。
- 结果验证：`purchaseOrderStatus=draft`、`stockChanged=false`、note 明确「未向供应商发送」。
- 审计追踪：`inventory_purchase_draft_executed` 等事件写入审计链（hash chain）。

## 5. 供应商报价数据基础（P3）

- 表 `supplier_quotes`：`supplier_id / product_id / unit_price_cents / currency / valid_from / valid_until / source / note / requested_by / created_at / updated_at`；`UNIQUE(tenant_id, supplier_id, product_id, valid_from)`。
- API：
  - `GET /api/inventory/quotes?productId=&supplierId=&onlyValid=1`（read:all）
  - `GET /api/inventory/quotes/coverage`（read:all）→ 每个产品 `pricingStatus: quoted | missing_price`，`bestQuote`（有效报价中最低价）
  - `POST /api/inventory/quotes`（write:orders）
- **有效性**：`valid_from <= today <= valid_until`（含边界；无窗口=有效）。
- **缺失状态**：无有效报价 → `missing_price`（待询价）；**不虚构报价**。
- **不连接外部供应商系统、不自动询价、不付款**；`source` 仅描述来源（manual/import/...）。
- 与现有接口兼容：既有库存/补货/草稿接口签名未变；报价为可选数据源。

## 6. 限制

- 无供应商外部订单发送、无自动询价、无付款、无多币种换算、无 ML 预测、无后台调度。
- 报价目前仅人工录入（`POST`），无导入器/审批流。
