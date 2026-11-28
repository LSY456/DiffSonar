import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import type { DiffHunk, FileSemanticDiff } from '../contracts/review-report.js';

export interface RevertUndoEntry {
  readonly id: string;
  readonly filePath: string;
  readonly existedBefore: boolean;
  readonly previousContent?: string;
  readonly description: string;
  readonly createdAt: string;
}

export class RevertUndoStack {
  private readonly entries: RevertUndoEntry[] = [];

  push(entry: RevertUndoEntry): void {
    this.entries.push(entry);
    if (this.entries.length > 50) {
      this.entries.shift();
    }
  }

  peek(): RevertUndoEntry | undefined {
    return this.entries[this.entries.length - 1];
  }

  size(): number {
    return this.entries.length;
  }

  async undoLast(repoRoot: string): Promise<RevertUndoEntry | undefined> {
    const entry = this.entries.pop();
    if (!entry) {
      return undefined;
    }
    const targetPath = assertInsideRepo(repoRoot, entry.filePath);
    if (!entry.existedBefore) {
      await rm(targetPath, { force: true });
    } else if (entry.previousContent !== undefined) {
      await mkdir(dirname(targetPath), { recursive: true });
      await writeFile(targetPath, entry.previousContent, 'utf8');
    }
    return entry;
  }
}

export function assertInsideRepo(repoRoot: string, filePath: string): string {
  const rootAbs = resolve(repoRoot);
  const targetAbs = resolve(rootAbs, filePath);
  const rel = relative(rootAbs, targetAbs);
  if (rel.startsWith('..') || rel.includes('..\\') || rel.includes('../') || rel === '') {
    throw new Error(`Security error: path "${filePath}" escapes repository root.`);
  }
  return targetAbs;
}

export function buildUnifiedPatchForHunks(
  filePath: string,
  previousPath: string | undefined,
  hunks: readonly DiffHunk[],
): string {
  const oldPath = previousPath ?? filePath;
  const parts: string[] = [
    `diff --git a/${oldPath} b/${filePath}`,
    `--- a/${oldPath}`,
    `+++ b/${filePath}`,
  ];
  for (const hunk of hunks) {
    parts.push(hunk.header);
    for (const line of hunk.lines) {
      parts.push(line);
    }
  }
  return `${parts.join('\n')}\n`;
}

async function applyPatchViaStdin(repoRoot: string, patchText: string): Promise<void> {
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const child = spawn('git', ['apply', '--reverse', '--unidiff-zero', '-'], {
      cwd: repoRoot,
      windowsHide: true,
    });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => rejectPromise(err));
    child.on('close', (code) => {
      if (code === 0) {
        resolvePromise();
      } else {
        rejectPromise(new Error(`git apply --reverse failed (exit ${code}): ${stderr.trim()}`));
      }
    });
    child.stdin.write(patchText, 'utf8');
    child.stdin.end();
  });
}

export interface RevertHunksOptions {
  repoRoot: string;
  fileDiff: FileSemanticDiff;
  hunkIds: readonly string[];
  description?: string;
  undoStack?: RevertUndoStack;
}

export interface RevertHunksResult {
  filePath: string;
  revertedHunkCount: number;
  undoEntry: RevertUndoEntry;
}

/**
 * Safely reverts one or more hunks of a file in the working tree while recording
 * an in-memory snapshot onto the RevertUndoStack for instant undo.
 */
export async function revertHunks(options: RevertHunksOptions): Promise<RevertHunksResult> {
  const targetAbs = assertInsideRepo(options.repoRoot, options.fileDiff.filePath);
  const selectedIds = new Set(options.hunkIds);
  const selectedHunks = options.fileDiff.hunks.filter((h) => selectedIds.has(h.id));

  if (selectedHunks.length === 0) {
    throw new Error(`No matching hunks found for "${options.fileDiff.filePath}".`);
  }

  let existedBefore = true;
  let previousContent: string | undefined;
  try {
    previousContent = await readFile(targetAbs, 'utf8');
  } catch {
    existedBefore = false;
  }

  const undoEntry: RevertUndoEntry = {
    id: `undo_${randomBytes(6).toString('hex')}`,
    filePath: options.fileDiff.filePath,
    existedBefore,
    previousContent,
    description:
      options.description ??
      `Revert ${selectedHunks.length} hunk(s) in ${options.fileDiff.filePath}`,
    createdAt: new Date().toISOString(),
  };

  if (
    options.fileDiff.status === 'added' &&
    selectedHunks.length === options.fileDiff.hunks.length
  ) {
    await rm(targetAbs, { force: true });
  } else {
    const patch = buildUnifiedPatchForHunks(
      options.fileDiff.filePath,
      options.fileDiff.previousPath,
      selectedHunks,
    );
    await applyPatchViaStdin(options.repoRoot, patch);
  }

  options.undoStack?.push(undoEntry);

  return {
    filePath: options.fileDiff.filePath,
    revertedHunkCount: selectedHunks.length,
    undoEntry,
  };
}
