# OSS 0.3.0 — 里程碑总结 / MILESTONE_SUMMARY

| 字段 | 值 |
|---|---|
| 任务 | `DSH-ERP-AGENT-SAAS-V030-MILESTONE-001` |
| 日期 | 2026-12-14 |
| 基线 | v0.2.1（`0ccbe60`，tag `v0.2.1`） |
| 最终版本 | **0.3.0** |
| 执行引擎 | DeepSeek Harness（DSH） |
| **最终裁决** | **PASS_WITH_RESERVATIONS**（见 §8） |

---

## 1. 一句话结论

本里程碑实现了真实可运行的 **Inventory Intelligence Agent**：
真实库存读取 → 风险分析 → 可解释补货计算 → 采购草稿 → 人工审批 → 授权执行 → 结果验证 → 审计追踪，
前后端 + Agent Runtime + 迁移 + 测试 + 文档闭环完成；真实 DeepSeek 在线调用因无 Key 仍为 NOT_TESTED。

---

## 2. 已实现功能（按任务 P0/P1/P2/P3）

| 目标 | 实现 | 证据 |
|---|---|---|
| **P0** 库存智能分析 | `GET /api/inventory/intelligence/risk`（租户读取 stock_balances/products/warehouses/在途/需求；缺货/低库存/积压/正常/未知；仓库/分类/风险筛选；数据来源+统计时间+依据） | `inventory-intelligence.test.ts` P0 2 项 + E2E |
| **P1** 补货计算引擎 | `server/src/inventory/replenishment.ts` 纯函数：可用量/净需求/取整/最低采购量/包装倍数/安全库存/在途/供货周期；来源标注（已验证/缺失/假设/配置）；无历史降级规则型 | `inventory-engine.test.ts` 27 项 |
| **P2** 采购建议与草稿 | `inventory_purchase_drafts`+items；创建/编辑/取消/幂等；供应商/物料/仓库/数量/价格校验；缺价"待询价"不伪造 | `inventory-intelligence.test.ts` P2 4 项 |
| **P3** 审批与授权执行 | `approvals` 绑定 tool+args_digest（草稿/供应商/明细/数量/单价/币种/合计/租户）；参数变化审批失效；幂等/并发/状态机/结果验证/审计；仅创建本地采购单草稿（不发送供应商、不改库存） | E2E A–E + Agent 运行时测试 |
| **Agent Runtime** | 4 新工具（analyze_risk R0、compute_replenishment R0、create_purchase_draft R2、execute_purchase_draft R2）+ 场景 `inventory-intelligence`；保留白名单/schema/审批/幂等/恢复/禁止能力 | `tools.ts`、`runtime.ts`、测试 |
| **UI/UX** | `#/inventory-intelligence` 工作区：风险 KPI、风险/补货表、依据详情抽屉（来源标注）、草稿编辑、审批/执行、结果验证、审计入口；加载/空/错误/403 状态 | `Oss030Inventory.test.tsx` 4 项 + E2E 路由 |
| **多租户/安全** | 全部按租户过滤；跨租户 404；角色校验；保留 v0.2.1 简单登录/生产守卫 | 安全测试 + E2E E |
| **数据库迁移** | `005_inventory_intelligence.sql`（+3 表，表 38→41）；幂等；兼容 v0.2.1 | `migrations.test.ts` |
| **文档** | README(中/英)、CHANGELOG、API 增量、计算规则、Agent 工具、安全、测试报告、里程碑、边界 | 见 `EVIDENCE_INDEX` |

---

## 3. 未完成 / 限制（如实）

| 项 | 状态 |
|---|---|
| DeepSeek 真实在线调用 | **NOT_TESTED**（无 API Key，未产生费用；Mock 16/16 保持通过） |
| 统计/ML 需求预测 | 未实现；历史不足时规则型（已披露） |
| 供应商报价表 / 真实报价 | 未实现；缺价=待询价，不伪造 |
| 向供应商发送外部订单（EDI/邮件） | **未实现**；执行仅创建本地采购单草稿（已披露） |
| 多币种 | 未实现（CNY） |
| 跨浏览器/并发压测/视觉回归 | NOT_TESTED |
| 后台调度器 | 未实现（沿用 v0.2.x） |
| Git 写 / 远程发布 / 部署 | **本轮禁止，未执行** |

---

## 4. 测试结果

| 项 | 结果 |
|---|---|
| 后端 TypeScript | 0 错误 |
| 后端测试 | **137 / 137**（8 文件；新增 27 引擎 + 19 库存集成） |
| UI TypeScript | 0 错误 |
| UI 测试 | **116 / 116**（6 文件；新增 4 页测试 + 1 App 路由） |
| 隔离 E2E | **51 / 51**，0 console 错误（两次） |
| 构建 | server + ui 成功 |
| 迁移幂等/全新安装/升级 | 通过（表 41） |

