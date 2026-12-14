import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, Boxes, CircleAlert, Loader2, Plus, RefreshCw, ShoppingCart, Sparkles, Truck, Users, Wallet } from "lucide-react";
import {
  financeApi, inventoryApi, partyApi, productApi, purchasingApi, salesApi,
} from "../../lib/api";
import type {
  Customer, FinanceResponse, InventoryItem, InventoryResponse, Invoice, OrderLine, Party,
  Product, PurchaseOrder, PurchaseOrderList, SalesOrder, SalesOrderList, StockMovement, Supplier,
  Warehouse,
} from "../../lib/api";
import { ApiError } from "../../lib/http";
import { Column, DataTable, Drawer, FilterBar, Modal, ProgressBar, Tabs } from "../../components/ui/DataTable";
import { KpiCard, PendingBadge, StatusBadge } from "../../components/ui/Widgets";

const money = (n: number) => `¥${n.toLocaleString("en-US")}`;
const wan = (n: number) => `¥${(n / 10000).toFixed(1)} 万`;
const compact = (n: number) => (Math.abs(n) >= 10000 ? wan(n) : money(n));

/** Every "now"/"today" running through this file goes through `Date.now()` so
 *  date buckets, overdue days and default due dates are always consistent. */
const dayStr = (d: Date) => d.toISOString().slice(0, 10);
const todayStr = () => dayStr(new Date(Date.now()));
const defaultDueDate = (days = 30) => dayStr(new Date(Date.now() + days * 86400000));
const isoLocal = (s?: string | null) => (s ? s.slice(0, 10) + " " + s.slice(11, 16) : "—");

