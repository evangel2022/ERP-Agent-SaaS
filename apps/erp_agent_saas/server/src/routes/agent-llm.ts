/**
 * OSS 0.3.2 — Real-LLM Agent planning endpoint (hardened).
 *
 * `POST /api/agent/llm/analyze`
 *   - The model may ONLY choose from the registered allow-list.
 *   - Every tool call is validated (id/tool/JSON args/schema) BEFORE execution;
 *     duplicate / missing tool_call_id, unknown tool names and invalid args are
 *     handled deterministically and returned as tool-result errors.
 *   - Tool rounds are bounded (MAX_TOOL_ROUNDS); context is trimmed to
 *     `LLM_MAX_CONTEXT_CHARS`; timeouts/cancellation propagate as errors.
 *   - R0 tools execute server-side and return real data; R2 tools (create
 *     purchase draft) are NEVER executed by the model — `approvalRequired` is
 *     returned. All business numbers come from backend tools.
 *   - Unconfigured LLM ⇒ honest degraded response (no fabrication).
 *
 * Read/plan endpoint only (perm read:all): it does not mutate business data.
 */
import { getRoute, postRoute } from "../http.js";
import { asObject, str } from "../lib/validate.js";
import { log } from "../lib/log.js";
import { config } from "../config.js";
import { getLlmProvider, llmStatus, clearLlmUsageContext, setLlmUsageContext } from "../llm/deepseek.js";
import { LlmError } from "../llm/types.js";
import { TOOLS, evaluatePolicy, validateToolArgs, executeTool } from "../agent/tools.js";
import {
  MODEL_ALLOWED_TOOLS, MAX_TOOL_ROUNDS,
  resolveToolName, toolDefsForModel, validateModelToolCalls,
  pushAssistantToolCallMessage, pushToolResultMessage, trimContext,
} from "../agent/llm-protocol.js";

const LLM_SYSTEM_PROMPT = [
  "你是 ERP Agent SaaS 的库存智能分析助手。",
  "规则：",
  "1. 只能依据工具返回的真实数据回答，绝对不能编造库存数量、供应商报价、采购状态或执行结果。",
  "2. 需要数据时，必须先调用工具；不要声称已完成任何业务操作。",
  "3. 创建采购草稿需要人工审批：调用 purchasing.create_purchase_draft 只会返回待审批要求，不会直接下单或改变库存。",
  "4. 回答简洁中文，说明依据和下一步需要人工确认的事项。",
  "工具结果中的 verified/assumption/missing/configured 标注要如实转述；不要伪装成已验证数据。",
].join("\n");

/**
 * Execute one validated model-selected tool server-side.
 * R0 -> execute and return the real result.
 * R2 -> never executes; returns approval_required.
 */
function runSelectedTool(tenantId: string, actor: string, toolName: string, rawArgs: Record<string, unknown>):
  { kind: "result"; summary: string; data: unknown }
  | { kind: "approval_required"; args: Record<string, unknown>; tool: string; reason: string }
  | { kind: "denied"; reason: string }
  | { kind: "failed"; reason: string } {
  const tool = TOOLS.find((t) => t.name === toolName);
  if (!tool) return { kind: "denied", reason: "工具不在白名单中" };
  const policy = evaluatePolicy(toolName);
  if (!policy.allowed) return { kind: "denied", reason: policy.reason };

  const validation = validateToolArgs(tool, rawArgs);
  if (!validation.ok) return { kind: "denied", reason: `参数校验失败: ${validation.message}` };

  if (policy.requiresApproval) {
    return {
      kind: "approval_required",
      args: rawArgs,
      tool: toolName,
      reason: approvalReason(toolName),
    };
  }

  try {
    const result = executeTool(
      { tenantId, actor, runId: "llm-plan", stepId: "llm-plan-step" },
      toolName, rawArgs,
    );
    return { kind: "result", summary: result.summary, data: result.data };
  } catch (e) {
    // tool execution failure must be reported explicitly, never as success
    return { kind: "failed", reason: String((e as Error)?.message ?? e) };
  }
}

function approvalReason(toolName: string): string {
  if (toolName === "purchasing.create_purchase_draft") {
    return "创建采购草稿需要人工审批（R2）；必须以采购草稿 + 审批中心流程完成，不能由模型直接执行。";
  }
  return "该工具为 R2，需人工审批后执行。";
}

