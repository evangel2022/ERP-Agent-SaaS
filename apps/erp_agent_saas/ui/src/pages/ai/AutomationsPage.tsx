import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  Bell, Bot, CircleAlert, History, Loader2, Play, Plus, Power, RefreshCw, ShieldCheck,
  Sparkles, Workflow, Zap,
} from "lucide-react";
import { agentApi, automationApi } from "../../lib/api";
import type { AgentScenario, AutomationRule, AutomationRun } from "../../lib/api";
import { ApiError } from "../../lib/http";
import { Column, DataTable, Drawer, FilterBar } from "../../components/ui/DataTable";

// ---------------------------------------------------------------- helpers --

function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return "当前角色无权执行该操作（需要 write:automation 权限）";
    return e.message || "请求失败";
  }
  if (e instanceof Error) return e.message || "请求失败";
  return "未知错误";
}

/** `2026-12-14T12:09:31.981Z` → `2026-12-14 20:09` (local time). */
function fmtTime(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const TRIGGER_META: Record<string, { label: string; desc: string }> = {
  low_stock: { label: "库存低于安全库存", desc: "任一时点存在 on_hand < reorder_point 的库存余额" },
  overdue_invoice: { label: "存在逾期应收", desc: "存在未结清且 due_date 早于今天的发票" },
  pending_approval: { label: "待审批数量超阈值", desc: "待审批数量超过设定的 minCount（默认 0，即存在即触发）" },
  order_created: { label: "近期新建销售订单", desc: "最近 withinHours 小时内新建了销售订单（默认 24 小时）" },
};

const ACTION_META: Record<string, { label: string; icon: ReactNode; desc: string }> = {
  create_agent_run: {
    label: "创建 Agent 任务",
    icon: <Bot size={12} />,
    desc: "按选定场景入队一个持久化的 Agent 任务（幂等）；后续工具调用仍受策略引擎与人工审批约束",
  },
  create_notification: {
    label: "创建站内通知",
    icon: <Bell size={12} />,
    desc: "写入一条持久化站内通知（写入 /api/notifications，在通知中心可查看）",
  },
  create_approval_request: {
    label: "创建审批请求",
    icon: <ShieldCheck size={12} />,
    desc: "只创建一条待审批请求（不会直接执行工具）；工具必须通过策略白名单校验",
  },
};

const NOTIFICATION_CATEGORIES = ["automation", "approval", "agent", "stock", "finance", "system"] as const;
const RISK_CLASSES = ["R0", "R1", "R2", "R3"] as const;

const RUN_STATUS_LABEL: Record<string, string> = {
  ok: "已执行",
  failed: "失败",
};

const triggerLabel = (t: string) => TRIGGER_META[t]?.label ?? t;
const actionLabel = (t: string) => ACTION_META[t]?.label ?? t;

/** Server rows may include `ruleName`, `runCount` etc. not declared in api.ts. */
type RuleView = AutomationRule;
type RunView = AutomationRun & { ruleName?: string | null };
type RunOutcome = {
  executed: boolean;
  reason?: string;
  duplicate?: boolean;
  run?: AutomationRun;
  action?: unknown;
  detail?: string;
  idempotencyKey?: string;
};

// ---------------------------------------------------------------- hook -----

interface AsyncState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

function useAsync<T>(loader: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(loader, deps);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const res = await Promise.resolve(load());
      setData(res ?? null);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [load]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, loading, error, reload };
}

/** Resolve a notifier: use the parent-provided one, or a local fallback banner. */
function useNotifier(onNotify?: (text: string, tone: "info" | "success" | "warning" | "danger") => void) {
  const [local, setLocal] = useState<{ text: string; tone: "info" | "success" | "warning" | "danger" } | null>(null);
  const notify = useCallback(
    (text: string, tone: "info" | "success" | "warning" | "danger" = "info") => {
      if (onNotify) onNotify(text, tone);
      else setLocal({ text, tone });
    },
    [onNotify],
  );
  useEffect(() => {
    if (!local) return;
    const t = setTimeout(() => setLocal(null), 4200);
    return () => clearTimeout(t);
  }, [local]);
  const node = local ? (
    <div className={`callout callout--${local.tone}`} role="status">
      <CircleAlert size={13} />
      <div>{local.text}</div>
    </div>
  ) : null;
  return { notify, node };
}

// ---------------------------------------------------------------- states ---

