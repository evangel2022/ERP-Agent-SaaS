import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * OSS 0.2.1 security tests — simple-login credential model, throttling, token
 * lifecycle, audit chain tamper detection, router-level RBAC.
 *
 * Product decision (OSS 0.2.1): local/demo installs use published demo
 * accounts (`admin12345` / `demo12345`) with no forced password change.
 * Security tests therefore verify the *real* security properties:
 *   - wrong password rejected, throttle, token expiry/revocation, scrypt hashes
 *   - the production guard refuses published demo credentials
 *   - router `perm` is enforced (not just documented)
 */
let baseUrl = "";
let server: import("node:http").Server;
let tmpDir = "";

async function api(
  method: string,
  path: string,
  opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ status: number; data: any }> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let body: string | undefined;
  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  const res = await fetch(`${baseUrl}${path}`, { method, headers, body });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}

// Local/demo default credentials (see config.ts). Kept OUT of FORCE mode so
// the default simple-login path is what is tested.
const ADMIN = "admin12345";
const DEMO = "demo12345";

async function freshLogin(email: string, password: string) {
  return api("POST", "/api/auth/login", { body: { email, password } });
}


beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), "erp-sec-test-"));
  process.env.DB_PATH = join(tmpDir, "test.db");
  process.env.AUTH_REQUIRED = "1";
  process.env.AGENT_TICK_MS = "5000";
  process.env.LOG_LEVEL = "error";
  process.env.BOOTSTRAP_FILE = join(tmpDir, "bootstrap.txt");
  process.env.LOGIN_MAX_ATTEMPTS = "5";
  process.env.LOGIN_LOCK_MINUTES = "15";
  process.env.LOGIN_WINDOW_MINUTES = "15";
  process.env.FORCE_PASSWORD_CHANGE = "0";
  process.env.DEPLOYMENT_MODE = "development";
  delete process.env.ADMIN_PASSWORD;
  delete process.env.DEMO_PASSWORD;

  const { createApiServer } = await import("../http.js");
  const { runMigrations } = await import("../db/migrate.js");
  const { seedDatabase } = await import("../db/seed.js");
  runMigrations();
  seedDatabase();

  const { registerMetaRoutes } = await import("../routes/meta.js");
  const { registerPartyRoutes } = await import("../routes/parties.js");
  const { registerProductRoutes } = await import("../routes/products.js");
  const { registerStockRoutes } = await import("../routes/stock.js");
  const { registerSalesRoutes } = await import("../routes/sales.js");
  const { registerPurchasingRoutes } = await import("../routes/purchasing.js");
  const { registerFinanceRoutes } = await import("../routes/finance.js");
  const { registerApprovalRoutes } = await import("../routes/approvals.js");
  const { registerAgentRoutes } = await import("../routes/agent.js");
  const { registerOverviewRoutes } = await import("../routes/overview.js");
  const { registerGovernanceRoutes } = await import("../routes/governance.js");
  registerMetaRoutes(); registerPartyRoutes(); registerProductRoutes(); registerStockRoutes();
  registerSalesRoutes(); registerPurchasingRoutes(); registerFinanceRoutes(); registerApprovalRoutes();
  registerAgentRoutes(); registerOverviewRoutes(); registerGovernanceRoutes();

  server = createApiServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});

