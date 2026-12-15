# OSS 0.3.3 — 测试报告 / TEST_REPORT

| 字段 | 值 |
|---|---|
| 任务 | `DSH-ERP-AGENT-SAAS-V033-MILESTONE-001` |
| 日期 | 2026-12-15 |
| 版本 | 0.3.3 |
| **合计** | **后端 229 + UI 120 + 隔离 E2E 59 = 408 项通过（Chrome）；Edge 另 59 项通过** |
| 真实 DeepSeek 调用 | **0 次**（未授权；全部本地 mock） |

---

## 1. 总体结果

| 检查 | 结果 |
|---|---|
| Server `npx tsc --noEmit` | ✅ 0 错误 |
| Server `npx vitest run` | ✅ **229 / 229**（17 文件） |
| UI `npx tsc --noEmit` | ✅ 0 错误 |
| UI `npx vitest run` | ✅ **120 / 120**（7 文件） |
| 隔离 E2E（Chromium/Chrome） | ✅ **59 / 59**，0 console 错误 |
| 隔离 E2E（Edge，Chromium 内核） | ✅ **59 / 59**，0 console 错误 |
| Server build / UI build | ✅ |
| 迁移 001–007 | ✅ 幂等；全新安装 43 表；0.1.0→0.3.3 升级 |
| 真实 DB | ✅ 未修改（size/mtime 与基线一致） |
| 密钥泄露扫描 | ✅ 0 命中 |

---

## 2. 后端测试（229，17 文件）

| 文件 | 数量 | 说明 |
|---|---:|---|
| `api.test.ts` | 22 | 既有 API 回归 |
| `security.test.ts` | 19 | 登录/限流/撤销/RBAC/生产守卫/审计链/安全头 |
| `modules.test.ts` | 26 | 生产/HR/报表/自动化/通知/搜索/AI 降级 |
| `migrations.test.ts` | 5 | 001–007 幂等、43 表、health=0.3.3、0.1.0→0.3.3 |
| `agent-recovery.test.ts` | 3 | 崩溃恢复、403 |
| `inventory-engine.test.ts` | 27 | 补货计算 |
| `inventory-intelligence.test.ts` | 19 | 库存智能 P0–P3、E2E A–F |
| `deepseek.test.ts` | 22 | Mock 协议 |
| `agent-llm.test.ts` | 2 | Mock 端到端 |
| `agent-protocol.test.ts` | 17 | A–L 协议 |
| `agent-llm-multiturn.test.ts` | 10 | 多轮 + 恢复 + 租户隔离 |
| `procurement-workflow.test.ts` | 10 | 采购/审批一致性 |
| `supplier-quotes.test.ts` | 5 | 供应商报价 |
| `security-llm.test.ts` | 5 | agent-llm 安全 |
| **`audit-integrity.test.ts`** | **18**（新） | 正常业务审计、系统维护/恢复事件、权限边界、幂等、篡改、非法输入、5 状态语义、多租户、写入失败 |
| **`test-isolation.test.ts`** | **13**（新） | 隔离策略 A–H（temp 允许、真实拒绝、未设置拒绝、真实目录拒绝、晚设置拒绝、并行隔离、端口/URL、旧脚本拒绝） |
| **`dev-scripts.test.ts`** | **6**（新） | 危险脚本不在 app scripts（RC 排除）、dev-tools 存在、opt-in 守卫、无 flag 拒绝 exit3、安全脚本保留 |

## 3. UI 测试（120，7 文件）

| 文件 | 数量 |
|---|---:|
| `App.test.tsx` | 36 |
| `FloatingCopilot.test.tsx` | 38 |
| `CopilotLifecycle.test.tsx` | 29 |
| `Oss020Modules.test.tsx` | 6 |
| `Oss020Login.test.tsx` | 3 |
| `Oss030Inventory.test.tsx` | 6 |
| **`Oss033Audit.test.tsx`** | **2**（新） | 5 状态独立标志 + 恢复事件列表 |

## 4. 隔离 E2E（59，Chrome + Edge）

新增 5 项 v0.3.3 检查：
- 审计完整性返回 5 个独立 flag（非单一布尔）
- 链有效但历史完整性未声明（CHAIN_VALID + HISTORY_UNKNOWN）
- `/api/system-events` 返回哈希链
- `/api/system-events/recovery` 未认证 401
- 隔离 E2E 服务器 DB 位于 temp（非 server/data）

原有 54 项保留（health=0.3.3、DeepSeek 诚实降级、E2E A–F、路由/登录/表格/抽屉、copilot 等）。
浏览器：Chrome headless、Edge headless。Firefox/WebKit **NOT_TESTED**。

## 5. 迁移与升级

- 全新安装：001–007，43 表，幂等（两次 `migrate`）。
- 升级：0.1.0→0.3.3 既有用户/数据保留（`migrations.test.ts`）。
- 迁移文件完整并进入 RC。

## 6. 真实 / Mock / 未验证

| 类别 | 内容 |
|---|---|
| 真实在线 | **0 次**（未授权） |
| Mock 验证 | 多轮协议、工具调用、审计/隔离/采购/供应商报价等全部单元/集成/E2E（本地） |
| 未验证 | 真实在线多轮；Firefox；WebKit；生产部署/压测 |

## 7. 测试入口隔离

- Vitest：`vitest.config.ts` globalSetup + `getDb()` 守卫；所有测试文件 temp `DB_PATH`。
- Node 脚本：e2e-check / perf-benchmark / perf-ui 导入 `test-isolation.mjs` 守卫 + `ERP_TEST_MODE=1`。
- 危险脚本：`dev-tools/` + 默认拒绝（exit 3）。
- 本次全程真实 DB 文件 size/mtime 未变。

## 8. 未做 / 限制

- 生产部署、压测、TLS/MFA 等未验证（未实现，见 DEPLOYMENT_SECURITY.md）。
- 未运行真实在线调用。
- Git 发布/部署：禁止，未执行。
