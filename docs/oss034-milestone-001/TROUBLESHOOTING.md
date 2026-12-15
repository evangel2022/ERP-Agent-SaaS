# OSS 0.3.4 — 故障排查指南 / TROUBLESHOOTING

| 字段 | 值 |
|---|---|
| 版本 | 0.3.4 |
| 健康检查 | `GET http://127.0.0.1:8787/api/health`（公开，返回 `ok`、`version`） |

---

## 1. 启动前/启动中问题

| 现象 | 原因 | 处理 |
|---|---|---|
| `Node.js >= 22.5 required` | Node 版本过低 | 升级 Node（`node -v`）；本项目使用内置 `node:sqlite` |
| `port 8787 is already in use by PID ...` | 端口被其他进程占用（可能是旧服务） | 换端口：`.\scripts\start.ps1 -ApiPort 8888 -UiPort 5280`。脚本不会杀占用者 |
| `API already running on 8787` | 本产品已在运行 | 直接访问 UI；脚本不会重复构建/迁移 |
| `npm install` 卡住/失败 | 无网络或代理 | 检查网络；或按 `OFFLINE_DEPLOYMENT.md` 预置依赖 |
| `npm install` 提示 `install-scripts ... esbuild postinstall` | npm 新版本对 install scripts 的提示 | 属提示；如构建失败执行 `npm install-scripts approve esbuild`（或按 npm 提示）；本机实测构建正常 |
| `production credential guard failed` | `DEPLOYMENT_MODE=production` 且仍用默认口令 | 设置强 `ADMIN_PASSWORD`/`DEMO_PASSWORD` 或 `SEED_DEMO_USERS=0` |
| `Refusing to open the real server/data database during a test run` | 测试环境误指真实 DB | 这是**预期保护**：测试必须设置隔离 `DB_PATH`（位于系统临时目录） |

## 2. 运行期问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 页面显示版本但登录失败 | 口令错误 / 被限流（429） | 使用演示口令或你设置的 `ADMIN_PASSWORD`；被限流请等待 |
| LLM 分析提示「未配置」 | 未设置 `DEEPSEEK_API_KEY` 或 `LLM_PROVIDER=none` | 属诚实降级（不伪造）；需要时设置环境变量后重启服务 |
| LLM 分析报 `TIMEOUT/SERVER/BAD_REQUEST` | 网络/额度/配置 | 检查网络与 Key 状态；不要循环重试 |
| 审批后无法执行 | 草稿参数变更使审批失效 / 审批被驳回 / 过期 | 重新提交审批 |
| 审计页显示 `HISTORY_UNKNOWN` | 无历史基线或存在恢复/异常事件 | 属正常保守语义；`CHAIN_VALID` 与 `HISTORY_UNKNOWN` 可并存 |
| UI 无数据/401 | 未登录或 token 过期 | 重新登录；`logout-all` 后旧 token 失效 |
| 数据库被锁 `database is locked` | 其他进程占用 | 关闭冲突进程；`stop.ps1` 仅停本脚本启动的进程 |

## 3. 停止/残留进程

- `.\scripts\stop.ps1` 只停止 `.runtime/*.pid` 记录且命令行匹配的进程（`dist/index.js` / vite preview）。
- 若手动启动过服务，请自行结束；脚本不会按端口杀进程。
- 查看端口占用：`Get-NetTCPConnection -State Listen -LocalPort 8787`。

## 4. 日志位置

- `start.ps1` 启动的进程日志：`.runtime/api.log`、`api.err.log`、`ui.log`、`ui.err.log`。
- 不包含 API Key（代码对密钥脱敏）。

## 5. 数据恢复 / 重置

见 `BACKUP_RESTORE.md`。**不要**对真实数据库执行测试/清理；如需重来，使用 `-DbPath` 隔离数据库试运行。

## 6. 获取帮助

先看：`QUICKSTART.md`、`DEPLOYMENT_SECURITY.md`、`OFFLINE_DEPLOYMENT.md`、`docs/oss033-milestone-001/TEST_ISOLATION.md`。
