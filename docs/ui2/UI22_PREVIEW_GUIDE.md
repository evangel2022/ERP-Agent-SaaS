# UI 2.2 — Preview Guide

| Field | Value |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / UI22 / PREVIEW_GUIDE` |
| Status | **Running** |
| URL | **http://127.0.0.1:5180/** |
| Version | UI 2.2.0 |

---

## 1. Open it

**→ http://127.0.0.1:5180/**

The existing preview was **reused** — PID 1512 was verified by command line to be
this project's own `vite preview --host 127.0.0.1 --port 5180`. Because it serves
`dist/`, the rebuilt UI 2.2 is live after a normal page refresh.

---

## 2. What changed — try these

### A. Free positioning

| Step | Expected |
|---|---|
| Drag the robot pill to the **middle** of the page | It stays exactly there — no snap |
| Drag it to any position near a side | It stays exactly where released |
| Drag it halfway, release | Stays halfway |
| Drag it **past the edge** | Stops at the viewport margin (clamped) |
| **Refresh the page** | Returns to the same spot |
| Navigate to another module | Position unchanged |
| Resize the browser window | Stays put; only clamps if it would leave the screen |
| Hover → click ⟲ (or right-click) | Returns to the default bottom-right spot |

### B. Click toggles

| Step | Expected |
|---|---|
| 1st click | Copilot opens |
| 2nd click | Copilot closes |
| 3rd click | Opens again, **with your previous conversation intact** |
| Drag (no click) | Never opens or closes |

### C. Conversation survives closing

1. Open Copilot, click **「分析最近的应收账款风险。」**
2. Type something in the input box **without sending it**
3. Close Copilot (click the robot)
4. Reopen it

→ The answer, the structured tables, **and your unsent draft** are all still there.

### D. Running tasks are never interrupted

1. Go to **Agent 工作空间**
2. Select a draft task (e.g. 采购建议草稿（未启动）) and click **执行（演示）**
3. Immediately open and close Copilot several times, and navigate to another page
4. Return to Agent 工作空间

→ The task progressed to **运行中** and was not cancelled, paused or duplicated.

Also check the seeded **应收账款风险分析** task: it is already 运行中 and must still be
运行中 after you close Copilot.

---

## 3. Route map (unchanged)

| Group | Routes |
|---|---|
| 工作台 | `#/overview` · `#/my-work` · `#/tasks` |
| AI 智能 | `#/ai-center` · `#/copilot` · `#/agent` · `#/automations` · `#/insights` |
| 企业资源管理 | `#/finance` · `#/sales` · `#/purchasing` · `#/inventory` · `#/parties` · `#/products` · `#/hr` · `#/production` |
| 协作与治理 | `#/approvals` · `#/reports` · `#/audit` · `#/users` · `#/settings` |

Force a theme with `?theme=dark`, e.g. `http://127.0.0.1:5180/#/overview?theme=dark`

---

## 4. Keyboard

| Key | Action |
|---|---|
| `⌘J` / `Ctrl+J` | Toggle Copilot |
| `⌘K` / `Ctrl+K` | Command palette |
| `Esc` | Close drawer / modal / palette |
| `Tab` | Traverse controls (visible focus ring) |
| `Enter` / `Space` | Activate the focused robot button |

---

## 5. Start / stop

```powershell
# start
cd E:\AI-SAAS\ERP-Agent-SaaS\apps\erp_agent_saas\ui
npm run build
npx vite preview --host 127.0.0.1 --port 5180 --strictPort

# stop
Get-NetTCPConnection -State Listen -LocalPort 5180 |
  ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

After any source edit: `npm run build`, then refresh the browser (no restart needed).

---

## 6. Screenshots

`docs/ui2/screenshots/`

| File | Shows |
|---|---|
| `ui22-01-free-position-light.png` | Copilot open, robot pill sitting freely in the lower-middle area |
| `ui22-02-free-position-dark.png` | same in dark theme |
| `ui22-03-agent-running.png` | Agent workspace, running/waiting states intact |
| `ui22-04-approvals.png` | approvals board |

Earlier rounds' screenshots (`01-…` … `14-…`, `ui21-*`) are retained unchanged.

---

## 7. What is real vs. demo (unchanged)

| Real | Demo (labelled in UI) |
|---|---|
| Drag, free placement, persistence, toggle | business numbers — `演示数据` |
| Conversation history + draft persistence | Copilot answers — 演示模式 |
| Session/task state lifecycle | agent execution — 当前没有真实的 Agent Runtime |
| All navigation, tables, modals, themes | approvals — 不会提交到任何后端 |

**Closing Copilot never writes, clears, cancels or re-triggers anything.**

---

## 8. Troubleshooting

| Symptom | Explanation |
|---|---|
| Pill returns to bottom-right | you clicked ⟲ or right-clicked (reset) |
| Pill does not move | a press shorter than 4 px counts as a click |
| Panel not visible after clicking | it toggled closed — click again |
| Dark screenshot looks odd in headless capture | known headless compositing artifact; normal browsers render correctly |
