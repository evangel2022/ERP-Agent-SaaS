import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  Boxes, CheckCircle2, CircleAlert, ClipboardList, Factory, Layers, Loader2, Play,
  Plus, RefreshCw, Sparkles, Trash2, Truck, XCircle, PackageCheck,
} from "lucide-react";
import { productionApi, productApi } from "../../lib/api";
import type {
  Bom, BomItem, Product, ProductionSummary, WorkOrder, WorkOrderMaterial, WorkOrderStep, Warehouse,
} from "../../lib/api";
import { ApiError } from "../../lib/http";
import { Column, DataTable, Drawer, FilterBar, Modal, Tabs } from "../../components/ui/DataTable";
import { KpiCard } from "../../components/ui/Widgets";

// ---------------------------------------------------------------- helpers --

function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return "当前角色无权执行该操作（权限不足）";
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

const WO_STATUS_LABEL: Record<string, string> = {
  draft: "草稿",
  released: "已下达",
  in_progress: "生产中",
  completed: "已完工",
  cancelled: "已取消",
};

const STEP_STATUS_LABEL: Record<string, string> = {
  pending: "待开始",
  in_progress: "进行中",
  done: "已完成",
  skipped: "已跳过",
};

const woStatus = (s: string) => WO_STATUS_LABEL[s] ?? s;

/** The server rows carry a few extra display fields that the hand-written
 *  `api.ts` types do not declare yet (productSku, warehouseName, ...). */
type WorkOrderView = WorkOrder & { productSku?: string | null; warehouseName?: string | null };
type BomView = Bom & { productSku?: string | null };
type BomItemView = BomItem & { sku?: string | null; name?: string | null; unit?: string | null };
type WorkOrderStepView = WorkOrderStep & { idx: number };
type WorkOrderMaterialView = WorkOrderMaterial & {
  sku?: string | null;
  name?: string | null;
  unit?: string | null;
  remainingQty?: number;
};

// ---------------------------------------------------------------- hook -----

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

// =============================================================== PRODUCTION ==

interface DetailData {
  order: WorkOrderView;
  steps: WorkOrderStepView[];
  materials: WorkOrderMaterialView[];
  issues: Array<{ id: string; componentProductId: string; qty: number; warehouseId?: string | null; createdAt: string; createdBy?: string }>;
}

type ConfirmAction =
  | { kind: "release" | "complete" | "cancel"; order: WorkOrderView }
  | { kind: "step"; order: WorkOrderView; step: WorkOrderStepView; status: "in_progress" | "done" | "skipped" };