describe("simple login (OSS 0.2.1 policy)", () => {
  it("demo default admin password logs in and can use business routes", async () => {
    const r = await freshLogin("admin@northwind.local", ADMIN);
    expect(r.status).toBe(200);
    expect(r.data.user.role).toBe("admin");
    expect(r.data.mustChangePassword).toBe(false);
    // no forced password-change gate: business routes are reachable
    const cust = await api("GET", "/api/customers", { token: r.data.token });
    expect(cust.status).toBe(200);
  });

  it("demo default user password logs in", async () => {
    const r = await freshLogin("sales@northwind.local", DEMO);
    expect(r.status).toBe(200);
    expect(r.data.mustChangePassword).toBe(false);
  });

  it("a wrong password is rejected (401) and no token is issued", async () => {
    const r = await freshLogin("admin@northwind.local", "not-the-password");
    expect(r.status).toBe(401);
    expect(r.data.token).toBeUndefined();
  });

  it("passwords are stored as scrypt hashes, never plaintext", async () => {
    const { getDb } = await import("../db/client.js");
    const db = getDb();
    const rows = db.prepare("SELECT password_hash FROM users").all() as { password_hash: string }[];
    for (const row of rows) {
      expect(row.password_hash.startsWith("scrypt$")).toBe(true);
      expect(row.password_hash).not.toContain("admin12345");
      expect(row.password_hash).not.toContain("demo12345");
    }
  });

  it("optional FORCE_PASSWORD_CHANGE does not block the simple login path unless enabled", async () => {
    // Default (FORCE_PASSWORD_CHANGE=0) => must_change_password stays 0.
    const { getDb } = await import("../db/client.js");
    const db = getDb();
    const bad = db.prepare("SELECT COUNT(*) AS n FROM users WHERE must_change_password = 1").get() as { n: number };
    expect(bad.n).toBe(0);
  });

  it("production guard refuses the published demo credentials", async () => {
    const { checkProductionCredentialGuard } = await import("../lib/credential-guard.js");
    const env = { DEPLOYMENT_MODE: "production" } as unknown as NodeJS.ProcessEnv;
    const res = checkProductionCredentialGuard(env);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("ADMIN_PASSWORD");
  });

  it("production guard passes once ADMIN_PASSWORD / DEMO_PASSWORD are configured", async () => {
    const { checkProductionCredentialGuard } = await import("../lib/credential-guard.js");
    const env = {
      DEPLOYMENT_MODE: "production",
      ADMIN_PASSWORD: "Prod-Admin-Pass-0001",
      DEMO_PASSWORD: "Prod-Demo-Pass-0001",
    } as unknown as NodeJS.ProcessEnv;
    const res = checkProductionCredentialGuard(env);
    expect(res.ok).toBe(true);
  });

  it("production guard can be satisfied by disabling demo seeding", async () => {
    const { checkProductionCredentialGuard } = await import("../lib/credential-guard.js");
    const env = {
      DEPLOYMENT_MODE: "production",
      SEED_DEMO_USERS: "0",
    } as unknown as NodeJS.ProcessEnv;
    const res = checkProductionCredentialGuard(env);
    expect(res.ok).toBe(true);
  });
});

describe("router-level RBAC (DEF-02)", () => {
  it("GET /api/agent/scenarios requires run:agent (router enforces route.perm)", async () => {
    // warehouse has read:all but NOT run:agent
    const wh = await freshLogin("warehouse@northwind.local", DEMO);
    expect(wh.status).toBe(200);
    const denied = await api("GET", "/api/agent/scenarios", { token: wh.data.token });
    expect(denied.status).toBe(403);
    // admin / agent_operator can read it
    const admin = await freshLogin("admin@northwind.local", ADMIN);
    const ok = await api("GET", "/api/agent/scenarios", { token: admin.data.token });
    expect(ok.status).toBe(200);
    expect(Array.isArray(ok.data.scenarios)).toBe(true);
    const op = await freshLogin("agent@northwind.local", DEMO);
    const ok2 = await api("GET", "/api/agent/scenarios", { token: op.data.token });
    expect(ok2.status).toBe(200);
  });

  it("unauthenticated access to agent routes is rejected", async () => {
    const r = await api("GET", "/api/agent/scenarios");
    expect(r.status).toBe(401);
  });

  it("write route perms are enforced: warehouse cannot create invoices", async () => {
    const wh = await freshLogin("warehouse@northwind.local", DEMO);
    const r = await api("POST", "/api/invoices", { token: wh.data.token, body: { customerId: "x", amount: 1 } });
    expect(r.status).toBe(403);
  });
});

