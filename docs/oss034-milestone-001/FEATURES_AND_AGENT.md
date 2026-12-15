# OSS 0.3.4 — 功能说明 & Agent 使用与审批 / FEATURES_AND_AGENT

| 字段 | 值 |
|---|---|
| 版本 | 0.3.4 |
| 界面 | 23 个页面，4 个导航组；macOS 风格；浅色/深色主题 |

---

## 1. 功能地图（已实现并测试）

| 领域 | 能力 |
|---|---|
| 主数据 | 客户、供应商、产品（SKU）、仓库 |
| 销售 | 销售订单 → 确认（库存分配）→ 发货（扣减库存）；重复发货 409 |
| 采购 | 供应商、采购单、收货入库；本地采购单草稿 |
| 库存 | 库存余额、库存流水、库存调整（拒绝负库存） |
| 库存智能（0.3.0） | 风险分析 → 可解释补货建议 → 采购草稿 → 审批 → 执行（本地采购单草稿，status=draft，不发供应商，不改库存） |
| 供应商报价（0.3.2） | `supplier_quotes` 手工报价（单价/币种/有效期/来源）；无报价=待询价；不虚构、不自动询价 |
| 审批中心 | 审批绑定工具 + 参数摘要（args_digest）；批准/拒绝/过期；重复/并发保护 |
| 财务 | 发票、费用、财务报表 |
| HR | 员工、部门、岗位、变动记录 |
| 生产 | 工单、工序、BOM、领料 |
| 自动化 / 通知 / 搜索 | 规则型自动化、通知中心、全文检索 |
| 审计 | 每租户哈希链 `audit_events`；审计完整性 5 状态；独立系统事件账本 `system_events` |
| 权限 | 登录、RBAC（7 角色）、租户隔离 |
| Agent | 场景状态机、工具白名单、策略引擎（R0/R1/R2 + 永久禁止）、人工审批、幂等、崩溃恢复 |
| Copilot | 规则型分析（基于实时数据，附来源/口径/方法/置信度）；LLM 可选 |

## 2. Agent 使用说明

- 入口：`#/agent`（AI 中心/Agent 工作区）；库存智能页有「DeepSeek 库存智能分析」区。
- 工作方式：用户发起任务 → Agent 选择白名单工具 → 后端执行工具（R0 只读）→ 模型继续分析 → 输出。
- **工具白名单**（模型可选）：`inventory.analyze_risk`、`inventory.compute_replenishment`、`inventory.query_low_stock`、`purchasing.create_purchase_draft`。
- **R2 工具（创建采购草稿）不会被模型直接执行**：返回 `approvalRequired`，必须走「采购草稿 → 提交审批 → 人工批准 → 执行」。
- 轮数上限 3；超过返回 `ROUND_LIMIT`（不伪装成功）；超时/5xx/工具失败显式报错。
- **永久禁止**（任何审批都不可绕过）：付款/转账、银行账户修改、权限提升、管理员修改、任意 SQL/Shell/Python、删除或篡改审计记录。

## 3. 审批说明

- 审批生成：`POST /api/inventory/drafts/:id/request-approval` → 生成 `approvals`（绑定 `args_digest`）。
- 审批决策：`POST /api/approvals/:id/decide`（approve / reject）。
- 参数变更（供应商/数量/单价/币种/总金额）→ 摘要不匹配 → 审批失效（草稿需重新提交审批）。
- 已批准草稿不可编辑；已拒绝/过期审批不可执行。
- 执行：`POST /api/inventory/drafts/:id/execute`（幂等；只创建本地采购单 `status=draft`；不改库存；note 说明未向供应商发送）。
- 审批参数变化/失效在 UI 有提示；草稿抽屉有状态 callout。

## 4. DeepSeek（可选）

- 唯一密钥来源 `DEEPSEEK_API_KEY`（服务端读取；不进浏览器/日志/RC）。
- 未配置 → LLM 功能诚实降级（`configured=false`，不伪造）。
- 真实 API 调用需单独授权；默认不发起。
- 真实在线多轮调用为 `NOT_TESTED`（本轮 0 次真实调用）。

## 5. 明确未实现 / 限制

- 供应商外部订单发送、自动询价、付款、ML 预测、多币种、后台调度：**未实现**。
- TLS / MFA / SSO / 网关限流 / 多实例高可用 / 备份调度：**未实现**（见 `DEPLOYMENT_SECURITY.md`）。
- 生产部署：**NOT_READY**。
