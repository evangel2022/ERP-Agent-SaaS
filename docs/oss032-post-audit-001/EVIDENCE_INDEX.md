# 证据索引 / EVIDENCE_INDEX

| 字段 | 值 |
|---|---|
| 审计 | `DSH-ERP-AGENT-SAAS-V032-POST-AUDIT-001` |
| 审计时间 | 2026-12-14 23:59 – 2026-12-15 00:05 CST |
| 审计性质 | 只读（未写 DB / 未写源码 / 未写配置 / 未执行迁移 / 无 Git 写） |

---

## 1. 审计工作产物

| 项 | 值 |
|---|---|
| 快照目录 | `%TEMP%\audit032-snap-<random>`（主 + WAL + SHM + backup 副本）；审计结束可清理 |
| RC 解包目录 | `%TEMP%\audit032-rc-<random>`（只读解包） |
| 只读脚本 | `%TEMP%\audit032_db.py`、`audit032_chain.py`、`audit032_cmp.py`（sqlite 只读，`mode=ro` + `query_only`） |
| 审计报告目录 | `docs/oss032-post-audit-001/` |

## 2. 关键文件 SHA-256

| 对象 | SHA-256 |
|---|---|
| 当前真实 DB 快照（主文件 602,112 B） | `338FB6A836225610CC3B84BC3221D04E115519A65D9BCE5C69B92BB0C4181E4A` |
| 当前真实 DB 快照 WAL（45,352 B） | `2DFCE6DFCB362AC801E96D8FECD917D98FFE5FA8FE2977949DF5CA3A4885BF90`（快照时） |
| v0.2.1 备份 DB（430,080 B） | `7BD1EB0DE12B928D4C9EB4DFF039066BCB3A960A1A5ED678FC11A2870562D456` |
| v0.3.2 RC | `B57D107F64A3B1098134EB1EF33463FFB38424EE2A11B408F823C0306AFB6CFB`（= 目标） |
| 事故前记录 SHA（文档，不可复现） | `2E96884C16791C7D4BDE90A6DB2C9DA33C2A2AAB3E52088ADC148C368552A423` |
| 项目 LICENSE = RC LICENSE | `173A7693577A6BE3F2B5CB9B2F0ADE0C21213746199D2605C53703256F0A1F3D` |

> `SHA256SUMS.txt` 记录本次审计相关的可复算哈希（快照/备份/RC）。

## 3. 数据库只读查询证据

| 检查 | 输出 |
|---|---|
| `integrity_check` | `ok` |
| `foreign_key_check` | 0 违规 |
| 表 / 索引 | 42 / 87 |
| 迁移 | 001–006（005 applied_at=15:37:32Z，006=15:40:15Z） |
| 审计 | northwind 9 / contoso 0；链校验 ok；锚点一致 |
| `supplier_quotes` | 0 行 |
| sessions / login_attempts | 7 / 7 |
| 关键主数据 | tenants 2, users 8, customers 7, suppliers 4, products 7, stock_balances 8, warehouses 3, approvals 1, purchase_orders 0 |

## 4. 证据 → 结论对应

| 结论 | 证据 |
|---|---|
| 当前 DB 完整 | `integrity_check=ok`、FK 0（只读快照） |
| 事故前真实 DB 可能仅 001–004 | `schema_migrations.005.applied_at=15:37:32Z`（事故窗）；v0.3.0 报告真实 DB SHA 未变 |
| 恢复非字节级一致 | 无事故前备份；`2E96…` ≠ `338FB6A8…`；005 保留 |
| 审计链当前可验证 | 9 条逐条重算通过；锚点一致 |
| 审计事实完整性不可证明 | 无事故前审计基线；恢复删过 15:00Z 后事件并重置锚点 |
| `audit_state.updated_at` 未更新 | 仍为 15:38:43Z/15:38:26Z（测试末次写入时间） |
| 测试隔离修复有效 | 顶部 `DB_PATH`+无静态导入+`VITEST` 守卫+受控复跑 5/5 且真实 DB 未变 |
| RC 哈希正确/无敏感信息 | SHA-256 一致；0 敏感文件/密钥命中；版本 0.3.2 |
| RC 含开发脚本 | `screenshots.mjs` 等（指向真实服务） |
| 本次审计 0 次 DB 写入 | 仅 `mode=ro` 查询快照 + 受控复跑 temp 测试 |

## 5. 未能检查项目

1. 事故前真实 DB 精确状态/字节级 SHA（无备份；`2E96…` 不可复现）。
2. 事故前真实 DB 审计条数基线（无）。
3. 事故恢复前污染态备份（已在 temp 清理）。
4. 事故窗内是否存在真实（非测试）事件（已删，不可判）。
5. live 文件实时 SHA（被 API 锁）；SHM 易失。
6. Firefox/WebKit（NOT_TESTED）；完整测试套件未重跑（只读审计）。
7. 生产部署/压测（未授权）。

## 6. 本次审计是否产生数据库写入

**否（0 次）**。审计全程只读：快照副本 `mode=ro` + `query_only`；未对真实 DB/副本/备份执行任何写、迁移、重建、恢复、锚点重置；仅复跑经证明隔离的 `supplier-quotes.test.ts`（temp DB），并确认真实 DB 文件 size/mtime 前后一致。