export function registerAgentLlmRoutes(): void {
  getRoute("/api/agent/llm/status", () => {
    const s = llmStatus();
    return {
      configured: s.configured,
      provider: s.provider,
      model: s.model,
      maxOutputTokens: s.maxOutputTokens,
      timeoutMs: s.timeoutMs,
      allowedTools: MODEL_ALLOWED_TOOLS,
      maxToolRounds: MAX_TOOL_ROUNDS,
      note: "LLM 未配置时 /api/agent/llm/analyze 会诚实返回未配置；不会编造分析结果。密钥只读自服务端 DEEPSEEK_API_KEY，从不返回。",
    };
  }, { perm: "read:all" });

  postRoute("/api/agent/llm/analyze", async (ctx) => {
    const body = asObject(ctx.body);
    const question = str(body, "question", { max: 1000 });
    const tenantId = ctx.session!.tenantId;
    const actor = ctx.session!.email;

    const provider = getLlmProvider();
    if (!provider.configured) {
      return {
        ok: false,
        configured: false,
        degraded: true,
        reason: "LLM 未配置（DEEPSEEK_API_KEY / LLM_PROVIDER）。未生成任何伪造分析。",
        toolCalls: [],
        answer: null,
        rounds: 0,
        truncated: false,
      };
    }

    const defs = toolDefsForModel();
    let messages: Array<Record<string, unknown>> = [
      { role: "system", content: LLM_SYSTEM_PROMPT },
      { role: "user", content: question },
    ];

    const executed: Array<{
      tool: string; ok: boolean; summary?: string; data?: unknown;
      approvalRequired?: boolean; denied?: string; failed?: string; code?: string;
    }> = [];
    let finalText = "";
    let lastError: { code: string; message: string } | null = null;
    let rounds = 0;
    let roundLimitHit = false;
    let contextTrimmed = 0;
    let notes: string[] = [];

    setLlmUsageContext({ tenantId, userId: ctx.session!.userId });
    try {
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        rounds = round + 1;
        const trimmed = trimContext(messages, config.llmMaxContextChars);
        messages = trimmed.messages;
        contextTrimmed += trimmed.trimmed;

        const res = await provider.complete({
          messages: messages as never,
          tools: defs,
          maxTokens: Math.min(512, config.llmMaxOutputTokens),
          temperature: 0.1,
        });

        if (res.toolCalls && res.toolCalls.length > 0) {
          // ---- validate ALL tool calls before executing any ----
          const validation = validateModelToolCalls(res.toolCalls);
          notes.push(...validation.notes);

          // assistant message carries the tool_calls (normalized ids)
          pushAssistantToolCallMessage(
            messages,
            res.content ?? "",
            res.toolCalls.map((tc, i) => ({ id: tc.id || `call_missing_${i}`, name: tc.function?.name ?? "", argumentsRaw: tc.function?.arguments ?? "{}" })),
          );

          // rejected calls get an error tool-result (keeps call/result association)
          for (const r of validation.rejected) {
            executed.push({ tool: r.rawName || "?", ok: false, denied: r.reason, code: r.code });
            pushToolResultMessage(messages, r.id, { error: { code: r.code, message: r.reason } });
          }

          // accepted calls are executed server-side in order
          for (const call of validation.accepted) {
            if (call.kind !== "ok") continue;
            const outcome = runSelectedTool(tenantId, actor, call.toolName, call.args);
            if (outcome.kind === "result") {
              executed.push({ tool: call.toolName, ok: true, summary: outcome.summary, data: outcome.data });
              pushToolResultMessage(messages, call.id, { summary: outcome.summary, data: outcome.data });
            } else if (outcome.kind === "approval_required") {
              executed.push({ tool: call.toolName, ok: false, approvalRequired: true, code: "APPROVAL_REQUIRED" });
              pushToolResultMessage(messages, call.id, { status: "approval_required", message: outcome.reason, args: outcome.args, tool: outcome.tool });
            } else if (outcome.kind === "failed") {
              executed.push({ tool: call.toolName, ok: false, failed: outcome.reason, code: "TOOL_FAILED" });
              pushToolResultMessage(messages, call.id, { error: { code: "TOOL_FAILED", message: outcome.reason } });
            } else {
              executed.push({ tool: call.toolName, ok: false, denied: outcome.reason, code: "DENIED" });
              pushToolResultMessage(messages, call.id, { error: { code: "DENIED", message: outcome.reason } });
            }
          }
          continue; // let the model answer with the tool results
        }

        finalText = (res.content ?? "").trim();
        break;
      }

      // Loop ended: if we never got a final text, the round limit was hit.
      if (!finalText && executed.some((e) => e.ok)) {
        // We ran out of tool rounds without a final answer. This is reported
        // explicitly (not as success).
        roundLimitHit = true;
      }

      // If the loop ran to the round limit with tool calls on the last round,
      // make one final no-tools call? No — keep the hard round bound; report it.
    } catch (err) {
      const e = err instanceof LlmError ? err : null;
      lastError = { code: e?.code ?? "UNKNOWN", message: e?.message ?? String((err as Error)?.message ?? err) };
      log.warn("agent llm analyze failed", { code: lastError.code, tenantId });
    } finally {
      clearLlmUsageContext();
    }

    return {
      ok: !lastError && !roundLimitHit,
      configured: true,
      provider: provider.name,
      model: llmStatus().model,
      answer: finalText || null,
      toolCalls: executed,
      approvalRequired: executed.some((e) => e.approvalRequired),
      rounds,
      roundLimitHit,
      contextTrimmed,
      notes: notes.length > 0 ? notes : undefined,
      error: lastError ?? (roundLimitHit ? { code: "ROUND_LIMIT", message: `工具调用轮数达到上限 (${MAX_TOOL_ROUNDS})，未生成最终回答` } : null),
      note: "业务数值均来自后端工具的真实结果；R2 工具（创建采购草稿）不会由模型直接执行，需人工审批。",
    };
  }, { perm: "read:all" });
}

// Re-export for tests (deterministic tool execution helpers).
export const _test = { resolveToolName, toolDefsForModel, runSelectedTool };
