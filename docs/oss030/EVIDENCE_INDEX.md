# OSS 0.3.0 — 证据索引 / EVIDENCE_INDEX

| 字段 | 值 |
|---|---|
| 任务 | `DSH-ERP-AGENT-SAAS-V030-MILESTONE-001` |
| 版本 | 0.3.0 |
| 日期 | 2026-12-14 22:48 – 23:00 CST |

---

## 1. 关键文件 SHA-256（修复后）

| 文件 | SHA-256（前 24 位） |
|---|---|
| `apps/erp_agent_saas/server/src/inventory/replenishment.ts` | `080C43AD789D0342DAB5A2B8…` |
| `apps/erp_agent_saas/server/src/inventory/service.ts` | `AC5B5C7AD07C4AE111B8A0E5…` |
| `apps/erp_agent_saas/server/src/inventory/purchase-drafts.ts` | `1F679331F683AAE5E694B3C9…` |
| `apps/erp_agent_saas/server/src/routes/inventory-intelligence.ts` | `B52D137E6CA96F978C32C4BD…` |
| `apps/erp_agent_saas/server/migrations/005_inventory_intelligence.sql` | `0693312C30F1D3D98A694393…` |
| `apps/erp_agent_saas/server/src/agent/tools.ts` | `4DCE3F5F0C0891DA62393E30…` |
| `apps/erp_agent_saas/server/src/agent/runtime.ts` | `F97608978E36C2B948DA1C8E…` |
| `apps/erp_agent_saas/server/src/routes/approvals.ts` | `70BFEF8DB26C62588AA6856A…` |
| `apps/erp_agent_saas/server/src/routes/meta.ts` | `6624B0B4D72D95658B47C24C…` |
| `apps/erp_agent_saas/ui/src/pages/erp/InventoryIntelligencePage.tsx` | `CD50A9A32854F8E502F1F5B8…` |
| `apps/erp_agent_saas/ui/src/lib/api.ts` | `9870647AD7EBD72493D08FE2…` |
| `apps/erp_agent_saas/ui/src/App.tsx` | `672F45D52A922FF6BA78CC32…` |
| `apps/erp_agent_saas/ui/src/lib/nav.ts` | `F9E1EA47B9C4B59C881CFB14…` |
| `apps/erp_agent_saas/ui/scripts/e2e-check.mjs` | `CFCDF2990140F50A52144E92…` |
| `apps/erp_agent_saas/server/package.json` | `058598A089A7D5356B71C1B0…` |
| `apps/erp_agent_saas/ui/package.json` | `5006FF70A4FC288001DEAFB3…` |

## 2. RC 包

| 项 | 值 |
|---|---|
| 文件 | `release/ERP-Agent-SaaS-v0.3.0-rc.tar.gz` |
| 大小 | 404,537 bytes（0.39 MB），159 entries |
| SHA-256 | `550786EDD8561CCF8A3F319A8B29E170E9EE4DB0AFEDB732940AA9FFDCFF1D83` |
| 校验文件 | `release/SHA256SUMS.txt` |
| 排除 | node_modules / dist / *.db* / bootstrap-credentials / .env（已验证 0 命中） |

## 3. 测试命令与结果

| 命令 | 结果 |
|---|---|
| `cd server && npx tsc --noEmit -p tsconfig.json` | 0 错误 |
| `cd server && npx vitest run` | **137 / 137**（8 文件） |
| `cd ui && npx tsc --noEmit -p tsconfig.json` | 0 错误 |
| `cd ui && npx vitest run` | **116 / 116**（6 文件） |
| `node apps/erp_agent_saas/ui/scripts/e2e-check.mjs` | **51 / 51**（隔离，0 console 错误，两次） |
| `cd server && npm run build` / `cd ui && npm run build` | 成功 |
| `node dist/index.js migrate`（临时库 ×2） | 幂等 001–005；表 41 |

## 4. 真实数据库 / 环境安全

- 真实 DB SHA-256 前后一致：`2E96884C16791C7D4BDE90A6DB2C9DA33C2A2AAB3E52088ADC148C368552A423`（未修改）。
- 原服务 PID 未变：API 8787 = 19504、UI 5180 = 10456（未重启、未被 E2E 触碰）。
- 隔离 E2E 临时目录已清理（0 残留）；临时调试脚本已清理。
- Git：HEAD `0ccbe60`、tag `v0.2.1` 未变；**未执行任何 Git 写操作**（工作区修改为 v0.3.0 源码，未提交）。
- 未执行远程/GitHub 操作、部署、在线 LLM 调用；未使用 Codex；未修改系统配置。

## 5. 未验证 / 未做

| 项 | 状态 |
|---|---|
| DeepSeek 真实在线调用 | NOT_TESTED（无 Key） |
| 跨浏览器 / 压测 / 视觉回归 | NOT_TESTED |
| 供应商外部订单传输 | 未实现 |
| 统计/ML 需求预测 | 未实现（规则型） |
| 多币种/退款/贷项/后台调度 | 未实现 |
| Git 提交/标签/推送/Release | 未执行（禁止） |

## 6. 报告清单

- `docs/oss030/BASELINE_AUDIT.md`
- `docs/oss030/INVENTORY_INTELLIGENCE.md`
- `docs/oss030/API_INVENTORY_INTELLIGENCE.md`
- `docs/oss030/TEST_REPORT.md`
- `docs/oss030/RELEASE_CANDIDATE.md`
- `docs/oss030/MILESTONE_SUMMARY.md`
- `docs/oss030/EVIDENCE_INDEX.md`
- 根目录：`README.md`、`CHANGELOG.md`、`SECURITY.md`
