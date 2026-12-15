# Security Policy

## Supported versions

| Version | Supported |
|---|---|
| 0.2.x | ✅ |
| 0.1.x | superseded (hard-coded default passwords) |

## Reporting a vulnerability

Please **do not** open a public issue for security problems.
Report privately to the maintainers (add a contact here before publishing a
public repository, e.g. `security@example.com`), including:

- affected version / commit,
- reproduction steps,
- impact assessment.

You can expect an initial response within a few business days. Once a fix is
available and released, we will credit reporters who wish to be named.

## Scope note for OSS 0.3.4

OSS 0.2.1 is a **local-first MVP** (see docs/oss020-remediation-001/):

- **simple login policy**: local/demo installs use the published demo accounts
  `admin@northwind.local / admin12345` and `…/ demo12345` (scrypt-hashed) with **no forced
  first-login password change** and no bootstrap file requirement.
- **production guard**: `DEPLOYMENT_MODE=production` makes the server refuse to start with
  the published demo credentials; set `ADMIN_PASSWORD` + `DEMO_PASSWORD` (non-default) or
  `SEED_DEMO_USERS=0`. Never expose demo credentials on a public network.
- 0.1.0 upgrade keeps existing accounts, IDs, password hashes, tenants and roles; no forced
  password change and no session reset.
- password hashing (scrypt), login throttling, token expiry/revocation, logout-all,
- audit chain anchoring + tamper/truncation detection (optional HMAC via `AUDIT_SECRET`),
- **router-level permission enforcement** (`route.perm` executed before handlers),
  handler-level checks, security headers, parameter validation, tenant isolation,
  HR gating in API and search,
- **Delivery scripts (0.3.4)**: `scripts/start.ps1` never kills a process on an occupied port and does not rebuild/migrate an already-running instance; `stop.ps1` only stops PIDs recorded in `.runtime/` whose command line matches this product; `scripts/package-rc.mjs` excludes node_modules/dev-tools/DB/.env/secrets and scans for secret patterns. Deploy package contains prebuilt dist only (no DB, no credentials).
- **Audit integrity & recovery events (0.3.3)**: recovery/maintenance events are recorded in a separate `system_events` ledger (never inserted into the business audit chain, never overwriting its anchor, never backdated). Recording requires admin-only `write:audit-system`; agents and normal users cannot create them. Audit integrity is exposed as 5 independent flags (CHAIN_VALID / HISTORY_COMPLETE / HISTORY_UNKNOWN / INTEGRITY_BROKEN / RECOVERY_RECORDED); the v0.3.2 incident state is reported as CHAIN_VALID + HISTORY_UNKNOWN, never as history-complete.
- **Test isolation (0.3.3)**: centralized fail-closed guard refuses any test DB that is not in a temp-isolated path (rejects the real `server/data` DB, known basename, and real ports 8787/5180). Dangerous real-service / real-API / password-changing scripts live in `dev-tools/` (not shipped in RC) and refuse to run without explicit opt-in.
- **Agent multi-turn (0.3.2)**: model tool calls are validated before execution (allow-list, schema, duplicate/missing id, invalid JSON); tool rounds are bounded (MAX_TOOL_ROUNDS=3); R2 tools are never executed by the model; the endpoint stays read-only (read:all). Supplier quotes are manual data — no external supplier contact/ordering/payment.
- **DeepSeek API key (0.3.1)**: ONLY `DEEPSEEK_API_KEY` is read (server-side). It is never exposed to the browser, never logged, never in status/usage payloads, never written to `.env`/repo/docs/tests/snapshots/RC. Errors redact the key. The Agent-LLM endpoint is read-only: tool calls are allow-listed + schema-checked; R2 tools (create purchase draft) are never executed by the model and require human approval.
- **Inventory Intelligence (0.3.0)**: all inventory/replenishment/purchase-draft reads and
  writes are tenant-scoped; purchase drafts require `write:orders`; approval bound to
  `tool + args_digest` and single-use; editing invalidates approval; execution idempotent
  and creates a LOCAL draft purchase order only (no supplier transmission, no stock change);
  the agent cannot execute payment/transfer/bank/privilege/admin/sql/shell/python or
  tamper with audit records (permanent forbidden list unchanged).

Still **not** production-grade (do not expose on a public network):

- no TLS, no MFA/SSO, no edge rate limiting,
- application-layer tenant isolation (no DB row-level security),
- permissive CORS (`*`) for local development,
- no HMAC key by default (whole-chain rewrite only detectable if `AUDIT_SECRET` set).

Do not expose a local/demo server on a public network; use `DEPLOYMENT_MODE=production` with your own credentials.

## Agent safety guarantees

The Agent Runtime permanently blocks — before the allow-list and regardless of
any approval — payment/transfer/bank operations, privilege escalation, admin
changes, arbitrary SQL/shell/Python, and audit deletion/tampering. See
[docs/oss020/AGENT_RUNTIME.md](docs/oss020/AGENT_RUNTIME.md).








