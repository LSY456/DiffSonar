import { extname } from 'node:path';
import type { LineRange, RiskFinding, SymbolKind } from '../contracts/review-report.js';
import type { DiffLineStats } from '../git/diff-parser.js';
import type { ParsedDocument } from '../parser/tree-sitter.js';

export type QueryKind = 'symbols' | 'exports' | 'calls' | 'risks';

export interface TestCaseScope {
  name: string;
  range: LineRange;
  assertionCount: number;
}

export interface TestSkipHit {
  label: string;
  range: LineRange;
  suggestedFixPrompt?: string;
}

export interface GuardStatementSpec {
  captureName: string;
  label: string;
}

const JS_TS_PLUGIN_IDS = new Set(['typescript', 'tsx', 'javascript', 'jsx']);

export function isJsTsPlugin(pluginId: string): boolean {
  return JS_TS_PLUGIN_IDS.has(pluginId);
}

export interface SymbolNode {
  id: string;
  kind: SymbolKind;
  name: string;
  signature: string;
  exported: boolean;
  range: LineRange;
  bodyHash: string;
  normalizedBodyHash: string;
}

export interface PluginRiskContext {
  filePath: string;
  isTestFile: boolean;
  beforeContent?: string;
  afterContent?: string;
  beforeDoc?: ParsedDocument;
  afterDoc?: ParsedDocument;
  lineStats?: DiffLineStats;
  beforeSymbols?: readonly SymbolNode[];
  afterSymbols?: readonly SymbolNode[];
}

/**
 * Declarative Language Plugin interface (ADR-0002).
 * ~75% of language-specific AST extraction lives in standard Tree-sitter .scm queries;
 * plugins only provide a thin adapter for extensions, test-file detection, and custom hooks.
 */
export interface LanguagePlugin {
  readonly id: string;
  readonly displayName: string;
  readonly extensions: readonly string[];
  readonly wasmPath: string;
  isTestFile(filePath: string): boolean;
  getQuerySource(kind: QueryKind): string;
  normalizeSignature?(rawSignature: string): string;
  /** 判断顶层 export.name 符号是否对外公开（默认全部公开，Python 排除 _ 开头，Go 仅大写开头） */
  isSymbolExported?(name: string): boolean;
  /** 提取测试文件中的测试用例与断言计数，供 DS-TEST-001 复用 */
  extractTestCases?(doc: ParsedDocument): TestCaseScope[];
  /** 提取测试文件中的 skip/focus 跳过标记，供 DS-TEST-002 复用 */
  extractTestSkips?(doc: ParsedDocument): TestSkipHit[];
  /** 防御性错误中断语句的 risks.scm 捕获名与描述（如 throw / raise / panic），供 DS-ERR-002 复用 */
  readonly guardStatementSpec?: GuardStatementSpec;
  extractCustomRisks?(ctx: PluginRiskContext): RiskFinding[];
}

export class LanguageRegistry {
  private readonly pluginsById = new Map<string, LanguagePlugin>();
  private readonly pluginsByExt = new Map<string, LanguagePlugin>();

  register(plugin: LanguagePlugin): void {
    this.pluginsById.set(plugin.id, plugin);
    for (const rawExt of plugin.extensions) {
      const normalized = rawExt.startsWith('.') ? rawExt.toLowerCase() : `.${rawExt.toLowerCase()}`;
      this.pluginsByExt.set(normalized, plugin);
    }
  }

  getById(id: string): LanguagePlugin | undefined {
    return this.pluginsById.get(id);
  }

  resolveForFile(filePath: string): LanguagePlugin | undefined {
    const ext = extname(filePath).toLowerCase();
    return this.pluginsByExt.get(ext);
  }

  listPlugins(): readonly LanguagePlugin[] {
    return [...this.pluginsById.values()];
  }
}
