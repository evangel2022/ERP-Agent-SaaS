# OSS 0.2.0 — 证据索引 / EVIDENCE_INDEX

| 字段 | 值 |
|---|---|
| 审计编号 | `OSS020-VERIFICATION-001` |
| 审计开始 | 2026-12-14 21:48:09 CST |
| 审计结束 | 2026-12-14 22:05 CST |
| 执行引擎 | DeepSeek Harness（DSH） |

---

## 1. 审计命令（只读/隔离）

| 目的 | 命令（摘要） | 结果 |
|---|---|---|
| 基线 | `Get-ChildItem E:\AI-SAAS\ERP-Agent-SaaS -Force`；检查 `.git` | 无 `.git`；项目结构 |
| SHA-256 | `Get-FileHash <file> -Algorithm SHA256` | 见 §3 |
| 表/索引 | `python audit_schema.py <tmp db>` | 38 表、8 索引 |
| 迁移解析 | `python audit_migcount.py` | 001=22 / 002=3 / 003=13 |
| 全新安装 | `DB_PATH=<tmp> node dist/index.js migrate && seed` | 通过，must_change=0 |
| 升级模拟 | `node audit_upgrade.mjs <tmp>` | 001-only → 002/003；must_change=0 |
| 强制改密流 | 隔离实例 18902 `FORCE_PASSWORD_CHANGE=1`：login→403→change→new token ok/old token 401 | 通过 |
| 默认口令实测 | 隔离实例 18901：`admin12345` / `demo12345` 登录 | 200，mustChange=false |
| RBAC | 18901：warehouse→invoices 403；sales→production 403；warehouse→hr 403；warehouse→/api/agent/scenarios 200（gap） | 见 DEF-02 |
| 租户隔离 | 18901：contoso vs northwind（读/写/搜索/报表/审批/通知） | 全部 404 / 0 |
| 审计篡改 | `node audit_tamper.mjs <tmp copy>`（7 场景） | 7/7 检出 + 整链重算不可检 |
| 限流 | 18901：8× 错误 → 429；正确密码仍 429 | 通过 |
| 生产模块 | 18901：BOM/WO/release/issue/step/complete/cancel（含并发） | 通过；cancel 不恢复领料（DEF-03） |
| 财务 | 18901：financials/income-statement/balance-sheet/cash-flow | 数值与 DB 一致 |
| 自动化 | 18901：forbidden tool 400 / unknown scenario 400 / duplicate run | 通过 |
| 通知/搜索 | 18901：CRUD/隔离/转义 | 通过 |
| Agent | 18901：12 tools、forbidden 12、replenishment→approval→completed | 通过 |
| Provider | 检查 `deepseek.test.ts` 使用 127.0.0.1 mock；`/api/ai/analyze` 降级 | 无在线调用 |
| 后端测试 | `cd apps/erp_agent_saas/server && npx tsc --noEmit -p tsconfig.json && npx vitest run` | **0 错误；73/73** |
| UI 测试 | `cd apps/erp_agent_saas/ui && npx tsc --noEmit -p tsconfig.json && npx vitest run` | **0 错误；111/111** |
| 未修改验证 | 重新 `Get-FileHash` 关键文件 + DB mtime | 一致（见 §3） |

---

## 2. 证据文件与对应结论

| 报告 | 核心结论 | 关键证据 |
|---|---|---|
| `SOURCE_VERIFICATION_REPORT.md` | 基线、一致性、核心实现 | 文件清单、SHA-256、报告对比表 |
| `SECURITY_FINDINGS.md` | 认证/默认密码/多租户/RBAC/审计链/Agent | 隔离实测输出、源码行号 |
| `FUNCTIONAL_GAP_REPORT.md` | 六模块真实性与缺口 | 实测值 vs DB 行、cancel 账实 |
| `TEST_EVIDENCE_REVIEW.md` | 73+111 复现；E2E NOT_REPRODUCED；误导性测试 | 重跑输出、测试 env 行号 |
| `DATABASE_SCHEMA_REVIEW.md` | 38 表（非 28）、迁移幂等/事务 | `CREATE TABLE` 计数、隔离库 schema |
| `AGENT_PROVIDER_REVIEW.md` | Agent 安全成立；Provider Mock 验证、在线 NOT_TESTED | 源码 + Mock 测试 |
| `UI_REALITY_REVIEW.md` | 22 页真实接入、无 mock；报告称 27 页错误 | page↔API 映射、grep 0 命中 |
| `DEFECT_REGISTER.md` | P0=0, P1=2, P2=2, P3=9, INFO=8 | 每项含复现/证据 |
| `OSS020_FINAL_VERDICT.md` | PASS_WITH_RESERVATIONS | 综合依据 |

---

## 3. 关键文件 SHA-256（审计开始 = 审计结束，证明未修改）

