/**
 * DeepSeek (OpenAI-compatible /chat/completions) provider.
 *
 *  • built-in fetch, no SDK dependency
 *  • per-request timeout via AbortController + optional caller AbortSignal
 *  • retries ONLY retryable failures (TIMEOUT / NETWORK / 5xx / 429) with
 *    exponential backoff, honouring Retry-After (seconds)
 *  • errors never contain the API key; the key is never logged
 *  • in-memory usage ring buffer (last 100) exposed via recentLlmUsage()
 */
import { config } from "../config.js";
import { log } from "../lib/log.js";
import {
  LlmError,
  type LlmProvider,
  type LlmRequest,
  type LlmResponse,
  type LlmUsage,
  type LlmUsageLog,
  type LlmToolCall,
} from "./types.js";

/** Map our message shape to the OpenAI-compatible wire format. */
export function wireMessages(messages: LlmRequest["messages"]): Array<Record<string, unknown>> {
  return messages.map((m) => {
    const out: Record<string, unknown> = { role: m.role, content: m.content };
    if (m.role === "tool" && m.toolCallId) out.tool_call_id = m.toolCallId;
    if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) out.tool_calls = m.toolCalls;
    return out;
  });
}

export interface DeepSeekOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  maxRetries: number;
  maxOutputTokens: number;
  /** Base backoff delay; tests inject a small value. */
  backoffMs?: number;
}

export interface DeepSeekOverrides {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  maxRetries?: number;
  maxOutputTokens?: number;
  backoffMs?: number;
}

const SUPPORTED_PROVIDERS = new Set(["deepseek", "openai-compatible"]);
const RING_LIMIT = 100;

/** Max backoff between attempts (ms). */
const MAX_BACKOFF_MS = 2000;

/** In-memory usage ring buffer (no secrets). Exported for the API status route. */
const usageRing: LlmUsageLog[] = [];
/** Optional hook used to tag usage entries with the calling session. */
let usageContext: { tenantId?: string; userId?: string } = {};

function pushUsage(entry: LlmUsageLog): void {
  usageRing.push(entry);
  if (usageRing.length > RING_LIMIT) usageRing.splice(0, usageRing.length - RING_LIMIT);
}

/** Snapshot of the most recent usage entries (newest last). */
export function recentLlmUsage(limit = RING_LIMIT): LlmUsageLog[] {
  const n = Math.max(1, Math.min(RING_LIMIT, Math.floor(limit)));
  return usageRing.slice(-n);
}

/** Clear the ring buffer (tests only). */
export function resetLlmUsage(): void {
  usageRing.length = 0;
}

/** Tag subsequent usage entries with the session that triggered them. */
export function setLlmUsageContext(ctx: { tenantId?: string; userId?: string }): void {
  usageContext = { ...ctx };
}

export function clearLlmUsageContext(): void {
  usageContext = {};
}

/** Aggregate the ring buffer by calendar day for the status endpoint. */
export function usageSummaryByDay(entries: LlmUsageLog[] = usageRing): Array<{
  day: string;
  calls: number;
  ok: number;
  failed: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  avgElapsedMs: number;
}> {
  const byDay = new Map<string, {
    day: string; calls: number; ok: number; failed: number;
    promptTokens: number; completionTokens: number; totalTokens: number;
    totalElapsed: number;
  }>();
  for (const e of entries) {
    const day = (e.ts ?? "").slice(0, 10);
    const cur = byDay.get(day) ?? {
      day, calls: 0, ok: 0, failed: 0,
      promptTokens: 0, completionTokens: 0, totalTokens: 0, totalElapsed: 0,
    };
    cur.calls += 1;
    if (e.ok) cur.ok += 1; else cur.failed += 1;
    cur.promptTokens += e.promptTokens ?? 0;
    cur.completionTokens += e.completionTokens ?? 0;
    cur.totalTokens += e.totalTokens ?? 0;
    cur.totalElapsed += e.elapsedMs ?? 0;
    byDay.set(day, cur);
  }
  return [...byDay.values()]
    .sort((a, b) => a.day.localeCompare(b.day))
    .map(({ totalElapsed, ...rest }) => ({ ...rest, avgElapsedMs: rest.calls ? Math.round(totalElapsed / rest.calls) : 0 }));
}

// ------------------------------------------------------------- helpers ---

