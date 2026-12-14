# OSS 0.2.1 — 安全配置指南

| Document ID | `ERP-AGENT-SAAS-001 / OSS020 / SECURITY_GUIDE` |
|---|---|

---

## 1. 首次启动

1. 运行 `node dist/index.js migrate` 和 `node dist/index.js seed`。
2. 本地演示默认账号：`admin@northwind.local` / `admin12345`；其他角色 `demo12345`（均为 scrypt 哈希存储）。
3. 如需更安全的初始流程：设 `ADMIN_PASSWORD`（或让 seed 生成）→ 初始密码写入
   `apps\erp_agent_saas\server\data\bootstrap-credentials.txt`（已 gitignore，不要提交）；
   默认不强制改密（简单登录）；如确需强制，可设 `FORCE_PASSWORD_CHANGE=1`；生产部署请设 `DEPLOYMENT_MODE=production` 并提供自己的 `ADMIN_PASSWORD` / `DEMO_PASSWORD`。
4. 改密后其他会话自动失效；使用默认演示凭据时请勿公网暴露，生产环境请删除 `bootstrap-credentials.txt` 并覆盖默认口令。

> 这些默认口令仅用于本地演示；公开/生产环境请务必覆盖默认口令并设置 `DEPLOYMENT_MODE=production`（守卫会拒绝默认口令启动）。

---

## 2. 关键安全参数（`.env` / 环境变量）

| 变量 | 推荐 | 说明 |
|---|---|---|
| `AUTH_REQUIRED` | `1` | 必须为 1（仅隔离测试时设 0） |
| `LOGIN_MAX_ATTEMPTS` | 8 | 窗口内失败次数上限 |
| `LOGIN_WINDOW_MINUTES` | 15 | 计数窗口 |
| `LOGIN_LOCK_MINUTES` | 15 | 锁定时间 |
| `SESSION_DAYS` | 7 | 会话有效期 |
| `AUDIT_SECRET` | **强烈建议设置** | 非空时审计链用 HMAC-SHA256，可检测整链重写；请用长随机串并离线保存 |
| `DEPLOYMENT_MODE` | 本地 `development`；生产 `production` | `production` 时拒绝公开演示凭据启动（除非 `ALLOW_DEMO_CREDENTIALS_IN_PRODUCTION=1`）；已设 `ADMIN_PASSWORD`+`DEMO_PASSWORD` 或 `SEED_DEMO_USERS=0` |
| `ADMIN_PASSWORD` / `DEMO_PASSWORD` | 生产必设 | 覆盖内置演示口令（admin / 其他角色） |
| `SEED_DEMO_USERS` | 本地 `1`；生产可 `0` | 是否创建演示账号 |
| `BOOTSTRAP_FILE` | 默认 `data/bootstrap-credentials.txt` | 仅未提供 `ADMIN_PASSWORD` 时生成口令文件 |
| `LLM_API_KEY` | 仅服务端 | 不入前端/日志/仓库 |

---

## 3. 监听与网络

- 服务默认只监听 **`127.0.0.1`**（`API_PORT`，默认 8787）；前端预览只监听 `127.0.0.1:5180`。
- **不要把本地/演示模式暴露到公网**：无 TLS、无 MFA、无网关限流、CORS 为 `*`（本地便利）。生产部署用 `DEPLOYMENT_MODE=production` + 自有口令。
- 生产化需要：反向代理 TLS、收窄 CORS、网关限流、外部审计存储、密钥管理。

---

## 4. 角色与权限

在 `server/src/lib/auth.ts` 的 `PERMISSIONS` 中维护：

| 权限 | 说明 |
|---|---|
| `read:all` | 读业务数据 |
| `write:parties/products/orders/stock/invoices/approvals/users` | 各域写 |
| `write:production` | 生产工单/领料/完工 |
| `read:hr` / `write:hr` | 人事数据（敏感，默认仅 admin/hr/agent_operator） |
| `write:automation` | 自动化规则 |
| `write:notifications` | 创建/删除通知 |
| `run:agent` | 创建/取消/重试 Agent 任务 |
| `read:audit` | 审计日志 |

HR 数据在 API 与搜索中都按 `read:hr` 过滤；无权限返回 403，UI 显示「无权限查看人事数据」。

---

## 5. 审计链

- `GET /api/audit` 返回 `chain: { ok, checked, reason?, anchor:{...}, keyed }`。
- 若 `ok=false`：查看 `reason`（`hash_mismatch`/`prev_hash_mismatch`/`sequence_gap`/`truncated`/`anchor_mismatch`）。
- 设置 `AUDIT_SECRET` 后可发现整链重写（`keyed:true`）。
- 审计表无 UPDATE/DELETE 语句；仅追加。

---

## 6. Agent / 自动化安全

- 永久禁止能力（payment/transfer/bank/privilege/admin/sql/shell/python/exec/delete_audit/tamper）
  先于白名单硬阻断，审批也无法放行。
- R2 工具需人工审批，审批绑定 `args_digest`；参数变化即失效。
- 自动化规则只能使用枚举触发/动作；`create_approval_request` 的 tool 必须非禁止且通过策略。

---

## 7. 安全事件响应

1. `POST /api/auth/logout-all` 撤销某用户全部会话（或管理员 `force-password-reset`）。
2. 检查 `GET /api/audit` 链完整性。
3. 如怀疑 API Key 泄露：更换 `LLM_API_KEY` 并重启；Key 不在仓库/日志中。
4. 报告漏洞：见仓库根 `SECURITY.md`（不要公开 issue）。

---

## 8. 已知限制

见 [SECURITY_AUDIT.md](SECURITY_AUDIT.md) §10；摘要：无 TLS/MFA/SSO、应用层租户隔离、CORS `*`、无分布式限流、无 HMAC 时整链重写不可检测、LLM 在线调用未验证。



