import { describe, expect, it, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { InventoryIntelligencePage } from "./pages/erp/InventoryIntelligencePage";
import { resetFetchHandlers } from "./test/harness";

/**
 * OSS 0.3.0 — UI tests for the Inventory Intelligence workspace.
 * The global harness mock (vitest.setup) already serves the new endpoints.
 */

beforeEach(() => {
  localStorage.clear();
  resetFetchHandlers();
});

describe("OSS 0.3.0 — InventoryIntelligencePage", () => {
  it("renders the real risk analysis (summary, items) from the API", async () => {
    render(<InventoryIntelligencePage />);
    expect(screen.getAllByText("库存智能分析").length).toBeGreaterThan(0);
    // heading + data from the mocked API
    await waitFor(() => expect(document.body.textContent).toContain("数据来源与口径"));
    await waitFor(() => expect(document.body.textContent).toContain("PRD-1001"));
    // KPI cards show counts
    expect(document.body.textContent).toContain("缺货");
    expect(document.body.textContent).toContain("补货建议");
  });

  it("shows the risk / replenishment / drafts / policies tabs", async () => {
    render(<InventoryIntelligencePage />);
    await waitFor(() => expect(document.body.textContent).toContain("库存风险"));
    for (const label of ["库存风险", "补货建议", "采购草稿", "采购策略"]) {
      expect(document.body.textContent).toContain(label);
    }
  });

  it("opens a suggestion detail drawer with explainable basis and provenance", async () => {
    render(<InventoryIntelligencePage />);
    await waitFor(() => expect(document.body.textContent).toContain("PRD-1001"));
    // click the table row to open detail
    const cell = Array.from(document.querySelectorAll("td")).find((td) => td.textContent?.includes("PRD-1001"));
    expect(cell).toBeTruthy();
    fireEvent.click(cell!);
    await waitFor(() => expect(document.body.textContent).toContain("计算依据"));
    // provenance markers are present
    expect(document.body.textContent).toContain("已验证数据");
    expect(document.body.textContent).toContain("系统假设");
  });

  it("switches to the drafts tab and lists persisted drafts", async () => {
    render(<InventoryIntelligencePage />);
    await waitFor(() => expect(document.body.textContent).toContain("采购草稿"));
    const draftsTab = Array.from(document.querySelectorAll("button")).find((b) => /采购草稿/.test(b.textContent ?? ""));
    expect(draftsTab).toBeTruthy();
    fireEvent.click(draftsTab!);
    await waitFor(() => expect(document.body.textContent).toContain("DRF-2026-0001"));
    expect(document.body.textContent).toContain("内部可编辑建议");
  });
});

describe("OSS 0.3.1 — DeepSeek analysis section", () => {
  it("shows the DeepSeek analysis control and runs a mock analyze returning tool-call evidence", async () => {
    render(<InventoryIntelligencePage />);
    await waitFor(() => expect(document.body.textContent).toContain("DeepSeek 库存智能分析"));
    const btn = Array.from(document.querySelectorAll("button")).find((b) => /DeepSeek 分析/.test(b.textContent ?? ""));
    expect(btn).toBeTruthy();
    fireEvent.click(btn!);
    await waitFor(() => expect(document.body.textContent).toContain("依据工具返回"));
    // tool execution evidence is rendered
    expect(document.body.textContent).toContain("inventory.analyze_risk");
    expect(document.body.textContent).toContain("工具执行过程");
  });
});

describe("OSS 0.3.2 — LLM result states", () => {
  it("shows round-limit / timeout / tool-failure states from the analyze response", async () => {
    const { setFetchHandler, resetFetchHandlers } = await import("./test/harness");
    render(<InventoryIntelligencePage />);
    await waitFor(() => expect(document.body.textContent).toContain("DeepSeek 库存智能分析"));
    // round limit
    setFetchHandler("/api/agent/llm/analyze", () => ({
      ok: false, configured: true, rounds: 3, roundLimitHit: true, answer: null,
      toolCalls: [{ tool: "inventory.analyze_risk", ok: true }],
      error: { code: "ROUND_LIMIT", message: "工具调用轮数达到上限 (3)" },
    }));
    const btn = Array.from(document.querySelectorAll("button")).find((b) => /DeepSeek 分析/.test(b.textContent ?? ""));
    fireEvent.click(btn!);
    await waitFor(() => expect(document.body.textContent).toContain("工具调用轮数达到上限"));
    // timeout
    resetFetchHandlers();
    setFetchHandler("/api/agent/llm/analyze", () => ({
      ok: false, configured: true, rounds: 1, roundLimitHit: false, answer: null,
      toolCalls: [], error: { code: "TIMEOUT", message: "LLM 请求超时" },
    }));
    fireEvent.click(btn!);
    await waitFor(() => expect(document.body.textContent).toContain("模型调用失败（TIMEOUT）"));
    // tool failure
    resetFetchHandlers();
    setFetchHandler("/api/agent/llm/analyze", () => ({
      ok: false, configured: true, rounds: 2, answer: "partial",
      toolCalls: [{ tool: "inventory.analyze_risk", ok: false, failed: "boom", code: "TOOL_FAILED" }],
      error: null,
    }));
    fireEvent.click(btn!);
    await waitFor(() => expect(document.body.textContent).toContain("有工具执行失败"));
  });
});
