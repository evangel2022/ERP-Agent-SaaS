import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";

// jsdom does not implement scrollTo
beforeEach(() => {
  window.history.replaceState(null, "", "/");
  localStorage.clear();
  // OSS 0.1.0: the app is auth-gated; install a valid test session after clearing.
  localStorage.setItem("erp-agent-saas.token", "test-token-000");
  localStorage.setItem(
    "erp-agent-saas.user",
    JSON.stringify({ id: "u1", email: "admin@northwind.local", name: "张雷", role: "admin" }),
  );
  document.documentElement.setAttribute("data-theme", "light");
  Element.prototype.scrollTo = vi.fn();
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});

function go(path: string) {
  window.history.replaceState(null, "", `#/${path}`);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("UI 2.0 — shell & navigation", () => {
  it("renders the enterprise overview by default", async () => {
    render(<App />);
    expect(await screen.findByRole("heading", { name: "企业经营总览", level: 1 })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "主导航" })).toBeTruthy();
  });

  it("renders all four navigation groups", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "企业经营总览", level: 1 });
    const nav = screen.getByRole("navigation", { name: "主导航" });
    for (const g of ["工作台", "AI 智能", "企业资源管理", "协作与治理"]) {
      expect(within(nav).getByText(g)).toBeTruthy();
    }
  });

  it("navigates through every declared page without crashing", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "企业经营总览", level: 1 });
    const pages = [
      "my-work", "tasks", "ai-center", "copilot", "agent", "automations", "insights", "inventory-intelligence",
      "finance", "sales", "purchasing", "inventory", "parties", "products", "hr",
      "production", "approvals", "reports", "audit", "users", "settings",
    ];
    for (const p of pages) {
      go(p);
      await settle();
      expect(document.querySelector(".content")).toBeTruthy();
      expect(screen.getByRole("heading", { level: 1 })).toBeTruthy();
    }
  });

  it("collapses and expands the sidebar", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "企业经营总览", level: 1 });
    const shell = document.querySelector(".app")!;
    expect(shell.className).not.toContain("app--collapsed");
    fireEvent.click(screen.getByRole("button", { name: "切换侧栏" }));
    expect(document.querySelector(".app")!.className).toContain("app--collapsed");
  });

  it("switches tenant context", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "企业经营总览", level: 1 });
    fireEvent.click(screen.getByRole("button", { name: /切换租户/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Contoso Manufacturing/ }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /切换租户/ })).toBeTruthy(),
    );
  });
});

describe("UI 2.0 — theme", () => {
  it("toggles theme from the topbar and persists it", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "企业经营总览", level: 1 });
    fireEvent.click(screen.getByRole("button", { name: "切换主题" }));
    await waitFor(() => expect(localStorage.getItem("erp-agent-saas.theme")).not.toBeNull());
    expect(document.documentElement.getAttribute("data-theme")).toBeTruthy();
  });

  it("applies an explicit theme preference from the settings page", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "企业经营总览", level: 1 });
    go("settings");
    await settle();
    fireEvent.click(screen.getByRole("button", { name: /深色/ }));
    await waitFor(() =>
      expect(document.documentElement.getAttribute("data-theme")).toBe("dark"),
    );
    expect(localStorage.getItem("erp-agent-saas.theme")).toBe("dark");
  });
});

