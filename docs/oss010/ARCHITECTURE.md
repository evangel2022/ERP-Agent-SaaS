# OSS 0.1.0 — 架构说明 / Architecture

| Document ID | `ERP-AGENT-SAAS-001 / OSS010 / ARCHITECTURE` |
|---|---|
| Version | 0.1.0 |

---

## 1. 总览

```
┌──────────────────────────────────────────────────────────────────────┐
│  Browser  (React 19 + TS + Vite)                                     │
│  26 pages · Global Copilot rail · draggable robot entry              │
│  src/lib/api.ts ── typed client ── Authorization: Bearer <token>     │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ HTTP 127.0.0.1:8787
┌───────────────────────────────▼──────────────────────────────────────┐
│  Local API server  (Node 22+, node:http, zero runtime deps)          │
│  routes/: meta auth parties products stock sales purchasing finance  │
│           approvals agent overview governance                        │
│  lib/:    auth(RBAC) · audit(hash chain) · validate · errors · log   │
│  agent/:  tools(registry+policy) · runtime(state machine) · copilot  │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ node:sqlite  (WAL, foreign keys, BEGIN IMMEDIATE)
┌───────────────────────────────▼──────────────────────────────────────┐
│  erp-agent-saas.db  (single file, migrations in server/migrations/)  │
└──────────────────────────────────────────────────────────────────────┘
```

**后端零运行时依赖**：HTTP 用 `node:http` 自实现小路由，数据库用 Node 内置 `node:sqlite`。

---

## 2. 代码结构

```
apps/erp_agent_saas/
├── server/
│   ├── migrations/001_init.sql      完整 schema
│   ├── src/
│   │   ├── index.ts                 入口：migrate/seed/server + agent tick
│   │   ├── config.ts                环境变量
│   │   ├── http.ts                  路由、CORS、JSON、统一错误
│   │   ├── db/
│   │   │   ├── client.ts            DatabaseSync 单例、事务封装
│   │   │   ├── migrate.ts           有序 SQL 迁移 + schema_migrations
│   │   │   └── seed.ts              幂等种子数据
│   │   ├── lib/
│   │   │   ├── auth.ts              登录/令牌/RBAC
│   │   │   ├── audit.ts             哈希链审计
│   │   │   ├── validate.ts          输入校验
│   │   │   ├── util.ts              id/money/hash/time
│   │   │   └── log.ts               结构化 JSON 日志
│   │   ├── agent/
│   │   │   ├── tools.ts             工具注册表 + 策略引擎 + 禁止能力
│   │   │   ├── runtime.ts           任务状态机 + tick 推进
│   │   │   └── copilot.ts           规则型业务分析
│   │   └── routes/                  各域路由
│   └── src/test/api.test.ts         22 个集成测试
└── ui/
    ├── src/lib/api.ts               类型化 API 客户端
    ├── src/lib/http.ts              fetch 封装 + token 存储
    ├── src/App.tsx                  登录门禁 + 壳层 + Copilot 状态
    ├── src/components/              shell / copilot / ui
    ├── src/pages/                   workbench / ai / erp / govern / Login
    ├── src/test/harness.ts          测试用 fetch mock
    └── scripts/                     e2e-check / close-check / screenshots
```

---

## 3. 请求生命周期

1. `fetch` 携带 `Authorization: Bearer <token>`
2. `http.ts` 解析 token → `resolveToken` 查 `sessions` → `SessionContext { user, tenantId, role }`
3. 路由匹配 → 若不是公开路径且无 session → **401**
4. `requirePermission(ctx.session, perm)` → 无权限 → **403**
5. 处理函数内所有 SQL 带 `tenant_id`；越权 id → **404**
6. 成功 → JSON；失败 → `{ error: { code, message, details } }`
7. 结构化日志记录 `method/path/status/ms`

---

## 4. 数据模型要点

| 约定 | 值 |
|---|---|
| ID | UUID 字符串 |
| 金额 | 整数分（cents），`toCents`/`toYuan` 转换 |
| 时间 | ISO-8601 UTC |
| 租户 | 每张业务表带 `tenant_id`，查询强制过滤 |
| 状态机 | 销售/采购/发票/审批/Agent 任务均有明确状态枚举 |
| 事务 | `withTransaction`（`BEGIN IMMEDIATE`），库存/出库/审批在事务内 |
| 约束 | `CHECK (on_hand >= 0)`、`UNIQUE(tenant_id, code/number)`、外键开启 |

---

## 5. 库存一致性

- 确认订单：`on_hand` 不变，`allocated += qty`（可用量校验）
- 出库：`on_hand -= qty`，`allocated -= qty`，写 `stock_movements(kind=issue)`
- 调整：`applyStockMovement` 在 `BEGIN IMMEDIATE` 内读-改-写，`on_hand + delta < 0` → 409
- 所有变化写流水，可追溯

---

## 6. Agent Runtime

```
draft/queued → running → completed
                 ├→ waiting_approval → (approved) → running → completed
                 │                    └ (rejected/expired) → failed
                 ├→ waiting_input
                 ├→ failed
                 └→ cancelled
```

- 状态在 `agent_runs` 持久化，服务端 `setInterval(tick)` 推进
- 与 UI 生命周期解耦：关闭 Copilot、离开页面、重启浏览器均不中断
- 工具调用写 `tool_calls`（含 `decision`），审批写 `approvals`
- 幂等键 `idempotency_key` 去重

详见 [AGENT_SECURITY.md](AGENT_SECURITY.md)。

---

## 7. 前端状态

| 状态 | 拥有者 | 说明 |
|---|---|---|
| `banner`（会话/租户/用户） | `App.tsx` | 登录后从 `/api/auth/me` 取得 |
| Copilot 会话/消息 | `App.tsx` | 关闭面板不丢失（UI 2.2 保证） |
| Copilot 面板 UI 状态 | `useCopilotPanelState` | draft / reviewed / scrollTop |
| 业务数据 | 各页面局部 `useAsync` | 每次进入/操作后从 API 拉取 |
| 浮层位置 | `FloatingCopilot` + localStorage | 比例坐标，自由定位 |

**没有全局状态库**：业务数据单一来源是后端，页面按需加载即可，避免副本不一致。

---

## 8. 关键设计取舍

| 取舍 | 理由 |
|---|---|
| SQLite 而非 PostgreSQL | 零安装、单文件、Windows 友好；MVP 足够 |
| 同进程跑 Agent tick | 避免额外进程/队列；后续可拆出独立服务 |
| 规则型 Copilot（LLM 可插拔） | 不伪造模型输出；未配置模型时诚实说明 |
| 前端不缓存业务数据 | 保证跨页面一致，读到的永远是最新 |
| 单进程单文件 | 简化部署；并发限制已记录 |
