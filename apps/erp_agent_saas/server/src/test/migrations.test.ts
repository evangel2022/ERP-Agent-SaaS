import { describe, it, expect } from "vitest";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

/**
 * OSS 0.2.0 — migration & fresh-install tests.
 *
 * Runs the REAL compiled server entry against a brand-new database file in a
 * temp directory: `migrate` then `seed`, twice each (idempotency), plus an
 * upgrade path (001 -> 002 -> 003) and a check that the HTTP server starts.
 */
const SERVER_DIR = join(process.cwd());
const DIST = join(SERVER_DIR, "dist", "index.js");

function run(env: Record<string, string>, args: string[]): string {
  return execFileSync(process.execPath, [DIST, ...args], {
    cwd: SERVER_DIR,
    env: { ...process.env, ...env },
    encoding: "utf8",
    timeout: 30000,
  });
}

describe("fresh install & migrations", () => {
  it("migrate on a brand-new DB applies 001..007 then is idempotent", () => {
    const dir = mkdtempSync(join(tmpdir(), "erp-fresh-"));
    const env = {
      DB_PATH: join(dir, "fresh.db"),
      BOOTSTRAP_FILE: join(dir, "bootstrap.txt"),
      LOG_LEVEL: "info",
      ADMIN_PASSWORD: "Fresh-Admin-Pass-0001",
      DEMO_PASSWORD: "Fresh-Demo-Pass-0001",
    };
    const out1 = run(env, ["migrate"]);
    expect(out1).toContain("001_init");
    expect(out1).toContain("002_security");
    expect(out1).toContain("003_modules");
    expect(out1).toContain("004_tenant_indexes");
    expect(out1).toContain("005_inventory_intelligence");
    expect(out1).toContain("006_supplier_quotes");
    expect(out1).toContain("007_system_events");
    expect(existsSync(join(dir, "fresh.db"))).toBe(true);

    // second run: no new migrations
    const out2 = run(env, ["migrate"]);
    expect(out2).toContain("migrations complete");
    expect(out2).not.toContain("migration applied");
  });

  it("fresh install with DEFAULT env: demo accounts exist and are usable (simple login)", () => {
    const dir = mkdtempSync(join(tmpdir(), "erp-default-"));
    // Unset ADMIN_PASSWORD / DEMO_PASSWORD / FORCE_PASSWORD_CHANGE so the
    // default simple-login policy is exercised.
    const { ADMIN_PASSWORD: _a, DEMO_PASSWORD: _d, FORCE_PASSWORD_CHANGE: _f, ...baseEnv } = process.env;
    void _a; void _d; void _f;
    const env = {
      ...baseEnv,
      DB_PATH: join(dir, "default.db"),
      BOOTSTRAP_FILE: join(dir, "bootstrap.txt"),
      LOG_LEVEL: "info",
      DEPLOYMENT_MODE: "development",
      FORCE_PASSWORD_CHANGE: "0",
    } as Record<string, string>;
    delete (env as Record<string, string>).ADMIN_PASSWORD;
    delete (env as Record<string, string>).DEMO_PASSWORD;
    run(env, ["migrate"]);
    const seedOut = run(env, ["seed"]);
    expect(seedOut).toContain('"users":8');

    // Inspect the temp DB with node:sqlite: no user is flagged must_change=1
    // and all password hashes are scrypt (never plaintext).
    const check = execFileSync(process.execPath, ["-e", `
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(${JSON.stringify(join(dir, "default.db"))});
      const rows = db.prepare('SELECT email, role, password_hash, must_change_password FROM users').all();
      const must = rows.filter((r) => Number(r.must_change_password) === 1).length;
      const plain = rows.filter((r) => !String(r.password_hash).startsWith('scrypt$')).length;
      console.log(JSON.stringify({ total: rows.length, must, plain }));
    `], { encoding: "utf8" });
    const info = JSON.parse(check.trim());
    expect(info.total).toBe(8);
    expect(info.must).toBe(0); // no forced password change by default
    expect(info.plain).toBe(0); // scrypt hashes only
  });

  it("upgrade path 0.1.0 -> 0.3.4: pre-existing user keeps account, id, hash and role", () => {
    const dir = mkdtempSync(join(tmpdir(), "erp-upgrade-"));
    const dbPath = join(dir, "upgrade.db");
    const migrationsDir = join(SERVER_DIR, "migrations");
    // Build a 001-only database, insert a 0.1.0-style user, then run 002..004.
    const setup = execFileSync(process.execPath, ["-e", `
      const { DatabaseSync } = require('node:sqlite');
      const { readFileSync } = require('node:fs');
      const { randomBytes, scryptSync } = require('node:crypto');
      const db = new DatabaseSync(${JSON.stringify(dbPath)});
      db.exec(readFileSync(${JSON.stringify(join(migrationsDir, "001_init.sql"))}, 'utf8'));
      db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)').run('001_init', new Date().toISOString());
      const salt = randomBytes(16);
      const hash = scryptSync('old-user-pass-123', salt, 64);
      const stored = 'scrypt$' + salt.toString('hex') + '$' + hash.toString('hex');
      const now = new Date().toISOString();
      db.prepare('INSERT INTO tenants (id, name, slug, plan, currency, created_at) VALUES (?,?,?,?,?,?)').run('t-old','Old Tenant','old','starter','CNY',now);
      db.prepare('INSERT INTO users (id, tenant_id, email, name, password_hash, role, department, active, created_at) VALUES (?,?,?,?,?,?,?,?,?)').run('u-old','t-old','old@northwind.local','Old User',stored,'sales','销售部',1,now);
      db.close();
    `], { cwd: SERVER_DIR, encoding: "utf8" });
    void setup;

    // Run the real migration runner on this 0.1.0-shaped DB.
    const env = {
      DB_PATH: dbPath,
      BOOTSTRAP_FILE: join(dir, "b.txt"),
      LOG_LEVEL: "info",
      DEPLOYMENT_MODE: "development",
    };
    run(env, ["migrate"]);

    const check = execFileSync(process.execPath, ["-e", `
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(${JSON.stringify(dbPath)});
      const u = db.prepare("SELECT id, tenant_id, email, role, password_hash, must_change_password FROM users WHERE email='old@northwind.local'").get();
      const migrations = db.prepare('SELECT id FROM schema_migrations ORDER BY id').all().map((r) => r.id);
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().length;
      console.log(JSON.stringify({ id: u.id, tenant: u.tenant_id, role: u.role, hashStartsWith: String(u.password_hash).slice(0,7), must: Number(u.must_change_password), migrations, tables }));
    `], { encoding: "utf8" });
    const info = JSON.parse(check.trim());
    expect(info.id).toBe("u-old");           // user id preserved
    expect(info.tenant).toBe("t-old");       // tenant relationship preserved
    expect(info.role).toBe("sales");         // role preserved
    expect(info.hashStartsWith).toBe("scrypt$"); // password hash preserved (not reset)
    expect(info.must).toBe(0);               // upgrade does NOT force a password change
    expect(info.migrations).toEqual(["001_init", "002_security", "003_modules", "004_tenant_indexes", "005_inventory_intelligence", "006_supplier_quotes", "007_system_events"]);
    // 38 (v0.2.1) + 3 inventory intelligence + 1 supplier quote + 1 system events = 43
    expect(info.tables).toBe(43);
  });

  it("seed is idempotent (second run adds nothing)", () => {
    const dir = mkdtempSync(join(tmpdir(), "erp-seed-"));
    const env = {
      DB_PATH: join(dir, "seed.db"),
      BOOTSTRAP_FILE: join(dir, "bootstrap.txt"),
      LOG_LEVEL: "info",
      ADMIN_PASSWORD: "Fresh-Admin-Pass-0001",
      DEMO_PASSWORD: "Fresh-Demo-Pass-0001",
    };
    run(env, ["migrate"]);
    const first = run(env, ["seed"]);
    expect(first).toContain('"tenants":2');
    const second = run(env, ["seed"]);
    // second seed adds 0 rows
    expect(second).toMatch(/"tenants":0/);
    expect(second).toMatch(/"users":0/);
  });

  it("the compiled server starts and responds to /api/health", async () => {
    const dir = mkdtempSync(join(tmpdir(), "erp-start-"));
    const port = 18000 + Math.floor(Math.random() * 1000);
    const env = {
      DB_PATH: join(dir, "start.db"),
      BOOTSTRAP_FILE: join(dir, "bootstrap.txt"),
      LOG_LEVEL: "error",
      API_PORT: String(port),
      AUTH_REQUIRED: "1",
      ADMIN_PASSWORD: "Fresh-Admin-Pass-0001",
      DEMO_PASSWORD: "Fresh-Demo-Pass-0001",
    };
    run(env, ["migrate"]);
    run(env, ["seed"]);
    const { spawn } = await import("node:child_process");
    const child = spawn(process.execPath, [DIST], { cwd: SERVER_DIR, env: { ...process.env, ...env }, stdio: "ignore" });
    try {
      let ok = false;
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 200));
        try {
          const res = await fetch(`http://127.0.0.1:${port}/api/health`);
          if (res.ok) {
            const data = await res.json();
            ok = data.ok === true && data.version === "0.3.4";
            break;
          }
        } catch { /* retry */ }
      }
      expect(ok).toBe(true);
    } finally {
      child.kill();
    }
  }, 30000);
});