| 文件 | SHA-256（完整） |
|---|---|
| `apps/erp_agent_saas/server/src/config.ts` | `B40F1013A0DBD9569A0F1507827A6A305C243CEE3875BBB4A03A22CF1C5B4A98` |
| `apps/erp_agent_saas/server/src/db/seed.ts` | `F4B077CA0A205F8DF41CF9FA01FBEB6E52106F517B660ED25195A5F4968D230B` |
| `apps/erp_agent_saas/server/src/lib/auth.ts` | `C0E09B50F90A60A24FCD1A89D355225AA9CCC811A9874C9DF4F7FC7C94693FA6` |
| `apps/erp_agent_saas/server/src/http.ts` | `8B86CC236240A82CF42D559252EB6521647B3DB0540F40C101A4B340528EFBC5` |
| `apps/erp_agent_saas/server/migrations/002_security.sql` | `1E2A6B5EC2CCEE23297DB4B8D7ECF103BB372684044600A4903D3049188F513F` |
| `apps/erp_agent_saas/server/migrations/001_init.sql` | `24CA442B8ED6A3936341E05EF725C5B65D76C4D38A22710FE4B5225E8370952C` |
| `apps/erp_agent_saas/server/migrations/003_modules.sql` | `A167080998D3F5438A13E8231F636BC87B903292A14FDDF32CA52A20DA89C714` |
| `README.md` | `3A99E942DF0AA2ACD2FE0FC51BB405A633D2BE4F7B0BD276B99A16AD7FF4854C` |
| `CHANGELOG.md` | `AB667B13F48D0AF00CDA83676D4C8E226074777057E81A134E2F7595ACD2F898` |
| `LICENSE` | `AD9AB7611805B87896A2793364799F4548DBC82E3C684CE750C25E211ACC45DA` |
| `SECURITY.md` | `BAB961160B711957071ACF8EAA6B65986133606619BE6B10AF59C675576D5416` |
| `CONTRIBUTING.md` | `547178033B226E90975F49245A850CD1EE969D8D641680869D6CD037CBFC29D4` |
| `.env.example` | `3FE48970F80C3519EBE4E15F48EE40ED7A7E01D3F513F9182184B38885C97FBF` |
| `server/package.json` | `ED59EE195DC9192805CC56018B5E4A38232B8E1049EB56351DD1B08F279B5703` |
| `ui/package.json` | `49F4E9F312CDE8F90A3848E18B60222B0121E1A99F08C7A7E55EEF5094E604E6` |
| `server/package-lock.json` | `C791C2987589BCD3A20908AD559099C382108B380501DCC3C67370AC97A0C9EB` |
| `ui/package-lock.json` | `BE8E3D16719571B4A954CE6E7535465B9F0C71335D1864A0F40A5EABF091C6D9` |

> 上述哈希在审计开始（21:48）与结束（22:05）记录相同；文件 mtime 均早于 21:48。

---

## 4. 时间线

| 时间 | 事件 |
|---|---|
| 21:48:09 | 审计开始；基线、服务状态（API 7852 / UI 10456） |
| 21:48–21:55 | 报告阅读、源码审查、隔离库构建 |
| 21:55–22:02 | 隔离实测（认证/租户/RBAC/审计链/六模块/Agent/Provider） |
| 22:02–22:03 | 独立测试重跑（73 + 111） |
| 22:03–22:05 | 清理隔离实例；写报告 |
| 22:05 | 审计结束（服务未变，DB 未变） |

---

## 5. 证明"原项目未修改"

| 检查 | 结果 |
|---|---|
| 无 Git 仓库（无 `.git`） | 无 Git 写操作发生 |
| 关键源码 SHA-256 前后一致 | 见 §3；mtime 早于审计开始 |
| 真实 DB mtime | `2026-12-14 21:36:42`（审计前），审计后未变 |
| 真实服务 PID | API 7852 / UI 10456（审计前后一致） |
| 隔离测试位置 | `%TEMP%\erp-audit-*`（临时库 + 18901/18902）；已停止并删除 |
| 依赖/配置 | 未安装/未修改（无 `npm install`） |
| 在线调用 | 无（未调用 DeepSeek 真实端点） |
| 唯一项目内写入 | `docs/oss020-verification-001/`（本审计报告目录） |

---

## 6. 未验证 / 不可复现

| 项 | 原因 | 状态 |
|---|---|---|
| E2E 40/40（`e2e-check.mjs`） | 脚本会删真实 DB → 违反审计边界 | **NOT_REPRODUCED** |
| DeepSeek 在线调用 | 无 Key；禁止费用 | **NOT_TESTED** |
| 跨浏览器/压测/视觉回归 | 未做 | NOT_TESTED |

---

## 7. 审计边界声明

本次审计严格遵循任务书 §0.2/§0.3：仅只读检查 + 在系统临时目录/隔离数据库执行测试 + 在 `docs/oss020-verification-001/` 写报告。未修改业务源码/迁移/配置/依赖/数据库/Git，未执行 Git 写操作、部署、在线 API 调用或依赖安装。
