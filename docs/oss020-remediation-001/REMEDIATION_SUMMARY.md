# OSS 0.2.1 — 缺陷修复、回归验证与发布验收总结 / REMEDIATION_SUMMARY

| 字段 | 值 |
|---|---|
| 任务编号 | `OSS020-REMEDIATION-001` |
| 前置审计 | `OSS020-VERIFICATION-001`（PASS_WITH_RESERVATIONS） |
| 日期 | 2026-12-14 22:15 – 23:00 CST |
| 最终版本 | **0.2.1** |
| 执行引擎 | DeepSeek Harness（DSH） |
| **最终裁决** | **PASS** |

---

## 1. 目标与结果

| 里程碑目标 | 结果 |
|---|---|
| 简单、可用的普通账号密码登录 | ✅ 已实现（默认演示账号，无强制改密） |
| 允许开发/演示环境使用明确披露的测试账号 | ✅ 登录页/README/.env 明确标注"仅本地演示" |
| 不要求首次登录强制改密 / 随机 bootstrap 密码 | ✅ 默认关闭 |
| 0.1.0 升级用户保留原账号和密码 | ✅ 已验证（隔离升级测试） |
| 保留密码哈希/限流/Token 校验与撤销 | ✅ 保留 |
| 演示凭据与生产部署边界明确 | ✅ `DEPLOYMENT_MODE=production` 凭据守卫 |
| Agent 路由权限检查真实生效 | ✅ `route.perm` 在 router 执行（DEF-02） |
| 工单取消正确处理已领料库存 | ✅ 冲回 + 关联流水 + 并发安全（DEF-03） |
| 表数、页面数、版本号一致 | ✅ 38 / 22 / 0.2.1 |
| E2E 测试可在隔离目录运行 | ✅ 临时库/随机端口/独立目录（DEF-09） |
| 全部原有功能回归 | ✅ 后端 91/91、UI 111/111、E2E 41/41 |
| 原始安全声明与实际一致 | ✅ 文档已统一（DEF-08） |

---

## 2. 缺陷处理结果（DEF-01 → DEF-09）

| 缺陷 | 等级 | 状态 | 说明 |
|---|---|---|---|
| DEF-01 默认凭据/强制改密矛盾 | P1 | **CLOSED（按产品决策）** | 采用简单登录策略 + 生产凭据守卫；文档/测试/UI 全部统一 |
| DEF-02 route.perm 未执行 | P1 | **CLOSED** | router 层强制执行（`http.ts`） |
| DEF-03 工单取消不恢复领料 | P2 | **CLOSED** | 冲回流水 + 并发/重复/补偿；5 项新测试 |
| DEF-04 升级后不强制改密 | P2 | **CLOSED（按产品决策）** | 升级保留原账号原密码、不强制改密；隔离升级测试 |
| DEF-05 表数量（28→38） | P3 | **CLOSED** | 文档已更正为 38 |
| DEF-06 页面数量（27→22） | P3 | **CLOSED** | 文档已更正为 22（+4 分组） |
| DEF-07 版本号 0.1.0 | P3 | **CLOSED** | 统一为 0.2.1 |
| DEF-08 文档残留矛盾表述 | P3 | **CLOSED** | 统一为简单登录 + 生产守卫 |
| DEF-09 E2E 删除真实库 | P3 | **CLOSED** | 隔离临时库/端口/目录 + fail-closed 清理 |

附加修复（原审计 P3）：DEF-10 租户索引（迁移 004）、DEF-11 恢复测试（agent-recovery.test.ts）。

---

## 3. 关键数字

| 项 | 修复前（0.2.0） | 修复后（0.2.1） |
|---|---|---|
| 版本号（package） | 0.1.0（不一致） | **0.2.1** |
| 数据表 | 38（文档称 28） | **38**（文档一致） |
| 页面 | 22（文档称 27） | **22**（文档一致） |
| 迁移 | 001–003 | **001–004**（+004 索引） |
| 后端测试 | 73 | **91**（+18） |
| UI 测试 | 111 | **111**（登录测试按新策略改写） |
| E2E | 40（破坏真实 DB） | **41**（隔离、可重复） |
| 越权读取 `/api/agent/scenarios` | 可 | **403** |

---

## 4. 质量门槛结果

| 检查 | 结果 |
|---|---|
| server `tsc --noEmit` | ✅ 0 错误 |
| server `vitest run` | ✅ **91 / 91**（6 文件） |
| ui `tsc --noEmit` | ✅ 0 错误 |
| ui `vitest run` | ✅ **111 / 111**（5 文件） |
| 隔离 E2E | ✅ **41 / 41**，0 console 错误，可重复运行 |
| 迁移幂等 | ✅ 001–004 重复执行无新增 |
| 全新安装 | ✅ 默认演示账号可用、无强制改密、scrypt 哈希 |
| 0.1.0 升级 | ✅ 账号/ID/哈希/租户/角色保留，不强制改密 |
| 服务启动 | ✅ 隔离实例 health version 0.2.1 |
| 构建 | ✅ server dist + ui dist |

---

## 5. 未解决 / 未验证（如实）

| 项 | 状态 |
|---|---|
| DeepSeek 真实在线调用 | **NOT_TESTED**（无 Key、不产生费用） |
| TLS / MFA / SSO / 网关限流 | 未实现（INFO，已披露） |
| 多币种 / 增值税 / 高级排产 / 工资社保 | 未实现（INFO） |
| 完整法定会计（退款/贷项） | 未实现（INFO；当前简化口径） |
| 真正 FTS 引擎 | 未实现（LIKE 子串搜索） |
| 跨浏览器 / 压测 / 视觉回归 | NOT_TESTED |
| Git / GitHub Release / 公网部署 / 生产部署 | **未执行** |

---

## 6. 交付物

- 代码修复：`server/src/{config,http,index}.ts`、`lib/credential-guard.ts`、`routes/production.ts`、`routes/meta.ts`、`migrations/004_tenant_indexes.sql`
- UI：`ui/src/pages/LoginPage.tsx`、`ui/src/App.tsx`、`ui/src/lib/http.ts`、`ui/scripts/e2e-check.mjs`
- 测试：`security.test.ts`(19)、`modules.test.ts`(26)、`migrations.test.ts`(5)、`agent-recovery.test.ts`(3)、`Oss020Login.test.tsx`(3)
- 文档：README、CHANGELOG、SECURITY、.env.example、docs/oss020/* 全部同步
- 报告：本目录 13 份（见 `EVIDENCE_INDEX.md`）
