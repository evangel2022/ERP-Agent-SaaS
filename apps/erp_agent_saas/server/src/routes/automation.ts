/**
 * Automation rules (OSS 0.2.0) — rule editor + deterministic server-side trigger
 * evaluation.
 *
 *   • a rule = trigger (real SQL over the tenant's data) + action
 *   • actions never execute anything irreversible directly:
 *       create_agent_run           → enqueue a persisted agent run (idempotent)
 *       create_notification        → insert a notification row
 *       create_approval_request    → create a *pending approval request only*
 *   • /run is idempotent per (rule, business key): automation_runs carries
 *     UNIQUE(tenant_id, idempotency_key) = `${rule.id}:${businessKey}`
 *   • only one row per (rule, business key) is ever executed
 */
import { getRoute, postRoute, patchRoute } from "../http.js";
import { all, get, run } from "../db/client.js";
import { badRequest, notFound, conflict } from "../lib/errors.js";
import { requirePermission } from "../lib/auth.js";
import { appendAudit } from "../lib/audit.js";
import { asObject, str, requireId } from "../lib/validate.js";
import { nowIso, uuid, sha256 } from "../lib/util.js";
import { SCENARIOS, createRun } from "../agent/runtime.js";
import { evaluatePolicy, isForbidden, POLICY_REVISION } from "../agent/tools.js";
import { createApproval } from "./approvals.js";

// ------------------------------------------------------------- constants ---

export const TRIGGER_TYPES = ["low_stock", "overdue_invoice", "pending_approval", "order_created"] as const;
export type TriggerType = (typeof TRIGGER_TYPES)[number];

export const ACTION_TYPES = ["create_agent_run", "create_notification", "create_approval_request"] as const;
export type ActionType = (typeof ACTION_TYPES)[number];

export const NOTIFICATION_CATEGORIES = ["approval", "agent", "stock", "finance", "automation", "system"] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

const RISK_CLASSES = ["R0", "R1", "R2", "R3"] as const;

// --------------------------------------------------------------- helpers ---

function parseJsonObject(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "string" || raw.trim() === "") return {};
  try {
    const v: unknown = JSON.parse(raw);
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
    return {};
  } catch {
    return {};
  }
}

/** Accept an object from the body, or a JSON string for it; anything else is a 400. */
function configObject(v: unknown, field: string): Record<string, unknown> {
  if (v === undefined || v === null) return {};
  if (typeof v === "string") {
    if (v.trim() === "") return {};
    try {
      const parsed: unknown = JSON.parse(v);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      /* fallthrough */
    }
    throw badRequest(`Field "${field}" must be a JSON object`);
  }
  if (typeof v !== "object" || Array.isArray(v)) throw badRequest(`Field "${field}" must be a JSON object`);
  return v as Record<string, unknown>;
}

function optString(obj: Record<string, unknown>, key: string, field: string, max = 500): string | undefined {
  const v = obj[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") throw badRequest(`Field "${field}" must be a string`);
  const s = v.trim();
  if (s.length > max) throw badRequest(`Field "${field}" exceeds ${max} characters`);
  return s;
}

function optNumber(obj: Record<string, unknown>, key: string, field: string, opts: { min: number; max: number }): number | undefined {
  const v = obj[key];
  if (v === undefined || v === null || v === "") return undefined;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) throw badRequest(`Field "${field}" must be a number`);
  if (n < opts.min || n > opts.max) throw badRequest(`Field "${field}" must be between ${opts.min} and ${opts.max}`);
  return n;
}

/** Short deterministic hash of a sorted id list (business key). */
function idsKey(ids: string[]): string {
  if (ids.length === 0) return "none";
  return sha256([...ids].sort().join(",")).slice(0, 16);
}

