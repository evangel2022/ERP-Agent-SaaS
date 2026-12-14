# OSS 0.1.0 — 安全审计报告

| 字段 | 值 |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / OSS010 / SECURITY_AUDIT` |
| Date | 2026-12-14 |
| Scope | 本地 API 服务 + Agent Runtime + 前端 |

---

## 1. 认证 (Authentication)

| 项目 | 实现 | 证据 |
|---|---|---|
| 登录 | 邮箱 + 密码，`scrypt` 加盐哈希，`timingSafeEqual` 比对 | `server/src/lib/util.ts` |
| 令牌 | 32 字节随机、opaque token，仅存 `sha256` 哈希 | `server/src/lib/auth.ts` |
| 会话 | `sessions` 表，7 天过期，登出删除 | `auth.ts` |
| 前端 | 登录门禁；401 自动清 token 回登录页 | `ui/src/App.tsx`、`lib/http.ts` |
| 公开路径 | 仅 `/api/health`、`/api/meta`、`/api/auth/login`、`/api/auth/logout` | `http.ts` |

**已验证**：无 token / 坏 token → 401（后端测试 + E2E）。

---

## 2. 授权 (RBAC)

角色与权限（`server/src/lib/auth.ts` `PERMISSIONS`）：

| 角色 | 权限 |
|---|---|
| admin | read:all · write:parties · write:products · write:orders · write:stock · write:invoices · write:approvals · write:users · run:agent · read:audit |
| sales | read:all · write:parties · write:orders · write:approvals · run:agent · read:audit |
| finance | read:all · write:invoices · write:approvals · write:orders · run:agent · read:audit |
| procurement | read:all · write:parties · write:products · write:orders · write:approvals · run:agent · read:audit |
| warehouse | read:all · write:stock · write:orders · read:audit |
| agent_operator | read:all · run:agent · read:audit |

**每次请求**在路由处理前检查 `requirePermission(ctx, perm)`。
**已验证**：warehouse 角色创建客户 → 403 FORBIDDEN（后端测试）。

---

## 3. 租户边界 (Tenant isolation)

| 项目 | 实现 |
|---|---|
| 会话绑定租户 | token → `sessions.tenant_id` |
| 所有查询 | 每个 SQL 都带 `tenant_id = ?` 条件 |
| 跨租户直接 ID 访问 | 返回 404（不泄露存在性） |
| 跨租户切换 | 不支持同一会话切换；需独立账号（如实提示） |

**已验证**：contoso 管理员只见 contoso 数据；contoso 读 northwind 客户 id → 404（后端测试）。

> 说明：MVP 为单进程 SQLite，未启用数据库行级安全；隔离由应用层 `tenant_id` 过滤实现。已记录为局限。

---

## 4. 输入校验

| 项目 | 实现 |
|---|---|
| 请求体 | JSON 解析失败 → 400 |
| 字段 | 类型/范围/枚举校验（`lib/validate.ts`） |
| ID | 正则白名单 `requireId` |
| 体积 | 请求体上限 2 MB |
| SQL | 全部参数化查询（无字符串拼接） |

**已验证**：缺字段 400；重复编号 409；非法 ID 400。

---

## 5. Agent 安全

| 要求 | 实现 |
|---|---|
| 工具白名单 | 固定 `TOOLS` 注册表；未知工具 → `DENY:unknown` |
| 每次执行策略检查 | `evaluatePolicy()` → `ALLOW:R0` / `REQUIRE_APPROVAL:R2` / `DENY:R3` |
| 审批绑定 | `args_digest = sha256(canonicalJson(args))`；`consumeApproval` 校验工具 + 参数摘要 + 状态 |
| 幂等 | `idempotency_key`；重复键返回同一任务 |
| 审计 | 每次任务/工具/审批写入哈希链 |
| 任务状态机 | queued → running → waiting_approval/input → completed/failed/cancelled（服务端 tick） |

**永久禁止 Agent 自主执行**（`FORBIDDEN_CAPABILITIES`，先于白名单检查）：
`payment`、`transfer`、`bank`、`privilege`、`escalate`、`admin`、`sql`、`shell`、`python`、`exec`、`delete_audit`、`tamper`。

**已验证**：`/api/agent/tools` 返回 `forbidden` 列表包含 `payment`、`sql`、`shell`、`python`。

---

## 6. 审计日志

| 项目 | 实现 |
|---|---|
| 存储 | `audit_events`，append-only（无 UPDATE/DELETE 语句） |
| 哈希链 | `hash = sha256(canonical(row) with prev_hash)`，`prev_hash` 链接 |
| 完整性校验 | `GET /api/audit` 返回 `chain.ok`（`verifyAuditChain`） |
| 覆盖 | 登录、CRUD、订单确认/出库、库存调整、审批决策、Agent 任务、工具调用、策略拒绝 |

**已验证**：审计链 `ok=true`；E2E 与后端测试均校验。

---

## 7. 敏感配置

| 项目 | 处理 |
|---|---|
| 数据库路径 | 环境变量 `DB_PATH`，默认项目内 `data/` |
| 管理员/演示密码 | `ADMIN_PASSWORD`、`DEMO_PASSWORD`（默认值仅本地演示） |
| LLM 密钥 | `LLM_API_KEY`（默认空，`LLM_PROVIDER=none`） |
| `.env` | `.gitignore` 忽略；仅提供 `.env.example` |
| 日志 | 不打印 token/密码/密钥 |

---

## 8. 数据完整性

| 约束 | 实现 |
|---|---|
| 金额精度 | 整数分（cents），无浮点漂移 |
| 时间 | ISO-8601 UTC |
| 库存非负 | `CHECK (on_hand >= 0)` + 应用层 409 |
| 重复出库 | 状态机 + 409 |
| 引用完整性 | `PRAGMA foreign_keys = ON` |
| 事务 | `withTransaction`（`BEGIN IMMEDIATE`） |

---

## 9. 已知风险与局限（如实）

| # | 风险 | 影响 | 缓解/说明 |
|---|---|---|---|
| S1 | 无 HTTPS，token 明文传输 | 仅本地 127.0.0.1 | 本地演示范围内；生产需 TLS |
| S2 | 演示密码明文写在登录页提示 | 任何人可见 | 仅种子演示账号；生产需移除并改强口令 |
| S3 | 应用层租户隔离，无 DB 行级安全 | 若查询漏加 tenant 条件会越权 | 所有查询已带 tenant_id；有隔离测试覆盖 |
| S4 | CORS 允许 `*` | 本地开发便利 | 生产应收窄到具体来源 |
| S5 | 无速率限制 | 本地单机 | 生产需加限流 |
| S6 | LLM 未配置，无模型侧提示注入面 | 当前仅规则引擎 | 接入 LLM 时需重新评估 |
| S7 | 无多因素认证 | MVP 范围 | 已记录 |
| S8 | 密码强度未校验 | MVP 范围 | 已记录 |
| S9 | 审计表无数据库层防篡改（仅哈希链） | 直接改库可绕过 | 哈希链可检测；生产需外部存储 |
| S10 | 无 CSRF token（使用 Bearer，非 cookie） | 不适用 | Bearer token 不随请求自动发送，CSRF 风险低 |

---

## 10. 结论

**后端强制鉴权、RBAC、租户隔离与参数校验均已实现并被测试覆盖**；Agent 危险能力在策略层硬阻断；审计为哈希链只读账本。

**明确未做**：TLS、限流、MFA、密码策略、生产级秘密管理、数据库行级安全、外部 WORM 审计存储 —— 均为生产化阶段事项，不阻塞 OSS 0.1.0 本地 MVP。
