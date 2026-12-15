# OSS 0.3.2 — 里程碑总结 / MILESTONE_SUMMARY

| 字段 | 值 |
|---|---|
| 任务 | `DSH-ERP-AGENT-SAAS-V032-MILESTONE-001` |
| 日期 | 2026-12-14 |
| 基线 | v0.3.1（未提交工作区；Git HEAD `0ccbe60`，tag `v0.2.1`） |
| 最终版本 | **0.3.2** |
| 执行引擎 | DeepSeek Harness（DSH） |
| **真实 DeepSeek API 调用** | **0 次（本次未授权；全部用本地 mock）** |
| 费用 | **无新增费用**（未购买/未充值/未改计费） |
| **最终裁决** | **PASS_WITH_RESERVATIONS** |

---

## 1. 结论

在 v0.3.1 基础上完成了 Agent 多轮工具调用可靠性加固、Agent 状态/异常恢复、采购工作流一致性、供应商报价数据基础、UI 业务体验加固、浏览器兼容性与性能基准、安全回归、版本与 RC 交付。

**保留项 / 必须如实披露**：
1. **真实 DeepSeek API 调用为 0**（本次未授权）：多轮 Agent 协议全部通过 **本地 mock HTTP server** 验证，真实在线多轮未复测 → 标记 **NOT_TESTED（需单独授权）**。
2. **真实 DB 测试污染事故**（已修复并恢复，见 §7）。
3. 浏览器仅 **Chromium（Chrome）与 Edge（同为 Chromium 内核）** 实测；**Firefox / WebKit NOT_TESTED**（未安装，不安装系统软件）。
4. 性能基准为本地小规模（每接口 10–20 样本，隔离 DB），**非生产压力测试**。
5. 无供应商外部订单发送 / 无自动询价 / 无付款 / 无 ML 预测 / 无多币种 / 无后台调度。

---

## 2. v0.3.1 基线

| 项 | 值 |
|---|---|
| Git HEAD / tag | `0ccbe601f9c27c94341b3859fb4c4616467b1951` / `v0.2.1` |
| 工作区 | 22 个已跟踪文件已修改 + 26 个未跟踪（v0.3.0/v0.3.1 未提交） |
| 版本 | 0.3.1（server/ui package.json、meta） |
| 表 | 41（迁移 001–005） |
| 测试（基线） | 后端 150、UI 117、隔离 E2E 54 |
| RC | `release/ERP-Agent-SaaS-v0.3.1-rc.tar.gz` SHA `ECEBBB85…2EE0`（保留） |
| 运行服务 | API 8787（PID 19504，当时 v0.2.1）、UI 5180（PID 10456） |
| 真实 DB | SHA `2E96884C…A423`（v0.3.1 状态，41 表） |
| `DEEPSEEK_API_KEY` | 未在本次使用；未读取、未输出、未写入 |

---

## 3. 工作区保护

- 未回退、未覆盖、未删除任何 v0.3.0/v0.3.1 未提交变更；全部为增量修改。
- 未执行 Git 写操作（HEAD 仍 `0ccbe60`、tag 仍 `v0.2.1`）。
- v0.3.0/v0.3.1 RC 包未改动；新增 v0.3.2 RC。
- 未触碰 5180 UI 服务；8787 API 在事故恢复期间按需停止并重启（见 §7）。
- 未删除历史报告/备份/用户文件；临时目录在测试后清理。

---

## 4. Agent 多轮协议测试（P0）

新增 `server/src/agent/llm-protocol.ts`，并新增 `server/src/test/agent-protocol.test.ts`（**17** 项）+ `agent-llm-multiturn.test.ts`（**10** 项）。覆盖 A–L：

| 项 | 覆盖 | 结果 |
|---|---|---|
| A | 单个工具调用（id/tool/args 校验） | ✅ |
| B | 多个工具调用（顺序与 id/结果关联） | ✅ |
| C | 工具结果回传（`tool_call_id` wire 映射） | ✅ |
| D | 多轮连续工具调用（call/result 关联保持） | ✅ |
| E | 多轮上下文恢复（trimContext 保 system + 新消息） | ✅ |
| F | 缺失 `tool_call_id` → 合成 `call_missing_<i>` | ✅ |
| G | 重复 `tool_call_id` → 拒绝（DUPLICATE_TOOL_CALL_ID） | ✅ |
| H | 未知工具名 → 拒绝（UNKNOWN_TOOL）；永久禁止能力无法解析 | ✅ |
| I | 非法 JSON 参数 → 拒绝（INVALID_ARGS） | ✅ |
| J | 模型返回不完整工具调用 → 拒绝 | ✅ |
| K | 超时 / 5xx 错误传播（TIMEOUT / SERVER，maxRetries=0） | ✅ |
| L | 工具调用轮数上限（MAX_TOOL_ROUNDS=3）→ 显式 ROUND_LIMIT | ✅ |

