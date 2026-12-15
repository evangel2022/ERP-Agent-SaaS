# ERP Agent SaaS v0.2.1 — 开源发布报告 / RELEASE REPORT

| 字段 | 值 |
|---|---|
| 任务 | `DSH-ERP-AGENT-SAAS-RELEASE-001` |
| 发布日期 | 2026-12-14 22:40 CST |
| 版本 | **v0.2.1** |
| 远程仓库 | https://github.com/evangel2022/ERP-Agent-SaaS |
| **最终裁决** | **PASS**（开源自部署发布完成；非生产认证） |

> 本报告在发布提交与标签创建之后生成，未包含在 `v0.2.1` 的提交中（避免移动标签指向）；
> 它是本次发布过程与证据的本地记录。

---

## 1. 最终裁决

**PASS** — 满足任务书 §9 全部验收条件：

1. ✅ 发布前审查通过
2. ✅ 无未解决 P0/P1/P2 发布阻断缺陷
3. ✅ 测试与构建结果真实可复核（本次重新执行）
4. ✅ 发布提交已创建
5. ✅ `v0.2.1` 注释标签已创建
6. ✅ 指定 GitHub 仓库已收到授权分支和标签
7. ✅ GitHub Release 已创建
8. ✅ Release Notes 与代码/测试一致
9. ✅ 未提交敏感信息、数据库或用户数据

---

## 2. 发布前审查结果

| 检查项 | 结果 |
|---|---|
| Git 工作区 | 初始无 `.git`（未初始化）→ 本次 `git init`；无用户既有提交被覆盖 |
| 分支 / HEAD | 新建 `master`；`0ccbe601f9c27c94341b3859fb4c4616467b1951` |
| 远程 | 空仓库（无分支/标签/Release）；`v0.2.1` 不存在 → 可安全推送 |
| 远程 URL | `https://github.com/evangel2022/ERP-Agent-SaaS.git` ✅ 与指定一致 |
| v0.2.1 标签 / Release 冲突 | 无 |
| 无关文件 | `.m1/`、`.m1r/`、`.research/`（125MB）、`deploy/`（含 `.env`）、旧 Frappe 骨架、历史 docs（m0/m1/m1-r/u3/wp0/wp1）、`docs/oss020.zip` → **未提交**，保留在磁盘 |
| 敏感文件 | `.env`、`*.db*`、bootstrap 凭据、`node_modules/`、`dist/`、`*.log` → **未提交**（staged 扫描确认为空） |
| LICENSE | 原为 MIT → **改为 Apache License 2.0**（按任务要求），并更新 README/package.json/CHANGELOG/docs 引用 |
| README/CHANGELOG/SECURITY/版本 | 0.2.1 一致；修复 README 中一个转义 `\n` 的链接行 |
| 生产安全守卫 | 已确认：`DEPLOYMENT_MODE=production` 拒绝公开演示凭据（测试 3 项 + 实测） |
| 外部服务/自动部署 | 无（仅 GitHub API 发布操作） |
| 发现并修复的发布阻断项 | ① LICENSE MIT → Apache 2.0；② README 字面 `\n`；③ package.json 加 license 字段 |

---

## 3. 测试与构建结果（本次重新执行）

| 检查 | 结果 |
|---|---|
| server `tsc --noEmit` | **0 错误** |
| server `vitest run` | **91 / 91**（6 文件） |
| ui `tsc --noEmit` | **0 错误** |
| ui `vitest run` | **111 / 111**（5 文件） |
| 隔离 E2E（`e2e-check.mjs`） | **41 / 41**，0 console 错误，**连续两次** |
| server build | ✅ `dist/index.js` |
| ui build | ✅ `dist/` |
| 迁移幂等 / 全新安装 / 0.1.0 升级 | ✅（`migrations.test.ts` 5 项） |
| 依赖/许可证 | 服务端 0 运行时依赖；前端 3（react/react-dom/lucide-react，MIT/ISC）；无新增依赖 |

历史报告（`docs/oss020-remediation-001/`）结果与本次重新执行一致。

---

## 4. Git 信息

