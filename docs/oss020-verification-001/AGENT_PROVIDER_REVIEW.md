# OSS 0.2.0 — Agent Runtime 与 DeepSeek Provider 审查 / AGENT_PROVIDER_REVIEW

| 字段 | 值 |
|---|---|
| 审计编号 | `OSS020-VERIFICATION-001` |
| 日期 | 2026-12-14 |

---

## 1. Agent Runtime 审查

### 1.1 工具注册表（`agent/tools.ts`）

- 12 个工具：`inventory.query_low_stock`、`sales.query_orders`、`finance.query_receivables`、`customer.query_profile`、`sales.analyze_orders`、`production.query_shortages`、`approval.recommend`（R0）；`finance.notify_collection`（R1）；`inventory.create_replenishment_draft`、`inventory.adjust_stock`、`sales.quote_update`、`sales.create_order_draft`（R2，需审批）。
- 每个工具带 `inputSchema`（JSON Schema 子集：type/properties/required/enum/minimum/additionalProperties）。
- `validateToolArgs` 在 `executeTool` 中调用（L444），校验类型/必填/枚举/additionalProperties。

### 1.2 白名单与策略

- `evaluatePolicy(toolName)`：先 `isForbidden(toolName)` → `DENY:R3`；未知工具 → `DENY:unknown`；R2 → `REQUIRE_APPROVAL:<risk>`；其余 `ALLOW:<risk>`。
- `FORBIDDEN_CAPABILITIES = [payment, transfer, bank, privilege, escalate, admin, sql, shell, python, exec, delete_audit, tamper]`。
- **实测** `/api/agent/tools` 返回 `forbidden` 列表（12 项）与 12 个工具。
- **不存在** payment/bank/sql/shell/python 类工具；grep 确认只有禁止列表定义处出现这些词。

### 1.3 执行链与用户/租户上下文

- `ToolContext {tenantId, actor, runId, stepId}` 由 `ctx.session.tenantId` 构造（`runtime.ts`），不信任任何请求体 tenant。
- 每次执行 `executeTool` → `evaluatePolicy` → 若需审批则 `consumeApproval`（校验 tool+args_digest+status=approved，一次性）→ `validateToolArgs` → `tool.execute`。

### 1.4 审批绑定

- `createApproval` 写 `args_digest = sha256(canonical(args))` + `policy_revision` + `expires_at`。
- `consumeApproval`（`approvals.ts` L75-84）：`status !== approved` → 409；`row.tool !== tool` → 409；`row.args_digest !== digestArgs(args)` → 409；随后置 `consumed`。
- **实测**：运行 replenishment 场景 → waiting_approval（R2 工具）→ approve → completed；工具调用记录 `ALLOW:R0`、`REQUIRE_APPROVAL:R2`；approval `argsDigest=sha256:…`。
- 审批后参数变化 → digest 不匹配 → 拒绝（源码校验，设计正确）。

### 1.5 幂等与恢复

- 运行幂等：`agent_runs(tenant_id, idempotency_key)` 唯一索引；`createRun` 先查重复。
- 步骤级幂等：`findExecutedToolCall(runId, stepId, tool)` → 若已有成功 tool_call（排除"请求人工审批"记录）则跳过执行、标 done。
- 崩溃恢复：`recoverInterruptedRuns()`（启动时）→ running 且 active 步骤已有成功 tool_call → 标 done；否则保留。
- 服务端 tick：`setInterval(tick, agentTickMs)` 推进；`tick()` 只处理 queued/running/waiting_approval。
- **未直接单测**：`recoverInterruptedRuns` 无显式测试（模块内逻辑通过代码审查与恢复路径确认）→ **测试缺口（P3）**。

### 1.6 状态机与失败审计

- 状态：draft/queued/running/waiting_input/waiting_approval/completed/failed/cancelled；终态不再推进；`cancel` 设 cancelled；`retry` 仅 failed/cancelled。
- 失败保留：`error` 字段 + 审计事件（AGENT_RUN_*、TOOL_DENIED、APPROVAL_*）。
- `cancel` 真实中止：cancel 仅更新状态；tick 对终态直接 return。**无在途 HTTP/LLM 调用可中断**（本实现无 long-running in-flight 请求，故无需 abort）→ 可接受。

### 1.7 是否可绕过 UI 执行高风险 API

- Agent 仅能调用白名单内的 12 个工具；无任意 HTTP 调用；`inventory.adjust_stock` 需审批（R2）；`sales.create_order_draft` 只建**草稿**（不移动库存）。
- 无"直接调用 routes"的路径；无 SQL/Shell/Python 工具。
- **结论**：Agent 无法绕过策略/审批执行高风险操作 ✅。

