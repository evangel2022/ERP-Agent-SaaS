/**
 * OSS 0.3.2 — Agent multi-turn tool-calling protocol helpers.
 *
 * Extracted from `routes/agent-llm.ts` so the protocol can be unit-tested in
 * isolation (no HTTP, no LLM). Covers:
 *   • normalizing/validating model tool calls (id, name, JSON args)
 *   • handling duplicate / missing tool_call_id, unknown tool names,
 *     malformed JSON arguments, incomplete tool calls
 *   • building the assistant + tool result messages with correct
 *     snake_case/camelCase mapping (wire format)
 *   • enforcing a bounded number of tool rounds (no infinite loops)
 *   • context size limiting
 *   • policy/schema enforcement before any tool runs
 */
import { TOOLS, evaluatePolicy, validateToolArgs } from "./tools.js";

/** Max tool-call rounds per request (hard stop; prevents infinite loops). */
export const MAX_TOOL_ROUNDS = 3;
/** Max tool calls handled per single model turn (defensive bound). */
export const MAX_TOOL_CALLS_PER_TURN = 8;

/** The model only sees this allow-list. */
export const MODEL_ALLOWED_TOOLS = [
  "inventory.analyze_risk",
  "inventory.compute_replenishment",
  "inventory.query_low_stock",
  "purchasing.create_purchase_draft",
];

export interface ModelToolCall {
  id: string;
  name: string;
  /** Raw JSON argument string from the model. */
  argumentsRaw: string;
}

export type ParsedToolCall =
  | { kind: "ok"; id: string; toolName: string; args: Record<string, unknown> }
  | { kind: "denied"; id: string; rawName: string; reason: string; code: string };

/** Map the model's normalized function name to the registry tool name. */
export function resolveToolName(modelName: string): string | null {
  const norm = String(modelName ?? "").trim();
  if (!norm) return null;
  for (const t of TOOLS) {
    if (t.name.replace(/\./g, "_") === norm || t.name === norm) return t.name;
  }
  return null;
}

/** Allow-listed model tools as OpenAI-compatible tool definitions. */
export function toolDefsForModel(allowed: string[] = MODEL_ALLOWED_TOOLS) {
  const out: Array<{ type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } }> = [];
  for (const name of allowed) {
    const t = TOOLS.find((x) => x.name === name);
    if (!t) continue;
    out.push({
      type: "function",
      function: {
        name: name.replace(/\./g, "_"),
        description: t.title,
        parameters: t.inputSchema
          ? {
              type: "object",
              properties: t.inputSchema.properties ?? {},
              required: t.inputSchema.required ?? [],
              additionalProperties: t.inputSchema.additionalProperties ?? true,
            }
          : { type: "object", properties: {}, additionalProperties: true },
      },
    });
  }
  return out;
}

/**
 * Validate a model-produced tool call list before ANY execution.
 * - missing/empty id → synthesized stable id (`call_missing_<index>`)
 * - duplicate id → later duplicates are rejected (code DUPLICATE_TOOL_CALL_ID)
 * - unknown tool → code UNKNOWN_TOOL
 * - invalid JSON arguments → code INVALID_ARGS
 * - args must be a JSON object
 */
