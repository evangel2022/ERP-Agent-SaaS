# DSH-ERP-AGENT-SAAS-V032-POST-AUDIT-001 — 独立只读审计报告

| 字段 | 值 |
|---|---|
| 任务 | `DSH-ERP-AGENT-SAAS-V032-POST-AUDIT-001` |
| 审计时间 | 2026-12-14 23:59 – 2026-12-15 00:05（Asia/Shanghai） |
| 审计对象 | v0.3.2 真实数据库污染事故、恢复结果、v0.3.2 RC 发布前安全状态 |
| 审计性质 | **独立只读审计**（未修改数据库、未修改源码、未执行迁移、未执行 Git 写操作） |
| 审计环境 | Windows 11 / Node v26.13 / Python（sqlite3 只读）/ PowerShell；隔离快照位于 `%TEMP%\audit032-snap-*` |
| 审计工具 | 只读副本上的 `PRAGMA integrity_check`、`foreign_key_check`、`sqlite_master`、`schema_migrations`、`audit_events` 链重算；文件 SHA-256；tar 解包检查；正则密钥扫描；源码静态审查；对**经证明隔离**的单测（supplier-quotes）复跑验证隔离有效性 |
| 数据库写入 | **0 次**（审计过程全程只读；未写真实 DB、未写任何 DB 文件；唯一被写的是 %TEMP% 下审计快照与解包目录） |
| **最终裁决** | **PASS_WITH_RESERVATIONS** |

---

## 0. 事故与授权偏差披露（置顶）

- **v0.3.2 曾发生真实数据库测试污染事故**（详见 `INCIDENT_TIMELINE.md`）。本报告不将恢复后的检查成功描述为"从未发生事故"。
- **`chainOk=true` 不是全部恢复成功的证据**：它只表示当前审计链满足验证规则，不能证明事故前审计事实全部保留（恢复过程重置过审计锚点）。
- **本次只读审计不是数据库修复**：未执行任何修复/迁移/重建；恢复动作发生在 v0.3.2 里程碑（被审计对象），本次审计只记录证据、风险与建议。
- 审计发现事故恢复**并非字节级回到事故前状态**（见 §3）：至少迁移 005 是在事故时间窗内被测试应用到真实 DB 的；恢复保留了 005。详见下文与各专项报告。

---

## 1. 审计对象身份

### 1.1 当前真实数据库（审计快照）

| 文件 | 大小 | mtime（本地） | SHA-256（快照） |
|---|---:|---|---|
| `server/data/erp-agent-saas.db` | 602,112 | 2026-12-14 23:39:48 | `338FB6A836225610CC3B84BC3221D04E115519A65D9BCE5C69B92BB0C4181E4A` |
| `...db-wal` | 45,352 | 2026-12-14 23:40:15 | `2DFCE6DFCB362AC801E96D8FECD917D98FFE5FA8FE2977949DF5CA3A4885BF90`（快照时） |
| `...db-shm` | 32,768 | 2026-12-14 23:40:15 | 易失（随 API 运行变化；不作为身份依据） |

> 真实 DB 文件被运行中的 API（PID 24224，2026-12-14 23:40:15 启动）持有锁，无法直接对 live 文件做 SHA-256；审计使用其**内存一致快照副本**（主文件 + WAL + SHM 一同复制）进行全部只读检查。快照主文件 SHA 即上表 `338FB6A8…`。
> 注意：快照 SHM 在两次读取间哈希发生变化（`2CEB6FF7…` → `7D13A83E…`），系 SHM 为易失共享内存索引，属预期。

### 1.2 历史基线 / 备份

