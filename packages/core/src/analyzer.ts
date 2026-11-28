import {
  type DiffTarget,
  type FileSemanticDiff,
  type RawFileDiff,
  REVIEW_REPORT_SCHEMA_VERSION,
  type ReviewReport,
  type RiskFinding,
  type RiskSeverity,
} from './contracts/review-report.js';
import { collectRawDiffs, resolveRepoRoot } from './git/adapter.js';
import { extractHunkLineStats } from './git/diff-parser.js';
import { type ParsedDocument, TreeSitterRuntime } from './parser/tree-sitter.js';
import type { LanguageRegistry } from './plugin/types.js';
import { DEFAULT_PHASE1_RULES, evaluateFileRisks, sortRiskFindings } from './rules/engine.js';
import type { RiskRule } from './rules/types.js';
import { buildSemanticFileDiff } from './semantic/differ.js';
import { buildReadingOrder } from './semantic/reading-order.js';

export interface AnalyzeRawDiffsOptions {
  repoRoot: string;
  target: DiffTarget;
  rawFiles: readonly RawFileDiff[];
  registry: LanguageRegistry;
  runtime?: TreeSitterRuntime;
  rules?: readonly RiskRule[];
}

export interface AnalyzeRepositoryOptions {
  cwd: string;
  target: DiffTarget;
  registry: LanguageRegistry;
  runtime?: TreeSitterRuntime;
  rules?: readonly RiskRule[];
}

/**
 * Pure in-memory analysis entry point. Runs AST parsing, semantic diffing, noise folding,
 * deterministic AI risk detection, and human reading-order planning on RawFileDiff inputs.
 */
export async function analyzeRawDiffs(options: AnalyzeRawDiffsOptions): Promise<ReviewReport> {
  const startedAt = performance.now();
  const ownsRuntime = !options.runtime;
  const runtime = options.runtime ?? new TreeSitterRuntime();
  const rules = options.rules ?? DEFAULT_PHASE1_RULES;

  const files: FileSemanticDiff[] = [];
  const allRisks: RiskFinding[] = [];

  try {
    for (const rawFile of options.rawFiles) {
      if (rawFile.isBinary) {
        continue;
      }

      const plugin = options.registry.resolveForFile(rawFile.filePath);
      const isTestFile = plugin?.isTestFile(rawFile.filePath) ?? false;
      const lineStats = extractHunkLineStats(rawFile.hunks);

      let beforeDoc: ParsedDocument | undefined;
      let afterDoc: ParsedDocument | undefined;

      try {
        if (plugin && rawFile.beforeContent !== undefined) {
          beforeDoc = await runtime.parse(plugin, rawFile.beforeContent);
        }
        if (plugin && rawFile.afterContent !== undefined) {
          afterDoc = await runtime.parse(plugin, rawFile.afterContent);
        }

        const semantic = buildSemanticFileDiff(rawFile, plugin, beforeDoc, afterDoc);
        const fileRisks = evaluateFileRisks(
          {
            rawFile,
            plugin,
            isTestFile,
            lineStats,
            beforeDoc,
            afterDoc,
            beforeSymbols: semantic.beforeSymbols,
            afterSymbols: semantic.afterSymbols,
            beforeExports: semantic.beforeExports,
            afterExports: semantic.afterExports,
          },
          semantic.fileDiff,
          rules,
        );

        files.push(semantic.fileDiff);
        allRisks.push(...fileRisks);
      } finally {
        beforeDoc?.dispose();
        afterDoc?.dispose();
      }
    }
  } finally {
    if (ownsRuntime) {
      runtime.dispose();
    }
  }

  const sortedRisks = sortRiskFindings(allRisks);
  const readingGroups = buildReadingOrder(files, sortedRisks, options.registry);

  let totalAddedLines = 0;
  let totalDeletedLines = 0;
  let noiseLinesFolded = 0;
  for (const file of files) {
    totalAddedLines += file.addedLines;
    totalDeletedLines += file.deletedLines;
    noiseLinesFolded += file.noiseLines;
  }

  const totalChangedLines = totalAddedLines + totalDeletedLines;
  const noiseReductionRatio =
    totalChangedLines > 0 ? Math.round((noiseLinesFolded / totalChangedLines) * 1000) / 1000 : 0;

  const riskCounts: Record<RiskSeverity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    info: 0,
  };
  for (const risk of sortedRisks) {
    riskCounts[risk.severity] += 1;
  }

  const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;

  return {
    schemaVersion: REVIEW_REPORT_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    repoRoot: options.repoRoot.replace(/\\/g, '/'),
    target: options.target,
    metrics: {
      durationMs,
      filesChanged: files.length,
      totalAddedLines,
      totalDeletedLines,
      noiseLinesFolded,
      noiseReductionRatio,
      riskCounts,
    },
    risks: sortedRisks,
    readingGroups,
    files,
    blastRadius: {
      nodes: [],
      edges: [],
      truncated: false,
    },
  };
}

/**
 * Full repository analysis entry point: resolves repo root, collects git diffs,
 * and returns a strict ReviewReport v1 payload.
 */
export async function analyzeRepository(options: AnalyzeRepositoryOptions): Promise<ReviewReport> {
  const repoRoot = await resolveRepoRoot(options.cwd);
  const rawFiles = await collectRawDiffs(repoRoot, options.target);
  return analyzeRawDiffs({
    repoRoot,
    target: options.target,
    rawFiles,
    registry: options.registry,
    runtime: options.runtime,
    rules: options.rules,
  });
}
