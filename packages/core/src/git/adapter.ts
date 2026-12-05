import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { DiffTarget, RawFileDiff } from '../contracts/review-report.js';
import { createFullFileAddedHunk, normalizeGitPath, parseUnifiedDiff } from './diff-parser.js';

const execFileAsync = promisify(execFile);

const MAX_GIT_BUFFER_BYTES = 32 * 1024 * 1024;
const MAX_SOURCE_FILE_BYTES = 1024 * 1024;

export interface GitCommandResult {
  stdout: string;
  stderr: string;
}

/**
 * Executes git safely using argv array form (never shell string interpolation).
 */
export async function runGit(cwd: string, args: readonly string[]): Promise<GitCommandResult> {
  const { stdout, stderr } = await execFileAsync('git', [...args], {
    cwd,
    maxBuffer: MAX_GIT_BUFFER_BYTES,
    windowsHide: true,
  });
  return { stdout, stderr };
}

export async function resolveRepoRoot(cwd: string): Promise<string> {
  const { stdout } = await runGit(cwd, ['rev-parse', '--show-toplevel']);
  return stdout.trim();
}

async function hasHeadCommit(repoRoot: string): Promise<boolean> {
  try {
    await runGit(repoRoot, ['rev-parse', '--verify', 'HEAD']);
    return true;
  } catch {
    return false;
  }
}

async function readGitObject(repoRoot: string, spec: string): Promise<string | undefined> {
  try {
    const { stdout } = await runGit(repoRoot, ['show', spec]);
    if (Buffer.byteLength(stdout, 'utf8') > MAX_SOURCE_FILE_BYTES) {
      return undefined;
    }
    return stdout;
  } catch {
    return undefined;
  }
}

async function readWorkingFile(
  repoRoot: string,
  relativePath: string,
): Promise<string | undefined> {
  try {
    const fullPath = join(repoRoot, relativePath);
    const info = await stat(fullPath);
    if (!info.isFile() || info.size > MAX_SOURCE_FILE_BYTES) {
      return undefined;
    }
    const buf = await readFile(fullPath);
    // Reject obvious binary files containing NUL bytes in prefix
    const probeLen = Math.min(buf.length, 8192);
    for (let i = 0; i < probeLen; i += 1) {
      if (buf[i] === 0) {
        return undefined;
      }
    }
    return buf.toString('utf8');
  } catch {
    return undefined;
  }
}

async function listUntrackedFiles(repoRoot: string): Promise<string[]> {
  try {
    const { stdout } = await runGit(repoRoot, ['ls-files', '--others', '--exclude-standard', '-z']);
    if (!stdout) {
      return [];
    }
    return (
      stdout
        .split('\0')
        .map((p) => normalizeGitPath(p.trim()))
        // 始终排除 DiffSonar 自身生成的本地会话与提示词目录，避免污染用户仓库 Diff
        .filter((p) => p.length > 0 && !p.startsWith('.diffsonar/'))
    );
  } catch {
    return [];
  }
}

const GIT_EMPTY_TREE_SHA = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

async function refExists(repoRoot: string, ref: string): Promise<boolean> {
  try {
    await runGit(repoRoot, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

export async function collectRawDiffs(
  repoRoot: string,
  target: DiffTarget,
): Promise<RawFileDiff[]> {
  const headExists = await hasHeadCommit(repoRoot);
  let diffStdout = '';
  let effectiveRangeBase = target.baseRef ?? 'HEAD~1';

  if (target.mode === 'staged') {
    const args = ['diff', '--cached', '--unified=3', '--no-color', '-M'];
    diffStdout = (await runGit(repoRoot, args)).stdout;
  } else if (target.mode === 'range') {
    const headRef = target.headRef ?? 'HEAD';
    // 单提交仓库（例如刚初始化的仓库或 --demo 沙盒）不存在 HEAD~1，自动回退到空树对比首个提交
    if (effectiveRangeBase === 'HEAD~1' && !(await refExists(repoRoot, 'HEAD~1'))) {
      if (!headExists) {
        return [];
      }
      effectiveRangeBase = GIT_EMPTY_TREE_SHA;
    }

    if (effectiveRangeBase === GIT_EMPTY_TREE_SHA) {
      diffStdout = (
        await runGit(repoRoot, [
          'diff',
          '--unified=3',
          '--no-color',
          '-M',
          effectiveRangeBase,
          headRef,
        ])
      ).stdout;
    } else {
      const rangeSpec = `${effectiveRangeBase}...${headRef}`;
      try {
        diffStdout = (
          await runGit(repoRoot, ['diff', '--unified=3', '--no-color', '-M', rangeSpec])
        ).stdout;
      } catch {
        diffStdout = (
          await runGit(repoRoot, [
            'diff',
            '--unified=3',
            '--no-color',
            '-M',
            `${effectiveRangeBase}..${headRef}`,
          ])
        ).stdout;
      }
    }
  } else {
    // Working mode: compare working tree against HEAD (or index if repo has no commits yet)
    const args = headExists
      ? ['diff', 'HEAD', '--unified=3', '--no-color', '-M']
      : ['diff', '--unified=3', '--no-color', '-M'];
    diffStdout = (await runGit(repoRoot, args)).stdout;
  }

  const parsedFiles = parseUnifiedDiff(diffStdout);
  const seenPaths = new Set(parsedFiles.map((f) => f.filePath));

  // Hydrate before/after file snapshots for AST parsing
  await Promise.all(
    parsedFiles.map(async (file) => {
      if (file.isBinary) {
        return;
      }
      const oldPath = file.previousPath ?? file.filePath;

      if (target.mode === 'staged') {
        if (file.status !== 'added' && headExists) {
          file.beforeContent = await readGitObject(repoRoot, `HEAD:${oldPath}`);
        }
        if (file.status !== 'deleted') {
          file.afterContent = await readGitObject(repoRoot, `:${file.filePath}`);
        }
      } else if (target.mode === 'range') {
        const headRef = target.headRef ?? 'HEAD';
        if (file.status !== 'added' && effectiveRangeBase !== GIT_EMPTY_TREE_SHA) {
          file.beforeContent = await readGitObject(repoRoot, `${effectiveRangeBase}:${oldPath}`);
        }
        if (file.status !== 'deleted') {
          file.afterContent = await readGitObject(repoRoot, `${headRef}:${file.filePath}`);
        }
      } else {
        if (file.status !== 'added' && headExists) {
          file.beforeContent = await readGitObject(repoRoot, `HEAD:${oldPath}`);
        }
        if (file.status !== 'deleted') {
          file.afterContent = await readWorkingFile(repoRoot, file.filePath);
        }
      }
    }),
  );

  // Include untracked newly created files in working mode (common during AI coding sessions)
  if (target.mode === 'working') {
    const untracked = await listUntrackedFiles(repoRoot);
    for (const filePath of untracked) {
      if (seenPaths.has(filePath)) {
        continue;
      }
      const content = await readWorkingFile(repoRoot, filePath);
      if (content === undefined) {
        continue;
      }
      parsedFiles.push({
        filePath,
        status: 'added',
        isBinary: false,
        afterContent: content,
        hunks: createFullFileAddedHunk(filePath, content),
      });
    }
  }

  return parsedFiles;
}
