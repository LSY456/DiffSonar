# SPEC-002: 确定性 AI 风险规则规范（v1 首批 12 条核心规则）

- **版本**: 1.0-draft
- **设计原则**: **宁可漏报极边缘情况，绝不高频误报（目标误报率 < 5%）**。开发者的信任一旦被大量“狼来了”的假警报消耗掉，工具就会被卸载。

---

## 1. 规则编号与严重级别体系

### 编号规范
`DS-<CATEGORY>-<NNN>`：
- `TEST`: 测试完整性与断言防护
- `ERR`: 错误处理与异常吞没
- `TYPE`: 类型安全逃逸（TS / Python）
- `API`: 公共契约与破坏性签名变更
- `SEC`: 安全敏感操作与凭据泄露
- `DEP`: 依赖与构建配置暗改

### 严重级别定义
- `critical`：极大概率导致线上故障、安全事故或测试失效（CI 默认阻断）。
- `high`：高概率引入回归 Bug 或破坏下游调用（界面红色醒目告警）。
- `medium`：典型 AI “偷懒式修补”坏味道，需要人工确认（界面琥珀色提醒）。
- `info`：结构性提示信息（例如大函数新增、测试覆盖缺失提示）。

---

## 2. v1 首批 12 条核心规则明细

### A. 测试完整性防护（AI 为了“让测试通过”最常偷鸡摸狗的区域）

#### `DS-TEST-001` — 测试断言被删除或净减少（`critical`）
- **痛点**：AI 修不好 Bug 时，经常直接把失败的 `expect(...)` / `assert` 删掉让测试变绿。
- **判定逻辑**：
  - 仅作用于测试文件（匹配 `*.test.*`, `*.spec.*`, `test_*.py`, `*_test.py`, `__tests__/**`）。
  - 对同一个测试用例函数（`it`/`test`/`def test_*`）比对 Before/After AST 中的断言调用数量（TS: `expect`, `assert`, `should`; Python: `assert_statement`, `self.assert*`, `pytest.raises`）。
  - 若用例本身未被删除，但断言数量减少（或全部清空），触发告警。
- **误报抑制**：若整段旧测试随对应被删功能一起被整体删除，降级为 `info` 并标明“整个测试块被移除”；若断言被替换为自定义 helper `expect*`/`assert*` 调用且总断言类调用数未降，则不报。

#### `DS-TEST-002` — 新增跳过测试标记（`critical`）
- **痛点**：AI 在测试中偷偷加 `it.skip`、`test.only`、`xit`、`@pytest.mark.skip`、`@unittest.skip`。
- **判定逻辑**：After AST 新增了跳过/隔离执行修饰节点，且 Before AST 对应位置不存在。
- **误报抑制**：仅对**本次 Diff 新增**的跳过节点报警，不对历史遗留的 `.skip` 报警。

---

### B. 错误处理与异常吞没（AI 最常见的“消除报错但掩盖故障”手法）

#### `DS-ERR-001` — 新增空异常捕获或静默吞错（`high`）
- **痛点**：AI 为了压掉报错，写入 `catch (e) {}`、`catch {}`、`except Exception: pass` 或仅打日志却静默返回 `null`/`undefined`/`return`。
- **判定逻辑**：
  - TS/JS：新增 `catch_clause` 的块体为空（仅含注释或空语句），或仅包含 `console.log`/`console.warn` 且无重抛（`throw`）及状态处理。
  - Python：新增 `except_clause` 块体仅含 `pass`、`...`（Ellipsis）或仅 `print(...)`，特别是裸 `except:` 或 `except Exception:`。
- **误报抑制**：若 `catch`/`except` 块内包含显式 `// diffsonar-ignore` 或明确说明意图的结构化注释（可配置）可降级；`catch` 中显式返回了错误结果对象（如 `{ ok: false, error }`）属于合法错误处理，不报警。

#### `DS-ERR-002` — 原有错误校验或 Guard Clause 被移除（`high`）
- **痛点**：AI 重构函数时顺手删掉了 `if (!user) throw ...`、`if x is None: raise ...` 等防御性前置检查。
- **判定逻辑**：在同一修改函数内，Before AST 存在 `throw_statement` / `raise_statement` 节点，After AST 中对应数量显著减少且未迁移至外部校验调用。
- **误报抑制**：仅当减少发生在函数体内部且不是“整个函数被删除”时触发，输出 Before 被删的精确校验片段供人工 1 秒复核。

---

### C. 类型安全与静态检查逃逸（AI “闭眼过编译”高频套路）

#### `DS-TYPE-001` — 新增类型/Lint 抑制注释（`high`）
- **痛点**：AI 卡在类型报错时偷偷塞入 `@ts-ignore`、`@ts-nocheck`、`@ts-expect-error`、`eslint-disable`、`# type: ignore`、`# noqa`。
- **判定逻辑**：扫描 Diff 新增注释节点，匹配抑制指令正则。
- **误报抑制**：区分“无理由抑制”与“带说明文字的局部抑制”；`@ts-nocheck` / 文件级 `eslint-disable` 标 `high`，带具体规则说明的单行抑制降为 `medium`。

