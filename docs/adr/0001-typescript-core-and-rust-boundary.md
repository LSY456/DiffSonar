# ADR-0001: v1 核心引擎采用 TypeScript + WASM 并预留 Rust 演进边界

- **状态**: Accepted
- **日期**: 2026-11-28

## 背景（Context）

当前行业内不少 AI/开发者工具（如 `uv`、`ruff`、Codex CLI 后期版本）选择使用 Rust 重写 Python/JS 工具链。本项目目标是打造面向 AI 编程时代的本地语义 Code Review 与风险雷达引擎，并规划支持多语言插件扩展。我们需要为 v1 选定核心实现语言。

## 决策（Decision）

1. **v1 全栈采用 TypeScript（Node.js >= 22 + pnpm Monorepo）** 实现 `core`、语言插件、`cli`、`mcp` 与 `web`。
2. **CPU 密集与 I/O 热点复用现成原生/WASM 能力**：
   - AST 解析使用 `web-tree-sitter`（底层为 C 编译的 WASM，零 `node-gyp` 编译门槛，跨平台免配置运行）；
   - 跨文件局部影响面初筛调用 `git grep`（C 语言实现，毫秒级过滤候选文件后再由 Tree-sitter 二次校验）。
3. **建立严格的契约边界以保留未来 Rust 演进路径**：
   - `core` 与 `cli`/`web`/`mcp` 之间仅通过不可变的 `ReviewReport v1` JSON Schema 通信；
   - 语言规则尽量沉淀为 Tree-sitter 官方标准的 `.scm` 查询文件（跨语言复用）。

## 理由（Rationale）

- **计算规模匹配**：单次 Code Review 仅处理 Diff 涉及的 10~50 个文件及少量引用候选文件，而非全量编译数十万文件；`web-tree-sitter` + `git grep` 组合即可将响应压在 100~300ms 级，满足实时交互体验。
- **分发与生态优势**：`npx diffsonar` 零安装摩擦；TypeScript 语言插件对开源社区贡献者门槛最低；未来无缝内嵌进 VS Code 扩展，零 FFI/进程编排成本。
- **交付节奏与风险控制**：作者当前核心优势在 TypeScript/Python/Agent 工程，无 Rust 生产经验；强行在 v1 同时攻克 Rust AST 生命周期、图结构与产品打磨，会显著拉长交付周期并提高烂尾风险。

## 后果与演进触发条件（Consequences）

- **短期收益**：3~4 周内可高质量交付完整闭环产品，把精力集中在风险检测准确率、降噪算法与审查体验上。
- **潜在风险**：在超大型 Monorepo（例如单次变更 > 500 文件或仓库 > 10 万文件）下，Node.js 内存占用与单线程调度可能成为瓶颈。
- **量化演进触发线**：若真实用户基准测试中出现常见场景 P95 耗时 > 1.5s，将按既定 `ReviewReport v1` 契约引入 Rust + `napi-rs` 替换 `packages/core` 热路径，同时 100% 复用既有 `.scm` 查询规则、Fixture 测试集与 Web/MCP 层。
