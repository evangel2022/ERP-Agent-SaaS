import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LoginPage } from "./pages/LoginPage";
import { setFetchHandler, resetFetchHandlers } from "./test/harness";

/**
 * OSS 0.2.1 — login tests (simple-login policy).
 * Plain email + password login + the local demo accounts hint. No forced
 * password-change step and no bootstrap file.
 */

beforeEach(() => {
  localStorage.clear();
  resetFetchHandlers();
});

function typeInto(label: RegExp | string, value: string) {
  const el = screen.getByLabelText(label) as HTMLInputElement;
  fireEvent.change(el, { target: { value } });
  return el;
}

describe("OSS 0.2.1 — simple login", () => {
  it("renders a plain email + password form and the demo accounts hint", () => {
    render(<LoginPage onLoggedIn={vi.fn()} />);
    expect(screen.getByLabelText(/邮箱/)).toBeTruthy();
    expect(screen.getByLabelText(/密码/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /登录/ })).toBeTruthy();
    // demo accounts are shown (local testing convenience)
    expect(document.body.textContent).toContain("admin@northwind.local");
    expect(document.body.textContent).toContain("admin12345");
    // no forced-change wording
    expect(document.body.textContent).not.toContain("首次登录必须修改密码");
    expect(document.body.textContent).not.toContain("bootstrap-credentials");
  });

  it("logs in with demo credentials, stores the token and calls onLoggedIn", async () => {
    const onLoggedIn = vi.fn();
    setFetchHandler("/api/auth/login", () => ({
      token: "demo-token",
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      mustChangePassword: false,
      user: { id: "u1", email: "admin@northwind.local", name: "张雷", role: "admin", mustChangePassword: false },
    }));
    render(<LoginPage onLoggedIn={onLoggedIn} />);
    typeInto(/邮箱/, "admin@northwind.local");
    typeInto(/密码/, "admin12345");
    fireEvent.click(screen.getByRole("button", { name: /登录/ }));

    await waitFor(() => expect(onLoggedIn).toHaveBeenCalled());
    expect(localStorage.getItem("erp-agent-saas.token")).toBe("demo-token");
  });

  it("shows the server error on 401 and does not log in", async () => {
    const onLoggedIn = vi.fn();
    const origFetch = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      JSON.stringify({ error: { code: "INVALID_CREDENTIALS", message: "邮箱或密码不正确" } }),
      { status: 401, headers: { "Content-Type": "application/json" } },
    )));
    try {
      render(<LoginPage onLoggedIn={onLoggedIn} />);
      typeInto(/邮箱/, "admin@northwind.local");
      typeInto(/密码/, "wrong-password");
      fireEvent.click(screen.getByRole("button", { name: /登录/ }));

      await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("邮箱或密码不正确"));
      expect(onLoggedIn).not.toHaveBeenCalled();
    } finally {
      vi.stubGlobal("fetch", origFetch);
    }
  });
});

describe("OSS 0.3.4 — version display on login page", () => {
  it("shows the API version from public /api/health", async () => {
    render(<LoginPage onLoggedIn={vi.fn()} />);
    await waitFor(() => expect(document.body.textContent).toContain("版本"));
    const el = document.querySelector('[data-testid="login-version"]');
    expect(el).toBeTruthy();
    expect(el!.textContent).toContain("v0.3.4");
  });
});
