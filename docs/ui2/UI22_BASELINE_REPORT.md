# UI 2.2 — Baseline Report (Stage A, read-only)

| Field | Value |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / UI22 / BASELINE_REPORT` |
| Date | 2026-12-14 13:43:58 CST |
| Baseline | UI 2.1 (PASS) |
| Mode | Read-only audit — **nothing modified in this stage** |

---

## 1. Files examined

| File | Purpose |
|---|---|
| `components/copilot/FloatingCopilot.tsx` | draggable entry |
| `lib/floatingPosition.ts` | geometry + storage |
| `components/copilot/RobotAvatar.tsx` | avatar (no state) |
| `components/copilot/CopilotPanel.tsx` | the rail |
| `pages/ai/AgentWorkspace.tsx` | run detail + demo execution |
| `App.tsx` | state owner |
| `FloatingCopilot.test.tsx` | 38 UI 2.1 tests |

---

## 2. FACT — state ownership today

| State | Declared in | Survives panel close? |
|---|---|---|
| `copilotOpen` | `App.tsx:56` | n/a |
| `sessions` (messages) | `App.tsx:58` | ✅ **yes** — owned by App |
| `activeSessionId` | `App.tsx` | ✅ yes |
| `runs` (agent tasks) | `App.tsx:64` | ✅ yes |
| `run` demo timers | `AgentWorkspace.tsx` | ❌ **no** |
| panel `input` draft | `CopilotPanel.tsx:225` | ❌ **no** |
| panel `reviewed` set | `CopilotPanel.tsx:226` | ❌ **no** |
| panel `showHistory` | `CopilotPanel.tsx:228` | ❌ **no** |
| scroll position | DOM node | ❌ **no** |

**Good news:** the two most important things — **conversation history** and
**agent task list** — already live in `App.tsx` and therefore already survive a
panel close. The architecture is sound.

---

## 3. FACT — defects found

### D-1 (HIGH) — panel destroy-on-close loses the draft input
`CopilotPanel.tsx:238` → `if (!open) return null;`

Every child hook below it is **unmounted** when `open` flips false. React discards
component state on unmount, so:

- the **unsent message draft is lost**,
- which structured-action cards were already reviewed is forgotten,
- the history drawer resets closed.

This directly violates Stage D requirement "尚未发送的输入内容" (unsent input must survive).

### D-2 (MEDIUM) — scroll position is not preserved
The only scroll effect is `CopilotPanel.tsx:234`:
```ts
bodyRef.current?.scrollTo({ top: scrollHeight, behavior: "smooth" });
```
On every reopen the panel **jumps to the bottom**, discarding where the user was
reading. The task requires "会话滚动位置" to be preserved "尽可能" (as far as possible).

### D-3 (HIGH) — demo task timer dies with the view
`AgentWorkspace.tsx:187` `setTimeout(...)` inside `RunDetail`, which is remounted
whenever the selected run changes. If the user navigates away (or switches run)
mid-execution, **the completion callback never applies** — the task would appear
stuck. In a real Agent Runtime this timer stands in for the run applying its own
state transitions, and it must not depend on which view is mounted.

### D-4 (SPEC) — edge snapping contradicts the new requirement
`floatingPosition.snapToEdge()` is called on every drag release
(`FloatingCopilot.finishDrag`). UI 2.2 explicitly forbids this:
"释放时自动吸附到边缘的行为必须移除".

### D-5 (SPEC) — the entry only opens, never closes
`FloatingCopilot.onClick` calls `onOpen()` unconditionally. Required behaviour is a
**toggle**. (Sidebar launcher and `⌘J` already toggle.)

---

## 4. ASSUMPTION

| # | Assumption | Risk |
|---|---|---|
| A-1 | Keeping the panel **mounted but hidden** is safe and cheaper than lifting every local state into App | hidden panels keep effects alive — must verify no timers/network in the panel (there are none) |
| A-2 | A single `toggle` callback is enough; the panel's own close button can keep using `onClose` | semantics identical |
| A-3 | Run-timer relocation to App is testable via fake timers | jsdom supports `vi.useFakeTimers()` |

---

## 5. TO_VERIFY

| # | Item | How |
|---|---|---|
| V-1 | Hidden panel must not trap focus or intercept clicks | `display: none` + test that no button is reachable when closed |
| V-2 | Hidden panel must not re-scroll on every render | guard the scroll effect by `open` |
| V-3 | Route changes must not reset widget position | test by changing hash |
| V-4 | Window resize keeps position, clamps only when needed | test with shrunk viewport |

---

## 6. CHANGE_PLAN

### B — free placement
| Change | File |
|---|---|
| Remove `snapToEdge` from the release path | `FloatingCopilot.tsx` |
| Keep `clampToViewport` on move / release / resize | unchanged |
| Keep fraction-based storage (resolution independent) | unchanged |
| Keep reset button + right-click reset | unchanged |
| Keep 4 px threshold + click suppression | unchanged |
| `snapToEdge` retained in the module but **no longer called**; documented as reserved | `floatingPosition.ts` |

### C — toggle
| Change | File |
|---|---|
| `onClick` → `onToggle()` instead of `onOpen()` | `FloatingCopilot.tsx` |
| aria-label reflects current state ("打开…" / "关闭…") | `FloatingCopilot.tsx` |
| `App.tsx` passes `onToggle={() => setCopilotOpen(v => !v)}` | `App.tsx` |

### D — lifecycle protection
| Change | File |
|---|---|
| Panel stays **mounted**, hidden via `display:none` + `aria-hidden` + `inert`; scope `return null` to the scroll/list section only | `CopilotPanel.tsx` |
| Draft input, reviewed actions, history drawer move to a `useCopilotPanelState` hook living in **App** | new `hooks/useCopilotPanelState.ts` |
| Scroll position captured on hide, restored on show | `CopilotPanel.tsx` |
| Run demo timer moved into App as a run-state transition driven by `runId`, independent of the mounted view | `App.tsx`, `AgentWorkspace.tsx` |

### E — tests
New file `CopilotLifecycle.test.tsx` covering free placement, toggle, session
persistence and running-task protection; existing 73 tests must keep passing.

---

## 7. Stage A conclusion

The architecture is fundamentally safe — **conversation and task state already live
outside the panel**. UI 2.2 therefore needs targeted fixes (D-1…D-5), not a
refactor. The highest-risk item is D-1 (draft loss), addressed by keeping the panel
mounted.

**Proceed to Stage B.**
