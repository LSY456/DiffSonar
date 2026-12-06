import { createHash } from 'node:crypto';
import type {
  DiffHunk,
  FileSemanticDiff,
  LineRange,
  RawFileDiff,
  SemanticChangeKind,
  SemanticUnit,
} from '../contracts/review-report.js';
import { extractHunkLineStats } from '../git/diff-parser.js';
import type { ParsedDocument } from '../parser/tree-sitter.js';
import type { LanguagePlugin, SymbolNode } from '../plugin/types.js';
import { extractFileSymbols } from './symbol-extractor.js';

function makeUnitId(filePath: string, name: string, kind: string, index: number): string {
  const hash = createHash('sha256')
    .update(`${filePath}:${kind}:${name}:${index}`)
    .digest('hex')
    .slice(0, 10);
  return `unit_${hash}`;
}

function rangesOverlap(a: LineRange, b: LineRange): boolean {
  return a[0] <= b[1] && b[0] <= a[1];
}

function hunkNewRange(hunk: DiffHunk): LineRange {
  const start = Math.max(1, hunk.newStart);
  const end = Math.max(start, hunk.newStart + Math.max(1, hunk.newLines) - 1);
  return [start, end];
}

function hunkOldRange(hunk: DiffHunk): LineRange {
  const start = Math.max(1, hunk.oldStart);
  const end = Math.max(start, hunk.oldStart + Math.max(1, hunk.oldLines) - 1);
  return [start, end];
}

function isPureImportHunk(hunk: DiffHunk): boolean {
  const changedLines = hunk.lines
    .filter((l) => l.startsWith('+') || l.startsWith('-'))
    .map((l) => l.slice(1).trim())
    .filter((l) => l.length > 0);

  if (changedLines.length === 0) {
    return false;
  }

  return changedLines.every(
    (line) =>
      line.startsWith('import ') ||
      line.startsWith('from ') ||
      line.startsWith('export {') ||
      line.startsWith('} from '),
  );
}

function isPureWhitespaceOrCommentHunk(hunk: DiffHunk): boolean {
  const added: string[] = [];
  const removed: string[] = [];

  for (const line of hunk.lines) {
    if (line.startsWith('+')) {
      const cleaned = line.slice(1).trim();
      if (
        cleaned &&
        !cleaned.startsWith('//') &&
        !cleaned.startsWith('#') &&
        !cleaned.startsWith('*')
      ) {
        added.push(cleaned);
      }
    } else if (line.startsWith('-')) {
      const cleaned = line.slice(1).trim();
      if (
        cleaned &&
        !cleaned.startsWith('//') &&
        !cleaned.startsWith('#') &&
        !cleaned.startsWith('*')
      ) {
        removed.push(cleaned);
      }
    }
  }

  if (added.length === 0 && removed.length === 0) {
    return true;
  }

  const normalize = (items: string[]) => items.join(' ').replace(/\s+/g, '');
  return normalize(added) === normalize(removed);
}

function countChangedLinesInHunks(hunks: readonly DiffHunk[], hunkIds: readonly string[]): number {
  const idSet = new Set(hunkIds);
  let count = 0;
  for (const hunk of hunks) {
    if (!idSet.has(hunk.id)) {
      continue;
    }
    for (const line of hunk.lines) {
      if (line.startsWith('+') || line.startsWith('-')) {
        count += 1;
      }
    }
  }
  return count;
}

export interface SemanticFileAnalysis {
  fileDiff: FileSemanticDiff;
  beforeSymbols: SymbolNode[];
  afterSymbols: SymbolNode[];
  beforeExports: Set<string>;
  afterExports: Set<string>;
}

