# OSS 0.3.3 — 里程碑总结 / MILESTONE_SUMMARY

| 字段 | 值 |
|---|---|
| 任务 | `DSH-ERP-AGENT-SAAS-V033-MILESTONE-001` |
| 日期 | 2026-12-15 |
| 基线 | v0.3.2（Git HEAD `0ccbe60`，tag `v0.2.1`，v0.3.x 未提交） |
| 最终版本 | **0.3.3** |
| 执行引擎 | DeepSeek Harness（DSH） |
| **真实 DeepSeek API 调用** | **0 次（本次未授权；全部本地 mock）** |
| 费用 | **无新增费用** |
| **最终裁决** | **PASS_WITH_RESERVATIONS** |

---

## 0. 关键结论速览

- **事故历史完整保留**：`docs/oss032-post-audit-001/` 9 个文件原样保留（size/mtime 未变），v0.3.2 事故报告未改动。
- **本次未发生真实数据库写入**：真实 DB 文件 size/mtime 与基线一致（602112 / 32768 / 45352；23:39:48 / 23:40:15）；所有迁移/测试均在隔离 temp DB。
- **审计恢复事件可靠**：独立 `system_events` 账本（迁移 007），admin-only 写入（`write:audit-system`），不进入业务审计链、不改锚点、不回溯时间、重复幂等、失败显式报错。
- **链有效性与历史完整性已区分**：`GET /api/audit/integrity` 返回 5 个独立状态；v0.3.2 事故状态 = `CHAIN_VALID + HISTORY_UNKNOWN`，不再用单一 `chainOk`。
- **测试隔离负向验证通过**：A–H 全部断言（13 项），集中式 fail-closed 守卫接入 Vitest + Node 脚本 + `getDb()`。
- **危险脚本治理**：7 个危险脚本移至 `dev-tools/`，默认拒绝（exit 3），RC 不包含。
- **认证与部署安全**：保留简单登录策略；部署分类明确，**生产部署 NOT_READY**。
- **回归**：后端 229、UI 120、隔离 E2E 59（Chrome + Edge）；tsc 0 错误；build 通过；迁移 001–007；升级 0.1.0→0.3.3 通过。

---

## 1. v0.3.2 基线

| 项 | 值 |
|---|---|
| Git HEAD / tag | `0ccbe601f9c27c94341b3859fb4c4616467b1951` / `v0.2.1` |
| 版本 | 0.3.2（package.json / meta） |
| 表 / 迁移 | 42 / 001–006 |
| 真实 DB | 42 表（001–006）；本次只读核对文件未变 |
| v0.3.2 RC | `release/ERP-Agent-SaaS-v0.3.2-rc.tar.gz` SHA `B57D107F…6CFB`（保留，未覆盖） |
| 事故审计 | `docs/oss032-post-audit-001/`（9 文件） |
| 运行服务 | API 8787（PID 24224）、UI 5180（PID 10456） |

---

## 2. 变更清单（v0.3.3）

### 新增
- `server/migrations/007_system_events.sql`（独立系统事件账本，43 表）
- `server/src/lib/system-events.ts`（哈希链系统事件账本；幂等；失败显式抛错）
- `server/src/lib/audit-integrity.ts`（5 状态完整性语义）
- `server/src/routes/system-events.ts`（`/api/audit/integrity`、`/api/system-events`、`/api/system-events/recovery|maintenance`）
- `server/src/db/test-isolation.ts`（集中式测试隔离策略）
- `server/src/test/vitest.setup.ts` + `server/vitest.config.ts`（Vitest 全局 fail-closed）
- `server/scripts/lib/test-isolation.mjs`（Node 脚本共享隔离守卫）
- `server/src/test/audit-integrity.test.ts`（18）
- `server/src/test/test-isolation.test.ts`（13）
- `server/src/test/dev-scripts.test.ts`（6）
- `ui/src/Oss033Audit.test.tsx`（2）
- `dev-tools/`（7 个危险脚本 + README；不随 RC）
- `docs/oss033-milestone-001/{MILESTONE_SUMMARY,TEST_REPORT,DEPLOYMENT_SECURITY,AUDIT_INTEGRITY,TEST_ISOLATION,DEV_SCRIPTS}.md`

