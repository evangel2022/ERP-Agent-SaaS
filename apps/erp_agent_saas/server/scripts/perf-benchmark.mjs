/**
 * OSS 0.3.2 — P5 small-scale performance benchmark (isolated, repeatable).
 *
 * Starts an isolated API on a temp DB (never the real DB), seeds demo data,
 * and measures P50/P95 for:
 *   - inventory risk API
 *   - replenishment calculation API
 *   - purchase draft creation API
 *   - approval (request + decide) + execute
 *   - agent tool execution (R0 inventory.analyze_risk via llm-mock? no: direct tool)
 *   - UI page load (measured separately by browser E2E/perf script)
 *
 * Bounded: <=30 samples per endpoint; local only; no real DeepSeek calls.
 * Run: node scripts/perf-benchmark.mjs [--out docs/oss032/PERF_BENCHMARK.json]
 */
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { guardScriptDatabase, guardScriptPort } from "./lib/test-isolation.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const serverRoot = join(here, "..", "..", "server");
const runDir = mkdtempSync(join(tmpdir(), "v033-perf-"));
guardScriptDatabase(join(runDir, "test.db"));
const port = 18700 + Math.floor(Math.random() * 200);
guardScriptPort(port);
process.env.ERP_TEST_MODE = "1";
const env = {
  ...process.env,
  DB_PATH: join(runDir, "test.db"),
  BOOTSTRAP_FILE: join(runDir, "bootstrap.txt"),
  API_PORT: String(port),
  AUTH_REQUIRED: "1",
  LOG_LEVEL: "error",
  DEPLOYMENT_MODE: "development",
  ADMIN_PASSWORD: "admin12345",
  DEMO_PASSWORD: "demo12345",
  LLM_PROVIDER: "none",
  ERP_TEST_MODE: "1",
  AGENT_TICK_MS: "5000",
};
const runNode = (args) => execFileSync(process.execPath, [join(serverRoot, "dist", "index.js"), ...args], { cwd: serverRoot, env, encoding: "utf8", timeout: 30000 });
runNode(["migrate"]); runNode(["seed"]);

const child = spawn(process.execPath, [join(serverRoot, "dist", "index.js")], { cwd: serverRoot, env, stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const base = `http://127.0.0.1:${port}`;
let token = "";

async function waitHealth() {
  for (let i = 0; i < 80; i++) { try { const r = await fetch(`${base}/api/health`); if (r.ok) return; } catch { /* retry */ } await sleep(150); }
  throw new Error("server did not start");
}
async function api(method, path, body) {
  const h = {};
  if (token) h.Authorization = `Bearer ${token}`;
  if (body !== undefined) h["Content-Type"] = "application/json";
  const t0 = performance.now();
  const res = await fetch(`${base}${path}`, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  const ms = performance.now() - t0;
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data, ms };
}
function pct(arr, p) {
  if (arr.length === 0) return null;
  const s = [...arr].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil(p / 100 * s.length) - 1));
  return Math.round(s[idx] * 100) / 100;
}
function stats(label, arr) {
  const ok = arr.filter((x) => x > 0);
  return { label, samples: ok.length, p50: pct(ok, 50), p95: pct(ok, 95), min: ok.length ? Math.round(Math.min(...ok) * 100) / 100 : null, max: ok.length ? Math.round(Math.max(...ok) * 100) / 100 : null };
}

const N = 20; // samples per endpoint (bounded)
const results = { startedAt: new Date().toISOString(), samplesPerEndpoint: N, note: "isolated temp DB, local only, no real DeepSeek calls" };

try {
  await waitHealth();
  const login = await api("POST", "/api/auth/login", { email: "admin@northwind.local", password: "admin12345" });
  token = login.data.token;
  const sup = (await api("GET", "/api/suppliers")).data.suppliers.find((s) => s.status === "active");
  const wh = (await api("GET", "/api/warehouses")).data.warehouses[0];
  const p1 = (await api("GET", "/api/products")).data.products.find((p) => p.sku === "MAT-0001");

  // 1. inventory risk API
  const risk = []; for (let i = 0; i < N; i++) { const r = await api("GET", "/api/inventory/intelligence/risk"); if (r.status === 200) risk.push(r.ms); }
  results.inventoryRisk = stats("inventory risk API", risk);

  // 2. replenishment calculation
  const repl = []; for (let i = 0; i < N; i++) { const r = await api("GET", "/api/inventory/intelligence/replenishment"); if (r.status === 200) repl.push(r.ms); }
  results.replenishment = stats("replenishment calculation API", repl);

  // 3. purchase draft creation
  const draftMs = []; let lastDraftId = "";
  for (let i = 0; i < N; i++) {
    const r = await api("POST", "/api/inventory/drafts", { supplierId: sup.id, warehouseId: wh.id, items: [{ productId: p1.id, qty: 1 + i, unitPrice: 10 }] });
    if (r.status === 200) { draftMs.push(r.ms); lastDraftId = r.data.draft.id; }
  }
  results.purchaseDraftCreate = stats("purchase draft creation API", draftMs);

  // 4. approval request + decide + execute (one loop, measure each)
  const reqMs = [], decMs = [], execMs = [];
  for (let i = 0; i < Math.min(10, N); i++) {
    const d = await api("POST", "/api/inventory/drafts", { supplierId: sup.id, warehouseId: wh.id, items: [{ productId: p1.id, qty: 1, unitPrice: 10 }] });
    if (d.status !== 200) continue;
    const did = d.data.draft.id;
    const a = await api("POST", `/api/inventory/drafts/${did}/request-approval`);
    if (a.status !== 200) continue;
    reqMs.push(a.ms);
    const ap = a.data.approvalId;
    const dec = await api("POST", `/api/approvals/${ap}/decide`, { decision: "approved" });
    if (dec.status === 200) decMs.push(dec.ms);
    const ex = await api("POST", `/api/inventory/drafts/${did}/execute`, { approvalId: ap });
    if (ex.status === 200) execMs.push(ex.ms);
  }
  results.approvalRequest = stats("approval request API", reqMs);
  results.approvalDecide = stats("approval decide API", decMs);
  results.draftExecute = stats("draft execute API (creates local draft PO)", execMs);

  // 5. agent tool execution (R0 via the agent-llm endpoint would call LLM; instead measure
  //    the R0 tool-time through a local mock-free path: the agent-llm endpoint is unconfigured
  //    here (LLM_PROVIDER=none) so we measure the honest-degrade path + one agent-runtime tick).
  const run = await api("POST", "/api/agent/runs", { scenario: "inventory-intelligence" });
  const runMs = []; if (run.status === 200) { const rid = run.data.run.id; for (let i = 0; i < N; i++) { const t0 = performance.now(); const r = await api("GET", `/api/agent/runs/${rid}`); if (r.status === 200) runMs.push(performance.now() - t0); } }
  results.agentRunPoll = stats("agent run detail poll", runMs);

  results.timings = { draftId: lastDraftId };
  results.finishedAt = new Date().toISOString();
} catch (e) {
  results.error = String(e?.message ?? e);
} finally {
  try { child.kill(); } catch { /* ignore */ }
}

const outIdx = process.argv.indexOf("--out");
if (outIdx !== -1 && process.argv[outIdx + 1]) {
  const outPath = process.argv[outIdx + 1];
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(results, null, 2), "utf8");
}
console.log(JSON.stringify(results, null, 2));

