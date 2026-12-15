/**
 * Agent Runtime — persisted state machine + background runner.
 *
 * The runtime is completely independent of the UI: runs are rows in SQLite and
 * advance on a server-side tick. Closing the Copilot panel, navigating away or
 * even restarting the API cannot lose or duplicate a run.
 *
 * States
 *   draft → queued → running → completed
 *                            ├→ waiting_approval → running → completed
 *                            ├→ waiting_input → running → completed
 *                            ├→ failed
 *                            └→ cancelled
 */
import { all, get, run, withTransaction } from "../db/client.js";
import { log } from "../lib/log.js";
import { appendAudit } from "../lib/audit.js";
import { nowIso, uuid, toYuan } from "../lib/util.js";
import { evaluatePolicy, findTool, requestToolApproval, executeTool, type ToolContext } from "./tools.js";
import { replenishmentSuggestions } from "../inventory/service.js";

export type RunStatus =
  | "draft" | "queued" | "running" | "waiting_input" | "waiting_approval"
  | "completed" | "failed" | "cancelled";

export interface StepRow {
  id: string; run_id: string; idx: number; title: string; state: string;
  detail: string | null; started_at: string | null; finished_at: string | null;
}

interface RunRow {
  id: string; tenant_id: string; title: string; goal: string; status: RunStatus;
  risk: string; created_by: string; created_at: string; updated_at: string;
  started_at: string | null; finished_at: string | null; result: string | null;
  error: string | null; approval_id: string | null; idempotency_key: string | null;
}

/** The scenario catalogue a run can execute. Each plan is deterministic. */
export interface PlanStep {
  title: string;
  tool?: string;
  args?: (tenantId: string) => Record<string, unknown>;
  /** R2 tools must be approved before running. */
  gate?: "approval" | "input";
  inputHint?: string;
}

export const SCENARIOS: Record<string, { title: string; goal: string; risk: string; steps: PlanStep[] }> = {
  "replenishment": {
    title: "低库存商品补货",
    goal: "识别低于安全库存的物料，并创建补货建议（需人工审批）",
    risk: "R2",
    steps: [
      { title: "查询低库存物料", tool: "inventory.query_low_stock" },
      { title: "生成补货建议", tool: "inventory.create_replenishment_draft", gate: "approval",
        args: () => ({ productId: "", qty: 0 }) },
    ],
  },
  "receivables": {
    title: "应收账款风险分析",
    goal: "统计逾期应收并按客户归因",
    risk: "R1",
    steps: [
      { title: "查询应收账款", tool: "finance.query_receivables" },
      { title: "生成催收建议", tool: "finance.notify_collection", args: () => ({ customer: "全部逾期客户" }) },
    ],
  },
  "order-review": {
    title: "销售订单审查",
    goal: "检查近期销售订单状态并给出跟进建议",
    risk: "R1",
    steps: [
      { title: "查询销售订单", tool: "sales.query_orders" },
      { title: "汇总待跟进订单", tool: "finance.notify_collection", args: () => ({ customer: "待跟进订单客户" }) },
    ],
  },
  "stock-adjust": {
    title: "库存调整（需审批）",
    goal: "对一个物料执行库存调整，需要人工审批后执行",
    risk: "R2",
    steps: [
      { title: "查询库存", tool: "inventory.query_low_stock" },
      { title: "调整库存", tool: "inventory.adjust_stock", gate: "approval", args: () => ({ productId: "", delta: 0 }) },
    ],
  },
  // ---------------------------------------------------- OSS 0.2.0 scenarios --
  "customer-review": {
    title: "客户往来分析",
    goal: "分析客户档案与未收余额，识别需要跟进的客户",
    risk: "R1",
    steps: [
      { title: "查询客户档案", tool: "customer.query_profile" },
      { title: "生成跟进提醒", tool: "finance.notify_collection", args: () => ({ customer: "未收余额最高的客户" }) },
    ],
  },
  "order-analysis": {
    title: "销售订单分析",
    goal: "按状态分析销售订单数量与金额",
    risk: "R1",
    steps: [
      { title: "分析订单状态", tool: "sales.analyze_orders" },
    ],
  },
  "production-shortage": {
    title: "生产物料缺口检查",
    goal: "检查未完成工单的物料缺口并给出建议",
    risk: "R1",
    steps: [
      { title: "查询物料缺口", tool: "production.query_shortages" },
      { title: "生成采购提醒", tool: "finance.notify_collection", args: () => ({ customer: "生产物料供应商" }) },
    ],
  },
  "approval-triage": {
    title: "审批事项分诊",
    goal: "基于风险等级对 pending 审批生成处理建议",
    risk: "R1",
    steps: [
      { title: "读取待审批项", tool: "approval.recommend" },
    ],
  },
  "order-draft-proposal": {
    title: "创建销售订单草稿（需审批）",
    goal: "对一个客户创建销售订单草稿，需人工审批后才生效",
    risk: "R2",
    steps: [
      { title: "确认客户与产品", tool: "customer.query_profile" },
      { title: "创建订单草稿", tool: "sales.create_order_draft", gate: "approval", args: () => ({ customerId: "", productId: "", qty: 1 }) },
    ],
  },
  // --------------------------------------------- OSS 0.3.0 inventory intel --
  "inventory-intelligence": {
    title: "库存智能分析与采购建议",
    goal: "读取真实库存 → 识别风险 → 计算可解释补货建议 → 生成采购草稿（需人工审批；不向供应商下单）",
    risk: "R2",
    steps: [
      { title: "库存风险分析", tool: "inventory.analyze_risk" },
      { title: "计算补货建议", tool: "inventory.compute_replenishment" },
      { title: "生成采购草稿（需审批）", tool: "purchasing.create_purchase_draft", gate: "approval",
        args: () => ({ supplierId: "", warehouseId: "", items: [], note: "Agent 自动生成（内部草稿，未向供应商下单）" }) },
    ],
  },
};

