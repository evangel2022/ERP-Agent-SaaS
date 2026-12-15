-- OSS 0.3.0 (Inventory Intelligence): purchase drafts + procurement policies.
--
-- Additive only; does NOT modify existing v0.2.1 tables.
-- A purchase draft is an INTERNAL editable proposal. It is NOT an order to a
-- supplier. Execution of an approved draft creates a local purchase order
-- (purchase_orders, status=draft) — still not a supplier transmission.
--
-- Idempotent: CREATE TABLE/INDEX IF NOT EXISTS.

-- Per (tenant, product, warehouse) procurement parameters. Optional: when a row
-- is missing the engine falls back to documented defaults and marks them as
-- assumptions (see docs/oss030/INVENTORY_INTELLIGENCE.md).
CREATE TABLE IF NOT EXISTS inventory_procurement_policies (
  tenant_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  warehouse_id TEXT NOT NULL,
  safety_stock INTEGER NOT NULL DEFAULT 0,     -- target safety stock (units)
  min_order_qty INTEGER NOT NULL DEFAULT 1,    -- minimum purchase quantity
  pack_multiple INTEGER NOT NULL DEFAULT 1,    -- round up to a multiple of this
  preferred_supplier_id TEXT,                  -- optional supplier preference
  lead_days_override INTEGER,                  -- optional lead time override
  updated_by TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, product_id, warehouse_id)
);

-- Internal purchase draft (the editable proposal a human reviews).
CREATE TABLE IF NOT EXISTS inventory_purchase_drafts (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  number TEXT NOT NULL,                          -- DRF-YYYY-NNNN
  supplier_id TEXT NOT NULL,
  warehouse_id TEXT NOT NULL,
  status TEXT NOT NULL,                          -- draft | pending_approval | approved | executed | rejected | cancelled
  currency TEXT NOT NULL DEFAULT 'CNY',
  total_cents INTEGER NOT NULL DEFAULT 0,
  pricing_complete INTEGER NOT NULL DEFAULT 0,   -- 1 when every item has a known price
  note TEXT,
  idempotency_key TEXT,                          -- optional client-supplied dedupe key
  approval_id TEXT,                              -- bound approval (when pending/approved)
  approval_digest TEXT,                          -- args digest the approval was bound to
  purchase_order_id TEXT,                        -- created on execution (local PO, status=draft)
  result_json TEXT,                              -- execution verification result
  error TEXT,                                    -- last execution/approval error
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  executed_at TEXT,
  UNIQUE (tenant_id, number)
);
CREATE INDEX IF NOT EXISTS idx_inventory_drafts_tenant ON inventory_purchase_drafts(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_inventory_drafts_supplier ON inventory_purchase_drafts(tenant_id, supplier_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_drafts_idem
  ON inventory_purchase_drafts(tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS inventory_purchase_draft_items (
  id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  qty INTEGER NOT NULL,                          -- positive integer
  unit_price_cents INTEGER,                      -- NULL = price missing (待询价), never fabricated
  amount_cents INTEGER NOT NULL DEFAULT 0,       -- qty * unit_price_cents, or 0 when price missing
  pricing_status TEXT NOT NULL DEFAULT 'quoted', -- quoted | missing_price
  note TEXT
);
CREATE INDEX IF NOT EXISTS idx_inventory_draft_items_draft ON inventory_purchase_draft_items(draft_id);
CREATE INDEX IF NOT EXISTS idx_inventory_draft_items_product ON inventory_purchase_draft_items(product_id);
