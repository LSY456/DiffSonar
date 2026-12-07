import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  REVIEW_REPORT_SCHEMA_VERSION,
  type ReviewReport,
  type RiskFinding,
  runGit,
} from '@diffsonar/core';
import { describe, expect, it } from 'vitest';
import {
  formatMarkdownReport,
  formatSarifReport,
  MARKDOWN_COMMENT_MARKER,
  runCli,
} from '../src/index.js';

function createBaseReport(overrides: Partial<ReviewReport> = {}): ReviewReport {
  return {
    schemaVersion: REVIEW_REPORT_SCHEMA_VERSION,
    generatedAt: '2026-01-01T00:00:00.000Z',
    repoRoot: '/tmp/repo',
    target: { mode: 'working' },
    metrics: {
      durationMs: 12,
      filesChanged: 2,
      totalAddedLines: 20,
      totalDeletedLines: 5,
      noiseLinesFolded: 4,
      noiseReductionRatio: 0.2,
      riskCounts: {
        critical: 0,
        high: 0,
        medium: 0,
        info: 0,
      },
    },
    risks: [],
    readingGroups: [],
    files: [],
    blastRadius: {
      nodes: [],
      edges: [],
      truncated: false,
    },
    ...overrides,
  };
}

function createFinding(overrides: Partial<RiskFinding> = {}): RiskFinding {
  return {
    id: 'finding-1',
    ruleId: 'DS-ERR-001',
    severity: 'high',
    category: 'error-handling',
    title: 'Swallowed exception in catch block',
    summary: 'Empty catch hides runtime errors.',
    filePath: 'src/billing.ts',
    symbolName: 'charge',
    lineRange: [10, 14],
    evidence: {},
    suggestedFixPrompt: 'Log or rethrow the caught error in charge().',
    ...overrides,
  };
}

async function initTempRepo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'diffsonar-fmt-e2e-'));
  await runGit(dir, ['init', '-b', 'main']);
  await runGit(dir, ['config', 'user.name', 'DiffSonar Test']);
  await runGit(dir, ['config', 'user.email', 'test@diffsonar.local']);
  return dir;
}

describe('formatMarkdownReport', () => {
  it('renders clean report starting with idempotent comment marker when zero risks exist', () => {
    const report = createBaseReport();
    const md = formatMarkdownReport(report);
    const lines = md.split('\n');

    expect(lines[0]).toBe(MARKDOWN_COMMENT_MARKER);
    expect(md).toContain('## DiffSonar Review Report');
    expect(md).toContain('- **Status**: Clean');
    expect(md).toContain('No deterministic AI risks detected.');
    expect(md).not.toContain('<details><summary>Blast Radius Impact');
    expect(md).not.toContain('<details><summary>Suggested Fix Prompts</summary>');
  });

  it('escapes pipes and newlines in risk table and renders Blast Radius + Suggested Fix Prompts details blocks', () => {
    const finding = createFinding({
      id: 'risk-escape-1',
      ruleId: 'DS-SEC-001',
      severity: 'critical',
      category: 'security',
      title: 'Dangerous eval | dynamic\nexecution',
      summary: 'Avoid eval(a | b)\nin production code.',
      filePath: 'src\\security\\runner.ts',
      lineRange: [5, 8],
      suggestedFixPrompt:
        'Replace eval with a strict allowlist.\nAdd unit tests for invalid input.',
    });

    const report = createBaseReport({
      metrics: {
        durationMs: 25,
        filesChanged: 3,
        totalAddedLines: 30,
        totalDeletedLines: 10,
        noiseLinesFolded: 6,
        noiseReductionRatio: 0.15,
        riskCounts: {
          critical: 1,
          high: 0,
          medium: 0,
          info: 0,
        },
      },
      risks: [finding],
      blastRadius: {
        nodes: [
          {
            id: 'sym-1',
            label: 'runCommand',
            filePath: 'src\\security\\runner.ts',
            line: 5,
            nodeType: 'changed_symbol',
            updatedInDiff: true,
          },
          {
            id: 'caller-stale',
            label: 'handleRequest | api',
            filePath: 'src\\api\\handler.ts',
            line: 42,
            nodeType: 'impacted_caller',
            updatedInDiff: false,
          },
          {
            id: 'caller-updated',
            label: 'cliEntry',
            filePath: 'src/cli/main.ts',
            line: 12,
            nodeType: 'impacted_caller',
            updatedInDiff: true,
          },
          {
            id: 'test-1',
            label: 'runner.test.ts',
            filePath: 'test/runner.test.ts',
            line: 9,
            nodeType: 'test_caller',
            updatedInDiff: false,
          },
        ],
        edges: [
          { from: 'caller-stale', to: 'sym-1', edgeType: 'calls' },
          { from: 'caller-updated', to: 'sym-1', edgeType: 'calls' },
          { from: 'test-1', to: 'sym-1', edgeType: 'tests' },
        ],
        truncated: true,
      },
    });

    const md = formatMarkdownReport(report);
    const lines = md.split('\n');

    expect(lines[0]).toBe(MARKDOWN_COMMENT_MARKER);
    expect(md).toContain('- **Status**: Critical Risks Detected');
    expect(md).toContain('| Severity | Rule | Location | Finding |');

    const tableRow = lines.find((line) => line.startsWith('| CRITICAL |'));
    expect(tableRow).toBeDefined();
    expect(tableRow).toContain('`src/security/runner.ts:5-8`');
    expect(tableRow).toContain('**Dangerous eval \\| dynamic execution**');
    expect(tableRow).toContain('Avoid eval(a \\| b) in production code.');

    expect(md).toContain(
      '<details><summary>Blast Radius Impact (1 changed symbol(s), 3 reference(s), 1 un-updated caller(s), 1 test(s))</summary>',
    );
    expect(md).toContain('`src/api/handler.ts:42` (handleRequest \\| api)');
    expect(md).toContain('_Note: Blast radius graph was truncated due to size limits._');

    expect(md).toContain('<details><summary>Suggested Fix Prompts</summary>');
    expect(md).toContain('   > Replace eval with a strict allowlist.');
    expect(md).toContain('   > Add unit tests for invalid input.');
  });
});

