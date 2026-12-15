/**
 * OSS 0.3.1 — REAL DeepSeek online verification (one-off, tightly bounded).
 *
 * Safety rules:
 *   • The key is read from the Windows User environment variable
 *     DEEPSEEK_API_KEY by a child process and is NEVER printed, logged or written.
 *   • Max 10 real API calls in total; max_tokens <= 512; temperature low.
 *   • No retries beyond the provider's configured safe behaviour (we set
 *     maxRetries=0 for this script so a failure is a single call).
 *   • Only 127.0.0.1-local state; nothing is uploaded except the API calls.
 *
 * Run:
 *   node scripts/deepseek-online-check.mjs            (reads key from User env)
 *
 * Output: a JSON summary to stdout (no secrets) and, if --out is passed, to
 * a file under docs/oss031/ (also secret-free).
 */
// OSS 0.3.3 (P2): real DeepSeek API calls are NOT run by default. Explicit opt-in required.
if (!process.argv.includes("--allow-real-api")) {
  console.log(JSON.stringify({ ok: false, refused: true, reason: "real DeepSeek API is disabled by default; pass --allow-real-api to run (requires explicit authorisation and consumes quota)" }));
  process.exit(3);
}
import { execFileSync } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const serverRoot = join(here, "..", "..", "apps", "erp_agent_saas", "server");

// --- read key from User env WITHOUT printing it ----------------------------
function readKeyFromUserEnv() {
  try {
    const out = execFileSync("reg", ["query", "HKCU\\Environment", "/v", "DEEPSEEK_API_KEY"], { encoding: "utf8" });
    const m = /DEEPSEEK_API_KEY\s+REG_\w+\s+(\S+)/.exec(out);
    if (m && m[1] && m[1].length >= 20) return m[1];
  } catch { /* fall through */ }
  return "";
}

const key = process.env.DEEPSEEK_API_KEY || readKeyFromUserEnv();
if (!key) {
  console.log(JSON.stringify({ ok: false, reason: "DEEPSEEK_API_KEY NOT_SET (process and User env)" }));
  process.exit(2);
}

// The provider module reads DEEPSEEK_API_KEY from process.env at import time,
// so we set it only in THIS process (never written to disk).
process.env.DEEPSEEK_API_KEY = key;
process.env.LLM_PROVIDER = "deepseek";
process.env.LLM_MODEL = process.env.LLM_MODEL || "deepseek-chat";
process.env.LLM_MAX_OUTPUT_TOKENS = "512";
process.env.LLM_TIMEOUT_MS = "30000";
process.env.LLM_MAX_RETRIES = "0"; // bounded: a failed call is a single call

const providerArg = process.argv.indexOf("--provider");
const providerPath = providerArg !== -1 && process.argv[providerArg + 1]
  ? process.argv[providerArg + 1]
  : join(serverRoot, "dist", "deepseek-bundle.mjs");
const { createDeepSeekProvider } = await import(`file:///${providerPath.replace(/\\/g, "/")}`);

const provider = createDeepSeekProvider({
  apiKey: key,
  baseUrl: "https://api.deepseek.com",
  model: process.env.LLM_MODEL,
  timeoutMs: 30000,
  maxRetries: 0,
  maxOutputTokens: 512,
});

const calls = [];
let callCount = 0;
const MAX_CALLS = 10;

async function call(label, req) {
  if (callCount >= MAX_CALLS) throw new Error(`call budget exhausted at ${label}`);
  callCount += 1;
  const started = Date.now();
  try {
    const res = await provider.complete(req);
    calls.push({
      label, ok: true, elapsedMs: res.elapsedMs ?? Date.now() - started,
      model: res.model, finishReason: res.finishReason ?? null,
      usage: res.usage ?? null,
      contentChars: (res.content ?? "").length,
      toolCalls: res.toolCalls?.map((t) => ({ id: t.id, name: t.function?.name, args: t.function?.arguments })) ?? [],
    });
    return res;
  } catch (e) {
    // never include the key in error output
    const msg = String(e?.message ?? e).split(key).join("***");
    calls.push({ label, ok: false, elapsedMs: Date.now() - started, code: e?.code ?? "UNKNOWN", message: msg.slice(0, 200) });
    return null;
  }
}

const results = { startedAt: new Date().toISOString(), callCount: 0, calls: [] };

// A. minimal text
const a = await call("A.minimal_text", {
  messages: [
    { role: "system", content: "你是 ERP 助手。只回答一句中文。" },
    { role: "user", content: "用一句话说明库存安全库存的作用。" },
  ],
  maxTokens: 128,
});
results.calls.push(calls[calls.length - 1]);

