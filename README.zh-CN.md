<div align="center">

# DiffSonar

**面向 AI 编程时代的本地优先、确定性语义 Code Review 与风险雷达引擎。**

[![CI](https://github.com/LSY456/DiffSonar/actions/workflows/ci.yml/badge.svg)](https://github.com/LSY456/DiffSonar/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 20.12](https://img.shields.io/badge/Node.js-%3E%3D20.12-339933.svg)](https://nodejs.org/)
[![Zero-LLM Core](https://img.shields.io/badge/Core-100%25%20%E7%A1%AE%E5%AE%9A%E6%80%A7%20AST-0ea5e9.svg)](#为什么需要-diffsonar)

[English](./README.md) | **简体中文**

</div>

---

## 为什么需要 DiffSonar？

AI 编程助手（**Claude Code、Cursor、Codex、Antigravity**）让写代码快了 10 倍，但 **Human Code Review** 成为新的最大瓶颈：

- 传统 `git diff` 按文件名平铺纯文本行，AI 一次改动 15 个文件、1000+ 行时，核心逻辑被淹没在格式化和代码搬家噪音里；
- AI 存在高频“隐蔽偷改/暗雷”模式：**静默删除测试断言**、加 `.skip`、写空 `catch {}` / `except: pass` 吞异常、偷偷塞 `@ts-ignore` / `as any`、或者改了导出函数签名却漏改下游调用方；
- 纯靠 LLM 审代码既慢又烧 Token，还经常产生幻觉与废话评论。

**DiffSonar 坚持「确定性静态分析优先（Zero-LLM 即可完整运行、纯本地零上传）」：**

1. **AI 风险雷达（12 条确定性 `DS-*` 规则）**：基于 Tree-sitter AST 与 Git Diff，毫秒级拦截删断言、跳测试、吞异常、删守卫、类型逃逸、凭据/高危执行、暗改依赖与破坏性契约变更。
2. **语义噪音折叠与阅读导游**：通过 AST 归一化哈希（剔除注释/空白/尾逗号）识别纯格式化、Import 重排与函数搬家，将审查列表按 **风险 → 公共契约 → 核心逻辑 → 测试 → 文档 → 配置 → 默认折叠噪音** 重排。
3. **局部 Blast Radius 影响面图谱**：采用「单次批量 `git grep` 预筛 → Tree-sitter AST 二次核验」两阶段漏斗，毫秒级找出未更新的下游调用方与关联测试，杜绝注释/字符串同名误报。
4. **加固型本地交互审查台（`diffsonar ui`）**：深/浅双主题、中英双语界面自动识别与一键切换、Unified & Split 并排视图、零依赖语法高亮与行内词级 Diff、交互式 SVG 影响面图谱、行内评论编辑器、以及 **单 Hunk/函数精准回滚 + 一键 Undo**。
5. **原生 MCP 双向修复闭环（`diffsonar mcp`）**：内置零依赖标准 JSON-RPC 2.0 `stdio` MCP Server，让 Claude Code / Cursor / Antigravity 自动拉取你在 Web UI 留下的批注，修完自动回标 `ADDRESSED` 并通过 SSE 实时刷新界面。

---

## 实测基准数据（`pnpm bench`）

完整复现脚本与报告见 [docs/BENCHMARK.md](./docs/BENCHMARK.md)（Windows 11 / Node.js v24.14.1，零 `node-gyp` 编译）：

| 基准场景 | 变更文件 | 变更行数 | 端到端耗时 | 折叠噪音 | 精准度表现 |
| :--- | ---: | ---: | ---: | ---: | :--- |
| 50 文件合成 AI 重构（TS + Python） | 23 | 257 | **172 ms**（P95 190 ms） | **93%** | 6/6 注入风险全召回，20 个格式化文件 **0 误报** |
| DiffSonar Phase 3 真实提交 | 16 | 1,851 | **488 ms** | 1% | 全仓 Blast Radius 28 节点 / 44 条核验引用边 |
| DiffSonar Web UI 真实提交 | 6 | 2,586 | **134 ms** | 0% | 0 风险，4 节点 / 5 条引用边 |

---

## 快速开始

### 1. 5 秒零配置演示或源码运行

```bash
# 发布到 npm 后一行体验内置 AI 缺陷演示沙盒（破坏性签名 + 吞异常 + 删断言 + 影响面预览）
npx diffsonar --demo

# 或在任意 Git 仓库目录下直接启动本地审查台
npx diffsonar
```

也可以直接从源码构建体验：

```bash
git clone https://github.com/LSY456/DiffSonar.git
cd DiffSonar
pnpm install && pnpm build

# 5 秒启动内置演示沙盒
node packages/cli/dist/bin.js --demo

# 终端体检 + CI 门禁（命中高危返回退出码 2）
node packages/cli/dist/bin.js check --fail-on high --cwd <目标仓库路径>
```

### 2. 启动本地交互式 Web 审查台（`diffsonar ui`）

```bash
# 严格绑定 127.0.0.1 + 一次性 Bearer Token
node packages/cli/dist/bin.js ui --cwd <目标仓库路径>
```

<p align="center">
  <img src="./docs/assets/ui-split-review.png" alt="DiffSonar 本地审查台 — 语义阅读导游、AI 风险雷达与 Split 并排对比" width="100%" />
  <br />
  <em>本地 Web 审查台：左侧语义阅读导游、顶部 AI 风险雷达（支持一键加入待修队列）与右侧 Split 并排代码对比。</em>
</p>

### 3. 接入 MCP 客户端（全自动双向修复闭环）

DiffSonar 内置零依赖标准 **stdio JSON-RPC 2.0 MCP Server**，由你的 AI 编程工具读取配置后自动拉起通信，无需手动常驻终端服务。

#### 方式 A：在「AI 修复清单」抽屉中点击「写入到 Agent」（推荐）

启动 `diffsonar ui` 后，点击右上角 **`AI 修复清单`** 按钮，在抽屉顶部选择目标工具（**VS Code** / **Cursor / Antigravity** / **Claude Code**），点击 **`写入到 Agent`**：
- 自动无损合并写入 `.vscode/mcp.json` / `.cursor/mcp.json` / `.mcp.json`（保留你原有其他 MCP 配置）；
- 同步将最新审查提示词落盘到 `.diffsonar/agent-prompt.md`，并真实拉起一次 `diffsonar mcp` 握手自检；
- 抽屉内实时展示三步回执：一旦外部 AI 工具通过 MCP 拉取待修复队列，状态条会通过 SSE 实时翻绿确认“已收到”。

#### 方式 B：按客户端手动配置

- **Cursor / Antigravity / Windsurf / Cline**（项目根目录 `.cursor/mcp.json` 或客户端 MCP 设置）：
  ```json
  {
    "mcpServers": {
      "diffsonar": {
        "command": "node",
        "args": ["<DiffSonar路径>/packages/cli/dist/bin.js", "mcp", "--cwd", "<你的项目路径>"]
      }
    }
  }
  ```
- **Claude Code CLI**（终端一键注册或写入项目 `.mcp.json`）：
  ```bash
  claude mcp add diffsonar -- node "<DiffSonar路径>/packages/cli/dist/bin.js" mcp --cwd "<你的项目路径>"
  ```
- **VS Code Copilot / Agent**（项目根目录 `.vscode/mcp.json`）：
  ```json
  {
    "servers": {
      "diffsonar": {
        "type": "stdio",
        "command": "node",
        "args": ["<DiffSonar路径>/packages/cli/dist/bin.js", "mcp", "--cwd", "<你的项目路径>"]
      }
    }
  }
  ```

**跑通闭环只需一步**：在 `diffsonar ui` 中点击 `+ 加入 AI 修复` 或对代码行点 `+` 写行内批注，然后直接在 AI 对话框说：**“请调用 diffsonar MCP 拉取待处理审查批注并修复”**。Agent 修复完成后会自动调用 `mark_review_item_addressed` 回标，页面通过 SSE 实时更新为绿色 `已处理`。

暴露的 4 个 MCP 工具：`get_diff_summary`、`get_risk_findings`、`get_pending_review_comments`、`mark_review_item_addressed`。

<p align="center">
  <img src="./docs/assets/ui-agent-drawer.png" alt="DiffSonar Agent Review Loop — 结构化 XML Prompt 与 MCP 双向同步" width="100%" />
  <br />
  <em>Agent 双向修复闭环抽屉：实时 MCP 连接状态、待处理批注队列，以及可直接同步给 Claude Code / Cursor / Antigravity 的结构化 XML Prompt 预览。</em>
</p>

---

## 核心规范与设计文档

- [RFC-001: 主技术架构与 `ReviewReport v1` 数据契约](./docs/RFC-001-master-architecture.md)
- [SPEC-002: 12 条确定性 AI 风险规则规范](./docs/SPEC-002-risk-rules.md)
- [BENCHMARK: 可复现性能与精准度基准报告](./docs/BENCHMARK.md)
- [ROADMAP: 项目路线图](./docs/ROADMAP.md)
- [ADR-0001](./docs/adr/0001-typescript-core-and-rust-boundary.md) & [ADR-0002: 声明式 `.scm` 多语言插件架构](./docs/adr/0002-declarative-language-plugins.md)
- [CONTRIBUTING.md](./CONTRIBUTING.md) & [SECURITY.md](./SECURITY.md)

## License

[MIT](./LICENSE)
