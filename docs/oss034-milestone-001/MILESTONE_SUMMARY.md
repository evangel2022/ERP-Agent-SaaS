# OSS 0.3.4 — 里程碑验收报告 / MILESTONE_SUMMARY

| 字段 | 值 |
|---|---|
| 任务 | `DSH-ERP-SaaS-v0.3.4 — Release Candidate Qualification & Distribution` |
| 日期 | 2026-12-15 |
| 基线 | v0.3.3（Git HEAD `0ccbe60`，tag `v0.2.1`，v0.3.x 未提交）；v0.3.3 RC `5256EE45…AEE2` 保留 |
| 最终版本 | **0.3.4** |
| 执行引擎 | DeepSeek Harness（DSH）；未使用 Codex |
| **真实 DeepSeek API 调用** | **0 次（上限 0）** |
| 费用 | **无新增** |
| 真实业务数据库 | **未修改**（文件 size/mtime 与基线一致） |
| **最终裁决** | **PASS_WITH_RESERVATIONS** |

---

## 1. 结论

v0.3.3 工程 RC 已提升为具备可验证安装、启动、运行、升级、交付和分发能力的 **v0.3.4 RC**：
- 新增可复现打包脚本与 Windows 11 一键启停/状态脚本（安全：不杀端口占用者、不重复迁移、只停自己启动的进程）。
- 独立临时目录**全新安装**验证通过（npm install → 构建 → migrate → seed → 启动 → health/登录/退出 → 生产守卫）。
- **升级验证**通过：v0.2.1 备份副本 38 表 → 43 表（001–003 → 001–007），数据保留、幂等；0.1.0→0.3.4 由 `migrations.test.ts` 覆盖；迁移失败回滚测试通过。
- 交付物：源码发行包 + 可运行部署包（预构建 dist）+ SHA-256 + 安装/启动/停止脚本 + 环境变量示例 + 初始化/迁移/健康检查/故障排查文档。
- 文档：快速安装、首次登录、功能与 Agent/审批、备份恢复、部署安全、升级指南、故障排查、开发者指南、离线部署评估。
- 回归：后端 235、UI 121、隔离 E2E 59（Chrome+Edge）；tsc 0 错误；构建通过；RC 内容审查通过（无敏感/无 DB/无 dev-tools）。

**保留事项**：见 §12。

---

## 2. A. 发行源码审查

| 检查 | 结果 |
|---|---|
| server 运行时依赖 | **无**（仅 Node 内置模块：`node:sqlite`/`node:http`/`node:crypto` 等） |
| ui 运行时依赖 | react 19.3.1 (MIT)、react-dom (MIT)、lucide-react (ISC)、scheduler (MIT) |
| devDependencies | typescript/esbuild/vite/vitest/@testing-library/jsdom 等 |
| LICENSE | Apache-2.0（`LICENSE` 存在；两份 package.json 均声明 Apache-2.0） |
| 第三方声明 | 新增 `THIRD_PARTY_NOTICES.md`（运行时依赖许可与版本）；已纳入 RC |
| npm 安装脚本 | 无项目自定义 `preinstall/postinstall/prepare`；esbuild 的 postinstall 为可选二进制（npm 新版本会提示，实测构建正常） |
| 运行时要求 | Node ≥ 22.5（`engines` 声明；内置 node:sqlite） |
| 生产/开发构建边界 | server：esbuild 打包为 `dist/index.js`（源码不含 dist）；ui：`tsc -b && vite build` → `ui/dist` |
| 敏感信息扫描 | 0 处 `sk-…`/私钥/AWS key；无 `.env` 入库（`.env.example` 为模板） |
| 数据库/备份泄漏 | **RC 排除** `*.db*`、`bootstrap-credentials`；仓库中存在真实 DB 与备份（未纳入 RC） |
| 开发工具泄漏 | **RC 排除** `dev-tools/`（v0.3.3 已移出） |
| 发现项：仓库内遗留 `deploy/compose/.env` | **不在 RC**（标签「PROJECT-LOCAL, NOT FOR PRODUCTION」，含测试用凭据；未跟踪；未修改、未删除）；建议用户后续清理或确认其归属 |

