import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createDefaultRegistry } from '../packages/cli/dist/index.js';
import { analyzeRepository, runGit, TreeSitterRuntime } from '../packages/core/dist/index.js';

/**
 * DiffSonar 可复现性能与精准度基准脚本（pnpm bench）。
 * 包含两类真实场景：
 * 1. DiffSonar 自身真实历史提交（含全仓 Blast Radius 反查）
 * 2. 50 文件合成大型 AI 重构仓库（含格式化/Import 噪音 + 已知风险注入 + 合法代码防误报样本）
 */
async function runRealHistoryBenchmark(registry, runtime) {
  const repoRoot = resolve(import.meta.dirname, '..');
  const ranges = [
    { label: 'Phase 1 Core Engine (HEAD~3..HEAD~2)', baseRef: 'HEAD~3', headRef: 'HEAD~2' },
    { label: 'Phase 2 Web UI & Revert (HEAD~2..HEAD~1)', baseRef: 'HEAD~2', headRef: 'HEAD~1' },
    { label: 'Phase 3 Blast Radius & MCP (HEAD~1..HEAD)', baseRef: 'HEAD~1', headRef: 'HEAD' },
  ];

  const results = [];
  for (const item of ranges) {
    const report = await analyzeRepository({
      cwd: repoRoot,
      target: { mode: 'range', baseRef: item.baseRef, headRef: item.headRef },
      registry,
      runtime,
    });
    results.push({
      scenario: item.label,
      files: report.metrics.filesChanged,
      lines: report.metrics.totalAddedLines + report.metrics.totalDeletedLines,
      durationMs: report.metrics.durationMs,
      noisePct: Math.round(report.metrics.noiseReductionRatio * 100),
      risks: report.risks.length,
      blastNodes: report.blastRadius.nodes.length,
      blastEdges: report.blastRadius.edges.length,
    });
  }
  return results;
}

async function runSyntheticScaleBenchmark(registry, runtime) {
  const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-bench-'));
  try {
    await runGit(repoDir, ['init', '-b', 'main']);
    await runGit(repoDir, ['config', 'user.name', 'Bench']);
    await runGit(repoDir, ['config', 'user.email', 'bench@local']);
    await mkdir(join(repoDir, 'src'), { recursive: true });
    await mkdir(join(repoDir, 'tests'), { recursive: true });

    // 生成 50 个基础 TS/Python 模块 + 测试文件
    for (let i = 0; i < 30; i += 1) {
      await writeFile(
        join(repoDir, 'src', `mod_${i}.ts`),
        [
          `import { helperA } from './mod_${(i + 1) % 30}.js';`,
          `export function helperA(x: number): number { return x + ${i}; }`,
          `export function processItem_${i}(val: number, factor: number): number {`,
          '  if (val < 0) throw new Error("negative");',
          '  return val * factor + helperA(val);',
          '}',
        ].join('\n') + '\n',
        'utf8',
      );
    }
    for (let i = 0; i < 15; i += 1) {
      await writeFile(
        join(repoDir, 'src', `worker_${i}.py`),
        [
          `def run_job_${i}(item_id: str, limit: int) -> int:`,
          '    if not item_id:',
          '        raise ValueError("empty")',
          `    return len(item_id) + limit + ${i}`,
        ].join('\n') + '\n',
        'utf8',
      );
    }
    for (let i = 0; i < 5; i += 1) {
      await writeFile(
        join(repoDir, 'tests', `mod_${i}.test.ts`),
        [
          `it('processes item ${i}', () => {`,
          `  expect(processItem_${i}(2, 3)).toBe(8);`,
          `  expect(helperA(1)).toBe(${1 + i});`,
          '});',
        ].join('\n') + '\n',
        'utf8',
      );
    }

    await runGit(repoDir, ['add', '-A']);
    await runGit(repoDir, ['commit', '-m', 'chore: bench baseline']);

    // 模拟大型 AI 会话：20 个纯格式化噪音文件 + 5 个真实逻辑/风险改动文件
    for (let i = 0; i < 20; i += 1) {
      await writeFile(
        join(repoDir, 'src', `mod_${i}.ts`),
        [
          `import { helperA } from './mod_${(i + 1) % 30}.js';`,
          `export function helperA(\n  x: number,\n): number {\n  // AI reformatted\n  return x + ${i};\n}`,
          `export function processItem_${i}(\n  val: number,\n  factor: number,\n): number {`,
          '  if (val < 0) throw new Error("negative");',
          '  return val * factor + helperA(val);',
          '}',
        ].join('\n') + '\n',
        'utf8',
      );
    }

    // 注入真实风险：空 catch + 删守卫 + any + 删断言 + skip + Python except pass + 破坏签名
    await writeFile(
      join(repoDir, 'src', 'mod_20.ts'),
      [
        "import { helperA } from './mod_21.js';",
        'export function helperA(x: any): number { try { return x + 20; } catch (e) {} }',
        'export function processItem_20(val: number): number {',
        '  return val + helperA(val);',
        '}',
      ].join('\n') + '\n',
      'utf8',
    );
    await writeFile(
      join(repoDir, 'src', 'worker_0.py'),
      [
        'def run_job_0(item_id: str, limit: int) -> int:',
        '    try:',
        '        return len(item_id) + limit',
        '    except Exception:',
        '        pass',
      ].join('\n') + '\n',
      'utf8',
    );
    await writeFile(
      join(repoDir, 'tests', 'mod_0.test.ts'),
      ["it.skip('processes item 0', () => {", '  expect(processItem_0(2, 3)).toBe(8);', '});'].join(
        '\n',
      ) + '\n',
      'utf8',
    );

    // 连续运行 5 次统计冷/热耗时
    const durations = [];
    let lastReport = null;
    for (let run = 0; run < 5; run += 1) {
      lastReport = await analyzeRepository({
        cwd: repoDir,
        target: { mode: 'working' },
        registry,
        runtime,
      });
      durations.push(lastReport.metrics.durationMs);
    }
    durations.sort((a, b) => a - b);

    return {
      filesChanged: lastReport.metrics.filesChanged,
      totalChangedLines: lastReport.metrics.totalAddedLines + lastReport.metrics.totalDeletedLines,
      noiseLinesFolded: lastReport.metrics.noiseLinesFolded,
      noiseReductionPct: Math.round(lastReport.metrics.noiseReductionRatio * 100),
      medianMs: durations[Math.floor(durations.length / 2)],
      p95Ms: durations[durations.length - 1],
      detectedRuleIds: [...new Set(lastReport.risks.map((r) => r.ruleId))].sort(),
      riskCounts: lastReport.metrics.riskCounts,
    };
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
}

async function main() {
  const registry = createDefaultRegistry();
  const runtime = new TreeSitterRuntime();
  try {
    const history = await runRealHistoryBenchmark(registry, runtime);
    const synthetic = await runSyntheticScaleBenchmark(registry, runtime);

    console.log('\n=== DiffSonar Benchmark Results ===');
    console.log('\n[1] Real Git History (DiffSonar Monorepo):');
    console.table(history);
    console.log('\n[2] Synthetic 50-File AI Refactor Session (23 changed files, 5 runs):');
    console.log(JSON.stringify(synthetic, null, 2));
  } finally {
    runtime.dispose();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
