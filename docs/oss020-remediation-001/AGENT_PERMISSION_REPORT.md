# OSS 0.2.1 — Agent 路由权限报告 / AGENT_PERMISSION_REPORT

| 字段 | 值 |
|---|---|
| 任务 | `OSS020-REMEDIATION-001`（DEF-02） |
| 日期 | 2026-12-14 |

---

## 1. 缺陷（修复前）

- `server/src/http.ts` 的 `route()` 只把 `perm` 存进 Route 对象，**路由分发时不检查**。
- `GET /api/agent/scenarios` 声明 `{ perm: "run:agent" }` 但 handler 无 `requirePermission`。
- 实测：`warehouse`（无 `run:agent`）可读场景列表（200）。

---

## 2. 修复（`server/src/http.ts`）

路由匹配后、handler 执行前统一执行权限检查：

```ts
// DEF-02: enforce the permission declared at route registration time
if (matched.route.perm && !matched.route.public) {
  if (!session) throw unauthorized("Missing or invalid bearer token");
  if (!hasPermission(session.role, matched.route.perm)) {
    throw forbidden(`Role "${session.role}" lacks permission "${matched.route.perm}"`);
  }
}
```

- 对**所有**声明了 `perm` 的路由生效（不是只修 `/api/agent/scenarios`）。
- `{ public: true }` 的路由不受影响。
- handler 级 `requirePermission` 仍保留（纵深防御）。
- 新增路由只要声明 `{ perm }` 就自动受保护。
- 无 `perm` 的已登录路由仍依赖 handler 校验（现有全部写路由都有 handler 校验）。

---

## 3. 验证

| 测试 | 期望 | 结果 |
|---|---|---|
| 未认证 `GET /api/agent/scenarios` | 401 | ✅ |
| `warehouse`（无 run:agent）读 scenarios | 403 | ✅ |
| `admin` 读 scenarios | 200（9 个场景） | ✅ |
| `agent_operator` 读 scenarios | 200 | ✅ |
| 未认证访问 agent 路由 | 401 | ✅ |
| `warehouse` 无 `write:invoices` → POST /api/invoices | 403 | ✅ |
| `sales` 无 `write:production` → POST /api/production/orders | 403 | ✅ |
| 跨租户 agent run 访问 | 404（原有 tenant 过滤） | ✅ |

测试位置：
- `server/src/test/security.test.ts` — `describe("router-level RBAC (DEF-02)")`（3 项）
- `server/src/test/modules.test.ts` — 原有角色权限测试（HR/自动化/搜索等）继续通过
- `server/src/test/agent-recovery.test.ts` — 模块级 403 验证

---

## 4. Agent 安全（回归确认）

| 项 | 状态 |
|---|---|
| 工具白名单（12 工具） | ✅ 未变 |
| JSON schema 校验（`validateToolArgs`） | ✅ 未变 |
| 用户权限（`run:agent`） | ✅ router + handler 双重 |
| 租户上下文（`ctx.session.tenantId`） | ✅ 未变 |
| 审批绑定（tool + args_digest） | ✅ 未变 |
| 幂等（idempotency_key + `findExecutedToolCall`） | ✅ 未变 |
| 崩溃恢复（`recoverInterruptedRuns`） | ✅ **新增测试** `agent-recovery.test.ts`（3 项） |
| 禁止能力（payment/transfer/bank/privilege/escalate/admin/sql/shell/python/exec/delete_audit/tamper） | ✅ 未变，先于白名单硬阻断 |
| 直接 API 调用权限 | ✅ 所有 API 经 router 鉴权 + `perm` 检查 |

**结论**：`route.perm` 现在真实生效；Agent 路由权限受 router 级与 handler 级双重保护。