**修复/核实**：`package-rc.mjs` 修复了嵌套 `node_modules` 目录排除（曾导致 2 个空 `node_modules` 目录进入首次打包；已修正并重打包验证 0 个）；文档子集化（排除历史大截图/oss020.zip，避免 RC 膨胀到 13MB → 0.5MB）。

## 3. B. 全新安装验证（独立临时目录 + 隔离 DB）

从 **源码 RC 包**解压到 `%TEMP%\v034-fresh-*`，执行：
1. `npm install`（server + ui）→ ✅（89 包；esbuild 可选二进制已安装）
2. `npm run build`（server → dist/index.js 404.7kb；ui → built）→ ✅
3. 使用临时 `DB_PATH` 执行 `migrate` + `seed` → ✅ 43 表 / 001–007 / 8 用户
4. 随机端口启动 → `/api/health` `ok=true, version=0.3.4` → ✅
5. 登录 `admin@northwind.local / admin12345` → ✅ 角色 admin；`/api/products` 6 个 → ✅；`logout` ok → ✅
6. 生产守卫：`DEPLOYMENT_MODE=production` 无强凭据 → 启动失败（exit 1，拒绝默认口令）→ ✅

## 4. C. 升级验证（隔离 DB）

- **v0.2.1 备份副本 → v0.3.4**：38 表 / 001–003 / users 8 / customers 7 / audit 7 → 43 表 / 001–007，数据保留；再次 `migrate` 幂等无变化 → ✅
- **0.1.0 → 0.3.4**：`migrations.test.ts`（用户 id/hash/角色保留）→ ✅
- **迁移失败处理**：新增 `migration-failure.test.ts` —— 失败迁移回滚（无部分表、不记录已应用），修正后仅补跑失败项 → ✅
- 全程使用隔离临时 DB；真实 DB 未迁移/未修改。

## 5. D/E. 可运行交付包 + 一键启停（Windows 11）

### 交付物
| 交付物 | 路径 |
|---|---|
| 源码发行包 | `release/ERP-Agent-SaaS-v0.3.4-rc.tar.gz` |
| 可运行部署包（含预构建 dist） | `release/ERP-Agent-SaaS-v0.3.4-deploy.tar.gz` |
| SHA-256 校验 | `release/SHA256SUMS-v0.3.4.txt` |
| 一键启动 / 停止 / 状态 | `scripts/start.ps1` / `stop.ps1` / `status.ps1` |
| 可复现打包脚本 | `scripts/package-rc.mjs` |
| 环境变量示例 | `.env.example` |
| 安装/升级/初始化/迁移 | `docs/oss034-milestone-001/QUICKSTART.md`、`INSTALL_UPGRADE`（见 README） |
| 健康检查/故障排查 | `docs/oss034-milestone-001/TROUBLESHOOTING.md`、`DEPLOYMENT_SECURITY.md` |

### 启停验证（隔离环境）
| 场景 | 结果 |
|---|---|
| 端口被其它进程占用 | `start.ps1` 拒绝并给出 PID，不杀进程（`Stop-Process` 不在 start.ps1 中）→ ✅ |
| 本产品已在 8787/5180 运行（既有实例 PID 24224/10456，v0.3.1） | `start.ps1` 检测到并提示已在运行，**不重建/不迁移**，退出 0；真实 DB 未变 → ✅ |
| 随机端口 + `-DbPath` 临时 DB 启动 | 成功：构建→迁移→启动→health ok version 0.3.4→UI 200 → ✅ |
| `-ApiPort/-UiPort` 自定义端口 | ✅ |
| `stop.ps1` | 仅停 `.runtime/*.pid` 记录且命令行匹配的 2 个进程；真实 8787/5180 未动 → ✅ |
| `status.ps1` | 显示端口/PID/health/version → ✅ |

> 既有 v0.2.1/v0.3.1 运行服务（PID 24224/10456）全程未停止、未替换。

## 6. F. 用户文档

