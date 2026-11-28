import {
  Language,
  type Node,
  Parser,
  Query,
  type QueryCapture,
  type QueryMatch,
  type Tree,
} from 'web-tree-sitter';
import type { LanguagePlugin, QueryKind } from '../plugin/types.js';

export interface ParsedDocument {
  readonly plugin: LanguagePlugin;
  readonly tree: Tree;
  readonly rootNode: Node;
  queryMatches(kind: QueryKind): QueryMatch[];
  queryCaptures(kind: QueryKind): QueryCapture[];
  dispose(): void;
}

/**
 * Manages web-tree-sitter WASM initialization, grammar caching, and compiled Query reuse.
 * Keeps all Tree-sitter internals encapsulated inside packages/core (ADR-0001).
 */
export class TreeSitterRuntime {
  private static initPromise: Promise<void> | undefined;

  private readonly languageCache = new Map<string, Language>();
  private readonly queryCache = new Map<string, Query>();
  private parser: Parser | undefined;

  async init(): Promise<void> {
    if (!TreeSitterRuntime.initPromise) {
      TreeSitterRuntime.initPromise = Parser.init();
    }
    await TreeSitterRuntime.initPromise;
    if (!this.parser) {
      this.parser = new Parser();
    }
  }

  async loadLanguage(plugin: LanguagePlugin): Promise<Language> {
    await this.init();
    const cached = this.languageCache.get(plugin.id);
    if (cached) {
      return cached;
    }
    const language = await Language.load(plugin.wasmPath);
    this.languageCache.set(plugin.id, language);
    return language;
  }

  private getOrCompileQuery(plugin: LanguagePlugin, language: Language, kind: QueryKind): Query {
    const cacheKey = `${plugin.id}:${kind}`;
    const cached = this.queryCache.get(cacheKey);
    if (cached) {
      return cached;
    }
    const source = plugin.getQuerySource(kind);
    const compiled = new Query(language, source);
    this.queryCache.set(cacheKey, compiled);
    return compiled;
  }

  async parse(plugin: LanguagePlugin, sourceCode: string): Promise<ParsedDocument> {
    const language = await this.loadLanguage(plugin);
    if (!this.parser) {
      throw new Error('TreeSitterRuntime parser failed to initialize.');
    }
    this.parser.setLanguage(language);
    const tree = this.parser.parse(sourceCode);
    if (!tree) {
      throw new Error(`Failed to parse source with plugin "${plugin.id}".`);
    }

    const getQuery = (kind: QueryKind): Query => this.getOrCompileQuery(plugin, language, kind);

    return {
      plugin,
      tree,
      rootNode: tree.rootNode,
      queryMatches(kind: QueryKind): QueryMatch[] {
        return getQuery(kind).matches(tree.rootNode);
      },
      queryCaptures(kind: QueryKind): QueryCapture[] {
        return getQuery(kind).captures(tree.rootNode);
      },
      dispose(): void {
        tree.delete();
      },
    };
  }

  dispose(): void {
    for (const query of this.queryCache.values()) {
      query.delete();
    }
    this.queryCache.clear();
    this.languageCache.clear();
    if (this.parser) {
      this.parser.delete();
      this.parser = undefined;
    }
  }
}
