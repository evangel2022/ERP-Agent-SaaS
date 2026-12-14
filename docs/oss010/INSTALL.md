# 安装与本地运行指南 / Install & Run Guide

| Document ID | `ERP-AGENT-SAAS-001 / OSS010 / INSTALL` |
|---|---|
| Version | 0.1.0 |

---

## 1. 前置条件

| 工具 | 版本 | 说明 |
|---|---|---|
| Node.js | **≥ 22.5** | 使用内置 `node:sqlite`；已在 Node 26.13 验证 |
| npm | 随 Node | 安装依赖 |
| 浏览器 | 现代 Chromium/Firefox/Safari | 访问 UI |

不需要：Docker、PostgreSQL、Redis、Python、原生编译器。

---

## 2. 一键安装（Windows）

```powershell
cd E:\AI-SAAS\ERP-Agent-SaaS

# 1) 配置（可选）
Copy-Item .env.example .env

# 2) 安装依赖
cd apps\erp_agent_saas\server
npm install
npm run build
node dist\index.js migrate
node dist\index.js seed

cd ..\ui
npm install
npm run build

# 3) 启动（根目录）
cd ..\..\..
.\scripts\start-dev.ps1
```

打开 **http://127.0.0.1:5180/**。

停止：`.\scripts\stop-dev.ps1`

---

## 3. 手动启动（任意平台）

终端 A — API：

```bash
cd apps/erp_agent_saas/server
node dist/index.js migrate    # 应用迁移（幂等）
node dist/index.js seed       # 初始化演示数据（幂等）
node dist/index.js            # 监听 127.0.0.1:8787
```

终端 B — UI：

```bash
cd apps/erp_agent_saas/ui
npx vite preview --host 127.0.0.1 --port 5180 --strictPort
```

> 开发模式（热更新）：`npm run dev`（Vite 监听 5180）。

---

## 4. 登录账号

首次启动后 `seed` 会创建：

| 角色 | 邮箱 | 密码 |
|---|---|---|
| 管理员（全部权限） | `admin@northwind.local` | `admin12345` |
| 销售 | `sales@northwind.local` | `demo12345` |
| 财务 | `finance@northwind.local` | `demo12345` |
| 采购 | `buyer@northwind.local` | `demo12345` |
| 仓储 | `warehouse@northwind.local` | `demo12345` |
| Agent 运维 | `agent@northwind.local` | `demo12345` |
| Contoso 管理员（另一租户） | `admin@contoso.local` | `admin12345` |
| Contoso 销售 | `sales@contoso.local` | `demo12345` |

可通过 `ADMIN_PASSWORD` / `DEMO_PASSWORD` 环境变量覆盖。

---

## 5. 验证安装

```bash
# 后端健康
curl http://127.0.0.1:8787/api/health
# -> {"ok":true,"service":"erp-agent-saas-api","version":"0.1.0",...}

# 登录拿 token
curl -X POST http://127.0.0.1:8787/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@northwind.local","password":"admin12345"}'

# 用 token 查询
curl http://127.0.0.1:8787/api/overview -H "Authorization: Bearer <token>"
```

---

## 6. 运行测试

```bash
# 后端集成测试（临时数据库，进程内起服务）
cd apps/erp_agent_saas/server && npx vitest run      # 22 tests

# UI 测试（mock fetch 的确定性 harness）
cd apps/erp_agent_saas/ui && npx vitest run          # 104 tests

# 真实后端 E2E（需 API + UI 已启动）
cd apps/erp_agent_saas/ui && node scripts/e2e-check.mjs

# 类型检查
cd apps/erp_agent_saas/server && npx tsc --noEmit -p tsconfig.json
cd apps/erp_agent_saas/ui && npx tsc --noEmit -p tsconfig.json
```

---

## 7. 环境变量

见 `.env.example`。常用：

| 变量 | 默认 | 说明 |
|---|---|---|
| `API_PORT` | 8787 | API 端口 |
| `DB_PATH` | `apps/erp_agent_saas/server/data/erp-agent-saas.db` | SQLite 文件；`:memory:` 为内存库 |
| `AUTH_REQUIRED` | 1 | 是否强制鉴权 |
| `AGENT_TICK_MS` | 400 | Agent 状态推进间隔 |
| `LLM_PROVIDER` | none | `none` = 纯规则型；`openai` 预留 |
| `LOG_LEVEL` | info | 日志级别 |

---

## 8. 重置数据

```bash
# 停止 API 后，删除数据库文件（含 WAL）
rm apps/erp_agent_saas/server/data/erp-agent-saas.db*
cd apps/erp_agent_saas/server
node dist/index.js migrate
node dist/index.js seed
```

---

## 9. 常见问题

| 症状 | 原因 | 处理 |
|---|---|---|
| 登录提示 401 | 账号密码错误，或未执行 seed | 执行 `node dist/index.js seed` |
| 页面空白、控制台提示无法连接 API | API 未启动 | `node dist/index.js`，确认 8787 监听 |
| 端口 8787/5180 被占用 | 已有实例 | 停止旧进程，或改 `API_PORT` |
| SQLite 报 `database is locked` | 并发写 | 单进程使用；busy_timeout 已设置 5s |
| `node:sqlite` 找不到 | Node 版本 < 22.5 | 升级 Node |
| 演示密码提示太显眼 | 本地演示设计 | 生产前修改 `LoginPage.tsx` 与密码 |
