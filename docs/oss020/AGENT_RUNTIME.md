# OSS 0.2.0 — Agent Runtime 扩展与安全

| Document ID | `ERP-AGENT-SAAS-001 / OSS020 / AGENT_RUNTIME` |

---

## 1. 本轮扩展（↔ 0.1.0）

| 项 | 0.2.0 |
|---|---|
| 工具数 | 7 → **12**（+5 业务工具） |
| 工具 schema | 每个工具有 `inputSchema`，执行前 `validateToolArgs` 校验（类型/枚举/required/禁止多余参数） |
| 新场景 | +5：客户往来分析、销售订单分析、生产物料缺口、审批分诊、创建销售订单草稿（需审批） |
| 幂等 | 步骤执行前 `findExecutedToolCall`，已成功执行则跳过（防崩溃重放重复副作用） |
| 崩溃恢复 | `recoverInterruptedRuns()` 启动时：running 且步骤已有成功工具调用→标记 done |
| 审批绑定 | `args_digest` 不变；新增 R2 工具 `sales.create_order_draft` |

---

## 2. 工具清单（12）

| 工具 | 风险 | 审批 | 说明 |
|---|---|---|---|
| `inventory.query_low_stock` | R0 | 否 | 低库存 |
| `sales.query_orders` | R0 | 否 | 销售订单 |
| `finance.query_receivables` | R0 | 否 | 应收 |
| `customer.query_profile` | R0 | 否 | **新** 客户档案与未收往来 |
| `sales.analyze_orders` | R0 | 否 | **新** 按状态分析订单 |
| `production.query_shortages` | R0 | 否 | **新** 生产物料缺口 |
| `approval.recommend` | R0 | 否 | **新** 审批建议（仅建议，不自动决策） |
| `finance.notify_collection` | R1 | 否 | 催收提醒草稿 |
| `inventory.create_replenishment_draft` | R2 | **是** | 补货建议草稿 |
| `inventory.adjust_stock` | R2 | **是** | 库存调整（事务） |
| `sales.quote_update` | R2 | **是** | 报价更新草稿 |
| `sales.create_order_draft` | R2 | **是** | **新** 创建销售订单草稿（不移动库存，确认/出库仍为人工操作） |

未知工具 → `DENY:unknown`；禁止能力 → `DENY:R3`（先于白名单）。

---

## 3. 场景

`replenishment` · `receivables` · `order-review` · `stock-adjust` ·
**`customer-review`** · **`order-analysis`** · **`production-shortage`** · **`approval-triage`** · **`order-draft-proposal`**

`order-draft-proposal` 第 2 步 `sales.create_order_draft` 为 R2 → 进入 `waiting_approval`，审批通过且 args_digest 匹配后执行，创建**草稿**订单（不改变库存）。

---

## 4. 状态机（不变）

```
draft → queued → running → completed
                    ├→ waiting_approval → (approved+digest) → running → completed
                    │                    └ (rejected|expired) → failed
                    ├→ waiting_input
                    ├→ failed
                    └→ cancelled
```

服务端 tick 推进；与 UI 生命周期解耦；关闭 Copilot 不中断。

---

## 5. 幂等与恢复细节

- 每个 `idempotency_key` 唯一（`agent_runs(tenant_id, idempotency_key)` 部分唯一索引）。
- 工具执行：`findExecutedToolCall(runId, stepId, tool)` 存在则不再执行（仅标记步骤 done）。
- 启动恢复：`recoverInterruptedRuns` 将"running 且活动步骤已有成功工具调用"的步骤标记 done，避免重复。
- 自动化规则：`automation_runs(tenant_id, idempotency_key)` 唯一 → 重复触发返回 `duplicate:true`。

---

## 6. 永久禁止（模型/参数/用户输入都无法绕过）

`payment` · `transfer` · `bank` · `privilege` · `escalate` · `admin` · `sql` · `shell` · `python` · `exec` · `delete_audit` · `tamper`

判定方式：工具名/动作类型包含上述子串 → `isForbidden` → 在**白名单查找之前**直接 `DENY:R3`；审批也无法放行。
自动化规则创建时与运行时会再次校验（`create_approval_request` 的 tool 必须非禁止且通过 `evaluatePolicy`）。

---

## 7. 审批绑定

- `createApproval` 写 `approvals`（`args_digest`, `expires_at`, `policy_revision`）。
- `consumeApproval`：status=approved + tool 匹配 + `args_digest` 匹配 + 一次性置 consumed。
- 审批后的参数变化 → digest 不匹配 → 拒绝执行。

---

## 8. 审计

任务/步骤/工具调用/审批/策略拒绝 全部写 `audit_events`（哈希链 + 锚点）。

---

## 9. 验证

- `api.test.ts`：replenishment 经审批完成、拒绝→失败、幂等、禁止能力、终态不可取消
- `modules.test.ts`：自动化规则（create_agent_run 走策略/审批、幂等）
- `security.test.ts`：审计链篡改/截断检测
- 工具 schema 校验：`validateToolArgs`
