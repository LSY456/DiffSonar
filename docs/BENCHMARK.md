# DiffSonar Benchmark Report

所有数据均由仓库内置的 [scripts/benchmark.mjs](../scripts/benchmark.mjs) 在本地真实运行得出，任何开发者均可通过 `pnpm build && pnpm bench` 一键复现。

## 测试环境

- **OS**: Windows 11 (x64)
- **Node.js**: `v24.14.1`
- **pnpm**: `10.15.1`
- **Git**: `2.45.1`
- **AST 运行时**: `web-tree-sitter@0.25.10` (WASM) + `tree-sitter-wasms@0.1.13`（零原生编译）

---

## 1. 真实 Git 历史提交基准（DiffSonar Monorepo，含全仓 Blast Radius）

| 场景 | 变更文件数 | 变更总行数 | 端到端耗时 | 影响面节点数 | 影响面引用边 |
| :--- | ---: | ---: | ---: | ---: | ---: |
| `HEAD~3..HEAD~2`（Phase 2 Web UI & Revert） | 19 | 1,570 | **388.81 ms** | 13 | 18 |
| `HEAD~2..HEAD~1`（Phase 3 Blast Radius & MCP） | 16 | 1,851 | **487.60 ms** | 28 | 44 |
| `HEAD~1..HEAD`（Web UI 视觉重构） | 6 | 2,586 | **133.61 ms** | 4 | 5 |

---

## 2. 50 文件合成 AI 重构会话基准（23 个变更文件，连续 5 轮测量）

测试构造：30 个 TypeScript 模块 + 15 个 Python Worker + 5 个测试文件；模拟 AI 一次性修改 **23 个文件**（其中 20 个为纯换行/尾逗号/注释格式化噪音，3 个注入了 `DS-API-001`、`DS-ERR-001`、`DS-ERR-002`、`DS-TEST-001`、`DS-TEST-002`、`DS-TYPE-002` 六类典型 AI 偷改风险）。

| 指标 | 实测结果 |
| :--- | :--- |
| 变更文件数 / 变更总行数 | 23 files / 257 lines |
| **折叠噪音行数 / 降噪比例** | **240 lines / 93%** |
| **中位耗时（Median，5 轮）** | **172.43 ms** |
| **P95 耗时** | **189.85 ms** |
| 注入风险召回率（Recall） | **6 / 6（100%）** |
| 20 个纯格式化文件误报数 | **0（0% 误报）** |

---

## 3. npm 分发体积校验（`pnpm pack:check`）

| 包名 | 压缩包体积 | 特点 |
| :--- | ---: | :--- |
| `diffsonar@0.4.0` | **23.9 kB** | CLI + 本地安全服务 + 原生 JSON-RPC MCP |
| `@diffsonar/web@0.4.0` | **21.5 kB** | 零外部 CDN / 零重型前端构建产物，离线秒开 |
| `@diffsonar/core@0.4.0` | ~25 kB | 零 UI 依赖纯分析引擎 |
| `@diffsonar/plugin-ts` / `plugin-python` | 轻量 `.scm` + 适配器 | 预编译 WASM 零 `node-gyp` 安装 |
