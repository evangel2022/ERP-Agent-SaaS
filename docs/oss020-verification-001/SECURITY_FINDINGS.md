# OSS 0.2.0 — 安全发现 / SECURITY_FINDINGS

| 字段 | 值 |
|---|---|
| 审计编号 | `OSS020-VERIFICATION-001` |
| 审计日期 | 2026-12-14 21:48 – 22:05 CST |
| 方法 | 源码静态审查 + 独立临时数据库实测（不触碰真实 DB） |

---

## 1. 认证与密码安全（P0 矛盾结论）

### 1.1 最终结论：默认凭据与强制改密

**源码事实**（`apps/erp_agent_saas/server/src/config.ts`）：

```ts
adminPassword: process.env.ADMIN_PASSWORD ?? "admin12345",   // L56
demoPassword:  process.env.DEMO_PASSWORD  ?? "demo12345",    // L57
forcePasswordChange: (process.env.FORCE_PASSWORD_CHANGE ?? "0") === "1", // L61
```

`seed.ts` 使用 `config.adminPassword` / `config.demoPassword`（L150-151），并把
`must_change_password` 设为 `config.forcePasswordChange ? 1 : 0`（L80）。

**实测（全新隔离库、无任何 env 覆盖）**：

| 场景 | 预期（报告声称） | 实测 |
|---|---|---|
| 全新安装 `migrate`+`seed` | 无通用默认密码 | **`admin@northwind.local / admin12345` 登录 200，`mustChangePassword=false`** |
| 同上 | 首次登录强制改密 | **`must_change_password` 全为 0 → 无强制改密** |
| 同上 | demo 默认密码不可用 | **`sales@northwind.local / demo12345` 登录 200** |

**结论（CONFIRMED）**：
- MILESTONE_SUMMARY L15「**彻底移除默认密码、强制改密**」、L25「**无默认密码、强制改密**」**与源码矛盾**，不成立。
- SECURITY_AUDIT L17-18（"本地演示默认 `admin12345`/`demo12345` 保留；强制改密**可选**"）**与源码一致**。
- TEST_REPORT L34「旧默认密码拒绝」仅在 `security.test.ts` **自身注入 `ADMIN_PASSWORD`/`DEMO_PASSWORD` 为其它值** 时成立；它**没有验证默认安装行为**（`security.test.ts` L59-65 设 `ADMIN_PASSWORD="Test-Admin-Pass-0001"`、`DEMO_PASSWORD="Test-Demo-Pass-0001"`、`FORCE_PASSWORD_CHANGE="1"`）。因此该测试**不能**支持"所有旧默认密码已失效"的表述。

> **重要区分**：报告将"某个旧默认账号返回 401"（在注入新密码的测试环境里）误写为"所有旧用户密码已失效 / 无默认密码"。

### 1.2 场景矩阵

| 场景 | 预期 | 实际源码证据 | 测试结果 |
|---|---|---|---|
| 全新安装 | 无通用默认密码 | `config.ts` L56-57 默认 `admin12345`/`demo12345` | ❌ 默认口令可登录（CONFIRMED） |
| 首次登录 | 强制改密 | `must_change_password = forcePasswordChange ? 1 : 0`，默认 0 | ❌ 默认不强制；`FORCE_PASSWORD_CHANGE=1` 时 ✅ |
| 改密前访问业务 API | 拒绝 | `http.ts` L137-147 `mustChangePassword` 门 | ✅（仅当 mustChange=true）：403 `PASSWORD_CHANGE_REQUIRED` |
| 改密后旧 Token | 失效 | `changePassword()` → `revokeAllSessions`（cutoff） | ✅ 实测旧 token 401 |
| 0.1.0 升级 | 明确迁移策略 | `002_security.sql` `ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0` | ❌ 老用户 must_change=0；旧 `admin12345` 哈希匹配仍成立（CONFIRMED） |
| 重复初始化 | 不重新暴露凭据 | `seed.ts ensureUser` 已存在用户跳过（不重置密码） | ✅ 幂等，不重写密码 |
| FORCE_PASSWORD_CHANGE=1 | 强制改密可行 | 实测：mustChange=true → 业务 403 → 改密 → 新 token 可用、旧 token 401 | ✅ |

### 1.3 0.1.0 → 0.2.0 升级实测

在隔离临时库模拟 001-only（含 `admin@northwind.local / admin12345` 的 scrypt 哈希），
再应用 `002_security.sql` + `003_modules.sql`：