#### `DS-TYPE-002` — 新增 `any` 逃逸或宽泛强转（`medium`）
- **痛点**：TypeScript 中新增 `: any`、`as any`、`as unknown as ...`，或 Python 中新增大量未约束的 `Any` 替代原本的具体类型注解。
- **判定逻辑**：在修改/新增的 AST 节点中检测到 `predefined_type("any")`、`as_expression` 目标为 `any` 或双重强转 `as unknown as`。
- **误报抑制**：测试文件（`*.test.ts`）中允许 mock 使用 `as any`，自动降级为 `info` 或默认忽略。

---

### D. 公共契约与影响面破坏（需要跨文件视角的硬核规则）

#### `DS-API-001` — 导出符号签名变更且存在未更新的下游调用方（`critical`）
- **痛点**：AI 改了一个公共函数的参数个数/必填参数/名称或返回值结构，却漏改了其他文件里的调用处。
- **判定逻辑**：
  1. 检测到 `exported` 函数/方法/类的签名发生破坏性变化（删除/新增无默认值的必填参数、重命名导出符号、删除导出）。
  2. 结合 Stage 5 Blast Radius 反查结果，发现仓库中存在 $N \ge 1$ 个调用点所在文件**未包含在本次 Diff 中**。
- **输出证据**：直接列出所有未更新的下游调用文件路径与精确行号！

#### `DS-API-002` — 公共接口/导出符号被删除或重命名（`high`）
- **痛点**：AI 顺手重构把被外部或文档依赖的 `export` 改名或删掉。
- **判定逻辑**：文件 `before` 导出集合中存在的符号在 `after` 中消失，且无兼容 re-export 别名。

#### `DS-API-003` — 核心逻辑修改但关联测试零变更（`info` / 可配 `medium`）
- **痛点**：AI 改了 150 行核心业务逻辑，却一行测试都没补或没跑。
- **判定逻辑**：存在 `logic_modified` 或 `added` 的非噪音核心函数（变更逻辑行 $\ge 15$ 行），且本次 Diff 中无任何测试文件改动，或该符号在 Blast Radius 中无任何 `test_caller`。

---

### E. 安全与依赖暗改防线

#### `DS-SEC-001` — 新增高危执行入口或硬编码敏感凭据（`critical`）
- **痛点**：AI 调试时把 API Key / Token 写死进源码，或引入 `eval()`、`new Function()`、`child_process.exec` 拼接变量、`subprocess(..., shell=True)`、SQL 字符串插值。
- **判定逻辑**：
  - AST 匹配危险调用模式（动态参数拼接进 `exec`/`shell=True`/SQL 模板字符串）；
  - 新增字符串字面量高熵值 + 常见 Key 前缀检测（`sk-`, `ghp_`, `AKIA`, `-----BEGIN PRIVATE KEY-----`）。
- **误报抑制**：排除 `.env.example`、测试 fixture 中明确含 `dummy`/`mock`/`test-key`/`placeholder` 字样的字符串。

#### `DS-DEP-001` — 静默新增或降级第三方依赖 / 修改构建脚本（`high`）
- **痛点**：AI 为了省事悄悄 `npm install` 了一个陌生包、改了 `package.json` 的 `scripts`，或在 `pyproject.toml`/`requirements.txt` 引入未知依赖。
- **判定逻辑**：专门解析 `package.json`、`pyproject.toml`、`requirements*.txt`、`Dockerfile`、`Makefile` 的结构化 Diff，清晰列出新增/删除/版本大跨度变动的包名与脚本改动。

#### `DS-SEC-002` — 越界文件修改告警（`medium`）
- **痛点**：Vibe Coding 时要求 AI 修前端样式，结果 AI 顺手改了 `.github/workflows`、数据库 migration、权限中间件或 `.env` 配置。
- **判定逻辑**：检测本次 Diff 是否触及敏感路径清单（可配置默认规则：`migrations/**`, `.github/workflows/**`, `*auth*`, `*permission*`, `Dockerfile*`），在报告顶部单独高亮提示，防止混在 20 个普通文件里被一键通过。

---

## 3. 规则质量保障规范（每条规则必须过三关）

1. **正例单测（True Positive Fixtures）**：每种支持语言至少 3 个典型 AI 偷改样本，必须 100% 命中且行号精确。
2. **反例单测（True Negative Fixtures）**：至少 3 个容易误报的合法开发写法样本，必须 0 误报。
3. **Agent 修复提示模板**：每条命中结果自动附带面向 Coding Agent 的精确 `suggestedFixPrompt`，确保 MCP 闭环可以直接指导 AI 修复。
