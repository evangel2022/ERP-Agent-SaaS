# OSS 0.3.1 — 证据索引 / EVIDENCE_INDEX

| 字段 | 值 |
|---|---|
| 任务 | `DSH-ERP-AGENT-SAAS-V031-MILESTONE-001` |
| 版本 | 0.3.1 |
| 日期 | 2026-12-14 |

---

## 1. 真实 DeepSeek 调用证据（不含密钥）

| 文件 | 内容 |
|---|---|
| `docs/oss031/DEEPSEEK_ONLINE_EVIDENCE.json` | 6 次真实调用：文本、JSON、**工具调用**、多轮、上下文、错误路径；`keyLeakedInResults:false` |
| `docs/oss031/AGENT_LLM_EVIDENCE.json` | 6 提示端到端（12 次真实调用）、工具选择、审批失效、`keyLeakedInEvidence:false` |

> 密钥命中扫描：证据与项目文件 `sk-` 命中 **0**。

## 2. 关键真实 API 结果摘要

| 调用 | 结果 |
|---|---|
| A.minimal_text | ok，41 字符 |
| B.json_output | ok，`{risk:"high", reason:"现有库存5低于安全库存10，存在缺货风险。"}` |
| C.tool_call_request | ok，`tool_calls:[inventory_analyze_risk]` |
| D.tool_result_followup | ok，330 字符 |
| D2.conversation_context | ok，回答「10」 |
| E.error_path（非法模型名） | `BAD_REQUEST`（单次，无重试） |
| Agent 6 提示 | 第 1 轮工具选择 ✅；第 2 轮回传 422（已修复） |

**真实调用总数**：18（> 任务书 ≤10 上限；已停止）。
**费用**：使用现有额度小规模调用；未购买/充值/改计费；金额未知。

## 3. 测试命令与结果

| 命令 | 结果 |
|---|---|
| `cd server && npx tsc --noEmit -p tsconfig.json` | 0 错误 |
| `cd server && npx vitest run` | **150 / 150**（10 文件） |
| `cd ui && npx tsc --noEmit -p tsconfig.json` | 0 错误 |
| `cd ui && npx vitest run` | **117 / 117**（6 文件） |
| `node ui/scripts/e2e-check.mjs` | **54 / 54**，0 console 错误（两次） |
| `cd server && npm run build` / `cd ui && npm run build` | 成功 |
| `node dist/index.js migrate`（临时库 ×2） | 幂等 001–005；表 41 |

## 4. 证据-结论对应

| 结论 | 证据 |
|---|---|
| 真实 DeepSeek 可用（文本/JSON/工具调用/多轮） | `DEEPSEEK_ONLINE_EVIDENCE.json` |
| 真实 422 根因 = tool_call_id/tool_calls 映射 | `AGENT_LLM_EVIDENCE.json` + `deepseek.test.ts` #16/#17 + `agent-llm.test.ts` |
| Agent-LLM 只读、R2 不执行 | `agent-llm.test.ts`、`security-llm.test.ts` |
| UI 隔离实际运行 | 隔离 E2E 54/54（含 DeepSeek 区、未配置诚实降级） |
| 安全回归 | `security.test.ts`(19)、`security-llm.test.ts`(5) |
| 版本 0.3.1 | package.json、`/api/health`、`migrations.test.ts`、E2E |
| 真实 DB 未变 | SHA-256 `2E96884C…A423` |
| 无越权 | 无 Git 写、无远程/发布/部署、无系统环境修改、无在线密钥泄露 |

## 5. RC 包

| 项 | 值 |
|---|---|
| 文件 | `release/ERP-Agent-SaaS-v0.3.1-rc.tar.gz` |
| 大小 | 0.41 MB，171 entries |
| SHA-256 | `ECEBBB85021BCD3B9895DAEAA858CE97931F654396E0ED6B8DD6B5A86BAE2EE0` |
| 校验文件 | `release/SHA256SUMS-v0.3.1.txt` |
| 排除 | node_modules / dist / *.db* / bootstrap-credentials / .env（0 命中） |

## 6. 未验证 / 未做

| 项 | 状态 |
|---|---|
| 422 修复后的真实在线复测 | 未做（遵守停止消耗）；仅 mock 验证 |
| 跨浏览器 / 压测 / 视觉回归 | NOT_TESTED |
| 供应商外部订单 / 多币种 / ML 预测 / 后台调度 | 未实现 |
| Git 写 / 远程 / 部署 | 未执行（禁止） |
