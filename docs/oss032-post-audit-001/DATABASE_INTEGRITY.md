# 数据库现状审计 / DATABASE_INTEGRITY

| 字段 | 值 |
|---|---|
| 审计 | `DSH-ERP-AGENT-SAAS-V032-POST-AUDIT-001` |
| 审计对象 | 当前真实数据库 `apps/erp_agent_saas/server/data/erp-agent-saas.db`（只读快照） |
| 方式 | 复制主文件+WAL+SHM 到 `%TEMP%\audit032-snap-*`，对副本执行 `sqlite3` 只读查询（`mode=ro`、`query_only=ON`） |
| 真实 DB 写入 | **0 次**（未对 live 文件或副本做任何写操作） |

---

## 1. 文件身份

| 文件 | 大小 (B) | mtime（本地） | SHA-256（快照） |
|---|---:|---|---|
| `erp-agent-saas.db` | 602,112 | 2026-12-14 23:39:48 | `338FB6A836225610CC3B84BC3221D04E115519A65D9BCE5C69B92BB0C4181E4A` |
| `erp-agent-saas.db-wal` | 45,352 | 2026-12-14 23:40:15 | `2DFCE6DFCB362AC801E96D8FECD917D98FFE5FA8FE2977949DF5CA3A4885BF90`（快照时） |
| `erp-agent-saas.db-shm` | 32,768 | 2026-12-14 23:40:15 | 易失（两次读取不同：`2CEB6FF7…`→`7D13A83E…`）；SHM 为共享内存索引，不作身份依据 |
| `bootstrap-credentials.txt` | 253 | 21:36:42 | （凭据文件，未读取内容） |

> live 主文件被 API（PID 24224）持有锁，无法直接 Get-FileHash；使用一致快照副本计算。审计期间未停止/重启 API。

---

## 2. SQLite 完整性

| 检查 | 结果 |
|---|---|
| `PRAGMA integrity_check` | **`ok`**（1 行输出 "ok"） |
| `PRAGMA foreign_key_check` | **0 行**（无违规） |
| `journal_mode` | `wal` |
| `page_count` / `page_size` | 147 / 4096 |
| 表数量 | **42** |
| 索引数量 | **87** |

**结论：当前数据库完整性通过。**

---

## 3. 迁移状态

`schema_migrations`（按 rowid）：

| # | id | applied_at (UTC) | 本地 CST |
|---|---|---|---|
| 1 | 001_init | 2026-12-14T13:36:42.699Z | 21:36:42 |
| 2 | 002_security | 2026-12-14T13:36:42.701Z | 21:36:42 |
| 3 | 003_modules | 2026-12-14T13:36:42.702Z | 21:36:42 |
| 4 | 004_tenant_indexes | 2026-12-14T14:24:01.105Z | 22:24:01 |
| 5 | **005_inventory_intelligence** | **2026-12-14T15:37:32.409Z** | **23:37:32** ← 事故窗 |
| 6 | **006_supplier_quotes** | **2026-12-14T15:40:15.673Z** | **23:40:15** ← API 重启 |

- **005 的 applied_at 落在事故时间窗内**（事故测试触发了真实 DB 的 `runMigrations()`），提示事故前真实 DB 并未应用 005（只有 001–004 → 38 表）。这是本次审计的重要发现。
- **006** 只在 API 重启时（23:40:15）被前向应用；恢复操作曾删掉 006，重启后重建。
- **006 是否仅创建预期表/索引**：`sqlite_master` 中 `supplier_quotes` 表 + `idx_supplier_quotes_tenant`、`idx_supplier_quotes_supplier`、`idx_supplier_quotes_valid` 3 个索引；**无**其他对象。迁移 SQL 仅 `CREATE TABLE IF NOT EXISTS` + `CREATE INDEX IF NOT EXISTS`，无 DML。
- **006 是否存在非预期数据修改**：`supplier_quotes` 0 行；无其他表被 006 触及。
- **重复执行副作用**：只读源码 `src/db/migrate.ts` —— 读取 `schema_migrations` 集合去重后仅执行未应用的迁移；均为 `IF NOT EXISTS`，重复为 no-op。**未实际执行**（遵守只读）。
- 001–005 历史迁移的应用时间如上表；除 004/005/006 外其余在 21:36:42 建库时一次应用。

---

## 4. 供应商报价（`supplier_quotes`）

| 检查 | 结果 |
|---|---|
| 表存在 | ✅ |
| 记录数 | **0** |
| 是否为空 | ✅ 空 |
| 残留测试报价 | 无（0 行；`SUPPLIER_QUOTE_CREATED` 审计 0 条） |
| 无法解释的报价来源 | 无（空） |
| 租户关系一致性 | 空表，无数据；列含 `tenant_id TEXT NOT NULL` 与 `UNIQUE(tenant_id, supplier_id, product_id, valid_from)` |
| 索引 | 3 个存在 |

---

## 5. 数据规模（只读统计）

| 表 | 行数 | | 表 | 行数 |
|---|---:|---|---|---:|
| tenants | 2 | | customers | 7 |
| users | 8 | | suppliers | 4 |
| products | 7 | | stock_balances | 8 |
| warehouses | 3 | | stock_movements | 0 |
| purchase_orders | 0 | | purchase_order_lines | 0 |
| inventory_purchase_drafts | 0 | | inventory_purchase_draft_items | 0 |
| inventory_procurement_policies | 0 | | approvals | 1 |
| approval_history | 1 | | invoices | 1 |
| sales_orders | 2 | | sales_order_lines | 2 |
| expenses | 2 | | agent_runs | 0 |
| agent_steps | 0 | | tool_calls | 0 |
| sessions | 7 | | login_attempts | 7 |
| token_revocations | 0 | | notifications | 0 |
| audit_events | 9 | | audit_state | 2 |
| supplier_quotes | 0 | | schema_migrations | 6 |

租户：`northwind`（`712bb8a8…`）6 用户；`contoso`（`3aab2667…`）2 用户；角色：admin（2）、sales（2）、finance、procurement、warehouse、agent_operator。

---

## 6. 未能检查 / 限制

- live 文件实时 SHA（被锁；用快照代替）。
- SHM 哈希不稳定（易失）。
- 无法从 `sqlite_master` 得知表创建时间（仅 `schema_migrations.applied_at` 可用）。
- 未运行 `VACUUM`/写操作；未做 `PRAGMA quick_check` 之外的写级校验（无需）。
- 未检查 `audit_events` 之外的事件表内容（仅计数）。
