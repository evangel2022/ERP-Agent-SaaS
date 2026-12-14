# ERP Agent SaaS — 开源 MVP (OSS 0.2.1)

> AI 增强型企业资源管理，不是传统 ERP 加聊天框。  
> An AI-augmented SME ERP — not a traditional ERP with a chat box bolted on.

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22.5-brightgreen.svg)](https://nodejs.org/)

---

## 中文

### 这是什么

ERP Agent SaaS 是一个**可本地运行**的中小企业 ERP + AI 助手 MVP：

- **真实后端**：Node.js + 内置 SQLite，无 Docker、无外部数据库、无原生编译依赖
- **真实数据**：所有页面读取数据库；不再有静态演示数据
- **真实业务闭环**：客户 → 销售订单 → 确认（库存分配）→ 出库（库存扣减）→ 概览更新 → 审计可查
- **真实 Agent Runtime**：持久化任务状态机、工具白名单、策略引擎、人工审批、幂等、哈希链审计
- **真实权限**：登录认证、RBAC、租户隔离、后端逐请求校验
- **22 个页面**（导航另含 4 个分组）：保留 UI 2.2 的成熟视觉与交互（含可拖动 Copilot 机器人入口）

### 快速开始（Windows / macOS / Linux）

前置：Node.js ≥ 22.5（使用内置 `node:sqlite`）。

```bash
# 1. 配置（可选，默认已可用）
cp .env.example .env

# 2. 安装依赖
cd apps/erp_agent_saas/server && npm install
cd ../ui && npm install && cd ../../..

# 3. 构建后端
cd apps/erp_agent_saas/server && npm run build

# 4. 迁移 + 初始化演示数据（可重复执行）
node dist/index.js migrate
node dist/index.js seed

# 5. 启动后端 API（另开一个终端）
node dist/index.js          # http://127.0.0.1:8787

# 6. 构建并预览前端（再开一个终端）
cd ../ui
npm run build
npx vite preview --host 127.0.0.1 --port 5180 --strictPort
```

Windows 一键启动：

```powershell
.\scripts\start-dev.ps1     # 启动 API + UI
.\scripts\stop-dev.ps1      # 停止
```

打开 **http://127.0.0.1:5180/**，使用**本地演示默认账号**登录：

| 角色 | 邮箱 | 密码 |
|---|---|---|
| 管理员（全部权限） | `admin@northwind.local` | `admin12345` |
| 销售 | `sales@northwind.local` | `demo12345` |
| 财务 | `finance@northwind.local` | `demo12345` |
| 采购 | `buyer@northwind.local` | `demo12345` |
| 仓储 | `warehouse@northwind.local` | `demo12345` |
| 另一租户管理员 | `admin@contoso.local` | `admin12345` |

> 这些是**本地演示**默认口令（以 scrypt 哈希存储），方便测试；不要用于公开环境。
> 以上为**本地演示**默认口令，方便开发/测试；默认**不强制首次改密**。可用 `ADMIN_PASSWORD` / `DEMO_PASSWORD` 覆盖。\n> **生产部署**请设置 `DEPLOYMENT_MODE=production` 并提供自己的管理员口令（守卫会拒绝默认口令启动）；切勿在公网使用演示口令。

### 我们能做什么（已验证）

- **销售闭环**：新建订单 → 确认（库存分配，不足则 409）→ 出库（扣减库存，重复出库 409）→ 概览营收/库存同步更新 → 审计可查
- **采购收货**：提交后的采购单可收货入库
- **库存调整**：事务保护，负库存被拒绝
- **审批中心**：审批绑定工具 + 参数摘要（args digest），批准/驳回持久化并写入审计
- **Agent 工作空间**：创建场景任务 → 服务端状态机推进 → 低风险工具自动执行 → R2 工具转人工审批 → 批准后继续
- **Enterprise Copilot**：基于当前租户真实数据的规则型分析，带数据来源/统计范围/计算方法/置信度

### 我们明确没做什么

以下功能**未实现**，界面明确标注且不会返回伪造数据：

- 多币种折算、增值税申报表
- 生产高级排产优化（基础工单/工序/BOM 已实现）
- 工资/社保/银行账户等敏感人事信息（不在首版范围）
- 生产级安全：TLS、MFA、SSO、网关限流（当前仅本地 127.0.0.1）
- **大语言模型推理**（默认 `LLM_PROVIDER=none`；DeepSeek Provider 已实现并可用 Mock 验证，未配置 Key 时降级为规则型并如实标注）

### OSS 0.2.0 / 0.2.1 新增

- **简单登录策略**（0.2.1）：本地演示默认口令、不强制首次改密；生产模式 `DEPLOYMENT_MODE=production` 守卫拒绝默认口令；0.1.0 升级用户保留原账号原密码
- **路由器级权限校验**（0.2.1）：`route.perm` 真实执行（修复 `/api/agent/scenarios` 越权读取）
- **工单取消冲回领料**（0.2.1）：已领料库存恢复并留下关联冲回流水；并发/重复取消安全
- **E2E 隔离**（0.2.1）：临时数据库、随机端口、独立目录，不触碰真实数据
- **安全加固**（0.2.0）：密码策略 + 登录限流 + token 撤销 + 审计链锚点/篡改检测
- **生产管理**：BOM、工单、工序、领料、完工入库（缺料/重复 409、事务保护）
- **人力资源**：员工/部门/职位/变更记录（按角色门控，无权限返回 403 并诚实提示）
- **财务报表**：利润表/资产负债表/现金流量表（真实计算、口径说明、收入≠订单金额≠应收≠现金）
- **自动化工作流**：真实规则编辑器（受限触发/动作、启用停用、幂等运行历史）
- **通知中心**：持久化通知、未读/已读、分类、删除
- **全文搜索**：跨模块搜索（租户与权限过滤），接入命令面板
- **DeepSeek Provider**：真实 HTTP 客户端（超时/重试/限流/错误分类/用量日志/降级）
- **Agent Runtime**：12 个工具（含 schema 校验）、9 个场景、步骤幂等、崩溃恢复

### Agent 永久禁止的能力

付款/转账、银行账户修改、权限提升、系统管理员修改、任意 SQL/Shell/Python、删除或篡改审计记录。
这些在策略层**先于白名单**硬阻断，任何审批都无法放行。

### 文档

**OSS 0.2.1（当前）**
- [基线审计](docs/oss020/BASELINE_AUDIT.md)
- [页面功能矩阵（22 页）](docs/oss020/UI_FUNCTION_MATRIX.md)
- [修复与验收报告（0.2.1）](docs/oss020-remediation-001/REMEDIATION_SUMMARY.md)
- [测试报告](docs/oss020/TEST_REPORT.md)
- [安全审计](docs/oss020/SECURITY_AUDIT.md)
- [DeepSeek Provider 指南](docs/oss020/DEEPSEEK_PROVIDER.md)
- [Agent Runtime 架构与安全](docs/oss020/AGENT_RUNTIME.md)
- [安装与升级指南](docs/oss020/INSTALL_UPGRADE.md)
- [安全配置指南](docs/oss020/SECURITY_GUIDE.md)
- [发布候选清单](docs/oss020/RELEASE_CANDIDATE_CHECKLIST.md)
- [里程碑总结](docs/oss020/MILESTONE_SUMMARY.md)

**OSS 0.1.0（历史）**
- [安装与运行](docs/oss010/INSTALL.md) · [架构](docs/oss010/ARCHITECTURE.md) · [API](docs/oss010/API.md) · [迁移](docs/oss010/MIGRATIONS.md) · [Agent 安全](docs/oss010/AGENT_SECURITY.md) · [测试](docs/oss010/TEST_REPORT.md) · [安全](docs/oss010/SECURITY_AUDIT.md) · [许可证](docs/oss010/LICENSE_AUDIT.md)

---

## English

### What this is

ERP Agent SaaS is a **locally runnable** SME ERP + AI assistant MVP:

- **Real backend**: Node.js + built-in SQLite. No Docker, no external DB, no native build step.
- **Real data**: every page reads the database. No static demo data remains.
- **Real business loop**: customer → sales order → confirm (stock allocation) → ship (stock deduction) → dashboard update → auditable trail.
- **Real Agent Runtime**: persisted state machine, tool allow-list, policy engine, human approval, idempotency, hash-chained audit.
- **Real permissions**: login, RBAC, tenant isolation, per-request server checks.
- **22 pages** (plus 4 nav groups) preserving the mature UI 2.2 look (including a draggable Copilot robot entry).

### Quick start

Requires Node.js ≥ 22.5 (uses built-in `node:sqlite`).

```bash
cp .env.example .env                      # optional
cd apps/erp_agent_saas/server && npm install && npm run build
node dist/index.js migrate && node dist/index.js seed
node dist/index.js                        # API on http://127.0.0.1:8787

# in another terminal
cd apps/erp_agent_saas/ui && npm install && npm run build
npx vite preview --host 127.0.0.1 --port 5180 --strictPort
```

Windows helper scripts: `.\scripts\start-dev.ps1` / `.\scripts\stop-dev.ps1`.

Open **http://127.0.0.1:5180/** and log in with the **local demo accounts**:
`admin@northwind.local` / `admin12345` (admin), `sales@northwind.local` / `demo12345`, etc.
These are **local-demo defaults** (stored as scrypt hashes); do not use them on a public network.
There is **no forced password change by default**. Override with `ADMIN_PASSWORD` / `DEMO_PASSWORD`;
set `DEPLOYMENT_MODE=production` to enable the production guard, which refuses to start with the
published demo credentials; 0.1.0 users keep their existing accounts and passwords after upgrade.

### What works (verified)

- Sales order → confirm (allocation) → ship (deduction) → dashboard + audit, with double-ship rejected (409)
- Purchase receiving, stock adjustment (negative stock rejected)
- Approval centre bound to tool + args digest, persisted, audited
- Agent workspace: create scenario → server-driven state machine → auto R0 tools → R2 approval gate → resume
- Copilot: rule-based analysis over live tenant data with source/scope/method/confidence evidence

### What is explicitly NOT implemented

Production, HR, financial statements, automation rule builder, notification centre, full-text entity search, and **LLM inference** (`LLM_PROVIDER=none`; pluggable provider interface only). All are labelled `待接入` in the UI and never return fabricated data.

### Permanently forbidden for autonomous agents

Payments/transfers, bank account edits, privilege escalation, admin changes, arbitrary SQL/shell/Python, audit deletion/tampering — hard-blocked in the policy layer before the allow-list, regardless of approval.

---

## Repository layout

```
apps/erp_agent_saas/
  server/           local API + Agent Runtime (Node 22+, built-in SQLite)
    src/            routes, agent runtime, auth, audit, db
    migrations/     numbered SQL migrations
    scripts/        build script
  ui/               React 19 + TS + Vite SPA (22 pages)
    src/            pages, components, lib/api.ts, test harness
    scripts/        console / e2e / close / screenshot checks
scripts/            start-dev.ps1 / stop-dev.ps1
docs/oss010/        OSS 0.1.0 reports and guides
docs/ui2/           UI 2.0/2.1/2.2 history (retained)
```

## License

Apache License 2.0 — see [LICENSE](LICENSE). Third-party dependency audit: [docs/oss010/LICENSE_AUDIT.md](docs/oss010/LICENSE_AUDIT.md).








