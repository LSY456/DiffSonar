# Contributing to DiffSonar

感谢你关注并参与 DiffSonar！本项目采用 **Spec-Driven + Fixture-Driven** 的开发模式，欢迎提交 Bug 报告、误报样本（False Positive）、新规则以及新语言插件。

## 本地开发环境要求

- Node.js >= 22
- pnpm >= 10
- Git >= 2.35

```bash
pnpm install
pnpm check   # 依次运行 lint + typecheck + test + build
```

## 提交规范（Conventional Commits）

所有 Commit 需遵守 `<type>(<scope>): <subject>` 格式，例如：

- `feat(core): add symbol-level moved-code detection`
- `fix(plugin-python): ignore pytest.raises when counting assertions`
- `docs(spec): clarify DS-ERR-001 false-positive suppression`
- `test(rules): add fixtures for DS-TYPE-002`

## 贡献指南

### 1. 反馈规则误报（False Positive）
请使用 `False Positive` Issue 模板，提供脱敏后的 10~30 行 `before` / `after` 代码片段。每份真实误报都会转化为 `fixtures/` 中的永久回归用例。

### 2. 新增一门语言插件（如 Go / Rust / Java）
参考 [ADR-0002](./docs/adr/0002-declarative-language-plugins.md)：
1. 在 `packages/` 下创建 `plugin-<lang>` 包；
2. 编写标准 Tree-sitter 查询文件（`queries/symbols.scm`, `exports.scm`, `calls.scm`, `risks.scm`）；
3. 实现 `LanguagePlugin` 极薄适配器接口；
4. 补充正反例单元测试并确保 `pnpm check` 全绿。
