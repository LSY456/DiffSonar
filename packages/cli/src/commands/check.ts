import {
  analyzeRepository,
  type DiffTarget,
  type LanguageRegistry,
  type ReviewReport,
  type RiskSeverity,
} from '@diffsonar/core';
import { formatTerminalReport } from '../formatters/terminal.js';

const SEVERITY_RANK: Record<RiskSeverity, number> = {
  info: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

export interface CheckCommandOptions {
  cwd: string;
  target: DiffTarget;
  json: boolean;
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
  let json = false;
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
      json = true;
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

  return {
    cwd,
    target: { mode, baseRef, headRef },
    json,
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

  if (options.json) {
    io.stdout(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    io.stdout(
      formatTerminalReport(report, {
        useColor: options.noColor ? false : undefined,
      }),
    );
  }

  return shouldFailGate(report, options.failOn) ? 2 : 0;
}
