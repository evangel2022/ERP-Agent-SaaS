# OSS 0.2.1 — 安全回归报告 / SECURITY_REGRESSION_REPORT

| 字段 | 值 |
|---|---|
| 任务 | `OSS020-REMEDIATION-001` |
| 日期 | 2026-12-14 |

---

## 1. 认证（简单登录策略下仍保留的安全属性）

| 检查 | 测试 | 结果 |
|---|---|---|
| 普通账号密码登录 | security.test | ✅ |
| 演示账号登录 | security.test / E2E | ✅ |
| 错误密码拒绝（401，无 token） | security.test | ✅ |
| 安全密码哈希（scrypt，无明文） | security.test + migrations.test | ✅ |
| 登录限流（失败 5 次 → 429；锁定时正确密码也 429） | security.test | ✅ |
| Token 签名/校验（opaque，仅存 sha256） | api.test / security.test | ✅ |
| Token 有效期 | auth.ts `expires_at` 校验 | ✅（代码） |
| 用户 active 校验 | auth.ts | ✅ |
| Token 撤销（logout 仅当前） | security.test | ✅ |
| logout-all（全部会话） | security.test | ✅ |
| 改密后旧 token 401、新 token 可用、旧密码 401 | security.test | ✅ |
| 生产配置对演示凭据的防护（拒绝/通过/禁用演示三种） | security.test | ✅ |
| 错误响应不暴露账号是否存在 | security.test | ✅ |

> 不要求测试首次登录强制改密/随机 bootstrap（按 OSS 0.2.1 产品策略）；原强制改密门禁已移除。

## 2. 多租户（回归）

| 对象 | 结果 |
|---|---|
| 客户 / 销售订单 / 库存 | 跨租户 404（`api.test.ts` tenant isolation） |
| 生产 / HR | 按 `tenant_id` 过滤；HR 另有 `read:hr` 门 |
| 财务报表 / 搜索 / 通知 / 审批 / 自动化 / 审计 | 按 `tenant_id`；搜索 HR 过滤 |
| Agent 运行 / 工具 | `ctx.session.tenantId`，跨租户 404 |
| 跨租户 403/404 泄露 | 统一 404 |

## 3. RBAC

| 检查 | 结果 |
|---|---|
| Router 级 `perm`（DEF-02） | ✅ 真实执行 |
| handler 级校验 | ✅ 保留 |
| 未认证路由 | ✅ 401 |
| HR 门（API + 搜索） | ✅ |
| 管理员权限后端决定 | ✅ |
| 写路由角色校验（warehouse→invoices 403 等） | ✅ |
| `/api/agent/scenarios` 无 run:agent → 403 | ✅（新） |

## 4. Agent 安全（回归）

| 项 | 结果 |
|---|---|
| 白名单 / schema 校验 | ✅ |
| 用户权限 / 租户上下文 | ✅ |
| 审批绑定 args_digest | ✅ |
| 幂等 | ✅ |
| 崩溃恢复 | ✅ 新测试（3） |
| 禁止能力硬阻断（12 项） | ✅ |
| 直接 API 权限 | ✅ |

## 5. 审计链（回归）

| 测试 | 结果 |
|---|---|
| 改行 → `hash_mismatch` | ✅ |
| 截断 → `truncated`/`anchor_mismatch` | ✅ |
| 恢复后 ok | ✅ |
| （前置审计已覆盖删除/重排/锚点/整链重算边界） | 未变 |

## 6. 生产凭据守卫（新增）

| 场景 | 行为 |
|---|---|
| `DEPLOYMENT_MODE=development` + 默认口令 | 运行（告警） |
| `DEPLOYMENT_MODE=production` + 默认口令 | **拒绝启动** |
| `DEPLOYMENT_MODE=production` + `ADMIN_PASSWORD`/`DEMO_PASSWORD` 自定义 | 通过 |
| `DEPLOYMENT_MODE=production` + `SEED_DEMO_USERS=0` | 通过 |
| 显式 `ALLOW_DEMO_CREDENTIALS_IN_PRODUCTION=1` | 允许（受控环境） |

## 7. 未变的安全边界（INFO，仍如实披露）

- 无 TLS/MFA/SSO/网关限流；CORS `*`
- 应用层租户隔离（无 DB RLS）
- 无 `AUDIT_SECRET` 时整链重算不可检测（可设置 HMAC）
- 限流按邮箱非 IP
- 演示凭据公开（明确标注仅本地；生产守卫阻断）

## 8. 结论

OSS 0.2.1 在简化密码治理（简单登录、允许演示账号、不强制改密）的同时，**保留了基础认证安全能力**，并新增生产范围守卫。未引入认证绕过、明文存储、token 校验失效、权限漏洞或跨租户泄露。