新增（`docs/oss034-milestone-001/`）：
- `QUICKSTART.md` 快速安装
- `FIRST_LOGIN.md` 首次登录
- `FEATURES_AND_AGENT.md` 功能说明 + Agent 使用与审批
- `BACKUP_RESTORE.md` 数据备份与恢复
- `OFFLINE_DEPLOYMENT.md` 离线部署评估
- `TROUBLESHOOTING.md` 故障排查
- `DEVELOPER_GUIDE.md` 开发者指南
- 部署安全：`docs/oss033-milestone-001/DEPLOYMENT_SECURITY.md`（v0.3.4 沿用，生产 NOT_READY）
- README 更新（中文/英文快速开始改用 `scripts/start.ps1`/`stop.ps1`/`status.ps1`；版本 0.3.4；v0.3.4 新增；文档链接）
- CHANGELOG、SECURITY 更新

## 7. G. 离线部署评估

| 场景 | 状态 |
|---|---|
| 运行期完全离线 | ✅ 支持（`LLM_PROVIDER=none` 默认；无外部请求/遥测/自动更新） |
| 局域网部署 | ✅ 有前提（需自行加 HTTPS/访问控制） |
| 安装期离线 | ⚠️ 可行（需预置 `node_modules` / npm cache；已提供 `-NoBuild` 与 deploy 包预构建 dist） |
| 需要外网的功能 | 仅配置 `DEEPSEEK_API_KEY` 后的 LLM 调用（其余功能离线） |
| 未实现 | 未内建离线安装器；未做无网 `npm ci --offline` 实测（限制已记录） |

## 8. H. 最终质量验证

| 项 | 结果 |
|---|---|
| 后端 tsc | ✅ 0 错误 |
| 后端测试 | ✅ **235 / 235**（19 文件；新增 migration-failure 1、delivery-scripts 5） |
| UI tsc | ✅ 0 错误 |
| UI 测试 | ✅ **121 / 121**（7 文件；新增登录版本显示 1） |
| 隔离 E2E（Chrome） | ✅ **59 / 59**，0 console 错误 |
| 隔离 E2E（Edge） | ✅ **59 / 59**，0 console 错误 |
| 前后端生产构建 | ✅ |
| 全新安装验证 | ✅（§3） |
| 升级验证 | ✅（§4） |
| 启停验证 | ✅（§5） |
| 发行包内容审查 | ✅ 无 `node_modules`/`dist`（源码包）/`dev-tools`/DB/`.env`/密钥；0 敏感命中 |
| SHA-256 完整性 | ✅ 见 §10 |
| 真实 DB 指纹 | ✅ 与基线一致（未修改） |
| 真实 DeepSeek | ✅ 0 次 |

## 9. 数据库安全要求（遵守情况）

- 所有测试使用独立临时 DB + 随机端口；集中式 fail-closed 守卫（v0.3.3 起）继续生效。
- 测试前后真实 DB 文件指纹（size/mtime）一致；未发现误写。
- 安装/升级/启停验证一律使用 `%TEMP%` 临时目录与临时 DB（`-DbPath`）。
- 未对真实数据库执行迁移/清理/重置。

## 10. I. 最终发行候选版本

| 项 | 源码发行包 | 可运行部署包 |
|---|---|---|
| 文件 | `release/ERP-Agent-SaaS-v0.3.4-rc.tar.gz` | `release/ERP-Agent-SaaS-v0.3.4-deploy.tar.gz` |
| 大小 | 见 `SHA256SUMS-v0.3.4.txt` | 见 `SHA256SUMS-v0.3.4.txt` |
| 文件数 | 见 package-rc 输出 | 见 package-rc 输出 |
| 内容 | 源码、迁移 001–007、LICENSE、README、CHANGELOG、SECURITY、THIRD_PARTY_NOTICES、docs（oss030–oss034）、scripts（start/stop/status/package-rc） | 源码 RC + 预构建 `server/dist`、`ui/dist` |
| 排除 | node_modules / dist（源码包）/ dev-tools / `.runtime` / release / DB / `.env` / 备份 / 密钥 | 同左（仅额外含 dist） |
| 保留 | v0.3.0–v0.3.3 RC 未覆盖未删除 | — |

