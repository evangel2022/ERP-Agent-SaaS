/**
 * UI 2.0 — browser console error check (headless).
 * Visits every route, collects console errors + page errors + failed requests.
 * Run: node scripts/console-check.mjs
 */
// OSS 0.3.3 (P2): this dev tool targets the REAL local services (127.0.0.1:5180 / 8787).
// It is NOT a test tool and is NOT shipped in the RC. Explicit opt-in required.
if (!process.argv.includes("--allow-real-service")) {
  console.error("[dev-tools] refused: this script connects to the REAL local services (127.0.0.1:5180/8787) and may change data; pass --allow-real-service to run.");
  process.exit(3);
}
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://127.0.0.1:5180";
const ROUTES = [
  "overview", "my-work", "tasks", "ai-center", "copilot", "agent", "automations",
  "insights", "finance", "sales", "purchasing", "inventory", "parties", "products",
  "hr", "production", "approvals", "reports", "audit", "users", "settings",
];

const PORT = 9333 + Math.floor(Math.random() * 200);
const profile = mkdtempSync(join(tmpdir(), "eass-cdp-"));

function launch() {
  return spawn(CHROME, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: "ignore" });
}

async function waitForDevtools(timeoutMs = 12000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) return await r.json();
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("devtools endpoint did not become available");
}

function wsConnect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.onopen = () => resolve(ws);
    ws.onerror = (e) => reject(new Error("ws error: " + e.message));
  });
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

const problems = [];
function record(route, kind, text) {
  problems.push({ route, kind, text: String(text).slice(0, 300) });
}

async function main() {
  const chrome = launch();
  let ws;
  try {
    const version = await waitForDevtools();
    ws = await wsConnect(version.webSocketDebuggerUrl);

    const { targetId } = await send(ws, "Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send(ws, "Target.attachToTarget", { targetId, flatten: true });

    await send(ws, "Runtime.enable", {}, sessionId);
    await send(ws, "Log.enable", {}, sessionId);
    await send(ws, "Page.enable", {}, sessionId);
    await send(ws, "Network.enable", {}, sessionId);

    ws.addEventListener("message", (ev) => {
      const d = JSON.parse(ev.data);
      if (d.method === "Runtime.exceptionThrown") {
        record("?", "pageerror", d.params.exceptionDetails?.exception?.description
          ?? d.params.exceptionDetails?.text ?? "unknown");
      }
      if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") {
        const txt = (d.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
        record("?", "console.error", txt);
      }
      if (d.method === "Log.entryAdded" && d.params.entry.level === "error") {
        record("?", "log.error", d.params.entry.text);
      }
      if (d.method === "Network.loadingFailed" && !d.params.canceled) {
        record("?", "request.failed", d.params.errorText);
      }
    });

    for (const route of ROUTES) {
      const before = problems.length;
      await send(ws, "Page.navigate", { url: `${BASE}/#/${route}` }, sessionId);
      await new Promise((r) => setTimeout(r, 900));
      const { result } = await send(ws, "Runtime.evaluate", {
        expression: "document.querySelectorAll('.content *').length",
        returnByValue: true,
      }, sessionId);
      const nodes = result.value ?? 0;
      // attribute anything recorded during this navigation to this route
      for (let i = before; i < problems.length; i++) problems[i].route = route;
      const status = nodes > 20 ? "OK " : "THIN";
      console.log(`  ${status} #/${route.padEnd(12)} domNodes=${nodes}`);
    }
  } finally {
    try { ws?.close(); } catch { /* ignore */ }
    chrome.kill();
  }

  console.log("\n=== RESULT ===");
  if (problems.length === 0) {
    console.log("  console errors: 0");
    console.log("  page errors:    0");
    console.log("  failed requests:0");
    console.log("  VERDICT: CLEAN");
    process.exit(0);
  }
  for (const p of problems) console.log(`  [${p.route}] ${p.kind}: ${p.text}`);
  console.log(`  TOTAL PROBLEMS: ${problems.length}`);
  process.exit(1);
}

main().catch((e) => {
  console.error("check failed:", e.message);
  process.exit(2);
});


