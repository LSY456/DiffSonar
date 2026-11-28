import { LanguageRegistry, REVIEW_REPORT_SCHEMA_VERSION } from '@diffsonar/core';
import { pythonLanguagePlugin } from '@diffsonar/plugin-python';
import { tsPlugins } from '@diffsonar/plugin-ts';

export const CLI_VERSION = '0.1.0-alpha.0';

export function createDefaultRegistry(): LanguageRegistry {
  const registry = new LanguageRegistry();
  for (const plugin of tsPlugins) {
    registry.register(plugin);
  }
  registry.register(pythonLanguagePlugin);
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
    '  diffsonar check [options]   Analyze current diff and print risk report (Phase 1)',
    '  diffsonar ui [options]      Launch local interactive review UI (Phase 2)',
    '  diffsonar mcp               Start local MCP server over stdio (Phase 3)',
    '',
    'Global Options:',
    '  -h, --help                  Show this help message',
    '  -v, --version               Show CLI version',
    '',
    `Loaded language plugins: ${plugins}`,
  ].join('\n');
}

export function runCli(argv: readonly string[]): number {
  const [command] = argv;
  if (!command || command === '-h' || command === '--help') {
    process.stdout.write(`${formatHelpText()}\n`);
    return 0;
  }
  if (command === '-v' || command === '--version') {
    process.stdout.write(`${CLI_VERSION}\n`);
    return 0;
  }
  process.stderr.write(
    `Command "${command}" is scheduled for upcoming milestones. Run "diffsonar --help" for details.\n`,
  );
  return 1;
}
