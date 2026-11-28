import { TreeSitterRuntime } from '@diffsonar/core';
import { afterAll, describe, expect, it } from 'vitest';
import { tsLanguagePlugin, tsxLanguagePlugin } from '../src/index.js';

const runtime = new TreeSitterRuntime();

afterAll(() => {
  runtime.dispose();
});

describe('@diffsonar/plugin-ts WASM smoke test', () => {
  it('loads typescript.wasm and executes all declarative .scm queries cleanly', async () => {
    const sample = `
      import { helper } from './helper';

      export interface User {
        id: string;
      }

      export function computeScore(user: any): number {
        try {
          return helper(user.id);
        } catch (err) {}
      }

      it.skip('should compute score', () => {
        expect(computeScore({ id: '1' })).toBe(1);
      });
    `;

    const startedAt = performance.now();
    const doc = await runtime.parse(tsLanguagePlugin, sample);
    try {
      expect(doc.rootNode.hasError).toBe(false);

      const symbolNames = doc
        .queryCaptures('symbols')
        .filter((c) => c.name === 'symbol.name')
        .map((c) => c.node.text);
      expect(symbolNames).toContain('User');
      expect(symbolNames).toContain('computeScore');

      const exportNames = doc
        .queryCaptures('exports')
        .filter((c) => c.name === 'export.name')
        .map((c) => c.node.text);
      expect(exportNames).toContain('User');
      expect(exportNames).toContain('computeScore');

      const callNames = doc
        .queryCaptures('calls')
        .filter((c) => c.name === 'call.name')
        .map((c) => c.node.text);
      expect(callNames).toContain('helper');

      const riskCaptureNames = doc.queryCaptures('risks').map((c) => c.name);
      expect(riskCaptureNames).toContain('risk.catch_body');
      expect(riskCaptureNames).toContain('risk.predefined_type');
      expect(riskCaptureNames).toContain('risk.test_modifier');
      expect(riskCaptureNames).toContain('risk.assertion_callee');
    } finally {
      doc.dispose();
    }

    const elapsedMs = performance.now() - startedAt;
    expect(elapsedMs).toBeLessThan(2000);
  });

  it('loads tsx.wasm and detects test files accurately', async () => {
    const doc = await runtime.parse(tsxLanguagePlugin, 'export const App = () => <div>ok</div>;');
    try {
      expect(doc.rootNode.hasError).toBe(false);
    } finally {
      doc.dispose();
    }

    expect(tsLanguagePlugin.isTestFile('src/foo.test.ts')).toBe(true);
    expect(tsLanguagePlugin.isTestFile('src/__tests__/bar.tsx')).toBe(true);
    expect(tsLanguagePlugin.isTestFile('src/service.ts')).toBe(false);
  });
});
