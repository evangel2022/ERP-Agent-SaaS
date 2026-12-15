# OSS 0.3.2 — 发布候选 / RELEASE_CANDIDATE

| 字段 | 值 |
|---|---|
| 版本 | **0.3.2** |
| 日期 | 2026-12-14 |
| 类型 | 本地 Release Candidate（未发布到 Git/远程） |
| 真实 DeepSeek 调用 | **0 次**（未授权） |
| 裁决 | **PASS_WITH_RESERVATIONS** |

---

## 1. RC 包

| 项 | 值 |
|---|---|
| 文件 | `release/ERP-Agent-SaaS-v0.3.2-rc.tar.gz` |
| 大小 | 0.44 MB，191 entries |
| SHA-256 | `B57D107F64A3B1098134EB1EF33463FFB38424EE2A11B408F823C0306AFB6CFB` |
| 校验 | `release/SHA256SUMS-v0.3.2.txt` |
| 排除 | node_modules / dist / *.db* / bootstrap / .env / 密钥（0 命中） |

## 2. 质量门槛

| 门槛 | 结果 |
|---|---|
| 后端 tsc / 测试 | 0 错误 / **192** |
| UI tsc / 测试 | 0 错误 / **118** |
| 隔离 E2E | **54**（Chromium + Edge，0 console 错误） |
| 构建 | server + ui 成功 |
| 迁移 | 001–006 幂等；全新安装 42 表；0.1.0→0.3.2 升级 |
| 性能 | P50/P95 见 `PERF_REPORT.md` |
| 测试隔离防护 | VITEST 下拒绝真实 DB |
| 真实 DB | 恢复后 41 表/001–005；API 启动前向应用 006（空表）；审计 9 条，链校验通过 |
| 密钥泄露 | 0 处 |
| 越权操作 | 无（除事故恢复，已披露） |

## 3. 已知限制 / 保留项

- 真实在线多轮 DeepSeek 未复测（本次 0 次真实调用，未授权）→ NOT_TESTED。
- Firefox / WebKit NOT_TESTED。
- 真实 DB 测试污染事故已恢复并披露（见 `MILESTONE_SUMMARY.md` §7）。
- 性能为本地小规模基准，非生产压测。
- 无供应商外部订单发送 / 自动询价 / 付款 / ML 预测 / 多币种 / 后台调度。

## 4. 发布状态

本地 RC 已生成，未执行任何 Git 提交/标签/推送/GitHub Release（本轮禁止）。