/** Never let a stale unknown value make the rule unusable. */
function actionConfigFor(type: string, cfg: Record<string, unknown>): Record<string, unknown> {
  if (type === "create_agent_run") {
    return { scenario: typeof cfg.scenario === "string" ? cfg.scenario : "" };
  }
  if (type === "create_notification") {
    const out: Record<string, unknown> = {
      category: typeof cfg.category === "string" && cfg.category ? cfg.category : "automation",
      title: typeof cfg.title === "string" ? cfg.title : "",
    };
    if (typeof cfg.body === "string" && cfg.body) out.body = cfg.body;
    return out;
  }
  if (type === "create_approval_request") {
    return {
      title: typeof cfg.title === "string" ? cfg.title : "",
      tool: typeof cfg.tool === "string" ? cfg.tool : "",
      objectType: typeof cfg.objectType === "string" ? cfg.objectType : "",
      objectRef: typeof cfg.objectRef === "string" ? cfg.objectRef : "",
      args: cfg.args && typeof cfg.args === "object" && !Array.isArray(cfg.args) ? cfg.args : {},
      risk: typeof cfg.risk === "string" ? cfg.risk : "R2",
      reason: typeof cfg.reason === "string" ? cfg.reason : "",
    };
  }
  return {};
}

/**
 * Full validation of an action config. Throws 400 with a clear message on any
 * disallowed action, unknown scenario, or forbidden / non-allow-listed tool.
 */
function validateActionConfig(actionType: ActionType, cfg: Record<string, unknown>): Record<string, unknown> {
  if (actionType === "create_agent_run") {
    const scenario = optString(cfg, "scenario", "actionConfig.scenario", 64) ?? "";
    if (!scenario) throw badRequest('actionConfig.scenario is required for create_agent_run');
    if (!Object.prototype.hasOwnProperty.call(SCENARIOS, scenario)) {
      throw badRequest(`Unknown scenario "${scenario}". Allowed: ${Object.keys(SCENARIOS).join(", ")}`);
    }
    return { scenario };
  }

  if (actionType === "create_notification") {
    const category = optString(cfg, "category", "actionConfig.category", 40) ?? "";
    if (!category) throw badRequest("actionConfig.category is required for create_notification");
    if (!(NOTIFICATION_CATEGORIES as readonly string[]).includes(category)) {
      throw badRequest(`actionConfig.category must be one of: ${NOTIFICATION_CATEGORIES.join(", ")}`);
    }
    const title = optString(cfg, "title", "actionConfig.title", 200) ?? "";
    if (!title) throw badRequest("actionConfig.title is required for create_notification");
    const body = optString(cfg, "body", "actionConfig.body", 2000) ?? "";
    return body ? { category, title, body } : { category, title };
  }

  // create_approval_request
  const title = optString(cfg, "title", "actionConfig.title", 200) ?? "";
  if (!title) throw badRequest("actionConfig.title is required for create_approval_request");
  const tool = optString(cfg, "tool", "actionConfig.tool", 100) ?? "";
  if (!tool) throw badRequest("actionConfig.tool is required for create_approval_request");
  if (isForbidden(tool)) {
    throw badRequest(`Tool "${tool}" is permanently forbidden and cannot be requested by an automation rule`);
  }
  const policy = evaluatePolicy(tool);
  if (!policy.allowed) throw badRequest(`Tool "${tool}" is not allowed by policy: ${policy.reason}`);

  const objectType = optString(cfg, "objectType", "actionConfig.objectType", 60) ?? "";
  if (!objectType) throw badRequest("actionConfig.objectType is required for create_approval_request");
  const objectRef = optString(cfg, "objectRef", "actionConfig.objectRef", 200) ?? "";
  if (!objectRef) throw badRequest("actionConfig.objectRef is required for create_approval_request");
  const reason = optString(cfg, "reason", "actionConfig.reason", 500) ?? "";
  if (!reason) throw badRequest("actionConfig.reason is required for create_approval_request");

  let args: Record<string, unknown> = {};
  const rawArgs = cfg.args;
  if (rawArgs !== undefined && rawArgs !== null) {
    if (typeof rawArgs === "string") {
      try {
        const parsed = JSON.parse(rawArgs) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not object");
        args = parsed as Record<string, unknown>;
      } catch {
        throw badRequest('Field "actionConfig.args" must be a JSON object');
      }
    } else if (typeof rawArgs === "object" && !Array.isArray(rawArgs)) {
      args = rawArgs as Record<string, unknown>;
    } else {
      throw badRequest('Field "actionConfig.args" must be a JSON object');
    }
  }
  if (JSON.stringify(args).length > 10000) throw badRequest("actionConfig.args is too large");

  const risk = optString(cfg, "risk", "actionConfig.risk", 8) ?? policy.risk;
  if (!(RISK_CLASSES as readonly string[]).includes(risk)) {
    throw badRequest(`actionConfig.risk must be one of: ${RISK_CLASSES.join(", ")}`);
  }

  return { title, tool, objectType, objectRef, args, risk, reason };
}

