# OSS 0.3.0 — 发布候选清单 / RELEASE_CANDIDATE

| 字段 | 值 |
|---|---|
| 版本 | **0.3.0** |
| 日期 | 2026-12-14 |
| 类型 | 本地 Release Candidate（未发布到 Git/远程） |
| 裁决 | **PASS_WITH_RESERVATIONS** |

---

## 1. 交付物核对

| # | 交付物 | 状态 |
|---|---|---|
| 1 | 完整可运行的库存智能分析工作区 | ✅ `#/inventory-intelligence` |
| 2 | 真实库存数据读取 | ✅ `stock_balances/products/warehouses/purchase_orders/sales_order_lines` |
| 3 | 可解释补货建议计算 | ✅ `inventory/replenishment.ts` + `basis` + provenance |
| 4 | 采购建议与采购草稿持久化 | ✅ `inventory_purchase_drafts(+items)` |
| 5 | 审批及参数绑定 | ✅ `approvals` tool+args_digest |
| 6 | 授权范围内的执行流程 | ✅ 仅本地采购单草稿（不发送供应商/不改库存） |
| 7 | 执行结果和审计追踪 | ✅ `result_json` + `audit_events` |
| 8 | 多租户和权限测试 | ✅ |
| 9 | Agent 失败及恢复测试 | ✅（含既有 `agent-recovery.test.ts`） |
| 10 | UI/API/数据库完整集成 | ✅ |
| 11 | v0.2.1 升级兼容验证 | ✅ `migrations.test.ts`（0.1.0→0.3.0，表 41） |
| 12 | Server/UI 类型检查、测试、构建报告 | ✅ `docs/oss030/TEST_REPORT.md` |
| 13 | 隔离 E2E 报告 | ✅ 51/51，两次，0 错误 |
| 14 | 中文和英文文档更新 | ✅ README 中/英、CHANGELOG、SECURITY、API、INVENTORY_INTELLIGENCE |
| 15 | 本地 v0.3.0 Release Candidate | ✅ `release/ERP-Agent-SaaS-v0.3.0-rc.tar.gz` + `SHA256SUMS.txt` |

---

## 2. 质量门槛

| 门槛 | 结果 |
|---|---|
| 后端 tsc | 0 错误 |
| 后端测试 | 137 / 137 |
| UI tsc | 0 错误 |
| UI 测试 | 116 / 116 |
| 隔离 E2E | 51 / 51（0 console 错误） |
| 构建 | server + ui 成功 |
| 迁移幂等 / 全新安装 / 升级 | 通过（表 41） |
| 真实业务库未修改 | ✅ SHA 前后一致 |
| 无敏感文件进入 RC 包 | ✅（node_modules/dist/DB/密钥排除） |
| 无 Git 写 / 远程 / 部署 / 在线 LLM | ✅ |
| 无 Codex | ✅ |

---

## 3. 关键数字

| 项 | v0.2.1 | v0.3.0 |
|---|---:|---:|
| 版本 | 0.2.1 | **0.3.0** |
| 数据表 | 38 | **41** |
| 页面 | 22 | **23** |
| Agent 工具 | 12 | **16** |
| Agent 场景 | 9 | **10** |
| 后端测试 | 91 | **137** |
| UI 测试 | 111 | **116** |
| 隔离 E2E | 41 | **51** |
| 迁移 | 001–004 | **001–005** |

---

## 4. 已知限制（必须在发布说明中保留）

- DeepSeek 真实在线调用 NOT_TESTED；无 API Key。
- 规则型补货（非 ML 预测）；历史不足时明确降级。
- 无供应商报价表/外部订单发送；仅有本地采购单草稿。
- 无多币种/退款/贷项/后台调度；跨浏览器/压测/视觉回归未做。
- 开源本地自部署版本，非生产安全认证。

---

## 5. 发布状态

- 本地 RC 包已生成并通过完整性校验（见 `release/SHA256SUMS.txt`）。
- **未执行任何 Git 提交/标签/推送/GitHub Release**（本轮禁止）。
