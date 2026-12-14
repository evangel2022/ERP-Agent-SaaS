# OSS 0.2.0 — 发布候选清单

| 字段 | 值 |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / OSS020 / RELEASE_CANDIDATE_CHECKLIST` |
| Version | **0.2.0-rc** |
| Date | 2026-12-14 |
| Verdict | **PASS_WITH_RESERVATIONS** |

---

## 1. 交付物核对

| # | 交付物 | 状态 | 位置 |
|---|---|---|---|
| 1 | 可运行源代码 | ✅ | `apps/erp_agent_saas/{server,ui}` |
| 2 | 数据库迁移（001/002/003） | ✅ | `server/migrations/` |
| 3 | 六项业务模块 | ✅ | production / hr / reports / automation / notifications / search |
| 4 | DeepSeek Provider | ✅（在线 NOT_TESTED） | `server/src/llm/`、`routes/ai.ts` |
| 5 | Agent Runtime 扩展 | ✅ | `server/src/agent/` |
| 6 | 全量 UI 功能矩阵 | ✅ | `docs/oss020/UI_FUNCTION_MATRIX.md` |
| 7 | 测试报告 | ✅ | `docs/oss020/TEST_REPORT.md` |
| 8 | 安全审计 | ✅ | `docs/oss020/SECURITY_AUDIT.md` |
| 9 | 中英文开源文档 | ✅ | `README.md`、各 oss020 文档 |
| 10 | 发布候选清单 | ✅ | 本文件 |
| 11 | 最终里程碑总结 | ✅ | `docs/oss020/MILESTONE_SUMMARY.md` |
| — | 安装与升级指南 | ✅ | `docs/oss020/INSTALL_UPGRADE.md` |
| — | 安全配置指南 | ✅ | `docs/oss020/SECURITY_GUIDE.md` |
| — | DeepSeek Provider 指南 | ✅ | `docs/oss020/DEEPSEEK_PROVIDER.md` |
| — | Agent Runtime 文档 | ✅ | `docs/oss020/AGENT_RUNTIME.md` |

---

## 2. 质量门槛

| 检查 | 要求 | 实际 | 结果 |
|---|---|---|---|
| 后端类型检查 | 0 错误 | 0 | ✅ |
| UI 类型检查 | 0 错误 | 0 | ✅ |
| 后端测试 | 全通过 | **73/73** | ✅ |
| UI 测试 | 全通过 | **111/111** | ✅ |
| 真实后端 E2E | 全通过 + 0 控制台错误 | **40/40，0 错误** | ✅ |
| 迁移幂等 | 重复执行无新增 | ✅ | ✅ |
| 种子幂等 | 重复 0 新增 | ✅ | ✅ |
| 全新环境安装 | 临时库 migrate+seed+启动 | ✅ | ✅ |
| 演示默认口令 | 本地演示可登录；生产模式守卫拒绝 | 401（生产）/200（本地演示） | ✅ |
| 简单登录（不强制改密） | 演示账号可登录、业务路由可访问 → 符合 OSS 0.2.1 策略 | ✅ | ✅ |
| 登录限流 | 429 | ✅ | ✅ |
| 审计篡改/截断检测 | 可检测 | ✅ | ✅ |

---

## 3. 安全清单

- [x] 本地演示默认口令（已明确标注仅本地）；生产模式凭据守卫阻止默认口令
- [ ] 首次登录强制改密 —— 按 OSS 0.2.1 产品策略**不要求**（简单登录优先）
- [x] 密码策略（≥12 位、≥3 类、禁弱口令）
- [x] 登录失败限流
- [x] token 过期/撤销/logout-all
- [x] 服务端逐请求 RBAC（含 HR 门）
- [x] 租户隔离（含搜索）
- [x] 审批绑定完整参数摘要
- [x] 审计链哈希 + 锚点 + 篡改/截断检测（可选 HMAC）
- [x] 永久禁止能力硬阻断
- [x] 仅监听 127.0.0.1
- [x] 无真实凭据/绝对路径/个人数据进入仓库（`.env` 未跟踪，bootstrap 已 gitignore）
- [ ] TLS / MFA / SSO / 网关限流 —— **未实现（如实列为限制）**
- [ ] DeepSeek 在线调用 —— **NOT_TESTED（无 Key）**

---

## 4. 明确未实现（如实）

| 功能 | 状态 |
|---|---|
| 多币种折算、增值税申报表 | 🚫 |
| 生产高级排产优化 | 🚫（基础工单/工序/BOM 已实现） |
| 工资/社保/银行账户 | 🚫（不在首版范围） |
| LLM 实时调用（无 Key） | ⚠️ 降级为规则型；Provider 已实现并 Mock 验证 |
| 生产级安全（TLS/MFA/SSO/网关限流） | 🚫 |
| 分布式限流 / 高并发压测 | 🚫 |
| Git 初始化 / GitHub / 公网部署 | 禁止（未执行） |

---

## 5. 发布前检查

- [x] `LICENSE`（Apache-2.0，v0.2.1 起）；依赖许可未变（无新增运行时依赖）
- [x] 无新增 npm 运行时依赖（DeepSeek 用内置 fetch）
- [x] 文档无绝对路径/凭据泄漏
- [x] `docs/oss010`、`docs/ui2` 历史保留
- [ ] Git 提交 / 仓库 / Release —— **未执行（需授权）**
- [ ] `.gitignore` 已含 `server/data/` 与 `bootstrap-credentials.txt`（已加）

---

## 6. 结论

**OSS 0.2.0 Release Candidate 达成**：本地可安装/启动/操作/持久化/测试/展示；
六项模块真实实现；DeepSeek Provider 工程完成（在线未测）；Agent Runtime 扩展；UI 全量真实接入。

状态：**PASS_WITH_RESERVATIONS** —— 保留项为"明确未实现并诚实标注的功能"与"生产化安全项"，以及 DeepSeek 在线调用 NOT_TESTED。



