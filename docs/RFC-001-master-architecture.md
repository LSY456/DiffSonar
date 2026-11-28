# RFC-001: DiffSonar 主技术架构与核心数据契约设计

- **状态**: Draft（待确认后冻结为 v1.0 Baseline）
- **版本**: 0.1.0
- **创建日期**: 2026-11-28
- **目标环境**: Node.js >= 22（当前本地已验证 v24.14.1）、pnpm >= 10、Git >= 2.35

---

## 1. 产品定位与竞品边界

### 1.1 明确“做什么”与“不做什么”

| 维度 | 我们要做的（In Scope） | 明确不做的（Out of Scope for v1） |
| :--- | :--- | :--- |
| **分析范式** | **100% 本地确定性静态分析**（Tree-sitter AST + Git Diff + `git grep`），零强制 LLM 依赖 | 不做纯 LLM 提示词套壳审查器；不上传用户源码到任何云端 |
| **核心痛点** | AI 一次修改 10~50 个文件后的 **风险拦截、噪音折叠、阅读顺序编排、影响面反查、单块回滚与 Agent 闭环** | 不试图替代完整 IDE 或写全量跨语言编译器级类型检查器（如完整 `tsc`/`mypy`） |
| **交付形态** | `npx diffsonar` 零编译跨平台 CLI + 本地浏览器交互台 + 本地 MCP Server（v1.x 延展 VS Code 插件与 GitHub Action） | v1 不做重型桌面壳（Electron/Tauri）或需要用户手动配置数据库的中心化 SaaS |

### 1.2 与现有开源工具的差异化矩阵

| 现有代表工具 | 它的强项 | 它的盲区 | DiffSonar 的切入优势 |
| :--- | :--- | :--- | :--- |
| `wong2/diffx` / `difit` / `DiffPrism` | 本地网页看 Diff + 划行评论回喂 Agent | 依然是平铺纯文本 Diff，缺少 AST 降噪、AI 偷改风险雷达和影响面反查 | **先体检 + 降噪 + 排顺序，再审查 + 一键定向修风险** |
| `difftastic` | 极强的 CLI 语法树级文本对比 | 纯终端只读视图，无多文件阅读导游、无业务风险规则、无交互批注/回滚 | 面向工程 Review 决策与 Agent 闭环，而非仅看单文件语法差异 |
| `code-review-graph` | 后端代码图谱给 LLM 节省 Context Token | 面向模型消费而非人类 Reviewer 交互体验 | 面向人类高效决策，同时通过 MCP 反向精准驱动 Agent |

---

## 2. 系统总体分层架构

系统严格遵循 **Hexagonal Architecture（六边形/端口适配器架构）**：核心分析引擎 `core` 完全不依赖 Web 框架、终端 UI 或具体语言实现，上下游全部通过明确的类型契约（TypeScript Types + JSON Schema）通信。