| 文件 | 大小 | 说明 | SHA-256 |
|---|---:|---|---|
| `server/data/backup-0.2.0-before-0.2.1/erp-agent-saas.db` | 430,080 | **v0.2.1 备份**（38 表，迁移 001–003，审计 7 条；audit_state 7 条，updated_at 14:19:11Z） | `7BD1EB0DE12B928D4C9EB4DFF039066BCB3A960A1A5ED678FC11A2870562D456` |
| 记录的事故前真实 DB SHA（v0.3.0/v0.3.1/v0.3.2 文档） | — | 文档记录 `2E96884C…A423` | `2E96884C16791C7D4BDE90A6DB2C9DA33C2A2AAB3E52088ADC148C368552A423` |
| v0.3.2 RC | 463,178 | `release/ERP-Agent-SaaS-v0.3.2-rc.tar.gz` | `B57D107F64A3B1098134EB1EF33463FFB38424EE2A11B408F823C0306AFB6CFB`（**与目标一致**） |

> **关键事实**：**不存在**事故前（v0.3.1，41 表状态）的真实 DB 独立备份。仅有 v0.2.1 备份（更早）与 v0.3.2 里程碑在恢复前做的临时备份（污染态）。因此**无法**做事故前后字节级比对（见 §3、§6）。

---

## 2. 第二部分 — 数据库现状审计（只读快照）

### 2.1 完整性

| 检查 | 结果 |
|---|---|
| `PRAGMA integrity_check` | **`ok`** |
| `PRAGMA foreign_key_check` | **0 违规** |
| 表数量 | **42** |
| 索引数量 | **87** |
| `journal_mode` | `wal` |
| 页面 | 147 × 4,096 B（≈602 KB） |
| 数据表清单 | 42 张（含 `supplier_quotes`、`inventory_procurement_policies`、`inventory_purchase_drafts`、`inventory_purchase_draft_items` 等） |

**结论：当前数据库结构与完整性通过。**

### 2.2 迁移状态

| 迁移 | `schema_migrations.applied_at`（UTC） | 本地 | 说明 |
|---|---|---|---|
| 001_init | 13:36:42.699Z | 21:36:42 | 初始建库 |
| 002_security | 13:36:42.701Z | 21:36:42 | |
| 003_modules | 13:36:42.702Z | 21:36:42 | |
| 004_tenant_indexes | 14:24:01.105Z | 22:24:01 | v0.3.0 期间 |
| **005_inventory_intelligence** | **15:37:32.409Z** | **23:37:32** | **事故时间窗内（测试触发）** |
| 006_supplier_quotes | 15:40:15.673Z | 23:40:15 | API 重启时前向应用 |

- 006 仅创建 `supplier_quotes` 表 + 3 个索引（只读查看 `sqlite_master` 确认，无其他对象、无非预期数据修改）。
- 005 含 3 张表（`inventory_procurement_policies`、`inventory_purchase_drafts`、`inventory_purchase_draft_items`）。
- 迁移重复执行副作用：`migrate.ts` 以 `schema_migrations` 去重，`CREATE TABLE IF NOT EXISTS`，重复为 no-op（只读源码确认，未执行）。
- **异常点**：005 的 `applied_at` 落在事故时间窗（15:37:32Z），说明**事故前真实 DB 很可能只有 001–004（38 表）**；v0.3.2 里程碑"基线 41 表 / 迁移 001–005"的表述是对**临时测试库**的观察，不是对真实 DB 的观察。恢复保留了 005，因而当前 41+1=42 表（001–006）。

### 2.3 供应商报价

| 检查 | 结果 |
|---|---|
| `supplier_quotes` 表存在 | ✅（迁移 006） |
| 记录数 | **0**（空表） |
| 残留测试报价 | 未发现（0 行） |
| 无法解释的报价来源 | 无（空） |
| 租户关系一致性 | 空表，无数据可检查；表结构含 `tenant_id NOT NULL` |
| `SUPPLIER_QUOTE_CREATED` 审计 | 0 条 |
| `idx_supplier_quotes_*` 索引 | 3 个存在 |

---

## 3. 第三部分 — 事故恢复完整性验证

### 3.1 可获得的对比材料

