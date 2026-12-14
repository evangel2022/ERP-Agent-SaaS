# OSS 0.2.1 — 发布就绪报告 / RELEASE_READINESS_REPORT

| 字段 | 值 |
|---|---|
| 任务 | `OSS020-REMEDIATION-001` |
| 日期 | 2026-12-14 |
| 版本 | **0.2.1** |
| **发布判定** | **PASS**（开源发布候选就绪；非生产就绪） |

---

## 1. 发布门槛对照

| 门槛 | 要求 | 实际 | 结果 |
|---|---|---|---|
| P0 缺陷 | 0 | 0 | ✅ |
| P1 缺陷 | 0（或仅明确披露的有限项） | 0 未解决 | ✅ |
| 关键安全测试 | 全通过 | 91 后端含 19 安全 + 3 恢复 | ✅ |
| 关键业务数据一致性 | 通过 | 工单取消冲回 5 项 | ✅ |
| 安装/升级路径 | 通过 | 全新安装 + 0.1.0 升级测试 | ✅ |
| E2E 安全隔离 | 通过 | 41/41，隔离临时库/端口 | ✅ |
| 文档与实现一致 | 通过 | 表 38 / 页 22 / 版本 0.2.1 / 简单登录 | ✅ |
| 未披露关键限制 | 无 | 限制均在 SECURITY.md/报告披露 | ✅ |
| TypeScript | 0 错误 | 0 | ✅ |
| 不删失败测试/不跳断言 | 遵守 | 仅按新策略改写登录测试 | ✅ |

---

## 2. 交付物清单

| # | 交付物 | 位置 |
|---|---|---|
| 1 | 可运行源码 | `apps/erp_agent_saas/{server,ui}` |
| 2 | 迁移 001–004 | `server/migrations/` |
| 3 | 简单登录 + 生产凭据守卫 | `config.ts`、`lib/credential-guard.ts`、`index.ts`、`LoginPage.tsx` |
| 4 | Router 级权限 | `http.ts` |
| 5 | 工单取消冲回 | `routes/production.ts` |
| 6 | 隔离 E2E | `ui/scripts/e2e-check.mjs` |
| 7 | 测试（91+111+41） | `server/src/test/*`、`ui/src/*.test.tsx` |
| 8 | 文档更新 | README/CHANGELOG/SECURITY/.env.example/docs/oss020/* |
| 9 | 修复报告（13） | `docs/oss020-remediation-001/` |
| 10 | 历史审计保留 | `docs/oss020-verification-001/`（未改） |

---

## 3. 版本号一致性核对

| 位置 | 值 |
|---|---|
| `server/package.json` | 0.2.1 |
| `ui/package.json` | 0.2.1 |
| `/api/health`、`/api/meta` | 0.2.1 |
| `CHANGELOG.md` | `[0.2.1]` |
| README 标题 | OSS 0.2.1 |
| 测试断言 | migrations.test / E2E 断言 0.2.1 |

---

## 4. 统计一致性核对

| 项 | 值 | 位置 |
|---|---|---|
| 数据表 | 38（22+3+13） | MILESTONE_SUMMARY / DATABASE_MIGRATION_REPORT / migrations.test |
| 页面 | 22（+4 导航分组） | UI_FUNCTION_MATRIX / README(zh/en) / E2E |
| 迁移 | 001–004 | INSTALL_UPGRADE / migrations.test |
| 测试 | 91 / 111 / 41 | TEST_REPORT |

---

## 5. 明确不发布/未做

- **Git 操作 / GitHub Release**：未执行（禁止）
- **公网/云/生产部署**：未执行（禁止）
- **真实 DeepSeek 调用**：未执行（NOT_TESTED）
- **系统配置/Docker/Codex**：未触碰

---

## 6. 生产就绪声明

**PASS ≠ 生产就绪。** 本版本为**开源自部署/开发演示**发布候选：

- 本地演示凭据公开；生产必须 `DEPLOYMENT_MODE=production` + 自有口令 + `AUDIT_SECRET`
- 无 TLS/MFA/SSO/网关限流/DB RLS
- 简化会计口径、LIKE 搜索、无后台调度器（按能力边界披露）
- 未在公网验证

---

## 7. 结论

OSS 0.2.1 满足**开源自部署发布候选**条件，可发布（Git 发布由用户另行授权执行）。