function optionsFromConfig(): DeepSeekOptions {
  return {
    baseUrl: config.llmBaseUrl,
    apiKey: config.llmApiKey,
    model: config.llmModel || "deepseek-chat",
    timeoutMs: Number.isFinite(config.llmTimeoutMs) && config.llmTimeoutMs > 0 ? config.llmTimeoutMs : 20000,
    maxRetries: Number.isFinite(config.llmMaxRetries) && config.llmMaxRetries >= 0 ? Math.floor(config.llmMaxRetries) : 2,
    maxOutputTokens: Number.isFinite(config.llmMaxOutputTokens) && config.llmMaxOutputTokens > 0 ? config.llmMaxOutputTokens : 800,
    backoffMs: 300,
  };
}

function mergeOptions(overrides?: DeepSeekOverrides): DeepSeekOptions {
  const base = optionsFromConfig();
  if (!overrides) return base;
  const merged: DeepSeekOptions = { ...base };
  if (overrides.baseUrl !== undefined) merged.baseUrl = overrides.baseUrl;
  if (overrides.apiKey !== undefined) merged.apiKey = overrides.apiKey;
  if (overrides.model !== undefined) merged.model = overrides.model;
  if (overrides.timeoutMs !== undefined) merged.timeoutMs = overrides.timeoutMs;
  if (overrides.maxRetries !== undefined) merged.maxRetries = overrides.maxRetries;
  if (overrides.maxOutputTokens !== undefined) merged.maxOutputTokens = overrides.maxOutputTokens;
  if (overrides.backoffMs !== undefined) merged.backoffMs = overrides.backoffMs;
  return merged;
}

function buildEndpoint(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new LlmError("CANCELLED", "请求已取消", { retryable: false })); return; }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new LlmError("CANCELLED", "请求已取消", { retryable: false }));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Parse Retry-After (seconds) or HTTP-date into milliseconds. */
function retryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) return Math.max(0, Number(trimmed) * 1000);
  const date = Date.parse(trimmed);
  if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  return null;
}

function mapHttpError(status: number, bodyText: string): LlmError {
  const snippet = bodyText.slice(0, 300).replace(/\s+/g, " ").trim();
  const detail = snippet ? `: ${snippet}` : "";
  if (status === 401 || status === 403) {
    return new LlmError("AUTH", `LLM 认证失败（HTTP ${status}）${detail}`, { status, retryable: false });
  }
  if (status === 400 || status === 422) {
    return new LlmError("BAD_REQUEST", `LLM 请求无效（HTTP ${status}）${detail}`, { status, retryable: false });
  }
  if (status === 429) {
    return new LlmError("RATE_LIMITED", `LLM 请求被限流（HTTP 429）${detail}`, { status, retryable: true });
  }
  if (status >= 500) {
    return new LlmError("SERVER", `LLM 服务端错误（HTTP ${status}）${detail}`, { status, retryable: true });
  }
  return new LlmError("BAD_REQUEST", `LLM 请求失败（HTTP ${status}）${detail}`, { status, retryable: false });
}

