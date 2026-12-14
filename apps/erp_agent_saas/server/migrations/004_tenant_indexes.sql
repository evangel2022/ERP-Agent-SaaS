-- OSS 0.2.1 (DEF-10): add missing lookup indexes for the module tables.
--
-- Module tables that carry `tenant_id` get a tenant index; child tables that
-- inherit the tenant through a parent FK get an index on that FK (their common
-- lookup path). Additive and idempotent (CREATE INDEX IF NOT EXISTS); no data
-- is touched.

-- tenant-carrying tables
CREATE INDEX IF NOT EXISTS idx_boms_tenant ON boms(tenant_id);
CREATE INDEX IF NOT EXISTS idx_work_orders_tenant ON work_orders(tenant_id);
CREATE INDEX IF NOT EXISTS idx_departments_tenant ON departments(tenant_id);
CREATE INDEX IF NOT EXISTS idx_positions_tenant ON positions(tenant_id);
CREATE INDEX IF NOT EXISTS idx_employees_tenant ON employees(tenant_id);
CREATE INDEX IF NOT EXISTS idx_employee_changes_tenant ON employee_changes(tenant_id);
CREATE INDEX IF NOT EXISTS idx_automation_rules_tenant ON automation_rules(tenant_id);
CREATE INDEX IF NOT EXISTS idx_automation_runs_tenant ON automation_runs(tenant_id, rule_id);

-- child tables (tenant inherited via parent)
CREATE INDEX IF NOT EXISTS idx_bom_items_bom ON bom_items(bom_id);
CREATE INDEX IF NOT EXISTS idx_work_order_steps_wo ON work_order_steps(work_order_id);
CREATE INDEX IF NOT EXISTS idx_work_order_materials_wo ON work_order_materials(work_order_id);
CREATE INDEX IF NOT EXISTS idx_work_order_issues_wo ON work_order_issues(work_order_id);
