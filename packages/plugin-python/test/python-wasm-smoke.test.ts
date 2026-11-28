import { TreeSitterRuntime } from '@diffsonar/core';
import { afterAll, describe, expect, it } from 'vitest';
import { pythonLanguagePlugin } from '../src/index.js';

const runtime = new TreeSitterRuntime();

afterAll(() => {
  runtime.dispose();
});

describe('@diffsonar/plugin-python WASM smoke test', () => {
  it('loads python.wasm and executes all declarative .scm queries cleanly', async () => {
    const sample = `
from utils import helper

class UserService:
    def fetch(self, user_id: str):
        try:
            return helper(user_id)
        except Exception:
            pass

@pytest.mark.skip(reason="flaky")
def test_fetch():
    assert UserService().fetch("1") is not None
`;

    const startedAt = performance.now();
    const doc = await runtime.parse(pythonLanguagePlugin, sample);
    try {
      expect(doc.rootNode.hasError).toBe(false);

      const symbolNames = doc
        .queryCaptures('symbols')
        .filter((c) => c.name === 'symbol.name')
        .map((c) => c.node.text);
      expect(symbolNames).toContain('UserService');
      expect(symbolNames).toContain('fetch');
      expect(symbolNames).toContain('test_fetch');

      const exportNames = doc
        .queryCaptures('exports')
        .filter((c) => c.name === 'export.name')
        .map((c) => c.node.text);
      expect(exportNames).toContain('UserService');
      expect(exportNames).toContain('test_fetch');

      const callNames = doc
        .queryCaptures('calls')
        .filter((c) => c.name === 'call.name')
        .map((c) => c.node.text);
      expect(callNames).toContain('helper');

      const riskCaptureNames = doc.queryCaptures('risks').map((c) => c.name);
      expect(riskCaptureNames).toContain('risk.except_body');
      expect(riskCaptureNames).toContain('risk.assert_statement');
      expect(riskCaptureNames).toContain('risk.decorator');
    } finally {
      doc.dispose();
    }

    const elapsedMs = performance.now() - startedAt;
    expect(elapsedMs).toBeLessThan(2000);

    expect(pythonLanguagePlugin.isTestFile('tests/test_user.py')).toBe(true);
    expect(pythonLanguagePlugin.isTestFile('src/user_test.py')).toBe(true);
    expect(pythonLanguagePlugin.isTestFile('src/service.py')).toBe(false);
  });
});
