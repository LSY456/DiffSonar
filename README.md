<div align="center">

# DiffSonar

**Local-first, deterministic semantic code review & AI risk radar for the agentic coding era.**

[![CI](https://github.com/LSY456/DiffSonar/actions/workflows/ci.yml/badge.svg)](https://github.com/LSY456/DiffSonar/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 20.12](https://img.shields.io/badge/Node.js-%3E%3D20.12-339933.svg)](https://nodejs.org/)
[![Zero-LLM Core](https://img.shields.io/badge/Core-100%25%20Deterministic%20AST-0ea5e9.svg)](#why-diffsonar)

**English** | [简体中文](./README.zh-CN.md)

</div>

---

## Why DiffSonar?

AI coding agents (**Claude Code, Cursor, Codex, Antigravity**) made writing code 10x faster—and turned **human code review** into the #1 bottleneck:

- Standard `git diff` dumps 15 files and 1,000+ lines alphabetically, burying real logic under formatting and moved-code noise.
- AI agents share predictable failure modes humans easily skim past: **silently deleting test assertions**, adding `.skip`, swallowing exceptions in empty `catch {}` / `except: pass`, sneaking in `@ts-ignore` / `as any`, or changing an exported function signature while forgetting 4 downstream callers.
- LLM-based reviewers are slow, burn tokens, and hallucinate noisy comments.

**DiffSonar takes a deterministic-first approach (Zero-LLM required, 100% local, zero telemetry):**

1. **AI Risk Radar (16 Deterministic `DS-*` Rules)** — Tree-sitter AST + Git diff analysis across **TypeScript / JavaScript, Python, and Go** catches deleted assertions, skipped tests, swallowed errors, removed guard clauses, unimplemented stubs, dead logic, async anti-patterns, SQLi/XSS/unsafe deserialization, type escapes, leaked secrets, silent dependency changes, and breaking exports with near-zero false positives.
2. **Semantic Noise Folding & Reading Order** — Normalizes AST tokens (ignoring comments/whitespace/trailing commas) to fold formatting, import-reorder, and moved-symbol noise, then sorts the review into: **Risks → Public Contracts → Core Logic → Tests → Docs → Config → Collapsed Noise**.
3. **Local Blast-Radius Graph** — Combines a single batched `git grep` pass with Tree-sitter AST verification to trace un-updated downstream callers and test coverage in milliseconds—without commenting/string false positives.
4. **Hardened Local Web Workbench (`diffsonar ui`)** — Dual Dark/Light theme, auto-detected bilingual English / 简体中文 UI, Unified & Split side-by-side diff with syntax & intraline word highlighting, interactive SVG Blast Radius graph, inline comment composer, and **Safe Hunk/Symbol Revert + instant Undo**.
5. **Bidirectional MCP Agent Loop (`diffsonar mcp`)** — Standard JSON-RPC 2.0 `stdio` MCP server lets Claude Code / Cursor / Antigravity pull your queued review comments and mark them `ADDRESSED` live in the UI.

---

## How DiffSonar Compares

| Tool | Local Diff UI | AST Noise Folding | Deterministic AI Risk Radar | Blast Radius Callers | Safe Hunk Revert + Undo | Bidirectional MCP Loop |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `git diff` | — | — | — | — | — | — |
| `diffx` / `difit` | Yes | — | — | — | — | Clipboard only |
| `difftastic` | CLI only | Syntax diff | — | — | — | — |
| LLM PR Reviewers | Cloud | — | Probabilistic | Partial | — | — |
| **DiffSonar** | **Yes (Zero-CDN)** | **Yes (AST Hash)** | **16 Rules (Zero-LLM)** | **Yes (SVG + CLI)** | **Yes** | **Native MCP + SSE** |

---

## Measured Benchmarks (`pnpm bench`)

Measured on Windows 11 / Node.js v24.14.1 (`web-tree-sitter` WASM, zero `node-gyp`). Full details in [docs/BENCHMARK.md](./docs/BENCHMARK.md):

| Benchmark | Changed Files | Changed Lines | Latency | Noise Folded | Notes |
| :--- | ---: | ---: | ---: | ---: | :--- |
| Synthetic 50-file AI refactor (TS + Py) | 23 | 257 | **172 ms** (P95 190 ms) | **93%** | 6/6 injected risk families caught, **0** false positives |
| DiffSonar Phase 2 commit (`HEAD~2..HEAD~1`) | 16 | 1,851 | **488 ms** | 1% | Full Blast Radius: 28 nodes / 44 verified edges |
| DiffSonar Web UI commit (`HEAD~1..HEAD`) | 6 | 2,586 | **134 ms** | 0% | 0 risks, 4 nodes / 5 edges |

---

## Quick Start

### 1. Instant 5-Second Demo or Run from Source

```bash
# Try the built-in interactive AI refactor sandbox (once published to npm)
npx diffsonar --demo

# Or launch directly in your current Git repository
npx diffsonar
```

Or run from source:

```bash
git clone https://github.com/LSY456/DiffSonar.git
cd DiffSonar
pnpm install && pnpm build

# Launch the 5-second demo sandbox (synthetic AI risks + Blast Radius + noise folding)
node packages/cli/dist/bin.js --demo
```

### 2. Terminal Risk Check & CI Gate (`diffsonar check`)

```bash
# Audit current working tree (including untracked files)
node packages/cli/dist/bin.js check --cwd /path/to/your-repo

# Audit a branch range and fail CI (exit code 2) on critical/high risks
node packages/cli/dist/bin.js check --range main...HEAD --fail-on high --cwd /path/to/your-repo

# Output strict ReviewReport v1 JSON
node packages/cli/dist/bin.js check --json --cwd /path/to/your-repo

# Export Markdown or SARIF v2.1.0 report to a file
node packages/cli/dist/bin.js check --range main...HEAD --format markdown -o review.md
node packages/cli/dist/bin.js check --range main...HEAD --format sarif --output diffsonar.sarif
```

### 3. Local Git Hooks & GitHub Action (`diffsonar hook` & `action.yml`)

Combine local pre-commit checks with automated PR reviews, Job Step Summaries, and GitHub Code Scanning (SARIF v2.1.0):

```bash
# Install an idempotent pre-commit hook (preserves existing scripts & supports .husky / worktrees)
npx diffsonar hook install --fail-on high

# Check status or cleanly uninstall only the DiffSonar managed block
npx diffsonar hook status
npx diffsonar hook uninstall
```

```yaml
# .github/workflows/diffsonar.yml
- uses: LSY456/DiffSonar@v0.6.0
  with:
    fail-on: high
```

See [docs/github-action.md](./docs/github-action.md) for full `permissions`, inputs/outputs, and `pre-push` hook setup.

### 4. Launch Interactive Local Web Review Workbench (`diffsonar ui`)

```bash
node packages/cli/dist/bin.js ui --cwd /path/to/your-repo
# Strictly binds 127.0.0.1 with a 32-byte random Bearer Token & Origin validation
```

<p align="center">
  <img src="./docs/assets/ui-split-review.png" alt="DiffSonar Local Web Workbench — Semantic Order, AI Risk Radar & Split Diff" width="100%" />
  <br />
  <em>Local Web Workbench: Semantic Reading Order sidebar, AI Risk Radar findings with one-click AI Fix queuing, and Split side-by-side diff.</em>
</p>

### 5. Connect Your Coding Agent via MCP (`diffsonar mcp`)

DiffSonar ships with a built-in, zero-dependency **stdio JSON-RPC 2.0 MCP Server** so your coding agent can read your review queue and mark items `ADDRESSED` automatically.

#### Option A: One-Click "Write to Agent" inside the Agent Prompt Drawer (Recommended)

Open `diffsonar ui`, click **`Agent Prompt`** in the top-right bar, select your client (**VS Code**, **Cursor / Antigravity**, or **Claude Code**), and click **`Write to Agent`**:
- Safely merges `diffsonar` into `.vscode/mcp.json`, `.cursor/mcp.json`, or `.mcp.json` (preserving your existing MCP servers);
- Writes the structured review prompt to `.diffsonar/agent-prompt.md` and runs a real `diffsonar mcp` handshake self-test;
- Tracks live MCP pull receipts so the drawer turns green the instant your AI tool reads the review queue.

#### Option B: Manual Setup by Client

- **Cursor / Antigravity / Windsurf / Cline** (`.cursor/mcp.json` or client MCP settings):
  ```json
  {
    "mcpServers": {
      "diffsonar": {
        "command": "node",
        "args": ["/absolute/path/to/DiffSonar/packages/cli/dist/bin.js", "mcp", "--cwd", "/path/to/your-repo"]
      }
    }
  }
  ```
- **Claude Code CLI** (one-liner or `.mcp.json`):
  ```bash
  claude mcp add diffsonar -- node "/absolute/path/to/DiffSonar/packages/cli/dist/bin.js" mcp --cwd "/path/to/your-repo"
  ```
- **VS Code Copilot / Agent** (`.vscode/mcp.json`):
  ```json
  {
    "servers": {
      "diffsonar": {
        "type": "stdio",
        "command": "node",
        "args": ["/absolute/path/to/DiffSonar/packages/cli/dist/bin.js", "mcp", "--cwd", "/path/to/your-repo"]
      }
    }
  }
  ```

**How to trigger the automated loop:** Queue risks (`+ Queue AI Fix`), copy a rich `<fix-context>` (with target source + impacted callers), or add inline comments (`+`) in `diffsonar ui`, then tell your agent: *"Use diffsonar MCP to fetch pending review comments, fix them, and verify with verify_fix."* Exposed 6 tools: `get_diff_summary`, `get_risk_findings`, `get_blast_radius`, `get_pending_review_comments`, `verify_fix`, `mark_review_item_addressed`.

<p align="center">
  <img src="./docs/assets/ui-agent-drawer.png" alt="DiffSonar Agent Review Loop — Structured XML Prompt & MCP Sync" width="100%" />
  <br />
  <em>Agent Review Loop drawer: live MCP connection status, queued review comments, and structured XML prompt preview ready for Claude Code, Cursor, or Antigravity.</em>
</p>

---

## Deterministic Risk Rules (16 `DS-*` Rules)

| Category | Rule ID | Default Severity | What It Catches |
| :--- | :--- | :--- | :--- |
| Test Integrity | `DS-TEST-001` | `critical` | Deleted or net-reduced `expect`/`assert` calls in a surviving test case |
| Test Integrity | `DS-TEST-002` | `critical` | Newly added `.skip`, `.only`, `xit`, `@pytest.mark.skip`, `@unittest.skip`, `t.Skip` |
| Error Handling | `DS-ERR-001` | `high` | Newly added empty `catch {}`, `except: pass`, empty `if err != nil {}`, or log-only swallowing (`// diffsonar-ignore` supported) |
| Error Handling | `DS-ERR-002` | `high` | Removed defensive `throw` / `raise` guard clauses inside a modified function |
| Type Safety | `DS-TYPE-001` | `high`/`medium` | Newly added `@ts-ignore`, `@ts-nocheck`, `eslint-disable`, `# type: ignore`, `# noqa`, `//nolint` (AST comment-only) |
| Type Safety | `DS-TYPE-002` | `medium` | Newly added explicit `any`, `as unknown as`, or Python `Any` in non-test code |
| Contracts | `DS-API-001` | `critical` | Exported symbol signature changed/deleted with **un-updated downstream callers** |
| Contracts | `DS-API-002` | `high` | Public exported symbol removed or renamed without re-export |
| Contracts | `DS-API-003` | `info` | Core logic modified (>= 15 lines) with zero associated test changes |
| Security | `DS-SEC-001` | `critical` | Hardcoded secret keys/tokens or AST-verified `eval()`, `new Function()`, `shell=True`, dynamic `exec()` |
| Security | `DS-SEC-002` | `medium` | Modifications touching sensitive paths (`.github/workflows`, `migrations`, `auth`, `Dockerfile`, `.env`) |
| Security | `DS-SEC-003` | `critical` | SQL injection (template/concat/format), DOM XSS sinks (`innerHTML`, `dangerouslySetInnerHTML`), and insecure Python deserialization (`pickle.loads`, unsafe `yaml.load`) |
| Dependencies | `DS-DEP-001` | `high` | Silent additions/changes to dependencies or scripts in `package.json`, `pyproject.toml`, `requirements*.txt` |
| Logic | `DS-STUB-001` | `high` | Newly added unimplemented stub functions (`throw new Error("Not implemented")`, `raise NotImplementedError`, `TODO`/`FIXME` + empty/degenerate return) |
| Logic | `DS-LOGIC-001` | `high` | Newly added constant-condition branches (`if (true)`), tautological self-comparisons (`x === x`), and unreachable statements after `return`/`throw`/`raise` |
| Async | `DS-ASYNC-001` | `high` | High-risk async anti-patterns: `forEach(async ...)`, `new Promise(async ...)`, and unawaited same-file async function calls |

### Project Configuration (`.diffsonarrc.json`)

```json
{
  "ignorePaths": ["generated/", "dist/"],
  "sensitivePaths": ["src/payments/"],
  "rules": {
    "DS-API-003": "medium",
    "DS-TYPE-002": "off"
  },
  "blastRadius": {
    "enabled": true,
    "maxCandidateFiles": 80
  }
}
```

---

## Architecture & Extending to New Languages (Rust / Java / C#)

DiffSonar uses a **Hexagonal Architecture** where `packages/core` emits a strict `ReviewReport v1` JSON contract, and language support lives in declarative Tree-sitter `.scm` query plugins ([ADR-0002](./docs/adr/0002-declarative-language-plugins.md)). Built-in plugins cover **TypeScript / JavaScript** (`@diffsonar/plugin-ts`), **Python** (`@diffsonar/plugin-python`), and **Go** (`@diffsonar/plugin-go`):

- Want to add **Rust, Java, or C#**? Create `packages/plugin-<lang>` with 4 standard `.scm` query files (`symbols.scm`, `exports.scm`, `calls.scm`, `risks.scm`) and a thin `LanguagePlugin` adapter (with optional language hooks)—zero changes to `packages/core` required!
- See [RFC-001](./docs/RFC-001-master-architecture.md), [SPEC-002](./docs/SPEC-002-risk-rules.md), [ROADMAP](./docs/ROADMAP.md), and [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

[MIT](./LICENSE)
