# OSS 0.3.0 — 测试报告 / TEST_REPORT

| 字段 | 值 |
|---|---|
| 任务 | `DSH-ERP-AGENT-SAAS-V030-MILESTONE-001` |
| 日期 | 2026-12-14 |
| 版本 | 0.3.0 |
| **合计** | **后端 137 + UI 116 + 隔离 E2E 51 = 304 项通过** |

---

## 1. 总体结果（本次执行）

| 检查 | 命令 | 结果 |
|---|---|---|
| 后端 TypeScript | `cd apps\erp_agent_saas\server && npx tsc --noEmit -p tsconfig.json` | ✅ 0 错误 |
| 后端测试 | `cd server && npx vitest run` | ✅ **137 / 137**（8 文件） |
| UI TypeScript | `cd apps\erp_agent_saas\ui && npx tsc --noEmit -p tsconfig.json` | ✅ 0 错误 |
| UI 测试 | `cd ui && npx vitest run` | ✅ **116 / 116**（6 文件） |
| 隔离 E2E | `node apps\erp_agent_saas\ui\scripts\e2e-check.mjs` | ✅ **51 / 51**，0 console 错误（可重复） |
| 后端构建 | `cd server && npm run build` | ✅ `dist/index.js` |
| UI 构建 | `cd ui && npm run build` | ✅ `ui/dist` |
| 迁移 | 临时库 `migrate` ×2 | ✅ 001–005 幂等；表 41 |
| 全新安装 / 0.1.0→0.3.0 升级 | `migrations.test.ts` | ✅ |

---

## 2. 后端测试（137，8 文件）

| 文件 | 数量 | 覆盖 |
|---|---:|---|
| `inventory-engine.test.ts` | **27**（新增） | 纯补货引擎：可用量、安全库存、最小采购量、包装倍数、取整、预测/规则降级、风险判定、在途/供货周期、来源标注、缺失/异常数据、定价不伪造、草稿明细、审批摘要确定性 |
| `inventory-intelligence.test.ts` | **19**（新增） | P0 风险分析+筛选、P1 补货建议+策略配置改变计算+RBAC、P2 草稿创建/编辑/取消/幂等/校验/缺价、E2E A 全链路、E2E B 拒绝、E2E C 参数篡改失效、E2E D 重复执行、E2E E 多租户、RBAC、Agent 场景/工具、Agent 运行时（拒绝/批准） |
| `api.test.ts` | 22 | v0.1 回归（认证/RBAC/租户/校验/销售→库存→审计/负库存/Agent/审批/Copilot） |
| `security.test.ts` | 19 | 简单登录、生产凭据守卫、router-level RBAC、改密/限流/撤销、审计链篡改/截断 |
| `modules.test.ts` | 26 | 生产（含取消冲回 5 项）、HR、报表、自动化、通知、搜索、AI 降级 |
| `migrations.test.ts` | 5 | 001–005 幂等、默认 env 全新安装、seed 幂等、服务启动 health=0.3.0、0.1.0→0.3.0 升级（表 41） |
| `agent-recovery.test.ts` | 3 | 崩溃恢复、router 403 |
| `deepseek.test.ts` | 16 | DeepSeek Mock HTTP 协议测试（无在线调用） |

---

## 3. UI 测试（116）

| 文件 | 数量 | 覆盖 |
|---|---:|---|
| `App.test.tsx` | **36** | 含新增 `inventory-intelligence` 路由遍历与标题断言 |
| `Oss030Inventory.test.tsx` | **4**（新增） | 真实风险分析渲染、4 个 tabs、补货依据抽屉（来源标注）、采购草稿列表 |
| `FloatingCopilot.test.tsx` | 38 | 保留 |
| `CopilotLifecycle.test.tsx` | 29 | 保留 |
| `Oss020Modules.test.tsx` | 6 | 保留 |
| `Oss020Login.test.tsx` | 3 | 保留（简单登录） |

---

## 4. 隔离 E2E（51，连续两次通过）

`node apps/erp_agent_saas/ui/scripts/e2e-check.mjs`（临时目录/DB/随机端口，不触碰真实 DB）：

- health version 0.3.0；未登录登录页；演示账号登录；token；overview KPI
- **23 条路由**渲染（含 `inventory-intelligence`）
- UI 建客户落库；刷新会话保持
- 新模块真实内容（含 `#/inventory-intelligence`）
- **E2E A**：draft → approval → execute 创建本地采购单草稿（status=draft，未发送）
- **E2E B**：审批拒绝 → 不执行
- **E2E C**：审批后编辑 → 审批失效
- **E2E D**：重复并发执行 → 仅 1 张采购单
- **E2E E**：跨租户草稿读/执行 → 404
- **E2E F**：未配置模型 → AI 诚实降级（无伪造 LLM 成功）
- 0 console 错误；临时目录清理；真实 DB SHA 前后一致；原服务未变

---

## 5. 数据库迁移验证

- `005_inventory_intelligence.sql`：新增 `inventory_procurement_policies`、`inventory_purchase_drafts`、`inventory_purchase_draft_items`；表 38 → **41**。
- 001–005 幂等（重复 migrate 无新增）；事务回滚；不修改既有表。
- 0.1.0→0.3.0 升级测试：用户 id/租户/角色/密码哈希保留，`must_change_password=0`，表 41，迁移记录 001–005。
- 真实业务库未执行迁移/seed/reset（真实 DB SHA 前后一致）。

---

## 6. 安全测试结果

| 类别 | 结果 |
|---|---|
| 多租户（草稿读/编辑/取消/执行/跨租户 supplier/product、风险数据） | ✅ 404 / 0 |
| 角色权限（读 read:all；写 write:orders；审批 write:approvals；策略 write:stock） | ✅ 403 生效 |
| 越权 ID 访问 | ✅ 404 |
| 审批绕过（未审批执行 / 拒绝后执行 / 参数篡改） | ✅ 拒绝 |
| 重复执行 / 并发执行 | ✅ 幂等，仅 1 张采购单 |
| 恶意参数（负数量/零数量/重复产品/未知产品/超长） | ✅ 400/404 |
| 禁止工具（payment 等） | ✅ 仍在 forbidden 列表 |
| 审计链完整性 | ✅ 篡改/截断检测通过 |
| 生产凭据守卫、简单登录策略 | ✅ 保持 |

---

## 7. DeepSeek 真实在线调用

- **NOT_TESTED**（环境中无可用 API Key；未产生任何费用）。
- Mock 协议测试 16/16 保持通过；`/api/ai/analyze` 未配置时诚实降级（`mode:rule`）。
- 未虚构在线调用成功。

---

## 8. 未验证 / 未做

- 跨浏览器、并发压测、视觉回归：NOT_TESTED。
- 真实供应商外部订单传输：未实现（边界）。
- 统计/ML 需求预测：未实现（规则型）。
- 真实 DeepSeek 在线调用：NOT_TESTED。
- Git 写 / 远程发布 / 部署：本轮禁止，未执行。
