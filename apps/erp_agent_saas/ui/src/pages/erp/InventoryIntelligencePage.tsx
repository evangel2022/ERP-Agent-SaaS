import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import {
  AlertTriangle, Boxes, CheckCircle2, ClipboardList, Loader2, RefreshCw, ShoppingCart,
  TriangleAlert, XCircle, ArrowRight, FileText, ShieldCheck, Plus, Trash2,
  CircleAlert, BadgeInfo, Sparkles,
} from "lucide-react";
import {
  inventoryIntelligenceApi, partyApi, productApi, agentLlmApi,
} from "../../lib/api";
import type { AgentLlmAnalyzeResult } from "../../lib/api";
import type {
  InventoryRiskAnalysis, ReplenishmentSuggestion, PurchaseDraft,
  ProcurementPolicy, Supplier, Product, Warehouse,
} from "../../lib/api";
import { ApiError } from "../../lib/http";
import { DataTable, Drawer, Tabs } from "../../components/ui/DataTable";
import type { Column } from "../../components/ui/DataTable";
import { KpiCard } from "../../components/ui/Widgets";
import { Modal } from "../../components/ui/DataTable";

// ---------------------------------------------------------------- helpers ---

function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return "当前角色无权执行该操作（权限不足）";
    return e.message || "请求失败";
  }
  if (e instanceof Error) return e.message || "请求失败";
  return "未知错误";
}

