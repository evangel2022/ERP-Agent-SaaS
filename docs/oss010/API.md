# OSS 0.1.0 — API 文档

| Document ID | `ERP-AGENT-SAAS-001 / OSS010 / API` |
|---|---|
| Base URL | `http://127.0.0.1:8787` |
| Auth | `Authorization: Bearer <token>`（除公开路径外） |
| Format | JSON，错误统一 `{ "error": { "code", "message", "details" } }` |

**公开路径**：`GET /api/health`、`GET /api/meta`、`POST /api/auth/login`、`POST /api/auth/logout`。
其余全部需要 token。

---

## 认证

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/auth/login` | body `{email, password}` → `{token, expiresAt, user}` |
| POST | `/api/auth/logout` | 注销当前 token |
| GET | `/api/auth/me` | 当前用户 + 租户 + 可选租户列表 |

## 元信息

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | `{ok, service, version, time}` |
| GET | `/api/meta` | 能力清单、`llmProvider`、`notImplemented` |

## 概览 / 工作台

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/overview` | KPI（营收/毛利/现金/待审批）、6 月趋势、库存摘要、风险项、最近动态、我的任务、`generatedAt` |

## 客户与供应商

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/parties?q=&kind=` | read:all | 客户+供应商统一列表 |
| GET | `/api/customers` | read:all | 客户列表（含 openOrders/outstanding） |
| GET | `/api/customers/:id` | read:all | 客户详情 + 订单 + 发票 |
| POST | `/api/customers` | write:parties | `{code, name, ...}` |
| PATCH | `/api/customers/:id` | write:parties | 更新 |
| GET | `/api/suppliers` | read:all | 供应商列表 |
| POST | `/api/suppliers` | write:parties | `{code, name, ...}` |

## 产品与仓库

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/products?q=` | read:all | 产品列表 |
| GET | `/api/products/:id` | read:all | 产品 + 各仓库存 |
| POST | `/api/products` | write:products | `{sku, name, price, ...}` |
| PATCH | `/api/products/:id` | write:products | 更新 |
| GET | `/api/warehouses` | read:all | 仓库列表（含库存汇总） |
| POST | `/api/warehouses` | write:products | `{code, name}` |

## 库存

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/inventory` | read:all | 库存项 + summary + alerts |
| GET | `/api/inventory/movements?limit=` | read:all | 库存流水 |
| POST | `/api/inventory/adjust` | write:stock | `{productId, warehouseId, delta, kind, reference?}`；负库存 409 |

## 销售订单

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/sales/orders?q=&status=` | read:all | 列表 + counts |
| GET | `/api/sales/orders/:id` | read:all | 订单 + 明细行 + 审批摘要 |
| POST | `/api/sales/orders` | write:orders | `{customerId, lines:[{productId, qty, unitPrice?}], note?, deliveryDate?}` |
| POST | `/api/sales/orders/:id/confirm` | write:orders | `{allocate?: bool}`；分配库存，不足 409 |
| POST | `/api/sales/orders/:id/ship` | write:stock | 出库扣减；重复出库 409 |
| POST | `/api/sales/orders/:id/cancel` | write:orders | 取消（释放分配） |

## 采购订单

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/purchasing/orders?q=` | read:all | 列表 |
| GET | `/api/purchasing/orders/:id` | read:all | 详情 + 明细 |
| POST | `/api/purchasing/orders` | write:orders | `{supplierId, lines:[{productId, qty, unitPrice?}], note?}` |
| POST | `/api/purchasing/orders/:id/receive` | write:stock | 仅 `submitted` 可收货，入库并写流水 |

## 财务

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/finance` | read:all | 发票、费用、账龄、AR/AP/费用汇总 |
| POST | `/api/invoices` | write:invoices | `{customerId, amount, dueDate?, reference?}` |
| POST | `/api/invoices/:id/pay` | write:invoices | `{amount?}` 登记收款 |
| POST | `/api/expenses` | write:invoices | `{category, amount, note?, occurredOn?}` |

## 审批

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/approvals?status=` | read:all | 列表 + counts |
| GET | `/api/approvals/:id` | read:all | 详情 + 审批历史 |
| POST | `/api/approvals/:id/decide` | write:approvals | `{decision: "approved"\|"rejected", note?}`；仅 pending 可决策，重复 409 |

## Agent Runtime

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/agent/scenarios` | run:agent | 可用场景与步骤 |
| GET | `/api/agent/tools` | read:all | 工具白名单、策略判定、禁止能力 |
| GET | `/api/agent/runs?status=` | read:all | 任务列表 |
| GET | `/api/agent/runs/:id` | read:all | 任务 + 步骤 + 工具调用 + 审批 |
| POST | `/api/agent/runs` | run:agent | `{scenario, idempotencyKey?}` |
| POST | `/api/agent/runs/:id/cancel` | run:agent | 取消 |
| POST | `/api/agent/runs/:id/retry` | run:agent | 重试 |
| POST | `/api/agent/runs/:id/advance` | run:agent | 手动推进一步（调试用） |

## 治理 / Copilot

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/audit?limit=` | read:audit | 审计事件 + 哈希链校验 |
| GET | `/api/users` | read:all | 用户 + 角色权限矩阵 |
| GET | `/api/insights` | read:all | 实时计算的洞察 |
| GET | `/api/reports` | read:all | 销售状态分布 + Top 客户 + notImplemented |
| POST | `/api/copilot/ask` | read:all | `{question, context?:{page?, selection?}}` → 结构化回答 |

---

## 错误码

| HTTP | code | 含义 |
|---|---|---|
| 400 | BAD_REQUEST | 输入校验失败 |
| 401 | UNAUTHORIZED | 缺少/无效 token |
| 403 | FORBIDDEN | 角色权限不足 |
| 404 | NOT_FOUND | 不存在或跨租户 |
| 405 | METHOD_NOT_ALLOWED | 方法不支持 |
| 409 | CONFLICT | 状态冲突（如重复出库、库存不足、审批已处理） |
| 422 | UNPROCESSABLE | 业务规则拒绝 |
| 500 | INTERNAL_ERROR | 服务端错误 |

---

## 示例：完整销售闭环

```bash
TOKEN=$(curl -s -X POST http://127.0.0.1:8787/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@northwind.local","password":"admin12345"}' | jq -r .token)

# 取客户与产品
curl -s http://127.0.0.1:8787/api/customers -H "Authorization: Bearer $TOKEN"
curl -s http://127.0.0.1:8787/api/products  -H "Authorization: Bearer $TOKEN"

# 创建订单
curl -s -X POST http://127.0.0.1:8787/api/sales/orders \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"customerId":"<cid>","lines":[{"productId":"<pid>","qty":2}]}'

# 确认（分配库存）→ 出库（扣减库存）
curl -s -X POST http://127.0.0.1:8787/api/sales/orders/<oid>/confirm -H "Authorization: Bearer $TOKEN"
curl -s -X POST http://127.0.0.1:8787/api/sales/orders/<oid>/ship    -H "Authorization: Bearer $TOKEN"

# 验证概览与审计
curl -s http://127.0.0.1:8787/api/overview -H "Authorization: Bearer $TOKEN"
curl -s http://127.0.0.1:8787/api/audit    -H "Authorization: Bearer $TOKEN"
```
