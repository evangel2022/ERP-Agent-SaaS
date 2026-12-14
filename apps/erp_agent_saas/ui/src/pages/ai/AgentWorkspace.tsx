import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  AlertTriangle, Bot, CheckCircle2, ChevronDown, CircleDot, Clock, Loader2, Play,
  RefreshCw, RotateCcw, ShieldAlert, Sparkles, XCircle,
} from "lucide-react";
import { agentApi } from "../../lib/api";
import type { AgentRun, AgentRunDetail, AgentScenario, AgentStep, ToolCall } from "../../lib/api";
import { ApiError } from "../../lib/http";
import { RiskBadge, StatusBadge } from "../../components/ui/Widgets";
import { FilterBar, Modal, Tabs } from "../../components/ui/DataTable";

// ------------------------------------------------------------ shared helpers --

const errText = (e: unknown) =>
  e instanceof ApiError ? e.message : e instanceof Error ? e.message : "无法连接本地 API 服务";

const POLL_MS = 1200;
/** Poll only while the backend may still change the run. */
const ACTIVE_STATUSES = ["queued", "running", "waiting_approval"];

const fmtTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—";

const fmtDuration = (from: string | null | undefined, to: string | null | undefined) => {
  if (!from || !to) return "";
  const ms = Date.parse(to) - Date.parse(from);
  if (!Number.isFinite(ms) || ms < 0) return "";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
};

const STATUS_TABS: { id: string; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "running", label: "运行中" },
  { id: "waiting_approval", label: "等待审批" },
  { id: "waiting_input", label: "等待输入" },
  { id: "completed", label: "已完成" },
  { id: "failed", label: "失败" },
  { id: "queued", label: "排队" },
  { id: "draft", label: "草稿" },
  { id: "cancelled", label: "已取消" },
];

const STEP_ICON = (state: string) => {
  switch (state) {
    case "done": return <CheckCircle2 size={14} style={{ color: "var(--success)" }} />;
    case "active": return <Loader2 size={14} className="spin" style={{ color: "var(--accent)" }} />;
    case "waiting": return <Clock size={14} style={{ color: "var(--warning)" }} />;
    case "failed": return <XCircle size={14} style={{ color: "var(--danger)" }} />;
    case "skipped": return <CircleDot size={14} style={{ color: "var(--text-tertiary)" }} />;
    default: return <CircleDot size={14} style={{ color: "var(--text-tertiary)" }} />;
  }
};

const TOOL_TONE: Record<string, "success" | "danger" | "warning" | "neutral"> = {
  ok: "success", error: "danger", denied: "warning",
};

/** Render the run `result` payload (an opaque JSON value from the API). */
function resultText(result: unknown): string | null {
  if (result === null || result === undefined) return null;
  if (typeof result === "string") return result;
  if (typeof result === "number" || typeof result === "boolean") return String(result);
  if (typeof result === "object") {
    const obj = result as Record<string, unknown>;
    if (typeof obj.steps === "number") return `已完成 ${obj.steps} 个步骤`;
    try {
      return JSON.stringify(result);
    } catch {
      return null;
    }
  }
  return null;
}

