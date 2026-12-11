import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DiskAstIndexCache, type SerializedFileAstIndex } from '../src/blast/ast-cache.js';
import {
  stripJsonCommentsAndTrailingCommas,
  WorkspaceModuleResolver,
} from '../src/blast/workspace-resolver.js';
import { runGit } from '../src/git/adapter.js';

function createSampleAstIndex(symbolName: string): SerializedFileAstIndex {
  return {
    callLines: { [symbolName]: [10, 24] },
    importLines: { [symbolName]: [1] },
    identifierLines: { [symbolName]: [1, 10, 24] },
    imports: [
      {
        localName: symbolName,
        importedName: symbolName,
        specifier: '@acme/core/billing',
        isNamespace: false,
        pythonDots: 0,
      },
    ],
    goImports: [
      {
        alias: 'auth',
        importPath: 'github.com/acme/platform/internal/auth',
        isDot: false,
      },
    ],
  };
}

describe('Phase C1: stripJsonCommentsAndTrailingCommas', () => {
  it('strips line comments, block comments, and trailing commas while preserving URLs in strings', () => {
    const raw = `{
      // 顶部行注释
      "homepage": "https://example.com/docs//v1",
      "note": "keep /* block */ and \\"//quoted\\", }",
      /* 多行
         块注释 */
      "compilerOptions": {
        "baseUrl": ".", // 行尾注释
        "paths": {
          "@/*": ["src/*",], // 数组尾逗号
        }, /* 对象尾逗号前的块注释 */
      },
    }`;

    const stripped = stripJsonCommentsAndTrailingCommas(raw);
    const parsed = JSON.parse(stripped) as {
      homepage: string;
      note: string;
      compilerOptions: {
        baseUrl: string;
        paths: Record<string, string[]>;
      };
    };

    expect(parsed.homepage).toBe('https://example.com/docs//v1');
    expect(parsed.note).toBe('keep /* block */ and "//quoted", }');
    expect(parsed.compilerOptions.baseUrl).toBe('.');
    expect(parsed.compilerOptions.paths['@/*']).toEqual(['src/*']);
  });
});

