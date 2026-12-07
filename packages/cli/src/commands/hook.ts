import { chmod, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { type RiskSeverity, resolveRepoRoot, runGit } from '@diffsonar/core';
import type { CliIO } from './check.js';

export type HookAction = 'install' | 'uninstall' | 'status';
export type HookName = 'pre-commit' | 'pre-push';

export interface HookCommandOptions {
  action: HookAction;
  hook: HookName;
  failOn: RiskSeverity;
  cwd: string;
  command?: string;
}

export const HOOK_BLOCK_START = '# >>> diffsonar-hook start';
export const HOOK_BLOCK_END = '# <<< diffsonar-hook end';

const VALID_ACTIONS = new Set<HookAction>(['install', 'uninstall', 'status']);
const VALID_HOOKS = new Set<HookName>(['pre-commit', 'pre-push']);
const VALID_SEVERITIES = new Set<RiskSeverity>(['critical', 'high', 'medium', 'info']);

/**
 * 解析 `diffsonar hook` 子命令参数。
 */
export function parseHookArgs(args: readonly string[], defaultCwd: string): HookCommandOptions {
  let action: HookAction | undefined;
  let hook: HookName = 'pre-commit';
  let failOn: RiskSeverity = 'high';
  let cwd = defaultCwd;
  let command: string | undefined;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg) {
      continue;
    }

    if (arg === '--hook') {
      const next = args[++i];
      if (!next || !VALID_HOOKS.has(next as HookName)) {
        throw new Error('Invalid value for --hook (expected: pre-commit | pre-push)');
      }
      hook = next as HookName;
      continue;
    }

    if (arg === '--fail-on') {
      const next = args[++i];
      if (!next || !VALID_SEVERITIES.has(next as RiskSeverity)) {
        throw new Error('Invalid value for --fail-on (expected: critical | high | medium | info)');
      }
      failOn = next as RiskSeverity;
      continue;
    }

    if (arg === '--cwd') {
      const next = args[++i];
      if (!next) {
        throw new Error('Missing value for --cwd');
      }
      cwd = next;
      continue;
    }

    if (arg === '--cmd') {
      const next = args[++i];
      if (!next || next.trim().length === 0) {
        throw new Error('Missing value for --cmd');
      }
      command = next;
      continue;
    }

    if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    }

    if (action !== undefined) {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }

    if (!VALID_ACTIONS.has(arg as HookAction)) {
      throw new Error(`Invalid hook action: ${arg} (expected: install | uninstall | status)`);
    }
    action = arg as HookAction;
  }

  if (!action) {
    throw new Error('Missing hook action (expected: install | uninstall | status)');
  }

  return {
    action,
    hook,
    failOn,
    cwd,
    command,
  };
}

/**
 * 通过 `git rev-parse --git-path hooks` 解析真实 hooks 目录，
 * 自动兼容 `core.hooksPath`（如 `.husky`）与 git worktree。
 */
export async function resolveHooksDir(repoRoot: string): Promise<string> {
  const { stdout } = await runGit(repoRoot, ['rev-parse', '--git-path', 'hooks']);
  const rawPath = stdout.trim();
  if (!rawPath) {
    throw new Error('Failed to resolve Git hooks directory');
  }
  return isAbsolute(rawPath) ? rawPath : resolve(repoRoot, rawPath);
}

/**
 * 生成受管 POSIX `/bin/sh` hook 代码块。
 */
function buildManagedHookBlock(hook: HookName, failOn: RiskSeverity, customCmd?: string): string {
  const lines: string[] = [HOOK_BLOCK_START];

  if (customCmd) {
    lines.push(customCmd);
  } else if (hook === 'pre-commit') {
    lines.push('if command -v diffsonar >/dev/null 2>&1; then');
    lines.push(`  diffsonar check --staged --fail-on ${failOn}`);
    lines.push('else');
    lines.push(`  npx --yes diffsonar check --staged --fail-on ${failOn}`);
    lines.push('fi');
  } else {
    // pre-push 默认检查 upstream..HEAD，无 upstream 时安全回退 HEAD~1..HEAD
    lines.push(
      'if git rev-parse --abbrev-ref --symbolic-full-name @{upstream} >/dev/null 2>&1; then',
    );
    lines.push('  DIFFSONAR_RANGE="@{upstream}..HEAD"');
    lines.push('else');
    lines.push('  DIFFSONAR_RANGE="HEAD~1..HEAD"');
    lines.push('fi');
    lines.push('if command -v diffsonar >/dev/null 2>&1; then');
    lines.push(`  diffsonar check --range "$DIFFSONAR_RANGE" --fail-on ${failOn}`);
    lines.push('else');
    lines.push(`  npx --yes diffsonar check --range "$DIFFSONAR_RANGE" --fail-on ${failOn}`);
    lines.push('fi');
  }

  lines.push(HOOK_BLOCK_END);
  return lines.join('\n');
}

interface ManagedBlockRange {
  startLine: number;
  endLine: number;
}

