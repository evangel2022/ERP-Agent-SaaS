# OSS 0.3.3 — 数据库与测试隔离 / TEST_ISOLATION

| 字段 | 值 |
|---|---|
| 版本 | 0.3.3 |
| 代码 | `server/src/db/test-isolation.ts`、`db/client.ts`、`vitest.config.ts`、`src/test/vitest.setup.ts`、`server/scripts/lib/test-isolation.mjs` |
| 测试 | `test-isolation.test.ts`（13，含 A–H）；E2E 隔离检查（59 项中） |

---

## 1. 根因回顾（v0.3.2 事故）

`supplier-quotes.test.ts` 顶部 static import 在 `beforeAll` 设置 `DB_PATH` 之前求值 `config.ts`，导致 `config.dbPath` 指向真实 `server/data/erp-agent-saas.db`。v0.3.2 已修复该文件并加局部守卫；0.3.3 将其**集中化、覆盖全部测试入口**。

## 2. 集中式策略（fail-closed）

`server/src/db/test-isolation.ts`：

- `isTestEnvironment()`：`VITEST=true/1` 或 `ERP_TEST_MODE=1`。
- `checkTestDatabaseIsolation()`：
  - 测试环境未设置 `DB_PATH` → 拒绝；
  - `DB_PATH` 指向 `server/data` 或 `erp-agent-saas.db` → 拒绝；
  - `DB_PATH` 不在系统临时目录内 → 拒绝；
  - `:memory:` 允许。
- `checkTestPort()`：测试环境拒绝 8787 / 5180。
- `assertTestBaseUrl()`：测试环境拒绝 `127.0.0.1:8787|5180` / `localhost:8787|5180`。
- 非测试环境不受影响（正常 dev/prod 行为不变）。

## 3. 入口接入（统一策略）

| 入口 | 接入方式 |
|---|---|
| `db/client.ts getDb()` | 打开 DB 前调用 `assertTestDatabaseIsolation`（Vitest 与 `ERP_TEST_MODE` 均生效） |
| Vitest | `vitest.config.ts` 的 `globalSetup: src/test/vitest.setup.ts`，最早 fail-closed |
| `ui/scripts/e2e-check.mjs` | 导入 `server/scripts/lib/test-isolation.mjs`，`guardScriptDatabase(DB_PATH)` + `guardScriptPort(...)`，子进程 env `ERP_TEST_MODE=1` |
| `server/scripts/perf-benchmark.mjs` | 同上（temp DB + 随机端口 + `ERP_TEST_MODE=1`） |
| `ui/scripts/perf-ui.mjs` | 同上 |
| `migrations.test.ts` | 子进程 env `DB_PATH: temp`，`mkdtemp` 临时目录 |
| 其他 `src/test/*.test.ts` | 在 `beforeAll`/顶层设置 temp `DB_PATH` 后再动态导入；无静态项目导入拉 `config`（`deepseek.test.ts` 仅静态导入 `llm/*`） |
| 危险开发脚本 | 迁移至 `dev-tools/` 且默认拒绝（见 `DEV_SCRIPTS.md`） |

## 4. 负向验证（A–H，实际断言）

| 用例 | 结果 |
|---|---|
| A. 隔离 temp 路径 → 允许 | ✅ |
| B. 指向真实 DB → 拒绝 | ✅ |
| C. `DB_PATH` 未设置 → 拒绝 | ✅ |
| D. 指向项目真实 `server/data` 目录（任意文件）→ 拒绝 | ✅ |
| E. `DB_PATH` 晚于 db 模块加载 → 由 `getDb()` 守卫拒绝（策略级证明） | ✅ |
| F. 测试套件 DB 隔离（运行中 `DB_PATH` 非真实路径；真实路径被拒绝） | ✅ |
| G. 并行测试文件各自独立 temp DB | ✅ |
| H. 旧开发脚本无法误操作真实服务（默认拒绝） | ✅（`dev-scripts.test.ts`） |

## 5. 真实 DB 保护

- 本次未对真实 DB 做任何写操作（未迁移、未 seed、未写审计）。真实 DB 文件 size/mtime 与基线一致（验证见 milestone summary）。
- 测试若误指真实 DB：`getDb()` 在测试环境直接抛错（fail-closed），不会自动回退/自动备份/自动删除。
