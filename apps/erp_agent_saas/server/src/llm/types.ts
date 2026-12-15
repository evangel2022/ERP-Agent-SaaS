/**
 * LLM provider contract + error taxonomy.
 *
 * A provider turns a list of chat messages into a completion. The default
 * deployment has no provider configured ("none"): callers must check
 * `provider.configured` and degrade to the deterministic rule engine rather
 * than inventing numbers.
 */

export type LlmErrorCode =
  | "TIMEOUT"
  | "RATE_LIMITED"
  | "AUTH"
  | "BAD_REQUEST"
  | "SERVER"
  | "NETWORK"
  | "CANCELLED"
  | "CONFIG"
  | "BAD_RESPONSE";

export class LlmError extends Error {
  code: LlmErrorCode;
  status?: number;
  retryable: boolean;

  constructor(
    code: LlmErrorCode,
    message: string,
    opts?: { status?: number; retryable?: boolean; cause?: unknown },
  ) {
    super(message);
    this.name = "LlmError";
    this.code = code;
    this.status = opts?.status;
    this.retryable = opts?.retryable ?? false;
    if (opts?.cause !== undefined) {
      // keep the original cause for debugging without putting it in `message`
      (this as { cause?: unknown }).cause = opts.cause;
    }
  }
}

export interface LlmMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  /** For role="tool": the id of the tool_call this message answers. */
  toolCallId?: string;
  /** For role="assistant": tool calls the model requested (OpenAI-compatible). */
  toolCalls?: LlmToolCall[];
}

/** OpenAI-compatible tool definition (function calling). */
export interface LlmToolDef {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
}

export interface LlmToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface LlmRequest {
  messages: LlmMessage[];
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
  /** When provided, the model may call these tools (function calling). */
  tools?: LlmToolDef[];
  /** "json" requests an object-mode response when the provider supports it. */
  responseFormat?: "text" | "json";
}

export interface LlmUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  estimatedCost?: number;
}

export interface LlmResponse {
  content: string;
  model: string;
  usage: LlmUsage;
  finishReason?: string;
  elapsedMs: number;
  /** Tool calls requested by the model (empty/absent when none). */
  toolCalls?: LlmToolCall[];
}

export interface LlmProvider {
  /** Provider identifier, e.g. "deepseek" | "none". */
  readonly name: string;
  /** True when the provider has credentials + a supported provider selected. */
  readonly configured: boolean;
  complete(req: LlmRequest): Promise<LlmResponse>;
}

/**
 * One line in the in-memory usage ring buffer (exposed via /api/ai/status).
 * Deliberately contains NO secrets: never add the API key or request headers.
 */
export interface LlmUsageLog {
  ts: string;
  provider: string;
  model: string;
  questionChars: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  elapsedMs: number;
  ok: boolean;
  errorCode?: string;
  tenantId?: string;
  userId?: string;
}
