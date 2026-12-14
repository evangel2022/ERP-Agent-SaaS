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

## Scope note for OSS 0.2.1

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
  HR gating in API and search.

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



