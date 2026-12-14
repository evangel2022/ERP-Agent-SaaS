# OSS 0.1.0 — Agent Runtime 安全说明

| Document ID | `ERP-AGENT-SAAS-001 / OSS010 / AGENT_SECURITY` |

---

## 1. 设计原则

1. **状态在服务端**：任务、步骤、工具调用、审批全部是 SQLite 中的行；UI 只轮询展示
2. **默认拒绝**：未在注册表中的工具一律 `DENY`
3. **禁止能力先于白名单**：危险能力在策略检查最前面硬阻断，审批无法覆盖
4. **审批绑定参数**：审批绑定 tool + `args_digest = sha256(canonical(args))`；参数变化即失效
5. **幂等**：`idempotency_key` 防止重复创建；状态机防止重复执行
6. **全量审计**：每次任务/工具/审批写入哈希链

---

## 2. 任务状态机

```
draft → queued → running → completed
                    ├→ waiting_approval → (approved 且 digest 匹配) → running → completed
                    │                    └ (rejected | expired) → failed
                    ├→ waiting_input
                    ├→ failed
                    └→ cancelled
```

- 终态（completed / failed / cancelled）不可再推进
- 取消：draft/queued/running/waiting_* 可取消；completed 不可取消（409）
- 重试：仅 failed / cancelled 可重试

---

## 3. 工具注册表

| 工具 | 风险 | 需审批 | 说明 |
|---|---|---|---|
| `inventory.query_low_stock` | R0 | 否 | 只读：低库存物料 |
| `sales.query_orders` | R0 | 否 | 只读：销售订单 |
| `finance.query_receivables` | R0 | 否 | 只读：应收账款 |
| `finance.notify_collection` | R1 | 否 | 催收提醒草稿（不改业务数据） |
| `inventory.create_replenishment_draft` | R2 | **是** | 补货建议草稿 |
| `inventory.adjust_stock` | R2 | **是** | 库存调整 |
| `sales.quote_update` | R2 | **是** | 报价更新草稿 |

未列出的工具 → `DENY:unknown`。

---

## 4. 策略引擎

`evaluatePolicy(tool)` 返回：

| 情形 | decision |
|---|---|
| 工具名命中禁止能力列表 | `DENY:R3` |
| 不在白名单 | `DENY:unknown` |
| 需要审批 | `REQUIRE_APPROVAL:<risk>` |
| 允许自动执行 | `ALLOW:<risk>` |

---

## 5. 永久禁止（审批也无法放行）

`payment` · `transfer` · `bank` · `privilege` · `escalate` · `admin` · `sql` · `shell` · `python` · `exec` · `delete_audit` · `tamper`

检查方式：工具名是否包含上述子串（`FORBIDDEN_CAPABILITIES`），并在白名单查找**之前**判断。

---

## 6. 审批

- 发起：`createApproval()` 写入 `approvals`（含 `args_digest`、`expires_at`、`policy_revision`）与 `approval_history`
- 决策：仅 `pending` 可决策；过期自动 `expired`；决策写入历史 + 审计事件
- 消费：`consumeApproval()` 校验 **status=approved + tool 匹配 + args_digest 匹配** 后置 `consumed`，一次性
- 风险级别 R2/R3；P0 规则：任何付款/转账/银行/权限/管理员操作即使有审批也拒绝

---

## 7. 审计

- `audit_events` append-only；`hash = sha256(prev_hash + canonical(row))`
- 每条事件含 `actor`（人类邮箱 / agent 操作人 / system）、`actor_kind`、`event`、`object`、`detail`、`decision_id`
- `GET /api/audit` 返回 `chain.ok`（`verifyAuditChain`）
- **无 UPDATE / DELETE 语句**指向该表

---

## 8. 幂等与防重复

| 场景 | 保护 |
|---|---|
| 同一 `idempotencyKey` 创建任务 | 返回已存在的 run，`created=false` |
| 同一 run 多次 tick | 按状态机只推进一步 |
| 重复出库 | 409 |
| 审批重复决策 | 409 |
| 审批后参数变化 | digest 不匹配 → 拒绝执行 |

---

## 9. 与 UI 解耦

- 状态由服务端 `setInterval(tick)` 推进；关闭 Copilot / 离开页面 / 刷新浏览器均不影响
- UI 仅在任务处于 `queued/running/waiting_approval` 时轮询 `GET /api/agent/runs/:id`
- 不使用前端 `setTimeout` 模拟任务进度

---

## 10. 已验证

- `api.test.ts`：补货场景 → waiting_approval → approve → completed；reject → failed；幂等；禁止能力列表；终态不可取消
- `e2e-check.mjs`：Copilot 真实端点返回带证据回答
- `CopilotLifecycle.test.tsx`：关闭面板不发 cancel 请求；任务状态保持

---

## 11. 已知局限

- 无速率限制、无多租户并发隔离压测
- 哈希链仅在应用层可检测；直接改库无法阻止，但可发现
- 监控与告警未内置（仅结构化日志）
