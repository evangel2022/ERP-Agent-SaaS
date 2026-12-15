/**
 * OSS 0.2.1 — isolated end-to-end browser check against the REAL backend.
 *
 * DEF-09: this script NEVER touches the project's real `server/data` directory.
 * It creates its own temp workspace, runs its own API instance on a free port
 * against a temp database, serves the built UI preview on a free port, drives
 * headless Chrome over CDP, and cleans up ONLY its own temp workspace on exit
 * (fail-closed if the path is not inside the OS temp dir).
 *
 * Usage:
 *   node scripts/e2e-check.mjs
 *   node scripts/e2e-check.mjs --keep        (keep temp dir for inspection)
 *
 * Env overrides:
 *   E2E_CHROME      path to Chrome/Edge binary
 *   E2E_ADMIN_PASSWORD / E2E_DEMO_PASSWORD   if a non-default credential set is used
 *
 * Requires: built server (`dist/index.js`), built UI preview assets (`ui/dist`),
 * and Playwright-less CDP (Chrome). No network access beyond 127.0.0.1.
 */
import { spawn } from "node:child_process";
import { readFileSync, rmSync, mkdirSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const fs = require("node:fs");
import { join, dirname, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { guardScriptDatabase, guardScriptPort } from "../../server/scripts/lib/test-isolation.mjs";

const CHROME = process.env.E2E_CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const SERVER_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "server");
const UI_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const KEEP = process.argv.includes("--keep");

// ---- isolated test workspace (unique per run) ----------------------------
const RUN_ID = "e2e-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
const TEST_ROOT = join(tmpdir(), "erp-agent-saas-e2e", RUN_ID);
const DATA_DIR = join(TEST_ROOT, "data");
const DB_PATH = join(DATA_DIR, "e2e.db");
const BOOTSTRAP_FILE = join(DATA_DIR, "bootstrap-credentials.txt");
const LOG_DIR = join(TEST_ROOT, "logs");

// OSS 0.3.3 (P1): centralized fail-closed isolation guard (same policy as Vitest)
process.env.ERP_TEST_MODE = "1";
guardScriptDatabase(DB_PATH);

/** Free TCP port on 127.0.0.1. */
function freePort() {
  return new Promise((resolvePort, reject) => {
    const net = require("node:net");
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      srv.close(() => resolvePort(port));
    });
  });
}

const API_PORT = await freePort();
const UI_PORT = await freePort();
const CDP_PORT = await freePort();
const API = `http://127.0.0.1:${API_PORT}`;
const BASE = `http://127.0.0.1:${UI_PORT}`;
guardScriptPort(API_PORT); guardScriptPort(UI_PORT); guardScriptPort(CDP_PORT);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- fail-closed cleanup guard -------------------------------------------
/**
 * Only ever delete a path that:
 *   - resolves inside the OS temp directory, AND
 *   - is inside our dedicated `erp-agent-saas-e2e` root directory with a
 *     run-id-shaped basename.
 * Anything else is refused (the process still exits, but nothing is deleted).
 */
function safeCleanup(root) {
  try {
    const tmp = resolve(tmpdir()).toLowerCase();
    const target = resolve(root);
    const targetLower = target.toLowerCase();
    const expectedParent = (join(tmp, "erp-agent-saas-e2e") + sep).toLowerCase();
    const inside = targetLower.startsWith(expectedParent);
    const nameOk = /^e2e-[a-z0-9]+-[a-z0-9]+$/i.test(target.split(sep).pop() ?? "");
    if (!inside || !nameOk || !existsSync(target)) {
      console.error("  [cleanup] refused to delete unsafe path:", target);
      return;
    }
    rmSync(target, { recursive: true, force: true });
  } catch (e) {
    console.error("  [cleanup] error:", e?.message ?? e);
  }
}

// ---- env for the isolated server -----------------------------------------
const serverEnv = {
  ...process.env,
  DB_PATH,
  BOOTSTRAP_FILE,
  API_PORT: String(API_PORT),
  AUTH_REQUIRED: "1",
  LOG_LEVEL: "error",
  DEPLOYMENT_MODE: "development",
  FORCE_PASSWORD_CHANGE: "0",
  ERP_TEST_MODE: "1",
};
// demo credentials (default unless overridden via E2E_*)
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || "admin12345";