describe('Phase C1: WorkspaceModuleResolver', () => {
  it('resolves tsconfig extends, baseUrl, exact/wildcard paths and filters escaping paths', async () => {
    const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-tsconfig-'));
    try {
      await mkdir(join(repoDir, 'packages/web/src/pages'), { recursive: true });
      await writeFile(
        join(repoDir, 'tsconfig.base.json'),
        `{
          // 根配置
          "compilerOptions": {
            "baseUrl": ".",
            "paths": {
              "@core": ["packages/core/src/index"],
              "@/*": ["packages/web/src/*"],
              "@/components/*": ["packages/ui/src/components/*"],
              "@escape/*": ["../../outside/*"],
            },
          },
        }`,
        'utf8',
      );
      await writeFile(
        join(repoDir, 'packages/web/tsconfig.json'),
        `{
          "extends": "../../tsconfig.base.json",
          "compilerOptions": {
            "paths": {
              "@local/*": ["src/local/*"],
            },
          },
        }`,
        'utf8',
      );

      const resolver = new WorkspaceModuleResolver(repoDir);

      // 精确键匹配（使用反斜杠验证 Windows 路径兼容）
      const exact = await resolver.resolveTsConfigCandidates(
        'packages\\web\\src\\pages\\home.ts',
        '@core',
      );
      expect(exact[0]).toBe('packages/core/src/index');

      // 前缀更长的通配符 @/components/* 应优先于 @/*
      const specific = await resolver.resolveTsConfigCandidates(
        'packages/web/src/pages/home.ts',
        '@/components/Button',
      );
      expect(specific[0]).toBe('packages/ui/src/components/Button');
      expect(specific).toContain('packages/web/src/components/Button');

      // 子 tsconfig 覆盖的别名基于合并后的 baseUrl（仓库根）或本地目录解析
      const localAlias = await resolver.resolveTsConfigCandidates(
        'packages/web/src/pages/home.ts',
        '@local/helper',
      );
      expect(localAlias).toContain('src/local/helper');

      // 逃逸出 repoRoot 的路径必须被过滤
      const escaped = await resolver.resolveTsConfigCandidates(
        'packages/web/src/pages/home.ts',
        '@escape/secret',
      );
      expect(escaped.every((item) => !item.startsWith('..'))).toBe(true);
      expect(escaped).not.toContain('../../outside/secret');
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });

  it('resolves Monorepo pnpm-workspace packages with src priority and subpath exports', async () => {
    const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-workspace-'));
    try {
      await mkdir(join(repoDir, 'packages/core/src'), { recursive: true });
      await mkdir(join(repoDir, 'packages/utils/src'), { recursive: true });

      await writeFile(
        join(repoDir, 'pnpm-workspace.yaml'),
        `packages:\n  - 'packages/*'\n`,
        'utf8',
      );
      await writeFile(
        join(repoDir, 'packages/core/package.json'),
        JSON.stringify(
          {
            name: '@acme/core',
            main: './dist/index.js',
            exports: {
              '.': {
                import: './dist/index.js',
                types: './dist/index.d.ts',
              },
              './billing': './dist/billing.js',
            },
          },
          null,
          2,
        ),
        'utf8',
      );
      await writeFile(
        join(repoDir, 'packages/utils/package.json'),
        JSON.stringify({ name: 'acme-utils', main: './dist/main.js' }, null, 2),
        'utf8',
      );

      const resolver = new WorkspaceModuleResolver(repoDir);

      // 根导入优先命中 src/index
      const rootCandidates = await resolver.resolveWorkspacePackageCandidates('@acme/core');
      expect(rootCandidates[0]).toBe('packages/core/src/index');
      expect(rootCandidates).toContain('packages/core/dist/index');

      // 子路径导入优先命中 src/billing
      const billingCandidates =
        await resolver.resolveWorkspacePackageCandidates('@acme/core/billing');
      expect(billingCandidates[0]).toBe('packages/core/src/billing');
      expect(billingCandidates).toContain('packages/core/dist/billing');

      // 非 scoped 包
      const utilsCandidates = await resolver.resolveWorkspacePackageCandidates('acme-utils');
      expect(utilsCandidates[0]).toBe('packages/utils/src/main');

      // 未知外部包返回空数组
      const external = await resolver.resolveWorkspacePackageCandidates('lodash');
      expect(external).toEqual([]);
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });

  it('resolves Go go.mod root/subdir imports and returns null for stdlib or third-party packages', async () => {
    const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-gomod-'));
    try {
      await mkdir(join(repoDir, 'cmd/server'), { recursive: true });
      await mkdir(join(repoDir, 'services/billing/pkg/invoice'), { recursive: true });

      await writeFile(
        join(repoDir, 'go.mod'),
        `// root module\nmodule github.com/acme/platform\n\ngo 1.22\n`,
        'utf8',
      );
      await writeFile(
        join(repoDir, 'services/billing/go.mod'),
        `module github.com/acme/billing\n\ngo 1.22\n`,
        'utf8',
      );

      const resolver = new WorkspaceModuleResolver(repoDir);

      // 根模块自身 -> '.'
      expect(
        await resolver.resolveGoImportToDir('cmd/server/main.go', 'github.com/acme/platform'),
      ).toBe('.');

      // 根模块子目录 -> POSIX 相对目录
      expect(
        await resolver.resolveGoImportToDir(
          'cmd/server/main.go',
          'github.com/acme/platform/internal/auth',
        ),
      ).toBe('internal/auth');

      // 标准库与第三方包 -> null
      expect(await resolver.resolveGoImportToDir('cmd/server/main.go', 'fmt')).toBeNull();
      expect(
        await resolver.resolveGoImportToDir('cmd/server/main.go', 'github.com/gin-gonic/gin'),
      ).toBeNull();

      // 子目录独立 go.mod
      expect(
        await resolver.resolveGoImportToDir(
          'services/billing/pkg/invoice/calc.go',
          'github.com/acme/billing',
        ),
      ).toBe('services/billing');
      expect(
        await resolver.resolveGoImportToDir(
          'services/billing/pkg/invoice/calc.go',
          'github.com/acme/billing/pkg/tax',
        ),
      ).toBe('services/billing/pkg/tax');
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });
});

describe('Phase C1: DiskAstIndexCache', () => {
  it('stores cache inside git-common-dir without dirtying git status, reloads hits, invalidates on stat change, and evicts LRU', async () => {
    const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-ast-cache-'));
    try {
      await runGit(repoDir, ['init', '-b', 'main']);
      await runGit(repoDir, ['config', 'user.name', 'Test']);
      await runGit(repoDir, ['config', 'user.email', 'test@local']);

      await writeFile(join(repoDir, 'index.ts'), 'export const x = 1;\n', 'utf8');
      await runGit(repoDir, ['add', '-A']);
      await runGit(repoDir, ['commit', '-m', 'chore: init']);

      // 1. 首次写入并落盘
      const cache1 = await DiskAstIndexCache.open(repoDir, { maxEntries: 2 });
      const idxA = createSampleAstIndex('alpha');
      const idxB = createSampleAstIndex('beta');
      cache1.set('src\\a.ts', 1000, 120, 'typescript', idxA);
      cache1.set('src/b.ts', 2000, 240, 'typescript', idxB);
      await cache1.flush();

      // 验证缓存文件位于 .git/diffsonar-ast-cache.json 且工作区完全干净
      const cacheFilePath = join(repoDir, '.git', 'diffsonar-ast-cache.json');
      await expect(access(cacheFilePath)).resolves.toBeUndefined();
      const gitStatus = await runGit(repoDir, ['status', '--short']);
      expect(gitStatus.stdout.trim()).toBe('');

      // 2. 二次打开命中缓存，且 mtimeMs / size / pluginId 变更时自动失效
      const cache2 = await DiskAstIndexCache.open(repoDir, { maxEntries: 2 });
      expect(cache2.get('src/a.ts', 1000, 120, 'typescript')).toEqual(idxA);
      expect(cache2.get('src/a.ts', 1001, 120, 'typescript')).toBeUndefined();
      expect(cache2.get('src/a.ts', 1000, 121, 'typescript')).toBeUndefined();
      expect(cache2.get('src/a.ts', 1000, 120, 'python')).toBeUndefined();

      // 3. 刚访问过 src/a.ts（更新了 lastAccess），再写入 src/c.ts 触发 maxEntries=2 的 LRU 淘汰
      //    预期 src/b.ts 被淘汰，src/a.ts 与 src/c.ts 保留
      const idxC = createSampleAstIndex('gamma');
      cache2.set('src/c.ts', 3000, 360, 'typescript', idxC);
      await cache2.flush();

      const cache3 = await DiskAstIndexCache.open(repoDir, { maxEntries: 2 });
      expect(cache3.get('src/a.ts', 1000, 120, 'typescript')).toEqual(idxA);
      expect(cache3.get('src/b.ts', 2000, 240, 'typescript')).toBeUndefined();
      expect(cache3.get('src/c.ts', 3000, 360, 'typescript')).toEqual(idxC);
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });

  it('degrades to no-op when disabled or opened outside a git repository', async () => {
    const nonGitDir = await mkdtemp(join(tmpdir(), 'diffsonar-nongit-'));
    try {
      const noGitCache = await DiskAstIndexCache.open(nonGitDir);
      noGitCache.set('a.ts', 1, 10, 'typescript', createSampleAstIndex('foo'));
      expect(noGitCache.get('a.ts', 1, 10, 'typescript')).toBeUndefined();
      await expect(noGitCache.flush()).resolves.toBeUndefined();

      const disabledCache = await DiskAstIndexCache.open(nonGitDir, { enabled: false });
      disabledCache.set('a.ts', 1, 10, 'typescript', createSampleAstIndex('foo'));
      expect(disabledCache.get('a.ts', 1, 10, 'typescript')).toBeUndefined();
      await expect(disabledCache.flush()).resolves.toBeUndefined();
    } finally {
      await rm(nonGitDir, { recursive: true, force: true });
    }
  });
});