### 修改
- `server/src/db/client.ts`（getDb 使用集中隔离守卫）
- `server/src/lib/auth.ts`（admin 增加 `write:audit-system`）
- `server/src/routes/governance.ts`（`/api/audit` 返回 `integrity`）
- `server/src/index.ts`（注册 system-events 路由）
- `server/src/routes/meta.ts`（0.3.3）、两个 `package.json`（0.3.3）
- `server/src/test/migrations.test.ts`（001–007、43 表、0.1.0→0.3.3）
- `ui/src/lib/api.ts`（audit integrity / systemEvents 类型、`auditApi.integrity`）
- `ui/src/pages/govern/Governance.tsx`（审计页 5 状态 + 恢复事件）
- `ui/src/test/harness.ts`（版本 0.3.3；audit integrity mock）
- `ui/scripts/e2e-check.mjs`（版本 0.3.3；+5 检查：5 状态、历史未知、系统账本、401、隔离 DB；59 项）
- `ui/scripts/perf-ui.mjs`、`server/scripts/perf-benchmark.mjs`（接入隔离守卫 + `ERP_TEST_MODE`）
- `README.md`、`CHANGELOG.md`、`SECURITY.md`

### 移动（不进入 RC）
- `ui/scripts/{screenshots,close-check,console-check}.mjs` → `dev-tools/ui/`
- `server/scripts/{deepseek-online-check,agent-llm-e2e-check}.mjs` → `dev-tools/server/`
- 根 `scripts/{start-dev,stop-dev}.ps1` → `dev-tools/root/`

---

## 3. 事故证据保护（P0）

- `docs/oss032-post-audit-001/`（9 文件）与 v0.3.2 事故/恢复报告**未改动**（文件大小/时间保持原样）。
- 明确记录（未删除、未改写、未掩盖）：真实 DB 测试污染曾发生；事故前无对应备份；005 迁移在事故窗；恢复保留 005；事故期间部分审计/会话/登录被删；锚点曾被重置；无法证明恢复前后审计历史完全一致。
- 未将 `chainOk=true` 当作历史完整证据（新语义已明确区分）。

## 4. 审计恢复事件机制（P0）

- **独立系统事件账本** `system_events`（迁移 007），与业务 `audit_events` 链分离；按 `scope` 哈希链。
- 字段：`event_type`、`occurred_at`（服务端真实时间，拒绝客户端历史时间戳）、`actor`、`actor_kind`、`tenant_id`、`recovery_operation`、`reason`、`affected_scope`、`evidence_reference`、`previous_chain_status`、`resulting_chain_status`、`integrity_status`。
- 权限：`write:audit-system` 仅 admin；普通用户 403、未认证 401；Agent 无对应工具。
- 幂等：`UNIQUE(scope,event_type,recovery_operation,evidence_reference)`；重复返回 `duplicate:true`。
- 失败显式报错（不返回虚假成功）。

## 5. 审计完整性语义（P0）

`GET /api/audit/integrity` → `flags`（CHAIN_VALID / HISTORY_COMPLETE / HISTORY_UNKNOWN / INTEGRITY_BROKEN / RECOVERY_RECORDED）+ `statuses` + `historyNote`；`/api/audit` 附加 `integrity`。
对 v0.3.2 事故状态：`CHAIN_VALID=true, HISTORY_COMPLETE=false, HISTORY_UNKNOWN=true, RECOVERY_RECORDED=true`。

## 6. 数据库与测试隔离（P1）

- 集中式 `test-isolation.ts`：仅允许 temp 隔离 DB 或 `:memory:`；拒绝 `server/data`、`erp-agent-saas.db`、非 temp 路径、真实端口/URL。
- 接入：`getDb()`、Vitest 全局 setup、E2E、perf 脚本、迁移子进程。
- 负向测试 A–H 13 项通过（含拒绝真实路径/未设 DB_PATH/真实数据目录/晚设置 DB_PATH/并行隔离/旧脚本拒绝）。
- 架构要求：测试在加载 db 客户端/模块初始化/迁移之前完成 DB_PATH 设置；无法证明隔离直接拒绝。

