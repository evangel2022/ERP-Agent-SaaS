# UI 2.2 — Test Report

| Field | Value |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / UI22 / TEST_REPORT` |
| Date | 2026-12-14 13:47 CST |
| **Tests** | **100 run · 100 passed · 0 failed · 0 skipped** |
| Breakdown | 73 inherited (UI 2.0 + UI 2.1) + **27 new (UI 2.2)** |

---

## 1. Summary

| Check | Command | Result |
|---|---|---|
| TypeScript | `npx tsc --noEmit -p tsconfig.json` | ✅ **0 errors** |
| Production build | `npm run build` | ✅ exit 0 · CSS 49.15 kB (gzip 9.32) · JS 414.68 kB (gzip 123.62) |
| Test suite | `npx vitest run` | ✅ **100 / 100 passed** across 3 files |
| Browser console | `node scripts/console-check.mjs` | ✅ **0 errors, 0 page errors, 0 failed requests** (21 routes) |
| Local HTTP | `GET http://127.0.0.1:5180/` | ✅ 200 |

---

## 2. New tests — UI 2.2 (27)

### 2.1 Free positioning (11) — `CopilotLifecycle.test.tsx`

| # | Test | Requirement | Result |
|---|---|---|---|
| 1 | stays in the middle of the viewport after a drag | free placement | ✅ |
| 2 | can rest against the left side without being forced elsewhere | left region | ✅ |
| 3 | can rest against the right side without being forced elsewhere | right region | ✅ |
| 4 | can rest in the upper region | top region | ✅ |
| 5 | can rest in the lower region | bottom region | ✅ |
| 6 | is still clamped when dragged beyond the right edge | boundary only | ✅ |
| 7 | is still clamped when dragged beyond the top-left | boundary only | ✅ |
| 8 | persists the free position across a reload | persistence | ✅ |
| 9 | keeps the position when navigating between routes | route independence | ✅ |
| 10 | clamps into the viewport when the window shrinks | resize | ✅ |
| 11 | supports touch dragging to an arbitrary spot | touch | ✅ |

### 2.2 Toggle behaviour (6)

| # | Test | Result |
|---|---|---|
| 12 | **first click opens, second closes, third opens again** | ✅ |
| 13 | reflects state in `aria-pressed` | ✅ |
| 14 | **a drag does not toggle the panel** | ✅ |
| 15 | keyboard activation toggles | ✅ |
| 16 | the panel close button hides without destroying content | ✅ |
| 17 | expanding and collapsing the workspace still works | ✅ |

### 2.3 Conversation persistence (5)

| # | Test | Requirement | Result |
|---|---|---|---|
| 18 | **keeps every message after close and reopen** | messages preserved | ✅ |
| 19 | **does not create a new session on reopen** | no new session | ✅ |
| 20 | **preserves the unsent draft** | draft preserved | ✅ |
| 21 | keeps structured results expandable after reopen | structured results | ✅ |
| 22 | restores the scroll offset | scroll position | ✅ |

### 2.4 Running-task protection (5)

| # | Test | Requirement | Result |
|---|---|---|---|
| 23 | does not cancel a running task when the panel is closed | no cancellation | ✅ |
| 24 | keeps waiting-for-approval state intact | approval state | ✅ |
| 25 | keeps waiting-for-input state intact | input state | ✅ |
| 26 | **the run transition continues while the task view is unmounted** | independent async work | ✅ |
| 27 | **does not submit the same task twice** | no duplicate submission | ✅ |

---

## 3. Regression — inherited tests (73)

| Suite | Count | Result | Notes |
|---|---|---|---|
| UI 2.0 integration (`App.test.tsx`) | 35 | ✅ all pass | unchanged |
| UI 2.1 floating widget (`FloatingCopilot.test.tsx`) | 38 | ✅ all pass | **3 assertions rewritten** — see §4 |

### Tests intentionally modified (not deleted)

| Original | Rewritten to | Reason |
|---|---|---|
| `moves with the pointer while dragging, then snaps on release` | `keeps the exact release position — NO edge snapping` | the old test asserted exactly the behaviour the user asked to remove |
| `supports touch pointers` (asserted edge snap) | `supports touch pointers and keeps the free position` | same |
| `persists position after a drag` (asserted 0 / 1 fractions) | asserts an interior release point with boundary clamp tolerance | same |

The rewritten tests are **stricter**: they assert the exact pixel delta of the drag
rather than merely "some edge".

---

## 4. Failures encountered during development (evidence that tests bind the code)

| # | Failing test | Root cause | Resolution |
|---|---|---|---|
| 1 | 3 widget tests | asserted old snap behaviour | rewritten to the new contract |
| 2 | 26 of 27 new tests | `getByRole("button", { name: /Enterprise Copilot/ })` matched **two** buttons (sidebar launcher + widget) | scoped the query inside the widget |
| 3 | `first click opens…` | `queryByRole` excludes `hidden` elements, so the mounted-but-hidden panel returned `null` | switched to a direct `.copilot` DOM query |
| 4 | `keeps waiting-for-input state intact` | text appears in both the list and the detail pane | assertion changed to `getAllByText(...).length > 0` |
| 5 | `does not submit the same task twice` | the seeded `RUN-2A12` is *also* running, so the count was 2 not 1 | assertion now expects 2 and additionally proves the start button is gone |
| 6 | 3 TypeScript errors | `askAndAnswer` param typed `RegExp` but called with strings | signature widened to `string` |

---

## 5. Browser console check

```
console errors: 0 · page errors: 0 · failed requests: 0 · VERDICT: CLEAN
```

All 21 routes exercised: overview, my-work, tasks, ai-center, copilot, agent,
automations, insights, finance, sales, purchasing, inventory, parties, products,
hr, production, approvals, reports, audit, users, settings.

---

## 6. Coverage gaps (honest)

| Gap | Reason |
|---|---|
| Real layout-engine geometry for the widget | jsdom reports zero-sized rects; covered by pure-function property tests + real browser screenshots |
| Real touch hardware | simulated via `pointerType: "touch"` |
| True browser reload | simulated by unmount + fresh render with the same `localStorage` |
| Cross-tab position sync | not implemented, not required |
| Visual regression diffing | screenshots are evidence, not baselines |

---

## 7. Reproduce

```powershell
cd E:\AI-SAAS\ERP-Agent-SaaS\apps\erp_agent_saas\ui
npx tsc --noEmit -p tsconfig.json     # 0 errors
npm run build                          # exit 0
npx vitest run                         # 100 passed
node scripts/console-check.mjs         # VERDICT: CLEAN
```
