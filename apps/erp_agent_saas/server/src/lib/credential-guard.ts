import { config } from "../config.js";

/**
 * Production-mode credential guard.
 *
 * The OSS edition defaults to local/demo credentials (`admin12345` /
 * `demo12345`) to keep install + testing trivial. Those credentials are
 * PUBLIC and must never be used for a public/shared deployment.
 *
 * Signal used: explicit `DEPLOYMENT_MODE` (or `APP_ENV="production"`). We do
 * NOT rely on NODE_ENV alone, which is frequently unset for local runs.
 *
 * Behaviour:
 *  - mode = production and the resolved credentials are the published demo
 *    defaults  -> refuse to start (throws), unless the operator explicitly
 *    sets ALLOW_DEMO_CREDENTIALS_IN_PRODUCTION=1.
 *  - any other mode -> warn only (non-fatal): the server is local/demo.
 */
export type CredentialGuardResult =
  | { ok: true; mode: string; warning?: string }
  | { ok: false; mode: string; error: string };

export function checkProductionCredentialGuard(env: NodeJS.ProcessEnv = process.env): CredentialGuardResult {
  const mode = String(env.DEPLOYMENT_MODE ?? env.APP_ENV ?? "development").toLowerCase();

  const usingDefaults = config.usingDefaultCredentials;
  const demoSeeded = (env.SEED_DEMO_USERS ?? "1") !== "0";

  if (mode === "production") {
    const allowOverride = (env.ALLOW_DEMO_CREDENTIALS_IN_PRODUCTION ?? "0") === "1";
    // In production, both the admin and demo passwords must be set explicitly
    // (and must not still be the published defaults), or demo seeding disabled.
    const adminSet = Boolean(env.ADMIN_PASSWORD) && env.ADMIN_PASSWORD !== "admin12345";
    const demoSet = Boolean(env.DEMO_PASSWORD) && env.DEMO_PASSWORD !== "demo12345";
    const credentialsSafe = (adminSet && demoSet) || !demoSeeded;
    if (!credentialsSafe && !allowOverride) {
      return {
        ok: false,
        mode,
        error:
          "DEPLOYMENT_MODE=production 不允许使用内置演示凭据。请设置 ADMIN_PASSWORD 与 DEMO_PASSWORD " +
          "（且不能等于公开演示默认值），或设置 SEED_DEMO_USERS=0 禁用演示账号；" +
          "如确需在受控环境使用演示凭据，请显式设置 ALLOW_DEMO_CREDENTIALS_IN_PRODUCTION=1。",
      };
    }
    return { ok: true, mode };
  }

  if (usingDefaults) {
    return {
      ok: true,
      mode,
      warning: "当前使用公开演示默认凭据（仅供本机/可信测试环境）。生产部署请设置 DEPLOYMENT_MODE=production 并提供 ADMIN_PASSWORD / DEMO_PASSWORD。",
    };
  }
  return { ok: true, mode };
}