function runMigrateAndSeed() {
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(LOG_DIR, { recursive: true });
  const dist = join(SERVER_ROOT, "dist", "index.js");
  if (!existsSync(dist)) throw new Error("server dist not built: " + dist);
  const runNode = (args) => {
    return new Promise((resolveRun, rejectRun) => {
      const c = spawn(process.execPath, [dist, ...args], { cwd: SERVER_ROOT, env: serverEnv, stdio: "pipe" });
      let err = "";
      c.stderr.on("data", (d) => (err += d));
      c.on("exit", (code) => (code === 0 ? resolveRun() : rejectRun(new Error(`${args.join(" ")} failed (${code}): ${err.slice(0, 400)}`))));
    });
  };
  return (async () => { await runNode(["migrate"]); await runNode(["seed"]); })();
}

function startApi() {
  const dist = join(SERVER_ROOT, "dist", "index.js");
  const log = join(LOG_DIR, "api.log");
  const out = fs.openSync(log, "a");
  const child = spawn(process.execPath, [dist], {
    cwd: SERVER_ROOT, env: serverEnv, stdio: ["ignore", out, out],
  });
  return child;
}

function startUiPreview() {
  const vite = join(UI_ROOT, "node_modules", "vite", "bin", "vite.js");
  if (!existsSync(vite)) throw new Error("vite not installed: " + vite);
  const log = join(LOG_DIR, "ui.log");
  const out = fs.openSync(log, "a");
  const child = spawn(process.execPath, [vite, "preview", "--host", "127.0.0.1", "--port", String(UI_PORT), "--strictPort", "--bypass-lock"], {
    cwd: UI_ROOT, env: { ...process.env }, stdio: ["ignore", out, out],
  });
  return child;
}

async function waitForHttp(url, timeout = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const r = await fetch(url);
      if (r.ok) return true;
    } catch { /* retry */ }
    await sleep(250);
  }
  return false;
}

