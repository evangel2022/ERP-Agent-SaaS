import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import {
  MODEL_ALLOWED_TOOLS, MAX_TOOL_ROUNDS,
  resolveToolName, toolDefsForModel, validateModelToolCalls,
  pushAssistantToolCallMessage, pushToolResultMessage, trimContext,
} from "../agent/llm-protocol.js";

/**
 * OSS 0.3.2 — P0 Agent multi-turn tool-calling protocol tests (A–L).
 * No real network: pure unit tests + a LOCAL mock HTTP server.
 */

describe("P0 protocol — tool call validation (A/B/F/G/H/I/J)", () => {
  it("A. single tool call: valid id, allow-listed tool, JSON args accepted", () => {
    const r = validateModelToolCalls([
      { id: "call_1", function: { name: "inventory_analyze_risk", arguments: "{\"risk\":\"all\"}" } },
    ]);
    expect(r.accepted.length).toBe(1);
    expect(r.rejected.length).toBe(0);
    const a = r.accepted[0];
    expect(a.kind).toBe("ok");
    if (a.kind === "ok") {
      expect(a.id).toBe("call_1");
      expect(a.toolName).toBe("inventory.analyze_risk");
      expect(a.args).toEqual({ risk: "all" });
    }
  });

  it("B. multiple tool calls: order preserved and each id/result association intact", () => {
    const r = validateModelToolCalls([
      { id: "call_a", function: { name: "inventory_analyze_risk", arguments: "{}" } },
      { id: "call_b", function: { name: "inventory_compute_replenishment", arguments: "{}" } },
    ]);
    expect(r.accepted.length).toBe(2);
    expect(r.accepted.map((c) => (c.kind === "ok" ? c.id : ""))).toEqual(["call_a", "call_b"]);
    expect(r.accepted.map((c) => (c.kind === "ok" ? c.toolName : ""))).toEqual([
      "inventory.analyze_risk", "inventory.compute_replenishment",
    ]);
  });

  it("C. tool result message carries tool_call_id (wire format snake_case via wireMessages)", async () => {
    const { wireMessages } = await import("../llm/deepseek.js");
    const messages: Array<Record<string, unknown>> = [
      { role: "system", content: "sys" },
      { role: "user", content: "q" },
    ];
    pushAssistantToolCallMessage(messages, "", [{ id: "call_1", name: "inventory_analyze_risk", argumentsRaw: "{}" }]);
    pushToolResultMessage(messages, "call_1", { summary: "ok" });
    const wire = wireMessages(messages as never);
    expect(wire[2].role).toBe("assistant");
    expect((wire[2].tool_calls as any[])[0].id).toBe("call_1");
    expect(wire[3].role).toBe("tool");
    expect(wire[3].tool_call_id).toBe("call_1");
    expect(JSON.parse(String(wire[3].content)).summary).toBe("ok");
  });

  it("D. multi-turn: consecutive tool rounds keep all call/result ids linked", () => {
    const messages: Array<Record<string, unknown>> = [
      { role: "system", content: "sys" },
      { role: "user", content: "q" },
    ];
    // round 1
    pushAssistantToolCallMessage(messages, "", [{ id: "c1", name: "inventory_analyze_risk", argumentsRaw: "{}" }]);
    pushToolResultMessage(messages, "c1", { r: 1 });
    // round 2
    pushAssistantToolCallMessage(messages, "", [{ id: "c2", name: "inventory_compute_replenishment", argumentsRaw: "{}" }]);
    pushToolResultMessage(messages, "c2", { r: 2 });
    const ids = messages.filter((m) => m.role === "tool").map((m) => m.toolCallId);
    expect(ids).toEqual(["c1", "c2"]);
    const assistantIds = messages.filter((m) => m.role === "assistant").flatMap((m) => (m.toolCalls as any[]).map((t) => t.id));
    expect(assistantIds).toEqual(["c1", "c2"]);
  });

  it("E. context recovery: trimContext drops oldest turns but keeps system + recency", () => {
    const messages: Array<Record<string, unknown>> = [
      { role: "system", content: "S" },
      { role: "user", content: "old-1 ".repeat(50) },
      { role: "assistant", content: "old-2 ".repeat(50) },
      { role: "user", content: "newest" },
    ];
    const total = messages.reduce((n, m) => n + JSON.stringify(m).length, 0);
    const trimmed = trimContext(messages, Math.floor(total * 0.6));
    expect(trimmed.trimmed).toBeGreaterThan(0);
    expect(trimmed.messages[0].role).toBe("system");
    expect(trimmed.messages[trimmed.messages.length - 1].content).toBe("newest");
  });

  it("F. missing tool_call_id is synthesized (no crash, stable)", () => {
    const r = validateModelToolCalls([{ function: { name: "inventory_analyze_risk", arguments: "{}" } }]);
    expect(r.accepted.length).toBe(1);
    const a = r.accepted[0];
    expect(a.kind === "ok" && a.id).toBe("call_missing_0");
    expect(r.notes.some((n) => n.includes("缺少 id"))).toBe(true);
  });

  it("G. duplicate tool_call_id is rejected (keeps first, rejects second)", () => {
    const r = validateModelToolCalls([
      { id: "dup", function: { name: "inventory_analyze_risk", arguments: "{}" } },
      { id: "dup", function: { name: "inventory_compute_replenishment", arguments: "{}" } },
    ]);
    expect(r.accepted.length).toBe(1);
    expect(r.rejected.length).toBe(1);
    expect(r.rejected[0].code).toBe("DUPLICATE_TOOL_CALL_ID");
  });

  it("H. unknown tool name is rejected", () => {
    const r = validateModelToolCalls([{ id: "c1", function: { name: "payment_execute", arguments: "{}" } }]);
    expect(r.accepted.length).toBe(0);
    expect(r.rejected[0].code).toBe("UNKNOWN_TOOL");
    // forbidden capability name is also NOT in the allow-list
    expect(resolveToolName("delete_audit")).toBeNull();
  });

  it("I. invalid JSON args are rejected", () => {
    const r = validateModelToolCalls([{ id: "c1", function: { name: "inventory_analyze_risk", arguments: "{not json" } }]);
    expect(r.accepted.length).toBe(0);
    expect(r.rejected[0].code).toBe("INVALID_ARGS");
    const r2 = validateModelToolCalls([{ id: "c1", function: { name: "inventory_analyze_risk", arguments: "[1,2]" } }]);
    expect(r2.rejected[0].code).toBe("INVALID_ARGS");
  });

  it("J. incomplete tool call (no function / empty name) is rejected", () => {
    const r = validateModelToolCalls([{ id: "c1" } as never]);
    expect(r.accepted.length).toBe(0);
    expect(r.rejected[0].code).toBe("UNKNOWN_TOOL");
    const r2 = validateModelToolCalls([{ id: "c2", function: { name: "", arguments: "{}" } }]);
    expect(r2.rejected[0].code).toBe("UNKNOWN_TOOL");
  });

  it("schema-invalid args rejected before execution", () => {
    // inventory.analyze_risk schema: risk enum only; additionalProperties false
    const r = validateModelToolCalls([{ id: "c1", function: { name: "inventory_analyze_risk", arguments: "{\"risk\":\"nonsense\"}" } }]);
    expect(r.accepted.length).toBe(0);
    expect(["SCHEMA_INVALID", "UNKNOWN_TOOL"]).toContain(r.rejected[0].code);
  });
});

