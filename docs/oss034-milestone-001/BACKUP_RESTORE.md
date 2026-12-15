# OSS 0.3.4 — 数据备份与恢复 / BACKUP_RESTORE

| 字段 | 值 |
|---|---|
| 版本 | 0.3.4 |
| 数据库 | 单文件 SQLite（`node:sqlite`）+ WAL |
| 位置 | 默认 `apps/erp_agent_saas/server/data/erp-agent-saas.db`（及其 `-wal` / `-shm`） |

---

## 1. 备份（强烈建议在升级/变更前执行）

**停止服务后**复制数据库文件（连同 `-wal`、`-shm`）：

```powershell
# 1) 停止本产品（若由 scripts/start.ps1 启动）
.\scripts\stop.ps1

# 2) 备份
$src = ".\apps\erp_agent_saas\server\data"
$dst = ".\backup-$(Get-Date -Format yyyyMMdd-HHmmss)"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item "$src\erp-agent-saas.db*" $dst -Force
```

运行中备份可用 SQLite 在线备份；本项目内置方式为**停止后文件复制**（最简单、可靠）。
保留备份的 SHA-256 便于比对：

```powershell
Get-FileHash "$dst\erp-agent-saas.db" -Algorithm SHA256
```

> 不要删除历史备份、历史报告与 RC 包。

## 2. 恢复

```powershell
.\scripts\stop.ps1
Copy-Item ".\backup-<时间戳>\erp-agent-saas.db*" ".\apps\erp_agent_saas\server\data\" -Force
.\scripts\start.ps1 -NoBuild     # 启动时会幂等 migrate
```

- 恢复后如迁移版本较低，`migrate` 会前向应用缺失迁移（幂等、事务）。
- 若恢复的是旧版本数据库，先核对版本与迁移状态（`/api/health`、审计完整性）。

## 3. 升级前检查清单

1. 停止服务。
2. 备份数据库（含 WAL/SHM）+ 记录 SHA-256。
3. 构建新版本；`node dist/index.js migrate`（幂等）。
4. 启动；核对 `/api/health` 版本、登录、关键业务数据。
5. 若异常：停止、恢复备份、回退到旧版本构建。

## 4. 审计完整性恢复注意（0.3.3 起）

- 恢复/维护事件应通过**独立系统事件账本**记录（`POST /api/system-events/recovery`，仅 admin，需 `evidenceReference`/`affectedScope`/`reason`；不接受回溯时间戳）。
- 恢复事件**不会**进入业务审计链、**不会**覆盖审计锚点。
- 审计完整性：`GET /api/audit/integrity` 返回 5 个独立状态；恢复/异常后通常为 `CHAIN_VALID + HISTORY_UNKNOWN`（**不能**宣称历史完整）。
- v0.3.2 曾发生真实数据库被测试污染并恢复的事故；其恢复无法证明字节级一致与历史审计完整（详见 `docs/oss032-post-audit-001/`）。

## 5. 测试隔离（不要用真实库跑测试）

- 测试由集中式 fail-closed 守卫强制隔离（temp DB + 随机端口）；**不要把测试指向真实数据库**。
- 安装/升级验证在独立临时目录与临时数据库进行。

## 6. 限制

- 无自动备份调度/复制（未实现）。
- 无时间点恢复（PITR）。
- 单机 SQLite，无高可用。
