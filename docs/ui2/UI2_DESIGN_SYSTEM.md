# UI 2.0 — Design System

| Field | Value |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / UI2 / DESIGN_SYSTEM` |
| Date | 2026-12-14 |
| Scope | Tokens, components, themes, layout rules for the enterprise surface |

---

## 1. Principles

1. **Enterprise density.** Information-dense but calm; no decorative whitespace.
2. **One visual language.** Every page uses the same shell, card, table, badge and spacing rhythm.
3. **Honest state.** Anything synthetic carries a `演示数据` badge; anything unconnected says `待接入`.
4. **AI is ambient, not a separate app.** Copilot sits in the same shell and always shows which page/tenant it acts on.
5. **Original design.** No Apple assets, no SF Pro, no SF Symbols — Inter + Lucide only.

---

## 2. Tokens (`src/styles/tokens.ts`)

| Group | Scale |
|---|---|
| Spacing | 0 · 4 · 8 · 12 · 16 · 20 · 24 · 32 · 40 · 48 · 64 px |
| Radius | sm 6 · md 10 · lg 14 · xl 20 · pill 999 |
| Shadow | card · window · popover (restrained, three levels only) |
| Type | Inter; sizes 11 / 12 / 13 / 14 / 17 / 22 / 28 |
| Motion | 120 ms · 200 ms · 320 ms, all `cubic-bezier(.32,.72,0,1)` |

## 3. Colour tokens (`src/styles/theme.css`)

Semantic-only. Components never reference a raw hex value.

| Token | Light | Dark |
|---|---|---|
| `--bg` | `#f5f5f7` | `#1c1c1e` |
| `--bg-elevated` | `#ffffff` | `#242426` |
| `--bg-sunken` | `#ececef` | `#141416` |
| `--sidebar` | `rgba(246,246,248,.82)` | `rgba(28,28,30,.82)` |
| `--surface` | `#ffffff` | `#242426` |
| `--surface-hover` | `rgba(0,0,0,.035)` | `rgba(255,255,255,.06)` |
| `--border` | `rgba(0,0,0,.09)` | `rgba(255,255,255,.10)` |
| `--text` | `#1d1d1f` | `#f5f5f7` |
| `--text-secondary` | `#52525b` | `#a1a1a6` |
| `--text-tertiary` | `#8a8a8f` | `#6e6e73` |
| `--accent` | `#0a84ff` | `#0a84ff` |
| `--success` / `--warning` / `--danger` / `--info` | `#1a7f37` / `#b25e09` / `#c4302b` / `#0a6dd4` | `#30d158` / `#ff9f0a` / `#ff453a` / `#64d2ff` |
| `*-soft` variants | 12 % alpha | 16–20 % alpha |

Theme is applied via `[data-theme="light|dark"]` on `<html>`, resolved from
`light | dark | auto`, persisted in `localStorage` under `erp-agent-saas.theme`,
and applied **before first paint** by `public/theme-init.js`.

---

## 4. Layout rules

| Rule | Value |
|---|---|
| Sidebar | 244 px expanded · 64 px collapsed |
| Topbar | 52 px, breadcrumbs left, search + theme + notifications + user right |
| Content padding | 22 px / 26 px |
| Max content | full-width with min 0 (tables scroll) |
| Copilot | 400 px rail; **pushes** content (`padding-right: 420px`), never overlays |
| Copilot expanded | up to 920 px, content returns to normal padding |
| Breakpoints | 1280 (copilot inline) · 1100 (search compacts) · 960 (sidebar auto-collapse) · 720 (single column) |
| Reduced motion | `prefers-reduced-motion` disables all transitions |

---

## 5. Components (`src/components/`)

### 5.1 Shell
| Component | File | Notes |
|---|---|---|
| `Sidebar` | `shell/Shell.tsx` | 4 collapsible groups, tenant chip, Copilot launcher, badges |
| `Topbar` | `shell/Shell.tsx` | breadcrumbs, `⌘K` search, theme toggle, notification badge, user menu |
| `CommandPalette` | `shell/Shell.tsx` | searches pages + business objects, offers "ask Copilot" |
| `ThemeSegmented` | `shell/Shell.tsx` | light / dark / auto control |

### 5.2 Primitives (`ui/`)
| Component | Behaviour |
|---|---|
| `DataTable` | sortable columns, pagination, optional row selection, row click, empty state, keyboard row activation |
| `FilterBar` | debounced-free search box + select filters + action slot |
| `Tabs` | tab strip with counts, `role="tab"` |
| `Drawer` | right-side detail panel, ESC to close, scrim |
| `Modal` | centred dialog with tone variants, footer actions |
| `ToastStack` | bottom-right notifications, auto-dismiss, tone variants |
| `ProgressBar` | 4 tones, aria attributes |
| `StatusBadge` | 24 business statuses mapped to 5 tones |
| `RiskBadge` | R0 read-only · R1 low · R2 commitment · R3 financial |
| `DemoBadge` / `PendingBadge` | honesty labels |
| `KpiCard` | label, value, delta, hint, tone |
| `Breadcrumbs` | clickable trail |
| `ActivityTimeline` | human/agent/system dots with connecting rail |
| `BarPairChart` | two-series bar chart, legend |
| `SparkLine` | inline trend |

### 5.3 Copilot (`copilot/`)
| Component | Behaviour |
|---|---|
| `CopilotPanel` | context strip, session history, message stream, composer |
| Block renderers | `kpi` · `table` · `list` · `callout` · action proposal |
| `ActionConfirm` | modal showing tool, target, params, risk, reversibility |

### 5.4 Domain widgets
| Component | Where |
|---|---|
| `attention` row | overview "需要关注" |
| `signal` row | AI centre high-risk signals |
| `insight` card | AI insights (evidence, method, confidence) |
| `approval` card | approvals (params, policy reason, digest) |
| `run-card` / `run-step` / `tool-call` | agent workspace |
| `aging-row` / `metric-row` / `alert-row` | finance / inventory |

---

## 6. Typography hierarchy

| Level | Size / weight | Use |
|---|---|---|
| Page title | 21 px / 650 | one per page |
| Card title | 13 px / 650 | section headers |
| Body | 12.5 px / 400 | tables, paragraphs |
| Secondary | 11–11.5 px / 400 | meta, captions |
| Label caps | 10–10.5 px / 650, `letter-spacing .05em` | column headers, field labels |
| Numeric | tabular-nums | all money and metrics |

---

## 7. Accessibility

- Every interactive element reachable by keyboard; visible `:focus-visible` ring.
- Landmarks: `nav[aria-label="主导航"]`, `main#main`, `aside[aria-label="Enterprise Copilot"]`.
- Dialogs use `role="dialog"` + `aria-modal`; ESC closes drawer/modal/palette.
- Tables expose `aria-sort` on sortable headers.
- `aria-pressed` on segmented controls; `aria-current="page"` on active nav.
- Charts carry `role="img"` with descriptive labels.
- Reduced-motion honoured globally.

---

## 8. What the design system deliberately does NOT do

- No glassmorphism beyond the sidebar's subtle blur.
- No gradient backgrounds, no decorative animation.
- No custom icon set — Lucide only, consistent 13–16 px sizing.
- No per-page styling forks: every page composes the same primitives.
