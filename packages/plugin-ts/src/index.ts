import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { LanguagePlugin, QueryKind } from '@diffsonar/core';

const require = createRequire(import.meta.url);

const TEST_FILE_PATTERN = /(^|\/)(__tests__\/.*|.*\.(test|spec)\.[cm]?[jt]sx?)$/i;

const QUERY_CACHE = new Map<QueryKind, string>();

function loadQuery(kind: QueryKind): string {
  const cached = QUERY_CACHE.get(kind);
  if (cached !== undefined) {
    return cached;
  }
  const bundledPath = fileURLToPath(new URL(`./queries/ts/${kind}.scm`, import.meta.url));
  const filePath = existsSync(bundledPath)
    ? bundledPath
    : fileURLToPath(new URL(`../queries/${kind}.scm`, import.meta.url));
  const source = readFileSync(filePath, 'utf8');
  QUERY_CACHE.set(kind, source);
  return source;
}

function resolveGrammarWasm(filename: string): string {
  const bundledPath = fileURLToPath(new URL(`./grammars/${filename}`, import.meta.url));
  if (existsSync(bundledPath)) {
    return bundledPath;
  }
  return require.resolve(`tree-sitter-wasms/out/${filename}`);
}

function isTsJsTestFile(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/');
  return TEST_FILE_PATTERN.test(normalized);
}

function normalizeTsSignature(rawSignature: string): string {
  return rawSignature.replace(/\s+/g, ' ').trim();
}

export const tsLanguagePlugin: LanguagePlugin = {
  id: 'typescript',
  displayName: 'TypeScript / JavaScript',
  extensions: ['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs'],
  wasmPath: resolveGrammarWasm('tree-sitter-typescript.wasm'),
  isTestFile: isTsJsTestFile,
  getQuerySource: loadQuery,
  normalizeSignature: normalizeTsSignature,
};

export const tsxLanguagePlugin: LanguagePlugin = {
  id: 'tsx',
  displayName: 'TSX / JSX',
  extensions: ['.tsx', '.jsx'],
  wasmPath: resolveGrammarWasm('tree-sitter-tsx.wasm'),
  isTestFile: isTsJsTestFile,
  getQuerySource: loadQuery,
  normalizeSignature: normalizeTsSignature,
};

export const tsPlugins: readonly LanguagePlugin[] = [tsLanguagePlugin, tsxLanguagePlugin];
