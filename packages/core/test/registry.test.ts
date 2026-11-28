import { describe, expect, it } from 'vitest';
import { type LanguagePlugin, LanguageRegistry } from '../src/index.js';

function createMockPlugin(id: string, extensions: string[]): LanguagePlugin {
  return {
    id,
    displayName: id,
    extensions,
    wasmPath: `/mock/${id}.wasm`,
    isTestFile: (p) => p.includes('.test.'),
    getQuerySource: () => '',
  };
}

describe('LanguageRegistry', () => {
  it('registers plugins and resolves case-insensitive file extensions', () => {
    const registry = new LanguageRegistry();
    registry.register(createMockPlugin('mock-ts', ['.ts', 'tsx']));

    expect(registry.getById('mock-ts')?.id).toBe('mock-ts');
    expect(registry.resolveForFile('src/app.ts')?.id).toBe('mock-ts');
    expect(registry.resolveForFile('src/Component.TSX')?.id).toBe('mock-ts');
    expect(registry.resolveForFile('README.md')).toBeUndefined();
    expect(registry.listPlugins()).toHaveLength(1);
  });
});
