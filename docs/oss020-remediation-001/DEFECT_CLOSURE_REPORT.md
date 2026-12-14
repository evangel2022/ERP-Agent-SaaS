# OSS 0.2.1 — 缺陷关闭报告 / DEFECT_CLOSURE_REPORT

| 字段 | 值 |
|---|---|
| 任务 | `OSS020-REMEDIATION-001` |
| 日期 | 2026-12-14 |
| 来源 | `docs/oss020-verification-001/DEFECT_REGISTER.md` |

以下逐项给出：修复前状态、修复后源码位置、测试、状态。

---

## DEF-01 [原 P1 · CONFIRMED] 默认凭据与"已移除/强制改密"声明矛盾

- **修复前**：`config.ts` 默认 `admin12345`/`demo12345` 且 `FORCE_PASSWORD_CHANGE` 默认 0；但 MILESTONE_SUMMARY/TEST_REPORT 声称"已彻底移除默认密码/强制改密"；`security.test.ts` 用 env 覆盖"证明"旧口令失效。
- **产品决策（本次任务书 §2.1 / §14.1）**：采用**简单登录**策略——本地演示默认凭据保留并明确标注；**不要求首次强制改密**；生产环境明确边界。
- **修复后源码**：
  - `server/src/config.ts`：`adminPassword`/`demoPassword` 默认演示值 + `mode` + `usingDefaultCredentials`；`FORCE_PASSWORD_CHANGE` 默认 0。
  - `server/src/lib/credential-guard.ts` **新增**：`checkProductionCredentialGuard()`——`DEPLOYMENT_MODE=production`（或 `APP_ENV=production`）且仍用公开演示凭据 → 拒绝启动。
  - `server/src/index.ts`：启动前调用守卫，失败 `process.exit(1)`。
  - `server/src/http.ts`：移除 `mustChangePassword` 业务门禁（不再 `403 PASSWORD_CHANGE_REQUIRED`）。
  - `ui/src/pages/LoginPage.tsx`：简单登录 + 演示账号表（标注本地演示/生产要求）；无强制改密步骤。
  - `ui/src/App.tsx`：移除 `mustChangePassword` 丢弃会话逻辑。
- **测试**：`security.test.ts`（19）覆盖 默认账号登录、错误密码 401、scrypt 哈希、生产守卫三种情形；`migrations.test.ts` 默认 env 全新安装（8 用户、must=0、无明文哈希）。
- **状态**：**CLOSED**（按产品决策；不再是缺陷）。

## DEF-02 [原 P1 · CONFIRMED] `route.perm` 未在 router 执行

- **修复前**：`http.ts` 只存 `perm`，不执行；`GET /api/agent/scenarios` 对 `warehouse` 返回 200。
- **修复后源码**：`server/src/http.ts` 路由匹配后：
  ```ts
  if (matched.route.perm && !matched.route.public) {
    if (!session) throw unauthorized(...);
    if (!hasPermission(session.role, matched.route.perm)) throw forbidden(...);
  }
  ```
- **测试**：`security.test.ts` "router-level RBAC"：warehouse → 403、admin/agent_operator → 200、未认证 → 401、warehouse 写发票 → 403；`agent-recovery.test.ts` 模块级验证 403。
- **状态**：**CLOSED**。

## DEF-03 [原 P2 · CONFIRMED] 工单取消不恢复已领料库存

- **修复前**：cancel 只置 `cancelled`；实测 300→298→298。
- **修复后源码**：`server/src/routes/production.ts` `POST /api/production/orders/:id/cancel`：
  1. 短事务 CAS：`UPDATE work_orders ... AND status = ?`（只允许 draft/released/in_progress→cancelled）；
  2. 逐条 `work_order_issues` 记录调用 `applyStockMovement(delta:+qty, kind:"return", reference:"wo:<id>:cancel")`（原 issue 流水保留不改）；
  3. 失败时补偿已冲回流水并恢复原状态；
  4. 成功后把 `work_order_materials.issued_qty` 归零（`MAX(0, issued_qty - qty)`）；
  5. 审计 `PRODUCTION_ORDER_CANCELLED` 记录 reversedIssues/reversedQty。
  - 已完工工单仍 `409`（不可取消）。
- **测试**：`modules.test.ts` 新增 5 项：draft 取消、已领料取消（库存恢复 + return 流水引用 + 重复取消不再恢复）、多物料/部分领料取消、并发取消仅一次成功、已完工取消 409。全部通过。
- **状态**：**CLOSED**（300→298→**300**）。

## DEF-04 [原 P2 · CONFIRMED] 0.1.0 升级后不触发强制改密