function fmtTime(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const RISK_LABEL: Record<string, string> = {
  out_of_stock: "缺货", low: "低库存", excess: "库存积压", ok: "正常", unknown: "未知",
};
const RISK_TONE: Record<string, string> = {
  out_of_stock: "danger", low: "warning", excess: "info", ok: "success", unknown: "muted",
};
const DRAFT_STATUS_LABEL: Record<string, string> = {
  draft: "草稿", pending_approval: "待审批", approved: "已审批", executed: "已执行",
  rejected: "已驳回", cancelled: "已取消",
};
const PROVENANCE_LABEL: Record<string, string> = {
  verified: "已验证数据", missing: "缺失数据", assumption: "系统假设", configured: "用户配置",
};
const PROVENANCE_TONE: Record<string, string> = {
  verified: "success", missing: "danger", assumption: "warning", configured: "info",
};

function useNotifier(onNotify?: (text: string, tone: "info" | "success" | "warning" | "danger") => void) {
  const [local, setLocal] = useState<{ text: string; tone: "info" | "success" | "warning" | "danger" } | null>(null);
  const notify = useCallback(
    (text: string, tone: "info" | "success" | "warning" | "danger" = "info") => {
      if (onNotify) onNotify(text, tone);
      else setLocal({ text, tone });
    }, [onNotify],
  );
  useEffect(() => {
    if (!local) return;
    const t = setTimeout(() => setLocal(null), 4200);
    return () => clearTimeout(t);
  }, [local]);
  const node = local ? (
    <div className={`callout callout--${local.tone}`} role="status"><CircleAlert size={13} /><div>{local.text}</div></div>
  ) : null;
  return { notify, node };
}

function LoadingBlock({ text = "正在加载…" }: { text?: string }) {
  return (
    <div className="empty-inline state-block" role="status">
      <Loader2 size={16} className="spin" style={{ display: "inline", verticalAlign: "-3px", marginRight: 6 }} />{text}
    </div>
  );
}
function ErrorBlock({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="empty-block state-block" role="alert">
      <div className="empty-block__icon"><CircleAlert size={20} /></div>
      <h3>加载失败</h3><p>{message}</p>
      <button className="btn btn--sm" onClick={onRetry}><RefreshCw size={12} /> 重试</button>
    </div>
  );
}
function StateBlock({ loading, error, onRetry, children }: { loading: boolean; error: string | null; onRetry: () => void; children: ReactNode }) {
  if (loading) return <LoadingBlock />;
  if (error) return <ErrorBlock message={error} onRetry={onRetry} />;
  return <>{children}</>;
}

// ======================================================== INVENTORY INTEL ==

export function InventoryIntelligencePage({
  onNotify,
  onOpenAudit,
}: {
  onNotify?: (text: string, tone: "info" | "success" | "warning" | "danger") => void;
  onOpenAudit?: () => void;
} = {}) {
  const { notify, node: noticeNode } = useNotifier(onNotify);

  const [tab, setTab] = useState<"risk" | "replenishment" | "drafts" | "policies">("risk");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [risk, setRisk] = useState<InventoryRiskAnalysis | null>(null);
  const [suggestions, setSuggestions] = useState<{ generatedAt: string; count: number; items: ReplenishmentSuggestion[] } | null>(null);
  const [drafts, setDrafts] = useState<PurchaseDraft[]>([]);
  const [policies, setPolicies] = useState<ProcurementPolicy[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);

  const [riskFilter, setRiskFilter] = useState("all");
  const [whFilter, setWhFilter] = useState("");
  const [catFilter, setCatFilter] = useState("");

  const [detail, setDetail] = useState<ReplenishmentSuggestion | null>(null);
  const [draftDetailId, setDraftDetailId] = useState<string | null>(null);
  const [draftDetail, setDraftDetail] = useState<PurchaseDraft | null>(null);
  const [draftDetailError, setDraftDetailError] = useState<string | null>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<PurchaseDraft | null>(null);
  const [editSupplierId, setEditSupplierId] = useState("");
  const [editWarehouseId, setEditWarehouseId] = useState("");
  const [editNote, setEditNote] = useState("");
  const [editLines, setEditLines] = useState<Array<{ productId: string; qty: number; unitPrice: string }>>([]);
  const [editError, setEditError] = useState("");
  const [editBusy, setEditBusy] = useState(false);

  const [approvalBusy, setApprovalBusy] = useState(false);
  const [llmQuestion, setLlmQuestion] = useState("分析当前库存风险，找出低于安全库存的物料。");
  const [llmBusy, setLlmBusy] = useState(false);
  const [llmResult, setLlmResult] = useState<AgentLlmAnalyzeResult | null>(null);
  const [llmError, setLlmError] = useState("");
  const [llmConfigured, setLlmConfigured] = useState<boolean | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) { setLoading(true); setError(null); }
    try {
      const params: { warehouseId?: string; category?: string; risk?: string } = {};
      if (whFilter) params.warehouseId = whFilter;
      if (catFilter) params.category = catFilter;
      if (riskFilter && riskFilter !== "all") params.risk = riskFilter;
      const [r, s, d, p, sup, prod, wh] = await Promise.all([
        inventoryIntelligenceApi.risk(params),
        inventoryIntelligenceApi.replenishment({ warehouseId: whFilter || undefined, category: catFilter || undefined }),
        inventoryIntelligenceApi.drafts(),
        inventoryIntelligenceApi.policies(),
        partyApi.suppliers(),
        productApi.list(),
        productApi.warehouses(),
      ]);
      setRisk(r);
      setSuggestions(s);
      setDrafts(d.drafts);
      setPolicies(p.policies);
      setSuppliers(sup.suppliers);
      setProducts(prod.products);
      setWarehouses(wh.warehouses);
      try { const st = await agentLlmApi.status(); setLlmConfigured(st.configured); } catch { /* non-fatal */ }
    } catch (e) {
      if (!silent) setError(errorMessage(e));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [riskFilter, whFilter, catFilter]);

  useEffect(() => { void load(); }, [load]);

  // ---- draft detail ------------------------------------------------------
  const loadDraftDetail = useCallback(async (id: string) => {
    setDraftDetailError(null);
    setDraftDetail(null);
    try {
      const r = await inventoryIntelligenceApi.draft(id);
      setDraftDetail(r.draft);
    } catch (e) {
      setDraftDetailError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    if (draftDetailId) void loadDraftDetail(draftDetailId);
  }, [draftDetailId, loadDraftDetail]);

  // ---- create draft from suggestion -------------------------------------
  const openCreateFromSuggestion = (s: ReplenishmentSuggestion) => {
    setEditTarget(null);
    setEditSupplierId(suppliers.find((x) => x.status === "active")?.id ?? suppliers[0]?.id ?? "");
    setEditWarehouseId(s.warehouseId);
    setEditNote(`由补货建议生成：${s.sku} ${s.name}`);
    setEditLines([{ productId: s.productId, qty: s.suggestedQty, unitPrice: "" }]);
    setEditError("");
    setEditOpen(true);
  };

  const openEditDraft = (d: PurchaseDraft) => {
    if (!["draft", "pending_approval", "rejected"].includes(d.status)) {
      notify(`草稿状态为「${DRAFT_STATUS_LABEL[d.status] ?? d.status}」，不可编辑`, "warning");
      return;
    }
    setEditTarget(d);
    setEditSupplierId(d.supplierId);
    setEditWarehouseId(d.warehouseId);
    setEditNote(d.note ?? "");
    setEditLines((d.items ?? []).map((i) => ({
      productId: i.productId,
      qty: i.qty,
      unitPrice: i.unitPrice === null || i.unitPrice === undefined ? "" : String(i.unitPrice),
    })));
    setEditError("");
    setEditOpen(true);
  };

  const submitEdit = async () => {
    setEditError("");
    if (!editSupplierId) { setEditError("请选择供应商"); return; }
    if (!editWarehouseId) { setEditError("请选择仓库"); return; }
    if (editLines.length === 0) { setEditError("至少需要一行明细"); return; }
    const items = [];
    for (const l of editLines) {
      if (!l.productId) { setEditError("存在未选择产品的明细行"); return; }
      if (!Number.isInteger(l.qty) || l.qty <= 0) { setEditError("采购数量必须为正整数"); return; }
      const price = l.unitPrice.trim() === "" ? null : Number(l.unitPrice);
      if (price !== null && (!Number.isFinite(price) || price < 0)) { setEditError("单价必须是非负数字（留空表示待询价）"); return; }
      items.push({ productId: l.productId, qty: l.qty, unitPrice: price });
    }
    if (new Set(items.map((i) => i.productId)).size !== items.length) { setEditError("不能重复添加同一产品"); return; }
    setEditBusy(true);
    try {
      if (editTarget) {
        await inventoryIntelligenceApi.editDraft(editTarget.id, { supplierId: editSupplierId, warehouseId: editWarehouseId, items, note: editNote || undefined });
        notify("采购草稿已更新（原审批已失效，如需执行请重新提交审批）", "success");
      } else {
        await inventoryIntelligenceApi.createDraft({ supplierId: editSupplierId, warehouseId: editWarehouseId, items, note: editNote || undefined, idempotencyKey: `ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` });
        notify("采购草稿已创建（内部草稿，未向供应商下单）", "success");
      }
      setEditOpen(false);
      setEditTarget(null);
      await load(true);
      if (draftDetailId) await loadDraftDetail(draftDetailId);
    } catch (e) {
      setEditError(errorMessage(e));
    } finally {
      setEditBusy(false);
    }
  };

  // ---- draft actions -----------------------------------------------------
  const doAction = async (kind: "request-approval" | "cancel" | "reject" | "execute", d: PurchaseDraft) => {
    setApprovalBusy(true);
    try {
      if (kind === "request-approval") {
        const r = await inventoryIntelligenceApi.requestApproval(d.id);
        notify(`已提交审批（审批单 ${r.approvalId.slice(0, 8)}…），请到审批中心处理`, "success");
      } else if (kind === "cancel") {
        await inventoryIntelligenceApi.cancelDraft(d.id);
        notify("采购草稿已取消", "info");
      } else if (kind === "reject") {
        await inventoryIntelligenceApi.rejectDraft(d.id);
        notify("采购草稿已驳回", "warning");
      } else if (kind === "execute") {
        if (!d.approvalId) { notify("缺少审批记录，无法执行", "danger"); return; }
        const r = await inventoryIntelligenceApi.executeDraft(d.id, d.approvalId);
        notify(r.duplicate
          ? `该草稿已执行过（采购单 ${r.purchaseOrderId.slice(0, 8)}…），未重复创建`
          : `执行完成：已创建本地采购单草稿（未向供应商发送）`, "success");
      }
      await load(true);
      if (draftDetailId) await loadDraftDetail(draftDetailId);
    } catch (e) {
      notify(errorMessage(e), "danger");
    } finally {
      setApprovalBusy(false);
    }
  };

  // ---- DeepSeek agent analysis -------------------------------------------
  const runLlmAnalyze = async () => {
    const q = llmQuestion.trim();
    if (!q) { setLlmError("请输入分析问题"); return; }
    setLlmBusy(true); setLlmError(""); setLlmResult(null);
    try {
      const r = await agentLlmApi.analyze(q);
      setLlmResult(r);
      if (r.configured === false) setLlmConfigured(false);
      if (r.error) setLlmError(`${r.error.code}: ${r.error.message}`);
    } catch (e) {
      setLlmError(errorMessage(e));
    } finally {
      setLlmBusy(false);
    }
  };

  // ---- columns -----------------------------------------------------------

  const riskColumns: Column<ReplenishmentSuggestion>[] = [
    { key: "sku", header: "SKU", render: (r) => <span className="mono">{r.sku}</span>, sortValue: (r) => r.sku },
    { key: "name", header: "物料", render: (r) => r.name, sortValue: (r) => r.name },
    { key: "category", header: "分类", render: (r) => r.category ?? "—" },
    { key: "onHand", header: "现有", align: "right", render: (r) => r.onHand, sortValue: (r) => r.onHand },
    { key: "allocated", header: "已分配", align: "right", render: (r) => r.allocated },
    { key: "inTransit", header: "在途", align: "right", render: (r) => r.inTransit },
    { key: "available", header: "可用", align: "right", render: (r) => r.available, sortValue: (r) => r.available },
    { key: "reorderPoint", header: "安全线", align: "right", render: (r) => r.reorderPoint },
    { key: "risk", header: "风险", render: (r) => <span className={`pill pill--${RISK_TONE[r.risk] ?? "muted"}`}>{RISK_LABEL[r.risk] ?? r.risk}</span>, sortValue: (r) => r.risk },
    { key: "suggestedQty", header: "建议补货", align: "right", render: (r) => (r.suggestedQty > 0 ? <b>{r.suggestedQty}</b> : 0), sortValue: (r) => r.suggestedQty },
  ];

  const suggestionColumns: Column<ReplenishmentSuggestion>[] = [
    ...riskColumns,
    {
      key: "basis", header: "计算依据",
      render: (r) => <span className="muted">{r.demandBasis === "history" ? "历史需求" : "规则型"}</span>,
    },
    {
      key: "ops", header: "操作",
      render: (r) => (
        <button className="btn btn--sm" onClick={(e) => { e.stopPropagation(); openCreateFromSuggestion(r); }}>
          <Plus size={12} /> 生成采购草稿
        </button>
      ),
    },
  ];

  const draftColumns: Column<PurchaseDraft>[] = [
    { key: "number", header: "草稿号", render: (d) => <span className="mono">{d.number}</span>, sortValue: (d) => d.number },
    { key: "supplier", header: "供应商", render: (d) => d.supplierName ?? d.supplierId, sortValue: (d) => d.supplierName ?? "" },
    { key: "status", header: "状态", render: (d) => <span className={`pill pill--${d.status === "executed" ? "success" : d.status === "rejected" || d.status === "cancelled" ? "muted" : d.status === "pending_approval" || d.status === "approved" ? "warning" : "info"}`}>{DRAFT_STATUS_LABEL[d.status] ?? d.status}</span>, sortValue: (d) => d.status },
    { key: "total", header: "合计", align: "right", render: (d) => (d.pricingComplete ? `¥${d.total.toFixed(2)}` : <span className="muted">待询价</span>), sortValue: (d) => d.total },
    { key: "updatedAt", header: "更新时间", render: (d) => fmtTime(d.updatedAt) },
  ];

  const summary = risk?.summary;

  return (
    <div className="page">
      <div className="page__head">
        <div>
          <h1>库存智能分析</h1>
          <div className="page__sub">
            Inventory Intelligence — 真实库存读取 → 风险识别 → 可解释补货计算 → 采购草稿 → 人工审批 → 授权执行 → 审计追踪
          </div>
        </div>
        <div className="page__actions">
          {onOpenAudit ? <button className="btn" onClick={onOpenAudit}><FileText size={14} /> 审计日志</button> : null}
          <button className="btn" onClick={() => void load()}><RefreshCw size={14} /> 刷新</button>
        </div>
      </div>

      {noticeNode}

      <StateBlock loading={loading} error={error} onRetry={() => void load()}>
        {/* ---- risk KPI row ---- */}
        <div className="kpi-row">
          <KpiCard label="缺货" value={String(summary?.out_of_stock ?? 0)} icon={<XCircle size={16} />} tone="danger" />
          <KpiCard label="低库存" value={String(summary?.low ?? 0)} icon={<TriangleAlert size={16} />} tone="warning" />
          <KpiCard label="库存积压" value={String(summary?.excess ?? 0)} icon={<Boxes size={16} />} />
          <KpiCard label="正常 / 未知" value={`${summary?.ok ?? 0} / ${summary?.unknown ?? 0}`} icon={<CheckCircle2 size={16} />} />
          <KpiCard label="补货建议" value={String(suggestions?.count ?? 0)} icon={<ShoppingCart size={16} />} />
        </div>

        {/* ---- filters + provenance callout ---- */}
        <div className="callout callout--info" style={{ marginTop: 12 }}>
          <ShieldCheck size={14} />
          <div>
            <b>数据来源与口径</b>
            <div className="muted" style={{ fontSize: 12, lineHeight: 1.6 }}>
              可用库存 = 现有库存 − 已分配 + 在途采购；净需求 = 预测需求 + 安全库存 − 可用库存；
              建议补货 = 按包装倍数向上取整且不低于最低采购量。计算依据在详情中标注为
              <span className="pill pill--success" style={{ margin: "0 3px" }}>已验证数据</span>
              <span className="pill pill--warning" style={{ margin: "0 3px" }}>系统假设</span>
              <span className="pill pill--info" style={{ margin: "0 3px" }}>用户配置</span>
              <span className="pill pill--danger" style={{ margin: "0 3px" }}>缺失数据</span>
              ；历史需求不足 30 天时降级为规则型建议，不伪造预测。
              {risk ? <> 生成时间 {fmtTime(risk.generatedAt)}。</> : null}
            </div>
          </div>
        </div>

        <div className="toolbar" style={{ marginTop: 12, display: "flex", gap: 8, flexWrap: "wrap" }}>
          <select className="input" value={riskFilter} onChange={(e) => setRiskFilter(e.target.value)} aria-label="风险级别">
            <option value="all">全部风险级别</option>
            <option value="risk">仅风险（缺货/低库存）</option>
            <option value="out_of_stock">缺货</option>
            <option value="low">低库存</option>
            <option value="excess">库存积压</option>
            <option value="ok">正常</option>
          </select>
          <select className="input" value={whFilter} onChange={(e) => setWhFilter(e.target.value)} aria-label="仓库">
            <option value="">全部仓库</option>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
          </select>
          <select className="input" value={catFilter} onChange={(e) => setCatFilter(e.target.value)} aria-label="物料分类">
            <option value="">全部分类</option>
            {Array.from(new Set((risk?.items ?? []).map((i) => i.category).filter(Boolean) as string[])).map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>

        {/* ---- DeepSeek Agent analysis ---- */}
        <div className="card" style={{ marginTop: 12, padding: 12 }}>
          <div className="section-title" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span><Sparkles size={14} style={{ verticalAlign: "-2px", marginRight: 6 }} /> DeepSeek 库存智能分析（Agent 工具）</span>
            <span className="muted" style={{ fontSize: 11.5 }}>
              {llmConfigured === null ? "检查中…" : llmConfigured ? "已配置真实 DeepSeek（服务端密钥）" : "未配置 DEEPSEEK_API_KEY（将诚实降级，不伪造）"}
            </span>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <input className="input" style={{ flex: 1 }} value={llmQuestion}
              onChange={(e) => setLlmQuestion(e.target.value)}
              placeholder="例如：分析当前库存风险，找出低于安全库存的物料" aria-label="DeepSeek 分析问题" />
            <button className="btn btn--primary" onClick={() => void runLlmAnalyze()} disabled={llmBusy}>
              {llmBusy ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />} {llmBusy ? "分析中…" : "DeepSeek 分析"}
            </button>
          </div>
          {llmError ? <div className="callout callout--danger" role="alert" style={{ marginTop: 8 }}><CircleAlert size={13} /><div>{llmError}</div></div> : null}
          {llmResult ? (
            <div style={{ marginTop: 10 }}>
              {llmResult.configured === false ? (
                <div className="callout callout--warning"><AlertTriangle size={13} /><div>{llmResult.reason ?? "LLM 未配置"}</div></div>
              ) : (
                <div>
                  {llmResult.answer ? (
                    <div className="callout callout--info"><Sparkles size={13} /><div style={{ whiteSpace: "pre-wrap" }}>{llmResult.answer}</div></div>
                  ) : null}
                  {llmResult.toolCalls && llmResult.toolCalls.length > 0 ? (
                    <div style={{ marginTop: 8 }}>
                      <div className="muted" style={{ fontSize: 11.5, marginBottom: 4 }}>工具执行过程</div>
                      <table className="table table--compact">
                        <tbody>
                          {llmResult.toolCalls.map((tc, i) => (
                            <tr key={i}>
                              <td className="mono">{tc.tool}</td>
                              <td>{tc.ok ? <span className="pill pill--success">已执行（只读）</span> : tc.approvalRequired ? <span className="pill pill--warning">需人工审批</span> : <span className="pill pill--danger">被拒绝</span>}</td>
                              <td className="muted" style={{ fontSize: 11.5 }}>{tc.approvalRequired ? "R2 工具：模型不能直接执行，请在采购草稿提交审批" : tc.denied ? tc.denied : (tc.summary ?? "")}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                  {llmResult.approvalRequired ? (
                    <div className="callout callout--warning" style={{ marginTop: 8 }}>
                      <ShieldCheck size={13} /><div>模型请求了需要审批的操作（创建采购草稿）。请在「补货建议」生成草稿并在审批中心处理；模型不能绕过审批。</div>
                    </div>
                  ) : null}
                  {llmResult.roundLimitHit ? (
                    <div className="callout callout--warning" style={{ marginTop: 8 }}>
                      <AlertTriangle size={13} /><div>工具调用轮数达到上限（{llmResult.rounds} 轮），未生成最终回答。可简化问题后重试。</div>
                    </div>
                  ) : null}
                  {llmResult.toolCalls?.some((tc) => tc.failed) ? (
                    <div className="callout callout--danger" style={{ marginTop: 8 }}>
                      <CircleAlert size={13} /><div>有工具执行失败：{llmResult.toolCalls.filter((tc) => tc.failed).map((tc) => `${tc.tool}: ${tc.failed}`).join("；")}</div>
                    </div>
                  ) : null}
                  {llmResult.error && ["TIMEOUT", "SERVER", "NETWORK", "RATE_LIMITED", "BAD_REQUEST", "AUTH"].includes(llmResult.error.code) ? (
                    <div className="callout callout--warning" style={{ marginTop: 8 }}>
                      <AlertTriangle size={13} /><div>
                        模型调用失败（{llmResult.error.code}）：{llmResult.error.code === "TIMEOUT" ? "请求超时，可稍后重试" : llmResult.error.message}。
                        未生成任何伪造结论；业务数据仍可在上方风险/补货列表中查看。
                      </div>
                    </div>
                  ) : null}
                  {llmResult.error && !["TIMEOUT", "SERVER", "NETWORK", "RATE_LIMITED", "BAD_REQUEST", "AUTH"].includes(llmResult.error.code) ? (
                    <div className="callout callout--danger" style={{ marginTop: 8 }}><CircleAlert size={13} /><div>{llmResult.error.code}: {llmResult.error.message}</div></div>
                  ) : null}
                  {typeof llmResult.rounds === "number" && llmResult.rounds > 0 ? (
                    <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>共 {llmResult.rounds} 轮模型调用{llmResult.contextTrimmed ? `（上下文裁剪 ${llmResult.contextTrimmed} 条）` : ""}{llmResult.notes?.length ? `；${llmResult.notes.join("；")}` : ""}</div>
                  ) : null}
                </div>
              )}
            </div>
          ) : null}
          <div className="muted" style={{ fontSize: 11.5, marginTop: 8 }}>
            业务数值全部来自后端工具的真实结果，模型不能编造库存/报价/状态；创建采购草稿属于 R2，必须经人工审批。
          </div>
        </div>

        <div style={{ marginTop: 12 }}>
          <Tabs
            tabs={[
              { id: "risk", label: "库存风险", count: summary?.total ?? 0 },
              { id: "replenishment", label: "补货建议", count: suggestions?.count ?? 0 },
              { id: "drafts", label: "采购草稿", count: drafts.length },
              { id: "policies", label: "采购策略", count: policies.length },
            ]}
            value={tab}
            onChange={(v) => setTab(v as "risk" | "replenishment" | "drafts" | "policies")}
          />
        </div>

        {tab === "risk" ? (
          <div style={{ marginTop: 10 }}>
            <DataTable
              columns={riskColumns}
              rows={risk?.items ?? []}
              getKey={(r) => `${r.productId}@${r.warehouseId}`}
              onRowClick={(r) => setDetail(r)}
              emptyText="当前筛选条件下没有库存记录"
              pageSize={12}
            />
          </div>
        ) : null}

        {tab === "replenishment" ? (
          <div style={{ marginTop: 10 }}>
            <DataTable
              columns={suggestionColumns}
              rows={suggestions?.items ?? []}
              getKey={(r) => `${r.productId}@${r.warehouseId}`}
              onRowClick={(r) => setDetail(r)}
              emptyText="当前没有需要补货的物料（或库存充足）"
              pageSize={12}
            />
          </div>
        ) : null}

        {tab === "drafts" ? (
          <div style={{ marginTop: 10 }}>
            <DataTable
              columns={draftColumns}
              rows={drafts}
              getKey={(d) => d.id}
              onRowClick={(d) => setDraftDetailId(d.id)}
              emptyText="还没有采购草稿。可在「补货建议」中点击「生成采购草稿」。"
              pageSize={12}
            />
            <div className="muted" style={{ fontSize: 11.5, marginTop: 8 }}>
              <BadgeInfo size={12} style={{ verticalAlign: "-2px", marginRight: 4 }} />
              采购草稿是<strong>内部可编辑建议</strong>；审批并执行后只会创建<strong>本地采购单草稿</strong>，不会向供应商发送任何订单，也不会改变库存。
            </div>
          </div>
        ) : null}

        {tab === "policies" ? (
          <div style={{ marginTop: 10 }}>
            <DataTable
              columns={[
                { key: "sku", header: "SKU", render: (p: ProcurementPolicy) => <span className="mono">{p.sku ?? p.productId.slice(0, 8)}</span> },
                { key: "name", header: "物料", render: (p: ProcurementPolicy) => p.productName ?? "—" },
                { key: "wh", header: "仓库", render: (p: ProcurementPolicy) => p.warehouseCode ?? p.warehouseId.slice(0, 8) },
                { key: "safety", header: "安全库存", align: "right", render: (p: ProcurementPolicy) => p.safetyStock },
                { key: "min", header: "最低采购量", align: "right", render: (p: ProcurementPolicy) => p.minOrderQty },
                { key: "pack", header: "包装倍数", align: "right", render: (p: ProcurementPolicy) => p.packMultiple },
                { key: "lead", header: "供货周期", align: "right", render: (p: ProcurementPolicy) => (p.leadDaysOverride == null ? "默认" : `${p.leadDaysOverride} 天`) },
              ] as Column<ProcurementPolicy>[]}
              rows={policies}
              getKey={(p) => `${p.productId}@${p.warehouseId}`}
              emptyText="尚未配置采购策略；未配置时使用系统假设（安全库存=安全线、最低采购量=1、包装倍数=1、供货周期=7 天）。"
              pageSize={10}
            />
            <div className="muted" style={{ fontSize: 11.5, marginTop: 8 }}>
              可在「补货建议」中选中某物料后，在详情中调整并保存策略（需要 write:stock 权限）。
            </div>
          </div>
        ) : null}
      </StateBlock>

      {/* ---- suggestion detail drawer ---- */}
      <Drawer open={!!detail} title={detail ? `${detail.sku} · ${detail.name}` : ""} onClose={() => setDetail(null)}>
        {detail ? (
          <div>
            <div className="detail-grid">
              <div><span className="muted">风险级别</span><div><span className={`pill pill--${RISK_TONE[detail.risk] ?? "muted"}`}>{RISK_LABEL[detail.risk] ?? detail.risk}</span></div></div>
              <div><span className="muted">可用库存</span><div><b>{detail.available}</b></div></div>
              <div><span className="muted">在途采购</span><div>{detail.inTransit}</div></div>
              <div><span className="muted">建议补货</span><div><b>{detail.suggestedQty}</b> {detail.unit ?? ""}</div></div>
            </div>
            <h4 style={{ marginTop: 14 }}>计算依据</h4>
            <table className="table table--compact">
              <tbody>
                {detail.basis.map((b) => (
                  <tr key={b.key}>
                    <td>{b.label}</td>
                    <td style={{ textAlign: "right" }}><b>{b.value ?? "—"}</b> {b.unit ?? ""}</td>
                    <td><span className={`pill pill--${PROVENANCE_TONE[b.provenance]}`}>{PROVENANCE_LABEL[b.provenance]}</span></td>
                    <td className="muted" style={{ fontSize: 11.5 }}>{b.note ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {detail.missing.length > 0 ? (
              <div className="callout callout--warning" style={{ marginTop: 10 }}>
                <AlertTriangle size={13} />
                <div><b>缺失 / 假设说明</b><ul style={{ margin: "4px 0 0 16px", padding: 0 }}>{detail.missing.map((m, i) => <li key={i}>{m}</li>)}</ul></div>
              </div>
            ) : null}
            <div style={{ marginTop: 12, display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button className="btn btn--primary" onClick={() => { openCreateFromSuggestion(detail); }}>
                <Plus size={14} /> 生成采购草稿
              </button>
            </div>
          </div>
        ) : null}
      </Drawer>

      {/* ---- draft detail drawer ---- */}
      <Drawer
        open={!!draftDetailId}
        title={draftDetail ? `采购草稿 ${draftDetail.number}` : "采购草稿"}
        onClose={() => { setDraftDetailId(null); setDraftDetail(null); setDraftDetailError(null); }}
      >
        {draftDetailError ? <div className="callout callout--danger"><CircleAlert size={13} /><div>{draftDetailError}</div></div> : null}
        {!draftDetail && !draftDetailError ? <LoadingBlock /> : null}
        {draftDetail ? (
          <div>
            <div className="detail-grid">
              <div><span className="muted">状态</span><div><span className={`pill pill--${draftDetail.status === "executed" ? "success" : "info"}`}>{DRAFT_STATUS_LABEL[draftDetail.status] ?? draftDetail.status}</span></div></div>
              <div><span className="muted">供应商</span><div>{draftDetail.supplierName ?? draftDetail.supplierId}</div></div>
              <div><span className="muted">仓库</span><div>{draftDetail.warehouseCode ?? draftDetail.warehouseId.slice(0, 8)}</div></div>
              <div><span className="muted">合计</span><div><b>{draftDetail.pricingComplete ? `¥${draftDetail.total.toFixed(2)}` : "待询价"}</b></div></div>
            </div>

            <h4 style={{ marginTop: 14 }}>明细</h4>
            <table className="table table--compact">
              <thead><tr><th>物料</th><th style={{ textAlign: "right" }}>数量</th><th style={{ textAlign: "right" }}>单价</th><th style={{ textAlign: "right" }}>小计</th></tr></thead>
              <tbody>
                {(draftDetail.items ?? []).map((it) => (
                  <tr key={it.id}>
                    <td>{it.sku ? <><span className="mono">{it.sku}</span> {it.productName ?? ""}</> : it.productId}</td>
                    <td style={{ textAlign: "right" }}>{it.qty}</td>
                    <td style={{ textAlign: "right" }}>{it.unitPrice === null ? <span className="pill pill--warning">待询价</span> : `¥${it.unitPrice.toFixed(2)}`}</td>
                    <td style={{ textAlign: "right" }}>¥{it.amount.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {!draftDetail.pricingComplete ? (
              <div className="callout callout--warning" style={{ marginTop: 10 }}>
                <AlertTriangle size={13} /><div>有明细未定价（待询价）。补全单价并保存后才能提交审批 —— 系统不会自动填入虚构价格。</div>
              </div>
            ) : null}

            {draftDetail.error ? (
              <div className="callout callout--danger" style={{ marginTop: 10 }}><CircleAlert size={13} /><div>{draftDetail.error}</div></div>
            ) : null}

            {draftDetail.result ? (
              <div className="callout callout--success" style={{ marginTop: 10 }}>
                <CheckCircle2 size={13} />
                <div>
                  <b>执行结果验证</b>
                  <div style={{ fontSize: 12, lineHeight: 1.6 }}>
                    本地采购单状态：{draftDetail.result.purchaseOrderStatus ?? "—"}；
                    库存已变更：{draftDetail.result.stockChanged ? "是" : "否"}；
                    {draftDetail.result.note ? <> {draftDetail.result.note}</> : null}
                  </div>
                </div>
              </div>
            ) : null}

            {/* OSS 0.3.2: approval state / invalidation notice */}
            {draftDetail.status === "approved" ? (
              <div className="callout callout--success" style={{ marginTop: 10 }}>
                <ShieldCheck size={13} /><div>审批已通过（审批单 {draftDetail.approvalId ? draftDetail.approvalId.slice(0, 8) + "…" : "—"}）。参数摘要已绑定；可执行。</div>
              </div>
            ) : null}
            {draftDetail.status === "pending_approval" ? (
              <div className="callout callout--info" style={{ marginTop: 10 }}>
                <ShieldCheck size={13} /><div>等待人工审批。若现在修改参数并保存，原审批将失效，需要重新提交审批。</div>
              </div>
            ) : null}
            {draftDetail.status === "rejected" ? (
              <div className="callout callout--warning" style={{ marginTop: 10 }}>
                <AlertTriangle size={13} /><div>审批被驳回（或参数变更导致审批失效）。如需继续，请修改后重新提交审批。</div>
              </div>
            ) : null}
            {draftDetail.status === "executed" ? (
              <div className="callout callout--success" style={{ marginTop: 10 }}>
                <CheckCircle2 size={13} /><div>已执行（幂等：重复执行不会创建重复采购单）。本地采购单 {draftDetail.purchaseOrderId ? draftDetail.purchaseOrderId.slice(0, 8) + "…" : "—"}。</div>
              </div>
            ) : null}

            <h4 style={{ marginTop: 14 }}>操作</h4>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {["draft", "rejected", "pending_approval"].includes(draftDetail.status) ? (
                <button className="btn" disabled={approvalBusy} onClick={() => openEditDraft(draftDetail)}><ClipboardList size={13} /> 编辑</button>
              ) : null}
              {["draft", "rejected"].includes(draftDetail.status) ? (
                <button className="btn btn--primary" disabled={approvalBusy || !draftDetail.pricingComplete}
                  onClick={() => void doAction("request-approval", draftDetail)}>
                  <ShieldCheck size={13} /> 提交审批
                </button>
              ) : null}
              {draftDetail.status === "approved" ? (
                <button className="btn btn--primary" disabled={approvalBusy}
                  onClick={() => void doAction("execute", draftDetail)}>
                  <ArrowRight size={13} /> 执行（已审批）
                </button>
              ) : null}
              {draftDetail.status === "pending_approval" ? (
                <span className="muted" style={{ fontSize: 12, alignSelf: "center" }}>
                  等待审批中心处理（审批单 {draftDetail.approvalId ? draftDetail.approvalId.slice(0, 8) + "…" : "—"}）
                </span>
              ) : null}
              {["draft", "pending_approval", "rejected"].includes(draftDetail.status) ? (
                <button className="btn" disabled={approvalBusy} onClick={() => void doAction("cancel", draftDetail)}><Trash2 size={13} /> 取消草稿</button>
              ) : null}
            </div>
            <div className="muted" style={{ fontSize: 11.5, marginTop: 10 }}>
              执行只会创建本地采购单草稿（status=draft），不会向供应商发送订单，也不改变库存。
            </div>
          </div>
        ) : null}
      </Drawer>

      {/* ---- create / edit modal ---- */}
      <Modal
        open={editOpen}
        title={editTarget ? `编辑采购草稿 ${editTarget.number}` : "新建采购草稿"}
        onClose={() => { setEditOpen(false); setEditTarget(null); }}
      >
        <div style={{ display: "grid", gap: 10 }}>
          {editTarget ? (
            <div className="callout callout--warning">
              <AlertTriangle size={13} /><div>修改草稿后，如已有待审批/已审批的审批单，其参数摘要会失效，需要重新提交审批。</div>
            </div>
          ) : null}
          <label className="field">
            <span className="field__label">供应商</span>
            <select className="input" value={editSupplierId} onChange={(e) => setEditSupplierId(e.target.value)}>
              <option value="">请选择供应商</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span className="field__label">仓库</span>
            <select className="input" value={editWarehouseId} onChange={(e) => setEditWarehouseId(e.target.value)}>
              <option value="">请选择仓库</option>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span className="field__label">备注（可选）</span>
            <input className="input" value={editNote} onChange={(e) => setEditNote(e.target.value)} placeholder="例如：由补货建议生成" />
          </label>
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span className="field__label">明细</span>
              <button className="btn btn--sm" onClick={() => setEditLines((l) => [...l, { productId: "", qty: 1, unitPrice: "" }])}><Plus size={12} /> 添加行</button>
            </div>
            <div style={{ display: "grid", gap: 6, marginTop: 6 }}>
              {editLines.map((line, idx) => (
                <div key={idx} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <select className="input" style={{ flex: 2 }} value={line.productId}
                    onChange={(e) => setEditLines((ls) => ls.map((x, i) => i === idx ? { ...x, productId: e.target.value } : x))}>
                    <option value="">选择物料</option>
                    {products.filter((p) => p.status === "active").map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}
                  </select>
                  <input className="input" style={{ width: 90 }} type="number" min={1} value={line.qty}
                    aria-label="数量"
                    onChange={(e) => setEditLines((ls) => ls.map((x, i) => i === idx ? { ...x, qty: Number(e.target.value) } : x))} placeholder="数量" />
                  <input className="input" style={{ width: 120 }} type="number" min={0} step="0.01" value={line.unitPrice}
                    aria-label="单价"
                    onChange={(e) => setEditLines((ls) => ls.map((x, i) => i === idx ? { ...x, unitPrice: e.target.value } : x))} placeholder="单价(留空=待询价)" />
                  <button className="btn btn--sm" onClick={() => setEditLines((ls) => ls.filter((_, i) => i !== idx))} aria-label="删除行"><Trash2 size={12} /></button>
                </div>
              ))}
            </div>
            <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>
              单价留空表示「待询价」，不会自动填入虚构金额；存在待询价明细时不能提交审批。
            </div>
          </div>
          {editError ? <div className="callout callout--danger" role="alert"><CircleAlert size={13} /><div>{editError}</div></div> : null}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button className="btn" onClick={() => { setEditOpen(false); setEditTarget(null); }} disabled={editBusy}>取消</button>
            <button className="btn btn--primary" onClick={() => void submitEdit()} disabled={editBusy}>
              {editBusy ? <Loader2 size={13} className="spin" /> : null} {editTarget ? "保存修改" : "创建草稿"}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}






