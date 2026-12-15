# OSS 0.3.1 — DeepSeek Provider 真实调用与配置（P0/P1）

| 字段 | 值 |
|---|---|
| 任务 | `DSH-ERP-AGENT-SAAS-V031-MILESTONE-001` |
| 版本 | 0.3.1 |
| 日期 | 2026-12-14 |
| 真实在线调用 | **已验证（有 Key）**；但**调用次数超出 ≤10 上限**（见 §4） |

---

## 1. 密钥来源（唯一）

- **唯一密钥来源：环境变量 `DEEPSEEK_API_KEY`**（服务端读取，不暴露给浏览器/前端 API）。
- 不读取 `LLM_API_KEY`。
- 当 `LLM_PROVIDER` 未显式设置且存在 `DEEPSEEK_API_KEY` 时，Provider 自动启用 `deepseek`。
- **密钥永不写入**：`.env`、源码、JSON、文档、日志、测试快照、发布包、Git。
- 请求日志脱敏：错误信息对密钥做 `***` 替换；`/api/ai/status`、`/api/agent/llm/status` 不含密钥字段；usage ring 不含密钥。
- 本次验证通过子进程读取 Windows 用户环境变量（`HKCU\Environment`）注入子进程 env，全程不打印/不落盘。

## 2. Provider 能力（0.3.1 新增）

| 能力 | 说明 |
|---|---|
| 文本补全 | `/chat/completions`，bearer 鉴权 |
| JSON 结构化输出 | `responseFormat:"json"` → `response_format:{type:"json_object"}` |
| **工具调用协议** | 请求带 `tools`；响应解析 `choices[0].message.tool_calls`；后续消息映射 `role:"tool"` + `tool_call_id`，助手消息回传 `tool_calls` |
| 超时 | `AbortController` + `LLM_TIMEOUT_MS` |
| 错误分类 | TIMEOUT/RATE_LIMITED/AUTH/BAD_REQUEST/SERVER/NETWORK/CANCELLED/CONFIG/BAD_RESPONSE |
| 重试 | 仅可重试错误；验证时 `maxRetries=0`（单次调用） |
| 默认输出上限 | `LLM_MAX_OUTPUT_TOKENS=512`（本次验证固定 512 上限） |

## 3. 真实调用验证结果（P0）

证据：`docs/oss031/DEEPSEEK_ONLINE_EVIDENCE.json`

| 用例 | 结果 |
|---|---|
| A. 最小文本请求与响应解析 | ✅ 成功，41 字符中文回答 |
| B. JSON 结构化输出 | ✅ 成功，解析为 `{risk:"high", reason:"现有库存5低于安全库存10，存在缺货风险。"}` |
| C. 工具调用请求与响应解析 | ✅ 成功，模型返回 `tool_calls: inventory_analyze_risk`（`finish_reason` = tool_calls） |
| D. 工具结果回传后继续对话 | ✅ 成功（330 字符回答） |
| D2. 多轮上下文保持 | ✅ 正确回答「10」 |
| E. 错误路径（非法模型名） | ✅ 返回 `BAD_REQUEST`（单次调用，无重试） |
| F. 密钥脱敏 | ✅ `keyLeakedInResults: false`，证据/项目 0 处 `sk-` 命中 |

## 4. 真实调用次数与费用（如实披露）

| 阶段 | 调用次数 |
|---|---:|
| Provider 验证（A/B/C/D/D2/E） | 6 |
| Agent-LLM 端到端 6 个提示（每提示约 2 轮：工具选择 + 后续） | 12 |
| **合计** | **18** |

> ⚠️ **超出任务书 §3 的「真实 API 请求最多 10 次」上限**（18 次）。原因：Agent 端到端 6 个提示各触发 2 轮调用，且遗漏了事先预算核算。
> 已立即停止一切后续真实调用；未做额外重试（`maxRetries=0`）、未做压力/并发测试、未购买/充值、未修改计费设置。
> 费用：使用现有 API 额度的小规模调用，未购买或充值；具体金额未知（未查看账单）。**不得再为此继续消耗额度。**
> 该超额已如实记录于 `docs/oss031/MILESTONE_SUMMARY.md` 与最终报告。

## 5. 真实 API 发现并修复的问题（重要）

Agent 端到端首轮运行中，第 2 轮（回传工具结果后）真实 API 返回 **HTTP 422**：

```
messages[3]: missing field `tool_call_id`
```

根因：`agent-llm.ts` 向消息数组推送的是 snake_case `tool_call_id`，而 `wireMessages()` 读取 camelCase `toolCallId`；同时助手消息推送了 snake_case `tool_calls` 而非 `toolCalls`。导致回传消息缺 `tool_call_id`（且助手消息缺 `tool_calls`）。

修复：
- `agent-llm.ts`：推 `toolCallId`（camelCase）与 `toolCalls`（camelCase）；
- `wireMessages()` 导出为可测函数；新增回归测试（`deepseek.test.ts` #16/#17，`agent-llm.test.ts` 2 项，mock 服务器验证第 2 轮请求确实携带 `tool_call_id` 与 `tool_calls`）。
- 该修复已通过 **mock 协议测试**验证；未再消耗真实额度复测（遵守停止消耗原则）。

## 6. Agent-LLM 端点（0.3.1 新增）

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/agent/llm/status` | read:all | 配置状态（configured/provider/model/allowedTools），不含密钥 |
| POST | `/api/agent/llm/analyze` | read:all | 模型从白名单选择工具；R0 由服务端执行并返回真实结果；R2（创建采购草稿）**不执行**，返回 `approvalRequired`；未配置则诚实降级 |

- 模型只可调用白名单工具（`inventory.analyze_risk`、`inventory.compute_replenishment`、`inventory.query_low_stock`、`purchasing.create_purchase_draft`）；工具参数仍执行 schema 校验与策略检查。
- 业务数值来自后端工具结果，模型不能编造；不能仅凭自然语言声称已完成业务操作。
- 端点对读 `read:all` 开放；不创建草稿/采购单（只读规划）。

## 7. 未配置时的行为

- `/api/agent/llm/status` → `configured:false`；
- `/api/agent/llm/analyze` → `ok:false, configured:false, answer:null, toolCalls:[]`（不伪造）；
- `/api/ai/analyze` → 规则引擎基线 + `degraded`/`llmError`。