| 项 | 值 |
|---|---|
| 提交 SHA | `0ccbe601f9c27c94341b3859fb4c4616467b1951` |
| 短 SHA | `0ccbe60` |
| 分支 | `master`（`origin/master`） |
| 提交信息 | `release: ERP Agent SaaS v0.2.1 (OSS release candidate)` |
| 变更统计 | 221 files changed, 43053 insertions(+) |
| 提交时间 | 2026-12-14 22:40:14 +0800 |
| 标签 | `v0.2.1`（annotated tag object `58bc13aae3b4fb623b0549b8cc7c7a88cb1d9835`） |
| 标签指向 commit | `0ccbe601f9c27c94341b3859fb4c4616467b1951` |

## 5. 推送与远程

| 项 | 值 |
|---|---|
| 远程 URL | `https://github.com/evangel2022/ERP-Agent-SaaS.git` |
| 推送 | `git push -u origin master` → `* [new branch] master`；`git push origin v0.2.1` → `* [new tag] v0.2.1` |
| 强制推送 | **未使用**（无 `--force`） |
| 远程 refs | `refs/heads/master` = `0ccbe60…`；`refs/tags/v0.2.1` = `58bc13a…` → `0ccbe60…` |
| 远程文件数 | 260 entries（树）+ 221 文件；无敏感文件（递归树扫描为空） |
| 仓库可见性 | **private**（未擅自改为 public；如需公开请由用户设置） |

## 6. GitHub Release

- URL：**https://github.com/evangel2022/ERP-Agent-SaaS/releases/tag/v0.2.1**
- 标题：`ERP Agent SaaS v0.2.1`
- 标签：`v0.2.1`
- 状态：已发布（非 draft、非 prerelease）
- 资产：无（源码经 git tag 提供）
- Release Notes：包含更新摘要、DEF-01→DEF-11 表、Agent 权限与审批、多租户、工单冲回、迁移、安装升级、测试结果、演示账号范围与风险、未实现/已知限制、生产注意事项，并明确声明
  **"这是开源自部署版本，不代表已经通过生产环境安全认证"**。

## 7. 敏感信息扫描

| 扫描 | 结果 |
|---|---|
| staged 文件中 `sk-*` / `gho_*` / 私钥 / `DB_PASSWORD=` / `ADMIN_PASSWORD_TENANT` | 0 命中 |
| staged 中 `.db`/`.db-wal`/bootstrap/`.env`/`.pem`/`.key`/`node_modules`/`dist`/`.zip` | 0 命中 |
| 远程递归树敏感路径扫描 | 0 命中 |
| 排除项 | `.research/`、`.m1*/`、`deploy/`（含 `.env`）、`server/data/`、`apps/erp_agent_saas/data/`、`docs/m0|m1|m1-r|u3|wp0|wp1`、`docs/oss020.zip`、旧 Frappe 骨架 |

## 8. 未完成项目及原因

| 项 | 原因 |
|---|---|
| 仓库公开化（private → public） | 任务未明确要求改可见性；由用户自行在 GitHub 设置，避免误操作 |
| DeepSeek 真实在线调用 | 未授权/无 Key → 保持 NOT_TESTED |
| TLS / MFA / SSO / 网关限流 / DB RLS | 未实现（能力边界） |
| 跨浏览器 / 压测 / 视觉回归 | NOT_TESTED |
| 公网部署 / 生产部署 / 云服务 | 禁止 |
| 将发布报告加入 tag 提交 | 若提交会移动标签指向；故保留为本地证据 |

## 9. 是否发生超出授权范围的操作

- **无**。所有操作均在 §2 授权范围内：Git init/add/commit/tag/push、GitHub Release、只读审查、质量门槛重跑、LICENSE 改为 Apache 2.0 与文档修正。
- 未执行：`git push --force`、重写/删除远程历史、删除远程分支或标签、覆盖已有标签/Release、公网/生产部署、云服务购买、系统配置修改、Docker、Codex、修改其他项目。
- 未提交数据库/备份/密钥/真实数据。

## 10. 重要提示

- **PASS 仅代表开源自部署发布完成，不等于生产就绪。**
- 演示账号公开于登录页与文档；生产部署必须 `DEPLOYMENT_MODE=production` + 自有口令 + `AUDIT_SECRET` + TLS 反向代理。
- 已完成停止，不进入 v0.3.0，不做公网/生产部署。
