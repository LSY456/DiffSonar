import { createHash } from 'node:crypto';
import type { DiffHunk, FileStatus, RawFileDiff } from '../contracts/review-report.js';

const HUNK_HEADER_REGEX = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

export function normalizeGitPath(rawPath: string): string {
  const unquoted =
    rawPath.startsWith('"') && rawPath.endsWith('"')
      ? rawPath.slice(1, -1).replace(/\\"/g, '"')
      : rawPath;
  return unquoted.replace(/\\/g, '/').replace(/^[ab]\//, '');
}

export function buildHunkId(
  filePath: string,
  oldStart: number,
  newStart: number,
  index: number,
): string {
  const hash = createHash('sha256')
    .update(`${filePath}:${oldStart}:${newStart}:${index}`)
    .digest('hex')
    .slice(0, 10);
  return `hunk_${hash}`;
}

export function createFullFileAddedHunk(filePath: string, content: string): DiffHunk[] {
  if (content.length === 0) {
    return [];
  }
  const normalized = content.replace(/\r\n/g, '\n');
  const rawLines = normalized.endsWith('\n')
    ? normalized.slice(0, -1).split('\n')
    : normalized.split('\n');
  return [
    {
      id: buildHunkId(filePath, 0, 1, 0),
      oldStart: 0,
      oldLines: 0,
      newStart: 1,
      newLines: rawLines.length,
      header: `@@ -0,0 +1,${rawLines.length} @@`,
      lines: rawLines.map((line) => `+${line}`),
    },
  ];
}

export function parseUnifiedDiff(diffText: string): RawFileDiff[] {
  if (!diffText.trim()) {
    return [];
  }

  const lines = diffText.replace(/\r\n/g, '\n').split('\n');
  const files: RawFileDiff[] = [];

  let current: RawFileDiff | undefined;
  let currentHunk: DiffHunk | undefined;
  let hunkIndex = 0;

  const flushHunk = () => {
    if (current && currentHunk) {
      current.hunks.push(currentHunk);
      currentHunk = undefined;
    }
  };

  const flushFile = () => {
    flushHunk();
    if (current) {
      files.push(current);
      current = undefined;
    }
  };

  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      flushFile();
      hunkIndex = 0;

      const match = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
      const oldPath = match?.[1] ? normalizeGitPath(match[1]) : '';
      const newPath = match?.[2] ? normalizeGitPath(match[2]) : '';

      current = {
        filePath: newPath || oldPath,
        status: 'modified',
        isBinary: false,
        hunks: [],
      };
      continue;
    }

    if (!current) {
      continue;
    }

    if (line.startsWith('new file mode ')) {
      current.status = 'added';
      continue;
    }
    if (line.startsWith('deleted file mode ')) {
      current.status = 'deleted';
      continue;
    }
    if (line.startsWith('rename from ')) {
      current.status = 'renamed';
      current.previousPath = normalizeGitPath(line.slice('rename from '.length));
      continue;
    }
    if (line.startsWith('rename to ')) {
      current.status = 'renamed';
      current.filePath = normalizeGitPath(line.slice('rename to '.length));
      continue;
    }
    if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
      current.isBinary = true;
      continue;
    }
    if (line.startsWith('--- ')) {
      const target = line.slice(4).trim();
      if (target === '/dev/null') {
        current.status = 'added';
      } else if (current.status === 'modified' && !current.previousPath) {
        const parsedOld = normalizeGitPath(target);
        if (parsedOld && parsedOld !== current.filePath) {
          current.previousPath = parsedOld;
        }
      }
      continue;
    }
    if (line.startsWith('+++ ')) {
      const target = line.slice(4).trim();
      if (target === '/dev/null') {
        current.status = 'deleted';
      } else {
        current.filePath = normalizeGitPath(target);
      }
      continue;
    }

    const hunkMatch = HUNK_HEADER_REGEX.exec(line);
    if (hunkMatch) {
      flushHunk();
      const oldStart = Number.parseInt(hunkMatch[1] ?? '0', 10);
      const oldLines = hunkMatch[2] !== undefined ? Number.parseInt(hunkMatch[2], 10) : 1;
      const newStart = Number.parseInt(hunkMatch[3] ?? '0', 10);
      const newLines = hunkMatch[4] !== undefined ? Number.parseInt(hunkMatch[4], 10) : 1;

      currentHunk = {
        id: buildHunkId(current.filePath, oldStart, newStart, hunkIndex),
        oldStart,
        oldLines,
        newStart,
        newLines,
        header: line,
        lines: [],
      };
      hunkIndex += 1;
      continue;
    }

    if (
      currentHunk &&
      (line.startsWith('+') ||
        line.startsWith('-') ||
        line.startsWith(' ') ||
        line.startsWith('\\'))
    ) {
      currentHunk.lines.push(line);
    }
  }

  flushFile();
  return files;
}

export interface DiffLineStats {
  addedLines: number;
  deletedLines: number;
  addedLineNumbers: Set<number>;
  deletedLineNumbers: Set<number>;
}

export function extractHunkLineStats(hunks: readonly DiffHunk[]): DiffLineStats {
  let addedLines = 0;
  let deletedLines = 0;
  const addedLineNumbers = new Set<number>();
  const deletedLineNumbers = new Set<number>();

  for (const hunk of hunks) {
    let oldLine = hunk.oldStart;
    let newLine = hunk.newStart;

    for (const line of hunk.lines) {
      if (line.startsWith('+')) {
        addedLines += 1;
        addedLineNumbers.add(newLine);
        newLine += 1;
      } else if (line.startsWith('-')) {
        deletedLines += 1;
        deletedLineNumbers.add(oldLine);
        oldLine += 1;
      } else if (line.startsWith(' ')) {
        oldLine += 1;
        newLine += 1;
      }
    }
  }

  return { addedLines, deletedLines, addedLineNumbers, deletedLineNumbers };
}

export function inferFileStatus(
  beforeContent: string | undefined,
  afterContent: string | undefined,
): FileStatus {
  if (beforeContent === undefined && afterContent !== undefined) {
    return 'added';
  }
  if (beforeContent !== undefined && afterContent === undefined) {
    return 'deleted';
  }
  return 'modified';
}
