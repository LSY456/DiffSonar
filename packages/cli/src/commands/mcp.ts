import type { DiffTarget, LanguageRegistry } from '@diffsonar/core';
import { startMcpStdioServer } from '../mcp/server.js';

export interface McpCommandOptions {
  cwd: string;
  target: DiffTarget;
}

/**
 * 解析 diffsonar mcp 命令行参数。
 */
export function parseMcpArgs(args: readonly string[], defaultCwd: string): McpCommandOptions {
  let cwd = defaultCwd;
  let mode: DiffTarget['mode'] = 'working';
  let baseRef: string | undefined;
  let headRef: string | undefined;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg) {
      continue;
    }
    if (arg === '--staged' || arg === '--cached') {
      mode = 'staged';
    } else if (arg === '--cwd') {
      const next = args[++i];
      if (!next) {
        throw new Error('Missing value for --cwd');
      }
      cwd = next;
    } else if (arg === '--range') {
      const next = args[++i];
      if (!next) {
        throw new Error('Missing value for --range');
      }
      mode = 'range';
      const parts = next.includes('...') ? next.split('...') : next.split('..');
      baseRef = parts[0];
      headRef = parts[1] || 'HEAD';
    } else if (arg === '--base') {
      const next = args[++i];
      if (!next) {
        throw new Error('Missing value for --base');
      }
      mode = 'range';
      baseRef = next;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return { cwd, target: { mode, baseRef, headRef } };
}

export async function runMcpCommand(
  args: readonly string[],
  registry: LanguageRegistry,
  serverVersion: string,
  defaultCwd = process.cwd(),
): Promise<number> {
  const options = parseMcpArgs(args, defaultCwd);
  await startMcpStdioServer({
    cwd: options.cwd,
    target: options.target,
    registry,
    serverVersion,
  });
  return 0;
}
