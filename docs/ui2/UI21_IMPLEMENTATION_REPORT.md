# UI 2.1 — Implementation Report

| Field | Value |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / UI21 / IMPLEMENTATION_REPORT` |
| Date | 2026-12-14 13:23 → 13:28 CST |
| Baseline | UI 2.0 (PASS_WITH_RESERVATIONS) |
| Version | **UI 2.1.0** |
| Status | ✅ Complete — **paused for acceptance** |

---

## 1. What changed (summary)

| # | Change | Requirement |
|---|---|---|
| 1 | **Robot avatar** replaces the sparkle icon | Stage B |
| 2 | **Draggable floating entry** with edge snap, viewport clamp, persistence, reset | Stage C |
| 3 | **Click/drag disambiguation** (4 px threshold + post-drag click suppression) | Stage C |
| 4 | **Visual polish pass** (10 targeted refinements) | Stage D |
| 5 | **38 new automated tests** for the widget | Stage F |
| 6 | Fixed the entry being buried under toasts (z-index 110 → 320) | Defect F-1 |
| 7 | Fixed the default anchor overflowing the right edge | Found during verification |

**No UI 2.0 page, data layer, Copilot logic, navigation or theme mechanism was restructured.**

---

## 2. Robot avatar (`components/copilot/RobotAvatar.tsx`)

Original SVG, no external assets, no Apple material.

| Feature | Value |
|---|---|
| Geometry | rounded head shell, front face plate, two large eyes, antenna with glow, side "ears", chin vent |
| Palette | shell gradient `#38bdf8 → #0a84ff → #0060d1`; eyes `#0a84ff`; accent dot `#22d3ee` |
| Contrast strategy | **light face plate** so it reads on dark chrome; **blue shell** so it reads on light chrome |
| Sizes | 34 px in the button; scales cleanly to 24 / 48 / 72 px |
| Moods | `idle` · `happy` (closed smiling eyes, used when Copilot is open) · `thinking` |
| A11y | `role="presentation"` when decorative; labelled image when `label` is passed |
| Dependency | none |

---

## 3. Draggable floating entry (`components/copilot/FloatingCopilot.tsx`)

### 3.1 Behaviour contract

| Requirement (task §5) | Implementation |
|---|---|
| 1. Mouse drag | Pointer Events (`pointerdown/move/up`) |
| 2. Touch drag | same handlers; `pointerType` `touch` covered by tests; CSS `touch-action: none` |
| 3. Snap to nearest edge | `snapToEdge()` — per-axis nearest-side snap |
| 4. Never leaves viewport | `clampToViewport()` on every move, on release, on resize, and after first paint |
| 5. Handles resize / zoom | position stored as **fractions** of available travel; recomputed at the new viewport size |
| 6. Remembers position | `localStorage["erp-agent-saas.copilot.widget"]` |
| 7. Restore default | visible reset button (hover/focus) **and** right-click **and** `R`-free context action |
| 8. Drag ≠ click | 4 px movement threshold; a completed drag sets `suppressClick` so the browser's synthetic click is swallowed |
| 9. Does not cover the panel | hidden while the Copilot rail is **expanded**; z-index 320 keeps it above toasts but below modals/palette |
| 10. Consistent across pages/themes | single component mounted once in `App`, token-driven colours |

### 3.2 Geometry module (`lib/floatingPosition.ts`)

Pure functions, fully unit-tested without a layout engine:

```
clampToViewport(pos, widget, viewport, margin=16)
snapToEdge(pos, widget, viewport, margin=16)
toFraction(pos, widget, viewport) / fromFraction(stored, widget, viewport)
exceedsThreshold(from, to, threshold=4)
loadStoredPosition() / saveStoredPosition() / clearStoredPosition()
```

Storing a **fraction** rather than pixels is what makes the widget survive resize
and browser zoom instead of drifting off-screen.

### 3.3 Accessibility

