import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runGit } from '@diffsonar/core';
import { describe, expect, it } from 'vitest';
import { HOOK_BLOCK_END, HOOK_BLOCK_START, resolveHooksDir, runCli } from '../src/index.js';

async function initTempRepo(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'diffsonar-hook-'));
  await runGit(dir, ['init', '-b', 'main']);
  await runGit(dir, ['config', 'user.name', 'DiffSonar Test']);
  await runGit(dir, ['config', 'user.email', 'test@diffsonar.local']);
  return dir;
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function execHookCli(
  args: readonly string[],
  cwd: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = '';
  let stderr = '';
  const code = await runCli(
    args,
    {
      stdout: (t) => {
        stdout += t;
      },
      stderr: (t) => {
        stderr += t;
      },
    },
    cwd,
  );
  return { code, stdout, stderr };
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe('diffsonar hook command (real Git repo)', () => {
  it('supports status -> install -> status -> idempotent reinstall -> uninstall removing empty hook file', async () => {
    const repoDir = await initTempRepo();
    try {
      const hooksDir = await resolveHooksDir(repoDir);
      const hookPath = join(hooksDir, 'pre-commit');

      // 1. Initial status: not installed
      const statusBefore = await execHookCli(['hook', 'status', '--cwd', repoDir], repoDir);
      expect(statusBefore.code).toBe(0);
      expect(statusBefore.stderr).toBe('');
      expect(statusBefore.stdout).toContain('not installed');

      // 2. Install pre-commit hook
      const install1 = await execHookCli(['hook', 'install', '--cwd', repoDir], repoDir);
      expect(install1.code).toBe(0);
      expect(install1.stderr).toBe('');
      expect(await fileExists(hookPath)).toBe(true);

      // 3. Status after install: installed
      const statusAfter = await execHookCli(['hook', 'status', '--cwd', repoDir], repoDir);
      expect(statusAfter.code).toBe(0);
      expect(statusAfter.stdout).toContain('installed');
      expect(statusAfter.stdout).not.toContain('not installed');

      // 4. Re-install is idempotent (marker appears exactly once)
      const install2 = await execHookCli(['hook', 'install', '--cwd', repoDir], repoDir);
      expect(install2.code).toBe(0);
      const content = await readFile(hookPath, 'utf8');
      expect(countOccurrences(content, HOOK_BLOCK_START)).toBe(1);
      expect(countOccurrences(content, HOOK_BLOCK_END)).toBe(1);
      expect(content).toContain('diffsonar check --staged --fail-on high');

      // 5. Uninstall deletes the file when only shebang + managed block existed
      const uninstall = await execHookCli(['hook', 'uninstall', '--cwd', repoDir], repoDir);
      expect(uninstall.code).toBe(0);
      expect(uninstall.stderr).toBe('');
      expect(await fileExists(hookPath)).toBe(false);
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });

  it('preserves existing user pre-commit script on install and uninstall', async () => {
    const repoDir = await initTempRepo();
    try {
      const hooksDir = await resolveHooksDir(repoDir);
      await mkdir(hooksDir, { recursive: true });
      const hookPath = join(hooksDir, 'pre-commit');
      const userScript = '#!/bin/sh\necho "running user hook"\nnpm test\n';
      await writeFile(hookPath, userScript, 'utf8');

      // Install appends managed block without destroying user commands
      const installRes = await execHookCli(['hook', 'install', '--cwd', repoDir], repoDir);
      expect(installRes.code).toBe(0);
      const afterInstall = await readFile(hookPath, 'utf8');
      expect(afterInstall).toContain('echo "running user hook"');
      expect(afterInstall).toContain('npm test');
      expect(afterInstall).toContain(HOOK_BLOCK_START);
      expect(afterInstall).toContain(HOOK_BLOCK_END);

      // Uninstall removes only the managed block and keeps user script intact
      const uninstallRes = await execHookCli(['hook', 'uninstall', '--cwd', repoDir], repoDir);
      expect(uninstallRes.code).toBe(0);
      expect(await fileExists(hookPath)).toBe(true);
      const afterUninstall = await readFile(hookPath, 'utf8');
      expect(afterUninstall).not.toContain(HOOK_BLOCK_START);
      expect(afterUninstall).not.toContain(HOOK_BLOCK_END);
      expect(afterUninstall).toContain('#!/bin/sh');
      expect(afterUninstall).toContain('echo "running user hook"');
      expect(afterUninstall).toContain('npm test');
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });

  it('installs pre-push hook with custom --fail-on and --cmd', async () => {
    const repoDir = await initTempRepo();
    try {
      const hooksDir = await resolveHooksDir(repoDir);
      const prePushPath = join(hooksDir, 'pre-push');

      const res = await execHookCli(
        [
          'hook',
          'install',
          '--hook',
          'pre-push',
          '--fail-on',
          'critical',
          '--cmd',
          'echo custom',
          '--cwd',
          repoDir,
        ],
        repoDir,
      );
      expect(res.code).toBe(0);
      expect(res.stderr).toBe('');
      expect(res.stdout).toContain('pre-push');
      expect(res.stdout).toContain('critical');

      const content = await readFile(prePushPath, 'utf8');
      expect(content).toContain('#!/bin/sh');
      expect(content).toContain(HOOK_BLOCK_START);
      expect(content).toContain('echo custom');
      expect(content).toContain(HOOK_BLOCK_END);
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });

  it('respects git config core.hooksPath (.husky) for resolveHooksDir, install, and uninstall', async () => {
    const repoDir = await initTempRepo();
    try {
      await runGit(repoDir, ['config', 'core.hooksPath', '.husky']);

      const hooksDir = await resolveHooksDir(repoDir);
      expect(resolve(hooksDir)).toBe(resolve(repoDir, '.husky'));

      const huskyPreCommit = join(repoDir, '.husky', 'pre-commit');
      const installRes = await execHookCli(['hook', 'install', '--cwd', repoDir], repoDir);
      expect(installRes.code).toBe(0);
      expect(await fileExists(huskyPreCommit)).toBe(true);

      const content = await readFile(huskyPreCommit, 'utf8');
      expect(content).toContain(HOOK_BLOCK_START);
      expect(content).toContain(HOOK_BLOCK_END);

      const uninstallRes = await execHookCli(['hook', 'uninstall', '--cwd', repoDir], repoDir);
      expect(uninstallRes.code).toBe(0);
      expect(await fileExists(huskyPreCommit)).toBe(false);
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });
});
