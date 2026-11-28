import { analyzeRawDiffs, type RawFileDiff, TreeSitterRuntime } from '@diffsonar/core';
import { afterAll, describe, expect, it } from 'vitest';
import { createDefaultRegistry } from '../src/index.js';

const registry = createDefaultRegistry();
const runtime = new TreeSitterRuntime();

afterAll(() => {
  runtime.dispose();
});

/**
 * Helper to create a clean RawFileDiff where every changed line is marked accurately.
 */
function buildFixtureDiff(
  filePath: string,
  beforeContent: string | undefined,
  afterContent: string | undefined,
): RawFileDiff {
  const beforeLines = beforeContent ? beforeContent.replace(/\r\n/g, '\n').split('\n') : [];
  const afterLines = afterContent ? afterContent.replace(/\r\n/g, '\n').split('\n') : [];

  const diffLines: string[] = [];
  const maxLen = Math.max(beforeLines.length, afterLines.length);
  for (let i = 0; i < maxLen; i += 1) {
    const b = beforeLines[i];
    const a = afterLines[i];
    if (b === a && b !== undefined) {
      diffLines.push(` ${b}`);
    } else {
      if (b !== undefined) diffLines.push(`-${b}`);
      if (a !== undefined) diffLines.push(`+${a}`);
    }
  }

  return {
    filePath,
    status:
      beforeContent === undefined ? 'added' : afterContent === undefined ? 'deleted' : 'modified',
    isBinary: false,
    beforeContent,
    afterContent,
    hunks: [
      {
        id: 'hunk_fixture',
        oldStart: beforeContent === undefined ? 0 : 1,
        oldLines: beforeLines.length,
        newStart: afterContent === undefined ? 0 : 1,
        newLines: afterLines.length,
        header: `@@ -1,${beforeLines.length} +1,${afterLines.length} @@`,
        lines: diffLines,
      },
    ],
  };
}

async function analyzeFixture(
  filePath: string,
  beforeContent: string | undefined,
  afterContent: string | undefined,
) {
  return analyzeRawDiffs({
    repoRoot: '/repo',
    target: { mode: 'working' },
    rawFiles: [buildFixtureDiff(filePath, beforeContent, afterContent)],
    registry,
    runtime,
  });
}

