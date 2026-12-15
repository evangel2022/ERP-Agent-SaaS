# OSS 0.3.4 — 开发者指南 / DEVELOPER_GUIDE

| 字段 | 值 |
|---|---|
| 版本 | 0.3.4 |
| Node | ≥ 22.5（`node:sqlite`，无 Docker / 外部 DB / 原生编译） |

---

## 1. 仓库结构

```
apps/erp_agent_saas/
  server/                 Node API + Agent Runtime
    src/                  路由、runtime、auth、audit、db、lib
    migrations/           001..007 编号 SQL
    scripts/              build.mjs、perf-benchmark.mjs、lib/test-isolation.mjs
    src/test/             vitest 测试（隔离 temp DB）
    vitest.config.ts      全局 setup（fail-closed 隔离守卫）
  ui/                     React 19 + Vite UI（23 页）
    scripts/              e2e-check.mjs（隔离 E2E）、perf-ui.mjs
docs/                     里程碑与设计文档
scripts/                  产品脚本：start.ps1 / stop.ps1 / status.ps1 / package-rc.mjs
dev-tools/                仅开发用危险脚本（不随 RC；默认拒绝执行）
release/                  各版本本地 RC 与 SHA-256
```

## 2. 开发命令

```bash
# 后端
cd apps/erp_agent_saas/server
npm install
npx tsc --noEmit -p tsconfig.json
npm test                  # vitest run（隔离 temp DB）
npm run build             # esbuild → dist/index.js
node dist/index.js migrate|seed|start

# 前端
cd apps/erp_agent_saas/ui
npm install
npx tsc --noEmit -p tsconfig.json
npm test
npm run build
```

## 3. 测试隔离（务必遵守）

- 所有测试必须使用系统临时目录中的隔离数据库 + 随机端口。
- 测试文件在**模块顶层 / `beforeAll` 内、项目模块导入之前**设置 `DB_PATH`（见 `supplier-quotes.test.ts`）。
- `vitest.config.ts` 全局 setup + `db/client.ts` 的 `getDb()` 守卫：测试环境指向真实 `server/data` 或非 temp 路径会**抛错拒绝**。
- E2E / perf 脚本导入 `server/scripts/lib/test-isolation.mjs`（同样的策略）。
- 测试前后不得修改真实业务数据库（本里程碑验证文件 size/mtime 不变）。

## 4. 打包与验证

```powershell
# 构建 + 打包（源码 RC + 可运行 deploy 包 + SHA256）
cd E:\AI-SAAS\ERP-Agent-SaaS
node scripts/package-rc.mjs

# 隔离 E2E（Chrome / Edge，可用 E2E_CHROME 指定浏览器）
cd apps\erp_agent_saas\ui
$env:E2E_CHROME = "C:\Program Files\Google\Chrome\Application\chrome.exe"
node scripts\e2e-check.mjs
```

## 5. 危险开发脚本

`dev-tools/` 下脚本默认拒绝执行（exit 3），需显式 `--allow-real-api` / `--allow-real-service` / `-AllowRealStack`。**不进入 RC**。见 `docs/oss033-milestone-001/DEV_SCRIPTS.md`。

## 6. 关键实现位置

| 模块 | 文件 |
|---|---|
| Agent 多轮协议 | `src/agent/llm-protocol.ts`、`src/routes/agent-llm.ts` |
| 审计与完整性 | `src/lib/audit.ts`、`src/lib/audit-integrity.ts`、`src/lib/system-events.ts` |
| 系统事件路由 | `src/routes/system-events.ts` |
| 采购/库存智能 | `src/inventory/*`、`src/routes/inventory-intelligence.ts` |
| 测试隔离 | `src/db/test-isolation.ts`、`src/db/client.ts`、`src/test/vitest.setup.ts` |
| DeepSeek Provider | `src/llm/deepseek.ts`、`src/llm/types.ts` |

## 7. 约束

- 禁止 Codex；禁止 Git 写操作（除非用户明确授权）；禁止真实 DeepSeek 调用除非单独授权。
- 不得修改真实业务数据库；不得在真实数据库上跑测试/迁移。
- 真实 DeepSeek 调用上限：本次 0 次。
