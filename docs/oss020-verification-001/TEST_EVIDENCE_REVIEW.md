# OSS 0.2.0 — 测试证据复核 / TEST_EVIDENCE_REVIEW

| 字段 | 值 |
|---|---|
| 审计编号 | `OSS020-VERIFICATION-001` |
| 方法 | 逐文件检查断言 + 独立重跑（只读、隔离临时库） |
| 日期 | 2026-12-14 |

---

## 1. 原始测试声明 vs 独立复核

| 声明（TEST_REPORT） | 独立重跑 | 结果 |
|---|---|---|
| 后端 **73/73**（5 文件） | `cd server && npx vitest run` | ✅ **73/73**（migrations 3, security 11, deepseek 16, modules 21, api 22） |
| UI **111/111**（5 文件） | `cd ui && npx vitest run` | ✅ **111/111**（FloatingCopilot 38, Oss020Login 3, Oss020Modules 6, App 35, CopilotLifecycle 29） |
| E2E **40/40** | 未安全重跑（见 §4） | ⚠️ **NOT_REPRODUCED** |
| server tsc 0 错误 | ✅ | 0 |
| ui tsc 0 错误 | ✅ | 0 |
| 构建成功 | ✅（dist 存在） | — |
| 迁移幂等 | ✅（独立库） | ✅ |
| 服务启动 | ✅（隔离实例启动成功） | ✅ |
| 迁移测试 3 项 | ✅ 重跑通过 | ✅ |

---

## 2. 测试文件与断言核对

### 2.1 `api.test.ts`（22）— 保留的 0.1.0 回归
- 登录助手：注入 `ADMIN_PASSWORD="Test-Admin-Pass-0001"`、`DEMO_PASSWORD="Test-Demo-Pass-0001"`。
- **重点**：该文件**不验证默认安装口令**（因 env 被覆盖）。
- 实际断言均为真（重跑通过）：认证/RBAC/租户隔离/校验/销售→库存→审计/Agent/审批/Copilot。

### 2.2 `security.test.ts`（11）
- `FORCE_PASSWORD_CHANGE="1"` 设置（L65）→ 测试的是强制改密分支，**不是默认安装**。
- "old default passwords are rejected"（L95-100）通过的前提是 `admin@northwind.local` 的密码已被设为 `Test-Admin-Pass-0001`（L59）。**该测试不能证明默认安装下旧默认密码失效**（见 SECURITY_FINDINGS §1.1）。
- 其余断言（限流 429、改密改旧 token、弱密码、logout-all、安全头、审计篡改/截断）真实通过。

### 2.3 `modules.test.ts`（21）
- 生产：BOM/工单/缺料 409/重复领料 409/工序/完工 409/并发完工唯一 — 重跑通过。
- HR：部门/职位/员工/变更记录/403 门 — 通过。
- 报表：口径区分、三表 note、非法期间 400 — 通过。
- 自动化：允许/拒绝动作、幂等、禁止工具 400、权限 403 — 通过。
- 通知/搜索：通过。
- **注意**：测试创建多个 BOM/工单/员工在临时库；独立重跑时均通过。

### 2.4 `deepseek.test.ts`（16）
- 使用 **本地 `node:http` mock**（`127.0.0.1:0`）；`grep api.deepseek.com` 为空 → **无真实网络调用**。
- 覆盖：成功、429→200、401 不重试、5xx 重试、超时、取消、畸形、未配置、用量环、URL 拼装、Retry-After、maxTokens。
- 重跑 ✅ 16/16。

### 2.5 `migrations.test.ts`（3）
- 全新库 001/002/003 + 幂等、seed 幂等、编译后服务启动 health。
- 重跑 ✅ 3/3。

