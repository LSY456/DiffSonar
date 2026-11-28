# 工程规范、质量门禁与开源治理指南（Engineering Standards）

本项目从第一行代码起即按照行业主流开源项目标准执行，确保代码库长期可维护、可贡献、可审计。

---

## 1. Monorepo 目录与模块边界规范

```text
diffsonar/
├── .github/
│   ├── workflows/
│   │   ├── ci.yml                # lint + typecheck + unit/fixture tests (Win/Mac/Linux)
│   │   └── release.yml           # Changesets 自动发版至 npm + GitHub Release
│   ├── ISSUE_TEMPLATE/           # Bug 报告、误报(False Positive)反馈、新语言插件申请
│   └── PULL_REQUEST_TEMPLATE.md
├── docs/
│   ├── RFC-001-master-architecture.md
│   ├── SPEC-002-risk-rules.md
│   ├── ROADMAP.md
│   ├── ENGINEERING-STANDARDS.md
│   └── adr/                      # 架构决策记录（只增不改，变更通过新 ADR 替代）
├── packages/
│   ├── core/                     # 纯分析引擎（零 DOM / HTTP / CLI 依赖）
│   ├── plugin-ts/                # TS/JS 语言插件（含 queries/*.scm）
│   ├── plugin-python/            # Python 语言插件（含 queries/*.scm）
│   ├── cli/                      # CLI 命令 + 本地安全服务 + MCP Server
│   └── web/                      # React + Vite + Tailwind + Shiki + XYFlow 前端
├── fixtures/                     # 标准化测试夹具（before/after 源码 + 期望 JSON 快照）
├── package.json                  # pnpm workspace root scripts
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── biome.json
├── LICENSE                       # MIT
├── CONTRIBUTING.md
└── SECURITY.md
```

### 模块依赖红线（严格单向无环）
- `packages/core` **不得**依赖 `cli`、`web` 或任何具体语言包（仅依赖抽象 `LanguagePlugin` 接口）。
- `packages/plugin-*` 仅依赖 `packages/core` 的类型契约与 `web-tree-sitter`。
- `packages/web` 仅通过 HTTP/WebSocket 消费 `ReviewReport v1` JSON，不得直接 import Node.js 原生模块。

---

## 2. 编码与静态检查标准

1. **TypeScript 严格模式**：统一开启 `strict: true`、`noUncheckedIndexedAccess: true`、`noImplicitOverride: true`、`verbatimModuleSyntax: true`，源码中**严禁无理由 `any` 或 `@ts-ignore`**（用 DiffSonar 审查自己本身就是最佳狗粮实践 / Dogfooding）。
2. **格式化与 Lint**：使用 **Biome** 统一负责代码格式化与静态 Lint（速度极快，单工具替代 ESLint + Prettier 复杂配置）。
3. **跨平台路径兼容（Windows 首等公民）**：
   - 所有 Git 相对路径在 `ReviewReport` 中统一规范化为 POSIX 斜杠（`/`）；
   - 执行 `git` 子进程一律使用 `execFile` / `spawn`（参数数组形式），**严禁字符串拼接 Shell 命令**，防止路径含空格或命令注入漏洞。

---

## 3. 测试金字塔与质量门禁

1. **单元测试（Unit Tests — Vitest）**：覆盖 Git Diff 解析、AST 归一化哈希、语义分类算法、阅读顺序排序、安全回滚补丁生成。
2. **规则夹具测试（Rule Fixture Tests — 最核心资产）**：
   - 每条 `DS-*` 规则在 `fixtures/rules/<rule-id>/` 下存放真实的 `before` / `after` 源码文件；
   - 必须同时包含 `positive/`（必报用例）与 `negative/`（防误报用例）并做精准断言（规则 ID + 严重级别 + 精确起止行号）。
3. **端到端集成测试（Integration Tests）**：在临时目录自动创建真实 Git 仓库（`git init` → commit → 模拟 AI 修改 → 运行 `diffsonar check --json` → 执行单块 Revert → 校验工作区状态）。
4. **CI 门禁要求**：任何合并到 `main` 的 PR 必须通过：
   - `pnpm lint`
   - `pnpm typecheck`
   - `pnpm test`（Linux + Windows 双平台矩阵）
   - 核心引擎覆盖率 >= 80%（规则模块 >= 90%）。

---

## 4. Git 工作流与版本发布规范

### Conventional Commits（约定式提交）
所有 Commit 必须遵循 `<type>(<scope>): <subject>` 格式：
- `feat(core): add moved-symbol detection via normalized AST hash`
- `fix(plugin-py): avoid false positive on pytest.raises assertions`
- `docs(adr): record declarative language plugin protocol`
- `test(rules): add negative fixtures for DS-ERR-001`
- `perf(blast-radius): pre-filter candidate files via git grep`

### 分支模型与发版
- 主分支 `main` 始终保持可构建、可发布状态；新功能使用 `feat/<topic>`、修复使用 `fix/<topic>`。
- 版本号严格遵循 **SemVer 2.0**（`0.1.0-alpha` → `0.2.0-beta` → `0.3.0-rc` → `1.0.0`），使用 **Changesets** 自动管理 Changelog 与 npm 多包发版。

---

## 5. 开源社区体验与治理清单

- **专用“误报反馈（False Positive）”Issue 模板**：社区用户贴出脱敏的 10 行 Before/After 片段，即可直接转化为一条永久回归 Fixture 测试，形成越用越准的正循环。
- **零门槛贡献路径**：把“为 Go / Rust / Java 添加 `.scm` 查询与规则测试”做成 `good first issue` 清晰指引。
- **安全披露机制（`SECURITY.md`）**：明示本地服务的 `127.0.0.1` + Token + Origin 校验策略与漏洞响应方式。
