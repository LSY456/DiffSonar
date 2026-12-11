import { LanguageRegistry, REVIEW_REPORT_SCHEMA_VERSION } from '@diffsonar/core';
import { goLanguagePlugin } from '@diffsonar/plugin-go';
import { pythonLanguagePlugin } from '@diffsonar/plugin-python';
import { tsPlugins } from '@diffsonar/plugin-ts';
import { type CliIO, runCheckCommand } from './commands/check.js';
import { runHookCommand } from './commands/hook.js';
import { runMcpCommand } from './commands/mcp.js';
import { runUiCommand } from './commands/ui.js';
import { CLI_VERSION } from './version.js';

export function createDefaultRegistry(): LanguageRegistry {
  const registry = new LanguageRegistry();
  for (const plugin of tsPlugins) {
    registry.register(plugin);
  }
  registry.register(pythonLanguagePlugin);
  registry.register(goLanguagePlugin);
  return registry;
}

export function formatHelpText(): string {
  const plugins = createDefaultRegistry()
    .listPlugins()
    .map((p) => `${p.id} (${p.extensions.join(', ')})`)
    .join(', ');

  return [
    `DiffSonar v${CLI_VERSION} (schema v${REVIEW_REPORT_SCHEMA_VERSION})`,
    'Local-first deterministic semantic code review & AI risk radar.',
    '',
    'Usage:',
    '  diffsonar                   Launch local review UI in current repo (interactive TTY)',
    '  diffsonar --demo            Launch interactive demo sandbox in 5 seconds',
    '  diffsonar check [options]   Analyze current diff and print risk report',
    '  diffsonar ui [options]      Launch local interactive review UI (127.0.0.1)',
    '  diffsonar mcp [options]     Start local MCP server over stdio (Agent feedback loop)',
    '  diffsonar hook <install|uninstall|status> [options]  Manage Git pre-commit/pre-push hook',
    '',
    'Check Options:',
    '  --staged                    Analyze staged changes only',
    '  --range <base...head>       Analyze a git ref range (e.g. main...HEAD)',
    '  --base <ref>                Compare against a base ref',
    '  --cwd <path>                Target git repository directory',
    '  --format <type>             Output format: terminal | json | markdown | sarif',
    '  -o, --output <path>         Write report to file instead of stdout',
    '  --json                      Output strict ReviewReport v1 JSON',
    '  --fail-on <level>           Exit with code 2 if risks >= critical|high|medium|info',
    '  --no-color                  Disable ANSI colors',
    '',
    'Global Options:',
    '  -h, --help                  Show this help message',
    '  -v, --version               Show CLI version',
    '',
    `Loaded language plugins: ${plugins}`,
  ].join('\n');
}

const DEFAULT_IO: CliIO = {
  stdout: (text) => {
    process.stdout.write(text);
  },
  stderr: (text) => {
    process.stderr.write(text);
  },
};

export async function runCli(
  argv: readonly string[],
  io: CliIO = DEFAULT_IO,
  cwd = process.cwd(),
): Promise<number> {
  const [command, ...rest] = argv;
  if (command === '-h' || command === '--help') {
    io.stdout(`${formatHelpText()}\n`);
    return 0;
  }
  if (!command) {
    if (io === DEFAULT_IO && process.stdout.isTTY) {
      return await runUiCommand([], createDefaultRegistry(), io, cwd);
    }
    io.stdout(`${formatHelpText()}\n`);
    return 0;
  }
  if (command === '--demo') {
    return await runUiCommand(['--demo', ...rest], createDefaultRegistry(), io, cwd);
  }
  if (command === '-v' || command === '--version') {
    io.stdout(`${CLI_VERSION}\n`);
    return 0;
  }

  try {
    if (command === 'check') {
      return await runCheckCommand(rest, createDefaultRegistry(), io, cwd);
    }
    if (command === 'ui') {
      return await runUiCommand(rest, createDefaultRegistry(), io, cwd);
    }
    if (command === 'mcp') {
      return await runMcpCommand(rest, createDefaultRegistry(), CLI_VERSION, cwd);
    }
    if (command === 'hook') {
      return await runHookCommand(rest, io, cwd);
    }
    io.stderr(
      `Command "${command}" is scheduled for upcoming milestones. Run "diffsonar --help" for details.\n`,
    );
    return 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    io.stderr(`DiffSonar error: ${message}\n`);
    return 1;
  }
}

export {
  type CheckOutputFormat,
  parseCheckArgs,
  runCheckCommand,
  shouldFailGate,
} from './commands/check.js';
export {
  HOOK_BLOCK_END,
  HOOK_BLOCK_START,
  type HookAction,
  type HookCommandOptions,
  type HookName,
  parseHookArgs,
  resolveHooksDir,
  runHookCommand,
} from './commands/hook.js';
export { parseMcpArgs, runMcpCommand } from './commands/mcp.js';
export { parseUiArgs, runUiCommand } from './commands/ui.js';
export { formatMarkdownReport, MARKDOWN_COMMENT_MARKER } from './formatters/markdown.js';
export { formatSarifReport } from './formatters/sarif.js';
export { formatTerminalReport } from './formatters/terminal.js';
export {
  handleMcpMessage,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type McpServerContext,
  startMcpStdioServer,
} from './mcp/server.js';
export {
  formatAgentPrompt,
  type ReviewComment,
  type RunningUiServer,
  startUiServer,
  type UiServerOptions,
} from './server/ui-server.js';
export {
  addReviewComment,
  getSessionFilePath,
  loadReviewComments,
  markReviewCommentAddressed,
  removeReviewComment,
  saveReviewComments,
} from './session/store.js';
export { CLI_VERSION } from './version.js';