| 材料 | 是否存在 | 说明 |
|---|---|---|
| 事故前 v0.3.1 真实 DB 备份（41 表） | ❌ **不存在** | 仅有文档记录的 SHA `2E96884C…` |
| 事故恢复前（污染态）临时备份 | ✅（曾建于 `%TEMP%`，现已被清理） | 恢复操作前生成；本次审计时已不在 temp（清理） |
| 事故恢复后的 DB（当前） | ✅（快照 `338FB6A8…`） | 42 表（001–006） |
| v0.2.1 备份（38 表） | ✅ `7BD1EB0D…` | 比事故更早，含 001–003 |
| 原服务 / 运行时 | 当前 API PID 24224 | 与 v0.3.2 重启一致 |

### 3.2 结论分级

**结论：B（可证明结构与关键业务记录一致，但无法证明字节级一致）+ 部分 C（部分历史证据缺失）**

可以独立确认的：
- 当前 DB 完整性 `ok`、外键 0 违规、42 表、迁移 001–006；
- 关键业务数据规模：tenants 2、users 8、customers 7、suppliers 4、products 7、stock_balances 8、warehouses 3、approvals 1、approval_history 1、invoices 1、sales_orders 2、sales_order_lines 2、expenses 2、purchase_orders 0、inventory_purchase_drafts 0、inventory_purchase_draft_items 0、inventory_procurement_policies 0；这些与 v0.2.1 备份**同量级、一致**（备份：users 8、tenants 2、customers 7、suppliers 4、products 7、stock_balances 8、approvals 1、purchase_orders 0、sessions 5、login_attempts 5、audit 7）；
- 租户关系、用户角色一致（2 租户；northwind 6 用户 / contoso 2 用户）。

无法证明的：
- 事故前真实 DB 的**精确表数**（是 38 还是 41 无法独立确认；证据倾向于 38，因 005.applied_at 在事故窗内）；
- 事故前真实 DB 的**字节级内容 / SHA**（`2E96…` 无法复现——当前 `338FB6A8…`；该差异可由 005/006 迁移、WAL 检查点、恢复操作等解释，但**无法独立证实**哪些字节变化来自正常迁移 vs 恢复动作）；
- 恢复过程**是否删除了本应保留的其他无关数据**（恢复按 `ts >= 15:00Z` 窗口删除审计、session、login_attempts；若事故前该窗口内曾有**真实**用户登录/操作记录，也会被一并删除 —— **无法独立确认该窗口内是否有非测试记录**）；
- 事故恢复前污染态备份已不在 temp，无法复核"删除前 vs 删除后"差异；
- `audit_state.updated_at` 未被恢复脚本更新（仍为 15:38:43.172Z / 15:38:26.611Z，即测试最后写入时间）——锚点时间字段未反映恢复时刻，**属恢复过程的不严谨**（不影响链校验，但影响取证可信度）。

### 3.3 恢复完整性的判定

| 维度 | 结论 |
|---|---|
| 结构与完整性 | ✅ 通过（`ok`，42 表，FK 0） |
| 关键业务记录规模 | ✅ 与 v0.2.1 备份一致（未见丢失迹象） |
| 租户/用户/角色 | ✅ 一致 |
| 字节级 = 事故前 | ❌ **无法证明**（无事故前备份；SHA 不一致） |
| 事故前 005 是否已存在 | ❓ 证据倾向于**否**（005.applied_at = 事故窗 15:37:32Z） |
| 原始审计事实 | ⚠️ 无法证明全部保留（见 §4） |

---

## 4. 第四部分 — 审计链专项检查（五项分别结论）

当前审计记录：**northwind 9 条**、**contoso 0 条**；`audit_state`：northwind `event_count=9, head=f321dd96…`，contoso `event_count=0, head=GENESIS`。
当前事件（northwind）：seq 1 `SEED_COMPLETED`(13:36:43Z)、2 `USER_LOGIN`、3 `CUSTOMER_CREATED`(13:37:12Z)、4–9 `USER_LOGIN`(至 14:24:09Z)。

