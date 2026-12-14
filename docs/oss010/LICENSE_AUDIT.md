# OSS 0.1.0 — 许可证审计报告

| 字段 | 值 |
|---|---|
| Document ID | `ERP-AGENT-SAAS-001 / OSS010 / LICENSE_AUDIT` |
| Date | 2026-12-14 |
| Scope | 本项目原创代码 + 第三方依赖 |

> 本报告为工程性许可证清点，**不构成法律意见**。正式发布前建议由具备资质的法律顾问复核。

---

## 1. 本项目代码归属

| 项目 | 状态 |
|---|---|
| 代码来源 | 原创（ERP Agent SaaS 团队），无复制上游 ERPNext/Frappe 代码 |
| 上游引用 | 已确认 `apps/erp_agent_saas/` 中**无** ERPNext/Frappe 代码或品牌引用（`grep` 验证） |
| 历史 ERPNext 实验 | 仅存在于 `deploy/`、`.m1/`、`.research/`、`docs/wp*/` 等历史证据目录，**不属于本次 OSS 0.1.0 交付代码**，且未随应用发布 |
| 许可证选择 | **MIT**（与本项目轻量、许可宽松的定位一致） |

### 1.1 建议：MIT

选择 MIT 的理由：
- 项目依赖全部为宽松许可（MIT / ISC / Apache-2.0），无 GPL/AGPL 传染
- 未修改或分发 ERPNext/Frappe 代码，不触发 GPLv3 义务
- 允许商业使用、修改、再分发，符合"开源 MVP"定位

**注意**：`docs/`、`.m1/`、`.m1r/`、`.research/`、`deploy/` 属于历史里程碑证据，**不随 OSS 0.1.0 源发布**；若整仓发布，需单独评估这些目录中引用的上游材料（见 §3）。

---

## 2. 第三方依赖许可清点

### 2.1 运行时依赖

| 包 | 版本 | 许可证 | 用途 |
|---|---|---|---|
| react | 19.3.1 | MIT | UI 框架 |
| react-dom | 19.3.1 | MIT | React DOM |
| lucide-react | 1.91.0 | ISC | 图标（含机器人头像周边图标） |
| **Node 内置 `node:sqlite`** | Node 22.5+ | Node.js 许可（MIT 风格） | 数据库，**非第三方** |

**服务端运行时零 npm 依赖**（HTTP 用 Node 内置 `node:http`，SQLite 用 `node:sqlite`）。

### 2.2 开发依赖

| 包 | 版本 | 许可证 | 用途 |
|---|---|---|---|
| vite | 8.4.2 | MIT | 构建 |
| @vitejs/plugin-react | 6.3.1 | MIT | React 插件 |
| typescript | 5.9.3 | Apache-2.0 | 类型系统 |
| vitest | 5.1.2 / 3.2.7 | MIT | 测试运行器 |
| @testing-library/react | 16.3.3 | MIT | UI 测试 |
| @testing-library/dom | 10.4.1 | MIT | DOM 查询 |
| @types/react | 19.2.7 | MIT | 类型 |
| @types/react-dom | 19.2.3 | MIT | 类型 |
| jsdom | 31.3.0 | MIT | 测试环境 |
| @types/node | 22.20.8 | MIT | Node 类型 |
| esbuild | 0.25.12 | MIT | 服务端打包 |

**结论**：全部为宽松许可（MIT / ISC / Apache-2.0），**无 GPL/AGPL/LGPL**，可直接用于 MIT 项目与商业闭源。

---

## 3. 上游 ERPNext / Frappe 材料说明

本项目历史上曾研究 ERPNext/Frappe（v16/v17）。相关事实：

| 项目 | 许可证 | 说明 |
|---|---|---|
| ERPNext | GPLv3 | 仅被研究，未复制、未分发、未修改 |
| Frappe Framework | MIT | 同上 |
| ERPNext/Frappe 商标 | Frappe Technologies Pvt. Ltd. 所有 | 已确认应用代码中**不使用** ERPNext/Frappe 名称或标识 |

**结论**：
- OSS 0.1.0 的**应用代码不包含任何 GPL 代码**，可安全采用 MIT。
- `deploy/`、`.research/`、`docs/wp*/` 中的历史研究材料**不属于发布产物**。若未来整仓公开，应将这些目录排除在许可证声明之外，或单独说明其为研究记录。
- 本项目 UI 中**无 ERPNext/Frappe 品牌残留**（`App.test.tsx` 有专门测试，且 `grep` 验证通过）。

---

## 4. 建议的发布清单

| 项 | 状态 |
|---|---|
| `LICENSE`（MIT） | ✅ 已添加（见项目根） |
| 第三方依赖清单 | ✅ 本文件 §2 |
| 无上游品牌 | ✅ 测试 + grep 验证 |
| 无 GPL 依赖 | ✅ 已核验 |
| 历史目录排除 | ⚠️ 发布时建议 `.gitignore` 排除 `.research/`、`.m1/`、`.m1r/`、`deploy/`、`docs/wp*/` |

---

## 5. 待办（发布前）

1. 编写 `LICENSE` 文件（MIT，见已添加）
2. 添加 `THIRD_PARTY_NOTICES.md` 或保留本 §2 表格
3. 确认是否整仓发布；若否，发布子目录仅为 `apps/` + 必要的 docs
4. 如有法律顾问，复核 §3 的历史材料处理建议