function LoadingBlock({ text = "正在加载…" }: { text?: string }) {
  return (
    <div className="empty-inline state-block" role="status">
      <Loader2 size={16} className="spin" style={{ display: "inline", verticalAlign: "-3px", marginRight: 6 }} />
      {text}
    </div>
  );
}

function ErrorBlock({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="empty-block state-block" role="alert">
      <div className="empty-block__icon"><CircleAlert size={20} /></div>
      <h3>加载失败</h3>
      <p>{message}</p>
      <button className="btn btn--sm" onClick={onRetry}>
        <RefreshCw size={12} /> 重试
      </button>
    </div>
  );
}

function StateBlock({
  loading, error, onRetry, children,
}: { loading: boolean; error: string | null; onRetry: () => void; children: ReactNode }) {
  if (loading) return <LoadingBlock />;
  if (error) return <ErrorBlock message={error} onRetry={onRetry} />;
  return <>{children}</>;
}

// ---------------------------------------------------------------- form -----

interface RuleForm {
  name: string;
  description: string;
  triggerType: string;
  minCount: string;
  withinHours: string;
  actionType: string;
  // create_notification
  category: string;
  title: string;
  body: string;
  // create_agent_run
  scenario: string;
  // create_approval_request
  tool: string;
  objectType: string;
  objectRef: string;
  reason: string;
  risk: string;
  argsJson: string;
  enabled: boolean;
}

const EMPTY_FORM: RuleForm = {
  name: "",
  description: "",
  triggerType: "low_stock",
  minCount: "0",
  withinHours: "24",
  actionType: "create_notification",
  category: "automation",
  title: "",
  body: "",
  scenario: "",
  tool: "",
  objectType: "",
  objectRef: "",
  reason: "",
  risk: "R2",
  argsJson: "{}",
  enabled: false,
};

function formFromRule(rule: RuleView): RuleForm {
  const tc = rule.triggerConfig ?? {};
  const ac = rule.actionConfig ?? {};
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  return {
    name: rule.name,
    description: rule.description ?? "",
    triggerType: rule.triggerType,
    minCount: String(tc.minCount ?? 0),
    withinHours: String(tc.withinHours ?? 24),
    actionType: rule.actionType,
    category: str(ac.category) || "automation",
    title: str(ac.title),
    body: str(ac.body),
    scenario: str(ac.scenario),
    tool: str(ac.tool),
    objectType: str(ac.objectType),
    objectRef: str(ac.objectRef),
    reason: str(ac.reason),
    risk: str(ac.risk) || "R2",
    argsJson: JSON.stringify(ac.args ?? {}, null, 2),
    enabled: rule.enabled,
  };
}

/** Validate the form and build the API payload for create / update. */
function buildPayload(
  form: RuleForm,
): { ok: true; body: Partial<AutomationRule> } | { ok: false; error: string } {
  const name = form.name.trim();
  if (!name) return { ok: false, error: "请输入规则名称" };
  if (!form.triggerType) return { ok: false, error: "请选择触发条件类型" };
  if (!form.actionType) return { ok: false, error: "请选择执行动作类型" };

  const triggerConfig: Record<string, unknown> = {};
  if (form.triggerType === "pending_approval") {
    const n = Number(form.minCount);
    if (!Number.isInteger(n) || n < 0) return { ok: false, error: "待审批数量阈值必须为非负整数" };
    triggerConfig.minCount = n;
  }
  if (form.triggerType === "order_created") {
    const n = Number(form.withinHours);
    if (!Number.isFinite(n) || n <= 0 || n > 24 * 365) {
      return { ok: false, error: "时间窗口必须为 0.01 ~ 8760 小时之间的数字" };
    }
    triggerConfig.withinHours = n;
  }

  let actionConfig: Record<string, unknown> = {};
  if (form.actionType === "create_agent_run") {
    if (!form.scenario.trim()) return { ok: false, error: "请选择要创建的 Agent 场景" };
    actionConfig = { scenario: form.scenario.trim() };
  } else if (form.actionType === "create_notification") {
    if (!form.category) return { ok: false, error: "请选择通知分类" };
    if (!form.title.trim()) return { ok: false, error: "请输入通知标题" };
    actionConfig = {
      category: form.category,
      title: form.title.trim(),
      ...(form.body.trim() ? { body: form.body.trim() } : {}),
    };
  } else if (form.actionType === "create_approval_request") {
    if (!form.title.trim()) return { ok: false, error: "请输入审批标题" };
    if (!form.tool.trim()) return { ok: false, error: "请输入工具名称（必须在策略白名单内）" };
    if (!form.objectType.trim()) return { ok: false, error: "请输入 objectType" };
    if (!form.objectRef.trim()) return { ok: false, error: "请输入 objectRef" };
    if (!form.reason.trim()) return { ok: false, error: "请输入审批原因" };
    let args: unknown;
    try {
      args = form.argsJson.trim() ? JSON.parse(form.argsJson) : {};
    } catch {
      return { ok: false, error: "args 必须是合法的 JSON 对象" };
    }
    if (!args || typeof args !== "object" || Array.isArray(args)) {
      return { ok: false, error: "args 必须是 JSON 对象（如 {\"orderId\": \"...\"}）" };
    }
    actionConfig = {
      title: form.title.trim(),
      tool: form.tool.trim(),
      objectType: form.objectType.trim(),
      objectRef: form.objectRef.trim(),
      reason: form.reason.trim(),
      risk: form.risk,
      args,
    };
  }

  const body: Partial<AutomationRule> = {
    name,
    description: form.description.trim() || undefined,
    triggerType: form.triggerType,
    triggerConfig,
    actionType: form.actionType,
    actionConfig,
    enabled: form.enabled,
  };
  return { ok: true, body };
}