describe("credential hardening (retained)", () => {

  it("change-password rotates the password, clears the flag and revokes old tokens", async () => {
    const r = await freshLogin("finance@northwind.local", DEMO);
    const oldToken = r.data.token;
    const newPw = "Rotated-Fin-Pass-" + Math.random().toString(36).slice(2, 8) + "!";
    const chg = await api("POST", "/api/auth/change-password", {
      token: oldToken,
      body: { currentPassword: DEMO, newPassword: newPw },
    });
    expect(chg.status).toBe(200);
    expect(chg.data.mustChangePassword).toBe(false);

    // old token dead
    const old = await api("GET", "/api/customers", { token: oldToken });
    expect([401, 403]).toContain(old.status);

    // new token works on business routes
    const ok = await api("GET", "/api/customers", { token: chg.data.token });
    expect(ok.status).toBe(200);

    // old password no longer works
    const oldPw = await freshLogin("finance@northwind.local", DEMO);
    expect(oldPw.status).toBe(401);
    // new password works
    const newLogin = await freshLogin("finance@northwind.local", newPw);
    expect(newLogin.status).toBe(200);
    expect(newLogin.data.mustChangePassword).toBe(false);
  });

  it("weak passwords are rejected by the policy", async () => {
    const r = await freshLogin("admin@northwind.local", ADMIN);
    // note: ADMIN here was already rotated in the previous test; use a fresh account instead
    void r;
    const s = await freshLogin("agent@northwind.local", DEMO);
    expect(s.status).toBe(200);
    for (const weak of ["short", "alllowercaseonly1", "A12345678901", "admin12345", DEMO]) {
      const chg = await api("POST", "/api/auth/change-password", {
        token: s.data.token,
        body: { currentPassword: DEMO, newPassword: weak },
      });
      expect(chg.status).toBe(400);
    }
  });

  it("login throttling locks the account after repeated failures (429)", async () => {
    const email = "buyer@northwind.local";
    let last = 0;
    for (let i = 0; i < 6; i++) {
      const r = await freshLogin(email, "definitely-wrong-password");
      last = r.status;
    }
    expect(last).toBe(429);
    // even the correct password is refused while locked
    const locked = await freshLogin(email, DEMO);
    expect([429, 401]).toContain(locked.status);
    // throttle status endpoint reports locked (generic shape)
    const st = await api("GET", `/api/auth/throttle?email=${encodeURIComponent(email)}`);
    expect(st.status).toBe(200);
    expect(st.data.locked).toBe(true);
  });

  it("login response never reveals whether the email exists", async () => {
    const a = await freshLogin("nobody@nowhere.local", "whatever12345");
    const b = await freshLogin("agent@northwind.local", "whatever12345");
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.data.error.message).toBe(b.data.error.message);
  });

  it("logout revokes the token; logout-all revokes every session", async () => {
    // two independent logins for the same user
    const a = await freshLogin("warehouse@northwind.local", DEMO);
    const b = await freshLogin("warehouse@northwind.local", DEMO);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    // both tokens are valid before logout
    expect((await api("GET", "/api/customers", { token: a.data.token })).status).toBe(200);
    expect((await api("GET", "/api/customers", { token: b.data.token })).status).toBe(200);
    // logout revokes only the calling token
    const lo = await api("POST", "/api/auth/logout", { token: a.data.token });
    expect(lo.status).toBe(200);
    expect((await api("GET", "/api/customers", { token: a.data.token })).status).toBe(401);
    expect((await api("GET", "/api/customers", { token: b.data.token })).status).toBe(200);
    // logout-all revokes every remaining session of the user
    const la = await api("POST", "/api/auth/logout-all", { token: b.data.token });
    expect(la.status).toBe(200);
    expect((await api("GET", "/api/customers", { token: b.data.token })).status).toBe(401);
  });

  it("security headers are present", async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("audit chain tamper detection", () => {
  it("detects a mutated audit row", async () => {
    const { getDb } = await import("../db/client.js");
    const { verifyAuditChain } = await import("../lib/audit.js");
    const db = getDb();
    const tenant = (db.prepare("SELECT id FROM tenants WHERE slug = 'northwind'").get() as { id: string }).id;

    // baseline is valid
    expect(verifyAuditChain(tenant).ok).toBe(true);

    const row = db.prepare("SELECT id, detail FROM audit_events WHERE tenant_id = ? ORDER BY seq ASC LIMIT 1").get(tenant) as { id: string; detail: string };
    db.prepare("UPDATE audit_events SET detail = 'TAMPERED' WHERE id = ?").run(row.id);
    const bad = verifyAuditChain(tenant);
    expect(bad.ok).toBe(false);
    expect(bad.reason).toBe("hash_mismatch");
    // restore
    db.prepare("UPDATE audit_events SET detail = ? WHERE id = ?").run(row.detail, row.id);
    expect(verifyAuditChain(tenant).ok).toBe(true);
  });

  it("detects truncation of the newest audit rows", async () => {
    const { getDb } = await import("../db/client.js");
    const { verifyAuditChain } = await import("../lib/audit.js");
    const db = getDb();
    const tenant = (db.prepare("SELECT id FROM tenants WHERE slug = 'contoso'").get() as { id: string }).id;
    type AuditRow = {
      id: string; tenant_id: string; ts: string; seq: number; actor: string; actor_kind: string;
      event: string; object: string | null; detail: string | null; decision_id: string | null;
      prev_hash: string; hash: string;
    };
    const backup = db.prepare("SELECT * FROM audit_events WHERE tenant_id = ? ORDER BY seq DESC LIMIT 1").get(tenant) as AuditRow | undefined;
    if (!backup) return;
    db.prepare("DELETE FROM audit_events WHERE tenant_id = ? AND seq = ?").run(tenant, backup.seq);
    const bad = verifyAuditChain(tenant);
    expect(bad.ok).toBe(false);
    expect(["truncated", "anchor_mismatch"]).toContain(bad.reason);
    // restore
    db.prepare(
      `INSERT INTO audit_events (id, tenant_id, ts, seq, actor, actor_kind, event, object, detail, decision_id, prev_hash, hash)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(backup.id, backup.tenant_id, backup.ts, backup.seq, backup.actor, backup.actor_kind, backup.event, backup.object, backup.detail, backup.decision_id, backup.prev_hash, backup.hash);
    expect(verifyAuditChain(tenant).ok).toBe(true);
  });
});