function findManagedBlockRange(lines: readonly string[]): ManagedBlockRange | undefined {
  let startLine = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]?.trim();
    if (trimmed === HOOK_BLOCK_START) {
      startLine = i;
      break;
    }
  }
  if (startLine === -1) {
    return undefined;
  }

  for (let i = startLine + 1; i < lines.length; i += 1) {
    const trimmed = lines[i]?.trim();
    if (trimmed === HOOK_BLOCK_END) {
      return { startLine, endLine: i };
    }
  }
  return undefined;
}

function normalizeLf(content: string): string {
  return content.replace(/\r\n/g, '\n');
}

function upsertManagedBlock(existingContent: string | undefined, block: string): string {
  if (existingContent === undefined || existingContent.trim().length === 0) {
    return `#!/bin/sh\n\n${block}\n`;
  }

  const normalized = normalizeLf(existingContent);
  const lines = normalized.split('\n');
  const range = findManagedBlockRange(lines);

  if (range) {
    const before = lines.slice(0, range.startLine);
    const after = lines.slice(range.endLine + 1);
    const merged = [...before, ...block.split('\n'), ...after].join('\n');
    return merged.endsWith('\n') ? merged : `${merged}\n`;
  }

  // 保留用户原有脚本，在末尾追加受管标记块
  const trimmedEnd = normalized.replace(/\n+$/, '');
  return `${trimmedEnd}\n\n${block}\n`;
}

function removeManagedBlock(existingContent: string): { changed: boolean; remaining: string } {
  const normalized = normalizeLf(existingContent);
  const lines = normalized.split('\n');
  const range = findManagedBlockRange(lines);
  if (!range) {
    return { changed: false, remaining: existingContent };
  }

  const before = lines.slice(0, range.startLine);
  const after = lines.slice(range.endLine + 1);

  // 清理标记块前后拼接产生的多余空行
  while (before.length > 0 && before[before.length - 1]?.trim() === '') {
    before.pop();
  }
  while (after.length > 0 && after[0]?.trim() === '') {
    after.shift();
  }

  const combined =
    before.length > 0 && after.length > 0 ? [...before, '', ...after] : [...before, ...after];

  if (combined.length === 0) {
    return { changed: true, remaining: '' };
  }
  return { changed: true, remaining: `${combined.join('\n')}\n` };
}

/**
 * 判断移除受管块后是否仅剩空白或纯 shebang 行（例如 `#!/bin/sh`）。
 */
function isOnlyEmptyOrShebang(content: string): boolean {
  const nonEmptyLines: string[] = [];
  const lines = normalizeLf(content).split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]?.trim() ?? '';
    if (trimmed.length > 0) {
      nonEmptyLines.push(trimmed);
    }
  }

  if (nonEmptyLines.length === 0) {
    return true;
  }
  return (
    nonEmptyLines.length === 1 &&
    nonEmptyLines[0] !== undefined &&
    nonEmptyLines[0].startsWith('#!')
  );
}

async function readFileIfExists(filePath: string): Promise<string | undefined> {
  try {
    return await readFile(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

/**
 * 执行 `diffsonar hook <install|uninstall|status>` 命令。
 */
export async function runHookCommand(
  args: readonly string[],
  io: CliIO,
  defaultCwd = process.cwd(),
): Promise<number> {
  const options = parseHookArgs(args, defaultCwd);
  const repoRoot = await resolveRepoRoot(options.cwd);
  const hooksDir = await resolveHooksDir(repoRoot);
  const hookPath = join(hooksDir, options.hook);

  if (options.action === 'status') {
    const existing = await readFileIfExists(hookPath);
    const installed =
      existing !== undefined &&
      findManagedBlockRange(normalizeLf(existing).split('\n')) !== undefined;
    const stateLabel = installed ? 'installed' : 'not installed';
    io.stdout(`DiffSonar hook (${options.hook}): ${stateLabel} (${hookPath})\n`);
    return 0;
  }

  if (options.action === 'install') {
    await mkdir(hooksDir, { recursive: true });
    const existing = await readFileIfExists(hookPath);
    const block = buildManagedHookBlock(options.hook, options.failOn, options.command);
    const nextContent = upsertManagedBlock(existing, block);
    await writeFile(hookPath, nextContent, 'utf8');

    // Windows 上 chmod 可能无效或抛错，静默忽略
    try {
      await chmod(hookPath, 0o755);
    } catch {
      // ignore chmod errors on unsupported platforms
    }

    io.stdout(
      `Installed DiffSonar ${options.hook} hook at ${hookPath} (fail-on: ${options.failOn})\n`,
    );
    return 0;
  }

  // uninstall
  const existing = await readFileIfExists(hookPath);
  if (existing === undefined) {
    io.stdout(`DiffSonar ${options.hook} hook is not installed (${hookPath} does not exist)\n`);
    return 0;
  }

  const { changed, remaining } = removeManagedBlock(existing);
  if (!changed) {
    io.stdout(`DiffSonar ${options.hook} hook is not installed in ${hookPath}\n`);
    return 0;
  }

  if (isOnlyEmptyOrShebang(remaining)) {
    await unlink(hookPath);
    io.stdout(`Removed DiffSonar ${options.hook} hook file: ${hookPath}\n`);
    return 0;
  }

  await writeFile(hookPath, remaining, 'utf8');
  io.stdout(`Removed DiffSonar block from ${hookPath} (preserved existing hook script)\n`);
  return 0;
}
