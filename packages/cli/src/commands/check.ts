import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  analyzeRepository,
  type DiffTarget,
  type LanguageRegistry,
  type ReviewReport,
  type RiskSeverity,
} from '@diffsonar/core';
import { formatMarkdownReport } from '../formatters/markdown.js';
import { formatSarifReport } from '../formatters/sarif.js';
import { formatTerminalReport } from '../formatters/terminal.js';

export type CheckOutputFormat = 'terminal' | 'json' | 'markdown' | 'sarif';

const VALID_FORMATS = new Set<CheckOutputFormat>(['terminal', 'json', 'markdown', 'sarif']);

const SEVERITY_RANK: Record<RiskSeverity, number> = {
  info: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

export interface CheckCommandOptions {
  cwd: string;
  target: DiffTarget;
  format: CheckOutputFormat;
  /** 保留向后兼容既有测试调用方，恒等于 format === 'json' */
  json: boolean;
  output?: string;
  failOn?: RiskSeverity;
  noColor: boolean;
}

export interface CliIO {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

export function parseCheckArgs(args: readonly string[], defaultCwd: string): CheckCommandOptions {
  let cwd = defaultCwd;
  let mode: DiffTarget['mode'] = 'working';
  let baseRef: string | undefined;
  let headRef: string | undefined;
  let explicitFormat: CheckOutputFormat | undefined;
  let hasJsonFlag = false;
  let output: string | undefined;
  let failOn: RiskSeverity | undefined;
  let noColor = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg) {
      continue;
    }
    if (arg === '--staged' || arg === '--cached') {
      mode = 'staged';
    } else if (arg === '--json') {
      hasJsonFlag = true;
    } else if (arg === '--format') {
      const next = args[++i] as CheckOutputFormat | undefined;
      if (!next || !VALID_FORMATS.has(next)) {
        throw new Error(
          'Invalid value for --format (expected: terminal | json | markdown | sarif)',
        );
      }
      explicitFormat = next;
    } else if (arg === '--output' || arg === '-o') {
      const next = args[++i];
      if (!next) {
        throw new Error(`Missing value for ${arg}`);
      }
      output = next;
    } else if (arg === '--no-color') {
      noColor = true;
    } else if (arg === '--cwd') {
      const next = args[++i];
      if (!next) {
        throw new Error('Missing value for --cwd');
      }
      cwd = next;
    } else if (arg === '--base') {
      const next = args[++i];
      if (!next) {
        throw new Error('Missing value for --base');
      }
      mode = 'range';
      baseRef = next;
    } else if (arg === '--head') {
      const next = args[++i];
      if (!next) {
        throw new Error('Missing value for --head');
      }
      mode = 'range';
      headRef = next;
    } else if (arg === '--range') {
      const next = args[++i];
      if (!next) {
        throw new Error('Missing value for --range (expected e.g. main...HEAD)');
      }
      mode = 'range';
      const triple = next.split('...');
      const double = next.split('..');
      if (triple.length === 2) {
        baseRef = triple[0];
        headRef = triple[1] || 'HEAD';
      } else if (double.length === 2) {
        baseRef = double[0];
        headRef = double[1] || 'HEAD';
      } else {
        baseRef = next;
        headRef = 'HEAD';
      }
    } else if (arg === '--fail-on') {
      const next = args[++i] as RiskSeverity | undefined;
      if (!next || !(next in SEVERITY_RANK)) {
        throw new Error('Invalid value for --fail-on (expected: critical | high | medium | info)');
      }
      failOn = next;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (hasJsonFlag && explicitFormat && explicitFormat !== 'json') {
    throw new Error(
      `Conflicting options: --json cannot be combined with --format ${explicitFormat}`,
    );
  }

  const format: CheckOutputFormat = explicitFormat ?? (hasJsonFlag ? 'json' : 'terminal');

  return {
    cwd,
    target: { mode, baseRef, headRef },
    format,
    json: format === 'json',
    output,
    failOn,
    noColor,
  };
}

export function shouldFailGate(report: ReviewReport, failOn: RiskSeverity | undefined): boolean {
  if (!failOn) {
    return false;
  }
  const threshold = SEVERITY_RANK[failOn];
  return report.risks.some((r) => SEVERITY_RANK[r.severity] >= threshold);
}

/** 按指定输出格式渲染 ReviewReport */
function renderReport(report: ReviewReport, options: CheckCommandOptions): string {
  if (options.format === 'json') {
    return `${JSON.stringify(report, null, 2)}\n`;
  }
  if (options.format === 'markdown') {
    return formatMarkdownReport(report);
  }
  if (options.format === 'sarif') {
    return formatSarifReport(report);
  }
  return formatTerminalReport(report, {
    useColor: options.noColor ? false : undefined,
  });
}

/** 自动创建父目录并原子写入 UTF-8 报告文件 */
async function writeReportAtomically(targetPath: string, content: string): Promise<void> {
  await mkdir(dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tempPath, content, 'utf8');
  try {
    await rename(tempPath, targetPath);
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  }
}

export async function runCheckCommand(
  args: readonly string[],
  registry: LanguageRegistry,
  io: CliIO,
  defaultCwd = process.cwd(),
): Promise<number> {
  const options = parseCheckArgs(args, defaultCwd);
  const report = await analyzeRepository({
    cwd: options.cwd,
    target: options.target,
    registry,
  });

  const rendered = renderReport(report, options);

  if (options.output) {
    const resolvedPath = resolve(options.cwd, options.output);
    await writeReportAtomically(resolvedPath, rendered);
    io.stderr(`DiffSonar report (${options.format}) written to ${resolvedPath}\n`);
  } else {
    io.stdout(rendered);
  }

  return shouldFailGate(report, options.failOn) ? 2 : 0;
}
