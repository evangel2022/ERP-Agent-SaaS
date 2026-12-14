# OSS 0.2.0 — 缺陷登记 / DEFECT_REGISTER

| 字段 | 值 |
|---|---|
| 审计编号 | `OSS020-VERIFICATION-001` |
| 日期 | 2026-12-14 |
| 状态标注 | CONFIRMED / SUSPECTED / NOT_TESTED |

---

## 汇总

| 级别 | 数量 | 说明 |
|---|---:|---|
| **P0** | **0**（存在 1 项与"声明"矛盾的严重缺陷归类为 P1，见 DEF-01） | 无未解决的跨租户/认证绕过/数据破坏 |
| **P1** | **2** | 默认凭据与"已移除"声明矛盾（安全声明失实）；`route.perm` 未执行导致低风险越权读取 |
| **P2** | **2** | 工单取消不恢复已领料库存；升级路径不触发强制改密（行为缺口） |
| **P3** | **5** | 表数量/页面数量/版本号/文档矛盾；tenant 索引缺失；recoverInterruptedRuns 缺测试；FTS 表述；限流按邮箱 |
| **INFO** | 6 | 能力边界与设计取舍 |

> 注：若"默认口令仍有效"被按安全口径判定为 P0，则 P0=1。本审计采用更保守的"P1 安全声明失实"归类，因为：该口令为**公开的本地演示默认值**（自 0.1.0 起已在 README 中公开），非隐藏后门；且报告另一处（SECURITY_AUDIT）已如实披露。但**最终裁决不因分级宽松而提高**（见 FINAL_VERDICT）。

---

## P1 — 高

### DEF-01 [P1 · CONFIRMED] 默认凭据与"已彻底移除/强制改密"声明矛盾

| 项 | 内容 |
|---|---|
| 文件 | `apps/erp_agent_saas/server/src/config.ts` L56-57、L61；`src/db/seed.ts` L79-80、L150-151；`docs/oss020/MILESTONE_SUMMARY.md` L15/L25；`docs/oss020/TEST_REPORT.md` L34/L109 |
| 实际行为 | 全新安装后 `admin@northwind.local / admin12345` 与 `sales@northwind.local / demo12345` 可登录，`mustChangePassword=false`，`must_change_password=0`；`FORCE_PASSWORD_CHANGE` 默认 `0` |
| 预期行为（按报告） | MILESTONE_SUMMARY：「彻底移除默认密码、强制改密」「无默认密码」；TEST_REPORT：「旧默认密码拒绝」 |
| 复现 | 隔离临时库 `migrate`+`seed`（无 env）→ POST `/api/auth/login {admin@northwind.local, admin12345}` → 200，`mustChangePassword:false` |
| 影响 | (1) 文档与实现不一致；(2) 公开仓库含弱默认口令（若公开部署即风险）；(3) `security.test.ts` 通过环境覆盖"证明"旧密码失效，属误导性测试；(4) 升级用户（001→002）`must_change_password=0`，旧默认口令继续有效 |
| 证据 | 隔离实例输出：`admin12345 login: OK mustChangePassword=False`；`demo12345 login: OK mustChangePassword=False`；`security.test.ts` L59-65 设 `ADMIN_PASSWORD=Test-Admin-Pass-0001`/`DEMO_PASSWORD=Test-Demo-Pass-0001`/`FORCE_PASSWORD_CHANGE=1` |
| 修复建议 | 二选一并统一所有文档：(a) 恢复移除默认口令 + 首启生成 + `must_change_password=1`；或 (b) 明确"本地演示默认口令"，删除/更正 MILESTONE_SUMMARY、TEST_REPORT、INSTALL_UPGRADE L61、RELEASE_CRITERIA L56 等"已移除/强制改密"表述；并让 `security.test.ts` 增加"默认安装无默认口令"的真实断言。 |

### DEF-02 [P1 · CONFIRMED] `route.perm` 未在 router 执行 → 低风险越权读取

