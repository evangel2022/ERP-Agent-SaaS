# OSS 0.3.0 — API 参考（增量）

| 字段 | 值 |
|---|---|
| 版本 | 0.3.0 |
| 基线 | v0.2.1 API（`docs/oss020/`、`docs/oss010/API.md` 仍适用） |

所有认证、RBAC、租户隔离、错误模型与 v0.2.1 一致（Bearer token、`route.perm` + handler 校验、`{error:{code,message,details}}`、跨租户 404）。

---

## 1. 库存智能（P0 / P1）

### `GET /api/inventory/intelligence/risk`
- 权限：`read:all`
- 查询参数（可选）：`warehouseId`、`category`、`risk`（`all|risk|out_of_stock|low|excess|ok|unknown`）、`includeOk=0|1`
- 返回：
  ```json
  {
    "generatedAt": "…",
    "dataSources": ["stock_balances …", "..."],
    "assumptions": ["…"],
    "filters": { "warehouseId": null, "category": null, "risk": null },
    "summary": { "out_of_stock": 0, "low": 1, "excess": 0, "ok": 0, "unknown": 0, "total": 1 },
    "riskLevels": [{ "key": "low", "label": "低库存", "count": 1 }],
    "warehouses": [{ "id": "…", "code": "WH-01", "name": "…" }],
    "items": [ {
      "productId": "…", "warehouseId": "…", "sku": "…", "name": "…", "category": "…", "unit": "…",
      "onHand": 5, "allocated": 0, "available": 5, "onHandOnly": 5, "reorderPoint": 10,
      "inTransit": 0, "safetyStock": 10, "netDemand": 5, "suggestedQty": 5,
      "minOrderQty": 1, "packMultiple": 1, "leadDays": 7,
      "recentDemandQty": null, "demandWindowDays": null, "demandBasis": "rule", "risk": "low",
      "reasons": { "safetyStock": "assumption", "minOrderQty": "assumption", "packMultiple": "assumption", "inTransit": "verified", "decision": "rule-based" },
      "basis": [{ "key": "available", "label": "可用库存", "value": 5, "provenance": "verified", "note": "…" }],
      "budgetEstimateYuan": null, "budgetEstimateProvenance": "missing", "missing": ["…"]
    } ]
  }
  ```

### `GET /api/inventory/intelligence/replenishment`
- 权限：`read:all`
- 查询参数：`warehouseId`、`category`（可选）
- 返回 `{ generatedAt, count, items: [suggestion…] }`（仅 `suggestedQty > 0` 的项，按建议量降序）

### `GET /api/inventory/intelligence/policies`
- 权限：`read:all` → `{ policies: [{ productId, sku, productName, warehouseId, warehouseCode, safetyStock, minOrderQty, packMultiple, preferredSupplierId, leadDaysOverride, updatedBy, updatedAt }] }`

### `POST /api/inventory/intelligence/policies`
- 权限：`write:stock`
- body：`{ productId, warehouseId, safetyStock, minOrderQty, packMultiple, leadDaysOverride?, preferredSupplierId? }`（upsert）
- 校验：产品/仓库/供应商属于本租户（否则 404）；返回 `{ ok: true }`；审计 `PROCUREMENT_POLICY_UPDATED`

---

## 2. 采购草稿（P2）

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/inventory/drafts?status=` | read:all | 列表 + 各状态计数 |
| GET | `/api/inventory/drafts/:id` | read:all | 详情（含 items、approvalId、purchaseOrderId、result） |
| POST | `/api/inventory/drafts` | write:orders | 创建；body `{supplierId, warehouseId, items:[{productId, qty, unitPrice? , unitPriceCents? , note?}], note?, idempotencyKey?}` → `{draft, created, duplicate}` |
| PATCH | `/api/inventory/drafts/:id` | write:orders | 编辑（仅 draft / pending_approval / rejected；会解除原审批绑定） |
| POST | `/api/inventory/drafts/:id/request-approval` | write:orders | 创建绑定审批 → `{draft, approvalId}`；定价不全 → 409 `PRICING_INCOMPLETE` |
| POST | `/api/inventory/drafts/:id/reject` | write:approvals | 驳回 → `{draft}` |
| POST | `/api/inventory/drafts/:id/cancel` | write:orders | 取消 → `{draft}` |
| POST | `/api/inventory/drafts/:id/execute` | write:orders | body `{approvalId}` → `{draft, purchaseOrderId, duplicate}` |

### 状态

`draft → pending_approval → approved → executed`；`rejected` / `cancelled` 为分支。
`draft` 不改变库存，也不创建采购单；`execute` 仅创建 `purchase_orders`（status=`draft`），**不向供应商发送**。

### 主要错误

| 场景 | HTTP | code |
|---|---|---|
| 缺明细 / 数量非法 / 重复产品 | 400 | BAD_REQUEST（或 422） |
| 供应商/仓库/产品不存在或跨租户 | 404 | NOT_FOUND |
| 定价不全提交审批/执行 | 409 | CONFLICT（`PRICING_INCOMPLETE`） |
| 状态不允许（已执行不可编辑/取消；未审批不可执行） | 409 | CONFLICT |
| 审批 digest 不匹配 / 已消费 / 非 approved | 409 | CONFLICT |
| 无权限 | 403 | FORBIDDEN |
| 未登录 | 401 | UNAUTHORIZED |

---

## 3. Agent 工具与场景（指令层）

| 工具 | 风险 | 审批 |
|---|---|---|
| `inventory.analyze_risk` | R0 | 否 |
| `inventory.compute_replenishment` | R0 | 否 |
| `purchasing.create_purchase_draft` | R2 | 是 |
| `purchasing.execute_purchase_draft` | R2 | 是 |

场景 `inventory-intelligence` 的三步：`inventory.analyze_risk` → `inventory.compute_replenishment` → `purchasing.create_purchase_draft`（approval gate）。
`GET /api/agent/scenarios` 返回该场景；`GET /api/agent/tools` 返回 16 个工具 + forbidden 列表。

---

## 4. `/api/meta` 增量

```json
"implemented": { ..., "inventoryIntelligence": true, "replenishmentEngine": true, "purchaseDrafts": true, "agentPurchaseApproval": true },
"notImplemented": { ..., "supplierTransmission": "采购草稿执行仅创建本地采购单草稿，不向供应商发送外部订单", "demandForecast": "历史需求不足时降级为规则型补货建议；无统计/ML 预测模型" }
```
