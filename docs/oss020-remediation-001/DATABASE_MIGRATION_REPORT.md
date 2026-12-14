# OSS 0.2.1 — 数据库迁移报告 / DATABASE_MIGRATION_REPORT

| 字段 | 值 |
|---|---|
| 任务 | `OSS020-REMEDIATION-001`（DEF-05、DEF-10） |
| 日期 | 2026-12-14 |

---

## 1. 迁移清单

| 迁移 | 内容 | 表变更 | 索引变更 |
|---|---|---|---|
| `001_init.sql` | 基线 | 22 表 | 8 个显式索引 |
| `002_security.sql` | 安全 | +3 表（login_attempts/audit_state/token_revocations）；users +2 列（must_change_password/password_updated_at） | 3 |
| `003_modules.sql` | 六模块 | +13 表（6 生产 + 4 HR + 2 自动化 + 1 通知） | 3 |
| `004_tenant_indexes.sql`（**新增**） | 缺失的 tenant/父键索引 | 0（仅索引） | +12 |

**最终表数 = 38**（22 + 3 + 13）；索引 = 20 个 `idx_*`（含约束内嵌索引）。

---

## 2. 004 迁移内容（DEF-10）

```sql
-- tenant 承载表
CREATE INDEX IF NOT EXISTS idx_boms_tenant ON boms(tenant_id);
CREATE INDEX IF NOT EXISTS idx_work_orders_tenant ON work_orders(tenant_id);
CREATE INDEX IF NOT EXISTS idx_departments_tenant ON departments(tenant_id);
CREATE INDEX IF NOT EXISTS idx_positions_tenant ON positions(tenant_id);
CREATE INDEX IF NOT EXISTS idx_employees_tenant ON employees(tenant_id);
CREATE INDEX IF NOT EXISTS idx_employee_changes_tenant ON employee_changes(tenant_id);
CREATE INDEX IF NOT EXISTS idx_automation_rules_tenant ON automation_rules(tenant_id);
CREATE INDEX IF NOT EXISTS idx_automation_runs_tenant ON automation_runs(tenant_id, rule_id);
-- 子表（租户经父表继承）
CREATE INDEX IF NOT EXISTS idx_bom_items_bom ON bom_items(bom_id);
CREATE INDEX IF NOT EXISTS idx_work_order_steps_wo ON work_order_steps(work_order_id);
CREATE INDEX IF NOT EXISTS idx_work_order_materials_wo ON work_order_materials(work_order_id);
CREATE INDEX IF NOT EXISTS idx_work_order_issues_wo ON work_order_issues(work_order_id);
```

> 注：`bom_items` / `work_order_steps` / `work_order_materials` / `work_order_issues` 没有 `tenant_id` 列（通过父表继承），因此索引其父键而不是不存在的 tenant_id。

- 纯增量、`IF NOT EXISTS` **幂等**、无数据改动、不改变表数量。
- 迁移在 `BEGIN IMMEDIATE` 事务内执行，失败回滚（沿用 `db/migrate.ts`）。

---

## 3. 兼容性

| 方向 | 结果 |
|---|---|
| 001→002→003→004 全新安装 | ✅ `migrations.test.ts` |
| 0.1.0（001）→ 0.2.1（004）升级 | ✅ 模拟 001-only + 老用户 → migrate → id/租户/角色/哈希保留、must=0、表 38 |
| 重复 `migrate` | ✅ 第二次无 `migration applied` |
| 重复 `seed` | ✅ 第二次 0 新增 |
| 迁移失败回滚 | ✅ 事务内执行（源码） |
| 真实数据库 | **未执行任何迁移/seed/reset**；真实 DB 未修改（见证据） |

---

## 4. 测试证据

- `migrations.test.ts`：
  - migrate 应用 001/002/003/004 且第二次幂等；
  - 默认 env 全新安装：8 用户、`must=0`、全部 `scrypt$`；
  - seed 幂等（第二次 0 新增）；
  - 编译后服务启动 + `/api/health` version=0.2.1；
  - 0.1.0→0.2.1 升级断言（id/tenant/role/hash/must/migrations/tables）。
- 结果：**5/5 通过**。

---

## 5. 真实数据库保护

- 未对真实 `server/data/erp-agent-saas.db` 执行 migrate/seed/reset。
- 真实 DB（副本）SHA-256 在本次修复期间保持 `2E96884C…A423`（前后一致）。
- 所有迁移测试使用 `%TEMP%` 临时数据库。
- 未修改真实业务数据/用户数据/审计日志。
