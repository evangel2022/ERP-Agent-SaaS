/**
 * Typed API for ERP Agent SaaS (OSS 0.1.0).
 * Every function hits the real local backend; there is no fallback to static data.
 */
import { request } from "./http";

// ------------------------------------------------------------------ types --

export interface SessionUser { id: string; email: string; name: string; role: string }
export interface TenantInfo { id: string; name: string; slug: string; plan?: string; currency?: string }

export interface Kpi { value: number; label?: string; grossMargin?: number }
export interface OverviewResponse {
  kpis: { revenue: Kpi; grossProfit: Kpi; cash: Kpi; pendingApprovals: number };
  series: Array<{ label: string; revenue: number; target: number }>;
  inventory: { onHand: number; value: number; lowStock: number };
  riskItems: Array<{ id: string; title: string; detail: string; tone: string; href: string }>;
  activity: Array<{ ts: string; actor: string; actorKind: string; event: string; object: string | null }>;
  myTasks: Array<{ id: string; title: string; status: string }>;
  generatedAt: string;
}

export interface Customer {
  id: string; code: string; name: string; industry?: string | null; owner?: string | null;
  phone?: string | null; email?: string | null; city?: string | null;
  creditLimit?: number; status?: string; createdAt?: string;
  openOrders?: number; outstanding?: number;
}
export interface Supplier {
  id: string; code: string; name: string; category?: string | null; contact?: string | null;
  onTimeRate?: number; qualityRate?: number; leadDays?: number; status?: string;
}
export type Party = (Customer & { kind: "customer" }) | (Supplier & { kind: "supplier" });
export interface PartyListResponse { parties: Party[]; counts: { customers: number; suppliers: number } }

export interface Product {
  id: string; sku: string; name: string; category?: string | null; unit: string;
  price: number; cost: number; status: string;
}
export interface Warehouse { id: string; code: string; name: string; onHand?: number; skus?: number }

export interface InventoryItem {
  productId: string; warehouseId: string; sku: string; name: string; category?: string | null;
  unit: string; warehouse: string; warehouseCode: string;
  onHand: number; allocated: number; available: number; reorderPoint: number;
  value: number; belowReorder: boolean;
}
export interface InventoryResponse {
  items: InventoryItem[];
  summary: { skus: number; totalOnHand: number; totalValue: number; belowReorder: number };
  alerts: Array<{ productId: string; sku: string; name: string; onHand: number; reorderPoint: number; shortfall: number; suggestedQty: number }>;
}
export interface StockMovement { id: string; productId: string; warehouseId: string; sku: string; product: string; warehouse: string; delta: number; kind: string; reference?: string | null; createdAt: string }

export interface OrderLine { id?: string; productId: string; sku?: string; productName?: string; unit?: string; qty: number; unitPrice: number; amount?: number }
export interface SalesOrder {
  id: string; number: string; customerId: string; customerName?: string; status: string;
  currency: string; total: number; owner?: string; orderDate: string; deliveryDate?: string;
  note?: string | null; createdAt: string; updatedAt?: string; lines?: OrderLine[];
  approval?: { id: string; status: string; decidedBy?: string; decidedAt?: string } | null;
}
export interface SalesOrderList { orders: SalesOrder[]; counts: Record<string, number> }

export interface PurchaseOrder {
  id: string; number: string; supplierId: string; supplierName?: string; status: string;
  currency: string; total: number; owner?: string; orderDate: string; arrivalDate?: string;
  note?: string | null; createdAt: string; lines?: OrderLine[];
}
export interface PurchaseOrderList { orders: PurchaseOrder[]; counts: Record<string, number> }

export interface Invoice {
  id: string; number: string; customerId: string; customerName?: string;
  amount: number; paid: number; outstanding: number; dueDate: string;
  status: string; reference?: string | null; createdAt: string;
}
export interface Expense { id: string; category: string; amount: number; note?: string | null; occurredOn: string }
export interface FinanceResponse {
  invoices: Invoice[]; expenses: Expense[];
  aging: Array<{ label: string; amount: number }>;
  arTotal: number; overdueTotal: number; overdueCount: number;
  apTotal: number; expenseTotal: number;
  expenseByCategory: Array<{ category: string; amount: number }>;
}

export interface Approval {
  id: string; title: string; tool: string; objectType: string; objectRef: string;
  args: Record<string, unknown>; argsDigest: string; risk: string; reason: string;
  status: string; requestedBy: string; requestedAt: string; expiresAt: string;
  decidedBy?: string | null; decidedAt?: string | null; policyRevision: string;
  runId?: string | null; stepId?: string | null;
}
export interface ApprovalList { approvals: Approval[]; counts: Record<string, number> }