SHA-256（`release/SHA256SUMS-v0.3.4.txt`）：

| 文件 | 大小 (bytes) | 文件数 | SHA-256 |
|---|---:|---:|---|
| `ERP-Agent-SaaS-v0.3.4-rc.tar.gz` | 1,745,564 | 212 | `2CAC2886157A32117C95692037808014AEC61E676586951351436DBB748EFC34` |
| `ERP-Agent-SaaS-v0.3.4-deploy.tar.gz` | 2,010,239 | 218 | `666CD84799257A1D24FA79B1516EFB2BD638ACA03DC02F7DDDE9EA3184F35B95` |

> 重新运行 `scripts/package-rc.mjs` 会重新生成这两个包并改变 SHA。

## 11. 变更清单（v0.3.4）

新增：
- `scripts/start.ps1`、`scripts/stop.ps1`、`scripts/status.ps1`、`scripts/package-rc.mjs`
- `THIRD_PARTY_NOTICES.md`
- `docs/oss034-milestone-001/{MILESTONE_SUMMARY,QUICKSTART,FIRST_LOGIN,FEATURES_AND_AGENT,BACKUP_RESTORE,OFFLINE_DEPLOYMENT,TROUBLESHOOTING,DEVELOPER_GUIDE}.md`
- `server/src/test/migration-failure.test.ts`、`server/src/test/delivery-scripts.test.ts`
- `ui/src/Oss020Login.test.tsx` 新增版本显示用例
- `release/ERP-Agent-SaaS-v0.3.4-rc.tar.gz`、`release/ERP-Agent-SaaS-v0.3.4-deploy.tar.gz`、`release/SHA256SUMS-v0.3.4.txt`

修改：
- `server/package.json`、`ui/package.json`、`server/src/routes/meta.ts`（0.3.4）
- `server/src/test/migrations.test.ts`（0.3.4、0.1.0→0.3.4）
- `ui/src/test/harness.ts`（0.3.4；新增 `/api/health` mock）
- `ui/src/pages/LoginPage.tsx`（API 版本显示）
- `ui/scripts/e2e-check.mjs`（0.3.4）
- `README.md`、`CHANGELOG.md`、`SECURITY.md`
- dev-tools 操作：占位未变；仓库 `scripts/` 由 v0.3.3 的 dev-tools 回到产品脚本（start/stop/status/package-rc）

## 12. 未解决问题 / 遗留与风险

1. **真实 DeepSeek 在线多轮**：NOT_TESTED（本次 0 次真实调用；未授权）。
2. **生产部署 NOT_READY**：无 TLS/MFA/SSO/网关限流/多实例/备份调度（沿 v0.3.3）。
3. **Firefox/WebKit**：NOT_TESTED（未安装）。
4. **离线安装器**：未内建；无网 `npm ci --offline` 未实测。
5. **仓库遗留 `deploy/compose/.env`**（含测试凭据，未跟踪、不在 RC、未修改）——建议后续清理/归档确认。
6. `scripts/start.ps1` 默认操作**真实项目数据库**（它是运维脚本；试运行请用 `-DbPath`）；在 8787/5180 已被本产品占用的机器上会检测并退出而不迁移。
7. 三处 v0.3.4 生成产物（两个 tar + sums）需在同一发布流程中保持一致；重新打包会改变 SHA。

## 13. 越权操作

**无**。未执行 Git 写、GitHub Release、远程修改、公网/生产部署、真实 DB 迁移/修改、真实 DeepSeek 调用、系统配置修改、购买/充值、Codex。既有运行服务（PID 24224/10456）未被停止或替换。

## 14. 最终裁决

**PASS_WITH_RESERVATIONS**

理由：安装/启动/运行/升级/交付/分发能力已实现并有隔离环境实测证据；全部质量门通过；真实 DB 未修改；真实 API 0 次；无越权。保留：生产 NOT_READY、真实在线 LLM 未测、Firefox/WebKit 未测、离线安装器未内建、仓库遗留 deploy `.env` 待清理确认。