| # | 概念 | 结论 |
|---|---|---|
| 1 | **当前审计链可验证** | ✅ 是。逐条重算 SHA-256 与 `prev_hash` 连接，northwind 9 条全部匹配；锚点 `head_hash`/`event_count` 与末条一致。 |
| 2 | **事故期间新增审计记录是否已清理** | ✅ 是（按报告口径）。当前无 `ts >= 15:00Z` 事件、无 `SUPPLIER_QUOTE_CREATED`；恢复脚本按时间窗 + 事件名删除。 |
| 3 | **原始审计记录是否完整** | ❌ **无法证明**。事故前真实 DB 的审计条数无独立基线（v0.2.1 备份为 7 条；v0.3.1 文档未记录真实 DB 审计条数）。当前 9 条中含 v0.3.0 期间事件（seq 8–9 在 14:24:09Z），但无法确认事故前是否还有更多被删除或从未存在。 |
| 4 | **恢复操作是否改变过原始审计事实** | ⚠️ **是（已发生）**。恢复脚本 `DELETE` 了 `ts >= 15:00Z` 的审计事件并重写 `audit_state` 锚点；若该窗口内存在真实业务事件，则被一并删除，且无单独备份可回滚。另 `audit_state.updated_at` 未更新为恢复时间（仍为最后测试事件时间）。 |
| 5 | **是否能够证明恢复后状态与事故前状态一致** | ❌ **否**。无事故前备份；`2E96884C…` 与当前 `338FB6A8…` 不一致；005 迁移时间落在事故窗。最多能证明"结构与关键记录量级一致"，不能证明字节级或审计条数级一致。 |

**审计记录缺口**：北向租户 seq 1–9 连续无缺口；但**事故窗内（15:00–15:40Z）的审计记录被整体删除**，属于"人为造成的证据缺口"，无法判定该窗口原本是否有真实事件。

---

## 5. 第五部分 — 测试隔离修复审计（只读源码 + 受控复跑）

### 5.1 根因与修复

| 项 | 现状 |
|---|---|
| `supplier-quotes.test.ts` 静态导入 | **已移除**（顶部只 import vitest/node 内置；`isQuoteValid` 改为测试内 `await import(...)`） |
| `DB_PATH` 设置顺序 | 该文件在**模块顶层**（import 之后立即）设置 `process.env.DB_PATH=temp`、`BOOTSTRAP_FILE` 等，先于任何项目模块求值 |
| 动态导入 | 所有项目模块在 `beforeAll` 内 `await import(...)` |
| `config.dbPath` 初始化时机 | `config.ts` 在模块求值时读 `process.env.DB_PATH ?? join(root,'data','erp-agent-saas.db')`（顺序敏感，已通过顶层设置修正） |
| Vitest 全局防护 | `db/client.ts`：`if (process.env.VITEST && file !== ':memory:' && /[\\/]server[\\/]data[\\/]erp-agent-saas\.db$/i.test(file) && !process.env.ALLOW_REAL_DB_IN_TESTS) throw`；已确认 dist 含该防护文本；真实路径匹配该正则 |
| 所有测试入口隔离 | 13/14 测试文件在 `beforeAll` 设置 `DB_PATH`（在动态导入前）；`supplier-quotes` 顶层设置；无测试指向真实路径（grep 确认）；`deepseek.test.ts` 仅静态导入 `llm/*`（不触及 db/config 连接） |
| 迁移测试隔离 | `migrations.test.ts` 用 `mkdtempSync` 临时目录 + 子进程显式 `DB_PATH: temp`，不触碰真实 DB |
| E2E 隔离 | `e2e-check.mjs`：`mkdtempSync` 独立目录、随机端口、`--bypass-lock`、`safeCleanup` fail-closed（只删 `os.tmpdir()` 下本 run 目录）；不使用 8787/5180 |
| 异常退出/清理 | `safeCleanup` 仅删除带 `e2e-` 前缀的临时目录；不涉及真实 DB 删除 |
| 风险脚本 | `screenshots.mjs`、`close-check.mjs`、`console-check.mjs` 指向**真实服务**（127.0.0.1:5180 / 8787）；`screenshots.mjs` 会登录并可改 admin 密码——**不属于测试套件**，不被 `npm test`/E2E 调用；但仍被包含在 RC 中（见 §6 风险） |

### 5.2 受控复跑验证

