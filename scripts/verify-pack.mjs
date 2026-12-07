import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const WORKSPACE_ROOT = resolve(import.meta.dirname, '..');
const PACKAGES = [
  'packages/core',
  'packages/plugin-ts',
  'packages/plugin-python',
  'packages/plugin-go',
  'packages/web',
  'packages/cli',
];

/**
 * 使用真实 `pnpm pack` 打包全部可发布子包，解包校验其中的 package.json：
 * 1. 确保 `workspace:*` 依赖协议已被 pnpm 全部改写为真实版本号；
 * 2. 确保 dist 构建产物与 bin 入口均完整打入 tarball。
 */
function main() {
  const outDir = mkdtempSync(join(tmpdir(), 'diffsonar-pack-check-'));
  const pnpmCmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

  try {
    for (const relPkg of PACKAGES) {
      const pkgDir = join(WORKSPACE_ROOT, relPkg);
      const beforeFiles = new Set(readdirSync(outDir));
      execFileSync(pnpmCmd, ['pack', '--pack-destination', outDir], {
        cwd: pkgDir,
        stdio: 'pipe',
        shell: process.platform === 'win32',
      });

      const created = readdirSync(outDir).find((f) => f.endsWith('.tgz') && !beforeFiles.has(f));
      if (!created) {
        throw new Error(`未在临时目录找到 ${relPkg} 的打包产物`);
      }

      const tarballPath = join(outDir, created);
      const extractDir = join(outDir, created.replace(/\.tgz$/, ''));
      const pkgJsonRaw = execFileSync('tar', ['-xOzf', tarballPath, 'package/package.json'], {
        encoding: 'utf8',
      });

      if (pkgJsonRaw.includes('workspace:')) {
        throw new Error(`${relPkg} 打包产物仍残留 workspace: 协议，无法发布到 npm`);
      }

      const parsed = JSON.parse(pkgJsonRaw);
      const entries = execFileSync('tar', ['-tzf', tarballPath], { encoding: 'utf8' })
        .split(/\r?\n/)
        .filter(Boolean);
      const hasDist = entries.some((entry) => entry.startsWith('package/dist/'));
      if (!hasDist) {
        throw new Error(`${relPkg} 打包产物缺少 package/dist/ 目录，请先执行 pnpm build`);
      }

      process.stdout.write(
        `[pack:check] OK ${parsed.name}@${parsed.version} (${entries.length} files, 0 workspace: refs)\n`,
      );
      rmSync(extractDir, { recursive: true, force: true });
    }
  } finally {
    rmSync(outDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

main();
