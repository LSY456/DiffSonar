import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REVIEW_REPORT_SCHEMA_VERSION, type ReviewReport, runGit } from '@diffsonar/core';
import { describe, expect, it } from 'vitest';
import { runCli } from '../src/index.js';

async function initTempRepo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'diffsonar-e2e-'));
  await runGit(dir, ['init', '-b', 'main']);
  await runGit(dir, ['config', 'user.name', 'DiffSonar Test']);
  await runGit(dir, ['config', 'user.email', 'test@diffsonar.local']);
  return dir;
}

describe('diffsonar check end-to-end (real Git repo)', () => {
  it('analyzes working tree changes, detects AI risks, folds formatting noise, and enforces --fail-on', async () => {
    const repoDir = await initTempRepo();
    try {
      await mkdir(join(repoDir, 'src'), { recursive: true });
      await writeFile(
        join(repoDir, 'package.json'),
        JSON.stringify({ name: 'demo', dependencies: { lodash: '^4.17.21' } }, null, 2),
      );
      await writeFile(
        join(repoDir, 'src', 'billing.ts'),
        [
          'export function formatPrice(amount: number): string {',
          '  return "$" + amount.toFixed(2);',
          '}',
          '',
          'export function charge(amount: number): number {',
          '  if (amount <= 0) throw new Error("invalid amount");',
          '  return amount;',
          '}',
        ].join('\n'),
      );
      await writeFile(
        join(repoDir, 'src', 'billing.test.ts'),
        [
          "it('charges valid amount', () => {",
          '  expect(charge(10)).toBe(10);',
          '  expect(formatPrice(10)).toBe("$10.00");',
          '});',
        ].join('\n'),
      );

      await runGit(repoDir, ['add', '-A']);
      await runGit(repoDir, ['commit', '-m', 'chore: initial baseline']);

      // Simulate an AI agent session with: formatting noise + removed guard + empty catch + deleted assertion + silent dep
      await writeFile(
        join(repoDir, 'package.json'),
        JSON.stringify(
          { name: 'demo', dependencies: { lodash: '^4.17.21', 'mystery-helper': '^0.1.0' } },
          null,
          2,
        ),
      );
      await writeFile(
        join(repoDir, 'src', 'billing.ts'),
        [
          'export function formatPrice(',
          '  amount: number,',
          '): string {',
          '  // pure formatting noise',
          '  return "$" + amount.toFixed(2);',
          '}',
          '',
          'export function charge(amount: any): number {',
          '  try {',
          '    return amount;',
          '  } catch (e) {}',
          '}',
        ].join('\n'),
      );
      await writeFile(
        join(repoDir, 'src', 'billing.test.ts'),
        ["it('charges valid amount', () => {", '  expect(charge(10)).toBe(10);', '});'].join('\n'),
      );
      // Brand new untracked file with a dangerous eval
      await writeFile(
        join(repoDir, 'src', 'dynamic.ts'),
        'export const run = (s: string) => eval(s);\n',
      );

      // 1. JSON mode
      let jsonOut = '';
      let errOut = '';
      const jsonExit = await runCli(
        ['check', '--json', '--cwd', repoDir],
        {
          stdout: (t) => {
            jsonOut += t;
          },
          stderr: (t) => {
            errOut += t;
          },
        },
        repoDir,
      );

      expect(errOut).toBe('');
      expect(jsonExit).toBe(0);

      const report = JSON.parse(jsonOut) as ReviewReport;
      expect(report.schemaVersion).toBe(REVIEW_REPORT_SCHEMA_VERSION);
      expect(report.metrics.filesChanged).toBe(4);
      // 并发跑多个真实 Git 测试套件时允许冷启动 + git 子进程波动
      expect(report.metrics.durationMs).toBeLessThan(5000);

      const ruleIds = new Set(report.risks.map((r) => r.ruleId));
      expect(ruleIds.has('DS-TEST-001')).toBe(true);
      expect(ruleIds.has('DS-ERR-001')).toBe(true);
      expect(ruleIds.has('DS-ERR-002')).toBe(true);
      expect(ruleIds.has('DS-TYPE-002')).toBe(true);
      expect(ruleIds.has('DS-DEP-001')).toBe(true);
      expect(ruleIds.has('DS-SEC-001')).toBe(true);

      // 2. Terminal mode with CI fail-on gate
      let termOut = '';
      const gateExit = await runCli(
        ['check', '--no-color', '--fail-on', 'critical', '--cwd', repoDir],
        {
          stdout: (t) => {
            termOut += t;
          },
          stderr: (t) => {
            errOut += t;
          },
        },
        repoDir,
      );

      expect(gateExit).toBe(2);
      expect(termOut).toContain('AI Risk Radar');
      expect(termOut).toContain('DS-TEST-001');
      expect(termOut).toContain('Recommended Reading Order');

      // 3. Staged mode should report 0 changes
      let stagedOut = '';
      const stagedExit = await runCli(
        ['check', '--staged', '--no-color', '--cwd', repoDir],
        {
          stdout: (t) => {
            stagedOut += t;
          },
          stderr: (t) => {
            errOut += t;
          },
        },
        repoDir,
      );
      expect(stagedExit).toBe(0);
      expect(stagedOut).toContain('No changes detected');
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });
});
