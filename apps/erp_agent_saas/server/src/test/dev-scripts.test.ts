import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

/**
 * OSS 0.3.3 (P2) — Dev script governance tests (read-only).
 * Proves:
 *  - dangerous scripts are NOT in the app scripts dir (so not in RC);
 *  - they live under dev-tools/;
 *  - running them without opt-in refuses (exit 3) and does not touch real services/APIs.
 */
const SERVER_ROOT = process.cwd(); // apps/erp_agent_saas/server
const PROJECT_ROOT = join(SERVER_ROOT, "..", "..", ".."); // E:\AI-SAAS\ERP-Agent-SaaS
const DEV_TOOLS = join(PROJECT_ROOT, "dev-tools");

const DANGEROUS = [
  "server/deepseek-online-check.mjs",
  "server/agent-llm-e2e-check.mjs",
  "ui/screenshots.mjs",
  "ui/close-check.mjs",
  "ui/console-check.mjs",
  "root/start-dev.ps1",
  "root/stop-dev.ps1",
];

describe("P2 dev-script governance", () => {
  it("dangerous scripts are not in apps/*/scripts (excluded from RC)", () => {
    const serverScripts = readdirSync(join(SERVER_ROOT, "scripts"));
    const uiScripts = readdirSync(join(SERVER_ROOT, "..", "ui", "scripts"));
    expect(serverScripts).not.toContain("deepseek-online-check.mjs");
    expect(serverScripts).not.toContain("agent-llm-e2e-check.mjs");
    expect(uiScripts).not.toContain("screenshots.mjs");
    expect(uiScripts).not.toContain("close-check.mjs");
    expect(uiScripts).not.toContain("console-check.mjs");
  });

  it("dangerous scripts exist under dev-tools/", () => {
    for (const rel of DANGEROUS) {
      expect(existsSync(join(DEV_TOOLS, rel))).toBe(true);
    }
  });

  it("each dangerous script has an explicit opt-in guard", () => {
    for (const rel of DANGEROUS) {
      const src = readFileSync(join(DEV_TOOLS, rel), "utf8");
      const hasOptIn = src.includes("--allow-real-api") || src.includes("--allow-real-service") || src.includes("-AllowRealStack");
      expect(hasOptIn, `${rel} must require explicit opt-in`).toBe(true);
    }
  });

  it("running the real-API script without --allow-real-api refuses (exit 3) and prints no key", () => {
    let out = "";
    let code = 0;
    try {
      out = execFileSync(process.execPath, [join(DEV_TOOLS, "server", "deepseek-online-check.mjs")], {
        encoding: "utf8", timeout: 15000, env: { ...process.env, DEEPSEEK_API_KEY: "" }, stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (e: any) {
      code = e.status ?? 1;
      out = String(e.stdout ?? "") + String(e.stderr ?? "");
    }
    expect(code).toBe(3);
    expect(out).toContain("refused");
    expect(out).not.toMatch(/sk-[A-Za-z0-9]{16,}/);
  });

  it("running the real-service script without --allow-real-service refuses (exit 3)", () => {
    let out = "";
    let code = 0;
    try {
      out = execFileSync(process.execPath, [join(DEV_TOOLS, "ui", "screenshots.mjs")], {
        encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (e: any) {
      code = e.status ?? 1;
      out = String(e.stdout ?? "") + String(e.stderr ?? "");
    }
    expect(code).toBe(3);
    expect(out).toContain("refused");
  });

  it("safe test scripts remain in app scripts dir", () => {
    const serverScripts = readdirSync(join(SERVER_ROOT, "scripts"));
    const uiScripts = readdirSync(join(SERVER_ROOT, "..", "ui", "scripts"));
    expect(serverScripts).toContain("perf-benchmark.mjs");
    expect(uiScripts).toContain("e2e-check.mjs");
    expect(uiScripts).toContain("perf-ui.mjs");
  });
});

