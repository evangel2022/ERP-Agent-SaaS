# UI 2.1 — Preview Guide

| Field | Value |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / UI21 / PREVIEW_GUIDE` |
| Status | **Running** |
| URL | **http://127.0.0.1:5180/** |
| Version | UI 2.1.0 |

---

## 1. Open it

**→ http://127.0.0.1:5180/**

Bound to `127.0.0.1` only. The existing preview service was **reused** — verified
by command line that PID 1512 is this project's own
`vite preview --host 127.0.0.1 --port 5180`. `vite preview` serves `dist/`, so the
rebuilt UI 2.1 is live without restarting the process.

---

## 2. What to try first (robot + drag)

| Step | Action | Expected |
|---|---|---|
| 1 | Look at the **bottom-right** | Blue pill with a friendly robot head, "Copilot" / "问我任何经营问题" |
| 2 | **Drag it** to the left side of the screen | Follows the cursor; shows "松开后将吸附到最近的边缘" |
| 3 | **Release** | Snaps to the nearest edge (left or right, top or bottom) |
| 4 | **Drag it off-screen** (past any edge) | It stops at the viewport margin — never disappears |
| 5 | **Click it** (no movement) | Copilot rail opens; robot face changes to a smile |
| 6 | **Reload the page** | The pill returns to the position you left it |
| 7 | **Hover** the pill | A small ⟲ reset button appears |
| 8 | Click ⟲ (or **right-click** the pill) | Returns to the default bottom-right position |
| 9 | **Press ⌘J** | Copilot toggles — keyboard path never depends on the widget |
| 10 | Toggle theme (sun/moon, top-right) | Robot stays legible on both backgrounds |

### Drag vs click

The distinction is a **4 px movement threshold**. Move less than 4 px and release →
Copilot opens. Move 4 px or more → it is a drag and the click is suppressed.
This is covered by dedicated tests (see `UI21_TEST_REPORT.md` §2.6).

---

## 3. Route map (unchanged from UI 2.0)

| Group | Routes |
|---|---|
| 工作台 | `#/overview` · `#/my-work` · `#/tasks` |
| AI 智能 | `#/ai-center` · `#/copilot` · `#/agent` · `#/automations` · `#/insights` |
| 企业资源管理 | `#/finance` · `#/sales` · `#/purchasing` · `#/inventory` · `#/parties` · `#/products` · `#/hr` · `#/production` |
| 协作与治理 | `#/approvals` · `#/reports` · `#/audit` · `#/users` · `#/settings` |

Force a theme for a direct link: `http://127.0.0.1:5180/#/overview?theme=dark`

---

## 4. Keyboard

| Key | Action |
|---|---|
| `⌘K` / `Ctrl+K` | Command palette |
| `⌘J` / `Ctrl+J` | Toggle Copilot |
| `Esc` | Close drawer / modal / palette |
| `Tab` | Traverse controls (visible focus ring) |
| `Enter` / `Space` | Activate the focused widget button |

---

## 5. Start / stop

```powershell
# start (current process)
cd E:\AI-SAAS\ERP-Agent-SaaS\apps\erp_agent_saas\ui
npm run build
npx vite preview --host 127.0.0.1 --port 5180 --strictPort

# stop
Get-NetTCPConnection -State Listen -LocalPort 5180 |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

**Reusing the running preview:** because it serves `dist/`, after any source change
run `npm run build` and simply refresh the browser — no restart needed.

---

## 6. What is real vs. demo (unchanged)

| Real | Demo (labelled in UI) |
|---|---|
| Navigation, routing, 26 pages | business numbers — `演示数据` badge |
| Theme switch + persistence | Copilot answers — 演示模式 banner |
| Sidebar collapse, tenant switch | Agent execution — 当前没有真实的 Agent Runtime |
| Command palette, tables, drawers, modals, toasts | approvals — 不会提交到任何后端 |
| Copilot interaction & structured answers | 生产管理 / 人力资源 — `待接入` |
| **Robot avatar + draggable widget (new)** | — |

---

## 7. UI 2.1 screenshots

`docs/ui2/screenshots/`

| File | Shows |
|---|---|
| `ui21-01-overview-widget-light.png` | robot pill on the light overview |
| `ui21-02-overview-widget-dark.png` | robot pill on the dark overview |
| `ui21-05-agent-widget.png` | agent workspace with the widget |
| `ui21-06-approvals-widget.png` | approvals with the widget |
| `ui21-07-ai-center-dark.png` | AI centre, dark |
| `ui21-08-finance.png` | finance module after the polish pass |

UI 2.0 screenshots (`01-…` … `14-…`) are **retained unchanged** as historical evidence.

---

## 8. Troubleshooting

| Symptom | Fix |
|---|---|
| Widget appears at default position | you clicked reset, or storage was cleared |
| Widget does not move | a drag shorter than 4 px is treated as a click |
| Widget not visible | the Copilot rail is expanded — collapse it |
| Dark screenshot looks wrong in headless capture | known headless compositing artifact; real browsers render correctly |
