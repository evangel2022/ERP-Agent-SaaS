/**
 * OSS 0.1.0 — screenshot capture against the real backend.
 * Logs in via the API, injects the token into localStorage, then walks routes
 * and captures PNGs with headless Chrome over CDP.
 *
 * Run: node scripts/screenshots.mjs
 */
// OSS 0.3.3 (P2): this dev tool targets the REAL local services (127.0.0.1:5180 / 8787).
// It is NOT a test tool and is NOT shipped in the RC. Explicit opt-in required.
if (!process.argv.includes("--allow-real-service")) {
  console.error("[dev-tools] refused: this script connects to the REAL local services (127.0.0.1:5180/8787) and may change data; pass --allow-real-service to run.");
  process.exit(3);
}
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://127.0.0.1:5180";
const API = "http://127.0.0.1:8787";
const OUT = process.argv[2] || "E:\\AI-SAAS\\ERP-Agent-SaaS\\docs\\oss010\\screenshots";
const PORT = 9900 + Math.floor(Math.random() * 200);
const profile = mkdtempSync(join(tmpdir(), "eass-shot-"));
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const shots = [
  ["oss02-overview.png", "overview", "light"],
  ["oss03-overview-dark.png", "overview", "dark"],
  ["oss04-agent-workspace.png", "agent", "light"],
  ["oss05-approvals.png", "approvals", "light"],
  ["oss06-finance.png", "finance", "light"],
  ["oss07-sales.png", "sales", "light"],
  ["oss08-inventory.png", "inventory", "light"],
  ["oss09-insights.png", "insights", "light"],
  ["oss10-audit.png", "audit", "light"],
  ["oss11-copilot-workspace.png", "copilot", "light"],
  ["oss12-production.png", "production", "light"],
  ["oss13-hr.png", "hr", "light"],
  ["oss14-reports.png", "reports", "light"],
  ["oss15-automations.png", "automations", "light"],
  ["oss16-notifications.png", "notifications", "light"],
];

async function main() {
  // 1. get a real token — OSS 0.2.0: bootstrap credentials + forced change
  const { readFileSync } = await import("node:fs");
  const { join, dirname } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const serverRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "apps", "erp_agent_saas", "server");
  const btxt = readFileSync(join(serverRoot, "data", "bootstrap-credentials.txt"), "utf8");
  const adminPw = /^admin=(.+)$/m.exec(btxt)?.[1]?.trim();
  if (!adminPw) throw new Error("bootstrap credentials missing");
  const loginRes = await fetch(`${API}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@northwind.local", password: adminPw }),
  });
  let login = await loginRes.json();
  if (!login.token) throw new Error("login failed: " + JSON.stringify(login));
  if (login.mustChangePassword) {
    const newPw = "Shot-" + Math.random().toString(36).slice(2, 10) + "!Aa";
    const chg = await (await fetch(`${API}/api/auth/change-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${login.token}` },
      body: JSON.stringify({ currentPassword: adminPw, newPassword: newPw }),
    })).json();
    if (!chg.token) throw new Error("change-password failed: " + JSON.stringify(chg));
    login = { ...login, token: chg.token, user: { ...login.user, mustChangePassword: false } };
  }

  const chrome = spawn(CHROME, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    "--window-size=1600,1000", "about:blank",
  ], { stdio: "ignore" });

  let ws;
  try {
    const start = Date.now();
    let v;
    while (Date.now() - start < 15000) {
      try {
        const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
        if (r.ok) { v = await r.json(); break; }
      } catch { /* retry */ }
      await sleep(250);
    }
    if (!v) throw new Error("devtools unavailable");
    ws = await new Promise((res, rej) => {
      const s = new WebSocket(v.webSocketDebuggerUrl);
      s.onopen = () => res(s);
      s.onerror = () => rej(new Error("ws error"));
    });
    let id = 0;
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const myId = ++id;
      const onMsg = (ev) => {
        const d = JSON.parse(ev.data);
        if (d.id === myId) {
          ws.removeEventListener("message", onMsg);
          d.error ? reject(new Error(d.error.message)) : resolve(d.result);
        }
      };
      ws.addEventListener("message", onMsg);
      ws.send(JSON.stringify({ id: myId, method, params, sessionId }));
    });

    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId: sid } = await send("Target.attachToTarget", { targetId, flatten: true });
    await send("Page.enable", {}, sid);
    await send("Runtime.enable", {}, sid);
    await send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, sid);

    // 2. establish origin, inject the token, then reload so the app boots signed in
    await send("Page.navigate", { url: `${BASE}/#/overview` }, sid);
    await sleep(1500);
    await send("Runtime.evaluate", {
      expression: `localStorage.setItem('erp-agent-saas.token', ${JSON.stringify(login.token)});
        localStorage.setItem('erp-agent-saas.user', ${JSON.stringify(JSON.stringify(login.user))});
        location.reload();`,
    }, sid);
    await sleep(3000);
    const authed = await send("Runtime.evaluate", { expression: `!!document.querySelector('.app')`, returnByValue: true }, sid);
    console.log("  signed in:", authed.result?.value === true);

    for (const [file, route, theme] of shots) {
      // set the hash without a full reload so the session stays in place
      await send("Runtime.evaluate", {
        expression: `window.location.hash = '#/${route}?theme=${theme}';`,
      }, sid);
      await sleep(2200);
      const { data } = await send("Page.captureScreenshot", { format: "png" }, sid);
      writeFileSync(join(OUT, file), Buffer.from(data, "base64"));
      console.log(`  ${file}  (${route}, ${theme})`);
    }
  } finally {
    try { ws?.close(); } catch { /* ignore */ }
    chrome.kill();
  }
  console.log("done ->", OUT);
}

main().catch((e) => { console.error("screenshot failed:", e.message); process.exit(1); });






