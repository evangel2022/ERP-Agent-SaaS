# OSS 0.2.1 — 证据索引 / EVIDENCE_INDEX

| 字段 | 值 |
|---|---|
| 任务 | `OSS020-REMEDIATION-001` |
| 开始 | 2026-12-14 22:15 CST |
| 结束 | 2026-12-14 23:00 CST |
| 版本 | 0.2.1 |

---

## 1. 关键文件 SHA-256（修复后）

### 后端
| 文件 | SHA-256 |
|---|---|
| `apps/erp_agent_saas/server/src/config.ts` | `C952B8E6BB238E1B778D45C49797306E4E4A05DDD179BAD5ECBEAC50B03AE72D` |
| `apps/erp_agent_saas/server/src/lib/auth.ts` | `C0E09B50F90A60A24FCD1A89D355225AA9CCC811A9874C9DF4F7FC7C94693FA6` |
| `apps/erp_agent_saas/server/src/lib/credential-guard.ts` | `C7143F8C9C97347AB11560E8917784AA94F1CAB3406221E9AB24913FF4C6E52C` |
| `apps/erp_agent_saas/server/src/http.ts` | `0A9B411F832F90D82ABB30DE82866ADF9E6D1AC99B487334AFC1DD5D4CB4FBA7` |
| `apps/erp_agent_saas/server/src/index.ts` | `44C8A56EBB064BE8DBB2D82BDC922A8F7BC4BE5E405508468F31EE9AA5342780` |
| `apps/erp_agent_saas/server/src/routes/production.ts` | `249E20795D6ACE98B7FB1B1037FF48DE8C2EBDB0997F6A121A39F5DD7422CE52` |
| `apps/erp_agent_saas/server/src/routes/meta.ts` | `1E28A5B0DD2E8CABAB61CB76D51952C132571E411482DC16AA3ADF598B35E266` |
| `apps/erp_agent_saas/server/src/db/seed.ts` | `F4B077CA0A205F8DF41CF9FA01FBEB6E52106F517B660ED25195A5F4968D230B` |
| `apps/erp_agent_saas/server/migrations/004_tenant_indexes.sql` | `ECE55FABF9DB6DD5B7664E80FD70C9DED84970254CE251952A65F62244CB14E7` |
| `apps/erp_agent_saas/server/package.json` | `8116F3AC32B7CF5080B30B15FD9307340D6318A2A5CB5836AE0A40C0A767EE92` |

### 测试
| 文件 | SHA-256 |
|---|---|
| `server/src/test/security.test.ts` | `C57C295D2EFE114E3B61433FC13FE4F9F6B0012EAA81B619174F8FABA829FE5E` |
| `server/src/test/modules.test.ts` | `8AD0FE36347E2EDC22DBCBDEEDC2B223881131BD7D6F40F6065B51FC943F5DEE` |
| `server/src/test/migrations.test.ts` | `CCB7CD9513A68DDDE4E3464A71280867163DB8A9B22A0B5D398E43AC2A44B743` |
| `server/src/test/agent-recovery.test.ts` | `DA31BEB86765665C2519314F0627B12C508715C9320C3800E022442272A8C800` |
| `ui/src/Oss020Login.test.tsx` | `E663885E051B4D9C8C0D19ABD113C243013F62593B6A83E506C80EF0D7E18375` |

### UI / 脚本
| 文件 | SHA-256 |
|---|---|
| `ui/src/lib/http.ts` | `B369D6F394BAD12A9E8190F999A8FE09F4589B614E1E906CFC9EFCCDC2D9D734` |
| `ui/src/pages/LoginPage.tsx` | `307790C38E07068D1BEE0587A715F8D5237F8280FFF66C63400AD1A5305AAC7E` |
| `ui/src/App.tsx` | `EA0CB7CDFA71A6DF6D668AF04B77AB3F4DBE1B0B5A2773F690E18751290C2E78` |
| `ui/scripts/e2e-check.mjs` | `03D80A7E8258ECACF0A73A3EB2675F2D38D894C8C3B03DF4F8907DD814E3D282` |
| `ui/package.json` | `1ADA11F1C87481A2E10DCFBCF97A40E2EF26C59450F6E13882CB59A8E4DE3BC5` |

