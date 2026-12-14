# OSS 0.2.0 — DeepSeek Provider 配置指南

| Document ID | `ERP-AGENT-SAAS-001 / OSS020 / DEEPSEEK_PROVIDER` |

---

## 1. 它是什么

`apps\erp_agent_saas\server\src\llm\` 实现了一个**真实**的 DeepSeek（及 OpenAI 兼容）Chat Completions 客户端，用于 `/api/ai/analyze`。默认 `LLM_PROVIDER=none` → 不发起任何外部请求，Copilot 使用**规则型**引擎并如实标注。

> 本仓库不包含任何 API Key。**没有 Key 时** Provider 的协议/错误/边界由 Mock HTTP 测试验证（`src/test/deepseek.test.ts`，16 项）；真实在线调用标记为 **NOT_TESTED**。

---

## 2. 配置（环境变量）

在 `.env` 或系统环境变量中设置：

| 变量 | 默认 | 说明 |
|---|---|---|
| `LLM_PROVIDER` | `none` | 设为 `deepseek` 或 `openai-compatible` 启用 |
| `LLM_API_KEY` | 空 | **仅服务端**读取；不写入前端、不打印日志 |
| `LLM_BASE_URL` | `https://api.deepseek.com` | 可指向 OpenAI 兼容网关 |
| `LLM_MODEL` | `deepseek-chat` | 模型名 |
| `LLM_TIMEOUT_MS` | `20000` | 单次请求超时（AbortController） |
| `LLM_MAX_RETRIES` | `2` | 可重试错误的最大重试次数（指数退避 + Retry-After） |
| `LLM_MAX_OUTPUT_TOKENS` | `800` | 输出 token 上限（`max_tokens`） |
| `LLM_MAX_CONTEXT_CHARS` | `12000` | 发送给模型的上下文数据 JSON 最大字符数 |

---

## 3. 端点行为

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/ai/status` | read:all | 返回 provider/configured/model/baseUrl/timeout/maxRetries/maxOutputTokens + 本租户当日用量汇总 + 最近调用（**不含 key**） |
| POST | `/api/ai/analyze` | read:all | body `{question, context?:{page,selection}, mode?: "auto"\|"rule"\|"llm"}` |

`/api/ai/analyze` 语义：
- `mode:"rule"`、或未配置 LLM → 规则型回答（`provider:"rule-engine"`，`mode:"rule"`）。
- 已配置且 `mode!=="rule"` → 构造系统提示（仅基于真实租户数据、不得编造、中文要点）+ 服务端真实数据摘要（客户/产品/低库存/未结订单/逾期应收/待审批/近 24h 审计/费用分类，全部按租户过滤，截断到 `LLM_MAX_CONTEXT_CHARS`）→ 调用 `provider.complete`。
- 成功 → `{text, provider:"deepseek", model, usage, elapsedMs, mode:"llm", degraded:false, ruleBaseline}`。
- 任何 `LlmError` → **HTTP 200 降级**：返回规则型基线答案 + `degraded:true` + `llmError:{code,message}`；**绝不伪造模型输出**。

---

## 4. 错误分类与重试策略

| 分类 | HTTP/情形 | 可重试 | 说明 |
|---|---|---|---|
| `TIMEOUT` | 超过 `LLM_TIMEOUT_MS` | 是 | 指数退避 |
| `NETWORK` | 连接失败 | 是 | |
| `RATE_LIMITED` | 429 | 是 | 遵守 `Retry-After` |
| `SERVER` | 5xx | 是 | |
| `AUTH` | 401/403 | 否 | |
| `BAD_REQUEST` | 400/422 | 否 | |
| `BAD_RESPONSE` | 畸形 JSON/无 choices | 否 | |
| `CANCELLED` | 调用方 AbortSignal 取消 | 否 | 立刻返回 |
| `CONFIG` | 未配置 Key/Provider | 否 | 降级 |

---

## 5. 安全

- API Key 仅在服务端读取；**不出现在**：前端 bundle、日志、错误消息、`/api/ai/status`、用量记录。
- 模型**没有**数据库直接访问能力：数据由服务端按租户查询后作为上下文注入；任何写操作都必须走 Agent 工具的策略/审批，不由模型直接执行。
- 用量日志记录 token 数/耗时/错误码，不记录 prompt 原文。

---

## 6. 验证

**Mock HTTP 测试（已运行，16/16 通过）**：`src\test\deepseek.test.ts`
覆盖：成功解析、URL/鉴权头/方法/请求体、429→200 重试、401 不重试、500/503→200 重试、超时、调用方取消、畸形响应、非 JSON、400 不重试、不可达→NETWORK、无 Key→CONFIG、用量环记录 token 且序列化不含 key、失败记录 errorCode、baseUrl 尾斜杠、max_tokens 上限、Retry-After。

**真实在线调用**：**NOT_TESTED**（本地无 API Key；未产生任何外部费用）。

---

## 7. 如何启用真实调用

```bash
# Windows PowerShell（示例，不要把 key 写进 README/源码）
$env:LLM_PROVIDER="deepseek"
$env:LLM_API_KEY="<你的 key>"
$env:LLM_MODEL="deepseek-chat"
node apps\erp_agent_saas\server\dist\index.js
```

然后 `GET /api/ai/status` 应显示 `configured:true`；`POST /api/ai/analyze` 返回 `mode:"llm"`。若失败会降级并给出 `llmError`。
