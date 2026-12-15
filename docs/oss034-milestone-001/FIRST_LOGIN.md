# OSS 0.3.4 — 首次登录指南 / FIRST_LOGIN

| 字段 | 值 |
|---|---|
| 版本 | 0.3.4 |
| 认证策略 | 简单登录（开源测试版）：邮箱 + 密码；默认**不强制**首次改密 |

---

## 1. 访问

- UI：`http://127.0.0.1:5180/`
- API：`http://127.0.0.1:8787/`（健康检查 `GET /api/health` 公开）
- 登录页底部显示当前 API 版本（如 `v0.3.4`）。

## 2. 本地演示默认账号（仅本机/可信测试）

| 角色 | 邮箱 | 密码 |
|---|---|---|
| 管理员（全部权限） | `admin@northwind.local` | `admin12345` |
| 销售 | `sales@northwind.local` | `demo12345` |
| 财务 | `finance@northwind.local` | `demo12345` |
| 采购 | `buyer@northwind.local` | `demo12345` |
| 仓储 | `warehouse@northwind.local` | `demo12345` |
| 运营（Agent） | `agent@northwind.local` | `demo12345` |
| 另一租户管理员（Contoso） | `admin@contoso.local` | `admin12345` |

> 口令以 scrypt 哈希存储（不存明文）。这些是**本地演示**默认值，**切勿用于公网或真实客户数据**。

## 3. 覆盖默认口令

- 环境变量 `ADMIN_PASSWORD` / `DEMO_PASSWORD`（启动/seed 前设置）。
- `DEPLOYMENT_MODE=production` 时，若仍用公开默认值或未设置，**服务拒绝启动**（生产守卫）。
- 也可在 UI 内修改密码（`/api/auth/change-password`）；`logout` 撤销当前会话，`logout-all` 撤销该用户全部会话。

## 4. 登录后能做什么

- 侧边栏 4 组导航（23 个页面）：工作台/销售/采购/库存/财务/HR/生产/审批/审计/Agent 等。
- 审批中心：查看/批准/拒绝绑定参数的审批单。
- 审计日志：查看业务审计链与 **审计完整性 5 状态**（CHAIN_VALID / HISTORY_COMPLETE / HISTORY_UNKNOWN / INTEGRITY_BROKEN / RECOVERY_RECORDED）。
- 若配置 `DEEPSEEK_API_KEY`，库存智能页可触发 DeepSeek 分析（否则诚实降级）。

## 5. 首次登录注意

- 无强制首次改密（开源测试版简单登录策略）。
- 登录限流：连续失败达到阈值返回 429，稍后再试。
- 如需重置，见 `BACKUP_RESTORE.md`（备份/恢复数据库）。
- 不要修改正在运行的旧实例（例如端口 8787 上已有的服务）；用 `start.ps1` 的 `-ApiPort/-UiPort/-DbPath` 做独立实例。
