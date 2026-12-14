# Contributing to ERP Agent SaaS

Thanks for your interest! This is an early (0.1.0) open-source MVP.

## Development setup

```bash
# backend
cd apps/erp_agent_saas/server
npm install
npm run build         # esbuild bundle -> dist/index.js
npm run migrate && npm run seed
npm start             # API on 127.0.0.1:8787

# UI (second terminal)
cd apps/erp_agent_saas/ui
npm install
npm run dev           # Vite on 127.0.0.1:5180
```

## Ground rules

1. **No fake data.** Every business screen must read from the real API. If a feature is not implemented, label it `待接入` — never return fabricated numbers.
2. **Server-side enforcement.** Permissions, tenancy and policy checks happen on the server, never only in the UI.
3. **Money is integer cents.** Never use floating point for amounts.
4. **Timestamps are ISO-8601 UTC.**
5. **No autonomous dangerous actions.** Payment/transfer/bank/privilege/admin/SQL/shell/python/audit-tamper stay hard-blocked in the policy layer.
6. **Conventional commits** (`feat:`, `fix:`, `docs:`, `chore:`, `test:`).

## Testing

| What | Command |
|---|---|
| Backend | `cd apps/erp_agent_saas/server && npx vitest run` (22 tests) |
| UI | `cd apps/erp_agent_saas/ui && npx vitest run` (104 tests) |
| E2E (real backend) | `node apps/erp_agent_saas/ui/scripts/e2e-check.mjs` |
| Typecheck | `npx tsc --noEmit -p tsconfig.json` in both packages |

Please update/extend tests when you change behaviour. Do not delete passing tests without a stated reason.

## Pull requests

- Keep changes focused; describe the user-visible outcome.
- Run typecheck + both test suites.
- Update `CHANGELOG.md` under the `Unreleased` section.

## Reporting security issues

See [SECURITY.md](SECURITY.md) — do not file public issues for vulnerabilities.