interface ChatCompletionBody {
  model?: string;
  choices?: Array<{
    message?: { content?: unknown; tool_calls?: Array<{ id?: string; type?: string; function?: { name?: string; arguments?: string } }> };
    finish_reason?: string;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
}

function parseCompletion(bodyText: string, fallbackModel: string): { content: string; model: string; usage: LlmUsage; finishReason?: string; toolCalls?: LlmToolCall[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    throw new LlmError("BAD_RESPONSE", "LLM 返回了无法解析的 JSON", { retryable: false });
  }
  const body = parsed as ChatCompletionBody | null;
  const message = body?.choices?.[0]?.message;
  const rawContent = message?.content;
  const content = typeof rawContent === "string" ? rawContent : "";
  const rawToolCalls = message?.tool_calls;
  const toolCalls: LlmToolCall[] | undefined = Array.isArray(rawToolCalls)
    ? rawToolCalls
        .filter((tc) => tc && tc.function && typeof tc.function.name === "string")
        .map((tc, i) => ({
          id: typeof tc.id === "string" && tc.id ? tc.id : `call_${i}`,
          type: "function" as const,
          function: {
            name: String(tc.function?.name ?? ""),
            arguments: typeof tc.function?.arguments === "string" ? tc.function.arguments : JSON.stringify(tc.function?.arguments ?? {}),
          },
        }))
    : undefined;

  // A response is valid when it has text content OR at least one tool call.
  if ((typeof content !== "string" || content.length === 0) && !(toolCalls && toolCalls.length > 0)) {
    throw new LlmError("BAD_RESPONSE", "LLM 响应缺少 choices[0].message.content 且无 tool_calls", { retryable: false });
  }
  const u = body?.usage;
  const usage: LlmUsage = {
    promptTokens: typeof u?.prompt_tokens === "number" ? u.prompt_tokens : undefined,
    completionTokens: typeof u?.completion_tokens === "number" ? u.completion_tokens : undefined,
    totalTokens: typeof u?.total_tokens === "number" ? u.total_tokens : undefined,
  };
  return {
    content,
    model: typeof body?.model === "string" && body.model ? body.model : fallbackModel,
    usage,
    finishReason: body?.choices?.[0]?.finish_reason,
    ...(toolCalls && toolCalls.length > 0 ? { toolCalls } : {}),
  };
}

// ------------------------------------------------------------ provider ---

interface InternalProvider extends LlmProvider {
  /** Explicit configuration state (does not depend on the global provider name). */
  readonly keyConfigured: boolean;
}

function createDeepSeekProviderImpl(overrides?: DeepSeekOverrides): InternalProvider {
  const opts = mergeOptions(overrides);
  const endpoint = buildEndpoint(opts.baseUrl);
  const keyConfigured = Boolean(opts.apiKey);
  // Explicit overrides (tests) are self-contained: a provided key is enough.
  // Without overrides, the globally selected provider name must be supported too.
  const configured = overrides !== undefined
    ? keyConfigured
    : keyConfigured && SUPPORTED_PROVIDERS.has(config.llmProvider);

  async function attempt(
    req: LlmRequest,
    signal: AbortSignal | undefined,
    timeoutMs: number,
  ): Promise<{ response?: LlmResponse; error?: LlmError; waitMs?: number }> {
    const controller = new AbortController();
    let timedOut = false;
    let callerAborted = false;

    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const onCallerAbort = () => {
      callerAborted = true;
      controller.abort();
    };
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timeout);
        return { error: new LlmError("CANCELLED", "请求已取消", { retryable: false }) };
      }
      signal.addEventListener("abort", onCallerAbort, { once: true });
    }

    const maxTokens = Math.min(req.maxTokens ?? opts.maxOutputTokens, opts.maxOutputTokens);
    const temperature = req.temperature ?? 0.2;
    const modelName = opts.model || "deepseek-chat";
    const payload: Record<string, unknown> = {
      model: modelName,
      messages: wireMessages(req.messages),
      max_tokens: maxTokens,
      temperature,
      stream: false,
    };
    if (req.tools && req.tools.length > 0) payload.tools = req.tools;
    if (req.responseFormat === "json") payload.response_format = { type: "json_object" };

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${opts.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        const err = mapHttpError(res.status, text);
        const wait = err.code === "RATE_LIMITED"
          ? retryAfterMs(res.headers.get("retry-after")) ?? undefined
          : undefined;
        return { error: err, waitMs: wait };
      }

      const text = await res.text();
      try {
        const parsed = parseCompletion(text, modelName);
        const response: LlmResponse = { ...parsed, elapsedMs: 0 };
        return { response };
      } catch (e) {
        if (e instanceof LlmError) return { error: e };
        return { error: new LlmError("BAD_RESPONSE", "LLM 响应解析失败", { retryable: false }) };
      }
    } catch (e) {
      if (timedOut) {
        return { error: new LlmError("TIMEOUT", `LLM 请求超时（${timeoutMs}ms）`, { retryable: true }) };
      }
      if (callerAborted || signal?.aborted) {
        return { error: new LlmError("CANCELLED", "请求已取消", { retryable: false }) };
      }
      const msg = (e as Error)?.message ?? "network error";
      return { error: new LlmError("NETWORK", `LLM 网络错误: ${msg}`, { retryable: true }) };
    } finally {
      clearTimeout(timeout);
      if (signal) signal.removeEventListener("abort", onCallerAbort);
    }
  }

  return {
    name: config.llmProvider && SUPPORTED_PROVIDERS.has(config.llmProvider) ? config.llmProvider : "deepseek",
    configured,
    keyConfigured,

    async complete(req: LlmRequest): Promise<LlmResponse> {
      const started = Date.now();
      const questionChars = req.messages.reduce((n, m) => n + m.content.length, 0);

      if (!keyConfigured) {
        const err = new LlmError("CONFIG", "LLM 未配置（缺少 LLM_API_KEY）", { retryable: false });
        pushUsage({
          ts: new Date().toISOString(), provider: this.name, model: opts.model,
          questionChars, elapsedMs: Date.now() - started, ok: false, errorCode: err.code,
          tenantId: usageContext.tenantId, userId: usageContext.userId,
        });
        throw err;
      }

      const totalAttempts = 1 + Math.max(0, opts.maxRetries);
      let lastError: LlmError | null = null;
      const baseBackoff = opts.backoffMs ?? 300;

      for (let i = 0; i < totalAttempts; i++) {
        const outcome = await attempt(req, req.signal, opts.timeoutMs);
        if (outcome.response) {
          const elapsedMs = Date.now() - started;
          outcome.response.elapsedMs = elapsedMs;
          pushUsage({
            ts: new Date().toISOString(), provider: this.name, model: outcome.response.model,
            questionChars,
            promptTokens: outcome.response.usage.promptTokens,
            completionTokens: outcome.response.usage.completionTokens,
            totalTokens: outcome.response.usage.totalTokens,
            elapsedMs, ok: true, tenantId: usageContext.tenantId, userId: usageContext.userId,
          });
          return outcome.response;
        }
        const err = outcome.error ?? new LlmError("SERVER", "LLM 请求失败", { retryable: false });
        lastError = err;

        const isLast = i === totalAttempts - 1;
        if (isLast || !err.retryable) break;

        const exp = Math.min(MAX_BACKOFF_MS, baseBackoff * 2 ** i);
        const wait = outcome.waitMs !== undefined ? Math.min(outcome.waitMs, MAX_BACKOFF_MS) : exp;
        log.warn("llm retry", { attempt: i + 1, code: err.code, status: err.status, waitMs: wait });
        try {
          await sleep(wait, req.signal);
        } catch (e) {
          lastError = e instanceof LlmError ? e : new LlmError("CANCELLED", "请求已取消", { retryable: false });
          break;
        }
      }

      const finalError = lastError ?? new LlmError("SERVER", "LLM 请求失败", { retryable: false });
      pushUsage({
        ts: new Date().toISOString(), provider: this.name, model: opts.model,
        questionChars, elapsedMs: Date.now() - started, ok: false, errorCode: finalError.code,
        tenantId: usageContext.tenantId, userId: usageContext.userId,
      });
      throw finalError;
    },
  };
}

