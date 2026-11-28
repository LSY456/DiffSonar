import { analyzeRawDiffs, type RawFileDiff, TreeSitterRuntime } from '@diffsonar/core';
import { afterAll, describe, expect, it } from 'vitest';
import { createDefaultRegistry } from '../src/index.js';

const registry = createDefaultRegistry();
const runtime = new TreeSitterRuntime();

afterAll(() => {
  runtime.dispose();
});

function makeModifiedRawFile(
  filePath: string,
  beforeContent: string,
  afterContent: string,
  hunkLines: string[],
  oldStart = 1,
  newStart = 1,
): RawFileDiff {
  return {
    filePath,
    status: 'modified',
    isBinary: false,
    beforeContent,
    afterContent,
    hunks: [
      {
        id: 'hunk_test_1',
        oldStart,
        oldLines: beforeContent.split('\n').length,
        newStart,
        newLines: afterContent.split('\n').length,
        header: `@@ -${oldStart},${beforeContent.split('\n').length} +${newStart},${afterContent.split('\n').length} @@`,
        lines: hunkLines,
      },
    ],
  };
}

describe('Semantic Differ, Noise Folding & Reading Order', () => {
  it('classifies formatting-only edits as noise_format and folds them by default', async () => {
    const before = 'export function calc(a: number, b: number): number {\n  return a + b;\n}\n';
    const after =
      'export function calc(\n  a: number,\n  b: number,\n): number {\n  // reformatted comment\n  return a + b;\n}\n';

    const rawFile = makeModifiedRawFile('src/calc.ts', before, after, [
      '-export function calc(a: number, b: number): number {',
      '+export function calc(',
      '+  a: number,',
      '+  b: number,',
      '+): number {',
      '+  // reformatted comment',
      '   return a + b;',
      ' }',
    ]);

    const report = await analyzeRawDiffs({
      repoRoot: '/repo',
      target: { mode: 'working' },
      rawFiles: [rawFile],
      registry,
      runtime,
    });

    const unit = report.files[0]?.units.find((u) => u.name === 'calc');
    expect(unit?.changeKind).toBe('noise_format');
    expect(unit?.isNoise).toBe(true);
    expect(report.metrics.noiseLinesFolded).toBeGreaterThan(0);
    expect(report.metrics.noiseReductionRatio).toBe(1);

    const noiseGroup = report.readingGroups.find((g) => g.kind === 'collapsed_noise');
    expect(noiseGroup?.defaultCollapsed).toBe(true);
    expect(noiseGroup?.unitIds).toContain(unit?.id);
  });

  it('detects signature_changed vs logic_modified and orders contracts before core logic', async () => {
    const before = [
      'export function greet(name: string): string {',
      '  return "Hello " + name;',
      '}',
      'function internalHelper(x: number): number {',
      '  return x * 2;',
      '}',
    ].join('\n');

    const after = [
      'export function greet(name: string, polite: boolean): string {',
      '  return polite ? "Hello, " + name : "Hi " + name;',
      '}',
      'function internalHelper(x: number): number {',
      '  return x * 3;',
      '}',
    ].join('\n');

    const rawFile = makeModifiedRawFile('src/service.ts', before, after, [
      '-export function greet(name: string): string {',
      '-  return "Hello " + name;',
      '+export function greet(name: string, polite: boolean): string {',
      '+  return polite ? "Hello, " + name : "Hi " + name;',
      ' }',
      ' function internalHelper(x: number): number {',
      '-  return x * 2;',
      '+  return x * 3;',
      ' }',
    ]);

    const report = await analyzeRawDiffs({
      repoRoot: '/repo',
      target: { mode: 'working' },
      rawFiles: [rawFile],
      registry,
      runtime,
    });

    const greet = report.files[0]?.units.find((u) => u.name === 'greet');
    const helper = report.files[0]?.units.find((u) => u.name === 'internalHelper');

    expect(greet?.changeKind).toBe('signature_changed');
    expect(helper?.changeKind).toBe('logic_modified');

    const groupKinds = report.readingGroups.map((g) => g.kind);
    expect(groupKinds.indexOf('contracts')).toBeLessThan(groupKinds.indexOf('core_logic'));
  });

  it('detects moved Python functions via normalized AST hash as noise', async () => {
    const before = [
      'def helper_a(x):',
      '    return x + 1',
      '',
      'def main():',
      '    return helper_a(2)',
    ].join('\n');

    const after = [
      'def main():',
      '    return helper_a(2)',
      '',
      '',
      'def helper_a(x):',
      '    return x + 1',
    ].join('\n');

    const rawFile = makeModifiedRawFile('app/main.py', before, after, [
      '-def helper_a(x):',
      '-    return x + 1',
      '-',
      ' def main():',
      '     return helper_a(2)',
      '+',
      '+',
      '+def helper_a(x):',
      '+    return x + 1',
    ]);

    const report = await analyzeRawDiffs({
      repoRoot: '/repo',
      target: { mode: 'working' },
      rawFiles: [rawFile],
      registry,
      runtime,
    });

    const moved = report.files[0]?.units.find((u) => u.name === 'helper_a');
    expect(moved?.changeKind).toBe('moved');
    expect(moved?.isNoise).toBe(true);
  });
});
