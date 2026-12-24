import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const WORKSPACE_ROOT = resolve(import.meta.dirname, '..');
const CLI_PKG_DIR = join(WORKSPACE_ROOT, 'packages/cli');

const REQUIRED_GRAMMARS = [
  'package/dist/grammars/tree-sitter-typescript.wasm',
  'package/dist/grammars/tree-sitter-tsx.wasm',
  'package/dist/grammars/tree-sitter-python.wasm',
  'package/dist/grammars/tree-sitter-go.wasm',
];

const REQUIRED_QUERY_DIRS = ['ts', 'python', 'go'];
const REQUIRED_QUERY_FILES = ['symbols.scm', 'exports.scm', 'calls.scm', 'risks.scm'];

/**
 * 校验单包自包含 `diffsonar` npm 发布产物：
 * 1. 使用真实 `pnpm pack` 打包 packages/cli；
 * 2. 校验无 `workspace:` 引用、无 49MB `tree-sitter-wasms` 依赖、仅含 `web-tree-sitter` 运行时依赖；
 * 3. 校验 4 个裁剪后的 .wasm 语法器与 12 个 .scm 查询文件完整打入；
 * 4. 在脱离 Monorepo 的孤立临时目录解压并真机运行 TS/Python/Go 三语言 `diffsonar check --json`。
 */
function main() {
  const outDir = mkdtempSync(join(tmpdir(), 'diffsonar-pack-check-'));
  const pnpmCmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

  try {
    execFileSync(pnpmCmd, ['pack', '--pack-destination', outDir], {
      cwd: CLI_PKG_DIR,
      stdio: 'pipe',
      shell: process.platform === 'win32',
    });

    const created = readdirSync(outDir).find((f) => f.endsWith('.tgz'));
    if (!created) {
      throw new Error('未在临时目录找到 diffsonar 的打包产物');
    }

    const tarballPath = join(outDir, created);
    const tarballSizeKb = Math.round(statSync(tarballPath).size / 1024);
    const pkgJsonRaw = execFileSync('tar', ['-xOzf', tarballPath, 'package/package.json'], {
      encoding: 'utf8',
    });

    if (pkgJsonRaw.includes('workspace:')) {
      throw new Error('diffsonar 打包产物仍残留 workspace: 协议，无法发布到 npm');
    }

    const parsed = JSON.parse(pkgJsonRaw);
    const depNames = Object.keys(parsed.dependencies ?? {});
    if (depNames.includes('tree-sitter-wasms')) {
      throw new Error('diffsonar 发布包不应依赖 49MB 的 tree-sitter-wasms');
    }
    if (depNames.length !== 1 || depNames[0] !== 'web-tree-sitter') {
      throw new Error(
        `diffsonar 预期仅含 web-tree-sitter 单一运行时依赖，实际为: ${depNames.join(', ')}`,
      );
    }

    const entries = execFileSync('tar', ['-tzf', tarballPath], { encoding: 'utf8' })
      .split(/\r?\n/)
      .filter(Boolean);
    const entrySet = new Set(entries);

    for (const required of ['package/dist/bin.js', 'package/dist/index.js', ...REQUIRED_GRAMMARS]) {
      if (!entrySet.has(required)) {
        throw new Error(`diffsonar tarball 缺少必需文件: ${required}`);
      }
    }
    for (const lang of REQUIRED_QUERY_DIRS) {
      for (const qFile of REQUIRED_QUERY_FILES) {
        const expected = `package/dist/queries/${lang}/${qFile}`;
        if (!entrySet.has(expected)) {
          throw new Error(`diffsonar tarball 缺少查询文件: ${expected}`);
        }
      }
    }

    // 在完全脱离 Monorepo 的孤立目录解压并验证真机独立运行（TS + Python + Go）
    const isolatedRoot = join(outDir, 'isolated');
    mkdirSync(isolatedRoot, { recursive: true });
    execFileSync('tar', ['-xzf', tarballPath, '-C', isolatedRoot], { stdio: 'pipe' });

    const pkgRequire = createRequire(join(CLI_PKG_DIR, 'package.json'));
    const webTreeSitterDir = dirname(pkgRequire.resolve('web-tree-sitter'));
    const isolatedNodeModules = join(isolatedRoot, 'package', 'node_modules', 'web-tree-sitter');
    mkdirSync(dirname(isolatedNodeModules), { recursive: true });
    cpSync(webTreeSitterDir, isolatedNodeModules, { recursive: true });

    const sampleRepo = join(outDir, 'sample-repo');
    mkdirSync(sampleRepo, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: sampleRepo, stdio: 'pipe' });
    execFileSync('git', ['config', 'user.email', 'pack@diffsonar.local'], {
      cwd: sampleRepo,
      stdio: 'pipe',
    });
    execFileSync('git', ['config', 'user.name', 'Pack Check'], { cwd: sampleRepo, stdio: 'pipe' });
    writeFileSync(join(sampleRepo, 'app.ts'), 'export function run() { return 1; }\n', 'utf8');
    writeFileSync(join(sampleRepo, 'worker.py'), 'def work():\n    return 1\n', 'utf8');
    writeFileSync(
      join(sampleRepo, 'svc.go'),
      'package svc\n\nfunc Run() error { return nil }\n',
      'utf8',
    );
    execFileSync('git', ['add', '.'], { cwd: sampleRepo, stdio: 'pipe' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: sampleRepo, stdio: 'pipe' });

    writeFileSync(
      join(sampleRepo, 'app.ts'),
      'export function run() { try { return 1; } catch (e) {} }\n',
      'utf8',
    );
    writeFileSync(
      join(sampleRepo, 'worker.py'),
      'def work():\n    raise NotImplementedError("todo")\n',
      'utf8',
    );
    writeFileSync(
      join(sampleRepo, 'svc.go'),
      'package svc\n\nfunc Run(err error) error {\n\tif err != nil {}\n\treturn nil\n}\n',
      'utf8',
    );

    const binPath = join(isolatedRoot, 'package', 'dist', 'bin.js');
    const jsonOutput = execFileSync(
      process.execPath,
      [binPath, 'check', '--json', '--cwd', sampleRepo],
      {
        encoding: 'utf8',
      },
    );
    const report = JSON.parse(jsonOutput);
    const detectedFiles = new Set(report.risks.map((r) => r.filePath));
    if (
      !detectedFiles.has('app.ts') ||
      !detectedFiles.has('worker.py') ||
      !detectedFiles.has('svc.go')
    ) {
      throw new Error(
        `孤立单包 E2E 未同时检出 TS/Python/Go 风险，实际命中文件: ${[...detectedFiles].join(', ')}`,
      );
    }

    process.stdout.write(
      `[pack:check] OK ${parsed.name}@${parsed.version} (${entries.length} files, ${tarballSizeKb} KB gzip, deps: [${depNames.join(', ')}], isolated TS+Py+Go E2E: ${report.risks.length} risks)\n`,
    );
  } finally {
    rmSync(outDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

main();
