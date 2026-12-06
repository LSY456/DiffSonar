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

  it('DS-STUB-001: catches TS/Python stub implementations, allows real logic, @abstractmethod, and test stubs', async () => {
    // TS positive: throw new Error("Not implemented")
    const tsThrowStub = await analyzeFixture(
      'src/payment.ts',
      undefined,
      [
        'export function chargeCard(amount: number) {',
        '  throw new Error("Not implemented");',
        '}',
      ].join('\n'),
    );
    expect(tsThrowStub.risks.some((r) => r.ruleId === 'DS-STUB-001' && r.severity === 'high')).toBe(
      true,
    );

    // TS positive: TODO + degenerate return
    const tsTodoStub = await analyzeFixture(
      'src/discount.ts',
      undefined,
      [
        'export function computeDiscount(price: number) {',
        '  // TODO: implement tier discount rules',
        '  return null;',
        '}',
      ].join('\n'),
    );
    expect(tsTodoStub.risks.some((r) => r.ruleId === 'DS-STUB-001' && r.severity === 'high')).toBe(
      true,
    );

    // Python positive: raise NotImplementedError
    const pyRaiseStub = await analyzeFixture(
      'app/billing.py',
      undefined,
      ['def charge_card(amount: int):', '    raise NotImplementedError("pending")'].join('\n'),
    );
    expect(pyRaiseStub.risks.some((r) => r.ruleId === 'DS-STUB-001' && r.severity === 'high')).toBe(
      true,
    );

    // Python positive: # TODO + pass
    const pyTodoPass = await analyzeFixture(
      'app/sync.py',
      undefined,
      ['def sync_inventory():', '    # TODO: sync with warehouse', '    pass'].join('\n'),
    );
    expect(pyTodoPass.risks.some((r) => r.ruleId === 'DS-STUB-001' && r.severity === 'high')).toBe(
      true,
    );

    // Negative: real business logic with a TODO comment
    const tsRealWithTodo = await analyzeFixture(
      'src/tax.ts',
      undefined,
      [
        'export function calcTax(subtotal: number, rate: number) {',
        '  // TODO: support regional exemptions later',
        '  const tax = Math.round(subtotal * rate * 100) / 100;',
        '  return subtotal + tax;',
        '}',
      ].join('\n'),
    );
    expect(tsRealWithTodo.risks.some((r) => r.ruleId === 'DS-STUB-001')).toBe(false);

    // Negative: Python @abstractmethod
    const pyAbstract = await analyzeFixture(
      'app/base_adapter.py',
      undefined,
      [
        'from abc import ABC, abstractmethod',
        '',
        'class BaseAdapter(ABC):',
        '    @abstractmethod',
        '    def connect(self):',
        '        raise NotImplementedError',
      ].join('\n'),
    );
    expect(pyAbstract.risks.some((r) => r.ruleId === 'DS-STUB-001')).toBe(false);

    // Negative: stub inside test file should be ignored
    const tsTestStub = await analyzeFixture(
      'src/payment.test.ts',
      undefined,
      [
        'function fakeCharge() {',
        '  throw new Error("Not implemented");',
        '}',
        'export { fakeCharge };',
      ].join('\n'),
    );
    expect(tsTestStub.risks.some((r) => r.ruleId === 'DS-STUB-001')).toBe(false);
  });

  it('DS-LOGIC-001: catches constant conditions, self-comparisons, and dead code in TS/Python, ignores safe patterns', async () => {
    // TS positive: if (true)
    const tsConstCond = await analyzeFixture(
      'src/feature.ts',
      undefined,
      [
        'export function isEnabled() {',
        '  if (true) {',
        '    return 1;',
        '  }',
        '  return 0;',
        '}',
      ].join('\n'),
    );
    expect(
      tsConstCond.risks.some((r) => r.ruleId === 'DS-LOGIC-001' && r.severity === 'high'),
    ).toBe(true);

    // TS positive: self-comparison user.id === user.id
    const tsSelfCompare = await analyzeFixture(
      'src/auth.ts',
      undefined,
      [
        'export function isSameUser(user: { id: string }) {',
        '  return user.id === user.id;',
        '}',
      ].join('\n'),
    );
    expect(
      tsSelfCompare.risks.some((r) => r.ruleId === 'DS-LOGIC-001' && r.severity === 'high'),
    ).toBe(true);

    // TS positive: unreachable statement after return
    const tsDeadCode = await analyzeFixture(
      'src/calc.ts',
      undefined,
      [
        'export function doubleValue(n: number) {',
        '  return n * 2;',
        '  const unreachable = n + 1;',
        '  return unreachable;',
        '}',
      ].join('\n'),
    );
    expect(tsDeadCode.risks.some((r) => r.ruleId === 'DS-LOGIC-001' && r.severity === 'high')).toBe(
      true,
    );

    // Python positive: if False:
    const pyConstCond = await analyzeFixture(
      'app/flags.py',
      undefined,
      ['def check_flag():', '    if False:', '        return 1', '    return 0'].join('\n'),
    );
    expect(
      pyConstCond.risks.some((r) => r.ruleId === 'DS-LOGIC-001' && r.severity === 'high'),
    ).toBe(true);

    // Python positive: x == x
    const pySelfCompare = await analyzeFixture(
      'app/compare.py',
      undefined,
      ['def same(x):', '    return x == x'].join('\n'),
    );
    expect(
      pySelfCompare.risks.some((r) => r.ruleId === 'DS-LOGIC-001' && r.severity === 'high'),
    ).toBe(true);

    // Python positive: dead code after return
    const pyDeadCode = await analyzeFixture(
      'app/math_util.py',
      undefined,
      ['def compute(n):', '    return n + 1', '    extra = n * 2', '    return extra'].join('\n'),
    );
    expect(pyDeadCode.risks.some((r) => r.ruleId === 'DS-LOGIC-001' && r.severity === 'high')).toBe(
      true,
    );

    // Negative: while (true) and while True: allowed
    const tsWhileTrue = await analyzeFixture(
      'src/loop.ts',
      undefined,
      [
        'export function poll(next: () => boolean) {',
        '  while (true) {',
        '    if (!next()) break;',
        '  }',
        '}',
      ].join('\n'),
    );
    expect(tsWhileTrue.risks.some((r) => r.ruleId === 'DS-LOGIC-001')).toBe(false);

    const pyWhileTrue = await analyzeFixture(
      'app/loop.py',
      undefined,
      ['def poll(step):', '    while True:', '        if not step():', '            break'].join(
        '\n',
      ),
    );
    expect(pyWhileTrue.risks.some((r) => r.ruleId === 'DS-LOGIC-001')).toBe(false);

    // Negative: NaN check x !== x allowed
    const tsNanCheck = await analyzeFixture(
      'src/number.ts',
      undefined,
      ['export function isNanValue(x: number) {', '  return x !== x;', '}'].join('\n'),
    );
    expect(tsNanCheck.risks.some((r) => r.ruleId === 'DS-LOGIC-001')).toBe(false);

    // Negative: hoisted function declaration after return allowed in TS
    const tsHoisted = await analyzeFixture(
      'src/hoist.ts',
      undefined,
      [
        'export function run(n: number) {',
        '  return hoisted(n);',
        '  function hoisted(v: number) {',
        '    return v + 1;',
        '  }',
        '}',
      ].join('\n'),
    );
    expect(tsHoisted.risks.some((r) => r.ruleId === 'DS-LOGIC-001')).toBe(false);
  });

  it('DS-SEC-003: catches SQL injection, XSS sinks, and unsafe deserialization in TS/TSX/Python, allows safe forms', async () => {
    // TS positive: SQL template interpolation
    const tsSqlTemplate = await analyzeFixture(
      'src/repo.ts',
      undefined,
      [
        'export async function findUser(db: { query: (sql: string) => Promise<unknown> }, userId: string) {',
        `  return db.query(\`SELECT * FROM users WHERE id = \${userId}\`);`,
        '}',
      ].join('\n'),
    );
    expect(
      tsSqlTemplate.risks.some((r) => r.ruleId === 'DS-SEC-003' && r.severity === 'critical'),
    ).toBe(true);

    // TS positive: SQL string concatenation with +
    const tsSqlConcat = await analyzeFixture(
      'src/repo-concat.ts',
      undefined,
      [
        'export async function findByName(db: { query: (sql: string) => Promise<unknown> }, name: string) {',
        '  return db.query("SELECT * FROM users WHERE name = \'" + name + "\'");',
        '}',
      ].join('\n'),
    );
    expect(
      tsSqlConcat.risks.some((r) => r.ruleId === 'DS-SEC-003' && r.severity === 'critical'),
    ).toBe(true);

    // TSX positive: dangerouslySetInnerHTML
    const tsxXss = await analyzeFixture(
      'src/RichText.tsx',
      undefined,
      [
        'export function RichText({ html }: { html: string }) {',
        '  return <div dangerouslySetInnerHTML={{ __html: html }} />;',
        '}',
      ].join('\n'),
    );
    expect(tsxXss.risks.some((r) => r.ruleId === 'DS-SEC-003' && r.severity === 'critical')).toBe(
      true,
    );

    // TS positive: el.innerHTML = userInput
    const tsInnerHtml = await analyzeFixture(
      'src/dom.ts',
      undefined,
      [
        'export function renderHtml(el: HTMLElement, userInput: string) {',
        '  el.innerHTML = userInput;',
        '}',
      ].join('\n'),
    );
    expect(
      tsInnerHtml.risks.some((r) => r.ruleId === 'DS-SEC-003' && r.severity === 'critical'),
    ).toBe(true);

    // TS positive: document.write
    const tsDocWrite = await analyzeFixture(
      'src/legacy-dom.ts',
      undefined,
      [
        'export function writeBanner(userInput: string) {',
        '  document.write(userInput);',
        '}',
      ].join('\n'),
    );
    expect(
      tsDocWrite.risks.some((r) => r.ruleId === 'DS-SEC-003' && r.severity === 'critical'),
    ).toBe(true);

    // Python positive: SQL f-string
    const pySqlFString = await analyzeFixture(
      'app/db.py',
      undefined,
      [
        'def find_user(cursor, user_id):',
        '    cursor.execute(f"SELECT * FROM users WHERE id = {user_id}")',
      ].join('\n'),
    );
    expect(
      pySqlFString.risks.some((r) => r.ruleId === 'DS-SEC-003' && r.severity === 'critical'),
    ).toBe(true);

    // Python positive: pickle.loads
    const pyPickle = await analyzeFixture(
      'app/cache.py',
      undefined,
      [
        'import pickle',
        'def decode_cache(payload: bytes):',
        '    return pickle.loads(payload)',
      ].join('\n'),
    );
    expect(pyPickle.risks.some((r) => r.ruleId === 'DS-SEC-003' && r.severity === 'critical')).toBe(
      true,
    );

    // Python positive: yaml.load without safe Loader
    const pyUnsafeYaml = await analyzeFixture(
      'app/config.py',
      undefined,
      ['import yaml', 'def load_cfg(raw: str):', '    return yaml.load(raw)'].join('\n'),
    );
    expect(
      pyUnsafeYaml.risks.some((r) => r.ruleId === 'DS-SEC-003' && r.severity === 'critical'),
    ).toBe(true);

    // Negative: parameterized SQL ($1 in TS, %s in Python)
    const tsParamSql = await analyzeFixture(
      'src/safe-repo.ts',
      undefined,
      [
        'export async function findUser(db: { query: (sql: string, params: unknown[]) => Promise<unknown> }, userId: string) {',
        '  return db.query("SELECT * FROM users WHERE id = $1", [userId]);',
        '}',
      ].join('\n'),
    );
    expect(tsParamSql.risks.some((r) => r.ruleId === 'DS-SEC-003')).toBe(false);

    const pyParamSql = await analyzeFixture(
      'app/safe_db.py',
      undefined,
      [
        'def find_user(cursor, user_id):',
        '    cursor.execute("SELECT * FROM users WHERE id = %s", (user_id,))',
      ].join('\n'),
    );
    expect(pyParamSql.risks.some((r) => r.ruleId === 'DS-SEC-003')).toBe(false);

    // Negative: clearing innerHTML with empty string
    const tsClearHtml = await analyzeFixture(
      'src/clear.ts',
      undefined,
      ['export function clearEl(el: HTMLElement) {', "  el.innerHTML = '';", '}'].join('\n'),
    );
    expect(tsClearHtml.risks.some((r) => r.ruleId === 'DS-SEC-003')).toBe(false);

    // Negative: yaml.load(..., Loader=yaml.SafeLoader) and yaml.safe_load
    const pySafeYaml = await analyzeFixture(
      'app/safe_config.py',
      undefined,
      [
        'import yaml',
        'def load_cfg_a(raw: str):',
        '    return yaml.load(raw, Loader=yaml.SafeLoader)',
        'def load_cfg_b(raw: str):',
        '    return yaml.safe_load(raw)',
      ].join('\n'),
    );
    expect(pySafeYaml.risks.some((r) => r.ruleId === 'DS-SEC-003')).toBe(false);
  });

  it('DS-ASYNC-001: catches async forEach, async Promise executor, and unawaited calls, allows safe patterns and inline ignore', async () => {
    // TS positive: items.forEach(async ...)
    const tsForEachAsync = await analyzeFixture(
      'src/batch.ts',
      undefined,
      [
        'export function processAll(items: string[], work: (item: string) => Promise<void>) {',
        '  items.forEach(async (item) => {',
        '    await work(item);',
        '  });',
        '}',
      ].join('\n'),
    );
    expect(
      tsForEachAsync.risks.some((r) => r.ruleId === 'DS-ASYNC-001' && r.severity === 'high'),
    ).toBe(true);

    // TS positive: new Promise(async ...)
    const tsPromiseAsync = await analyzeFixture(
      'src/promise.ts',
      undefined,
      [
        'export function wrapAsync(load: () => Promise<string>) {',
        '  return new Promise(async (resolve) => {',
        '    resolve(await load());',
        '  });',
        '}',
      ].join('\n'),
    );
    expect(
      tsPromiseAsync.risks.some((r) => r.ruleId === 'DS-ASYNC-001' && r.severity === 'high'),
    ).toBe(true);

    // TS positive: unawaited standalone call to same-file async function
    const tsUnawaited = await analyzeFixture(
      'src/cache.ts',
      undefined,
      [
        'async function refreshCache() {',
        '  return 42;',
        '}',
        'export async function handleRequest() {',
        '  refreshCache();',
        '  return true;',
        '}',
      ].join('\n'),
    );
    expect(
      tsUnawaited.risks.some((r) => r.ruleId === 'DS-ASYNC-001' && r.severity === 'high'),
    ).toBe(true);

    // Python positive: unawaited call to same-file async def coroutine
    const pyUnawaited = await analyzeFixture(
      'app/jobs.py',
      undefined,
      [
        'async def refresh_cache():',
        '    return 42',
        '',
        'async def handle_request():',
        '    refresh_cache()',
        '    return True',
      ].join('\n'),
    );
    expect(
      pyUnawaited.risks.some((r) => r.ruleId === 'DS-ASYNC-001' && r.severity === 'high'),
    ).toBe(true);

    // Negative: void fn(), fn().catch(...), const p = fn() in TS
    const tsSafeAsync = await analyzeFixture(
      'src/safe-async.ts',
      undefined,
      [
        'async function notify() {',
        '  return 1;',
        '}',
        'export async function runAll(onErr: (err: unknown) => void) {',
        '  void notify();',
        '  notify().catch(onErr);',
        '  const p = notify();',
        '  return p;',
        '}',
      ].join('\n'),
    );
    expect(tsSafeAsync.risks.some((r) => r.ruleId === 'DS-ASYNC-001')).toBe(false);

    // Negative: asyncio.create_task(fn()) in Python
    const pySafeTask = await analyzeFixture(
      'app/safe_jobs.py',
      undefined,
      [
        'import asyncio',
        '',
        'async def refresh_cache():',
        '    return 42',
        '',
        'async def handle_request():',
        '    asyncio.create_task(refresh_cache())',
        '    return True',
      ].join('\n'),
    );
    expect(pySafeTask.risks.some((r) => r.ruleId === 'DS-ASYNC-001')).toBe(false);

    // Inline suppression: diffsonar-ignore-next-line DS-ASYNC-001
    const tsSuppressed = await analyzeFixture(
      'src/suppressed-async.ts',
      undefined,
      [
        'async function refreshCache() {',
        '  return 42;',
        '}',
        'export async function handleRequest() {',
        '  // diffsonar-ignore-next-line DS-ASYNC-001',
        '  refreshCache();',
        '  return true;',
        '}',
      ].join('\n'),
    );
    expect(tsSuppressed.risks.some((r) => r.ruleId === 'DS-ASYNC-001')).toBe(false);
  });
});
