# ADR-0002: 基于声明式 Tree-sitter Query 的多语言插件架构

- **状态**: Accepted
- **日期**: 2026-11-28

## 背景（Context）

DiffSonar 首批精做 TypeScript/JavaScript 与 Python，但长期必须平滑扩展至 Go、Rust、Java、C++ 等主流语言。如果把各语言的 AST 遍历与风险检测硬编码在 `packages/core` 中，代码会迅速耦合膨胀，且外部社区难以贡献新语言支持。

## 决策（Decision）

采用 **“声明式 `.scm` Query 文件 + 极薄语言适配器（LanguagePlugin Interface）”** 的双层插件架构：

1. **标准 `.scm` 查询层（覆盖 ~75% 语言差异）**：每个语言插件目录内置标准 Tree-sitter Query 文件：
   - `queries/symbols.scm`：捕获函数、方法、类、接口、类型定义与参数列表节点；
   - `queries/exports.scm`：捕获模块导出/公开可见性声明；
   - `queries/calls.scm`：捕获调用点与引用点（服务 Blast Radius）；
   - `queries/risks.scm`：捕获断言、跳过测试、空 catch/except、类型/lint 逃逸等语言特定模式。
2. **薄适配器接口层（`LanguagePlugin`）**：仅处理 `.scm` 不便表达的少量语义（如文件扩展名识别、测试文件路径判定、签名归一化字符串生成、语言专属的噪音过滤规则）。

```ts
export interface LanguagePlugin {
  readonly id: string;                 // e.g. 'typescript', 'python', 'go'
  readonly extensions: string[];       // e.g. ['.ts', '.tsx']
  readonly wasmPath: string;           // 预编译 .wasm 路径
  isTestFile(filePath: string): boolean;
  getQuerySource(kind: 'symbols' | 'exports' | 'calls' | 'risks'): string;
  normalizeSignature?(rawSignature: string): string;
  extractCustomRisks?(ctx: PluginRiskContext): RiskFinding[];
}
```

## 理由（Rationale）

- **极低的扩语言成本**：新增 Go / Rust / Java 支持时，无需改动 `packages/core` 任何一行代码，只需新建一个 `packages/plugin-<lang>` 包并补齐 `.scm` 与 Fixture 测试。
- **跨运行时可移植**：`.scm` 是 Tree-sitter 原生标准，未来即便底层切换到 Rust `tree-sitter` crate，所有语言查询文件仍可直接复用。
- **便于开源社区协作**：每个语言插件职责单一、测试独立，天然适合对外开放 `good first issue` 吸引语言社区贡献者。

## 后果（Consequences）

- 需要在 `packages/core` 早期就设计好稳定的 `.scm` 捕获命名规范（如 `@symbol.name`、`@symbol.params`、`@risk.empty_catch`、`@risk.test_assertion`），避免后续频繁破坏插件兼容性。
- 语言间细微的跨文件解析语义（如 Python 隐式 `__init__.py` 导入、TS 路径别名 `tsconfig paths`）允许在对应插件的适配器层逐步迭代增强，不阻塞主引擎通用性。
