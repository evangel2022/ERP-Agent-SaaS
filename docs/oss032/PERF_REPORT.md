# OSS 0.3.2 — 性能报告 / PERF_REPORT

| 字段 | 值 |
|---|---|
| 日期 | 2026-12-14 |
| 环境 | 本地 Windows 11、Node v26、隔离临时 DB（`DB_PATH=temp`）、随机端口、`LLM_PROVIDER=none` |
| 脚本 | `apps/erp_agent_saas/server/scripts/perf-benchmark.mjs`、`apps/erp_agent_saas/ui/scripts/perf-ui.mjs` |
| 原始数据 | `docs/oss032/PERF_BENCHMARK.json`、`docs/oss032/PERF_UI.json` |
| 规模 | 受控小规模（每接口 10–20 样本；页面每页 3 次）；**非压力测试 / 非并发轰炸** |

---

## 1. API 响应时间（本地环回，毫秒）

| 接口 | 样本 | P50 | P95 | min | max |
|---|---:|---:|---:|---:|---:|
| 库存风险 API `GET /api/inventory/intelligence/risk` | 20 | 0.75 | 1.30 | 0.57 | 6.00 |
| 补货计算 `GET /api/inventory/intelligence/replenishment` | 20 | 0.67 | 0.89 | — | — |
| 采购草稿创建 `POST /api/inventory/drafts` | 20 | 1.99 | 2.81 | 1.76 | 7.42 |
| 审批请求 `POST /api/inventory/drafts/:id/request-approval` | 10 | 2.50 | 3.02 | 2.38 | 3.02 |
| 审批决策 `POST /api/approvals/:id/decide` | 10 | 2.10 | 2.97 | 1.87 | 2.97 |
| 草稿执行 `POST /api/inventory/drafts/:id/execute` | 10 | 3.27 | 4.77 | 2.91 | 4.77 |
| Agent run 详情轮询 `GET /api/agent/runs/:id` | 20 | 0.44 | 0.62 | 0.33 | 0.69 |

## 2. UI 页面加载（本地 page-load 到预期标题出现，毫秒）

| 页面 | 样本 | P50 | P95 |
|---|---:|---:|---:|
| `#/overview` 企业经营总览 | 3 | ~112 | ~112 |
| `#/inventory-intelligence` 库存智能分析 | 3 | ~110 | ~110 |
| `#/agent` Agent | 3 | ~110 | ~112 |
| `#/parties` 客户与供应商 | 3 | ~111 | ~113 |

## 3. 说明与限制

- 全部为本地环回、低并发、单进程、小数据集（7 产品 / 2 租户）测量；**不代表生产性能**。
- Agent 工具执行时间以 `inventory.analyze_risk` 等 R0 工具的 API 环节（库存风险 API）近似；真实 LLM 往返（网络 + 模型）未纳入（本次 0 次真实调用）。
- 未做长时间/并发压力、内存、磁盘 I/O 基准。
- 数据可重复：脚本使用隔离临时 DB + 随机端口，不触碰真实业务库。
