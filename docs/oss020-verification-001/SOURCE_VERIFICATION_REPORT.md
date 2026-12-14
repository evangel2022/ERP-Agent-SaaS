# OSS 0.2.0 — 独立源码验收报告 / SOURCE_VERIFICATION_REPORT

| 字段 | 值 |
|---|---|
| 审计编号 | `OSS020-VERIFICATION-001` |
| 审计日期 | 2026-12-14 21:48 – 22:05 CST |
| 被审版本 | OSS 0.2.0（声称） |
| 执行引擎 | DeepSeek Harness（DSH） |
| 审计类型 | 独立只读源码验收（不修复） |
| **最终裁决** | **PASS_WITH_RESERVATIONS**（详见 `OSS020_FINAL_VERDICT.md`） |

---

## 1. 项目基线

| 项 | 值 |
|---|---|
| 项目目录 | `E:\AI-SAAS\ERP-Agent-SaaS` |
| Git | **无 `.git` 目录**（非 Git 仓库，无分支/HEAD 可记录） |
| 工作区 | 无版本控制，无法用 `git status` 判断干净与否 |
| 版本号（声称） | 0.2.0（`/api/health` 返回 `version:"0.2.0"`） |
| 版本号（实际包） | **`server/package.json` = 0.1.0、`ui/package.json` = 0.1.0** ← 与 0.2.0 不一致 |
| Node | v26.13.0 |
| npm | 11.20.0 |
| 操作系统 | Windows 11 企业版 10.0.26300 |
| 运行中服务 | API `127.0.0.1:8787`（PID 7852）、UI 预览 `127.0.0.1:5180`（PID 10456） |

> **发现（P3，文档/元数据）**：`package.json` 版本仍为 `0.1.0`，而 MITM `CHANGELOG`、`/api/health`、`/api/meta` 均声称 `0.2.0`。未见 0.2.0 发布时同步版本号。

---

## 2. 原始报告清单

`docs/oss020/` 下 10 份原始报告全部存在：

| 文件 | 大小 | 存在 |
|---|---:|---|
| `BASELINE_AUDIT.md` | 8626 | ✅ |
| `MILESTONE_SUMMARY.md` | 6840 | ✅ |
| `SECURITY_AUDIT.md` | 8653 | ✅ |
| `SECURITY_GUIDE.md` | 3866 | ✅ |
| `TEST_REPORT.md` | 7935 | ✅ |
| `UI_FUNCTION_MATRIX.md` | 9046 | ✅ |
| `RELEASE_CANDIDATE_CHECKLIST.md` | 4182 | ✅ |
| `AGENT_RUNTIME.md` | 4461 | ✅ |
| `DEEPSEEK_PROVIDER.md` | 4384 | ✅ |
| `INSTALL_UPGRADE.md` | 4255 | ✅ |

根目录文件：`README.md`(9588)、`CHANGELOG.md`(7173)、`LICENSE`(1084, MIT)、`SECURITY.md`(1889)、`CONTRIBUTING.md`(1776)、`.env.example`(2492)。

迁移：`001_init.sql`(8921)、`002_security.sql`(1175)、`003_modules.sql`(6070)。

---

## 3. 关键文件 SHA-256（审计基线）

| 文件 | SHA-256（前 16 位） | 备注 |
|---|---|---|
| `README.md` | `3A99E942DF0AA2AC…` | |
| `CHANGELOG.md` | `AB667B13F48D0AF0…` | |
| `LICENSE` | `AD9AB7611805B878…` | MIT |
| `SECURITY.md` | `BAB961160B711957…` | |
| `CONTRIBUTING.md` | `547178033B226E90…` | |
| `.env.example` | `3FE48970F80C3519…` | |
| `server/package.json` | `ED59EE195DC91928…` | 版本 0.1.0 |
| `server/package-lock.json` | `C791C2987589BCD3…` | |
| `ui/package.json` | `49F4E9F312CDE8F9…` | 版本 0.1.0 |
| `ui/package-lock.json` | `BE8E3D16719571B4…` | |
| `migrations/001_init.sql` | `24CA442B8ED6A393…` | |
| `migrations/002_security.sql` | `1E2A6B5EC2CCEE23…` | |
| `migrations/003_modules.sql` | `A167080998D3F543…` | |

完整哈希见 `EVIDENCE_INDEX.md`。

---

## 4. 源码目录与审查范围

| 层 | 文件数 | 审查 |
|---|---:|---|
| `server/src/routes/*` | 18 文件（107 路由声明） | ✅ 全量枚举 |
| `server/src/agent/*` | 3（tools/runtime/copilot） | ✅ |
| `server/src/lib/*` | 6（auth/audit/validate/util/errors/log） | ✅ |
| `server/src/llm/*` | 2（types/deepseek） | ✅ |
| `server/src/db/*` | 3（client/migrate/seed） | ✅ |
| `server/src/*.ts` | 4（config/http/index + 1） | ✅ |
| `server/src/test/*` | 5 个测试文件 | ✅ 重跑 |
| `ui/src/pages/*` | 11 tsx | ✅ API 映射 |
| `ui/src/lib/*` | api/http/copilot/nav/theme/floatingPosition/viewTypes | ✅ |
| `ui/scripts/*` | e2e-check / screenshots / close-check / console-check | ✅ 只读检查 |
| `migrations/*` | 3 | ✅ SQL 计数 + 隔离库执行 |

