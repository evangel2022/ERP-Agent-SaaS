# OSS 0.2.0 — 安全审计报告（Stage B 加固）

| 字段 | 值 |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / OSS020 / SECURITY_AUDIT` |
| Date | 2026-12-14 |
| Scope | 本地 API + Agent Runtime + 认证/授权/审计 + 六新模块 |

> 工程性安全审计，**不构成法律意见**。生产化项（TLS/MFA/SSO）尚未实现，如实列出。

---

## 1. 本轮加固概要（↔ OSS 0.1.0）

| 项 | 0.1.0 | 0.2.0 |
|---|---|---|
| 默认管理员密码 | `admin12345` 硬编码 | **本地演示默认** `admin12345` / `demo12345` 保留（scrypt 哈希存储），便于本地测试；可用 `ADMIN_PASSWORD` / `DEMO_PASSWORD` 覆盖；未提供时首启生成写入 `data/bootstrap-credentials.txt`（gitignored、不打印日志） |
| 首次登录 | 直接进入 | 直接进入；**默认不强制改密**（简化登录策略）；`FORCE_PASSWORD_CHANGE=1` 仅作为可选的 `mustChangePassword` 提示字段，不再阻止业务路由 |
| 密码策略 | 无 | ≥12 位、≥3 类字符、禁弱口令、不能与旧相同（`checkPasswordPolicy`） |
| 登录限流 | 无 | 按邮箱失败计数窗口内核定（429 + `retryAfterSeconds`） |
| 登录错误 | 统一 401 | 统一 401（不暴露账号是否存在）；限流用 429 |
| Token 生命周期 | 7 天、logout 删除 | + `logout-all`（按用户 cut-off 撤销全部）、refresh、变更密码后撤销其他会话 |
| 审计链 | sha256 链 | + **锚点**（`audit_state` 头/计数）+ 截断/重排/篡改检测 + 可选 `AUDIT_SECRET` HMAC |
| 安全响应头 | 无 | `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`、`Cache-Control: no-store` |
| 登录凭据来源 | 源码/README | 环境变量或生成文件；README/UI 不展示密码 |

---

## 2. 认证 (Authentication)

| 项目 | 实现 |
|---|---|
| 密码哈希 | `scrypt`（salt 16B，keylen 64），`timingSafeEqual` 比对 |
| 令牌 | 32B 随机 opaque，仅存 `sha256`；`sessions` 表 |
| 过期 | `SESSION_DAYS`（默认 7） |
| 注销 | `POST /api/auth/logout`（当前）· `/api/auth/logout-all`（全部） |
| 改密（可选） | `POST /api/auth/change-password` 轮换密码、撤销其他会话；默认不强制改密 |
| 改密 | 需当前密码；轮换后旧 token 失效、其余会话撤销 |
| 管理员重置 | `POST /api/users/:id/force-password-reset`（write:users）设置 `must_change_password=1` 提示；不阻止业务路由 |

**已验证**（security.test.ts）：演示默认口令本地可登录（生产模式守卫拒绝）、错误密码 401、scrypt 哈希、改密后旧 token 失效、弱密码 400、限流 429、错误不暴露账号、logout-all、安全头。

---

## 3. 授权 (RBAC)

角色与权限（`lib/auth.ts`）：admin / sales / finance / procurement / warehouse / hr / agent_operator。
新增权限：`write:production`、`read:hr`、`write:hr`、`write:automation`、`write:notifications`。

| 权限 | admin | hr | warehouse | sales | finance | procurement | agent_operator |
|---|---|---|---|---|---|---|---|
| write:production | ✓ | | ✓ | | | | ✓ |
| read:hr | ✓ | ✓ | | | | | ✓ |
| write:hr | ✓ | ✓ | | | | | |
| write:automation | ✓ | | | | | | ✓ |
| write:notifications | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | |

**HR 数据双重门**：`requireHrAccess` 之外，搜索接口也按 `hasPermission(role,'read:hr')` 过滤员工；测试验证无权限角色在列表与搜索中都拿不到员工。

**已验证**：warehouse 建客户 403、warehouse 建自动化规则 403、warehouse 读 HR 403、sales/warehouse 搜索无 employee、admin 可见。

---

## 4. 租户边界

- 每个业务表 `tenant_id`，查询强制过滤；跨租户 id → 404。
- 搜索按租户过滤（测试：contoso 搜不到 northwind 客户）。
- 通知按 `tenant_id` + 用户范围。
- 自动化 `userId` 必须属同租户。
- 生产/HR 全部按 `tenant_id`。

---

## 5. 输入校验与注入

| 项目 | 实现 |
|---|---|
| 字段校验 | `lib/validate.ts`（类型/范围/枚举/数组/ID） |
| 请求体 | JSON 解析失败 400；上限 2MB |
| SQL | 全部参数化；搜索 LIKE 使用 `ESCAPE '\'` 转义 `% _ \` |
| 路径穿越 | 服务无文件路由，无用户可控路径（文档记录） |
| 工具参数 | `validateToolArgs` 对每个工具做 schema 校验（类型/枚举/required/additionalProperties:false） |
| 客户/供应商/订单 | 金额整数分、数量正整数、状态枚举 |

