import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeRepository,
  assertInsideRepo,
  LanguageRegistry,
  RevertUndoStack,
  revertHunks,
  runGit,
} from '../src/index.js';

describe('Safe Hunk Revert & UndoStack', () => {
  it('blocks path traversal outside repository root', () => {
    expect(() => assertInsideRepo('/tmp/my-repo', '../outside.txt')).toThrow(/escapes repository/);
  });

  it('reverts a single hunk while preserving another hunk and supports instant undo', async () => {
    const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-revert-'));
    try {
      await runGit(repoDir, ['init', '-b', 'main']);
      await runGit(repoDir, ['config', 'user.name', 'Test']);
      await runGit(repoDir, ['config', 'user.email', 'test@local']);

      const originalLines = [
        'line 1: alpha',
        'line 2',
        'line 3',
        'line 4',
        'line 5',
        'line 6',
        'line 7',
        'line 8',
        'line 9',
        'line 10: omega',
      ].join('\n');

      const filePath = join(repoDir, 'notes.txt');
      await writeFile(filePath, `${originalLines}\n`, 'utf8');
      await runGit(repoDir, ['add', '-A']);
      await runGit(repoDir, ['commit', '-m', 'chore: init']);

      // Modify both top and bottom so git produces 2 distinct hunks
      const modified = originalLines
        .replace('line 1: alpha', 'line 1: ALPHA_EDITED')
        .replace('line 10: omega', 'line 10: OMEGA_EDITED');
      await writeFile(filePath, `${modified}\n`, 'utf8');

      const report = await analyzeRepository({
        cwd: repoDir,
        target: { mode: 'working' },
        registry: new LanguageRegistry(),
      });

      const fileDiff = report.files[0];
      expect(fileDiff?.hunks).toHaveLength(2);
      const firstHunk = fileDiff?.hunks[0];
      expect(firstHunk).toBeDefined();

      const undoStack = new RevertUndoStack();
      if (!fileDiff || !firstHunk) {
        throw new Error('Expected fileDiff and firstHunk');
      }

      await revertHunks({
        repoRoot: repoDir,
        fileDiff,
        hunkIds: [firstHunk.id],
        undoStack,
      });

      const afterPartialRevert = await readFile(filePath, 'utf8');
      expect(afterPartialRevert).toContain('line 1: alpha');
      expect(afterPartialRevert).toContain('line 10: OMEGA_EDITED');
      expect(undoStack.size()).toBe(1);

      await undoStack.undoLast(repoDir);
      const afterUndo = await readFile(filePath, 'utf8');
      expect(afterUndo).toContain('line 1: ALPHA_EDITED');
      expect(afterUndo).toContain('line 10: OMEGA_EDITED');
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });
});
