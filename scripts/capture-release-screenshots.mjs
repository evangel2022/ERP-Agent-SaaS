/**
 * OSS 0.3.4 — release screenshot capture (isolated).
 *
 * Spawns the real v0.3.4 API (temp DB + random port) and UI preview (random
 * port), then captures REAL screenshots with headless Chrome via CDP into
 * assets/images/. Never touches the real server/data DB or the default ports.
 *
 * Usage: node scripts/capture-release-screenshots.mjs
 */
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, "..");
const SERVER = join(ROOT, "apps", "erp_agent_saas", "server");
const UI = join(ROOT, "apps", "erp_agent_saas", "ui");
const OUT = join(ROOT, "assets", "images");
const CHROME = process.env.CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
mkdirSync(OUT, { recursive: true });

const RUN = mkdtempSync(join(tmpdir(), "v034-shots-"));
const DATA = join(RUN, "data");
mkdirSync(DATA, { recursive: true });
const DB_PATH = join(DATA, "shots.db");
const BOOTSTRAP = join(DATA, "bootstrap.txt");

function freePort() {
  return new Promise((res, rej) => {
    import("node:net").then(({ default: net }) => {
      const s = net.createServer();
      s.unref();
      s.on("error", rej);
      s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); });
    }).catch(rej);
  });
}
const API_PORT = await freePort();
const UI_PORT = await freePort();
const CDP_PORT = await freePort();
const API = `http://127.0.0.1:${API_PORT}`;
const BASE = `http://127.0.0.1:${UI_PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = {
  ...process.env,
  DB_PATH, BOOTSTRAP_FILE: BOOTSTRAP, API_PORT: String(API_PORT),
  AUTH_REQUIRED: "1", LOG_LEVEL: "error", DEPLOYMENT_MODE: "development",
  ADMIN_PASSWORD: "admin12345", DEMO_PASSWORD: "demo12345",
  LLM_PROVIDER: "none", ERP_TEST_MODE: "1", AGENT_TICK_MS: "5000",
};
execFileSync(process.execPath, [join(SERVER, "dist", "index.js"), "migrate"], { cwd: SERVER, env, stdio: "ignore" });
execFileSync(process.execPath, [join(SERVER, "dist", "index.js"), "seed"], { cwd: SERVER, env, stdio: "ignore" });

const apiChild = spawn(process.execPath, [join(SERVER, "dist", "index.js")], { cwd: SERVER, env, stdio: "ignore" });
const uiChild = spawn(process.execPath, [join(UI, "node_modules", "vite", "bin", "vite.js"), "preview", "--host", "127.0.0.1", "--port", String(UI_PORT), "--strictPort"], { cwd: UI, stdio: "ignore" });
const chrome = spawn(CHROME, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check",
  `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${join(RUN, "chrome")}`,
  "--window-size=1440,900", "about:blank",
], { stdio: "ignore" });

async function waitHttp(url, timeout = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* retry */ }
    await sleep(200);
  }
  throw new Error("timeout " + url);
}

let msgId = 0;
function send(ws, method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    const onMsg = (ev) => {
      const d = JSON.parse(ev.data);
      if (d.id === id) { ws.removeEventListener("message", onMsg); d.error ? reject(new Error(d.error.message)) : resolve(d.result); }
    };
    ws.addEventListener("message", onMsg);
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
}
async function evaluate(ws, sid, expression) {
  const { result, exceptionDetails } = await send(ws, "Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sid);
  if (exceptionDetails) throw new Error(exceptionDetails.text);
  return result.value;
}

async function api(method, path, token, body) {
  const h = { Authorization: `Bearer ${token}` };
  if (body) h["Content-Type"] = "application/json";
  const r = await fetch(`${API}${path}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
}
async function apiNoAuth(method, path, body) {
  const h = { "Content-Type": "application/json" };
  const r = await fetch(`${API}${path}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
}

async function shot(ws, sid, name, { width = 1440, height = 900 } = {}) {
  await send(ws, "Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }, sid);
  await sleep(350);
  const { data: b64 } = await send(ws, "Page.captureScreenshot", { format: "png", captureBeyondViewport: false }, sid);
  const buf = Buffer.from(b64, "base64");
  writeFileSync(join(OUT, name), buf);
  console.log(`  shot ${name} (${(buf.length / 1024).toFixed(0)} KB)`);
}

try {
  await waitHttp(`${API}/api/health`);
  await waitHttp(`${BASE}/`);

  // login (admin)
  const login = await apiNoAuth("POST", "/api/auth/login", { email: "admin@northwind.local", password: "admin12345" });
  if (login.status !== 200) throw new Error("login failed: " + JSON.stringify(login.data));
  const token = login.data.token;

  // seed a real approval + draft chain so procurement/approval/audit shots show real data
  const sup = (await api("GET", "/api/suppliers", token)).data.suppliers.find((s) => s.status === "active");
  const wh = (await api("GET", "/api/warehouses", token)).data.warehouses[0];
  const products = (await api("GET", "/api/products", token)).data.products;
  const p1 = products.find((x) => x.sku === "MAT-0001") || products[0];
  const p2 = products.find((x) => x.sku !== p1.sku) || products[1];
  const draft = await api("POST", "/api/inventory/drafts", token, {
    supplierId: sup.id, warehouseId: wh.id,
    items: [{ productId: p1.id, qty: 20, unitPrice: 12.5 }, { productId: p2.id, qty: 10, unitPrice: 8 }],
  });
  if (draft.status === 200) {
    const req = await api("POST", `/api/inventory/drafts/${draft.data.draft.id}/request-approval`, token);
    // leave the approval pending so the approval centre shows a real pending item
    void req;
  } else {
    console.warn("draft create skipped:", draft.status);
  }

  // connect CDP
  let ver = null;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`); if (r.ok) { ver = await r.json(); break; } } catch { /* retry */ }
    await sleep(200);
  }
  if (!ver) throw new Error("CDP not available");
  const ws = await new Promise((res, rej) => { const s = new WebSocket(ver.webSocketDebuggerUrl); s.onopen = () => res(s); s.onerror = () => rej(new Error("ws")); });
  const { targetId } = await send(ws, "Target.createTarget", { url: "about:blank" });
  const { sessionId: sid } = await send(ws, "Target.attachToTarget", { targetId, flatten: true });
  await send(ws, "Runtime.enable", {}, sid);
  await send(ws, "Page.enable", {}, sid);
  await send(ws, "Page.addScriptToEvaluateOnNewDocument", { source: `window.__API_BASE__ = ${JSON.stringify(API)};` }, sid);

  // login page (before token)
  await send(ws, "Page.navigate", { url: `${BASE}/` }, sid);
  await sleep(2200);
  await shot(ws, sid, "05-login.png");

  // inject token & reload
  await evaluate(ws, sid, `localStorage.setItem('erp-agent-saas.token', ${JSON.stringify(token)}); localStorage.setItem('erp-agent-saas.user', ${JSON.stringify(JSON.stringify(login.data.user))}); true`);
  await send(ws, "Page.reload", {}, sid);
  await sleep(2500);

  // main UI — overview
  await send(ws, "Page.navigate", { url: `${BASE}/#/overview` }, sid);
  await sleep(2500);
  await shot(ws, sid, "01-main-ui.png");

  // inventory intelligence
  await send(ws, "Page.navigate", { url: `${BASE}/#/inventory-intelligence` }, sid);
  await sleep(3000);
  await shot(ws, sid, "03-inventory-procurement.png");

  // approvals
  await send(ws, "Page.navigate", { url: `${BASE}/#/approvals` }, sid);
  await sleep(2500);
  await shot(ws, sid, "06-approvals.png");

  // audit + integrity
  await send(ws, "Page.navigate", { url: `${BASE}/#/audit` }, sid);
  await sleep(2600);
  await shot(ws, sid, "04-audit-integrity.png");

  // agent workspace — create a REAL inventory-intelligence run and advance it to the approval gate
  let agentRunId = "";
  {
    const created = await api("POST", "/api/agent/runs", token, { scenario: "inventory-intelligence" });
    if (created.status === 200 && created.data?.run?.id) {
      agentRunId = created.data.run.id;
      for (let i = 0; i < 6; i++) {
        const adv = await api("POST", `/api/agent/runs/${agentRunId}/advance`, token, {});
        const st = adv.data?.run?.status;
        if (st === "waiting_approval" || st === "completed" || st === "failed") break;
        await sleep(300);
      }
    } else {
      console.warn("agent run creation skipped:", created.status, JSON.stringify(created.data));
    }
  }
  await send(ws, "Page.navigate", { url: `${BASE}/#/agent` }, sid);
  await sleep(2600);
  // open the run detail (first run card)
  await evaluate(ws, sid, `(() => { const c = document.querySelector('.run-card'); if (c) { c.click(); return true; } return false; })()`);
  await sleep(1800);
  await shot(ws, sid, "07-agent-workspace.png");

  // Global Copilot: open the floating copilot and ask a real question
  await send(ws, "Page.navigate", { url: `${BASE}/#/overview` }, sid);
  await sleep(2200);
  await evaluate(ws, sid, `(() => {
    const btn = document.querySelector('.fcp__button');
    if (btn) btn.click();
    return !!btn;
  })()`);
  await sleep(900);
  // click a real quick-start suggestion so the panel renders a real rule-based answer
  const asked = await evaluate(ws, sid, `(() => {
    const btn = document.querySelector('.cp-purpose');
    if (btn) { btn.click(); return true; }
    const ta = document.querySelector('textarea.cp-input');
    if (!ta) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, '总结本月企业经营情况。');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    const send = document.querySelector('.cp-send');
    if (send) { send.click(); return true; }
    return false;
  })()`);
  await sleep(3200);
  await shot(ws, sid, "02-global-copilot.png");
  console.log("copilot submitted:", asked);

  ws.close();
  console.log(JSON.stringify({ ok: true, out: OUT, api: API, ui: BASE, run: RUN, tokenRenamed: true }, null, 2));
} catch (e) {
  console.error("screenshot capture failed:", e?.message ?? e);
  process.exitCode = 1;
} finally {
  try { chrome.kill(); } catch { /* ignore */ }
  try { apiChild.kill(); } catch { /* ignore */ }
  try { uiChild.kill(); } catch { /* ignore */ }
  await sleep(500);
}



