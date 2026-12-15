# OSS 0.3.1 — 发布候选 / RELEASE_CANDIDATE

| 字段 | 值 |
|---|---|
| 版本 | **0.3.1** |
| 日期 | 2026-12-14 |
| 类型 | 本地 Release Candidate（未发布到 Git/远程） |
| 裁决 | **PASS_WITH_RESERVATIONS** |

---

## 1. 交付物

| # | 交付物 | 状态 |
|---|---|---|
| 1 | 真实 DeepSeek Provider 验证（文本/JSON/工具调用/多轮/错误/脱敏） | ✅（真实调用；超预算已披露） |
| 2 | `DEEPSEEK_API_KEY` 唯一密钥来源 | ✅ |
| 3 | 工具调用协议（tools/tool_calls/tool_call_id）+ JSON 模式 | ✅ |
| 4 | Agent-LLM 端点（只读规划，R2 需审批） | ✅ |
| 5 | UI DeepSeek 分析区 + 诚实降级 | ✅ |
| 6 | Agent 安全回归（security-llm 5 + 既有 19） | ✅ |
| 7 | 测试：后端 150 / UI 117 / 隔离 E2E 54 | ✅ |
| 8 | 版本 0.3.1 一致 | ✅ |
| 9 | 中英文档 + Provider/API/测试/里程碑文档 | ✅ |
| 10 | 本地 RC 包 + SHA-256 | ✅ |

---

## 2. RC 包

| 项 | 值 |
|---|---|
| 文件 | `release/ERP-Agent-SaaS-v0.3.1-rc.tar.gz` |
| 大小 | 0.41 MB，171 entries |
| SHA-256 | `ECEBBB85021BCD3B9895DAEAA858CE97931F654396E0ED6B8DD6B5A86BAE2EE0` |
| 校验 | `release/SHA256SUMS-v0.3.1.txt` |
| 排除 | node_modules / dist / 数据库 / 密钥（0 命中） |

---

## 3. 质量门槛

| 门槛 | 结果 |
|---|---|
| 后端 tsc / 测试 | 0 错误 / **150** |
| UI tsc / 测试 | 0 错误 / **117** |
| 隔离 E2E | **54**（两次，0 console 错误） |
| 构建 | server + ui 成功 |
| 迁移 | 001–005 幂等、表 41 |
| 真实 DB | 未变（SHA 一致）；未触碰 |
| 原服务 | 未重启；8787 仍 v0.2.1（未动） |
| 密钥泄露 | 0 处 |
| 越权操作 | 无 |

---

## 4. 已知限制 / 保留项

- **真实 DeepSeek 调用 18 次 > 任务书 ≤10 上限**（已停止；如实披露）。
- 真实 422（tool_call_id 映射）已修复并 mock 验证，**未再真实复测**。
- 跨浏览器/压测/视觉回归 NOT_TESTED。
- 无 ML 预测 / 供应商外部下单 / 多币种 / 后台调度。
- 不是生产安全认证版本。

## 5. 发布状态

- 本地 RC 已生成，未执行任何 Git 提交/标签/推送/GitHub Release（本轮禁止）。