### 文档
| 文件 | SHA-256 |
|---|---|
| `README.md` | `9BB1434FEE7F92C439905F7C17D8C935008D4D764284173CE206C473B3E62534` |
| `CHANGELOG.md` | `38B833B0E2924C3B787B7DB0B093315B2F86E3FDCA30115D0944CE23152BCF01` |
| `SECURITY.md` | `FDA1CAF706738054363386EE5D08C35EEAA39E032523B307A2D3C0B34AE0F960` |
| `.env.example` | `8D20E3EFD5727A79CEDD97DB61ABC7C5BC73257650A6D8ADF19FC5EB05621ABE` |

---

## 2. 测试命令与结果

| 命令 | 结果 |
|---|---|
| `cd apps/erp_agent_saas/server && npx tsc --noEmit -p tsconfig.json` | 0 错误 |
| `cd apps/erp_agent_saas/server && npx vitest run` | **91/91** |
| `cd apps/erp_agent_saas/ui && npx tsc --noEmit -p tsconfig.json` | 0 错误 |
| `cd apps/erp_agent_saas/ui && npx vitest run` | **111/111** |
| `node apps/erp_agent_saas/ui/scripts/e2e-check.mjs` | **41/41**（隔离，两次） |
| `cd server && npm run build` / `cd ui && npm run build` | 成功 |
| `node dist/index.js migrate`（临时库 ×2） | 幂等，001–004 |
| `node dist/index.js seed`（临时库 ×2） | 幂等 |

---

## 3. 证据与结论对应

| 结论 | 证据 |
|---|---|
| DEF-01 简单登录 + 生产守卫 | `security.test.ts`、`credential-guard.ts`、`security.test` 守卫 3 项 |
| DEF-02 router perm | `http.ts` perm block、`security.test` router-level RBAC |
| DEF-03 取消冲回 | `production.ts` cancel、`modules.test` 5 项 |
| DEF-04 升级不强制改密 | `migrations.test` 升级场景 |
| DEF-05/06/07 计数/版本 | 文档更新 + `migrations.test` tables=38 + E2E version 0.2.1 |
| DEF-08 文档一致 | 文档 grep、更新文件 |
| DEF-09 E2E 隔离 | `e2e-check.mjs`、E2E 两次 41/41、DB SHA 前后一致 |
| DEF-10 索引 | `004_tenant_indexes.sql`、migrate 输出 |
| DEF-11 恢复 | `agent-recovery.test.ts` |
| 真实 DB 未修改 | SHA-256 副本前后一致 `2E96884C…A423` |
| 原服务未重启 | PID 7852（API）/10456（UI）审计前后一致 |
| 无 Git/部署/在线调用 | 无 `.git`；未执行部署；`deepseek.test` 仅 mock |

---

## 4. 隔离临时产物

- E2E 临时目录：`%TEMP%\erp-agent-saas-e2e\<run-id>`（已清理，0 残留）。
- 迁移测试临时库：`%TEMP%\erp-fresh-*`、`erp-seed-*`、`erp-start-*`、`erp-default-*`、`erp-upgrade-*`（系统临时目录）。
- 未在真实 `server/data` 写入或删除任何文件。

---

## 5. 限制与未验证

| 项 | 状态 |
|---|---|
| DeepSeek 真实在线调用 | NOT_TESTED |
| 跨浏览器 / 压测 / 视觉回归 | NOT_TESTED |
| TLS/MFA/SSO/网关限流/DB RLS | 未实现（INFO） |
| 多币种/增值税/高级排产/工资社保/退款/贷项 | 未实现（INFO） |
| FTS 引擎 / 后台调度器 | 未实现（INFO） |
| Git / GitHub Release / 部署 | 未执行（禁止） |
