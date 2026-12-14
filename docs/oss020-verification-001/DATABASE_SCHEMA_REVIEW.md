# OSS 0.2.0 — 数据库结构审查 / DATABASE_SCHEMA_REVIEW

| 字段 | 值 |
|---|---|
| 审计编号 | `OSS020-VERIFICATION-001` |
| 方法 | 解析 3 个迁移 SQL + 在隔离临时库 `migrate` 后查询 `sqlite_master` |
| 日期 | 2026-12-14 |

---

## 1. 表数量核对表（核心矛盾）

| 项目 | 报告声明 | SQL 实际 | 差异 |
|---|---:|---:|---|
| 001 基线表 | 22 | **22** | 0 |
| 002 新增表 | 未逐项列（声称含 security） | **+3** | — |
| 003 新增表 | "+6 模块表"（总结 L96） | **+13** | **+7 偏差** |
| 最终总表数 | **28**（总结 L96） | **38** | **+10 偏差** |

**精确分解**（来自 `CREATE TABLE` 正则解析，见下）：

| 迁移 | CREATE TABLE 数 | 表名 |
|---|---:|---|
| `001_init.sql` | **22** | schema_migrations, tenants, users, sessions, customers, suppliers, products, warehouses, stock_balances, stock_movements, sales_orders, sales_order_lines, purchase_orders, purchase_order_lines, invoices, expenses, approvals, approval_history, agent_runs, agent_steps, tool_calls, audit_events |
| `002_security.sql` | **3** | login_attempts, audit_state, token_revocations  **(+2 列 ALTER：users.must_change_password, users.password_updated_at)** |
| `003_modules.sql` | **13** | boms, bom_items, work_orders, work_order_steps, work_order_materials, work_order_issues, departments, positions, employees, employee_changes, automation_rules, automation_runs, notifications |
| **合计** | **38** | |

**结论（CONFIRMED）**：真实为 **38 张表**；报告（MILESTONE_SUMMARY L96 "22 → 28（+6 模块表）"）**错误**。`BASELINE_AUDIT.md` L25 的"22 表"是 0.2.0 之前（001）的正确数。任务书所述"新增业务表合计 13"与 003 实际 13 一致，但另加 002 的 3 表后为 16 增 + 22 = **38**。

---

## 2. 隔离库实测（全新 `migrate`）

```
TABLES: 38
INDEXES: 8
  idx_agent_runs_idem, idx_agent_runs_tenant, idx_approvals_tenant, idx_audit_seq,
  idx_login_attempts_email, idx_notifications_tenant, idx_notifications_user,
  idx_stock_movements_tenant
MIGRATIONS: ['001_init', '002_security', '003_modules']
```

### 2.1 索引说明
- 唯一约束类索引（如 `UNIQUE(tenant_id, code)`、`UNIQUE(tenant_id, number)`、`UNIQUE(tenant_id, seq)`、`UNIQUE(tenant_id, email)`、`UNIQUE(tenant_id, idempotency_key)`、`UNIQUE(order_id, component_product_id, qty)`、`PRIMARY KEY(...)`）**由 SQLite 自动创建**，未列入 `idx_*` 名单，需注意审计口径：以 `sqlite_master` 的 type='index' 且 name NOT LIKE 'sqlite_%' 为准（8 个显式索引 + 约束内嵌索引）。
- 外键：`PRAGMA foreign_keys = ON`（`db/client.ts`）；表定义含 `REFERENCES`。
- CHECK：`stock_balances` 有 `CHECK (on_hand >= 0)`、`CHECK (allocated >= 0)`；`sales_order_lines.qty > 0`、`purchase_order_lines.qty > 0`、`work_orders.qty > 0`、`work_order_materials.issued_qty >= 0`、`work_order_issues.qty > 0`。

---

## 3. 迁移顺序与幂等性

| 检查 | 结果 |
|---|---|
| 001 → 002 → 003 顺序 | ✅ `schema_migrations` 记录顺序正确，`runMigrations` 按文件名排序 |
| 幂等（重复 migrate） | ✅ 第二次无 `migration applied` |
| 种子幂等（重复 seed） | ✅ 第二次 0 新增（`tenants:0, users:0, customers:0`） |
| 迁移失败回滚 | ✅ 每个迁移在 `BEGIN IMMEDIATE` 事务内（`db/migrate.ts`） |
| 全新数据库初始化 | ✅ 通过（见 §2） |
| 0.1.0 → 0.2.0 升级兼容 | ⚠️ 迁移成功，但 001 用户 `must_change_password` 默认 0（见 SECURITY_FINDINGS §1.3） |

---

## 4. 迁移失败后的状态

```ts
db.exec("BEGIN IMMEDIATE");
try { db.exec(sql); run("INSERT INTO schema_migrations..."); db.exec("COMMIT"); }
catch (err) { db.exec("ROLLBACK"); throw ... }
```
失败回滚不会留下半成品（已检查源码）。**注意**：SQLite 的 `ALTER TABLE ADD COLUMN` 在事务中可回滚（支持）；若 003 中途失败，事务回滚，不会残留半表（由 `db/migrate.ts` 事务保证）。

---

## 5. 迁移未执行 / 报告未列出的表

| 项 | 结果 |
|---|---|
| 迁移文件均被执行 | ✅ 3/3 在 `schema_migrations` |
| 存在报告未列出的表 | ✅ 实际 38 vs 报告 28，多出的 10 张即 002（3）+ 003 未计部分（7） |
| 有无"孤儿"表（无迁移来源） | 无 |

---

## 6. 索引/约束覆盖评估（风险）

| 表 | tenant 索引 | 说明 |
|---|---|---|
| `automation_rules` | **无显式 `tenant_id` 索引** | 查询全表 `WHERE tenant_id=?`（小表，可接受；P3） |
| `employees`/`departments`/`positions` | 无 `tenant_id` 索引 | 同上，小表 |
| `work_orders`/`work_order_*` | 无 `tenant_id` 索引 | 同上 |
| `boms`/`bom_items` | 无 | 同上 |
| `notifications` | `idx_notifications_tenant`, `idx_notifications_user` ✅ | |
| `login_attempts` | `idx_login_attempts_email` ✅ | |
| `audit_events` | `idx_audit_seq` (tenant_id, seq) ✅ | |
| `approvals` | `idx_approvals_tenant` ✅ | |
| `agent_runs` | `idx_agent_runs_tenant`、`idx_agent_runs_idem` ✅ | |
| `stock_movements` | `idx_stock_movements_tenant` ✅ | |

**结论**：新增模块表缺少 `tenant_id` 索引（性能/规模风险，非安全）→ P3/INFO。

---

## 7. 结论

- **真实表数 38**（22+3+13），迁移链正确、幂等、事务安全。
- 报告的表数量声明（28）**不准确**，应为 38。这是文档缺陷（P3），不改变实现正确性。
- 002 的 `must_change_password DEFAULT 0` 直接导致升级用户无强制改密（与 P0 认证结论交叉一致）。
- 新增 6 模块表缺少 tenant 索引（P3）。
