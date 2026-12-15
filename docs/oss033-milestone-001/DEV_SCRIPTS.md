# OSS 0.3.3 — 危险开发脚本治理 / DEV_SCRIPTS

| 字段 | 值 |
|---|---|
| 版本 | 0.3.3 |
| 目录 | `dev-tools/`（**不随 RC 发布**） |
| 测试 | `dev-scripts.test.ts`（6） |

---

## 1. 分类与处理结果

| 脚本（原位置） | 分类 | 处理 | 显式启用 |
|---|---|---|---|
| `ui/scripts/screenshots.mjs` | C+D（连接真实服务且会改 admin 密码） | 移至 `dev-tools/ui/`，默认拒绝 | `--allow-real-service` |
| `ui/scripts/close-check.mjs` | C（连接真实 5180） | 移至 `dev-tools/ui/`，默认拒绝 | `--allow-real-service` |
| `ui/scripts/console-check.mjs` | C（连接真实 5180） | 移至 `dev-tools/ui/`，默认拒绝 | `--allow-real-service` |
| `server/scripts/deepseek-online-check.mjs` | E（真实 API 费用） | 移至 `dev-tools/server/`，默认拒绝 | `--allow-real-api` |
| `server/scripts/agent-llm-e2e-check.mjs` | E（真实 API 费用） | 移至 `dev-tools/server/`，默认拒绝 | `--allow-real-api` |
| `scripts/start-dev.ps1`（根） | C+D（真实库迁移+真实服务） | 移至 `dev-tools/root/`，默认拒绝 | `-AllowRealStack` |
| `scripts/stop-dev.ps1`（根） | C（停止真实服务） | 移至 `dev-tools/root/`，默认拒绝 | `-AllowRealStack` |

默认运行被拒绝（exit code 3）；已实测（`dev-scripts.test.ts` 验证拒绝且不输出密钥）。

## 2. 保留在 app 脚本目录（安全 / 已隔离）

- `apps/erp_agent_saas/ui/scripts/e2e-check.mjs`（隔离 E2E：temp DB + 随机端口 + 独立目录 + 隔离守卫）
- `apps/erp_agent_saas/server/scripts/perf-benchmark.mjs`（隔离 API 基准）
- `apps/erp_agent_saas/ui/scripts/perf-ui.mjs`（隔离页面基准）
- `apps/erp_agent_saas/server/scripts/build.mjs`
- `apps/erp_agent_saas/server/scripts/lib/test-isolation.mjs`

## 3. 发布包规则

- 正式 RC **不包含** `dev-tools/`（打包脚本显式排除）。
- `screenshots.mjs` 等不在 app scripts 目录，因此不会进入 RC。
- `deepseek-online-check.mjs` 默认不执行，且仅在显式 `--allow-real-api` 时运行；Key 仅从 `DEEPSEEK_API_KEY` 读取，不输出/不写文件/不进 RC。

## 4. 测试证据

- `dev-scripts.test.ts`：
  - 危险脚本不在 `apps/*/scripts`（排除于 RC）；
  - 危险脚本在 `dev-tools/` 下；
  - 每个危险脚本含显式 opt-in 守卫；
  - 未传 opt-in 时 real-API 脚本退出码 3 且无密钥输出；
  - 未传 opt-in 时 real-service 脚本退出码 3；
  - 安全测试脚本仍在 app scripts 目录。