---

## 5. 文件变更清单（本轮新增/修改）

**新增**
- `server/migrations/005_inventory_intelligence.sql`
- `server/src/inventory/replenishment.ts`（纯计算引擎）
- `server/src/inventory/service.ts`（数据汇总与风险分析）
- `server/src/inventory/purchase-drafts.ts`（草稿状态机/审批/执行）
- `server/src/routes/inventory-intelligence.ts`（API）
- `server/src/test/inventory-engine.test.ts`（27）
- `server/src/test/inventory-intelligence.test.ts`（19）
- `ui/src/pages/erp/InventoryIntelligencePage.tsx`
- `ui/src/Oss030Inventory.test.tsx`（4）
- `docs/oss030/{BASELINE_AUDIT,INVENTORY_INTELLIGENCE,API_INVENTORY_INTELLIGENCE,TEST_REPORT,MILESTONE_SUMMARY,RELEASE_CANDIDATE}.md`
- 本地 RC 包（见 §7）

**修改**
- `server/src/index.ts`（注册新路由）
- `server/src/agent/tools.ts`（+4 工具）
- `server/src/agent/runtime.ts`（+1 场景、resolveStepArgs）
- `server/src/routes/approvals.ts`（审批决定同步草稿状态）
- `server/src/routes/meta.ts`（版本 0.3.0 + implemented/notImplemented）
- `server/package.json`、`ui/package.json`（版本 0.3.0）
- `server/src/test/migrations.test.ts`（005/41 表/0.3.0 升级）
- `ui/src/lib/api.ts`（inventoryIntelligenceApi + 类型）
- `ui/src/lib/nav.ts`、`ui/src/App.tsx`（新页面/路由）
- `ui/src/test/harness.ts`（新端点 mock + 版本）
- `ui/src/App.test.tsx`（新路由遍历/标题）
- `ui/scripts/e2e-check.mjs`（23 路由 + E2E A–F + version 0.3.0）
- `README.md`、`CHANGELOG.md`、`SECURITY.md`

---

## 6. 安全回归

- 多租户：草稿读/编辑/取消/执行、跨租户 supplier/product 均 404；风险数据不跨租户。
- RBAC：`read:all` / `write:orders` / `write:approvals` / `write:stock` 生效（403）。
- 审批：未审批/拒绝/参数篡改均不可执行；`args_digest` 一次性校验。
- 幂等/并发：重复执行仅 1 张 PO；并发执行仅 1 成功。
- 禁止工具：permanent-forbidden 列表保持不变。
- 审计链：篡改/截断检测通过。
- v0.2.1 简单登录策略与生产凭据守卫未被削弱。
- **未发生任何越权操作**（未 Git 写、未远程发布、未部署、未碰真实业务数据）。

---

## 7. 本地运行方式与 RC 包

```bash
# 后端
cd apps/erp_agent_saas/server && npm install && npm run build
node dist/index.js migrate && node dist/index.js seed
node dist/index.js                      # API http://127.0.0.1:8787
# 前端
cd apps/erp_agent_saas/ui && npm install && npm run build
npx vite preview --host 127.0.0.1 --port 5180 --strictPort
```
打开 `http://127.0.0.1:5180/#/inventory-intelligence`（演示账号 `admin@northwind.local / admin12345`，仅本地）。

**RC 包**：`release/ERP-Agent-SaaS-v0.3.0-rc.tar.gz`（源码 + 迁移 + 测试 + 文档；不含 node_modules/dist/数据库/密钥）
+ `release/SHA256SUMS.txt`（完整性校验）。
SHA-256: `550786EDD8561CCF8A3F319A8B29E170E9EE4DB0AFEDB732940AA9FFDCFF1D83`（0.39 MB，159 entries）。

---

## 8. 最终裁决

**PASS_WITH_RESERVATIONS**

- 必要的验收项目均已完成：完整可运行工作区、真实库存读取、可解释补货、采购草稿持久化、审批绑定、授权执行、结果/审计、多租户/权限测试、Agent 失败/恢复测试、UI/API/DB 集成、v0.2.1 升级兼容、类型检查/测试/构建、隔离 E2E、中英文档、本地 RC。
- 保留项（均明确披露，不影响核心安全与正确性）：
  1. DeepSeek 真实在线调用 **NOT_TESTED**（无 Key；Mock 协议通过）；
  2. 无 ML 需求预测（规则型）；
  3. 无供应商外部订单传输（仅本地采购单草稿）；
  4. 跨浏览器/压测/视觉回归 NOT_TESTED；
  5. 多币种/退款/贷项/后台调度未实现。
- 未发现 P0/P1 安全缺陷；无越权操作。

