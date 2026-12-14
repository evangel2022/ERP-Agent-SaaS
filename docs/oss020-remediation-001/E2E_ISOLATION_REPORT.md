# OSS 0.2.1 — E2E 隔离报告 / E2E_ISOLATION_REPORT

| 字段 | 值 |
|---|---|
| 任务 | `OSS020-REMEDIATION-001`（DEF-09） |
| 日期 | 2026-12-14 |

---

## 1. 缺陷（修复前）

`apps/erp_agent_saas/ui/scripts/e2e-check.mjs`：

- `resetLocalState()` 停止 8787 API、**删除真实 `server/data/*.db*` 与 bootstrap 文件**、重新 migrate/seed、重启 API；
- 硬编码 5180/8787；
- 因此原 E2E 无法安全复跑（前置审计判 NOT_REPRODUCED）。

---

## 2. 修复（完全重写）

### 2.1 隔离环境

| 资源 | 实现 |
|---|---|
| 临时根目录 | `%TEMP%\erp-agent-saas-e2e\<run-id>\`（每次运行唯一） |
| 数据库 | `<run>/data/e2e.db`（`DB_PATH`） |
| 启动日志 | `<run>/logs/{api,ui}.log` |
| Chrome profile | `<run>/chrome-profile` |
| API 端口 | `freePort()`（随机空闲） |
| UI preview 端口 | `freePort()`（随机空闲） |
| CDP 端口 | `freePort()`（随机空闲） |
| 预览启动 | `vite preview --host 127.0.0.1 --port <port> --strictPort --bypass-lock` |
| 测试账号 | 未在真实库；隔离库 `seed` 后的本地演示账号（默认 `admin12345`） |
| 生命周期 | `try/finally` 结束 kill chrome/api/preview → 清理 |

### 2.2 指向隔离 API

- 构建产物默认 `API_BASE = http://127.0.0.1:8787`。为不重建 bundle：
  - `ui/src/lib/http.ts` 新增运行时覆盖 `window.__API_BASE__`（优先于 `VITE_API_BASE` 与默认值）；
  - E2E 用 CDP `Page.addScriptToEvaluateOnNewDocument` 注入 `window.__API_BASE__ = http://127.0.0.1:<apiPort>`。
- UI 自身（浏览器内）与脚本自身（Node fetch）都访问隔离 API。

### 2.3 Fail-closed 清理

```js
tmp = resolve(tmpdir()).toLowerCase()
target = resolve(root)
expectedParent = join(tmp, "erp-agent-saas-e2e") + sep
inside = target.toLowerCase().startsWith(expectedParent.toLowerCase())
nameOk = /^e2e-[a-z0-9]+-[a-z0-9]+$/.test(basename)
if (!inside || !nameOk || !exists) -> 拒绝删除（打印 refused）
```

- 无法确认目标位于专用测试根目录时，**不删除**（fail-closed）。
- 不使用模糊路径递归删除；不触碰 `server/data`；不停止/重启原 8787/5180 服务。

### 2.4 不变量

- 不删除真实 `server/data`。
- 不重置真实用户数据库。
- 不修改当前运行服务的数据目录。
- `--keep` 可保留临时目录用于检查；默认清理。

---

## 3. 验证

| 项 | 结果 |
|---|---|
| 隔离 API 启动 + `/api/health` | ✅ |
| 隔离 UI preview 启动 | ✅ |
| health version 0.2.1 | ✅ |
| 登录（演示账号）→ 壳层渲染 → token 存储 | ✅ |
| overview KPI 与隔离 DB 一致 | ✅ |
| 22 条路由全部渲染 | ✅ |
| UI 建客户 → 隔离 DB 持久化（delta=1） | ✅ |
| 刷新会话保持 | ✅ |
| 5 个新模块真实内容 + 报表口径区分 | ✅ |
| Copilot 真实规则回答 | ✅ |
| 控制台错误 | **0** |
| **RESULT** | **41 / 41**（连续两次运行均 41/41） |
| 运行后临时目录 | 已清理（0 个残留） |
| 真实 DB SHA-256 前后 | **一致**（`2E96884C…A423`） |
| 真实服务 PID | 前后一致（API 7852 / UI 10456） |
| 可重复执行 | ✅（两次） |

---

## 4. 命令

```bash
node apps/erp_agent_saas/ui/scripts/e2e-check.mjs
# optional: --keep   E2E_CHROME=<path>   E2E_ADMIN_PASSWORD=... E2E_DEMO_PASSWORD=...
```

前置：`server/dist/index.js` 与 `ui/dist` 已构建；本机 Chrome。
