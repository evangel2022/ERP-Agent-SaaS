import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

/**
 * OSS 0.3.4 (D/E) — delivery script safety properties (read-only source assertions).
 * Ensures the operator scripts keep the safety guarantees documented in the README.
 */
const ROOT = join(process.cwd(), "..", "..", ".."); // project root
const scriptsDir = join(ROOT, "scripts");

function read(name: string) { return readFileSync(join(scriptsDir, name), "utf8"); }

describe("D/E delivery scripts", () => {
  it("start.ps1 / stop.ps1 / status.ps1 / package-rc.mjs exist", () => {
    for (const f of ["start.ps1", "stop.ps1", "status.ps1", "package-rc.mjs"]) {
      expect(existsSync(join(scriptsDir, f)), f).toBe(true);
    }
  });

  it("start.ps1 never kills a process by port (refuses conflict, never Stop-Process)", () => {
    const s = read("start.ps1");
    expect(s).not.toMatch(/Stop-Process/);
    // refuses when a port is held by a non-product process
    expect(s).toContain("will NOT kill it");
    // does not rebuild/migrate when our API is already running
    expect(s).toContain("NOT rebuilding/migrating");
    // records PIDs in .runtime
    expect(s).toContain("api.pid");
    expect(s).toContain("ui.pid");
  });

  it("stop.ps1 only stops PIDs recorded in .runtime and verifies the command line", () => {
    const s = read("stop.ps1");
    expect(s).toMatch(/runtime.*\.pid|\.runtime/);
    expect(s).toContain("REFUSING to stop");
    expect(s).toMatch(/Get-CimInstance Win32_Process/);
    expect(s).toMatch(/dist\[\\\\\/\]index\\\.js|dist\[\\\\\/\]index/);
    // must not kill by port polling alone
    expect(s).not.toMatch(/Get-NetTCPConnection[^\n]*\n[^\n]*Stop-Process/s);
  });

  it("start.ps1 supports -DbPath for isolated trial runs and -ApiPort/-UiPort", () => {
    const s = read("start.ps1");
    expect(s).toContain("$DbPath");
    expect(s).toContain("$ApiPort");
    expect(s).toContain("$UiPort");
    expect(s).toContain("$env:DB_PATH");
  });

  it("package-rc.mjs excludes forbidden content (dev-tools, node_modules, DB, .env, secrets)", () => {
    const s = read("package-rc.mjs");
    for (const token of ["dev-tools", "node_modules", ".db", "bootstrap-credentials", "sk-", "PRIVATE KEY", "release"]) {
      expect(s).toContain(token);
    }
  });
});

