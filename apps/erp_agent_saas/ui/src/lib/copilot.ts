/**
 * ERP Agent SaaS — Copilot client (OSS 0.1.0).
 *
 * Every answer now comes from the real backend endpoint `POST /api/copilot/ask`
 * (see `lib/api.ts` → `copilotApi.ask`). The server runs a rule-based engine
 * over the live tenant database, so the numbers are real and the response
 * carries evidence, confidence and proposed actions.
 *
 * This module keeps the shapes the UI already renders, mapped onto the API
 * response, and re-exports the shared API types so existing imports keep working.
 */
import { copilotApi } from "./api";
import type {
  CopilotAction,
  CopilotAnswer as ApiCopilotAnswer,
  CopilotBlock,
} from "./api";

export type { CopilotAction, CopilotBlock };

/** Where the user is when they ask — forwarded to the server as context. */
export interface CopilotContext {
  page: string; // human label, e.g. "财务管理"
  selection?: string; // currently selected business object, if any
  /** Reserved for the UI shell; the server resolves tenant/role from the session. */
  module?: string;
  tenant?: string;
  tenantSite?: string;
  role?: string;
}

/**
 * A proposed action the user may review. Never auto-executed: every action is
 * a suggestion produced by the backend and must be confirmed by a human.
 */
export interface ProposedAction {
  id: string;
  title: string;
  toolName: string;
  risk: "R1" | "R2" | "R3";
  params: { label: string; value: string }[];
  reversible: boolean;
  /** Risk class drives the "需要人工审批" hint in the panel. */
  requiresApproval: boolean;
  /** Human-readable target, when the answer exposes one. */
  target?: string;
}

/** The structured answer returned by the backend. */
export interface CopilotAnswer {
  id: string;
  question: string;
  summary: string;
  blocks: CopilotBlock[];
  evidence: {
    source: string;
    scope: string;
    confidence: number;
    method: string;
  };
  actions: ProposedAction[];
  followUps: string[];
  /** "rule-based" for the deterministic engine; future LLM modes may add values. */
  mode: string;
  provider: string;
}

/** One suggested prompt chip shown in the empty Copilot panel. */
export interface CopilotScenario {
  id: string;
  prompt: string;
}

/**
 * The six mandated preset prompts. These are the exact strings the backend
 * rule engine matches, so they stay in sync with the server scenarios.
 */
export const SCENARIOS: CopilotScenario[] = [
  { id: "monthly-summary", prompt: "总结本月企业经营情况。" },
  { id: "ar-risk", prompt: "分析最近的应收账款风险。" },
  { id: "stock-risk", prompt: "哪些商品存在库存不足风险？" },
  { id: "follow-up", prompt: "帮我整理本周需要跟进的客户。" },
  { id: "expense-change", prompt: "解释本月费用变化。" },
  { id: "purchase-suggest", prompt: "生成一份采购建议。" },
];

/** The six prompt strings only (for `SCENARIOS.map((p) => ...)` chip UIs). */
export const SCENARIO_PROMPTS: string[] = SCENARIOS.map((s) => s.prompt);

// ------------------------------------------------------------------ mapping --

function mapAction(a: CopilotAction): ProposedAction {
  return {
    id: a.id,
    title: a.title,
    toolName: a.toolName,
    risk: a.risk,
    params: a.params,
    reversible: a.reversible,
    // R2/R3 need a human decision; R1 is low-risk but still user-confirmed.
    requiresApproval: a.risk !== "R1",
    target: a.params[0] ? `${a.params[0].label}：${a.params[0].value}` : undefined,
  };
}

function toAnswer(raw: ApiCopilotAnswer): CopilotAnswer {
  return {
    id: raw.id,
    question: raw.question,
    summary: raw.summary,
    blocks: raw.blocks,
    evidence: raw.evidence,
    actions: (raw.actions ?? []).map(mapAction),
    followUps: raw.followUps ?? [],
    mode: raw.mode,
    provider: raw.provider,
  };
}

// -------------------------------------------------------------------- client --

/**
 * Ask Copilot a question in the current page context.
 * Throws `ApiError` when the backend is unreachable or rejects the request —
 * callers are expected to render the error state instead of a fake answer.
 */
export async function askCopilot(question: string, ctx: CopilotContext): Promise<CopilotAnswer> {
  const raw = await copilotApi.ask(question.trim(), {
    page: ctx.page,
    selection: ctx.selection ?? null,
  });
  return toAnswer(raw);
}
