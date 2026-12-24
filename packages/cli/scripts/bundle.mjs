import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const CLI_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WORKSPACE_ROOT = resolve(CLI_DIR, '..', '..');
const DIST_DIR = join(CLI_DIR, 'dist');
const GRAMMARS_DIR = join(DIST_DIR, 'grammars');
const QUERIES_DIR = join(DIST_DIR, 'queries');

const USED_GRAMMARS = [
  'tree-sitter-typescript.wasm',
  'tree-sitter-tsx.wasm',
  'tree-sitter-python.wasm',
  'tree-sitter-go.wasm',
];

const PLUGIN_QUERY_DIRS = [
  { id: 'ts', dir: join(WORKSPACE_ROOT, 'packages', 'plugin-ts', 'queries') },
  { id: 'python', dir: join(WORKSPACE_ROOT, 'packages', 'plugin-python', 'queries') },
  { id: 'go', dir: join(WORKSPACE_ROOT, 'packages', 'plugin-go', 'queries') },
];

const QUERY_FILES = ['symbols.scm', 'exports.scm', 'calls.scm', 'risks.scm'];

function resolveWasmFile(filename) {
  // 通过 plugin-ts 的 package.json 上下文解析 tree-sitter-wasms，兼容 pnpm 严格隔离
  const pluginRequire = createRequire(
    join(WORKSPACE_ROOT, 'packages', 'plugin-ts', 'package.json'),
  );
  return pluginRequire.resolve(`tree-sitter-wasms/out/${filename}`);
}

async function main() {
  // 1. 使用 esbuild 将全部内部 @diffsonar/* workspace 包内联打包为单包 ESM 产物
  // 仅保留 web-tree-sitter 为轻量运行时外部依赖（~200KB），彻底摆脱 49MB tree-sitter-wasms
  const sharedOptions = {
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'esm',
    sourcemap: false,
    minify: false,
    external: ['web-tree-sitter', 'tree-sitter-wasms'],
    alias: {
      '@diffsonar/core': join(WORKSPACE_ROOT, 'packages', 'core', 'src', 'index.ts'),
      '@diffsonar/plugin-ts': join(WORKSPACE_ROOT, 'packages', 'plugin-ts', 'src', 'index.ts'),
      '@diffsonar/plugin-python': join(
        WORKSPACE_ROOT,
        'packages',
        'plugin-python',
        'src',
        'index.ts',
      ),
      '@diffsonar/plugin-go': join(WORKSPACE_ROOT, 'packages', 'plugin-go', 'src', 'index.ts'),
      '@diffsonar/web': join(WORKSPACE_ROOT, 'packages', 'web', 'src', 'index.ts'),
    },
    logLevel: 'warning',
  };

  await build({
    ...sharedOptions,
    entryPoints: [join(CLI_DIR, 'src', 'bin.ts')],
    outfile: join(DIST_DIR, 'bin.js'),
  });

  await build({
    ...sharedOptions,
    entryPoints: [join(CLI_DIR, 'src', 'index.ts')],
    outfile: join(DIST_DIR, 'index.js'),
  });

  // 2. 仅复制实际使用的 4 个 .wasm 语法器（约 5.2MB，而非 49.4MB 全家桶）
  rmSync(GRAMMARS_DIR, { recursive: true, force: true });
  mkdirSync(GRAMMARS_DIR, { recursive: true });
  for (const filename of USED_GRAMMARS) {
    const src = resolveWasmFile(filename);
    if (!existsSync(src)) {
      throw new Error(`Missing required grammar WASM: ${src}`);
    }
    copyFileSync(src, join(GRAMMARS_DIR, filename));
  }

  // 3. 复制 3 个内置语言插件的 .scm 查询文件
  rmSync(QUERIES_DIR, { recursive: true, force: true });
  for (const plugin of PLUGIN_QUERY_DIRS) {
    const targetDir = join(QUERIES_DIR, plugin.id);
    mkdirSync(targetDir, { recursive: true });
    for (const qFile of QUERY_FILES) {
      const src = join(plugin.dir, qFile);
      if (!existsSync(src)) {
        throw new Error(`Missing required query file: ${src}`);
      }
      copyFileSync(src, join(targetDir, qFile));
    }
  }

  // 校验 web-tree-sitter 可正常解析
  require.resolve('web-tree-sitter', { paths: [CLI_DIR] });
  process.stdout.write(
    `[bundle] diffsonar CLI bundled -> dist/bin.js, dist/index.js + ${USED_GRAMMARS.length} grammars + ${PLUGIN_QUERY_DIRS.length * QUERY_FILES.length} queries\n`,
  );
}

main().catch((error) => {
  process.stderr.write(
    `[bundle] failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});