---

## 6. Agent 与自动化安全

| 要求 | 实现 |
|---|---|
| 工具白名单 | 固定 `TOOLS`；未知 `DENY:unknown` |
| 每次执行策略检查 | `evaluatePolicy` → ALLOW / REQUIRE_APPROVAL / DENY |
| 审批绑定完整参数摘要 | `args_digest = sha256(canonical(args))`；`consumeApproval` 校验 tool+digest+status（一次性） |
| 幂等 | `idempotency_key`；工具执行前检查步骤已执行记录 |
| 崩溃恢复 | `recoverInterruptedRuns`：running 且步骤已有成功工具调用→标记完成，避免重复副作用 |
| 自动化受限动作 | 仅 `create_agent_run`/`create_notification`/`create_approval_request`；未知 scenario 400；禁止工具 400；**无任意代码/SQL/Shell/Python** |
| 幂等去重 | `automation_runs(tenant_id, idempotency_key)` 唯一 |
| 永久禁止（先于白名单） | payment/transfer/bank/privilege/escalate/admin/sql/shell/python/exec/delete_audit/tamper |
| 模型不直接拥有 DB 权限 | LLM 仅经 `/api/ai/analyze` 提供文本建议；数据由服务端查询；操作走策略/审批 |

---

## 7. 审计链完整性

| 能力 | 实现 |
|---|---|
| 哈希链 | `hash = H(prev_hash || canonical(row))`；H=sha256 或 HMAC-SHA256（`AUDIT_SECRET`） |
| 锚点 | `audit_state(tenant_id, head_hash, event_count)` |
| 篡改检测 | 行内容改 → `hash_mismatch`；prev 不一致 → `prev_hash_mismatch`；seq 断号 → `sequence_gap` |
| 截断检测 | 计数/头不一致 → `truncated` / `anchor_mismatch` |
| 重排检测 | seq 顺序校验 |
| 无删除/更新语句 | 代码中无 `UPDATE/DELETE audit_events`（测试里才临时删改以验证检测） |

**已验证**：改行后 `ok=false,reason=hash_mismatch`；删最后一行 → `truncated`/`anchor_mismatch`；恢复后 ok=true。

**局限**：无 HMAC 密钥时，能同时改库并重算整条链的攻击者可生成"自洽"链；锚点能发现忘记同步改锚点的情况。生产建议启用 `AUDIT_SECRET` 并外部存锚点。

---

## 8. 敏感配置与凭据

| 项目 | 处理 |
|---|---|
| 默认密码 | 本地演示默认 `admin12345`/`demo12345`（scrypt 哈希）；bootstrap 文件在 `server/data/`（.gitignore）；生产须覆盖并启用 `FORCE_PASSWORD_CHANGE=1` |
| 日志 | 不打印 token/密码/密钥/Authorization |
| `/api/ai/status` | 不含 apiKey |
| `.env` | gitignore；仅 `.env.example` |
| 测试 | 用 `ADMIN_PASSWORD=Test-...` 环境变量，不在源码存真实凭据 |

---

## 9. DeepSeek Provider 安全

- API Key 仅服务端读取（`config.llmApiKey`），不入前端、不入日志、不入错误消息。
- 超时（AbortController）、有限重试（仅可重试错误）、速率限制处理（429 + Retry-After）、上下文/输出长度上限。
- 错误分类（TIMEOUT/RATE_LIMITED/AUTH/BAD_REQUEST/SERVER/NETWORK/CANCELLED/CONFIG/BAD_RESPONSE）。
- 未配置 Key 时降级为规则型并如实标注；不伪造模型输出。
- 用量日志（token 数）在接口提供时记录；不记录 prompt 原文中的敏感信息（仅长度）。

---

## 10. 已知风险与限制（如实）

| # | 风险/限制 | 说明 |
|---|---|---|
| S1 | 无 TLS | 仅 `127.0.0.1` 本地；生产需 TLS |
| S2 | 无 MFA/SSO | 未实现，已列 notImplemented |
| S3 | 应用层租户隔离（无 DB 行级安全） | 所有查询带 tenant_id + 隔离测试 |
| S4 | CORS `*` | 本地便利；生产应收窄 |
| S5 | 限流为内存/DB 近似（按邮箱） | 非分布式；生产需网关限流 |
| S6 | 无密码历史/过期策略 | 首版范围 |
| S7 | 无 HMAC 锚点时全链重写不可检测 | 建议启用 AUDIT_SECRET |
| S8 | 无 CSRF token（Bearer，非 cookie） | CSRF 风险低 |
| S9 | 无速率限制于搜索/自动化 run | 生产需加 |
| S10 | 无 API Key 时 LLM 未验证 | 已标 NOT_TESTED |

---

## 11. 结论

OSS 0.2.0/0.2.1 在认证（简单登录 + 生产凭据守卫 + 限流 + 撤销）、RBAC（路由级 perm + handler 校验 + HR 门）、租户隔离、输入校验、审计链（锚点+篡改检测）上完成加固；Agent 与自动化策略门已覆盖新工具与规则。

**生产级安全（TLS/MFA/SSO/网关限流/外部审计存储）尚未实现，不得宣称达到生产级安全。**



