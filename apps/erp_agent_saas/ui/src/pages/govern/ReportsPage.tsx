import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  Banknote, CalendarRange, CircleAlert, CircleDollarSign, Coins, FileText, Info,
  Landmark, Loader2, PieChart, RefreshCw, ScrollText, TrendingUp, TriangleAlert, Wallet,
} from "lucide-react";
import { reportApi } from "../../lib/api";
import type { FinancialStatement, FinancialsResponse } from "../../lib/api";
import { ApiError } from "../../lib/http";
import { DataTable, Tabs } from "../../components/ui/DataTable";
import { KpiCard } from "../../components/ui/Widgets";

// ---------------------------------------------------------------- helpers --

const money = (n: number) => {
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(Number(n ?? 0));
  return `${sign}¥${abs.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
const wan = (n: number) => {
  const sign = n < 0 ? "-" : "";
  return `${sign}¥${(Math.abs(Number(n ?? 0)) / 10000).toFixed(2)} 万`;
};
const compact = (n: number) => (Math.abs(Number(n ?? 0)) >= 10000 ? wan(n) : money(n));
const pct = (n: number) => `${Number(n ?? 0).toFixed(2)}%`;

function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message || "请求失败";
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

const ymd = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** Default period: first day of the current month → today. */
function defaultPeriod(): { from: string; to: string } {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  return { from: ymd(first), to: ymd(now) };
}

// ---------------------------------------------------------------- hook -----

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

/** A `note` rendered as a visible calculation-basis line (never hidden). */
function NoteLine({ text, label = "计算口径" }: { text?: string | null; label?: string }) {
  if (!text) return null;
  return (
    <div
      className="row"
      style={{
        alignItems: "flex-start", gap: 6, marginTop: 8, fontSize: 11.5,
        lineHeight: 1.55, color: "var(--text-tertiary)",
      }}
    >
      <Info size={12} style={{ flex: "0 0 auto", marginTop: 2 }} />
      <span>
        <b style={{ color: "var(--text-secondary)", fontWeight: 600 }}>{label}：</b>
        {text}
      </span>
    </div>
  );
}

/** Server payloads carry extra fields (cumulative cash, aging, notes) beyond api.ts. */
interface FinancialsView extends FinancialsResponse {
  grossProfit: { value: number; marginPct: number };
  operatingProfit: { value: number; note?: string };
  receivables: FinancialsResponse["receivables"] & {
    openOverdueAsOfToday?: { overdue: number; overdueCount: number };
  };
  payables: FinancialsResponse["payables"] & { note: string };
  cashFlow: FinancialsResponse["cashFlow"] & {
    inflowCumulative?: { value: number; note: string };
    outflowCumulative?: { value: number; note: string };
    netCumulative?: number;
  };
  distinctions: FinancialsResponse["distinctions"] & {
    revenueOrderedLabel?: string;
    revenueOrderedNote?: string;
    receivableNote?: string;
    cashReceivedNote?: string;
    note?: string;
    byStatus?: Array<{ status: string; count: number; amount: number }>;
  };
  aging?: { buckets: Array<{ label: string; amount: number; count: number }>; note?: string };
}

interface StatementView extends FinancialStatement {
  statement?: string;
  asOf?: string;
  // income statement
  grossProfit?: { value: number; marginPct: number };
  grossMarginPct?: number;
  expensesByCategory?: Array<{ category: string; amount: number }>;
  // balance sheet
  assets?: {
    cash: { value: number; note?: string };
    receivables: { value: number; note?: string };
    inventory: { value: number; note?: string };
    total: number;
    note?: string;
  };
  liabilities?: { payables: { value: number; note?: string }; total: number };
  equity?: { retainedEarnings: { value: number; note?: string }; total: number };
  summary?: { totalAssets: number; totalLiabilities: number; totalEquity: number; balanced: boolean };
  // cash flow
  operating?: {
    inflow: { value: number; note?: string };
    outflow: { value: number; note?: string };
    net: number;
    note?: string;
  };
  net?: number;
  notIncluded?: string[];
}

interface AgingView {
  asOf?: string;
  buckets?: Array<{ label: string; amount: number; count: number }>;
  aging?: Array<{ label: string; amount: number; count: number }>;
  total?: number;
  open?: number;
  overdue?: number;
  overdueCount?: number;
  note?: string;
}

interface OverviewView {
  salesByStatus: Array<{ status: string; count: number; total: number }>;
  topCustomers: Array<{ name: string; total: number; orders: number }>;
  topProducts: Array<{ sku: string; name: string; qty: number; revenue: number }>;
  notImplemented: string[];
  note?: string;
}

// ================================================================= REPORTS ==

export function ReportsPage({
  onAsk,
  onNotify,
  tenantId,
}: {
  onAsk?: (q: string) => void;
  onNotify?: (text: string, tone: "info" | "success" | "warning" | "danger") => void;
  tenantId?: string;
} = {}) {
  void tenantId;
  const { notify, node: noticeNode } = useNotifier(onNotify);

  const [period, setPeriod] = useState(defaultPeriod);
  const [applied, setApplied] = useState(defaultPeriod);
  const [tab, setTab] = useState("summary");

  const [financials, setFinancials] = useState<FinancialsView | null>(null);
  const [income, setIncome] = useState<StatementView | null>(null);
  const [balance, setBalance] = useState<StatementView | null>(null);
  const [cash, setCash] = useState<StatementView | null>(null);
  const [aging, setAging] = useState<AgingView | null>(null);
  const [overview, setOverview] = useState<OverviewView | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tabLoading, setTabLoading] = useState(false);
  const [tabError, setTabError] = useState<string | null>(null);
  const [seq, setSeq] = useState(0);

  // --- load the summary + aging + overview for the applied period
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const [fin, ag, ov] = await Promise.all([
          reportApi.financials(applied.from, applied.to) as Promise<FinancialsView>,
          reportApi.aging() as Promise<AgingView>,
          reportApi.overview() as Promise<OverviewView>,
        ]);
        if (!alive) return;
        setFinancials(fin);
        setAging(ag);
        setOverview(ov);
      } catch (e) {
        if (!alive) return;
        setError(errorMessage(e));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [applied, seq]);

  // --- load the per-tab statement (income / balance / cash flow)
  useEffect(() => {
    if (tab === "summary") return;
    let alive = true;
    setTabLoading(true);
    setTabError(null);
    (async () => {
      try {
        if (tab === "income") {
          const st = await reportApi.incomeStatement(applied.from, applied.to) as unknown as StatementView;
          if (alive) setIncome(st);
        } else if (tab === "balance") {
          const st = await reportApi.balanceSheet(applied.to) as unknown as StatementView;
          if (alive) setBalance(st);
        } else if (tab === "cash") {
          const st = await reportApi.cashFlow(applied.from, applied.to) as unknown as StatementView;
          if (alive) setCash(st);
        }
      } catch (e) {
        if (alive) setTabError(errorMessage(e));
      } finally {
        if (alive) setTabLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [tab, applied, seq]);

  const applyPeriod = () => {
    if (!period.from || !period.to) {
      notify("请选择完整的起止日期", "warning");
      return;
    }
    if (period.from > period.to) {
      notify("开始日期不能晚于结束日期", "warning");
      return;
    }
    setApplied({ ...period });
  };

  const resetPeriod = () => {
    const d = defaultPeriod();
    setPeriod(d);
    setApplied(d);
  };

  const refresh = () => {
    setSeq((s) => s + 1);
  };

  const f = financials;
  const d = f?.distinctions;

  const tabs = [
    { id: "summary", label: "财务汇总" },
    { id: "income", label: "利润表" },
    { id: "balance", label: "资产负债表" },
    { id: "cash", label: "现金流量表" },
  ];

  const agingBuckets = aging?.buckets ?? aging?.aging ?? f?.aging?.buckets ?? [];

  const revenueOrdered = d?.revenueOrdered ?? 0;
  const revenueConfirmed = d?.revenueConfirmed ?? 0;

  const orderedByStatus = d?.byStatus ?? [];

  const salesByStatus = overview?.salesByStatus ?? [];
  const topCustomers = overview?.topCustomers ?? [];
  const topProducts = overview?.topProducts ?? [];

  const topCustomersCols = useMemo(
    () => [
      { key: "name", header: "客户", sortValue: (r: { name: string }) => r.name },
      { key: "orders", header: "订单数", align: "right" as const, sortValue: (r: { orders: number }) => r.orders },
      { key: "total", header: "订单金额", align: "right" as const, sortValue: (r: { total: number }) => r.total, render: (r: { total: number }) => money(r.total) },
    ],
    [],
  );
  const topProductsCols = useMemo(
    () => [
      { key: "sku", header: "SKU", render: (r: { sku: string }) => <span className="mono">{r.sku}</span> },
      { key: "name", header: "产品", sortValue: (r: { name: string }) => r.name },
      { key: "qty", header: "数量", align: "right" as const, sortValue: (r: { qty: number }) => r.qty },
      { key: "revenue", header: "确认收入", align: "right" as const, sortValue: (r: { revenue: number }) => r.revenue, render: (r: { revenue: number }) => money(r.revenue) },
    ],
    [],
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">报表中心</h1>
          <p className="page-sub">
            财务汇总与三张简化报表（利润表 / 资产负债表 / 现金流量表）· 每项数字均标注计算口径
          </p>
        </div>
        <div className="page-actions">
          {onAsk ? (
            <button className="btn" onClick={() => onAsk("总结本月企业经营情况。")}>
              <ScrollText size={13} /> AI 生成经营简报
            </button>
          ) : null}
          <button className="btn btn--sm" onClick={refresh} disabled={loading}>
            <RefreshCw size={12} className={loading ? "spin" : undefined} /> 刷新
          </button>
        </div>
      </div>
      {noticeNode}

      {/* ------------------------------------------------- period picker --- */}
      <section className="card" style={{ marginBottom: 14 }}>
        <div className="card__body">
          <div className="row" style={{ gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
            <span className="row muted" style={{ gap: 6, fontSize: 12, fontWeight: 600 }}>
              <CalendarRange size={13} /> 报告期间
            </span>
            <label className="field">
              <span className="field__label">开始日期</span>
              <input
                className="input"
                type="date"
                value={period.from}
                max={period.to || undefined}
                onChange={(e) => setPeriod({ ...period, from: e.target.value })}
                aria-label="开始日期"
              />
            </label>
            <label className="field">
              <span className="field__label">结束日期</span>
              <input
                className="input"
                type="date"
                value={period.to}
                min={period.from || undefined}
                onChange={(e) => setPeriod({ ...period, to: e.target.value })}
                aria-label="结束日期"
              />
            </label>
            <button className="btn btn--primary" onClick={applyPeriod} disabled={loading}>
              应用期间
            </button>
            <button className="btn" onClick={resetPeriod} disabled={loading}>
              本月
            </button>
            <span className="muted" style={{ fontSize: 11.5, marginLeft: "auto" }}>
              当前口径：{applied.from} ~ {applied.to}
              {f?.period?.basis ? ` · ${f.period.basis}` : ""}
              {f?.generatedAt ? ` · 生成于 ${fmtTime(f.generatedAt)}` : ""}
            </span>
          </div>
          <NoteLine
            label="期间口径"
            text="收入与费用按 order_date / occurred_on 落在期间内统计；应收账龄以「今日」为基准（与期间无关），现金口径为简化推算。"
          />
        </div>
      </section>

      <StateBlock loading={loading && !f} error={!f ? error : null} onRetry={refresh}>
        {f ? (
          <>
            {/* ----------------------------------------- distinction banner */}
            {d ? (
              <section
                className="card"
                style={{
                  marginBottom: 14,
                  borderColor: "color-mix(in srgb, var(--warning) 36%, var(--border))",
                }}
              >
                <div className="card__head">
                  <div className="row" style={{ gap: 6 }}>
                    <TriangleAlert size={14} style={{ color: "var(--warning)" }} />
                    <h2 className="card__title">口径区分（确认收入 ≠ 订单金额 ≠ 应收账款 ≠ 现金）</h2>
                  </div>
                  <span className="card__sub">四个数字口径独立，请勿混用</span>
                </div>
                <div className="card__body">
                  <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 10 }}>
                    <div className="card" style={{ boxShadow: "none", background: "var(--bg-sunken)" }}>
                      <div className="card__body" style={{ padding: 12 }}>
                        <div className="kpi__label"><TrendingUp size={12} /> 已确认收入</div>
                        <div className="kpi__value" style={{ fontSize: 19 }}>{compact(revenueConfirmed)}</div>
                        <div className="muted" style={{ fontSize: 10.5, lineHeight: 1.5 }}>
                          confirmed / fulfilled / invoiced 销售订单行金额
                        </div>
                      </div>
                    </div>
                    <div className="card" style={{ boxShadow: "none", background: "var(--bg-sunken)" }}>
                      <div className="card__body" style={{ padding: 12 }}>
                        <div className="kpi__label"><PieChart size={12} /> {d.revenueOrderedLabel ?? "订单金额（非收入）"}</div>
                        <div className="kpi__value" style={{ fontSize: 19 }}>{compact(revenueOrdered)}</div>
                        <div className="muted" style={{ fontSize: 10.5, lineHeight: 1.5 }}>
                          {d.revenueOrderedNote ?? "全部非取消订单的 total_cents，不等于已确认收入"}
                        </div>
                      </div>
                    </div>
                    <div className="card" style={{ boxShadow: "none", background: "var(--bg-sunken)" }}>
                      <div className="card__body" style={{ padding: 12 }}>
                        <div className="kpi__label"><Wallet size={12} /> 应收（非现金）</div>
                        <div className="kpi__value" style={{ fontSize: 19 }}>{compact(d.receivable)}</div>
                        <div className="muted" style={{ fontSize: 10.5, lineHeight: 1.5 }}>
                          {d.receivableNote ?? "全部未结发票未收余额（应收账款），不是现金"}
                        </div>
                      </div>
                    </div>
                    <div className="card" style={{ boxShadow: "none", background: "var(--bg-sunken)" }}>
                      <div className="card__body" style={{ padding: 12 }}>
                        <div className="kpi__label"><Banknote size={12} /> 已收款（现金口径）</div>
                        <div className="kpi__value" style={{ fontSize: 19 }}>{compact(d.cashReceived)}</div>
                        <div className="muted" style={{ fontSize: 10.5, lineHeight: 1.5 }}>
                          {d.cashReceivedNote ?? "发票已收款累计（invoices.paid_cents 合计），为现金收付口径"}
                        </div>
                      </div>
                    </div>
                  </div>
                  <NoteLine label="口径说明" text={d.note} />
                </div>
              </section>
            ) : null}

            <div style={{ marginBottom: 14 }}>
              <Tabs tabs={tabs} value={tab} onChange={setTab} />
            </div>

            {/* ============================================== 财务汇总 ==== */}
            {tab === "summary" ? (
              <>
                <div className="kpi-grid">
                  <KpiCard
                    label="营业收入（确认口径）"
                    value={compact(f.revenue.value)}
                    icon={<TrendingUp size={13} />}
                    hint={`${f.revenue.orderCount} 张已确认口径订单`}
                  />
                  <KpiCard
                    label="营业成本（估算）"
                    value={compact(f.costOfGoods.value)}
                    icon={<Coins size={13} />}
                    hint="订单行数量 × 产品当前成本价"
                  />
                  <KpiCard
                    label="毛利 / 毛利率"
                    value={compact(f.grossProfit.value)}
                    icon={<CircleDollarSign size={13} />}
                    hint={`毛利率 ${pct(f.grossProfit.marginPct)}`}
                    tone={f.grossProfit.value < 0 ? "danger" : "default"}
                  />
                  <KpiCard
                    label="营业利润（简化）"
                    value={compact(f.operatingProfit.value)}
                    icon={<PieChart size={13} />}
                    hint="毛利 − 期间费用；不含税费/折旧"
                    tone={f.operatingProfit.value < 0 ? "danger" : "default"}
                  />
                </div>
                <div className="kpi-grid" style={{ marginTop: 12 }}>
                  <KpiCard label="期间费用" value={compact(f.expenses.value)} icon={<Coins size={13} />} hint={`${f.expenses.byCategory.length} 个费用类别`} />
                  <KpiCard
                    label="应收账款（期间到期发票）"
                    value={compact(f.receivables.open)}
                    icon={<Wallet size={13} />}
                    hint={`逾期 ${compact(f.receivables.overdue)} · ${f.receivables.overdueCount} 张`}
                    tone={f.receivables.overdue > 0 ? "warning" : "default"}
                  />
                  <KpiCard label="应付账款" value={compact(f.payables.total)} icon={<Landmark size={13} />} hint="已下单未收货采购单" />
                  <KpiCard
                    label="现金净流入（简化）"
                    value={compact(f.cashFlow.net)}
                    icon={<Banknote size={13} />}
                    hint={`流入 ${compact(f.cashFlow.inflow.value)} − 流出 ${compact(f.cashFlow.outflow.value)}`}
                    tone={f.cashFlow.net < 0 ? "danger" : "default"}
                  />
                </div>

                <div className="grid grid--2" style={{ marginTop: 14 }}>
                  <section className="card">
                    <div className="card__head">
                      <div>
                        <h2 className="card__title">收入与成本</h2>
                        <p className="card__sub">每项均附计算口径</p>
                      </div>
                    </div>
                    <div className="card__body">
                      <dl className="kv" style={{ gridTemplateColumns: "132px 1fr" }}>
                        <dt>营业收入</dt><dd><b>{money(f.revenue.value)}</b></dd>
                        <dt>营业成本</dt><dd>{money(f.costOfGoods.value)}</dd>
                        <dt>毛利</dt><dd>{money(f.grossProfit.value)}（毛利率 {pct(f.grossProfit.marginPct)}）</dd>
                        <dt>期间费用</dt><dd>{money(f.expenses.value)}</dd>
                        <dt>营业利润</dt><dd>{money(f.operatingProfit.value)}</dd>
                      </dl>
                      <NoteLine label="营业收入" text={f.revenue.note} />
                      <NoteLine label="营业成本" text={f.costOfGoods.note} />
                      {f.expenses.byCategory.length > 0 ? (
                        <>
                          <NoteLine label="期间费用" text="按 expenses.occurred_on 落在期间内的费用金额汇总；分类为费用类别" />
                          <div style={{ marginTop: 8 }}>
                            {f.expenses.byCategory.map((c) => {
                              const max = Math.max(...f.expenses.byCategory.map((x) => x.amount), 1);
                              return (
                                <div className="metric-row" key={c.category}>
                                  <div className="metric-row__top">
                                    <span>{c.category}</span>
                                    <span className="mono">{money(c.amount)}</span>
                                  </div>
                                  <div className="progress">
                                    <div className="progress__fill progress__fill--accent" style={{ width: `${(c.amount / max) * 100}%` }} />
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </>
                      ) : (
                        <div className="empty-inline">期间内没有登记任何费用</div>
                      )}
                      <NoteLine label="营业利润" text={f.operatingProfit.note ?? "毛利 − 期间费用；不含税费、折旧摊销等未建模项目"} />
                    </div>
                  </section>

                  <section className="card">
                    <div className="card__head">
                      <div>
                        <h2 className="card__title">应收 / 应付 / 现金</h2>
                        <p className="card__sub">口径不同，分别列示</p>
                      </div>
                    </div>
                    <div className="card__body">
                      <dl className="kv" style={{ gridTemplateColumns: "132px 1fr" }}>
                        <dt>应收总额（期间）</dt><dd>{money(f.receivables.total)}</dd>
                        <dt>未收余额</dt><dd>{money(f.receivables.open)}</dd>
                        <dt>其中逾期</dt>
                        <dd style={{ color: f.receivables.overdue > 0 ? "var(--danger)" : undefined }}>
                          {money(f.receivables.overdue)}（{f.receivables.overdueCount} 张）
                        </dd>
                        {f.receivables.openOverdueAsOfToday ? (
                          <>
                            <dt>截至今日逾期</dt>
                            <dd>{money(f.receivables.openOverdueAsOfToday.overdue)}（{f.receivables.openOverdueAsOfToday.overdueCount} 张）</dd>
                          </>
                        ) : null}
                        <dt>应付账款</dt><dd>{money(f.payables.total)}</dd>
                        <dt>现金流入（期间）</dt><dd>{money(f.cashFlow.inflow.value)}</dd>
                        <dt>现金流出（期间）</dt><dd>{money(f.cashFlow.outflow.value)}</dd>
                        <dt>净流入（期间）</dt><dd>{money(f.cashFlow.net)}</dd>
                        {typeof f.cashFlow.inflowCumulative?.value === "number" ? (
                          <>
                            <dt>累计已收款</dt><dd>{money(f.cashFlow.inflowCumulative.value)}</dd>
                            <dt>累计费用支出</dt><dd>{money(f.cashFlow.outflowCumulative?.value ?? 0)}</dd>
                            <dt>累计净额</dt><dd>{money(f.cashFlow.netCumulative ?? 0)}</dd>
                          </>
                        ) : null}
                      </dl>
                      <NoteLine label="应收账款" text={f.receivables.note} />
                      <NoteLine label="应付账款" text={f.payables.note} />
                      <NoteLine label="现金流入" text={f.cashFlow.inflow.note} />
                      <NoteLine label="现金流出" text={f.cashFlow.outflow.note} />
                      <NoteLine label="现金流口径" text={f.cashFlow.note} />
                    </div>
                  </section>
                </div>

                <section className="card" style={{ marginTop: 14 }}>
                  <div className="card__head">
                    <div>
                      <h2 className="card__title">应收账龄（以今日为基准）</h2>
                      <p className="card__sub">按发票到期日分桶，金额为未收余额，仅统计未结清发票</p>
                    </div>
                    <span className="badge badge--neutral" style={{ marginLeft: "auto" }}>
                      截至 {aging?.asOf ?? "今日"}
                    </span>
                  </div>
                  <div className="card__body">
                    {agingBuckets.length === 0 ? (
                      <div className="empty-inline">暂无未结清发票，无账龄数据</div>
                    ) : (
                      agingBuckets.map((b) => {
                        const max = Math.max(...agingBuckets.map((x) => x.amount), 1);
                        return (
                          <div className="aging-row" key={b.label}>
                            <span className="aging-row__label">{b.label}</span>
                            <div className="aging-row__bar">
                              <div className="progress">
                                <div
                                  className={`progress__fill progress__fill--${b.label.includes("60") ? "danger" : b.label.includes("30") || b.label.includes("60") ? "warning" : "accent"}`}
                                  style={{ width: `${(b.amount / max) * 100}%` }}
                                />
                              </div>
                            </div>
                            <span className="aging-row__amt mono">{compact(b.amount)}</span>
                            <span className="muted" style={{ fontSize: 11 }}>{b.count} 张</span>
                          </div>
                        );
                      })
                    )}
                    <NoteLine
                      label="账龄口径"
                      text={aging?.note ?? f.aging?.note ?? "按发票 due_date 与今日比较分桶：未到期 / 1-30 天 / 31-60 天 / 60 天以上；金额为未收余额。"}
                    />
                    {typeof aging?.total === "number" ? (
                      <div className="muted" style={{ fontSize: 11.5, marginTop: 8 }}>
                        未结余额合计 <b>{money(aging.open ?? aging.total)}</b>，其中逾期 <b>{money(aging.overdue ?? 0)}</b>（{aging.overdueCount ?? 0} 张）
                      </div>
                    ) : null}
                  </div>
                </section>

                <div className="grid grid--2" style={{ marginTop: 14 }}>
                  <section className="card">
                    <div className="card__head">
                      <div>
                        <h2 className="card__title">销售订单状态分布</h2>
                        <p className="card__sub">全部销售订单（含草稿/取消），仅代表订单金额</p>
                      </div>
                    </div>
                    <div className="card__body">
                      {salesByStatus.length === 0 ? (
                        <div className="empty-inline">暂无销售订单数据</div>
                      ) : (
                        <DataTable
                          columns={[
                            { key: "status", header: "状态", sortValue: (r) => r.status, render: (r) => <span className="badge badge--neutral">{r.status}</span> },
                            { key: "count", header: "订单数", align: "right", sortValue: (r) => r.count },
                            { key: "total", header: "订单金额", align: "right", sortValue: (r) => r.total, render: (r) => money(r.total) },
                          ]}
                          rows={salesByStatus}
                          getKey={(r) => r.status}
                          pageSize={10}
                        />
                      )}
                      <NoteLine label="口径" text={overview?.note ?? "salesByStatus 为全部销售订单状态分布（含草稿/取消）。"} />
                    </div>
                  </section>

                  <section className="card">
                    <div className="card__head">
                      <div>
                        <h2 className="card__title">Top 5 客户</h2>
                        <p className="card__sub">按非取消销售订单金额汇总</p>
                      </div>
                    </div>
                    <div className="card__body">
                      {topCustomers.length === 0 ? (
                        <div className="empty-inline">暂无客户订单数据</div>
                      ) : (
                        <DataTable
                          columns={topCustomersCols}
                          rows={topCustomers}
                          getKey={(r) => r.name}
                          pageSize={10}
                        />
                      )}
                      <NoteLine label="口径" text="topCustomers 仅统计非取消订单的 total_cents，与「确认收入」口径不同。" />
                    </div>
                  </section>
                </div>

                <section className="card" style={{ marginTop: 14 }}>
                  <div className="card__head">
                    <div>
                      <h2 className="card__title">Top 5 产品（确认收入口径）</h2>
                      <p className="card__sub">仅统计 confirmed / fulfilled / invoiced 订单行</p>
                    </div>
                  </div>
                  <div className="card__body">
                    {topProducts.length === 0 ? (
                      <div className="empty-inline">暂无已确认口径的订单行</div>
                    ) : (
                      <DataTable columns={topProductsCols} rows={topProducts} getKey={(r) => r.sku} pageSize={10} />
                    )}
                  </div>
                </section>

                {orderedByStatus.length > 0 ? (
                  <section className="card" style={{ marginTop: 14 }}>
                    <div className="card__head">
                      <div>
                        <h2 className="card__title">期间内订单金额（按状态）</h2>
                        <p className="card__sub">「订单金额（非收入）」的构成</p>
                      </div>
                    </div>
                    <div className="card__body">
                      <div className="dt__scroll">
                        <table className="dt__table">
                          <thead>
                            <tr><th>状态</th><th style={{ textAlign: "right" }}>订单数</th><th style={{ textAlign: "right" }}>订单金额</th></tr>
                          </thead>
                          <tbody>
                            {orderedByStatus.map((o) => (
                              <tr key={o.status}>
                                <td><span className="badge badge--neutral">{o.status}</span></td>
                                <td className="dt__num">{o.count}</td>
                                <td className="dt__num">{money(o.amount)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <NoteLine label="口径" text={d?.revenueOrderedNote ?? "全部非取消销售订单 total_cents，仅代表订单金额，不等于已确认收入。"} />
                    </div>
                  </section>
                ) : null}
              </>
            ) : null}

            {/* ================================================ 利润表 ==== */}
            {tab === "income" ? (
              <StatementBlock
                loading={tabLoading}
                error={tabError}
                onRetry={refresh}
                statement={income}
                emptyText="利润表暂无数据"
                footer={
                  income ? (
                    <>
                      {income.grossProfit || typeof income.grossMarginPct === "number" ? (
                        <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>
                          毛利率 <b>{pct(income.grossMarginPct ?? income.grossProfit?.marginPct ?? 0)}</b>
                          {income.grossProfit ? ` · 毛利 ${money(income.grossProfit.value)}` : ""}
                        </div>
                      ) : null}
                      {income.expensesByCategory && income.expensesByCategory.length > 0 ? (
                        <div className="dt__scroll" style={{ marginTop: 10 }}>
                          <table className="dt__table">
                            <thead><tr><th>费用类别</th><th style={{ textAlign: "right" }}>金额</th></tr></thead>
                            <tbody>
                              {income.expensesByCategory.map((c) => (
                                <tr key={c.category}>
                                  <td>{c.category}</td>
                                  <td className="dt__num">{money(c.amount)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : null}
                    </>
                  ) : null
                }
              />
            ) : null}

            {/* ============================================ 资产负债表 ==== */}
            {tab === "balance" ? (
              <StateBlock loading={tabLoading && !balance} error={tabError ?? (!balance ? "正在加载资产负债表…" : null)} onRetry={refresh}>
                {balance ? (
                  <div className="grid grid--2">
                    <section className="card">
                      <div className="card__head">
                        <div>
                          <h2 className="card__title">{balance.statement ?? balance.title ?? "资产负债表（简化口径）"}</h2>
                          <p className="card__sub">截至 {balance.asOf ?? applied.to}</p>
                        </div>
                      </div>
                      <div className="card__body">
                        <dl className="kv" style={{ gridTemplateColumns: "150px 1fr" }}>
                          <dt>现金（简化推算）</dt><dd>{money(balance.assets?.cash.value ?? 0)}</dd>
                          <dt>应收账款</dt><dd>{money(balance.assets?.receivables.value ?? 0)}</dd>
                          <dt>存货价值</dt><dd>{money(balance.assets?.inventory.value ?? 0)}</dd>
                          <dt><b>资产合计</b></dt><dd><b>{money(balance.assets?.total ?? 0)}</b></dd>
                          <dt>应付账款</dt><dd>{money(balance.liabilities?.payables.value ?? 0)}</dd>
                          <dt><b>负债合计</b></dt><dd><b>{money(balance.liabilities?.total ?? 0)}</b></dd>
                          <dt>留存收益（推算）</dt><dd>{money(balance.equity?.retainedEarnings.value ?? 0)}</dd>
                          <dt><b>所有者权益合计</b></dt><dd><b>{money(balance.equity?.total ?? 0)}</b></dd>
                        </dl>
                        {balance.summary ? (
                          <div className={`callout callout--${balance.summary.balanced ? "success" : "warning"}`} style={{ marginTop: 10 }}>
                            <Info size={13} />
                            <div>
                              资产合计 {money(balance.summary.totalAssets)} · 负债合计 {money(balance.summary.totalLiabilities)} · 权益合计 {money(balance.summary.totalEquity)} ·
                              {balance.summary.balanced ? " 资产 = 负债 + 权益，试算平衡" : " 试算不平衡（差异来自四舍五入或口径）"}
                            </div>
                          </div>
                        ) : null}
                        <NoteLine label="现金" text={balance.assets?.cash.note} />
                        <NoteLine label="应收账款" text={balance.assets?.receivables.note} />
                        <NoteLine label="存货价值" text={balance.assets?.inventory.note} />
                        <NoteLine label="资产合计" text={balance.assets?.note} />
                        <NoteLine label="应付账款" text={balance.liabilities?.payables.note} />
                        <NoteLine label="留存收益" text={balance.equity?.retainedEarnings.note} />
                        <NoteLine label="报表口径" text={balance.note} />
                      </div>
                    </section>
                    <section className="card">
                      <div className="card__head">
                        <div>
                          <h2 className="card__title">报表说明</h2>
                          <p className="card__sub">这是简化管理层口径视图，<b>不是法定资产负债表</b></p>
                        </div>
                      </div>
                      <div className="card__body">
                        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.7, color: "var(--text-secondary)" }}>
                          <li>现金 = 累计发票已收款 − 累计费用支出（简化推算）</li>
                          <li>应收账款 = 未结发票未收余额；<b>不是现金</b></li>
                          <li>存货 = 库存数量 × 产品当前成本价估算</li>
                          <li>应付账款 = 已下单未收货采购单金额</li>
                          <li>留存收益 = 资产 − 负债（推算，非逐期滚算）</li>
                          <li>不含税费、预收预付、固定资产、折旧摊销、其他应收应付</li>
                        </ul>
                        <NoteLine label="报表口径" text={balance.note} />
                        {balance.generatedAt ? (
                          <div className="muted" style={{ fontSize: 11, marginTop: 8 }}>生成于 {fmtTime(balance.generatedAt)}</div>
                        ) : null}
                      </div>
                    </section>
                  </div>
                ) : null}
              </StateBlock>
            ) : null}

            {/* ============================================ 现金流量表 ==== */}
            {tab === "cash" ? (
              <StateBlock loading={tabLoading && !cash} error={tabError ?? (!cash ? "正在加载现金流量表…" : null)} onRetry={refresh}>
                {cash ? (
                  <div className="grid grid--2">
                    <section className="card">
                      <div className="card__head">
                        <div>
                          <h2 className="card__title">{cash.statement ?? cash.title ?? "现金流量表（简化口径）"}</h2>
                          <p className="card__sub">期间 {applied.from} ~ {applied.to}</p>
                        </div>
                      </div>
                      <div className="card__body">
                        <dl className="kv" style={{ gridTemplateColumns: "160px 1fr" }}>
                          <dt>经营活动现金流入</dt><dd>{money(cash.operating?.inflow.value ?? 0)}</dd>
                          <dt>经营活动现金流出</dt><dd>{money(cash.operating?.outflow.value ?? 0)}</dd>
                          <dt><b>经营活动净额</b></dt><dd><b>{money(cash.operating?.net ?? cash.net ?? 0)}</b></dd>
                          <dt><b>现金净额</b></dt>
                          <dd style={{ color: (cash.net ?? 0) < 0 ? "var(--danger)" : undefined }}>
                            <b>{money(cash.net ?? cash.operating?.net ?? 0)}</b>
                          </dd>
                        </dl>
                        <NoteLine label="经营活动" text={cash.operating?.note} />
                        <NoteLine label="现金流入" text={cash.operating?.inflow.note} />
                        <NoteLine label="现金流出" text={cash.operating?.outflow.note} />
                        <NoteLine label="报表口径" text={cash.note} />
                      </div>
                    </section>
                    <section className="card">
                      <div className="card__head">
                        <div>
                          <h2 className="card__title">未包含项目</h2>
                          <p className="card__sub">本表为简化现金收付口径，<b>不是完整现金流量表</b></p>
                        </div>
                      </div>
                      <div className="card__body">
                        {(cash.notIncluded ?? []).length === 0 ? (
                          <div className="empty-inline">无</div>
                        ) : (
                          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.7, color: "var(--text-secondary)" }}>
                            {(cash.notIncluded ?? []).map((x) => (
                              <li key={x}>{x}</li>
                            ))}
                          </ul>
                        )}
                        <NoteLine label="报表口径" text={cash.note} />
                        {cash.generatedAt ? (
                          <div className="muted" style={{ fontSize: 11, marginTop: 8 }}>生成于 {fmtTime(cash.generatedAt)}</div>
                        ) : null}
                      </div>
                    </section>
                  </div>
                ) : null}
              </StateBlock>
            ) : null}

            {/* ----------------------------------------- notImplemented ---- */}
            {overview && overview.notImplemented && overview.notImplemented.length > 0 ? (
              <div className="callout callout--info" style={{ marginTop: 14 }}>
                <Info size={13} />
                <div>
                  暂未实现的报表能力：
                  {overview.notImplemented.map((x) => (
                    <span key={x} className="badge badge--neutral" style={{ marginLeft: 6 }}>{x}</span>
                  ))}
                </div>
              </div>
            ) : null}
          </>
        ) : null}
      </StateBlock>
    </>
  );
}

// ------------------------------------------------------- statement block ----

function StatementBlock({
  loading, error, onRetry, statement, emptyText, footer,
}: {
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  statement: StatementView | null;
  emptyText: string;
  footer?: ReactNode;
}) {
  if (loading && !statement) return <LoadingBlock text="正在加载报表…" />;
  if (error && !statement) return <ErrorBlock message={error} onRetry={onRetry} />;
  if (!statement || (statement.lines ?? []).length === 0) {
    return (
      <section className="card">
        <div className="card__body"><div className="empty-inline">{emptyText}</div></div>
      </section>
    );
  }
  const total = statement.total ?? (statement.lines ?? []).reduce((a, l) => a + Number(l.value ?? 0), 0);
  return (
    <section className="card">
      <div className="card__head">
        <div>
          <h2 className="card__title">
            <FileText size={13} style={{ verticalAlign: "-2px", marginRight: 6 }} />
            {statement.statement ?? statement.title ?? "报表"}
          </h2>
          <p className="card__sub">
            利润表为简化管理口径，非法定财务报表；每行均附计算口径
          </p>
        </div>
        {statement.generatedAt ? (
          <span className="muted" style={{ fontSize: 11, marginLeft: "auto" }}>生成于 {fmtTime(statement.generatedAt)}</span>
        ) : null}
      </div>
      <div className="card__body">
        <div className="dt__scroll">
          <table className="dt__table">
            <thead>
              <tr>
                <th>项目</th>
                <th style={{ textAlign: "right" }}>金额</th>
                <th>计算口径</th>
              </tr>
            </thead>
            <tbody>
              {(statement.lines ?? []).map((l, i) => (
                <tr key={`${l.label}-${i}`}>
                  <td style={{ fontWeight: 500 }}>{l.label}</td>
                  <td className="dt__num">{money(l.value)}</td>
                  <td className="muted" style={{ fontSize: 11, lineHeight: 1.5 }}>{l.note ?? "—"}</td>
                </tr>
              ))}
              <tr>
                <td style={{ fontWeight: 650 }}>合计</td>
                <td className="dt__num" style={{ fontWeight: 650 }}>{money(total)}</td>
                <td className="muted" style={{ fontSize: 11 }}>各项金额汇总（仅作参考，指标间存在加减关系）</td>
              </tr>
            </tbody>
          </table>
        </div>
        {footer}
        <NoteLine label="报表口径" text={statement.note} />
      </div>
    </section>
  );
}
