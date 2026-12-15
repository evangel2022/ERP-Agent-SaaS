import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertOctagon, Check, CheckCircle2, Clock, Fingerprint, History, Lock, RefreshCw, ShieldCheck, UserCog, X, XCircle } from "lucide-react";
import { approvalApi, auditApi, authApi, usersApi } from "../../lib/api";
import type {
  Approval, AuditEvent, AuditIntegrityResponse, MetaResponse, SessionUser, TenantInfo, UserRow,
} from "../../lib/api";
import { ApiError } from "../../lib/http";
import { Column, DataTable, Drawer, FilterBar, Modal, Tabs } from "../../components/ui/DataTable";
import { ActivityTimeline, KpiCard, RiskBadge, StatusBadge } from "../../components/ui/Widgets";
import { ThemeSegmented } from "../../components/shell/Shell";
import type { ThemePreference } from "../../lib/theme";

// =================================================================== helpers ==

const money = (n: number) => `¥${n.toLocaleString("en-US")}`;

function errText(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return "加载失败";
}

/** `2026-12-14T12:09:31.981Z` → `2026-12-14 20:09` (local time). */
function fmtTime(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}


/** Milliseconds remaining until `iso`; 0 when past or unparseable. */
function remainingMs(iso?: string | null): number {
  if (!iso) return 0;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return 0;
  return Math.max(0, t - Date.now());
}

