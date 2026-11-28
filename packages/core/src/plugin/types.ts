import { extname } from 'node:path';
import type { LineRange, RiskFinding, SymbolKind } from '../contracts/review-report.js';

export type QueryKind = 'symbols' | 'exports' | 'calls' | 'risks';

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
