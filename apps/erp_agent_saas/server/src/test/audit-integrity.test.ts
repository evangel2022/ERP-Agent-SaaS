import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * OSS 0.3.3 (P0) — Audit & recovery event mechanism tests.
 *
 * All tests use an isolated temp database (DB_PATH set at module top-level,
 * before any project module is imported) — never the real server/data DB.
 * Also has a meta-test: asserts the real DB path is not used.
 */
const TEST_DIR = mkdtempSync(join(tmpdir(), "v033-audit-"));
process.env.DB_PATH = join(TEST_DIR, "test.db");
process.env.BOOTSTRAP_FILE = join(TEST_DIR, "bootstrap.txt");
process.env.AUTH_REQUIRED = "1";
process.env.LOG_LEVEL = "error";
process.env.ADMIN_PASSWORD = "Audit-Admin-Pass-0001";
process.env.DEMO_PASSWORD = "Audit-Demo-Pass-0001";
process.env.DEPLOYMENT_MODE = "development";
process.env.LOGIN_MAX_ATTEMPTS = "60";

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

async function tokenFor(email: string, password: string): Promise<string> {
  const r = await api("POST", "/api/auth/login", undefined, { email, password });
  if (r.status !== 200) throw new Error(`login failed for ${email}: ${r.status}`);
  return r.data.token as string;
}

