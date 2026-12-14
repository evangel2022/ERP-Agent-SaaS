-- 003_modules.sql
-- OSS 0.2.0 — six business modules: production, HR, automation rules,
-- notifications, search index support (search uses LIKE over existing tables).

-- =====================================================================
-- C1. 生产管理 (production)
-- =====================================================================

CREATE TABLE IF NOT EXISTS boms (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id),
  name TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT 'v1',
  active INTEGER NOT NULL DEFAULT 1,
  output_qty INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, product_id, version)
);

CREATE TABLE IF NOT EXISTS bom_items (
  id TEXT PRIMARY KEY,
  bom_id TEXT NOT NULL REFERENCES boms(id) ON DELETE CASCADE,
  component_product_id TEXT NOT NULL REFERENCES products(id),
  qty_per_unit INTEGER NOT NULL CHECK (qty_per_unit > 0)
);

CREATE TABLE IF NOT EXISTS work_orders (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  number TEXT NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id),
  bom_id TEXT,
  qty INTEGER NOT NULL CHECK (qty > 0),
  status TEXT NOT NULL DEFAULT 'draft', -- draft | released | in_progress | completed | cancelled
  warehouse_id TEXT,
  planned_start TEXT,
  planned_end TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  released_at TEXT,
  completed_at TEXT,
  cancelled_at TEXT,
  note TEXT,
  UNIQUE (tenant_id, number)
);

CREATE TABLE IF NOT EXISTS work_order_steps (
  id TEXT PRIMARY KEY,
  work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | in_progress | done | skipped
  work_center TEXT,
  started_at TEXT,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS work_order_materials (
  id TEXT PRIMARY KEY,
  work_order_id TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  component_product_id TEXT NOT NULL REFERENCES products(id),
  required_qty INTEGER NOT NULL,
  issued_qty INTEGER NOT NULL DEFAULT 0,
  CHECK (issued_qty >= 0)
);

CREATE TABLE IF NOT EXISTS work_order_issues (
  id TEXT PRIMARY KEY,
  work_order_id TEXT NOT NULL REFERENCES work_orders(id),
  component_product_id TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  warehouse_id TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  UNIQUE (work_order_id, component_product_id, qty) -- best-effort duplicate guard
);

-- =====================================================================
-- C2. 人力资源 (HR)
-- =====================================================================

CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  manager_name TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS positions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  title TEXT NOT NULL,
  grade TEXT,
  department_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS employees (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  employee_no TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  department_id TEXT,
  position_id TEXT,
  manager_id TEXT,
  status TEXT NOT NULL DEFAULT 'active', -- active | probation | leave | terminated
  hire_date TEXT,
  termination_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, employee_no)
);

CREATE TABLE IF NOT EXISTS employee_changes (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  change_type TEXT NOT NULL, -- hire | transfer | promotion | status_change | termination
  from_value TEXT,
  to_value TEXT,
  effective_date TEXT NOT NULL,
  reason TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- =====================================================================
-- C3. 财务报表 — derived from invoices/expenses/orders; no new tables
-- (computation lives in routes/reports.ts)
-- =====================================================================

-- =====================================================================
-- C4. 自动化规则编辑器 (automation rules)
-- =====================================================================

CREATE TABLE IF NOT EXISTS automation_rules (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  trigger_type TEXT NOT NULL,   -- low_stock | overdue_invoice | pending_approval | order_created
  trigger_config_json TEXT NOT NULL DEFAULT '{}',
  action_type TEXT NOT NULL,    -- create_agent_run | create_notification | create_approval_request
  action_config_json TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 0,
  last_run_at TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS automation_runs (
  id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL REFERENCES automation_rules(id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ok', -- ok | failed | skipped
  detail TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, idempotency_key)
);

-- =====================================================================
-- C5. 通知中心 (notifications)
-- =====================================================================

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  user_id TEXT,            -- null = tenant-wide
  category TEXT NOT NULL,  -- approval | agent | stock | finance | automation | system
  title TEXT NOT NULL,
  body TEXT,
  object_type TEXT,
  object_id TEXT,
  read_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_tenant ON notifications(tenant_id, created_at);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(tenant_id, user_id, read_at);
