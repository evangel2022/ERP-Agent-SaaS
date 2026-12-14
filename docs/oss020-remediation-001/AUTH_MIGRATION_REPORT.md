# OSS 0.2.1 — 认证策略迁移报告 / AUTH_MIGRATION_REPORT

| 字段 | 值 |
|---|---|
| 任务 | `OSS020-REMEDIATION-001`（DEF-01 / DEF-04） |
| 日期 | 2026-12-14 |

---

## 1. 产品决策

采用 **简单普通账号密码登录**（开源自部署友好）：

| 项 | OSS 0.2.0（原） | OSS 0.2.1（现） |
|---|---|---|
| 本地演示默认账号 | `admin12345`/`demo12345`（与文档矛盾） | `admin12345`/`demo12345`（**明确标注**本地演示） |
| 首次登录强制改密 | 默认关闭，但代码/文档称"强制" | **取消**；不再有改密门禁 |
| `mustChangePassword` | 业务路由 403 门禁 | 仅信息字段；**不阻止业务路由** |
| 随机 bootstrap 密码文件 | 存在 | 仅当未提供 `ADMIN_PASSWORD` 时生成；非必须 |
| 0.1.0 升级用户 | `must_change_password=0`（与文档矛盾） | 保留账号/密码；**不强制改密** |
| 生产部署 | 无显式边界 | `DEPLOYMENT_MODE=production`：拒绝公开演示凭据启动 |
| 密码策略（改密时） | ≥12 位/≥3 类/禁弱口令 | 保留（仅作用于主动改密） |
| 登录限流 | 按邮箱 8 次→429 | 保留 |
| Token 过期/撤销/logout-all | 有 | 保留 |
| 密码哈希 | scrypt | 保留 |

---

## 2. 源码变更

| 文件 | 变更 |
|---|---|
| `server/src/config.ts` | 新增 `mode`（`DEPLOYMENT_MODE`/`APP_ENV`，默认 development）、`usingDefaultCredentials`；修正注释；`forcePasswordChange` 保持可选 |
| `server/src/lib/credential-guard.ts` | **新增** 生产凭据守卫（纯函数，可单测） |
| `server/src/index.ts` | 启动前执行守卫；失败 `exit(1)`，非生产仅告警 |
| `server/src/http.ts` | 移除 `mustChangePassword` 门禁与 `403 PASSWORD_CHANGE_REQUIRED` |
| `server/src/lib/auth.ts` | 不变（保留 scrypt/限流/token 撤销/改密/重置） |
| `ui/src/pages/LoginPage.tsx` | 重写为简单登录 + 演示账号表（标注本地演示与生产要求） |
| `ui/src/App.tsx` | 移除 `mustChangePassword` 丢弃会话逻辑 |
| `ui/src/test/harness.ts` | meta version → 0.2.1 |
| `.env.example` | 重写认证配置段：`DEPLOYMENT_MODE`、`ADMIN_PASSWORD`、`DEMO_PASSWORD`、`SEED_DEMO_USERS`、`FORCE_PASSWORD_CHANGE` |
| `SECURITY.md` / `docs/oss020/SECURITY_GUIDE.md` / `INSTALL_UPGRADE.md` / `README.md` / `CHANGELOG.md` | 同步简单登录 + 生产守卫说明 |

---

## 3. 生产守卫语义（`checkProductionCredentialGuard`）

```
mode = (DEPLOYMENT_MODE ?? APP_ENV ?? "development").toLowerCase()
if mode === "production":
    credentialsSafe =
        (ADMIN_PASSWORD set 且 != "admin12345") AND (DEMO_PASSWORD set 且 != "demo12345")
        OR SEED_DEMO_USERS === "0"
    if !credentialsSafe AND ALLOW_DEMO_CREDENTIALS_IN_PRODUCTION !== "1": 拒绝启动
else: 允许（usingDefaults 时仅告警）
```

- 判定**不依赖 `NODE_ENV`**，避免误判。
- 允许 `ALLOW_DEMO_CREDENTIALS_IN_PRODUCTION=1` 显式绕过（受控环境）。
- 未使用复杂首次登录状态机。

---

## 4. 测试（`server/src/test/security.test.ts` 等）

| 测试 | 结果 |
|---|---|
| 默认演示管理员 `/admin12345` 登录 + 业务路由可访问 | ✅ |
| 默认演示用户 `/demo12345` 登录 | ✅ |
| 错误密码 → 401（无 token） | ✅ |
| 密码均为 scrypt 哈希，无明文 | ✅ |
| 默认 `must_change_password=0`（未强制改密） | ✅ |
| 生产守卫拒绝默认凭据 | ✅ |
| 生产守卫 + 自定义口令 → 通过 | ✅ |
| 生产守卫 + `SEED_DEMO_USERS=0` → 通过 | ✅ |
| 改密后旧 token 401、新 token 可用、旧密码 401 | ✅ |
| 弱密码策略（改密时） | ✅ |
| 限流 429（8 次错误后正确密码也 429） | ✅ |
| 错误不暴露账号是否存在 | ✅ |
| logout（仅当前 token）/ logout-all（全部） | ✅ |
| 安全响应头 | ✅ |
| 审计链篡改/截断检测 | ✅ |

UI：`Oss020Login.test.tsx` 3 项（简单登录表单+演示账号提示、登录成功存 token、401 错误提示）；`App.test.tsx` 35 项沿用全过。

---

## 5. 0.1.0 升级认证行为（DEF-04）

隔离测试（临时 DB：001-only + 旧用户 → 真实 `migrate` 到 004）：

| 断言 | 结果 |
|---|---|
| 用户 id 保留 | ✅ `u-old` |
| 租户关系保留 | ✅ `t-old` |
| 角色保留 | ✅ `sales` |
| 密码哈希保留（未重置） | ✅ `scrypt$…` |
| `must_change_password` | ✅ `0`（不强制改密） |
| 迁移记录 | ✅ 001–004 |
| 表数 | ✅ 38 |

---

## 6. 未改变的安全能力（保留）

- scrypt 哈希、错误密码拒绝、登录失败限流
- Token 不透明 + 仅存 sha256、过期校验、用户 active 校验、logout/logout-all 撤销、改密后其他会话失效
- RBAC 路由级 + handler 级、租户隔离（`ctx.session.tenantId`）
- 审计链锚点 + 篡改/截断检测（`AUDIT_SECRET` 可选）
- Agent 禁止能力硬阻断

## 7. 已知限制（INFO，已披露）

- 无 TLS / MFA / SSO / 网关限流
- 限流按邮箱（非 IP 维度）
- 无 CSRF token（Bearer，非 cookie）
- 无密码历史/过期策略

## 8. 文档一致性

所有认证相关文档已统一为简单登录 + 生产守卫（grep 确认无残留"已彻底移除默认密码/强制改密"矛盾）。`docs/oss020-verification-001/` 原审计报告保留不动（历史证据）。
