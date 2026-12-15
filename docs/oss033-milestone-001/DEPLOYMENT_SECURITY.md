# OSS 0.3.3 — 部署安全说明 / DEPLOYMENT_SECURITY

| 字段 | 值 |
|---|---|
| 版本 | 0.3.3 |
| 日期 | 2026-12-15 |
| 性质 | 本机 HTTP 服务；**非生产级 HTTPS**；**未完成生产安全能力与部署验证** |

---

## 1. 网络边界（必须如实理解）

- 当前版本是**本机 HTTP 服务**：API 默认 `127.0.0.1:8787`，UI 预览 `127.0.0.1:5180`。
- **不等于生产级 HTTPS**：无 TLS、无 MFA、无 SSO、无企业级网关限流。
- **不应直接暴露公网**；如暴露将面临明文传输、凭据暴力尝试、无 WAF/限流等问题。
- 单机 SQLite（`node:sqlite`）**并发与扩展受限**：单写入者、无复制/高可用、WAL 单机；不适合多实例水平扩展。
- 若需对外提供服务，必须前置 HTTPS 反向代理、强认证、限流、备份与监控——这些**不在本 RC 内**。

## 2. 认证与默认凭据

- 普通账号密码登录；密码以 **scrypt 哈希**存储，不存明文。
- 登录限流（失败次数达到阈值返回 429）；token 会话可撤销（logout / logout-all）。
- **默认演示凭据（仅本地）**：`admin@northwind.local / admin12345`、`demo12345` 等；README 已披露。
- **生产守卫**：`DEPLOYMENT_MODE=production` 时，若未设置 `ADMIN_PASSWORD` / `DEMO_PASSWORD`（或 `SEED_DEMO_USERS=0`），服务**拒绝启动**。
- 本版本保留开源测试版**简单登录策略**（不强制首次改密、无随机 bootstrap 流程）——不要用于公开环境。

## 3. 部署分类与前置条件

| 分类 | 状态 | 前置条件 | 限制 |
|---|---|---|---|
| **1. 本机运行** | ✅ 可用 | Node ≥ 22.5、`npm install`、`npm run build`、`migrate`、`seed`；访问 127.0.0.1 | 仅单机；演示口令；无 TLS |
| **2. 可信测试环境** | ✅ 可用（有保留） | 设置强 `ADMIN_PASSWORD`/`DEMO_PASSWORD` 或 `SEED_DEMO_USERS=0`；使用**隔离/测试 DB**；`DEPLOYMENT_MODE=development`；不要用真实业务数据 | 仍需边界保护；无高可用 |
| **3. 内部部署** | ⚠️ 有条件 | 前置 HTTPS 反向代理、强凭据、关闭演示种子、独立备份策略、网络隔离、日志/监控、`DEPLOYMENT_MODE=production` | 需自行补齐 TLS/网关/备份；仍单机 SQLite |
| **4. 生产部署** | ❌ **NOT_READY** | 需完成：TLS、MFA/SSO、网关限流、审计与备份/恢复演练、并发与容量验证、正式安全评审 | 当前**不具备**生产部署资格；不得据 RC 构建成功宣称可生产部署 |

## 4. Agent 与审计边界（与本版本相关）

- Agent 工具白名单 + 参数 Schema 校验；R2 工具（创建采购草稿）**不由模型执行**，需人工审批。
- 永久禁止：付款、转账、银行账户修改、权限提升、系统管理员修改、任意 SQL/Shell/Python、删除/篡改审计记录。
- 审计链 `audit_events` 为每租户哈希链；恢复/维护事件在**独立** `system_events` 账本中，不进入业务审计链、不改锚点。
- 审计完整性以 5 个独立状态呈现；**当前链有效 ≠ 历史完整**。v0.3.2 事故后的正确状态为 `CHAIN_VALID + HISTORY_UNKNOWN`。
- API Key 唯一来源 `DEEPSEEK_API_KEY`（服务端读取，不进浏览器/日志/RC）；未配置时诚实降级。

## 5. 危险开发脚本（不随 RC 发布）

- `dev-tools/` 下的 `screenshots.mjs`、`close-check.mjs`、`console-check.mjs`、`deepseek-online-check.mjs`、`agent-llm-e2e-check.mjs`、`start-dev.ps1`、`stop-dev.ps1` 会连接真实服务 / 产生真实 API 费用 / 修改真实数据。
- 默认执行被拒绝（exit 3）；必须显式 `--allow-real-api` / `--allow-real-service` / `-AllowRealStack`。
- 正式 RC 不包含 `dev-tools/`。

## 6. 数据与备份

- 真实业务数据库位于 `apps/erp_agent_saas/server/data/`；测试必须使用临时隔离 DB（集中守卫 fail-closed）。
- 生产/内部部署应配置独立备份与恢复演练；本 RC 未提供自动备份调度。

## 7. 明确未验证 / NOT_READY

- 生产部署能力：**NOT_READY**。
- TLS / MFA / SSO / 网关限流 / 多实例高可用 / 备份调度：**未实现**。
- Firefox / WebKit：NOT_TESTED（未安装；不安装系统软件）。
- 真实 DeepSeek API 在线调用：本次 **0 次**（未授权）；多轮真实在线为 NOT_TESTED。