加固点：
- 工具调用白名单 + `evaluatePolicy` + `validateToolArgs` 强校验；模型不能绕过工具执行器；不能通过参数构造 SQL/Shell/Python（无此类工具；参数为 JSON Schema 约束）。
- 失败显式返回错误状态（ROUND_LIMIT / TOOL_FAILED / DENIED / TIMEOUT / SERVER），不伪装成功。
- 禁止无限循环（`MAX_TOOL_ROUNDS=3`、单轮最多 8 个调用）。
- 日志不记录 API Key。

---

## 5. Agent 状态与异常恢复（P1）

| 场景 | 结果 |
|---|---|
| 多轮工具成功（2 轮）→ 基于工具结果的回答 | ✅ |
| 一直返回工具调用 → 达到上限 → ROUND_LIMIT，`ok:false`，`answer:null` | ✅ |
| Provider 超时 → 显式 TIMEOUT，无伪造回答 | ✅ |
| Provider 5xx → 显式错误 | ✅ |
| 工具执行失败 → TOOL_FAILED（不回退为成功） | ✅（代码路径 + UI 展示；单测覆盖错误分支） |
| 重复请求（同问题 2 次）→ 不创建草稿/采购单（只读幂等） | ✅ |
| 模型文字声称已创建 → 后端草稿/审批/采购单状态不变 | ✅ |
| 崩溃恢复（中断 run + 成功工具调用 → 步骤 done） | ✅ |
| 取消 / 并发（既有 agent run cancel + 并发执行测试） | ✅（既有测试） |

**状态区分**：Agent 对话状态（`agent_runs`/`agent_steps`/`tool_calls`）、工具执行状态、采购草稿状态（`inventory_purchase_drafts`）、审批状态（`approvals`）、本地正式采购单（`purchase_orders`，status=draft）互不混淆；**不以模型文字判断业务完成**。

---

## 6. 采购工作流一致性（P2）

新增 `procurement-workflow.test.ts`（**10** 项）：
- 审批摘要覆盖 supplier / qty / unitPrice / currency / total；任一变化摘要不一致。
- 价格变更（待审批时编辑）→ 原审批失效、草稿 `approvalId=null`、旧审批不能执行。
- 已审批草稿编辑 → 409（审批保持有效）。
- 已拒绝审批不可执行；过期审批（强制 expires_at 过去）不可决策/不可执行。
- 重复审批 → 第二次 409；并发审批 → 恰好 1 个成功、1 个 409。
- 跨租户执行/审批 → 404。
- 执行后：`purchaseOrderStatus=draft`、`stockChanged=false`、note 说明未向供应商发送；库存不变。
- 多物料金额精确（`amount = qty × unitPrice`，分单位一致）。
- 缺价 → `pricingComplete=false`，请求审批 409（不可审批）。

**能力边界**：只创建**本地采购单草稿**；**不具备**供应商外部订单发送能力；不自动询价、不付款。

---

## 7. 事故披露：真实 DB 被测试写入并恢复

### 发生了什么
- 新增 `supplier-quotes.test.ts` 顶部有一行 **static import**（`../inventory/supplier-quotes.js`），在 `beforeAll` 设置 `DB_PATH` **之前**就求值了 `config.ts`，导致 `config.dbPath` 解析为**真实** `server/data/erp-agent-saas.db`。
- 因此该测试对真实 DB 执行了：迁移 006（新增 `supplier_quotes` 表）、4 行报价、4 条 `SUPPLIER_QUOTE_CREATED` 审计、若干测试 `USER_LOGIN` 审计 / 26 条 sessions / 74 条 login_attempts。

