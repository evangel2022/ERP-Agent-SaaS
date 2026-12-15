# dev-tools/ — 仅开发环境使用的脚本（不随 RC 发布）

这些脚本**不进入** `release/ERP-Agent-SaaS-v0.3.x-rc.tar.gz`，因为：
- 会连接开发者本机**真实服务**（127.0.0.1:8787 / 5180）；或
- 会**修改真实用户/管理员数据**（如改 admin 密码）；或
- 会产生**真实 DeepSeek API 费用**。

默认执行会被拒绝（exit code 3），必须显式传入对应 flag 才允许运行。

| 脚本 | 分类 | 默认行为 | 显式启用 |
|---|---|---|---|
| `server/deepseek-online-check.mjs` | E：产生真实 API 费用 | 拒绝 | `--allow-real-api` |
| `server/agent-llm-e2e-check.mjs` | E：产生真实 API 费用 | 拒绝 | `--allow-real-api` |
| `ui/screenshots.mjs` | C+D：连接真实服务并会改 admin 密码 | 拒绝 | `--allow-real-service` |
| `ui/close-check.mjs` | C：连接真实服务 5180 | 拒绝 | `--allow-real-service` |
| `ui/console-check.mjs` | C：连接真实服务 5180 | 拒绝 | `--allow-real-service` |
| `root/start-dev.ps1` | C+D：对真实 DB 执行 migrate/seed 并启动真实服务 | 拒绝 | `-AllowRealStack` |
| `root/stop-dev.ps1` | C：停止真实服务 | 拒绝 | `-AllowRealStack` |

安全要求（必须遵守）：
- `DEEPSEEK_API_KEY` 是唯一 Key 来源；不得打印、写文件、写日志、进浏览器/RC。
- 真实 API 调用必须单独授权；默认不运行。
- 不要在真实业务数据库上运行任何迁移/写入；`screenshots.mjs` 访问真实服务可能写入 `sessions`/`login_attempts` 审计记录。

测试用（安全、已隔离）的脚本仍在：
- `apps/erp_agent_saas/ui/scripts/e2e-check.mjs`（隔离 E2E：临时 DB + 随机端口 + 独立目录）
- `apps/erp_agent_saas/server/scripts/perf-benchmark.mjs`（隔离 API 基准）
- `apps/erp_agent_saas/ui/scripts/perf-ui.mjs`（隔离页面加载基准）
- `apps/erp_agent_saas/server/scripts/build.mjs`
- `apps/erp_agent_saas/server/scripts/lib/test-isolation.mjs`（集中隔离守卫，Node 脚本共享）

