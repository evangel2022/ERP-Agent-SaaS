# OSS 0.1.0 — 发布候选清单 / Release Candidate Checklist

| Document ID | `ERP-AGENT-SAAS-001 / OSS010 / RELEASE_CANDIDATE_CHECKLIST` |
|---|---|
| Version | **0.1.0-rc** |
| Date | 2026-12-14 |
| Verdict | **PASS_WITH_RESERVATIONS**（可本地运行的 OSS Release Candidate） |

---

## 1. 交付物核对（任务书 §7）

| # | 交付物 | 状态 | 位置 |
|---|---|---|---|
| 1 | 可运行源代码 | ✅ | `apps/erp_agent_saas/{server,ui}` |
| 2 | 数据库迁移和初始化 | ✅ | `server/migrations/001_init.sql`、`node dist/index.js migrate\|seed` |
| 3 | 本地启动脚本 | ✅ | `scripts/start-dev.ps1`、`scripts/stop-dev.ps1` |
| 4 | 26 页面功能真实性矩阵 | ✅ | `docs/oss010/UI_FUNCTION_MATRIX.md` |
| 5 | 完整测试报告 | ✅ | `docs/oss010/TEST_REPORT.md` |
| 6 | 安全审计报告 | ✅ | `docs/oss010/SECURITY_AUDIT.md` |
| 7 | 许可证审计报告 | ✅ | `docs/oss010/LICENSE_AUDIT.md` |
| 8 | 中英文 README | ✅ | `README.md` |
| 9 | 安装和运行文档 | ✅ | `docs/oss010/INSTALL.md`、`ARCHITECTURE.md`、`API.md`、`MIGRATIONS.md`、`AGENT_SECURITY.md` |
| 10 | 开源发布候选清单 | ✅ | 本文件 |
| 11 | 最终里程碑总结 | ✅ | `docs/oss010/MILESTONE_SUMMARY.md` |
| — | 审计报告 | ✅ | `docs/oss010/AUDIT_REPORT.md` |
| — | LICENSE | ✅ MIT | `LICENSE` |
| — | CONTRIBUTING / SECURITY / CHANGELOG / .env.example | ✅ | 根目录 |

---

## 2. 质量门槛

| 检查 | 要求 | 实际 | 结果 |
|---|---|---|---|
| 后端类型检查 | 0 错误 | 0 | ✅ |
| UI 类型检查 | 0 错误 | 0 | ✅ |
| 后端测试 | 全通过 | **22/22** | ✅ |
| UI 测试 | 全通过 | **102/102** | ✅ |
| 真实后端 E2E | 全通过 + 0 控制台错误 | **32/32，0 错误** | ✅ |
| UI 构建 | 成功 | JS 479 KB / CSS 51 KB | ✅ |
| 后端构建 | 成功 | 142 KB | ✅ |
| 迁移幂等 | 重复执行无变化 | ✅ | ✅ |
| 种子幂等 | 重复执行 0 新增 | ✅ | ✅ |
| 重启持久化 | 数据保留 | ✅ | ✅ |
| 本地预览 | HTTP 200 | ✅ | ✅ |

---

## 3. 核心产品原则核对

| # | 原则 | 达成情况 |
|---|---|---|
| 1 | AI 增强型 ERP，不是传统 ERP 加聊天框 | ✅ Copilot 基于真实数据做分析并给出可确认的建议操作；AI 与业务闭环打通 |
| 2 | 保留 UI 2.2 的成熟视觉和交互 | ✅ 组件/样式基本保留，26 页路由不变，可拖动机器人入口保留 |
| 3 | 所有 UI 页面真正连接业务服务 | ✅ 21 条已实现路由全部走真实 API；5 个未实现页面诚实标注 |
| 4 | 不遗留冒充真实数据的静态演示内容 | ✅ `mock.ts` 已删除；无 `演示数据` 标签 |
| 5 | 业务操作通过 API + 业务逻辑 + 数据库持久化 | ✅ E2E 验证 UI 建客户落库 |
| 6 | Agent Runtime 有状态机、工具权限、审批、审计 | ✅ 全部实现并测试 |
| 7 | 区分真实模型输出、规则型结果、未实现能力 | ✅ 规则型明确标注；LLM 未配置；`notImplemented` 由 `/api/meta` 返回 |
| 8 | 不删除原有有效测试 | ✅ 102 项 UI 测试（含 UI 2.0 的 35 项、UI 2.1 的 38 项）全部保留并通过；仅改写依赖假数据的断言 |
| 9 | 优先快速交付可运行产品 | ✅ 无微服务/容器/复杂基础设施 |

---

## 4. 明确未实现（如实）

| 功能 | 状态 | 说明 |
|---|---|---|
| 生产管理 | 🚫 `待接入` | 无工单/排程后端 |
| 人力资源 | 🚫 `待接入` | 无组织/考勤后端 |
| 财务报表（利润表/资产负债表/现金流量表） | 🚫 `待接入` | 仅销售状态分布 + Top 客户 |
| 自动化规则编辑器 | 🚫 `待接入` | 仅有固定 Agent 场景 |
| 通知中心 | 🚫 `待接入` | 仅审计只读信息流 |
| 实体全文搜索 | ⚠️ 无 | 命令面板仅页面导航 |
| LLM 推理 | 🚫 未配置 | `LLM_PROVIDER=none`，规则型；Provider 接口预留 |
| 实时 websocket | ⚠️ 无 | 使用轮询（约 1.2s） |
| 数据库行级安全 / TLS / 限流 / MFA | ⚠️ 生产阶段 | 见安全审计 §9 |

---

## 5. 已知缺陷与限制

| 类别 | 项 |
|---|---|
| 演示凭据 | 登录页明文展示演示账号密码（本地演示设计，生产需移除） |
| 租户切换 | 不支持同会话切换租户，需独立账号（已如实提示） |
| 并发 | 单进程 SQLite，未做高并发压测 |
| 浏览器 | 仅 Chromium headless 验证 |
| 视觉回归 | 截图作为证据，非自动基线 |
| `.research/`、`.m1/` 等历史目录 | 不属于发布产物，建议发布时排除 |

---

## 6. 发布前必须完成（已在本轮完成）

- [x] LICENSE（MIT）
- [x] README（中英文）
- [x] CONTRIBUTING / SECURITY / CHANGELOG / .env.example
- [x] 安装指南 / 架构说明 / API 文档 / 迁移说明 / Agent 安全说明
- [x] 无秘密/Token/本地绝对路径泄露（检查 `.env` 未被跟踪，文档用占位路径）
- [x] 无 ERPNext/Frappe 品牌残留（测试验证）

## 7. 发布时建议（本轮未执行，需授权）

- [ ] 初始化 Git 仓库并提交（**禁止**在本轮执行）
- [ ] `.gitignore` 排除 `.research/`、`.m1/`、`.m1r/`、`deploy/`、`docs/wp*/`、`node_modules`、`data/`
- [ ] 创建 GitHub 仓库与 Release（**禁止**在本轮执行）
- [ ] 由法律顾问复核许可证审计（非强制）

---

## 8. 结论

**OSS 0.1.0 Release Candidate 已达成**：本地可安装、可启动、可操作、可持久化、可测试、可展示。

状态：**PASS_WITH_RESERVATIONS** — 核心范围全部通过并验证；保留项为"明确未实现并诚实标注的功能"与"生产化安全项"，均不阻塞本地 MVP 验收。
