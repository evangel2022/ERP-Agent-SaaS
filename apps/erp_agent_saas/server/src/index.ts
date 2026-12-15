/**
 * ERP Agent SaaS — local API + Agent Runtime server.
 *
 *   node dist/index.js           start the server
 *   node dist/index.js migrate   apply migrations and exit
 *   node dist/index.js seed      apply migrations + seed and exit
 */
import { createApiServer } from "./http.js";
import { config } from "./config.js";
import { log } from "./lib/log.js";
import { closeDb, getDb } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";
import { seedDatabase } from "./db/seed.js";
import { tick, recoverInterruptedRuns } from "./agent/runtime.js";
import { checkProductionCredentialGuard } from "./lib/credential-guard.js";

import { registerMetaRoutes } from "./routes/meta.js";
import { registerPartyRoutes } from "./routes/parties.js";
import { registerProductRoutes } from "./routes/products.js";
import { registerStockRoutes } from "./routes/stock.js";
import { registerSalesRoutes } from "./routes/sales.js";
import { registerPurchasingRoutes } from "./routes/purchasing.js";
import { registerFinanceRoutes } from "./routes/finance.js";
import { registerApprovalRoutes } from "./routes/approvals.js";
import { registerAgentRoutes } from "./routes/agent.js";
import { registerOverviewRoutes } from "./routes/overview.js";
import { registerGovernanceRoutes } from "./routes/governance.js";
import { registerProductionRoutes } from "./routes/production.js";
import { registerHrRoutes } from "./routes/hr.js";
import { registerAutomationRoutes } from "./routes/automation.js";
import { registerNotificationRoutes } from "./routes/notifications.js";
import { registerSearchRoutes } from "./routes/search.js";
import { registerReportRoutes } from "./routes/reports.js";
import { registerAiRoutes } from "./routes/ai.js";
import { registerInventoryIntelligenceRoutes } from "./routes/inventory-intelligence.js";
import { registerAgentLlmRoutes } from "./routes/agent-llm.js";
import { registerSupplierQuoteRoutes } from "./routes/supplier-quotes.js";
import { registerSystemEventRoutes } from "./routes/system-events.js";

function bootstrap(): void {
  getDb();
  runMigrations();
  registerMetaRoutes();
  registerPartyRoutes();
  registerProductRoutes();
  registerStockRoutes();
  registerSalesRoutes();
  registerPurchasingRoutes();
  registerFinanceRoutes();
  registerApprovalRoutes();
  registerAgentRoutes();
  registerOverviewRoutes();
  registerGovernanceRoutes();
  registerProductionRoutes();
  registerHrRoutes();
  registerReportRoutes();
  registerAutomationRoutes();
  registerNotificationRoutes();
  registerSearchRoutes();
  registerAiRoutes();
  registerInventoryIntelligenceRoutes();
  registerAgentLlmRoutes();
  registerSupplierQuoteRoutes();
  registerSystemEventRoutes();
  const recovered = recoverInterruptedRuns();
  if (recovered > 0) log.warn("recovered interrupted agent runs", { count: recovered });
}

const command = process.argv[2];
if (command === "migrate") {
  bootstrap();
  log.info("migrations complete");
  process.exit(0);
} else if (command === "seed") {
  bootstrap();
  const result = seedDatabase();
  log.info("seed complete", result);
  process.exit(0);
} else {
  // Production-mode credential guard: refuse to start with published demo
  // credentials on a deployment that declares itself production.
  const guard = checkProductionCredentialGuard();
  if (!guard.ok) {
    log.error("production credential guard failed", { error: guard.error });
    // eslint-disable-next-line no-console
    console.error(guard.error);
    process.exit(1);
  }
  if (guard.warning) log.warn("credential warning", { warning: guard.warning });
  bootstrap();
  const server = createApiServer();
  server.listen(config.port, "127.0.0.1", () => {
    log.info("api listening", { url: `http://127.0.0.1:${config.port}`, db: config.dbPath });
  });
  // Agent runtime tick
  const timer = setInterval(() => {
    try {
      tick();
    } catch (e) {
      log.error("agent tick failed", { error: (e as Error).message });
    }
  }, config.agentTickMs);
  timer.unref?.();
  const shutdown = () => {
    clearInterval(timer);
    server.close(() => {
      closeDb();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 1500).unref();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}




