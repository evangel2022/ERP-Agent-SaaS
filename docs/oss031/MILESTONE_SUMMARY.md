# OSS 0.3.1 — 里程碑总结 / MILESTONE_SUMMARY

| 字段 | 值 |
|---|---|
| 任务 | `DSH-ERP-AGENT-SAAS-V031-MILESTONE-001` |
| 日期 | 2026-12-14 |
| 基线 | v0.3.0 未提交工作区（HEAD `0ccbe60`，tag `v0.2.1`） |
| 最终版本 | **0.3.1** |
| 执行引擎 | DeepSeek Harness（DSH） |
| **最终裁决** | **PASS_WITH_RESERVATIONS** |

---

## 1. 结论

本里程碑完成：v0.3.0 基线审计 → DeepSeek Provider 真实调用验证（含工具调用协议）→ Agent-LLM 端点与真实 DeepSeek 端到端 → UI 隔离实际运行验收 → 安全回归 → v0.3.1 版本、文档与本地 RC。

**保留项**：
1. **真实 DeepSeek 调用 18 次，超出任务书 ≤10 上限**（已如实披露并停止）；因此「P0/P1 全部在线复测通过」不能宣称。
2. 真实 422 修复后仅通过 mock 验证，未再真实复测（为遵守停止消耗原则）。
3. 跨浏览器/压测/视觉回归 NOT_TESTED；无 ML 预测/供应商外部下单/多币种/后台调度。

---

## 2. v0.3.0 基线审计

| 项 | 值 |
|---|---|
| HEAD | `0ccbe601f9c27c94341b3859fb4c4616467b1951`（tag `v0.2.1`；v0.3.0 未提交） |
| 工作区 | 17 个已跟踪文件被修改（v0.3.0 增量）；未覆盖，增量实施 |
| 运行服务 | API 8787（PID 19504）仍为 **v0.2.1** 代码；UI 5180（PID 10456） |
| 真实 DB | SHA-256 `2E96884C…A423` 未变 |
| 表 | 41（v0.3.0 迁移 005） |
| Provider | 文本补全 + 超时/重试/错误分类；**无工具调用/JSON 模式**；读 `LLM_API_KEY` 而非 `DEEPSEEK_API_KEY` |
| Agent Runtime | 确定性场景（无 LLM 规划） |
| 库存智能 API/补货引擎/采购草稿/审批摘要 | 已存在（v0.3.0） |
| UI | `#/inventory-intelligence` 存在，但无 DeepSeek 触发 |
| RC | `release/ERP-Agent-SaaS-v0.3.0-rc.tar.gz` SHA `550786ED…1D83` 存在 |

---

## 3. API Key 状态

- `DEEPSEEK_API_KEY`：**SET**（Windows 用户环境变量，35 字符）；当前进程继承为 NOT_SET。
- 通过子进程读取用户环境变量注入子进程 env 使用；**未修改系统/用户环境变量**；未打印/写入/提交密钥。
- 项目内 `.env` 不存在。

---

## 4. 真实 DeepSeek 调用

| 项 | 值 |
|---|---|
| 真实调用次数 | **18**（6 provider 验证 + 12 agent 端到端；**超出 ≤10 上限**，已停止） |
| 是否产生费用 | 使用现有 API 额度的小规模调用；未购买/充值/改计费；具体金额未知 |
| 验证结果 | 文本 ✅ / JSON ✅ / **工具调用** ✅ / 多轮 ✅ / 错误路径 ✅ / 脱敏 ✅ |
| 发现并修复 | 真实 **HTTP 422**：`tool_call_id`/`tool_calls` snake↔camel 映射错误（已修复 + 回归测试；mock 验证） |
| 证据 | `docs/oss031/DEEPSEEK_ONLINE_EVIDENCE.json`、`docs/oss031/AGENT_LLM_EVIDENCE.json`（均不含密钥） |

---

## 5. 已完成功能

| 目标 | 状态 |
|---|---|
| P0 Provider 真实验证 | ✅（超预算如实披露） |
| P1 Agent-LLM 端点 + 真实提示编排 | ✅（第 1 轮工具选择成功；422 已修复，mock 验证；未再真实复测） |
| P2 UI 隔离实际运行验收 | ✅ 隔离 E2E 54/54 两次；含 DeepSeek 区、未配置诚实降级、E2E A–F |
| P3 Agent 安全回归 | ✅ security-llm 5/5 + 既有安全测试 |
| P4 质量与测试 | ✅ 后端 150、UI 117、E2E 54；构建通过 |
| P5 版本与文档 | ✅ 0.3.1、README/CHANGELOG/SECURITY/.env/Provider 文档/测试报告/本总结/RC |
| 版本 0.3.1 | ✅ package.json / `/api/health` / `/api/meta` / 测试断言 |
| RC 包 | ✅ 见 §8 |

