/** Agent Runtime HTTP routes. */
import { getRoute, postRoute } from "../http.js";
import { all, get } from "../db/client.js";
import { notFound, conflict, unprocessable } from "../lib/errors.js";
import { requirePermission } from "../lib/auth.js";
import { appendAudit } from "../lib/audit.js";
import { asObject, str, requireId } from "../lib/validate.js";
import { nowIso, uuid } from "../lib/util.js";
import {
  SCENARIOS, createRun, mapRun, cancelRun, retryRun, advanceRun,
} from "../agent/runtime.js";
import { TOOLS, FORBIDDEN_CAPABILITIES, evaluatePolicy } from "../agent/tools.js";

export function registerAgentRoutes(): void {
  getRoute("/api/agent/scenarios", () => ({
    scenarios: Object.entries(SCENARIOS).map(([key, s]) => ({
      key, title: s.title, goal: s.goal, risk: s.risk,
      steps: s.steps.map((st) => ({ title: st.title, tool: st.tool, gate: st.gate ?? null })),
    })),
  }), { perm: "run:agent" });

  getRoute("/api/agent/tools", () => ({
    tools: TOOLS.map((t) => ({
      name: t.name, title: t.title, risk: t.risk, requiresApproval: t.requiresApproval,
      policy: evaluatePolicy(t.name),
    })),
    forbidden: FORBIDDEN_CAPABILITIES,
  }), { perm: "read:all" });

  getRoute("/api/agent/runs", (ctx) => {
    const t = ctx.session!.tenantId;
    const status = ctx.query.get("status") ?? "";
    const rows = all<Record<string, unknown>>(
      "SELECT * FROM agent_runs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 100", t);
    const runs = rows.map((r) => ({
      ...mapRun(r as never),
      stepCount: (get<{ n: number }>("SELECT COUNT(*) AS n FROM agent_steps WHERE run_id = ?", String(r.id))?.n) ?? 0,
      doneSteps: (get<{ n: number }>("SELECT COUNT(*) AS n FROM agent_steps WHERE run_id = ? AND state='done'", String(r.id))?.n) ?? 0,
    })).filter((r) => !status || r.status === status);
    return { runs };
  }, { perm: "read:all" });

  getRoute("/api/agent/runs/:id", (ctx) => {
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "run id");
    const row = get<Record<string, unknown>>("SELECT * FROM agent_runs WHERE tenant_id = ? AND id = ?", t, id);
    if (!row) throw notFound("任务不存在");
    const steps = all<Record<string, unknown>>(
      "SELECT id, idx, title, state, detail, started_at, finished_at FROM agent_steps WHERE run_id = ? ORDER BY idx", id);
    const tools = all<Record<string, unknown>>(
      "SELECT id, step_id, tool, args_json, decision, status, summary, started_at, duration_ms FROM tool_calls WHERE run_id = ? ORDER BY started_at", id);
    const approval = row.approval_id ? get<Record<string, unknown>>("SELECT * FROM approvals WHERE id = ?", String(row.approval_id)) : undefined;
    return {
      run: mapRun(row as never),
      steps: steps.map((s) => ({
        id: s.id, idx: s.idx, title: s.title, state: s.state, detail: s.detail,
        startedAt: s.started_at, finishedAt: s.finished_at,
      })),
      toolCalls: tools.map((tc) => ({
        id: tc.id, stepId: tc.step_id, tool: tc.tool, args: tc.args_json ? JSON.parse(String(tc.args_json)) : {},
        decision: tc.decision, status: tc.status, summary: tc.summary,
        startedAt: tc.started_at, durationMs: tc.duration_ms,
      })),
      approval: approval ? {
        id: approval.id, title: approval.title, status: approval.status,
        risk: approval.risk, args: JSON.parse(String(approval.args_json)),
        argsDigest: approval.args_digest, tool: approval.tool,
      } : null,
    };
  }, { perm: "read:all" });

  postRoute("/api/agent/runs", (ctx) => {
    requirePermission(ctx.session!, "run:agent");
    const body = asObject(ctx.body);
    const scenario = str(body, "scenario");
    if (!SCENARIOS[scenario]) throw unprocessable(`未知场景：${scenario}`);
    const idempotencyKey = str(body, "idempotencyKey", { optional: true }) || undefined;
    const { run, created } = createRun({
      tenantId: ctx.session!.tenantId, scenario, createdBy: ctx.session!.email, idempotencyKey,
    });
    return { run, created };
  }, { perm: "run:agent" });

  postRoute("/api/agent/runs/:id/advance", (ctx) => {
    requirePermission(ctx.session!, "run:agent");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "run id");
    const row = get<{ id: string }>("SELECT id FROM agent_runs WHERE tenant_id = ? AND id = ?", t, id);
    if (!row) throw notFound("任务不存在");
    advanceRun(id);
    return { ok: true, run: mapRun(get("SELECT * FROM agent_runs WHERE id = ?", id) as never) };
  }, { perm: "run:agent" });

  postRoute("/api/agent/runs/:id/cancel", (ctx) => {
    requirePermission(ctx.session!, "run:agent");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "run id");
    try {
      cancelRun(id, t, ctx.session!.email);
    } catch (e) {
      throw conflict((e as Error).message);
    }
    return { ok: true, run: mapRun(get("SELECT * FROM agent_runs WHERE id = ?", id) as never) };
  }, { perm: "run:agent" });

  postRoute("/api/agent/runs/:id/retry", (ctx) => {
    requirePermission(ctx.session!, "run:agent");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "run id");
    try {
      retryRun(id, t, ctx.session!.email);
    } catch (e) {
      throw conflict((e as Error).message);
    }
    return { ok: true, run: mapRun(get("SELECT * FROM agent_runs WHERE id = ?", id) as never) };
  }, { perm: "run:agent" });

  postRoute("/api/agent/runs/:id/input", (ctx) => {
    requirePermission(ctx.session!, "run:agent");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "run id");
    const body = asObject(ctx.body);
    const value = str(body, "value", { max: 500 });
    const row = get<{ status: string; tenant_id: string }>("SELECT status, tenant_id FROM agent_runs WHERE tenant_id=? AND id=?", t, id);
    if (!row) throw notFound("任务不存在");
    if (row.status !== "waiting_input") throw conflict(`任务状态为 ${row.status}，不需要输入`);
    const active = get<{ id: string }>("SELECT id FROM agent_steps WHERE run_id=? AND state='active'", id);
    if (active) {
      all("SELECT 1 FROM agent_steps WHERE id = ?", active.id);
    }
    throw unprocessable("该场景当前不需要用户输入");
  }, { perm: "run:agent" });
}