---

## 2. DeepSeek Provider 审查

### 2.1 实现要点（`llm/deepseek.ts`）

| 能力 | 源码 | 实测/Mock |
|---|---|---|
| 端点 | `${baseUrl}/chat/completions` | Mock 收到 POST |
| 鉴权 | `Authorization: Bearer ${apiKey}` | Mock 校验 |
| Key 来源 | `config.llmApiKey`（env `LLM_API_KEY`） | 仅服务端 |
| 超时 | `AbortController` + `setTimeout(timeoutMs)` | Mock 验证 |
| 取消 | 调用方 `AbortSignal` | Mock 验证 |
| 重试 | 仅可重试错误（TIMEOUT/NETWORK/5xx/429），指数退避 `backoffMs * 2^i`，上限 2000ms | 429→200、5xx→200（2-3 次调用） |
| Retry-After | 解析秒/HTTP 日期，最小化 | 验证 |
| max_tokens | `min(req.maxTokens ?? config, config.llmMaxOutputTokens)` | 验证上限 |
| 错误分类 | TIMEOUT/RATE_LIMITED/AUTH/BAD_REQUEST/SERVER/NETWORK/CANCELLED/CONFIG/BAD_RESPONSE | 验证 |
| 用量 | 环缓冲（last 100），含 prompt/completion/total tokens、elapsedMs、errorCode | 验证；序列化不含 key |
| 日志脱敏 | `log.warn("llm retry", {attempt, code, status, waitMs})` — 无 key | 验证 |
| llmStatus | 返回 provider/configured/model/baseUrl/timeout/retries/maxTokens/maxContextChars —— **无 apiKey** | 验证 |
| 未配置降级 | `config.llmProvider === "none"` 或空 key → `configured:false`，`complete()` 抛 `CONFIG` | `/api/ai/analyze` 返回 rule engine + `llmError:{code:"CONFIG"}` |

### 2.2 `/api/ai/analyze` 与数据接地

- 服务端 `buildRealDataSummary(tenantId, tenantName)` 查询：客户数、产品数、低库存、未结订单、逾期应收、待审批、24h 审计、费用分类（全部 `tenant_id=?`）。
- 截断到 `config.llmMaxContextChars` 后作为上下文；
- 系统提示要求"仅基于真实数据、不得编造、中文要点"。
- 未配置 LLM → 返回规则型（`provider:"rule-engine"`, `mode:"rule"`）；`mode:"llm"` 且未配置 → 规则型 + `llmError:CONFIG`。
- **实测**：`/api/ai/analyze` 未配置 → `mode:rule`, `provider:rule-engine`；`mode:llm` → `llmError:{"code":"CONFIG"}`。

### 2.3 测试边界（关键区分）

| 层次 | 状态 |
|---|---|
| **Mock 协议测试** | ✅ 16/16 通过（本地 `node:http` 127.0.0.1） |
| **真实 Provider 集成（真实 HTTP 到 DeepSeek 端点）** | ❌ **NOT_TESTED**（无 API Key；禁止在线调用） |
| **真实在线模型调用** | ❌ **NOT_TESTED**（无 API Key；未产生费用） |

`deepseek.test.ts` 未使用 `api.deepseek.com`（grep 确认）。

### 2.4 API Key 安全

- 不在前端 bundle（grep ui/src 无 `LLM_API_KEY`/`llmApiKey` 使用）；
- 不在 `/api/ai/status` 或 `/api/meta`；
- 不在日志（`log.warn` 只含 attempt/code/status/waitMs）；
- 用量环序列化不含 key（测试断言 `JSON.stringify(...) does not contain key`）。

---

## 3. 结论

- Agent Runtime：工具白名单、schema 校验、审批绑定(args digest)、幂等、恢复、禁止能力硬阻断 **均真实实现**；`recoverInterruptedRuns` 缺直接测试（P3）。
- DeepSeek Provider：**协议级实现真实且经 Mock 验证**；**在线调用 NOT_TESTED**（无 Key）；API Key 无泄露面。
- 三类测试状态（Mock / Provider 集成 / 在线）在报告中**未完全区分**（`DEEPSEEK_PROVIDER.md` 有"NOT_TESTED"声明；`TEST_REPORT` 有"Mock HTTP"标注）→ 基本如实，但需注意"Provider 工程完成"≠"在线可用已验证"。
