import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Bell, Brain, Building, ChevronDown, ChevronLeft, ChevronRight, LayoutGrid, Moon,
  Search, Settings, ShieldCheck, Sparkles, SunMedium, Monitor, UserRound, X,
  Wallet, ShoppingCart, Truck, Boxes, Users, Package, Factory, UserCog, Scroll,
  Files, Workflow, TrendingUp, MessageSquare, Bot, Gauge, CheckSquare, ListChecks,
  type LucideIcon,
} from "lucide-react";
import { NAV, PAGE_LOOKUP } from "../../lib/nav";
import { SearchResults } from "./SearchResults";
import type { Tenant } from "../../lib/viewTypes";

const ICONS: Record<string, LucideIcon> = {
  layout: LayoutGrid, gauge: Gauge, "check-square": CheckSquare, "list-checks": ListChecks,
  sparkles: Sparkles, brain: Brain, "message-square": MessageSquare, bot: Bot,
  workflow: Workflow, "trending-up": TrendingUp, building: Building, wallet: Wallet,
  "shopping-cart": ShoppingCart, truck: Truck, boxes: Boxes, users: Users,
  package: Package, factory: Factory, "user-round": UserRound, shield: ShieldCheck,
  "shield-check": ShieldCheck, files: Files, scroll: Scroll, "user-cog": UserCog,
  settings: Settings, bell: Bell,
};

const icon = (name: string, size = 15) => {
  const C = ICONS[name] ?? LayoutGrid;
  return <C size={size} />;
};

// ------------------------------------------------------------------ Sidebar --

