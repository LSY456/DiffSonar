import { describe, expect, it } from 'vitest';
import { createFullFileAddedHunk, extractHunkLineStats, parseUnifiedDiff } from '../src/index.js';

describe('parseUnifiedDiff', () => {
  it('parses modified, added, deleted, renamed, and binary file patches accurately', () => {
    const patch = [
      'diff --git a/src/math.ts b/src/math.ts',
      'index 1111111..2222222 100644',
      '--- a/src/math.ts',
      '+++ b/src/math.ts',
      '@@ -1,3 +1,4 @@',
      ' export function add(a: number, b: number) {',
      '-  return a + b;',
      '+  const sum = a + b;',
      '+  return sum;',
      ' }',
      'diff --git a/src/old.ts b/src/new.ts',
      'similarity index 90%',
      'rename from src/old.ts',
      'rename to src/new.ts',
      'diff --git a/assets/logo.png b/assets/logo.png',
      'new file mode 100644',
      'Binary files /dev/null and b/assets/logo.png differ',
    ].join('\n');

    const files = parseUnifiedDiff(patch);
    expect(files).toHaveLength(3);

    const math = files[0];
    expect(math?.filePath).toBe('src/math.ts');
    expect(math?.status).toBe('modified');
    expect(math?.hunks).toHaveLength(1);

    const stats = extractHunkLineStats(math?.hunks ?? []);
    expect(stats.addedLines).toBe(2);
    expect(stats.deletedLines).toBe(1);
    expect([...stats.addedLineNumbers]).toEqual([2, 3]);
    expect([...stats.deletedLineNumbers]).toEqual([2]);

    const renamed = files[1];
    expect(renamed?.status).toBe('renamed');
    expect(renamed?.previousPath).toBe('src/old.ts');
    expect(renamed?.filePath).toBe('src/new.ts');

    const binary = files[2];
    expect(binary?.status).toBe('added');
    expect(binary?.isBinary).toBe(true);
  });

  it('creates synthetic hunks for newly untracked files', () => {
    const hunks = createFullFileAddedHunk('src/fresh.ts', 'const x = 1;\nconst y = 2;\n');
    expect(hunks).toHaveLength(1);
    expect(hunks[0]?.newLines).toBe(2);
    expect(hunks[0]?.lines).toEqual(['+const x = 1;', '+const y = 2;']);
  });
});
