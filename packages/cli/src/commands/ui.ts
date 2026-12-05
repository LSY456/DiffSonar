import { spawn } from 'node:child_process';
import type { DiffTarget, LanguageRegistry } from '@diffsonar/core';
import { createDemoSandboxRepo, type DemoSandbox } from '../demo/sandbox.js';
import { startUiServer } from '../server/ui-server.js';
import type { CliIO } from './check.js';

export interface UiCommandOptions {
  cwd: string;
  target: DiffTarget;
  port: number;
  openBrowser: boolean;
  demo: boolean;
}

export function parseUiArgs(args: readonly string[], defaultCwd: string): UiCommandOptions {
  let cwd = defaultCwd;
  let mode: DiffTarget['mode'] = 'working';
  let baseRef: string | undefined;
  let headRef: string | undefined;
  let port = 0;
  let openBrowser = true;
  let demo = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg) {
      continue;
    }
    if (arg === '--staged' || arg === '--cached') {
      mode = 'staged';
    } else if (arg === '--no-open') {
      openBrowser = false;
    } else if (arg === '--demo') {
      demo = true;
    } else if (arg === '--cwd') {
      const next = args[++i];
      if (!next) throw new Error('Missing value for --cwd');
      cwd = next;
    } else if (arg === '--port') {
      const next = args[++i];
      if (!next) throw new Error('Missing value for --port');
      port = Number.parseInt(next, 10);
      if (Number.isNaN(port) || port < 0 || port > 65535) {
        throw new Error(`Invalid port: ${next}`);
      }
    } else if (arg === '--range') {
      const next = args[++i];
      if (!next) throw new Error('Missing value for --range');
      mode = 'range';
      const parts = next.includes('...') ? next.split('...') : next.split('..');
      baseRef = parts[0];
      headRef = parts[1] || 'HEAD';
    } else if (arg === '--base') {
      const next = args[++i];
      if (!next) throw new Error('Missing value for --base');
      mode = 'range';
      baseRef = next;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return {
    cwd,
    target: { mode, baseRef, headRef },
    port,
    openBrowser,
    demo,
  };
}

function tryOpenBrowser(url: string): void {
  const platform = process.platform;
  if (platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }).unref();
  } else if (platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

export async function runUiCommand(
  args: readonly string[],
  registry: LanguageRegistry,
  io: CliIO,
  defaultCwd = process.cwd(),
): Promise<number> {
  const options = parseUiArgs(args, defaultCwd);
  let sandbox: DemoSandbox | undefined;
  let effectiveCwd = options.cwd;
  if (options.demo) {
    sandbox = await createDemoSandboxRepo();
    effectiveCwd = sandbox.repoDir;
  }
  const effectiveTarget: DiffTarget = options.demo ? { mode: 'working' } : options.target;

  const running = await startUiServer({
    cwd: effectiveCwd,
    target: effectiveTarget,
    registry,
    port: options.port,
  });

  if (options.demo) {
    io.stdout(
      'DiffSonar Demo Sandbox ready (synthetic AI refactor + Blast Radius + noise folding).\n',
    );
  }
  io.stdout(`DiffSonar UI running at: ${running.url}\n`);
  io.stdout('Bound strictly to 127.0.0.1 with one-time Bearer Token. Press Ctrl+C to stop.\n');

  if (options.openBrowser) {
    tryOpenBrowser(running.url);
  }

  await new Promise<void>((resolvePromise) => {
    const shutdown = () => {
      void running
        .close()
        .finally(() => sandbox?.cleanup())
        .finally(() => resolvePromise());
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  });

  return 0;
}
