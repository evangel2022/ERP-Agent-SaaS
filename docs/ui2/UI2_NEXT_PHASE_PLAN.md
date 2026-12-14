# UI 2.0 — Next Phase Plan

| Field | Value |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / UI2 / NEXT_PHASE_PLAN` |
| Date | 2026-12-14 |
| Status | **PLANNING ONLY — nothing in this document is authorised or executed** |

---

## 1. Backend state — preserved honestly

The following facts are **unchanged** by UI 2.0 and must not be misrepresented:

| Item | State |
|---|---|
| **U-3** (second-machine image transfer) | **BLOCKED** — no second machine available or authorised |
| **U-1c** (overnight pull on this machine) | **NOT AUTHORISED** — 8–10 h expected at the measured ~50 KB/s relay |
| **M1** dual-tenant environment | **Not established** |
| Tenant isolation verification | **Not performed** |
| ERPNext custom app installation | **Not performed** (no site exists) |
| Agent Runtime → ERPNext | **Not connected** |
| Model service | **Not connected** |
| Real ERP business data | **None** |

UI 2.0 is a **front-end product demonstration**. It is not evidence of any of the above.

---

## 2. Blocking dependency chain

```
[U-3 or U-1c authorised]
        │
        ▼
  Images on this machine (≈1.71 GB)
        │
        ▼
  docker compose up  ──►  tenant-a.local + tenant-b.local
        │
        ▼
  Isolation tests (HTTP / DB / file / session)
        │
        ▼
  install erp_agent_saas into both sites
        │
        ▼
  Agent API / Gateway  ──►  Policy · Approval · Audit · Recovery
        │
        ▼
  Live ERP data behind the UI 2.0 screens
```

**Nothing below the first box can start until an image path is authorised.**

---

## 3. Prerequisites for the user

### 3.1 Unblock images (choose one)

| Option | What you must provide | Est. time |
|---|---|---|
| **U-3** | A machine with Docker + Docker Hub access: hostname/IP, access method, free disk ≥ 6 GB, and permission to run `docker pull` / `docker save` there | 20–40 min after access |
| **U-1c** | Authorisation to start Docker Desktop and leave a pull running unattended overnight | 8–10 h |

### 3.2 Approve UI feedback
Review the preview and state which parts of UI 2.0 are accepted and which need change **before** the UI is wired to live data — otherwise rework compounds.

---

## 4. Phase plan after images exist

### Phase B1 — Environment (estimated 1 hour)
1. Pull / load the three digest-pinned images; verify digests and `linux/amd64`.
2. `docker compose --project-name erp-agent-saas-m1 up -d`.
3. Confirm `bench version` → `frappe 16.65.0 / erpnext 16.63.0` (the currently *derived* pairing must be proven).
4. Create `tenant-a.local` and `tenant-b.local`.

**Exit criteria:** both sites return HTTP 200 on ports 8090 / 8091.

### Phase B2 — Isolation proof (estimated 2 hours)
Run the nine tests from `docs/wp1/TENANT_ISOLATION_REPORT.md`: HTTP routing, DB
cross-read both directions, file-space cross-read both directions, session
context, restart persistence.

**Exit criteria:** every test produces recorded evidence; no "configuration-only" claims.

### Phase B3 — Install the custom app (estimated 2 hours)
1. Build an image containing `erp_agent_saas` (must be installed at build time).
2. `bench --site tenant-a.local install-app erp_agent_saas` on both sites.
3. Verify the installer corrects `System Settings.app_name` and the help dropdown.
4. Run the branding scan against rendered surfaces.

**Exit criteria:** the branding scan passes on both sites; upstream licence notices intact.

### Phase C1 — Agent gateway (estimated 3–5 days)
A separate service (not inside ERPNext) exposing:

| Component | Responsibility |
|---|---|
| Context Service | resolve tenant from session, assemble business context |
| Tool Registry | ~20 allow-listed tools, no generic dispatcher |
| Policy Engine | allow / deny / require-approval, fails closed |
| Approval Service | binds args digest, re-validates on resume |
| Audit Ledger | append-only, hash-chained, outside the tenant DB |
| Recovery | idempotency keys, compensating actions, checkpoints |

**Hard-forbidden capabilities remain forbidden:** payments/transfers, bank account changes,
privilege escalation, admin changes, arbitrary SQL/shell/python, audit deletion.

### Phase C2 — Model integration (estimated 2–3 days)
Replace the 6-scenario engine in `lib/copilot.ts` with real inference, keeping the
**same structured output contract** (`CopilotAnswer`) so the UI needs no rework.

### Phase C3 — Wire the UI to live data (estimated 5–8 days)
Swap each domain adapter in `lib/mock.ts` for an API call. The UI already declares
its loading / empty / error states, so wiring is additive.

| UI area | Backend source |
|---|---|
| Dashboard KPIs | sales order + invoice aggregates |
| Finance | AR aging, invoices, expenses |
| Sales / Purchasing | order tables + detail drawers |
| Inventory | Bin balances, stock ledger |
| Parties | customer/supplier master |
| Agent workspace | gateway run state |
| Approvals | approval service |
| Audit | ledger query API |

---

## 5. UI work deferred pending your feedback

Listed so it is not silently done before review:

- Login / authentication screen
- Tenant switcher driven by server-returned accessible tenants
- Real-time run streaming via websocket
- Report viewer rendering
- Contrast (WCAG AA) audit
- Visual-regression baselines
- Playwright E2E suite
- Mobile/tablet optimisation beyond the current breakpoints

---

## 6. Risks that remain

| ID | Risk | Impact |
|---|---|---|
| R-44 / R-45 | Docker egress cannot transfer 1.7 GB | **blocks all backend work** |
| R-41 | Custom-app image never built | blocks WP1 installation |
| RES-1 | Frappe version pairing is derived, not proven | could misalign the theming layer |
| — | UI 2.0 has no backend validation | users may over-estimate readiness |
| — | Synthetic data resembles real data closely | must keep the `演示数据` badges visible |

---

## 7. Authorisation required for each next step

| Step | Needs |
|---|---|
| U-3 execution | access details for a second machine |
| U-1c execution | explicit overnight-pull authorisation |
| Image pull / container creation / site creation | bounded M1 authorisation (was granted for M1 but M1 is blocked upstream) |
| Custom-app build & install | build authorisation (needs pulled images) |
| Model service connection | provider, key management and cost authorisation |
| Git repository creation | explicit authorisation (none exists today) |

**No item above is authorised by this task.**

---

## 8. Recommended immediate next action

1. **Open http://127.0.0.1:5180/ and review UI 2.0.**
2. **Decide the image path** (U-3 with a machine, or U-1c overnight).
3. Only then authorise Phase B1.

Until both happen, this project stays exactly where it is: a polished, honest
front-end with no backend behind it.