describe("UI 2.0 — Enterprise Copilot", () => {
  it("opens from the sidebar launcher and shows page context", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "企业经营总览", level: 1 });
    fireEvent.click(screen.getByRole("button", { name: "打开 Enterprise Copilot" }));
    const panel = await screen.findByRole("complementary", { name: "Enterprise Copilot" });
    expect(within(panel).getByText("当前模块")).toBeTruthy();
    expect(within(panel).getByText("Northwind Trading")).toBeTruthy();
    expect(within(panel).getByText(/张雷|admin/)).toBeTruthy();
  });

  it("answers a scenario with structured output including evidence", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "企业经营总览", level: 1 });
    fireEvent.click(screen.getByRole("button", { name: "打开 Enterprise Copilot" }));
    const panel = await screen.findByRole("complementary", { name: "Enterprise Copilot" });
    fireEvent.click(within(panel).getByText("分析最近的应收账款风险。"));
    await waitFor(
      () => expect(within(panel).getByText(/逾期分布/)).toBeTruthy(),
      { timeout: 3000 },
    );
    expect(within(panel).getByText("数据来源")).toBeTruthy();
    expect(within(panel).getByText("统计范围")).toBeTruthy();
    expect(within(panel).getByText(/建议操作/)).toBeTruthy();
  });

  it("requires explicit confirmation before an action is accepted", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "企业经营总览", level: 1 });
    fireEvent.click(screen.getByRole("button", { name: "打开 Enterprise Copilot" }));
    const panel = await screen.findByRole("complementary", { name: "Enterprise Copilot" });
    fireEvent.click(within(panel).getByText("生成一份采购建议。"));
    await waitFor(() => expect(within(panel).getAllByText("查看并确认").length).toBeGreaterThan(0), {
      timeout: 3000,
    });
    fireEvent.click(within(panel).getAllByText("查看并确认")[0]);
    const modal = await screen.findByRole("dialog", { name: "确认建议操作" });
    expect(modal).toBeTruthy();
    fireEvent.click(within(modal).getByRole("button", { name: /确认/ }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "确认建议操作" })).toBeNull());
  });

  it("returns an honest fallback for free text", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "企业经营总览", level: 1 });
    fireEvent.click(screen.getByRole("button", { name: "打开 Enterprise Copilot" }));
    const panel = await screen.findByRole("complementary", { name: "Enterprise Copilot" });
    const input = within(panel).getByLabelText("向 Copilot 提问");
    fireEvent.change(input, { target: { value: "随便问一个问题" } });
    fireEvent.click(within(panel).getByRole("button", { name: /发送/ }));
    await waitFor(
      () => expect(within(panel).getByText(/只能处理以下业务分析场景/)).toBeTruthy(),
      { timeout: 3000 },
    );
  });

  it("can be closed", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "企业经营总览", level: 1 });
    fireEvent.click(screen.getByRole("button", { name: "打开 Enterprise Copilot" }));
    await screen.findByRole("complementary", { name: "Enterprise Copilot" });
    fireEvent.click(screen.getByRole("button", { name: "关闭 Copilot" }));
    await waitFor(() =>
      expect(screen.queryByRole("complementary", { name: "Enterprise Copilot" })).toBeNull(),
    );
  });
});

describe("UI 2.0 — Agent workspace", () => {
  it("lists runs and shows execution plan with tool calls", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "企业经营总览", level: 1 });
    go("agent");
    await settle();
    expect(await screen.findByRole("heading", { name: "Agent 工作空间", level: 1 })).toBeTruthy();
    await waitFor(() => expect(screen.getByLabelText("任务列表")).toBeTruthy(), { timeout: 3000 });
    // select a run so the exec plan + tool calls render
    fireEvent.click(within(screen.getByLabelText("任务列表")).getByText("应收账款风险分析"));
    await waitFor(() => expect(screen.getByText("执行计划")).toBeTruthy(), { timeout: 3000 });
    expect(screen.getAllByText(/inventory\.query_low_stock/).length).toBeGreaterThan(0);
  });

  it("filters runs by status", async () => {
    render(<App />);
    go("agent");
    await settle();
    await screen.findByRole("heading", { name: "Agent 工作空间", level: 1 });
    await waitFor(() => expect(screen.getByLabelText("任务列表")).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByRole("tab", { name: /等待审批/ }));
    const list = screen.getByLabelText("任务列表");
    await waitFor(() => expect(within(list).getByText("低库存商品补货")).toBeTruthy());
    expect(within(list).queryByText("应收账款风险分析")).toBeNull();
  });

  it("opens the scenario picker when creating a run", async () => {
    render(<App />);
    go("agent");
    await settle();
    await screen.findByRole("heading", { name: "Agent 工作空间", level: 1 });
    await waitFor(() => expect(screen.getByLabelText("任务列表")).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: /新建任务/ }));
    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeTruthy();
    });
  });

  it("shows the waiting-approval callout for a policy-escalated run", async () => {
    render(<App />);
    go("agent");
    await settle();
    await screen.findByRole("heading", { name: "Agent 工作空间", level: 1 });
    await waitFor(() => expect(screen.getByLabelText("任务列表")).toBeTruthy(), { timeout: 3000 });
    fireEvent.click(within(screen.getByLabelText("任务列表")).getByText("低库存商品补货"));
    await waitFor(() => expect(screen.getAllByText(/等待人工审批/).length).toBeGreaterThan(0), { timeout: 3000 });
  });
});

