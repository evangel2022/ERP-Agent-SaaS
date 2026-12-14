# OSS 0.2.1 — UI / API 回归报告 / UI_API_REGRESSION_REPORT

| 字段 | 值 |
|---|---|
| 任务 | `OSS020-REMEDIATION-001` |
| 日期 | 2026-12-14 |

---

## 1. UI 变更范围（最小必要）

| 文件 | 变更 |
|---|---|
| `ui/src/pages/LoginPage.tsx` | 重写为简单登录（邮箱+密码）+ 演示账号提示表；移除强制改密步骤 |
| `ui/src/App.tsx` | 移除 `mustChangePassword` 丢弃会话逻辑（保留其余鉴权/壳层/Copilot 逻辑） |
| `ui/src/lib/http.ts` | `API_BASE` 支持运行时 `window.__API_BASE__`（供隔离 E2E/非默认端口，无需重建） |
| `ui/src/test/harness.ts` | meta version 0.1.0 → 0.2.1 |
| `ui/src/Oss020Login.test.tsx` | 改写为简单登录测试（3 项） |
| `ui/scripts/e2e-check.mjs` | 隔离化重写（DEF-09） |

未改动：macOS 风格视觉、Inter 字体、Lucide 图标、浅/深主题、Global Copilot、命令面板、Copilot 交互（Drag/toggle/持久化）、各业务页面。

---

## 2. 回归结果

| 套件 | 结果 |
|---|---|
| UI TypeScript | ✅ 0 错误 |
| UI 测试 | ✅ **111 / 111**（FloatingCopilot 38、Oss020Login 3、Oss020Modules 6、App 35、CopilotLifecycle 29） |
| 隔离 E2E | ✅ **41 / 41**，0 console 错误 |
| UI 构建 | ✅ `ui/dist` 成功 |

UI 测试覆盖变化：
- `Oss020Login` 3 项（原强制改密测试）→ 简单登录表单/演示账号提示、登录成功存 token、401 错误提示。
- 其余 108 项（含 Copilot 生态 67 项、App 35、六模块 6）全部保留并通过。

---

## 3. 真实 API 校验（隔离 E2E + 实测）

| 页面/操作 | 真实 API | 持久化 | 结果 |
|---|---|---|---|
| 登录（演示账号） | `/api/auth/login` | sessions | ✅ |
| 总览 KPI | `/api/overview` | SQLite 聚合 | ✅ |
| 客户创建（UI 弹窗） | `POST /api/customers` | SQLite（delta=1） | ✅ |
| 生产 / HR / 报表 / 自动化 / 通知 | 对应 API | SQLite / 聚合 | ✅ |
| 报表口径区分（收入/订单/应收/现金） | `/api/reports/financials` | 聚合 | ✅ |
| Copilot | `/api/copilot/ask` | 规则型 + 证据 | ✅ |
| 22 条路由 | 各 API | — | ✅ 全部渲染 |

UI 无静态演示数据、无假 KPI、无无效按钮、无 API 失败却显示成功（沿用原实现并已回归）。

---

## 4. 行为变更（按新策略）

- 登录不再进入"首次登录必须修改密码"步骤。
- 演示账号表在登录页展示（明确标注本地演示 + 生产部署要求）。
- `mustChangePassword` 仍由 API 返回，但不再影响 UI 会话/路由。

## 5. 未变更的已验收能力

- Copilot 浮层几何/拖拽/toggle/存储/无障碍（38 项测试通过）
- Copilot 生命周期（29 项）
- App 壳层/导航/主题/抽屉/表格/空状态（35 项）
- 六模块页面（6 项）

## 6. 限制

- 仅 Windows + Chromium headless 验证；跨浏览器/视觉回归未做（NOT_TESTED）。