### 检测与修复
1. 发现后**立即停止**测试；停止 8787 API 释放锁；备份污染态到临时目录。
2. 按「基线时间窗」删除测试产物：审计事件 `ts >= 2026-12-14T15:00Z`、`SUPPLIER_QUOTE_CREATED`、测试窗口 sessions/login_attempts；删除 `supplier_quotes` 表与索引、删除迁移 006 记录；重置 `audit_state` 锚点。
3. 验证恢复：**41 张表、迁移 001–005、审计 9 条、链校验 `chainOk=true`、锚点一致**。
4. 根因修复：移除 static import（改为 beforeAll 内动态导入）；`supplier-quotes.test.ts` 在模块顶层设置 `DB_PATH`（temp）。
5. **全局防护**：`db/client.ts` 在 `VITEST` 环境下拒绝打开真实 `server/data/erp-agent-saas.db`（除非 `ALLOW_REAL_DB_IN_TESTS=1`），并在后续 192 项测试中验证有效。
6. 重跑全量测试后真实 DB 保持干净。

### 现状说明（必须准确）
- 之后重启 v0.3.2 API 时，服务启动会执行 `runMigrations()`，对真实 DB **前向应用**了迁移 006（空 `supplier_quotes` 表，0 行）——这是 v0.3.2 的**预期前向迁移**，不是测试污染。审计仍 9 条、链校验 `chainOk=true`、锚点一致。
- 结论：**测试污染已完全恢复**；当前真实 DB 处于「v0.3.1 数据 + 迁移 006 空表」状态。
- 该事故已如实记录，未隐瞒。

---

## 8. 供应商报价数据基础（P3）

- **迁移 006**：`supplier_quotes`（id, tenant_id, supplier_id, product_id, unit_price_cents, currency, valid_from, valid_until, source, note, requested_by, created_at, updated_at；UNIQUE(tenant, supplier, product, valid_from)）。
- **服务**：`server/src/inventory/supplier-quotes.ts` —— `isQuoteValid`、`listQuotes`、`createQuote`（租户校验/负价/窗口校验/UNIQUE 冲突映射）、`bestValidQuote`、`quoteCoverage`。
- **路由**：`GET /api/inventory/quotes`、`GET /api/inventory/quotes/coverage`（read:all）、`POST /api/inventory/quotes`（write:orders）。
- 测试 `supplier-quotes.test.ts`（**5** 项）：有效期判定、coverage 初始为 `missing_price`（待询价）、创建后选最低有效报价、过期报价被忽略、跨租户/负价/坏窗口拒绝、权限一致。
- **不虚构报价、不自动向供应商询价、不连接外部供应商系统、不付款**；无真实报价时保持 `missing_price`（待询价）。
- 与现有接口兼容：既有库存/补货/草稿接口未改签名；报价为可选数据源，未强制现有流程使用。

---

## 9. UI 实际验收（P4）

- Inventory Intelligence 页 DeepSeek 区：新增 **轮数 / 轮数上限（ROUND_LIMIT）/ 超时 / 工具执行失败** 提示；批准状态 callout（待审批/已审批/已驳回/已执行）与「修改参数后原审批失效，需重新提交审批」提示。
- 未引入静态假数据 / 假 KPI / 假成功；审批仅后端真实状态；无效按钮已按状态禁用。
- 保留 macOS 风格、浅色/深色主题与既有交互约定。
- UI 测试 118（+1 新增错误状态测试）；隔离 E2E 54/54（Chromium；含 DeepSeek 区/未配置诚实降级/E2E A–F）。

---

## 10. 浏览器兼容性（P5）

| 浏览器 | 结果 |
|---|---|
| Chromium（Google Chrome headless） | ✅ 隔离 E2E 54/54，0 console 错误 |
| Edge（Chromium 内核） | ✅ 隔离 E2E 54/54，0 console 错误 |
| Firefox | **NOT_TESTED**（未安装；不安装系统软件） |
| WebKit / Safari | **NOT_TESTED** |

检查范围：页面加载、路由、登录、API 请求、表格/抽屉、Copilot、采购草稿、审批、错误处理、控制台错误。

---

## 11. 性能 P50/P95（P5）

隔离 DB、随机端口、本地 API（`server/scripts/perf-benchmark.mjs`）与本地页面加载（`ui/scripts/perf-ui.mjs`）：

