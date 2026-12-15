/**
 * ERP Agent SaaS — single source of truth for the navigation tree (UI 2.0).
 *
 * Three top-level domains:
 *   WORKBENCH  — what am I supposed to do today
 *   AI         — Copilot, agent runs, insights, automation
 *   ERP        — the business system of record
 *   GOVERN     — approvals, audit, users, settings
 *
 * Every page declares an `access` state so the UI can be honest about what is
 * actually connected: "live" | "demo" | "pending".
 */

export type AccessState = "live" | "demo" | "pending";

export interface NavItem {
  id: string;
  label: string;
  icon: string; // lucide icon name, resolved in Sidebar
  badge?: string;
  badgeTone?: "accent" | "warn" | "danger";
  pending?: boolean;
}

export interface NavGroup {
  id: string;
  label: string;
  icon: string;
  items: NavItem[];
}

export const NAV: NavGroup[] = [
  {
    id: "workbench",
    label: "工作台",
    icon: "layout",
    items: [
      { id: "overview", label: "企业经营总览", icon: "gauge" },
      { id: "my-work", label: "我的工作", icon: "check-square", badge: "6" },
      { id: "tasks", label: "待处理事项", icon: "list-checks", badge: "3", badgeTone: "warn" },
    ],
  },
  {
    id: "ai",
    label: "AI 智能",
    icon: "sparkles",
    items: [
      { id: "ai-center", label: "AI 智能中心", icon: "brain" },
      { id: "copilot", label: "Enterprise Copilot", icon: "message-square" },
      { id: "agent", label: "Agent 工作空间", icon: "bot", badge: "3" },
      { id: "automations", label: "自动化工作流", icon: "workflow" },
      { id: "insights", label: "AI 分析与洞察", icon: "trending-up" },
      { id: "inventory-intelligence", label: "库存智能分析", icon: "boxes" },
    ],
  },
  {
    id: "erp",
    label: "企业资源管理",
    icon: "building",
    items: [
      { id: "finance", label: "财务管理", icon: "wallet" },
      { id: "sales", label: "销售管理", icon: "shopping-cart" },
      { id: "purchasing", label: "采购管理", icon: "truck" },
      { id: "inventory", label: "库存管理", icon: "boxes" },
      { id: "parties", label: "客户与供应商", icon: "users" },
      { id: "products", label: "产品与服务", icon: "package" },
      { id: "hr", label: "人力资源", icon: "user-round" },
      { id: "production", label: "生产管理", icon: "factory" },
    ],
  },
  {
    id: "govern",
    label: "协作与治理",
    icon: "shield",
    items: [
      { id: "approvals", label: "审批中心", icon: "shield-check", badge: "2", badgeTone: "warn" },
      { id: "reports", label: "报表中心", icon: "files" },
      { id: "audit", label: "审计日志", icon: "scroll" },
      { id: "notifications", label: "通知中心", icon: "bell" },
      { id: "users", label: "用户与角色", icon: "user-cog" },
      { id: "settings", label: "企业设置", icon: "settings" },
    ],
  },
];

/** Flat lookup: page id -> { group, label } */
export const PAGE_LOOKUP: Record<string, { group: string; label: string }> = (() => {
  const out: Record<string, { group: string; label: string }> = {};
  for (const g of NAV) for (const i of g.items) out[i.id] = { group: g.label, label: i.label };
  return out;
})();

export const ALL_PAGE_IDS = Object.keys(PAGE_LOOKUP);

/** Default landing page. */
export const HOME_PAGE = "overview";