export function validateModelToolCalls(calls: Array<{ id?: string; function?: { name?: string; arguments?: string } }>): {
  accepted: ParsedToolCall[];
  rejected: Array<{ id: string; rawName: string; code: string; reason: string }>;
  notes: string[];
} {
  const accepted: ParsedToolCall[] = [];
  const rejected: Array<{ id: string; rawName: string; code: string; reason: string }> = [];
  const notes: string[] = [];
  const seenIds = new Set<string>();

  const list = Array.isArray(calls) ? calls.slice(0, MAX_TOOL_CALLS_PER_TURN) : [];
  if (Array.isArray(calls) && calls.length > MAX_TOOL_CALLS_PER_TURN) {
    notes.push(`模型返回了 ${calls.length} 个工具调用，超过单轮上限 ${MAX_TOOL_CALLS_PER_TURN}，已截断`);
  }

  list.forEach((tc, i) => {
    const rawName = String(tc?.function?.name ?? "");
    let id = String(tc?.id ?? "").trim();
    if (!id) {
      id = `call_missing_${i}`;
      notes.push(`第 ${i + 1} 个工具调用缺少 id，已合成 ${id}`);
    }
    if (seenIds.has(id)) {
      rejected.push({ id, rawName, code: "DUPLICATE_TOOL_CALL_ID", reason: `重复的 tool_call_id: ${id}` });
      return;
    }
    seenIds.add(id);

    const toolName = resolveToolName(rawName);
    if (!toolName || !MODEL_ALLOWED_TOOLS.includes(toolName)) {
      rejected.push({ id, rawName, code: "UNKNOWN_TOOL", reason: `工具不在白名单中: ${rawName || "(空)"}` });
      return;
    }

    const rawArgs = tc?.function?.arguments;
    let args: Record<string, unknown>;
    if (rawArgs === undefined || rawArgs === null || rawArgs === "") {
      args = {};
    } else if (typeof rawArgs !== "string") {
      rejected.push({ id, rawName, code: "INVALID_ARGS", reason: "arguments 不是字符串" });
      return;
    } else {
      try {
        const parsed = JSON.parse(rawArgs);
        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
          rejected.push({ id, rawName, code: "INVALID_ARGS", reason: "arguments 必须是 JSON 对象" });
          return;
        }
        args = parsed as Record<string, unknown>;
      } catch {
        rejected.push({ id, rawName, code: "INVALID_ARGS", reason: "arguments 不是合法 JSON" });
        return;
      }
    }

    const tool = TOOLS.find((t) => t.name === toolName)!;
    const policy = evaluatePolicy(toolName);
    if (!policy.allowed) {
      rejected.push({ id, rawName, code: "POLICY_DENIED", reason: policy.reason });
      return;
    }
    // Schema validation. R2 tools are approval-gated; their args may be partial
    // (draft creation params are validated later by the draft API), so for R2 we
    // only require the schema to pass the generic required check.
    const schemaCheck = validateToolArgs(tool, args);
    if (!schemaCheck.ok) {
      rejected.push({ id, rawName, code: "SCHEMA_INVALID", reason: schemaCheck.message });
      return;
    }
    accepted.push({ kind: "ok", id, toolName, args });
  });

  return { accepted, rejected, notes };
}

/** Append the assistant message (with tool_calls) to the conversation. */
export function pushAssistantToolCallMessage(
  messages: Array<Record<string, unknown>>,
  content: string,
  toolCalls: Array<{ id: string; name: string; argumentsRaw: string }>,
): void {
  messages.push({
    role: "assistant",
    content: content ?? "",
    toolCalls: toolCalls.map((tc, i) => ({
      id: tc.id || `call_missing_${i}`,
      type: "function" as const,
      function: { name: tc.name, arguments: tc.argumentsRaw ?? "{}" },
    })),
  });
}

/** Append a single tool-result message (always carries its tool_call_id). */
export function pushToolResultMessage(messages: Array<Record<string, unknown>>, toolCallId: string, payload: unknown): void {
  messages.push({
    role: "tool",
    toolCallId,
    content: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
}

/** Enforce a max context size: keep system + newest messages, drop oldest turns. */
export function trimContext(messages: Array<Record<string, unknown>>, maxChars: number): { messages: Array<Record<string, unknown>>; trimmed: number } {
  if (maxChars <= 0) return { messages, trimmed: 0 };
  const size = (arr: Array<Record<string, unknown>>) => arr.reduce((n, m) => n + JSON.stringify(m).length, 0);
  if (size(messages) <= maxChars) return { messages, trimmed: 0 };
  const system = messages[0];
  const rest = messages.slice(1);
  let trimmed = 0;
  while (rest.length > 1 && size([system, ...rest]) > maxChars) {
    rest.shift();
    trimmed += 1;
  }
  return { messages: [system, ...rest], trimmed };
}