export function buildSemanticFileDiff(
  rawFile: RawFileDiff,
  plugin: LanguagePlugin | undefined,
  beforeDoc: ParsedDocument | undefined,
  afterDoc: ParsedDocument | undefined,
): SemanticFileAnalysis {
  const stats = extractHunkLineStats(rawFile.hunks);
  const language = plugin?.id ?? 'plaintext';

  const beforeExtracted =
    plugin && beforeDoc
      ? extractFileSymbols(beforeDoc, plugin)
      : { symbols: [], exportedNames: new Set<string>() };
  const afterExtracted =
    plugin && afterDoc
      ? extractFileSymbols(afterDoc, plugin)
      : { symbols: [], exportedNames: new Set<string>() };

  const beforeSymbols = beforeExtracted.symbols;
  const afterSymbols = afterExtracted.symbols;

  const units: SemanticUnit[] = [];
  const assignedHunkIds = new Set<string>();
  let unitCounter = 0;

  if (plugin && (beforeSymbols.length > 0 || afterSymbols.length > 0)) {
    const beforeByKey = new Map<string, SymbolNode[]>();
    for (const sym of beforeSymbols) {
      const key = `${sym.kind}:${sym.name}`;
      const list = beforeByKey.get(key) ?? [];
      list.push(sym);
      beforeByKey.set(key, list);
    }

    const matchedBeforeIds = new Set<string>();
    const unmatchedAfter: SymbolNode[] = [];

    // 1. Match symbols by (kind, name)
    for (const afterSym of afterSymbols) {
      const key = `${afterSym.kind}:${afterSym.name}`;
      const candidates = beforeByKey.get(key);
      const beforeSym = candidates?.find((c) => !matchedBeforeIds.has(c.id));

      if (!beforeSym) {
        unmatchedAfter.push(afterSym);
        continue;
      }

      matchedBeforeIds.add(beforeSym.id);

      const overlappingHunks = rawFile.hunks.filter(
        (h) =>
          rangesOverlap(hunkNewRange(h), afterSym.range) ||
          rangesOverlap(hunkOldRange(h), beforeSym.range),
      );

      // Skip symbols that did not change at all
      if (overlappingHunks.length === 0 && beforeSym.bodyHash === afterSym.bodyHash) {
        continue;
      }

      let changeKind: SemanticChangeKind;
      let isNoise = false;

      if (beforeSym.normalizedBodyHash === afterSym.normalizedBodyHash) {
        const lineShifted = Math.abs(beforeSym.range[0] - afterSym.range[0]) > 2;
        if (beforeSym.bodyHash === afterSym.bodyHash && lineShifted) {
          changeKind = 'moved';
        } else {
          changeKind = 'noise_format';
        }
        isNoise = true;
      } else if (beforeSym.signature !== afterSym.signature) {
        changeKind = 'signature_changed';
      } else {
        changeKind = 'logic_modified';
      }

      const hunkIds = overlappingHunks.map((h) => h.id);
      for (const id of hunkIds) {
        assignedHunkIds.add(id);
      }

      units.push({
        id: makeUnitId(rawFile.filePath, afterSym.name, afterSym.kind, unitCounter++),
        filePath: rawFile.filePath,
        language,
        kind: afterSym.kind,
        name: afterSym.name,
        changeKind,
        exported: afterSym.exported || beforeSym.exported,
        isNoise,
        riskIds: [],
        beforeRange: beforeSym.range,
        afterRange: afterSym.range,
        // 仅在符号签名存在时透传，供跨文件契约规则判断向后兼容性
        ...(beforeSym.signature ? { beforeSignature: beforeSym.signature } : {}),
        ...(afterSym.signature ? { afterSignature: afterSym.signature } : {}),
        hunkIds,
      });
    }

    const unmatchedBefore = beforeSymbols.filter((s) => !matchedBeforeIds.has(s.id));

    // 2. Detect pure moved/renamed symbols via normalized AST hash
    const movedBeforeIds = new Set<string>();
    const remainingAfter: SymbolNode[] = [];

    for (const afterSym of unmatchedAfter) {
      const movedSource = unmatchedBefore.find(
        (b) =>
          !movedBeforeIds.has(b.id) &&
          b.kind === afterSym.kind &&
          b.normalizedBodyHash === afterSym.normalizedBodyHash,
      );

      if (movedSource) {
        movedBeforeIds.add(movedSource.id);
        const overlappingHunks = rawFile.hunks.filter(
          (h) =>
            rangesOverlap(hunkNewRange(h), afterSym.range) ||
            rangesOverlap(hunkOldRange(h), movedSource.range),
        );
        const hunkIds = overlappingHunks.map((h) => h.id);
        for (const id of hunkIds) {
          assignedHunkIds.add(id);
        }
        units.push({
          id: makeUnitId(rawFile.filePath, afterSym.name, afterSym.kind, unitCounter++),
          filePath: rawFile.filePath,
          language,
          kind: afterSym.kind,
          name:
            movedSource.name === afterSym.name
              ? afterSym.name
              : `${movedSource.name} -> ${afterSym.name}`,
          changeKind: 'moved',
          exported: afterSym.exported || movedSource.exported,
          isNoise: true,
          riskIds: [],
          beforeRange: movedSource.range,
          afterRange: afterSym.range,
          ...(movedSource.signature ? { beforeSignature: movedSource.signature } : {}),
          ...(afterSym.signature ? { afterSignature: afterSym.signature } : {}),
          hunkIds,
        });
      } else {
        remainingAfter.push(afterSym);
      }
    }

    // 3. Pure added symbols
    for (const afterSym of remainingAfter) {
      const overlappingHunks = rawFile.hunks.filter((h) =>
        rangesOverlap(hunkNewRange(h), afterSym.range),
      );
      const hunkIds = overlappingHunks.map((h) => h.id);
      for (const id of hunkIds) {
        assignedHunkIds.add(id);
      }
      units.push({
        id: makeUnitId(rawFile.filePath, afterSym.name, afterSym.kind, unitCounter++),
        filePath: rawFile.filePath,
        language,
        kind: afterSym.kind,
        name: afterSym.name,
        changeKind: 'added',
        exported: afterSym.exported,
        isNoise: false,
        riskIds: [],
        afterRange: afterSym.range,
        ...(afterSym.signature ? { afterSignature: afterSym.signature } : {}),
        hunkIds,
      });
    }

    // 4. Pure deleted symbols
    for (const beforeSym of unmatchedBefore) {
      if (movedBeforeIds.has(beforeSym.id)) {
        continue;
      }
      const overlappingHunks = rawFile.hunks.filter((h) =>
        rangesOverlap(hunkOldRange(h), beforeSym.range),
      );
      const hunkIds = overlappingHunks.map((h) => h.id);
      for (const id of hunkIds) {
        assignedHunkIds.add(id);
      }
      units.push({
        id: makeUnitId(rawFile.filePath, beforeSym.name, beforeSym.kind, unitCounter++),
        filePath: rawFile.filePath,
        language,
        kind: beforeSym.kind,
        name: beforeSym.name,
        changeKind: 'deleted',
        exported: beforeSym.exported,
        isNoise: false,
        riskIds: [],
        beforeRange: beforeSym.range,
        ...(beforeSym.signature ? { beforeSignature: beforeSym.signature } : {}),
        hunkIds,
      });
    }
  }

  // 5. Capture any remaining hunks not covered by named symbols (imports / top-level / non-AST files)
  // Consolidate fragmented noise hunks of the same kind within a file into a single clean unit.
  const unassignedHunks = rawFile.hunks.filter((h) => !assignedHunkIds.has(h.id));
  const noiseBuckets = new Map<'noise_import' | 'noise_format', DiffHunk[]>();

  for (const hunk of unassignedHunks) {
    const pureImport = isPureImportHunk(hunk);
    const pureFormat = !pureImport && isPureWhitespaceOrCommentHunk(hunk);

    if (pureImport || pureFormat) {
      const bucketKey = pureImport ? 'noise_import' : 'noise_format';
      const list = noiseBuckets.get(bucketKey) ?? [];
      list.push(hunk);
      noiseBuckets.set(bucketKey, list);
      continue;
    }

    const changeKind: SemanticChangeKind =
      rawFile.status === 'added'
        ? 'added'
        : rawFile.status === 'deleted'
          ? 'deleted'
          : 'logic_modified';

    units.push({
      id: makeUnitId(rawFile.filePath, 'top_level', 'top_level', unitCounter++),
      filePath: rawFile.filePath,
      language,
      kind: 'top_level',
      name: `${rawFile.filePath}:${hunk.newStart}`,
      changeKind,
      exported: false,
      isNoise: false,
      riskIds: [],
      beforeRange: hunk.oldLines > 0 ? hunkOldRange(hunk) : undefined,
      afterRange: hunk.newLines > 0 ? hunkNewRange(hunk) : undefined,
      hunkIds: [hunk.id],
    });
  }

  for (const [noiseKind, hunks] of noiseBuckets.entries()) {
    const first = hunks[0];
    const last = hunks[hunks.length - 1];
    if (!first || !last) {
      continue;
    }
    units.push({
      id: makeUnitId(rawFile.filePath, noiseKind, 'top_level', unitCounter++),
      filePath: rawFile.filePath,
      language,
      kind: noiseKind === 'noise_import' ? 'import' : 'top_level',
      name:
        noiseKind === 'noise_import'
          ? `${rawFile.filePath} (imports)`
          : `${rawFile.filePath} (${hunks.length} formatting hunk${hunks.length > 1 ? 's' : ''})`,
      changeKind: noiseKind,
      exported: false,
      isNoise: true,
      riskIds: [],
      beforeRange: [hunkOldRange(first)[0], hunkOldRange(last)[1]],
      afterRange: [hunkNewRange(first)[0], hunkNewRange(last)[1]],
      hunkIds: hunks.map((h) => h.id),
    });
  }

  // Compute noise line count accurately without double-counting shared hunks
  const noiseHunkIds = new Set<string>();
  const nonNoiseHunkIds = new Set<string>();
  for (const unit of units) {
    for (const id of unit.hunkIds) {
      if (unit.isNoise) {
        noiseHunkIds.add(id);
      } else {
        nonNoiseHunkIds.add(id);
      }
    }
  }
  const strictlyNoiseHunkIds = [...noiseHunkIds].filter((id) => !nonNoiseHunkIds.has(id));
  const noiseLines = countChangedLinesInHunks(rawFile.hunks, strictlyNoiseHunkIds);

  return {
    fileDiff: {
      filePath: rawFile.filePath,
      previousPath: rawFile.previousPath,
      status: rawFile.status,
      language,
      addedLines: stats.addedLines,
      deletedLines: stats.deletedLines,
      noiseLines,
      units,
      hunks: rawFile.hunks,
    },
    beforeSymbols,
    afterSymbols,
    beforeExports: beforeExtracted.exportedNames,
    afterExports: afterExtracted.exportedNames,
  };
}
