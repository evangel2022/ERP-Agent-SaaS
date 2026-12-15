import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HOME_PAGE, NAV } from "./lib/nav";
import type { CopilotContext } from "./lib/copilot";
import { authApi, approvalApi } from "./lib/api";
import { ApiError, getStoredUser, getToken, setStoredUser, setToken } from "./lib/http";
import { useTheme } from "./hooks/useTheme";
import { CommandPalette, Sidebar, Topbar } from "./components/shell/Shell";
import { CopilotPanel, type CopilotSession, type CopilotMessage } from "./components/copilot/CopilotPanel";
import { FloatingCopilot } from "./components/copilot/FloatingCopilot";
import { useCopilotPanelState } from "./hooks/useCopilotPanelState";
import { ToastStack, type ToastMsg } from "./components/ui/DataTable";
import { LoginPage } from "./pages/LoginPage";
import { OverviewPage, MyWorkPage, TasksPage } from "./pages/workbench/Workbench";
import { AICenterPage, CopilotWorkspacePage, InsightsPage } from "./pages/ai/AIPages";
import { AutomationsPage } from "./pages/ai/AutomationsPage";
import { AgentWorkspacePage } from "./pages/ai/AgentWorkspace";
import {
  FinancePage, InventoryPage, PartiesPage, ProductsPage,
  PurchasingPage, SalesPage,
} from "./pages/erp/ERPPages";
import { ProductionPage } from "./pages/erp/ProductionPage";
import { InventoryIntelligencePage } from "./pages/erp/InventoryIntelligencePage";
import { HrPage } from "./pages/erp/HrPage";
import {
  ApprovalsPage, AuditPage, SettingsPage, UsersPage,
} from "./pages/govern/Governance";
import { NotificationsPage } from "./pages/govern/NotificationsPage";
import { ReportsPage } from "./pages/govern/ReportsPage";
import { copilotApi } from "./lib/api";

const PAGE_ROLE: Record<string, string> = {
  overview: "企业经营总览", "my-work": "我的工作", tasks: "待处理事项",
  "ai-center": "AI 智能中心", copilot: "Enterprise Copilot", agent: "Agent 工作空间",
  automations: "自动化工作流", insights: "AI 分析与洞察",
  finance: "财务管理", sales: "销售管理", purchasing: "采购管理", inventory: "库存管理",
  parties: "客户与供应商", products: "产品与服务", hr: "人力资源", production: "生产管理",
  approvals: "审批中心", reports: "报表中心", audit: "审计日志", users: "用户与角色",
  settings: "企业设置",
};

