# Changelog

All notable changes to **DiffSonar** are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [0.5.0] - 2026-12-06

### Added
- **Sonar Precision Instrument Web UI (`@diffsonar/web`)**:
  - Ground-up redesign featuring Obsidian Carbon + Emerald-Teal Dark mode and Warm Editorial Ivory Light mode, top Verdict Instrument Strip with circular review progress ring, and one-click "Queue all high risks".
  - Online diff target switcher (`Working Tree` / `Staged` / `Last Commit`), expandable hunk context lines, Blast Radius un-updated caller inline code peek, persistent `diffLayout` & `reviewedUnitIds`, and one-click false-positive dismissal (session dismiss or inline `diffsonar-ignore-next-line` write).
  - Resizable/collapsible sidebar, 3-way sidebar filter (`All` / `Unreviewed` / `Risks`), sticky diff headers, full keyboard navigation + `?` shortcuts dialog, and `sessionStorage`-backed F5 reload token persistence.
- **5-Second Demo Sandbox & Node 20 LTS Support (`@diffsonar/cli`)**:
  - Added `diffsonar --demo` (and TTY default `diffsonar` → `ui`) launching a synthetic AI refactor sandbox with breaking exports, swallowed errors, skipped tests, and Blast Radius callers.
  - Lowered minimum Node requirement to `>=20.12.0` with Node 20/22 CI matrix and added real `pnpm pack` verification (`scripts/verify-pack.mjs`) ensuring zero `workspace:*` references in published tarballs.
- **Unified Rule Suppression & Glob Overrides (`@diffsonar/core`)**:
  - All 12 `DS-*` rules now honor `diffsonar-ignore`, `diffsonar-ignore-next-line [RULE_ID]`, and file-level `diffsonar-ignore-file`.
  - `.diffsonarrc.json` now supports standard glob matching (`**`, `*`, `?`) and path-scoped `overrides`.
- **MCP & Session Hardening**:
  - Atomic temporary-file + `rename` writes for `.diffsonar/review-session.json`; optional `cwd` parameter on all 4 MCP tools; `get_risk_findings` supports `mode`/`baseRef`/`headRef`; automatic IDE tab detection in Web UI.

### Fixed
- Automatically fall back to Git's empty tree hash when running `HEAD~1..HEAD` on single-commit repositories (such as newly initialized repos or `--demo`).
- Removed duplicate `version: 10` in `pnpm/action-setup@v4` workflows so CI respects `packageManager` cleanly.

## [0.4.0] - 2026-11-28

First public release covering the complete local-first deterministic semantic review pipeline.

### Added
- **Core Semantic Diff & Noise Folding Engine (`@diffsonar/core`)**:
  - Safe `execFile`-based Git adapter supporting `working` (including untracked files), `staged`, and `range` diffs.
  - Tree-sitter WASM (`web-tree-sitter`) runtime with zero `node-gyp` compilation overhead and AST-normalized hashing that folds formatting, trailing-comma, import-reorder, and moved-symbol noise.
  - Deterministic human reading-order planner (`Risks → Contracts → Core Logic → Tests → Docs → Config & Deps → Collapsed Noise`).
- **12 Deterministic AI Risk Rules (`DS-*`)**:
  - Test integrity (`DS-TEST-001`, `DS-TEST-002`), error swallowing & removed guards (`DS-ERR-001`, `DS-ERR-002`), type/lint escape (`DS-TYPE-001`, `DS-TYPE-002`), breaking exports & stale callers (`DS-API-001`, `DS-API-002`, `DS-API-003`), secrets/dangerous exec & sensitive paths (`DS-SEC-001`, `DS-SEC-002`), and dependency/script audits (`DS-DEP-001`).
- **Declarative Language Plugins**:
  - Built-in `@diffsonar/plugin-ts` (TS/TSX/JS/JSX/MJS/CJS) and `@diffsonar/plugin-python` (`.py`/`.pyi`) powered by reusable `.scm` Tree-sitter queries.
- **Local Blast-Radius Indexer & `.diffsonarrc.json`**:
  - Single-call batched `git grep` pre-filtering + AST verification to identify un-updated callers and test callers without comment/string false positives.
  - Project-level `.diffsonarrc.json` for `ignorePaths`, `sensitivePaths`, rule severity overrides / `"off"`, and blast-radius limits.
- **Hardened Interactive Local Web Review UI (`diffsonar ui` / `@diffsonar/web`)**:
  - Strictly bound to `127.0.0.1` with 32-byte random one-time Bearer Token, strict `Origin` check, and live SSE refresh.
  - Dark / Light dual theme, Unified & Split side-by-side diff with zero-dependency syntax & intraline word highlighting, inline comment composer, interactive SVG Blast Radius impact graph, safe Hunk/Symbol Revert with instant Undo stack, and slide-over Agent Feedback Drawer.
- **Native MCP Bidirectional Loop (`diffsonar mcp`)**:
  - Standard JSON-RPC 2.0 `stdio` MCP server exposing `get_diff_summary`, `get_risk_findings`, `get_pending_review_comments`, and `mark_review_item_addressed` synced with Web UI via `.diffsonar/review-session.json`.
- **Reproducible Benchmarks & CI**:
  - `pnpm bench` benchmark suite ([docs/BENCHMARK.md](./docs/BENCHMARK.md)) and Ubuntu / Windows / macOS CI matrix.
