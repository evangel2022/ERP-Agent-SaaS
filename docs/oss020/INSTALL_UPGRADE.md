# OSS 0.2.0 — 安装与升级指南

| Document ID | `ERP-AGENT-SAAS-001 / OSS020 / INSTALL_UPGRADE` |
|---|---|

---

## 1. 全新安装（Windows / macOS / Linux）

前置：**Node.js ≥ 22.5**（内置 `node:sqlite`）。不需要 Docker/PostgreSQL/Redis/Python。

```bash
cd E:\AI-SAAS\ERP-Agent-SaaS
cp .env.example .env                 # 可选

cd apps/erp_agent_saas/server
npm install
npm run build                        # esbuild -> dist/index.js
node dist/index.js migrate           # 001_init → 002_security → 003_modules
node dist/index.js seed              # 生成初始密码到 data/bootstrap-credentials.txt
node dist/index.js                   # API 127.0.0.1:8787

# 另开终端
cd ../ui
npm install
npm run build
npx vite preview --host 127.0.0.1 --port 5180 --strictPort
```

Windows 一键：`.\scripts\start-dev.ps1`（会 build/migrate/seed/启动）。

打开 `http://127.0.0.1:5180/`；本地演示默认账号 `admin@northwind.local` / `admin12345`（其他角色 `demo12345`）。
可用 `ADMIN_PASSWORD` / `DEMO_PASSWORD` 覆盖；默认不强制首次改密（设 `FORCE_PASSWORD_CHANGE=1` 可启用可选改密提示）。

---

## 2. 从 OSS 0.1.0 升级到 0.2.0

### 2.1 步骤

```bash
# 1. 备份数据库（重要）
copy apps\erp_agent_saas\server\data\erp-agent-saas.db  backup.db

# 2. 拉取/覆盖新代码后重建
cd apps\erp_agent_saas\server && npm install && npm run build
cd ..\ui && npm install && npm run build

# 3. 运行迁移（新增 002_security、003_modules；已有数据保留）
cd ..\server
node dist/index.js migrate

# 4. 0.1.0 账号保留原账号/原密码，升级不强制改密（see below）
node dist/index.js
```

### 2.2 行为变化（升级注意）

| 变化 | 影响 | 处理 |
|---|---|---|
| 0.1.0 原账号与密码保留 | 升级后继续用原密码登录；不强制改密；不撤销既有会话 | 无需处理；如需提高安全性请自行改密或启用 `FORCE_PASSWORD_CHANGE=1` |
| 新增 `must_change_password` 列 | 迁移 002 自动加 | 运行 migrate |
| `/api/reports` 保留；新报表在 `/api/reports/financials*` | 无破坏 | — |
| 新增权限 `write:production/read:hr/write:hr/write:automation/write:notifications` | 只有 admin/hr/agent_operator 等角色有 | 按需在 `PERMISSIONS` 调整 |
| 生产/HR 不再是待接入 | 页面变化 | 无 |
| 通知中心从审计派生改为持久化 | 旧派生逻辑移除 | 无 |

> 说明：0.1.0 账号的密码哈希不变，所以升级后**旧密码直到首次改密前仍可用**（随后被强制修改）。
> 若希望立即作废旧默认密码，可执行：停止服务 → 删除 `data/erp-agent-saas.db` 重新 `migrate`+`seed`（会重置数据）。

### 2.3 回滚

用 `backup.db` 覆盖 `data/erp-agent-saas.db*` 并回退代码到 0.1.0。迁移仅向前（不提供 down）。

---

## 3. 环境变量

见 `.env.example`。安全相关：`LOGIN_MAX_ATTEMPTS`、`LOGIN_WINDOW_MINUTES`、`LOGIN_LOCK_MINUTES`、`SESSION_DAYS`、`AUDIT_SECRET`、`ADMIN_PASSWORD`、`DEMO_PASSWORD`、`BOOTSTRAP_FILE`。
DeepSeek：`LLM_PROVIDER`、`LLM_API_KEY`、`LLM_BASE_URL`、`LLM_MODEL`、`LLM_TIMEOUT_MS`、`LLM_MAX_RETRIES`、`LLM_MAX_OUTPUT_TOKENS`、`LLM_MAX_CONTEXT_CHARS`。

---

## 4. 验证安装

```bash
curl http://127.0.0.1:8787/api/health
# {"ok":true,"service":"erp-agent-saas-api","version":"0.2.1",...}

cd apps/erp_agent_saas/server && npx vitest run     # 91 tests (OSS 0.2.1)
cd apps/erp_agent_saas/ui && npx vitest run         # 111 tests
node apps/erp_agent_saas/ui/scripts/e2e-check.mjs   # 41 checks — ISOLATED (temp DB/ports, never touches server/data)
```

---

## 5. 重置数据

```bash
# 停止 API
rm apps/erp_agent_saas/server/data/erp-agent-saas.db*
rm apps/erp_agent_saas/server/data/bootstrap-credentials.txt
cd apps/erp_agent_saas/server
node dist/index.js migrate && node dist/index.js seed
```

---

## 6. 全新环境验收清单

- [ ] `migrate` 输出 001/002/003/004 且重复执行无新增
- [ ] `seed` 初始化 8 个演示账号（默认 admin12345 / demo12345，不强制改密）
- [ ] 用演示默认密码 `admin12345` 可登录（默认不强制改密；`DEPLOYMENT_MODE=production` 时拒绝默认口令）
- [ ] 默认无强制改密；0.1.0 升级用户仍可用原密码登录
- [ ] 改密后旧 token 失效、新 token 可用
- [ ] `GET /api/meta` version=0.2.1

---

## 7. 生产/共享部署要求（OSS 0.2.1）

本项目是**开源自部署**版本。本地/演示默认使用公开演示口令；生产或共享部署必须：

```bash
# 方式 A：提供自己的管理员与演示口令（必须与公开演示值不同）
set DEPLOYMENT_MODE=production
set ADMIN_PASSWORD=<你的管理员口令>
set DEMO_PASSWORD=<你的其他演示账号口令>
# 方式 B：不创建演示账号
set DEPLOYMENT_MODE=production
set SEED_DEMO_USERS=0
```

- `DEPLOYMENT_MODE=production` 时，服务在检测到公开演示凭据（`admin12345`/`demo12345`）时会**拒绝启动**（除非显式 `ALLOW_DEMO_CREDENTIALS_IN_PRODUCTION=1`，仅限受控环境）。
- 判定依据是**显式配置项** `DEPLOYMENT_MODE`（或 `APP_ENV=production`），不单凭 `NODE_ENV`。
- 还需设置 `AUDIT_SECRET`（长随机串）用于审计链 HMAC；详见 `SECURITY_GUIDE.md`。
- 当前仍**未实现** TLS、MFA、SSO、网关限流、DB 行级安全；不要直接公网暴露。

## 8. 备份与恢复

```bash
# 备份（API 停止后）
copy apps\erp_agent_saas\server\data\erp-agent-saas.db*  backup\
# 恢复：停止 API → 用备份覆盖 data\erp-agent-saas.db* → 重启 API
```

- 迁移 001→004 均为**向前兼容、原子**（事务内执行，失败回滚）；不提供 down 迁移。
- 0.1.0 升级用户保留原账号/原密码/角色，不强制改密；升级前请先备份。
