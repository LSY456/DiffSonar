# DiffSonar 项目主路线与里程碑计划（Roadmap）

本路线图采用 **增量交付（Incremental Delivery）** 原则：每个 Phase 结束都必须产出**可独立运行、可测试、可展示**的里程碑版本，杜绝“写了一个月还跑不起来”。

---

## Phase 0：工程基建与规范落地（Day 1 – Day 3）

**目标**：建立达到行业主流开源项目标准的 Monorepo 骨架与自动化质量门禁。

- [x] 初始化 `pnpm workspace` Monorepo（`packages/core`, `packages/plugin-ts`, `packages/plugin-python`, `packages/cli`, `packages/web`）
- [x] 配置统一 TypeScript 严格模式（`tsconfig.base.json`：`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`）
- [x] 接入代码质量与提交规范：Biome（格式化 + Lint）、Vitest（测试框架）、Conventional Commits 校验
- [x] 验证 `web-tree-sitter` + TypeScript/Python `.wasm` 在 Windows/Node 24 下零编译启动并写入冒烟测试
- [x] 搭建 GitHub Actions 基础 CI 模板（`typecheck` + `lint` + `test` + 跨平台 Windows/Linux/macOS 矩阵）

**Phase 0 验收标准（DoD）**：`pnpm test && pnpm typecheck && pnpm lint` 全绿，`web-tree-sitter` 冒烟测试在 `< 100ms` 内通过。

---

## Phase 1：`v0.1.0-alpha` — Core 语义引擎 + 12 条风险规则 + CLI 体检工具（Week 1）

**目标**：跑通无 UI 的核心引擎与命令行体检报告，做到**自己今天就能在日常开发和 CI 中用起来**。

- [x] **Git Adapter**：解析 `working`（含未跟踪新文件）、`staged`、`range` Diff，提取 Before/After 快照与行级 Hunk
- [x] **语言插件接口 + 两大内置插件**：
  - `plugin-ts`（`.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`）：`.scm` 符号查询 + 导出/签名/断言/异常提取
  - `plugin-python`（`.py`）：`.scm` 符号查询 + 类/函数/装饰器/断言/异常提取
- [x] **Semantic Differ & 噪音识别器**：符号级变更分类（新增/修改/删除/签名变更/纯搬家/纯格式噪音/Import 噪音）
- [x] **确定性风险引擎**：完整实现 `SPEC-002` 中除需跨文件反查外的 **10 条单文件/配置风险规则** + 全量正反例 Fixture 单测
- [x] **CLI 输出（`diffsonar check`）**：
  - 终端高可读彩色报告（风险分级汇总 + 噪音折叠比例 + 源码证据片段）
  - `--json` 输出严格符合 `ReviewReport v1` 契约
  - `--fail-on critical|high` 退出码支持（天然可作 Pre-commit / CI Gate）

**Phase 1 验收标准（DoD）**：核心规则单元测试覆盖率 >= 85%；在真实中型 TS/Python 仓库的 20 文件 Diff 上运行 `< 250ms`。

---

## Phase 2：`v0.2.0-beta` — 本地交互式 Web Review 台 + 单块精准回滚（Week 2）

**目标**：打造“3 秒看懂价值”的交互式审查界面，彻底取代平铺 `git diff` 审 AI 代码的痛苦体验。

- [x] **本地安全服务（`diffsonar ui`）**：绑定 `127.0.0.1` + 一次性 Bearer Token + Origin 校验 + 文件变动 SSE 实时推送
- [x] **顶部 AI 风险雷达面板**：按 `critical / high / medium` 展示风险卡片，支持一键加入 Agent 修复队列
- [x] **语义导游左侧栏**：按“风险 → 契约 → 核心逻辑 → 测试 → 文档 → 配置 → 已折叠噪音”分组展示符号变更，支持一键切换“语义视图 / 文件树视图”
- [x] **增强型 Diff 视图**：
  - 纯格式/搬家噪音块默认收起，显示“已折叠 X% 噪音”统计条
  - **函数 / Hunk 级精准回滚（Revert）**：底层安全执行局部 patch 反向应用，附带一键 Undo 恢复栈
- [x] **行内批注与一键复制 Prompt**：支持在任意风险项或代码行写 Review Comment，一键生成紧凑结构化 Markdown/XML 粘贴给 Cursor / Claude Code

**Phase 2 验收标准（DoD）**：作者本人连续 3 天用 `diffsonar ui` 审查自己 Vibe Coding 产生的所有改动，记录并修复所有真实 UX 摩擦点。

---

## Phase 3：`v0.3.0-rc` — 局部影响面图谱 + MCP 双向闭环（Week 3）

**目标**：补齐与竞品拉开代差的两大护城河能力——**Blast Radius 反查** 与 **MCP 自动化审查闭环**。

- [x] **局部 Blast Radius 引擎**：
  - 集成单次批量 `git grep` 极速预筛 + Tree-sitter 二次精确 AST 引用校验（自动排除注释/字符串同名误报）
  - 完成 `DS-API-001`（签名破坏 + 未更新下游调用方列表）与 `DS-API-003`（核心逻辑修改缺测试关联）
