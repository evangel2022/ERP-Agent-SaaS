# OSS 0.3.2 — 证据索引 / EVIDENCE_INDEX

| 字段 | 值 |
|---|---|
| 任务 | `DSH-ERP-AGENT-SAAS-V032-MILESTONE-001` |
| 版本 | 0.3.2 |
| 日期 | 2026-12-14 |
| 真实 DeepSeek 调用 | **0 次**（本次未授权；全部 mock） |

---

## 1. 文档索引

| 文件 | 内容 |
|---|---|
| `docs/oss032/MILESTONE_SUMMARY.md` | 里程碑总结 + 事故披露 |
| `docs/oss032/TEST_REPORT.md` | 测试报告（192/118/54） |
| `docs/oss032/PERF_REPORT.md` | 性能 P50/P95 |
| `docs/oss032/PROCUREMENT_WORKFLOW.md` | 采购工作流与供应商报价 |
| `docs/oss032/AGENT_PROTOCOL.md` | Agent 多轮工具调用协议 |
| `docs/oss032/RELEASE_CANDIDATE.md` | CANDIDATE |
| `docs/oss032/PERF_BENCHMARK.json` | API 基准原始数据 |
| `docs/oss032/PERF_UI.json` | 页面加载原始数据 |

## 2. 测试结果

| 命令 | 结果 |
|---|---|
| `cd server && npx tsc --noEmit -p tsconfig.json` | 0 错误 |
| `cd server && npx vitest run` | **192 / 192**（14 文件） |
| `cd ui && npx tsc --noEmit -p tsconfig.json` | 0 错误 |
| `cd ui && npx vitest run` | **118 / 118**（6 文件） |
| `node ui/scripts/e2e-check.mjs`（Chrome） | **54 / 54** |
| `node ui/scripts/e2e-check.mjs`（Edge） | **54 / 54** |
| `node server/scripts/perf-benchmark.mjs` | 成功（数据 JSON） |
| `node ui/scripts/perf-ui.mjs` | 成功（数据 JSON） |

## 3. 新增测试文件

| 文件 | 数量 | 覆盖 |
|---|---:|---|
| `server/src/test/agent-protocol.test.ts` | 17 | P0 协议 A–L |
| `server/src/test/agent-llm-multiturn.test.ts` | 10 | P0 多轮 + P1 恢复 + P6 隔离 |
| `server/src/test/procurement-workflow.test.ts` | 10 | P2 采购/审批一致性 |
| `server/src/test/supplier-quotes.test.ts` | 5 | P3 供应商报价 |
| `ui/src/Oss030Inventory.test.tsx` | +1 | LLM 错误状态 |

## 4. 关键结论对应证据

| 结论 | 证据 |
|---|---|
| 多轮协议 A–L 通过 | `agent-protocol.test.ts` 17/17 |
| round-limit/超时/500 显式失败 | `agent-llm-multiturn.test.ts` |
| 采购审批绑定/失效/并发/幂等 | `procurement-workflow.test.ts` |
| 供应商报价（待询价，不虚构） | `supplier-quotes.test.ts` + 迁移 006 |
| 浏览器 Chromium/Edge | E2E 54/54 |
| 性能 P50/P95 | `PERF_BENCHMARK.json` / `PERF_UI.json` |
| 真实 DB 已恢复 | 41 表 / 001–005 / 9 审计 / 链校验 `chainOk=true` |
| 测试隔离防护 | `db/client.ts` VITEST 守卫 + 192 项测试通过 |
| 真实 API 0 次 | 无真实调用脚本执行；`docs/oss031/` 为 0.3.1 记录 |

## 5. 事故

- 真实 DB 测试污染 → 已恢复（详见 `MILESTONE_SUMMARY.md` §7）。
- 当前真实 DB：41 表/001–005；API 启动前向应用 006（空 `supplier_quotes`）。
