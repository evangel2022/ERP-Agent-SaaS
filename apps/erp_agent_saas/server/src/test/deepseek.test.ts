import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import { createDeepSeekProvider, recentLlmUsage, resetLlmUsage, usageSummaryByDay } from "../llm/deepseek.js";
import { LlmError } from "../llm/types.js";

/**
 * DeepSeek provider tests against a LOCAL mock HTTP server (no real network,
 * no API key). The mock's behaviour is scripted per test via `plan`.
 */

interface MockCall {
  method: string;
  url: string;
  authorization: string | undefined;
  body: any;
}

type Reply =
  | { kind: "json"; status: number; body: unknown; headers?: Record<string, string> }
  | { kind: "delay"; status: number; body: unknown; delayMs: number }
  | { kind: "raw"; status: number; text: string };

let server: Server;
let baseUrl = "";

/** Queue of replies; the last entry repeats if the queue runs dry. */
let plan: Reply[] = [];
let calls: MockCall[] = [];

const OK_BODY = {
  id: "chatcmpl-test",
  model: "deepseek-chat",
  choices: [{ message: { role: "assistant", content: "这是基于真实数据的回答。" }, finish_reason: "stop" }],
  usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
};

function okReply(): Reply {
  return { kind: "json", status: 200, body: OK_BODY };
}

const TEST_KEY = "sk-test-secret-key-must-never-leak-1234567890";

function makeProvider(overrides: Record<string, unknown> = {}) {
  return createDeepSeekProvider({
    baseUrl,
    apiKey: TEST_KEY,
    model: "deepseek-chat",
    timeoutMs: 150,
    maxRetries: 2,
    maxOutputTokens: 800,
    backoffMs: 5,
    ...overrides,
  });
}

beforeAll(async () => {
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let body: unknown;
      try { body = raw ? JSON.parse(raw) : undefined; } catch { body = raw; }
      calls.push({ method: req.method ?? "", url: req.url ?? "", authorization: req.headers.authorization, body });

      const next: Reply = plan.length > 1 ? plan.shift()! : (plan[0] ?? okReply());
      const send = (r: Reply) => {
        if (r.kind === "json") {
          const text = JSON.stringify(r.body);
          res.writeHead(r.status, { "Content-Type": "application/json", ...(r.headers ?? {}) });
          res.end(text);
        } else if (r.kind === "raw") {
          res.writeHead(r.status, { "Content-Type": "text/plain" });
          res.end(r.text);
        } else {
          setTimeout(() => {
            if (res.writableEnded) return;
            res.writeHead(r.status, { "Content-Type": "application/json" });
            res.end(JSON.stringify(r.body));
          }, r.delayMs);
        }
      };
      send(next);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no mock server address");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  plan = [];
  calls = [];
  resetLlmUsage();
});

const ask = (p: ReturnType<typeof makeProvider>, extra: Partial<Parameters<typeof p.complete>[0]> = {}) =>
  p.complete({
    messages: [
      { role: "system", content: "sys" },
      { role: "user", content: "总结本月经营情况" },
    ],
    ...extra,
  });