/** Signed timeline of a date string relative to today (negative = in the past). */
function daysFromToday(iso: string): number {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`).getTime();
  const t = new Date(`${todayStr()}T00:00:00Z`).getTime();
  return Math.round((d - t) / 86400000);
}

/** Overdue days of an invoice (0 when not yet due or fully paid). */
function overdueDays(inv: Invoice): number {
  if (inv.status === "paid") return 0;
  const due = inv.dueDate || "";
  if (!due) return 0;
  const stillDue = inv.outstanding > 0 || inv.paid < inv.amount;
  if (!stillDue) return 0;
  const diff = daysFromToday(due);
  return diff < 0 ? -diff : 0;
}

function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return "当前角色无权执行该操作（权限不足）";
    return e.message || "请求失败";
  }
  if (e instanceof Error) return e.message || "请求失败";
  return "未知错误";
}

// ---------------------------------------------------------- data + state --

interface AsyncState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

/** Minimal local fetch state (no shared store): loading / data / error + reload. */
function useAsync<T>(loader: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(loader, deps);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      // Always resolve through Promise.resolve so a loader that returns a plain
      // value / null never leaves `data` holding a thenable during the tick.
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

// ------------------------------------------------------------ primitives --

function ModuleHead({
  title,
  sub,
  onAsk,
  askLabel,
  action,
}: {
  title: string;
  sub: string;
  onAsk?: () => void;
  askLabel?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="page-head">
      <div>
        <h1 className="page-title">{title}</h1>
        <p className="page-sub">{sub}</p>
      </div>
      <div className="page-actions">
        {onAsk ? (
          <button className="btn" onClick={onAsk}>
            <Sparkles size={13} /> {askLabel ?? "AI 分析"}
          </button>
        ) : null}
        {action}
      </div>
    </div>
  );
}

/** Loading / error / empty block shared by every page. */
function StateBlock({
  loading,
  error,
  onRetry,
  children,
}: {
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  children: React.ReactNode;
}) {
  if (loading) {
    return (
      <div className="empty-inline state-block" role="status">
        <Loader2 size={16} className="spin" style={{ display: "inline", verticalAlign: "-3px", marginRight: 6 }} />
        正在加载…
      </div>
    );
  }
  if (error) {
    return (
      <div className="empty-block state-block" role="alert">
        <div className="empty-block__icon"><CircleAlert size={20} /></div>
        <h3>加载失败</h3>
        <p>{error}</p>
        <button className="btn btn--sm" onClick={onRetry}>
          <RefreshCw size={12} /> 重试
        </button>
      </div>
    );
  }
  return <>{children}</>;
}

/** Table shell: renders loading / error inline in the card body. */
function TableShell({
  loading,
  error,
  onRetry,
  children,
}: {
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  children: React.ReactNode;
}) {
  if (loading) {
    return (
      <div className="empty-inline state-block" role="status">
        <Loader2 size={16} className="spin" style={{ display: "inline", verticalAlign: "-3px", marginRight: 6 }} />
        正在加载…
      </div>
    );
  }
  if (error) {
    return (
      <div className="empty-block state-block" role="alert">
        <div className="empty-block__icon"><CircleAlert size={20} /></div>
        <h3>加载失败</h3>
        <p>{error}</p>
        <button className="btn btn--sm" onClick={onRetry}>
          <RefreshCw size={12} /> 重试
        </button>
      </div>
    );
  }
  return <>{children}</>;
}

function ConfirmModal({
  open,
  title,
  confirmLabel,
  busy,
  onClose,
  onConfirm,
  children,
}: {
  open: boolean;
  title: string;
  confirmLabel: string;
  busy?: boolean;
  onClose: () => void;
  onConfirm: () => void;
  children: React.ReactNode;
}) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onClose}
      tone="warning"
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>取消</button>
          <button className="btn btn--primary" onClick={onConfirm} disabled={busy}>
            {busy ? <Loader2 size={13} className="spin" /> : null} {busy ? "处理中…" : confirmLabel}
          </button>
        </>
      }
    >
      {children}
    </Modal>
  );
}

// ================================================================== FINANCE ==

type InvoiceBadge = "paid" | "overdue" | "partial" | "open";

function invoiceBadge(inv: Invoice): { label: string; tone: InvoiceBadge } {
  if (inv.status === "paid") return { label: "已收款", tone: "paid" };
  if (overdueDays(inv) > 0) return { label: "逾期", tone: "overdue" };
  if (inv.paid > 0) return { label: "部分收款", tone: "partial" };
  return { label: "未结", tone: "open" };
}

function invoiceStatusFilter(inv: Invoice): InvoiceBadge {
  return invoiceBadge(inv).tone;
}

export function FinancePage({
  onAsk,
  onNotify,
  tenantId,
}: {
  onAsk?: (q: string) => void;
  onNotify?: (text: string, tone: "info" | "success" | "warning" | "danger") => void;
  tenantId?: string;
}) {
  void tenantId;
  const ask = onAsk ?? (() => {});
  const { notify, node: noticeNode } = useNotifier(onNotify);

  const [tab, setTab] = useState("overview");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [selected, setSelected] = useState<Invoice | null>(null);
  const [payTarget, setPayTarget] = useState<Invoice | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [newInvoiceOpen, setNewInvoiceOpen] = useState(false);
  const [newExpenseOpen, setNewExpenseOpen] = useState(false);

  // create-invoice form
  const [invCustomer, setInvCustomer] = useState("");
  const [invAmount, setInvAmount] = useState("");
  const [invDue, setInvDue] = useState(defaultDueDate(30));
  const [invRef, setInvRef] = useState("");
  const [invError, setInvError] = useState("");

  // create-expense form
  const [expCategory, setExpCategory] = useState("");
  const [expAmount, setExpAmount] = useState("");
  const [expNote, setExpNote] = useState("");
  const [expDate, setExpDate] = useState(todayStr());
  const [expError, setExpError] = useState("");

  const fin = useAsync<FinanceResponse>(() => financeApi.get(), []);
  const customers = useAsync<{ customers: Customer[] }>(() => partyApi.customers(), []);

  const f = fin.data;
  const invoices = f?.invoices ?? [];
  const expenses = f?.expenses ?? [];

  const visibleInvoices = useMemo(
    () =>
      invoices.filter((i) => {
        if (status && invoiceStatusFilter(i) !== status) return false;
        if (q) {
          const hay = `${i.number} ${i.customerName ?? ""} ${i.reference ?? ""}`.toLowerCase();
          if (!hay.includes(q.toLowerCase())) return false;
        }
        return true;
      }),
    [invoices, q, status],
  );

  const openInvoices = invoices.filter((i) => i.status !== "paid").length;

  const cols: Column<Invoice>[] = [
    { key: "number", header: "单据编号", sortValue: (r) => r.number, render: (r) => <span className="mono">{r.number}</span> },
    { key: "customerName", header: "客户", sortValue: (r) => r.customerName ?? "" },
    { key: "amount", header: "金额", align: "right", sortValue: (r) => r.amount, render: (r) => money(r.amount) },
    { key: "outstanding", header: "未收", align: "right", sortValue: (r) => r.outstanding, render: (r) => (r.outstanding > 0 ? money(r.outstanding) : "—") },
    {
      key: "dueDate", header: "到期日", sortValue: (r) => r.dueDate,
      render: (r) => <span className="mono" style={{ color: overdueDays(r) > 0 ? "var(--danger)" : undefined }}>{r.dueDate || "—"}</span>,
    },
    {
      key: "status", header: "状态",
      render: (r) => {
        const b = invoiceBadge(r);
        return <StatusBadge status={b.tone} label={b.label} />;
      },
    },
    {
      key: "daysOverdue", header: "逾期天数", align: "right", sortValue: (r) => overdueDays(r),
      render: (r) => (overdueDays(r) > 0 ? <span style={{ color: "var(--danger)" }}>{overdueDays(r)}</span> : "—"),
    },
    {
      key: "actions", header: "操作",
      render: (r) =>
        r.status === "paid" ? (
          <span className="muted" style={{ fontSize: 11.5 }}>已结清</span>
        ) : (
          <button
            className="btn btn--sm"
            onClick={(e) => {
              e.stopPropagation();
              setPayTarget(r);
              setPayAmount(String(r.outstanding));
            }}
          >
            收款登记
          </button>
        ),
    },
  ];

  const openPay = (inv: Invoice) => {
    setPayTarget(inv);
    setPayAmount(String(inv.outstanding));
  };

  const submitPay = async () => {
    if (!payTarget) return;
    const amt = Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      notify("请输入大于 0 的收款金额", "warning");
      return;
    }
    setBusy(true);
    try {
      const res = await financeApi.payInvoice(payTarget.id, amt);
      notify(`已登记收款 ${money(amt)}（${payTarget.number}，状态：${res.invoice.status}）`, "success");
      setPayTarget(null);
      await fin.reload();
    } catch (e) {
      notify(`收款登记失败：${errorMessage(e)}`, "danger");
    } finally {
      setBusy(false);
    }
  };

  const submitInvoice = async () => {
    setInvError("");
    if (!invCustomer) return setInvError("请选择客户");
    const amt = Number(invAmount);
    if (!Number.isFinite(amt) || amt <= 0) return setInvError("请输入大于 0 的金额");
    setBusy(true);
    try {
      const res = await financeApi.createInvoice({
        customerId: invCustomer,
        amount: amt,
        dueDate: invDue || undefined,
        reference: invRef.trim() || undefined,
      });
      notify(`已创建发票 ${res.invoice.number}（${money(res.invoice.amount)} · 到期 ${res.invoice.dueDate}）`, "success");
      setNewInvoiceOpen(false);
      setInvCustomer("");
      setInvAmount("");
      setInvDue(defaultDueDate(30));
      setInvRef("");
      setTab("ar");
      await fin.reload();
    } catch (e) {
      setInvError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const submitExpense = async () => {
    setExpError("");
    if (!expCategory.trim()) return setExpError("请输入费用科目");
    const amt = Number(expAmount);
    if (!Number.isFinite(amt) || amt <= 0) return setExpError("请输入大于 0 的金额");
    setBusy(true);
    try {
      await financeApi.createExpense({
        category: expCategory.trim(),
        amount: amt,
        note: expNote.trim() || undefined,
        occurredOn: expDate || undefined,
      });
      notify(`已登记费用：${expCategory.trim()} ${money(amt)}`, "success");
      setNewExpenseOpen(false);
      setExpCategory("");
      setExpAmount("");
      setExpNote("");
      setExpDate(todayStr());
      setTab("expense");
      await fin.reload();
    } catch (e) {
      setExpError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const aging = f?.aging ?? [];
  const agingMax = Math.max(...aging.map((b) => b.amount), 1);
  const expensesByCat = f?.expenseByCategory ?? [];

  return (
    <>
      <ModuleHead
        title="财务管理"
        sub="应收、应付与费用"
        onAsk={() => ask("分析最近的应收账款风险。")}
        askLabel="分析应收风险"
        action={
          <>
            <button className="btn" onClick={() => setNewExpenseOpen(true)}>
              <Plus size={13} /> 登记费用
            </button>
            <button className="btn btn--primary" onClick={() => setNewInvoiceOpen(true)}>
              <Plus size={13} /> 新建发票
            </button>
          </>
        }
      />
      {noticeNode}

      <StateBlock loading={fin.loading && !f} error={!f ? fin.error : null} onRetry={() => void fin.reload()}>
        {f ? (
          <>
            <div className="kpi-grid">
              <KpiCard
                label="应收账款" value={wan(f.arTotal)} icon={<Wallet size={13} />}
                hint={`未结发票 ${openInvoices} 张`} tone={f.overdueTotal > 0 ? "warning" : "default"}
              />
              <KpiCard
                label="逾期应收" value={wan(f.overdueTotal)} icon={<Wallet size={13} />}
                hint={`${f.overdueCount} 张已逾期`} tone={f.overdueTotal > 0 ? "danger" : "default"}
              />
              <KpiCard label="应付账款" value={wan(f.apTotal)} icon={<Wallet size={13} />} hint="未结采购单金额" />
              <KpiCard label="费用合计" value={wan(f.expenseTotal)} icon={<Wallet size={13} />} hint={`${expenses.length} 笔记录`} />
            </div>

            <div style={{ marginTop: 16 }}>
              <Tabs
                tabs={[
                  { id: "overview", label: "概览" },
                  { id: "ar", label: "应收账款", count: openInvoices },
                  { id: "expense", label: "费用管理", count: expenses.length },
                  { id: "reports", label: "财务报表" },
                ]}
                value={tab}
                onChange={setTab}
              />
            </div>

            {tab === "overview" ? (
              <div className="grid grid--2" style={{ marginTop: 14 }}>
                <section className="card">
                  <div className="card__head">
                    <h2 className="card__title">应收账龄</h2>
                    <span className="card__sub">按未收余额（含已逾期）</span>
                  </div>
                  <div className="card__body">
                    {aging.length === 0 ? (
                      <div className="empty-inline">暂无账龄数据</div>
                    ) : (
                      aging.map((b) => (
                        <div className="aging-row" key={b.label}>
                          <span className="aging-row__label">{b.label}</span>
                          <div className="aging-row__bar">
                            <ProgressBar
                              value={(b.amount / agingMax) * 100}
                              tone={
                                b.label.includes("60") || b.label.includes("90")
                                  ? "danger"
                                  : b.label === "未到期"
                                    ? "accent"
                                    : b.amount > 0
                                      ? "warning"
                                      : "accent"
                              }
                            />
                          </div>
                          <span className="aging-row__amt mono">{wan(b.amount)}</span>
                          <span className="muted" style={{ fontSize: 11 }}>{b.amount > 0 ? "有余额" : "—"}</span>
                        </div>
                      ))
                    )}
                    <div className="callout callout--info">
                      <Wallet size={13} />
                      <div>账龄按发票到期日与未收余额计算；现金流水明细需接入总账系统，当前未接入。</div>
                    </div>
                  </div>
                </section>

                <section className="card">
                  <div className="card__head">
                    <h2 className="card__title">费用科目分布</h2>
                    <span className="card__sub">按已登记费用合计</span>
                  </div>
                  <div className="card__body">
                    {expensesByCat.length === 0 ? (
                      <div className="empty-inline">暂无费用记录</div>
                    ) : (
                      expensesByCat.map((c) => {
                        const max = Math.max(...expensesByCat.map((x) => x.amount), 1);
                        return (
                          <div className="metric-row" key={c.category}>
                            <div className="metric-row__top">
                              <span>{c.category}</span>
                              <span className="mono">{money(c.amount)}</span>
                            </div>
                            <ProgressBar value={(c.amount / max) * 100} tone={c.amount === max ? "warning" : "accent"} />
                          </div>
                        );
                      })
                    )}
                    <button className="btn btn--sm" style={{ marginTop: 10 }} onClick={() => setNewExpenseOpen(true)}>
                      <Plus size={12} /> 登记费用
                    </button>
                  </div>
                </section>
              </div>
            ) : null}

            {tab === "ar" ? (
              <section className="card" style={{ marginTop: 14 }}>
                <div className="card__body">
                  <FilterBar
                    query={q}
                    onQuery={setQ}
                    placeholder="搜索单据或客户…"
                    values={{ status }}
                    onFilterChange={(_, v) => setStatus(v)}
                    filters={[{
                      id: "status", label: "状态",
                      options: [
                        { value: "open", label: "未结" },
                        { value: "overdue", label: "逾期" },
                        { value: "partial", label: "部分收款" },
                        { value: "paid", label: "已收款" },
                      ],
                    }]}
                    actions={
                      <button className="btn btn--primary btn--sm" onClick={() => setNewInvoiceOpen(true)}>
                        <Plus size={12} /> 新建发票
                      </button>
                    }
                  />
                  <DataTable
                    columns={cols}
                    rows={visibleInvoices}
                    getKey={(r) => r.id}
                    onRowClick={setSelected}
                    emptyText={
                      q || status
                        ? "没有符合条件的发票"
                        : "还没有发票，点击“新建发票”录入第一张"
                    }
                  />
                </div>
              </section>
            ) : null}

            {tab === "expense" ? (
              <section className="card" style={{ marginTop: 14 }}>
                <div className="card__head">
                  <h2 className="card__title">费用明细</h2>
                  <button className="btn btn--sm" style={{ marginLeft: "auto" }} onClick={() => setNewExpenseOpen(true)}>
                    <Plus size={12} /> 登记费用
                  </button>
                </div>
                <div className="card__body">
                  {expenses.length === 0 ? (
                    <div className="empty-inline">暂无费用记录，点击“登记费用”添加第一笔</div>
                  ) : (
                    <div className="dt__scroll">
                      <table className="dt__table">
                        <thead><tr><th>科目</th><th>金额</th><th>发生日期</th><th>备注</th></tr></thead>
                        <tbody>
                          {expenses.map((e) => (
                            <tr key={e.id}>
                              <td>{e.category}</td>
                              <td className="dt__num">{money(e.amount)}</td>
                              <td className="mono">{e.occurredOn}</td>
                              <td className="muted">{e.note || "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </section>
            ) : null}

            {tab === "reports" ? (
              <section className="card" style={{ marginTop: 14 }}>
                <div className="card__body">
                  <div className="empty-block">
                    <div className="empty-block__icon"><Wallet size={20} /></div>
                    <h3>财务报表</h3>
                    <p>
                      利润表 / 资产负债表等财务报表<PendingBadge text="待接入" />：当前后端仅提供应收、应付与费用汇总。
                    </p>
                  </div>
                </div>
              </section>
            ) : null}
          </>
        ) : null}
      </StateBlock>

      {/* Invoice detail drawer — real data only, no fake "查看完整单据" action. */}
      <Drawer
        open={Boolean(selected)}
        title={selected ? `发票 ${selected.number}` : ""}
        subtitle={selected?.customerName ?? ""}
        onClose={() => setSelected(null)}
        footer={
          selected ? (
            <>
              <button className="btn" onClick={() => setSelected(null)}>关闭</button>
              {selected.status !== "paid" ? (
                <button className="btn btn--primary" onClick={() => { openPay(selected); setSelected(null); }}>
                  收款登记
                </button>
              ) : null}
            </>
          ) : null
        }
      >
        {selected ? (
          <div className="stack" style={{ gap: 12 }}>
            <div className="row" style={{ gap: 8 }}>
              {(() => {
                const b = invoiceBadge(selected);
                return <StatusBadge status={b.tone} label={b.label} />;
              })()}
              <span className="muted mono" style={{ fontSize: 11 }}>{selected.number}</span>
            </div>
            <dl className="kv">
              <dt>单据编号</dt><dd className="mono">{selected.number}</dd>
              <dt>客户</dt><dd>{selected.customerName ?? selected.customerId}</dd>
              <dt>发票金额</dt><dd>{money(selected.amount)}</dd>
              <dt>已收金额</dt><dd>{money(selected.paid)}</dd>
              <dt>未收余额</dt><dd style={{ color: selected.outstanding > 0 ? "var(--danger)" : undefined }}>{money(selected.outstanding)}</dd>
              <dt>到期日</dt><dd className="mono">{selected.dueDate}</dd>
              <dt>逾期天数</dt><dd>{overdueDays(selected) > 0 ? `${overdueDays(selected)} 天` : "未逾期"}</dd>
              <dt>关联单据</dt><dd className="mono">{selected.reference || "—"}</dd>
              <dt>创建时间</dt><dd className="mono">{isoLocal(selected.createdAt)}</dd>
            </dl>
            {selected.status === "paid" ? (
              <div className="callout callout--success">
                <Wallet size={13} />
                <div>该发票已全额收款。</div>
              </div>
            ) : null}
          </div>
        ) : null}
      </Drawer>

      {/* Payment confirmation + amount */}
      <ConfirmModal
        open={Boolean(payTarget)}
        title="确认登记收款"
        confirmLabel="确认收款"
        busy={busy}
        onClose={() => setPayTarget(null)}
        onConfirm={() => void submitPay()}
      >
        {payTarget ? (
          <div className="stack" style={{ gap: 12 }}>
            <div className="confirm-params">
              <div className="confirm-params__row"><span className="muted">发票</span><span className="mono">{payTarget.number}</span></div>
              <div className="confirm-params__row"><span className="muted">客户</span><span>{payTarget.customerName ?? "—"}</span></div>
              <div className="confirm-params__row"><span className="muted">应收余额</span><span>{money(payTarget.outstanding)}</span></div>
            </div>
            <label className="field">
              <span className="field__label">本次收款金额（元）</span>
              <input
                className="input"
                type="number"
                min={0}
                step="0.01"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                aria-label="本次收款金额"
              />
            </label>
            <div className="callout callout--warning">
              <CircleAlert size={13} />
              <div>确认后将写入后端并记录审计日志，该操作不可撤销。</div>
            </div>
          </div>
        ) : null}
      </ConfirmModal>

      {/* Create invoice */}
      <Modal
        open={newInvoiceOpen}
        title="新建发票"
        onClose={() => setNewInvoiceOpen(false)}
        footer={
          <>
            <button className="btn" onClick={() => setNewInvoiceOpen(false)} disabled={busy}>取消</button>
            <button className="btn btn--primary" onClick={() => void submitInvoice()} disabled={busy}>
              {busy ? <Loader2 size={13} className="spin" /> : null} 创建发票
            </button>
          </>
        }
      >
        <div className="stack" style={{ gap: 12 }}>
          {customers.error ? (
            <div className="callout callout--danger"><CircleAlert size={13} /><div>客户列表加载失败：{customers.error}</div></div>
          ) : null}
          <label className="field">
            <span className="field__label">客户</span>
            <select className="input" value={invCustomer} onChange={(e) => setInvCustomer(e.target.value)} aria-label="客户">
              <option value="">请选择客户…</option>
              {(customers.data?.customers ?? []).map((c) => (
                <option key={c.id} value={c.id}>{c.name}（{c.code}）</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">金额（元）</span>
            <input className="input" type="number" min={0} step="0.01" value={invAmount} onChange={(e) => setInvAmount(e.target.value)} aria-label="发票金额" placeholder="例如 50000" />
          </label>
          <label className="field">
            <span className="field__label">到期日</span>
            <input className="input" type="date" value={invDue} onChange={(e) => setInvDue(e.target.value)} aria-label="到期日" />
          </label>
          <label className="field">
            <span className="field__label">关联单据（可选）</span>
            <input className="input" value={invRef} onChange={(e) => setInvRef(e.target.value)} aria-label="关联单据" placeholder="例如 SO-2026-0001" />
          </label>
          {invError ? <div className="callout callout--danger" role="alert"><CircleAlert size={13} /><div>{invError}</div></div> : null}
        </div>
      </Modal>

      {/* Create expense */}
      <Modal
        open={newExpenseOpen}
        title="登记费用"
        onClose={() => setNewExpenseOpen(false)}
        footer={
          <>
            <button className="btn" onClick={() => setNewExpenseOpen(false)} disabled={busy}>取消</button>
            <button className="btn btn--primary" onClick={() => void submitExpense()} disabled={busy}>
              {busy ? <Loader2 size={13} className="spin" /> : null} 保存费用
            </button>
          </>
        }
      >
        <div className="stack" style={{ gap: 12 }}>
          <label className="field">
            <span className="field__label">费用科目</span>
            <input className="input" value={expCategory} onChange={(e) => setExpCategory(e.target.value)} aria-label="费用科目" placeholder="例如 物流 / 人力 / 设备维护" />
          </label>
          <label className="field">
            <span className="field__label">金额（元）</span>
            <input className="input" type="number" min={0} step="0.01" value={expAmount} onChange={(e) => setExpAmount(e.target.value)} aria-label="费用金额" placeholder="例如 8600" />
          </label>
          <label className="field">
            <span className="field__label">发生日期</span>
            <input className="input" type="date" value={expDate} onChange={(e) => setExpDate(e.target.value)} aria-label="发生日期" />
          </label>
          <label className="field">
            <span className="field__label">备注（可选）</span>
            <input className="input" value={expNote} onChange={(e) => setExpNote(e.target.value)} aria-label="费用备注" placeholder="例如 华东仓干线运输" />
          </label>
          {expError ? <div className="callout callout--danger" role="alert"><CircleAlert size={13} /><div>{expError}</div></div> : null}
        </div>
      </Modal>
    </>
  );
}

// ==================================================================== SALES ==

const SALES_STATUS_OPTIONS = [
  { value: "draft", label: "草稿" },
  { value: "confirmed", label: "已确认" },
  { value: "fulfilled", label: "已履行" },
  { value: "cancelled", label: "已取消" },
] as const;

export function SalesPage({
  onAsk,
  onNotify,
  tenantId,
}: {
  onAsk?: (q: string) => void;
  onNotify?: (text: string, tone: "info" | "success" | "warning" | "danger") => void;
  tenantId?: string;
}) {
  void tenantId;
  const ask = onAsk ?? (() => {});
  const { notify, node: noticeNode } = useNotifier(onNotify);

  const [tab, setTab] = useState("orders");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{ order: SalesOrder; kind: "confirm" | "ship" | "cancel" } | null>(null);

  // create-order form
  const [soCustomer, setSoCustomer] = useState("");
  const [soProduct, setSoProduct] = useState("");
  const [soQty, setSoQty] = useState("1");
  const [soNote, setSoNote] = useState("");
  const [soDelivery, setSoDelivery] = useState("");
  const [soError, setSoError] = useState("");

  const orders = useAsync<SalesOrderList>(() => salesApi.orders(), []);
  const customers = useAsync<{ customers: Customer[] }>(() => partyApi.customers(), []);
  const products = useAsync<{ products: Product[] }>(() => productApi.list(), []);

  // detail drawer: re-fetch whenever an order is opened
  const detail = useAsync<{ order: SalesOrder; approval: SalesOrder["approval"] } | null>(
    async () => {
      if (!detailId) return null;
      const res = await salesApi.order(detailId);
      // Guard against a malformed/partial response so the drawer can fall back
      // to the row data instead of rendering an undefined order.
      return res && res.order ? { order: res.order, approval: res.approval ?? null } : null;
    },
    [detailId],
  );

  const allOrders = orders.data?.orders ?? [];
  const counts = orders.data?.counts ?? {};

  const visible = useMemo(
    () =>
      allOrders.filter((o) => {
        if (status && o.status !== status) return false;
        if (q) {
          const hay = `${o.number} ${o.customerName ?? ""} ${o.note ?? ""}`.toLowerCase();
          if (!hay.includes(q.toLowerCase())) return false;
        }
        return true;
      }),
    [allOrders, q, status],
  );

  const orderTotal = allOrders.filter((o) => o.status !== "cancelled").reduce((a, o) => a + o.total, 0);
  const openOrderCount = allOrders.filter((o) => o.status === "draft" || o.status === "confirmed").length;
  const fulfilledCount = allOrders.filter((o) => o.status === "fulfilled").length;
  const draftCount = counts.draft ?? allOrders.filter((o) => o.status === "draft").length;

  // Per-customer real summary (replaces the fabricated opportunity pipeline)
  const customerSummary = useMemo(
    () => {
      const list = customers.data?.customers ?? [];
      const byName = new Map(list.map((c) => [c.name, c]));
      const agg = new Map<string, { name: string; orders: number; total: number }>();
      for (const o of allOrders) {
        if (o.status === "cancelled") continue;
        const name = o.customerName ?? byName.get(o.customerId)?.name ?? o.customerId;
        const row = agg.get(name) ?? { name, orders: 0, total: 0 };
        row.orders += 1;
        row.total += o.total;
        agg.set(name, row);
      }
      return [...agg.values()].sort((a, b) => b.total - a.total);
    },
    [allOrders, customers.data],
  );

  const detailOrder = detail.data?.order ?? null;
  const approval = detail.data?.approval ?? null;
  /** Row from the list, used for the drawer header while the detail request is in flight. */
  const detailRow = allOrders.find((o) => o.id === detailId) ?? null;

  const openCreate = () => {
    setSoError("");
    setSoCustomer("");
    setSoProduct("");
    setSoQty("1");
    setSoNote("");
    setSoDelivery("");
    setCreateOpen(true);
  };

  const selectedProduct = (products.data?.products ?? []).find((p) => p.id === soProduct);
  const createPreview = selectedProduct && Number(soQty) > 0 ? selectedProduct.price * Number(soQty) : 0;

  const submitCreate = async () => {
    setSoError("");
    if (!soCustomer) return setSoError("请选择客户");
    if (!soProduct) return setSoError("请选择产品");
    const qty = Number(soQty);
    if (!Number.isInteger(qty) || qty < 1) return setSoError("数量必须为正整数");
    setBusy(true);
    try {
      const res = await salesApi.create({
        customerId: soCustomer,
        lines: [{ productId: soProduct, qty }],
        note: soNote.trim() || undefined,
        deliveryDate: soDelivery || undefined,
      });
      notify(`已创建销售订单 ${res.order.number}（${money(res.order.total)} · 草稿）`, "success");
      setCreateOpen(false);
      await orders.reload();
    } catch (e) {
      setSoError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const runAction = async (order: SalesOrder, kind: "confirm" | "ship" | "cancel") => {
    setBusy(true);
    try {
      if (kind === "confirm") {
        const res = await salesApi.confirm(order.id);
        const alloc = res.allocated.reduce((a, l) => a + l.qty, 0);
        notify(`订单 ${order.number} 已确认（已分配库存 ${alloc} 件 / ${res.allocated.length} 行）`, "success");
      } else if (kind === "ship") {
        const res = await salesApi.ship(order.id);
        const shipped = res.shipped.reduce((a, l) => a + l.qty, 0);
        notify(`订单 ${order.number} 已出库（扣减库存 ${shipped} 件）`, "success");
      } else {
        await salesApi.cancel(order.id);
        notify(`订单 ${order.number} 已取消`, "info");
      }
      setConfirmAction(null);
      await orders.reload();
      if (detailId === order.id) await detail.reload();
    } catch (e) {
      notify(`操作失败：${errorMessage(e)}`, "danger");
    } finally {
      setBusy(false);
    }
  };

  const statusLabel = (s: string) => SALES_STATUS_OPTIONS.find((o) => o.value === s)?.label ?? s;

  const actionButton = (order: SalesOrder) => {
    if (order.status === "draft") {
      return (
        <button className="btn btn--sm" onClick={(e) => { e.stopPropagation(); setConfirmAction({ order, kind: "confirm" }); }}>
          确认订单
        </button>
      );
    }
    if (order.status === "confirmed") {
      return (
        <button className="btn btn--sm" onClick={(e) => { e.stopPropagation(); setConfirmAction({ order, kind: "ship" }); }}>
          出库
        </button>
      );
    }
    if (order.status === "cancelled") return <span className="muted" style={{ fontSize: 11.5 }}>已取消</span>;
    return <span className="muted" style={{ fontSize: 11.5 }}>已完成</span>;
  };

  const confirmCopy: Record<"confirm" | "ship" | "cancel", { title: string; label: string; text: string }> = {
    confirm: { title: "确认销售订单", label: "确认订单", text: "确认后将按可用库存分配（allocate），并写入后端与审计日志。" },
    ship: { title: "确认出库", label: "确认出库", text: "出库将扣减库存并释放已分配数量，该操作不可撤销。" },
    cancel: { title: "取消销售订单", label: "确认取消", text: "取消后将释放该订单已分配的库存；已出库订单无法取消。" },
  };

  return (
    <>
      <ModuleHead
        title="销售管理"
        sub="客户、销售订单与履约"
        onAsk={() => ask("帮我整理本周需要跟进的客户。")}
        askLabel="整理客户跟进"
        action={
          <button className="btn btn--primary" onClick={openCreate}>
            <Plus size={13} /> 新建订单
          </button>
        }
      />
      {noticeNode}

      <div className="kpi-grid">
        <KpiCard label="订单金额" value={compact(orderTotal)} icon={<ShoppingCart size={13} />} hint={`不含已取消订单 · 共 ${allOrders.length} 单`} />
        <KpiCard label="未完成订单" value={String(openOrderCount)} icon={<ShoppingCart size={13} />} hint={`草稿 ${draftCount} 单`} />
        <KpiCard label="已履行订单" value={String(fulfilledCount)} icon={<ShoppingCart size={13} />} />
        <KpiCard label="客户数" value={String(customers.data?.customers.length ?? 0)} icon={<Users size={13} />} />
      </div>

      <div style={{ marginTop: 16 }}>
        <Tabs
          tabs={[
            { id: "orders", label: "销售订单", count: allOrders.length },
            { id: "customers", label: "客户", count: customers.data?.customers.length ?? 0 },
            { id: "summary", label: "客户贡献" },
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>

      {tab === "orders" ? (
        <section className="card" style={{ marginTop: 14 }}>
          <div className="card__body">
            <FilterBar
              query={q}
              onQuery={setQ}
              placeholder="搜索订单号或客户…"
              values={{ status }}
              onFilterChange={(_, v) => setStatus(v)}
              filters={[{
                id: "status", label: "状态",
                options: SALES_STATUS_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
              }]}
            />
            <TableShell loading={orders.loading && !orders.data} error={!orders.data ? orders.error : null} onRetry={() => void orders.reload()}>
              <DataTable
                columns={[
                  { key: "number", header: "订单号", sortValue: (r) => r.number, render: (r) => <span className="mono">{r.number}</span> },
                  { key: "customerName", header: "客户", sortValue: (r) => r.customerName ?? "" },
                  { key: "total", header: "金额", align: "right", sortValue: (r) => r.total, render: (r) => money(r.total) },
                  { key: "orderDate", header: "日期", sortValue: (r) => r.orderDate, render: (r) => <span className="mono">{r.orderDate}</span> },
                  { key: "deliveryDate", header: "交期", sortValue: (r) => r.deliveryDate ?? "", render: (r) => <span className="mono">{r.deliveryDate || "—"}</span> },
                  { key: "status", header: "状态", render: (r) => <StatusBadge status={r.status} /> },
                  { key: "owner", header: "负责人", render: (r) => r.owner || "—" },
                  { key: "actions", header: "操作", render: actionButton },
                ]}
                rows={visible}
                getKey={(r) => r.id}
                onRowClick={(r) => setDetailId(r.id)}
                emptyText={q || status ? "没有符合条件的订单" : "还没有销售订单，点击“新建订单”创建第一单"}
              />
            </TableShell>
          </div>
        </section>
      ) : null}

      {tab === "customers" ? (
        <section className="card" style={{ marginTop: 14, overflow: "hidden" }}>
          <TableShell loading={customers.loading && !customers.data} error={!customers.data ? customers.error : null} onRetry={() => void customers.reload()}>
            <DataTable
              columns={[
                { key: "code", header: "编号", render: (r) => <span className="mono">{r.code}</span> },
                { key: "name", header: "客户", sortValue: (r) => r.name },
                { key: "industry", header: "行业", render: (r) => r.industry || "—" },
                { key: "city", header: "城市", render: (r) => r.city || "—" },
                { key: "openOrders", header: "未完成订单", align: "right", sortValue: (r) => r.openOrders ?? 0, render: (r) => String(r.openOrders ?? 0) },
                { key: "outstanding", header: "未收余额", align: "right", sortValue: (r) => r.outstanding ?? 0, render: (r) => money(r.outstanding ?? 0) },
                { key: "owner", header: "负责人", render: (r) => r.owner || "—" },
                { key: "status", header: "状态", render: (r) => (r.status ? <StatusBadge status={r.status} /> : "—") },
              ]}
              rows={customers.data?.customers ?? []}
              getKey={(r) => r.id}
              emptyText="暂无客户记录"
            />
          </TableShell>
        </section>
      ) : null}

      {tab === "summary" ? (
        <section className="card" style={{ marginTop: 14 }}>
          <div className="card__head">
            <h2 className="card__title">按客户的订单贡献</h2>
            <span className="card__sub">基于真实销售订单汇总（不含已取消订单）</span>
          </div>
          <div className="card__body">
            <TableShell loading={orders.loading && !orders.data} error={!orders.data ? orders.error : null} onRetry={() => void orders.reload()}>
              {customerSummary.length === 0 ? (
                <div className="empty-inline">暂无订单数据</div>
              ) : (
                <div className="dt__scroll">
                  <table className="dt__table">
                    <thead>
                      <tr><th>客户</th><th style={{ textAlign: "right" }}>订单数</th><th style={{ textAlign: "right" }}>订单金额</th><th>占比</th></tr>
                    </thead>
                    <tbody>
                      {customerSummary.map((c) => {
                        const grand = customerSummary.reduce((a, x) => a + x.total, 0) || 1;
                        return (
                          <tr key={c.name}>
                            <td>{c.name}</td>
                            <td className="dt__num">{c.orders}</td>
                            <td className="dt__num">{money(c.total)}</td>
                            <td style={{ minWidth: 140 }}>
                              <ProgressBar value={(c.total / grand) * 100} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </TableShell>
          </div>
        </section>
      ) : null}

      {/* Sales order detail drawer — lines + approval from the real API */}
      <Drawer
        open={Boolean(detailId)}
        title={detailOrder
          ? `销售订单 ${detailOrder.number}`
          : detailRow ? `销售订单 ${detailRow.number}` : "销售订单"}
        subtitle={detailOrder?.customerName ?? detailRow?.customerName ?? ""}
        width={560}
        onClose={() => setDetailId(null)}
        footer={
          detailOrder ? (
            <>
              <button className="btn" onClick={() => setDetailId(null)}>关闭</button>
              {detailOrder.status === "draft" ? (
                <button className="btn btn--primary" onClick={() => setConfirmAction({ order: detailOrder, kind: "confirm" })}>
                  确认订单
                </button>
              ) : null}
              {detailOrder.status === "confirmed" ? (
                <button className="btn btn--primary" onClick={() => setConfirmAction({ order: detailOrder, kind: "ship" })}>
                  出库
                </button>
              ) : null}
              {detailOrder.status !== "fulfilled" && detailOrder.status !== "cancelled" ? (
                <button className="btn" onClick={() => setConfirmAction({ order: detailOrder, kind: "cancel" })}>
                  取消订单
                </button>
              ) : null}
            </>
          ) : null
        }
      >
        <StateBlock loading={detail.loading && !detailOrder} error={!detailOrder ? detail.error : null} onRetry={() => void detail.reload()}>
          {detailOrder ? (
            <div className="stack" style={{ gap: 12 }}>
              <div className="row" style={{ justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <StatusBadge status={detailOrder.status} />
                <span className="muted mono" style={{ fontSize: 11 }}>{detailOrder.number}</span>
              </div>
              <dl className="kv">
                <dt>订单号</dt><dd className="mono">{detailOrder.number}</dd>
                <dt>客户</dt><dd>{detailOrder.customerName ?? detailOrder.customerId}</dd>
                <dt>金额</dt><dd>{money(detailOrder.total)}</dd>
                <dt>下单日期</dt><dd className="mono">{detailOrder.orderDate}</dd>
                <dt>交期</dt><dd className="mono">{detailOrder.deliveryDate || "—"}</dd>
                <dt>负责人</dt><dd>{detailOrder.owner || "—"}</dd>
                <dt>备注</dt><dd>{detailOrder.note || "—"}</dd>
              </dl>
              <div>
                <h2 className="card__title" style={{ marginBottom: 8 }}>订单明细 · {detailOrder.lines?.length ?? 0} 行</h2>
                {(detailOrder.lines?.length ?? 0) === 0 ? (
                  <div className="empty-inline">该订单没有明细行</div>
                ) : (
                  <div className="dt__scroll">
                    <table className="dt__table">
                      <thead>
                        <tr><th>SKU</th><th>产品</th><th style={{ textAlign: "right" }}>数量</th><th style={{ textAlign: "right" }}>单价</th><th style={{ textAlign: "right" }}>小计</th></tr>
                      </thead>
                      <tbody>
                        {(detailOrder.lines ?? []).map((l: OrderLine, i) => (
                          <tr key={l.id ?? `${l.productId}-${i}`}>
                            <td className="mono">{l.sku ?? "—"}</td>
                            <td>{l.productName ?? l.productId}</td>
                            <td className="dt__num">{l.qty} {l.unit ?? ""}</td>
                            <td className="dt__num">{money(l.unitPrice)}</td>
                            <td className="dt__num">{money(l.amount ?? l.qty * l.unitPrice)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
              <div>
                <h2 className="card__title" style={{ marginBottom: 8 }}>审批记录</h2>
                {approval ? (
                  <dl className="kv">
                    <dt>审批单</dt><dd className="mono">{approval.id}</dd>
                    <dt>状态</dt><dd><StatusBadge status={approval.status} /></dd>
                    <dt>处理人</dt><dd>{approval.decidedBy || "—"}</dd>
                    <dt>处理时间</dt><dd className="mono">{approval.decidedAt || "—"}</dd>
                  </dl>
                ) : (
                  <div className="callout callout--info">
                    <ShoppingCart size={13} />
                    <div>该订单没有关联的审批记录（审批仅在策略要求时生成）。</div>
                  </div>
                )}
              </div>
              <div className="callout callout--info">
                <ShoppingCart size={13} />
                <div>关联发票与发货单请在“财务管理”查看；订单汇总不包含已取消订单。</div>
              </div>
              <button className="btn" onClick={() => ask(`分析客户「${detailOrder.customerName ?? ""}」的订单与回款情况。`)}>
                <Sparkles size={12} /> 让 Copilot 分析该客户
              </button>
            </div>
          ) : detailRow && !detail.loading ? (
            <div className="stack" style={{ gap: 12 }}>
              <div className="callout callout--info">
                <ShoppingCart size={13} />
                <div>未能加载订单详情（后端未返回明细数据），以下为列表中的订单摘要。</div>
              </div>
              <dl className="kv">
                <dt>订单号</dt><dd className="mono">{detailRow.number}</dd>
                <dt>客户</dt><dd>{detailRow.customerName ?? detailRow.customerId}</dd>
                <dt>金额</dt><dd>{money(detailRow.total)}</dd>
                <dt>下单日期</dt><dd className="mono">{detailRow.orderDate}</dd>
                <dt>状态</dt><dd><StatusBadge status={detailRow.status} /></dd>
              </dl>
            </div>
          ) : null}
        </StateBlock>
      </Drawer>

      {/* Status transition confirmation */}
      <ConfirmModal
        open={Boolean(confirmAction)}
        title={confirmAction ? confirmCopy[confirmAction.kind].title : ""}
        confirmLabel={confirmAction ? confirmCopy[confirmAction.kind].label : ""}
        busy={busy}
        onClose={() => setConfirmAction(null)}
        onConfirm={() => {
          if (confirmAction) void runAction(confirmAction.order, confirmAction.kind);
        }}
      >
        {confirmAction ? (
          <div className="stack" style={{ gap: 12 }}>
            <div className="confirm-params">
              <div className="confirm-params__row"><span className="muted">订单号</span><span className="mono">{confirmAction.order.number}</span></div>
              <div className="confirm-params__row"><span className="muted">客户</span><span>{confirmAction.order.customerName ?? "—"}</span></div>
              <div className="confirm-params__row"><span className="muted">金额</span><span>{money(confirmAction.order.total)}</span></div>
              <div className="confirm-params__row"><span className="muted">当前状态</span><span>{statusLabel(confirmAction.order.status)}</span></div>
            </div>
            <div className="callout callout--warning">
              <CircleAlert size={13} />
              <div>{confirmCopy[confirmAction.kind].text}</div>
            </div>
          </div>
        ) : null}
      </ConfirmModal>

      {/* Create sales order */}
      <Modal
        open={createOpen}
        title="新建销售订单"
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <button className="btn" onClick={() => setCreateOpen(false)} disabled={busy}>取消</button>
            <button className="btn btn--primary" onClick={() => void submitCreate()} disabled={busy}>
              {busy ? <Loader2 size={13} className="spin" /> : null} 创建订单
            </button>
          </>
        }
      >
        <div className="stack" style={{ gap: 12 }}>
          <label className="field">
            <span className="field__label">客户</span>
            <select className="input" value={soCustomer} onChange={(e) => setSoCustomer(e.target.value)} aria-label="客户">
              <option value="">请选择客户…</option>
              {(customers.data?.customers ?? []).map((c) => (
                <option key={c.id} value={c.id}>{c.name}（{c.code}）</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">产品</span>
            <select className="input" value={soProduct} onChange={(e) => setSoProduct(e.target.value)} aria-label="产品">
              <option value="">请选择产品…</option>
              {(products.data?.products ?? []).filter((p) => p.status === "active").map((p) => (
                <option key={p.id} value={p.id}>{p.sku} · {p.name}（{money(p.price)}/{p.unit}）</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">数量</span>
            <input className="input" type="number" min={1} step={1} value={soQty} onChange={(e) => setSoQty(e.target.value)} aria-label="数量" />
          </label>
          <label className="field">
            <span className="field__label">预计交期（可选）</span>
            <input className="input" type="date" value={soDelivery} onChange={(e) => setSoDelivery(e.target.value)} aria-label="预计交期" />
          </label>
          <label className="field">
            <span className="field__label">备注（可选）</span>
            <input className="input" value={soNote} onChange={(e) => setSoNote(e.target.value)} aria-label="订单备注" placeholder="例如 客户要求分两批发货" />
          </label>
          {createPreview > 0 ? (
            <div className="callout callout--info">
              <ShoppingCart size={13} />
              <div>按标准售价估算：{money(createPreview)}（以后端计算为准）。</div>
            </div>
          ) : null}
          {soError ? <div className="callout callout--danger" role="alert"><CircleAlert size={13} /><div>{soError}</div></div> : null}
        </div>
      </Modal>
    </>
  );
}

// =============================================================== PURCHASING ==

export function PurchasingPage({
  onAsk,
  onNotify,
  tenantId,
}: {
  onAsk?: (q: string) => void;
  onNotify?: (text: string, tone: "info" | "success" | "warning" | "danger") => void;
  tenantId?: string;
}) {
  void tenantId;
  const ask = onAsk ?? (() => {});
  const { notify, node: noticeNode } = useNotifier(onNotify);

  const [tab, setTab] = useState("orders");
  const [q, setQ] = useState("");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [receiveTarget, setReceiveTarget] = useState<PurchaseOrder | null>(null);

  // create-PO form
  const [poSupplier, setPoSupplier] = useState("");
  const [poProduct, setPoProduct] = useState("");
  const [poQty, setPoQty] = useState("1");
  const [poNote, setPoNote] = useState("");
  const [poError, setPoError] = useState("");

  const orders = useAsync<PurchaseOrderList>(() => purchasingApi.orders(), []);
  const suppliers = useAsync<{ suppliers: Supplier[] }>(() => partyApi.suppliers(), []);
  const products = useAsync<{ products: Product[] }>(() => productApi.list(), []);
  const detail = useAsync<{ order: PurchaseOrder } | null>(
    async () => {
      if (!detailId) return null;
      const res = await purchasingApi.order(detailId);
      return res && res.order ? { order: res.order } : null;
    },
    [detailId],
  );

  const allOrders = orders.data?.orders ?? [];
  const visible = useMemo(
    () =>
      allOrders.filter((o) => {
        if (!q) return true;
        const hay = `${o.number} ${o.supplierName ?? ""} ${o.note ?? ""}`.toLowerCase();
        return hay.includes(q.toLowerCase());
      }),
    [allOrders, q],
  );

  const openCount = allOrders.filter((o) => o.status !== "received").length;
  const spend = allOrders.filter((o) => o.status !== "cancelled").reduce((a, o) => a + o.total, 0);
  const supplierList = suppliers.data?.suppliers ?? [];
  const avgOnTime = supplierList.length
    ? Math.round(supplierList.reduce((a, s) => a + (s.onTimeRate ?? 0), 0) / supplierList.length)
    : 0;
  const blockedCount = supplierList.filter((s) => s.status === "blocked").length;

  const detailOrder = detail.data?.order ?? null;
  /** Row from the list, used for the drawer header while the detail request is in flight. */
  const detailRow = allOrders.find((o) => o.id === detailId) ?? null;

  const openCreate = () => {
    setPoError("");
    setPoSupplier("");
    setPoProduct("");
    setPoQty("1");
    setPoNote("");
    setCreateOpen(true);
  };

  const ofProducts = products.data?.products ?? [];
  const selectedProduct = ofProducts.find((p) => p.id === poProduct);
  const createPreview = selectedProduct && Number(poQty) > 0 ? selectedProduct.cost * Number(poQty) : 0;

  const submitCreate = async () => {
    setPoError("");
    if (!poSupplier) return setPoError("请选择供应商");
    if (!poProduct) return setPoError("请选择产品");
    const qty = Number(poQty);
    if (!Number.isInteger(qty) || qty < 1) return setPoError("数量必须为正整数");
    setBusy(true);
    try {
      const res = await purchasingApi.create({
        supplierId: poSupplier,
        lines: [{ productId: poProduct, qty }],
        note: poNote.trim() || undefined,
      });
      notify(`已创建采购订单 ${res.order.number}（${money(res.order.total)} · 草稿）`, "success");
      setCreateOpen(false);
      await orders.reload();
    } catch (e) {
      setPoError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const submitReceive = async () => {
    if (!receiveTarget) return;
    setBusy(true);
    try {
      const res = await purchasingApi.receive(receiveTarget.id);
      const qty = res.received.reduce((a, l) => a + l.qty, 0);
      notify(`采购订单 ${receiveTarget.number} 已收货入库（入库 ${qty} 件 / ${res.received.length} 行）`, "success");
      setReceiveTarget(null);
      await orders.reload();
      if (detailId === receiveTarget.id) await detail.reload();
    } catch (e) {
      notify(`收货失败：${errorMessage(e)}`, "danger");
    } finally {
      setBusy(false);
    }
  };

  const receiveButton = (o: PurchaseOrder) => {
    if (o.status === "submitted") {
      return (
        <button className="btn btn--sm" onClick={(e) => { e.stopPropagation(); setReceiveTarget(o); }}>
          收货入库
        </button>
      );
    }
    if (o.status === "received") return <span className="muted" style={{ fontSize: 11.5 }}>已入库</span>;
    return <span className="muted" style={{ fontSize: 11.5 }} title="仅已提交的采购单可收货">不可收货</span>;
  };

  return (
    <>
      <ModuleHead
        title="采购管理"
        sub="供应商、采购订单与到货入库"
        onAsk={() => ask("生成一份采购建议。")}
        askLabel="生成采购建议"
        action={
          <button className="btn btn--primary" onClick={openCreate}>
            <Plus size={13} /> 新建采购单
          </button>
        }
      />
      {noticeNode}

      <div className="kpi-grid">
        <KpiCard label="采购金额" value={compact(spend)} icon={<Truck size={13} />} hint={`共 ${allOrders.length} 张采购单`} />
        <KpiCard label="未完成采购单" value={String(openCount)} icon={<Truck size={13} />} />
        <KpiCard label="平均准时率" value={`${avgOnTime}%`} icon={<Truck size={13} />} tone={avgOnTime > 0 && avgOnTime < 90 ? "warning" : "default"} hint={`${supplierList.length} 家供应商`} />
        <KpiCard label="阻断供应商" value={String(blockedCount)} icon={<Truck size={13} />} tone={blockedCount > 0 ? "danger" : "default"} />
      </div>

      <div style={{ marginTop: 16 }}>
        <Tabs
          tabs={[
            { id: "orders", label: "采购订单", count: allOrders.length },
            { id: "suppliers", label: "供应商", count: supplierList.length },
            { id: "requisitions", label: "采购申请" },
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>

      {tab === "orders" ? (
        <section className="card" style={{ marginTop: 14 }}>
          <div className="card__body">
            <FilterBar query={q} onQuery={setQ} placeholder="搜索采购单号或供应商…" values={{}} onFilterChange={() => {}} />
            <TableShell loading={orders.loading && !orders.data} error={!orders.data ? orders.error : null} onRetry={() => void orders.reload()}>
              <DataTable
                columns={[
                  { key: "number", header: "采购单号", sortValue: (r) => r.number, render: (r) => <span className="mono">{r.number}</span> },
                  { key: "supplierName", header: "供应商", sortValue: (r) => r.supplierName ?? "" },
                  { key: "total", header: "金额", align: "right", sortValue: (r) => r.total, render: (r) => money(r.total) },
                  { key: "orderDate", header: "下单日期", sortValue: (r) => r.orderDate, render: (r) => <span className="mono">{r.orderDate}</span> },
                  { key: "arrivalDate", header: "预计到货", sortValue: (r) => r.arrivalDate ?? "", render: (r) => <span className="mono">{r.arrivalDate || "—"}</span> },
                  { key: "status", header: "状态", render: (r) => <StatusBadge status={r.status} /> },
                  { key: "owner", header: "负责人", render: (r) => r.owner || "—" },
                  { key: "actions", header: "操作", render: receiveButton },
                ]}
                rows={visible}
                getKey={(r) => r.id}
                onRowClick={(r) => setDetailId(r.id)}
                emptyText={q ? "没有符合条件的采购单" : "还没有采购订单，点击“新建采购单”创建第一单"}
              />
            </TableShell>
          </div>
        </section>
      ) : null}

      {tab === "suppliers" ? (
        <div style={{ marginTop: 14 }}>
          <StateBlock loading={suppliers.loading && !suppliers.data} error={!suppliers.data ? suppliers.error : null} onRetry={() => void suppliers.reload()}>
            {supplierList.length === 0 ? (
              <section className="card"><div className="card__body"><div className="empty-inline">暂无供应商记录</div></div></section>
            ) : (
              <div className="grid grid--2">
                {supplierList.map((s) => (
                  <section className="card" key={s.id}>
                    <div className="card__body">
                      <div className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
                        <span className="run-card__title">{s.name}</span>
                        <StatusBadge status={s.status ?? "active"} />
                      </div>
                      <dl className="kv">
                        <dt>编号</dt><dd className="mono">{s.code}</dd>
                        <dt>品类</dt><dd>{s.category || "—"}</dd>
                        <dt>联系人</dt><dd>{s.contact || "—"}</dd>
                        <dt>提前期</dt><dd>{s.leadDays ?? 0} 天</dd>
                      </dl>
                      <div className="metric-row">
                        <div className="metric-row__top"><span>准时率</span><span className="mono">{s.onTimeRate ?? 0}%</span></div>
                        <ProgressBar value={s.onTimeRate ?? 0} tone={(s.onTimeRate ?? 0) >= 90 ? "success" : (s.onTimeRate ?? 0) >= 75 ? "warning" : "danger"} />
                      </div>
                      <div className="metric-row">
                        <div className="metric-row__top"><span>质量分</span><span className="mono">{s.qualityRate ?? 0}%</span></div>
                        <ProgressBar value={s.qualityRate ?? 0} tone={(s.qualityRate ?? 0) >= 92 ? "success" : "warning"} />
                      </div>
                    </div>
                  </section>
                ))}
              </div>
            )}
          </StateBlock>
        </div>
      ) : null}

      {tab === "requisitions" ? (
        <section className="card" style={{ marginTop: 14 }}>
          <div className="card__body">
            <div className="empty-block">
              <div className="empty-block__icon"><Truck size={20} /></div>
              <h3>采购申请</h3>
              <p>需要业务系统的采购申请数据接口。<PendingBadge /></p>
            </div>
          </div>
        </section>
      ) : null}

      {/* PO detail drawer */}
      <Drawer
        open={Boolean(detailId)}
        title={detailOrder
          ? `采购订单 ${detailOrder.number}`
          : detailRow ? `采购订单 ${detailRow.number}` : "采购订单"}
        subtitle={detailOrder?.supplierName ?? detailRow?.supplierName ?? ""}
        width={560}
        onClose={() => setDetailId(null)}
        footer={
          detailOrder ? (
            <>
              <button className="btn" onClick={() => setDetailId(null)}>关闭</button>
              {detailOrder.status === "submitted" ? (
                <button className="btn btn--primary" onClick={() => setReceiveTarget(detailOrder)}>
                  收货入库
                </button>
              ) : null}
            </>
          ) : null
        }
      >
        <StateBlock loading={detail.loading && !detailOrder} error={!detailOrder ? detail.error : null} onRetry={() => void detail.reload()}>
          {detailOrder ? (
            <div className="stack" style={{ gap: 12 }}>
              <div className="row" style={{ justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <StatusBadge status={detailOrder.status} />
                <span className="muted mono" style={{ fontSize: 11 }}>{detailOrder.number}</span>
              </div>
              <dl className="kv">
                <dt>采购单号</dt><dd className="mono">{detailOrder.number}</dd>
                <dt>供应商</dt><dd>{detailOrder.supplierName ?? detailOrder.supplierId}</dd>
                <dt>金额</dt><dd>{money(detailOrder.total)}</dd>
                <dt>下单日期</dt><dd className="mono">{detailOrder.orderDate}</dd>
                <dt>预计到货</dt><dd className="mono">{detailOrder.arrivalDate || "—"}</dd>
                <dt>负责人</dt><dd>{detailOrder.owner || "—"}</dd>
                <dt>备注</dt><dd>{detailOrder.note || "—"}</dd>
              </dl>
              <div>
                <h2 className="card__title" style={{ marginBottom: 8 }}>采购明细 · {detailOrder.lines?.length ?? 0} 行</h2>
                {(detailOrder.lines?.length ?? 0) === 0 ? (
                  <div className="empty-inline">该采购单没有明细行</div>
                ) : (
                  <div className="dt__scroll">
                    <table className="dt__table">
                      <thead>
                        <tr><th>SKU</th><th>产品</th><th style={{ textAlign: "right" }}>数量</th><th style={{ textAlign: "right" }}>单价</th><th style={{ textAlign: "right" }}>小计</th></tr>
                      </thead>
                      <tbody>
                        {(detailOrder.lines ?? []).map((l: OrderLine, i) => (
                          <tr key={l.id ?? `${l.productId}-${i}`}>
                            <td className="mono">{l.sku ?? "—"}</td>
                            <td>{l.productName ?? l.productId}</td>
                            <td className="dt__num">{l.qty}</td>
                            <td className="dt__num">{money(l.unitPrice)}</td>
                            <td className="dt__num">{money(l.amount ?? l.qty * l.unitPrice)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
              <div className="callout callout--info">
                <Truck size={13} />
                <div>收货入库仅对“已提交”状态采购单开放；当前种子数据中的采购单为草稿状态以保证金额计算正确。</div>
              </div>
            </div>
          ) : detailRow && !detail.loading ? (
            <div className="stack" style={{ gap: 12 }}>
              <div className="callout callout--info">
                <Truck size={13} />
                <div>未能加载采购单详情（后端未返回明细数据），以下为列表中的采购单摘要。</div>
              </div>
              <dl className="kv">
                <dt>采购单号</dt><dd className="mono">{detailRow.number}</dd>
                <dt>供应商</dt><dd>{detailRow.supplierName ?? detailRow.supplierId}</dd>
                <dt>金额</dt><dd>{money(detailRow.total)}</dd>
                <dt>下单日期</dt><dd className="mono">{detailRow.orderDate}</dd>
                <dt>状态</dt><dd><StatusBadge status={detailRow.status} /></dd>
              </dl>
            </div>
          ) : null}
        </StateBlock>
      </Drawer>

      {/* Receive confirmation */}
      <ConfirmModal
        open={Boolean(receiveTarget)}
        title="确认收货入库"
        confirmLabel="确认收货"
        busy={busy}
        onClose={() => setReceiveTarget(null)}
        onConfirm={() => void submitReceive()}
      >
        {receiveTarget ? (
          <div className="stack" style={{ gap: 12 }}>
            <div className="confirm-params">
              <div className="confirm-params__row"><span className="muted">采购单号</span><span className="mono">{receiveTarget.number}</span></div>
              <div className="confirm-params__row"><span className="muted">供应商</span><span>{receiveTarget.supplierName ?? "—"}</span></div>
              <div className="confirm-params__row"><span className="muted">金额</span><span>{money(receiveTarget.total)}</span></div>
            </div>
            <div className="callout callout--warning">
              <CircleAlert size={13} />
              <div>确认后将把全部明细入库到默认仓库，并写入库存流水与审计日志。</div>
            </div>
          </div>
        ) : null}
      </ConfirmModal>

      {/* Create purchase order */}
      <Modal
        open={createOpen}
        title="新建采购订单"
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <button className="btn" onClick={() => setCreateOpen(false)} disabled={busy}>取消</button>
            <button className="btn btn--primary" onClick={() => void submitCreate()} disabled={busy}>
              {busy ? <Loader2 size={13} className="spin" /> : null} 创建采购单
            </button>
          </>
        }
      >
        <div className="stack" style={{ gap: 12 }}>
          <label className="field">
            <span className="field__label">供应商</span>
            <select className="input" value={poSupplier} onChange={(e) => setPoSupplier(e.target.value)} aria-label="供应商">
              <option value="">请选择供应商…</option>
              {supplierList.map((s) => (
                <option key={s.id} value={s.id}>{s.name}（{s.code}）</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">产品</span>
            <select className="input" value={poProduct} onChange={(e) => setPoProduct(e.target.value)} aria-label="产品">
              <option value="">请选择产品…</option>
              {ofProducts.map((p) => (
                <option key={p.id} value={p.id}>{p.sku} · {p.name}（成本 {money(p.cost)}/{p.unit}）</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">数量</span>
            <input className="input" type="number" min={1} step={1} value={poQty} onChange={(e) => setPoQty(e.target.value)} aria-label="数量" />
          </label>
          <label className="field">
            <span className="field__label">备注（可选）</span>
            <input className="input" value={poNote} onChange={(e) => setPoNote(e.target.value)} aria-label="采购备注" placeholder="例如 月度补货" />
          </label>
          {createPreview > 0 ? (
            <div className="callout callout--info">
              <Truck size={13} />
              <div>按标准成本估算：{money(createPreview)}（以后端计算为准）。</div>
            </div>
          ) : null}
          {poError ? <div className="callout callout--danger" role="alert"><CircleAlert size={13} /><div>{poError}</div></div> : null}
        </div>
      </Modal>
    </>
  );
}

// ================================================================ INVENTORY ==

const ADJUST_KINDS = [
  { value: "adjustment", label: "盘点调整" },
  { value: "receipt", label: "入库" },
  { value: "issue", label: "出库" },
  { value: "return", label: "退货入库" },
] as const;

const MOVEMENT_KIND_LABEL: Record<string, string> = {
  receipt: "入库",
  issue: "出库",
  adjustment: "盘点调整",
  return: "退货入库",
};

export function InventoryPage({
  onAsk,
  onNotify,
  tenantId,
}: {
  onAsk?: (q: string) => void;
  onNotify?: (text: string, tone: "info" | "success" | "warning" | "danger") => void;
  tenantId?: string;
}) {
  void tenantId;
  const ask = onAsk ?? (() => {});
  const { notify, node: noticeNode } = useNotifier(onNotify);

  const [tab, setTab] = useState("items");
  const [q, setQ] = useState("");
  const [wh, setWh] = useState("");
  const [adjustRow, setAdjustRow] = useState<InventoryItem | null>(null);
  const [adjustDelta, setAdjustDelta] = useState("");
  const [adjustKind, setAdjustKind] = useState<string>("adjustment");
  const [adjustRef, setAdjustRef] = useState("");
  const [adjustErr, setAdjustErr] = useState("");
  const [busy, setBusy] = useState(false);

  const inv = useAsync<InventoryResponse>(() => inventoryApi.get(), []);
  const moves = useAsync<{ movements: StockMovement[] }>(() => inventoryApi.movements(100), []);
  const warehouses = useAsync<{ warehouses: Warehouse[] }>(() => productApi.warehouses(), []);

  const allItems = inv.data?.items ?? [];
  const alerts = inv.data?.alerts ?? [];
  const summary = inv.data?.summary;

  const warehouseNames = useMemo(() => {
    const names = new Set<string>();
    for (const i of allItems) names.add(i.warehouse);
    for (const w of warehouses.data?.warehouses ?? []) names.add(w.name);
    return [...names];
  }, [allItems, warehouses.data]);

  const items = useMemo(
    () =>
      allItems.filter((i) => {
        if (wh && i.warehouse !== wh) return false;
        if (q) {
          const hay = `${i.sku} ${i.name} ${i.warehouse}`.toLowerCase();
          if (!hay.includes(q.toLowerCase())) return false;
        }
        return true;
      }),
    [allItems, q, wh],
  );

  const openAdjust = (row: InventoryItem) => {
    setAdjustErr("");
    setAdjustRow(row);
    setAdjustDelta("");
    setAdjustKind("adjustment");
    setAdjustRef("");
  };

  const submitAdjust = async () => {
    if (!adjustRow) return;
    setAdjustErr("");
    const delta = Number(adjustDelta);
    if (!Number.isInteger(delta) || delta === 0) return setAdjustErr("调增量必须为非零整数（正数入库 / 负数出库）");
    const next = adjustRow.onHand + delta;
    if (next < 0) return setAdjustErr(`调整后库存为 ${next}，不能为负`);
    setBusy(true);
    try {
      const res = await inventoryApi.adjust({
        productId: adjustRow.productId,
        warehouseId: adjustRow.warehouseId,
        delta,
        kind: adjustKind,
        reference: adjustRef.trim() || undefined,
      });
      notify(
        `已调整 ${adjustRow.sku}（${adjustRow.warehouse}）库存 ${delta > 0 ? "+" : ""}${delta}，调整后现有量 ${res.onHand} ${adjustRow.unit}`,
        "success",
      );
      setAdjustRow(null);
      await Promise.all([inv.reload(), moves.reload()]);
    } catch (e) {
      setAdjustErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <ModuleHead
        title="库存管理"
        sub="库存余额、仓库视图、流水与预警"
        onAsk={() => ask("哪些商品存在库存不足风险？")}
        askLabel="缺货风险分析"
        action={
          <button
            className="btn btn--primary"
            onClick={() => {
              if (allItems.length > 0) openAdjust(allItems[0]);
              else notify("暂无可调整的库存记录", "warning");
            }}
          >
            <Plus size={13} /> 新建库存调整
          </button>
        }
      />
      {noticeNode}

      <div className="kpi-grid">
        <KpiCard label="SKU 总数" value={String(summary?.skus ?? 0)} icon={<Boxes size={13} />} />
        <KpiCard label="库存金额" value={wan(summary?.totalValue ?? 0)} icon={<Boxes size={13} />} />
        <KpiCard label="低于订货点" value={String(summary?.belowReorder ?? 0)} icon={<Boxes size={13} />} tone={(summary?.belowReorder ?? 0) > 0 ? "danger" : "default"} />
        <KpiCard label="现有量合计" value={String(summary?.totalOnHand ?? 0)} icon={<Boxes size={13} />} hint={`${allItems.length} 条库存记录`} />
      </div>

      <div style={{ marginTop: 16 }}>
        <Tabs
          tabs={[
            { id: "items", label: "商品库存", count: allItems.length },
            { id: "warehouse", label: "仓库视图", count: warehouseNames.length },
            { id: "moves", label: "库存流水", count: moves.data?.movements.length ?? 0 },
            { id: "alerts", label: "库存预警", count: alerts.length },
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>

      {tab === "items" ? (
        <section className="card" style={{ marginTop: 14 }}>
          <div className="card__body">
            <FilterBar
              query={q}
              onQuery={setQ}
              placeholder="搜索 SKU 或名称…"
              values={{ wh }}
              onFilterChange={(_, v) => setWh(v)}
              filters={[{
                id: "wh", label: "仓库",
                options: warehouseNames.map((w) => ({ value: w, label: w })),
              }]}
            />
            <TableShell loading={inv.loading && !inv.data} error={!inv.data ? inv.error : null} onRetry={() => void inv.reload()}>
              <DataTable
                columns={[
                  { key: "sku", header: "SKU", render: (r) => <span className="mono">{r.sku}</span> },
                  { key: "name", header: "名称", sortValue: (r) => r.name },
                  { key: "warehouse", header: "仓库", sortValue: (r) => r.warehouse },
                  { key: "onHand", header: "现有", align: "right", sortValue: (r) => r.onHand, render: (r) => `${r.onHand} ${r.unit}` },
                  { key: "allocated", header: "已分配", align: "right", sortValue: (r) => r.allocated, render: (r) => `${r.allocated} ${r.unit}` },
                  {
                    key: "available", header: "可用", align: "right",
                    sortValue: (r) => r.available,
                    render: (r) => (
                      <span style={{ color: r.available < r.reorderPoint ? "var(--danger)" : undefined }}>{r.available} {r.unit}</span>
                    ),
                  },
                  { key: "reorderPoint", header: "订货点", align: "right", sortValue: (r) => r.reorderPoint, render: (r) => `${r.reorderPoint} ${r.unit}` },
                  { key: "value", header: "库存金额", align: "right", sortValue: (r) => r.value, render: (r) => money(r.value) },
                  {
                    key: "flag", header: "状态", render: (r) =>
                      r.belowReorder
                        ? <span className="badge badge--danger"><span className="badge__dot" />低于订货点</span>
                        : <span className="badge badge--success"><span className="badge__dot" />正常</span>,
                  },
                  {
                    key: "actions", header: "操作",
                    render: (r) => (
                      <button className="btn btn--sm" onClick={() => openAdjust(r)}>库存调整</button>
                    ),
                  },
                ]}
                rows={items}
                getKey={(r) => `${r.productId}@${r.warehouseId}`}
                emptyText={q || wh ? "没有符合条件的库存记录" : "暂无库存记录"}
              />
            </TableShell>
          </div>
        </section>
      ) : null}

      {tab === "warehouse" ? (
        <div style={{ marginTop: 14 }}>
          <TableShell
            loading={(inv.loading && !inv.data) || (warehouses.loading && !warehouses.data)}
            error={!inv.data ? inv.error : !warehouses.data ? warehouses.error : null}
            onRetry={() => { void inv.reload(); void warehouses.reload(); }}
          >
            {warehouseNames.length === 0 ? (
              <section className="card"><div className="card__body"><div className="empty-inline">暂无仓库数据</div></div></section>
            ) : (
              <div className="grid grid--3">
                {warehouseNames.map((w) => {
                  const wItems = allItems.filter((i) => i.warehouse === w);
                  const total = wItems.reduce((a, b) => a + b.value, 0);
                  const meta = (warehouses.data?.warehouses ?? []).find((x) => x.name === w);
                  return (
                    <section className="card" key={w}>
                      <div className="card__body">
                        <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                          <div className="run-card__title">{w}</div>
                          {meta ? <span className="muted mono" style={{ fontSize: 11 }}>{meta.code}</span> : null}
                        </div>
                        <div className="kpi__value" style={{ fontSize: 20, margin: "8px 0" }}>{wan(total)}</div>
                        <div className="muted" style={{ fontSize: 12 }}>
                          {wItems.length} 条库存 · 现有量 {meta?.onHand ?? wItems.reduce((a, b) => a + b.onHand, 0)}
                        </div>
                        <div className="stack" style={{ gap: 6, marginTop: 10 }}>
                          {wItems.length === 0 ? (
                            <div className="muted" style={{ fontSize: 11.5 }}>该仓库暂无库存记录</div>
                          ) : (
                            wItems.map((i) => (
                              <div className="mini-row" key={`${i.productId}@${i.warehouseId}`}>
                                <span>{i.name}</span>
                                <span className="mono muted" style={{ color: i.belowReorder ? "var(--danger)" : undefined }}>
                                  {i.onHand} {i.unit}
                                </span>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    </section>
                  );
                })}
              </div>
            )}
          </TableShell>
        </div>
      ) : null}

      {tab === "moves" ? (
        <section className="card" style={{ marginTop: 14, overflow: "hidden" }}>
          <TableShell loading={moves.loading && !moves.data} error={!moves.data ? moves.error : null} onRetry={() => void moves.reload()}>
            <DataTable
              columns={[
                { key: "createdAt", header: "时间", render: (r) => <span className="mono">{isoLocal(r.createdAt)}</span> },
                { key: "sku", header: "SKU", render: (r) => <span className="mono">{r.sku}</span> },
                { key: "product", header: "商品", sortValue: (r) => r.product },
                { key: "kind", header: "类型", render: (r) => MOVEMENT_KIND_LABEL[r.kind] ?? r.kind },
                {
                  key: "delta", header: "数量", align: "right", sortValue: (r) => r.delta,
                  render: (r) => (
                    <span style={{ color: r.delta < 0 ? "var(--danger)" : "var(--success)" }}>
                      {r.delta > 0 ? `+${r.delta}` : String(r.delta)}
                    </span>
                  ),
                },
                { key: "warehouse", header: "仓库", render: (r) => r.warehouse },
                { key: "reference", header: "关联单据", render: (r) => <span className="mono">{r.reference || "—"}</span> },
              ]}
              rows={moves.data?.movements ?? []}
              getKey={(r) => r.id}
              emptyText="暂无库存流水"
            />
          </TableShell>
        </section>
      ) : null}

      {tab === "alerts" ? (
        <section className="card" style={{ marginTop: 14 }}>
          <div className="card__head">
            <h2 className="card__title">库存预警</h2>
            <button className="btn btn--sm" style={{ marginLeft: "auto" }} onClick={() => ask("生成一份采购建议。")}>
              <Sparkles size={12} /> 生成补货建议
            </button>
          </div>
          <div className="card__body">
            <TableShell loading={inv.loading && !inv.data} error={!inv.data ? inv.error : null} onRetry={() => void inv.reload()}>
              {alerts.length === 0 ? (
                <div className="empty-inline">当前没有低于订货点的库存</div>
              ) : (
                alerts.map((a) => (
                  <div className="alert-row" key={`${a.productId}-${a.sku}`}>
                    <span className="alert-row__icon"><Boxes size={14} /></span>
                    <div className="alert-row__body">
                      <div className="alert-row__title">{a.name}（{a.sku}）</div>
                      <div className="alert-row__desc">
                        现有 {a.onHand} · 订货点 {a.reorderPoint} · 缺口 {a.shortfall} · 建议补货 {a.suggestedQty}
                      </div>
                    </div>
                    <button
                      className="btn btn--sm"
                      onClick={() => {
                        const row = allItems.find((i) => i.productId === a.productId && i.belowReorder);
                        if (row) openAdjust(row);
                      }}
                    >
                      <ArrowRight size={12} /> 调整库存
                    </button>
                  </div>
                ))
              )}
            </TableShell>
          </div>
        </section>
      ) : null}

      {/* Stock adjust confirmation */}
      <ConfirmModal
        open={Boolean(adjustRow)}
        title="确认库存调整"
        confirmLabel="确认调整"
        busy={busy}
        onClose={() => setAdjustRow(null)}
        onConfirm={() => void submitAdjust()}
      >
        {adjustRow ? (
          <div className="stack" style={{ gap: 12 }}>
            <div className="confirm-params">
              <div className="confirm-params__row"><span className="muted">商品</span><span>{adjustRow.sku} · {adjustRow.name}</span></div>
              <div className="confirm-params__row"><span className="muted">仓库</span><span>{adjustRow.warehouse}（{adjustRow.warehouseCode}）</span></div>
              <div className="confirm-params__row"><span className="muted">当前现有量</span><span>{adjustRow.onHand} {adjustRow.unit}</span></div>
              <div className="confirm-params__row"><span className="muted">已分配 / 可用</span><span>{adjustRow.allocated} / {adjustRow.available} {adjustRow.unit}</span></div>
            </div>
            <label className="field">
              <span className="field__label">调整类型</span>
              <select className="input" value={adjustKind} onChange={(e) => setAdjustKind(e.target.value)} aria-label="调整类型">
                {ADJUST_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field__label">调增量（正数增加，负数减少）</span>
              <input
                className="input"
                type="number"
                step={1}
                value={adjustDelta}
                onChange={(e) => setAdjustDelta(e.target.value)}
                aria-label="调增量"
                placeholder="例如 -10 或 50"
              />
            </label>
            <label className="field">
              <span className="field__label">关联单据（可选）</span>
              <input className="input" value={adjustRef} onChange={(e) => setAdjustRef(e.target.value)} aria-label="关联单据" placeholder="例如 盘点单 PD-001" />
            </label>
            {Number.isFinite(Number(adjustDelta)) && adjustDelta !== "" ? (
              <div className="callout callout--info">
                <Boxes size={13} />
                <div>调整后现有量：{adjustRow.onHand + Number(adjustDelta)} {adjustRow.unit}（以服务端结果为准）。</div>
              </div>
            ) : null}
            {adjustErr ? <div className="callout callout--danger" role="alert"><CircleAlert size={13} /><div>{adjustErr}</div></div> : null}
            <div className="callout callout--warning">
              <CircleAlert size={13} />
              <div>调整会写入库存流水与审计日志，且不能把库存调整为负数。</div>
            </div>
          </div>
        ) : null}
      </ConfirmModal>
    </>
  );
}

// ================================================================== PARTIES ==

type PartyForm = {
  code: string;
  name: string;
  industry: string;
  contact: string;
  city: string;
  phone: string;
  email: string;
  creditLimit: string;
  category: string;
};

const EMPTY_PARTY_FORM: PartyForm = {
  code: "", name: "", industry: "", contact: "", city: "", phone: "", email: "", creditLimit: "", category: "",
};

export function PartiesPage({
  onAsk,
  onNotify,
  tenantId,
}: {
  onAsk?: (q: string) => void;
  onNotify?: (text: string, tone: "info" | "success" | "warning" | "danger") => void;
  tenantId?: string;
}) {
  void tenantId;
  const ask = onAsk ?? (() => {});
  const { notify, node: noticeNode } = useNotifier(onNotify);

  const [kind, setKind] = useState("");
  const [q, setQ] = useState("");
  const [detail, setDetail] = useState<Party | null>(null);
  const [createKind, setCreateKind] = useState<"customer" | "supplier" | null>(null);
  const [form, setForm] = useState<PartyForm>(EMPTY_PARTY_FORM);
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  const parties = useAsync(() => partyApi.list({}), []);
  const customerDetail = useAsync<{
    customer: Customer;
    orders: Array<{ id: string; number: string; status: string; total: number; orderDate: string }>;
    invoices: Array<{ id: string; number: string; amount: number; dueDate: string; status: string }>;
  } | null>(
    async () => (detail && detail.kind === "customer" ? partyApi.customer(detail.id) : null),
    [detail],
  );

  const all = parties.data?.parties ?? [];
  const counts = parties.data?.counts;

  const filtered = useMemo(
    () =>
      all.filter((p) => {
        if (kind && p.kind !== kind) return false;
        if (q) {
          const hay = p.kind === "customer"
            ? `${p.code} ${p.name} ${p.industry ?? ""}`
            : `${p.code} ${p.name} ${p.category ?? ""}`;
          if (!hay.toLowerCase().includes(q.toLowerCase())) return false;
        }
        return true;
      }),
    [all, kind, q],
  );

  const openCreate = (k: "customer" | "supplier") => {
    setFormError("");
    setForm(EMPTY_PARTY_FORM);
    setCreateKind(k);
  };

  const setField = (key: keyof PartyForm, value: string) => setForm((f) => ({ ...f, [key]: value }));

  const submitCreate = async () => {
    if (!createKind) return;
    setFormError("");
    if (!form.code.trim()) return setFormError("请输入编号");
    if (!form.name.trim()) return setFormError("请输入名称");
    setBusy(true);
    try {
      if (createKind === "customer") {
        const credit = form.creditLimit.trim() === "" ? undefined : Number(form.creditLimit);
        if (credit !== undefined && (!Number.isFinite(credit) || credit < 0)) {
          setFormError("信用额度必须为不小于 0 的数字");
          return;
        }
        const res = await partyApi.createCustomer({
          code: form.code.trim(),
          name: form.name.trim(),
          industry: form.industry.trim() || undefined,
          city: form.city.trim() || undefined,
          phone: form.phone.trim() || undefined,
          email: form.email.trim() || undefined,
          creditLimit: credit,
        });
        notify(`已创建客户 ${res.customer.name}（${res.customer.code}）`, "success");
      } else {
        const res = await partyApi.createSupplier({
          code: form.code.trim(),
          name: form.name.trim(),
          category: form.category.trim() || undefined,
          contact: form.contact.trim() || undefined,
        });
        notify(`已创建供应商 ${res.supplier.name}（${res.supplier.code}）`, "success");
      }
      setCreateKind(null);
      await parties.reload();
    } catch (e) {
      setFormError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const detailMeta = (p: Party) => {
    if (p.kind === "customer") {
      return {
        sub: `${p.code} · ${p.industry || "—"} · ${p.city || "—"}`,
        rows: [
          ["编号", p.code],
          ["名称", p.name],
          ["行业", p.industry || "—"],
          ["城市", p.city || "—"],
          ["联系人电话", p.phone || "—"],
          ["邮箱", p.email || "—"],
          ["负责人", p.owner || "—"],
          ["信用额度", money(p.creditLimit ?? 0)],
          ["状态", p.status || "—"],
        ] as [string, string][],
      };
    }
    const s = p as Supplier;
    return {
      sub: `${s.code} · ${s.category || "—"} · 提前期 ${s.leadDays ?? 0} 天`,
      rows: [
        ["编号", s.code],
        ["名称", s.name],
        ["品类", s.category || "—"],
        ["联系人", s.contact || "—"],
        ["准时率", `${s.onTimeRate ?? 0}%`],
        ["质量分", `${s.qualityRate ?? 0}%`],
        ["提前期", `${s.leadDays ?? 0} 天`],
        ["状态", s.status || "—"],
      ] as [string, string][],
    };
  };

  return (
    <>
      <ModuleHead
        title="客户与供应商"
        sub="统一主体档案、联系信息与交易记录"
        onAsk={() => ask("帮我整理本周需要跟进的客户。")}
        askLabel="客户跟进建议"
        action={
          <>
            <button className="btn" onClick={() => openCreate("supplier")}>
              <Plus size={13} /> 新建供应商
            </button>
            <button className="btn btn--primary" onClick={() => openCreate("customer")}>
              <Plus size={13} /> 新建客户
            </button>
          </>
        }
      />
      {noticeNode}

      <section className="card">
        <div className="card__body">
          <FilterBar
            query={q}
            onQuery={setQ}
            placeholder="搜索名称、编号或行业…"
            values={{ kind }}
            onFilterChange={(_, v) => setKind(v)}
            filters={[{
              id: "kind", label: "类型",
              options: [{ value: "customer", label: "客户" }, { value: "supplier", label: "供应商" }],
            }]}
          />
          <TableShell loading={parties.loading && !parties.data} error={!parties.data ? parties.error : null} onRetry={() => void parties.reload()}>
            <DataTable
              columns={[
                { key: "code", header: "编号", sortValue: (r) => r.code, render: (r) => <span className="mono">{r.code}</span> },
                { key: "name", header: "名称", sortValue: (r) => r.name },
                { key: "kind", header: "类型", render: (r) => <span className="badge badge--info">{r.kind === "customer" ? "客户" : "供应商"}</span> },
                {
                  key: "industry", header: "行业 / 品类",
                  render: (r) => (r.kind === "customer" ? (r.industry || "—") : ((r as Supplier).category || "—")),
                },
                {
                  key: "city", header: "城市 / 联系人",
                  render: (r) => (r.kind === "customer" ? (r.city || "—") : ((r as Supplier).contact || "—")),
                },
                {
                  key: "rating", header: "评分 / 额度", align: "right",
                  sortValue: (r) => (r.kind === "customer" ? (r.creditLimit ?? 0) : ((r as Supplier).onTimeRate ?? 0)),
                  render: (r) =>
                    r.kind === "customer"
                      ? money(r.creditLimit ?? 0)
                      : `${(r as Supplier).onTimeRate ?? 0}% 准时`,
                },
                { key: "status", header: "状态", render: (r) => (r.status ? <StatusBadge status={r.status} /> : "—") },
              ]}
              rows={filtered}
              getKey={(r) => `${r.kind}-${r.id}`}
              onRowClick={setDetail}
              emptyText={q || kind ? "没有符合条件的主体" : "暂无客户或供应商"}
            />
          </TableShell>
          <div className="muted" style={{ fontSize: 11.5, marginTop: 10 }}>
            共 {counts ? counts.customers : 0} 个客户 · {counts ? counts.suppliers : 0} 个供应商
          </div>
        </div>
      </section>

      <Drawer
        open={Boolean(detail)}
        title={detail?.name ?? ""}
        subtitle={detail ? detailMeta(detail).sub : ""}
        width={540}
        onClose={() => setDetail(null)}
        footer={
          <>
            <button className="btn" onClick={() => setDetail(null)}>关闭</button>
            <button
              className="btn btn--primary"
              onClick={() => { setDetail(null); ask("分析最近的应收账款风险。"); }}
            >
              <Sparkles size={12} /> 让 Copilot 分析
            </button>
          </>
        }
      >
        {detail ? (
          <div className="stack" style={{ gap: 12 }}>
            <div className="row" style={{ gap: 8 }}>
              <span className="badge badge--info">{detail.kind === "customer" ? "客户" : "供应商"}</span>
            </div>
            <dl className="kv">
              {detailMeta(detail).rows.map(([k, v]) => (
                <div key={k} style={{ display: "contents" }}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>

            {detail.kind === "customer" ? (
              <StateBlock
                loading={customerDetail.loading && !customerDetail.data}
                error={!customerDetail.data ? customerDetail.error : null}
                onRetry={() => void customerDetail.reload()}
              >
                {customerDetail.data ? (
                  <>
                    <div>
                      <h2 className="card__title" style={{ marginBottom: 8 }}>关联订单 · {(customerDetail.data.orders ?? []).length}</h2>
                      {(customerDetail.data.orders ?? []).length === 0 ? (
                        <div className="empty-inline">该客户暂无销售订单</div>
                      ) : (
                        <div className="dt__scroll">
                          <table className="dt__table">
                            <thead><tr><th>订单号</th><th>日期</th><th style={{ textAlign: "right" }}>金额</th><th>状态</th></tr></thead>
                            <tbody>
                              {(customerDetail.data.orders ?? []).map((o) => (
                                <tr key={o.id}>
                                  <td className="mono">{o.number}</td>
                                  <td className="mono">{o.orderDate}</td>
                                  <td className="dt__num">{money(o.total)}</td>
                                  <td><StatusBadge status={o.status} /></td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                    <div>
                      <h2 className="card__title" style={{ marginBottom: 8 }}>关联发票 · {(customerDetail.data.invoices ?? []).length}</h2>
                      {(customerDetail.data.invoices ?? []).length === 0 ? (
                        <div className="empty-inline">该客户暂无发票</div>
                      ) : (
                        <div className="dt__scroll">
                          <table className="dt__table">
                            <thead><tr><th>发票号</th><th>到期日</th><th style={{ textAlign: "right" }}>金额</th><th>状态</th></tr></thead>
                            <tbody>
                              {(customerDetail.data.invoices ?? []).map((i) => (
                                <tr key={i.id}>
                                  <td className="mono">{i.number}</td>
                                  <td className="mono">{i.dueDate}</td>
                                  <td className="dt__num">{money(i.amount)}</td>
                                  <td><StatusBadge status={i.status} /></td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </>
                ) : null}
              </StateBlock>
            ) : (
              <div className="callout callout--info">
                <Users size={13} />
                <div>供应商交易记录与采购单历史通过“采购管理”查看。</div>
              </div>
            )}
          </div>
        ) : null}
      </Drawer>

      {/* Create customer / supplier */}
      <Modal
        open={Boolean(createKind)}
        title={createKind === "supplier" ? "新建供应商" : "新建客户"}
        onClose={() => setCreateKind(null)}
        footer={
          <>
            <button className="btn" onClick={() => setCreateKind(null)} disabled={busy}>取消</button>
            <button className="btn btn--primary" onClick={() => void submitCreate()} disabled={busy}>
              {busy ? <Loader2 size={13} className="spin" /> : null} 保存
            </button>
          </>
        }
      >
        <div className="stack" style={{ gap: 12 }}>
          <label className="field">
            <span className="field__label">编号</span>
            <input className="input" value={form.code} onChange={(e) => setField("code", e.target.value)} aria-label="编号" placeholder={createKind === "supplier" ? "例如 S-2004" : "例如 C-1005"} />
          </label>
          <label className="field">
            <span className="field__label">名称</span>
            <input className="input" value={form.name} onChange={(e) => setField("name", e.target.value)} aria-label="名称" placeholder="公司名称" />
          </label>
          {createKind === "supplier" ? (
            <>
              <label className="field">
                <span className="field__label">品类（可选）</span>
                <input className="input" value={form.category} onChange={(e) => setField("category", e.target.value)} aria-label="品类" placeholder="例如 原材料" />
              </label>
              <label className="field">
                <span className="field__label">联系人（可选）</span>
                <input className="input" value={form.contact} onChange={(e) => setField("contact", e.target.value)} aria-label="联系人" />
              </label>
            </>
          ) : (
            <>
              <label className="field">
                <span className="field__label">行业（可选）</span>
                <input className="input" value={form.industry} onChange={(e) => setField("industry", e.target.value)} aria-label="行业" placeholder="例如 零售" />
              </label>
              <label className="field">
                <span className="field__label">城市（可选）</span>
                <input className="input" value={form.city} onChange={(e) => setField("city", e.target.value)} aria-label="城市" />
              </label>
              <label className="field">
                <span className="field__label">联系电话（可选）</span>
                <input className="input" value={form.phone} onChange={(e) => setField("phone", e.target.value)} aria-label="联系电话" />
              </label>
              <label className="field">
                <span className="field__label">邮箱（可选）</span>
                <input className="input" type="email" value={form.email} onChange={(e) => setField("email", e.target.value)} aria-label="邮箱" />
              </label>
              <label className="field">
                <span className="field__label">信用额度（可选，元）</span>
                <input className="input" type="number" min={0} step="1" value={form.creditLimit} onChange={(e) => setField("creditLimit", e.target.value)} aria-label="信用额度" placeholder="例如 200000" />
              </label>
            </>
          )}
          {formError ? <div className="callout callout--danger" role="alert"><CircleAlert size={13} /><div>{formError}</div></div> : null}
        </div>
      </Modal>
    </>
  );
}

// ================================================================= PRODUCTS ==

type ProductForm = { sku: string; name: string; category: string; unit: string; price: string; cost: string };
const EMPTY_PRODUCT_FORM: ProductForm = { sku: "", name: "", category: "", unit: "pcs", price: "", cost: "" };

const marginOf = (p: Product) => (p.price > 0 ? ((p.price - p.cost) / p.price) * 100 : 0);

export function ProductsPage({
  onNotify,
  tenantId,
}: {
  onNotify?: (text: string, tone: "info" | "success" | "warning" | "danger") => void;
  tenantId?: string;
}) {
  void tenantId;
  const { notify, node: noticeNode } = useNotifier(onNotify);

  const [q, setQ] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState<ProductForm>(EMPTY_PRODUCT_FORM);
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  const list = useAsync<{ products: Product[] }>(() => productApi.list(), []);
  const all = list.data?.products ?? [];

  const rows = useMemo(
    () =>
      all.filter((p) => {
        if (!q) return true;
        const hay = `${p.sku} ${p.name} ${p.category ?? ""}`.toLowerCase();
        return hay.includes(q.toLowerCase());
      }),
    [all, q],
  );

  const openCreate = () => {
    setFormError("");
    setForm(EMPTY_PRODUCT_FORM);
    setCreateOpen(true);
  };

  const setField = (key: keyof ProductForm, value: string) => setForm((f) => ({ ...f, [key]: value }));

  const submitCreate = async () => {
    setFormError("");
    if (!form.sku.trim()) return setFormError("请输入 SKU");
    if (!form.name.trim()) return setFormError("请输入名称");
    const price = Number(form.price);
    if (!Number.isFinite(price) || price < 0) return setFormError("请输入不小于 0 的售价");
    const cost = form.cost.trim() === "" ? 0 : Number(form.cost);
    if (!Number.isFinite(cost) || cost < 0) return setFormError("成本必须为不小于 0 的数字");
    setBusy(true);
    try {
      const res = await productApi.create({
        sku: form.sku.trim(),
        name: form.name.trim(),
        category: form.category.trim() || undefined,
        unit: form.unit.trim() || "pcs",
        price,
        cost,
      });
      notify(`已创建产品 ${res.product.sku} · ${res.product.name}`, "success");
      setCreateOpen(false);
      await list.reload();
    } catch (e) {
      setFormError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <ModuleHead
        title="产品与服务"
        sub="物料、商品与服务目录"
        action={
          <button className="btn btn--primary" onClick={openCreate}>
            <Plus size={13} /> 新建物料
          </button>
        }
      />
      {noticeNode}

      <section className="card">
        <div className="card__body">
          <FilterBar query={q} onQuery={setQ} placeholder="搜索 SKU、名称或分类…" values={{}} onFilterChange={() => {}} />
          <TableShell loading={list.loading && !list.data} error={!list.data ? list.error : null} onRetry={() => void list.reload()}>
            <DataTable
              columns={[
                { key: "sku", header: "SKU", sortValue: (r) => r.sku, render: (r) => <span className="mono">{r.sku}</span> },
                { key: "name", header: "名称", sortValue: (r) => r.name },
                { key: "category", header: "分类", render: (r) => r.category || "—" },
                { key: "unit", header: "单位", render: (r) => r.unit },
                { key: "price", header: "标准售价", align: "right", sortValue: (r) => r.price, render: (r) => money(r.price) },
                { key: "cost", header: "标准成本", align: "right", sortValue: (r) => r.cost, render: (r) => money(r.cost) },
                {
                  key: "margin", header: "毛利率", align: "right",
                  sortValue: (r) => marginOf(r),
                  render: (r) => (
                    <span style={{ color: marginOf(r) < 0 ? "var(--danger)" : undefined }}>{marginOf(r).toFixed(1)}%</span>
                  ),
                },
                { key: "status", header: "状态", render: (r) => <StatusBadge status={r.status} /> },
              ]}
              rows={rows}
              getKey={(r) => r.id}
              emptyText={q ? "没有符合条件的产品" : "暂无产品，点击“新建物料”添加第一个"}
            />
          </TableShell>
        </div>
      </section>

      <Modal
        open={createOpen}
        title="新建物料"
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <button className="btn" onClick={() => setCreateOpen(false)} disabled={busy}>取消</button>
            <button className="btn btn--primary" onClick={() => void submitCreate()} disabled={busy}>
              {busy ? <Loader2 size={13} className="spin" /> : null} 创建物料
            </button>
          </>
        }
      >
        <div className="stack" style={{ gap: 12 }}>
          <label className="field">
            <span className="field__label">SKU</span>
            <input className="input" value={form.sku} onChange={(e) => setField("sku", e.target.value)} aria-label="SKU" placeholder="例如 PRD-1004" />
          </label>
          <label className="field">
            <span className="field__label">名称</span>
            <input className="input" value={form.name} onChange={(e) => setField("name", e.target.value)} aria-label="名称" placeholder="产品名称" />
          </label>
          <label className="field">
            <span className="field__label">分类（可选）</span>
            <input className="input" value={form.category} onChange={(e) => setField("category", e.target.value)} aria-label="分类" placeholder="例如 机电" />
          </label>
          <label className="field">
            <span className="field__label">单位</span>
            <input className="input" value={form.unit} onChange={(e) => setField("unit", e.target.value)} aria-label="单位" placeholder="pcs / 台 / 张" />
          </label>
          <label className="field">
            <span className="field__label">标准售价（元）</span>
            <input className="input" type="number" min={0} step="0.01" value={form.price} onChange={(e) => setField("price", e.target.value)} aria-label="标准售价" placeholder="例如 1800" />
          </label>
          <label className="field">
            <span className="field__label">标准成本（元，可选）</span>
            <input className="input" type="number" min={0} step="0.01" value={form.cost} onChange={(e) => setField("cost", e.target.value)} aria-label="标准成本" placeholder="例如 1250" />
          </label>
          {Number(form.price) > 0 && Number(form.cost) >= 0 && form.cost.trim() !== "" ? (
            <div className="callout callout--info">
              <Boxes size={13} />
              <div>预计毛利率：{(((Number(form.price) - Number(form.cost)) / Number(form.price)) * 100).toFixed(1)}%</div>
            </div>
          ) : null}
          {formError ? <div className="callout callout--danger" role="alert"><CircleAlert size={13} /><div>{formError}</div></div> : null}
        </div>
      </Modal>
    </>
  );
}

// =============================================================== PRODUCTION ==


// ======================================================================= HR ==