---

## 5. 报告与源码一致性核对（关键结论）

| 报告声明 | 源码/实测 | 一致？ |
|---|---|---|
| "彻底移除默认密码，强制改密"（MILESTONE_SUMMARY L15） | 默认 `admin12345`/`demo12345` 仍有效；`must_change_password` 默认 0 | ❌ **不一致**（见下方矛盾结论） |
| "无默认密码、强制改密"（MILESTONE_SUMMARY L25） | 同上 | ❌ |
| "强制改密是可选"（SECURITY_AUDIT L18） | ✅ 正确（`FORCE_PASSWORD_CHANGE` 默认 0） | ✅ |
| "旧默认密码 401"（TEST_REPORT L34） | 仅在测试注入新密码时成立；默认安装 401 不成立 | ❌ 误导 |
| 数据表"22 → 28（+6）"（MILESTONE_SUMMARY L96） | 实际 **38 表**（22+3+13） | ❌ |
| "页面总数：27"（UI_FUNCTION_MATRIX L9） | 实际 **22 个页面**（21 + 通知中心） | ❌ |
| "后端 73/73" | ✅ 独立重跑 73/73 | ✅ |
| "UI 111/111" | ✅ 独立重跑 111/111 | ✅ |
| "E2E 40/40" | 脚本会删除真实 data 目录 → **不可安全重跑**，判 NOT_REPRODUCED | ⚠️ |
| "DeepSeek 在线 NOT_TESTED" | ✅ 如实 | ✅ |
| "审计链可检测篡改/截断" | ✅ 7 场景均检出（见 SECURITY_FINDINGS） | ✅ |
| "RBAC 每请求校验" | ⚠️ router 不执行 `route.perm`，依赖 handler | ⚠️ 部分 |
| "`.env` 不提交/凭据安全" | ✅ bootstrap 文件在 gitignore | ✅ |

---

## 6. 核心实现核查摘要

1. **认证**：`scrypt` 哈希、opaque token 存 sha256、`sessions` 表、7 天过期、`logout`/`logout-all`/`refresh` 均真实存在（`lib/auth.ts`）。强制改密机制存在但**默认不启用**。
2. **多租户**：所有业务查询带 `tenant_id`；跨租户 id 访问统一 404（实测）。独立实例验证通过（见 `SECURITY_FINDINGS.md`）。
3. **审计链**：`audit_events` + `audit_state` 锚点（`head_hash`/`event_count`）；篡改/截断/重排均检出；`AUDIT_SECRET` 未配置时存在"整链重算不可检测"边界（源码 + 实测确认，报告已如实披露）。
4. **六模块**：生产（BOM/工单/工序/领料/完工，含事务+CAS，缺料/重复 409）；HR（`requireHrAccess` 全覆盖，无工资/银行字段）；财务报表（真实 SQL 聚合 + 口径说明；简化口径如实标注，无退款/贷项模型）；自动化（触发/动作白名单 + 幂等 + 禁用工具 400）；通知（持久化 + 租户/用户范围）；搜索（租户+权限过滤 + LIKE 转义）。
5. **Agent**：12 工具、JSON schema 校验、`FORBIDDEN_CAPABILITIES` 在 `evaluatePolicy` 前判定、审批绑定 `tool + args_digest`（`consumeApproval` 一次性 + 校验）、步骤级幂等 `findExecutedToolCall`、启动恢复 `recoverInterruptedRuns`。
6. **DeepSeek Provider**：真实 `fetch` + `Authorization: Bearer <key>` + `AbortController` 超时 + 指数退避重试 + `Retry-After` + 错误分类 + 用量环。API Key 从不入日志/响应（`llmStatus` 无 key）。`/api/ai/analyze` 未配置时降级为规则型并带回 `llmError:"CONFIG"`。
7. **UI**：`lib/mock.ts` 已删除；11 个 page 文件全部调用真实 `api.ts` 客户端；无 `演示数据`/`演示模式` 残留；`setTimeout` 仅用于 4.2s 清 banner，任务推进靠服务端 tick + 轮询。

---

## 7. 构建与运行基线

- TypeScript：server 0 错误、ui 0 错误（独立重跑）。
- 构建：`dist/index.js` 存在；`dist/assets` 存在。
- 服务：真实 API health ok（version 0.2.0）；UI 预览 HTTP 200。
- 实测中未使用任何真实凭据/API Key；未执行在线 LLM 调用。

---

## 8. 结论

OSS 0.2.0 的**核心实现（认证机制、多租户、RBAC、审计链、六模块、Agent、Provider、UI 接线）在源码层面真实存在且大部分经实测验证**。

但**存在多处报告与源码不一致**（默认凭据、强制改密、表数量、页面数量），以及一处 router 级 `perm` 未执行、一处工单取消不恢复已领料库存。详见 `DEFECT_REGISTER.md` 与 `OSS020_FINAL_VERDICT.md`。