```text
+-----------------------------------------------------------------------------+
|                        Presentation & Integration Layer                     |
|  +------------------+  +-------------------+  +--------------------------+  |
|  |   CLI Reporter   |  |  Local Web UI     |  |  Local MCP Server        |  |
|  | (Terminal / CI)  |  | (React+Shiki+Flow)|  | (stdio / StreamableHTTP) |  |
|  +--------+---------+  +---------+---------+  +------------+-------------+  |
|           |                      |                         |                |
+-----------|----------------------|-------------------------|----------------+
            |        Strict JSON Contract: ReviewReport v1   |
            +----------------------+-------------------------+
                                   v
+-----------------------------------------------------------------------------+
|                         Application Orchestrator                            |
|  - DiffTarget Resolver (working / staged / range / PR)                      |
|  - Incremental File/AST Cache (content-hash keyed)                          |
|  - Safe Hunk / Symbol Revert Service (git apply -R + snapshot guard)        |
|  - Review Session Store (comments, resolved risks, live WS watcher)         |
+----------------------------------+------------------------------------------+
                                   v
+-----------------------------------------------------------------------------+
|                       packages/core (Pure Analysis Engine)                  |
|                                                                             |
|  [1. Git Adapter]         --> 提取统一 Diff Hunks + Before/After 文件快照     |
|           |                                                                 |
|           v                                                                 |
|  [2. Language Registry]   --> 路由至对应语言插件 (web-tree-sitter WASM)        |
|           |                                                                 |
|           v                                                                 |
|  [3. Semantic Differ]     --> 符号级映射 (Added/Modified/Deleted/Moved/Noise) |
|           |                                                                 |
|           +-------------------------+                                       |
|           v                         v                                       |
|  [4. Risk Rule Engine]    [5. Blast-Radius Indexer]                         |
|   - 确定性 AST 规则执行       - 仅针对变更导出符号调用 git grep 初筛候选文件      |
|   - 误报抑制与证据提取        - Tree-sitter 二次校验真实引用与 1~2 跳 Callers    |
|           |                         |                                       |
|           +------------+------------+                                       |
|                        v                                                    |
|  [6. Reading Order Planner] --> 计算风险分、折叠纯噪音、输出 ReviewReport v1   |
+-----------------------------------------------------------------------------+
            ^                         ^                         ^
            |                         |                         |
   +--------+--------+       +--------+--------+       +--------+--------+
   |  plugin-ts      |       |  plugin-python  |       | Future Plugins  |
   | (.scm + Adapter)|       | (.scm + Adapter)|       | (Go/Rust/Java)  |
   +-----------------+       +-----------------+       +-----------------+
```

---

## 3. 核心管线详细设计

### Stage 1: Git Adapter（变更提取与安全操作）
- **输入模式**：
  - `working`（默认）：当前未暂存 + 已暂存 + 未跟踪的新增代码文件（自动过滤 `node_modules`、二进制、超 1MB 自动生成文件）。
  - `staged`：`git diff --cached`。
  - `range`：任意 Git 引用范围，如 `main...HEAD`、`HEAD~3..HEAD`。
- **源码快照获取**：
  - `before` 版本通过 `git show <base>:<path>` 内存读取，避免污染工作区；
  - `after` 版本直接读工作区或目标 commit；
  - 统一输出标准 `RawFileDiff`（文件路径、状态、Before/After 全文、解析后的行级 Hunks）。

### Stage 2: Language Plugin Runtime（基于 `web-tree-sitter` WASM）
- 详见 [ADR-0002](./adr/0002-declarative-language-plugins.md)。
- 每次分析按文件扩展名路由到已注册插件，延迟加载对应 `.wasm` 语法器并常驻内存缓存。
- **关键工程约束**：固定兼容的 `web-tree-sitter` 版本（如 `0.25.x`）与配套预编译 WASM 产物，并在 CI 中加入 WASM ABI 启动自检测试，杜绝 ABI 版本错配问题。

### Stage 3: Semantic Differ（符号级比对与噪音识别）
1. 分别对 `before` 和 `after` 的 AST 运行语言插件的符号查询，提取顶层与类成员符号列表（`SymbolNode`: id, kind, name, signature, bodyHash, normalizedBodyHash, range, exported）。
2. **标准化哈希（Normalized Body Hash）**：剔除注释、多余空白、仅缩进/换行变化后的 AST token 序列哈希。
3. **语义分类（ChangeKind）**：
   - `noise_format`：行级 Diff 有变动，但 `normalizedBodyHash` 完全一致（纯格式化/换行/分号）。
   - `noise_import`：仅发生在 Import/Export 声明区的重排或无语义变化。
   - `moved`：同一文件（或跨文件）内原符号删除、新位置出现相同 `normalizedBodyHash` 的符号（纯代码搬家，避免误判为大量删改）。
   - `signature_changed`：符号名称一致但参数列表/返回类型/导出可见性发生变化。
   - `logic_modified`：符号主体归一化哈希变化。
   - `added` / `deleted`：新增或删除的符号。
