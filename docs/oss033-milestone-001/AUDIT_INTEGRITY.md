# OSS 0.3.3 — 审计完整性与恢复事件机制 / AUDIT_INTEGRITY

| 字段 | 值 |
|---|---|
| 版本 | 0.3.3 |
| 迁移 | `007_system_events.sql` |
| 代码 | `server/src/lib/system-events.ts`、`lib/audit-integrity.ts`、`routes/system-events.ts` |
| 测试 | `audit-integrity.test.ts`（18）、`test-isolation.test.ts`（13）、`dev-scripts.test.ts`（6）、UI `Oss033Audit.test.tsx`（2） |

---

## 1. 事故证据保护

- `docs/oss032-post-audit-001/`（9 个文件）完整保留、未修改。
- v0.3.2 事故/恢复报告（`docs/oss032/MILESTONE_SUMMARY.md` §7）保留原样。
- 明确记录（不隐瞒）：真实 DB 测试污染曾发生；事故前无对应时间点备份；005 迁移发生在事故窗；恢复保留了 005；事故期间部分审计/会话/登录记录被删；审计锚点曾被重置；当前无法证明恢复前后审计历史完全一致。
- 严禁行为均未发生：未删除事故事实、未重写旧报告、未伪造审计记录、未声称字节级恢复。

## 2. 独立系统事件账本 `system_events`

- **与业务审计链分离**：不插入 `audit_events` 历史位置，不覆盖 `audit_state` 锚点；自身按 `scope` 做哈希链。
- 事件类型：`SYSTEM_MAINTENANCE`、`DATABASE_RECOVERY`、`AUDIT_VERIFICATION`、`AUDIT_INTEGRITY_ANOMALY`。
- 记录字段：`event_type`、`occurred_at`（服务端真实记录时间，**永不回溯/伪造**）、`actor`、`actor_kind`、`tenant_id`、`recovery_operation`、`reason`、`affected_scope`、`evidence_reference`、`previous_chain_status`、`resulting_chain_status`、`integrity_status`、`prev_hash`、`hash`。
- 幂等：`UNIQUE(scope, event_type, COALESCE(recovery_operation,''), COALESCE(evidence_reference,''))`；重复提交返回既有行 `duplicate:true`。
- 不可变：应用只 INSERT（无 UPDATE/DELETE 业务路径）。

## 3. 权限边界

| 操作 | 权限 | 说明 |
|---|---|---|
| 读 `/api/audit/integrity`、`/api/system-events` | `read:audit` | 各角色（含 admin）可读 |
| 写 `/api/system-events/recovery`、`/api/system-events/maintenance` | `write:audit-system`（**仅 admin**） | 普通用户 403；未认证 401 |
| Agent | 无工具 | Agent 白名单不含 system/recovery/audit 相关工具，无法调用 |
| 客户端 `occurred_at` | 拒绝（400） | 不接受历史时间戳 |

## 4. 审计完整性语义（5 状态，非单一布尔）

`GET /api/audit/integrity` 返回 `flags`（5 个独立布尔）与 `statuses`（命中的状态数组）与 `historyNote`：

| 状态 | 含义 |
|---|---|
| `CHAIN_VALID` | 当前链哈希/连接/锚点校验通过 |
| `HISTORY_COMPLETE` | 有历史基线且无恢复/异常事件（足以证明历史完整） |
| `HISTORY_UNKNOWN` | 历史完整性无法证明 |
| `INTEGRITY_BROKEN` | 发现实际完整性异常（链失败或异常事件） |
| `RECOVERY_RECORDED` | 存在可验证的恢复事件 |

判定逻辑（`verifyAuditIntegrity`）：
- `CHAIN_VALID = chain.ok`
- `INTEGRITY_BROKEN = !chain.ok || AUDIT_INTEGRITY_ANOMALY 事件存在`
- `HISTORY_COMPLETE = CHAIN_VALID && 历史基线存在 && 无恢复事件 && 无异常事件`
- `HISTORY_UNKNOWN = !HISTORY_COMPLETE`
- `RECOVERY_RECORDED = DATABASE_RECOVERY 事件存在`

**对 v0.3.2 事故的返回**：`CHAIN_VALID=true, HISTORY_COMPLETE=false, HISTORY_UNKNOWN=true, INTEGRITY_BROKEN=false, RECOVERY_RECORDED=true/按账本`，`historyNote` 明确写"当前链可验证，但历史完整性未知"。

`/api/audit` 仍返回 `chain`（兼容旧调用方），同时附加 `integrity`。

## 5. 测试覆盖

`audit-integrity.test.ts`（18）覆盖：隔离自检、正常业务审计、系统维护事件、恢复事件、普通用户 403、未认证 401、Agent 无工具、客户端时间戳拒绝、非法 `recoveryOperation`、缺字段拒绝、`system_events` 篡改检测、5 状态语义（链有效但历史未知）、`INTEGRITY_BROKEN`、`HISTORY_COMPLETE` 需基线与无恢复、多租户隔离、写入失败显式报错。

## 6. 限制

- 事故当次恢复发生在 v0.3.2（本机制上线之前），因此事故恢复记录**未**以本账本形式当时记录；v0.3.3 提供机制，未来恢复必须通过该账本记录。
- 历史完整性判定依赖 `history_baseline` 维护事件；对灾难前未记录基线的租户，默认 `HISTORY_UNKNOWN`（保守）。