function remainingText(iso?: string | null): string {
  const ms = remainingMs(iso);
  if (ms <= 0) return "已过期";
  const mins = Math.floor(ms / 60000);
  if (mins < 60) return `${Math.max(1, mins)} 分钟`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时 ${mins % 60} 分钟`;
  return `${Math.floor(hours / 24)} 天 ${hours % 24} 小时`;
}

function argValue(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function argEntries(args: Record<string, unknown>): Array<[string, string]> {
  return Object.entries(args ?? {}).map(([k, v]) => [k, argValue(v)] as [string, string]);
}

const ROLE_LABEL: Record<string, string> = {
  admin: "系统管理员",
  sales: "销售经理",
  finance: "财务经理",
  procurement: "采购主管",
  warehouse: "仓储主管",
  agent_operator: "Agent 操作员",
};

const roleLabel = (r: string) => ROLE_LABEL[r] ?? r;

/** Human-readable Chinese for each server permission key (unknown keys pass through). */
const PERM_LABEL: Record<string, string> = {
  "read:all": "读取数据",
  "read:audit": "查看审计日志",
  "write:parties": "客户/供应商维护",
  "write:products": "产品维护",
  "write:orders": "订单写入",
  "write:stock": "库存调整",
  "write:invoices": "发票/费用写入",
  "write:approvals": "审批决策",
  "write:users": "用户管理",
  "run:agent": "运行 Agent",
};
const permLabel = (p: string) => PERM_LABEL[p] ?? p;

/** Approval statuses that the shared StatusBadge does not know about. */
const APPROVAL_STATUS_LABEL: Record<string, string> = {
  consumed: "已执行",
  expired: "已过期",
};
const approvalStatusLabel = (s: string) => APPROVAL_STATUS_LABEL[s];

const AUDIT_KIND_LABEL: Record<string, string> = {
  human: "人工",
  agent: "Agent",
  system: "系统",
};

/** Map audit event → notification tone for the read-only feed. */


// ================================================================ APPROVALS ==

export function ApprovalsPage({
  onNotice,
}: {
  onNotice?: (t: string, tone: "info" | "success" | "warning" | "danger") => void;
}) {
  const [records, setRecords] = useState<Approval[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [tab, setTab] = useState("pending");
  const [q, setQ] = useState("");
  const [risk, setRisk] = useState("");

  // detail drawer (loads approvalApi.get)
  const [detail, setDetail] = useState<Approval | null>(null);
  const detailRequestSeqRef = useRef(0);
  const [history, setHistory] = useState<Array<{ id: string; ts: string; actor: string; event: string; detail?: string | null }>>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  // confirmation modal
  const [confirm, setConfirm] = useState<{ rec: Approval; decision: "approved" | "rejected" } | null>(null);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await approvalApi.list();
      setRecords(res.approvals ?? []);
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const loadDetail = useCallback(async (id: string, seq: number) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      const res = await approvalApi.get(id);
      if (seq !== detailRequestSeqRef.current) return;
      setDetail(res.approval);
      setHistory(res.history ?? []);
    } catch (e) {
      if (seq !== detailRequestSeqRef.current) return;
      setDetailError(errText(e));
    } finally {
      if (seq === detailRequestSeqRef.current) setDetailLoading(false);
    }
  }, []);

  const openDetail = useCallback((rec: Approval) => {
    const seq = detailRequestSeqRef.current + 1;
    detailRequestSeqRef.current = seq;
    setDetail(rec);
    setHistory([]);
    setDetailError(null);
    setDetailLoading(true);
    void loadDetail(rec.id, seq);
  }, [loadDetail]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of records) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [records]);
  const pending = counts.pending ?? 0;
  const pendingR3 = records.filter((r) => r.status === "pending" && r.risk === "R3").length;
  const totalCount = records.length;

  const filtered = records.filter((r) => {
    if (tab !== "all" && r.status !== tab) return false;
    if (risk && r.risk !== risk) return false;
    if (q) {
      const hay = `${r.id}${r.title}${r.objectRef}${r.objectType}${r.tool}${r.requestedBy}`.toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    return true;
  });

  const openConfirm = (rec: Approval, decision: "approved" | "rejected") => {
    setSubmitError(null);
    setNote("");
    setConfirm({ rec, decision });
  };

  const doDecide = async () => {
    if (!confirm || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await approvalApi.decide(confirm.rec.id, confirm.decision, note.trim() || undefined);
      onNotice?.(
        `审批已${confirm.decision === "approved" ? "批准" : "驳回"}并写入后端`,
        "success",
      );
      setConfirm(null);
      setNote("");
      await load();
      // keep an open detail drawer in sync
      setDetail((d) => (d && d.id === confirm.rec.id ? { ...d, status: confirm.decision } : d));
    } catch (e) {
      const msg = errText(e);
      setSubmitError(msg);
      onNotice?.(`审批提交失败：${msg}`, "danger");
    } finally {
      setSubmitting(false);
    }
  };

  const statusTabs = [
    { id: "pending", label: "待审批", count: pending },
    { id: "approved", label: "已批准", count: counts.approved ?? 0 },
    { id: "rejected", label: "已驳回", count: counts.rejected ?? 0 },
    { id: "consumed", label: "已执行", count: counts.consumed ?? 0 },
    { id: "expired", label: "已过期", count: counts.expired ?? 0 },
    { id: "all", label: "全部", count: totalCount },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">审批中心</h1>
          <p className="page-sub">
            高风险操作的人工授权。审批绑定具体工具、对象与参数摘要，决策会持久化到后端并写入审计。
          </p>
        </div>
        <div className="page-actions">
          <button className="btn btn--sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={12} className={loading ? "spin" : undefined} /> 刷新
          </button>
        </div>
      </div>

      <div className="kpi-grid">
        <KpiCard
          label="待审批"
          value={String(pending)}
          icon={<Clock size={13} />}
          tone={pending ? "warning" : "default"}
          hint={pendingR3 ? `含 ${pendingR3} 项 R3` : "无 R3 待处理"}
        />
        <KpiCard label="已批准" value={String(counts.approved ?? 0)} icon={<CheckCircle2 size={13} />} />
        <KpiCard label="已驳回" value={String(counts.rejected ?? 0)} icon={<XCircle size={13} />} />
        <KpiCard label="审批记录" value={String(totalCount)} icon={<ShieldCheck size={13} />} hint="含已执行与已过期" />
      </div>

      <div style={{ marginTop: 16 }}>
        <Tabs tabs={statusTabs} value={tab} onChange={setTab} />
      </div>

      <section className="card" style={{ marginTop: 14 }}>
        <div className="card__body">
          <FilterBar
            query={q}
            onQuery={setQ}
            placeholder="搜索审批编号、对象或请求人…"
            values={{ risk }}
            onFilterChange={(_, v) => setRisk(v)}
            filters={[{
              id: "risk", label: "风险",
              options: [
                { value: "R2", label: "R2" },
                { value: "R3", label: "R3" },
              ],
            }]}
          />

          {loading ? (
            <div className="async-state state-block">
              <RefreshCw size={14} className="spin" /> 正在加载审批列表…
            </div>
          ) : error ? (
            <div className="async-state async-state--error state-block">
              <AlertOctagon size={14} />
              <div style={{ flex: 1 }}>
                <div>加载审批列表失败：{error}</div>
                <button className="btn btn--sm" style={{ marginTop: 8 }} onClick={() => void load()}>
                  <RefreshCw size={12} /> 重试
                </button>
              </div>
            </div>
          ) : (
            <div className="stack">
              {filtered.length === 0 ? (
                <div className="empty-inline">
                  {totalCount === 0 ? "当前租户暂无审批记录" : "没有符合条件的审批"}
                </div>
              ) : (
                filtered.map((r) => (
                  <article className={`approval approval--${r.status}`} key={r.id}>
                    <div className="approval__head">
                      <div className="approval__title-wrap">
                        <span className="approval__title">{r.title}</span>
                        <StatusBadge status={r.status} label={approvalStatusLabel(r.status)} />
                        <RiskBadge risk={r.risk as "R0" | "R1" | "R2" | "R3"} />
                      </div>
                      <span className="mono muted" style={{ fontSize: 11 }}>{r.id}</span>
                    </div>

                    <div className="approval__facts">
                      <div><span className="approval__label">请求人</span><span>{r.requestedBy}</span></div>
                      <div><span className="approval__label">请求时间</span><span>{fmtTime(r.requestedAt)}</span></div>
                      <div><span className="approval__label">操作对象</span><span>{r.objectType} · {r.objectRef}</span></div>
                      <div><span className="approval__label">工具</span><span className="mono" style={{ fontSize: 11.5 }}>{r.tool}</span></div>
                    </div>

                    <div className="approval__params">
                      {argEntries(r.args).length === 0 ? (
                        <div className="approval__param">
                          <span className="approval__label">参数</span>
                          <span className="approval__value muted">—</span>
                        </div>
                      ) : (
                        argEntries(r.args).map(([k, v]) => (
                          <div key={k} className="approval__param">
                            <span className="approval__label">{k}</span>
                            <span className="approval__value">{v}</span>
                          </div>
                        ))
                      )}
                    </div>

                    <div className="approval__reason">
                      <AlertOctagon size={13} />
                      <span>{r.reason}</span>
                    </div>

                    <div className="approval__foot">
                      <span className="mono muted" style={{ fontSize: 10.5 }}>
                        参数摘要 {r.argsDigest.slice(0, 22)}… · {r.policyRevision}
                        {r.status === "pending" ? ` · 有效期剩余 ${remainingText(r.expiresAt)}` : ""}
                        {r.decidedBy ? ` · 决策人 ${r.decidedBy}` : ""}
                      </span>
                      <div className="approval__actions">
                        <button className="btn btn--sm" onClick={() => void openDetail(r)}>
                          详情与历史
                        </button>
                        {r.status === "pending" ? (
                          <>
                            <button className="btn btn--sm" onClick={() => openConfirm(r, "rejected")}>
                              <X size={12} /> 驳回
                            </button>
                            <button className="btn btn--sm btn--primary" onClick={() => openConfirm(r, "approved")}>
                              <Check size={12} /> 批准
                            </button>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </article>
                ))
              )}
            </div>
          )}
        </div>
      </section>

      <Drawer
        open={Boolean(detail)}
        title={detail?.title ?? ""}
        subtitle={detail ? `${detail.id} · ${detail.objectRef}` : ""}
        onClose={() => setDetail(null)}
      >
        {detail ? (
          <div className="stack">
            <div className="row" style={{ gap: 8 }}>
              <StatusBadge status={detail.status} label={approvalStatusLabel(detail.status)} />
              <RiskBadge risk={detail.risk as "R0" | "R1" | "R2" | "R3"} />
            </div>
            <dl className="kv">
              <dt>工具</dt><dd className="mono">{detail.tool}</dd>
              <dt>对象</dt><dd className="mono">{detail.objectType} · {detail.objectRef}</dd>
              <dt>参数摘要</dt><dd className="mono" style={{ wordBreak: "break-all" }}>{detail.argsDigest}</dd>
              <dt>请求人</dt><dd>{detail.requestedBy}</dd>
              <dt>请求时间</dt><dd className="mono">{fmtTime(detail.requestedAt)}</dd>
              <dt>有效期至</dt><dd className="mono">{fmtTime(detail.expiresAt)}</dd>
              {detail.decidedBy ? <><dt>决策人</dt><dd>{detail.decidedBy}</dd></> : null}
              {detail.decidedAt ? <><dt>决策时间</dt><dd className="mono">{fmtTime(detail.decidedAt)}</dd></> : null}
              <dt>策略版本</dt><dd className="mono">{detail.policyRevision}</dd>
              <dt>关联任务</dt><dd className="mono">{detail.runId ?? "—"}</dd>
              <dt>步骤</dt><dd className="mono">{detail.stepId ?? "—"}</dd>
            </dl>

            <div>
              <div className="cp-block__title">参数</div>
              <div className="confirm-params">
                {argEntries(detail.args).map(([k, v]) => (
                  <div className="confirm-params__row" key={k}>
                    <span className="muted">{k}</span>
                    <span>{v}</span>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <div className="cp-block__title"><History size={12} /> 审批历史</div>
              {detailLoading ? (
                <div className="async-state"><RefreshCw size={14} className="spin" /> 正在加载审批历史…</div>
              ) : detailError ? (
                <div className="async-state async-state--error"><AlertOctagon size={14} /> 加载审批历史失败：{detailError}</div>
              ) : history.length === 0 ? (
                <div className="empty-inline">暂无审批历史记录</div>
              ) : (
                <ActivityTimeline
                  items={history.map((h) => ({
                    ts: fmtTime(h.ts),
                    actor: h.actor,
                    text: h.detail ? `${h.event} · ${h.detail}` : h.event,
                    kind: h.actor.startsWith("agent") ? "agent" : h.actor === "system" ? "system" : "human",
                  }))}
                />
              )}
            </div>

            <div className="callout callout--warning">
              <Lock size={13} />
              <div>
                审批绑定上述参数摘要。若业务参数在审批后发生变化，
                该审批自动失效并需要重新走审批流程。
              </div>
            </div>
          </div>
        ) : null}
      </Drawer>

      <Modal
        open={Boolean(confirm)}
        title={confirm?.decision === "approved" ? "确认批准该操作" : "确认驳回该操作"}
        tone={confirm?.decision === "approved" ? "warning" : "danger"}
        onClose={() => {
          if (!submitting) setConfirm(null);
        }}
        footer={
          <>
            <button className="btn" onClick={() => setConfirm(null)} disabled={submitting}>取消</button>
            <button
              className={`btn ${confirm?.decision === "approved" ? "btn--primary" : "btn--danger"}`}
              onClick={() => void doDecide()}
              disabled={submitting}
            >
              {submitting
                ? "正在提交…"
                : confirm?.decision === "approved"
                  ? "确认批准"
                  : "确认驳回"}
            </button>
          </>
        }
      >
        {confirm ? (
          <div className="stack" style={{ gap: 12 }}>
            <div className="row" style={{ gap: 8 }}>
              <RiskBadge risk={confirm.rec.risk as "R0" | "R1" | "R2" | "R3"} />
              <span className="badge badge--neutral">{confirm.rec.objectType}</span>
            </div>
            <div>
              <div className="cp-block__title">操作对象</div>
              <div>{confirm.rec.objectRef}</div>
            </div>
            <div>
              <div className="cp-block__title">参数摘要</div>
              <div className="confirm-params">
                {argEntries(confirm.rec.args).map(([k, v]) => (
                  <div className="confirm-params__row" key={k}>
                    <span className="muted">{k}</span>
                    <span>{v}</span>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <div className="cp-block__title">处理备注（可选）</div>
              <textarea
                className="cp-input"
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="填写决策理由，将随审批记录一起保存…"
                aria-label="处理备注"
              />
            </div>
            <div className="callout callout--warning">
              <ShieldCheck size={13} />
              <div>
                此决策将<b>持久化到后端</b>并写入审计日志，批准后该审批可能被执行；
                驳回后该操作不会执行。
              </div>
            </div>
            {submitError ? (
              <div className="callout callout--danger">
                <AlertOctagon size={13} /> <div>提交失败：{submitError}</div>
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </>
  );
}

// ==================================================================== AUDIT ==

export function AuditPage() {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [chain, setChain] = useState<{ ok: boolean; checked: number; brokenAt?: number } | null>(null);
  const [integrity, setIntegrity] = useState<AuditIntegrityResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [kind, setKind] = useState("all");
  const [q, setQ] = useState("");
  const [detail, setDetail] = useState<AuditEvent | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await auditApi.list(200);
      setEvents(res.events ?? []);
      setChain(res.chain ?? null);
      setIntegrity(res.integrity ?? null);
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = events.filter((e) => {
    if (kind !== "all" && e.actorKind !== kind) return false;
    if (q) {
      const hay = `${e.event}${e.actor}${e.object ?? ""}${e.detail ?? ""}${e.actorKind}`.toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    return true;
  });

  const cols: Column<AuditEvent>[] = [
    { key: "ts", header: "时间", render: (r) => <span className="mono">{fmtTime(r.ts)}</span>, sortValue: (r) => r.ts },
    { key: "actor", header: "操作者", sortValue: (r) => r.actor },
    {
      key: "actorKind", header: "来源",
      render: (r) => <span className="badge badge--neutral">{AUDIT_KIND_LABEL[r.actorKind] ?? r.actorKind}</span>,
      sortValue: (r) => r.actorKind,
    },
    { key: "event", header: "事件", render: (r) => <span className="badge badge--neutral">{r.event}</span> },
    { key: "object", header: "对象", render: (r) => <span className="mono" style={{ fontSize: 11 }}>{r.object ?? "—"}</span> },
    { key: "detail", header: "说明", render: (r) => <span className="muted">{r.detail ?? "—"}</span> },
    { key: "hash", header: "哈希", render: (r) => <span className="mono muted" style={{ fontSize: 10.5 }}>{r.hash.slice(0, 14)}…</span> },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">审计日志</h1>
          <p className="page-sub">
            追加式记录：Agent 与人工的每一次决策、工具调用与审批，逐条哈希链接。
          </p>
        </div>
        <div className="page-actions">
          <button className="btn btn--sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={12} className={loading ? "spin" : undefined} /> 刷新
          </button>
          <span className="row muted" style={{ fontSize: 11.5, gap: 5 }}>
            <Fingerprint size={13} /> 哈希链
            {chain ? (
              chain.ok ? (
                <span className="badge badge--success">完整 · 已校验 {chain.checked} 条</span>
              ) : (
                <span className="badge badge--danger">校验失败{chain.brokenAt ? ` · 第 ${chain.brokenAt} 条` : ""}</span>
              )
            ) : null}
          </span>
        </div>
      </div>

      {/* OSS 0.3.3 — audit integrity: independent 5-state flags (never one boolean) */}
      {integrity ? (
        <section className="card" style={{ marginTop: 12 }} data-testid="audit-integrity">
          <div className="card__body">
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <b style={{ fontSize: 12.5 }}>审计完整性</b>
              {integrity.flags.CHAIN_VALID ? <span className="badge badge--success">CHAIN_VALID · 当前链可验证</span> : <span className="badge badge--danger">CHAIN_VALID=false</span>}
              {integrity.flags.HISTORY_COMPLETE ? <span className="badge badge--success">HISTORY_COMPLETE · 历史完整</span> : <span className="badge badge--neutral">HISTORY_COMPLETE=false</span>}
              {integrity.flags.HISTORY_UNKNOWN ? <span className="badge badge--warning">HISTORY_UNKNOWN · 历史完整性未知</span> : null}
              {integrity.flags.INTEGRITY_BROKEN ? <span className="badge badge--danger">INTEGRITY_BROKEN · 发现完整性异常</span> : <span className="badge badge--neutral">INTEGRITY_BROKEN=false</span>}
              {integrity.flags.RECOVERY_RECORDED ? <span className="badge badge--info">RECOVERY_RECORDED · 存在恢复事件</span> : <span className="badge badge--neutral">RECOVERY_RECORDED=false</span>}
            </div>
            <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>{integrity.historyNote}</div>
            {integrity.recoveryEvents?.length ? (
              <div style={{ marginTop: 8 }}>
                <div className="muted" style={{ fontSize: 11.5, marginBottom: 4 }}>恢复/维护事件（独立系统事件账本，不进入业务审计链）</div>
                <table className="table table--compact">
                  <thead><tr><th>时间</th><th>类型</th><th>操作</th><th>范围</th><th>证据</th><th>操作者</th></tr></thead>
                  <tbody>
                    {integrity.recoveryEvents.map((ev) => (
                      <tr key={ev.id}>
                        <td className="mono" style={{ fontSize: 11 }}>{fmtTime(ev.occurredAt)}</td>
                        <td><span className="badge badge--neutral">{ev.eventType}</span></td>
                        <td className="mono" style={{ fontSize: 11 }}>{ev.recoveryOperation ?? "—"}</td>
                        <td className="muted" style={{ fontSize: 11 }}>{ev.affectedScope ?? "—"}</td>
                        <td className="muted" style={{ fontSize: 11 }}>{ev.evidenceReference ?? "—"}</td>
                        <td className="mono" style={{ fontSize: 11 }}>{ev.actor}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      <section className="card">
        <div className="card__body">
          <FilterBar
            query={q}
            onQuery={setQ}
            placeholder="搜索事件、对象或说明…"
            values={{ kind }}
            onFilterChange={(_, v) => setKind(v)}
            filters={[{
              id: "kind", label: "来源",
              options: [
                { value: "agent", label: "Agent" },
                { value: "human", label: "人工" },
                { value: "system", label: "系统" },
              ],
            }]}
          />
          {loading ? (
            <div className="async-state state-block">
              <RefreshCw size={14} className="spin" /> 正在加载审计日志…
            </div>
          ) : error ? (
            <div className="async-state async-state--error state-block">
              <AlertOctagon size={14} />
              <div style={{ flex: 1 }}>
                <div>加载审计日志失败：{error}</div>
                <button className="btn btn--sm" style={{ marginTop: 8 }} onClick={() => void load()}>
                  <RefreshCw size={12} /> 重试
                </button>
              </div>
            </div>
          ) : (
            <DataTable
              columns={cols}
              rows={filtered}
              getKey={(r) => r.id}
              onRowClick={setDetail}
              pageSize={10}
              emptyText={events.length === 0 ? "当前租户暂无审计事件" : "没有符合条件的审计事件"}
            />
          )}
        </div>
      </section>

      <div className="callout callout--info" style={{ marginTop: 14 }}>
        <Fingerprint size={13} />
        <div>
          审计日志为只读追加式账本：由服务端写入并逐条哈希链接，前端无法修改或删除。
          {chain
            ? chain.ok
              ? ` 当前哈希链校验通过（已校验 ${chain.checked} 条）。`
              : ` 当前哈希链校验失败（${chain.brokenAt ? `第 ${chain.brokenAt} 条` : "存在断链"}），请联系管理员。`
            : ""}
        </div>
      </div>

      <Drawer open={Boolean(detail)} title="审计事件详情" subtitle={detail?.id} onClose={() => setDetail(null)}>
        {detail ? (
          <div className="stack">
            <div className="row" style={{ gap: 8 }}>
              <span className="badge badge--neutral">{detail.event}</span>
              <span className="badge badge--neutral">{AUDIT_KIND_LABEL[detail.actorKind] ?? detail.actorKind}</span>
            </div>
            <dl className="kv">
              <dt>时间</dt><dd className="mono">{fmtTime(detail.ts)}</dd>
              <dt>操作者</dt><dd>{detail.actor}（{AUDIT_KIND_LABEL[detail.actorKind] ?? detail.actorKind}）</dd>
              <dt>对象</dt><dd className="mono" style={{ wordBreak: "break-all" }}>{detail.object ?? "—"}</dd>
              <dt>决策编号</dt><dd className="mono" style={{ wordBreak: "break-all" }}>{detail.decisionId ?? "—"}</dd>
              <dt>记录哈希</dt><dd className="mono" style={{ wordBreak: "break-all" }}>{detail.hash}</dd>
              {detail.prevHash ? (
                <><dt>前序哈希</dt><dd className="mono" style={{ wordBreak: "break-all" }}>{detail.prevHash}</dd></>
              ) : null}
            </dl>
            <div>
              <div className="cp-block__title">说明</div>
              <div style={{ fontSize: 12.5 }}>{detail.detail ?? "—"}</div>
            </div>
          </div>
        ) : null}
      </Drawer>
    </>
  );
}

// ==================================================================== USERS ==

export function UsersPage() {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [roles, setRoles] = useState<Array<{ role: string; permissions: string[] }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [tab, setTab] = useState("users");
  const [detail, setDetail] = useState<UserRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await usersApi.list();
      setUsers(res.users ?? []);
      setRoles(res.roles ?? []);
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const permMatrix: Column<{ id: string; role: string; permissions: string }>[] = [
    { key: "role", header: "角色", render: (r) => <span>{roleLabel(r.role)}</span> },
    {
      key: "permissions", header: "权限",
      render: (r) => (
        <span className="row" style={{ flexWrap: "wrap", gap: 4 }}>
          {r.permissions.split(",").filter(Boolean).map((p) => (
            <span key={p} className="badge badge--neutral" title={p}>{permLabel(p)}</span>
          ))}
        </span>
      ),
    },
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">用户与角色</h1>
          <p className="page-sub">账号、角色与权限范围，由服务端会话与 RBAC 表确定。</p>
        </div>
        <div className="page-actions">
          <button className="btn btn--sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={12} className={loading ? "spin" : undefined} /> 刷新
          </button>
          <button className="btn btn--primary" disabled title="用户邀请尚未接入后端">
            <UserCog size={13} /> 邀请用户
          </button>
        </div>
      </div>

      <Tabs
        tabs={[
          { id: "users", label: "用户", count: users.length },
          { id: "roles", label: "角色", count: roles.length },
          { id: "perms", label: "权限矩阵" },
        ]}
        value={tab}
        onChange={setTab}
      />

      {loading ? (
        <section className="card" style={{ marginTop: 14 }}>
          <div className="card__body">
            <div className="async-state state-block"><RefreshCw size={14} className="spin" /> 正在加载用户与角色…</div>
          </div>
        </section>
      ) : error ? (
        <section className="card" style={{ marginTop: 14 }}>
          <div className="card__body">
            <div className="async-state async-state--error state-block">
              <AlertOctagon size={14} />
              <div style={{ flex: 1 }}>
                <div>加载用户与角色失败：{error}</div>
                <button className="btn btn--sm" style={{ marginTop: 8 }} onClick={() => void load()}>
                  <RefreshCw size={12} /> 重试
                </button>
              </div>
            </div>
          </div>
        </section>
      ) : (
        <>
          {tab === "users" ? (
            <section className="card" style={{ marginTop: 14 }}>
              <div className="card__body">
                <DataTable
                  columns={[
                    { key: "name", header: "姓名", sortValue: (r) => r.name },
                    { key: "email", header: "邮箱", render: (r) => <span className="mono" style={{ fontSize: 11.5 }}>{r.email}</span> },
                    { key: "department", header: "部门", render: (r) => r.department ?? "—" },
                    { key: "role", header: "角色", render: (r) => <span className="badge badge--info">{roleLabel(r.role)}</span> },
                    {
                      key: "active", header: "状态",
                      render: (r) => (
                        <span className={`badge ${r.active ? "badge--success" : "badge--neutral"}`}>
                          {r.active ? "启用" : "停用"}
                        </span>
                      ),
                    },
                    { key: "lastLoginAt", header: "最近登录", render: (r) => <span className="mono" style={{ fontSize: 11 }}>{fmtTime(r.lastLoginAt)}</span> },
                  ]}
                  rows={users}
                  getKey={(r) => r.id}
                  onRowClick={setDetail}
                  emptyText="当前租户暂无用户"
                />
              </div>
            </section>
          ) : null}

          {tab === "roles" ? (
            <div className="grid grid--2" style={{ marginTop: 14 }}>
              {roles.length === 0 ? (
                <div className="card" style={{ gridColumn: "1 / -1" }}>
                  <div className="card__body"><div className="empty-inline">暂无角色定义</div></div>
                </div>
              ) : (
                roles.map((r) => (
                  <section className="card" key={r.role}>
                    <div className="card__body">
                      <div className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                        <span className="run-card__title">{roleLabel(r.role)}</span>
                        <span className="badge badge--neutral">{r.permissions.length} 项权限</span>
                      </div>
                      <dl className="kv">
                        <dt>用户数</dt><dd>{users.filter((u) => u.role === r.role).length}</dd>
                        <dt>标识</dt><dd className="mono">{r.role}</dd>
                      </dl>
                      <div className="row" style={{ flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                        {r.permissions.map((p) => (
                          <span key={p} className="badge badge--neutral" title={p}>{permLabel(p)}</span>
                        ))}
                      </div>
                    </div>
                  </section>
                ))
              )}
            </div>
          ) : null}

          {tab === "perms" ? (
            <section className="card" style={{ marginTop: 14, overflow: "hidden" }}>
              <DataTable
                columns={permMatrix}
                rows={roles.map((r) => ({ id: r.role, role: r.role, permissions: r.permissions.join(",") }))}
                getKey={(r) => r.id}
                emptyText="暂无权限定义"
              />
            </section>
          ) : null}
        </>
      )}

      <div className="callout callout--danger" style={{ marginTop: 14 }}>
        <AlertOctagon size={13} />
        <div>
          <b>永久禁止 Agent 自主执行：</b>付款/转账、银行账户修改、权限提升、系统管理员变更、
          任意 SQL/Shell/Python 执行、删除审计记录。这些能力不会随角色授予而开放。
        </div>
      </div>

      <Drawer open={Boolean(detail)} title={detail?.name ?? ""} subtitle={detail?.email} onClose={() => setDetail(null)}>
        {detail ? (
          <div className="stack">
            <dl className="kv">
              <dt>部门</dt><dd>{detail.department ?? "—"}</dd>
              <dt>状态</dt>
              <dd>
                <span className={`badge ${detail.active ? "badge--success" : "badge--neutral"}`}>
                  {detail.active ? "启用" : "停用"}
                </span>
              </dd>
              <dt>角色</dt><dd>{roleLabel(detail.role)}</dd>
              <dt>最近登录</dt><dd className="mono">{fmtTime(detail.lastLoginAt)}</dd>
              <dt>创建时间</dt><dd className="mono">{fmtTime(detail.createdAt)}</dd>
              <dt>用户编号</dt><dd className="mono" style={{ wordBreak: "break-all" }}>{detail.id}</dd>
            </dl>
            <div>
              <div className="cp-block__title">该角色权限</div>
              <div className="row" style={{ flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                {(roles.find((r) => r.role === detail.role)?.permissions ?? []).map((p) => (
                  <span key={p} className="badge badge--neutral" title={p}>{permLabel(p)}</span>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </Drawer>
    </>
  );
}

// ================================================================= REPORTS ==


// ================================================================ SETTINGS ==

interface SettingsData {
  user: SessionUser;
  tenant: TenantInfo;
  tenants: Array<TenantInfo & { current: boolean }>;
}

export function SettingsPage({
  preference,
  resolved,
  onThemeChange,
}: {
  preference: ThemePreference;
  resolved: "light" | "dark";
  onThemeChange: (p: ThemePreference) => void;
  tenantName?: string;
  tenantSite?: string;
  role?: string;
}) {
  const [data, setData] = useState<SettingsData | null>(null);
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadMe = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const me = await authApi.me();
      setData(me);
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadMeta = useCallback(async () => {
    try {
      setMeta(await authApi.meta());
    } catch {
      setMeta(null);
    }
  }, []);

  useEffect(() => {
    void loadMe();
    void loadMeta();
  }, [loadMe, loadMeta]);

  const refresh = () => {
    void loadMe();
    void loadMeta();
  };

  const impl = (key: string) => Boolean(meta?.implemented?.[key]);

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">企业设置</h1>
          <p className="page-sub">外观、租户上下文与系统状态</p>
        </div>
        <div className="page-actions">
          <button className="btn btn--sm" onClick={refresh} disabled={loading}>
            <RefreshCw size={12} className={loading ? "spin" : undefined} /> 刷新
          </button>
        </div>
      </div>

      <div className="grid grid--2">
        <section className="card">
          <div className="card__head"><h2 className="card__title">外观</h2></div>
          <div className="card__body">
            <div className="setting-row">
              <div className="setting-row__body">
                <div className="setting-row__title">主题</div>
                <div className="setting-row__desc">当前显示：{resolved === "dark" ? "深色" : "浅色"}</div>
              </div>
              <div className="setting-row__control">
                <ThemeSegmented value={preference} onChange={onThemeChange} />
              </div>
            </div>
            <div className="setting-row">
              <div className="setting-row__body">
                <div className="setting-row__title">减少动画</div>
                <div className="setting-row__desc">自动遵循系统 prefers-reduced-motion</div>
              </div>
              <div className="setting-row__control"><span className="badge badge--neutral">跟随系统</span></div>
            </div>
          </div>
        </section>

        <section className="card">
          <div className="card__head"><h2 className="card__title">租户上下文</h2></div>
          <div className="card__body">
            {loading ? (
              <div className="async-state"><RefreshCw size={14} className="spin" /> 正在加载会话信息…</div>
            ) : error ? (
              <div className="async-state async-state--error">
                <AlertOctagon size={14} />
                <div style={{ flex: 1 }}>
                  <div>加载会话信息失败：{error}</div>
                  <button className="btn btn--sm" style={{ marginTop: 8 }} onClick={refresh}>
                    <RefreshCw size={12} /> 重试
                  </button>
                </div>
              </div>
            ) : data ? (
              <>
                <div className="setting-row">
                  <div className="setting-row__body">
                    <div className="setting-row__title">当前租户</div>
                    <div className="setting-row__desc">{data.tenant.name}</div>
                  </div>
                  <div className="setting-row__control"><span className="badge badge--info">{data.tenant.slug}</span></div>
                </div>
                <div className="setting-row">
                  <div className="setting-row__body">
                    <div className="setting-row__title">我的身份</div>
                    <div className="setting-row__desc">
                      {data.user.name} · {data.user.email}
                    </div>
                  </div>
                  <div className="setting-row__control"><span className="badge badge--success">{roleLabel(data.user.role)}</span></div>
                </div>
                <div className="setting-row">
                  <div className="setting-row__body">
                    <div className="setting-row__title">租户套餐</div>
                    <div className="setting-row__desc">
                      {data.tenant.plan ?? "—"} · 币种 {data.tenant.currency ?? "—"}
                    </div>
                  </div>
                  <div className="setting-row__control"><span className="badge badge--neutral">Site / 租户</span></div>
                </div>
                <div className="setting-row">
                  <div className="setting-row__body">
                    <div className="setting-row__title">可用租户</div>
                    <div className="setting-row__desc">
                      {data.tenants.map((t) => `${t.name}${t.current ? "（当前）" : ""}`).join("、")}
                    </div>
                  </div>
                  <div className="setting-row__control"><span className="badge badge--neutral">{data.tenants.length} 个</span></div>
                </div>
              </>
            ) : null}
          </div>
        </section>

        <section className="card">
          <div className="card__head"><h2 className="card__title">系统接入状态</h2></div>
          <div className="card__body">
            {loading ? (
              <div className="async-state"><RefreshCw size={14} className="spin" /> 正在加载系统状态…</div>
            ) : error ? (
              <div className="async-state async-state--error"><AlertOctagon size={14} /> 加载系统状态失败：{error}</div>
            ) : meta ? (
              <>
                <dl className="kv">
                  <dt>业务后端</dt>
                  <dd><span className="badge badge--success">已连接</span></dd>
                  <dt>审批服务</dt>
                  <dd>
                    <span className={`badge ${impl("approvals") ? "badge--success" : "badge--neutral"}`}>
                      {impl("approvals") ? "已接入" : "未接入"}
                    </span>
                  </dd>
                  <dt>审计账本</dt>
                  <dd>
                    <span className={`badge ${impl("audit") ? "badge--success" : "badge--neutral"}`}>
                      {impl("audit") ? "已接入" : "未接入"}
                    </span>
                  </dd>
                  <dt>Agent Runtime</dt>
                  <dd>
                    <span className={`badge ${impl("agentRuntime") ? "badge--success" : "badge--neutral"}`}>
                      {impl("agentRuntime") ? "已接入" : "未接入"}
                    </span>
                  </dd>
                  <dt>Copilot</dt>
                  <dd>
                    <span className={`badge ${impl("copilotRuleBased") ? "badge--success" : "badge--neutral"}`}>
                      {impl("copilotRuleBased") ? "规则引擎（已接入）" : "未接入"}
                    </span>
                    {" "}
                    <span className={`badge ${impl("copilotLlm") ? "badge--success" : "badge--neutral"}`}>
                      大模型 {impl("copilotLlm") ? "已接入" : "未接入"}
                    </span>
                  </dd>
                  <dt>模型服务</dt>
                  <dd>
                    <span className="mono" style={{ fontSize: 11.5 }}>{meta.llmProvider}</span>
                  </dd>
                  <dt>需要登录</dt>
                  <dd>
                    <span className={`badge ${meta.authRequired ? "badge--success" : "badge--neutral"}`}>
                      {meta.authRequired ? "是" : "否"}
                    </span>
                  </dd>
                </dl>
                {Object.entries(meta.notImplemented ?? {}).length > 0 ? (
                  <div style={{ marginTop: 12 }}>
                    <div className="cp-block__title">尚未实现（待接入）</div>
                    <div className="row" style={{ flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                      {Object.entries(meta.notImplemented).map(([k, v]) => (
                        <span key={k} className="badge badge--neutral" title={v}>{v}</span>
                      ))}
                    </div>
                  </div>
                ) : null}
                <div className="callout callout--info" style={{ marginTop: 12 }}>
                  <ShieldCheck size={13} />
                  <div>以上状态来自服务端 /api/meta 的实时返回；未接入项不会在界面中伪装为可用。</div>
                </div>
              </>
            ) : null}
          </div>
        </section>

        <section className="card">
          <div className="card__head"><h2 className="card__title">关于</h2></div>
          <div className="card__body">
            <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.6, color: "var(--text-secondary)" }}>
              ERP Agent SaaS 是面向中小企业的企业级 SaaS ERP。传统 ERP 负责业务数据、
              流程、权限与事务一致性；AI 助手负责自然语言交互、业务分析、任务规划与
              受控工具调用。高风险操作必须经过明确授权与人工审批。
            </p>
            <p className="muted" style={{ fontSize: 11.5, marginTop: 10 }}>
              版本 {meta?.version ?? "—"} · 服务端 {meta?.name ?? "ERP Agent SaaS"}
            </p>
          </div>
        </section>
      </div>
    </>
  );
}

// ============================================================ NOTIFICATIONS ==


export const _m = { money };