export function Sidebar({
  page,
  onNavigate,
  collapsed,
  onToggleCollapsed,
  tenant,
  tenants,
  onSwitchTenant,
  openGroups,
  onToggleGroup,
  copilotOpen,
  onOpenCopilot,
  approvalCount,
}: {
  page: string;
  onNavigate: (id: string) => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  tenant: Tenant;
  tenants: Tenant[];
  onSwitchTenant: (id: string) => void;
  openGroups: Set<string>;
  onToggleGroup: (id: string) => void;
  copilotOpen: boolean;
  onOpenCopilot: () => void;
  approvalCount: number;
}) {
  const [tenantMenu, setTenantMenu] = useState(false);

  return (
    <aside className={`sidebar${collapsed ? " sidebar--collapsed" : ""}`}>
      <div className="sidebar__top">
        <button className="sidebar__logo" onClick={() => onNavigate("overview")} title="ERP Agent SaaS">
          <span className="sidebar__logo-mark"><Sparkles size={14} strokeWidth={2.4} /></span>
          {!collapsed ? <span className="sidebar__logo-text">ERP Agent SaaS</span> : null}
        </button>
        <button className="icon-button sidebar__collapse" onClick={onToggleCollapsed} title={collapsed ? "展开侧栏" : "收起侧栏"} aria-label="切换侧栏">
          {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
        </button>
      </div>

      <button className={`tenant-chip${collapsed ? " tenant-chip--mini" : ""}`} onClick={() => setTenantMenu((v) => !v)} aria-expanded={tenantMenu} aria-label={`切换租户（当前 ${tenant.name}）`}>
        <span className="tenant-chip__avatar">{tenant.initials}</span>
        {!collapsed ? (
          <>
            <span className="tenant-chip__body">
              <span className="tenant-chip__name">{tenant.name}</span>
              <span className="tenant-chip__site">{tenant.site}</span>
            </span>
            <ChevronDown size={12} style={{ opacity: 0.6 }} />
          </>
        ) : null}
      </button>
      {tenantMenu ? (
        <div className="tenant-menu" role="menu">
          <div className="tenant-menu__label">租户上下文（服务端校验）</div>
          {tenants.map((t) => (
            <button
              key={t.id}
              role="menuitem"
              className={`tenant-option${t.id === tenant.id ? " tenant-option--current" : ""}`}
              onClick={() => { onSwitchTenant(t.id); setTenantMenu(false); }}
            >
              <span className="tenant-chip__avatar">{t.initials}</span>
              <span className="tenant-option__meta">
                <span className="tenant-option__name">{t.name}</span>
                <span className="tenant-option__sub">{t.site}</span>
              </span>
              {t.id === tenant.id ? <span className="tenant-option__tag">当前</span> : null}
            </button>
          ))}
        </div>
      ) : null}

      <button
        className={`copilot-launcher${copilotOpen ? " copilot-launcher--active" : ""}${collapsed ? " copilot-launcher--mini" : ""}`}
        onClick={onOpenCopilot}
        aria-label="打开 Enterprise Copilot"
      >
        <span className="copilot-launcher__icon"><Sparkles size={14} /></span>
        {!collapsed ? (
          <span className="copilot-launcher__body">
            <span className="copilot-launcher__title">Enterprise Copilot</span>
            <span className="copilot-launcher__sub">询问经营数据</span>
          </span>
        ) : null}
        {!collapsed ? <kbd className="copilot-launcher__kbd">⌘J</kbd> : null}
      </button>

      <nav className="nav" aria-label="主导航">
        {NAV.map((g) => {
          const open = openGroups.has(g.id);
          return (
            <div className="nav__group" key={g.id}>
              {!collapsed ? (
                <button className="nav__group-head" onClick={() => onToggleGroup(g.id)} aria-expanded={open}>
                  {icon(g.icon, 12)}
                  <span>{g.label}</span>
                  <ChevronDown size={12} className={open ? "rot-180" : ""} />
                </button>
              ) : null}
              {open || collapsed
                ? g.items.map((it) => {
                    const active = page === it.id;
                    const badge =
                      it.id === "approvals" ? String(approvalCount) : it.badge;
                    return (
                      <button
                        key={it.id}
                        className={`nav__item${active ? " nav__item--active" : ""}`}
                        onClick={() => onNavigate(it.id)}
                        aria-current={active ? "page" : undefined}
                        title={it.label}
                      >
                        <span className="nav__icon">{icon(it.icon)}</span>
                        {!collapsed ? <span className="nav__label">{it.label}</span> : null}
                        {!collapsed && it.pending ? <span className="nav__pending">待接入</span> : null}
                        {!collapsed && badge ? (
                          <span className={`nav__badge${it.badgeTone === "warn" ? " nav__badge--warn" : ""}`}>{badge}</span>
                        ) : null}
                        {collapsed && badge ? <span className="nav__dot" /> : null}
                      </button>
                    );
                  })
                : null}
            </div>
          );
        })}
      </nav>
    </aside>
  );
}

// ------------------------------------------------------------------- Topbar --

export function Topbar({
  page,
  onNavigate,
  onOpenSearch,
  theme,
  onCycleTheme,
  notificationCount,
  onOpenNotifications,
  userLabel,
  userRole,
}: {
  page: string;
  onNavigate: (id: string) => void;
  onOpenSearch: () => void;
  theme: "light" | "dark";
  onCycleTheme: () => void;
  notificationCount: number;
  onOpenNotifications: () => void;
  userLabel: string;
  userRole: string;
}) {
  const meta = PAGE_LOOKUP[page] ?? { group: "工作台", label: "页面" };
  const [userMenu, setUserMenu] = useState(false);
  return (
    <header className="topbar">
      <div className="topbar__crumbs">
        <button className="topbar__crumb-link" onClick={() => onNavigate("overview")}>{meta.group}</button>
        <ChevronRight size={12} className="muted" />
        <span className="topbar__crumb-current">{meta.label}</span>
      </div>
      <div className="topbar__spacer" />
      <button className="search-trigger" onClick={onOpenSearch} aria-label="全局搜索">
        <Search size={13} />
        <span>搜索业务对象、页面与操作…</span>
        <kbd>⌘K</kbd>
      </button>
      <button className="icon-button" onClick={onCycleTheme} title={`主题：${theme}`} aria-label="切换主题">
        {theme === "dark" ? <Moon size={16} /> : <SunMedium size={16} />}
      </button>
      <button className="icon-button icon-button--badge" onClick={onOpenNotifications} title="通知" aria-label="通知中心">
        <Bell size={16} />
        {notificationCount > 0 ? <span className="icon-button__badge">{notificationCount}</span> : null}
      </button>
      <div className="user-chip-wrap">
        <button className="user-chip" onClick={() => setUserMenu((v) => !v)} aria-label="账户菜单">
          <span className="user-chip__avatar">{userLabel.slice(0, 1)}</span>
          <span className="user-chip__body">
            <span className="user-chip__name">{userLabel}</span>
            <span className="user-chip__role">{userRole}</span>
          </span>
          <ChevronDown size={12} style={{ opacity: 0.6 }} />
        </button>
        {userMenu ? (
          <div className="user-menu" role="menu">
            <button role="menuitem" onClick={() => { onNavigate("settings"); setUserMenu(false); }}>企业设置</button>
            <button role="menuitem" onClick={() => { onNavigate("users"); setUserMenu(false); }}>用户与角色</button>
            <button role="menuitem" onClick={() => { onNavigate("audit"); setUserMenu(false); }}>我的操作记录</button>
            <div className="user-menu__note">演示模式：未实现真实登录/登出</div>
          </div>
        ) : null}
      </div>
    </header>
  );
}

// -------------------------------------------------------------- CommandPal --

export function CommandPalette({
  open,
  onClose,
  onNavigate,
  onAskCopilot,
  objects,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (id: string) => void;
  onAskCopilot: (q: string) => void;
  objects: { label: string; sub: string; page: string }[];
}) {
  const [q, setQ] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) {
      setQ("");
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    if (open) window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const pages = useMemo(
    () => Object.entries(PAGE_LOOKUP).map(([id, v]) => ({ id, label: v.label, group: v.group })),
    [],
  );

  const ql = q.trim().toLowerCase();
  const matchPages = ql ? pages.filter((p) => p.label.includes(q) || p.group.includes(q)) : pages.slice(0, 6);
  const matchObjects = ql ? objects.filter((o) => `${o.label}${o.sub}`.toLowerCase().includes(ql)).slice(0, 6) : [];

  if (!open) return null;
  return (
    <div className="cmdk-root" role="dialog" aria-modal="true" aria-label="全局搜索">
      <div className="cmdk-scrim" onClick={onClose} />
      <div className="cmdk">
        <div className="cmdk__input-row">
          <Search size={15} />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索页面、客户、供应商、单据…"
            onKeyDown={(e) => {
              if (e.key === "Enter" && q.trim()) {
                if (matchPages[0] && !matchObjects.length) onNavigate(matchPages[0].id);
                else if (matchObjects[0]) onNavigate(matchObjects[0].page);
                else onAskCopilot(q.trim());
                onClose();
              }
            }}
          />
          <button className="icon-button" onClick={onClose} aria-label="关闭搜索"><X size={14} /></button>
        </div>
        <div className="cmdk__results">
          {matchPages.length > 0 ? (
            <div className="cmdk__section">
              <div className="cmdk__section-title">页面</div>
              {matchPages.map((p) => (
                <button key={p.id} className="cmdk__item" onClick={() => { onNavigate(p.id); onClose(); }}>
                  <span className="cmdk__item-main">{p.label}</span>
                  <span className="cmdk__item-sub">{p.group}</span>
                </button>
              ))}
            </div>
          ) : null}
          {matchObjects.length > 0 ? (
            <div className="cmdk__section">
              <div className="cmdk__section-title">业务对象</div>
              {matchObjects.map((o, i) => (
                <button key={i} className="cmdk__item" onClick={() => { onNavigate(o.page); onClose(); }}>
                  <span className="cmdk__item-main">{o.label}</span>
                  <span className="cmdk__item-sub">{o.sub}</span>
                </button>
              ))}
            </div>
          ) : null}
          {q.trim() ? (
            <div className="cmdk__section">
              <div className="cmdk__section-title">业务数据</div>
              <SearchResults
                query={q}
                variant="inline"
                onSelect={(pageId) => { onNavigate(pageId); onClose(); }}
                onClose={onClose}
              />
            </div>
          ) : null}
          {q.trim() ? (
            <div className="cmdk__section">
              <div className="cmdk__section-title">AI</div>
              <button className="cmdk__item" onClick={() => { onAskCopilot(q.trim()); onClose(); }}>
                <span className="cmdk__item-main"><Sparkles size={12} /> 向 Copilot 询问「{q.trim()}」</span>
                <span className="cmdk__item-sub">规则型分析</span>
              </button>
            </div>
          ) : null}
          {matchPages.length === 0 && matchObjects.length === 0 && !q.trim() ? (
            <div className="cmdk__empty">输入关键字开始搜索</div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ ThemeControl --

export function ThemeSegmented({
  value,
  onChange,
}: {
  value: "light" | "dark" | "auto";
  onChange: (v: "light" | "dark" | "auto") => void;
}) {
  const opts: { v: "light" | "dark" | "auto"; label: string; icon: ReactNode }[] = [
    { v: "light", label: "浅色", icon: <SunMedium size={13} /> },
    { v: "dark", label: "深色", icon: <Moon size={13} /> },
    { v: "auto", label: "跟随系统", icon: <Monitor size={13} /> },
  ];
  return (
    <div className="segmented" role="group" aria-label="主题">
      {opts.map((o) => (
        <button
          key={o.v}
          className={`segmented__item${value === o.v ? " segmented__item--active" : ""}`}
          onClick={() => onChange(o.v)}
          aria-pressed={value === o.v}
        >
          <span className="row" style={{ gap: 5 }}>{o.icon}{o.label}</span>
        </button>
      ))}
    </div>
  );
}