| 项 | 样本 | P50 | P95 |
|---|---:|---:|---:|
| 库存风险 API | 20 | 0.75 ms | 1.30 ms |
| 补货计算 API | 20 | 0.67 ms | 0.89 ms |
| 采购草稿创建 | 20 | 1.99 ms | 2.81 ms |
| 审批请求（request-approval） | 10 | 2.50 ms | 3.02 ms |
| 审批决策（decide） | 10 | 2.10 ms | 2.97 ms |
| 草稿执行（创建本地采购单草稿） | 10 | 3.27 ms | 4.77 ms |
| Agent run 详情轮询 | 20 | 0.44 ms | 0.62 ms |
| UI 页面加载（overview/inventory/agent/parties，各 3 次） | 3 | ~110 ms | ~113 ms |

注：小规模本地基准，非压力测试；`ui/scripts/perf-ui.mjs` 页面加载为「导航到出现预期标题」的时间。

---

## 12. 安全测试结果（P6）

| 项 | 结果 |
|---|---|
| 既有安全测试 `security.test.ts` | ✅ 19/19 |
| `security-llm.test.ts` | ✅ 5/5 |
| `agent-protocol.test.ts` | ✅ 17/17 |
| `agent-llm-multiturn.test.ts`（含 3 项多轮安全隔离） | ✅ 10/10 |
| 多租户（多轮 analyze 仅见本租户数据） | ✅ |
| IDOR / 跨租户审批执行 | ✅ 404 |
| Token 撤销 / RBAC / 登录限流 / 安全响应头 | ✅（既有） |
| 审计链完整性（真实 DB 恢复后） | ✅ `chainOk=true` |
| API Key 脱敏 | ✅ 状态/usage/错误无密钥；本次 0 次调用 |
| 测试隔离防护 | ✅ VITEST 下拒绝真实 DB |

永久禁止能力未放宽：付款、转账、银行账户修改、权限提升、系统管理员修改、任意 SQL/Shell/Python、删除或篡改审计记录。

---

## 13. TypeScript / 测试 / 构建

| 项 | 结果 |
|---|---|
| 后端 tsc | ✅ 0 错误 |
| 后端测试 | ✅ **192 / 192**（14 文件） |
| UI tsc | ✅ 0 错误 |
| UI 测试 | ✅ **118 / 118**（6 文件） |
| 隔离 E2E | ✅ **54 / 54**（Chromium + Edge，0 console 错误） |
| 后端/UI 构建 | ✅ |
| 性能基准 | ✅（见 §11） |

---

## 14. 数据库迁移

- 全新安装：001–006，42 表，幂等 ✅。
- 升级 0.1.0 → 0.3.2：既有用户/数据保留 ✅（`migrations.test.ts`）。
- 真实 DB：按 §7 恢复后为 41 表/001–005；随后 API 启动前向应用 006（空 `supplier_quotes`）。

---

## 15. 未完成 / 限制

- 真实在线多轮 DeepSeek 未复测（未授权；需单独授权）→ **NOT_TESTED**。
- Firefox / WebKit 未测 → **NOT_TESTED**。
- 供应商外部订单发送未实现（当前仅本地采购单草稿）。
- ML 预测、多币种、后台调度未实现。
- 性能为本地小规模基准，非生产压测。

---

## 16. RC 包

| 项 | 值 |
|---|---|
| 文件 | `release/ERP-Agent-SaaS-v0.3.2-rc.tar.gz` |
| SHA-256 | 见 `release/SHA256SUMS-v0.3.2.txt` |
| 排除 | node_modules / dist / *.db* / bootstrap / .env / 密钥 |

---

## 17. 越权情况

**无**。未执行 Git init/add/commit/tag/push、远程/GitHub Release、部署、修改远程/仓库可见性、系统配置修改、购买/充值、Codex、输出密钥。本次唯一涉及真实 DB 的操作是 §7 的**事故恢复**（恢复测试污染前的状态），已完整披露。

---

## 18. 最终裁决

**PASS_WITH_RESERVATIONS**

- 已完成：P0 协议加固与 A–L 测试、P1 恢复测试、P2 采购一致性、P3 供应商报价基础、P4 UI 加固、P5 浏览器（Chromium/Edge）+ 性能、P6 安全回归、P7 版本/文档/RC。
- 保留：真实在线多轮未复测（0 次真实调用，未授权）；Firefox/WebKit 未测；真实 DB 事故已恢复并披露；性能基准为本地小规模。
