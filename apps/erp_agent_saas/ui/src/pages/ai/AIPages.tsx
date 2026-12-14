import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { ReactNode } from "react";
import { AlertTriangle, ArrowRight, BadgeCheck, Brain, ChevronRight, CircleAlert, Clock, Lightbulb, Loader2, RefreshCw, ShieldAlert, ShieldCheck, Sparkles, Wrench } from "lucide-react";
import { agentApi, authApi, insightsApi, overviewApi } from "../../lib/api";
import type { Insight, MetaResponse, OverviewResponse } from "../../lib/api";
import { ApiError } from "../../lib/http";
import { KpiCard, PendingBadge } from "../../components/ui/Widgets";
import { ProgressBar, Tabs } from "../../components/ui/DataTable";

// ------------------------------------------------------------ shared helpers --

const errText = (e: unknown) =>
  e instanceof ApiError ? e.message : e instanceof Error ? e.message : "无法连接本地 API 服务";

const money = (n: number) => {
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (abs >= 10000) return `${sign}¥${(abs / 10000).toFixed(1)} 万`;
  return `${sign}¥${abs.toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
};

const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

const ROUTES: string[] = [
  "overview", "my-work", "tasks", "ai-center", "copilot", "agent", "automations", "insights",
  "finance", "sales", "purchasing", "inventory", "parties", "products", "production", "hr",
  "approvals", "reports", "audit", "users", "settings", "notifications",
];
const routeFor = (href: string) => {
  const p = href.replace(/^#\/?/, "").split("?")[0];
  return ROUTES.includes(p) ? p : "overview";
};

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
      <State tone="error">{message}，暂时无法加载数据。</State>
      <div style={{ display: "flex", justifyContent: "center", paddingBottom: 18 }}>
        <button className="btn btn--sm" onClick={onRetry}>
          <RefreshCw size={12} /> 重试
        </button>
      </div>
    </div>
  );
}

/** One-shot loader with loading / error / retry. `loader` must be referentially stable. */
function useLoad<T>(loader: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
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

  const load = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true);
    try {
      const res = await loader();
      if (my !== seq.current || !alive.current) return;
      flushSync(() => {
        setData(res);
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
  }, [loader]);

  useEffect(() => {
    void load();
  }, [load]);

  return { data, loading, error, reload: load };
}

const RISK_TONE: Record<string, { tone: "success" | "warning" | "danger"; text: string }> = {
  low: { tone: "success", text: "低风险" },
  medium: { tone: "warning", text: "中风险" },
  high: { tone: "danger", text: "高风险" },
};
const riskMeta = (risk: string) => RISK_TONE[risk] ?? { tone: "warning" as const, text: risk || "未分级" };

const SOURCE_LABEL: Record<string, string> = {
  invoices: "发票（invoices）",
  stock_balances: "库存余额（stock_balances）",
  approvals: "审批（approvals）",
  sales_orders: "销售订单（sales_orders）",
  purchase_orders: "采购订单（purchase_orders）",
  expenses: "费用（expenses）",
  customers: "客户（customers）",
  suppliers: "供应商（suppliers）",
  products: "产品（products）",
  tool_calls: "工具调用（tool_calls）",
  agent_runs: "Agent 任务（agent_runs）",
};

const promptForInsight = (i: Insight): string => {
  const s = `${i.id} ${i.title} ${i.source}`;
  if (/receiv|invoice/.test(s)) return "分析最近的应收账款风险。";
  if (/stock|inventor/.test(s)) return "哪些商品存在库存不足风险？";
  if (/expense/.test(s)) return "解释本月费用变化。";
  if (/order|customer|sales/.test(s)) return "帮我整理本周需要跟进的客户。";
  if (/approval/.test(s)) return "总结本月企业经营情况。";
  return "总结本月企业经营情况。";
};

// ------------------------------------------------------------------ AI Center --

const loadOverview = () => overviewApi.get();
const loadInsights = () => insightsApi.list();
const loadMeta = () => authApi.meta();
const loadTools = () => agentApi.tools();

export function AICenterPage({
  onNavigate,
  onAsk,
}: {
  onNavigate?: (p: string) => void;
  onAsk: (q: string) => void;
}) {
  const overview = useLoad<OverviewResponse>(loadOverview);
  const ins = useLoad<{ insights: Insight[]; generatedAt?: string; ruleBased?: boolean }>(loadInsights);
  const meta = useLoad<MetaResponse>(loadMeta);
  const tools = useLoad<{ tools: Array<{ name: string; title: string; risk: string; requiresApproval: boolean; policy: unknown }>; forbidden: string[] }>(loadTools);

  const insights = ins.data?.insights ?? [];
  const high = insights.filter((i) => i.risk === "high");
  const o = overview.data;
  const m = meta.data;
  const mod = m?.implemented ?? {};
  const copilotLlm = !!mod.copilotLlm;
  const copilotRuleBased = mod.copilotRuleBased !== false;
  const llmProvider = m?.llmProvider ?? "none";
  const notImpl = m?.notImplemented ?? {};

  const brief = useMemo(() => {
    const parts: string[] = [];
    if (o) {
      parts.push(
        `本期营业收入 ${money(o.kpis.revenue.value)}，毛利 ${money(o.kpis.grossProfit.value)}（毛利率 ${o.kpis.grossProfit.grossMargin ?? 0}%），现金余额 ${money(o.kpis.cash.value)}。`,
      );
      const risks = o.riskItems.map((r) => r.title);
      if (risks.length > 0) parts.push(`需要关注：${risks.join("；")}。`);
      else parts.push("当前没有需要关注的风险项。");
    }
    if (high.length > 0) parts.push(`其中高风险洞察 ${high.length} 条，建议立即处理。`);
    return parts.join("");
  }, [o, high.length]);

  const kpiTiles = o ? (
    <div className="kpi-grid kpi-grid--tight">
      <KpiCard label="营业收入（本月）" value={money(o.kpis.revenue.value)} />
      <KpiCard label="毛利" value={money(o.kpis.grossProfit.value)} />
      <KpiCard
        label="待办审批"
        value={String(o.kpis.pendingApprovals)}
        tone={o.kpis.pendingApprovals > 0 ? "warning" : "default"}
      />
      <KpiCard
        label="安全库存告警"
        value={`${o.inventory.lowStock} 项`}
        tone={o.inventory.lowStock > 0 ? "warning" : "default"}
      />
    </div>
  ) : null;

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">AI 智能中心</h1>
          <p className="page-sub">经营简报、风险提示与可执行建议 · 全部由当前租户实时数据计算</p>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={() => onAsk("总结本月企业经营情况。")}>
            <Sparkles size={13} /> 生成今日简报
          </button>
        </div>
      </div>

      {m ? (
        copilotLlm ? (
          <div className="callout callout--info" style={{ marginBottom: 16 }}>
            <Brain size={14} />
            <div>
              当前接入模型服务：<b className="mono">{llmProvider}</b>。洞察与简报仍由规则引擎从业务数据计算，模型用于生成自然语言解释。
            </div>
          </div>
        ) : (
          <div className="callout callout--info" style={{ marginBottom: 16 }}>
            <Brain size={14} />
            <div>
              当前<b>未接入大语言模型</b>（<span className="mono">llmProvider = none</span>）。
              {copilotRuleBased ? "Copilot 按预置规则匹配分析场景，" : ""}
              简报、风险信号与洞察均由<b>规则引擎直接读取当前租户业务数据计算</b>，每条结论都附带数据来源、统计范围与计算方法，不是模型生成的自然语言推测。
            </div>
          </div>
        )
      ) : null}

      <div className="ai-center-grid">
        <section className="card ai-brief">
          <div className="card__head">
            <div>
              <h2 className="card__title">本期经营简报</h2>
              <p className="card__sub">
                {o ? `实时计算 · 生成于 ${fmtTime(o.generatedAt)}` : "实时计算"}
              </p>
            </div>
          </div>
          <div className="card__body">
            {overview.loading && !o ? (
              <State tone="loading">正在加载经营数据…</State>
            ) : overview.error && !o ? (
              <State tone="error">{overview.error}</State>
            ) : (
              <>
                <p className="ai-brief__lead">
                  {brief || "当前租户暂无足够的业务数据生成简报。"}
                </p>
                {kpiTiles}
                <div className="ai-brief__section">
                  <h3 className="ai-sub">建议关注顺序</h3>
                  {insights.length === 0 && !ins.loading ? (
                    <div className="muted" style={{ fontSize: 12.5 }}>当前没有需要关注的洞察。</div>
                  ) : (
                    <ol className="ai-ordered">
                      {insights.slice(0, 3).map((i) => (
                        <li key={i.id}>
                          {i.conclusion}，{i.action}
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              </>
            )}
          </div>
        </section>

        <section className="card">
          <div className="card__head">
            <div>
              <h2 className="card__title">高风险信号</h2>
              <p className="card__sub">{ins.loading && !ins.data ? "加载中…" : `${high.length} 条需要立即处理`}</p>
            </div>
          </div>
          <div className="card__body" style={{ paddingTop: 4 }}>
            {ins.loading && !ins.data ? (
              <State tone="loading">正在加载洞察…</State>
            ) : ins.error && !ins.data ? (
              <State tone="error">{ins.error}</State>
            ) : high.length === 0 ? (
              <div className="empty-inline">当前没有高风险信号</div>
            ) : (
              high.map((i) => (
                <button className="signal" key={i.id} onClick={() => (onNavigate ? onNavigate(routeFor(i.href)) : onAsk(promptForInsight(i)))}>
                  <span className="signal__icon"><AlertTriangle size={14} /></span>
                  <span className="signal__body">
                    <span className="signal__title">{i.title}</span>
                    <span className="signal__desc">{i.conclusion}</span>
                  </span>
                  <ChevronRight size={14} className="muted" />
                </button>
              ))
            )}
          </div>
        </section>

        <section className="card">
          <div className="card__head">
            <div>
              <h2 className="card__title">经营指标</h2>
              <p className="card__sub">关键效率指标</p>
            </div>
          </div>
          <div className="card__body">
            {overview.loading && !o ? (
              <State tone="loading">正在加载指标…</State>
            ) : overview.error && !o ? (
              <State tone="error">{overview.error}</State>
            ) : o && o.series.length > 0 ? (
              o.series
                .filter((s) => s.revenue > 0 || s.target > 0)
                .slice(-4)
                .reverse()
                .map((s) => {
                  const pct = s.target > 0 ? Math.min(100, (s.revenue / s.target) * 100) : 0;
                  return (
                    <div className="metric-row" key={s.label}>
                      <div className="metric-row__top">
                        <span>{s.label}收入完成度</span>
                        <span className="mono">
                          {money(s.revenue)} <span className="muted">/ 目标 {money(s.target)}</span>
                        </span>
                      </div>
                      <ProgressBar
                        value={pct}
                        tone={pct >= 95 ? "success" : pct >= 85 ? "warning" : "danger"}
                      />
                    </div>
                  );
                })
            ) : (
              <div className="empty-inline">近 6 个月暂无收入数据</div>
            )}
          </div>
        </section>
      </div>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card__head">
          <div>
            <h2 className="card__title">AI 能力状态</h2>
            <p className="card__sub">当前可用能力与接入状态（来自 /api/meta 与 /api/agent/tools）</p>
          </div>
        </div>
        <div className="card__body">
          {meta.loading && !m ? (
            <State tone="loading">正在加载能力矩阵…</State>
          ) : meta.error && !m ? (
            <State tone="error">{meta.error}</State>
          ) : (
            <div className="capability-grid">
              <div className="capability">
                <div className="capability__name">经营问答</div>
                <div className="capability__desc">
                  {copilotLlm ? "已接入模型服务" : copilotRuleBased ? "预置分析场景（规则匹配）" : "未启用"}
                </div>
                <span className={`badge ${mod.copilotRuleBased || copilotLlm ? "badge--info" : "badge--neutral"}`}>
                  {copilotLlm ? "已接入" : copilotRuleBased ? "可用（规则）" : "未接入"}
                </span>
              </div>
              <div className="capability">
                <div className="capability__name">洞察生成</div>
                <div className="capability__desc">规则化实时计算（{ins.data?.ruleBased === false ? "非规则引擎" : "规则引擎"}）</div>
                <span className={`badge ${ins.data ? "badge--info" : "badge--neutral"}`}>
                  {ins.data ? "可用" : ins.loading ? "加载中…" : "未接入"}
                </span>
              </div>
              <div className="capability">
                <div className="capability__name">模型服务</div>
                <div className="capability__desc">LLM 推理（llmProvider = {llmProvider}）</div>
                <span className={`badge ${copilotLlm ? "badge--info" : "badge--neutral"}`}>
                  {copilotLlm ? "已接入" : "未接入"}
                </span>
              </div>
              <div className="capability">
                <div className="capability__name">工具调用</div>
                <div className="capability__desc">策略引擎 + 审批</div>
                <span className={`badge ${mod.agentRuntime || tools.data ? "badge--info" : "badge--neutral"}`}>
                  {tools.loading && !tools.data ? "加载中…" : mod.agentRuntime || tools.data ? "可用" : "未接入"}
                </span>
              </div>
              <div className="capability">
                <div className="capability__name">业务数据 API</div>
                <div className="capability__desc">销售 / 采购 / 库存 / 财务 / 审批</div>
                <span className="badge badge--info">已接入</span>
              </div>
              {tools.data ? (
                <>
                  <div className="capability">
                    <div className="capability__name">已注册工具</div>
                    <div className="capability__desc">全部调用经策略引擎判定</div>
                    <span className="badge badge--info">{tools.data.tools.length} 个工具</span>
                  </div>
                  <div className="capability">
                    <div className="capability__name">禁止能力</div>
                    <div className="capability__desc">永久禁止 Agent 自主执行</div>
                    <span className="badge badge--neutral">{tools.data.forbidden.length} 类</span>
                  </div>
                </>
              ) : null}
              {Object.entries(notImpl).map(([key, desc]) => (
                <div className="capability" key={key}>
                  <div className="capability__name">{key}</div>
                  <div className="capability__desc">{desc}</div>
                  <PendingBadge />
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </>
  );
}

// ---------------------------------------------------------------- Insights ---

export function InsightsPage({
  onAsk,
  onNavigate,
}: {
  onAsk: (q: string) => void;
  onNavigate?: (p: string) => void;
}) {
  const { data, loading, error, reload } = useLoad<{ insights: Insight[]; generatedAt?: string; ruleBased?: boolean }>(loadInsights);
  const [cat, setCat] = useState("all");

  const all = data?.insights ?? [];
  const sourceKey = (i: Insight) => i.source || "other";
  const sources = useMemo(() => {
    const seen: string[] = [];
    for (const i of all) if (!seen.includes(sourceKey(i))) seen.push(sourceKey(i));
    return seen;
  }, [all]);
  const list = cat === "all" ? all : all.filter((i) => sourceKey(i) === cat);

  const tabs = [
    { id: "all", label: "全部", count: all.length },
    ...sources.map((c) => ({
      id: c,
      label: SOURCE_LABEL[c] ?? c,
      count: all.filter((i) => sourceKey(i) === c).length,
    })),
  ];

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">AI 分析与洞察</h1>
          <p className="page-sub">每条洞察均附数据来源、统计范围、计算依据与置信度说明</p>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={() => void reload()} disabled={loading}>
            <RefreshCw size={13} className={loading ? "spin" : undefined} /> 刷新
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div className="card">
          <State tone="loading">正在加载洞察…</State>
        </div>
      ) : error && !data ? (
        <LoadFailed message={error} onRetry={() => void reload()} />
      ) : data ? (
        <>
          <div className="callout callout--info">
            <Brain size={14} />
            <div>
              共 {all.length} 条洞察，全部由规则引擎从当前租户实时数据计算
              {data.ruleBased === false ? "" : "（ruleBased = true）"}。
              {data.generatedAt ? ` 生成时间 ${fmtTime(data.generatedAt)}。` : ""}
              每条洞察都标注了来源与统计范围，可据此复核。
            </div>
          </div>

          {all.length === 0 ? (
            <div className="card" style={{ marginTop: 14 }}>
              <State tone="empty">当前租户没有触发任何洞察规则（数据不足或经营状态良好）。</State>
            </div>
          ) : (
            <>
              <div style={{ marginTop: 12 }}>
                <Tabs tabs={tabs} value={cat} onChange={setCat} />
              </div>

              <div className="insight-grid">
                {list.map((i) => {
                  const risk = riskMeta(i.risk);
                  const page = routeFor(i.href);
                  return (
                    <article className={`card insight insight--${i.risk}`} key={i.id}>
                      <div className="insight__head">
                        <span className="insight__cat">{SOURCE_LABEL[sourceKey(i)] ?? sourceKey(i)}</span>
                        <span className={`badge badge--${risk.tone}`}>{risk.text}</span>
                        <span className="insight__conf">置信度 {Math.round(i.confidence * 100)}%</span>
                      </div>
                      <h3 className="insight__title">{i.title}</h3>
                      <p className="insight__conclusion">{i.conclusion}</p>

                      <dl className="insight__dl">
                        <dt>影响</dt><dd>{i.impact}</dd>
                        <dt>依据</dt><dd>{i.method}</dd>
                        <dt>来源</dt><dd>{i.source}</dd>
                        <dt>范围</dt><dd>{i.scope}</dd>
                      </dl>

                      <div className="insight__action">
                        <Lightbulb size={13} />
                        <span>{i.action}</span>
                      </div>
                      <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: "auto" }}>
                        <button className="btn btn--sm" onClick={() => (onNavigate ? onNavigate(page) : onAsk(promptForInsight(i)))}>
                          查看数据 <ArrowRight size={12} />
                        </button>
                        <button className="btn btn--sm" onClick={() => onAsk(promptForInsight(i))}>
                          <Sparkles size={12} /> 让 Copilot 深入分析
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </>
          )}
        </>
      ) : null}
    </>
  );
}

// -------------------------------------------------------------- Automations ---


// ---------------------------------------------------------- Copilot workspace --

export function CopilotWorkspacePage({
  onOpenPanel,
  onNavigate,
}: {
  onOpenPanel: () => void;
  onNavigate?: (p: string) => void;
}) {
  const meta = useLoad<MetaResponse>(loadMeta);
  const tools = useLoad<{ tools: Array<{ name: string; title: string; risk: string; requiresApproval: boolean; policy: unknown }>; forbidden: string[] }>(loadTools);

  const m = meta.data;
  const mod = m?.implemented ?? {};
  const copilotLlm = !!mod.copilotLlm;
  const llmProvider = m?.llmProvider ?? "none";
  const toolList = tools.data?.tools ?? [];
  const forbidden = tools.data?.forbidden ?? [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">Enterprise Copilot</h1>
          <p className="page-sub">全局 AI 助手的完整工作区视图</p>
        </div>
        <div className="page-actions">
          <button className="btn btn--primary" onClick={onOpenPanel}>
            <Sparkles size={13} /> 打开侧栏 Copilot
          </button>
        </div>
      </div>

      <div className="grid grid--2">
        <section className="card">
          <div className="card__head">
            <h2 className="card__title">Copilot 能力边界</h2>
          </div>
          <div className="card__body">
            <ul className="cap-list">
              <li><BadgeCheck size={14} className="ok" /> 读取当前页面的业务上下文（模块、页面、租户、角色）</li>
              <li><BadgeCheck size={14} className="ok" /> 在预置分析场景中回答，结果附带数据来源、统计范围与置信度</li>
              <li><BadgeCheck size={14} className="ok" /> 提议操作，但必须由用户确认</li>
              <li><BadgeCheck size={14} className="ok" /> 将任务交给 Agent 工作空间执行</li>
              <li><CircleAlert size={14} className="no" /> 不直接执行任何写操作</li>
              <li><CircleAlert size={14} className="no" /> 不越权访问其他租户数据</li>
              <li><CircleAlert size={14} className="no" /> 不声称读取了未接入的数据</li>
            </ul>
          </div>
        </section>

        <section className="card">
          <div className="card__head">
            <h2 className="card__title">当前接入状态</h2>
          </div>
          <div className="card__body">
            {meta.loading && !m ? (
              <State tone="loading">正在加载接入状态…</State>
            ) : meta.error && !m ? (
              <State tone="error">{meta.error}</State>
            ) : (
              <dl className="kv">
                <dt>模型服务</dt>
                <dd>
                  {copilotLlm ? (
                    <span className="badge badge--success">已接入 · {llmProvider}</span>
                  ) : (
                    <span className="badge badge--neutral">未接入（llmProvider = {llmProvider}）</span>
                  )}
                </dd>
                <dt>问答方式</dt>
                <dd>
                  {copilotLlm ? (
                    <span className="badge badge--info">规则 + 模型</span>
                  ) : (
                    <span className="badge badge--info">规则匹配（非实时 LLM）</span>
                  )}
                </dd>
                <dt>业务数据 API</dt>
                <dd><span className="badge badge--success">已接入</span></dd>
                <dt>工具执行</dt>
                <dd>
                  {mod.agentRuntime || toolList.length > 0
                    ? <span className="badge badge--success">已接入 · {toolList.length} 个工具</span>
                    : <span className="badge badge--neutral">未接入</span>}
                </dd>
                <dt>策略引擎</dt>
                <dd>
                  {toolList.length > 0
                    ? <span className="badge badge--success">运行中</span>
                    : tools.loading
                      ? <span className="badge badge--neutral">加载中…</span>
                      : <span className="badge badge--neutral">未接入</span>}
                </dd>
                <dt>审批队列</dt>
                <dd>
                  {mod.approvals || !!m
                    ? <span className="badge badge--success">已接入</span>
                    : <span className="badge badge--neutral">未接入</span>}
                </dd>
                <dt>审计账本</dt>
                <dd>
                  {mod.audit || !!m
                    ? <span className="badge badge--success">已接入 · 哈希链</span>
                    : <span className="badge badge--neutral">未接入</span>}
                </dd>
              </dl>
            )}

            {!copilotLlm ? (
              <div className="callout callout--warning" style={{ marginTop: 12 }}>
                <ShieldCheck size={13} />
                <div>
                  Copilot 当前是<b>基于规则的预置场景实现</b>，不是实时大语言模型：
                  它只回答预置的 6 个分析场景，其余输入会如实说明无法处理。
                  所有结论均来自当前租户真实数据，但仍请结合业务判断使用。
                </div>
              </div>
            ) : (
              <div className="callout callout--info" style={{ marginTop: 12 }}>
                <ShieldCheck size={13} />
                <div>
                  已接入模型服务 <b className="mono">{llmProvider}</b>；工具调用仍需经过策略引擎与人工审批。
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card__head">
          <div>
            <h2 className="card__title">可用工具与策略</h2>
            <p className="card__sub">Agent 只能调用以下已注册工具；其他能力永久禁止自主执行</p>
          </div>
          {tools.error && tools.data ? <span className="badge badge--warning">刷新失败</span> : null}
        </div>
        <div className="card__body">
          {tools.loading && !tools.data ? (
            <State tone="loading">正在加载工具列表…</State>
          ) : tools.error && !tools.data ? (
            <State tone="error">{tools.error}</State>
          ) : (
            <>
              <div className="grid grid--2">
                {toolList.map((t) => (
                  <div className="tool-call" key={t.name}>
                    <div className="tool-call__head">
                      <Wrench size={12} />
                      <span>{t.title}</span>
                      <span className="mono muted" style={{ fontSize: 11 }}>{t.name}</span>
                      <span className="badge badge--neutral">{t.risk}</span>
                      <span className={`badge badge--${t.requiresApproval ? "warning" : "success"}`}>
                        {t.requiresApproval ? "需人工审批" : "可自动执行"}
                      </span>
                    </div>
                    <div className="tool-call__summary muted">
                      策略判定：
                      <span className="mono"> {String((t.policy as { decision?: string })?.decision ?? "—")}</span>
                      {String((t.policy as { reason?: string })?.reason ?? "")
                        ? ` · ${String((t.policy as { reason?: string }).reason)}`
                        : ""}
                    </div>
                  </div>
                ))}
              </div>
              {forbidden.length > 0 ? (
                <div className="callout callout--danger" style={{ marginTop: 12 }}>
                  <CircleAlert size={13} />
                  <div>
                    永久禁止 Agent 自主执行的能力：
                    <span className="mono"> {forbidden.join(", ")}</span>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <div className="card__head">
          <div>
            <h2 className="card__title">推荐提问</h2>
            <p className="card__sub">点击右侧按钮后可在侧栏中交互</p>
          </div>
          {onNavigate ? (
            <button className="btn btn--sm" onClick={() => onNavigate("insights")}>
              查看 AI 洞察 <ArrowRight size={12} />
            </button>
          ) : null}
        </div>
        <div className="card__body">
          <div className="suggest-grid">
            {[
              "总结本月企业经营情况。",
              "分析最近的应收账款风险。",
              "哪些商品存在库存不足风险？",
              "帮我整理本周需要跟进的客户。",
              "解释本月费用变化。",
              "生成一份采购建议。",
            ].map((p) => (
              <button key={p} className="suggest" onClick={onOpenPanel}>
                <Sparkles size={12} />
                <span>{p}</span>
                <ArrowRight size={12} style={{ marginLeft: "auto" }} />
              </button>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