仅运行**经证明隔离**的 `supplier-quotes.test.ts`（顶层 temp DB_PATH，无静态项目导入），并在父进程 env 额外注入 temp `DB_PATH`（纵深防御）：
- 结果：**5/5 通过**。
- 复跑前后真实 DB 文件（`erp-agent-saas.db` / `-wal` / `-shm`）的 **size 与 mtime 完全一致**（602,112 / 45,352 / 32,768；23:39:48 / 23:40:15），证明该测试未触碰真实 DB。

**结论：测试隔离修复有效（A 级证据：源码 + 受控复跑 + 真实 DB 未变）。** 但见 §7 未解决风险（无防护的旧脚本）。

---

## 6. 第六部分 — v0.3.2 RC 发布前检查

| 检查 | 结果 |
|---|---|
| 文件存在 | ✅ `release/ERP-Agent-SaaS-v0.3.2-rc.tar.gz`（463,178 B，191 entries） |
| SHA-256 | ✅ 实际 `B57D107F…6CFB` = 目标 `B57D107F64A3B1098134EB1EF33463FFB38424EE2A11B408F823C0306AFB6CFB` = `SHA256SUMS-v0.3.2.txt` |
| 版本号一致 | ✅ 两处 package.json = 0.3.2；`meta.ts` = 0.3.2 |
| LICENSE | ✅ Apache-2.0，与项目 LICENSE SHA-256 一致（`173A7693…1F3D`） |
| README / CHANGELOG | ✅ 含 0.3.2 说明、事故披露（`docs/oss032/MILESTONE_SUMMARY.md`） |
| 迁移文件完整 | ✅ 001–006 共 6 个 |
| 安装/升级说明 | ✅（README 含 setup / migrate / seed / upgrade；`migrations.test.ts` 覆盖 0.1.0→0.3.2） |
| 默认演示凭据披露 | ✅ README 披露 `admin@northwind.local / admin12345`、`demo12345`；`DEPLOYMENT_MODE=production` 守卫拒绝默认口令 |
| 生产环境守卫 | ✅ `config.ts` production 模式要求 `ADMIN_PASSWORD`/`DEMO_PASSWORD` 或 `SEED_DEMO_USERS=0` |
| `DEEPSEEK_API_KEY` 说明 | ✅ `.env.example` 明确唯一来源为环境变量，且注明**不要**写入文件；代码不读取 `LLM_API_KEY` |
| 敏感扫描（`.env`/Key/Token/私钥/敏感日志） | ✅ **0 命中**（正则 `sk-[A-Za-z0-9]{16,}`、`api_key=...`、私钥头、`AKIA...`）；0 个敏感文件（`.env`/`*.db*`/`bootstrap-credentials`/`*.pem/.key`） |
| 是否包含真实数据库/测试数据库/用户数据/备份 | ✅ **不包含**（0 命中：`*.db`/`*.db-wal`/`*.db-shm`/`bootstrap-credentials`/`.env`） |
| 调试文件/不应发布文件 | ⚠️ 含开发脚本 `screenshots.mjs`、`close-check.mjs`、`console-check.mjs`（指向真实服务 5180/8787，可登录并可改密码）、`deepseek-online-check.mjs`（仅在 Key 存在时才会真实调用）。这些脚本**未被 `npm test` 或 E2E 调用**，但出现在 RC 中；`README` 未明确警告"勿对生产/真实数据目录运行 screenshots.mjs"。**风险：中低（本地开发辅助脚本），非敏感泄露，不阻断本地 RC，但建议在正式发布前移除或加警示。** |

**RC 结论**：哈希正确、无敏感文件/真实数据、版本一致 — **发布前安全扫描通过（无 P0/P1 阻断）**；保留"开发脚本随包"事项。

---

## 7. 第七部分 — 发布安全与产品成熟度检查