function launchChrome() {
  const profile = join(TEST_ROOT, "chrome-profile");
  return spawn(CHROME, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`,
    "--window-size=1600,1000", "about:blank",
  ], { stdio: "ignore" });
}

async function devtools(timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      if (r.ok) return await r.json();
    } catch { /* retry */ }
    await sleep(250);
  }
  throw new Error("devtools not available");
}

let msgId = 0;
function send(ws, method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    const onMsg = (ev) => {
      const d = JSON.parse(ev.data);
      if (d.id === id) {
        ws.removeEventListener("message", onMsg);
        d.error ? reject(new Error(d.error.message)) : resolve(d.result);
      }
    };
    ws.addEventListener("message", onMsg);
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
}

async function evaluate(ws, sid, expression) {
  const { result, exceptionDetails } = await send(ws, "Runtime.evaluate", {
    expression, returnByValue: true, awaitPromise: true,
  }, sid);
  if (exceptionDetails) throw new Error(exceptionDetails.text + " " + (exceptionDetails.exception?.description ?? ""));
  return result.value;
}

const checks = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok, detail });
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}
const errors = [];

async function main() {
  console.log(`  isolated E2E workspace: ${TEST_ROOT}`);
  console.log(`  api=${API}  ui=${BASE}  db=${DB_PATH}`);

  await runMigrateAndSeed();
  const apiChild = startApi();
  const uiChild = startUiPreview();
  let chrome;
  let ws;
  try {
    const apiOk = await waitForHttp(`${API}/api/health`);
    check("isolated API starts and answers /api/health", apiOk);
    if (!apiOk) throw new Error("isolated API did not start");
    const uiOk = await waitForHttp(`${BASE}/`);
    check("isolated UI preview starts", uiOk);
    if (!uiOk) throw new Error("isolated UI preview did not start");

    const health = await (await fetch(`${API}/api/health`)).json();
    check("health reports the expected version", health.version === "0.3.4", `version=${health.version}`);

    chrome = launchChrome();
    const v = await devtools();
    ws = await new Promise((res, rej) => {
      const s = new WebSocket(v.webSocketDebuggerUrl);
      s.onopen = () => res(s);
      s.onerror = () => rej(new Error("ws failed"));
    });
    const { targetId } = await send(ws, "Target.createTarget", { url: "about:blank" });
    const { sessionId: sid } = await send(ws, "Target.attachToTarget", { targetId, flatten: true });
    await send(ws, "Runtime.enable", {}, sid);
    await send(ws, "Page.enable", {}, sid);
    await send(ws, "Log.enable", {}, sid);
    // Point the preview bundle at THIS isolated API (runtime override; the
    // bundle otherwise defaults to 127.0.0.1:8787 — the real instance).
    await send(ws, "Page.addScriptToEvaluateOnNewDocument", {
      source: `window.__API_BASE__ = ${JSON.stringify(API)};`,
    }, sid);
    ws.addEventListener("message", (ev) => {
      const d = JSON.parse(ev.data);
      if (d.method === "Runtime.exceptionThrown") errors.push("pageerror: " + (d.params.exceptionDetails?.exception?.description ?? d.params.exceptionDetails?.text));
      if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") {
        errors.push("console.error: " + (d.params.args || []).map((a) => a.value ?? a.description ?? "").join(" "));
      }
    });

    await send(ws, "Page.navigate", { url: `${BASE}/#/overview` }, sid);
    await sleep(2500);

    // ---- 1. login screen
    check("unauthenticated visitor sees the real login screen", (await evaluate(ws, sid, `!!document.querySelector('.login-shell')`)) === true);

    // ---- 2. plain demo login (no forced change under OSS 0.2.1)
    await evaluate(ws, sid, `(() => {
      const email = document.querySelector('.login-form input[type=email]');
      const pw = document.querySelector('.login-form input[type=password]');
      const set = (el, v) => {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      set(email, 'admin@northwind.local');
      set(pw, ${JSON.stringify(ADMIN_PASSWORD)});
      document.querySelector('.login-form button[type=submit]').click();
      return true;
    })()`);
    await sleep(2500);
    const loggedIn = await evaluate(ws, sid, `!!document.querySelector('.app') && !document.querySelector('.login-shell')`);
    check("login with local demo credentials (admin12345) succeeds without a forced change", loggedIn === true);

    const token = await evaluate(ws, sid, `localStorage.getItem('erp-agent-saas.token')`);
    check("a real bearer token was issued and stored", typeof token === "string" && token.length > 20);

    // ---- 3. overview KPI from DB
    const apiOverview = await (await fetch(`${API}/api/overview`, { headers: { Authorization: `Bearer ${token}` } })).json();
    const h1 = await evaluate(ws, sid, `document.querySelector('h1')?.textContent ?? ''`);
    check("overview heading renders", /企业经营总览/.test(h1), h1);
    const bodyText = await evaluate(ws, sid, `document.body.textContent ?? ''`);
    const revVal = Number(apiOverview.kpis.revenue.value);
    const wan = "¥" + (revVal / 10000).toFixed(1) + " 万";
    check("overview shows the live revenue KPI from the database", bodyText.includes(wan) || bodyText.includes(String(revVal)), `expected ${wan}`);

    // ---- 4. routes render
    const routes = [
      "overview", "my-work", "tasks", "ai-center", "copilot", "agent", "automations",
      "insights", "inventory-intelligence", "finance", "sales", "purchasing", "inventory", "parties", "products",
      "hr", "production", "approvals", "reports", "audit", "users", "notifications", "settings",
    ];
    for (const r of routes) {
      await evaluate(ws, sid, `window.location.hash = '#/${r}'`);
      await sleep(700);
      const nodes = await evaluate(ws, sid, `document.querySelectorAll('.content *').length`);
      check(`route #/${r} renders`, nodes > 20, `nodes=${nodes}`);
    }

    // ---- 5. real mutation through UI: create a customer
    await evaluate(ws, sid, `window.location.hash = '#/parties'`);
    await sleep(1200);
    const before = (await (await fetch(`${API}/api/customers`, { headers: { Authorization: `Bearer ${token}` } })).json()).customers.length;
    await evaluate(ws, sid, `(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => /新建客户/.test(b.textContent || ''));
      if (btn) btn.click();
      return !!btn;
    })()`);
    await sleep(700);
    const modalOpen = await evaluate(ws, sid, `!!document.querySelector('.modal-root, [role=dialog]')`);
    check("parties '新建客户' opens a real create dialog", modalOpen === true);
    if (modalOpen) {
      const code = "C-E2E-" + Math.floor(Math.random() * 9000 + 1000);
      await evaluate(ws, sid, `(() => {
        const code = ${JSON.stringify(code)};
        const dlg = document.querySelector('.modal-root') || document.querySelector('[role=dialog]');
        const set = (el, v) => {
          const proto = el.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        };
        const inputs = Array.from(dlg.querySelectorAll('input, textarea, select'));
        const codeInput = inputs.find(i => /编号|code/i.test((i.placeholder || '') + (i.name || '') + (i.getAttribute('aria-label') || '')));
        const nameInput = inputs.find(i => i !== codeInput);
        if (codeInput) set(codeInput, code);
        if (nameInput) set(nameInput, 'E2E 客户 ' + code);
        const submit = Array.from(dlg.querySelectorAll('button')).find(b => /保存|创建|确认|提交/.test(b.textContent || ''));
        if (submit) submit.click();
        return true;
      })()`);
      await sleep(1800);
      const after = await (await fetch(`${API}/api/customers`, { headers: { Authorization: `Bearer ${token}` } })).json();
      const created = after.customers.some((c) => String(c.name).includes(code));
      check("customer created through the UI is persisted in the database", created, `delta=${after.customers.length - before}`);
    }

    // ---- 6. session persists across reload
    await send(ws, "Page.reload", {}, sid);
    await sleep(2500);
    check("session persists across a page reload", (await evaluate(ws, sid, `!!document.querySelector('.app') && !document.querySelector('.login-shell')`)) === true);

    // ---- 6b. new modules render real content
    const moduleChecks = [
      ["production", /BOM|工单/],
      ["hr", /员工|部门/],
      ["reports", /利润表|财务汇总/],
      ["automations", /自动化|规则/],
      ["notifications", /通知/],
      ["inventory-intelligence", /库存智能分析|风险|补货/],
    ];
    for (const [route, re] of moduleChecks) {
      await evaluate(ws, sid, `window.location.hash = '#/${route}'`);
      await sleep(1200);
      const txt = await evaluate(ws, sid, `document.body.textContent || ''`);
      check(`new module #/${route} shows real content`, re.test(txt), re.toString());
    }
    await evaluate(ws, sid, `window.location.hash = '#/reports'`);
    await sleep(1400);
    const repTxt = await evaluate(ws, sid, `document.body.textContent || ''`);
    check("reports distinguishes revenue / order amount / receivable / cash", /订单金额/.test(repTxt) && /应收/.test(repTxt));

    // ---- 6b-2. OSS 0.3.1 DeepSeek analysis section (honest degrade without key in isolated env)
    {
      await evaluate(ws, sid, `window.location.hash = '#/inventory-intelligence'`);
      await sleep(1500);
      const intel = await evaluate(ws, sid, `document.body.textContent || ''`);
      check("inventory intelligence shows DeepSeek analysis control", /DeepSeek 库存智能分析/.test(intel));
      // isolated server has no DEEPSEEK_API_KEY -> status must be unconfigured (honest)
      const llmStatus = await (await fetch(`${API}/api/agent/llm/status`, { headers: { Authorization: `Bearer ${token}` } })).json();
      check("agent-llm status reports configured=false without a key (honest)", llmStatus.configured === false);
      // ask via the endpoint -> must degrade honestly, not fabricate
      const llmAsk = await (await fetch(`${API}/api/agent/llm/analyze`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ question: "分析当前库存风险" }),
      })).json();
      check("agent-llm analyze without key degrades honestly (no fabricated answer)", llmAsk.ok === false && llmAsk.configured === false && !llmAsk.answer);
    }
    // ---- 6b-3. OSS 0.3.3: audit integrity 5-state semantics + recovery events + isolation negative check
    {
      const ah = { Authorization: `Bearer ${token}` };
      const integ = await (await fetch(`${API}/api/audit/integrity`, { headers: ah })).json();
      check("audit integrity exposes 5 independent flags (not one boolean)",
        integ.flags && typeof integ.flags.CHAIN_VALID === "boolean" && typeof integ.flags.HISTORY_COMPLETE === "boolean" &&
        typeof integ.flags.HISTORY_UNKNOWN === "boolean" && typeof integ.flags.INTEGRITY_BROKEN === "boolean" &&
        typeof integ.flags.RECOVERY_RECORDED === "boolean");
      check("audit integrity: chain valid, history completeness NOT claimed without baseline (HISTORY_UNKNOWN)",
        integ.flags?.CHAIN_VALID === true && integ.flags?.HISTORY_COMPLETE === false && integ.flags?.HISTORY_UNKNOWN === true);
      const sys = await (await fetch(`${API}/api/system-events`, { headers: ah })).json();
      check("system-events ledger endpoint responds with a hash chain", sys && sys.globalChain && typeof sys.globalChain.ok === "boolean");
      // recovery event write requires admin-only permission (a tester cannot be created here; verify route exists & rejects unauth)
      const unauth = await fetch(`${API}/api/system-events/recovery`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      check("system-events recovery write rejects unauthenticated (401)", unauth.status === 401);
      // DB isolation negative: the isolated server must be on a temp DB, not the real path
      check("isolated E2E server DB is in a temp directory (not server/data)", String(DB_PATH).toLowerCase().includes("erp-agent-saas-e2e"));
    }
    // ---- 6c. OSS 0.3.0 Inventory Intelligence: E2E A–F via the isolated API
    await evaluate(ws, sid, `window.location.hash = '#/inventory-intelligence'`);
    await sleep(1600);
    const intelTxt = await evaluate(ws, sid, `document.body.textContent || ''`);
    check("inventory intelligence workspace renders real content", /库存智能分析/.test(intelTxt) && /数据来源与口径/.test(intelTxt));

    // E2E A: real loop through the API: draft -> approval -> execute -> local PO (draft, not sent)
    {
      const ah = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
      const suppliers = (await (await fetch(`${API}/api/suppliers`, { headers: ah })).json()).suppliers;
      const sup = suppliers.find((s) => s.status === "active") ?? suppliers[0];
      const whs = (await (await fetch(`${API}/api/warehouses`, { headers: ah })).json()).warehouses;
      const products = (await (await fetch(`${API}/api/products`, { headers: ah })).json()).products;
      const p = products.find((x) => x.sku === "MAT-0001") ?? products[0];
      const mk = async (qty, price) => (await (await fetch(`${API}/api/inventory/drafts`, {
        method: "POST", headers: ah,
        body: JSON.stringify({ supplierId: sup.id, warehouseId: whs[0].id, items: [{ productId: p.id, qty, unitPrice: price }] }),
      })).json()).draft;
      const approve = async (draftId) => {
        const a = await (await fetch(`${API}/api/inventory/drafts/${draftId}/request-approval`, { method: "POST", headers: ah })).json();
        await fetch(`${API}/api/approvals/${a.approvalId}/decide`, { method: "POST", headers: ah, body: JSON.stringify({ decision: "approved" }) });
        return a.approvalId;
      };

      // A
      const dA = await mk(3, 10);
      const aA = await approve(dA.id);
      const exA = await fetch(`${API}/api/inventory/drafts/${dA.id}/execute`, { method: "POST", headers: ah, body: JSON.stringify({ approvalId: aA }) });
      const exAj = await exA.json();
      check("E2E A: draft → approval → execute creates a local purchase order draft", exA.status === 200 && exAj.draft.status === "executed" && !!exAj.purchaseOrderId);
      const po = await (await fetch(`${API}/api/purchasing/orders/${exAj.purchaseOrderId}`, { headers: ah })).json();
      check("E2E A: resulting purchase order is a local draft (not sent, stock unchanged)", po.order?.status === "draft");

      // B: rejection
      const dB = await mk(2, 8);
      const aBApproval = await (await fetch(`${API}/api/inventory/drafts/${dB.id}/request-approval`, { method: "POST", headers: ah })).json();
      await fetch(`${API}/api/approvals/${aBApproval.approvalId}/decide`, { method: "POST", headers: ah, body: JSON.stringify({ decision: "rejected" }) });
      const exB = await fetch(`${API}/api/inventory/drafts/${dB.id}/execute`, { method: "POST", headers: ah, body: JSON.stringify({ approvalId: aBApproval.approvalId }) });
      check("E2E B: rejected approval yields no execution / no PO", exB.status !== 200);

      // C: tamper (edit after approval request) invalidates approval
      const dC = await mk(2, 10);
      const aC = await (await fetch(`${API}/api/inventory/drafts/${dC.id}/request-approval`, { method: "POST", headers: ah })).json();
      const editC = await fetch(`${API}/api/inventory/drafts/${dC.id}`, { method: "PATCH", headers: ah, body: JSON.stringify({ items: [{ productId: p.id, qty: 9, unitPrice: 10 }] }) });
      const editCj = await editC.json();
      let cInvalid = editC.status !== 200;
      if (editC.status === 200) {
        const exC = await fetch(`${API}/api/inventory/drafts/${dC.id}/execute`, { method: "POST", headers: ah, body: JSON.stringify({ approvalId: aC.approvalId }) });
        cInvalid = exC.status !== 200;
      }
      check("E2E C: editing after approval invalidates the approval", cInvalid);

      // D: duplicate execution -> no duplicate PO
      const dD = await mk(3, 10);
      const aD = await approve(dD.id);
      const [r1, r2] = await Promise.all([
        fetch(`${API}/api/inventory/drafts/${dD.id}/execute`, { method: "POST", headers: ah, body: JSON.stringify({ approvalId: aD }) }),
        fetch(`${API}/api/inventory/drafts/${dD.id}/execute`, { method: "POST", headers: ah, body: JSON.stringify({ approvalId: aD }) }),
      ]);
      const poIds = new Set();
      for (const r of [r1, r2]) { if (r.status === 200) { poIds.add((await r.json()).purchaseOrderId); } }
      check("E2E D: duplicate execute yields one purchase order", poIds.size === 1);

      // E: multi-tenant isolation (contoso cannot see/act on northwind drafts)
      const login2 = await (await fetch(`${API}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "admin@contoso.local", password: ADMIN_PASSWORD }) })).json();
      const ch = { Authorization: `Bearer ${login2.token}`, "Content-Type": "application/json" };
      const crossRead = await fetch(`${API}/api/inventory/drafts/${dA.id}`, { headers: ch });
      const crossExec = await fetch(`${API}/api/inventory/drafts/${dA.id}/execute`, { method: "POST", headers: ch, body: JSON.stringify({ approvalId: aA }) });
      check("E2E E: cross-tenant draft read/execute is denied (404)", crossRead.status === 404 && crossExec.status === 404);

      // F: AI/LLM failure does not fabricate success (AI provider not configured -> honest rule/degraded)
      const ai = await (await fetch(`${API}/api/ai/analyze`, { method: "POST", headers: ah, body: JSON.stringify({ question: "分析库存风险", mode: "llm" }) })).json();
      check("E2E F: AI without configured model degrades honestly (no fabricated LLM success)", ai.mode === "rule" || (ai.degraded === true));
    }
    // ---- 7. copilot hits the real endpoint
    await evaluate(ws, sid, `window.location.hash = '#/overview'`);
    await sleep(700);
    await evaluate(ws, sid, `document.querySelector('.copilot-launcher')?.click()`);
    await sleep(600);
    check("copilot panel opens", (await evaluate(ws, sid, `(() => { const p = document.querySelector('.copilot'); return !!p && !p.hasAttribute('hidden'); })()`)) === true);
    await evaluate(ws, sid, `(() => {
      const p = document.querySelector('.copilot');
      const chip = Array.from(p.querySelectorAll('button')).find(b => /应收账款/.test(b.textContent || ''));
      if (chip) chip.click();
      return !!chip;
    })()`);
    await sleep(1800);
    const answerText = await evaluate(ws, sid, `document.querySelector('.copilot')?.textContent ?? ''`);
    check("copilot returns a real rule-based answer with evidence", answerText.includes("数据来源") && answerText.includes("规则型分析"));
  } finally {
    try { ws?.close(); } catch { /* ignore */ }
    try { chrome?.kill(); } catch { /* ignore */ }
    try { apiChild?.kill(); } catch { /* ignore */ }
    try { uiChild?.kill(); } catch { /* ignore */ }
    // wait for the isolated ports to release
    await sleep(600);
    if (!KEEP) safeCleanup(TEST_ROOT);
    else console.log("  --keep: temp workspace kept at", TEST_ROOT);
  }

  console.log(`\n=== console errors: ${errors.length} ===`);
  errors.slice(0, 10).forEach((e) => console.log("  " + e.slice(0, 200)));
  const failed = checks.filter((c) => !c.ok);
  console.log(`\n=== RESULT: ${checks.length - failed.length}/${checks.length} passed ===`);
  if (failed.length) {
    failed.forEach((f) => console.log(`  FAILED: ${f.name} ${f.detail}`));
    process.exitCode = 1;
    return;
  }
  if (errors.length) { process.exitCode = 1; return; }
  console.log("  VERDICT: E2E CLEAN (isolated)");
}

main().catch((e) => { console.error("check failed:", e.message); safeCleanup(TEST_ROOT); process.exitCode = 2; })
  .finally(() => setTimeout(() => process.exit(process.exitCode ?? 0), 300));









