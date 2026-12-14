# OSS 0.1.0 — 数据库迁移说明

| Document ID | `ERP-AGENT-SAAS-001 / OSS010 / MIGRATIONS` |

---

## 1. 机制

- 迁移文件位于 `apps/erp_agent_saas/server/migrations/`，命名 `NNN_name.sql`，按文件名排序执行
- 已应用记录在 `schema_migrations(id, applied_at)`
- 每个迁移在 `BEGIN IMMEDIATE` 事务中执行；失败即回滚，不留下半成品
- **幂等**：重复运行跳过已应用项

## 2. 命令

```bash
cd apps/erp_agent_saas/server
node dist/index.js migrate    # 应用所有未应用迁移
node dist/index.js seed       # 迁移 + 幂等种子数据
```

随后台启动亦会自动应用迁移（`bootstrap()`）。

## 3. 迁移清单

| 文件 | 内容 |
|---|---|
| `001_init.sql` | 全部表：tenants, users, sessions, customers, suppliers, products, warehouses, stock_balances, stock_movements, sales_orders(+lines), purchase_orders(+lines), invoices, expenses, approvals(+history), agent_runs, agent_steps, tool_calls, audit_events |

## 4. 数据约定

| 约定 | 说明 |
|---|---|
| 主键 | TEXT UUID |
| 金额 | INTEGER 分（cents） |
| 时间 | ISO-8601 UTC 文本 |
| 租户 | 业务表均含 `tenant_id` |
| 库存 | `CHECK (on_hand >= 0)`、`CHECK (allocated >= 0)` |
| 唯一 | `UNIQUE(tenant_id, code/number)`、`audit_events UNIQUE(tenant_id, seq)` |
| 外键 | `PRAGMA foreign_keys = ON` |
| 幂等键 | `agent_runs(tenant_id, idempotency_key)` 部分唯一索引 |

## 5. 新增迁移步骤

1. 新建 `migrations/002_<name>.sql`
2. 只允许向前兼容的语句（SQLite 不支持大多数 ALTER，需建新表+迁移数据+重命名）
3. 本地运行 `node dist/index.js migrate` 验证
4. 重新 `npm run build` 让打包产物包含新 SQL（`dist` 运行时读取 `migrations/` 目录）
5. 更新本文件

## 6. 重置与恢复

```bash
# 停止 API
rm apps/erp_agent_saas/server/data/erp-agent-saas.db*   # 含 -wal / -shm
node dist/index.js migrate && node dist/index.js seed
```

> 生产化阶段建议引入 `migrate down` 与备份策略；当前 MVP 为仅向前迁移。

## 7. 验证

- `api.test.ts` 在临时数据库上执行 `runMigrations()` 与 `seedDatabase()`，全部 22 项通过
- 手动重复执行 `migrate`/`seed`：`applied: []`、`tenants: 0, users: 0, customers: 0`（幂等）