| 项 | 内容 |
|---|---|
| 文件 | `server/src/http.ts` L54-56（存 perm，但 L151-188 的 handler 调用无权限检查）；`routes/agent.ts` L20 `{ perm: "run:agent" }` 无 handler 级 `requirePermission` |
| 实际行为 | `GET /api/agent/scenarios` 对任意已认证角色开放（实测 `warehouse` 无 `run:agent` 仍 200，返回 9 个场景） |
| 预期行为 | 路由级 perm 应被强制；无 `run:agent` 应 403 |
| 复现 | 以 warehouse 登录 → `GET /api/agent/scenarios` → 200，`scenarios=9` |
| 影响 | 场景清单泄露给任意登录用户（敏感度低）；**同时说明路由级权限声明整体不可依赖**（若将来有路由只在 opts 声明 perm 而忘写 handler 检查，将全开放） |
| 证据 | 实测输出 `result: ALLOWED scenarios=9 (route perm=run:agent not enforced)`；http.ts 无 `requirePermission` 引用 |
| 修复建议 | 在 `http.ts` 路由匹配后执行 `if (matched.route.perm && !hasPermission(session.role, matched.route.perm)) throw forbidden(...)`；或在 agent.ts 的 scenarios handler 加 `requirePermission(ctx.session!, "run:agent")`。 |

---

## P2 — 中

### DEF-03 [P2 · CONFIRMED] 工单取消不恢复已领料库存（库存账实不符）

| 项 | 内容 |
|---|---|
| 文件 | `server/src/routes/production.ts` `POST /api/production/orders/:id/cancel`（约 L797-820） |
| 实际行为 | 取消已 `released`/`in_progress` 的工单只置状态 `cancelled`，不归还已 issue 的物料；实测 `MAT-0002` 300→领料 2→298，取消后仍 298（应 300） |
| 预期行为 | 取消工单应冲回已领料（写 `stock_movements` kind `return` 或 `adjustment`），或明确禁止取消有已领料工单 |
| 复现 | 隔离库：建 BOM/工单 → release → issue 2 → cancel → 查 inventory `MAT-0002` 仍少 2 |
| 影响 | 已领料库存丢失（账实不符）；无自动恢复手段 |
| 证据 | 实测：`MAT-0002 before=300 afterIssue=298 afterCancel=298`；源码 cancel 无 `applyStockMovement` 调用 |
| 修复建议 | 在 cancel 事务内遍历 `work_order_materials` 中 `issued_qty>0` 的行，用 `applyStockMovement` 以 `delta=+issued_qty, kind='return', reference='wo:...'` 冲回；或将"有已领料"的工单取消设为 409。 |

### DEF-04 [P2 · CONFIRMED] 0.1.0 → 0.2.0 升级后不触发强制改密

| 项 | 内容 |
|---|---|
| 文件 | `migrations/002_security.sql`（`ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0`）；`docs/oss020/INSTALL_UPGRADE.md` L61/L68 声称强制改密 |
| 实际行为 | 升级后既有用户 `must_change_password=0`；旧 `admin12345` 哈希仍匹配、可直接登录，无强制改密 |
| 预期行为 | 报告称升级后"旧默认密码不再有效 → 强制改密" |
| 复现 | 隔离库模拟 001-only + 老用户 → 应用 002/003 → `must_change_password=0`，`admin12345` 匹配 true |
| 影响 | 升级用户的安全状态与文档不符 |
| 证据 | 隔离模拟输出：`AFTER upgrade: pre-existing 0.1.0 user -> {"must_change_password":0,...}`；`old password admin12345 still matches hash: true` |
| 修复建议 | 若安全设计为"升级强制改密"，应在 002 迁移中对既有用户置 `must_change_password=1`（或新增迁移）；否则更正文档。 |

---

## P3 — 低

### DEF-05 [P3 · CONFIRMED] 数据库表数量声明错误（28 vs 38）

- 文件：`docs/oss020/MILESTONE_SUMMARY.md` L96「22 → **28**（+6 模块表）」
- 实际：**38**（001=22 + 002=3 + 003=13）
- 影响：文档失实；`DATABASE_SCHEMA_REVIEW.md` 有精确核对表
- 修复建议：更正为 22 → 38（+16：002 的 3 + 003 的 13）

### DEF-06 [P3 · CONFIRMED] 页面总数声明错误（27 vs 22）

- 文件：`docs/oss020/UI_FUNCTION_MATRIX.md` L9「页面总数：27」
- 实际：nav 22 页面项（21 + notifications）；App 22 case
- 影响：文档失实（"26 pages" 疑似把 4 个分组当页面）
- 修复建议：更正为 22 页面（+4 分组），或重新统计口径

### DEF-07 [P3 · CONFIRMED] package.json 版本仍为 0.1.0

- 文件：`apps/erp_agent_saas/server/package.json`、`ui/package.json` 版本 0.1.0
- 实际：`/api/health`、`/api/meta`、CHANGELOG 均声称 0.2.0
- 影响：元数据不一致
- 修复建议：同步升级版本号