describe('formatSarifReport', () => {
  it('outputs valid SARIF v2.1.0 with deduplicated rules, severity levels, POSIX URIs, fingerprints, and clamped lines', () => {
    const risks: RiskFinding[] = [
      createFinding({
        id: 'fp-critical',
        ruleId: 'DS-SEC-001',
        severity: 'critical',
        category: 'security',
        title: 'Critical eval usage',
        filePath: '.\\src\\nested\\danger.ts',
        lineRange: [0, -3],
      }),
      createFinding({
        id: 'fp-high-dup',
        ruleId: 'DS-SEC-001',
        severity: 'high',
        category: 'security',
        title: 'Second eval usage',
        filePath: 'src\\nested\\other.ts',
        lineRange: [12, 4],
      }),
      createFinding({
        id: 'fp-medium',
        ruleId: 'DS-TYPE-002',
        severity: 'medium',
        category: 'type-safety',
        title: 'Implicit any',
        filePath: './src/types.ts',
        lineRange: [7, 9],
      }),
      createFinding({
        id: 'fp-info',
        ruleId: 'DS-DEP-001',
        severity: 'info',
        category: 'dependency',
        title: 'New dependency added',
        filePath: 'package.json',
        lineRange: [3, 3],
      }),
    ];

    const report = createBaseReport({ risks });
    const raw = formatSarifReport(report, '0.5.0');
    const sarif = JSON.parse(raw) as {
      $schema: string;
      version: string;
      runs: Array<{
        tool: {
          driver: {
            name: string;
            version: string;
            rules: Array<{ id: string; defaultConfiguration: { level: string } }>;
          };
        };
        results: Array<{
          ruleId: string;
          level: string;
          locations: Array<{
            physicalLocation: {
              artifactLocation: { uri: string };
              region: { startLine: number; endLine: number };
            };
          }>;
          partialFingerprints: { primaryLocationLineHash: string };
        }>;
      }>;
    };

    expect(sarif.$schema).toBe('https://json.schemastore.org/sarif-2.1.0.json');
    expect(sarif.version).toBe('2.1.0');
    expect(sarif.runs).toHaveLength(1);

    const run = sarif.runs[0];
    expect(run).toBeDefined();
    expect(run?.tool.driver.name).toBe('DiffSonar');
    expect(run?.tool.driver.version).toBe('0.5.0');

    // Rules deduplicated by ruleId (4 findings -> 3 unique rules)
    expect(run?.tool.driver.rules.map((r) => r.id)).toEqual([
      'DS-SEC-001',
      'DS-TYPE-002',
      'DS-DEP-001',
    ]);
    expect(run?.results).toHaveLength(4);

    // Severity -> SARIF level mapping
    expect(run?.results.map((r) => r.level)).toEqual(['error', 'error', 'warning', 'note']);

    // Windows backslashes and leading ./ normalized to POSIX relative URIs
    expect(run?.results.map((r) => r.locations[0]?.physicalLocation.artifactLocation.uri)).toEqual([
      'src/nested/danger.ts',
      'src/nested/other.ts',
      'src/types.ts',
      'package.json',
    ]);

    // Fingerprints preserved
    expect(run?.results.map((r) => r.partialFingerprints.primaryLocationLineHash)).toEqual([
      'fp-critical',
      'fp-high-dup',
      'fp-medium',
      'fp-info',
    ]);

    // Line numbers clamped: [0, -3] -> [1, 1], [12, 4] -> [12, 12]
    expect(run?.results[0]?.locations[0]?.physicalLocation.region).toEqual({
      startLine: 1,
      endLine: 1,
    });
    expect(run?.results[1]?.locations[0]?.physicalLocation.region).toEqual({
      startLine: 12,
      endLine: 12,
    });
  });
});