export interface AgentRun {
  id: string; title: string; goal: string; status: string; risk: string;
  createdBy: string; createdAt: string; updatedAt?: string;
  startedAt?: string | null; finishedAt?: string | null;
  result?: unknown; error?: string | null; approvalId?: string | null;
  stepCount?: number; doneSteps?: number;
}
export interface AgentStep { id: string; idx: number; title: string; state: string; detail?: string | null; startedAt?: string | null; finishedAt?: string | null }
export interface ToolCall { id: string; stepId?: string | null; tool: string; args: Record<string, unknown>; decision?: string; status: string; summary?: string; startedAt?: string; durationMs?: number }
export interface AgentRunDetail {
  run: AgentRun; steps: AgentStep[]; toolCalls: ToolCall[];
  approval: { id: string; title: string; status: string; risk: string; args: Record<string, unknown>; argsDigest: string; tool: string } | null;
}
export interface AgentScenario {
  key: string; title: string; goal: string; risk: string;
  steps: Array<{ title: string; tool?: string; gate?: string | null }>;
}

export interface AuditEvent {
  id: string; ts: string; seq: number; actor: string; actorKind: string;
  event: string; object?: string | null; detail?: string | null;
  decisionId?: string | null; prevHash?: string; hash: string;
}
export interface AuditIntegrityFlags {
  CHAIN_VALID: boolean; HISTORY_COMPLETE: boolean; HISTORY_UNKNOWN: boolean;
  INTEGRITY_BROKEN: boolean; RECOVERY_RECORDED: boolean;
}
export interface SystemEventRow {
  id: string; scope: string; chainSeq: number; eventType: string; occurredAt: string;
  actor: string; actorKind: string; tenantId?: string | null;
  recoveryOperation?: string | null; reason?: string | null; affectedScope?: string | null;
  evidenceReference?: string | null; previousChainStatus?: string | null;
  resultingChainStatus?: string | null; integrityStatus?: string | null;
  prevHash?: string; hash?: string; createdAt?: string;
}
export interface AuditIntegrityResponse {
  tenantId: string;
  statuses: string[];
  flags: AuditIntegrityFlags;
  chain: { ok: boolean; checked: number; brokenAt?: number; reason?: string };
  historyNote: string;
  recoveryEvents: SystemEventRow[];
  systemChain?: { scope: string; ok: boolean; rows: number };
}
export interface AuditResponse {
  events: AuditEvent[];
  chain: { ok: boolean; checked: number; brokenAt?: number };
  integrity?: AuditIntegrityResponse;
}

export interface UserRow { id: string; email: string; name: string; role: string; department?: string | null; active: boolean; lastLoginAt?: string | null; createdAt: string }
export interface UsersResponse { users: UserRow[]; roles: Array<{ role: string; permissions: string[] }> }

export interface Insight {
  id: string; title: string; conclusion: string; impact: string; method: string;
  source: string; scope: string; risk: string; confidence: number; action: string; href: string;
}

export interface CopilotBlock {
  kind: "kpi" | "table" | "list" | "callout" | "text";
  title?: string; text?: string; tone?: string;
  columns?: string[]; rows?: string[][];
  items?: Array<{ text: string; meta?: string; tone?: string }>;
  metrics?: Array<{ label: string; value: string; delta?: number }>;
}
export interface CopilotAction {
  id: string; title: string; toolName: string; risk: "R1" | "R2" | "R3";
  params: Array<{ label: string; value: string }>; reversible: boolean;
}
export interface CopilotAnswer {
  id: string; question: string; summary: string; blocks: CopilotBlock[];
  evidence: { source: string; scope: string; confidence: number; method: string };
  actions: CopilotAction[]; followUps: string[]; mode: string; provider: string;
}

export interface MetaResponse {
  name: string; version: string; authRequired: boolean; llmProvider: string;
  implemented: Record<string, boolean>;
  notImplemented: Record<string, string>;
}

export interface ReportsResponse {
  salesByStatus: Array<{ status: string; count: number; total: number }>;
  topCustomers: Array<{ name: string; total: number; orders: number }>;
  notImplemented: string[];
}

// ------------------------------------------------------------------- auth --

export const authApi = {
  login: (email: string, password: string) =>
    request<{ token: string; expiresAt: string; user: SessionUser }>("/api/auth/login", {
      method: "POST", body: { email, password },
    }),
  logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  me: () => request<{ user: SessionUser; tenant: TenantInfo; tenants: Array<TenantInfo & { current: boolean }> }>("/api/auth/me"),
  meta: () => request<MetaResponse>("/api/meta"),
};