// =============================================================== AUTOMATIONS ==

export function AutomationsPage({
  onNotify,
  onAsk,
  onNavigate,
  tenantId,
}: {
  onNotify?: (text: string, tone: "info" | "success" | "warning" | "danger") => void;
  onAsk?: (q: string) => void;
  onNavigate?: (p: string) => void;
  tenantId?: string;
} = {}) {
  void tenantId;
  void onNavigate;
  const { notify, node: noticeNode } = useNotifier(onNotify);

  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("");

  const [builderOpen, setBuilderOpen] = useState(false);
  const [editing, setEditing] = useState<RuleView | null>(null);
  const [form, setForm] = useState<RuleForm>(EMPTY_FORM);
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [outcomes, setOutcomes] = useState<Record<string, RunOutcome>>({});
  const [lastOutcome, setLastOutcome] = useState<{ ruleId: string; outcome: RunOutcome } | null>(null);

  const [runsOpen, setRunsOpen] = useState(false);
  const [runsRuleId, setRunsRuleId] = useState<string | null>(null);
  const [runsLoading, setRunsLoading] = useState(false);
  const [runsError, setRunsError] = useState<string | null>(null);
  const [runs, setRuns] = useState<RunView[]>([]);

  const rules = useAsync<{ rules: RuleView[]; triggerTypes: string[]; actionTypes: string[] }>(
    () => automationApi.rules() as Promise<{ rules: RuleView[]; triggerTypes: string[]; actionTypes: string[] }>,
    [],
  );
  const scenarios = useAsync<{ scenarios: AgentScenario[] }>(() => agentApi.scenarios(), []);

  const ruleList = rules.data?.rules ?? [];
  const triggerTypes = rules.data?.triggerTypes ?? Object.keys(TRIGGER_META);
  const actionTypes = rules.data?.actionTypes ?? Object.keys(ACTION_META);
  const scenarioList = scenarios.data?.scenarios ?? [];

  const filtered = useMemo(
    () =>
      ruleList.filter((r) => {
        if (filter === "enabled" && !r.enabled) return false;
        if (filter === "disabled" && r.enabled) return false;
        if (q) {
          const hay = `${r.name} ${r.description ?? ""} ${r.triggerType} ${r.actionType}`.toLowerCase();
          if (!hay.includes(q.toLowerCase())) return false;
        }
        return true;
      }),
    [ruleList, q, filter],
  );

  const loadRuns = useCallback(async (ruleId: string | null) => {
    setRunsLoading(true);
    setRunsError(null);
    try {
      const res = await automationApi.runs(ruleId ?? undefined);
      setRuns((res.runs ?? []) as RunView[]);
    } catch (e) {
      setRunsError(errorMessage(e));
      setRuns([]);
    } finally {
      setRunsLoading(false);
    }
  }, []);

  // ------------------------------------------------------------ mutations --

  const openCreate = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM, scenario: scenarioList[0]?.key ?? "" });
    setFormError("");
    setBuilderOpen(true);
  };

  const openEdit = (rule: RuleView) => {
    setEditing(rule);
    setForm(formFromRule(rule));
    setFormError("");
    setBuilderOpen(true);
  };

  const submitForm = async () => {
    const built = buildPayload(form);
    if (!built.ok) {
      setFormError(built.error);
      return;
    }
    setFormError("");
    setBusy(true);
    try {
      if (editing) {
        await automationApi.update(editing.id, built.body);
        notify(`规则「${built.body.name}」已更新`, "success");
      } else {
        await automationApi.create(built.body);
        notify(`规则「${built.body.name}」已创建${built.body.enabled ? "并启用" : "（默认停用）"}`, "success");
      }
      setBuilderOpen(false);
      await rules.reload();
    } catch (e) {
      setFormError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const toggleEnabled = async (rule: RuleView) => {
    setBusy(true);
    try {
      if (rule.enabled) {
        await automationApi.disable(rule.id);
        notify(`规则「${rule.name}」已停用`, "info");
      } else {
        await automationApi.enable(rule.id);
        notify(`规则「${rule.name}」已启用`, "success");
      }
      await rules.reload();
    } catch (e) {
      notify(`操作失败：${errorMessage(e)}`, "danger");
    } finally {
      setBusy(false);
    }
  };

  const runOnce = async (rule: RuleView) => {
    setRunningId(rule.id);
    try {
      const res = await automationApi.run(rule.id) as unknown as RunOutcome;
      setOutcomes((prev) => ({ ...prev, [rule.id]: res }));
      setLastOutcome({ ruleId: rule.id, outcome: res });
      if (res.executed) {
        notify(`规则「${rule.name}」已执行`, "success");
        await rules.reload();
        if (runsOpen && runsRuleId === rule.id) await loadRuns(rule.id);
      } else if (res.duplicate || res.reason === "duplicate") {
        notify(`规则「${rule.name}」未重复执行：同一业务条件已执行过（幂等）`, "info");
      } else if (res.reason === "condition_not_met") {
        notify(`规则「${rule.name}」触发条件未满足，未执行`, "warning");
      } else if (res.reason === "disabled") {
        notify(`规则「${rule.name}」已停用，未执行`, "warning");
      } else {
        notify(`规则「${rule.name}」未执行${res.reason ? `：${res.reason}` : ""}`, "info");
      }
    } catch (e) {
      notify(`执行失败：${errorMessage(e)}`, "danger");
    } finally {
      setRunningId(null);
    }
  };

  const openRuns = (rule: RuleView | null) => {
    const id = rule?.id ?? null;
    setRunsRuleId(id);
    setRunsOpen(true);
    void loadRuns(id);
  };

  // ------------------------------------------------------------ columns ----

  const ruleCols: Column<RuleView>[] = [
    {
      key: "name", header: "规则", sortValue: (r) => r.name,
      render: (r) => (
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 500 }}>{r.name}</div>
          {r.description ? <div className="muted" style={{ fontSize: 11 }}>{r.description}</div> : null}
        </div>
      ),
    },
    {
      key: "triggerType", header: "触发条件", sortValue: (r) => r.triggerType,
      render: (r) => (
        <span className="badge badge--info" title={TRIGGER_META[r.triggerType]?.desc}>
          <Zap size={10} /> {triggerLabel(r.triggerType)}
        </span>
      ),
    },
    {
      key: "actionType", header: "执行动作", sortValue: (r) => r.actionType,
      render: (r) => (
        <span className="badge badge--neutral" title={ACTION_META[r.actionType]?.desc}>
          {ACTION_META[r.actionType]?.icon} {actionLabel(r.actionType)}
        </span>
      ),
    },
    {
      key: "enabled", header: "状态",
      render: (r) => (
        <span className={`badge ${r.enabled ? "badge--success" : "badge--neutral"}`}>{r.enabled ? "已启用" : "已停用"}</span>
      ),
    },
    {
      key: "lastRunAt", header: "最近执行", sortValue: (r) => r.lastRunAt ?? "",
      render: (r) => <span className="mono" style={{ fontSize: 11 }}>{fmtTime(r.lastRunAt)}</span>,
    },
    { key: "runCount", header: "执行次数", align: "right", sortValue: (r) => r.runCount ?? 0, render: (r) => String(r.runCount ?? 0) },
    {
      key: "actions", header: "操作",
      render: (r) => {
        const oc = outcomes[r.id];
        return (
          <div className="row" style={{ gap: 4, flexWrap: "wrap" }} onClick={(e) => e.stopPropagation()}>
            <button
              className="btn btn--sm btn--primary"
              disabled={busy || runningId === r.id}
              onClick={() => void runOnce(r)}
              title="立即按当前业务数据评估触发条件并执行一次"
            >
              {runningId === r.id ? <Loader2 size={11} className="spin" /> : <Play size={11} />}
              {runningId === r.id ? "执行中…" : "执行一次"}
            </button>
            <button className="btn btn--sm" disabled={busy} onClick={() => void toggleEnabled(r)}>
              <Power size={11} /> {r.enabled ? "停用" : "启用"}
            </button>
            <button className="btn btn--sm" onClick={() => openEdit(r)}>编辑</button>
            <button className="btn btn--sm" onClick={() => openRuns(r)}>
              <History size={11} /> 记录
            </button>
            {oc ? (
              <span
                className={`badge ${oc.executed ? "badge--success" : oc.duplicate || oc.reason === "duplicate" ? "badge--info" : "badge--warning"}`}
                title={oc.reason ?? oc.detail ?? ""}
              >
                {oc.executed ? "已执行" : oc.duplicate || oc.reason === "duplicate" ? "重复跳过" : oc.reason === "disabled" ? "已停用" : oc.reason === "condition_not_met" ? "条件未满足" : "未执行"}
              </span>
            ) : null}
          </div>
        );
      },
    },
  ];

  const runCols: Column<RunView>[] = [
    { key: "createdAt", header: "时间", sortValue: (r) => r.createdAt, render: (r) => <span className="mono" style={{ fontSize: 11 }}>{fmtTime(r.createdAt)}</span> },
    ...(runsRuleId
      ? []
      : [{ key: "ruleName", header: "规则", sortValue: (r: RunView) => r.ruleName ?? "", render: (r: RunView) => r.ruleName ?? r.ruleId }]),
    {
      key: "status", header: "结果",
      render: (r) => (
        <span className={`badge ${r.status === "ok" ? "badge--success" : "badge--danger"}`}>
          {RUN_STATUS_LABEL[r.status] ?? r.status}
        </span>
      ),
    },
    { key: "detail", header: "详情", render: (r) => <span className="mono" style={{ fontSize: 11 }}>{r.detail ?? "—"}</span> },
    { key: "idempotencyKey", header: "幂等键", render: (r) => <span className="mono muted" style={{ fontSize: 10.5 }}>{r.idempotencyKey ?? "—"}</span> },
  ];

  const editingRule = editing;
  const runsRule = ruleList.find((r) => r.id === runsRuleId) ?? null;
  const latestOutcome = lastOutcome
    ? (() => {
        const rule = ruleList.find((r) => r.id === lastOutcome.ruleId)
          ?? (editing && editing.id === lastOutcome.ruleId ? editing : null)
          ?? { id: lastOutcome.ruleId, name: lastOutcome.ruleId } as RuleView;
        return { rule, outcome: lastOutcome.outcome };
      })()
    : null;

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">自动化工作流</h1>
          <p className="page-sub">基于真实业务数据评估触发条件的规则引擎 · 动作仅限白名单，且受策略引擎约束</p>
        </div>
        <div className="page-actions">
          {onAsk ? (
            <button className="btn" onClick={() => onAsk("总结本月企业经营情况。")}>
              <Sparkles size={13} /> AI 分析
            </button>
          ) : null}
          <button className="btn btn--sm" onClick={() => void rules.reload()} disabled={rules.loading}>
            <RefreshCw size={12} className={rules.loading && !rules.data ? "spin" : undefined} /> 刷新
          </button>
          <button className="btn" onClick={() => openRuns(null)}>
            <History size={13} /> 全部执行记录
          </button>
          <button className="btn btn--primary" onClick={openCreate}>
            <Plus size={13} /> 新建规则
          </button>
        </div>
      </div>
      {noticeNode}

      <div className="callout callout--warning">
        <ShieldCheck size={14} />
        <div>
          <b>规则边界：</b>自动化规则只执行白名单内的动作 ——
          {actionTypes.map((t) => actionLabel(t)).join("、")}。
          规则<b>不会</b>直接执行付款、转账、库存扣减等不可逆操作：创建 Agent 任务仍需经过策略引擎与人工审批；
          创建审批请求只生成待审批单；所有执行按「规则 + 业务条件」幂等去重，且每次执行都写入审计日志。
        </div>
      </div>

      <StateBlock loading={rules.loading && !rules.data} error={!rules.data ? rules.error : null} onRetry={() => void rules.reload()}>
        {latestOutcome ? (
          <div
            className={`callout callout--${
              latestOutcome.outcome.executed
                ? "success"
                : latestOutcome.outcome.reason === "condition_not_met" || latestOutcome.outcome.reason === "disabled"
                  ? "warning"
                  : "info"
            }`}
            role="status"
            style={{ marginBottom: 12 }}
          >
            {latestOutcome.outcome.executed ? <Play size={13} /> : <CircleAlert size={13} />}
            <div>
              <b>最近一次执行：{latestOutcome.rule.name}</b> ·{" "}
              {latestOutcome.outcome.executed
                ? `已执行（${latestOutcome.outcome.run?.detail ?? "动作已完成"}）`
                : latestOutcome.outcome.duplicate || latestOutcome.outcome.reason === "duplicate"
                  ? "未重复执行：同一业务条件此前已执行过（幂等跳过）"
                  : latestOutcome.outcome.reason === "condition_not_met"
                    ? `触发条件未满足${latestOutcome.outcome.detail ? `：${latestOutcome.outcome.detail}` : ""}`
                    : latestOutcome.outcome.reason === "disabled"
                      ? "规则已停用，未执行"
                      : `未执行${latestOutcome.outcome.reason ? `：${latestOutcome.outcome.reason}` : ""}`}
              {latestOutcome.outcome.run ? (
                <span className="mono" style={{ marginLeft: 8, fontSize: 11 }}>
                  run {latestOutcome.outcome.run.id} · {fmtTime(latestOutcome.outcome.run.createdAt)}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
        <section className="card" style={{ marginTop: 14 }}>
          <div className="card__body">
            <FilterBar
              query={q}
              onQuery={setQ}
              placeholder="搜索规则名称、触发条件或动作…"
              values={{ enabled: filter }}
              onFilterChange={(_, v) => setFilter(v)}
              filters={[{
                id: "enabled", label: "状态",
                options: [
                  { value: "enabled", label: "已启用" },
                  { value: "disabled", label: "已停用" },
                ],
              }]}
              actions={
                <button className="btn btn--primary btn--sm" onClick={openCreate}>
                  <Plus size={12} /> 新建规则
                </button>
              }
            />
            <DataTable
              columns={ruleCols}
              rows={filtered}
              getKey={(r) => r.id}
              pageSize={8}
              emptyText={
                q || filter
                  ? "没有符合条件的规则"
                  : "还没有自动化规则，点击“新建规则”定义第一条：选择触发条件与白名单动作即可"
              }
            />
            <div className="callout callout--info" style={{ marginTop: 12 }}>
              <Workflow size={13} />
              <div>
                当前可用的触发条件：{triggerTypes.map((t) => triggerLabel(t)).join("、")}；
                可用动作：{actionTypes.map((t) => actionLabel(t)).join("、")}。
                规则由后端评估真实 SQL 条件，同一业务条件只会执行一次（幂等键去重）。
              </div>
            </div>
          </div>
        </section>
      </StateBlock>

      {/* ------------------------------------------------------- builder -- */}
      <Drawer
        open={builderOpen}
        title={editing ? `编辑规则 · ${editing.name}` : "新建自动化规则"}
        subtitle="规则只会执行白名单动作，并经策略引擎校验"
        width={560}
        onClose={() => { if (!busy) setBuilderOpen(false); }}
        footer={
          <>
            <button className="btn" onClick={() => setBuilderOpen(false)} disabled={busy}>取消</button>
            <button className="btn btn--primary" onClick={() => void submitForm()} disabled={busy}>
              {busy ? <Loader2 size={13} className="spin" /> : null} {editing ? "保存修改" : "创建规则"}
            </button>
          </>
        }
      >
        <div className="stack" style={{ gap: 12 }}>
          <label className="field">
            <span className="field__label">规则名称</span>
            <input
              className="input"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              aria-label="规则名称"
              placeholder="例如 低库存提醒"
            />
          </label>
          <label className="field">
            <span className="field__label">描述（可选）</span>
            <input
              className="input"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              aria-label="规则描述"
              placeholder="规则用途说明"
            />
          </label>

          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10 }}>
            <div className="cp-block__title" style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <Zap size={12} /> 触发条件
            </div>
            <label className="field">
              <span className="field__label">触发类型</span>
              <select
                className="input"
                value={form.triggerType}
                onChange={(e) => setForm({ ...form, triggerType: e.target.value })}
                aria-label="触发类型"
              >
                {triggerTypes.map((t) => (
                  <option key={t} value={t}>{TRIGGER_META[t]?.label ?? t}（{t}）</option>
                ))}
              </select>
            </label>
            {TRIGGER_META[form.triggerType] ? (
              <div className="muted" style={{ fontSize: 11.5, marginTop: 6, lineHeight: 1.5 }}>
                {TRIGGER_META[form.triggerType].desc}
              </div>
            ) : null}
            {form.triggerType === "pending_approval" ? (
              <label className="field" style={{ marginTop: 10 }}>
                <span className="field__label">待审批数量阈值 minCount（超过该数量才触发，默认 0）</span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  step={1}
                  value={form.minCount}
                  onChange={(e) => setForm({ ...form, minCount: e.target.value })}
                  aria-label="待审批数量阈值"
                />
              </label>
            ) : null}
            {form.triggerType === "order_created" ? (
              <label className="field" style={{ marginTop: 10 }}>
                <span className="field__label">时间窗口 withinHours（最近多少小时内的新订单，默认 24）</span>
                <input
                  className="input"
                  type="number"
                  min={0.01}
                  max={8760}
                  step={1}
                  value={form.withinHours}
                  onChange={(e) => setForm({ ...form, withinHours: e.target.value })}
                  aria-label="时间窗口"
                />
              </label>
            ) : null}
          </div>

          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10 }}>
            <div className="cp-block__title" style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <Workflow size={12} /> 执行动作（白名单）
            </div>
            <label className="field">
              <span className="field__label">动作类型</span>
              <select
                className="input"
                value={form.actionType}
                onChange={(e) => setForm({ ...form, actionType: e.target.value })}
                aria-label="动作类型"
              >
                {actionTypes.map((t) => (
                  <option key={t} value={t}>{ACTION_META[t]?.label ?? t}（{t}）</option>
                ))}
              </select>
            </label>
            {ACTION_META[form.actionType] ? (
              <div className="muted" style={{ fontSize: 11.5, marginTop: 6, lineHeight: 1.5 }}>
                {ACTION_META[form.actionType].desc}
              </div>
            ) : null}

            {form.actionType === "create_notification" ? (
              <div className="stack" style={{ gap: 10, marginTop: 10 }}>
                <label className="field">
                  <span className="field__label">通知分类</span>
                  <select
                    className="input"
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    aria-label="通知分类"
                  >
                    {NOTIFICATION_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span className="field__label">通知标题</span>
                  <input
                    className="input"
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    aria-label="通知标题"
                    placeholder="例如 存在低库存商品，请及时补货"
                  />
                </label>
                <label className="field">
                  <span className="field__label">通知正文（可选，留空则写入触发评估详情）</span>
                  <textarea
                    className="cp-input"
                    rows={3}
                    value={form.body}
                    onChange={(e) => setForm({ ...form, body: e.target.value })}
                    aria-label="通知正文"
                    placeholder="将写入通知中心的正文内容"
                  />
                </label>
              </div>
            ) : null}

            {form.actionType === "create_agent_run" ? (
              <div className="stack" style={{ gap: 10, marginTop: 10 }}>
                {scenarios.error ? (
                  <div className="callout callout--danger">
                    <CircleAlert size={13} />
                    <div>Agent 场景加载失败：{scenarios.error}</div>
                  </div>
                ) : null}
                <label className="field">
                  <span className="field__label">Agent 场景</span>
                  <select
                    className="input"
                    value={form.scenario}
                    onChange={(e) => setForm({ ...form, scenario: e.target.value })}
                    aria-label="Agent 场景"
                  >
                    <option value="">请选择场景…</option>
                    {scenarioList.map((sc) => (
                      <option key={sc.key} value={sc.key}>{sc.title}（{sc.key} · {sc.risk}）</option>
                    ))}
                  </select>
                </label>
                {scenarioList.length === 0 && !scenarios.loading ? (
                  <div className="muted" style={{ fontSize: 11.5 }}>后端未返回任何 Agent 场景，无法创建此类规则。</div>
                ) : null}
                <div className="callout callout--info">
                  <Bot size={13} />
                  <div>动作只负责<b>入队</b> Agent 任务；任务中的工具调用仍要经过策略引擎判定，高风险步骤会进入人工审批。</div>
                </div>
              </div>
            ) : null}

            {form.actionType === "create_approval_request" ? (
              <div className="stack" style={{ gap: 10, marginTop: 10 }}>
                <div className="callout callout--warning">
                  <ShieldCheck size={13} />
                  <div>
                    该动作<b>只创建待审批请求</b>，不会直接执行工具。工具名必须能通过后端策略白名单
                    （永久禁止的工具如 payment / transfer / sql 会被拒绝）。
                  </div>
                </div>
                <label className="field">
                  <span className="field__label">审批标题</span>
                  <input
                    className="input"
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    aria-label="审批标题"
                    placeholder="例如 低库存补货单确认"
                  />
                </label>
                <label className="field">
                  <span className="field__label">工具名称（tool，需在策略白名单内）</span>
                  <input
                    className="input"
                    value={form.tool}
                    onChange={(e) => setForm({ ...form, tool: e.target.value })}
                    aria-label="工具名称"
                    placeholder="例如 inventory.query_low_stock"
                  />
                </label>
                <div className="row" style={{ gap: 10 }}>
                  <label className="field" style={{ flex: 1 }}>
                    <span className="field__label">对象类型 objectType</span>
                    <input
                      className="input"
                      value={form.objectType}
                      onChange={(e) => setForm({ ...form, objectType: e.target.value })}
                      aria-label="对象类型"
                      placeholder="例如 purchase_order"
                    />
                  </label>
                  <label className="field" style={{ flex: 1 }}>
                    <span className="field__label">对象引用 objectRef</span>
                    <input
                      className="input"
                      value={form.objectRef}
                      onChange={(e) => setForm({ ...form, objectRef: e.target.value })}
                      aria-label="对象引用"
                      placeholder="例如 PO-2026-0001"
                    />
                  </label>
                </div>
                <div className="row" style={{ gap: 10 }}>
                  <label className="field" style={{ flex: 1 }}>
                    <span className="field__label">风险等级</span>
                    <select
                      className="input"
                      value={form.risk}
                      onChange={(e) => setForm({ ...form, risk: e.target.value })}
                      aria-label="风险等级"
                    >
                      {RISK_CLASSES.map((r) => (
                        <option key={r} value={r}>{r}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <label className="field">
                  <span className="field__label">审批原因 reason</span>
                  <input
                    className="input"
                    value={form.reason}
                    onChange={(e) => setForm({ ...form, reason: e.target.value })}
                    aria-label="审批原因"
                    placeholder="例如 自动规则检测到低库存，需人工确认后执行"
                  />
                </label>
                <label className="field">
                  <span className="field__label">工具参数 args（JSON 对象）</span>
                  <textarea
                    className="cp-input mono"
                    rows={4}
                    value={form.argsJson}
                    onChange={(e) => setForm({ ...form, argsJson: e.target.value })}
                    aria-label="工具参数 JSON"
                    placeholder={'{\n  "productId": "p-001",\n  "qty": 10\n}'}
                  />
                </label>
              </div>
            ) : null}
          </div>

          <label className="row" style={{ gap: 8, fontSize: 12.5 }}>
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
              aria-label="创建后立即启用"
            />
            创建后立即启用（未勾选时规则为停用状态，可稍后手动启用）
          </label>

          {formError ? (
            <div className="callout callout--danger" role="alert">
              <CircleAlert size={13} />
              <div>{formError}</div>
            </div>
          ) : null}

          {editingRule ? (
            <div className="muted" style={{ fontSize: 11 }}>
              规则 ID：<span className="mono">{editingRule.id}</span> · 创建于 {fmtTime(editingRule.createdAt)}
            </div>
          ) : null}
        </div>
      </Drawer>

      {/* ---------------------------------------------------- runs drawer -- */}
      <Drawer
        open={runsOpen}
        title={runsRule ? `执行记录 · ${runsRule.name}` : "自动化执行记录"}
        subtitle={runsRule ? `规则 ${runsRule.id}` : "全部规则的执行历史（最近 100 条）"}
        width={640}
        onClose={() => setRunsOpen(false)}
      >
        {runsLoading ? (
          <LoadingBlock text="正在加载执行记录…" />
        ) : runsError ? (
          <ErrorBlock message={runsError} onRetry={() => void loadRuns(runsRuleId)} />
        ) : runs.length === 0 ? (
          <div className="empty-inline">
            {runsRule
              ? "该规则尚未执行过（点击“执行一次”会按当前业务数据评估触发条件）"
              : "尚未有规则执行记录"}
          </div>
        ) : (
          <DataTable
            columns={runCols}
            rows={runs}
            getKey={(r) => r.id}
            pageSize={20}
            emptyText="暂无执行记录"
          />
        )}
      </Drawer>
    </>
  );
}
