# OSS 0.3.2 — 测试报告 / TEST_REPORT

| 字段 | 值 |
|---|---|
| 任务 | `DSH-ERP-AGENT-SAAS-V032-MILESTONE-001` |
| 日期 | 2026-12-14 |
| 版本 | 0.3.2 |
| **合计** | **后端 192 + UI 118 + 隔离 E2E 54 = 364 项通过** |
| **真实 DeepSeek 调用** | **0 次**（未授权；全部本地 mock） |

---

## 1. 总体结果

| 检查 | 结果 |
|---|---|
| 后端 `npx tsc --noEmit -p tsconfig.json` | ✅ 0 错误 |
| 后端 `npx vitest run` | ✅ **192 / 192**（14 文件） |
| UI `npx tsc --noEmit -p tsconfig.json` | ✅ 0 错误 |
| UI `npx vitest run` | ✅ **118 / 118**（6 文件） |
| 隔离 E2E（Chromium） | ✅ **54 / 54**，0 console 错误 |
| 隔离 E2E（Edge/Chromium） | ✅ **54 / 54**，0 console 错误 |
| 后端/UI 构建 | ✅ |
| 性能基准 | ✅（`PERF_REPORT.md`） |

---

## 2. 后端测试（192，14 文件）

| 文件 | 数量 | 说明 |
|---|---:|---|
| `api.test.ts` | 22 | 既有 API 回归 |
| `security.test.ts` | 19 | 登录/限流/撤销/RBAC/生产守卫/审计链/安全头 |
| `modules.test.ts` | 26 | 生产/HR/报表/自动化/通知/搜索/AI 降级 |
| `migrations.test.ts` | 5 | 001–006 幂等、全新安装 42 表、seed 幂等、health=0.3.2、0.1.0→0.3.2 升级 |
| `agent-recovery.test.ts` | 3 | 崩溃恢复、router 403 |
| `inventory-engine.test.ts` | 27 | 补货纯计算 |
| `inventory-intelligence.test.ts` | 19 | 库存智能 P0–P3、E2E A–F、Agent 运行时 |
| `deepseek.test.ts` | 22 | Mock 协议：文本/JSON/工具调用/映射/tool_call_id 回归 |
| `agent-llm.test.ts` | 2 | Mock 端到端：第 2 轮 `tool_call_id`、R2 不执行 |
| `agent-protocol.test.ts` | **17** | P0 协议 A–L（缺/重复 id、未知工具、非法 JSON、schema、裁剪、上限、超时/5xx） |
| `agent-llm-multiturn.test.ts` | **10** | P0 多轮（轮数上限/超时/500）+ P1 状态/恢复 + P6 多轮租户隔离 |
| `procurement-workflow.test.ts` | **10** | P2 审批绑定/失效/过期/重复/并发/跨租户/幂等/金额/缺价 |
| `supplier-quotes.test.ts` | **5** | P3 报价有效期/coverage/待询价/拒绝非法/权限 |
| `security-llm.test.ts` | 5 | agent-llm 401/降级/只读/租户/无密钥 |

---

## 3. UI 测试（118，6 文件）

| 文件 | 数量 |
|---|---:|
| `App.test.tsx` | 36 |
| `FloatingCopilot.test.tsx` | 38 |
| `CopilotLifecycle.test.tsx` | 29 |
| `Oss020Modules.test.tsx` | 6 |
| `Oss020Login.test.tsx` | 3 |
| `Oss030Inventory.test.tsx` | **6**（+1：ROUND_LIMIT/TIMEOUT/工具失败状态） |

---

## 4. 隔离 E2E（54，Chromium + Edge）

- 独立临时目录 / temp DB / 随机端口；不触碰真实 DB、真实服务（8787/5180）。
- health version **0.3.2**；登录、overview、23 路由、UI 建客户落库、刷新保持、新模块内容。
- DeepSeek 区：无 Key 时 `configured=false`、analyze 诚实降级。
- E2E A–F：全链路、拒绝、篡改失效、重复执行、跨租户 404、AI 降级。
- 0 console 错误；临时目录清理。
- 浏览器：Chrome headless、Edge headless。

---

## 5. 真实 / Mock / 未验证 区分

| 类别 | 内容 |
|---|---|
| **真实在线** | 本次 **0 次**（未授权）。v0.3.1 的 18 次调用记录见 `docs/oss031/`。 |
| **Mock 验证** | 全部多轮协议、工具调用、错误码、round-limit、R0/R2 行为、租户隔离（本地 mock HTTP server）。 |
| **未验证（NOT_TESTED）** | 真实在线多轮 DeepSeek；Firefox；WebKit；生产级压测。 |

---

## 6. 事故与恢复记录

详见 `MILESTONE_SUMMARY.md` §7。摘要：
- 测试 `supplier-quotes.test.ts` static import 导致 config 在 DB_PATH 设置前求值 → 写入真实 DB（迁移 006 + 4 报价 + 测试审计/会话）。
- 已恢复至 41 表 / 001–005 / 9 审计 / 链校验 `chainOk=true`；加全局防护（VITEST 下拒绝真实 DB）。
- 重启 v0.3.2 API 时前向应用迁移 006（空表）。

---

## 7. 安全回归

- `security.test.ts` 19/19、`security-llm.test.ts` 5/5、`agent-protocol.test.ts` 17/17、`agent-llm-multiturn.test.ts` 10/10。
- 多租户/IDOR/审批绑定/并发/幂等/审计链/撤销/限流/RBAC 全部通过。
- 永久禁止能力未放宽。

---

## 8. 未验证 / 未做

- 真实在线 DeepSeek 多轮（需授权）；跨浏览器（Firefox/WebKit）；生产压测；供应商外部订单；ML 预测；多币种；后台调度。
- Git 写 / 远程 / 部署：未执行（禁止）。
