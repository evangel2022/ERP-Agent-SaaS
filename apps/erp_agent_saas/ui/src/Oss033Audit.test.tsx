import { beforeEach, describe, it, expect } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { AuditPage } from "./pages/govern/Governance";

/**
 * OSS 0.3.3 (P0) — Audit integrity UI: the page must show the independent
 * 5-state flags (never only "chain ok"), and list recovery events from the
 * separate system ledger. Uses the shared fetch harness (vitest.setup.ts).
 */

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  localStorage.clear();
  localStorage.setItem("erp-agent-saas.token", "test-token-000");
});

describe("OSS 0.3.3 — audit integrity UI", () => {
  it("renders separate CHAIN_VALID / HISTORY_UNKNOWN / RECOVERY_RECORDED flags (not a single boolean)", async () => {
    render(<AuditPage />);
    await waitFor(() => expect(document.body.textContent).toContain("审计完整性"));
    const text = document.body.textContent ?? "";
    expect(text).toContain("CHAIN_VALID");
    expect(text).toContain("HISTORY_UNKNOWN");
    expect(text).toContain("RECOVERY_RECORDED");
    expect(text).toContain("HISTORY_COMPLETE=false");
    expect(text).toContain("历史完整性未知");
  });

  it("lists recovery events from the separate system ledger with operation/scope/evidence", async () => {
    render(<AuditPage />);
    await waitFor(() => expect(document.body.textContent).toContain("恢复/维护事件"));
    const text = document.body.textContent ?? "";
    expect(text).toContain("DATABASE_RECOVERY");
    expect(text).toContain("delete_audit_window");
    expect(text).toContain("evidence/recovery-record-001.md");
  });
});

