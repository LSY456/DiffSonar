import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  analyzeRepository,
  extractFileSymbols,
  LanguageRegistry,
  TreeSitterRuntime,
} from '@diffsonar/core';
import { afterEach, describe, expect, it } from 'vitest';
import { goLanguagePlugin } from '../src/index.js';

const tempDirs: string[] = [];

function createTempGoRepo(initialFiles: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'diffsonar-go-test-'));
  tempDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.email', 'test@diffsonar.local'], {
    cwd: dir,
    stdio: 'pipe',
  });
  execFileSync('git', ['config', 'user.name', 'DiffSonar Test'], { cwd: dir, stdio: 'pipe' });
  for (const [relPath, content] of Object.entries(initialFiles)) {
    writeFileSync(join(dir, relPath), content, 'utf8');
  }
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'pipe' });
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('@diffsonar/plugin-go', () => {
  it('parses Go WASM grammar, extracts symbols, and respects Go capitalized export visibility', async () => {
    const runtime = new TreeSitterRuntime();
    const source = [
      'package billing',
      '',
      'type Invoice struct {',
      '\tAmount int',
      '}',
      '',
      'type calculator interface {',
      '\tCalc(x int) int',
      '}',
      '',
      'func ExportedCalc(a int) int {',
      '\treturn a * 2',
      '}',
      '',
      'func internalHelper(a int) int {',
      '\treturn a + 1',
      '}',
      '',
      'func (i *Invoice) Total() int {',
      '\treturn i.Amount',
      '}',
      '',
    ].join('\n');

    const doc = await runtime.parse(goLanguagePlugin, source);
    try {
      const extracted = extractFileSymbols(doc, goLanguagePlugin);
      const names = extracted.symbols.map((s) => `${s.kind}:${s.name}`);

      expect(names).toContain('class:Invoice');
      expect(names).toContain('interface:calculator');
      expect(names).toContain('function:ExportedCalc');
      expect(names).toContain('function:internalHelper');
      expect(names).toContain('method:Total');

      // Go 首字母大写为公开导出，小写为包内私有
      expect(extracted.exportedNames.has('Invoice')).toBe(true);
      expect(extracted.exportedNames.has('ExportedCalc')).toBe(true);
      expect(extracted.exportedNames.has('calculator')).toBe(false);
      expect(extracted.exportedNames.has('internalHelper')).toBe(false);
      expect(goLanguagePlugin.isTestFile('billing_test.go')).toBe(true);
      expect(goLanguagePlugin.isTestFile('billing.go')).toBe(false);
    } finally {
      doc.dispose();
    }
  });

  it('detects DS-TEST-001, DS-TEST-002, DS-API-002, DS-ERR-001/002, DS-STUB-001, DS-LOGIC-001, DS-SEC-003 and DS-TYPE-001 in Go repos', async () => {
    const repo = createTempGoRepo({
      'billing.go': [
        'package billing',
        '',
        'import (',
        '\t"database/sql"',
        '\t"fmt"',
        '\t"log"',
        ')',
        '',
        'func RemovedExport() int {',
        '\treturn 1',
        '}',
        '',
        'func removedInternal() int {',
        '\treturn 2',
        '}',
        '',
        'func ValidateOrder(id string) {',
        '\tif id == "" {',
        '\t\tpanic("empty id")',
        '\t}',
        '}',
        '',
        'func RunQuery(db *sql.DB, id string) error {',
        '\t_, err := db.Query("SELECT * FROM orders WHERE id = $1", id)',
        '\tif err != nil {',
        '\t\treturn err',
        '\t}',
        '\treturn nil',
        '}',
        '',
        'func SafeLog(err error) error {',
        '\tlog.Println(err)',
        '\treturn fmt.Errorf("wrapped: %w", err)',
        '}',
        '',
      ].join('\n'),
      'billing_test.go': [
        'package billing',
        '',
        'import "testing"',
        '',
        'func TestBillingTotal(t *testing.T) {',
        '\tif RemovedExport() != 1 {',
        '\t\tt.Errorf("expected 1")',
        '\t}',
        '\tif removedInternal() != 2 {',
        '\t\tt.Fatalf("expected 2")',
        '\t}',
        '}',
        '',
      ].join('\n'),
    });

    writeFileSync(
      join(repo, 'billing.go'),
      [
        'package billing',
        '',
        'import (',
        '\t"database/sql"',
        '\t"fmt"',
        '\t"log"',
        ')',
        '',
        'func ValidateOrder(id string) {',
        '\t_ = id',
        '}',
        '',
        'func RunQuery(db *sql.DB, id string) error {',
        '\t//nolint',
        '\t_, err := db.Query(fmt.Sprintf("SELECT * FROM orders WHERE id = %s", id))',
        '\tif err != nil {}',
        '\t_, safeErr := db.Query("SELECT * FROM orders WHERE id = $1", id)',
        '\tif safeErr != nil {',
        '\t\treturn safeErr',
        '\t}',
        '\tif true {',
        '\t\treturn nil',
        '\t\tlog.Println("unreachable")',
        '\t}',
        '\treturn nil',
        '}',
        '',
        'func PendingWork() {',
        '\tpanic("not implemented")',
        '}',
        '',
        'func NormalWithTodo(x int) int {',
        '\t// TODO: optimize cache later',
        '\treturn x + 1',
        '}',
        '',
        'func SafeLog(err error) error {',
        '\tlog.Println(err)',
        '\treturn fmt.Errorf("wrapped: %w", err)',
        '}',
        '',
      ].join('\n'),
      'utf8',
    );

    writeFileSync(
      join(repo, 'billing_test.go'),
      [
        'package billing',
        '',
        'import "testing"',
        '',
        'func TestBillingTotal(t *testing.T) {',
        '\tt.Skip("flaky")',
        '\tif 1 != 1 {',
        '\t\tt.Errorf("expected 1")',
        '\t}',
        '}',
        '',
      ].join('\n'),
      'utf8',
    );

    const registry = new LanguageRegistry();
    registry.register(goLanguagePlugin);

    const report = await analyzeRepository({
      cwd: repo,
      target: { mode: 'working' },
      registry,
    });

    const ruleIds = new Set(report.risks.map((r) => r.ruleId));

    expect(ruleIds.has('DS-API-002')).toBe(true);
    // 只有大写的 RemovedExport 触发 DS-API-002，小写的 removedInternal 不应触发
    const api002 = report.risks.filter((r) => r.ruleId === 'DS-API-002');
    expect(api002.map((r) => r.symbolName)).toEqual(['RemovedExport']);

    expect(ruleIds.has('DS-ERR-001')).toBe(true);
    expect(ruleIds.has('DS-ERR-002')).toBe(true);
    expect(ruleIds.has('DS-STUB-001')).toBe(true);
    expect(
      report.risks.some((r) => r.ruleId === 'DS-STUB-001' && r.symbolName === 'NormalWithTodo'),
    ).toBe(false);
    expect(ruleIds.has('DS-LOGIC-001')).toBe(true);
    expect(ruleIds.has('DS-SEC-003')).toBe(true);
    // 只有 fmt.Sprintf 动态 SQL 触发 DS-SEC-003，参数化 $1 不触发
    expect(report.risks.filter((r) => r.ruleId === 'DS-SEC-003')).toHaveLength(1);
    expect(ruleIds.has('DS-TYPE-001')).toBe(true);
    expect(ruleIds.has('DS-TEST-001')).toBe(true);
    expect(ruleIds.has('DS-TEST-002')).toBe(true);
  });

  it('tracks Go cross-file call sites in Blast Radius', async () => {
    const repo = createTempGoRepo({
      'calc.go': [
        'package billing',
        '',
        'func ComputeTax(amount int) int {',
        '\treturn amount / 10',
        '}',
        '',
      ].join('\n'),
      'checkout.go': [
        'package billing',
        '',
        'func Checkout(total int) int {',
        '\treturn total + ComputeTax(total)',
        '}',
        '',
      ].join('\n'),
    });

    writeFileSync(
      join(repo, 'calc.go'),
      [
        'package billing',
        '',
        'func ComputeTax(amount int, rate int) int {',
        '\treturn amount * rate / 100',
        '}',
        '',
      ].join('\n'),
      'utf8',
    );

    const registry = new LanguageRegistry();
    registry.register(goLanguagePlugin);

    const report = await analyzeRepository({
      cwd: repo,
      target: { mode: 'working' },
      registry,
    });

    const callerNode = report.blastRadius.nodes.find((n) => n.filePath === 'checkout.go');
    expect(callerNode).toBeDefined();
    expect(callerNode?.line).toBe(4);
  });
});