describe('runCli check --format and --output end-to-end', () => {
  it('writes markdown and sarif files, enforces --fail-on exit code 2, and rejects --json + --format conflict', async () => {
    const repoDir = await initTempRepo();
    try {
      await mkdir(join(repoDir, 'src'), { recursive: true });
      await writeFile(
        join(repoDir, 'src', 'service.ts'),
        'export function execute(input: string): string {\n  return input.trim();\n}\n',
      );
      await runGit(repoDir, ['add', '-A']);
      await runGit(repoDir, ['commit', '-m', 'chore: baseline']);

      // Introduce a high/critical risk (eval)
      await writeFile(
        join(repoDir, 'src', 'service.ts'),
        'export function execute(input: string): unknown {\n  return eval(input);\n}\n',
      );

      // 1. Markdown output to file
      const mdPath = join('reports', 'review.md');
      let mdStdout = '';
      let mdStderr = '';
      const mdExit = await runCli(
        ['check', '--format', 'markdown', '--output', mdPath, '--cwd', repoDir],
        {
          stdout: (t) => {
            mdStdout += t;
          },
          stderr: (t) => {
            mdStderr += t;
          },
        },
        repoDir,
      );

      expect(mdExit).toBe(0);
      expect(mdStdout).toBe('');
      expect(mdStderr).toContain('DiffSonar report (markdown) written to');
      const mdDisk = await readFile(join(repoDir, mdPath), 'utf8');
      expect(mdDisk.startsWith(MARKDOWN_COMMENT_MARKER)).toBe(true);
      expect(mdDisk).toContain('DS-SEC-001');

      // 2. SARIF output to file with --fail-on high -> exit code 2
      const sarifPath = join('reports', 'diffsonar.sarif');
      let sarifStdout = '';
      let sarifStderr = '';
      const sarifExit = await runCli(
        [
          'check',
          '--format',
          'sarif',
          '--output',
          sarifPath,
          '--fail-on',
          'high',
          '--cwd',
          repoDir,
        ],
        {
          stdout: (t) => {
            sarifStdout += t;
          },
          stderr: (t) => {
            sarifStderr += t;
          },
        },
        repoDir,
      );

      expect(sarifExit).toBe(2);
      expect(sarifStdout).toBe('');
      expect(sarifStderr).toContain('DiffSonar report (sarif) written to');
      const sarifDisk = JSON.parse(await readFile(join(repoDir, sarifPath), 'utf8')) as {
        version: string;
        runs: Array<{ results: Array<{ ruleId: string }> }>;
      };
      expect(sarifDisk.version).toBe('2.1.0');
      expect(sarifDisk.runs[0]?.results.some((r) => r.ruleId === 'DS-SEC-001')).toBe(true);

      // 3. Conflicting --json and --format markdown returns non-zero
      let conflictStdout = '';
      let conflictStderr = '';
      const conflictExit = await runCli(
        ['check', '--json', '--format', 'markdown', '--cwd', repoDir],
        {
          stdout: (t) => {
            conflictStdout += t;
          },
          stderr: (t) => {
            conflictStderr += t;
          },
        },
        repoDir,
      );

      expect(conflictExit).not.toBe(0);
      expect(conflictStdout).toBe('');
      expect(conflictStderr).toContain('Conflicting options');
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });
});