4. 将原始 Hunks 归属到对应的 `SemanticUnit`，无法归属到命名符号的顶层语句归入 `top_level` 单元，保证 **100% 变更行无遗漏**。

### Stage 4: Deterministic Risk Engine（确定性风险引擎）
- 输入：`FileAnalysisContext`（Before/After AST、SemanticUnits、RawHunks、BlastRadiusData、配置文件）。
- 规则模型：每条规则为独立纯函数 + 可声明 `.scm` 匹配器，详见 [SPEC-002](./SPEC-002-risk-rules.md)。
- 支持项目根目录 `.diffsonarrc.json` 配置规则开关、严重级别覆写、忽略路径（遵循 `.gitignore` + 自定义 glob）。

### Stage 5: Local Blast-Radius Indexer（局部影响面引擎）
为了兼顾 **精准度** 与 **毫秒级速度（< 150ms）**，采用两阶段漏斗架构：
1. **符号提取**：仅收集本次 Diff 中发生 `signature_changed` / `deleted` / `logic_modified` 且 `exported === true`（或被同仓库其他文件引用）的符号名称集合 $S$。
2. **Stage 5A（C 级极速预筛）**：使用 `git grep -n -F -I`（固定字符串、忽略二进制）批量检索仓库内出现符号 $s \in S$ 的候选文件与行号，自动排除 `node_modules` / `dist` / 锁文件。
3. **Stage 5B（AST 精准核验）**：仅对候选文件（设置合理上限如 Top 80 文件，超限时标记 `truncated: true`）用 Tree-sitter 解析对应引用节点，过滤注释/字符串字面量中的同名误报，区分：
   - `call_site`（直接调用点）
   - `import_site`（导入绑定）
   - `type_ref`（类型/继承引用）
   - `test_ref`（测试文件引用，用于判断**是否具备测试覆盖**）
4. 构建以变更符号为核心的 **1~2 跳有向影响图（BlastRadiusGraph）**，标记每个下游引用所在文件是否也在本次 Diff 中被同步更新（若“签名已改 + 下游未改”，自动触发 `DS-API-001` 高危告警）。

### Stage 6: Reading Order Planner（人类审查导游编排）
按以下确定性权重对所有 `SemanticUnit` 分组与排序：
1. **Group 0 — 风险优先（Critical / High Risks）**：包含高危规则命中的变更单元置顶。
2. **Group 1 — 契约与类型（Contracts & Exports）**：接口、类型、Schema、导出函数签名变更。
3. **Group 2 — 核心业务实现（Core Logic）**：按被调用入度（In-Degree / 影响面大小）降序排列，先看底层被依赖逻辑，再看上层入口。
4. **Group 3 — 测试变更（Tests）**：与对应源码单元建立跳转关联。
5. **Group 4 — 配置与依赖（Config & Dependencies）**。
6. **Group 5 — 已折叠噪音（Collapsed Noise）**：纯格式化、Import 排序、纯搬家代码默认折叠，一键展开。

---

## 4. 核心数据契约（`ReviewReport v1` JSON Schema 摘要）

> **架构红线**：UI、CLI、MCP Server 与未来 GitHub Action **只能消费 `ReviewReport` 契约**，禁止直接接触 Tree-sitter AST 对象。这保证了未来若用 Rust (`napi-rs`) 重写 `packages/core`，上层模块零改动。