| Requirement | Implementation |
|---|---|
| Keyboard entry | ⌘J / Ctrl+J unchanged; the widget is a real `<button>` (Enter/Space) |
| `aria-label` | "打开 Enterprise Copilot（可拖动，右键或按 R 键恢复默认位置）" |
| Not drag-only | ⌘J, sidebar launcher, and the widget's own click all open Copilot |
| Touch | Pointer Events + `touch-action: none` |
| Reduced motion | `@media (prefers-reduced-motion: reduce)` removes all transform/transition |
| Reset without dragging | dedicated focusable reset button |

---

## 4. Visual polish (Stage D) — 10 refinements

| # | Refinement | Rationale |
|---|---|---|
| 1 | Page header gets a hairline divider, tighter title tracking | separates header from dense tables |
| 2 | Primary action gets a subtle accent shadow | eye lands on the main action first |
| 3 | Unified card head→body spacing | removed inconsistent 13/10 px gap |
| 4 | Table rows 9→10 px padding, tabular numerals everywhere | dense financial tables read better |
| 5 | Consistent empty/loading/error vertical rhythm | previously varied per page |
| 6 | Quieter sidebar group labels | page title wins the hierarchy |
| 7 | Topbar hairline shadow (theme-aware) | separates chrome from content |
| 8 | Copilot-expanded content padding kept symmetric | avoids squashed centre column |
| 9 | Focus ring on clickable table rows | rows were keyboard-activatable but invisible |
| 10 | Mixed CJK/latin strings wrap instead of overflowing | long insight titles no longer push layout |

**No changes to colour tokens, layout structure, typography scale or component APIs.**

---

## 5. Defects found and fixed during this round

| # | Defect | How found | Fix |
|---|---|---|---|
| D-1 | Floating entry sat **below** toasts (z 110 vs 300) | baseline audit | raised to 320, default anchor lifted clear of the toast corner |
| D-2 | No drag support; an attempted drag **opened Copilot** | baseline audit + test | Pointer Events + threshold + click suppression |
| D-3 | Default anchor overflowed the right edge once the pill got wider than 46 px | screenshot review | width-independent `right/top` fallback + re-measure after first paint |
| D-4 | `setPointerCapture` throws in jsdom | test run | guarded with `try/catch` |
| D-5 | Post-drag synthetic click still opened Copilot | test `does NOT open Copilot after a real drag` | `suppressClick` ref cleared on the next tick |
| D-6 | Test helper held a stale element reference after re-render | test failures | helpers now dispatch on the stable button node |
| D-7 | Two tests asserted pixel deltas while the widget correctly snaps to an edge | test failures | assertions rewritten to expect the snapped value |

---

## 6. What was deliberately not touched

| Area | Status |
|---|---|
| Copilot panel logic, sessions, scenario engine | unchanged |
| All 26 page components | unchanged |
| Data layer (`lib/mock.ts`, `lib/copilot.ts`) | unchanged |
| Navigation tree, routing | unchanged |
| Theme mechanism and colour tokens | unchanged |
| Custom-app Python (`hooks.py`, `tenancy.py`, `setup/install.py`) | untouched |
| UI 2.0 documentation and screenshots | untouched (UI 2.1 adds `ui21-*` files) |

---

## 7. Files

### Added
| File | Lines | Purpose |
|---|---|---|
| `src/components/copilot/RobotAvatar.tsx` | ~130 | friendly robot head |
| `src/components/copilot/FloatingCopilot.tsx` | ~250 | draggable entry |
| `src/lib/floatingPosition.ts` | ~170 | pure geometry + storage |
| `src/components/copilot/FloatingCopilot.test.tsx` | ~380 | 38 tests |
| `docs/ui2/UI21_*.md` (4) | — | this round's reports |

### Modified
| File | Change |
|---|---|
| `src/App.tsx` | replace inline fab markup with `<FloatingCopilot />`; remove unused `SparklesIcon` |
| `src/styles/components.css` | `.copilot-fab` → `.fcp` block; appended UI 2.1 polish section |

---

## 8. Honesty statement

The robot avatar, the dragging and the polish are **real, working front-end
behaviour**. Nothing in this round changed the fact that:

- no ERP backend is connected,
- no Agent runtime exists,
- no approval service exists,
- all business numbers remain synthetic and labelled `演示数据`.

UI 2.1 is a **UI refinement**, not backend progress.
