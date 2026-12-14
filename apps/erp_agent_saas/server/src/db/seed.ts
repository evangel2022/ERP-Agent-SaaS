/**
 * Seed data — idempotent demo dataset for OSS 0.1.0.
 * Safe to re-run: existing rows (matched by natural key) are skipped.
 */
import { all, get, run, withTransaction } from "./client.js";
import { hashPassword, nowIso, uuid, toCents, dateOffset } from "../lib/util.js";
import { config } from "../config.js";
import { appendAudit } from "../lib/audit.js";
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

/** Generate a strong random password (ambiguous chars removed). */
function generatePassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#%^&*-_=+";
  const bytes = randomBytes(24);
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

const BOOTSTRAP_FILE = process.env.BOOTSTRAP_FILE || join(config.root, "data", "bootstrap-credentials.txt");

/**
 * Load or create the bootstrap credentials file. On a fresh database the
 * generated admin password is written there once (chmod 600 equivalent on
 * Windows is not available; file lives under the gitignored data directory).
 */
function loadOrCreateBootstrap(): { adminPassword: string; demoPassword: string; created: boolean } {
  if (existsSync(BOOTSTRAP_FILE)) {
    try {
      const text = readFileSync(BOOTSTRAP_FILE, "utf8");
      const admin = /^admin=(.+)$/m.exec(text)?.[1]?.trim() ?? "";
      const demo = /^demo=(.+)$/m.exec(text)?.[1]?.trim() ?? "";
      if (admin && demo) return { adminPassword: admin, demoPassword: demo, created: false };
    } catch {
      /* fall through to regenerate */
    }
  }
  const adminPassword = generatePassword();
  const demoPassword = generatePassword();
  mkdirSync(dirname(BOOTSTRAP_FILE), { recursive: true });
  writeFileSync(
    BOOTSTRAP_FILE,
    `# ERP Agent SaaS — generated bootstrap credentials (LOCAL ONLY, gitignored)\n` +
      `# Every account must change its password at first login.\n` +
      `# Delete this file after you have changed the passwords.\n` +
      `admin=${adminPassword}\ndemo=${demoPassword}\n`,
    { encoding: "utf8" },
  );
  return { adminPassword, demoPassword, created: true };
}

const _bootstrap = loadOrCreateBootstrap();
const bootstrapPassword = _bootstrap.adminPassword;
const demoAccountsPassword = _bootstrap.demoPassword;

