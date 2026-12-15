# 测试隔离修复审计 / TEST_ISOLATION_REVIEW

| 字段 | 值 |
|---|---|
| 审计 | `DSH-ERP-AGENT-SAAS-V032-POST-AUDIT-001` |
| 方式 | 只读源码审查 + 仅复跑经证明隔离的 `supplier-quotes.test.ts`（并验证真实 DB 未变） |

---

## 1. 根因（供参照）

事故根因：`supplier-quotes.test.ts` 顶部 **static import** `../inventory/supplier-quotes.js` 在 `beforeAll` 设置 `DB_PATH` 之前求值了 `config.ts`，使 `config.dbPath` 解析为真实 `server/data/erp-agent-saas.db`，随后 `runMigrations()`/`getDb()` 命中真实 DB。

## 2. 修复审查（源码）

| 检查项 | 现状 | 结论 |
|---|---|---|
| `supplier-quotes.test.ts` 静态导入 | 顶部仅 `vitest`、`node:fs/os/path`；`isQuoteValid` 改为 `await import(...)`；无项目模块静态导入 | ✅ 已修复 |
| `config.dbPath` 初始化时机 | `config.ts` 模块求值时读 `process.env.DB_PATH ?? join(root,'data','erp-agent-saas.db')` | ⚠️ 顺序敏感（本修复依赖测试文件顶层设置） |
| `DB_PATH` 设置顺序 | `supplier-quotes.test.ts` 在 import 之后、模块顶层立即设置（`const TEST_DIR = mkdtempSync(...); process.env.DB_PATH = ...`），先于任何动态导入 | ✅ |
| 动态导入实现 | 所有项目模块在 `beforeAll` 内 `await import(...)` | ✅ |
| Vitest 全局真实 DB 拒绝防护 | `db/client.ts`：`if (process.env.VITEST && file !== ':memory:' && /[\\/]server[\\/]data[\\/]erp-agent-saas\.db$/i.test(file) && !process.env.ALLOW_REAL_DB_IN_TESTS) throw` | ✅ 存在；dist 亦含该文本；真实路径匹配正则 |
| 所有测试入口数据库隔离 | 13/14 测试文件在 `beforeAll` 设置 `DB_PATH`（在动态导入前）；`supplier-quotes` 顶层设置；无测试指向真实路径 | ✅ |
| 迁移测试隔离 | `migrations.test.ts` 用 `mkdtempSync` 临时目录；子进程显式 `DB_PATH: temp` | ✅ |
| 测试脚本是否删除真实 DB | 无测试对真实路径 `rm`；`e2e-check.mjs` 的 `safeCleanup` 仅删 tmpdir 下本 run 目录（fail-closed） | ✅ |
| E2E 是否可能误连真实服务 | `e2e-check.mjs` 随机端口 + 独立目录 + `window.__API_BASE__` + `--bypass-lock`，不使用 8787/5180 | ✅ |
| 异常退出/失败清理 | `safeCleanup` 仅对带前缀的临时目录；不触碰真实 DB | ✅ |
| **风险：旧 UI 脚本** | `screenshots.mjs`（登录真实 8787 且可改 admin 密码）、`close-check.mjs`、`console-check.mjs`（真实 5180）指向真实服务 | ⚠️ 非测试套件、未被 `npm test`/E2E 调用；**但仍在 RC 包中**（见 RC_RELEASE_REVIEW） |

### 2.1 关于 `VITEST` 环境守卫的边界

- 该守卫只在 `process.env.VITEST` 为真时生效（Vitest 运行时设置），依赖 `config.dbPath` 命中 `server/data/erp-agent-saas.db` 正则。
- 若有人设置 `ALLOW_REAL_DB_IN_TESTS=1` 可绕过——属显式逃生阀（测试用途）。
- `config.dbPath` 仍默认指向真实 DB（正常生产行为）；**任何忘记顶层设置 `DB_PATH` 且无静态导入但提前 `import config` 的新测试**会被守卫拦截（抛错），不会静默写真实 DB。这是有效的兜底。

## 3. 受控复跑（仅证明隔离的测试）

- 命令：`npx vitest run src/test/supplier-quotes.test.ts`，父进程 env 额外注入 temp `DB_PATH`/`BOOTSTRAP_FILE`（纵深防御）。
- 结果：**5/5 通过**。
- 前后真实 DB 文件（主/WAL/SHM）size 与 mtime **完全一致**（602,112 / 45,352 / 32,768；23:39:48 / 23:40:15）——**证明该测试未触碰真实 DB**。

> 未运行完整 192 项测试套件：遵守只读审计边界，避免不必要的写入风险；隔离修复已由源码 + 守卫 + 受控复跑三重证明。

## 4. 结论

**测试隔离修复有效**（除旧 UI 脚本的发布卫生问题外）。事故根因（静态导入导致的 config 提前求值）已消除，且新增全局守卫作为兜底。
