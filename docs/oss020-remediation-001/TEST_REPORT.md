# OSS 0.2.1 — 测试报告 / TEST_REPORT

| 字段 | 值 |
|---|---|
| 任务 | `OSS020-REMEDIATION-001` |
| 日期 | 2026-12-14 |
| **合计** | **后端 91 + UI 111 + E2E 41 = 243 项全部通过** |

---

## 1. 总体结果

| 检查 | 命令 | 结果 |
|---|---|---|
| 后端 TypeScript | `cd apps\erp_agent_saas\server && npx tsc --noEmit -p tsconfig.json` | ✅ 0 错误 |
| 后端测试 | `cd server && npx vitest run` | ✅ **91 / 91**（6 文件） |
| UI TypeScript | `cd apps\erp_agent_saas\ui && npx tsc --noEmit -p tsconfig.json` | ✅ 0 错误 |
| UI 测试 | `cd ui && npx vitest run` | ✅ **111 / 111**（5 文件） |
| 隔离 E2E | `node apps\erp_agent_saas\ui\scripts\e2e-check.mjs` | ✅ **41 / 41**，0 console 错误（可重复） |
| 后端构建 | `cd server && npm run build` | ✅ `dist/index.js` |
| UI 构建 | `cd ui && npm run build` | ✅ `dist/` |
| 迁移幂等 | `node dist/index.js migrate` ×2 | ✅ 001–004 无新增 |
| 全新安装 | 临时库默认 env | ✅ 8 用户、must=0、scrypt |
| 0.1.0 升级 | 临时 001-only → migrate | ✅ id/租户/角色/哈希保留 |
| 服务启动 | 隔离实例 `/api/health` | ✅ version 0.2.1 |

---

## 2. 后端测试（91）

| 文件 | 数量 | 覆盖 |
|---|---:|---|
| `api.test.ts` | 22 | 原有 0.1.0 回归（认证/RBAC/租户/校验/销售→库存→审计/负库存/Agent/审批/Copilot） |
| `security.test.ts` | **19**（+8） | 简单登录策略（演示账号登录、错误密码、scrypt、must=0）、生产凭据守卫（拒绝/通过/禁用演示）、**router-level RBAC（DEF-02）**、改密/限流/撤销/错误不暴露/安全头、审计链篡改/截断 |
| `modules.test.ts` | **26**（+5） | 生产（+ **DEF-03 取消冲回 5 项**：draft/已领料/多物料/并发/已完工）、HR、财务报表、自动化、通知、搜索、AI 降级 |
| `migrations.test.ts` | **5**（+2） | 001–004 幂等、默认 env 全新安装（must=0/scrypt）、seed 幂等、服务启动 health=0.2.1、**0.1.0→0.2.1 升级** |
| `agent-recovery.test.ts` | **3**（新增） | `recoverInterruptedRuns`（有成功 tool_call→done；无→保留）、模块级 router 403 |
| `deepseek.test.ts` | 16 | DeepSeek Mock HTTP 协议测试（无在线调用） |

**新增/改变合计**：+18（73 → 91）。

---

## 3. UI 测试（111）

| 文件 | 数量 | 覆盖 |
|---|---:|---|
| `FloatingCopilot.test.tsx` | 38 | Copilot 浮层几何/拖拽/toggle/存储/无障碍（保留） |
| `App.test.tsx` | 35 | 壳层/导航/主题/抽屉/表格（保留） |
| `CopilotLifecycle.test.tsx` | 29 | Copilot 生命周期（保留） |
| `Oss020Modules.test.tsx` | 6 | 六模块页面（保留） |
| `Oss020Login.test.tsx` | 3 | **改写**：简单登录表单+演示账号提示、登录成功存 token、401 错误提示 |

---

## 4. 隔离 E2E（41）

`node apps/erp_agent_saas/ui/scripts/e2e-check.mjs`（独立临时目录/DB/随机端口）：

- health + version 0.2.1；未登录见登录页；演示账号登录（无强制改密）→ 壳层 → token
- overview KPI 来自隔离 DB；22 条路由渲染
- UI 建客户 → 隔离 DB 持久化（delta=1）；刷新会话保持
- 5 个新模块真实内容；报表口径区分；Copilot 真实回答
- **console errors: 0**；**41/41**（连续两次运行均通过）
- 不触碰真实 DB/服务；临时目录清理干净

---

## 5. 关键验收点对照

| 任务书要求 | 结果 |
|---|---|
| 凭证安全/密码变更后会话处理 | ✅ 改密后旧 token 失效 |
| 多租户隔离 | ✅ 回归通过 |
| Agent 场景越权修复 | ✅ 403 |
| 工单取消冲回 | ✅ 300→298→300 |
| 表数/页数/版本 | ✅ 38/22/0.2.1 |
| 升级兼容 | ✅ 不强制改密、保留账号 |
| E2E 隔离可重复 | ✅ |
| 不删除失败测试/不跳断言 | ✅ 仅按新策略改写登录测试，其余断言保留 |
| DeepSeek 在线 | NOT_TESTED（如实） |
| 跨浏览器/压测/视觉回归 | NOT_TESTED（如实） |
