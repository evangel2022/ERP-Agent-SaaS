# ERP Agent SaaS

[English](README.md) | **简体中文**

![ERP Agent SaaS — Your ERP. Smarter with AI.](assets/images/hero-banner.svg)

> ### Your ERP. Smarter with AI.
> 连接业务运营，简化工作流程，把 AI 助手带入日常 ERP 管理。

**面向中小企业的 AI 驱动开源 ERP。**

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22.5-brightgreen.svg)](https://nodejs.org/)
[![Version](https://img.shields.io/badge/version-v0.3.4-informational.svg)](CHANGELOG.md)
![Status](https://img.shields.io/badge/status-open--source%20beta-orange.svg)

**作者：** Lei Meng · **邮箱：** [evangel2022@163.com](mailto:evangel2022@163.com)

---

## 为什么选择 ERP Agent SaaS

中小企业的业务往往分散在表格、聊天工具与各种不连通的系统里。ERP Agent SaaS 把核心业务收拢到一个**本机可运行的开源 ERP** 中，并加入一个**带人工审批与审计的 AI 助手与 Agent 运行时**——让 AI 参与日常工作，但不失控地执行操作。

| 痛点 | ERP Agent SaaS 的解决方式 |
|---|---|
| **1. 分散的业务数据和管理流程** | 一个 ERP 数据库 + 一套界面，覆盖客户/供应商、产品、销售、采购、库存、财务、HR、生产、审批与审计——每个页面都读取后端真实数据。 |
| **2. 库存分析、补货和采购效率低** | **库存智能分析（Inventory Intelligence）**：真实库存风险分析 → 可解释的补货建议（含公式、数据来源与假设）→ 采购草稿 → 人工审批 → 执行为**本地采购单草稿**。 |
| **3. 重复性业务查询与操作** | **Global Copilot** 用自然语言回答当前租户实时数据的经营问题，并展示数据来源、统计范围、计算方法与置信度（默认规则型；LLM 可选）。 |
| **4. AI 自动化缺乏审批与审计控制** | **Agent 运行时**：工具白名单、策略引擎（R0/R1/R2 + 永久禁止能力）、绑定精确参数的人工审批门、幂等执行、**哈希链审计追踪**。 |
| **5. 传统 ERP 的使用和部署门槛** | 单文件 SQLite（Node 内置 `node:sqlite`），**无需 Docker、无需外部数据库、无需原生编译**；Windows 11 一条命令启动（`scripts/start.ps1`），macOS/Linux 有清晰的手动步骤。 |

---

## 界面截图

以下为 **v0.3.4** 真实运行环境截图（隔离演示数据库与演示数据）。

### 主工作台
![主界面](assets/images/01-main-ui.png)

### Global Copilot
![Global Copilot](assets/images/02-global-copilot.png)

### 库存与采购工作流
![库存智能分析](assets/images/03-inventory-procurement.png)

### Agent — 审批门与审计
![Agent 工作空间](assets/images/07-agent-workspace.png)

### 审批中心
![审批中心](assets/images/06-approvals.png)

### 审计日志与完整性
![审计日志](assets/images/04-audit-integrity.png)

---

## 功能

### ERP 业务管理
- **主数据**：客户、供应商、产品（SKU）、仓库。
- **销售**：销售订单 → 确认（库存分配）→ 发货（库存扣减）；重复发货被拒绝（409）。
- **采购**：供应商、采购单、收货。
- **库存**：库存余额、库存流水、库存调整（拒绝负库存）。
- **财务**：发票、费用、财务报表。
- **HR**：员工、部门、岗位、变动记录。
- **生产**：工单、工序、BOM、领料。
- **治理**：审批、报表、审计日志、通知、用户与角色、企业设置。
- **23 个页面**、4 个导航组；macOS 风格界面，支持浅色/深色主题。

### 库存智能分析
- **真实库存风险分析**：缺货 / 低库存 / 积压 / 正常，逐项给出依据。
- **可解释补货计算**：`可用库存 = 现有库存 - 已分配 + 在途`，`净需求 = 预测需求 + 安全库存 - 可用库存`；建议数量按包装倍数向上取整且不低于最小起订量；数据标注 `verified / missing / assumption / configured`。
- **采购草稿**：多物料明细、供应商/仓库校验、缺价检查。
- **审批绑定精确参数**（供应商、数量、单价、币种、总金额）——任一参数变更即审批失效。
- **执行幂等**，只创建**本地采购单草稿**（`status = draft`）；**不向供应商发送**、**不改变库存**。
- **供应商报价**（手动数据）：单价、币种、有效期、来源；缺失或过期即"待询价"（`missing_price`）——绝不虚构、不自动询价。

### Global Copilot
- 基于当前租户真实数据回答经营问题（营收、毛利、应收、低库存、待审批、费用等）。
- 展示**数据来源、统计范围、计算方法与置信度**；默认规则型引擎。
- 可选启用 DeepSeek LLM（配置 `DEEPSEEK_API_KEY`）；未配置时**诚实降级**（明确说明，不虚构数据）。

### Agent 运行时
- 基于场景的状态机（如 `inventory-intelligence`），状态持久化在数据库。
- **工具白名单**——如 `inventory.analyze_risk`、`inventory.compute_replenishment`、`inventory.query_low_stock`、`purchasing.create_purchase_draft`。
- **策略引擎**：R0 只读工具由服务端执行；**R2 动作（创建采购草稿）绝不由模型直接执行**——必须人工审批；已批准动作绑定参数摘要。
- **有界多轮工具调用**（最多 3 轮），显式失败状态（超时、Provider 错误、工具失败、轮数上限）。
- **永久禁止**（在允许列表之前拦截，审批也不能绕过）：付款/转账、银行账户修改、权限提升、管理员修改、任意 SQL/Shell/Python、删除或篡改审计记录。

### 审计与完整性
- 每租户**哈希链审计账本**（仅追加；`audit_events` + `audit_state` 锚点）。
- **审计完整性以 5 个独立标志呈现**（非单一布尔）：`CHAIN_VALID`、`HISTORY_COMPLETE`、`HISTORY_UNKNOWN`、`INTEGRITY_BROKEN`、`RECOVERY_RECORDED` —— 接口 `GET /api/audit/integrity`。
- 独立的**系统事件账本**（`system_events`）记录维护/恢复事件——不进入业务审计链、不覆盖锚点；仅管理员可写（`write:audit-system`），普通用户与 Agent 无法调用。

### 安全
- 登录使用 scrypt 哈希口令、登录限流、可撤销会话（`logout` / `logout-all`）、7 种角色的 RBAC 与**多租户隔离**（服务端强制）。
- 生产守卫：`DEPLOYMENT_MODE=production` 时若仍使用公开演示口令则拒绝启动。
- API Key 仅从环境变量读取（`DEEPSEEK_API_KEY`）；不写入仓库、日志、浏览器或发布包。

---

## 快速开始（Windows 11）

前置：**Node.js ≥ 22.5**（使用内置 `node:sqlite`；无需 Docker、无需外部数据库）。

```powershell
# 1. 校验并解压源码包（或克隆仓库）
#    先用 SHA256SUMS-v0.3.4.txt 校验 SHA-256
tar -xzf .\ERP-Agent-SaaS-v0.3.4-rc.tar.gz
cd .\ERP-Agent-SaaS-v0.3.4-rc

# 2. 一键启动：按需安装依赖、构建、迁移、初始化、启动 API + UI
.\scripts\start.ps1

# 查看状态 / 停止（只停止本脚本启动的进程）
.\scripts\status.ps1
.\scripts\stop.ps1
```

打开 **http://127.0.0.1:5180/**，使用下面的**本地演示账号**登录。

端口被占用时，`start.ps1` **不会**杀掉占用进程——它会报出 PID 并提示你换端口：

```powershell
.\scripts\start.ps1 -ApiPort 8888 -UiPort 5280
```

不想动项目数据库时，用隔离数据库试运行：

```powershell
.\scripts\start.ps1 -DbPath C:\temp\trial.db
```

## 快速开始（macOS / Linux / 手动）

```bash
# 1. 安装依赖
cd apps/erp_agent_saas/server && npm install
cd ../ui && npm install && cd ../../..

# 2. 构建并初始化后端
cd apps/erp_agent_saas/server
npm run build
node dist/index.js migrate     # 应用迁移 001–007（幂等；全新安装 43 张表）
node dist/index.js seed        # 初始化演示数据（幂等）
node dist/index.js             # API 监听 http://127.0.0.1:8787

# 3. 另开终端：构建并预览前端
cd apps/erp_agent_saas/ui
npm run build
npx vite preview --host 127.0.0.1 --port 5180 --strictPort
```

健康检查：`GET http://127.0.0.1:8787/api/health` → `{"ok":true,"service":"erp-agent-saas-api","version":"0.3.4"}`。

---

## 首次登录

登录页会列出本地演示账号（并显示当前运行 API 的版本）。

| 角色 | 邮箱 | 密码 |
|---|---|---|
| 管理员（全部权限） | `admin@northwind.local` | `admin12345` |
| 销售 | `sales@northwind.local` | `demo12345` |
| 财务 | `finance@northwind.local` | `demo12345` |
| 采购 | `buyer@northwind.local` | `demo12345` |
| 仓储 | `warehouse@northwind.local` | `demo12345` |
| 运营（Agent） | `agent@northwind.local` | `demo12345` |
| 另一租户管理员（Contoso） | `admin@contoso.local` | `admin12345` |

> 这些是**本地演示**默认口令（以 scrypt 哈希存储），仅供本机开发与测试——**切勿用于公网或真实客户数据**。
> 开源测试版采用简单登录策略，默认**不强制首次改密**。可用 `ADMIN_PASSWORD` / `DEMO_PASSWORD` 覆盖；`DEPLOYMENT_MODE=production` 时若仍使用公开演示口令，服务会拒绝启动。

---

## 配置

复制 `.env.example` 为 `.env`（或直接设置环境变量）。常用变量：

| 变量 | 默认值 | 用途 |
|---|---|---|
| `API_PORT` | `8787` | API 监听端口（绑定 `127.0.0.1`） |
| `DB_PATH` | `apps/erp_agent_saas/server/data/erp-agent-saas.db` | SQLite 数据库文件 |
| `AUTH_REQUIRED` | `1` | 是否要求登录 |
| `DEPLOYMENT_MODE` | `development` | `production` 启用演示口令守卫 |
| `ADMIN_PASSWORD` / `DEMO_PASSWORD` | 演示默认值 | 覆盖演示口令 |
| `AUDIT_SECRET` | 空 | 可选的审计链 HMAC 密钥 |
| `LLM_PROVIDER` | `none` | 设为 `deepseek` 启用可选 LLM Provider |
| `DEEPSEEK_API_KEY` | — | **唯一**支持的 LLM API Key 来源（服务端环境变量） |
| `LLM_BASE_URL` / `LLM_MODEL` | `https://api.deepseek.com` / `deepseek-chat` | DeepSeek Provider 设置 |
| `LLM_MAX_OUTPUT_TOKENS` | `512` | LLM 输出上限 |
| `LOGIN_MAX_ATTEMPTS` / `LOGIN_WINDOW_MINUTES` / `LOGIN_LOCK_MINUTES` | `8` / `15` / `15` | 登录限流 |
| `SESSION_DAYS` | `7` | 会话有效期 |

**不要把真实密钥写入 `.env` 或任何仓库文件。** `DEEPSEEK_API_KEY` 只从服务端进程环境读取。

---

## 发布包与 SHA-256 校验

v0.3.4 官方发布附件（随 GitHub Release 提供）：

| 附件 | 说明 |
|---|---|
| `ERP-Agent-SaaS-v0.3.4-rc.tar.gz` | **源码发行包** —— 源码、迁移、文档、产品脚本 |
| `ERP-Agent-SaaS-v0.3.4-deploy.tar.gz` | **可运行部署包** —— 源码发行包 + 预构建 `server/dist` 与 `ui/dist`（可用 `start.ps1 -NoBuild` 更快启动） |
| `SHA256SUMS-v0.3.4.txt` | 两个包的 SHA-256 校验值 |

> v0.3.4 正式发布时，包文件名沿用构建时的 `-rc.tar.gz`，但按 **v0.3.4** 正式版本引用（不再以候选版名义）。部署包提供更快的启动路径；源码包包含完整源码。

Windows 校验：

```powershell
Get-FileHash .\ERP-Agent-SaaS-v0.3.4-rc.tar.gz -Algorithm SHA256
Get-FileHash .\ERP-Agent-SaaS-v0.3.4-deploy.tar.gz -Algorithm SHA256
# 与 SHA256SUMS-v0.3.4.txt 中的值比对
```

macOS/Linux 校验：

```bash
sha256sum -c SHA256SUMS-v0.3.4.txt
```

---

## 离线部署

| 场景 | 状态 |
|---|---|
| **安装后运行期** | ✅ 完全离线——本机服务 + SQLite；无遥测、无自动更新；默认 `LLM_PROVIDER=none` |
| **局域网部署** | ✅ 有前提——默认绑定 `127.0.0.1`；需自行加 HTTPS 反向代理与访问控制 |
| **安装期离线** | ⚠️ 可行——`npm install` 需要网络，除非预置 `node_modules` 或 npm cache；部署包含预构建 `dist`（`-NoBuild`） |
| **需要外网的功能** | 仅配置 `DEEPSEEK_API_KEY` 后的可选 LLM（DeepSeek）功能 |

详见 [`docs/oss034-milestone-001/OFFLINE_DEPLOYMENT.md`](docs/oss034-milestone-001/OFFLINE_DEPLOYMENT.md)。

---

## 部署安全

本产品是 **127.0.0.1 本机 HTTP 服务**，不是生产级 HTTPS：
- 没有 TLS、MFA、SSO 或企业级网关限流。
- 单机 SQLite —— 并发与扩展受限，无水平扩展能力。
- **不要直接暴露到公网。**

| 部署分类 | 状态 |
|---|---|
| 1. 本机运行 | ✅ 支持 |
| 2. 可信测试环境 | ✅ 支持（设置强 `ADMIN_PASSWORD`/`DEMO_PASSWORD`、使用隔离数据库） |
| 3. 内部部署 | ⚠️ 有条件——需前置 HTTPS 反向代理、强凭据、备份与网络隔离 |
| 4. 生产部署 | ❌ **NOT_READY** —— 未实现 TLS、MFA/SSO、网关限流、高可用与备份恢复演练 |

生产部署需自行配置 HTTPS、访问控制和备份。完整说明见 [`docs/oss033-milestone-001/DEPLOYMENT_SECURITY.md`](docs/oss033-milestone-001/DEPLOYMENT_SECURITY.md)。

---

## 已知限制与 NOT_TESTED 项

- **本版本是开源测试版，不是生产级 SaaS。**
- **DeepSeek 真实在线多轮：NOT_TESTED** —— 多轮/工具调用均在本地 mock HTTP server 上验证；截至 v0.3.4 尚未重新做真实在线多轮验证。
- **Firefox / WebKit：NOT_TESTED** —— 已用 Chromium（Chrome）与 Edge（Chromium 内核）验证；Firefox 与 WebKit 未测试。
- **供应商外部订单发送、自动询价、付款、ML 预测、多币种、后台调度：未实现。**
- **生产就绪度：NOT_READY**（见上）。
- **离线安装器：未内建**（未实测无网络 `npm ci --offline`）。
- **未实现**：TLS/MFA/SSO/网关限流/多实例高可用/备份调度。
- **v0.3.2 数据事故**：曾发生测试误写本机真实数据库的事故，并在审计程序下恢复；恢复无法证明字节级一致与历史审计完整——详见 [`docs/oss032-post-audit-001/`](docs/oss032-post-audit-001/POST_AUDIT_REPORT.md)。审计语义返回 `CHAIN_VALID + HISTORY_UNKNOWN`，从不宣称"历史完整"。

---

## 文档

- [快速安装指南](docs/oss034-milestone-001/QUICKSTART.md)
- [首次登录指南](docs/oss034-milestone-001/FIRST_LOGIN.md)
- [功能说明与 Agent / 审批](docs/oss034-milestone-001/FEATURES_AND_AGENT.md)
- [数据备份与恢复](docs/oss034-milestone-001/BACKUP_RESTORE.md)
- [故障排查指南](docs/oss034-milestone-001/TROUBLESHOOTING.md)
- [开发者指南](docs/oss034-milestone-001/DEVELOPER_GUIDE.md)
- [离线部署评估](docs/oss034-milestone-001/OFFLINE_DEPLOYMENT.md)
- [部署安全说明](docs/oss033-milestone-001/DEPLOYMENT_SECURITY.md)
- [v0.3.4 里程碑验收报告](docs/oss034-milestone-001/MILESTONE_SUMMARY.md)
- [审计完整性与恢复事件机制](docs/oss033-milestone-001/AUDIT_INTEGRITY.md)
- [测试隔离](docs/oss033-milestone-001/TEST_ISOLATION.md)
- [开发脚本治理](docs/oss033-milestone-001/DEV_SCRIPTS.md)
- [变更日志](CHANGELOG.md) · [安全说明](SECURITY.md) · [第三方声明](THIRD_PARTY_NOTICES.md)

---

## 测试

```bash
# 后端（隔离临时 DB；测试模式下 fail-closed 守卫拒绝真实 DB）
cd apps/erp_agent_saas/server && npx vitest run

# 前端
cd apps/erp_agent_saas/ui && npx vitest run

# 隔离 E2E（临时 DB + 随机端口 + 独立目录；不触碰真实服务/真实 DB）
cd apps/erp_agent_saas/ui && node scripts/e2e-check.mjs
```

v0.3.4 最新验证结果：后端 **235 项测试**、UI **121 项测试**、隔离 E2E **59 项检查**（Chromium 与 Edge）。

---

## 仓库结构

```
apps/erp_agent_saas/
  server/           Node API + Agent 运行时（Node 22+，内置 SQLite）
    src/            路由、Agent 运行时、认证、审计、库存智能、数据库
    migrations/     编号 SQL 迁移 001–007
    scripts/        构建脚本、性能基准、共享测试隔离守卫
    src/test/       vitest 测试（隔离临时 DB）
  ui/               React 19 + TypeScript + Vite 单页应用（23 页）
    scripts/        隔离 E2E 与性能脚本
scripts/            start.ps1 / stop.ps1 / status.ps1 / package-rc.mjs
assets/images/      Hero 横幅与真实产品截图
docs/               里程碑报告、审计与设计文档
dev-tools/          仅开发用脚本（不随发布包；默认拒绝执行）
release/            本地发行候选与校验文件
```

---

## 许可证

Apache License 2.0 —— 见 [LICENSE](LICENSE)。第三方依赖声明：[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

---

**作者：** Lei Meng · **邮箱：** [evangel2022@163.com](mailto:evangel2022@163.com)

[English](README.md)
