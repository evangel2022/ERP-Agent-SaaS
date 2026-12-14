# OSS 0.1.0 — 测试报告

| 字段 | 值 |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / OSS010 / TEST_REPORT` |
| Date | 2026-12-14 |
| **合计** | **后端 22 + UI 102 + E2E 32 = 156 项全部通过** |

---

## 1. 总体结果

| 检查 | 命令 | 结果 |
|---|---|---|
| 后端 TypeScript | `cd apps\erp_agent_saas\server && npx tsc --noEmit -p tsconfig.json` | ✅ 0 错误 |
| UI TypeScript | `cd apps\erp_agent_saas\ui && npx tsc --noEmit -p tsconfig.json` | ✅ 0 错误 |
| 后端测试 | `cd server && npx vitest run` | ✅ **22 通过 / 0 失败 / 0 跳过** |
| UI 测试 | `cd ui && npx vitest run` | ✅ **102 通过 / 0 失败 / 0 跳过** |
| 后端构建 | `cd server && npm run build` | ✅ `dist/index.js` 142 KB |
| UI 构建 | `cd ui && npm run build` | ✅ JS 479 KB (gzip 130 KB) · CSS 51 KB (gzip 9.7 KB) |
| 端到端浏览器 | `node scripts/e2e-check.mjs` | ✅ **32/32 通过，0 控制台错误** |
| 数据库迁移 | `node dist/index.js migrate` | ✅ 幂等（重复执行 0 变化） |
| 种子初始化 | `node dist/index.js seed` | ✅ 幂等（重复执行 0 新增） |
| 重启后持久化 | 停止并重启 API 后查询 | ✅ 数据与登录会话均保留 |
| 本地预览 | `http://127.0.0.1:5180/` | ✅ HTTP 200 |

---

## 2. 后端集成测试（22）

`apps\erp_agent_saas\server\src\test\api.test.ts` — 在进程内启动真实 API（临时数据库），通过真实 HTTP 调用。

| 分组 | 用例 | 结果 |
|---|---|---|
| 健康与元信息 | health 公开；meta 如实声明未实现能力 | ✅ |
| 认证与 RBAC | 无 token 401；坏 token 401；登录返回角色；仓储角色建客户 403；销售角色建客户 200 | ✅ |
| 租户隔离 | contoso 只看到 contoso 客户；contoso 读 northwind 客户 id → 404 | ✅ |
| 校验 | 缺字段 400；重复编号 409；未知路由 404 | ✅ |
| **跨模块销售→库存→审计** | 建单 → 确认（分配库存）→ 出库（扣减）→ 重复出库 409 → 审计链完整 → 营收 KPI 上升 | ✅ |
| 库存安全 | 负库存 409；调整写入并生成流水 | ✅ |
| **Agent 运行时** | 补货场景经审批→完成；重复键幂等；拒绝审批→失败；禁止能力在策略中；终态不可取消 | ✅ |
| 审批 | pending 只能决策一次，第二次 409 | ✅ |
| Copilot | 规则型结构化回答含 evidence；未知输入返回兜底且 confidence=0 | ✅ |

---

## 3. UI 测试（102）

| 文件 | 数量 | 覆盖 |
|---|---|---|
| `App.test.tsx` | 35 | 壳层/导航（20 路由遍历）、主题、Copilot、Agent、审批、12 模块渲染、表格筛选、抽屉、**无上游品牌**、**无演示数据** |
| `CopilotLifecycle.test.tsx` | 29 | 自由定位（11 项：居中/四向/越界/刷新/路由/缩放/触控）、toggle（6 项）、会话持久化（5 项）、运行任务保护（6 项） |
| `FloatingCopilot.test.tsx` | 38 | 浮层几何纯函数、拖拽、点击/拖动冲突、边界、存储、无障碍 |

> 说明：登录门禁引入后，测试通过 `vitest.setup.ts` + `src/test/harness.ts` 提供一个确定性的 `fetch` mock 与有效会话 token；原本依赖静态演示数据的断言已改写为真实 API 语义（**未删除任何有效测试**）。

