/**
 * UI 2.2 regression — real-browser proof that the Copilot panel can be closed.
 *
 * Run: node scripts/close-check.mjs
 *
 * Drives Chrome over CDP: opens the panel via the robot button, closes it via the
 * X button and via the robot toggle, and asserts that the element is actually
 * removed from layout (computed display === "none", zero bounding box).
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
const PORT = 9500 + Math.floor(Math.random() * 300);
const profile = mkdtempSync(join(tmpdir(), "eass-close-"));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function launch() {
  return spawn(CHROME, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    "--window-size=1400,900", "about:blank",
  ], { stdio: "ignore" });
}

async function devtools(timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) return await r.json();
    } catch { /* retry */ }
    await sleep(250);
  }
  throw new Error("devtools not available");
}

let id = 0;
function send(ws, method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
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
}

async function evaluate(ws, sid, expression) {
  const { result, exceptionDetails } = await send(ws, "Runtime.evaluate", {
    expression, returnByValue: true, awaitPromise: true,
  }, sid);
  if (exceptionDetails) throw new Error(exceptionDetails.text);
  return result.value;
}

const checks = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok, detail });
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}

async function main() {
  const chrome = launch();
  let ws;
  try {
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

    await send(ws, "Page.navigate", { url: `${BASE}/#/overview` }, sid);
    await sleep(2500); // let React mount + first paint

    const state = () => evaluate(ws, sid, `(() => {
      const el = document.querySelector('.copilot');
      if (!el) return { present: false };
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        present: true,
        hidden: el.hasAttribute('hidden'),
        display: cs.display,
        width: r.width,
        height: r.height,
        visible: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0,
      };
    })()`);

    const clickWidget = () => evaluate(ws, sid, `(() => {
      const w = document.querySelector('[data-testid="floating-copilot"]');
      const b = w.querySelector('button');
      b.click();
      return true;
    })()`);

    const clickX = () => evaluate(ws, sid, `(() => {
      const b = document.querySelector('.copilot button[aria-label="关闭 Copilot"]');
      if (!b) return false;
      b.click();
      return true;
    })()`);

    console.log("\n=== initial state (panel closed) ===");
    let s = await state();
    console.log("   ", JSON.stringify(s));
    check("panel exists in DOM", s.present === true);
    check("panel starts hidden", s.hidden === true);
    check("panel starts not visible", s.visible === false, `display=${s.display}`);

    console.log("\n=== click robot -> open ===");
    await clickWidget();
    await sleep(500);
    s = await state();
    console.log("   ", JSON.stringify(s));
    check("panel opens (visible)", s.visible === true, `display=${s.display} w=${s.width}`);

    console.log("\n=== click X close button ===");
    const clickedX = await clickX();
    check("X button found and clicked", clickedX === true);
    await sleep(600);
    s = await state();
    console.log("   ", JSON.stringify(s));
    check("panel hidden attribute set", s.hidden === true);
    check("panel display is none", s.display === "none", `display=${s.display}`);
    check("panel has zero width (off-screen)", s.width === 0, `width=${s.width}`);
    check("panel NOT visible", s.visible === false);

    console.log("\n=== click robot -> open again ===");
    await clickWidget();
    await sleep(500);
    s = await state();
    check("panel reopens", s.visible === true, `display=${s.display}`);

    console.log("\n=== click robot -> toggle closed ===");
    await clickWidget();
    await sleep(600);
    s = await state();
    console.log("   ", JSON.stringify(s));
    check("toggle closes panel", s.hidden === true);
    check("toggle leaves it display:none", s.display === "none", `display=${s.display}`);
    check("toggle leaves it not visible", s.visible === false);
  } finally {
    try { ws?.close(); } catch { /* ignore */ }
    chrome.kill();
  }

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n=== RESULT: ${checks.length - failed.length}/${checks.length} passed ===`);
  if (failed.length) {
    failed.forEach((f) => console.log(`  FAILED: ${f.name} ${f.detail}`));
    process.exit(1);
  }
  console.log("  VERDICT: PANEL CLOSES CORRECTLY");
  process.exit(0);
}

main().catch((e) => { console.error("check failed:", e.message); process.exit(2); });


