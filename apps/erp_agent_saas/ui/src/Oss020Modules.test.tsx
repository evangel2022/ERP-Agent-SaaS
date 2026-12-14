import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { ProductionPage } from "./pages/erp/ProductionPage";
import { HrPage } from "./pages/erp/HrPage";
import { AutomationsPage } from "./pages/ai/AutomationsPage";
import { NotificationsPage } from "./pages/govern/NotificationsPage";
import { ReportsPage } from "./pages/govern/ReportsPage";
import { SearchResults } from "./components/shell/SearchResults";

/**
 * OSS 0.2.0 — UI tests for the six new business modules.
 * Uses the shared fetch harness (vitest.setup.ts installs it globally).
 */

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  localStorage.clear();
  localStorage.setItem("erp-agent-saas.token", "test-token-000");
  localStorage.setItem("erp-agent-saas.user", JSON.stringify({ id: "u1", email: "admin@northwind.local", name: "张雷", role: "admin" }));
  Element.prototype.scrollTo = vi.fn();
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});

describe("OSS 0.2.0 — ProductionPage", () => {
  it("renders the production page with work orders and BOMs tabs", async () => {
    render(<ProductionPage />);
    expect(await screen.findByRole("heading", { level: 1 })).toBeTruthy();
    expect(screen.getAllByText(/生产/).length).toBeGreaterThan(0);
    // tabs present
    expect(screen.getAllByRole("tab").length).toBeGreaterThanOrEqual(2);
  });
});

describe("OSS 0.2.0 — HrPage", () => {
  it("renders the HR page with employees", async () => {
    render(<HrPage />);
    expect(await screen.findByRole("heading", { level: 1 })).toBeTruthy();
    await waitFor(() => expect(screen.getByText("李四")).toBeTruthy(), { timeout: 3000 });
  });
});

describe("OSS 0.2.0 — AutomationsPage", () => {
  it("renders automation page with the rule builder trigger/action note", async () => {
    render(<AutomationsPage />);
    expect(await screen.findByRole("heading", { level: 1 })).toBeTruthy();
    expect(screen.getAllByText(/自动化/).length).toBeGreaterThan(0);
  });
});

describe("OSS 0.2.0 — NotificationsPage", () => {
  it("renders the notifications page", async () => {
    render(<NotificationsPage />);
    expect(await screen.findByRole("heading", { level: 1 })).toBeTruthy();
    expect(screen.getAllByText(/通知/).length).toBeGreaterThan(0);
  });
});

describe("OSS 0.2.0 — ReportsPage", () => {
  it("renders financial statements with distinctions and notes", async () => {
    render(<ReportsPage />);
    expect(await screen.findByRole("heading", { level: 1 })).toBeTruthy();
    // honest distinction labels must be visible
    await waitFor(() => {
      const body = document.body.textContent ?? "";
      expect(body).toMatch(/订单金额/);
      expect(body).toMatch(/应收/);
    }, { timeout: 3000 });
    // tabs for the 4 statements
    expect(screen.getAllByRole("tab").length).toBeGreaterThanOrEqual(4);
  });
});

describe("OSS 0.2.0 — SearchResults", () => {
  it("shows no-results state for an empty result set", async () => {
    const onSelect = vi.fn();
    render(<SearchResults query="不存在的关键字" onSelect={onSelect} />);
    await waitFor(() => expect(document.body.textContent).toMatch(/无结果/), { timeout: 3000 });
  });
});


