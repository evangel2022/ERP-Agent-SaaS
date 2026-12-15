/**
 * OSS 0.3.2 — P5 UI page-load performance (isolated).
 * Starts temp API + UI preview on random ports, drives headless Chromium via CDP,
 * measures navigation + render time for key pages (P50/P95 over a few runs).
 * Never touches the real DB / real ports. No real DeepSeek calls.
 */
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { guardScriptDatabase, guardScriptPort } from "../../server/scripts/lib/test-isolation.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const serverRoot = join(here, "..", "..", "server");
const uiRoot = join(here, "..", "..", "ui");
const CHROME = process.env.E2E_CHROME || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const runDir = mkdtempSync(join(tmpdir(), "v033-uiperf-"));
process.env.ERP_TEST_MODE = "1";
guardScriptDatabase(join(runDir, "test.db"));

function freePort() {
  return new Promise((resolve, reject) => {
    const net = require("node:net");
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
}
const { createRequire } = await import("node:module");
const require = createRequire(import.meta.url);

const apiPort = await freePort();
const uiPort = await freePort();
const cdpPort = await freePort();
guardScriptPort(apiPort); guardScriptPort(uiPort); guardScriptPort(cdpPort);
const API = `http://127.0.0.1:${apiPort}`;
const BASE = `http://127.0.0.1:${uiPort}`;

const serverEnv = {
  ...process.env,
  DB_PATH: join(runDir, "test.db"),
  BOOTSTRAP_FILE: join(runDir, "bootstrap.txt"),
  API_PORT: String(apiPort),
  AUTH_REQUIRED: "1",
  LOG_LEVEL: "error",
  DEPLOYMENT_MODE: "development",
  ADMIN_PASSWORD: "admin12345",
  DEMO_PASSWORD: "demo12345",
  LLM_PROVIDER: "none",
  AGENT_TICK_MS: "5000",
  ERP_TEST_MODE: "1",
};
execFileSync(process.execPath, [join(serverRoot, "dist", "index.js"), "migrate"], { cwd: serverRoot, env: serverEnv, stdio: "ignore" });
execFileSync(process.execPath, [join(serverRoot, "dist", "index.js"), "seed"], { cwd: serverRoot, env: serverEnv, stdio: "ignore" });

const apiChild = spawn(process.execPath, [join(serverRoot, "dist", "index.js")], { cwd: serverRoot, env: serverEnv, stdio: "ignore" });
const uiChild = spawn(process.execPath, [join(uiRoot, "node_modules", "vite", "bin", "vite.js"), "preview", "--host", "127.0.0.1", "--port", String(uiPort), "--strictPort", "--bypass-lock"], { cwd: uiRoot, stdio: "ignore" });
const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${join(runDir, "chrome")}`, "--window-size=1600,1000", "about:blank"], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitHttp(url, timeout = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* retry */ }
    await sleep(200);
  }
  throw new Error("timeout waiting " + url);
}

let msgId = 0;
function send(ws, method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    const onMsg = (ev) => { const d = JSON.parse(ev.data); if (d.id === id) { ws.removeEventListener("message", onMsg); d.error ? reject(new Error(d.error.message)) : resolve(d.result); } };
    ws.addEventListener("message", onMsg);
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
}
async function evaluate(ws, sid, expression) {
  const { result, exceptionDetails } = await send(ws, "Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sid);
  if (exceptionDetails) throw new Error(exceptionDetails.text);
  return result.value;
}
function pct(arr, p) { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.max(0, Math.ceil(p / 100 * s.length) - 1))] * 100) / 100; }

const results = { startedAt: new Date().toISOString(), runsPerPage: 3, pages: {} };
try {
  await waitHttp(`${API}/api/health`);
  await waitHttp(`${BASE}/`);
  // login via API to get a token (browser will store it in localStorage)
  const login = await (await fetch(`${API}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "admin@northwind.local", password: "admin12345" }) })).json();

  let v = null;
  for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${cdpPort}/json/version`); if (r.ok) { v = await r.json(); break; } } catch { /* retry */ } await sleep(200); }
  if (!v) throw new Error("cdp not available");
  const ws = await new Promise((res, rej) => { const s = new WebSocket(v.webSocketDebuggerUrl); s.onopen = () => res(s); s.onerror = () => rej(new Error("ws failed")); });
  const { targetId } = await send(ws, "Target.createTarget", { url: "about:blank" });
  const { sessionId: sid } = await send(ws, "Target.attachToTarget", { targetId, flatten: true });
  await send(ws, "Runtime.enable", {}, sid);
  await send(ws, "Page.enable", {}, sid);
  await send(ws, "Page.addScriptToEvaluateOnNewDocument", { source: `window.__API_BASE__ = ${JSON.stringify(API)};` }, sid);

  // set token into localStorage by navigating to the origin first
  await send(ws, "Page.navigate", { url: `${BASE}/` }, sid);
  await sleep(1500);
  await evaluate(ws, sid, `localStorage.setItem('erp-agent-saas.token', ${JSON.stringify(login.token)}); localStorage.setItem('erp-agent-saas.user', ${JSON.stringify(JSON.stringify(login.user))}); true`);
  // reload so App reads the stored session
  await send(ws, "Page.reload", {}, sid);
  await sleep(2500);

  const pages = [
    ["overview", "#/overview", "企业经营总览"],
    ["inventory-intelligence", "#/inventory-intelligence", "库存智能分析"],
    ["agent", "#/agent", "Agent"],
    ["parties", "#/parties", "客户与供应商"],
  ];
  for (const [key, hash, expectText] of pages) {
    const samples = [];
    for (let r = 0; r < 3; r++) {
      const t0 = Date.now();
      await send(ws, "Page.navigate", { url: `${BASE}/${hash}` }, sid);
      // wait until the expected heading appears (or timeout)
      let ok = false;
      for (let i = 0; i < 100; i++) {
        await sleep(100);
        const txt = await evaluate(ws, sid, `document.body.textContent || ''`);
        if (txt.includes(expectText)) { ok = true; break; }
      }
      const ms = Date.now() - t0;
      if (ok) samples.push(ms);
      await sleep(300);
    }
    results.pages[key] = { expect: expectText, samples: samples.length, p50: pct(samples, 50), p95: pct(samples, 95), min: samples.length ? Math.min(...samples) : null, max: samples.length ? Math.max(...samples) : null };
  }
  try { ws.close(); } catch { /* ignore */ }
  results.finishedAt = new Date().toISOString();
} catch (e) {
  results.error = String(e?.message ?? e);
} finally {
  try { chrome.kill(); } catch { /* ignore */ }
  try { apiChild.kill(); } catch { /* ignore */ }
  try { uiChild.kill(); } catch { /* ignore */ }
  await sleep(600);
}

const outIdx = process.argv.indexOf("--out");
if (outIdx !== -1 && process.argv[outIdx + 1]) { const outPath = process.argv[outIdx + 1]; mkdirSync(dirname(outPath), { recursive: true }); writeFileSync(outPath, JSON.stringify(results, null, 2), "utf8"); }
console.log(JSON.stringify(results, null, 2));