// -------------------------------------------------------------- overview --

export const overviewApi = {
  get: () => request<OverviewResponse>("/api/overview"),
};

// --------------------------------------------------------------- parties --

export const partyApi = {
  list: (params?: { q?: string; kind?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set("q", params.q);
    if (params?.kind) qs.set("kind", params.kind);
    return request<PartyListResponse>(`/api/parties${qs.toString() ? "?" + qs : ""}`);
  },
  customers: () => request<{ customers: Customer[] }>("/api/customers"),
  customer: (id: string) => request<{
    customer: Customer;
    orders: Array<{ id: string; number: string; status: string; total: number; orderDate: string }>;
    invoices: Array<{ id: string; number: string; amount: number; dueDate: string; status: string }>;
  }>(`/api/customers/${id}`),
  createCustomer: (body: Partial<Customer> & { code: string; name: string }) =>
    request<{ customer: Customer }>("/api/customers", { method: "POST", body }),
  updateCustomer: (id: string, body: Partial<Customer>) =>
    request<{ customer: Customer }>(`/api/customers/${id}`, { method: "PATCH", body }),
  suppliers: () => request<{ suppliers: Supplier[] }>("/api/suppliers"),
  createSupplier: (body: Partial<Supplier> & { code: string; name: string }) =>
    request<{ supplier: Supplier }>("/api/suppliers", { method: "POST", body }),
};

// -------------------------------------------------------------- products --

export const productApi = {
  list: (q?: string) => request<{ products: Product[] }>(`/api/products${q ? "?q=" + encodeURIComponent(q) : ""}`),
  get: (id: string) => request<{ product: Product; stock: Array<{ warehouseId: string; warehouse: string; warehouseCode: string; onHand: number; allocated: number; reorderPoint: number; available: number }> }>(`/api/products/${id}`),
  create: (body: Partial<Product> & { sku: string; name: string; price: number }) =>
    request<{ product: Product }>("/api/products", { method: "POST", body }),
  update: (id: string, body: Partial<Product>) =>
    request<{ product: Product }>(`/api/products/${id}`, { method: "PATCH", body }),
  warehouses: () => request<{ warehouses: Warehouse[] }>("/api/warehouses"),
  createWarehouse: (body: { code: string; name: string }) =>
    request<{ warehouse: Warehouse }>("/api/warehouses", { method: "POST", body }),
};

// ------------------------------------------------------------- inventory --

export const inventoryApi = {
  get: () => request<InventoryResponse>("/api/inventory"),
  movements: (limit = 100) => request<{ movements: StockMovement[] }>(`/api/inventory/movements?limit=${limit}`),
  adjust: (body: { productId: string; warehouseId: string; delta: number; kind: string; reference?: string }) =>
    request<{ ok: boolean; onHand: number; movementId: string }>("/api/inventory/adjust", { method: "POST", body }),
};

// ----------------------------------------------------------------- sales --

export const salesApi = {
  orders: (params?: { q?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set("q", params.q);
    if (params?.status) qs.set("status", params.status);
    return request<SalesOrderList>(`/api/sales/orders${qs.toString() ? "?" + qs : ""}`);
  },
  order: (id: string) => request<{ order: SalesOrder; approval: SalesOrder["approval"] }>(`/api/sales/orders/${id}`),
  create: (body: { customerId: string; lines: Array<{ productId: string; qty: number; unitPrice?: number }>; note?: string; deliveryDate?: string }) =>
    request<{ order: SalesOrder }>("/api/sales/orders", { method: "POST", body }),
  confirm: (id: string, allocate = true) =>
    request<{ order: SalesOrder; allocated: Array<{ productId: string; warehouseId: string; qty: number }> }>(`/api/sales/orders/${id}/confirm`, { method: "POST", body: { allocate } }),
  ship: (id: string) =>
    request<{ order: SalesOrder; shipped: Array<{ productId: string; qty: number }> }>(`/api/sales/orders/${id}/ship`, { method: "POST" }),
  cancel: (id: string) => request<{ order: SalesOrder }>(`/api/sales/orders/${id}/cancel`, { method: "POST" }),
};

// ------------------------------------------------------------ purchasing --

export const purchasingApi = {
  orders: (params?: { q?: string }) =>
    request<PurchaseOrderList>(`/api/purchasing/orders${params?.q ? "?q=" + encodeURIComponent(params.q) : ""}`),
  order: (id: string) => request<{ order: PurchaseOrder }>(`/api/purchasing/orders/${id}`),
  create: (body: { supplierId: string; lines: Array<{ productId: string; qty: number; unitPrice?: number }>; note?: string }) =>
    request<{ order: PurchaseOrder }>("/api/purchasing/orders", { method: "POST", body }),
  receive: (id: string) =>
    request<{ order: PurchaseOrder; received: Array<{ productId: string; qty: number }> }>(`/api/purchasing/orders/${id}/receive`, { method: "POST" }),
};

// --------------------------------------------------------------- finance --

export const financeApi = {
  get: () => request<FinanceResponse>("/api/finance"),
  createInvoice: (body: { customerId: string; amount: number; dueDate?: string; reference?: string }) =>
    request<{ invoice: Invoice }>("/api/invoices", { method: "POST", body }),
  payInvoice: (id: string, amount?: number) =>
    request<{ invoice: Invoice }>(`/api/invoices/${id}/pay`, { method: "POST", body: amount !== undefined ? { amount } : {} }),
  createExpense: (body: { category: string; amount: number; note?: string; occurredOn?: string }) =>
    request<{ expense: Expense }>("/api/expenses", { method: "POST", body }),
};

// ------------------------------------------------------------- approvals --

export const approvalApi = {
  list: (status?: string) => request<ApprovalList>(`/api/approvals${status ? "?status=" + status : ""}`),
  get: (id: string) => request<{ approval: Approval; history: Array<{ id: string; ts: string; actor: string; event: string; detail?: string | null }> }>(`/api/approvals/${id}`),
  decide: (id: string, decision: "approved" | "rejected", note?: string) =>
    request<{ approval: Approval }>(`/api/approvals/${id}/decide`, { method: "POST", body: { decision, note } }),
};

// ----------------------------------------------------------------- agent --

export const agentApi = {
  scenarios: () => request<{ scenarios: AgentScenario[] }>("/api/agent/scenarios"),
  tools: () => request<{ tools: Array<{ name: string; title: string; risk: string; requiresApproval: boolean; policy: unknown }>; forbidden: string[] }>("/api/agent/tools"),
  runs: (status?: string) => request<{ runs: AgentRun[] }>(`/api/agent/runs${status ? "?status=" + status : ""}`),
  run: (id: string) => request<AgentRunDetail>(`/api/agent/runs/${id}`),
  create: (scenario: string, idempotencyKey?: string) =>
    request<{ run: AgentRun; created: boolean }>("/api/agent/runs", { method: "POST", body: { scenario, idempotencyKey } }),
  cancel: (id: string) => request<{ ok: boolean; run: AgentRun }>(`/api/agent/runs/${id}/cancel`, { method: "POST" }),
  retry: (id: string) => request<{ ok: boolean; run: AgentRun }>(`/api/agent/runs/${id}/retry`, { method: "POST" }),
  advance: (id: string) => request<{ ok: boolean; run: AgentRun }>(`/api/agent/runs/${id}/advance`, { method: "POST" }),
};

// ------------------------------------------------------------ governance --

export const auditApi = {
  list: (limit = 200) => request<AuditResponse>(`/api/audit?limit=${limit}`),
  integrity: () => request<AuditIntegrityResponse>("/api/audit/integrity"),
};

export const usersApi = {
  list: () => request<UsersResponse>("/api/users"),
};

export const insightsApi = {
  list: () => request<{ insights: Insight[]; generatedAt: string; ruleBased: boolean }>("/api/insights"),
};

export const reportsApi = {
  get: () => request<ReportsResponse>("/api/reports"),
};

// --------------------------------------------------------------- copilot --

export const copilotApi = {
  ask: (question: string, context?: { page?: string; selection?: string | null }) =>
    request<CopilotAnswer>("/api/copilot/ask", { method: "POST", body: { question, context } }),
};

// ==========================================================================
// OSS 0.2.0 — six new business modules + AI provider
// ==========================================================================

export interface BomItem { id?: string; componentProductId: string; qtyPerUnit: number; componentSku?: string; componentName?: string }
export interface Bom { id: string; productId: string; productName?: string; name: string; version: string; active: boolean; outputQty: number; itemCount?: number; items?: BomItem[]; createdAt?: string }
export interface WorkOrderStep { id: string; idx: number; name: string; status: string; workCenter?: string | null; startedAt?: string; finishedAt?: string }
export interface WorkOrderMaterial { id: string; componentProductId: string; componentSku?: string; componentName?: string; requiredQty: number; issuedQty: number; onHand?: number }
export interface WorkOrder {
  id: string; number: string; productId: string; productName?: string; qty: number; status: string;
  bomId?: string | null; warehouseId?: string | null; plannedStart?: string | null; plannedEnd?: string | null;
  createdBy?: string; createdAt?: string; releasedAt?: string | null; completedAt?: string | null; note?: string | null;
  steps?: WorkOrderStep[]; materials?: WorkOrderMaterial[];
}
export interface ProductionSummary { byStatus: Record<string, number>; totalPlannedQty: number; materialShortages: number }

export interface Department { id: string; code: string; name: string; managerName?: string | null }
export interface Position { id: string; title: string; grade?: string | null; departmentId?: string | null }
export interface Employee {
  id: string; employeeNo: string; name: string; email?: string | null; phone?: string | null;
  departmentId?: string | null; departmentName?: string | null; positionId?: string | null; positionName?: string | null;
  managerId?: string | null; status: string; hireDate?: string | null; terminationDate?: string | null;
  changes?: Array<{ id: string; changeType: string; fromValue?: string | null; toValue?: string | null; effectiveDate: string; reason?: string | null; createdAt: string }>;
}
export interface HrSummary { total: number; byStatus: Record<string, number>; byDepartment: Array<{ department: string; count: number }> }

export interface AutomationRule {
  id: string; name: string; description?: string | null; triggerType: string; triggerConfig: Record<string, unknown>;
  actionType: string; actionConfig: Record<string, unknown>; enabled: boolean; lastRunAt?: string | null;
  createdBy?: string; createdAt?: string; updatedAt?: string; runCount?: number;
}
export interface AutomationRun { id: string; ruleId: string; ruleName?: string; status: string; detail?: string | null; idempotencyKey?: string; createdAt: string }

export interface NotificationItem {
  id: string; category: string; title: string; body?: string | null;
  objectType?: string | null; objectId?: string | null; readAt?: string | null;
  createdAt: string; userId?: string | null;
}
export interface SearchResult { type: string; id: string; title: string; subtitle?: string; href: string }

export interface FinancialsResponse {
  period: { from: string; to: string; basis: string };
  revenue: { value: number; orderCount: number; note: string };
  costOfGoods: { value: number; note: string };
  grossProfit: { value: number; marginPct: number };
  expenses: { value: number; byCategory: Array<{ category: string; amount: number }> };
  operatingProfit: { value: number };
  receivables: { total: number; open: number; overdue: number; overdueCount: number; note: string };
  payables: { total: number; note: string };
  cashFlow: { inflow: { value: number; note: string }; outflow: { value: number; note: string }; net: number; note: string };
  distinctions: { revenueConfirmed: number; revenueOrdered: number; receivable: number; cashReceived: number };
  generatedAt: string;
}
export interface FinancialStatement { title: string; lines: Array<{ label: string; value: number; note?: string }>; total?: number; note: string; generatedAt?: string; asOf?: string }

export interface AiStatus {
  provider: string; configured: boolean; model: string; baseUrl: string;
  timeoutMs: number; maxRetries: number; maxOutputTokens: number;
  recent: Array<{ ts: string; ok: boolean; model?: string; elapsedMs?: number; promptTokens?: number; completionTokens?: number; totalTokens?: number; errorCode?: string }>;
}

export const productionApi = {
  boms: () => request<{ boms: Bom[] }>("/api/production/boms"),
  bom: (id: string) => request<{ bom: Bom; items: BomItem[] }>(`/api/production/boms/${id}`),
  createBom: (body: { productId: string; name: string; version?: string; outputQty?: number; items: Array<{ componentProductId: string; qtyPerUnit: number }> }) =>
    request<{ bom: Bom }>("/api/production/boms", { method: "POST", body }),
  patchBom: (id: string, body: { active?: boolean; name?: string }) => request<{ bom: Bom }>(`/api/production/boms/${id}`, { method: "PATCH", body }),
  orders: (params?: { status?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.q) qs.set("q", params.q);
    return request<{ orders: WorkOrder[] }>(`/api/production/orders${qs.toString() ? "?" + qs : ""}`);
  },
  order: (id: string) => request<{ order: WorkOrder; steps: WorkOrderStep[]; materials: WorkOrderMaterial[] }>(`/api/production/orders/${id}`),
  createOrder: (body: { productId: string; qty: number; bomId?: string; warehouseId?: string; plannedStart?: string; plannedEnd?: string; note?: string }) =>
    request<{ order: WorkOrder }>("/api/production/orders", { method: "POST", body }),
  releaseOrder: (id: string) => request<{ order: WorkOrder }>(`/api/production/orders/${id}/release`, { method: "POST" }),
  updateStep: (id: string, body: { stepId: string; status: string }) => request<{ order: WorkOrder }>(`/api/production/orders/${id}/step`, { method: "POST", body }),
  issueMaterial: (id: string, body: { componentProductId: string; qty: number; warehouseId?: string }) =>
    request<{ ok: boolean }>(`/api/production/orders/${id}/issue`, { method: "POST", body }),
  completeOrder: (id: string, body?: { warehouseId?: string }) => request<{ order: WorkOrder }>(`/api/production/orders/${id}/complete`, { method: "POST", body: body ?? {} }),
  cancelOrder: (id: string) => request<{ order: WorkOrder }>(`/api/production/orders/${id}/cancel`, { method: "POST" }),
  summary: () => request<ProductionSummary>("/api/production/summary"),
};

export const hrApi = {
  departments: () => request<{ departments: Department[] }>("/api/hr/departments"),
  createDepartment: (body: { code: string; name: string; managerName?: string }) => request<{ department: Department }>("/api/hr/departments", { method: "POST", body }),
  positions: () => request<{ positions: Position[] }>("/api/hr/positions"),
  createPosition: (body: { title: string; grade?: string; departmentId?: string }) => request<{ position: Position }>("/api/hr/positions", { method: "POST", body }),
  employees: (params?: { status?: string; q?: string; departmentId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.q) qs.set("q", params.q);
    if (params?.departmentId) qs.set("departmentId", params.departmentId);
    return request<{ employees: Employee[] }>(`/api/hr/employees${qs.toString() ? "?" + qs : ""}`);
  },
  employee: (id: string) => request<{ employee: Employee; changes?: Employee["changes"] }>(`/api/hr/employees/${id}`),
  createEmployee: (body: { employeeNo: string; name: string; email?: string; phone?: string; departmentId?: string; positionId?: string; hireDate?: string; status?: string }) =>
    request<{ employee: Employee }>("/api/hr/employees", { method: "POST", body }),
  updateEmployee: (id: string, body: Partial<Employee>) => request<{ employee: Employee }>(`/api/hr/employees/${id}`, { method: "PATCH", body }),
  changeEmployee: (id: string, body: { changeType: string; fromValue?: string; toValue?: string; effectiveDate?: string; reason?: string }) =>
    request<{ ok: boolean }>(`/api/hr/employees/${id}/change`, { method: "POST", body }),
  summary: () => request<HrSummary>("/api/hr/summary"),
};

export const automationApi = {
  rules: () => request<{ rules: AutomationRule[]; triggerTypes: string[]; actionTypes: string[] }>("/api/automation/rules"),
  rule: (id: string) => request<{ rule: AutomationRule; runs: AutomationRun[] }>(`/api/automation/rules/${id}`),
  create: (body: Partial<AutomationRule>) => request<{ rule: AutomationRule }>("/api/automation/rules", { method: "POST", body }),
  update: (id: string, body: Partial<AutomationRule>) => request<{ rule: AutomationRule }>(`/api/automation/rules/${id}`, { method: "PATCH", body }),
  enable: (id: string) => request<{ rule: AutomationRule; ok: boolean }>(`/api/automation/rules/${id}/enable`, { method: "POST" }),
  disable: (id: string) => request<{ rule: AutomationRule; ok: boolean }>(`/api/automation/rules/${id}/disable`, { method: "POST" }),
  run: (id: string) => request<{ executed: boolean; reason?: string; duplicate?: boolean; run?: AutomationRun; action?: unknown }>(`/api/automation/rules/${id}/run`, { method: "POST" }),
  runs: (ruleId?: string) => request<{ runs: AutomationRun[] }>(`/api/automation/runs${ruleId ? "?ruleId=" + ruleId : ""}`),
};

export const notificationApi = {
  list: (params?: { unread?: boolean; category?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.unread) qs.set("unread", "1");
    if (params?.category) qs.set("category", params.category);
    if (params?.limit) qs.set("limit", String(params.limit));
    return request<{ notifications: NotificationItem[]; unreadCount: number; total: number }>(`/api/notifications${qs.toString() ? "?" + qs : ""}`);
  },
  unreadCount: () => request<{ count: number }>("/api/notifications/unread-count"),
  create: (body: { category: string; title: string; body?: string; objectType?: string; objectId?: string; userId?: string }) =>
    request<{ notification: NotificationItem }>("/api/notifications", { method: "POST", body }),
  read: (id: string) => request<{ notification: NotificationItem; unreadCount: number }>(`/api/notifications/${id}/read`, { method: "POST" }),
  readAll: () => request<{ ok: boolean; marked: number }>("/api/notifications/read-all", { method: "POST" }),
  remove: (id: string) => request<{ ok: boolean }>(`/api/notifications/${id}`, { method: "DELETE" }),
};

export const searchApi = {
  search: (q: string, page = 1, limit = 20) =>
    request<{ results: SearchResult[]; total: number; page: number; limit: number; q: string }>(
      `/api/search?q=${encodeURIComponent(q)}&page=${page}&limit=${limit}`),
};

export const reportApi = {
  financials: (from?: string, to?: string) => {
    const qs = new URLSearchParams();
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    return request<FinancialsResponse>(`/api/reports/financials${qs.toString() ? "?" + qs : ""}`);
  },
  incomeStatement: (from?: string, to?: string) => {
    const qs = new URLSearchParams();
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    return request<FinancialStatement>(`/api/reports/financials/income-statement${qs.toString() ? "?" + qs : ""}`);
  },
  balanceSheet: (asOf?: string) => request<FinancialStatement>(`/api/reports/financials/balance-sheet${asOf ? "?asOf=" + asOf : ""}`),
  cashFlow: (from?: string, to?: string) => {
    const qs = new URLSearchParams();
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    return request<FinancialStatement>(`/api/reports/financials/cash-flow${qs.toString() ? "?" + qs : ""}`);
  },
  aging: () => request<{ aging: Array<{ label: string; amount: number; count: number }> }>("/api/reports/aging"),
  overview: () => request<{ salesByStatus: Array<{ status: string; count: number; total: number }>; topCustomers: Array<{ name: string; total: number; orders: number }>; topProducts: Array<{ sku: string; name: string; qty: number; revenue: number }>; notImplemented: string[] }>("/api/reports/overview"),
};

export const aiApi = {
  status: () => request<AiStatus>("/api/ai/status"),
  analyze: (question: string, context?: { page?: string; selection?: string | null }, mode?: "auto" | "rule" | "llm") =>
    request<{ degraded?: boolean; mode?: string; provider?: string; llmError?: { code: string; message: string }; text?: string; answer?: unknown }>(
      "/api/ai/analyze", { method: "POST", body: { question, context, mode } }),
};

// ================================================================ OSS 0.3.0
// Inventory Intelligence — types + API client
// ================================================================

export interface InventoryBasisItem {
  key: string; label: string; value: number | string | null;
  unit?: string; provenance: "verified" | "missing" | "assumption" | "configured"; note?: string;
}
export interface ReplenishmentSuggestion {
  productId: string; warehouseId: string; sku: string; name: string;
  category?: string | null; unit?: string | null;
  onHand: number; allocated: number; available: number; onHandOnly: number;
  reorderPoint: number; inTransit: number; safetyStock: number; netDemand: number;
  suggestedQty: number; minOrderQty: number; packMultiple: number;
  leadDays: number | null; recentDemandQty: number | null; demandWindowDays: number | null;
  demandBasis: "rule" | "history"; risk: string;
  reasons: { safetyStock: string; minOrderQty: string; packMultiple: string; inTransit: string; decision: string };
  basis: InventoryBasisItem[];
  budgetEstimateYuan: number | null;
  missing: string[];
}
export interface InventoryRiskAnalysis {
  generatedAt: string; dataSources: string[]; assumptions: string[];
  filters: { warehouseId: string | null; category: string | null; risk: string | null };
  summary: { out_of_stock: number; low: number; excess: number; ok: number; unknown: number; total: number };
  items: ReplenishmentSuggestion[];
  riskLevels: Array<{ key: string; label: string; count: number }>;
  warehouses: Array<{ id: string; code: string; name: string }>;
}
export interface PurchaseDraftItem {
  id: string; productId: string; sku?: string | null; productName?: string | null;
  qty: number; unitPrice: number | null; unitPriceCents: number | null;
  amount: number; amountCents: number; pricingStatus: string; note?: string | null;
}
export interface PurchaseDraft {
  id: string; number: string; supplierId: string; supplierName?: string | null;
  warehouseId: string; warehouseCode?: string | null; status: string; currency: string;
  total: number; totalCents: number; pricingComplete: boolean;
  note?: string | null; approvalId?: string | null; approvalDigest?: string | null;
  purchaseOrderId?: string | null; result?: { purchaseOrderStatus?: string; stockChanged?: boolean; note?: string } | null;
  error?: string | null; createdBy: string; createdAt: string; updatedAt: string; executedAt?: string | null;
  items?: PurchaseDraftItem[];
}
export interface ProcurementPolicy {
  productId: string; sku?: string | null; productName?: string | null;
  warehouseId: string; warehouseCode?: string | null;
  safetyStock: number; minOrderQty: number; packMultiple: number;
  preferredSupplierId?: string | null; leadDaysOverride?: number | null;
}

export const inventoryIntelligenceApi = {
  risk: (params?: { warehouseId?: string; category?: string; risk?: string }) => {
    const qs = new URLSearchParams();
    if (params?.warehouseId) qs.set("warehouseId", params.warehouseId);
    if (params?.category) qs.set("category", params.category);
    if (params?.risk) qs.set("risk", params.risk);
    return request<InventoryRiskAnalysis>(`/api/inventory/intelligence/risk${qs.toString() ? "?" + qs : ""}`);
  },
  replenishment: (params?: { warehouseId?: string; category?: string }) => {
    const qs = new URLSearchParams();
    if (params?.warehouseId) qs.set("warehouseId", params.warehouseId);
    if (params?.category) qs.set("category", params.category);
    return request<{ generatedAt: string; count: number; items: ReplenishmentSuggestion[] }>(
      `/api/inventory/intelligence/replenishment${qs.toString() ? "?" + qs : ""}`);
  },
  policies: () => request<{ policies: ProcurementPolicy[] }>("/api/inventory/intelligence/policies"),
  savePolicy: (body: { productId: string; warehouseId: string; safetyStock: number; minOrderQty: number; packMultiple: number; leadDaysOverride?: number | null; preferredSupplierId?: string | null }) =>
    request<{ ok: boolean }>("/api/inventory/intelligence/policies", { method: "POST", body }),
  drafts: (status?: string) => request<{ drafts: PurchaseDraft[]; counts: Record<string, number> }>(
    `/api/inventory/drafts${status ? "?status=" + encodeURIComponent(status) : ""}`),
  draft: (id: string) => request<{ draft: PurchaseDraft }>(`/api/inventory/drafts/${id}`),
  createDraft: (body: { supplierId: string; warehouseId: string; items: Array<{ productId: string; qty: number; unitPrice?: number | null }>; note?: string; idempotencyKey?: string }) =>
    request<{ draft: PurchaseDraft; created: boolean; duplicate: boolean }>("/api/inventory/drafts", { method: "POST", body }),
  editDraft: (id: string, body: { supplierId?: string; warehouseId?: string; items: Array<{ productId: string; qty: number; unitPrice?: number | null }>; note?: string }) =>
    request<{ draft: PurchaseDraft }>(`/api/inventory/drafts/${id}`, { method: "PATCH", body }),
  requestApproval: (id: string) => request<{ draft: PurchaseDraft; approvalId: string }>(`/api/inventory/drafts/${id}/request-approval`, { method: "POST" }),
  rejectDraft: (id: string, reason?: string) => request<{ draft: PurchaseDraft }>(`/api/inventory/drafts/${id}/reject`, { method: "POST", body: { reason } }),
  cancelDraft: (id: string) => request<{ draft: PurchaseDraft }>(`/api/inventory/drafts/${id}/cancel`, { method: "POST" }),
  executeDraft: (id: string, approvalId: string) => request<{ draft: PurchaseDraft; purchaseOrderId: string; duplicate: boolean }>(
    `/api/inventory/drafts/${id}/execute`, { method: "POST", body: { approvalId } }),
};

// ================================================================ OSS 0.3.1
// Agent LLM planning endpoint (real DeepSeek)
// ================================================================

export interface AgentLlmStatus {
  configured: boolean;
  provider: string;
  model: string;
  maxOutputTokens: number;
  timeoutMs: number;
  allowedTools: string[];
  note?: string;
}
export interface AgentLlmToolCall {
  tool: string; ok: boolean; approvalRequired?: boolean; denied?: string | null; failed?: string; code?: string; summary?: string;
}
export interface AgentLlmAnalyzeResult {
  ok: boolean;
  configured: boolean;
  provider?: string;
  model?: string | null;
  answer?: string | null;
  toolCalls?: AgentLlmToolCall[];
  approvalRequired?: boolean;
  rounds?: number;
  roundLimitHit?: boolean;
  contextTrimmed?: number;
  notes?: string[];
  error?: { code: string; message: string } | null;
  degraded?: boolean;
  reason?: string;
}

export const agentLlmApi = {
  status: () => request<AgentLlmStatus>("/api/agent/llm/status"),
  analyze: (question: string) =>
    request<AgentLlmAnalyzeResult>("/api/agent/llm/analyze", { method: "POST", body: { question } }),
};