describe("P0 protocol — bounds & allow-list", () => {
  it("tool defs only expose the allow-list", () => {
    const defs = toolDefsForModel();
    expect(defs.length).toBe(MODEL_ALLOWED_TOOLS.length);
    const names = defs.map((d) => d.function.name);
    expect(names).toContain("inventory_analyze_risk");
    expect(names).not.toContain("payment_execute");
    expect(names).not.toContain("inventory_adjust_stock");
  });

  it("per-turn tool call count is capped (defensive bound)", () => {
    const calls = Array.from({ length: 20 }, (_, i) => ({ id: `c${i}`, function: { name: "inventory_analyze_risk", arguments: "{}" } }));
    const r = validateModelToolCalls(calls);
    expect(r.accepted.length).toBeLessThanOrEqual(8);
    expect(r.notes.some((n) => n.includes("上限"))).toBe(true);
  });

  it("MAX_TOOL_ROUNDS is bounded (no infinite loop)", () => {
    expect(MAX_TOOL_ROUNDS).toBeGreaterThanOrEqual(1);
    expect(MAX_TOOL_ROUNDS).toBeLessThanOrEqual(10);
  });
});

describe("P0 protocol — K/L: timeout/error + round limit via mock provider", () => {
  // Local mock server exercising the provider error propagation (no real API).
  let mock: Server;
  let mockBase = "";
  let mode: "ok" | "timeout" | "500" = "ok";

  beforeAll(async () => {
    mock = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        if (mode === "timeout") {
          setTimeout(() => { try { res.writeHead(200); res.end("{}"); } catch { /* ignore */ } }, 500);
          return;
        }
        if (mode === "500") { res.writeHead(500); res.end("boom"); return; }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          model: "deepseek-chat",
          choices: [{ finish_reason: "stop", message: { role: "assistant", content: "ok" } }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }));
      });
    });
    await new Promise<void>((r) => mock.listen(0, "127.0.0.1", () => r()));
    const a = mock.address();
    mockBase = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
  });

  afterAll(async () => { await new Promise<void>((r) => mock.close(() => r())); });

  it("K. timeout propagates as TIMEOUT error (no retries when maxRetries=0)", async () => {
    const { createDeepSeekProvider } = await import("../llm/deepseek.js");
    mode = "timeout";
    const p = createDeepSeekProvider({ baseUrl: mockBase, apiKey: "sk-mock", model: "deepseek-chat", timeoutMs: 80, maxRetries: 0, maxOutputTokens: 32, backoffMs: 1 });
    await expect(p.complete({ messages: [{ role: "user", content: "hi" }] })).rejects.toMatchObject({ code: "TIMEOUT" });
  });

  it("K2. server 5xx propagates as SERVER error", async () => {
    const { createDeepSeekProvider } = await import("../llm/deepseek.js");
    mode = "500";
    const p = createDeepSeekProvider({ baseUrl: mockBase, apiKey: "sk-mock", model: "deepseek-chat", timeoutMs: 2000, maxRetries: 0, maxOutputTokens: 32, backoffMs: 1 });
    await expect(p.complete({ messages: [{ role: "user", content: "hi" }] })).rejects.toMatchObject({ code: "SERVER" });
  });

  it("L. round limit: MAX_TOOL_ROUNDS bounds the loop (constant check)", () => {
    // The runtime loop uses for (round < MAX_TOOL_ROUNDS); the constant is exported
    // and verified to be a small finite bound above.
    expect(Number.isInteger(MAX_TOOL_ROUNDS)).toBe(true);
    expect(MAX_TOOL_ROUNDS).toBeLessThanOrEqual(5);
  });
});