- **修复前**：真实含义是"升级后仍可旧口令登录且无强制改密"（与当时文档矛盾）。
- **产品决策（§5）**：取消升级强制改密——保留原账号/ID/哈希/租户/角色，不强制改密。
- **修复后**：`http.ts` 无强制改密门禁；`002_security.sql` 的 `DEFAULT 0` 与策略一致。隔离升级测试（`migrations.test.ts`）确认：id/user/tenant/role/hash 保留、`must=0`、迁移链 001–004。
- **状态**：**CLOSED**（按产品决策）。

## DEF-05 [原 P3 · CONFIRMED] 表数量声明 28 → 实际 38

- **修复**：`MILESTONE_SUMMARY.md`、`DATABASE_SCHEMA_REVIEW.md` 等更正为 **38**（001=22 + 002=3 + 003=13）；迁移 004 仅加索引，表数仍 38。
- **测试/证据**：`migrations.test.ts` 断言升级后 `tables=38`。
- **状态**：**CLOSED**。

## DEF-06 [原 P3 · CONFIRMED] 页面数 27 → 实际 22

- **修复**：`UI_FUNCTION_MATRIX.md`、`README.md`（中英文）、`MILESTONE_SUMMARY.md`、`TEST_REPORT.md` 更正为 **22 页**（+4 导航分组）。
- **状态**：**CLOSED**。

## DEF-07 [原 P3 · CONFIRMED] package.json 版本 0.1.0

- **修复**：`server/package.json`、`ui/package.json`、`meta.ts`（`/api/health`、`/api/meta`）→ **0.2.1**；CHANGELOG 增加 `[0.2.1]`；`migrations.test.ts`、E2E 断言 0.2.1。
- **状态**：**CLOSED**。

## DEF-08 [原 P3 · CONFIRMED] 文档多处残留"无默认密码/强制改密/旧默认密码失效"

- **修复**：统一更新 `INSTALL_UPGRADE.md`、`MILESTONE_SUMMARY.md`、`RELEASE_CANDIDATE_CHECKLIST.md`、`SECURITY_AUDIT.md`、`SECURITY_GUIDE.md`、`TEST_REPORT.md`、`UI_FUNCTION_MATRIX.md`、`.env.example`、`SECURITY.md`、`README.md`、`CHANGELOG.md` 为简单登录 + 生产守卫。
- **验证**：grep 确认无残留"已彻底移除默认密码/首次登录强制改密/旧默认密码不再有效"矛盾表述（剩余"不强制改密"表述均正确）。
- **状态**：**CLOSED**。

## DEF-09 [原 P3 · CONFIRMED] E2E 会删除真实数据库

- **修复**：`ui/scripts/e2e-check.mjs` 完全重写：
  - 每次运行创建 `%TEMP%\erp-agent-saas-e2e\<run-id>\`（独立 `data/e2e.db`、`logs/`、chrome profile）；
  - 随机空闲端口（API / UI preview / CDP），`vite preview ... --bypass-lock`；
  - `Page.addScriptToEvaluateOnNewDocument` 注入 `window.__API_BASE__` 指向隔离 API；`http.ts` 支持运行时 `window.__API_BASE__`；
  - **fail-closed 清理**：只删除 `%TEMP%/erp-agent-saas-e2e/` 下、run-id 形状的目录，否则拒绝删除；
  - 不触碰 `server/data`、不停止/重启原 8787/5180 服务。
- **验证**：两次运行均 41/41；真实 DB SHA-256 前后一致；临时目录清理后为 0；原服务 PID 未变。
- **状态**：**CLOSED**。

---

## 附加修复

| 缺陷 | 处理 | 状态 |
|---|---|---|
| DEF-10 新模块表缺 tenant 索引 | `migrations/004_tenant_indexes.sql`（12 个索引，含子表父 FK 索引）；表数仍 38 | **CLOSED** |
| DEF-11 `recoverInterruptedRuns` 无直接测试 | `server/src/test/agent-recovery.test.ts`（3 项） | **CLOSED** |
| DEF-12 "全文搜索"实为 LIKE 子串 | 文档注明（能力边界，不新增 FTS 引擎） | **保留说明（INFO）** |
| DEF-13 限流按邮箱 | 文档说明（单账号锁定有效；未加 IP 维度） | **保留说明（INFO）** |

---

## 关闭汇总

| 状态 | 数量 |
|---|---:|
| CLOSED | DEF-01…DEF-11（11 项） |
| 保留为 INFO（能力边界，文档已说明） | DEF-12、DEF-13（及原 INFO-01…08） |
| BLOCKED | 0 |