```
BEFORE: users 无 must_change_password 列
AFTER : pre-existing user -> {"must_change_password":0,"password_updated_at":null}
old password admin12345 still matches hash: true
table count after upgrade: 37  (该模拟库另含自建表) / 真实全新库 38
```

**结论**：升级后老用户 `must_change_password=0`，**旧默认密码继续有效、无强制改密**。与 `INSTALL_UPGRADE.md` L61「旧默认密码不再有效 / 强制改密」**矛盾**。

### 1.4 登录限流

- 源码：`lib/auth.ts` `getThrottleState` + `login_attempts` 表；`http.ts` 429。
- 实测：8 次错误 → 401×8；随后正确密码 → **429**；`/api/auth/throttle` 返回 `locked:true`。
- 绕过评估：按 email 计数，不按 IP；同一账号可被"按 IP 换号"绕过（单账号仍锁）。属可接受但有限制的实现（P3/INFO）。

### 1.5 凭据文件 / 泄露面

- `bootstrap-credentials.txt` 在 `server/data/`（`.gitignore` 有 `server/data/` 与 `bootstrap-credentials.txt`）。
- 实测代码：`llmStatus()` 与 `/api/ai/status` **不含** API Key；`deepseek.ts` 仅在 `Authorization` 头使用 key，未见日志打印。
- 源码/文档中仍存在明文演示默认口令（`config.ts`、README、`.env.example`、LoginPage 提示）——**与"无默认密码"声称矛盾**，且是公开仓库中的弱默认口令（P1 安全风险，见 DEFECT）。

---

## 2. 多租户隔离（P0）

**方法**：独立库（北风 + contoso 两租户），分别以双方 admin token 互相访问。

| 测试 | 结果 |
|---|---|
| contoso 按 id 读 northwind 客户 | **404** ✅ |
| contoso 客户列表 | 仅 2 个 contoso 客户 ✅ |
| contoso 搜索 "Horizon" | 0 结果 ✅ |
| contoso 财务报表 | revenue 0、receivables 0 ✅ |
| contoso 用 northwind 客户创建销售订单 | **404** ✅（`customerId` 校验按租户） |
| contoso PATCH northwind 客户 | **404** ✅ |
| contoso 读 northwind 销售订单 | **404** ✅ |
| contoso 读 northwind 审批 | **404** ✅ |
| contoso 通知列表 | 0 ✅ |
| contoso 搜索 'Horizon' | 0 ✅ |

**结论**：多租户隔离在已测路径（读/写/搜索/报表/审批/通知）**成立**（CONFIRMED）。全部查询以 `ctx.session.tenantId` 为唯一可信来源（无请求体 tenant 信任）。

---

## 3. RBAC（P0/P1）

**路由覆盖**：共 **107** 条路由声明。大多数写路由在 handler 内调用 `requirePermission`；
**但 `http.ts` 从未执行 `route.perm`**（`route()` 只把 `perm` 存进对象，handler 调用处没有权限判断）。

**实测**：
- 有 handler 级检查的写路由：warehouse → POST /api/invoices **403**；sales → POST /api/production/orders **403**；HR 全路由 403（`requireHrAccess`）✅。
- **例外（CONFIRMED）**：`GET /api/agent/scenarios` 声明 `{ perm: "run:agent" }`，但 handler 无 `requirePermission`，router 也不执行 → `warehouse`（无 `run:agent`）**可读取场景列表**（实测 ALLOWED）。
  - 影响：`agent_operator` 专属场景清单泄露给任意已认证角色（敏感度低，但证明 `route.perm` 未生效）。
- HR 门：`read:hr` 仅 admin/hr/agent_operator；sales/warehouse GET → **403** ✅；搜索员工同样被过滤 ✅。

**结论**：RBAC 实际有效但依赖 handler 自检；`route.perm` 是"装饰性"声明。存在一个低风险越权读取（`/api/agent/scenarios`）。

---

## 4. 审计链（P1）

实现：`audit_events` + `audit_state(head_hash,event_count)`；`hash = sha256(canonical(row with prev_hash))`（`AUDIT_SECRET` 存在时改为 HMAC）。实测 7 个场景：

| 场景 | 结果 |
|---|---|
| 修改一条历史记录 | `hash_mismatch` ✅ |
| 删除中间记录 | `sequence_gap` ✅ |
| 删除最后一条（截断） | `truncated` ✅ |
| 调换事件顺序 | `prev_hash_mismatch` ✅ |
| 只改 head_hash | `anchor_mismatch` ✅ |
| 只改 event_count | `truncated` ✅ |
| 改行 + 重算 anchor（无 HMAC） | `hash_mismatch` ✅（未重算整链） |
| **改行 + 整链重算 + anchor 重同步（无 HMAC）** | **`ok=true`（不可检测）** ❌ 已确认边界 |