### DEF-08 [P3 · CONFIRMED] 文档多处残留"无默认密码/强制改密/旧默认密码失效"表述

- 文件：`INSTALL_UPGRADE.md` L61/L68；`RELEASE_CANDIDATE_CHECKLIST.md` L56；`MILESTONE_SUMMARY.md` L15/L25/L136；`.env.example` L36（"must change its…"）
- 影响：与实现/其他报告矛盾
- 修复建议：统一表述（参照 DEF-01）

### DEF-09 [P3 · CONFIRMED] `e2e-check.mjs` 会删除真实数据库 → 不可安全重跑

- 文件：`apps/erp_agent_saas/ui/scripts/e2e-check.mjs` L50-71 `resetLocalState()`：删除 `server/data/*.db*`、重新 migrate/seed、重启 API（硬编码 8787/5180）
- 影响：作为"可重复验收"命令会破坏生产/演示数据；TEST_REPORT 称 40/40 但审计无法安全复现（NOT_REPRODUCED）
- 修复建议：让脚本接受自定义 `--data-dir`/`--port` 或改用副本；默认不删主数据

### DEF-10 [P3 · CONFIRMED] 新模块表缺 `tenant_id` 索引

- 文件：`003_modules.sql`（boms/bom_items/work_orders/... 无 `tenant_id` 索引；`work_order_materials`/`work_order_issues` 无）
- 影响：规模增长时查询性能下降（非安全）
- 修复建议：为高频 `WHERE tenant_id=?` 表加索引

### DEF-11 [P3 · CONFIRMED] `recoverInterruptedRuns` 无直接测试

- 文件：`server/src/agent/runtime.ts` L228；测试目录无对应断言
- 影响：崩溃恢复路径仅靠代码审查，未自动化验证
- 修复建议：新增测试（模拟 running + active 步骤 + 已有 tool_call → 标 done）

### DEF-12 [P3 · INFO/CONFIRMED] "全文搜索"实为 LIKE 子串搜索

- 文件：`server/src/routes/search.ts`（`LIKE ... ESCAPE '\'`）
- 影响：无 FTS5/分词/权重；名称"全文搜索"略夸大
- 修复建议：文档标注为"子串搜索"，或引入 FTS5

### DEF-13 [P3 · CONFIRMED] 登录限流按邮箱、不按 IP

- 文件：`server/src/lib/auth.ts` `getThrottleState`（按 email + `login_attempts`）
- 影响：可对同一邮箱快速换 IP 绕过；单账号锁仍有效
- 修复建议：增加 IP/全局维度，或文档说明

---

## INFO — 能力边界（如实）

| # | 内容 |
|---|---|
| INFO-01 | 无 `AUDIT_SECRET` 时，能改库+重算整链+同步 anchor 的攻击者不可被 `verifyAuditChain` 检出（实测确认，报告已披露） |
| INFO-02 | 财务报表为简化口径：无退款/贷项模型；`paid_cents` 无收款日期；收入按 order_date；成本按当前成本价估算（源码 note 明示） |
| INFO-03 | 无工资/社保/银行字段（HR 设计如此） |
| INFO-04 | 自动化无后台调度器（仅手动 `/run` 触发） |
| INFO-05 | 无 TLS/MFA/SSO/网关限流；CORS=`*` |
| INFO-06 | DeepSeek 在线调用 NOT_TESTED（无 Key）；Provider 协议由 Mock 验证 |
| INFO-07 | Agent 取消仅改状态（无在途请求可中断——本实现无长请求） |
| INFO-08 | 无多币种/增值税/高级排产 |

---

## NOT_TESTED / 未能验证

| 项 | 原因 |
|---|---|
| E2E 40/40 原脚本 | 脚本删除真实 DB，违反审计边界 → 未运行（NOT_REPRODUCED） |
| DeepSeek 真实在线调用 | 无 Key + 禁止费用 → NOT_TESTED |
| 真实企业生产数据 | 禁止使用 → N/A |
| 跨浏览器/并发压测/视觉回归 | 未做 |

---

## 结论

- **无 P0**（认证绕过 / 跨租户泄露 / 数据破坏 / 权限提升 / 财务重大错误 均未发现）。
- **2 项 P1**：其一为**安全声明与实现矛盾**（默认凭据/强制改密），其二为 **route.perm 未执行**（低影响越权读取）。
- **2 项 P2**：工单取消不恢复领料库存；升级不触发强制改密。
- 其余为文档/性能/测试缺口（P3）与如实披露的能力边界（INFO）。