// B. JSON structured output
const b = await call("B.json_output", {
  messages: [
    { role: "system", content: "只输出 JSON，不要解释。格式: {\"risk\":\"low|ok|high\",\"reason\":\"一句中文\"}" },
    { role: "user", content: "某物料现有库存 5，安全库存 10。输出 JSON。" },
  ],
  maxTokens: 200,
  responseFormat: "json",
});
let bParsed = null;
if (b) {
  try { bParsed = JSON.parse(b.content); } catch { bParsed = null; }
}
results.calls.push(calls[calls.length - 1]);
results.calls[results.calls.length - 1].parsedJson = bParsed;

// C. tool-calling protocol
const tools = [
  {
    type: "function",
    function: {
      name: "inventory_analyze_risk",
      description: "分析当前租户真实库存风险（只读）",
      parameters: {
        type: "object",
        properties: {
          warehouseId: { type: "string", description: "可选仓库 ID" },
          risk: { type: "string", enum: ["all", "risk", "out_of_stock", "low", "excess", "ok"] },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "inventory_compute_replenishment",
      description: "计算可解释补货建议（只读，不落库）",
      parameters: { type: "object", properties: { category: { type: "string" } }, additionalProperties: false },
    },
  },
];
const c1 = await call("C.tool_call_request", {
  messages: [
    { role: "system", content: "你可以调用工具读取真实 ERP 库存数据，不要编造数据。当前没有真实业务数据库连接时，只能请求工具调用，不能声称已获知库存数值。" },
    { role: "user", content: "分析当前库存风险，找出低库存物料。" },
  ],
  tools,
  maxTokens: 384,
});
results.calls.push(calls[calls.length - 1]);

// D. multi-turn: send tool result back, expect final answer
let dContent = "";
if (c1 && c1.toolCalls && c1.toolCalls.length > 0) {
  const tc = c1.toolCalls[0];
  const d = await call("D.tool_result_followup", {
    messages: [
      { role: "system", content: "你可以调用工具读取真实 ERP 库存数据，不要编造数据。" },
      { role: "user", content: "分析当前库存风险，找出低库存物料。" },
      { role: "assistant", content: "", toolCalls: c1.toolCalls },
      { role: "tool", toolCallId: tc.id, content: JSON.stringify({ summary: { out_of_stock: 0, low: 1, excess: 0, ok: 0, unknown: 0, total: 1 }, items: [{ sku: "MAT-0001", name: "冷轧钢板", onHand: 5, reorderPoint: 10, risk: "low" }] }) },
    ],
    tools,
    maxTokens: 384,
  });
  dContent = d?.content ?? "";
  results.calls.push(calls[calls.length - 1]);
} else {
  results.calls.push({ label: "D.tool_result_followup", ok: false, skipped: true, reason: "no tool_calls returned by model in C" });
}

// D2. second turn of a conversation (context retention)
const d2 = await call("D2.conversation_context", {
  messages: [
    { role: "system", content: "你是 ERP 助手。回答要简洁。" },
    { role: "user", content: "库存安全库存设为 10。" },
    { role: "assistant", content: "已记录：安全库存 10。" },
    { role: "user", content: "刚才我说的安全库存是多少？只回答数字。" },
  ],
  maxTokens: 64,
});
results.calls.push(calls[calls.length - 1]);
results.calls[results.calls.length - 1].content = d2?.content?.slice(0, 120) ?? null;

// E. error path: invalid model name → expect an error (no retries, single call)
const bad = createDeepSeekProvider({
  apiKey: key, baseUrl: "https://api.deepseek.com", model: "nonexistent-model-xyz",
  timeoutMs: 30000, maxRetries: 0, maxOutputTokens: 32,
});
callCount += 1;
try {
  const r = await bad.complete({ messages: [{ role: "user", content: "hi" }], maxTokens: 16 });
  results.calls.push({ label: "E.error_path", ok: true, unexpectedSuccess: true, model: r.model });
} catch (e) {
  const msg = String(e?.message ?? e).split(key).join("***");
  results.calls.push({ label: "E.error_path", ok: false, code: e?.code ?? "UNKNOWN", message: msg.slice(0, 200), keyLeaked: msg.includes(key) });
}

// F. redaction: the key must not appear anywhere in the accumulated results
const serialized = JSON.stringify(results);
results.keyLeakedInResults = serialized.includes(key);
results.callCount = callCount;
results.finishedAt = new Date().toISOString();

// write a secret-free summary if requested
const outIdx = process.argv.indexOf("--out");
if (outIdx !== -1 && process.argv[outIdx + 1]) {
  const outPath = process.argv[outIdx + 1];
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(results, null, 2), "utf8");
}

// print a compact summary (never the key)
console.log(JSON.stringify({
  callCount: results.callCount,
  keyLeakedInResults: results.keyLeakedInResults,
  calls: results.calls.map((c) => ({
    label: c.label, ok: c.ok, code: c.code ?? null,
    elapsedMs: c.elapsedMs ?? null,
    toolCalls: c.toolCalls?.map((t) => t.name) ?? [],
    contentChars: c.contentChars ?? null,
    parsedJson: c.parsedJson ?? undefined,
    content: c.content ?? undefined,
  })),
}, null, 2));




