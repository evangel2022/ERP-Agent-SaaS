# v0.3.2 RC 发布前检查 / RC_RELEASE_REVIEW

| 字段 | 值 |
|---|---|
| 审计 | `DSH-ERP-AGENT-SAAS-V032-POST-AUDIT-001` |
| 对象 | `release/ERP-Agent-SaaS-v0.3.2-rc.tar.gz` |
| 目标 SHA-256 | `B57D107F64A3B1098134EB1EF33463FFB38424EE2A11B408F823C0306AFB6CFB` |
| 方式 | 只读 SHA-256；解包到 `%TEMP%`（不写项目）；文件清单；正则密钥扫描；版本/文档核对 |

---

## 1. 存在性与哈希

| 检查 | 结果 |
|---|---|
| 文件存在 | ✅（463,178 B） |
| 实际 SHA-256 | `B57D107F64A3B1098134EB1EF33463FFB38424EE2A11B408F823C0306AFB6CFB` |
| 与目标一致 | ✅ |
| `SHA256SUMS-v0.3.2.txt` | ✅ 与同一哈希一致 |
| 条目数 | 191 |

## 2. 解包清单（顶层）

`apps/`、`docs/`、`scripts/`、`.env.example`、`.gitignore`、`CHANGELOG.md`、`CONTRIBUTING.md`、`LICENSE`、`README.md`、`SECURITY.md`

- `apps/erp_agent_saas/server/{src,migrations,scripts,package.json,package-lock.json,tsconfig.json}`
- `apps/erp_agent_saas/ui/{src,scripts,public,index.html,package.json,package-lock.json,tsconfig.json,vite.config.ts,vitest.setup.ts}`
- `docs/{oss030,oss031,oss032}`

## 3. 版本号一致性

| 位置 | 值 |
|---|---|
| `server/package.json` | `0.3.2` ✅ |
| `ui/package.json` | `0.3.2` ✅ |
| `server/src/routes/meta.ts` | `0.3.2` ✅ |

## 4. LICENSE

Apache-2.0；项目 `LICENSE` SHA-256 = RC `LICENSE` SHA-256 = `173A7693577A6BE3F2B5CB9B2F0ADE0C21213746199D2605C53703256F0A1F3D` ✅

## 5. 内容完整性

| 检查 | 结果 |
|---|---|
| README / CHANGELOG（0.3.2） | ✅ 存在；CHANGELOG 顶部为 `[0.3.2]`；README 含 0.3.2 说明与事故披露 |
| 迁移文件 | ✅ 001–006 共 6 个完整 |
| 安装/升级说明 | ✅ README 含 setup/migrate/seed/upgrade；`migrations.test.ts` 覆盖 0.1.0→0.3.2 |
| 默认演示凭据披露 | ✅ README 明确列出 `admin@northwind.local / admin12345`、`demo12345` 等；注明仅本地演示、`ADMIN_PASSWORD`/`DEMO_PASSWORD` 可覆盖、`DEPLOYMENT_MODE=production` 守卫 |
| 生产环境守卫 | ✅ `config.ts` production 模式拒绝默认口令（要求 `ADMIN_PASSWORD`/`DEMO_PASSWORD` 或 `SEED_DEMO_USERS=0`） |
| `DEEPSEEK_API_KEY` 说明 | ✅ `.env.example` 明确唯一来源为环境变量；注释要求 `setx`、且不写入文件；未读取 `LLM_API_KEY` |

## 6. 敏感内容扫描

| 扫描 | 结果 |
|---|---|
| `.env` 文件 | ✅ 0 |
| API Key 模式（`sk-[A-Za-z0-9]{16,}`, `api_key=...`） | ✅ 0 |
| 私钥头（`BEGIN ... PRIVATE KEY`） | ✅ 0 |
| AWS Key（`AKIA...`） | ✅ 0 |
| Token/敏感日志 | ✅ 0（未发现） |
| 真实数据库/测试数据库（`*.db`、`-wal`、`-shm`） | ✅ 0 |
| `bootstrap-credentials` / 用户数据 / 备份 | ✅ 0 |
| `node_modules` / `dist/` | ✅ 0 |
| 调试文件 | ⚠️ 见 §7（开发脚本随包） |

## 7. 发现（非阻断）

**RC 包含开发辅助脚本**：`ui/scripts/screenshots.mjs`（连接真实 8787，登录并可能改 admin 密码）、`close-check.mjs`、`console-check.mjs`（连接真实 5180）、`server/scripts/deepseek-online-check.mjs`（仅 Key 存在时真实调用）。这些脚本**未被 `npm test`/`npm start`/`e2e-check.mjs` 调用**，不含密钥或真实数据；但属"指向真实服务"的开发工具，正式公开发行前应移除或加警示。

## 8. RC 结论

- **哈希正确、版本一致、LICENSE 一致、迁移完整、无敏感文件/真实数据/测试数据**。
- **无 P0/P1 发布阻断问题**。
- 保留：开发脚本随包（低-中风险）；RC 仅用于本地/可信测试，**非生产发布**。

**RC 发布前安全验收：PASS_WITH_RESERVATIONS（与总裁决一致）。**