---

## 4. E2E 浏览器测试（32）

`node scripts/e2e-check.mjs`，驱动无头 Chrome 连接**真实后端**：

| 检查 | 结果 |
|---|---|
| 未登录访问显示真实登录页 | ✅ |
| 通过登录表单登录成功，壳层渲染 | ✅ |
| 获得并存储真实 bearer token | ✅ |
| 概览标题渲染（企业经营总览） | ✅ |
| 概览营收 KPI 与数据库一致（¥6.1 万） | ✅ |
| 概览显示实时库存/风险数据 | ✅ |
| 21 条路由全部渲染（节点数 > 20） | ✅ |
| 客户页「新建客户」打开真实弹窗 | ✅ |
| **通过 UI 创建的客户持久化到数据库** | ✅（delta=+1） |
| 刷新后会话保持（token 恢复） | ✅ |
| Copilot 面板打开 | ✅ |
| Copilot 返回带证据的规则型回答 | ✅ |
| 控制台错误 | **0** |

---

## 5. 关键验收点验证（任务书 §I）

| # | 验收点 | 验证方式 | 结果 |
|---|---|---|---|
| 1 | 创建的数据真实写入数据库 | E2E 经 UI 建客户 → 直接查 API 确认 | ✅ |
| 2 | 重启服务后数据仍存在 | 停止/重启 API 后客户数不变（7→7），旧会话仍有效 | ✅ |
| 3 | 修改数据后其他关联页面同步 | 销售确认/出库后库存、概览营收同步变化（后端测试） | ✅ |
| 4 | 审批状态在重启后保持 | 审批写入 SQLite（`approvals` 表） | ✅ |
| 5 | Agent 任务与会话能恢复 | 任务在 `agent_runs` 持久化，服务端 tick 推进 | ✅ |
| 6 | 关闭 Copilot 不中断任务 | `does not cancel a running task` + 无 cancel 请求 | ✅ |
| 7 | 无效权限请求被后端拒绝 | RBAC 403、租户隔离 404（后端测试） | ✅ |
| 8 | 未实现功能不假装成功 | `待接入` 徽标 + `/api/meta` 的 `notImplemented` | ✅ |

---

## 6. 修复的缺陷（开发过程中）

| # | 缺陷 | 修复 |
|---|---|---|
| 1 | `/api/auth/login` 前被拦截为 401（public path 列表缺失） | 将 login/logout 加入公开路径 |
| 2 | 迁移目录在打包后解析错误（`dist/` 层级） | 改为 `config.root/migrations` |
| 3 | `node:sqlite` 参数类型 `unknown` 不接受 | 定义 `SqlParam` 联合类型 |
| 4 | 绑定路径 `src/lib/mock.ts` 类型迁出 | 新建 `lib/viewTypes.ts`，删除 `mock.ts` |
| 5 | Copilot 面板 evidence 字段与新 API 形状不符 | 改为 `answer.evidence.*` |
| 6 | 登录后测试未注入 token → 全部失败 | 测试 harness 注入 token |
| 7 | 路由切换后浮层未定位导致 `NaN` 断言 | 测试等待定位完成 |
| 8 | 运行时任务列表标题同时出现在列表和详情 → 多元素匹配 | 改为等待"任务列表"容器 |

---

## 7. 已知覆盖缺口（如实）

| 缺口 | 原因 |
|---|---|
| 并发写入压力测试 | SQLite `BEGIN IMMEDIATE` 已保证原子性；未做高并发压测 |
| 真实 LLM 输出测试 | LLM 未配置（`LLM_PROVIDER=none`），只有规则引擎 |
| 浏览器矩阵 | 仅 Chromium（headless） |
| 视觉回归基线 | 截图作为证据，非基线 |
| 负载/性能 | 未做基准测试 |
| 跨浏览器 E2E | 未执行 |
