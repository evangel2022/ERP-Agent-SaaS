# UI 2.2 — Implementation Report

| Field | Value |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / UI22 / IMPLEMENTATION_REPORT` |
| Date | 2026-12-14 13:43 → 13:48 CST |
| Baseline | UI 2.1 (PASS) |
| Version | **UI 2.2.0** |
| Status | ✅ Complete — **paused for acceptance** |

---

## 1. The two user-reported problems

| # | Report | Root cause | Fixed |
|---|---|---|---|
| **A** | The robot button snaps to the screen edge after dragging; it must stay where placed | `finishDrag()` called `snapToEdge()` on every release | ✅ |
| **B** | Clicking the button must **toggle** Copilot (open/close), preserving session and tasks | `onClick` called `onOpen()` unconditionally | ✅ |

---

## 2. A — Free positioning

### Change
`FloatingCopilot.finishDrag()` no longer calls `snapToEdge`. It applies **only**
`clampToViewport` (which already runs during the move) and stores that position:

```ts
// UI 2.2: NO edge snapping. The widget rests exactly where the user released it.
const finalPos = clampToViewport(p, size, vp);
saveStoredPosition(toFraction(finalPos, size, vp));
```

`snapToEdge()` remains exported from `lib/floatingPosition.ts` (and unit-tested) but
is **no longer called by the component** — it is reserved for any future explicit
"align to edge" command.

### Requirement checklist (§4)

| # | Requirement | Status |
|---|---|---|
| 1 | Remove release-time snapping | ✅ |
| 2 | Keep pointer-based dragging | ✅ |
| 3 | Mouse **and** touch | ✅ Pointer Events, `pointerType` incl. tests |
| 4 | Place anywhere inside the viewport | ✅ positions stored verbatim |
| 5 | Clamp only when outside | ✅ `clampToViewport` no-ops for legal positions |
| 6 | Stable coordinate persistence | ✅ fraction of travel range |
| 7 | Refresh restores position | ✅ localStorage |
| 8 | Route change does not reset | ✅ state lives in App |
| 9 | Resize keeps position, minimal correction | ✅ re-clamp on `resize` |
| 10 | Reset-to-default retained | ✅ ⟲ button + right-click |
| 11 | Drag threshold + click suppression retained | ✅ 4 px + `suppressClick` |
| 12 | No accidental open on drag | ✅ covered by tests |

---

## 3. B — Toggle semantics

```ts
// FloatingCopilot
onClick -> onToggle()      // App: setCopilotOpen(v => !v)