---

## 6. 变更文件清单

**新增**
- `server/scripts/deepseek-online-check.mjs`（真实 Provider 验证，≤10 预算逻辑）
- `server/scripts/agent-llm-e2e-check.mjs`（真实 Agent 端到端，隔离）
- `server/src/routes/agent-llm.ts`（`/api/agent/llm/status`、`/api/agent/llm/analyze`）
- `server/src/test/agent-llm.test.ts`（2）
- `server/src/test/security-llm.test.ts`（5）
- `ui/src/pages/erp/InventoryIntelligencePage.tsx`（DeepSeek 区）
- `docs/oss031/{DEEPSEEK_PROVIDER_VERIFICATION,TEST_REPORT,MILESTONE_SUMMARY,RELEASE_CANDIDATE,EVIDENCE_INDEX}.md`
- `docs/oss031/{DEEPSEEK_ONLINE_EVIDENCE,AGENT_LLM_EVIDENCE}.json`
- `release/ERP-Agent-SaaS-v0.3.1-rc.tar.gz` + `release/SHA256SUMS-v0.3.1.txt`

**修改**
- `server/src/config.ts`（`DEEPSEEK_API_KEY` 唯一来源；默认 512 输出）
- `server/src/llm/{types,deepseek}.ts`（工具调用/JSON 模式/wireMessages）
- `server/src/index.ts`（注册 agent-llm 路由）
- `server/src/routes/meta.ts`（版本 0.3.1）
- `server/src/test/{deepseek,migrations}.test.ts`
- `server/src/test/` 版本断言、`ui/src/test/harness.ts`
- `ui/src/lib/api.ts`（agentLlmApi）、`ui/src/Oss030Inventory.test.tsx`（+1）
- `ui/src/pages/erp/InventoryIntelligencePage.tsx`（DeepSeek 分析区）
- `ui/scripts/e2e-check.mjs`（version 0.3.1 + DeepSeek 验收 + 54 检查）
- `server/package.json`、`ui/package.json`
- `README.md`、`CHANGELOG.md`、`SECURITY.md`、`.env.example`

---

## 7. 安全回归

- 认证、RBAC（router + handler）、多租户、审批绑定、幂等/并发、审计链、永久禁止能力：既有测试全部通过（150）。
- 新增：`security-llm.test.ts`（未认证 401、未配置诚实降级、只读不创建草稿/PO、租户隔离、无密钥暴露）；`agent-llm.test.ts`（R2 不执行、tool_call_id 传递）。
- 未因接入真实 LLM 放松任何后端约束。
- API Key：仅服务端读取；未打印/未落盘/未提交；错误信息脱敏；status/usage 无密钥字段。

---

## 8. 本地 RC 包

- `release/ERP-Agent-SaaS-v0.3.1-rc.tar.gz`
- 校验：`release/SHA256SUMS-v0.3.1.txt`
- 内容：源码 + 迁移 + 测试 + 文档（不含 node_modules/dist/数据库/密钥/证据中的密钥）
- SHA-256：见 `docs/oss031/EVIDENCE_INDEX.md` 与 `release/SHA256SUMS-v0.3.1.txt`

---

## 9. 本地运行

```bash
cd apps/erp_agent_saas/server && npm install && npm run build
node dist/index.js migrate && node dist/index.js seed
$env:DEEPSEEK_API_KEY = "<你的 Key>"   # 仅该服务进程环境；不要写入仓库/文件
$env:LLM_PROVIDER = "deepseek"
node dist/index.js                      # 8787
cd ../ui && npm install && npm run build
npx vite preview --host 127.0.0.1 --port 5180 --strictPort
```
打开 `http://127.0.0.1:5180/#/inventory-intelligence`。

---

## 10. 是否越权

**无**。未执行 Git 写/远程发布/GitHub Release/部署；未修改系统或用户环境变量；未操作真实业务数据/生产 DB；未购买服务；未用 Codex；未输出密钥。

---

## 11. 最终裁决

**PASS_WITH_RESERVATIONS**

- 必要的实现与验证（Provider 真实调用、工具调用、Agent 端点、安全回归、UI 隔离验收、版本/文档/RC）已完成。
- 保留：
  1. 真实调用 18 次 > 10 上限（已披露并停止；不可宣称「预算内完成」）；
  2. 422 修复后未再真实复测（仅 mock 验证）；
  3. 跨浏览器/压测/视觉回归 NOT_TESTED；
  4. 无 ML 预测 / 无供应商外部下单 / 无多币种 / 无后台调度。
- 未发现 P0/P1 安全缺陷（在已完成测试范围内）；无越权操作。