### 2.6 UI 测试（111）
- 全部通过 `vitest.setup.ts` 安装的 fetch mock（`installTestFetch`）与测试 token（`installTestAuth`）；
- 独立重跑确认**不依赖真实后端**；真实库 mtime（21:36:42）在审计开始前未变。
- `Oss020Login.test.tsx` 覆盖：强制改密步骤、改密后新 token、弱密码客户端拒绝。
- `Oss020Modules.test.tsx` 覆盖：ProductionPage/HrPage/AutomationsPage/NotificationsPage/ReportsPage/SearchResults。

---

## 3. 测试覆盖范围评估

| 覆盖项 | 状态 |
|---|---|
| 原有 UI 2.0/2.1/2.2 回归 | ✅（38+29+35 含在 111 内） |
| 0.1.0 后端回归 | ✅（api.test.ts 22） |
| 六新模块单测/集成 | ✅（modules.test.ts 21） |
| API 权限测试 | ✅（api/security/modules 内的 403） |
| 多租户隔离 | ✅（api.test.ts `tenant isolation`） |
| Agent 状态机与恢复 | ✅（api.test.ts `agent runtime`；恢复逻辑未见直接单测 → 见下） |
| DeepSeek 协议测试 | ✅（16 Mock） |
| 迁移与升级测试 | ⚠️ `migrations.test.ts` 覆盖全新安装；**未覆盖 0.1.0→0.2.0 升级**（独立审计补做，见 SECURITY_FINDINGS §1.3） |
| 全文搜索权限 | ✅（modules.test.ts） |
| 自动化幂等 | ✅（modules.test.ts） |
| 并发/重复请求 | ✅（modules.test.ts 并发完工） |
| 浏览器 E2E | ⚠️ 未重跑（安全原因） |
| 数据库持久化 | ✅（migrations + 重启） |
| 全新环境安装/启动 | ✅（migrations.test.ts） |

---

## 4. 未验证 / NOT_REPRODUCED 项

| 项 | 原因 | 判定 |
|---|---|---|
| **E2E 40/40**（`e2e-check.mjs`） | 脚本 `resetLocalState()` 会**删除真实 `server/data/` 数据库并重新 seed**（`e2e-check.mjs` L50-71），违反"不得修改原数据库"边界 | **NOT_REPRODUCED** |
| 真实 DeepSeek 在线调用 | 无 API Key、且明确禁止产生费用 | **NOT_TESTED** |
| 升级路径（0.1.0→0.2.0） | 原测试套件未覆盖 | 审计已独立补做（隔离临时库） |
| 跨浏览器 | 仅 Chromium | 未做 |
| 负载/高并发压测 | 未做 | 未做 |
| 视觉回归 | 无基线 | 未做 |

**E2E 等价验证（隔离实例上已做）**：
未认证 → 401；demo 登录 → token；overview KPI 来自 DB；UI 等价建客户落库；
reports 口径区分；copilot 返回证据。与 E2E 声称的检查项对应，但**不是**运行原脚本的证明。

---

## 5. 测试质量观察

- 测试数量多、覆盖广，多数为行为断言（非仅 render）。
- ⚠️ **"旧默认密码拒绝"测试依赖环境覆盖，不能证明默认安装** → 属**误导性测试**。
- ⚠️ `e2e-check.mjs` 作为"可重复"验证会破坏数据 → **不是安全的验收命令**（应在独立环境/副本上跑）。
- ℹ️ 测试断言指标合理，未发现"空测试"或 always-true 断言。
- ✅ 回归测试保留（未删除 0.1.0 测试；登录方式改写已在 TEST_REPORT 说明）。

---

## 6. 结论

- 后端 73、UI 111 **可独立复现**；类型检查/构建/迁移幂等/服务启动均通过。
- E2E 40 因脚本破坏数据 **不可安全重跑** → 标注 NOT_REPRODUCED。
- 认证测试存在**环境依赖导致的误导**（"旧默认密码已失效"不成立）。
- 升级路径测试缺失（审计补测发现 `must_change_password=0` 问题）。
