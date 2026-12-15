import { defineConfig } from "vitest/config";

/**
 * OSS 0.3.3 — server Vitest config.
 * Global setup is the earliest fail-closed guard: it refuses to start when a
 * globally-set DB_PATH is not isolated (individual test files set their own
 * DB_PATH at module top-level / beforeAll, and db/client.ts re-checks on open).
 */
export default defineConfig({
  test: {
    environment: "node",
    globalSetup: ["./src/test/vitest.setup.ts"],
    include: ["src/test/**/*.test.ts"],
    testTimeout: 30000,
  },
});
