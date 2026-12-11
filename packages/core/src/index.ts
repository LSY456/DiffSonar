export {
  type AnalyzeRawDiffsOptions,
  type AnalyzeRepositoryOptions,
  analyzeRawDiffs,
  analyzeRepository,
} from './analyzer.js';

export {
  DiskAstIndexCache,
  type DiskAstIndexCacheOptions,
  type SerializedFileAstIndex,
  type SerializedGoImport,
  type SerializedImportBinding,
} from './blast/ast-cache.js';

export {
  type BlastRadiusResult,
  type ComputeBlastRadiusOptions,
  computeBlastRadius,
} from './blast/indexer.js';

export {
  stripJsonCommentsAndTrailingCommas,
  WorkspaceModuleResolver,
} from './blast/workspace-resolver.js';

export {
  type DiffSonarConfig,
  isPathIgnoredByConfig,
  loadDiffSonarConfig,
} from './config/loader.js';

export {
  type BlastRadiusEdge,
  type BlastRadiusGraph,
  type BlastRadiusNode,
  type CallerRef,
  type DiffHunk,
  type DiffMode,
  type DiffTarget,
  type FileSemanticDiff,
  type FileStatus,
  type LineRange,
  type RawFileDiff,
  REVIEW_REPORT_SCHEMA_VERSION,
  type ReadingGroup,
  type ReadingGroupKind,
  type ReviewMetrics,
  type ReviewReport,
  type RiskCategory,
  type RiskEvidence,
  type RiskFinding,
  type RiskSeverity,
  type SemanticChangeKind,
  type SemanticUnit,
  type SymbolKind,
} from './contracts/review-report.js';

export {
  collectRawDiffs,
  type GitCommandResult,
  resolveRepoRoot,
  runGit,
} from './git/adapter.js';
export {
  buildHunkId,
  createFullFileAddedHunk,
  type DiffLineStats,
  extractHunkLineStats,
  inferFileStatus,
  normalizeGitPath,
  parseUnifiedDiff,
} from './git/diff-parser.js';
export {
  assertInsideRepo,
  buildUnifiedPatchForHunks,
  type RevertHunksOptions,
  type RevertHunksResult,
  type RevertUndoEntry,
  RevertUndoStack,
  revertHunks,
} from './git/revert.js';

export {
  type ParsedDocument,
  TreeSitterRuntime,
} from './parser/tree-sitter.js';

export {
  type GuardStatementSpec,
  isJsTsPlugin,
  type LanguagePlugin,
  LanguageRegistry,
  type PluginRiskContext,
  type QueryKind,
  type SymbolNode,
  type TestCaseScope,
  type TestSkipHit,
} from './plugin/types.js';

export { evaluateCrossFileContractRules } from './rules/contract-rules.js';
export {
  DEFAULT_PHASE1_RULES,
  evaluateFileRisks,
  sortRiskFindings,
} from './rules/engine.js';

export {
  type CreateFindingInput,
  createFinding,
  extractLinesSnippet,
  type RiskRule,
  type RiskRuleContext,
  rangeHasAddedLine,
} from './rules/types.js';

export {
  buildSemanticFileDiff,
  type SemanticFileAnalysis,
} from './semantic/differ.js';

export { buildReadingOrder } from './semantic/reading-order.js';

export {
  computeNormalizedNodeHash,
  type ExtractedFileSymbols,
  extractFileSymbols,
} from './semantic/symbol-extractor.js';
