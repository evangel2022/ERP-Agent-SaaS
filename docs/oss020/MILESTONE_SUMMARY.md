# OSS 0.2.0 — 里程碑总结

| 字段 | 值 |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / OSS020 / MILESTONE_SUMMARY` |
| Date | 2026-12-14 |
| Engine | DeepSeek Harness (DSH) |
| Baseline | OSS 0.1.0 (PASS_WITH_RESERVATIONS) |
| **最终状态** | **PASS_WITH_RESERVATIONS** |

---

## 1. 一句话结论

在 0.1.0 的基础上完成**安全加固**（简化本地演示登录 + 生产凭据守卫、限流、审计锚点）、
**六项业务模块的真实实现**（生产/HR/财务报表/自动化/通知/搜索）、**可配置的 DeepSeek Provider**
与 **Agent Runtime 扩展**，并将全部 UI 页面接入真实数据；224 项自动化测试全部通过。

---

## 2. 最终状态判定

| 范围 | 状态 | 说明 |
|---|---|---|
| 凭据与安全加固 | **PASS** | 本地演示默认口令（明确标注仅本地）、生产模式凭据守卫、限流、token 撤销、审计链锚点、篡改检测（无 TLS/MFA 为已知限制） |
| 六项业务模块 | **PASS** | 生产/HR/财务报表/自动化/通知/搜索 全部真实实现 + 测试 |
| DeepSeek Provider | **PASS_WITH_RESERVATIONS** | 真实客户端 + 16 项 Mock 协议测试；**在线调用 NOT_TESTED（无 Key）** |
| Agent Runtime 扩展 | **PASS** | 12 工具 + schema 校验 + 5 场景 + 步骤幂等 + 崩溃恢复 |
| UI 全量真实接入 | **PASS_WITH_RESERVATIONS** | 22 个页面真实 API；HR 按角色 403 诚实态；报表口径区分 |
| 测试质量 | **PASS** | 73 后端 + 111 UI + 40 E2E |
| 开源发布候选 | **PASS** | 文档齐备；无凭据/路径泄漏；无新增运行时依赖 |
| Git / 发布 | **NOT_EXECUTED** | 按规则禁止 |
| 生产级安全 | **NOT_IMPLEMENTED** | TLS/MFA/SSO/网关限流 |

---

## 3. 本轮实际做了什么（A→H）

### A 只读基线审计
- 核对 22 表（19 业务 + schema_migrations + agent_steps + tool_calls）、21 个页面（导航另含 4 个分组）、22+102 测试
- **确认旧默认密码仍有效**（CRITICAL），六模块未实现，LLM Provider 空壳
- 产出 `BASELINE_AUDIT.md`

### B 凭据与安全加固
- 迁移 `002_security`：`users.must_change_password/password_updated_at`、`login_attempts`、`audit_state`、`token_revocations`
- 本地演示默认口令（`admin12345`/`demo12345`，scrypt 哈希）保留便于测试；可用环境变量覆盖；未提供时生成 `bootstrap-credentials.txt`
- 默认简单登录（不强制改密）；`FORCE_PASSWORD_CHANGE=1` 仅作可选提示；生产模式 `DEPLOYMENT_MODE=production` 拒绝默认口令
- 限流（429）、密码策略、`logout-all`、`refresh`、会话列表
- 审计链锚点 + 篡改/截断检测 + 可选 HMAC
- 安全响应头
- `security.test.ts` 11 项

### C 六项业务模块
| 模块 | 迁移表 | 关键点 |
|---|---|---|
| C1 生产 | boms, bom_items, work_orders, work_order_steps, work_order_materials, work_order_issues | 缺料 409、重复领料/完工 409、并发完工唯一、事务库存 |
| C2 HR | departments, positions, employees, employee_changes | read:hr 门（API + 搜索）、无敏感字段 |
| C3 财务报表 | 无新表（实时聚合） | 利润表/资产负债表/现金流量表 + 口径说明 + 区分收入/订单/应收/现金 |
| C4 自动化 | automation_rules, automation_runs | 受限触发/动作、幂等、禁止工具 400 |
| C5 通知 | notifications | 持久化、未读/已读、分类、删除 |
| C6 搜索 | LIKE（无新表） | 租户+权限过滤、转义、分页排序 |

### D DeepSeek Provider
- `llm/types.ts` + `llm/deepseek.ts`（超时/重试/限流/错误分类/用量日志/取消）
- `routes/ai.ts`（`/api/ai/status`、`/api/ai/analyze` 规则/llm/降级）
- `deepseek.test.ts` 16 项 Mock HTTP 测试
- **在线调用 NOT_TESTED**（无 Key；未产生费用）

### E Agent Runtime 扩展
- 12 工具（+客户档案/订单分析/生产缺口/审批建议/创建订单草稿）、schema 校验
- 9 场景、工具执行幂等、`recoverInterruptedRuns`

### F UI 全面真实性复核
- 新页面：ProductionPage、HrPage、ReportsPage、AutomationsPage、NotificationsPage、SearchResults
- LoginPage 简单登录 + 演示账号提示；命令面板接入真实搜索
- 移除旧占位导出与「待接入」；`docs/oss020/UI_FUNCTION_MATRIX.md`

### G 质量与安全测试
- 后端 73、UI 111、E2E 40（含登录、22 路由、UI 建客户落库、新模块真实内容、报表口径）
- 迁移/种子幂等 + 全新环境安装测试
- 修复 9 个缺陷（见 TEST_REPORT §6）

### H 开源发布候选
- 中英文 README、CHANGELOG 0.2.0、SECURITY、.env.example
- INSTALL_UPGRADE、SECURITY_GUIDE、DEEPSEEK_PROVIDER、AGENT_RUNTIME、UI_FUNCTION_MATRIX、TEST_REPORT、SECURITY_AUDIT、RC 清单、本总结

---

## 4. 关键数字

| 项 | 数值 |
|---|---|
| 后端测试 | 73 通过（5 文件） |
| UI 测试 | 111 通过（5 文件） |
| E2E | 40 通过，0 控制台错误 |
| 数据表 | 22 → **38**（002 新增 3 表 + 003 新增 13 表；见 DATABASE_SCHEMA_REVIEW） |
| 迁移 | 3 个（001/002/003） |
| Agent 工具 | 7 → 12 |
| Agent 场景 | 4 → 9 |
| 页面 | 21 → **22**（通知中心加入；生产/HR 由待接入→真实；导航项 22 + 分组 4 = 26 个 id） |
| 运行时依赖 | 服务端 0；前端 3 |
| 新增 npm 依赖 | 0 |

---

## 5. 验证过的关键事实

1. ✅ 演示默认密码 `admin12345`/`demo12345` 可登录（本地测试）；生产模式守卫拒绝默认口令
2. ✅ 改密后旧 token 失效、新 token 可用；0.1.0 升级用户保留原账号原密码
3. ✅ 连续失败 → 429 锁定
4. ✅ 改一行审计 → `hash_mismatch`；删最后一行 → `truncated`
5. ✅ 生产：缺料 409、重复领料 409、重复完工 409、并发完工唯一
6. ✅ HR：warehouse 读 403、搜索不返回员工；admin 可见
7. ✅ 财务报表：revenue 81000 / receivable 81000 / cash 0 明确区分
8. ✅ 自动化：重复运行 duplicate、禁止工具 400、非法动作 400
9. ✅ 搜索：跨租户不可见、LIKE 转义、空 q 400
10. ✅ E2E：登录后在真实浏览器进入系统、22 路由渲染、UI 建客户落库

---

## 6. 保留项 / 未完成

- **DeepSeek 在线调用 NOT_TESTED**（无 API Key；Mock 协议测试通过）
- 多币种/增值税/生产高级排产 未实现
- 工资/社保/银行账户 未实现（不在首版）
- 生产级 TLS/MFA/SSO/网关限流 未实现
- 并发压测/跨浏览器/视觉回归基线 未做
- Git / GitHub / 公网部署 **未执行（禁止）**

---

## 7. 运行方式

```powershell
.\scripts\start-dev.ps1
# 打开 http://127.0.0.1:5180/ ；初始密码见 server\data\bootstrap-credentials.txt
.\scripts\stop-dev.ps1
```

---

## 8. 结语

**OSS 0.2.0 Release Candidate 交付完成**，最终状态 **PASS_WITH_RESERVATIONS**。
未执行任何被禁止操作（Codex、Git 写、Docker、系统配置、公网/云），未打印或写入任何真实凭据。

**按任务书要求：本轮结束，暂停等待验收。**