export function createRun(input: {
  tenantId: string; scenario: string; createdBy: string; idempotencyKey?: string;
  overrides?: Record<string, unknown>;
}): { run: Record<string, unknown>; created: boolean } {
  const scenario = SCENARIOS[input.scenario];
  if (!scenario) throw new Error(`未知场景: ${input.scenario}`);

  if (input.idempotencyKey) {
    const existing = get<RunRow>(
      "SELECT * FROM agent_runs WHERE tenant_id = ? AND idempotency_key = ?", input.tenantId, input.idempotencyKey);
    if (existing) return { run: mapRun(existing), created: false };
  }

  const runId = uuid();
  const now = nowIso();
  withTransaction(() => {
    run(
      `INSERT INTO agent_runs (id, tenant_id, title, goal, status, risk, created_by, created_at, updated_at, idempotency_key)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      runId, input.tenantId, scenario.title, scenario.goal, "queued", scenario.risk,
      input.createdBy, now, now, input.idempotencyKey ?? null,
    );
    scenario.steps.forEach((s, idx) => {
      run(
        "INSERT INTO agent_steps (id, run_id, idx, title, state, detail) VALUES (?,?,?,?,?,?)",
        uuid(), runId, idx, s.title, "pending", null,
      );
    });
  });
  appendAudit({
    tenantId: input.tenantId, actor: input.createdBy, actorKind: "human",
    event: "AGENT_RUN_CREATED", object: runId, detail: `${input.scenario} risk=${scenario.risk}`,
  });
  const row = get<RunRow>("SELECT * FROM agent_runs WHERE id = ?", runId)!;
  return { run: mapRun(row), created: true };
}

export function mapRun(r: RunRow): { id: string; title: string; goal: string; status: string; risk: string; createdBy: string; createdAt: string; updatedAt: string; startedAt: string | null; finishedAt: string | null; result: unknown; error: string | null; approvalId: string | null; idempotencyKey: string | null } {
  return {
    id: r.id, title: r.title, goal: r.goal, status: r.status, risk: r.risk,
    createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at,
    startedAt: r.started_at, finishedAt: r.finished_at,
    result: r.result ? safeJson(r.result) : null,
    error: r.error, approvalId: r.approval_id, idempotencyKey: r.idempotency_key,
  };
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}

function getSteps(runId: string): StepRow[] {
  return all<StepRow>("SELECT * FROM agent_steps WHERE run_id = ? ORDER BY idx", runId);
}

function setRunStatus(runId: string, status: RunStatus, patch: Partial<RunRow> = {}): void {
  const fields = ["status = ?"];
  const params: Array<string | number | null> = [status];
  if (patch.result !== undefined) { fields.push("result = ?"); params.push(patch.result); }
  if (patch.error !== undefined) { fields.push("error = ?"); params.push(patch.error); }
  if (patch.approval_id !== undefined) { fields.push("approval_id = ?"); params.push(patch.approval_id); }
  if (patch.started_at !== undefined) { fields.push("started_at = ?"); params.push(patch.started_at); }
  if (patch.finished_at !== undefined) { fields.push("finished_at = ?"); params.push(patch.finished_at); }
  fields.push("updated_at = ?");
  params.push(nowIso(), runId);
  run(`UPDATE agent_runs SET ${fields.join(", ")} WHERE id = ?`, ...params);
}

function logToolCall(runId: string, stepId: string | null, tool: string, args: unknown, decision: string, status: string, summary: string, durationMs: number): void {
  run(
    `INSERT INTO tool_calls (id, run_id, step_id, tool, args_json, decision, status, summary, started_at, duration_ms)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    uuid(), runId, stepId, tool, JSON.stringify(args ?? {}), decision, status, summary, nowIso(), durationMs,
  );
}

/**
 * Idempotency guard for tool execution: returns the recorded successful tool
 * call for a step, if the step was already executed (e.g. after a crash between
 * execute and state update). Prevents duplicate business side effects on retry.
 */
function findExecutedToolCall(runId: string, stepId: string | null, tool: string): { id: string; summary: string } | undefined {
  if (!stepId) return undefined;
  return get<{ id: string; summary: string }>(
    "SELECT id, summary FROM tool_calls WHERE run_id = ? AND step_id = ? AND tool = ? AND status = 'ok' AND summary NOT LIKE '%请求人工审批%' ORDER BY started_at ASC LIMIT 1",
    runId, stepId, tool,
  );
}

/**
 * On server start: runs left in `running` were interrupted mid-tick by a crash.
 * Re-queue them so the tick loop resumes them (state machine is idempotent).
 */
export function recoverInterruptedRuns(): number {
  const rows = all<{ id: string }>("SELECT id FROM agent_runs WHERE status = 'running'");
  let recovered = 0;
  for (const r of rows) {
    // only those whose current step is 'active' with no matching tool call
    const active = get<{ id: string }>("SELECT id FROM agent_steps WHERE run_id = ? AND state = 'active' LIMIT 1", r.id);
    if (!active) {
      // nothing in flight — leave as running; tick will pick it up normally
      continue;
    }
    const tc = get<{ id: string }>("SELECT id FROM tool_calls WHERE run_id = ? AND step_id = ? AND status = 'ok'", r.id, active.id);
    if (tc) {
      // tool already executed; mark step done so tick moves forward instead of re-executing
      run("UPDATE agent_steps SET state='done', finished_at=? WHERE id=?", nowIso(), active.id);
    }
    recovered += 1;
  }
  return recovered;
}

/** Resolve plan args for a scenario (filled from live data where needed). */
function resolveStepArgs(runId: string, tenantId: string, scenarioKey: string, stepIdx: number): Record<string, unknown> {
  const scenario = SCENARIOS[scenarioKey];
  if (!scenario) return {};
  const step = scenario.steps[stepIdx];
  if (!step?.args) return {};
  const base = step.args(tenantId);
  if (step.tool === "inventory.create_replenishment_draft") {
    const low = get<{ product_id: string; on_hand: number; reorder_point: number }>(
      `SELECT sb.product_id, sb.on_hand, sb.reorder_point FROM stock_balances sb
       WHERE sb.tenant_id = ? AND sb.on_hand < sb.reorder_point ORDER BY sb.on_hand LIMIT 1`, tenantId);
    if (low) {
      base.productId = low.product_id;
      base.qty = Math.max(1, low.reorder_point - low.on_hand);
    }
  }
  if (step.tool === "inventory.adjust_stock") {
    const low = get<{ product_id: string }>(
      "SELECT product_id FROM stock_balances WHERE tenant_id = ? ORDER BY on_hand LIMIT 1", tenantId);
    if (low) {
      base.productId = low.product_id;
      base.delta = 1;
    }
  }
  if (step.tool === "sales.create_order_draft") {
    const cust = get<{ id: string }>("SELECT id FROM customers WHERE tenant_id = ? ORDER BY name LIMIT 1", tenantId);
    const prod = get<{ id: string }>("SELECT id FROM products WHERE tenant_id = ? AND status='active' ORDER BY sku LIMIT 1", tenantId);
    base.customerId = cust?.id ?? "";
    base.productId = prod?.id ?? "";
    base.qty = 1;
  }
  if (step.tool === "purchasing.create_purchase_draft") {
    // Build a draft from the top replenishment suggestions (real computed qty).
    // Supplier: supplier of the item with a configured preferred supplier, else
    // the first active supplier. Warehouse: the warehouse of the top suggestion.
    const top = replenishmentSuggestions(tenantId).items.slice(0, 5);
    const firstWh = top[0]?.warehouseId
      ?? get<{ id: string }>("SELECT id FROM warehouses WHERE tenant_id = ? ORDER BY code LIMIT 1", tenantId)?.id ?? "";
    const supplier = get<{ id: string }>(
      "SELECT id FROM suppliers WHERE tenant_id = ? AND status='active' ORDER BY code LIMIT 1", tenantId)
      ?? get<{ id: string }>("SELECT id FROM suppliers WHERE tenant_id = ? ORDER BY code LIMIT 1", tenantId);
    const items = top.map((s) => ({
      productId: s.productId,
      qty: s.suggestedQty,
      // No reliable quote in the model: leave null (待询价) — never fabricate.
      unitPriceCents: null,
    }));
    base.supplierId = supplier?.id ?? "";
    base.warehouseId = firstWh;
    base.items = items;
  }
  return base;
}

interface PlanMeta {
  scenario: string;
  currentStep: number;
  plan: Array<{ title: string; tool?: string }>;
}

function planKeyForScenario(title: string): string {
  const found = Object.entries(SCENARIOS).find(([, s]) => s.title === title);
  return found?.[0] ?? "order-review";
}

/**
 * Advance one run by one transition. Called by the tick loop. Idempotent: a run
 * already in a terminal state is never advanced again.
 */
export function advanceRun(runId: string): void {
  const r = get<RunRow>("SELECT * FROM agent_runs WHERE id = ?", runId);
  if (!r) return;
  if (["completed", "failed", "cancelled"].includes(r.status)) return;

  const scenarioKey = planKeyForScenario(r.title);
  const scenario = SCENARIOS[scenarioKey];
  const steps = getSteps(runId);

  try {
    if (r.status === "queued") {
      setRunStatus(runId, "running", { started_at: nowIso() });
      appendAudit({ tenantId: r.tenant_id, actor: r.created_by, actorKind: "agent", event: "AGENT_RUN_STARTED", object: runId });
      return;
    }

    if (r.status === "running") {
      const nextIdx = steps.findIndex((s) => s.state === "pending");
      if (nextIdx === -1) {
        // all steps done → completed
        const summaries = steps.filter((s) => s.state === "done").map((s) => s.title);
        setRunStatus(runId, "completed", { finished_at: nowIso(), result: JSON.stringify({ steps: summaries.length }) });
        appendAudit({ tenantId: r.tenant_id, actor: r.created_by, actorKind: "agent", event: "AGENT_RUN_COMPLETED", object: runId });
        return;
      }
      const step = steps[nextIdx];
      const stepDef = scenario?.steps[nextIdx];
      if (!stepDef) {
        setRunStatus(runId, "failed", { finished_at: nowIso(), error: "执行计划缺失" });
        return;
      }
      const args = resolveStepArgs(runId, r.tenant_id, scenarioKey, nextIdx);
      const toolName = stepDef.tool ?? "";

      if (!toolName) {
        run("UPDATE agent_steps SET state='done', started_at=?, finished_at=? WHERE id=?", nowIso(), nowIso(), step.id);
        return;
      }

      const policy = evaluatePolicy(toolName);
      if (!policy.allowed) {
        const msg = `政策拒绝：${policy.reason}`;
        run("UPDATE agent_steps SET state='failed', detail=?, finished_at=? WHERE id=?", msg, nowIso(), step.id);
        logToolCall(runId, step.id, toolName, args, policy.decision, "denied", msg, 0);
        appendAudit({
          tenantId: r.tenant_id, actor: r.created_by, actorKind: "agent",
          event: "TOOL_DENIED", object: toolName, detail: policy.reason,
        });
        setRunStatus(runId, "failed", { finished_at: nowIso(), error: msg });
        return;
      }

      // approval gate
      if (policy.requiresApproval) {
        run("UPDATE agent_steps SET state='active', started_at=?, detail=? WHERE id=?",
          nowIso(), "等待人工审批", step.id);
        const approval = requestToolApproval(
          { tenantId: r.tenant_id, actor: r.created_by, runId, stepId: step.id },
          toolName, args,
          {
            title: `${scenario?.title}: ${stepDef.title}`,
            reason: `${policy.reason}（${policy.risk}）`,
            objectType: "agent_step",
            objectRef: `${runId}:${nextIdx}`,
            ttlMinutes: 60,
          },
        );
        setRunStatus(runId, "waiting_approval", { approval_id: approval.id });
        logToolCall(runId, step.id, toolName, args, policy.decision, "ok", "已请求人工审批", 0);
        appendAudit({
          tenantId: r.tenant_id, actor: r.created_by, actorKind: "agent",
          event: "APPROVAL_REQUESTED", object: approval.id, detail: toolName, decisionId: approval.id,
        });
        return;
      }

      // execute allowed tool
      const already = findExecutedToolCall(runId, step.id, toolName);
      if (already) {
        // idempotent recovery: the tool already ran for this step; do not re-run it
        run("UPDATE agent_steps SET state='done', detail=?, finished_at=? WHERE id=?", already.summary, nowIso(), step.id);
        return;
      }
      const started = Date.now();
      run("UPDATE agent_steps SET state='active', started_at=? WHERE id=?", nowIso(), step.id);
      const toolCtx: ToolContext = { tenantId: r.tenant_id, actor: r.created_by, runId, stepId: step.id };
      const result = executeTool(toolCtx, toolName, args);
      logToolCall(runId, step.id, toolName, args, policy.decision, "ok", result.summary, Date.now() - started);
      run("UPDATE agent_steps SET state='done', detail=?, finished_at=? WHERE id=?", result.summary, nowIso(), step.id);
      return;
    }

    if (r.status === "waiting_approval") {
      const approval = r.approval_id ? get<{ status: string; args_json: string; tool: string }>(
        "SELECT status, args_json, tool FROM approvals WHERE id = ?", r.approval_id) : undefined;
      if (!approval) {
        setRunStatus(runId, "failed", { finished_at: nowIso(), error: "审批请求不存在" });
        return;
      }
      if (approval.status === "pending") return; // still waiting
      if (approval.status === "rejected" || approval.status === "expired") {
        run("UPDATE agent_steps SET state='failed', detail=? WHERE run_id=? AND state='active'",
          approval.status === "rejected" ? "审批被拒绝" : "审批已过期", runId);
        const msg = approval.status === "rejected" ? "人工审批被拒绝" : "人工审批已过期";
        appendAudit({
          tenantId: r.tenant_id, actor: r.created_by, actorKind: "agent",
          event: "APPROVAL_DENIED", object: r.approval_id ?? undefined, detail: msg, decisionId: r.approval_id ?? undefined,
        });
        setRunStatus(runId, "failed", { finished_at: nowIso(), error: msg });
        return;
      }
      if (approval.status === "approved") {
        // resume: execute the gated step with the approval id
        const activeStep = steps.find((s) => s.state === "active") ?? steps.find((s) => s.state === "pending");
        if (!activeStep) return;
        const stepIdx = steps.indexOf(activeStep);
        const stepDef = scenario?.steps[stepIdx];
        if (!stepDef?.tool) return;
        const args = resolveStepArgs(runId, r.tenant_id, scenarioKey, stepIdx);
        const started = Date.now();
        try {
          const result = executeTool(
            { tenantId: r.tenant_id, actor: r.created_by, runId, stepId: activeStep.id },
            stepDef.tool, args, { approvalId: r.approval_id! },
          );
          logToolCall(runId, activeStep.id, stepDef.tool, args, `REQUIRE_APPROVAL:${scenario.risk}`, "ok", result.summary, Date.now() - started);
          run("UPDATE agent_steps SET state='done', detail=?, finished_at=? WHERE id=?", result.summary, nowIso(), activeStep.id);
          setRunStatus(runId, "running", { approval_id: undefined });
          appendAudit({
            tenantId: r.tenant_id, actor: r.created_by, actorKind: "agent",
            event: "AGENT_RUN_RESUMED", object: runId, detail: stepDef.tool ?? undefined, decisionId: r.approval_id ?? undefined,
          });
        } catch (e) {
          const msg = (e as Error).message;
          logToolCall(runId, activeStep.id, stepDef.tool, args, `REQUIRE_APPROVAL:${scenario.risk}`, "error", msg, Date.now() - started);
          run("UPDATE agent_steps SET state='failed', detail=?, finished_at=? WHERE id=?", msg, nowIso(), activeStep.id);
          setRunStatus(runId, "failed", { finished_at: nowIso(), error: msg });
        }
        return;
      }
      return;
    }

    if (r.status === "waiting_input") {
      // waiting for a human-provided answer; resume when an input is submitted
      return;
    }
  } catch (err) {
    const msg = (err as Error).message;
    log.error("agent advance failed", { runId, error: msg });
    setRunStatus(runId, "failed", { finished_at: nowIso(), error: msg });
  }
}

/** Cancel a run (allowed from draft/queued/running/waiting_*). */
export function cancelRun(runId: string, tenantId: string, actor: string): void {
  const r = get<RunRow>("SELECT * FROM agent_runs WHERE tenant_id = ? AND id = ?", tenantId, runId);
  if (!r) throw new Error("任务不存在");
  if (["completed", "cancelled"].includes(r.status)) throw new Error(`任务状态为 ${r.status}，无法取消`);
  setRunStatus(runId, "cancelled", { finished_at: nowIso() });
  appendAudit({ tenantId, actor, actorKind: "human", event: "AGENT_RUN_CANCELLED", object: runId });
}

/** Requeue a failed/cancelled/draft run. */
export function retryRun(runId: string, tenantId: string, actor: string): void {
  const r = get<RunRow>("SELECT * FROM agent_runs WHERE tenant_id = ? AND id = ?", tenantId, runId);
  if (!r) throw new Error("任务不存在");
  if (!["failed", "cancelled"].includes(r.status)) throw new Error(`任务状态为 ${r.status}，无法重试`);
  withTransaction(() => {
    run("UPDATE agent_steps SET state='pending', detail=NULL, started_at=NULL, finished_at=NULL WHERE run_id = ?", runId);
    run("UPDATE agent_runs SET status='queued', error=NULL, result=NULL, approval_id=NULL, started_at=NULL, finished_at=NULL, updated_at=? WHERE id = ?", nowIso(), runId);
  });
  appendAudit({ tenantId, actor, actorKind: "human", event: "AGENT_RUN_RETRIED", object: runId });
}

/** One tick: advance every active run (across all tenants). */
export function tick(): void {
  const active = all<{ id: string }>(
    "SELECT id FROM agent_runs WHERE status IN ('queued','running','waiting_approval') ORDER BY created_at ASC LIMIT 50");
  for (const a of active) advanceRun(a.id);
}

export const RUN_DETAIL_TABLES = ["agent_runs", "agent_steps", "tool_calls"] as const;




