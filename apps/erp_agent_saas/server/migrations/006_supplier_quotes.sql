-- OSS 0.3.2 (P3): minimal supplier quote data foundation.
--
-- Additive only; does NOT modify existing tables. A quote is a supplier's
-- (manual or imported) offer for a product: unit price, currency, validity
-- window, source. Quotes are NOT fabricated: when no valid quote exists the
-- UI/API reports "待询价" (missing) instead of inventing a price.
--
-- No external supplier system is contacted; no inquiries are sent automatically
-- and no payments are made.

CREATE TABLE IF NOT EXISTS supplier_quotes (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  unit_price_cents INTEGER NOT NULL,       -- quoted unit price (minor units)
  currency TEXT NOT NULL DEFAULT 'CNY',
  valid_from TEXT,                          -- optional ISO date (inclusive)
  valid_until TEXT,                         -- optional ISO date (inclusive); NULL = no expiry
  source TEXT NOT NULL DEFAULT 'manual',    -- manual | import | email | api (descriptive only)
  note TEXT,
  requested_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, supplier_id, product_id, valid_from)
);
CREATE INDEX IF NOT EXISTS idx_supplier_quotes_tenant ON supplier_quotes(tenant_id, product_id);
CREATE INDEX IF NOT EXISTS idx_supplier_quotes_supplier ON supplier_quotes(tenant_id, supplier_id);
CREATE INDEX IF NOT EXISTS idx_supplier_quotes_valid ON supplier_quotes(tenant_id, valid_until);