| 领域 | 状态 | 证据 |
|---|---|---|
| 认证与登录策略 | 本地演示默认口令（scrypt 哈希存储）、登录限流（429）、改密/撤销会话/全部撤销；生产模式守卫拒绝默认口令 | `security.test.ts` 19/19 |
| 多租户隔离 | 所有查询按 `tenant_id`；跨租户 404；多轮 analyze 仅见本租户（测试确认） | `security.test.ts`、`inventory-intelligence.test.ts`、`agent-llm-multiturn.test.ts` |
| RBAC | router 级 + handler 级双重权限；write:orders / write:approvals / write:stock / run:agent | `security.test.ts`、`inventory-intelligence.test.ts` |
| Agent 工具白名单 | 仅 4 个 allow-list 工具；永久禁止列表完整；未知工具拒绝 | `agent-protocol.test.ts` 17/17 |
| 审批参数绑定 | `args_digest` 绑定 supplier/qty/unitPrice/currency/total；变更即失效 | `procurement-workflow.test.ts` 10/10 |
| 采购执行幂等 | 重复/并发执行只产生 1 个采购单；CAS 状态机 | 同上 |
| 审计链 | hash chain 可验证；已披露恢复曾重置锚点 | §4 |
| 供应商报价来源 | 手工/导入描述性 `source`；无外部系统连接、无自动询价、无付款；缺价=待询价 | `supplier-quotes.ts`、`supplier-quotes.test.ts` |
| API Key 管理 | 仅 `DEEPSEEK_API_KEY` 环境变量；不落盘/不上浏览器/不进日志/不进 RC；本次 0 次真实调用 | 源码 + RC 扫描 |
| 错误信息泄露 | 状态/错误不返回密钥；错误信息脱敏（`***`）；无堆栈泄漏明文 Key | `deepseek.test.ts`、`security-llm.test.ts` |
| 默认演示凭据生产风险 | 已披露；production 守卫；本地 127.0.0.1 | `config.ts`、README |
| 未实现功能披露 | README/CHANGELOG 明确列出（无供应商外部订单、无 ML、无多币种、无后台调度、无 TLS/MFA/SSO） | README |

### 成熟度分级（严格区分）

| 级别 | 判定 | 依据 |
|---|---|---|
| **可本机运行** | ✅ 是 | 本地构建、本地 SQLite、本地服务；测试与 E2E 在隔离环境通过 |
| **可可信测试环境运行** | ✅ 是（有保留） | 需自行设置强口令 + 隔离 DB + 关闭演示种子；已知边界清晰 |
| **可内部部署** | ⚠️ 有条件 | 需 TLS/反向代理、强凭据、备份策略、关闭演示种子；当前仅 HTTP 127.0.0.1 默认 |
| **可生产部署** | ❌ 否 | 无 TLS/MFA/SSO/网关限流、默认演示口令、单机 SQLite、无正式运维/备份/监控；非生产安全认证版本 |
| **可公开发行** | ❌ 否 | 需移除开发脚本（`screenshots.mjs` 等）、补充发布流程与安全审查；当前为**本地 RC**，未发布 |

---

## 8. 未检查 / 无法检查项目

1. **事故前真实 DB 的精确状态**（无备份；`2E96…` 不可复现）——无法字节级比对。
2. **事故恢复前污染态备份**（当时建于 `%TEMP%`，已清理）——无法逐条复核删除内容。
3. **事故窗内是否存在真实（非测试）业务事件**——已被删除，无法判定；这是恢复过程的不可逆证据缺口。
4. live DB 的实时 SHA-256（被 API 锁持有；审计用快照代替）。
5. SHM 文件哈希（易失，两次读取不同）。
6. 浏览器 Firefox/WebKit（未安装，未测 → NOT_TESTED）；未运行完整测试套件（为遵守只读；仅复跑经证明隔离的 supplier-quotes 测试）。
7. 生产部署/压测（本次不授权）。

---

## 9. 风险与建议（不执行修复，仅记录）

