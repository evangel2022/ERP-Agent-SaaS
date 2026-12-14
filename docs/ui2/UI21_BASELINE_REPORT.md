# UI 2.1 — Baseline Report (Stage A, read-only)

| Field | Value |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / UI21 / BASELINE_REPORT` |
| Captured | 2026-12-14 13:23:47 CST |
| Baseline | UI 2.0 — accepted as **PASS_WITH_RESERVATIONS** |
| Mode | Read-only audit; **nothing modified in this stage** |

Labels: **FACT** · **ASSUMPTION** · **TO_VERIFY** · **CHANGE_PLAN**

---

## 1. FACT — Copilot entry implementation

### 1.1 Current floating button (`App.tsx`)

```tsx
<button
  className={`copilot-fab${copilotOpen ? " copilot-fab--hidden" : ""}`}
  onClick={() => setCopilotOpen(true)}
  aria-label="打开 Copilot"
  title="Enterprise Copilot (⌘J)"
>
  <SparklesIcon />
</button>
```

| Property | Value |
|---|---|
| Element | plain `<button>` |
| Icon | inline sparkle SVG (`SparklesIcon`, 18 px) |
| Size | 46 × 46, fully round |
| Colour | purple gradient `#a78bfa → #7c3aed` |
| Position | `fixed; right: 22px; bottom: 22px` |
| z-index | **110** |
| Interaction | **click only — no drag** |
| Hidden when open | yes — `opacity: 0; pointer-events: none` |
| Label | `aria-label="打开 Copilot"` (icon-only, no visible text) |

### 1.2 Second entry point — sidebar launcher

`components/shell/Shell.tsx`, `copilot-launcher` button: blue tinted row inside the
sidebar with title "Enterprise Copilot", subtitle "询问经营数据" and a `⌘J` hint.
Uses a Lucide `Sparkles` icon. Collapses to icon-only in the rail mode.

### 1.3 Keyboard entry

`⌘J` / `Ctrl+J` handler in `App.tsx` toggles `copilotOpen`.
This satisfies the "keyboard is not drag-only" requirement already.

### 1.4 Copilot panel

`components/copilot/CopilotPanel.tsx`:

| Aspect | Value |
|---|---|
| Container | `<aside class="copilot">` fixed right rail |
| Width | 400 px; expanded `min(920px, 86vw)` |
| z-index | **120** |
| Close | header ✕ button |
| Expand | `Maximize2` / `Minimize2` toggle |
| Session ops | history list, new session, clear all |
| Context strip | module · tenant · selection · role |

---

## 2. FACT — layer stack (current)

| z-index | Layer | Notes |
|---|---|---|
| 30 | `.sidebar` | `position: relative` |
| 50 | `.tenant-menu` | |
| 60 | `.user-menu` | |
| **110** | **`.copilot-fab`** | **floating entry** |
| 120 | `.copilot` | the rail |
| 200 | `.drawer-root`, `.modal-root` | |
| 250 | `.cmdk-root` | command palette |
| 300 | `.toasts` | |

### 2.1 **Defect F-1 identified (FACT)**

The floating button (110) sits **below** the Copilot rail (120). When the rail is open
the button is hidden by `opacity: 0`, so this rarely shows. However:

- The button at `right:22px; bottom:22px` **overlaps the toast stack** region
  (`.toasts` at `right:20px; bottom:20px`, z-index 300). Toasts therefore cover the
  button while visible.
- When the Copilot is **expanded** (up to 920 px wide) the button is hidden, but on
  **narrow viewports** the expanded rail can cover the whole content area and the
  hidden button leaves no floating affordance.

### 2.2 **Defect F-2 identified (FACT)**

The button has **no drag support at all**. Dragging it does nothing; a pointer-down
followed by movement still fires `click` on release, so an attempted drag opens the
Copilot — exactly the "误触发" behaviour UI 2.1 must eliminate.

### 2.3 **Defect F-3 identified (FACT)**

No persistence for button position; no way to reset; no viewport clamping.

---

## 3. FACT — theme implementation

| Property | Value |
|---|---|
| Mechanism | `[data-theme="light|dark"]` on `<html>` |
| Modes | `light` · `dark` · `auto` (follows `prefers-color-scheme`) |
| Persistence | `localStorage["erp-agent-saas.theme"]` via `lib/theme.ts` |
| Pre-paint | `public/theme-init.js` |
| Tokens | `--bg`, `--surface`, `--text`, `--accent`, `--success|warning|danger|info` + `*-soft` |
| Reduced motion | global `@media (prefers-reduced-motion: reduce)` neutralises transitions |