- [x] **交互式影响面视图**：在 Web 审查台内置零外部依赖的原生 SVG 有向影响面图谱，直观标明变更符号、未更新调用方（红）、已同步调用方（绿）与关联测试（紫）
- [x] **内置 MCP Server（`diffsonar mcp`）**：
  - 实现标准 JSON-RPC 2.0 stdio 协议的 4 个核心工具：`get_diff_summary`、`get_risk_findings`、`get_pending_review_comments`、`mark_review_item_addressed`
  - 通过共享 `.diffsonar/review-session.json` + SSE 跑通“Web UI 留批注 → Agent 拉取修复并回标 → 网页实时更新”闭环
- [x] **配置系统**：支持 `.diffsonarrc.json` 自定义规则等级/开关、忽略路径与自定义敏感边界路径清单

**Phase 3 验收标准（DoD）**：在含 1000+ 文件的开源项目上实测 Blast Radius 检索 `< 300ms`；完整录制 MCP 闭环端到端演示。

---

## Phase 4：`v0.4.0` / `v1.0.0` — 基准实测、打磨与正式开源发布（Week 4）

**目标**：以专业开源产品标准发布至 npm 与 GitHub，获取第一批真实社区用户和反馈。

- [x] **真实仓库公开 Benchmark**：编写可复现基准脚本 `scripts/benchmark.mjs`（`pnpm bench`）并在 [docs/BENCHMARK.md](./BENCHMARK.md) 公开实测耗时、93% 噪音压缩比与 0% 格式化误报率
- [x] **零门槛体验打磨**：完成 5 个 workspace 包的 `v0.4.0` 元数据对齐与 `pnpm pack:check`（`npm pack --dry-run`）全量干跑校验，确保 Windows / macOS / Linux 零原生编译开箱即用
- [x] **高传播力开源门面**：
  - 完成中英双语 [README.md](../README.md) / [README.zh-CN.md](../README.zh-CN.md)、竞品对比表、12 条规则矩阵与 [CHANGELOG.md](../CHANGELOG.md)
  - 完善 [CONTRIBUTING.md](../CONTRIBUTING.md) 与标签触发的自动化发版工作流 `.github/workflows/release.yml`
- [ ] **社区首发与收集反馈**：由维护者录制 30 秒实操 GIF 嵌入 README、配置 GitHub `NPM_TOKEN` 推送 `v0.4.0` 标签发布 npm，并在 V2EX / 掘金 / Reddit / Hacker News 首发收集真实 Issue

---

## Phase 5（v0.5.0 – v0.6.0）— 已完成交付

- [x] **Sonar Precision UI & 5 秒演示沙箱（v0.5.0）**：全新双主题 Web 审查台、`diffsonar --demo`、全规则统一 `diffsonar-ignore` 抑制、Node 20 LTS 兼容
- [x] **Blast Radius 精度跃迁（v0.6.0 B1）**：单文件 `FileAstIndex` 缓存、import 消歧、2-hop barrel 重导出、向后兼容签名变更过滤
- [x] **16 条确定性 AI 缺陷规则（v0.6.0 B2）**：新增 `DS-STUB-001`、`DS-LOGIC-001`、`DS-SEC-003`、`DS-ASYNC-001`
- [x] **Git Hooks / Markdown / SARIF v2.1.0 / GitHub Action（v0.6.0 B3）**：`diffsonar hook`、`--format markdown|sarif -o`、根目录 `action.yml`
- [x] **语言插件解耦与 Go 支持（v0.6.0 B4）**：`LanguagePlugin` 可选钩子 + 内置 `@diffsonar/plugin-go`

---

## Phase 6（v0.7.0 – v1.0.0）— 下一阶段演进路线

- [x] **跨包 Blast Radius 与零污染磁盘 AST 缓存（C1）**：`tsconfig.json` `paths`、Monorepo `workspaces`、`go.mod` 跨包消歧与 `<git-common-dir>/diffsonar-ast-cache.json`
- [x] **MCP v2 自愈闭环与 Web Go 高亮（C2）**：`get_blast_radius`、`verify_fix`、`POST /api/risk-fix-context` 与 Web UI 零依赖 Go 高亮
- [x] **单包自包含打包与 WASM 裁剪（P0）**：`esbuild` 内联单包 `diffsonar` + 仅打包实际使用的 4 个 `.wasm`（49.37 MB → 5.21 MB），零 `tree-sitter-wasms` 运行时依赖
- [ ] **Agent Lifecycle `Stop` Hook 自愈拦截 & `diffsonar init`（P1）**：`--format agent-hook`（`stderr` + Exit Code `2` 适配 Claude Code / Cursor `Stop` Hook）与一键初始化向导
- [ ] **跨文件符号搬家（Cross-File `moved`）+ Baseline 基线 + `@diffsonar/plugin-rust`（P2）**：解决 AI 拆文件重构降噪、存量老项目渐进接入与 Rust 支持
- [ ] **`packages/web` 编译期内联重构 & 轻量 VS Code / Cursor 扩展（P3）**：告别单文件字符串模板，内嵌编辑器侧边栏风险雷达
- [ ] **Rust 内核演进触发条件（量化标准）**：仅当真实社区场景中出现大量 500+ 变更文件或 10 万+ 文件超大 Monorepo 且 TS 引擎 P95 耗时超过 `1.5s` 时，依据 `ADR-0001` 契约将 `packages/core` 热路径平滑替换为 Rust (`napi-rs`)