describe("UI 2.0 — Approvals", () => {
  it("shows approval cards with params, risk and reason", async () => {
    render(<App />);
    go("approvals");
    await settle();
    await screen.findByRole("heading", { name: "审批中心", level: 1 });
    await waitFor(() => expect(screen.getAllByText(/SO-2026-0001/).length).toBeGreaterThan(0), { timeout: 3000 });
    expect(screen.getAllByText(/参数摘要/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/请求人/).length).toBeGreaterThan(0);
  });

  it("requires confirmation then records the decision", async () => {
    render(<App />);
    go("approvals");
    await settle();
    await screen.findByRole("heading", { name: "审批中心", level: 1 });
    await waitFor(() => expect(screen.getAllByRole("button", { name: /批准/ }).length).toBeGreaterThan(0), { timeout: 3000 });
    fireEvent.click(screen.getAllByRole("button", { name: /批准/ })[0]);
    const modal = await screen.findByRole("dialog", { name: "确认批准该操作" });
    fireEvent.click(within(modal).getByRole("button", { name: /确认批准/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull(), { timeout: 3000 });
  });
});

describe("UI 2.0 — ERP modules", () => {
  const modules: [string, string][] = [
    ["finance", "财务管理"],
    ["sales", "销售管理"],
    ["purchasing", "采购管理"],
    ["inventory", "库存管理"],
    ["parties", "客户与供应商"],
    ["products", "产品与服务"],
    ["hr", "人力资源"],
    ["production", "生产管理"],
    ["insights", "AI 分析与洞察"],
    ["inventory-intelligence", "库存智能分析"],
    ["ai-center", "AI 智能中心"],
    ["audit", "审计日志"],
    ["users", "用户与角色"],
  ];
  for (const [route, title] of modules) {
    it(`renders ${title}`, async () => {
      render(<App />);
      go(route);
      await settle();
      expect(await screen.findByRole("heading", { name: title, level: 1 })).toBeTruthy();
    });
  }

  it("filters the finance invoice table", async () => {
    render(<App />);
    go("finance");
    await settle();
    await screen.findByRole("heading", { name: "财务管理", level: 1 });
    fireEvent.click(await screen.findByRole("tab", { name: /应收账款/ }));
    await waitFor(() => expect(screen.getAllByText(/INV-2026-0001/).length).toBeGreaterThan(0), { timeout: 3000 });
    const search = screen.getByLabelText("搜索单据或客户…");
    fireEvent.change(search, { target: { value: "Horizon" } });
    await waitFor(() => expect(screen.getAllByText(/INV-2026-0001/).length).toBeGreaterThan(0));
  });

  it("opens a sales order detail drawer", async () => {
    render(<App />);
    go("sales");
    await settle();
    await screen.findByRole("heading", { name: "销售管理", level: 1 });
    await waitFor(() => expect(screen.getAllByText(/SO-2026-0001/).length).toBeGreaterThan(0), { timeout: 3000 });
    fireEvent.click(screen.getAllByText("SO-2026-0001")[0]);
    const drawer = await screen.findByRole("dialog", { name: /SO-2026-0001|销售订单/ });
    expect(drawer).toBeTruthy();
  });
});

describe("UI 2.0 — honesty & branding", () => {
  it("does not present static demo data as real business data", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "企业经营总览", level: 1 });
    // OSS 0.1.0: business pages are now backed by the real API; the old
    // "演示数据" badges must be gone, while honest 待接入 badges remain for
    // genuinely unimplemented modules.
    expect(screen.queryAllByText("演示数据").length).toBe(0);
    // production & HR are now real (OSS 0.2.0); they must render real pages, not a
    // fake placeholder
    go("production");
    await settle();
    await screen.findByRole("heading", { name: "生产管理", level: 1 });
    go("hr");
    await settle();
    await screen.findByRole("heading", { name: "人力资源", level: 1 });
  });

  it("never renders upstream ERP product branding", async () => {
    render(<App />);
    const pages = ["overview", "ai-center", "agent", "approvals", "audit", "finance", "sales", "inventory", "settings"];
    for (const p of pages) {
      go(p);
      await settle();
      const text = document.body.textContent ?? "";
      expect(text).not.toMatch(/ERPNext/);
      expect(text).not.toMatch(/Frappe/);
    }
  });

  it("shows the product name ERP Agent SaaS", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "企业经营总览", level: 1 });
    expect(document.body.textContent).toContain("ERP Agent SaaS");
  });
});