describe("DeepSeek provider", () => {
  it("1. happy path: parses content, usage and elapsedMs; posts /chat/completions with bearer auth", async () => {
    plan = [okReply()];
    const p = makeProvider();
    const res = await ask(p);
    expect(res.content).toBe("这是基于真实数据的回答。");
    expect(res.model).toBe("deepseek-chat");
    expect(res.usage).toEqual({ promptTokens: 120, completionTokens: 30, totalTokens: 150 });
    expect(res.finishReason).toBe("stop");
    expect(typeof res.elapsedMs).toBe("number");

    // 10. endpoint URL built from baseUrl; method + auth header + body shape
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe("/chat/completions");
    expect(calls[0].authorization).toBe(`Bearer ${TEST_KEY}`);
    expect(calls[0].body.model).toBe("deepseek-chat");
    expect(calls[0].body.stream).toBe(false);
    expect(calls[0].body.max_tokens).toBe(800);
    expect(calls[0].body.temperature).toBe(0.2);
    expect(calls[0].body.messages).toHaveLength(2);
  });

  it("2. 429 then 200: retries and succeeds (2 calls)", async () => {
    plan = [
      { kind: "json", status: 429, body: { error: { message: "rate limited" } } },
      okReply(),
    ];
    const p = makeProvider();
    const res = await ask(p);
    expect(res.content).toBeTruthy();
    expect(calls).toHaveLength(2);
  });

  it("3. 401 → AUTH, no retry (1 call)", async () => {
    plan = [{ kind: "json", status: 401, body: { error: { message: "invalid key" } } }];
    const p = makeProvider();
    const err = await ask(p).catch((e) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).code).toBe("AUTH");
    expect((err as LlmError).retryable).toBe(false);
    expect((err as LlmError).status).toBe(401);
    expect(calls).toHaveLength(1);
    // The key must never appear in the error message.
    expect((err as LlmError).message).not.toContain(TEST_KEY);
  });

  it("4. 500 twice then 200 → retries succeed (3 calls) with maxRetries=2", async () => {
    plan = [
      { kind: "json", status: 500, body: { error: { message: "boom" } } },
      { kind: "json", status: 503, body: { error: { message: "unavailable" } } },
      okReply(),
    ];
    const p = makeProvider();
    const res = await ask(p);
    expect(res.content).toBeTruthy();
    expect(calls).toHaveLength(3);
  });

  it("5. timeout (server slower than timeoutMs) → TIMEOUT after retries; retryable", async () => {
    plan = [{ kind: "delay", status: 200, body: OK_BODY, delayMs: 400 }];
    const p = makeProvider({ timeoutMs: 60, maxRetries: 1, backoffMs: 5 });
    const err = await ask(p).catch((e) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).code).toBe("TIMEOUT");
    expect((err as LlmError).retryable).toBe(true);
    expect(calls.length).toBe(2); // initial + 1 retry
  });

  it("6. caller abort → CANCELLED, no retry", async () => {
    plan = [{ kind: "delay", status: 200, body: OK_BODY, delayMs: 400 }];
    const p = makeProvider({ timeoutMs: 5000, maxRetries: 2, backoffMs: 5 });
    const ac = new AbortController();
    const pending = ask(p, { signal: ac.signal });
    setTimeout(() => ac.abort(), 40);
    const err = await pending.catch((e) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).code).toBe("CANCELLED");
    expect((err as LlmError).retryable).toBe(false);
    expect(calls.length).toBeLessThanOrEqual(1);
  });

  it("7. malformed body (no choices) → BAD_RESPONSE, no retry", async () => {
    plan = [{ kind: "json", status: 200, body: { id: "x", usage: { total_tokens: 1 } } }];
    const p = makeProvider();
    const err = await ask(p).catch((e) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).code).toBe("BAD_RESPONSE");
    expect((err as LlmError).retryable).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it("7b. non-JSON body → BAD_RESPONSE", async () => {
    plan = [{ kind: "raw", status: 200, text: "<html>not json</html>" }];
    const p = makeProvider();
    const err = await ask(p).catch((e) => e);
    expect((err as LlmError).code).toBe("BAD_RESPONSE");
    expect((err as LlmError).retryable).toBe(false);
  });

  it("7c. 400 → BAD_REQUEST, no retry", async () => {
    plan = [{ kind: "json", status: 400, body: { error: { message: "bad model" } } }];
    const p = makeProvider();
    const err = await ask(p).catch((e) => e);
    expect((err as LlmError).code).toBe("BAD_REQUEST");
    expect((err as LlmError).retryable).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it("7d. network error (unreachable baseUrl) → NETWORK, retryable", async () => {
    const p = createDeepSeekProvider({
      baseUrl: "http://127.0.0.1:1", apiKey: TEST_KEY, model: "deepseek-chat",
      timeoutMs: 500, maxRetries: 1, maxOutputTokens: 800, backoffMs: 5,
    });
    const err = await ask(p).catch((e) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).code).toBe("NETWORK");
    expect((err as LlmError).retryable).toBe(true);
  });

  it("8. unconfigured (no apiKey) → CONFIG, non-retryable, and no HTTP call", async () => {
    const p = createDeepSeekProvider({
      baseUrl, apiKey: "", model: "deepseek-chat",
      timeoutMs: 150, maxRetries: 2, maxOutputTokens: 800, backoffMs: 5,
    });
    expect(p.configured).toBe(false);
    const err = await ask(p).catch((e) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).code).toBe("CONFIG");
    expect((err as LlmError).retryable).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("9. usage ring buffer records tokens and never exposes the API key", async () => {
    plan = [okReply()];
    const p = makeProvider();
    await ask(p);
    const entries = recentLlmUsage();
    expect(entries.length).toBe(1);
    const e = entries[0];
    expect(e.ok).toBe(true);
    expect(e.promptTokens).toBe(120);
    expect(e.completionTokens).toBe(30);
    expect(e.totalTokens).toBe(150);
    expect(e.provider).toBe("deepseek");
    expect(e.questionChars).toBeGreaterThan(0);
    expect(typeof e.elapsedMs).toBe("number");
    expect(JSON.stringify(entries)).not.toContain(TEST_KEY);
    expect(JSON.stringify(entries)).not.toContain("Bearer ");

    // Aggregation by day works on the ring buffer.
    const summary = usageSummaryByDay(entries);
    expect(summary.length).toBe(1);
    expect(summary[0].calls).toBe(1);
    expect(summary[0].totalTokens).toBe(150);
  });

  it("9b. failed calls are recorded with errorCode", async () => {
    plan = [{ kind: "json", status: 401, body: { error: { message: "bad" } } }];
    const p = makeProvider();
    await ask(p).catch(() => undefined);
    const entries = recentLlmUsage();
    expect(entries.length).toBe(1);
    expect(entries[0].ok).toBe(false);
    expect(entries[0].errorCode).toBe("AUTH");
    expect(JSON.stringify(entries)).not.toContain(TEST_KEY);
  });

  it("10. endpoint URL: baseUrl with trailing slash does not double the slash", async () => {
    plan = [okReply()];
    const p = makeProvider({ baseUrl: `${baseUrl}/` });
    await ask(p);
    expect(calls[0].url).toBe("/chat/completions");
  });

  it("11. honours maxTokens cap from maxOutputTokens", async () => {
    plan = [okReply()];
    const p = makeProvider({ maxOutputTokens: 256 });
    await ask(p, { maxTokens: 5000 });
    expect(calls[0].body.max_tokens).toBe(256);
  });

  it("12. Retry-After seconds header is honoured on 429 before the retry", async () => {
    plan = [
      { kind: "json", status: 429, headers: { "Retry-After": "1" }, body: { error: { message: "slow down" } } },
      okReply(),
    ];
    const p = makeProvider({ maxRetries: 1, backoffMs: 5 });
    const started = Date.now();
    const res = await ask(p);
    const elapsed = Date.now() - started;
    expect(res.content).toBeTruthy();
    expect(calls).toHaveLength(2);
    // Retry-After: 1 is capped at ~2s; must have waited meaningfully (>= ~900ms).
    expect(elapsed).toBeGreaterThanOrEqual(900);
  });
});

describe("DeepSeek provider — OSS 0.3.1 tool calling & JSON mode (mock)", () => {
  it("12. tools are sent in the request payload and tool_calls are parsed from the response", async () => {
    plan = [{
      kind: "json", status: 200,
      body: {
        model: "deepseek-chat",
        choices: [{
          finish_reason: "tool_calls",
          message: {
            role: "assistant", content: "",
            tool_calls: [{
              id: "call_1", type: "function",
              function: { name: "inventory.analyze_risk", arguments: "{\"risk\":\"all\"}" },
            }],
          },
        }],
        usage: { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70 },
      },
    }];
    const p = makeProvider();
    const res = await p.complete({
      messages: [{ role: "user", content: "分析库存风险" }],
      tools: [{
        type: "function",
        function: { name: "inventory.analyze_risk", description: "库存风险分析", parameters: { type: "object", properties: {} } },
      }],
    });
    // payload included tools
    expect(calls.length).toBe(1);
    expect(calls[0].body.tools?.[0]?.function?.name).toBe("inventory.analyze_risk");
    // response parsed tool call
    expect(res.toolCalls?.length).toBe(1);
    expect(res.toolCalls![0].function.name).toBe("inventory.analyze_risk");
    expect(JSON.parse(res.toolCalls![0].function.arguments)).toEqual({ risk: "all" });
    expect(res.finishReason).toBe("tool_calls");
  });

  it("13. JSON response format is sent when requested", async () => {
    plan = [okReply()];
    const p = makeProvider();
    await p.complete({
      messages: [{ role: "user", content: "return json" }],
      responseFormat: "json",
    });
    expect(calls[0].body.response_format).toEqual({ type: "json_object" });
  });

  it("14. tool response messages are mapped with tool_call_id; assistant tool_calls mapped back", async () => {
    plan = [okReply()];
    const p = makeProvider();
    await p.complete({
      messages: [
        { role: "user", content: "分析库存" },
        { role: "assistant", content: "", toolCalls: [{ id: "call_1", type: "function", function: { name: "inventory.analyze_risk", arguments: "{}" } }] },
        { role: "tool", toolCallId: "call_1", content: "{\"summary\":{}}" },
      ],
    });
    const msgs = calls[0].body.messages;
    expect(msgs[1].tool_calls?.[0]?.function?.name).toBe("inventory.analyze_risk");
    expect(msgs[2].role).toBe("tool");
    expect(msgs[2].tool_call_id).toBe("call_1");
  });

  it("15. response with neither content nor tool_calls → BAD_RESPONSE", async () => {
    plan = [{ kind: "json", status: 200, body: { model: "x", choices: [{ message: { role: "assistant", content: "" } }] } }];
    const p = makeProvider();
    await expect(p.complete({ messages: [{ role: "user", content: "hi" }] })).rejects.toMatchObject({ code: "BAD_RESPONSE" });
  });
});

describe("DeepSeek provider — OSS 0.3.1 tool_call_id mapping (regression for real 422)", () => {
  it("16. wireMessages emits tool_call_id for a camelCase toolCallId (prevents DeepSeek 422)", async () => {
    const { wireMessages } = await import("../llm/deepseek.js");
    const wire = wireMessages([
      { role: "user", content: "hi" },
      { role: "assistant", content: "", toolCalls: [{ id: "call_abc", type: "function", function: { name: "f", arguments: "{}" } }] },
      { role: "tool", toolCallId: "call_abc", content: "{}" },
    ]);
    expect(wire[2].role).toBe("tool");
    expect(wire[2].tool_call_id).toBe("call_abc");
    const tc = (wire[1].tool_calls as Array<{ id?: string }> | undefined)?.[0];
    expect(tc?.id).toBe("call_abc");
  });

  it("17. a tool message without toolCallId is still sent (but callers should always set it)", async () => {
    const { wireMessages } = await import("../llm/deepseek.js");
    const wire = wireMessages([{ role: "tool", content: "{}" }]);
    expect(wire[0].tool_call_id).toBeUndefined();
  });
});