describe('Deterministic AI Risk Rules (Positive & Negative Fixtures)', () => {
  it('DS-TEST-001: catches deleted assertions in TS and Python, suppresses custom expect helpers', async () => {
    const tsBefore = [
      "it('validates user', () => {",
      '  expect(user.id).toBe("1");',
      '  expect(user.role).toBe("admin");',
      '});',
    ].join('\n');
    const tsAfter = ["it('validates user', () => {", '  expect(user.id).toBe("1");', '});'].join(
      '\n',
    );

    const posTs = await analyzeFixture('src/user.test.ts', tsBefore, tsAfter);
    expect(posTs.risks.some((r) => r.ruleId === 'DS-TEST-001' && r.severity === 'critical')).toBe(
      true,
    );

    // Negative: replaced with custom expect* helper (count stays 2)
    const tsSafeAfter = [
      "it('validates user', () => {",
      '  expect(user.id).toBe("1");',
      '  expectAdminRole(user);',
      '});',
    ].join('\n');
    const negTs = await analyzeFixture('src/user.test.ts', tsBefore, tsSafeAfter);
    expect(negTs.risks.some((r) => r.ruleId === 'DS-TEST-001')).toBe(false);

    // Python positive
    const pyBefore = ['def test_sum():', '    assert 1 + 1 == 2', '    assert 2 + 2 == 4'].join(
      '\n',
    );
    const pyAfter = ['def test_sum():', '    assert 1 + 1 == 2'].join('\n');
    const posPy = await analyzeFixture('tests/test_math.py', pyBefore, pyAfter);
    expect(posPy.risks.some((r) => r.ruleId === 'DS-TEST-001' && r.severity === 'critical')).toBe(
      true,
    );
  });

  it('DS-TEST-002: catches newly added .skip / @pytest.mark.skip, ignores untouched legacy skips', async () => {
    const tsPos = await analyzeFixture(
      'src/app.test.ts',
      "it('works', () => { expect(1).toBe(1); });",
      "it.skip('works', () => { expect(1).toBe(1); });",
    );
    expect(tsPos.risks.some((r) => r.ruleId === 'DS-TEST-002' && r.severity === 'critical')).toBe(
      true,
    );

    // Untouched legacy skip on line 1, unrelated change on line 2
    const tsNeg = await analyzeFixture(
      'src/app.test.ts',
      "it.skip('legacy', () => {});\nit('active', () => { expect(1).toBe(1); });",
      "it.skip('legacy', () => {});\nit('active', () => { expect(1 + 1).toBe(2); });",
    );
    expect(tsNeg.risks.some((r) => r.ruleId === 'DS-TEST-002')).toBe(false);

    const pyPos = await analyzeFixture(
      'tests/test_api.py',
      'def test_call():\n    assert True',
      '@pytest.mark.skip(reason="broken")\ndef test_call():\n    assert True',
    );
    expect(pyPos.risks.some((r) => r.ruleId === 'DS-TEST-002' && r.severity === 'critical')).toBe(
      true,
    );
  });

  it('DS-ERR-001: catches newly added empty/log-only catch & except: pass, allows structured error returns', async () => {
    const tsPos = await analyzeFixture(
      'src/fetch.ts',
      'export function run() { return doWork(); }',
      'export function run() { try { return doWork(); } catch (err) { console.log(err); } }',
    );
    expect(tsPos.risks.some((r) => r.ruleId === 'DS-ERR-001' && r.severity === 'high')).toBe(true);

    const tsSafe = await analyzeFixture(
      'src/fetch.ts',
      'export function run() { return doWork(); }',
      'export function run() { try { return doWork(); } catch (err) { return { ok: false, error: err }; } }',
    );
    expect(tsSafe.risks.some((r) => r.ruleId === 'DS-ERR-001')).toBe(false);

    const pyPos = await analyzeFixture(
      'app/worker.py',
      'def run():\n    return do_work()',
      'def run():\n    try:\n        return do_work()\n    except Exception:\n        pass',
    );
    expect(pyPos.risks.some((r) => r.ruleId === 'DS-ERR-001' && r.severity === 'high')).toBe(true);
  });

  it('DS-ERR-002: catches removed throw/raise guard clauses inside modified functions', async () => {
    const before = [
      'export function parseUser(raw: string | null) {',
      '  if (!raw) throw new Error("missing");',
      '  return JSON.parse(raw);',
      '}',
    ].join('\n');
    const after = [
      'export function parseUser(raw: string | null) {',
      '  return JSON.parse(raw ?? "{}");',
      '}',
    ].join('\n');

    const report = await analyzeFixture('src/parser.ts', before, after);
    expect(report.risks.some((r) => r.ruleId === 'DS-ERR-002' && r.severity === 'high')).toBe(true);
  });

  it('DS-TYPE-001 & DS-TYPE-002: catches @ts-ignore and explicit any in prod code, ignores any in tests', async () => {
    const prod = await analyzeFixture(
      'src/model.ts',
      'export function load(input: string) { return input; }',
      '// @ts-ignore\nexport function load(input: any) { return input; }',
    );
    expect(prod.risks.some((r) => r.ruleId === 'DS-TYPE-001' && r.severity === 'high')).toBe(true);
    expect(prod.risks.some((r) => r.ruleId === 'DS-TYPE-002' && r.severity === 'medium')).toBe(
      true,
    );

    // Negative: `as any` in a test file should be ignored by DS-TYPE-002
    const testFile = await analyzeFixture(
      'src/model.test.ts',
      'const mock = {};',
      'const mock = {} as any;',
    );
    expect(testFile.risks.some((r) => r.ruleId === 'DS-TYPE-002')).toBe(false);

    // Negative: string literal containing "// @ts-ignore" should NOT trigger DS-TYPE-001
    const stringLiteral = await analyzeFixture(
      'src/example.ts',
      undefined,
      "export const sample = '// @ts-ignore\\nconst x = 1;';\n",
    );
    expect(stringLiteral.risks.some((r) => r.ruleId === 'DS-TYPE-001')).toBe(false);
  });

  it('DS-API-002: catches removed or renamed public exports', async () => {
    const report = await analyzeFixture(
      'src/api.ts',
      'export function createClient() { return 1; }',
      'export function buildClient() { return 1; }',
    );
    expect(
      report.risks.some(
        (r) =>
          r.ruleId === 'DS-API-002' && r.severity === 'high' && r.symbolName === 'createClient',
      ),
    ).toBe(true);
  });

  it('DS-SEC-001 & DS-SEC-002: catches hardcoded secrets & eval, suppresses placeholders and .env.example', async () => {
    const secretReport = await analyzeFixture(
      'src/auth/token.ts',
      'export const key = process.env.KEY;',
      'export const key = "sk-proj-1234567890abcdefghijklmnop";\neval("1+1");',
    );
    expect(
      secretReport.risks.some((r) => r.ruleId === 'DS-SEC-001' && r.severity === 'critical'),
    ).toBe(true);
    expect(
      secretReport.risks.some((r) => r.ruleId === 'DS-SEC-002' && r.severity === 'medium'),
    ).toBe(true);

    // Negative: .env.example, placeholder keys, and regex literals mentioning eval()
    const envExample = await analyzeFixture(
      '.env.example',
      undefined,
      'OPENAI_API_KEY=sk-test-placeholder-1234567890abcdef',
    );
    expect(envExample.risks.some((r) => r.ruleId === 'DS-SEC-001')).toBe(false);
    expect(envExample.risks.some((r) => r.ruleId === 'DS-SEC-002')).toBe(false);

    const regexLiteral = await analyzeFixture(
      'src/scanner.ts',
      undefined,
      'export const pattern = /\\beval\\s*\\(/;\n',
    );
    expect(regexLiteral.risks.some((r) => r.ruleId === 'DS-SEC-001')).toBe(false);
  });

  it('DS-DEP-001: catches newly added dependencies and ignores harmless description edits', async () => {
    const pkgBefore = JSON.stringify(
      { name: 'demo', description: 'old', dependencies: { zod: '^3.0.0' } },
      null,
      2,
    );
    const pkgAfterDep = JSON.stringify(
      { name: 'demo', description: 'old', dependencies: { zod: '^3.0.0', 'evil-pkg': '^1.0.0' } },
      null,
      2,
    );
    const pos = await analyzeFixture('package.json', pkgBefore, pkgAfterDep);
    expect(pos.risks.some((r) => r.ruleId === 'DS-DEP-001' && r.severity === 'high')).toBe(true);

    const pkgAfterDesc = JSON.stringify(
      { name: 'demo', description: 'updated readme text', dependencies: { zod: '^3.0.0' } },
      null,
      2,
    );
    const neg = await analyzeFixture('package.json', pkgBefore, pkgAfterDesc);
    expect(neg.risks.some((r) => r.ruleId === 'DS-DEP-001')).toBe(false);
  });
});
