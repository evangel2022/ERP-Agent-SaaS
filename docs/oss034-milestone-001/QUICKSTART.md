# OSS 0.3.4 — 快速安装指南 / QUICKSTART

| 字段 | 值 |
|---|---|
| 版本 | 0.3.4 |
| 平台 | Windows 11（首选）/ macOS / Linux |
| 前置 | Node.js ≥ 22.5（内置 `node:sqlite`，无需 Docker / 外部数据库 / 原生编译） |

---

## 1. 拿到发行包

`release/` 中：
- `ERP-Agent-SaaS-v0.3.4-rc.tar.gz` —— 源码发行包（首次使用推荐）。
- `ERP-Agent-SaaS-v0.3.4-deploy.tar.gz` —— 可运行部署包（源码 + 预构建 `server/dist`、`ui/dist`，配合 `-NoBuild` 可更快启动）。
- `SHA256SUMS-v0.3.4.txt` —— 两个包的 SHA-256 校验。

```powershell
# 校验（Windows PowerShell）
Get-FileHash .\ERP-Agent-SaaS-v0.3.4-rc.tar.gz -Algorithm SHA256
# 与 SHA256SUMS-v0.3.4.txt 中的值比对
tar -xzf .\ERP-Agent-SaaS-v0.3.4-rc.tar.gz
cd .\ERP-Agent-SaaS-v0.3.4-rc
```

## 2. Windows 11 一键启动（推荐）

```powershell
.\scripts\start.ps1
```

脚本会：检查 Node ≥ 22.5 → 检查端口（**不**杀占用端口的其他进程）→ 必要时 `npm install` → 构建 server/ui → `migrate` + `seed`（幂等）→ 启动 API(127.0.0.1:8787) + UI(127.0.0.1:5180) → 等待 `/api/health` 正常 → 打印地址与演示登录。

```powershell
.\scripts\status.ps1        # 查看运行状态 + health + version
.\scripts\stop.ps1          # 只停止本脚本启动的进程（按 .runtime/ PID + 命令行校验）
```

端口被别的程序占用时，`start.ps1` 会报错并给出占用 PID；请换端口：

```powershell
.\scripts\start.ps1 -ApiPort 8888 -UiPort 5280
```

**试运行不要动项目数据库**：用 `-DbPath` 指定隔离数据库：

```powershell
.\scripts\start.ps1 -DbPath C:\temp\trial.db
```

## 3. 手动安装（macOS / Linux 或想逐步执行）

```bash
cd apps/erp_agent_saas/server
npm install
npm run build
node dist/index.js migrate     # 应用 001–007（全新安装 43 表；幂等）
node dist/index.js seed        # 初始化演示数据（幂等）
node dist/index.js             # API 127.0.0.1:8787

# 另一个终端
cd apps/erp_agent_saas/ui
npm install
npm run build
npx vite preview --host 127.0.0.1 --port 5180 --strictPort
```

打开 **http://127.0.0.1:5180/**。

## 4. 环境变量（可选）

复制 `.env.example` 为 `.env` 后按需修改（或通过系统环境变量）。要点：
- `API_PORT`（默认 8787）、`DB_PATH`（默认 `server/data/erp-agent-saas.db`）、`AUTH_REQUIRED`。
- `ADMIN_PASSWORD` / `DEMO_PASSWORD`：覆盖演示口令；`DEPLOYMENT_MODE=production` 时**必须**设置且不能是公开演示值。
- `DEEPSEEK_API_KEY`：**唯一** LLM 密钥来源；不设置则 LLM 相关功能诚实降级，不影响其余功能。

## 5. 验证安装

```powershell
# 健康检查（公开）
Invoke-RestMethod http://127.0.0.1:8787/api/health      # ok=true, version=0.3.4
```

页面登录页会显示当前 API 版本（v0.3.4）。

## 6. 停止

```powershell
.\scripts\stop.ps1
```

手动启动的进程请自行结束；`stop.ps1` 不会按端口杀进程。

## 7. 常见问题

见 `TROUBLESHOOTING.md`。安全与部署边界见 `DEPLOYMENT_SECURITY.md`。