**Usable storage keys today:** only `erp-agent-saas.theme`.
UI 2.1 will add one namespaced key for the widget position.

---

## 4. FACT — responsive behaviour

| Breakpoint | Effect |
|---|---|
| 1280 | Copilot padding removed from content |
| 1100 | search collapses to icon |
| 960 | sidebar becomes 64 px rail |
| 720 | single column; copilot full width |

The floating button has **no** breakpoint behaviour today.

---

## 5. FACT — tests and preview

| Item | Value |
|---|---|
| Test file | `src/App.test.tsx` (35 tests) — **all passing at audit time** |
| Framework | Vitest 5.1.2 + @testing-library/react 16.3.3 + jsdom 31.3.0 |
| Console check | `scripts/console-check.mjs` (Chrome CDP, 21 routes, 0 errors) |
| Preview | `node` **PID 1512**, started 12:37:23, listening `127.0.0.1:5180` — **confirmed to be this project's vite preview** |

### 5.1 jsdom limitations relevant to UI 2.1

**FACT:** jsdom has **no layout engine** — `getBoundingClientRect()` returns all
zeros. Tests for drag, clamping and edge-snapping must therefore:

- either supply a mocked viewport and assert on the **state/positions written back
  to the element style and localStorage**, or
- be supplemented by a **real-browser** check.

**ASSUMPTION A-1:** asserting on persisted coordinates + applied `style.left/top`
in jsdom is sufficient to prove the drag maths, because the maths is pure
(`lib/floatingPosition.ts` will be a pure function). Real geometry verified in
Chrome by a CDP script.

---

## 6. FACT — UI 2.0 artefacts (must not be overwritten)

`docs/ui2/` contains 7 reports + `screenshots/` (14 PNGs). UI 2.1 will **add**
`UI21_*.md` and **append** new screenshots; existing files remain untouched.

---

## 7. Change plan for UI 2.1

### 7.1 New files
| File | Purpose |
|---|---|
| `src/components/copilot/RobotAvatar.tsx` | friendly robot-head SVG (no external assets) |
| `src/components/copilot/FloatingCopilot.tsx` | draggable entry with snap + persistence + reset |
| `src/lib/floatingPosition.ts` | pure geometry: `clampToViewport`, `snapToEdge`, `load/savePosition` |
| `src/components/copilot/FloatingCopilot.test.tsx` | drag / click / bounds / persistence / a11y tests |
| `docs/ui2/UI21_*.md` | 4 reports |

### 7.2 Modified files
| File | Change |
|---|---|
| `App.tsx` | replace inline `copilot-fab` markup with `<FloatingCopilot />` |
| `styles/components.css` | robot button styles, drag states, toast-safe positioning, polish pass |
| `App.test.tsx` | add regression assertions for the new entry |

### 7.3 Explicitly unchanged
- Copilot panel logic, session handling, scenario engine.
- All 26 page components and the data layer.
- Theme mechanism, tokens, navigation tree.
- Custom-app Python, deploy config, docs history.

### 7.4 Design constraints for the avatar

| Constraint | Approach |
|---|---|
| Friendly + professional | rounded head, two large eyes, small antenna, soft smile line |
| Blue/teal accent | `#0a84ff` core with `#22d3ee` highlight |
| Light + dark contrast | head shell uses a **white/light** face with dark outline, so it reads on both; accent ring carries the colour |
| No Apple assets | pure SVG, original geometry |
| No new dependency | inline SVG component |

---

## 8. Risk register for this round

| ID | Risk | Mitigation |
|---|---|---|
| U21-R1 | Drag handlers swallow clicks → Copilot never opens | movement threshold (≤4 px) + `pointerup` click decision + dedicated test |
| U21-R2 | Persisted position off-screen after resize/zoom | clamp on every mount/resize using current viewport |
| U21-R3 | jsdom cannot verify real geometry | pure maths + Chrome CDP verification |
| U21-R4 | Button overlaps toasts | raise z-index above toasts **and** shift default anchor away from toast corner |
| U21-R5 | Drag breaks keyboard/touch users | keyboard `⌘J` unchanged; Pointer Events cover mouse+touch+pen |
| U21-R6 | Visual polish accidentally restyles accepted UI | limit edits to spacing/alignment/contrast, no restructure |

---

## 9. Stage A conclusion

The UI 2.0 baseline is healthy and reusable. Three concrete defects (F-1 overlap,
F-2 no drag, F-3 no persistence) plus the requested icon redesign define the scope
of UI 2.1.

**Proceed to Stage B.**