export function seedDatabase(): { tenants: number; users: number; customers: number; bootstrapFile: string; bootstrapCreated: boolean } {
  let tenantsAdded = 0;
  let usersAdded = 0;
  let customersAdded = 0;

  const ensureTenant = (slug: string, name: string) => {
    const existing = get<{ id: string }>("SELECT id FROM tenants WHERE slug = ?", slug);
    if (existing) return existing.id;
    const id = uuid();
    run("INSERT INTO tenants (id, name, slug, plan, currency, created_at) VALUES (?,?,?,?,?,?)",
      id, name, slug, "starter", "CNY", nowIso());
    tenantsAdded += 1;
    return id;
  };

  const ensureUser = (tenantId: string, email: string, name: string, role: string, department: string, password: string) => {
    const existing = get<{ id: string }>("SELECT id FROM users WHERE email = ?", email);
    if (existing) return existing.id;
    // email is globally unique in login(); keep unique per tenant
    const id = uuid();
    run(
      "INSERT INTO users (id, tenant_id, email, name, password_hash, role, department, active, created_at, must_change_password, password_updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      id, tenantId, email, name, hashPassword(password), role, department, 1, nowIso(), config.forcePasswordChange ? 1 : 0, nowIso(),
    );
    usersAdded += 1;
    return id;
  };

  const ensureCustomer = (tenantId: string, code: string, name: string, extra: Partial<{ industry: string; owner: string; phone: string; email: string; city: string; creditLimit: number; status: string }>) => {
    const existing = get<{ id: string }>("SELECT id FROM customers WHERE tenant_id = ? AND code = ?", tenantId, code);
    if (existing) return existing.id;
    const id = uuid();
    run(
      `INSERT INTO customers (id, tenant_id, code, name, industry, owner, phone, email, city, credit_limit_cents, status, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, tenantId, code, name, extra.industry ?? "制造业", extra.owner ?? "张雷",
      extra.phone ?? "", extra.email ?? "", extra.city ?? "上海",
      toCents(extra.creditLimit ?? 200000), extra.status ?? "active", nowIso(),
    );
    customersAdded += 1;
    return id;
  };

  const ensureSupplier = (tenantId: string, code: string, name: string, category: string) => {
    const existing = get<{ id: string }>("SELECT id FROM suppliers WHERE tenant_id = ? AND code = ?", tenantId, code);
    if (existing) return existing.id;
    const id = uuid();
    run(
      "INSERT INTO suppliers (id, tenant_id, code, name, category, contact, on_time_rate, quality_rate, lead_days, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      id, tenantId, code, name, category, "王敏", 94 + Math.floor(Math.random() * 5), 96 + Math.floor(Math.random() * 3), 7, "active", nowIso(),
    );
    return id;
  };

  const ensureProduct = (tenantId: string, sku: string, name: string, category: string, price: number, cost: number, unit = "pcs") => {
    const existing = get<{ id: string }>("SELECT id FROM products WHERE tenant_id = ? AND sku = ?", tenantId, sku);
    if (existing) return existing.id;
    const id = uuid();
    run(
      "INSERT INTO products (id, tenant_id, sku, name, category, unit, price_cents, cost_cents, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      id, tenantId, sku, name, category, unit, toCents(price), toCents(cost), "active", nowIso(),
    );
    return id;
  };

  const ensureWarehouse = (tenantId: string, code: string, name: string) => {
    const existing = get<{ id: string }>("SELECT id FROM warehouses WHERE tenant_id = ? AND code = ?", tenantId, code);
    if (existing) return existing.id;
    const id = uuid();
    run("INSERT INTO warehouses (id, tenant_id, code, name) VALUES (?,?,?,?)", id, tenantId, code, name);
    return id;
  };

  const ensureBalance = (tenantId: string, productId: string, warehouseId: string, onHand: number, reorderPoint: number) => {
    const existing = get<{ product_id: string }>(
      "SELECT product_id FROM stock_balances WHERE tenant_id = ? AND product_id = ? AND warehouse_id = ?", tenantId, productId, warehouseId);
    if (existing) return;
    run(
      "INSERT INTO stock_balances (product_id, warehouse_id, tenant_id, on_hand, allocated, reorder_point, updated_at) VALUES (?,?,?,?,0,?,?)",
      productId, warehouseId, tenantId, onHand, reorderPoint, nowIso(),
    );
  };

  // --- tenants
  const tenantA = ensureTenant("northwind", "Northwind Trading");
  const tenantB = ensureTenant("contoso", "Contoso Manufacturing");

  // --- users
  // OSS 0.2.0: no hard-coded passwords. The first-run bootstrap admin password
  // is supplied by ADMIN_PASSWORD or generated and written to BOOTSTRAP_FILE
  // (never logged). Demo users get a generated password written to the same
  // file. Every seeded account must change its password at first login.
  const adminPw = config.adminPassword || bootstrapPassword;
  const demoPw = config.demoPassword || demoAccountsPassword;
  ensureUser(tenantA, "admin@northwind.local", "张雷", "admin", "管理层", adminPw);
  ensureUser(tenantA, "sales@northwind.local", "刘思", "sales", "销售部", demoPw);
  ensureUser(tenantA, "finance@northwind.local", "陈静", "finance", "财务部", demoPw);
  ensureUser(tenantA, "buyer@northwind.local", "王敏", "procurement", "采购部", demoPw);
  ensureUser(tenantA, "warehouse@northwind.local", "李明", "warehouse", "仓储部", demoPw);
  ensureUser(tenantA, "agent@northwind.local", "赵宇", "agent_operator", "AI 平台", demoPw);
  ensureUser(tenantB, "admin@contoso.local", "周航", "admin", "管理层", adminPw);
  ensureUser(tenantB, "sales@contoso.local", "孙悦", "sales", "销售部", demoPw);

  // --- tenant A master data
  const c1 = ensureCustomer(tenantA, "C-1001", "Horizon Retail", { industry: "零售", phone: "021-5555-0101", email: "ap@horizon.example", city: "上海", creditLimit: 300000 });
  const c2 = ensureCustomer(tenantA, "C-1002", "Pacific Components", { industry: "电子制造", phone: "021-5555-0102", email: "ap@pacific.example", city: "苏州", creditLimit: 200000 });
  const c3 = ensureCustomer(tenantA, "C-1003", "Bluepeak Logistics", { industry: "物流", phone: "021-5555-0103", email: "ap@bluepeak.example", city: "杭州", creditLimit: 150000 });
  const c4 = ensureCustomer(tenantA, "C-1004", "Seastone Foods", { industry: "食品", phone: "021-5555-0104", email: "ap@seastone.example", city: "宁波", creditLimit: 120000 });
  const s1 = ensureSupplier(tenantA, "S-2001", "华东钢材供应", "原材料");
  const s2 = ensureSupplier(tenantA, "S-2002", "恒信五金", "标准件");
  const s3 = ensureSupplier(tenantA, "S-2003", "蓝海电子", "电子元件");

  const p1 = ensureProduct(tenantA, "MAT-0001", "冷轧钢板", "原材料", 420, 310, "张");
  const p2 = ensureProduct(tenantA, "MAT-0002", "不锈钢螺栓", "标准件", 18, 9, "盒");
  const p3 = ensureProduct(tenantA, "PRD-1001", "伺服电机", "机电", 1800, 1250, "台");
  const p4 = ensureProduct(tenantA, "PRD-1002", "PLC 控制器", "机电", 2600, 1900, "台");
  const p5 = ensureProduct(tenantA, "PRD-1003", "工业传感器", "电子元件", 380, 210, "只");
  const p6 = ensureProduct(tenantA, "PKG-0001", "防静电周转箱", "包装", 120, 68, "个");

  const wh1 = ensureWarehouse(tenantA, "WH-01", "华东主仓");
  const wh2 = ensureWarehouse(tenantA, "WH-02", "华南分仓");
  ensureBalance(tenantA, p1, wh1, 1200, 500);
  ensureBalance(tenantA, p2, wh1, 300, 400);
  ensureBalance(tenantA, p3, wh1, 45, 40);
  ensureBalance(tenantA, p4, wh1, 12, 20);
  ensureBalance(tenantA, p5, wh1, 260, 150);
  ensureBalance(tenantA, p6, wh2, 90, 100);
  ensureBalance(tenantA, p1, wh2, 200, 300);

  // --- tenant B master data
  ensureCustomer(tenantB, "C-2001", "Alpine Foods", { industry: "食品", phone: "010-5555-0201", city: "北京" });
  ensureCustomer(tenantB, "C-2002", "Summit Tools", { industry: "工具", phone: "010-5555-0202", city: "天津" });
  ensureSupplier(tenantB, "S-3001", "北方包装", "包装");
  const bp1 = ensureProduct(tenantB, "B-MAT-0001", "包装纸箱", "包装", 6, 3, "个");
  const bwh1 = ensureWarehouse(tenantB, "WH-B1", "北京主仓");
  ensureBalance(tenantB, bp1, bwh1, 5000, 1000);

  // --- tenant A example documents (only when none exist)
  if ((get<{ n: number }>("SELECT COUNT(*) AS n FROM sales_orders WHERE tenant_id = ?", tenantA)?.n ?? 0) === 0) {
    withTransaction(() => {
      // one fulfilled order + one invoice + one expense
      const soId = uuid();
      const now = nowIso();
      run(`INSERT INTO sales_orders (id, tenant_id, number, customer_id, status, currency, total_cents, owner, order_date, delivery_date, note, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        soId, tenantA, "SO-2026-0001", c1, "fulfilled", "CNY", toCents(45 * 1800), "刘思", dateOffset(-20), dateOffset(-15), "演示订单（已出库）", now, now);
      run("INSERT INTO sales_order_lines (id, order_id, product_id, qty, unit_price_cents, amount_cents) VALUES (?,?,?,?,?,?)",
        uuid(), soId, p3, 45, toCents(1800), toCents(45 * 1800));

      const so2 = uuid();
      run(`INSERT INTO sales_orders (id, tenant_id, number, customer_id, status, currency, total_cents, owner, order_date, delivery_date, note, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        so2, tenantA, "SO-2026-0002", c2, "draft", "CNY", toCents(20 * 2600), "刘思", nowIso().slice(0, 10), dateOffset(10), "演示订单（待确认）", now, now);
      run("INSERT INTO sales_order_lines (id, order_id, product_id, qty, unit_price_cents, amount_cents) VALUES (?,?,?,?,?,?)",
        uuid(), so2, p4, 20, toCents(2600), toCents(20 * 2600));

      const invId = uuid();
      run("INSERT INTO invoices (id, tenant_id, number, customer_id, amount_cents, paid_cents, due_date, status, reference, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
        invId, tenantA, "INV-2026-0001", c1, toCents(45 * 1800), 0, dateOffset(-5), "open", "SO-2026-0001", now);
      run("INSERT INTO expenses (id, tenant_id, category, amount_cents, note, occurred_on, created_at) VALUES (?,?,?,?,?,?,?)",
        uuid(), tenantA, "物流", toCents(8600), "华东仓干线运输", dateOffset(-3), now);
      run("INSERT INTO expenses (id, tenant_id, category, amount_cents, note, occurred_on, created_at) VALUES (?,?,?,?,?,?,?)",
        uuid(), tenantA, "人力", toCents(42000), "本月工资", dateOffset(-10), now);
    });
    appendAudit({ tenantId: tenantA, actor: "system", actorKind: "system", event: "SEED_COMPLETED", detail: "initial demo dataset" });
  }

  // record an initial approved approval for the demo story (pending one for approvals page)
  if ((get<{ n: number }>("SELECT COUNT(*) AS n FROM approvals WHERE tenant_id = ?", tenantA)?.n ?? 0) === 0) {
    const approvalId = uuid();
    const now = nowIso();
    run(`INSERT INTO approvals (id, tenant_id, title, tool, object_type, object_ref, args_json, args_digest, risk, reason, status, requested_by, requested_at, expires_at, policy_revision, decided_by, decided_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      approvalId, tenantA, "SO-2026-0002: 订单确认", "sales.order.confirm", "sales_order", "SO-2026-0002",
      JSON.stringify({ orderNumber: "SO-2026-0002", amount: 52000 }),
      "sha256:0a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef",
      "R2", "订单金额超过 50,000 元阈值，需人工审批", "pending", "刘思", now,
      new Date(Date.now() + 3600000).toISOString(), "policy-2026-12-14", null, null);
    run("INSERT INTO approval_history (id, approval_id, ts, actor, event, detail) VALUES (?,?,?,?,?,?)",
      uuid(), approvalId, now, "刘思", "requested", "订单金额超过 50,000 元阈值");
  }

  return { tenants: tenantsAdded, users: usersAdded, customers: customersAdded, bootstrapFile: BOOTSTRAP_FILE, bootstrapCreated: _bootstrap.created };
}







