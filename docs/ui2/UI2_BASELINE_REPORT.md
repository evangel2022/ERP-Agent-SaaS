# UI 2.0 — Baseline Report (Stage A)

| Field | Value |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / UI2 / BASELINE_REPORT` |
| Captured | 2026-12-14 12:30:29 CST |
| Mode | **Read-only inventory** — nothing modified during this stage |
| Target | UI 2.0 (AI Assist · Global Copilot · Balanced priority) |

Labels: **FACT** · **ASSUMPTION** · **TO_VERIFY** · **CHANGE_PLAN**

---

## 1. FACT — Project state

| Item | Value |
|---|---|
| Project root | `E:\AI-SAAS\ERP-Agent-SaaS` |
| Git repository | **absent** — `.git` does not exist; there is nothing to protect from commits and no git operation is possible or performed |
| Node / npm | v26.13.0 / 11.20.0 |
| Preview service | **RUNNING** — PID 20284, `node`, started 12:14:24, listening `127.0.0.1:5180` |

---

## 2. FACT — UI 1.0 implementation

### 2.1 Source tree (20 files, ~89 KB)

```
apps/erp_agent_saas/ui/
├── index.html, package.json, tsconfig.json, vite.config.ts
├── public/{favicon.svg, theme-init.js}
└── src/
    ├── App.tsx (6.3 KB)          hash routing, shell composition
    ├── App.test.tsx (3.1 KB)     7 tests
    ├── main.tsx
    ├── styles/
    │   ├── tokens.ts (2.3 KB)    spacing/radius/shadow/type/motion tokens
    │   ├── theme.css (4.6 KB)    light+dark semantic colour variables
    │   └── components.css (20.6 KB)
    ├── lib/
    │   ├── api.ts (10 KB)        demo adapter, isDemo=true
    │   └── types.ts
    ├── hooks/{useTheme.ts, useAsync.ts}
    ├── components/{Shell.tsx, Layout.tsx, Badge.tsx, States.tsx}
    └── pages/
        ├── DashboardPage.tsx
        ├── AgentPage.tsx
        ├── ApprovalsPage.tsx
        ├── AuditPage.tsx
        ├── SettingsPage.tsx
        └── ModulePlaceholder.tsx