function pageFromHash(): string {
  const raw = window.location.hash.replace(/^#\/?/, "").split("?")[0];
  const ids = new Set(NAV.flatMap((g) => g.items.map((i) => i.id)));
  return ids.has(raw) ? raw : HOME_PAGE;
}

function themeFromHash(): "light" | "dark" | null {
  const m = window.location.hash.match(/[?&]theme=(light|dark)/);
  return m ? (m[1] as "light" | "dark") : null;
}

interface Banner { user: { id: string; email: string; name: string; role: string }; tenant: { id: string; name: string; slug: string; plan?: string; currency?: string }; tenants: Array<{ id: string; name: string; slug: string; current?: boolean }> }

export default function App() {
  const { preference, resolved, setTheme } = useTheme();
  const [page, setPage] = useState<string>(() => pageFromHash());
  const [collapsed, setCollapsed] = useState(false);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set(NAV.map((g) => g.id)));
  const [cmdOpen, setCmdOpen] = useState(false);

  // ---- auth
  const [authReady, setAuthReady] = useState(false);
  const [banner, setBanner] = useState<Banner | null>(null);

  // ---- copilot
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotExpanded, setCopilotExpanded] = useState(false);
  const copilotPanelState = useCopilotPanelState();
  const [sessions, setSessions] = useState<CopilotSession[]>([{ id: 1, title: "新会话", messages: [] }]);
  const [activeSessionId, setActiveSessionId] = useState(1);
  const nextMsgId = useRef(1);
  const nextSessionId = useRef(2);

  // ---- approvals count (for sidebar badge) — polled
  const [pendingApprovals, setPendingApprovals] = useState(0);

  // ---- toasts
  const [toasts, setToasts] = useState<ToastMsg[]>([]);
  const toastId = useRef(1);
  const notify = useCallback((text: string, tone: ToastMsg["tone"], detail?: string) => {
    const id = toastId.current++;
    setToasts((t) => [...t, { id, text, tone, detail }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);

  // theme from hash (screenshot harness)
  useEffect(() => {
    const forced = themeFromHash();
    if (forced) setTheme(forced);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // hash <-> page
  useEffect(() => {
    const target = `#/${page}`;
    if (window.location.hash.split("?")[0] !== target) {
      window.history.replaceState(null, "", target);
    }
  }, [page]);

  useEffect(() => {
    const onHash = () => setPage(pageFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const meta = e.metaKey || e.ctrlKey;
      if (meta && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen(true);
      }
      if (meta && e.key.toLowerCase() === "j") {
        e.preventDefault();
        setCopilotOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---- session bootstrap
  useEffect(() => {
    let cancelled = false;
    async function boot() {
      const token = getToken();
      const stored = getStoredUser();
      if (!token) {
        // try demo auto-login if available? No: require real login.
        setAuthReady(true);
        return;
      }
      try {
        const me = await authApi.me();
        if (cancelled) return;
        // OSS 0.2.1 simple-login policy: `mustChangePassword` is an informational
        // flag only and does NOT drop the session or force a password change.
        setBanner({
          user: me.user,
          tenant: me.tenant,
          tenants: me.tenants,
        });
        setStoredUser(me.user);
        setAuthReady(true);
      } catch {
        if (cancelled) return;
        setToken(null);
        setStoredUser(null);
        if (stored) { /* stale session cleared */ }
        setAuthReady(true);
      }
    }
    boot();
    return () => {
      cancelled = true;
    };
  }, []);

  // ---- refresh approval badge periodically
  useEffect(() => {
    if (!banner) return;
    let alive = true;
    const refresh = async () => {
      try {
        const res = await approvalApi.list();
        if (!alive) return;
        setPendingApprovals(res.counts.pending ?? 0);
      } catch {
        /* ignore badge refresh errors */
      }
    };
    refresh();
    const timer = window.setInterval(refresh, 4000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [banner]);

  const tenant = banner?.tenant ?? { id: "", name: "—", slug: "", plan: undefined, currency: undefined };
  const user = banner?.user;

  const context: CopilotContext = useMemo(
    () => ({
      page: PAGE_ROLE[page] ?? "工作台",
      selection: typeof window !== "undefined" ? undefined : undefined,
      tenant: tenant.name,
      role: user?.role ?? "",
      roleLabel: user ? `${user.name}（${user.role}）` : "",
    } as unknown as CopilotContext),
    [page, tenant.name, user],
  );

  // ------------------------------------------------------------ copilot send
  const sendToCopilot = useCallback(
    async (text: string) => {
      setCopilotOpen(true);
      const uid = nextMsgId.current++;
      const aid = nextMsgId.current++;
      const sessionId = activeSessionId;

      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== sessionId) return s;
          const title = s.messages.length === 0 ? text.slice(0, 18) : s.title;
          return {
            ...s,
            title,
            messages: [
              ...s.messages,
              { id: uid, role: "user" as const, text },
              { id: aid, role: "assistant" as const, streaming: true },
            ],
          };
        }),
      );

      try {
        const answer = await copilotApi.ask(text, { page });
        setSessions((prev) =>
          prev.map((s) =>
            s.id !== sessionId
              ? s
              : {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === aid ? { ...m, streaming: false, answer: answer as unknown as CopilotSession["messages"][number]["answer"] } : m,
                  ),
                },
          ),
        );
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : "无法连接本地 API 服务";
        setSessions((prev) =>
          prev.map((s) =>
            s.id !== sessionId
              ? s
              : {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === aid ? { ...m, streaming: false, text: `请求失败：${msg}` } : m,
                  ),
                },
          ),
        );
        notify("Copilot 请求失败", "danger", msg);
      }
    },
    [activeSessionId, page, notify],
  );

  const sendToCopilotRef = useRef(sendToCopilot);
  sendToCopilotRef.current = sendToCopilot;

  const openCopilotAndAsk = useCallback(
    (q: string) => {
      const hasMessages = sessions.find((s) => s.id === activeSessionId)?.messages.length ?? 0;
      if (hasMessages > 0) {
        const id = nextSessionId.current++;
        setSessions((prev) => [...prev, { id, title: "新会话", messages: [] }]);
        setActiveSessionId(id);
        setCopilotOpen(true);
        window.setTimeout(() => {
          // send with the new session id by temporarily overriding activeSessionId
          void (async () => {
            const uid = nextMsgId.current++;
            const aid = nextMsgId.current++;
            setSessions((prev) =>
              prev.map((s) =>
                s.id !== id
                  ? s
                  : {
                      ...s,
                      title: q.slice(0, 18),
                      messages: [
                        ...s.messages,
                        { id: uid, role: "user" as const, text: q },
                        { id: aid, role: "assistant" as const, streaming: true },
                      ],
                    },
              ),
            );
            try {
              const answer = await copilotApi.ask(q, { page });
              setSessions((prev) =>
                prev.map((s) =>
                  s.id !== id
                    ? s
                    : {
                        ...s,
                        messages: s.messages.map((m) =>
                          m.id === aid ? { ...m, streaming: false, answer: answer as unknown as CopilotSession["messages"][number]["answer"] } : m,
                        ),
                      },
                ),
              );
            } catch (err) {
              const msg = err instanceof ApiError ? err.message : "无法连接本地 API 服务";
              setSessions((prev) =>
                prev.map((s) =>
                  s.id !== id
                    ? s
                    : { ...s, messages: s.messages.map((m) => (m.id === aid ? { ...m, streaming: false, text: `请求失败：${msg}` } : m)) },
                ),
              );
            }
          })();
        }, 0);
      } else {
        void sendToCopilot(q);
      }
    },
    [sessions, activeSessionId, sendToCopilot, page],
  );


  const setThemePref = useCallback((p: "light" | "dark" | "auto") => setTheme(p), [setTheme]);

  // ---- login/logout
  const onLoggedIn = useCallback(async (u: { id: string; email: string; name: string; role: string }) => {
    try {
      const me = await authApi.me();
      setBanner({ user: me.user, tenant: me.tenant, tenants: me.tenants });
    } catch {
      setBanner({ user: u, tenant: { id: "", name: "本地租户", slug: "" }, tenants: [] });
    }
  }, []);

  const onLogout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      /* ignore */
    }
    setToken(null);
    setStoredUser(null);
    setBanner(null);
    setSessions([{ id: 1, title: "新会话", messages: [] }]);
    setActiveSessionId(1);
    setCopilotOpen(false);
    setAuthReady(true);
  }, []);

  // ---- gates
  if (!authReady) {
    return (
      <div className="login-shell">
        <div className="async-state">正在校验会话…</div>
      </div>
    );
  }

  if (!banner) {
    return <LoginPage onLoggedIn={onLoggedIn} />;
  }

  // ------------------------------------------------------------------ render
  const renderPage = () => {
    switch (page) {
      case "overview":
        return <OverviewPage onNavigate={setPage} onAsk={openCopilotAndAsk} />;
      case "my-work":
        return <MyWorkPage onNavigate={setPage} />;
      case "tasks":
        return <TasksPage onNavigate={setPage} />;
      case "ai-center":
        return <AICenterPage onNavigate={setPage} onAsk={openCopilotAndAsk} />;
      case "copilot":
        return <CopilotWorkspacePage onOpenPanel={() => setCopilotOpen(true)} onNavigate={setPage} />;
      case "agent":
        return <AgentWorkspacePage onNavigate={setPage} />;
      case "automations":
        return <AutomationsPage onNavigate={setPage} onNotify={notify} />;
      case "insights":
        return <InsightsPage onAsk={openCopilotAndAsk} onNavigate={setPage} />;
      case "finance":
        return <FinancePage onAsk={openCopilotAndAsk} onNotify={notify} />;
      case "sales":
        return <SalesPage onAsk={openCopilotAndAsk} onNotify={notify} />;
      case "purchasing":
        return <PurchasingPage onAsk={openCopilotAndAsk} onNotify={notify} />;
      case "inventory":
        return <InventoryPage onAsk={openCopilotAndAsk} onNotify={notify} />;
      case "inventory-intelligence":
        return <InventoryIntelligencePage onNotify={notify} onOpenAudit={() => setPage("audit")} />;
      case "parties":
        return <PartiesPage onAsk={openCopilotAndAsk} onNotify={notify} />;
      case "products":
        return <ProductsPage onNotify={notify} />;
      case "production":
        return <ProductionPage onNotify={notify} />;
      case "hr":
        return <HrPage onNotify={notify} />;
      case "approvals":
        return <ApprovalsPage onNotice={notify} />;
      case "reports":
        return <ReportsPage onAsk={openCopilotAndAsk} onNotify={notify} />;
      case "audit":
        return <AuditPage />;
      case "users":
        return <UsersPage />;
      case "notifications":
        return <NotificationsPage />;
      case "settings":
        return (
          <SettingsPage
            preference={preference}
            resolved={resolved}
            onThemeChange={setThemePref}
          />
        );
      default:
        return <OverviewPage onNavigate={setPage} onAsk={openCopilotAndAsk} />;
    }
  };

  return (
    <div className={`app${collapsed ? " app--collapsed" : ""}${copilotOpen ? " app--copilot" : ""}${copilotOpen && copilotExpanded ? " app--copilot-expanded" : ""}`}>
      <Sidebar
        page={page}
        onNavigate={setPage}
        collapsed={collapsed}
        onToggleCollapsed={() => setCollapsed((v) => !v)}
        tenant={{
          id: tenant.id,
          name: tenant.name,
          site: tenant.slug,
          initials: tenant.name.slice(0, 2).toUpperCase(),
          plan: tenant.plan ?? "starter",
          currency: tenant.currency ?? "CNY",
          employees: 0,
        }}
        tenants={(banner.tenants ?? []).map((t) => ({
          id: t.id,
          name: t.name,
          site: t.slug,
          initials: t.name.slice(0, 2).toUpperCase(),
          plan: "starter",
          currency: "CNY",
          employees: 0,
        }))}
        onSwitchTenant={(id) => {
          if (id === tenant.id) return;
          notify("切换租户需要独立账号重新登录", "info", "当前会话绑定单一租户，这是租户隔离的一部分");
          void onLogout();
        }}
        openGroups={openGroups}
        onToggleGroup={(id) =>
          setOpenGroups((s) => {
            const n = new Set(s);
            if (n.has(id)) n.delete(id);
            else n.add(id);
            return n;
          })
        }
        copilotOpen={copilotOpen}
        onOpenCopilot={() => setCopilotOpen((v) => !v)}
        approvalCount={pendingApprovals}
      />

      <div className="main-col">
        <Topbar
          page={page}
          onNavigate={setPage}
          onOpenSearch={() => setCmdOpen(true)}
          theme={resolved}
          onCycleTheme={() => setTheme(resolved === "dark" ? "light" : "dark")}
          notificationCount={pendingApprovals}
          onOpenNotifications={() => setPage("approvals")}
          userLabel={user?.name ?? ""}
          userRole={user?.role ?? ""}
        />
        <main className="content" id="main">
          {renderPage()}
        </main>
      </div>

      <CopilotPanel
        open={copilotOpen}
        expanded={copilotExpanded}
        panelState={copilotPanelState}
        onClose={() => setCopilotOpen(false)}
        onToggleExpand={() => setCopilotExpanded((v) => !v)}
        context={context}
        sessions={sessions}
        activeSessionId={activeSessionId}
        onSelectSession={setActiveSessionId}
        onNewSession={() => {
          const id = nextSessionId.current++;
          setSessions((prev) => [...prev, { id, title: "新会话", messages: [] }]);
          setActiveSessionId(id);
        }}
        onClearSessions={() => {
          const id = nextSessionId.current++;
          setSessions([{ id, title: "新会话", messages: [] }]);
          setActiveSessionId(id);
          notify("已清空当前会话", "info");
        }}
        onSend={(t) => void sendToCopilot(t)}
        onNotice={notify}
      />

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        onNavigate={setPage}
        onAskCopilot={(q) => openCopilotAndAsk(q)}
        objects={[]}
      />

      <ToastStack items={toasts} onDismiss={(id) => setToasts((t) => t.filter((x) => x.id !== id))} />

      {!copilotExpanded ? (
        <FloatingCopilot
          open={copilotOpen}
          onToggle={() => setCopilotOpen((v) => !v)}
          onResetNotice={() => notify("Copilot 按钮已恢复默认位置", "info")}
        />
      ) : null}

      {page === "notifications" ? <NotificationsPage /> : null}
    </div>
  );
}

export type { CopilotMessage };