/**
 * Create a DeepSeek provider from config, optionally overriding fields
 * (tests inject a mock baseUrl/apiKey/timeoutMs/backoffMs).
 */
export function createDeepSeekProvider(overrides?: DeepSeekOverrides): LlmProvider {
  return createDeepSeekProviderImpl(overrides);
}

// -------------------------------------------------------------- status ---

export interface LlmStatus {
  provider: string;
  configured: boolean;
  model: string;
  baseUrl: string;
  timeoutMs: number;
  maxRetries: number;
  maxOutputTokens: number;
  maxContextChars: number;
}

/** Non-secret status snapshot for GET /api/ai/status. */
export function llmStatus(): LlmStatus {
  const opts = optionsFromConfig();
  return {
    provider: config.llmProvider,
    configured: SUPPORTED_PROVIDERS.has(config.llmProvider) && Boolean(opts.apiKey),
    model: opts.model,
    baseUrl: opts.baseUrl,
    timeoutMs: opts.timeoutMs,
    maxRetries: opts.maxRetries,
    maxOutputTokens: opts.maxOutputTokens,
    maxContextChars: config.llmMaxContextChars,
  };
}

let cached: LlmProvider | null = null;

/** Cached singleton selected by config.llmProvider. */
export function getLlmProvider(): LlmProvider {
  if (cached) return cached;
  if (SUPPORTED_PROVIDERS.has(config.llmProvider) && config.llmApiKey) {
    cached = createDeepSeekProvider();
    return cached;
  }
  cached = {
    name: SUPPORTED_PROVIDERS.has(config.llmProvider) ? config.llmProvider : "none",
    configured: false,
    async complete(): Promise<LlmResponse> {
      throw new LlmError("CONFIG", "LLM 未配置或不受支持（LLM_PROVIDER / LLM_API_KEY）", { retryable: false });
    },
  };
  return cached;
}


