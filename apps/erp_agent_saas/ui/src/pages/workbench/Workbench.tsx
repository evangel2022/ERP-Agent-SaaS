import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { ReactNode } from "react";
import {
  ArrowRight, Boxes, Brain, CheckCircle2, ChevronRight, Clock, Loader2, RefreshCw,
  ShieldAlert, ShieldCheck, Sparkles, TrendingDown, TrendingUp, Wallet,
} from "lucide-react";
import { agentApi, overviewApi } from "../../lib/api";
import type { OverviewResponse } from "../../lib/api";
import { ApiError } from "../../lib/http";
import { ActivityTimeline, BarPairChart, KpiCard, StatusBadge } from "../../components/ui/Widgets";

// ------------------------------------------------------------ shared helpers --

const money = (n: number) => {
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (abs >= 10000) return `${sign}¥${(abs / 10000).toFixed(1)} 万`;
  return `${sign}¥${abs.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
};

const errText = (e: unknown) =>
  e instanceof ApiError ? e.message : e instanceof Error ? e.message : "无法连接本地 API 服务";

const ROUTES: string[] = [
  "overview", "my-work", "tasks", "ai-center", "copilot", "agent", "automations", "insights",
  "finance", "sales", "purchasing", "inventory", "parties", "products", "production", "hr",
  "approvals", "reports", "audit", "users", "settings", "notifications",
];

/** `href` from the API is a hash route like "#/finance"; normalise it to a page id. */
const pageFromHref = (href: string) => href.replace(/^#\/?/, "").split("?")[0];

const routeFor = (raw: string) => {
  const p = pageFromHref(raw);
  return ROUTES.includes(p) ? p : "overview";
};

/** Open-ended API list used by this page, with loading / error / refresh state. */
function useOverview() {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(async (manual?: boolean) => {
    const my = ++seq.current;
    if (manual) setRefreshing(true);
    try {
      const res = await overviewApi.get();
      if (my !== seq.current || !alive.current) return;
      flushSync(() => {
        setData(res);
        setError(null);
        setLoading(false);
        setRefreshing(false);
      });
    } catch (e) {
      if (my !== seq.current || !alive.current) return;
      flushSync(() => {
        setError(errText(e));
        setLoading(false);
        setRefreshing(false);
      });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** Silent refresh: never clears the current content while a background refresh runs. */
  const reload = useCallback(() => {
    void load(true);
  }, [load]);

  /** After the user cancels one of the listed agent runs, reflect the real new state. */
  const applyMyTask = useCallback((id: string, status: string) => {
    setData((d) =>
      d
        ? {
            ...d,
            kpis: {
              ...d.kpis,
              pendingApprovals: Math.max(
                0,
                d.kpis.pendingApprovals + (status === "waiting_approval" ? 1 : status === "cancelled" ? -1 : 0),
              ),
            },
            myTasks: d.myTasks.map((t) => (t.id === id ? { ...t, status } : t)),
          }
        : d,
    );
  }, []);

  return { data, loading, refreshing, error, reload, applyMyTask };
}

function State({
  tone,
  icon,
  children,
}: {
  tone: "loading" | "error" | "empty";
  icon?: ReactNode;
  children: ReactNode;
}) {
  if (tone === "error") {
    return (
      <div className="async-state async-state--error state-block" role="alert">
        {icon ?? <ShieldAlert size={15} />}
        <span>{children}</span>
      </div>
    );
  }
  return (
    <div
      className={`async-state${tone === "empty" ? " async-state--empty state-block" : " state-block"}`}
      aria-busy={tone === "loading" || undefined}
    >
      {icon ?? (tone === "loading" ? <Loader2 size={15} className="spin" /> : <Clock size={15} />)}
      <span>{children}</span>
    </div>
  );
}

function LoadFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="card">
      <State tone="error">{message}，暂时无法显示数据。</State>
      <div style={{ display: "flex", justifyContent: "center", paddingBottom: 18 }}>
        <button className="btn btn--sm" onClick={onRetry}>
          <RefreshCw size={12} /> 重试
        </button>
      </div>
    </div>
  );
}

// -------------------------------------------------------------- OverviewPage --

type RiskTone = "danger" | "warning" | "info";

const riskTone = (tone: string): RiskTone =>
  tone === "danger" || tone === "warning" || tone === "info" ? tone : "warning";

function riskIcon(tone: RiskTone, id: string) {
  if (tone === "info" || id.startsWith("inv-")) return <Wallet size={14} />;
  if (id === "low-stock") return <Boxes size={14} />;
  if (id === "approvals") return <ShieldCheck size={14} />;
  return <TrendingDown size={14} />;
}

const EVENT_LABEL: Record<string, string> = {
  USER_LOGIN: "用户登录", USER_LOGOUT: "用户退出",
  SEED_COMPLETED: "初始化数据集", CUSTOMER_CREATED: "创建客户", CUSTOMER_UPDATED: "更新客户",
  SUPPLIER_CREATED: "创建供应商", PRODUCT_CREATED: "创建产品", PRODUCT_UPDATED: "更新产品",
  WAREHOUSE_CREATED: "创建仓库", STOCK_ADJUSTED: "调整库存",
  SALES_ORDER_CREATED: "创建销售订单", SALES_ORDER_CONFIRMED: "确认销售订单",
  SALES_ORDER_SHIPPED: "销售订单出库", SALES_ORDER_CANCELLED: "取消销售订单",
  PURCHASE_ORDER_CREATED: "创建采购订单", PURCHASE_ORDER_RECEIVED: "采购订单收货",
  INVOICE_CREATED: "创建发票", INVOICE_PAID: "登记收款", EXPENSE_CREATED: "登记费用",
  APPROVAL_REQUESTED: "请求人工审批", APPROVAL_GRANTED: "批准操作", APPROVAL_DENIED: "驳回操作",
  APPROVAL_REJECTED: "驳回操作", APPROVAL_CONSUMED: "执行已批准操作",
  AGENT_RUN_CREATED: "创建 Agent 任务", AGENT_RUN_STARTED: "Agent 任务开始",
  AGENT_RUN_COMPLETED: "Agent 任务完成", AGENT_RUN_FAILED: "Agent 任务失败",
  AGENT_RUN_CANCELLED: "Agent 任务取消", AGENT_RUN_RETRIED: "Agent 任务重试",
  AGENT_RUN_RESUMED: "Agent 任务恢复", TOOL_DENIED: "工具调用被拒绝",
};

function eventText(event: string): string {
  if (EVENT_LABEL[event]) return EVENT_LABEL[event];
  if (/^[A-Z][A-Z0-9_]+$/.test(event)) return "业务操作";
  return event;
}

function eventKind(kind: string): "human" | "agent" | "system" {
  return kind === "human" ? "human" : kind === "agent" ? "agent" : "system";
}

export function OverviewPage({
  onNavigate,
  onAsk,
}: {
  onNavigate: (p: string) => void;
  onAsk: (q: string) => void;
}) {
  const { data, loading, refreshing, error, reload } = useOverview();

  const trend = data?.series ?? [];
  const hasTrend = trend.some((s) => s.revenue > 0 || s.target > 0);
  const tasks = data?.myTasks ?? [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">企业经营总览</h1>
          <p className="page-sub">
            本期经营表现、待关注事项与 AI 洞察汇总
            {data ? (
              <span className="muted" style={{ marginLeft: 8, fontSize: 11.5 }}>
                数据生成时间 {new Date(data.generatedAt).toLocaleString("zh-CN")}
              </span>
            ) : null}
          </p>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={() => void reload()} disabled={loading || refreshing} title="重新读取经营数据">
            <RefreshCw size={13} className={refreshing ? "spin" : undefined} /> 刷新
          </button>
          <button className="btn" onClick={() => onAsk("总结本月企业经营情况。")}>
            <Sparkles size={13} /> 让 Copilot 总结本期
          </button>
          <button className="btn btn--primary" onClick={() => onNavigate("ai-center")}>
            <Brain size={13} /> 打开 AI 智能中心
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div className="card">
          <State tone="loading">正在加载经营总览…</State>
        </div>
      ) : error && !data ? (
        <LoadFailed message={error} onRetry={() => void reload()} />
      ) : data ? (
        <>
          {error ? (
            <div className="callout callout--danger" style={{ marginBottom: 12 }}>
              <ShieldAlert size={14} />
              <div>刷新失败：{error}。当前显示的是上一次成功加载的数据。</div>
            </div>
          ) : null}

          <div className="kpi-grid">
            <KpiCard
              label="营业收入（本月）"
              value={money(data.kpis.revenue.value)}
              icon={<Wallet size={13} />}
              hint="本月未取消销售订单金额"
            />
            <KpiCard
              label="毛利"
              value={money(data.kpis.grossProfit.value)}
              icon={<TrendingUp size={13} />}
              hint={`毛利率 ${data.kpis.grossProfit.grossMargin ?? 0}%`}
            />
            <KpiCard
              label="现金余额"
              value={money(data.kpis.cash.value)}
              icon={<TrendingDown size={13} />}
              hint="已收发票减去已登记费用"
              tone={data.kpis.cash.value < 0 ? "warning" : "default"}
            />
            <KpiCard
              label="待办审批"
              value={String(data.kpis.pendingApprovals)}
              icon={<ShieldCheck size={13} />}
              hint={data.kpis.pendingApprovals > 0 ? "需要人工处理" : "当前没有待处理审批"}
              tone={data.kpis.pendingApprovals > 0 ? "warning" : "default"}
            />
          </div>

          <div className="grid grid--main">
            <section className="card">
              <div className="card__head">
                <div>
                  <h2 className="card__title">收入趋势 vs 目标</h2>
                  <p className="card__sub">近 6 个月 · 单位：万元</p>
                </div>
              </div>
              <div className="card__body">
                {hasTrend ? (
                  <BarPairChart
                    data={trend.map((t) => ({
                      label: t.label,
                      a: Math.round((t.revenue / 10000) * 100) / 100,
                      b: Math.round((t.target / 10000) * 100) / 100,
                    }))}
                    labels={["实际收入", "目标"]}
                  />
                ) : (
                  <State tone="empty">近 6 个月暂无销售订单记录，暂无可展示的收入趋势。</State>
                )}
              </div>
            </section>

            <section className="card">
              <div className="card__head">
                <div>
                  <h2 className="card__title">需要关注</h2>
                  <p className="card__sub">由实时数据计算 · 按风险和紧急度排序</p>
                </div>
                <span className="badge badge--neutral">{data.riskItems.length} 项</span>
              </div>
              <div className="card__body" style={{ paddingTop: 4 }}>
                {data.riskItems.length === 0 ? (
                  <div className="empty-inline">当前没有需要关注的风险事项</div>
                ) : (
                  data.riskItems.map((a) => {
                    const tone = riskTone(a.tone);
                    return (
                      <button
                        key={a.id}
                        className={`attention attention--${tone}`}
                        onClick={() => onNavigate(routeFor(a.href))}
                        title={`前往 ${routeFor(a.href)}`}
                      >
                        <span className={`attention__icon attention__icon--${tone}`}>
                          {riskIcon(tone, a.id)}
                        </span>
                        <span className="attention__body">
                          <span className="attention__title">{a.title}</span>
                          <span className="attention__detail">{a.detail}</span>
                        </span>
                        <ChevronRight size={14} className="muted" />
                      </button>
                    );
                  })
                )}
              </div>
            </section>
          </div>

          <div className="grid grid--2" style={{ marginTop: 16 }}>
            <section className="card">
              <div className="card__head">
                <div>
                  <h2 className="card__title">我的待办</h2>
                  <p className="card__sub">{tasks.length} 项进行中的 Agent 任务</p>
                </div>
                <button className="btn btn--sm" onClick={() => onNavigate("my-work")}>全部</button>
              </div>
              <div className="card__body" style={{ paddingTop: 4 }}>
                {tasks.length === 0 ? (
                  <div className="empty-inline">当前没有待办任务</div>
                ) : (
                  tasks.slice(0, 4).map((t) => (
                    <div className="todo-row" key={t.id}>
                      <span className={`todo-row__prio todo-row__prio--${t.status === "waiting_approval" ? "high" : "medium"}`} />
                      <span className="todo-row__text">{t.title}</span>
                      <StatusBadge status={t.status} />
                      <button className="btn btn--sm btn--ghost" onClick={() => onNavigate("my-work")}>
                        前往
                      </button>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="card">
              <div className="card__head">
                <div>
                  <h2 className="card__title">最近动态</h2>
                  <p className="card__sub">人工 / Agent / 系统事件 · 来自审计日志</p>
                </div>
                <button className="btn btn--sm btn--ghost" onClick={() => onNavigate("audit")}>
                  审计日志
                </button>
              </div>
              <div className="card__body">
                {data.activity.length === 0 ? (
                  <div className="empty-inline">暂无事件记录</div>
                ) : (
                  <ActivityTimeline
                    items={data.activity.slice(0, 8).map((a) => ({
                      ts: new Date(a.ts).toLocaleString("zh-CN", {
                        month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
                      }),
                      actor: a.actor,
                      text: `${eventText(a.event)}${a.object ? ` · ${a.object.slice(0, 12)}` : ""}`,
                      kind: eventKind(a.actorKind),
                    }))}
                  />
                )}
              </div>
            </section>
          </div>
        </>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- MyWorkPage --

const taskPriority = (status: string) => (status === "waiting_approval" ? "high" : "medium");
const taskSource = (status: string) =>
  status === "waiting_approval" ? "等待审批"
    : status === "waiting_input" ? "等待输入"
      : status === "running" ? "Agent 执行中"
        : "Agent 任务";

export function MyWorkPage({ onNavigate }: { onNavigate: (p: string) => void }) {
  const { data, loading, refreshing, error, reload, applyMyTask } = useOverview();
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const tasks = data?.myTasks ?? [];

  const cancel = async (id: string) => {
    setBusy(id);
    setActionError(null);
    try {
      const res = await agentApi.cancel(id);
      applyMyTask(id, res.run.status);
    } catch (e) {
      setActionError(errText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">我的工作</h1>
          <p className="page-sub">需要我处理的审批、任务与待确认事项</p>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={() => void reload()} disabled={loading || refreshing}>
            <RefreshCw size={13} className={refreshing ? "spin" : undefined} /> 刷新
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div className="card">
          <State tone="loading">正在加载我的工作…</State>
        </div>
      ) : error && !data ? (
        <LoadFailed message={error} onRetry={() => void reload()} />
      ) : data ? (
        <>
          {actionError ? (
            <div className="callout callout--danger" style={{ marginBottom: 12 }}>
              <ShieldAlert size={14} />
              <div>{actionError}</div>
            </div>
          ) : null}

          <div className="kpi-grid">
            <KpiCard
              label="待我审批"
              value={String(data.kpis.pendingApprovals)}
              icon={<ShieldCheck size={13} />}
              hint={data.kpis.pendingApprovals > 0 ? "需要在审批中心处理" : "当前没有待审批"}
              tone={data.kpis.pendingApprovals > 0 ? "warning" : "default"}
            />
            <KpiCard
              label="等待我输入"
              value={String(tasks.filter((t) => t.status === "waiting_input").length)}
              icon={<Sparkles size={13} />}
              hint="Agent 任务等待确认"
            />
            <KpiCard
              label="进行中的任务"
              value={String(tasks.length)}
              icon={<CheckCircle2 size={13} />}
              hint="排队 / 运行 / 等待审批或输入"
            />
            <KpiCard
              label="低库存告警"
              value={String(data.inventory.lowStock)}
              icon={<Boxes size={13} />}
              hint={`库存价值 ${money(data.inventory.value)}`}
              tone={data.inventory.lowStock > 0 ? "warning" : "default"}
            />
          </div>

          <section className="card" style={{ marginTop: 16 }}>
            <div className="card__head">
              <div>
                <h2 className="card__title">任务清单</h2>
                <p className="card__sub">来自当前租户进行中的 Agent 任务与待处理审批</p>
              </div>
              <span className="badge badge--neutral">{tasks.length}</span>
            </div>
            <div className="card__body" style={{ paddingTop: 4 }}>
              {tasks.length === 0 ? (
                <div className="empty-inline">当前没有分配给我的任务</div>
              ) : (
                tasks.map((t) => (
                  <div className="todo-row" key={t.id}>
                    <span className={`todo-row__prio todo-row__prio--${taskPriority(t.status)}`} />
                    <span className="todo-row__text">{t.title}</span>
                    <StatusBadge status={t.status} />
                    <span className="todo-row__source">{taskSource(t.status)}</span>
                    <button className="btn btn--sm" onClick={() => onNavigate("agent")}>
                      前往 <ArrowRight size={12} />
                    </button>
                    <button
                      className="btn btn--sm btn--ghost"
                      disabled={busy === t.id}
                      onClick={() => void cancel(t.id)}
                      title="取消该 Agent 任务（由后端执行）"
                    >
                      {busy === t.id ? "取消中…" : "取消"}
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>
        </>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- TasksPage --

const OTHER_GROUPS: { id: string; label: string; hint: string }[] = [
  { id: "approvals", label: "待我审批", hint: "需要在审批中心处理" },
  { id: "inventory", label: "低库存物料", hint: "低于安全库存，建议补货" },
  { id: "finance", label: "逾期应收", hint: "发票已逾期，需跟进催收" },
];

export function TasksPage({ onNavigate }: { onNavigate: (p: string) => void }) {
  const { data, loading, refreshing, error, reload } = useOverview();
  const tasks = data?.myTasks ?? [];

  const risks = data?.riskItems ?? [];
  const items = [
    ...risks.map((r) => ({ id: r.id, title: r.title, detail: r.detail, tone: r.tone, page: routeFor(r.href) })),
    ...(data && data.kpis.pendingApprovals > 0
      ? [{ id: "pending-approvals", title: `${data.kpis.pendingApprovals} 项审批等待处理`, detail: "审批中心", tone: "warning", page: "approvals" }]
      : []),
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">待处理事项</h1>
          <p className="page-sub">按处理状态分组 · 来自进行中的 Agent 任务与实时风险项</p>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={() => onNavigate("agent")}>
            <Brain size={13} /> 打开 Agent 工作空间
          </button>
          <button className="btn" onClick={() => void reload()} disabled={loading || refreshing}>
            <RefreshCw size={13} className={refreshing ? "spin" : undefined} /> 刷新
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div className="card">
          <State tone="loading">正在加载待处理事项…</State>
        </div>
      ) : error && !data ? (
        <LoadFailed message={error} onRetry={() => void reload()} />
      ) : data ? (
        <>
          <div className="grid grid--2">
            {OTHER_GROUPS.map((g) => {
              const list = items.filter((i) => i.page === g.id);
              return (
                <section className="card" key={g.id}>
                  <div className="card__head">
                    <div>
                      <h2 className="card__title">{g.label}</h2>
                      <p className="card__sub">{g.hint}</p>
                    </div>
                    <span className="badge badge--neutral">{list.length}</span>
                  </div>
                  <div className="card__body" style={{ paddingTop: 4 }}>
                    {list.length === 0 ? (
                      <div className="muted" style={{ fontSize: 12.5, padding: "8px 0" }}>没有事项</div>
                    ) : (
                      list.map((r) => (
                        <div className="todo-row" key={r.id}>
                          <span className={`todo-row__prio todo-row__prio--${riskTone(r.tone) === "danger" ? "high" : "medium"}`} />
                          <span className="todo-row__text">{r.title}</span>
                          <span className="todo-row__source">{r.detail}</span>
                          <button className="btn btn--sm btn--ghost" onClick={() => onNavigate(r.page)} aria-label={`前往 ${r.title}`}>
                            <ChevronRight size={13} />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </section>
              );
            })}
          </div>

          <section className="card" style={{ marginTop: 16 }}>
            <div className="card__head">
              <div>
                <h2 className="card__title">进行中的 Agent 任务</h2>
                <p className="card__sub">排队 / 运行 / 等待审批或输入</p>
              </div>
              <span className="badge badge--neutral">{tasks.length}</span>
            </div>
            <div className="card__body" style={{ paddingTop: 4 }}>
              {tasks.length === 0 ? (
                <div className="empty-inline">当前没有进行中的 Agent 任务</div>
              ) : (
                tasks.map((t) => (
                  <div className="todo-row" key={t.id}>
                    <span className={`todo-row__prio todo-row__prio--${taskPriority(t.status)}`} />
                    <span className="todo-row__text">{t.title}</span>
                    <StatusBadge status={t.status} />
                    <button className="btn btn--sm" onClick={() => onNavigate("agent")}>
                      前往 <ArrowRight size={12} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>
        </>
      ) : null}
    </>
  );
}
