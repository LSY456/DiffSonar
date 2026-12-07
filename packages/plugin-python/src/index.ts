import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { LanguagePlugin, QueryKind } from '@diffsonar/core';

const require = createRequire(import.meta.url);

const PYTHON_TEST_FILE_PATTERN = /(^|\/)(tests?\/.*|test_[^/]+\.py|[^/]+_test\.py)$/i;

const QUERY_CACHE = new Map<QueryKind, string>();

function loadQuery(kind: QueryKind): string {
  const cached = QUERY_CACHE.get(kind);
  if (cached !== undefined) {
    return cached;
  }
  const filePath = fileURLToPath(new URL(`../queries/${kind}.scm`, import.meta.url));
  const source = readFileSync(filePath, 'utf8');
  QUERY_CACHE.set(kind, source);
  return source;
}

export const pythonLanguagePlugin: LanguagePlugin = {
  id: 'python',
  displayName: 'Python',
  extensions: ['.py', '.pyi'],
  wasmPath: require.resolve('tree-sitter-wasms/out/tree-sitter-python.wasm'),
  isTestFile(filePath: string): boolean {
    const normalized = filePath.replace(/\\/g, '/');
    return PYTHON_TEST_FILE_PATTERN.test(normalized);
  },
  isSymbolExported(name: string): boolean {
    return !name.startsWith('_');
  },
  getQuerySource: loadQuery,
  normalizeSignature(rawSignature: string): string {
    return rawSignature.replace(/\s+/g, ' ').trim();
  },
};
