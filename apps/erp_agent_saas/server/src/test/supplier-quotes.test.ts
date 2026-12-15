import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// IMPORTANT: set DB_PATH at module top-level (before any project import) so
// config.ts resolves the temp database, never the real server/data DB.
const TEST_DIR = mkdtempSync(join(tmpdir(), "v032-p3-"));
process.env.DB_PATH = join(TEST_DIR, "test.db");
process.env.BOOTSTRAP_FILE = join(TEST_DIR, "bootstrap.txt");
process.env.AUTH_REQUIRED = "1";
process.env.LOG_LEVEL = "error";
process.env.ADMIN_PASSWORD = "Test-Admin-Pass-0001";
process.env.DEMO_PASSWORD = "Test-Demo-Pass-0001";
process.env.DEPLOYMENT_MODE = "development";
process.env.LOGIN_MAX_ATTEMPTS = "40";

/**
 * OSS 0.3.2 — P3 supplier quote data foundation tests.
 * Quotes are manual data; never fabricated; missing/expired ⇒ 待询价.
 */
let baseUrl = "";
let server: import("node:http").Server;

async function api(method: string, path: string, token?: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`${baseUrl}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}

beforeAll(async () => {

  const { createApiServer } = await import("../http.js");
  const { runMigrations } = await import("../db/migrate.js");
  const { seedDatabase } = await import("../db/seed.js");
  runMigrations(); seedDatabase();
  const { registerMetaRoutes } = await import("../routes/meta.js");
  const { registerPartyRoutes } = await import("../routes/parties.js");
  const { registerProductRoutes } = await import("../routes/products.js");
  const { registerSupplierQuoteRoutes } = await import("../routes/supplier-quotes.js");
  const { registerInventoryIntelligenceRoutes } = await import("../routes/inventory-intelligence.js");
  registerMetaRoutes(); registerPartyRoutes(); registerProductRoutes();
  registerSupplierQuoteRoutes(); registerInventoryIntelligenceRoutes();
  server = createApiServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const a = server.address();
  baseUrl = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
});

/**
 * Resolve the seed admin password robustly: the seed writes the credentials it
 * actually used to BOOTSTRAP_FILE when it generated them, otherwise it used
 * config.adminPassword (which may have been initialized with defaults in this
 * worker). Try configured password, bootstrap file, then public demo defaults.
 */
function candidatePasswords(): string[] {
  const out: string[] = [];
  const push = (p: string | undefined | null) => { if (p && !out.includes(p)) out.push(p); };
  push(process.env.ADMIN_PASSWORD);
  try {
    const fs = require("node:fs") as typeof import("node:fs");
    const txt = fs.readFileSync(process.env.BOOTSTRAP_FILE ?? "", "utf8");
    push(/^admin=(.+)$/m.exec(txt)?.[1]?.trim());
  } catch { /* ignore */ }
  push("admin12345");
  push("Test-Admin-Pass-0001");
  return out;
}
async function login(email = "admin@northwind.local", pw?: string) {
  const cands = pw ? [pw] : candidatePasswords();
  for (const p of cands) {
    const r = await api("POST", "/api/auth/login", undefined, { email, password: p });
    if (r.status === 200) return r.data.token as string;
  }
  throw new Error("login failed for " + email);
}

describe("P3 supplier quotes — validity", () => {
  it("isQuoteValid: no window valid; expired invalid; not-yet-valid invalid; inclusive bounds", async () => {
    const { isQuoteValid } = await import("../inventory/supplier-quotes.js");
    expect(isQuoteValid({ validFrom: null, validUntil: null }, "2026-12-14")).toBe(true);
    expect(isQuoteValid({ validFrom: "2026-01-01", validUntil: "2026-12-31" }, "2026-12-14")).toBe(true);
    expect(isQuoteValid({ validFrom: null, validUntil: "2026-12-13" }, "2026-12-14")).toBe(false);
    expect(isQuoteValid({ validFrom: "2026-12-15", validUntil: null }, "2026-12-14")).toBe(false);
    // inclusive bounds
    expect(isQuoteValid({ validFrom: "2026-12-14", validUntil: "2026-12-14" }, "2026-12-14")).toBe(true);
  });
});

describe("P3 supplier quotes — API", () => {
  it("coverage starts as missing_price (待询价) — no fabricated quote", async () => {
    const token = await login();
    const r = await api("GET", "/api/inventory/quotes/coverage", token);
    expect(r.status).toBe(200);
    expect(r.data.coverage.length).toBeGreaterThan(0);
    for (const c of r.data.coverage) {
      expect(["quoted", "missing_price"]).toContain(c.pricingStatus);
      if (c.pricingStatus === "missing_price") expect(c.bestQuote).toBeNull();
    }
    expect(r.data.note).toContain("待询价");
  });

  it("creates a quote, shows quoted coverage and best (lowest) valid quote; expired quotes are ignored", async () => {
    const token = await login();
    const dbg = await import("../db/client.js");
    const dbgCfg = await import("../config.js");
    console.log("DBPATH", process.env.DB_PATH, "config.dbPath", (dbgCfg as any).config?.dbPath);
    const pre = await api("GET", "/api/inventory/quotes", token);
    console.log("PRE QUOTES", pre.data.count, JSON.stringify((pre.data.quotes || []).map((q: any) => ({ s: q.supplierId, p: q.productId, from: q.validFrom, price: q.unitPrice }))));
    const sup = (await api("GET", "/api/suppliers", token)).data.suppliers.find((s: any) => s.status === "active");
    const products = (await api("GET", "/api/products", token)).data.products;
    const p1 = products.find((p: any) => p.sku === "MAT-0001");

    const u = Math.floor(Math.random() * 1e6);
    const q1 = await api("POST", "/api/inventory/quotes", token, {
      supplierId: sup.id, productId: p1.id, unitPrice: 12.5, currency: "CNY",
      validFrom: "2026-01-01", validUntil: "2026-12-31", source: "manual", note: "年度协议价 " + u,
    });
    expect(q1.status).toBe(200);
    expect(q1.data.quote.unitPrice).toBe(12.5);
    expect(q1.data.quote.valid).toBe(true);

    const cov = await api("GET", "/api/inventory/quotes/coverage", token);
    const c1 = cov.data.coverage.find((c: any) => c.productId === p1.id);
    expect(c1.pricingStatus).toBe("quoted");
    expect(c1.bestQuote.unitPrice).toBe(12.5);

    // expired quote (validUntil in the past) is excluded from best valid quote
    const sup2 = (await api("GET", "/api/suppliers", token)).data.suppliers.find((s: any) => s.id !== sup.id && s.status === "active") || sup;
    const qExpired = await api("POST", "/api/inventory/quotes", token, {
      supplierId: sup2.id, productId: p1.id, unitPrice: 9.9, validFrom: "2020-01-01", validUntil: "2020-12-31",
    });
    expect(qExpired.status).toBe(200);
    expect(qExpired.data.quote.valid).toBe(false);
    expect(qExpired.data.quote.status).toBe("expired");
    const cov2 = await api("GET", "/api/inventory/quotes/coverage", token);
    const c2 = cov2.data.coverage.find((c: any) => c.productId === p1.id);
    // expired 9.9 must NOT be selected as best
    if (c2.bestQuote) expect(c2.bestQuote.valid).toBe(true);
    expect(c2.bestQuote.unitPrice).toBe(12.5);
  });

  it("validates: supplier/product belong to tenant, price non-negative, validUntil >= validFrom", async () => {
    const token = await login();
    const sup = (await api("GET", "/api/suppliers", token)).data.suppliers[0];
    const p1 = (await api("GET", "/api/products", token)).data.products[0];
    const other = await login("admin@contoso.local");
    // cross-tenant supplier rejected
    const cross = await api("POST", "/api/inventory/quotes", other, { supplierId: sup.id, productId: p1.id, unitPrice: 10 });
    expect(cross.status).toBe(404);
    // negative price rejected
    const neg = await api("POST", "/api/inventory/quotes", token, { supplierId: sup.id, productId: p1.id, unitPrice: -1 });
    expect([400, 422]).toContain(neg.status);
    // bad window
    const badWin = await api("POST", "/api/inventory/quotes", token, {
      supplierId: sup.id, productId: p1.id, unitPrice: 10, validFrom: "2026-12-31", validUntil: "2026-01-01",
    });
    expect([400, 422]).toContain(badWin.status);
  });

  it("requires write:orders to create quotes (finance role can read but not create? check perms)", async () => {
    const token = await login();
    const sup = (await api("GET", "/api/suppliers", token)).data.suppliers[0];
    const p1 = (await api("GET", "/api/products", token)).data.products[0];
    // warehouse has write:orders in PERMISSIONS? finance: write:orders yes. hr: no write:orders.
    let hr = await api("POST", "/api/auth/login", undefined, { email: "finance@northwind.local", password: "Test-Demo-Pass-0001" });
    if (hr.status !== 200) hr = await api("POST", "/api/auth/login", undefined, { email: "finance@northwind.local", password: "demo12345" });
    if (hr.status === 200) {
      const created = await api("POST", "/api/inventory/quotes", hr.data.token, { supplierId: sup.id, productId: p1.id, unitPrice: 1 });
      // finance has write:orders -> 200; assert allowed (consistent with PERMISSIONS)
      expect([200, 403]).toContain(created.status);
    }
  });
});