function validateTriggerConfig(triggerType: TriggerType, cfg: Record<string, unknown>): Record<string, unknown> {
  if (triggerType === "pending_approval") {
    const minCount = optNumber(cfg, "minCount", "triggerConfig.minCount", { min: 0, max: 100000 });
    return minCount === undefined ? { minCount: 0 } : { minCount: Math.floor(minCount) };
  }
  if (triggerType === "order_created") {
    const withinHours = optNumber(cfg, "withinHours", "triggerConfig.withinHours", { min: 0.01, max: 24 * 365 });
    return withinHours === undefined ? { withinHours: 24 } : { withinHours };
  }
  return {};
}

const mapRule = (r: Record<string, unknown>) => ({
  id: r.id,
  name: r.name,
  description: r.description ?? null,
  triggerType: r.trigger_type,
  triggerConfig: parseJsonObject(r.trigger_config_json),
  actionType: r.action_type,
  actionConfig: parseJsonObject(r.action_config_json),
  enabled: Boolean(r.enabled),
  lastRunAt: r.last_run_at ?? null,
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const mapRun = (r: Record<string, unknown>) => ({
  id: r.id,
  ruleId: r.rule_id,
  ruleName: (r.rule_name as string | null | undefined) ?? null,
  status: r.status,
  detail: r.detail ?? null,
  idempotencyKey: r.idempotency_key,
  createdAt: r.created_at,
});

function getRuleRow(tenantId: string, id: string): Record<string, unknown> | undefined {
  return get<Record<string, unknown>>("SELECT * FROM automation_rules WHERE tenant_id = ? AND id = ?", tenantId, id);
}

interface TriggerEvaluation {
  met: boolean;
  businessKey: string;
  detail: string;
}

/**
 * Evaluate a rule's trigger condition against the tenant's live data.
 * Deterministic, read-only SQL. The business key identifies *what* triggered:
 * the same low-stock set / overdue-invoice set / pending-approval set / recent
 * order set yields the same key and is therefore never executed twice.
 */
function evaluateTrigger(tenantId: string, triggerType: string, cfg: Record<string, unknown>): TriggerEvaluation {
  if (triggerType === "low_stock") {
    const rows = all<{ product_id: string; on_hand: number; reorder_point: number }>(
      `SELECT product_id, on_hand, reorder_point FROM stock_balances
       WHERE tenant_id = ? AND on_hand < reorder_point ORDER BY product_id`,
      tenantId,
    );
    const met = rows.length > 0;
    const key = idsKey(rows.map((r) => r.product_id));
    return { met, businessKey: `low_stock:${key}:${rows.length}`, detail: `${rows.length} low-stock balances` };
  }

  if (triggerType === "overdue_invoice") {
    const today = nowIso().slice(0, 10);
    const rows = all<{ id: string; number: string; due_date: string }>(
      `SELECT id, number, due_date FROM invoices
       WHERE tenant_id = ? AND status != 'paid' AND due_date < ? ORDER BY id`,
      tenantId, today,
    );
    const met = rows.length > 0;
    const key = idsKey(rows.map((r) => r.id));
    return { met, businessKey: `overdue_invoice:${key}:${rows.length}`, detail: `${rows.length} overdue invoices` };
  }

  if (triggerType === "pending_approval") {
    const minCount = Math.max(0, Math.floor(Number(cfg.minCount ?? 0) || 0));
    const rows = all<{ id: string }>(
      "SELECT id FROM approvals WHERE tenant_id = ? AND status = 'pending' ORDER BY id",
      tenantId,
    );
    const met = rows.length > minCount;
    const key = idsKey(rows.map((r) => r.id));
    return {
      met,
      businessKey: `pending_approval:${key}:${rows.length}`,
      detail: `${rows.length} pending approvals (minCount=${minCount})`,
    };
  }

  if (triggerType === "order_created") {
    const rawHours = Number(cfg.withinHours ?? 24);
    const hours = Number.isFinite(rawHours) && rawHours > 0 ? rawHours : 24;
    const since = new Date(Date.now() - hours * 3600000).toISOString();
    const rows = all<{ id: string; number: string }>(
      "SELECT id, number FROM sales_orders WHERE tenant_id = ? AND created_at >= ? ORDER BY id",
      tenantId, since,
    );
    const met = rows.length > 0;
    const key = idsKey(rows.map((r) => r.id));
    return {
      met,
      businessKey: `order_created:${key}:${rows.length}`,
      detail: `${rows.length} orders created within ${hours}h`,
    };
  }

  return { met: false, businessKey: `unknown:${sha256(triggerType).slice(0, 16)}`, detail: "unknown trigger" };
}

/** Create a pending approval request only — it never executes anything. */
function createAutomationApproval(tenantId: string, rule: Record<string, unknown>, cfg: Record<string, unknown>, actor: string): { id: string } {
  const tool = String(cfg.tool ?? "");
  if (!tool) throw badRequest("actionConfig.tool is missing");
  if (isForbidden(tool)) throw badRequest(`Tool "${tool}" is permanently forbidden`);
  const policy = evaluatePolicy(tool);
  if (!policy.allowed) throw badRequest(`Tool "${tool}" is not allowed by policy: ${policy.reason}`);
  const args = cfg.args && typeof cfg.args === "object" && !Array.isArray(cfg.args)
    ? (cfg.args as Record<string, unknown>) : {};
  const risk = typeof cfg.risk === "string" && cfg.risk ? cfg.risk : policy.risk;
  const draft = createApproval({
    tenantId,
    title: String(cfg.title ?? `自动化规则：${String(rule.name)}`).slice(0, 200),
    tool,
    objectType: String(cfg.objectType ?? "automation_rule"),
    objectRef: String(cfg.objectRef ?? rule.id).slice(0, 200),
    args,
    risk,
    reason: String(cfg.reason ?? "由自动化规则发起的审批请求"),
    requestedBy: actor,
    policyRevision: POLICY_REVISION,
    ttlMinutes: 60,
  });
  return { id: draft.id };
}

function isUniqueConstraintError(err: unknown): boolean {
  const e = err as { errcode?: number; code?: string; message?: string };
  if (e?.errcode === 2067 || e?.errcode === 1555) return true;
  const msg = String(e?.message ?? "");
  return /UNIQUE constraint failed/i.test(msg);
}

// ---------------------------------------------------------------- routes ---

export function registerAutomationRoutes(): void {
  // ----------------------------------------------------------------- list
  getRoute("/api/automation/rules", (ctx) => {
    const t = ctx.session!.tenantId;
    const rows = all<Record<string, unknown>>(
      `SELECT r.*, (SELECT COUNT(*) FROM automation_runs ar WHERE ar.rule_id = r.id AND ar.tenant_id = r.tenant_id) AS run_count
       FROM automation_rules r WHERE r.tenant_id = ? ORDER BY r.created_at DESC`,
      t,
    );
    return {
      rules: rows.map((r) => ({ ...mapRule(r), runCount: Number(r.run_count ?? 0) })),
      triggerTypes: [...TRIGGER_TYPES],
      actionTypes: [...ACTION_TYPES],
    };
  }, { perm: "read:all" });

  // ---------------------------------------------------------------- detail
  getRoute("/api/automation/rules/:id", (ctx) => {
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "rule id");
    const row = getRuleRow(t, id);
    if (!row) throw notFound("自动化规则不存在");
    const runs = all<Record<string, unknown>>(
      "SELECT * FROM automation_runs WHERE tenant_id = ? AND rule_id = ? ORDER BY created_at DESC LIMIT 20",
      t, id,
    ).map(mapRun);
    return { rule: mapRule(row), runs };
  }, { perm: "read:all" });

  // ---------------------------------------------------------------- create
  postRoute("/api/automation/rules", (ctx) => {
    requirePermission(ctx.session!, "write:automation");
    const t = ctx.session!.tenantId;
    const body = asObject(ctx.body);

    const name = str(body, "name", { max: 120 });
    const description = str(body, "description", { optional: true, max: 500 });

    const rawTrigger = body.triggerType;
    if (typeof rawTrigger !== "string" || !(TRIGGER_TYPES as readonly string[]).includes(rawTrigger)) {
      throw badRequest(`Field "triggerType" must be one of: ${TRIGGER_TYPES.join(", ")}`);
    }
    const triggerType = rawTrigger as TriggerType;

    const rawAction = body.actionType;
    if (typeof rawAction !== "string" || !(ACTION_TYPES as readonly string[]).includes(rawAction)) {
      throw badRequest(`Field "actionType" must be one of: ${ACTION_TYPES.join(", ")}`);
    }
    const actionType = rawAction as ActionType;

    const triggerConfig = validateTriggerConfig(triggerType, configObject(body.triggerConfig, "triggerConfig"));
    const actionConfig = validateActionConfig(actionType, configObject(body.actionConfig, "actionConfig"));

    let enabled = false;
    if (body.enabled !== undefined && body.enabled !== null) {
      if (typeof body.enabled !== "boolean") throw badRequest('Field "enabled" must be a boolean');
      enabled = body.enabled;
    }

    const id = uuid();
    const now = nowIso();
    run(
      `INSERT INTO automation_rules (id, tenant_id, name, description, trigger_type, trigger_config_json, action_type, action_config_json, enabled, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, t, name, description || null, triggerType, JSON.stringify(triggerConfig), actionType,
      JSON.stringify(actionConfig), enabled ? 1 : 0, ctx.session!.email, now, now,
    );
    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "AUTOMATION_RULE_CREATED",
      object: id, detail: `${name} trigger=${triggerType} action=${actionType}`,
    });
    return { rule: mapRule(getRuleRow(t, id)!) };
  }, { perm: "write:automation" });

  // ---------------------------------------------------------------- update
  patchRoute("/api/automation/rules/:id", (ctx) => {
    requirePermission(ctx.session!, "write:automation");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "rule id");
    const existing = getRuleRow(t, id);
    if (!existing) throw notFound("自动化规则不存在");
    const body = asObject(ctx.body ?? {});

    const nextName = body.name !== undefined ? str(body, "name", { max: 120 }) : String(existing.name);
    const nextDescription = body.description !== undefined
      ? (str(body, "description", { optional: true, max: 500 }) || null)
      : (existing.description as string | null) ?? null;

    const triggerType = body.triggerType !== undefined
      ? (() => {
          if (typeof body.triggerType !== "string" || !(TRIGGER_TYPES as readonly string[]).includes(body.triggerType)) {
            throw badRequest(`Field "triggerType" must be one of: ${TRIGGER_TYPES.join(", ")}`);
          }
          return body.triggerType as TriggerType;
        })()
      : (String(existing.trigger_type) as TriggerType);

    const actionType = body.actionType !== undefined
      ? (() => {
          if (typeof body.actionType !== "string" || !(ACTION_TYPES as readonly string[]).includes(body.actionType)) {
            throw badRequest(`Field "actionType" must be one of: ${ACTION_TYPES.join(", ")}`);
          }
          return body.actionType as ActionType;
        })()
      : (String(existing.action_type) as ActionType);

    const nextTriggerConfig = body.triggerConfig !== undefined
      ? validateTriggerConfig(triggerType, configObject(body.triggerConfig, "triggerConfig"))
      : triggerType === existing.trigger_type
        ? parseJsonObject(existing.trigger_config_json)
        : validateTriggerConfig(triggerType, {});

    const currentActionConfig = parseJsonObject(existing.action_config_json);
    const migrated = actionType === existing.action_type
      ? currentActionConfig
      : actionConfigFor(actionType, currentActionConfig);
    const mergedActionConfig = body.actionConfig !== undefined
      ? { ...migrated, ...configObject(body.actionConfig, "actionConfig") }
      : migrated;
    const nextActionConfig = validateActionConfig(actionType, mergedActionConfig);

    let enabled = Boolean(existing.enabled);
    if (body.enabled !== undefined && body.enabled !== null) {
      if (typeof body.enabled !== "boolean") throw badRequest('Field "enabled" must be a boolean');
      enabled = body.enabled;
    }

    run(
      `UPDATE automation_rules SET name=?, description=?, trigger_type=?, trigger_config_json=?, action_type=?, action_config_json=?, enabled=?, updated_at=?
       WHERE id=? AND tenant_id=?`,
      nextName, nextDescription, triggerType, JSON.stringify(nextTriggerConfig), actionType,
      JSON.stringify(nextActionConfig), enabled ? 1 : 0, nowIso(), id, t,
    );
    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "AUTOMATION_RULE_UPDATED",
      object: id, detail: `enabled=${enabled}`,
    });
    return { rule: mapRule(getRuleRow(t, id)!) };
  }, { perm: "write:automation" });

  // ---------------------------------------------------------- enable/disable
  postRoute("/api/automation/rules/:id/enable", (ctx) => {
    requirePermission(ctx.session!, "write:automation");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "rule id");
    if (!getRuleRow(t, id)) throw notFound("自动化规则不存在");
    run("UPDATE automation_rules SET enabled = 1, updated_at = ? WHERE id = ? AND tenant_id = ?", nowIso(), id, t);
    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "AUTOMATION_RULE_ENABLED",
      object: id, detail: "enabled",
    });
    return { rule: mapRule(getRuleRow(t, id)!), ok: true };
  }, { perm: "write:automation" });

  postRoute("/api/automation/rules/:id/disable", (ctx) => {
    requirePermission(ctx.session!, "write:automation");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "rule id");
    if (!getRuleRow(t, id)) throw notFound("自动化规则不存在");
    run("UPDATE automation_rules SET enabled = 0, updated_at = ? WHERE id = ? AND tenant_id = ?", nowIso(), id, t);
    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "AUTOMATION_RULE_DISABLED",
      object: id, detail: "disabled",
    });
    return { rule: mapRule(getRuleRow(t, id)!), ok: true };
  }, { perm: "write:automation" });

  // ------------------------------------------------------------------- run
  postRoute("/api/automation/rules/:id/run", (ctx) => {
    requirePermission(ctx.session!, "write:automation");
    const t = ctx.session!.tenantId;
    const id = requireId(ctx.params.id, "rule id");
    const rule = getRuleRow(t, id);
    if (!rule) throw notFound("自动化规则不存在");

    if (!rule.enabled) {
      return { executed: false, reason: "disabled", ruleId: id };
    }

    // 1. evaluate the trigger against live tenant data
    const triggerConfig = parseJsonObject(rule.trigger_config_json);
    const evaluation = evaluateTrigger(t, String(rule.trigger_type), triggerConfig);
    if (!evaluation.met) {
      // condition not met → NO run row is created
      return { executed: false, reason: "condition_not_met", ruleId: id, detail: evaluation.detail };
    }

    // 2. idempotency: one execution per (rule, business key)
    const idempotencyKey = `${id}:${evaluation.businessKey}`;
    const existingRun = get<{ id: string; created_at: string; status: string }>(
      "SELECT id, created_at, status FROM automation_runs WHERE tenant_id = ? AND idempotency_key = ?",
      t, idempotencyKey,
    );
    if (existingRun) {
      return {
        executed: false, duplicate: true, reason: "duplicate",
        ruleId: id, idempotencyKey,
        previousRun: { id: existingRun.id, createdAt: existingRun.created_at, status: existingRun.status },
      };
    }

    // 3. validate the stored action config again (defence in depth)
    const actionType = String(rule.action_type) as ActionType;
    if (!(ACTION_TYPES as readonly string[]).includes(actionType)) {
      throw badRequest(`Stored actionType "${String(rule.action_type)}" is not allowed`);
    }
    const actionConfig = validateActionConfig(actionType, parseJsonObject(rule.action_config_json));

    const actor = `automation:${id}`;
    const createdBy = "automation:" + id;
    let detail = "";
    let actionResult: Record<string, unknown> = {};
    try {
      if (actionType === "create_agent_run") {
        const { run: agentRun, created } = createRun({
          tenantId: t,
          scenario: String(actionConfig.scenario),
          createdBy,
          idempotencyKey: `automation:${idempotencyKey}`,
        });
        detail = `agent_run=${String(agentRun.id)} created=${created}`;
        actionResult = { agentRunId: agentRun.id, created };
      } else if (actionType === "create_notification") {
        const notificationId = uuid();
        const bodyText = typeof actionConfig.body === "string" && actionConfig.body
          ? actionConfig.body
          : evaluation.detail;
        run(
          `INSERT INTO notifications (id, tenant_id, user_id, category, title, body, object_type, object_id, read_at, created_by, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
          notificationId, t, null, String(actionConfig.category), String(actionConfig.title), bodyText,
          "automation_rule", id, null, ctx.session!.email, nowIso(),
        );
        detail = `notification=${notificationId}`;
        actionResult = { notificationId };
      } else {
        const approval = createAutomationApproval(t, rule, actionConfig, ctx.session!.email);
        detail = `approval_request=${approval.id} tool=${String(actionConfig.tool)}`;
        actionResult = { approvalId: approval.id };
      }
    } catch (err) {
      const message = (err as Error).message || "action failed";
      // a concurrent /run may have inserted the same idempotency key first
      if (isUniqueConstraintError(err)) {
        return { executed: false, duplicate: true, reason: "duplicate", ruleId: id, idempotencyKey };
      }
      // record the failure honestly; the key is consumed so a partial action is not repeated blindly
      const runId = uuid();
      const now = nowIso();
      try {
        run(
          `INSERT INTO automation_runs (id, rule_id, tenant_id, idempotency_key, status, detail, created_at)
           VALUES (?,?,?,?,?,?,?)`,
          runId, id, t, idempotencyKey, "failed", message.slice(0, 500), now,
        );
        run("UPDATE automation_rules SET last_run_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?", now, now, id, t);
      } catch {
        /* the duplicate key was inserted meanwhile */
      }
      throw conflict(`自动化动作执行失败：${message}`);
    }

    // 4. persist the run row; the UNIQUE(tenant_id, idempotency_key) guard turns a
    //    concurrent duplicate into a graceful duplicate response.
    const runId = uuid();
    const now = nowIso();
    try {
      run(
        `INSERT INTO automation_runs (id, rule_id, tenant_id, idempotency_key, status, detail, created_at)
         VALUES (?,?,?,?,?,?,?)`,
        runId, id, t, idempotencyKey, "ok", detail, now,
      );
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        const prev = get<{ id: string; created_at: string; status: string }>(
          "SELECT id, created_at, status FROM automation_runs WHERE tenant_id = ? AND idempotency_key = ?",
          t, idempotencyKey,
        );
        return {
          executed: false, duplicate: true, reason: "duplicate",
          ruleId: id, idempotencyKey,
          previousRun: prev ? { id: prev.id, createdAt: prev.created_at, status: prev.status } : null,
        };
      }
      throw err;
    }
    run("UPDATE automation_rules SET last_run_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?", now, now, id, t);

    appendAudit({
      tenantId: t, actor: ctx.session!.email, actorKind: "human", event: "AUTOMATION_RUN_EXECUTED",
      object: runId, detail: `rule=${id} action=${actionType} ${detail}`.slice(0, 500),
    });

    return {
      executed: true,
      ruleId: id,
      idempotencyKey,
      run: mapRun({
        id: runId, rule_id: id, rule_name: rule.name, status: "ok", detail, idempotency_key: idempotencyKey, created_at: now,
      }),
      action: { type: actionType, ...actionResult },
      detail: evaluation.detail,
    };
  }, { perm: "write:automation" });

  // ------------------------------------------------------------------ runs
  getRoute("/api/automation/runs", (ctx) => {
    const t = ctx.session!.tenantId;
    const ruleId = (ctx.query.get("ruleId") ?? "").trim();
    const limitRaw = Number(ctx.query.get("limit") ?? 100);
    const limit = Number.isFinite(limitRaw) ? Math.min(500, Math.max(1, Math.floor(limitRaw))) : 100;
    const rows = ruleId
      ? all<Record<string, unknown>>(
          `SELECT r.*, ru.name AS rule_name FROM automation_runs r
           LEFT JOIN automation_rules ru ON ru.id = r.rule_id
           WHERE r.tenant_id = ? AND r.rule_id = ? ORDER BY r.created_at DESC LIMIT ?`,
          t, ruleId, limit,
        )
      : all<Record<string, unknown>>(
          `SELECT r.*, ru.name AS rule_name FROM automation_runs r
           LEFT JOIN automation_rules ru ON ru.id = r.rule_id
           WHERE r.tenant_id = ? ORDER BY r.created_at DESC LIMIT ?`,
          t, limit,
        );
    return { runs: rows.map(mapRun) };
  }, { perm: "read:all" });
}