function validUuid(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  // RFC 4122 v4 fallback (non-secure contexts only)
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    const v = ch === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Re-fetch the run list on an interval only while at least one run is still
 * active on the server. State transitions are owned by the backend tick.
 */
function useRuns() {
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(async (silent?: boolean) => {
    const my = ++seq.current;
    if (!silent) setLoading(true);
    try {
      const res = await agentApi.runs();
      if (my !== seq.current || !alive.current) return;
      flushSync(() => {
        setRuns(res.runs);
        setError(null);
        setLoading(false);
      });
    } catch (e) {
      if (my !== seq.current || !alive.current) return;
      flushSync(() => {
        setError(errText(e));
        setLoading(false);
      });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const hasActive = runs.some((r) => ACTIVE_STATUSES.includes(r.status));
  useEffect(() => {
    if (!hasActive) return;
    const timer = window.setInterval(() => void load(true), POLL_MS);
    return () => window.clearInterval(timer);
  }, [hasActive, load]);

  /** Apply an updated run returned by a mutation without a full reload. */
  const patchRun = useCallback((id: string, patch: { status?: string; error?: string | null }) => {
    setRuns((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }, []);

  const upsertRun = useCallback((run: AgentRun) => {
    setRuns((rs) => (rs.some((r) => r.id === run.id) ? rs.map((r) => (r.id === run.id ? { ...r, ...run } : r)) : [run, ...rs]));
  }, []);

  return { runs, loading, error, reload: () => load(true), patchRun, upsertRun };
}

/** Load the selected run detail and refresh it while the run is still active. */
function useRunDetail(runId: string | null) {
  const [detail, setDetail] = useState<AgentRunDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const detailId = useRef<string | null>(null);
  const seq = useRef(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const fetchDetail = useCallback(async (id: string, silent?: boolean) => {
    const my = ++seq.current;
    if (!silent) setLoading(true);
    try {
      const res = await agentApi.run(id);
      if (my !== seq.current || !alive.current) return;
      flushSync(() => {
        setDetail(res);
        detailId.current = id;
        setError(null);
        setLoading(false);
      });
    } catch (e) {
      if (my !== seq.current || !alive.current) return;
      flushSync(() => {
        setError(errText(e));
        setLoading(false);
      });
    }
  }, []);

  useEffect(() => {
    if (!runId) {
      seq.current++;
      setDetail(null);
      detailId.current = null;
      setError(null);
      setLoading(false);
      return;
    }
    if (detailId.current !== runId) {
      setDetail(null);
      detailId.current = null;
    }
    void fetchDetail(runId);
  }, [runId, fetchDetail]);

  const status = detail?.run.status ?? null;
  const isActive = status !== null && ACTIVE_STATUSES.includes(status);
  useEffect(() => {
    if (!runId || !isActive) return;
    const timer = window.setInterval(() => void fetchDetail(runId, true), POLL_MS);
    return () => window.clearInterval(timer);
  }, [runId, isActive, fetchDetail]);

  return { detail, loading, error, refresh: () => (runId ? fetchDetail(runId, true) : Promise.resolve()) };
}

// ------------------------------------------------------------- workspace page --

export function AgentWorkspacePage({ onNavigate }: { onNavigate: (p: string) => void }) {
  const { runs, loading, error, reload, patchRun, upsertRun } = useRuns();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState("all");
  const [q, setQ] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [scenarios, setScenarios] = useState<AgentScenario[]>([]);
  const [scenariosError, setScenariosError] = useState<string | null>(null);
  const [scenarioLoading, setScenarioLoading] = useState(false);
  const [creating, setCreating] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: "success" | "danger" | "info" } | null>(null);

  const { detail, loading: detailLoading, error: detailError, refresh: refreshDetail } = useRunDetail(selectedId);

  // Auto-select the newest run once the list first arrives.
  useEffect(() => {
    if (!selectedId && runs.length > 0) setSelectedId(runs[0].id);
  }, [runs, selectedId]);

  // The detail poll is the fastest source of truth: mirror its status onto the list row.
  useEffect(() => {
    if (detail) patchRun(detail.run.id, { status: detail.run.status, error: detail.run.error ?? null });
  }, [detail, patchRun]);

  // Drop the selection if the selected run was removed from the list (tenant switch etc).
  useEffect(() => {
    if (!loading && selectedId && runs.length > 0 && !runs.some((r) => r.id === selectedId)) {
      setSelectedId(runs[0].id);
    }
  }, [runs, selectedId, loading]);

  const openCreate = async () => {
    setNotice(null);
    setCreateOpen(true);
    setScenariosError(null);
    if (scenarios.length > 0) return;
    setScenarioLoading(true);
    try {
      const res = await agentApi.scenarios();
      setScenarios(res.scenarios);
    } catch (e) {
      setScenariosError(errText(e));
    } finally {
      setScenarioLoading(false);
    }
  };

  const create = async (scenario: AgentScenario) => {
    setCreating(scenario.key);
    setNotice(null);
    try {
      const res = await agentApi.create(scenario.key, validUuid());
      upsertRun(res.run);
      setSelectedId(res.run.id);
      setCreateOpen(false);
      setNotice({ text: `已创建任务「${scenario.title}」，由后端 Agent Runtime 调度执行`, tone: "success" });
    } catch (e) {
      setNotice({ text: `创建任务失败：${errText(e)}`, tone: "danger" });
      setCreateOpen(false);
    } finally {
      setCreating(null);
    }
  };

  const filtered = useMemo(
    () =>
      runs.filter((r) => {
        if (tab !== "all" && r.status !== tab) return false;
        if (q && !`${r.title}${r.id}${r.goal}`.toLowerCase().includes(q.toLowerCase())) return false;
        return true;
      }),
    [runs, tab, q],
  );

  const counts = useMemo(
    () =>
      STATUS_TABS.reduce<Record<string, number>>((acc, t) => {
        acc[t.id] = t.id === "all" ? runs.length : runs.filter((r) => r.status === t.id).length;
        return acc;
      }, {}),
    [runs],
  );

  const selected = runs.find((r) => r.id === selectedId) ?? null;

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Agent 工作空间</h1>
          <p className="page-sub">
            自主任务的规划、执行、工具调用与人工介入 · 由后端 Agent Runtime 调度，状态以服务端为准
          </p>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={() => void reload()} disabled={loading}>
            <RefreshCw size={13} className={loading ? "spin" : undefined} /> 刷新
          </button>
          <button className="btn btn--primary" onClick={() => void openCreate()}>
            <Sparkles size={13} /> 新建任务
          </button>
        </div>
      </div>

      {notice ? (
        <div
          className={`callout callout--${notice.tone === "danger" ? "danger" : notice.tone === "success" ? "success" : "info"}`}
          style={{ marginBottom: 12 }}
          role={notice.tone === "danger" ? "alert" : "status"}
        >
          {notice.tone === "danger" ? <ShieldAlert size={14} /> : <CheckCircle2 size={14} />}
          <div>{notice.text}</div>
        </div>
      ) : null}

      {error && runs.length > 0 ? (
        <div className="callout callout--warning" style={{ marginBottom: 12 }}>
          <AlertTriangle size={14} />
          <div>刷新任务列表失败：{error}。当前显示的是上一次成功加载的数据。</div>
        </div>
      ) : null}

      <div className="agent-layout">
        <div className="agent-list-col">
          <div className="card">
            <div className="card__body" style={{ paddingBottom: 10 }}>
              <FilterBar
                query={q}
                onQuery={setQ}
                placeholder="搜索任务…"
                values={{}}
                onFilterChange={() => {}}
              />
              <div className="tabs-wrap">
                <Tabs
                  tabs={STATUS_TABS.map((t) => ({ ...t, count: counts[t.id] ?? 0 }))}
                  value={tab}
                  onChange={setTab}
                />
              </div>
            </div>
          </div>

          <div className="card agent-list" aria-label="任务列表">
            {loading && runs.length === 0 ? (
              <div className="async-state state-block">
                <Loader2 size={15} className="spin" />
                <span>正在加载任务列表…</span>
              </div>
            ) : error && runs.length === 0 ? (
              <div className="async-state async-state--error state-block" role="alert">
                <ShieldAlert size={15} />
                <span>{error}</span>
              </div>
            ) : filtered.length === 0 ? (
              <div className="empty-inline">
                {runs.length === 0 ? "还没有 Agent 任务，点击右上角「新建任务」创建" : "没有符合条件的任务"}
              </div>
            ) : (
              filtered.map((r) => (
                <button
                  key={r.id}
                  className={`run-card${r.id === selectedId ? " run-card--active" : ""}`}
                  onClick={() => setSelectedId(r.id)}
                >
                  <div className="run-card__top">
                    <StatusBadge status={r.status} />
                    <RiskBadge risk={r.risk as never} compact />
                    <span className="run-card__id mono">{r.id.slice(0, 8)}</span>
                  </div>
                  <div className="run-card__title">{r.title}</div>
                  <div className="run-card__meta">
                    <span>{r.createdBy}</span>
                    <span>·</span>
                    <span>{fmtTime(r.createdAt)}</span>
                    {typeof r.stepCount === "number" && r.stepCount > 0 ? (
                      <>
                        <span>·</span>
                        <span>{r.doneSteps ?? 0}/{r.stepCount} 步</span>
                      </>
                    ) : null}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="agent-detail-col">
          {!selected ? (
            <div className="card">
              <div className="empty-inline" style={{ padding: 48 }}>
                {loading ? "正在加载任务…" : "从左侧选择一个任务查看执行详情"}
              </div>
            </div>
          ) : (
            <RunDetail
              detail={detail && detail.run.id === selected.id ? detail : null}
              listRun={selected}
              loading={detailLoading}
              error={detailError}
              onRefresh={() => void refreshDetail()}
              onChanged={() => void reload()}
              onNotice={(text, tone) => setNotice({ text, tone })}
              onNavigate={onNavigate}
            />
          )}
        </div>
      </div>

      <Modal
        open={createOpen}
        title="选择 Agent 场景"
        onClose={() => !creating && setCreateOpen(false)}
        footer={
          <>
            <button className="btn" onClick={() => setCreateOpen(false)} disabled={!!creating}>
              取消
            </button>
          </>
        }
      >
        <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.6, margin: "0 0 12px" }}>
          选择场景后由后端创建任务（状态 <span className="mono">queued</span>），
          后端 Agent Runtime 会按执行计划逐步推进：只读工具自动执行，R2 工具在调用前转入人工审批。
        </p>
        {scenarioLoading ? (
          <div className="async-state">
            <Loader2 size={15} className="spin" />
            <span>正在加载场景列表…</span>
          </div>
        ) : scenariosError ? (
          <div className="async-state async-state--error" role="alert">
            <ShieldAlert size={15} />
            <span>{scenariosError}</span>
          </div>
        ) : scenarios.length === 0 ? (
          <div className="empty-inline">暂无可用的 Agent 场景</div>
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            {scenarios.map((s) => (
              <div className="card" key={s.key} style={{ padding: 12 }}>
                <div className="row" style={{ gap: 8, marginBottom: 4 }}>
                  <span className="run-card__title">{s.title}</span>
                  <RiskBadge risk={s.risk as never} />
                  <span className="run-card__id mono">{s.key}</span>
                </div>
                <div className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>{s.goal}</div>
                <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>
                  执行计划：
                  {s.steps.map((st, i) => (
                    <span key={i}>
                      {i > 0 ? " → " : ""}
                      {st.title}
                      {st.gate === "approval" ? "（需审批）" : ""}
                    </span>
                  ))}
                </div>
                <div style={{ marginTop: 10 }}>
                  <button
                    className="btn btn--primary btn--sm"
                    onClick={() => void create(s)}
                    disabled={!!creating}
                  >
                    {creating === s.key ? <Loader2 size={12} className="spin" /> : <Play size={12} />}
                    {creating === s.key ? "创建中…" : "创建任务"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </>
  );
}

// ------------------------------------------------------------------ RunDetail --

function RunDetail({
  detail,
  listRun,
  loading,
  error,
  onRefresh,
  onChanged,
  onNotice,
  onNavigate,
}: {
  detail: AgentRunDetail | null;
  listRun: AgentRun;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onChanged: () => void;
  onNotice: (text: string, tone: "success" | "danger" | "info") => void;
  onNavigate?: (p: string) => void;
}) {
  const [openSteps, setOpenSteps] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const run = detail?.run ?? listRun;
  const steps: AgentStep[] = detail?.steps ?? [];
  const toolCalls: ToolCall[] = detail?.toolCalls ?? [];
  const approval = detail?.approval ?? null;

  // Default: expand every step of a run the first time it is shown.
  useEffect(() => {
    if (!detail) return;
    setOpenSteps((prev) => {
      if (prev.size > 0) return prev;
      return new Set(detail.steps.map((s) => s.id));
    });
    setLocalError(null);
  }, [detail]);

  const toggle = (id: string) => {
    setOpenSteps((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const act = async (kind: "cancel" | "retry") => {
    setBusy(kind);
    setLocalError(null);
    try {
      const res = kind === "cancel" ? await agentApi.cancel(run.id) : await agentApi.retry(run.id);
      onNotice(
        kind === "cancel" ? `任务已取消（状态：${res.run.status}）` : `任务已重新排队（状态：${res.run.status}）`,
        "success",
      );
      onRefresh();
      onChanged();
    } catch (e) {
      const msg = errText(e);
      setLocalError(msg);
      onNotice(`${kind === "cancel" ? "取消" : "重试"}失败：${msg}`, "danger");
    } finally {
      setBusy(null);
    }
  };

  const canCancel = ["draft", "queued", "running", "waiting_approval"].includes(run.status);
  const canRetry = run.status === "failed" || run.status === "cancelled";
  const waitStep = steps.find((s) => s.state === "active") ?? steps.find((s) => s.state === "pending");
  const approvalPending = approval?.status === "pending";
  const result = resultText(run.result);

  const callsFor = (step: AgentStep) => toolCalls.filter((tc) => tc.stepId === step.id);
  const orphanCalls = toolCalls.filter((tc) => !tc.stepId || !steps.some((s) => s.id === tc.stepId));

  return (
    <div className="stack" style={{ gap: 14 }}>
      <section className="card">
        <div className="card__body">
          <div className="run-detail__head">
            <div style={{ minWidth: 0 }}>
              <div className="row" style={{ gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
                <h2 className="run-detail__title">{run.title}</h2>
                <StatusBadge status={run.status} />
                <RiskBadge risk={run.risk as never} />
              </div>
              <p className="run-detail__goal">{run.goal}</p>
              <div className="run-detail__meta">
                <span className="mono">{run.id}</span>
                <span>· 发起人 {run.createdBy}</span>
                <span>· 创建 {fmtTime(run.createdAt)}</span>
                {run.startedAt ? <span>· 开始 {fmtTime(run.startedAt)}</span> : null}
                {run.finishedAt ? <span>· 结束 {fmtTime(run.finishedAt)}</span> : null}
                {fmtDuration(run.startedAt, run.finishedAt) ? <span>· 耗时 {fmtDuration(run.startedAt, run.finishedAt)}</span> : null}
                {ACTIVE_STATUSES.includes(run.status) ? (
                  <span className="row" style={{ gap: 4, display: "inline-flex" }}>
                    <Loader2 size={11} className="spin" /> 实时刷新中
                  </span>
                ) : null}
              </div>
            </div>
            <div className="run-detail__actions">
              {canRetry ? (
                <button className="btn btn--sm" onClick={() => void act("retry")} disabled={busy !== null}>
                  {busy === "retry" ? <Loader2 size={12} className="spin" /> : <RotateCcw size={12} />} 重试
                </button>
              ) : null}
              {canCancel ? (
                <button className="btn btn--sm" onClick={() => void act("cancel")} disabled={busy !== null}>
                  {busy === "cancel" ? <Loader2 size={12} className="spin" /> : <XCircle size={12} />} 取消
                </button>
              ) : null}
              <button className="btn btn--sm btn--ghost" onClick={onRefresh} title="重新读取任务详情">
                <RefreshCw size={12} className={loading ? "spin" : undefined} /> 刷新
              </button>
            </div>
          </div>

          {localErrorRow(localError)}
          {detailErrorRow(error)}

          {run.status === "waiting_approval" ? (
            <div className="callout callout--warning">
              <Clock size={14} />
              <div>
                该任务正在等待人工审批（{approval?.title ?? "审批请求"}）。
                审批绑定具体参数摘要{approval?.argsDigest ? <span className="mono"> {approval.argsDigest.slice(0, 23)}…</span> : null}，
                参数变化后需要重新审批。
                {onNavigate ? (
                  <button
                    className="btn btn--sm"
                    style={{ marginLeft: 8 }}
                    onClick={() => onNavigate("approvals")}
                  >
                    前往审批中心
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
          {run.status === "waiting_input" ? (
            <div className="callout callout--warning">
              <AlertTriangle size={14} />
              <div>Agent 需要您的确认才能继续。{waitStep?.detail ? `当前问题：${waitStep.detail}` : "请等待后端提供输入入口。"}</div>
            </div>
          ) : null}
          {run.status === "failed" && run.error ? (
            <div className="callout callout--danger">
              <XCircle size={14} />
              <div>{run.error}</div>
            </div>
          ) : null}
          {run.status === "completed" && result ? (
            <div className="callout callout--success">
              <CheckCircle2 size={14} />
              <div>{result}</div>
            </div>
          ) : null}
          {run.status === "cancelled" ? (
            <div className="callout callout--info">
              <XCircle size={14} />
              <div>该任务已被取消。如需继续，可点击「重试」重新排队。</div>
            </div>
          ) : null}
        </div>
      </section>

      <section className="card">
        <div className="card__head">
          <div>
            <h2 className="card__title">执行计划</h2>
            <p className="card__sub">
              {steps.length > 0 ? `${steps.length} 个步骤 · 点击展开工具调用记录` : "暂无步骤记录"}
            </p>
          </div>
          {approval ? (
            <span className={`badge badge--${approvalPending ? "warning" : approval.status === "approved" || approval.status === "consumed" ? "success" : approval.status === "rejected" || approval.status === "expired" ? "danger" : "neutral"}`}>
              审批 · {approval.status}
            </span>
          ) : null}
        </div>
        <div className="card__body">
          {loading && !detail ? (
            <div className="async-state">
              <Loader2 size={15} className="spin" />
              <span>正在加载任务详情…</span>
            </div>
          ) : error && !detail ? (
            <div className="async-state async-state--error" role="alert">
              <ShieldAlert size={15} />
              <span>{error}</span>
            </div>
          ) : steps.length === 0 ? (
            <div className="empty-inline">该任务还没有执行步骤</div>
          ) : (
            <ol className="run-steps">
              {steps.map((s, i) => {
                const calls = callsFor(s);
                return (
                  <li className={`run-step run-step--${s.state}`} key={s.id}>
                    <div className="run-step__rail">
                      {STEP_ICON(s.state)}
                      {i < steps.length - 1 ? <span className="run-step__line" /> : null}
                    </div>
                    <div className="run-step__body">
                      <button className="run-step__head" onClick={() => toggle(s.id)} aria-expanded={openSteps.has(s.id)}>
                        <span className="run-step__idx">{i + 1}</span>
                        <span className="run-step__title">{s.title}</span>
                        {fmtDuration(s.startedAt, s.finishedAt) ? (
                          <span className="run-step__dur mono">{fmtDuration(s.startedAt, s.finishedAt)}</span>
                        ) : null}
                        <ChevronDown size={13} className={openSteps.has(s.id) ? "rot-180" : ""} style={{ marginLeft: "auto" }} />
                      </button>
                      {s.detail ? <div className="run-step__detail">{s.detail}</div> : null}
                      {openSteps.has(s.id) && calls.length > 0 ? (
                        <div className="tool-calls">
                          {calls.map((tc) => (
                            <div className="tool-call" key={tc.id}>
                              <div className="tool-call__head">
                                <Bot size={12} />
                                <span className="mono">{tc.tool}</span>
                                <span className={`badge badge--${TOOL_TONE[tc.status] ?? "neutral"}`}>{tc.status}</span>
                                {tc.decision ? <span className="tool-call__decision mono">{tc.decision}</span> : null}
                                <span className="muted mono" style={{ marginLeft: "auto" }}>{tc.durationMs ?? 0}ms</span>
                              </div>
                              {tc.summary ? <div className="tool-call__summary">{tc.summary}</div> : null}
                              {tc.args && Object.keys(tc.args).length > 0 ? (
                                <div className="tool-call__summary muted mono" style={{ fontSize: 10.5 }}>
                                  参数：{JSON.stringify(tc.args)}
                                </div>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}

          {orphanCalls.length > 0 ? (
            <div className="tool-calls" style={{ marginLeft: 0, marginTop: 12 }}>
              {orphanCalls.map((tc) => (
                <div className="tool-call" key={tc.id}>
                  <div className="tool-call__head">
                    <Bot size={12} />
                    <span className="mono">{tc.tool}</span>
                    <span className={`badge badge--${TOOL_TONE[tc.status] ?? "neutral"}`}>{tc.status}</span>
                    {tc.decision ? <span className="tool-call__decision mono">{tc.decision}</span> : null}
                    <span className="muted mono" style={{ marginLeft: "auto" }}>{tc.durationMs ?? 0}ms</span>
                  </div>
                  {tc.summary ? <div className="tool-call__summary">{tc.summary}</div> : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </section>

      <section className="card">
        <div className="card__head">
          <div>
            <h2 className="card__title">执行说明</h2>
          </div>
        </div>
        <div className="card__body">
          <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.6, margin: 0 }}>
            任务状态、步骤与工具调用均由<b>后端 Agent Runtime</b> 调度并写入数据库，本页仅轮询展示真实状态（约 1.2 秒刷新一次）。
            每个工具调用在执行前都会经过策略引擎判定（如 <span className="mono">ALLOW:R0</span> / <span className="mono">REQUIRE_APPROVAL:R2</span>），
            R2 及以上风险的操作需要人工审批，所有关键动作写入审计账本。
          </p>
        </div>
      </section>
    </div>
  );
}

// ------------------------------------------------------------- inline alerts --

function localErrorRow(message: string | null) {
  if (!message) return null;
  return (
    <div className="callout callout--danger" role="alert">
      <ShieldAlert size={14} />
      <div>{message}</div>
    </div>
  );
}

function detailErrorRow(message: string | null) {
  if (!message) return null;
  return (
    <div className="callout callout--warning" role="alert">
      <AlertTriangle size={14} />
      <div>刷新任务详情失败：{message}。当前显示的是上一次成功加载的数据。</div>
    </div>
  );
}