| 风险 | 级别 | 建议（供后续授权执行） |
|---|---|---|
| 恢复非字节级、005 在事故窗被应用；无事故前备份 | 中 | **停止**在任何真实 DB 上运行 `runMigrations()` 的测试路径（已加 VITEST 守卫）；未来里程碑改为「真实 DB 永不迁移，迁移只在临时库验证」；为真实 DB 建立**变更前快照**（`VACUUM INTO` / 文件复制 + SHA 记录）作为审计基线 |
| 恢复删除时间窗内全部审计事件（含潜在真实事件） | 中 | 审计链不得删除；若必须清理，应保留独立备份与逐条清单；恢复后校验 `audit_state.updated_at` 更新 |
| `audit_state.updated_at` 未更新 | 低 | 修复恢复脚本更新 `updated_at`；本次仅记录 |
| RC 包含指向真实服务且可改密码的 `screenshots.mjs` 等开发脚本 | 低-中 | 正式发布前移除或移出 `scripts/`；README 加警示；确保不被 `npm test`/`npm start` 调用 |
| 事故时间窗内审计缺口不可逆 | 中 | 报告与后续审计须一直注明"恢复后审计链可验证 ≠ 事故前审计完整" |

**P0/P1 发布阻断问题**：未发现（RC 哈希正确、无敏感信息、隔离修复有效、当前 DB 完整）。仅存在上述中低风险与已知限制。

---

## 10. 最终裁决

## **PASS_WITH_RESERVATIONS**

**满足 PASS 的部分**：当前 DB 完整性通过（`integrity_check=ok`、FK 0）；测试隔离修复可靠（源码 + 受控复跑 + 真实 DB 未变）；RC 哈希正确、无敏感文件/真实数据；无未解决 P0/P1。

**保留事项（逐项）**：
1. **无法独立证明事故恢复为字节级一致**（无事故前备份；`2E96884C…` 与当前 `338FB6A8…` 不一致；005 迁移落在事故窗 15:37:32Z，恢复保留了 005 → 事故前真实 DB 很可能只有 38 表/001–004）。
2. **原始审计记录完整性不可证明**；恢复删除了事故窗内全部审计事件并重置锚点，`audit_state.updated_at` 未更新（仍为最后测试写入时间 15:38:43Z）。
3. **恢复过程造成不可逆证据缺口**（事故窗内是否含真实事件无法判定）。
4. **RC 含开发脚本**（`screenshots.mjs` 等指向真实服务，可改密码）——未执行，非敏感泄露，建议正式发布前移除/警示。
5. Firefox/WebKit NOT_TESTED；完整测试套件未在本次只读审计中重跑（仅复跑经证明隔离的 supplier-quotes 测试）。
6. 本次审计**未做任何修复**，仅记录；所有修复建议待后续授权。

---

## 11. 本次审计是否产生数据库写入

**否（0 次）**。审计期间：
- 未对真实 DB、临时 DB 或备份执行任何 INSERT/UPDATE/DELETE/迁移/重建/恢复；
- 仅对 `%TEMP%` 下的**只读快照副本**进行 `sqlite3` 只读查询与 `PRAGMA`（`mode=ro` + `query_only`）；
- 仅执行了经证明隔离的 `supplier-quotes.test.ts`（temp DB），并验证真实 DB 文件 size/mtime 前后不变；
- 新增内容仅限 `docs/oss032-post-audit-001/` 下的报告文件。

---

## 12. 报告文件索引

| 文件 | 内容 |
|---|---|
| `POST_AUDIT_REPORT.md` | 本报告（总览 + 裁决） |
| `INCIDENT_TIMELINE.md` | 事故时间线重建（证据/转述/推断区分） |
| `DATABASE_INTEGRITY.md` | 数据库现状完整性（完整性/迁移/报价） |
| `DATA_RECOVERY_COMPARISON.md` | 事故恢复完整性对比（A/B/C/D） |
| `AUDIT_CHAIN_REVIEW.md` | 审计链五项分别结论 |
| `TEST_ISOLATION_REVIEW.md` | 测试隔离修复审计 |
| `RC_RELEASE_REVIEW.md` | RC 发布前检查 |
| `EVIDENCE_INDEX.md` | 证据索引 |
| `SHA256SUMS.txt` | 本次审计快照/备份/RC 的 SHA-256 |