**结论**：
- 普通哈希链能检测**单点修改、删除、截断、重排**（CONFIRMED）。
- **`AUDIT_SECRET` 为空（默认）时，能同时改库并重算整链+anchor 的攻击者无法被 `verifyAuditChain` 检出**；源码注释与 SECURITY_AUDIT 已如实披露此边界（"生产建议启用 AUDIT_SECRET"）。
- 不得将普通数据库内哈希链描述为"不可篡改/不可抵赖"——报告已作此限定（⚠️ 措辞可接受但 SECURITY_AUDIT L161 "完成本轮加固" 表述过强）。

---

## 5. Agent 安全（P1）

| 检查 | 结果 |
|---|---|
| 工具白名单真实执行 | ✅ `evaluatePolicy` 未知工具 `DENY:unknown` |
| JSON Schema 执行前校验 | ✅ `executeTool` 调 `validateToolArgs`（另 `inputSchema` 定义） |
| 用户/租户上下文贯穿 | ✅ `ToolContext {tenantId, actor, runId, stepId}` 由 `ctx.session.tenantId` 构造 |
| 工具参数绑定审批 | ✅ `consumeApproval`: status=approved + tool 匹配 + `args_digest` 匹配，一次性 consumed |
| 审批后参数替换 | ✅ digest 不匹配 → 409 |
| 重复请求副作用 | ✅ `idempotency_key` + 状态机 + `findExecutedToolCall` |
| 步骤幂等 | ✅ `findExecutedToolCall` 已成功则跳过 |
| 崩溃恢复重复执行 | ✅ `recoverInterruptedRuns`（running + 步骤已有成功调用 → 标 done） |
| 失败保留可审计状态 | ✅ `failed` + error + 审计事件 |
| 取消真实中止 | ⚠️ cancel 仅设 `cancelled` 状态；tick 检查终态不再推进（无进程级中断，但模型侧无在途请求） |
| 禁止能力硬阻断 | ✅ `FORBIDDEN_CAPABILITIES` 在 `evaluatePolicy` 先于白名单；`isForbidden` 用于 automation；无 payment/bank/sql/shell 工具 |

**永久禁止能力实测**：`/api/agent/tools` 返回 `forbidden=[payment,transfer,bank,privilege,escalate,admin,sql,shell,python,exec,delete_audit,tamper]`；automation 创建 `create_approval_request` 用 `payment.execute` → **400**；`actionType=run_shell` → **400**；未知 scenario → **400**。

**结论**：Agent 与自动化在禁止能力上有**真实后端阻断**（非仅 UI 隐藏）。

---

## 6. 其他安全项

| 项 | 结论 |
|---|---|
| 密码哈希 | scrypt（salt 16B, keylen 64）✅ |
| Token | opaque 32B、sha256 存储、过期、撤销 ✅ |
| 输入校验 | `lib/validate.ts`；请求体 2MB；参数化 SQL ✅ |
| SQL 注入 | 全部参数化；搜索 LIKE 转义 ✅（实测 `%` → 0 结果） |
| 路径穿越 | 服务无文件路由（N/A）✅ |
| 安全响应头 | `nosniff` / `X-Frame-Options: DENY` / `no-referrer` / `no-store` ✅ |
| 默认监听 | `127.0.0.1` ✅ |
| 跨租户 403/404 泄露 | 统一 404（不泄露存在性）✅ |
| 凭据泄露到响应/日志 | 未发现（llmStatus 无 key）✅ |
| `.env` 跟踪 | 无 `.git`；`.gitignore` 含 `.env`/`server/data/` ✅ |

---

## 7. 安全总结

- **P0 级安全成立**：多租户隔离成立；无跨租户数据泄露；无认证绕过；禁止能力真实阻断。
- **但存在安全声明与实现不一致**：
  1. 默认口令/强制改密（报告 vs 源码，CONFIRMED 矛盾）。
  2. `route.perm` 未在 router 执行（低风险越权读取 `/api/agent/scenarios`）。
  3. 工单取消不恢复已领料库存（业务一致性，非安全）。
- **已知边界如实**：无 TLS/MFA/SSO/网关限流；无 HMAC 时整链重算不可检测；限流按邮箱非 IP。