```ts
export interface ReviewReport {
  schemaVersion: '1.0.0';
  generatedAt: string;
  repoRoot: string;
  target: {
    mode: 'working' | 'staged' | 'range';
    baseRef?: string;
    headRef?: string;
  };
  metrics: {
    durationMs: number;
    filesChanged: number;
    totalAddedLines: number;
    totalDeletedLines: number;
    noiseLinesFolded: number;
    noiseReductionRatio: number; // e.g., 0.62
    riskCounts: Record<'critical' | 'high' | 'medium' | 'info', number>;
  };
  risks: RiskFinding[];
  readingGroups: ReadingGroup[];
  files: FileSemanticDiff[];
  blastRadius: BlastRadiusGraph;
}

export interface RiskFinding {
  id: string;                  // Stable hash for dedup & comment binding
  ruleId: string;              // e.g. 'DS-TEST-001'
  severity: 'critical' | 'high' | 'medium' | 'info';
  category: 'test' | 'error-handling' | 'type-safety' | 'contract' | 'security' | 'dependency';
  title: string;
  summary: string;
  filePath: string;
  symbolName?: string;
  lineRange: [number, number];
  evidence: {
    beforeSnippet?: string;
    afterSnippet?: string;
    affectedCallers?: CallerRef[];
  };
  suggestedFixPrompt: string;  // 结构化修复建议，可直接通过 MCP 回喂 Agent
}

export interface SemanticUnit {
  id: string;
  filePath: string;
  language: string;
  kind: 'function' | 'method' | 'class' | 'interface' | 'type' | 'variable' | 'import' | 'top_level';
  name: string;
  changeKind: 'added' | 'deleted' | 'logic_modified' | 'signature_changed' | 'moved' | 'noise_format' | 'noise_import';
  exported: boolean;
  isNoise: boolean;
  riskIds: string[];
  beforeRange?: [number, number];
  afterRange?: [number, number];
  hunkIds: string[];
}

export interface BlastRadiusGraph {
  nodes: Array<{
    id: string;
    label: string;
    filePath: string;
    line: number;
    nodeType: 'changed_symbol' | 'impacted_caller' | 'test_caller';
    updatedInDiff: boolean;
  }>;
  edges: Array<{
    from: string;
    to: string;
    edgeType: 'calls' | 'imports' | 'references' | 'tests';
  }>;
  truncated: boolean;
}
```

---

## 5. 本地安全边界与 MCP 双向闭环设计

### 5.1 本地服务安全基线（Localhost Hardening）
参考业界最佳实践（避免本地服务被恶意网页通过 CSRF / DNS Rebinding 攻击）：
1. **严格绑定 `127.0.0.1`**，禁止监听 `0.0.0.0`；默认随机可用端口或用户指定端口。
2. **一次性会话 Token**：启动时生成 32-byte 随机 Bearer Token，自动拼入打开的本地 URL（前端读后立即用 `history.replaceState` 擦除地址栏）并校验所有 REST/WS 请求。
3. **Origin 强校验**：拒绝非本机 `http://127.0.0.1:<port>` 的跨站请求与 WebSocket 握手。
4. **安全回滚防护（Safe Hunk Revert）**：执行单个符号/Hunk 回滚前，自动将原文件内容快照写入临时撤回栈（支持 UI 内 `Undo Revert`），且严格校验目标文件路径位于 `repoRoot` 内，防止路径穿越。

### 5.2 MCP Server 工具集设计（`diffsonar mcp`）
提供极简、低上下文开销的 4 个标准 MCP 工具（支持 `stdio` 接入 Claude Code / Cursor / Antigravity / Codex）：
1. `get_diff_summary`：返回当前仓库的精简体检摘要（风险计数、高危项列表、噪音比例），避免把上千行原始 Diff 灌进模型。
2. `get_risk_findings`：按严重级别或文件返回风险详情、代码证据与受影响调用方。
3. `get_pending_review_comments`：拉取用户在 DiffSonar Web UI 中标记的待修复批注与勾选的风险项（含精确文件路径、符号名、行号及用户指令）。
4. `mark_review_item_addressed`：Agent 修复完成后回标状态，同时文件监听触发 Core 重算并通过 WebSocket 实时刷新 Web UI，形成闭环。

---

## 6. 性能预算（Performance Budgets）

在普通开发笔记本（Windows / macOS / Linux）上：
- 中型 Diff（20 个变更文件，1000 行变动，2000 文件仓库）：
  - 全量分析（含 AST + 12 条规则 + 局部 Blast Radius）总耗时 **`< 300ms`**；
  - 文件热更新增量重算耗时 **`< 120ms`**；
  - `npx diffsonar` 首次安装到页面打开零原生编译报错。
