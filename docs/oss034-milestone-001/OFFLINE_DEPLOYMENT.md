# OSS 0.3.4 — 离线部署评估 / OFFLINE_DEPLOYMENT

| 字段 | 值 |
|---|---|
| 版本 | 0.3.4 |
| 结论 | 运行期可完全离线；安装期需一次性联网拉取 npm 依赖（可预置缓存实现离线安装） |

---

## 1. 结论分级

| 场景 | 状态 | 说明 |
|---|---|---|
| **运行期（已安装后）完全离线** | ✅ 支持 | 后端/前端均为本机服务 + SQLite；默认 `LLM_PROVIDER=none`，不发起外部请求；无遥测、无自动更新 |
| **局域网部署** | ✅ 支持（有前提） | 服务默认绑定 `127.0.0.1`；需自行加反向代理/HTTPS 与访问控制（本版本不含 TLS/网关） |
| **安装期离线（无网络）** | ⚠️ 可行（需预置依赖） | `npm install` 默认需要网络；可预先缓存 `node_modules` 或用 `npm ci --offline` + npm cache / 本地 tarball（见 §3） |
| **联网部署** | ✅ 默认方式 | `npm install` 直接可用 |

## 2. 需要外部网络的功能

| 功能 | 是否需要联网 | 说明 |
|---|---|---|
| 全部 ERP 业务（销售/采购/库存/财务/HR/生产/审批/审计） | 否 | 本地 SQLite |
| Copilot 规则型分析 | 否 | 规则引擎，基于本地数据 |
| DeepSeek LLM（库存智能分析 / AI 分析） | **是（仅当配置）** | 需 `DEEPSEEK_API_KEY` 且可访问 `https://api.deepseek.com`；调用产生费用，需单独授权 |
| 安装依赖（安装期） | 是（可预置） | `npm install` |

## 3. 实现能力与建议

已实现/提供：
- 离线运行不需要任何外部服务（默认 `LLM_PROVIDER=none`）。
- 运行期不需要网络下载（`npm install` 之后）。
- 一键启动脚本在依赖已存在时不再联网（`start.ps1` 仅在 `node_modules` 缺失时执行 `npm install`）。

可自行实现（本次未内建自动化）：
- **预置 `node_modules` 的离线包**：在联网机执行 `npm install --omit=dev` 后连同 `node_modules` 打包；拷贝到目标机后 `start.ps1 -NoBuild` 直接运行（依赖已存在时脚本不联网）。
- **npm 缓存**：`npm install --cache <dir>` 后拷贝缓存，目标机 `npm ci --offline --cache <dir>`。
- **tarball 分发**：`npm pack` 生成 tarball 作为本地依赖源。
- 服务器已有 `node_modules` 时用 `-NoBuild` 可跳过构建（deploy 包已含预构建 `dist`）。

## 4. 明确限制

- 本版本**未**内建离线安装器（未把 `node_modules` 打进 RC；源码 RC 不含 `node_modules`）。
- 未验证无网络环境的 `npm ci --offline` 全流程（需按上述预置步骤由部署者执行；本次受环境限制未做无网实测）。
- `deploy` 包包含预构建 `server/dist`、`ui/dist`，仍需 Node ≥ 22.5 与 `node_modules`。
- 不提供容器镜像/离线包校验器。

## 5. 建议的离线部署流程

1. 在联网机：`npm install`（server 与 ui），构建，`scripts/package-rc.mjs` 生成 RC，连同 `node_modules`（或 npm cache）拷贝到介质。
2. 目标机（无网）：解压 → 确认 `node_modules` 存在（或 `npm ci --offline`）→ `.\scripts\start.ps1 -NoBuild`。
3. 若只需运行：deploy 包含预构建 `dist`，`-NoBuild` 可直接启动（前提：`node_modules` 已在）。
4. 不配置 `DEEPSEEK_API_KEY` 则完全离线运行。