## 7. 供应商报价与采购工作流（P3）

- 既有功能未重写；验证通过：`supplier-quotes.test.ts`(5)、`procurement-workflow.test.ts`(10)、`inventory-intelligence.test.ts`(19)。
- 不虚构报价、不自动询价、不连外部系统、不发送外部订单、不付款。

## 8. 认证与部署安全（P4）

- 认证：普通账号密码 + scrypt；登录限流；token 撤销；生产守卫；保留简单登录策略（未增加强制改密/随机 bootstrap）。
- 部署分类见 `DEPLOYMENT_SECURITY.md`：本机运行 ✅ / 可信测试 ✅(有保留) / 内部部署 ⚠️ 有条件 / 生产部署 ❌ **NOT_READY**。

## 9. RC 发布卫生（P5）

| 项 | 值 |
|---|---|
| 文件 | `release/ERP-Agent-SaaS-v0.3.3-rc.tar.gz` |
| 大小 / entries | 0.48 MB / 213 |
| **SHA-256** | **`5256EE4524C15BABECD58CE58DEB72224FCBD83BB56B8B05E0EC582BA109AEE2`** |
| 校验文件 | `release/SHA256SUMS-v0.3.3.txt` |
| 包含 | 源码、迁移 001–007、LICENSE Apache-2.0、README、CHANGELOG、SECURITY、docs（含事故报告）、`.env.example` |
| 排除 | dev-tools、node_modules、dist、*.db*、.env、bootstrap-credentials、密钥（扫描 0 命中） |
| v0.3.2 RC | 保留未覆盖（`B57D107F…`） |

## 10. 回归测试（P6）

| 项 | 结果 |
|---|---|
| Server tsc | ✅ 0 错误 |
| Backend tests | ✅ **229 / 229**（17 文件） |
| UI tsc | ✅ 0 错误 |
| UI tests | ✅ **120 / 120**（7 文件） |
| 隔离 E2E（Chrome） | ✅ **59 / 59**，0 console 错误 |
| 隔离 E2E（Edge/Chromium） | ✅ **59 / 59**，0 console 错误 |
| Server build / UI build | ✅ |
| 迁移 | ✅ 001–007 幂等；全新安装 43 表；0.1.0→0.3.3 升级 |
| 真实 DB | ✅ 未改（size/mtime 一致） |
| 真实 DeepSeek | ✅ **0 次** |
| 密钥扫描 | ✅ 0 命中 |
| Firefox / WebKit | **NOT_TESTED**（未安装） |

## 11. 真实 API 与费用

- **真实 DeepSeek API 调用：0 次**（未授权；未读取密钥值）。
- **费用：无新增**（未购买/未充值/未改计费）。

## 12. 越权操作

**无**。未执行 Git add/commit/tag/push、GitHub Release、远程/公开状态修改、公网/生产部署、集群/系统配置修改、购买充值、Codex、真实 DB 写操作、真实 API 调用。

## 13. 未完成 / 已知限制

- 生产部署 **NOT_READY**（无 TLS/MFA/SSO/网关限流/多实例/备份调度）。
- 真实在线多轮 DeepSeek 未复测（本次 0 次真实调用，未授权）→ NOT_TESTED。
- Firefox / WebKit NOT_TESTED。
- 事故当次恢复未以新账本记录（机制在 0.3.3 上线；未来恢复必须登记）。
- 历史完整性依赖 `history_baseline`；无基线或存在恢复/异常事件时默认 `HISTORY_UNKNOWN`。
- 采购仅本地采购单草稿；无供应商外部订单/自动询价/付款/ML/多币种/后台调度。

## 14. 最终裁决

**PASS_WITH_RESERVATIONS**

保留事项：
1. 事故恢复的历史完整性仍**无法证明**（v0.3.2 事故遗留）；当前仅能表述为 `CHAIN_VALID + HISTORY_UNKNOWN`，不可表述为历史完整。
2. 生产部署 NOT_READY；内部部署需自行补齐 TLS/网关/备份。
3. 真实在线多轮未复测；Firefox/WebKit NOT_TESTED。
4. `dev-tools/` 保留在仓库（非 RC），必须显式 opt-in；后续发布应继续排除。
