# DiffSonar

[![CI](https://github.com/LSY456/DiffSonar/actions/workflows/ci.yml/badge.svg)](https://github.com/LSY456/DiffSonar/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

> **Local-first, deterministic semantic code review & AI risk radar for the agentic coding era.**
> 面向 AI 编程时代的本地优先、确定性语义 Code Review 与风险雷达引擎。

---

## Why DiffSonar?

AI Coding Agents（Claude Code、Cursor、Codex、Antigravity 等）让代码产出速度提升了数倍，但 **Human Code Review** 成为新的研发瓶颈：

- 传统 `git diff` 按文件名平铺纯文本行，面对 15 个文件、1000+ 行的 AI 改动难以抓住主线；
- AI 存在高频“隐蔽偷懒/暗雷”模式：静默删除测试断言、新增 `.skip`、吞掉 `catch` 异常、塞入 `as any` / `@ts-ignore`、修改公共函数签名却漏改下游调用方；
- 纯依赖 LLM 做代码审查不仅慢、烧 Token，还会引入幻觉与废话评论。

**DiffSonar 的核心原则：确定性静态分析优先（Zero-LLM 即可完整运行）+ 人机协同审查闭环。**

1. **AI 风险雷达（Deterministic Risk Radar）**：基于 Tree-sitter AST 与 Diff 语义比对，毫秒级拦截删断言、空异常处理、类型逃逸、破坏性契约变更、隐蔽依赖变动。
2. **噪音折叠与阅读导游（Semantic Noise Folding & Reading Order）**：识别纯格式调整、Import 排序、同文件代码搬家，将千行 Diff 压缩为核心逻辑变更，并按“风险 → 契约 → 核心逻辑 → 调用入口 → 测试”重排。
3. **局部影响面反查（Local Blast Radius）**：利用 `git grep` + Tree-sitter 快速定位被修改导出符号的上游调用方（Callers）与受波及文件。
4. **精准回滚与 MCP 双向闭环（Hunk Revert & Agent Loop）**：支持函数/符号级一键回滚，并通过本地 MCP Server 将审查批注与风险清单直接回喂给 Coding Agent 自动修复。

---

## Architecture & Planning Docs

本项目采用 **Spec-Driven（规范驱动）+ ADR（架构决策记录）** 模式推进，所有核心设计文档如下：

- [RFC-001: 主技术架构与数据契约设计](./docs/RFC-001-master-architecture.md)
- [SPEC-002: 确定性 AI 风险规则规范（首批 12 条核心规则）](./docs/SPEC-002-risk-rules.md)
- [ROADMAP: 项目主路线与阶段里程碑计划](./docs/ROADMAP.md)
- [ENGINEERING-STANDARDS: 工程规范、质量门禁与开源治理](./docs/ENGINEERING-STANDARDS.md)
- [ADR-0001: v1 采用 TypeScript + WASM 并预留 Rust 演进边界](./docs/adr/0001-typescript-core-and-rust-boundary.md)
- [ADR-0002: 基于声明式 Tree-sitter Query 的多语言插件架构](./docs/adr/0002-declarative-language-plugins.md)

---

## Planned Packages (Monorepo)

```text
diffsonar/
├── packages/
│   ├── core/            # 零 UI 依赖的语义 Diff、风险规则与局部影响面引擎
│   ├── plugin-ts/       # TypeScript / JavaScript 语言插件（.scm + 适配器）
│   ├── plugin-python/   # Python 语言插件（.scm + 适配器）
│   ├── cli/             # CLI 入口、本地审查服务与 MCP Server
│   └── web/             # 本地交互式 Review UI（风险雷达、语义树、影响面图谱）
├── fixtures/            # 正反例真实 Diff 测试集与基准测试仓库配置
└── docs/                # RFC、SPEC、ADR 与项目路线图
```

---

## Status

当前处于 **Phase 0（架构定稿与工程基建准备）**。完成规范确认后即启动 Phase 1 (`v0.1.0-alpha`) 开发。

## License

MIT
