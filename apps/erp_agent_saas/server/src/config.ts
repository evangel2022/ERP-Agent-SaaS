/** Environment-driven configuration. All values have safe local defaults. */
import { readFileSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { existsSync as existsSync2 } from "node:fs";
const here = dirname(fileURLToPath(import.meta.url));
// src/… -> server root; dist/index.js -> server root
const root = existsSync2(join(here, "..", "..", "migrations", "001_init.sql"))
  || existsSync2(join(here, "..", "..", "migrations"))
  ? resolve(here, "..", "..")
  : existsSync2(join(here, "..", "migrations"))
    ? resolve(here, "..")
    : existsSync2(join(here, "migrations"))
      ? resolve(here)
      : resolve(here, "..", "..");

function loadDotEnv(file: string): void {
  if (!existsSync(file)) return;
  const text = readFileSync(file, "utf8");
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const key = m[1];
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

loadDotEnv(join(root, ".env"));

const port = Number(process.env.API_PORT ?? 8787);
const dbPath = process.env.DB_PATH ?? join(root, "data", "erp-agent-saas.db");

/**
 * Explicit deployment mode. This is the ONLY reliable signal for "is this a
 * public/shared deployment?" — NODE_ENV alone is not trusted. Values:
 *   development | demo   -> local / test (default): demo accounts allowed
 *                             and shown in docs; use FORCE_PASSWORD_CHANGE=1
 *                             if you want a forced change (optional).
 *   production           -> public/shared deployment: the server refuses to
 *                             start with the demo default credentials and
 *                             requires ADMIN_PASSWORD / DEMO_PASSWORD (or
 *                             SEED_DEMO_USERS=0).
 */
const deploymentMode = (process.env.DEPLOYMENT_MODE ?? process.env.APP_ENV ?? "development").toLowerCase();

const DEFAULTS = {
  adminPassword: "admin12345",
  demoPassword: "demo12345",
} as const;

const rawAdminPw = process.env.ADMIN_PASSWORD ?? DEFAULTS.adminPassword;
const rawDemoPw = process.env.DEMO_PASSWORD ?? DEFAULTS.demoPassword;

export const config = {
  root,
  port: Number.isFinite(port) ? port : 8787,
  dbPath: dbPath === ":memory:" ? ":memory:" : resolve(dbPath),
  /** When set, requires `Authorization: Bearer <token>` on all data routes. */
  authRequired: (process.env.AUTH_REQUIRED ?? "1") !== "0",
  /**
   * Runtime mode for credential policy. "production" enables the public
   * deployment guard; "development"/"demo" are the default local modes.
   */
  mode: deploymentMode,
  /**
   * LOCAL DEMO convenience: the built-in default accounts are for local
   * testing only. Set ADMIN_PASSWORD / DEMO_PASSWORD (or SEED_DEMO_USERS=0)
   * for any shared or deployed environment. Hashes are scrypt at rest.
   */
  adminEmail: process.env.ADMIN_EMAIL ?? "admin@erp-agent-saas.local",
  adminPassword: rawAdminPw,
  demoPassword: rawDemoPw,
  /** True when the resolved credentials are still the published demo defaults. */
  usingDefaultCredentials:
    !process.env.ADMIN_PASSWORD || !process.env.DEMO_PASSWORD
      ? rawAdminPw === DEFAULTS.adminPassword || rawDemoPw === DEFAULTS.demoPassword
      : false,
  /** When false, seed does not create demo accounts. */
  seedDemoUsers: (process.env.SEED_DEMO_USERS ?? "1") !== "0",
  /**
   * Optional: force a password change at first login. Off by default (simple
   * login policy); retained for operators who explicitly want it.
   */
  forcePasswordChange: (process.env.FORCE_PASSWORD_CHANGE ?? "0") === "1",
  /** Login throttling: max failed attempts per window before lockout. */
  loginMaxAttempts: Number(process.env.LOGIN_MAX_ATTEMPTS ?? 8),
  loginWindowMinutes: Number(process.env.LOGIN_WINDOW_MINUTES ?? 15),
  loginLockMinutes: Number(process.env.LOGIN_LOCK_MINUTES ?? 15),
  /** Session lifetime in days. */
  sessionDays: Number(process.env.SESSION_DAYS ?? 7),
  /** Optional HMAC key for audit chain anchoring. Empty = sha256 chain only. */
  auditSecret: process.env.AUDIT_SECRET ?? "",
  /**
   * LLM provider: "none" (default) | "deepseek" | "openai-compatible".
   *
   * OSS 0.3.1: the ONLY supported API key source is the `DEEPSEEK_API_KEY`
   * environment variable (read on the server, never exposed to the browser).
   * When `LLM_PROVIDER` is not set and `DEEPSEEK_API_KEY` is present, the provider
   * defaults to "deepseek". `LLM_API_KEY` is NOT read (legacy alias removed).
   */
  llmProvider: (() => {
    const explicit = (process.env.LLM_PROVIDER ?? "").toLowerCase();
    if (explicit) return explicit;
    return process.env.DEEPSEEK_API_KEY ? "deepseek" : "none";
  })(),
  llmBaseUrl: process.env.LLM_BASE_URL ?? "https://api.deepseek.com",
  /** Only DEEPSEEK_API_KEY is accepted as the credential source. */
  llmApiKey: process.env.DEEPSEEK_API_KEY ?? "",
  llmModel: process.env.LLM_MODEL ?? "deepseek-chat",
  llmTimeoutMs: Number(process.env.LLM_TIMEOUT_MS ?? 20000),
  llmMaxRetries: Number(process.env.LLM_MAX_RETRIES ?? 2),
  llmMaxOutputTokens: Number(process.env.LLM_MAX_OUTPUT_TOKENS ?? 512),
  llmMaxContextChars: Number(process.env.LLM_MAX_CONTEXT_CHARS ?? 12000),
  /** Agent runner tick in ms. */
  agentTickMs: Number(process.env.AGENT_TICK_MS ?? 400),
  logLevel: process.env.LOG_LEVEL ?? "info",
} as const;

export type Config = typeof config;



