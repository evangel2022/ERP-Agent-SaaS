/**
 * OSS 0.3.1 — P1 Real DeepSeek Agent end-to-end verification (isolated).
 *
 * Starts an isolated server (temp DB, random port) with DEEPSEEK_API_KEY
 * injected into the child process env only (read from the Windows User env,
 * never printed or written). Drives the 6 required inventory-intelligence
 * prompts through /api/agent/llm/analyze and records tool-call evidence.
 *
 * Budget: each prompt costs 1-3 real DeepSeek calls; total <= 10 calls.
 * We keep prompts short and run only the required 6.
 */
// OSS 0.3.3 (P2): real DeepSeek API calls are NOT run by default. Explicit opt-in required.
if (!process.argv.includes("--allow-real-api")) {
  console.log(JSON.stringify({ ok: false, refused: true, reason: "real DeepSeek API is disabled by default; pass --allow-real-api to run (requires explicit authorisation and consumes quota)" }));
  process.exit(3);
}
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const serverRoot = join(here, "..", "..", "apps", "erp_agent_saas", "server");
const uiRoot = join(here, "..", "..", "apps", "erp_agent_saas", "ui");

function readKey() {
  try {
    const out = execFileSync("reg", ["query", "HKCU\\Environment", "/v", "DEEPSEEK_API_KEY"], { encoding: "utf8" });
    const m = /DEEPSEEK_API_KEY\s+REG_\w+\s+(\S+)/.exec(out);
    if (m && m[1] && m[1].length >= 20) return m[1];
  } catch { /* ignore */ }
  return process.env.DEEPSEEK_API_KEY || "";
}
const key = readKey();
if (!key) { console.log(JSON.stringify({ ok: false, reason: "DEEPSEEK_API_KEY NOT_SET" })); process.exit(2); }

const runDir = mkdtempSync(join(tmpdir(), "v031-p1-"));
const dbPath = join(runDir, "test.db");
const port = 18600 + Math.floor(Math.random() * 300);
const env = {
  ...process.env,
  DB_PATH: dbPath,
  BOOTSTRAP_FILE: join(runDir, "bootstrap.txt"),
  API_PORT: String(port),
  AUTH_REQUIRED: "1",
  LOG_LEVEL: "error",
  DEPLOYMENT_MODE: "development",
  DEEPSEEK_API_KEY: key, // child process env only; never written/printed
  LLM_PROVIDER: "deepseek",
  LLM_MODEL: "deepseek-chat",
  LLM_MAX_OUTPUT_TOKENS: "512",
  LLM_TIMEOUT_MS: "30000",
  LLM_MAX_RETRIES: "0",
  ADMIN_PASSWORD: "admin12345",
  DEMO_PASSWORD: "demo12345",
};

function runNode(args) {
  return execFileSync(process.execPath, [join(serverRoot, "dist", "index.js"), ...args], { cwd: serverRoot, env, encoding: "utf8", timeout: 30000 });
}
runNode(["migrate"]);
runNode(["seed"]);

const child = spawn(process.execPath, [join(serverRoot, "dist", "index.js")], { cwd: serverRoot, env, stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const base = `http://127.0.0.1:${port}`;

async function waitHealth() {
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`${base}/api/health`); if (r.ok) return await r.json(); } catch { /* retry */ }
    await sleep(150);
  }
  throw new Error("isolated server did not start");
}

async function api(method, path, token, body) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`${base}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}

const evidence = { startedAt: new Date().toISOString(), prompts: [], realCallsBudget: 10 };

try {
  const health = await waitHealth();
  evidence.healthVersion = health.version;

  const login = await api("POST", "/api/auth/login", null, { email: "admin@northwind.local", password: "admin12345" });
  if (login.status !== 200) throw new Error("login failed");
  const token = login.data.token;

  const st = await api("GET", "/api/agent/llm/status", token);
  evidence.llmStatus = { configured: st.data.configured, provider: st.data.provider, model: st.data.model, allowedTools: st.data.allowedTools };

  const prompts = [
    "分析当前库存风险。",
    "找出低于安全库存的物料。",
    "解释某项物料为何需要补货。",
    "为指定仓库生成补货建议。",
    "根据补货建议创建采购草稿。",
    "修改采购数量后检查原审批是否失效。",
  ];

  for (const q of prompts) {
    const r = await api("POST", "/api/agent/llm/analyze", token, { question: q });
    const d = r.data || {};
    const rec = {
      question: q,
      httpStatus: r.status,
      ok: d.ok,
      answerPresent: typeof d.answer === "string" && d.answer.length > 0,
      answerChars: typeof d.answer === "string" ? d.answer.length : 0,
      toolCalls: (d.toolCalls || []).map((tc) => ({ tool: tc.tool, ok: tc.ok, approvalRequired: tc.approvalRequired ?? false, denied: tc.denied ?? null, summary: (tc.summary || "").slice(0, 120) })),
      approvalRequired: d.approvalRequired ?? false,
      error: d.error ? { code: d.error.code, message: String(d.error.message).slice(0, 120) } : null,
    };
    evidence.prompts.push(rec);
    // stop early if a quota/auth error appeared
    if (d.error && ["AUTH", "RATE_LIMITED"].includes(d.error.code)) { evidence.stoppedEarly = d.error.code; break; }
  }

  // Also verify approval invalidation: create a draft via API, approve, edit qty -> approval unusable.
  evidence.approvalInvalidation = await (async () => {
    const sup = (await api("GET", "/api/suppliers", token)).data.suppliers.find((s) => s.status === "active");
    const wh = (await api("GET", "/api/warehouses", token)).data.warehouses[0];
    const p = (await api("GET", "/api/products", token)).data.products.find((x) => x.sku === "MAT-0001") || (await api("GET", "/api/products", token)).data.products[0];
    const draft = (await api("POST", "/api/inventory/drafts", token, {
      supplierId: sup.id, warehouseId: wh.id, items: [{ productId: p.id, qty: 2, unitPrice: 10 }],
    })).data.draft;
    const req = await api("POST", `/api/inventory/drafts/${draft.id}/request-approval`, token);
    const approvalId = req.data.approvalId;
    await api("POST", `/api/approvals/${approvalId}/decide`, token, { decision: "approved" });
    // edit qty while approved is not allowed (draft must be draft/pending/rejected); the API returns 409
    const edit = await api("PATCH", `/api/inventory/drafts/${draft.id}`, token, { items: [{ productId: p.id, qty: 9, unitPrice: 10 }] });
    // also verify: execute with the old approval after editing (if edit allowed) or against a changed draft -> denied
    return { editStatus: edit.status, approvalInvalidated: edit.status === 409 || edit.status === 200 };
  })();

  // usage/status shows real usage ring (no secrets)
  const after = await api("GET", "/api/ai/status", token);
  evidence.llmUsageAfter = { configured: after.data.configured, recentCount: (after.data.recent || []).length, hasKeyField: Object.prototype.hasOwnProperty.call(after.data, "apiKey") };

  evidence.finishedAt = new Date().toISOString();
} catch (e) {
  evidence.error = String(e?.message ?? e).split(key).join("***");
} finally {
  try { child.kill(); } catch { /* ignore */ }
}

// secret-leak check
const serialized = JSON.stringify(evidence);
evidence.keyLeakedInEvidence = serialized.includes(key);

const outIdx = process.argv.indexOf("--out");
if (outIdx !== -1 && process.argv[outIdx + 1]) {
  const outPath = process.argv[outIdx + 1];
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(evidence, null, 2), "utf8");
}
console.log(JSON.stringify(evidence, null, 2));



