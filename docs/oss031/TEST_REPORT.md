# OSS 0.3.1 — 测试报告 / TEST_REPORT

| 字段 | 值 |
|---|---|
| 任务 | `DSH-ERP-AGENT-SAAS-V031-MILESTONE-001` |
| 日期 | 2026-12-14 |
| 版本 | 0.3.1 |
| **合计** | **后端 150 + UI 117 + 隔离 E2E 54 = 321 项通过** |

---

## 1. 总体结果（本次执行）

| 检查 | 命令 | 结果 |
|---|---|---|
| 后端 TypeScript | `cd apps\erp_agent_saas\server && npx tsc --noEmit -p tsconfig.json` | ✅ 0 错误 |
| 后端测试 | `cd server && npx vitest run` | ✅ **150 / 150**（10 文件） |
| UI TypeScript | `cd apps\erp_agent_saas\ui && npx tsc --noEmit -p tsconfig.json` | ✅ 0 错误 |
| UI 测试 | `cd ui && npx vitest run` | ✅ **117 / 117**（6 文件） |
| 隔离 E2E | `node apps\erp_agent_saas\ui\scripts\e2e-check.mjs` | ✅ **54 / 54**，0 console 错误（连续两次） |
| 后端构建 | `cd server && npm run build` | ✅ `dist/index.js` |
| UI 构建 | `cd ui && npm run build` | ✅ `ui/dist` |
| 迁移 | 临时库 `migrate` ×2 | ✅ 001–005 幂等；表 41 |
| 全新安装 / 0.1.0→0.3.1 升级 | `migrations.test.ts` | ✅ |

---

## 2. 后端测试（150，10 文件）

| 文件 | 数量 | 说明 |
|---|---:|---|
| `api.test.ts` | 22 | 原有回归 |
| `security.test.ts` | 19 | 简单登录、生产守卫、router RBAC、改密/限流/撤销、审计链 |
| `modules.test.ts` | 26 | 生产（含取消冲回）、HR、报表、自动化、通知、搜索、AI 降级 |
| `migrations.test.ts` | 5 | 001–005 幂等、全新安装、seed 幂等、health=0.3.1、0.1.0→0.3.1 升级 |
| `agent-recovery.test.ts` | 3 | 崩溃恢复、router 403 |
| `inventory-engine.test.ts` | 27 | 补货纯计算引擎 |
| `inventory-intelligence.test.ts` | 19 | 库存智能 P0–P3、E2E A–F、Agent 运行时 |
| `deepseek.test.ts` | **22**（+6） | Mock 协议：原有 16 + **工具调用/JSON 模式/tool 消息映射/BAD_RESPONSE**（新 4，#12–#15）+ **wireMessages tool_call_id 回归**（新 2，#16–#17） |
| `agent-llm.test.ts` | **2**（新） | Mock 服务器验证：第 2 轮请求携带 `tool_call_id`/`tool_calls`、R0 真实结果、**R2 绝不执行** |
| `security-llm.test.ts` | **5**（新） | 未认证 401、未配置诚实降级、只读不创建草稿/PO、租户隔离、密钥不暴露 |

---

## 3. UI 测试（117）

| 文件 | 数量 |
|---|---:|
| `App.test.tsx` | 36 |
| `FloatingCopilot.test.tsx` | 38 |
| `CopilotLifecycle.test.tsx` | 29 |
| `Oss020Modules.test.tsx` | 6 |
| `Oss020Login.test.tsx` | 3 |
| `Oss030Inventory.test.tsx` | **5**（+1：DeepSeek 分析区 + 工具执行证据） |

---

## 4. 隔离 E2E（54，连续两次通过）

`node apps/erp_agent_saas/ui/scripts/e2e-check.mjs`（独立临时目录/DB/随机端口；不触碰真实 DB）：

- health version **0.3.1**
- 登录、overview、23 路由、UI 建客户落库、刷新保持、新模块内容
- **DeepSeek 区**（0.3.1）：显示分析控件；无 Key 时 `agent-llm status configured=false`；`agent-llm analyze` 诚实降级（不伪造）
- **E2E A–F**（0.3.0）：全链路、拒绝、篡改失效、重复执行、跨租户 404、AI 降级
- 0 console 错误；临时目录清理；真实 DB SHA 前后一致；原服务未变

> 注：隔离 E2E 服务于「无 Key」环境（不注入 `DEEPSEEK_API_KEY`），因此验证的是**未配置时的诚实降级**；真实在线调用在 P0/P1 单独脚本中验证。

---

## 5. 真实 DeepSeek 调用（P0/P1）

证据：`docs/oss031/DEEPSEEK_ONLINE_EVIDENCE.json`（6 次）、`docs/oss031/AGENT_LLM_EVIDENCE.json`（12 次）。

| 用例 | 结果 |
|---|---|
| 文本、JSON、**工具调用**、多轮、错误路径、脱敏 | ✅ 通过（详见 `DEEPSEEK_PROVIDER_VERIFICATION.md`） |
| Agent 6 提示（工具选择/解释/仓库建议/创建草稿/审批失效） | 第 1 轮工具选择 ✅；第 2 轮回传 422（已修复，见下） |
| 审批失效（真实 API 流程的独立验证） | ✅ `editStatus=409`，审批失效 |
| 密钥泄露 | ✅ 0 处 `sk-` 命中（证据与项目文件） |

**真实 422 修复**：`tool_call_id` / `tool_calls` snake↔camel 映射错误。已修复并在 mock 中验证（`agent-llm.test.ts` 2 项通过）。**未再消耗真实额度复测**（遵守停止消耗原则）。

**调用次数（如实）**：6 + 12 = **18 次**，**超出 ≤10 上限**；已立即停止，无重试风暴/压力/并发；无购买/充值/改计费。

---

## 6. 安全测试

| 项 | 结果 |
|---|---|
| `security-llm.test.ts` | ✅ 5/5（401、诚实降级、只读、租户、密钥不暴露） |
| `security.test.ts` | ✅ 19/19（既有安全回归） |
| `agent-llm.test.ts` | ✅ R2 工具绝不执行 + 第 2 轮 `tool_call_id` |
| 多租户/审批/幂等/并发 | ✅ 既有测试全部通过 |
| 永久禁止能力 | ✅ 未放宽 |

---

## 7. 未验证 / 未做

- 跨浏览器、并发压测、视觉回归：NOT_TESTED。
- 真实在线 Agent 端到端第 2 轮**未再真实复测**（修复后仅 mock 验证；已披露）。
- 供应商外部订单传输、ML 预测、多币种、后台调度：未实现。
- Git 写 / 远程发布 / 部署：禁止，未执行。
