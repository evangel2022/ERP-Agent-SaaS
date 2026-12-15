# OSS 0.3.3 — 安装与升级指南 / INSTALL_UPGRADE

| 字段 | 值 |
|---|---|
| 版本 | 0.3.3 |
| 平台 | Windows / macOS / Linux（Node ≥ 22.5） |

---

## 1. 全新安装

```bash
# 1) 后端
cd apps/erp_agent_saas/server
npm install
npm run build
node dist/index.js migrate     # 应用 001–007（全新安装 43 表，幂等）
node dist/index.js seed        # 初始化演示数据（幂等）
node dist/index.js             # 启动 API（默认 127.0.0.1:8787）

# 2) 前端
cd ../ui
npm install
npm run build
npx vite preview --host 127.0.0.1 --port 5180 --strictPort
```

- 首次 `seed` 若未设置 `ADMIN_PASSWORD`/`DEMO_PASSWORD`，会生成随机凭据写入 `server/data/bootstrap-credentials.txt`；或使用 README 披露的本地演示默认口令（仅本地）。
- 生产模式：`DEPLOYMENT_MODE=production`（必须设置 `ADMIN_PASSWORD`/`DEMO_PASSWORD` 或 `SEED_DEMO_USERS=0`，否则拒绝启动）。

## 2. 从 v0.2.1 / v0.3.x 升级

1. 备份当前真实数据库（`apps/erp_agent_saas/server/data/erp-agent-saas.db` + `-wal` + `-shm`）。
2. 拉取 v0.3.3 源码；`npm install`；`npm run build`。
3. `node dist/index.js migrate` —— 应用 004–007（幂等；不修改旧表结构）。
   - 004 tenant indexes、005 inventory intelligence（+3 表）、006 supplier quotes（+1 表）、007 system events（+1 表）。
4. 启动服务；检查 `GET /api/health` version = `0.3.3`。
5. 审计完整性：`GET /api/audit/integrity`（需要 `read:audit`）。

## 3. 升级兼容性

- 0.1.0 → 0.3.3：既有用户（保留 id/密码哈希/角色）与既有业务数据保留（`migrations.test.ts` 覆盖）。
- 0.2.1 → 0.3.3：表 38 → 43；旧表结构不变（仅新增表/索引）。
- 旧版审计链：`verifyAuditChain` 仍可用；新完整性语义对无基线租户默认 `HISTORY_UNKNOWN`（保守，不误报完整）。

## 4. 测试（隔离）

```bash
# 后端
cd apps/erp_agent_saas/server && npx vitest run
# 前端
cd apps/erp_agent_saas/ui && npx vitest run
# 隔离 E2E（temp DB + 随机端口 + 独立目录；不触碰真实服务/真实 DB）
cd apps/erp_agent_saas/ui && node scripts/e2e-check.mjs
```

> 测试环境由集中式守卫强制隔离（`test-isolation`）：未设置 `DB_PATH` 或指向真实 DB 将直接拒绝。**不要在真实业务数据库上运行测试。**

## 5. 危险开发脚本

`dev-tools/` 下脚本默认拒绝执行（exit 3）；仅在显式 `--allow-real-api` / `--allow-real-service` / `-AllowRealStack` 时才运行。详见 `docs/oss033-milestone-001/DEV_SCRIPTS.md`。**这些脚本不在 RC 包内。**

## 6. 部署安全

见 `docs/oss033-milestone-001/DEPLOYMENT_SECURITY.md`：本机运行 ✅ / 可信测试 ✅（有保留）/ 内部部署 ⚠️ 有条件 / **生产部署 NOT_READY**。