```

### 2.2 Dependencies (all already installed)

| Package | Version | Role |
|---|---|---|
| react / react-dom | 19.3.1 | UI |
| typescript | 5.9.3 | types |
| vite | 8.4.2 | build |
| vitest | 5.1.2 | tests |
| @testing-library/react | 16.3.3 | component tests |
| jsdom | 31.3.0 | DOM env |
| lucide-react | 1.91.0 | icons |

**No new runtime dependency is required for UI 2.0.** Everything needed (React, Lucide, CSS tokens) is present.

### 2.3 Scripts

| Script | Command |
|---|---|
| dev | `vite --port 5180 --strictPort` |
| build | `tsc -b && vite build` |
| preview | `vite preview --port 5180 --strictPort` |
| test | `vitest run` |

### 2.4 Existing 9 routes

`dashboard · finance · sales · inventory · parties · agent · approvals · audit · settings`

Only **dashboard, agent, approvals, audit, settings** have real content; finance/sales/inventory/parties render `ModulePlaceholder`.

### 2.5 Existing design system (UI 1.0)

| Element | Status |
|---|---|
| Tokens | `tokens.ts` (space, radius, shadow, type, motion) + `theme.css` semantic colours |
| Themes | light / dark / auto, persisted in `localStorage`, pre-paint via `theme-init.js` |
| Font | Inter (system stack fallback) |
| Icons | Lucide |
| Components | Sidebar, Topbar, TenantSwitcher, Card, KpiTile, PageHeader, Badge, RiskBadge, DemoChip, LoadingState, EmptyState, ErrorState, Spinner, BarChart |

**Not present in UI 1.0** (must be built in UI 2.0): breadcrumbs, global search, data table with sort/filter/paginate, drawer, modal, toast, activity timeline, AI result card, approval detail card, collapsible sidebar.

### 2.6 Tests

7 component tests, all passing at last run (12:14).
Covering: dashboard render, navigation, route change, approval interaction, tenant switch, theme persistence, **no upstream branding in DOM**.

---

## 3. FACT — Protected assets (must not be destroyed)

| Asset | Protection rule |
|---|---|
| `apps/erp_agent_saas/erp_agent_saas/{hooks.py, tenancy.py, setup/install.py}` | **Custom app skeleton + server-side tenant auth — do not modify** |
| `docs/wp0/**`, `docs/m0/**`, `docs/m1/**`, `docs/m1-r/**`, `docs/u3/**`, `docs/wp1/**` | **historical reports — never overwritten** |
| `docs/wp1/screenshots/*.png` (11 files) | preserved as UI 1.0 evidence |
| `deploy/compose/**` | untouched this round |
| UI 1.0 pages | **superseded but not deleted**; new pages are added alongside, the old route set is preserved and extended |

---

## 4. ASSUMPTION

| # | Assumption | Risk if wrong |
|---|---|---|
| A-1 | UI 2.0 can remain **frontend-only** with synthetic data, since no ERP backend exists | none — explicitly allowed by the task book |
| A-2 | All UI 2.0 data may be generated client-side **if clearly labelled** | violating the honesty rule — mitigated by a mandatory `演示数据 / Demo data` badge on every synthetic surface |
| A-3 | Reusing UI 1.0's token system and shell is faster and lower-risk than a rewrite | a stale-shell rewrite would risk regressions |
| A-4 | Port 5180 may still be free at delivery time | if occupied, Stage J requires **report and stop**, not port switching |

---

## 5. TO_VERIFY

| # | Item | How it will be verified |
|---|---|---|
| V-1 | Port 5180 availability at Stage J | checked immediately before starting the preview |
| V-2 | Whether the existing preview process must be stopped/restarted to serve UI 2.0 | `vite preview` serves `dist/`, so a rebuild + restart is required |
| V-3 | Browser console cleanliness on every route | automated console capture in Stage I |
| V-4 | Layout stability at 1440×900, 1280×800, 1920×1080 | screenshot review |
| V-5 | Copilot does not occlude critical actions | visual + interaction review |

---

## 6. CHANGE_PLAN — what UI 2.0 will modify or add

### 6.1 Kept as-is (not rewritten)
- `tokens.ts`, `theme.css` — extended with new semantic tokens, existing names preserved.
- `useTheme`, `useAsync`, `lib/types.ts` — reused.
- `Badge`, `States`, `Layout` primitives — reused and extended.
- Custom app Python — **untouched**.

### 6.2 Replaced / heavily extended
| Area | Change |
|---|---|
| `App.tsx` | replaced by an application shell with **nested navigation, breadcrumbs, Copilot drawer state, toast provider** |
| `components/Shell.tsx` | rewritten: collapsible sidebar, grouped nav tree, global search, Copilot toggle, notifications |
| `lib/api.ts` | extended with a coherent synthetic dataset for 8 ERP domains + AI insights + agent runs |
| `styles/components.css` | extended with new component classes |

### 6.3 Added
```
src/
├── lib/
│   ├── mock/{tenants,finance,sales,purchasing,inventory,parties,
│   │            production,hr,insights,agentRuns,approvals,audit,users}.ts
│   ├── copilot.ts          AI scenario engine (6 scenarios, structured)
│   └── nav.ts              single source of truth for the nav tree
├── components/
│   ├── ui/{DataTable,FilterBar,Drawer,Modal,Toast,Breadcrumbs,
│   │        GlobalSearch,KpiCard,ChartContainer,ActivityTimeline,
│   │        StatusBadge,AIResultCard,ApprovalCard,Tabs,Toolbar}.tsx
│   ├── copilot/{CopilotPanel,CopilotMessage,StructuredResult}.tsx
│   └── shell/{Sidebar,Topbar,CommandPalette}.tsx
└── pages/
    ├── workbench/{Overview,MyWork,Tasks}
    ├── ai/{IntelligenceCenter,CopilotWorkspace,AgentWorkspace,
    │        Automations,Insights}
    ├── erp/{Finance,Sales,Purchasing,Inventory,Parties,
    │        Products,Production,HR}
    └── govern/{Approvals,TaskCenter,Reports,Audit,Users,Roles,Settings,Notifications}
```

### 6.4 Explicit non-changes
- No new npm dependency.
- No change to `vite.config.ts` ports (5180 stays).
- No change to the Custom App Python.
- No Docker / network / system change.
- No git operation.

---

## 7. Stage A conclusion

**Baseline is sound and reusable.** UI 1.0 provides a working, tested foundation:
a coherent token system, a shell, a demo data adapter, and 7 passing tests.
UI 2.0 extends it into a complete enterprise product surface rather than
rewriting from scratch.

**Proceed to Stage B.**