// aria reflects state
aria-label={open ? "关闭 Enterprise Copilot…" : "打开 Enterprise Copilot…"}
aria-pressed={open}
```

| Requirement | Status |
|---|---|
| 1st click opens | ✅ |
| 2nd click closes | ✅ |
| 3rd click reopens | ✅ |
| Predictable each time | ✅ pure toggle |
| Drag never toggles | ✅ `suppressClick` guard |
| Keyboard activation works | ✅ `<button>` + focus test |
| Full-screen workspace unaffected | ✅ expand/collapse still works |

---

## 4. D — Session & task lifecycle protection

This was the highest-risk requirement. The audit showed the conversation and agent
runs **already lived in `App`**, so the core architecture was sound. Four concrete
gaps were fixed:

### D-1 — Panel destroyed on close → draft lost
**Before:** `CopilotPanel` did `if (!open) return null;`
**After:** the panel stays **mounted**, hidden via the `hidden` attribute:

```tsx
<aside className={...} hidden={!open} aria-label="Enterprise Copilot">
```

The `hidden` attribute removes it from layout **and** the accessibility tree, so it
is not focus-trap junk, while React keeps its state.

### D-2 — Draft / reviewed actions / history drawer lifted to App
New hook `hooks/useCopilotPanelState.ts`, instantiated in `App`:

| State | Owner |
|---|---|
| `draft` (unsent composer text) | App via hook |
| `reviewed` (confirmed demo actions) | App via hook |
| `scrollTop` | App via hook |
| `showHistory` | App via hook |
| `reviewTarget` | App via hook |

### D-3 — Scroll position preserved
The message list tracks `onScroll` into the shared state; reopening restores
`scrollTop` unless new messages arrived, in which case it pins to the bottom.

### D-4 — Run execution moved out of the view
**Before:** `AgentWorkspace.RunDetail` owned a `setTimeout` for the demo transition.
Navigating away abandoned it.
**After:** `App.startRun()` owns a per-run timer in a `Map`, applies the state
transition to the shared run list, recompletes independently of which view is
mounted, cleans up on shell unmount, and refuses to schedule a duplicate timer for
the same run.

### Requirement checklist (§6)

| Must be preserved | Status |
|---|---|
| Current session ID | ✅ untouched |
| Message history | ✅ untouched (App state) |
| Unsent input | ✅ **fixed** (D-1 + D-2) |
| Selected session | ✅ untouched |
| Scroll position | ✅ **fixed** (D-3) |
| Expanded structured results | ✅ re-rendered from preserved messages |
| Current task ID | ✅ untouched |
| Running task status | ✅ untouched + hardened (D-4) |
| Task steps / progress | ✅ |
| Waiting-for-approval | ✅ |
| Waiting-for-input | ✅ |
| Unfinished agent work | ✅ |

| Must NOT happen | Status |
|---|---|
| Clear conversation | ✅ not performed |
| Create new session | ✅ not performed |
| Delete messages | ✅ |
| Cancel / pause task | ✅ |
| Reset task state | ✅ |
| Re-trigger task | ✅ duplicate timer guard |
| Duplicate submit | ✅ button disappears once running |

---

## 5. Files changed

### Added
| File | Purpose |
|---|---|
| `src/hooks/useCopilotPanelState.ts` | panel state lifted out of the component |
| `src/CopilotLifecycle.test.tsx` | 27 UI 2.2 tests |
| `docs/ui2/UI22_*.md` (4) | this round's reports |

### Modified
| File | Change |
|---|---|
| `src/components/copilot/FloatingCopilot.tsx` | no snapping; `onToggle`; state-aware aria |
| `src/components/copilot/CopilotPanel.tsx` | stays mounted; uses lifted state; scroll tracking |
| `src/pages/ai/AgentWorkspace.tsx` | run start/pause delegated to the shell |
| `src/App.tsx` | `useCopilotPanelState`, `startRun` lifecycle, `onToggle` |
| `src/components/copilot/FloatingCopilot.test.tsx` | 3 tests updated from snap → free placement |

### Tests intentionally changed (with reason)

| Test | Why |
|---|---|
| `moves with the pointer while dragging, then snaps on release` → renames to `keeps the exact release position — NO edge snapping` | the old assertion encoded the behaviour the user asked to remove |
| `supports touch pointers` | asserted edge snap; now asserts free placement |
| `persists position after a drag` | asserted snapped fractions (0 / 1); now asserts the interior release point |

**No test was deleted.** Each was rewritten to assert the new, user-specified contract.

---

## 6. What was not touched

Copilot scenario engine · all 26 page components (except the run-action delegation) ·
data layer · navigation · theme tokens · Custom App Python · UI 2.0/2.1 docs and screenshots.

---

## 7. Honest statement

The demo run transition is still a **front-end timer**, not a real Agent Runtime.
What UI 2.2 guarantees is the *structure* a real runtime needs: task state lives in
a container that outlives every view, so closing a panel or navigating away cannot
lose or duplicate work. When the runtime is connected in WP4 it will stream into the
same store rather than into a component.

---

## 9. Hotfix — 2026-12-14 13:52 CST: "Enterprise Copilot 关不掉"

### Reported by the user
> 有个问题 Enterprise Copilot 窗口关不掉了

### Root cause (a defect I introduced in UI 2.2 stage D)

To preserve the conversation when the panel closes, UI 2.2 changed it from
**unmount** to **mount-and-hide**:

```tsx
<aside className="copilot" hidden={!open} …>
```

The `hidden` HTML attribute works through the browser's built-in rule:

```css
[hidden] { display: none; }
```

But my stylesheet sets:

```css
.copilot { display: flex; … }
```

A **class selector outranks the UA attribute rule**, so `display: flex` won and the
panel stayed on screen forever. The toggle logic was never broken — the state
correctly became `hidden="true"`, the CSS simply refused to honour it.

**This also explains why my UI 2.2 tests did not catch it:** jsdom does not load the
imported stylesheet, so `getComputedStyle` only saw the UA rule and reported
`display: none` even while the real page rendered the panel.

### Fix

```css
/* UI 2.2 fix: restore author-level hiding, since .copilot{display:flex} beats
   the UA [hidden] rule. */
.copilot[hidden] { display: none; }
```

One line. No logic change, no behavioural change to session preservation.

### Verification (real browser, not jsdom)

New script `scripts/close-check.mjs` drives Chrome over CDP and asserts computed
style and bounding box:

| Check | Result |
|---|---|
| panel exists in DOM | PASS |
| starts hidden, `display:none`, width 0 | PASS |
| robot click opens it (`display:flex`, 400 px) | PASS |
| **X button closes it** (`display:none`, width 0) | PASS |
| robot click reopens it | PASS |
| **robot click toggles it closed** | PASS |

**13 / 13 checks pass.**

### Proof the check catches the regression

| Stylesheet state | Result |
|---|---|
| Fix **removed** | **7 / 13 pass** — 6 failures, `display=flex`, `width=400` |
| Fix **present** | **13 / 13 pass** |

The failures name exactly the reported symptom.

### Tests added
| Test | What it asserts |
|---|---|
| `the X close button closes the panel and removes it from the a11y tree` | closed panel is absent from `queryByRole("complementary")` |

Total suite: **101 tests, all passing.**

### Lesson recorded
Mounting a component to preserve state means its CSS must explicitly honour
`[hidden]`. jsdom cannot verify stylesheet specificity; a real-browser check is
required for any behaviour implemented in CSS.
