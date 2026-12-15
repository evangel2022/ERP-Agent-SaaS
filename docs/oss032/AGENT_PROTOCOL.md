# OSS 0.3.2 — Agent 多轮工具调用协议 / AGENT_PROTOCOL

| 字段 | 值 |
|---|---|
| 日期 | 2026-12-14 |
| 版本 | 0.3.2 |
| 代码 | `server/src/agent/llm-protocol.ts`、`server/src/routes/agent-llm.ts` |
| 测试 | `agent-protocol.test.ts`（17）、`agent-llm-multiturn.test.ts`（10） |
| 真实验证 | **0 次真实 DeepSeek 调用**（未授权）；全部本地 mock |

---

## 1. 协议流程

```
POST /api/agent/llm/analyze { question }
  → 校验配置（未配置则诚实降级 ok:false, configured:false）
  → messages = [system, user]
  → for round in 0..MAX_TOOL_ROUNDS-1:
       trimContext(messages, LLM_MAX_CONTEXT_CHARS)
       res = provider.complete({ messages, tools: allowlist, maxTokens<=512 })
       if res.toolCalls.length > 0:
           validateModelToolCalls(res.toolCalls)   // id/tool/JSON/schema
           push assistant message { toolCalls: [...] }   // camelCase
           rejected → tool result { error: { code, message } }  (toolCallId)
           accepted → 服务端执行（R0 只读 / R2 需审批不执行）
                   → tool result { summary, data } (toolCallId)
           continue
       else:
           finalText = res.content; break
  → 返回 { ok, answer, toolCalls, approvalRequired, rounds, roundLimitHit,
            contextTrimmed, notes, error }
```

## 2. 校验规则（`validateModelToolCalls`）

| 情况 | 处理 | 代码 |
|---|---|---|
| 缺失/空 `id` | 合成 `call_missing_<i>` | notes（继续执行） |
| 重复 `tool_call_id` | 保留首个，拒绝后续 | `DUPLICATE_TOOL_CALL_ID` |
| 未知/禁止工具名 | 拒绝 | `UNKNOWN_TOOL` |
| 非法 JSON 参数 | 拒绝 | `INVALID_ARGS` |
| JSON 非对象（数组/标量） | 拒绝 | `INVALID_ARGS` |
| schema 不满足 | 拒绝 | `SCHEMA_INVALID` |
| 策略不允许 | 拒绝 | `POLICY_DENIED` |
| 单轮 > 8 个调用 | 截断 + notes | — |

- 白名单：`inventory.analyze_risk`、`inventory.compute_replenishment`、`inventory.query_low_stock`、`purchasing.create_purchase_draft`。
- 模型不能调用任何未列出的工具（包括永久禁止能力）。
- 模型参数不能构造 SQL/Shell/Python：无此类工具；参数经 JSON Schema + `validateToolArgs` 校验。

## 3. 轮数与上下文边界

- `MAX_TOOL_ROUNDS = 3`；到上限仍未得到最终回答 → `ok:false`、`roundLimitHit:true`、`error.code=ROUND_LIMIT`，不伪装成功。
- `MAX_TOOL_CALLS_PER_TURN = 8`。
- `trimContext`：超出 `LLM_MAX_CONTEXT_CHARS` 时保留 system + 最新消息，记录 `contextTrimmed`。
- 超时/5xx 由 provider 抛出（`TIMEOUT`/`SERVER`/`NETWORK`/`RATE_LIMITED`/`BAD_REQUEST`/`AUTH`），端点返回 `ok:false` 与错误码；`maxRetries` 可配（默认 2，验证脚本设 0）。

## 4. 工具执行与边界

- R0：服务端 `executeTool` 执行，返回真实摘要/数据；业务数值来自后端，不来自模型。
- R2：**不执行**；返回 `approval_required`（`approvalRequired:true`），不会创建草稿/采购单。
- 执行异常 → `TOOL_FAILED`（明确失败，不伪装成功）。
- 端点为 `read:all`，只读规划；不修改业务记录。

## 5. 状态区分

- Agent 对话/步骤/工具调用：`agent_runs` / `agent_steps` / `tool_calls`。
- 业务记录：采购草稿 / 审批 / 本地采购单；与 Agent 文字无因果关系（文字不能证明完成）。

## 6. 未验证

- 真实在线多轮 DeepSeek 交互（本次未授权 0 次调用）→ NOT_TESTED。
- 中文/英文模型输出质量、延迟不在测试范围。