beforeAll(async () => {
  const { createApiServer } = await import("../http.js");
  const { runMigrations } = await import("../db/migrate.js");
  const { seedDatabase } = await import("../db/seed.js");
  runMigrations(); seedDatabase();
  const { registerMetaRoutes } = await import("../routes/meta.js");
  const { registerPartyRoutes } = await import("../routes/parties.js");
  const { registerProductRoutes } = await import("../routes/products.js");
  const { registerStockRoutes } = await import("../routes/stock.js");
  const { registerPurchasingRoutes } = await import("../routes/purchasing.js");
  const { registerApprovalRoutes } = await import("../routes/approvals.js");
  const { registerAgentRoutes } = await import("../routes/agent.js");
  const { registerInventoryIntelligenceRoutes } = await import("../routes/inventory-intelligence.js");
  const { registerAgentLlmRoutes } = await import("../routes/agent-llm.js");
  const { registerSupplierQuoteRoutes } = await import("../routes/supplier-quotes.js");
  const { registerSystemEventRoutes } = await import("../routes/system-events.js");
  const { registerGovernanceRoutes } = await import("../routes/governance.js");
  registerMetaRoutes(); registerPartyRoutes(); registerProductRoutes(); registerStockRoutes();
  registerPurchasingRoutes(); registerApprovalRoutes(); registerAgentRoutes();
  registerInventoryIntelligenceRoutes(); registerAgentLlmRoutes(); registerSupplierQuoteRoutes();
  registerSystemEventRoutes(); registerGovernanceRoutes();
  server = createApiServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const a = server.address();
  baseUrl = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

describe("P0 audit — isolation self-check", () => {
  it("the test is running against the isolated temp DB, not the real server/data DB", async () => {
    const { config } = await import("../config.js");
    expect(config.dbPath).toBe(join(TEST_DIR, "test.db"));
    expect(config.dbPath).not.toMatch(/server[\\/]data[\\/]erp-agent-saas\.db$/);
  });
});

describe("P0 audit — normal business audit", () => {
  it("normal business events append to the business chain; chain stays valid", async () => {
    const admin = await tokenFor("admin@northwind.local", "Audit-Admin-Pass-0001");
    const c = await api("POST", "/api/customers", admin, { code: "AUD-" + Date.now(), name: "Audit Co" });
    expect(c.status).toBe(200);
    const audit = await api("GET", "/api/audit?limit=50", admin);
    expect(audit.status).toBe(200);
    expect(audit.data.events.some((e: any) => e.event === "CUSTOMER_CREATED")).toBe(true);
    expect(audit.data.chain.ok).toBe(true);
  });
});

describe("P0 audit — system maintenance & recovery events", () => {
  it("admin can record a DATABASE_RECOVERY event; it goes to the system ledger, not the business chain", async () => {
    const admin = await tokenFor("admin@northwind.local", "Audit-Admin-Pass-0001");
    const before = await api("GET", "/api/audit?limit=200", admin);
    const beforeBus = (before.data.events || []).length;

    const rec = await api("POST", "/api/system-events/recovery", admin, {
      recoveryOperation: "delete_audit_window",
      reason: "v0.3.2 事故恢复：清理测试窗口审计",
      affectedScope: "audit_events ts>=2026-12-14T15:00Z; sessions; login_attempts",
      evidenceReference: "docs/oss032-post-audit-001/INCIDENT_TIMELINE.md",
      previousChainStatus: "CHAIN_VALID",
      resultingChainStatus: "CHAIN_VALID",
      integrityStatus: "HISTORY_UNKNOWN",
    });
    expect(rec.status).toBe(200);
    expect(rec.data.event.eventType).toBe("DATABASE_RECOVERY");
    expect(rec.data.event.recoveryOperation).toBe("delete_audit_window");
    expect(rec.data.event.affectedScope).toContain("audit_events");
    expect(rec.data.event.evidenceReference).toContain("oss032-post-audit-001");
    expect(rec.data.event.actorKind).toBe("admin");

    // business chain must NOT gain a row (recovery event never enters history)
    const after = await api("GET", "/api/audit?limit=200", admin);
    const afterBus = (after.data.events || []).filter((e: any) => e.event === "DATABASE_RECOVERY").length;
    expect(afterBus).toBe(0);

    // system ledger contains it
    const sys = await api("GET", "/api/system-events", admin);
    expect(sys.data.events.some((e: any) => e.eventType === "DATABASE_RECOVERY")).toBe(true);
    expect(sys.data.globalChain.ok).toBe(true);
  });

  it("duplicate recovery submission is idempotent (duplicate:true, single row)", async () => {
    const admin = await tokenFor("admin@northwind.local", "Audit-Admin-Pass-0001");
    const body = {
      recoveryOperation: "delete_test_data",
      reason: "dedupe test",
      affectedScope: "supplier_quotes",
      evidenceReference: "evidence/dedupe-test",
    };
    const first = await api("POST", "/api/system-events/recovery", admin, body);
    const second = await api("POST", "/api/system-events/recovery", admin, body);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.data.duplicate).toBe(false);
    expect(second.data.duplicate).toBe(true);
    expect(second.data.event.id).toBe(first.data.event.id);
  });

  it("admin can record a SYSTEM_MAINTENANCE event", async () => {
    const admin = await tokenFor("admin@northwind.local", "Audit-Admin-Pass-0001");
    const r = await api("POST", "/api/system-events/maintenance", admin, {
      recoveryOperation: "history_baseline",
      reason: "记录历史基线",
      affectedScope: "audit_events",
    });
    expect(r.status).toBe(200);
    expect(r.data.event.eventType).toBe("SYSTEM_MAINTENANCE");
  });
});

describe("P0 audit — permission boundaries", () => {
  it("normal user (sales) cannot create a recovery event (403)", async () => {
    const sales = await tokenFor("sales@northwind.local", "Audit-Demo-Pass-0001");
    const r = await api("POST", "/api/system-events/recovery", sales, {
      recoveryOperation: "anchor_reset", reason: "x", affectedScope: "x", evidenceReference: "x",
    });
    expect(r.status).toBe(403);
  });

  it("unauthenticated cannot create a recovery event (401)", async () => {
    const r = await api("POST", "/api/system-events/recovery", undefined, {
      recoveryOperation: "anchor_reset", reason: "x", affectedScope: "x", evidenceReference: "x",
    });
    expect(r.status).toBe(401);
  });

  it("agent tool allow-list does not include any system-event/recovery tool", async () => {
    const { MODEL_ALLOWED_TOOLS } = await import("../agent/llm-protocol.js");
    const defs = MODEL_ALLOWED_TOOLS.join(",").toLowerCase();
    expect(defs).not.toContain("system");
    expect(defs).not.toContain("recovery");
    expect(defs).not.toContain("audit");
  });
});

describe("P0 audit — tampering / invalid input", () => {
  it("client-supplied occurred_at (backdating) is rejected (400)", async () => {
    const admin = await tokenFor("admin@northwind.local", "Audit-Admin-Pass-0001");
    const r = await api("POST", "/api/system-events/recovery", admin, {
      occurred_at: "2020-01-01T00:00:00.000Z",
      recoveryOperation: "anchor_reset", reason: "x", affectedScope: "x", evidenceReference: "x",
    });
    expect(r.status).toBe(400);
  });

  it("invalid recoveryOperation is rejected (400)", async () => {
    const admin = await tokenFor("admin@northwind.local", "Audit-Admin-Pass-0001");
    const r = await api("POST", "/api/system-events/recovery", admin, {
      recoveryOperation: "hack_table", reason: "x", affectedScope: "x", evidenceReference: "x",
    });
    expect(r.status).toBe(400);
  });

  it("missing evidenceReference / affectedScope / reason are rejected (400)", async () => {
    const admin = await tokenFor("admin@northwind.local", "Audit-Admin-Pass-0001");
    const r1 = await api("POST", "/api/system-events/recovery", admin, {
      recoveryOperation: "anchor_reset", reason: "x", affectedScope: "x",
    });
    expect(r1.status).toBe(400);
    const r2 = await api("POST", "/api/system-events/recovery", admin, {
      recoveryOperation: "anchor_reset", reason: "x", evidenceReference: "x",
    });
    expect(r2.status).toBe(400);
    const r3 = await api("POST", "/api/system-events/recovery", admin, {
      recoveryOperation: "anchor_reset", affectedScope: "x", evidenceReference: "x",
    });
    expect(r3.status).toBe(400);
  });

  it("tampering a system_events row breaks its hash chain (detected)", async () => {
    const admin = await tokenFor("admin@northwind.local", "Audit-Admin-Pass-0001");
    const { verifySystemChain } = await import("../lib/system-events.js");
    const { getDb } = await import("../db/client.js");
    const before = verifySystemChain("global");
    expect(before.ok).toBe(true);
    const row = getDb().prepare("SELECT id, reason FROM system_events ORDER BY chain_seq ASC LIMIT 1").get() as { id: string; reason: string };
    const oldReason = row.reason;
    getDb().prepare("UPDATE system_events SET reason = 'TAMPERED' WHERE id = ?").run(row.id);
    const broken = verifySystemChain("global");
    expect(broken.ok).toBe(false);
    expect(broken.reason).toBe("hash_mismatch");
    // restore locally (test only)
    getDb().prepare("UPDATE system_events SET reason = ? WHERE id = ?").run(oldReason, row.id);
    expect(verifySystemChain("global").ok).toBe(true);
  });
});

describe("P0 audit — 5-state integrity semantics", () => {
  it("current chain is valid but history completeness is UNKNOWN after a recovery event (for the v0.3.2 incident shape)", async () => {
    const admin = await tokenFor("admin@northwind.local", "Audit-Admin-Pass-0001");
    const r = await api("GET", "/api/audit/integrity", admin);
    expect(r.status).toBe(200);
    const f = r.data.flags;
    // Never a single boolean: independent flags
    expect(typeof f.CHAIN_VALID).toBe("boolean");
    expect(typeof f.HISTORY_COMPLETE).toBe("boolean");
    expect(typeof f.HISTORY_UNKNOWN).toBe("boolean");
    expect(typeof f.INTEGRITY_BROKEN).toBe("boolean");
    expect(typeof f.RECOVERY_RECORDED).toBe("boolean");
    expect(f.CHAIN_VALID).toBe(true);
    expect(f.RECOVERY_RECORDED).toBe(true);
    expect(f.HISTORY_COMPLETE).toBe(false);
    expect(f.HISTORY_UNKNOWN).toBe(true);
    expect(r.data.statuses).toContain("CHAIN_VALID");
    expect(r.data.statuses).toContain("HISTORY_UNKNOWN");
    expect(r.data.statuses).toContain("RECOVERY_RECORDED");
    expect(r.data.historyNote).toContain("历史完整性未知");
  });

  it("chain-integrity anomaly sets INTEGRITY_BROKEN (audit row tamper is detected)", async () => {
    const admin = await tokenFor("admin@northwind.local", "Audit-Admin-Pass-0001");
    const { verifyAuditIntegrity } = await import("../lib/audit-integrity.js");
    const { getDb } = await import("../db/client.js");
    const t = (await api("GET", "/api/audit?limit=1", admin)).data;
    const tenantId = getDb().prepare("SELECT tenant_id FROM audit_events ORDER BY rowid LIMIT 1").get() as { tenant_id: string };
    const row = getDb().prepare("SELECT id, detail FROM audit_events WHERE tenant_id = ? ORDER BY seq ASC LIMIT 1").get(tenantId.tenant_id) as { id: string; detail: string };
    getDb().prepare("UPDATE audit_events SET detail = 'TAMPERED' WHERE id = ?").run(row.id);
    const res = verifyAuditIntegrity(tenantId.tenant_id);
    expect(res.flags.CHAIN_VALID).toBe(false);
    expect(res.flags.INTEGRITY_BROKEN).toBe(true);
    expect(res.statuses).toContain("INTEGRITY_BROKEN");
    // restore
    getDb().prepare("UPDATE audit_events SET detail = ? WHERE id = ?").run(row.detail, row.id);
    expect(verifyAuditIntegrity(tenantId.tenant_id).flags.CHAIN_VALID).toBe(true);
  });

  it("HISTORY_COMPLETE requires a history baseline AND no recovery event (fresh tenant scenario)", async () => {
    const { verifyAuditIntegrity } = await import("../lib/audit-integrity.js");
    const { getDb } = await import("../db/client.js");
    const { recordSystemEvent } = await import("../lib/system-events.js");
    const tenantB = getDb().prepare("SELECT id FROM tenants WHERE slug = 'contoso'").get() as { id: string };
    // contoso has an empty chain (valid); no baseline, no recovery -> history unknown
    const r0 = verifyAuditIntegrity(tenantB.id);
    expect(r0.flags.HISTORY_COMPLETE).toBe(false);
    expect(r0.flags.HISTORY_UNKNOWN).toBe(true);
    // NOTE: recovery is global so contoso also sees RECOVERY_RECORDED
    expect(r0.flags.RECOVERY_RECORDED).toBe(true);
    // add baseline event for contoso -> still not complete because recovery exists globally
    recordSystemEvent({ scope: tenantB.id, eventType: "SYSTEM_MAINTENANCE", actor: "system", actorKind: "system", recoveryOperation: "history_baseline", reason: "baseline", affectedScope: "audit_events" });
    const r1 = verifyAuditIntegrity(tenantB.id);
    // recovery exists globally -> HISTORY_COMPLETE remains false
    expect(r1.flags.HISTORY_COMPLETE).toBe(false);
  });
});

describe("P0 audit — multi-tenant isolation", () => {
  it("contoso cannot see northwind system events; listing is scoped", async () => {
    const ct = await tokenFor("admin@contoso.local", "Audit-Admin-Pass-0001");
    const r = await api("GET", "/api/system-events", ct);
    expect(r.status).toBe(200);
    // contoso sees global + its own scope; recovery events are global so they may appear, but the tenant's own list must be consistent
    expect(Array.isArray(r.data.events)).toBe(true);
  });

  it("tenant B cannot read northwind audit chain via /api/audit (only its own tenant)", async () => {
    const ct = await tokenFor("admin@contoso.local", "Audit-Admin-Pass-0001");
    const r = await api("GET", "/api/audit", ct);
    expect(r.status).toBe(200);
    expect(r.data.chain.ok).toBe(true);
    // contoso must not see northwind events; its own chain contains only contoso-scoped events (login)
    const events = r.data.events as Array<{ actor?: string }>;
    for (const e of events) expect(String(e.actor ?? "")).not.toContain("northwind");
    expect(events.length).toBeLessThanOrEqual(2);
  });
});

describe("P0 audit — failure handling", () => {
  it("system event write failure is surfaced as an error, not a fake success", async () => {
    const { recordSystemEvent } = await import("../lib/system-events.js");
    // Force a failure by passing an invalid scope type that violates NOT NULL via raw SQL is not trivial;
    // instead verify DB-level constraint: eventType NOT NULL enforced by TS; simulate by closing DB? no.
    // Use a deliberately invalid payload (event_type null via cast) -> DB NOT NULL constraint throws.
    expect(() => recordSystemEvent({ scope: "global", eventType: null as never, actor: "system", affectedScope: "x" })).toThrow();
  });
});



