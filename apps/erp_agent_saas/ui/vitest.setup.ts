import { afterEach, beforeEach, vi } from "vitest";
import { installTestFetch, installTestAuth, resetFetchHandlers } from "./src/test/harness";

/**
 * Global test setup — the app now calls a real local API, so every test gets a
 * deterministic fetch mock plus a valid session token. Tests that exercise the
 * login flow clear the token themselves.
 */
beforeEach(() => {
  installTestFetch();
  installTestAuth();
  Element.prototype.scrollTo = vi.fn();
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  resetFetchHandlers();
  vi.unstubAllGlobals();
});