export function ProductionPage({
  onNotify,
  onAsk,
  tenantId,
}: {
  onNotify?: (text: string, tone: "info" | "success" | "warning" | "danger") => void;
  onAsk?: (q: string) => void;
  tenantId?: string;
} = {}) {
  void tenantId;
  const { notify, node: noticeNode } = useNotifier(onNotify);

  const [tab, setTab] = useState("orders");
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [bomQ, setBomQ] = useState("");
  const [bomFilter, setBomFilter] = useState("");

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DetailData | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [confirm, setConfirm] = useState<ConfirmAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [shortages, setShortages] = useState<string[]>([]);

  // create work order form
  const [woOpen, setWoOpen] = useState(false);
  const [woProduct, setWoProduct] = useState("");
  const [woQty, setWoQty] = useState("1");
  const [woBom, setWoBom] = useState("");
  const [woWarehouse, setWoWarehouse] = useState("");
  const [woStart, setWoStart] = useState("");
  const [woEnd, setWoEnd] = useState("");
  const [woNote, setWoNote] = useState("");
  const [woError, setWoError] = useState("");

  // create BOM form
  const [bomOpen, setBomOpen] = useState(false);
  const [bomProduct, setBomProduct] = useState("");
  const [bomName, setBomName] = useState("");
  const [bomVersion, setBomVersion] = useState("v1");
  const [bomOutputQty, setBomOutputQty] = useState("1");
  const [bomLines, setBomLines] = useState<Array<{ componentProductId: string; qtyPerUnit: string }>>([
    { componentProductId: "", qtyPerUnit: "1" },
  ]);
  const [bomError, setBomError] = useState("");

  // BOM detail drawer
  const [bomDetailId, setBomDetailId] = useState<string | null>(null);
  const [bomDetail, setBomDetail] = useState<{ bom: BomView; items: BomItemView[] } | null>(null);
  const [bomDetailLoading, setBomDetailLoading] = useState(false);
  const [bomDetailError, setBomDetailError] = useState<string | null>(null);

  // issue material modal
  const [issueMat, setIssueMat] = useState<WorkOrderMaterialView | null>(null);
  const [issueQty, setIssueQty] = useState("1");
  const [issueWh, setIssueWh] = useState("");

  const summary = useAsync<ProductionSummary>(() => productionApi.summary(), []);
  const orders = useAsync<{ orders: WorkOrderView[] }>(() => productionApi.orders() as Promise<{ orders: WorkOrderView[] }>, []);
  const boms = useAsync<{ boms: BomView[] }>(() => productionApi.boms() as Promise<{ boms: BomView[] }>, []);
  const products = useAsync<{ products: Product[] }>(() => productApi.list(), []);
  const warehouses = useAsync<{ warehouses: Warehouse[] }>(() => productApi.warehouses(), []);

  const reloadOrders = useCallback(async () => {
    await Promise.all([orders.reload(), summary.reload()]);
  }, [orders, summary]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      const res = await productionApi.order(id) as unknown as {
        order: WorkOrderView;
        steps?: WorkOrderStepView[];
        materials?: WorkOrderMaterialView[];
        issues?: DetailData["issues"];
      };
      setDetail({
        order: res.order,
        steps: res.steps ?? res.order.steps ?? [],
        materials: res.materials ?? res.order.materials ?? [],
        issues: res.issues ?? [],
      });
    } catch (e) {
      setDetailError(errorMessage(e));
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const openDetail = (id: string) => {
    setDetailId(id);
    setDetail(null);
    setShortages([]);
    void loadDetail(id);
  };

  const loadBomDetail = useCallback(async (id: string) => {
    setBomDetailLoading(true);
    setBomDetailError(null);
    try {
      const res = await productionApi.bom(id) as unknown as { bom: BomView; items?: BomItemView[] };
      setBomDetail({ bom: res.bom, items: res.items ?? res.bom.items ?? [] });
    } catch (e) {
      setBomDetailError(errorMessage(e));
      setBomDetail(null);
    } finally {
      setBomDetailLoading(false);
    }
  }, []);

  const allOrders = orders.data?.orders ?? [];
  const allBoms = boms.data?.boms ?? [];
  const productList = products.data?.products ?? [];
  const warehouseList = warehouses.data?.warehouses ?? [];

  const filteredOrders = useMemo(
    () =>
      allOrders.filter((o) => {
        if (status && o.status !== status) return false;
        if (q) {
          const hay = `${o.number} ${o.productName ?? ""} ${o.productSku ?? ""} ${o.note ?? ""}`.toLowerCase();
          if (!hay.includes(q.toLowerCase())) return false;
        }
        return true;
      }),
    [allOrders, q, status],
  );

  const filteredBoms = useMemo(
    () =>
      allBoms.filter((b) => {
        if (bomFilter === "active" && !b.active) return false;
        if (bomFilter === "inactive" && b.active) return false;
        if (bomQ) {
          const hay = `${b.name} ${b.version} ${b.productSku ?? ""} ${b.productName ?? ""}`.toLowerCase();
          if (!hay.includes(bomQ.toLowerCase())) return false;
        }
        return true;
      }),
    [allBoms, bomQ, bomFilter],
  );

  const s = summary.data;
  const byStatus = s?.byStatus ?? {};
  const openCount = (byStatus.draft ?? 0) + (byStatus.released ?? 0) + (byStatus.in_progress ?? 0);

  // ------------------------------------------------------------ mutations --

  const runConfirm = async () => {
    if (!confirm || busy) return;
    setBusy(true);
    setShortages([]);
    try {
      if (confirm.kind === "release") {
        await productionApi.releaseOrder(confirm.order.id);
        notify(`工单 ${confirm.order.number} 已下达（物料齐套校验通过）`, "success");
      } else if (confirm.kind === "complete") {
        await productionApi.completeOrder(confirm.order.id, {});
        notify(`工单 ${confirm.order.number} 已完工，成品已入库`, "success");
      } else if (confirm.kind === "cancel") {
        await productionApi.cancelOrder(confirm.order.id);
        notify(`工单 ${confirm.order.number} 已取消`, "info");
      } else if (confirm.kind === "step") {
        await productionApi.updateStep(confirm.order.id, { stepId: confirm.step.id, status: confirm.status });
        notify(`工序「${confirm.step.name}」已更新为「${STEP_STATUS_LABEL[confirm.status] ?? confirm.status}」`, "success");
      }
      setConfirm(null);
      await reloadOrders();
      if (detailId === confirm.order.id) await loadDetail(confirm.order.id);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const details = e.details as { shortages?: Array<{ sku?: string | null; name?: string | null; shortage?: number }>; reason?: string } | undefined;
        const list = (details?.shortages ?? []).map(
          (x) => `${x.sku ?? x.name ?? "物料"} 缺 ${x.shortage ?? "?"}`,
        );
        if (list.length > 0) {
          setShortages(list);
          notify(`工单 ${confirm.order.number} 操作被拒绝：${list.join("；")}`, "danger");
        } else {
          notify(`操作被拒绝：${e.message}`, "danger");
        }
      } else {
        notify(`操作失败：${errorMessage(e)}`, "danger");
      }
      setConfirm(null);
      if (detailId) await loadDetail(detailId);
    } finally {
      setBusy(false);
    }
  };

  const submitOrder = async () => {
    setWoError("");
    if (!woProduct) return setWoError("请选择要生产的产品");
    const qty = Number(woQty);
    if (!Number.isInteger(qty) || qty < 1) return setWoError("生产数量必须为正整数");
    setBusy(true);
    try {
      const res = await productionApi.createOrder({
        productId: woProduct,
        qty,
        bomId: woBom || undefined,
        warehouseId: woWarehouse || undefined,
        plannedStart: woStart || undefined,
        plannedEnd: woEnd || undefined,
        note: woNote.trim() || undefined,
      });
      notify(`已创建生产工单 ${res.order.number}（计划数量 ${res.order.qty} · 草稿）`, "success");
      setWoOpen(false);
      setWoProduct("");
      setWoQty("1");
      setWoBom("");
      setWoWarehouse("");
      setWoStart("");
      setWoEnd("");
      setWoNote("");
      await reloadOrders();
    } catch (e) {
      setWoError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const submitBom = async () => {
    setBomError("");
    if (!bomProduct) return setBomError("请选择成品");
    if (!bomName.trim()) return setBomError("请输入 BOM 名称");
    const items: Array<{ componentProductId: string; qtyPerUnit: number }> = [];
    const seen = new Set<string>();
    for (const [i, line] of bomLines.entries()) {
      if (!line.componentProductId) return setBomError(`第 ${i + 1} 行物料未选择`);
      if (line.componentProductId === bomProduct) return setBomError("成品不能作为自身的物料");
      if (seen.has(line.componentProductId)) return setBomError("同一物料不能重复添加");
      seen.add(line.componentProductId);
      const qtyPerUnit = Number(line.qtyPerUnit);
      if (!Number.isInteger(qtyPerUnit) || qtyPerUnit < 1) {
        return setBomError(`第 ${i + 1} 行用量必须为正整数`);
      }
      items.push({ componentProductId: line.componentProductId, qtyPerUnit });
    }
    if (items.length === 0) return setBomError("BOM 至少需要一个物料");
    const outputQty = Number(bomOutputQty);
    if (!Number.isInteger(outputQty) || outputQty < 1) return setBomError("产出数量必须为正整数");
    setBusy(true);
    try {
      const res = await productionApi.createBom({
        productId: bomProduct,
        name: bomName.trim(),
        version: bomVersion.trim() || undefined,
        outputQty,
        items,
      });
      notify(`已创建 BOM：${res.bom.name} ${res.bom.version}（${items.length} 个物料）`, "success");
      setBomOpen(false);
      setBomProduct("");
      setBomName("");
      setBomVersion("v1");
      setBomOutputQty("1");
      setBomLines([{ componentProductId: "", qtyPerUnit: "1" }]);
      await boms.reload();
    } catch (e) {
      setBomError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const toggleBomActive = async (b: BomView) => {
    setBusy(true);
    try {
      const res = await productionApi.patchBom(b.id, { active: !b.active });
      notify(`BOM ${res.bom.name} ${res.bom.version} 已${res.bom.active ? "启用" : "停用"}`, "success");
      await boms.reload();
      if (bomDetailId === b.id) await loadBomDetail(b.id);
    } catch (e) {
      notify(`更新 BOM 失败：${errorMessage(e)}`, "danger");
    } finally {
      setBusy(false);
    }
  };

  const openIssue = (m: WorkOrderMaterialView) => {
    const remaining = Math.max(0, m.requiredQty - m.issuedQty);
    setIssueMat(m);
    setIssueQty(String(remaining || 1));
    setIssueWh("");
  };

  const submitIssue = async () => {
    if (!issueMat || !detail) return;
    const qty = Number(issueQty);
    if (!Number.isInteger(qty) || qty < 1) {
      notify("领料数量必须为正整数", "warning");
      return;
    }
    setBusy(true);
    try {
      await productionApi.issueMaterial(detail.order.id, {
        componentProductId: issueMat.componentProductId,
        qty,
        warehouseId: issueWh || undefined,
      });
      notify(`已领料：${issueMat.componentSku ?? issueMat.componentName ?? "物料"} × ${qty}（扣减库存）`, "success");
      setIssueMat(null);
      await reloadOrders();
      await loadDetail(detail.order.id);
    } catch (e) {
      notify(`领料失败：${errorMessage(e)}`, "danger");
    } finally {
      setBusy(false);
    }
  };

  // ------------------------------------------------------------ columns ----

  const orderCols: Column<WorkOrderView>[] = [
    { key: "number", header: "工单号", sortValue: (r) => r.number, render: (r) => <span className="mono">{r.number}</span> },
    {
      key: "product", header: "产品",
      sortValue: (r) => r.productName ?? "",
      render: (r) => (
        <span>
          {r.productName ?? r.productId}
          {r.productSku ? <span className="mono muted" style={{ fontSize: 11, marginLeft: 6 }}>{r.productSku}</span> : null}
        </span>
      ),
    },
    { key: "qty", header: "计划数量", align: "right", sortValue: (r) => r.qty, render: (r) => String(r.qty) },
    {
      key: "status", header: "状态",
      sortValue: (r) => r.status,
      render: (r) => <span className={`badge ${woBadgeTone(r.status)}`}>{woStatus(r.status)}</span>,
    },
    { key: "plannedStart", header: "计划开始", render: (r) => <span className="mono">{r.plannedStart ? r.plannedStart.slice(0, 10) : "—"}</span> },
    { key: "plannedEnd", header: "计划完工", render: (r) => <span className="mono">{r.plannedEnd ? r.plannedEnd.slice(0, 10) : "—"}</span> },
    { key: "createdAt", header: "创建时间", sortValue: (r) => r.createdAt ?? "", render: (r) => <span className="mono" style={{ fontSize: 11 }}>{fmtTime(r.createdAt)}</span> },
    {
      key: "actions", header: "操作",
      render: (r) => (
        <div className="row" style={{ gap: 4 }} onClick={(e) => e.stopPropagation()}>
          {r.status === "draft" ? (
            <button className="btn btn--sm" onClick={() => setConfirm({ kind: "release", order: r })}>
              <Play size={11} /> 下达
            </button>
          ) : null}
          {r.status === "draft" || r.status === "released" || r.status === "in_progress" ? (
            <button className="btn btn--sm" onClick={() => openDetail(r.id)}>详情</button>
          ) : null}
        </div>
      ),
    },
  ];

  const bomCols: Column<BomView>[] = [
    { key: "name", header: "BOM 名称", sortValue: (r) => r.name, render: (r) => <span style={{ fontWeight: 500 }}>{r.name}</span> },
    { key: "version", header: "版本", render: (r) => <span className="badge badge--neutral mono">{r.version}</span> },
    {
      key: "product", header: "成品",
      sortValue: (r) => r.productName ?? "",
      render: (r) => (
        <span>
          {r.productName ?? r.productId}
          {r.productSku ? <span className="mono muted" style={{ fontSize: 11, marginLeft: 6 }}>{r.productSku}</span> : null}
        </span>
      ),
    },
    { key: "outputQty", header: "产出数量", align: "right", render: (r) => String(r.outputQty ?? 1) },
    { key: "itemCount", header: "物料数", align: "right", sortValue: (r) => r.itemCount ?? 0, render: (r) => String(r.itemCount ?? r.items?.length ?? 0) },
    {
      key: "active", header: "状态",
      render: (r) => (
        <span className={`badge ${r.active ? "badge--success" : "badge--neutral"}`}>{r.active ? "启用" : "停用"}</span>
      ),
    },
    {
      key: "actions", header: "操作",
      render: (r) => (
        <div className="row" style={{ gap: 4 }} onClick={(e) => e.stopPropagation()}>
          <button className="btn btn--sm" onClick={() => { setBomDetailId(r.id); setBomDetail(null); void loadBomDetail(r.id); }}>
            查看物料
          </button>
          <button className="btn btn--sm" disabled={busy} onClick={() => void toggleBomActive(r)}>
            {r.active ? "停用" : "启用"}
          </button>
        </div>
      ),
    },
  ];

  const detailOrder = detail?.order ?? allOrders.find((o) => o.id === detailId) ?? null;

  const confirmCopy = (() => {
    if (!confirm) return { title: "", label: "", text: "" };
    if (confirm.kind === "release") {
      return {
        title: "下达生产工单",
        label: "确认下达",
        text: "下达前后端会校验物料库存是否齐套；物料不足将被拒绝（409）并列出缺口。",
      };
    }
    if (confirm.kind === "complete") {
      return {
        title: "确认完工入库",
        label: "确认完工",
        text: "完工要求所有工序已完成且物料已领齐；完工后会生成成品入库库存流水，该操作不可撤销。",
      };
    }
    if (confirm.kind === "cancel") {
      return { title: "取消生产工单", label: "确认取消", text: "取消后工单不可恢复；已领用的物料不会自动退回库存。" };
    }
    if (confirm.kind === "step") {
      return {
        title: `工序「${confirm.step.name}」→ ${STEP_STATUS_LABEL[confirm.status] ?? confirm.status}`,
        label: "确认更新",
        text: "工序必须按顺序推进：之前的工序需已完成或已跳过。",
      };
    }
    return { title: "", label: "", text: "" };
  })();

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">生产管理</h1>
          <p className="page-sub">BOM、生产工单、领料与完工入库 · 物料扣减与成品入库写入真实库存流水</p>
        </div>
        <div className="page-actions">
          {onAsk ? (
            <button className="btn" onClick={() => onAsk("哪些商品存在库存不足风险？")}>
              <Sparkles size={13} /> 库存风险分析
            </button>
          ) : null}
          <button className="btn btn--sm" onClick={() => { void reloadOrders(); void boms.reload(); }} disabled={orders.loading || boms.loading}>
            <RefreshCw size={12} className={orders.loading && !orders.data ? "spin" : undefined} /> 刷新
          </button>
          <button className="btn" onClick={() => { setBomError(""); setBomOpen(true); }}>
            <Layers size={13} /> 新建 BOM
          </button>
          <button className="btn btn--primary" onClick={() => { setWoError(""); setWoOpen(true); }}>
            <Plus size={13} /> 新建工单
          </button>
        </div>
      </div>
      {noticeNode}

      {shortages.length > 0 ? (
        <div className="callout callout--danger" role="alert" style={{ marginBottom: 14 }}>
          <CircleAlert size={13} />
          <div>
            <b>物料缺口明细：</b>
            {shortages.map((x) => (
              <span key={x} className="badge badge--danger" style={{ marginRight: 6 }}>{x}</span>
            ))}
          </div>
        </div>
      ) : null}

      <StateBlock loading={summary.loading && !summary.data} error={!summary.data ? summary.error : null} onRetry={() => void summary.reload()}>
        <div className="kpi-grid">
          <KpiCard
            label="进行中工单"
            value={String(openCount)}
            icon={<Factory size={13} />}
            hint={`草稿 ${byStatus.draft ?? 0} · 已下达 ${byStatus.released ?? 0} · 生产中 ${byStatus.in_progress ?? 0}`}
            tone={openCount > 0 ? "warning" : "default"}
          />
          <KpiCard label="计划总数量" value={String(s?.totalPlannedQty ?? 0)} icon={<Boxes size={13} />} hint="不含已取消工单" />
          <KpiCard
            label="物料缺口"
            value={`${s?.materialShortages ?? 0} 项`}
            icon={<CircleAlert size={13} />}
            hint="未完工工单的物料需求超出可用库存"
            tone={(s?.materialShortages ?? 0) > 0 ? "danger" : "default"}
          />
          <KpiCard
            label="已完工 / 已取消"
            value={`${byStatus.completed ?? 0} / ${byStatus.cancelled ?? 0}`}
            icon={<PackageCheck size={13} />}
            hint={`BOM ${allBoms.length} 个 · 启用 ${allBoms.filter((b) => b.active).length}`}
          />
        </div>
      </StateBlock>

      <div style={{ marginTop: 16 }}>
        <Tabs
          tabs={[
            { id: "orders", label: "生产工单", count: allOrders.length },
            { id: "boms", label: "BOM 清单", count: allBoms.length },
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
              placeholder="搜索工单号、产品或备注…"
              values={{ status }}
              onFilterChange={(_, v) => setStatus(v)}
              filters={[{
                id: "status", label: "状态",
                options: [
                  { value: "draft", label: "草稿" },
                  { value: "released", label: "已下达" },
                  { value: "in_progress", label: "生产中" },
                  { value: "completed", label: "已完工" },
                  { value: "cancelled", label: "已取消" },
                ],
              }]}
            />
            <StateBlock loading={orders.loading && !orders.data} error={!orders.data ? orders.error : null} onRetry={() => void reloadOrders()}>
              <DataTable
                columns={orderCols}
                rows={filteredOrders}
                getKey={(r) => r.id}
                onRowClick={(r) => openDetail(r.id)}
                emptyText={q || status ? "没有符合条件的生产工单" : "还没有生产工单，点击“新建工单”创建第一张"}
              />
            </StateBlock>
          </div>
        </section>
      ) : null}

      {tab === "boms" ? (
        <section className="card" style={{ marginTop: 14 }}>
          <div className="card__body">
            <FilterBar
              query={bomQ}
              onQuery={setBomQ}
              placeholder="搜索 BOM 名称、版本、产品…"
              values={{ active: bomFilter }}
              onFilterChange={(_, v) => setBomFilter(v)}
              filters={[{
                id: "active", label: "状态",
                options: [
                  { value: "active", label: "启用" },
                  { value: "inactive", label: "停用" },
                ],
              }]}
              actions={
                <button className="btn btn--primary btn--sm" onClick={() => { setBomError(""); setBomOpen(true); }}>
                  <Layers size={12} /> 新建 BOM
                </button>
              }
            />
            <StateBlock loading={boms.loading && !boms.data} error={!boms.data ? boms.error : null} onRetry={() => void boms.reload()}>
              <DataTable
                columns={bomCols}
                rows={filteredBoms}
                getKey={(r) => r.id}
                emptyText={bomQ || bomFilter ? "没有符合条件的 BOM" : "还没有 BOM，点击“新建 BOM”定义物料清单"}
              />
            </StateBlock>
            <div className="callout callout--info" style={{ marginTop: 12 }}>
              <Layers size={13} />
              <div>
                新建工单时会自动使用产品的<b>启用</b>BOM 展开物料需求；同一产品允许存在多个版本 BOM（每次新建默认版本冲突时后端会自动递增版本号）。
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {/* ------------------------------------------------ work order drawer -- */}
      <Drawer
        open={Boolean(detailId)}
        title={detailOrder ? `生产工单 ${detailOrder.number}` : "生产工单"}
        subtitle={detailOrder?.productName ?? ""}
        width={600}
        onClose={() => { setDetailId(null); setShortages([]); }}
        footer={
          detailOrder ? (
            <>
              <button className="btn" onClick={() => { setDetailId(null); setShortages([]); }}>关闭</button>
              {detailOrder.status === "draft" ? (
                <button className="btn btn--primary" onClick={() => setConfirm({ kind: "release", order: detailOrder })}>
                  <Play size={12} /> 下达工单
                </button>
              ) : null}
              {detailOrder.status === "released" || detailOrder.status === "in_progress" ? (
                <>
                  <button className="btn btn--primary" onClick={() => setConfirm({ kind: "complete", order: detailOrder })}>
                    <PackageCheck size={12} /> 完工入库
                  </button>
                  <button className="btn" onClick={() => setConfirm({ kind: "cancel", order: detailOrder })}>
                    <XCircle size={12} /> 取消工单
                  </button>
                </>
              ) : null}
            </>
          ) : null
        }
      >
        <StateBlock
          loading={detailLoading && !detail}
          error={!detail ? detailError : null}
          onRetry={() => detailId && void loadDetail(detailId)}
        >
          {detail ? (
            <div className="stack" style={{ gap: 14 }}>
              <div className="row" style={{ justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <span className={`badge ${woBadgeTone(detail.order.status)}`}>{woStatus(detail.order.status)}</span>
                <span className="muted mono" style={{ fontSize: 11 }}>{detail.order.number}</span>
              </div>

              <dl className="kv">
                <dt>产品</dt>
                <dd>{detail.order.productName ?? detail.order.productId}{detail.order.productSku ? <span className="mono muted"> · {detail.order.productSku}</span> : null}</dd>
                <dt>计划数量</dt><dd>{detail.order.qty}</dd>
                <dt>BOM</dt><dd className="mono">{detail.order.bomId ?? "—"}</dd>
                <dt>计划开始</dt><dd className="mono">{detail.order.plannedStart ? detail.order.plannedStart.slice(0, 10) : "—"}</dd>
                <dt>计划完工</dt><dd className="mono">{detail.order.plannedEnd ? detail.order.plannedEnd.slice(0, 10) : "—"}</dd>
                <dt>创建人</dt><dd>{detail.order.createdBy || "—"}</dd>
                <dt>创建时间</dt><dd className="mono">{fmtTime(detail.order.createdAt)}</dd>
                <dt>下达时间</dt><dd className="mono">{fmtTime(detail.order.releasedAt)}</dd>
                <dt>完工时间</dt><dd className="mono">{fmtTime(detail.order.completedAt)}</dd>
                <dt>备注</dt><dd>{detail.order.note || "—"}</dd>
              </dl>

              <div>
                <h2 className="card__title" style={{ marginBottom: 8, display: "flex", alignItems: "center", gap: 6 }}>
                  <ClipboardList size={13} /> 工序进度 · {detail.steps.length} 道
                </h2>
                {detail.steps.length === 0 ? (
                  <div className="empty-inline">该工单没有工序记录</div>
                ) : (
                  <div className="stack" style={{ gap: 6 }}>
                    {detail.steps.map((st) => {
                      const canRun = detail.order.status === "released" || detail.order.status === "in_progress";
                      const blocked = detail.steps.some((x) => x.idx < st.idx && x.status !== "done" && x.status !== "skipped");
                      return (
                        <div
                          key={st.id}
                          className="row"
                          style={{
                            gap: 8, padding: "8px 10px", border: "1px solid var(--border)",
                            borderRadius: 9, flexWrap: "wrap",
                          }}
                        >
                          <span className="badge badge--neutral mono">{st.idx + 1}</span>
                          <span style={{ fontWeight: 500 }}>{st.name}</span>
                          <span className={`badge ${stepBadgeTone(st.status)}`}>{STEP_STATUS_LABEL[st.status] ?? st.status}</span>
                          <span className="mono muted" style={{ fontSize: 10.5 }}>
                            {st.startedAt ? `开始 ${fmtTime(st.startedAt)}` : ""}
                            {st.finishedAt ? ` · 完成 ${fmtTime(st.finishedAt)}` : ""}
                          </span>
                          <div className="row" style={{ gap: 4, marginLeft: "auto" }}>
                            {canRun && st.status === "pending" ? (
                              <button
                                className="btn btn--sm"
                                disabled={busy || blocked}
                                title={blocked ? "需先完成前置工序" : undefined}
                                onClick={() => setConfirm({ kind: "step", order: detail.order, step: st, status: "in_progress" })}
                              >
                                开始
                              </button>
                            ) : null}
                            {canRun && st.status !== "done" && st.status !== "skipped" ? (
                              <>
                                <button
                                  className="btn btn--sm btn--primary"
                                  disabled={busy || blocked}
                                  title={blocked ? "需先完成前置工序" : undefined}
                                  onClick={() => setConfirm({ kind: "step", order: detail.order, step: st, status: "done" })}
                                >
                                  <CheckCircle2 size={11} /> 完成
                                </button>
                                <button
                                  className="btn btn--sm"
                                  disabled={busy || blocked}
                                  onClick={() => setConfirm({ kind: "step", order: detail.order, step: st, status: "skipped" })}
                                >
                                  跳过
                                </button>
                              </>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <h2 className="card__title" style={{ marginBottom: 8, display: "flex", alignItems: "center", gap: 6 }}>
                  <Truck size={13} /> 物料需求与领料 · {detail.materials.length} 项
                </h2>
                {detail.materials.length === 0 ? (
                  <div className="empty-inline">该工单没有物料需求（未关联 BOM）</div>
                ) : (
                  <div className="dt__scroll">
                    <table className="dt__table">
                      <thead>
                        <tr>
                          <th>物料</th>
                          <th style={{ textAlign: "right" }}>需求</th>
                          <th style={{ textAlign: "right" }}>已领</th>
                          <th style={{ textAlign: "right" }}>待领</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.materials.map((m) => {
                          const remaining = Math.max(0, m.requiredQty - m.issuedQty);
                          const canIssue =
                            (detail.order.status === "released" || detail.order.status === "in_progress") && remaining > 0;
                          return (
                            <tr key={m.id}>
                              <td>
                                {m.componentName ?? m.componentProductId}
                                {m.componentSku ? <span className="mono muted" style={{ fontSize: 11, marginLeft: 6 }}>{m.componentSku}</span> : null}
                              </td>
                              <td className="dt__num">{m.requiredQty}</td>
                              <td className="dt__num">{m.issuedQty}</td>
                              <td className="dt__num" style={{ color: remaining > 0 ? "var(--warning)" : "var(--success)" }}>{remaining}</td>
                              <td>
                                {canIssue ? (
                                  <button className="btn btn--sm" disabled={busy} onClick={() => openIssue(m)}>
                                    领料
                                  </button>
                                ) : (
                                  <span className="muted" style={{ fontSize: 11 }}>
                                    {remaining === 0 ? "已领齐" : "不可领料"}
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div>
                <h2 className="card__title" style={{ marginBottom: 8 }}>领料记录 · {detail.issues.length} 条</h2>
                {detail.issues.length === 0 ? (
                  <div className="empty-inline">尚无领料记录</div>
                ) : (
                  <div className="dt__scroll">
                    <table className="dt__table">
                      <thead>
                        <tr><th>物料</th><th style={{ textAlign: "right" }}>数量</th><th>操作人</th><th>时间</th></tr>
                      </thead>
                      <tbody>
                        {detail.issues.map((it) => (
                          <tr key={it.id}>
                            <td className="mono" style={{ fontSize: 11.5 }}>{it.componentProductId}</td>
                            <td className="dt__num">{it.qty}</td>
                            <td style={{ fontSize: 11.5 }}>{it.createdBy || "—"}</td>
                            <td className="mono" style={{ fontSize: 11 }}>{fmtTime(it.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {detail.order.status === "draft" ? (
                <div className="callout callout--info">
                  <Factory size={13} />
                  <div>工单仍为草稿：需先「下达工单」（校验物料齐套）后才能领料与推进工序。</div>
                </div>
              ) : null}
            </div>
          ) : null}
        </StateBlock>
      </Drawer>

      {/* ---------------------------------------------------- BOM drawer ---- */}
      <Drawer
        open={Boolean(bomDetailId)}
        title={bomDetail ? `BOM ${bomDetail.bom.name} ${bomDetail.bom.version}` : "BOM 详情"}
        subtitle={bomDetail?.bom.productName ?? ""}
        width={520}
        onClose={() => setBomDetailId(null)}
      >
        {bomDetailLoading && !bomDetail ? (
          <LoadingBlock text="正在加载 BOM 明细…" />
        ) : bomDetailError && !bomDetail ? (
          <ErrorBlock message={bomDetailError} onRetry={() => bomDetailId && void loadBomDetail(bomDetailId)} />
        ) : bomDetail ? (
          <div className="stack" style={{ gap: 12 }}>
            <div className="row" style={{ gap: 8 }}>
              <span className={`badge ${bomDetail.bom.active ? "badge--success" : "badge--neutral"}`}>
                {bomDetail.bom.active ? "启用" : "停用"}
              </span>
              <span className="badge badge--neutral mono">{bomDetail.bom.version}</span>
            </div>
            <dl className="kv">
              <dt>成品</dt><dd>{bomDetail.bom.productName ?? bomDetail.bom.productId}</dd>
              <dt>产出数量</dt><dd>{bomDetail.bom.outputQty ?? 1}</dd>
              <dt>物料数</dt><dd>{bomDetail.items.length}</dd>
              <dt>创建时间</dt><dd className="mono">{fmtTime(bomDetail.bom.createdAt)}</dd>
            </dl>
            {bomDetail.items.length === 0 ? (
              <div className="empty-inline">该 BOM 没有物料行</div>
            ) : (
              <div className="dt__scroll">
                <table className="dt__table">
                  <thead>
                    <tr><th>物料</th><th style={{ textAlign: "right" }}>单件用量</th></tr>
                  </thead>
                  <tbody>
                    {bomDetail.items.map((it) => (
                      <tr key={it.id ?? it.componentProductId}>
                        <td>
                          {it.componentName ?? it.componentProductId}
                          {it.componentSku ? <span className="mono muted" style={{ fontSize: 11, marginLeft: 6 }}>{it.componentSku}</span> : null}
                        </td>
                        <td className="dt__num">{it.qtyPerUnit}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <button className="btn btn--sm" disabled={busy} onClick={() => void toggleBomActive(bomDetail.bom)}>
              {bomDetail.bom.active ? "停用该 BOM" : "启用该 BOM"}
            </button>
          </div>
        ) : null}
      </Drawer>

      {/* ------------------------------------------------- confirm modal ---- */}
      <Modal
        open={Boolean(confirm)}
        title={confirmCopy.title}
        tone={confirm?.kind === "cancel" ? "danger" : "warning"}
        onClose={() => { if (!busy) setConfirm(null); }}
        footer={
          <>
            <button className="btn" onClick={() => setConfirm(null)} disabled={busy}>取消</button>
            <button
              className={`btn ${confirm?.kind === "cancel" ? "btn--danger" : "btn--primary"}`}
              onClick={() => void runConfirm()}
              disabled={busy}
            >
              {busy ? <Loader2 size={13} className="spin" /> : null} {busy ? "处理中…" : confirmCopy.label}
            </button>
          </>
        }
      >
        {confirm ? (
          <div className="stack" style={{ gap: 12 }}>
            <div className="confirm-params">
              <div className="confirm-params__row"><span className="muted">工单</span><span className="mono">{confirm.order.number}</span></div>
              <div className="confirm-params__row"><span className="muted">产品</span><span>{confirm.order.productName ?? confirm.order.productId}</span></div>
              <div className="confirm-params__row"><span className="muted">数量</span><span>{confirm.order.qty}</span></div>
              <div className="confirm-params__row"><span className="muted">状态</span><span>{woStatus(confirm.order.status)}</span></div>
            </div>
            <div className="callout callout--warning">
              <CircleAlert size={13} />
              <div>{confirmCopy.text}</div>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* --------------------------------------------- issue material modal */}
      <Modal
        open={Boolean(issueMat)}
        title="领料出库"
        onClose={() => { if (!busy) setIssueMat(null); }}
        footer={
          <>
            <button className="btn" onClick={() => setIssueMat(null)} disabled={busy}>取消</button>
            <button className="btn btn--primary" onClick={() => void submitIssue()} disabled={busy}>
              {busy ? <Loader2 size={13} className="spin" /> : null} 确认领料
            </button>
          </>
        }
      >
        {issueMat && detail ? (
          <div className="stack" style={{ gap: 12 }}>
            <div className="confirm-params">
              <div className="confirm-params__row"><span className="muted">工单</span><span className="mono">{detail.order.number}</span></div>
              <div className="confirm-params__row">
                <span className="muted">物料</span>
                <span>{issueMat.componentName ?? issueMat.componentProductId}{issueMat.componentSku ? `（${issueMat.componentSku}）` : ""}</span>
              </div>
              <div className="confirm-params__row"><span className="muted">需求 / 已领</span><span>{issueMat.requiredQty} / {issueMat.issuedQty}</span></div>
            </div>
            <label className="field">
              <span className="field__label">本次领料数量（整数，不可超过待领数量 {Math.max(0, issueMat.requiredQty - issueMat.issuedQty)}）</span>
              <input
                className="input"
                type="number"
                min={1}
                step={1}
                value={issueQty}
                onChange={(e) => setIssueQty(e.target.value)}
                aria-label="领料数量"
              />
            </label>
            <label className="field">
              <span className="field__label">出库仓库（可选，默认使用工单仓库或默认仓）</span>
              <select className="input" value={issueWh} onChange={(e) => setIssueWh(e.target.value)} aria-label="出库仓库">
                <option value="">默认</option>
                {warehouseList.map((w) => (
                  <option key={w.id} value={w.id}>{w.code} · {w.name}</option>
                ))}
              </select>
            </label>
            <div className="callout callout--warning">
              <Truck size={13} />
              <div>确认后将生成库存 <b>issue</b> 出库流水并扣减库存，同时更新已领数量；该操作不可撤销，也不能对同一物料重复领用相同数量。</div>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* ------------------------------------------------ create work order */}
      <Modal
        open={woOpen}
        title="新建生产工单"
        onClose={() => { if (!busy) setWoOpen(false); }}
        footer={
          <>
            <button className="btn" onClick={() => setWoOpen(false)} disabled={busy}>取消</button>
            <button className="btn btn--primary" onClick={() => void submitOrder()} disabled={busy}>
              {busy ? <Loader2 size={13} className="spin" /> : null} 创建工单
            </button>
          </>
        }
      >
        <div className="stack" style={{ gap: 12 }}>
          {products.error ? (
            <div className="callout callout--danger"><CircleAlert size={13} /><div>产品列表加载失败：{products.error}</div></div>
          ) : null}
          <label className="field">
            <span className="field__label">生产产品</span>
            <select className="input" value={woProduct} onChange={(e) => setWoProduct(e.target.value)} aria-label="生产产品">
              <option value="">请选择产品…</option>
              {productList.map((p) => (
                <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">计划数量（正整数）</span>
            <input className="input" type="number" min={1} step={1} value={woQty} onChange={(e) => setWoQty(e.target.value)} aria-label="计划数量" />
          </label>
          <label className="field">
            <span className="field__label">BOM（可选，默认使用该产品启用的 BOM）</span>
            <select className="input" value={woBom} onChange={(e) => setWoBom(e.target.value)} aria-label="BOM">
              <option value="">自动选择启用 BOM</option>
              {allBoms.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.productName ?? b.productId} · {b.name} {b.version}{b.active ? "" : "（停用）"}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">仓库（可选，领料与入库默认仓库）</span>
            <select className="input" value={woWarehouse} onChange={(e) => setWoWarehouse(e.target.value)} aria-label="仓库">
              <option value="">默认仓</option>
              {warehouseList.map((w) => (
                <option key={w.id} value={w.id}>{w.code} · {w.name}</option>
              ))}
            </select>
          </label>
          <div className="row" style={{ gap: 10 }}>
            <label className="field" style={{ flex: 1 }}>
              <span className="field__label">计划开始（可选）</span>
              <input className="input" type="date" value={woStart} onChange={(e) => setWoStart(e.target.value)} aria-label="计划开始" />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span className="field__label">计划完工（可选）</span>
              <input className="input" type="date" value={woEnd} onChange={(e) => setWoEnd(e.target.value)} aria-label="计划完工" />
            </label>
          </div>
          <label className="field">
            <span className="field__label">备注（可选）</span>
            <input className="input" value={woNote} onChange={(e) => setWoNote(e.target.value)} aria-label="备注" placeholder="例如 客户加急订单" />
          </label>
          <div className="callout callout--info">
            <Factory size={13} />
            <div>创建后工单为草稿，并按所选（或启用）BOM 自动展开物料需求与默认工序：备料 → 加工 → 质检 → 完工入库。</div>
          </div>
          {woError ? <div className="callout callout--danger" role="alert"><CircleAlert size={13} /><div>{woError}</div></div> : null}
        </div>
      </Modal>

      {/* ---------------------------------------------------- create BOM ---- */}
      <Modal
        open={bomOpen}
        title="新建 BOM"
        onClose={() => { if (!busy) setBomOpen(false); }}
        footer={
          <>
            <button className="btn" onClick={() => setBomOpen(false)} disabled={busy}>取消</button>
            <button className="btn btn--primary" onClick={() => void submitBom()} disabled={busy}>
              {busy ? <Loader2 size={13} className="spin" /> : null} 创建 BOM
            </button>
          </>
        }
      >
        <div className="stack" style={{ gap: 12 }}>
          <label className="field">
            <span className="field__label">成品</span>
            <select className="input" value={bomProduct} onChange={(e) => setBomProduct(e.target.value)} aria-label="成品">
              <option value="">请选择成品…</option>
              {productList.map((p) => (
                <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>
              ))}
            </select>
          </label>
          <div className="row" style={{ gap: 10 }}>
            <label className="field" style={{ flex: 2 }}>
              <span className="field__label">BOM 名称</span>
              <input className="input" value={bomName} onChange={(e) => setBomName(e.target.value)} aria-label="BOM 名称" placeholder="例如 标准配置" />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span className="field__label">版本</span>
              <input className="input" value={bomVersion} onChange={(e) => setBomVersion(e.target.value)} aria-label="版本" placeholder="v1" />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span className="field__label">产出数量</span>
              <input className="input" type="number" min={1} step={1} value={bomOutputQty} onChange={(e) => setBomOutputQty(e.target.value)} aria-label="产出数量" />
            </label>
          </div>
          <div className="field">
            <span className="field__label">物料清单（单件用量为正整数）</span>
            <div className="stack" style={{ gap: 8 }}>
              {bomLines.map((line, i) => (
                <div className="row" key={i} style={{ gap: 8 }}>
                  <select
                    className="input"
                    style={{ flex: 1 }}
                    value={line.componentProductId}
                    onChange={(e) => {
                      const next = [...bomLines];
                      next[i] = { ...next[i], componentProductId: e.target.value };
                      setBomLines(next);
                    }}
                    aria-label={`第 ${i + 1} 行物料`}
                  >
                    <option value="">选择物料…</option>
                    {productList
                      .filter((p) => p.id !== bomProduct)
                      .map((p) => (
                        <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>
                      ))}
                  </select>
                  <input
                    className="input"
                    style={{ width: 86 }}
                    type="number"
                    min={1}
                    step={1}
                    value={line.qtyPerUnit}
                    onChange={(e) => {
                      const next = [...bomLines];
                      next[i] = { ...next[i], qtyPerUnit: e.target.value };
                      setBomLines(next);
                    }}
                    aria-label={`第 ${i + 1} 行用量`}
                  />
                  <button
                    className="icon-button"
                    aria-label="删除物料行"
                    disabled={bomLines.length <= 1}
                    onClick={() => setBomLines(bomLines.filter((_, idx) => idx !== i))}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
            <button
              className="btn btn--sm"
              style={{ alignSelf: "flex-start", marginTop: 4 }}
              onClick={() => setBomLines([...bomLines, { componentProductId: "", qtyPerUnit: "1" }])}
            >
              <Plus size={12} /> 添加物料
            </button>
          </div>
          {bomError ? <div className="callout callout--danger" role="alert"><CircleAlert size={13} /><div>{bomError}</div></div> : null}
        </div>
      </Modal>
    </>
  );
}

// -------------------------------------------------------------- badge tones --

function woBadgeTone(status: string): string {
  switch (status) {
    case "draft": return "badge--neutral";
    case "released": return "badge--info";
    case "in_progress": return "badge--warning";
    case "completed": return "badge--success";
    case "cancelled": return "badge--neutral";
    default: return "badge--neutral";
  }
}

function stepBadgeTone(status: string): string {
  switch (status) {
    case "in_progress": return "badge--info";
    case "done": return "badge--success";
    case "skipped": return "badge--neutral";
    default: return "badge--neutral";
  }
}
