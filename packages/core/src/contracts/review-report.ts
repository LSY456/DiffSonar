/**
 * ReviewReport v1 — Strict immutable JSON contract between packages/core and all
 * upper layers (CLI, Local Web UI, MCP Server, future VS Code extension / GitHub Action).
 *
 * Architectural invariant (RFC-001 / ADR-0001):
 * Upper layers MUST ONLY consume this contract and MUST NEVER depend on Tree-sitter
 * runtime AST objects, enabling drop-in replacement of the core engine in the future.
 */

export const REVIEW_REPORT_SCHEMA_VERSION = '1.0.0' as const;

export type DiffMode = 'working' | 'staged' | 'range';

export type RiskSeverity = 'critical' | 'high' | 'medium' | 'info';

export type RiskCategory =
  | 'test'
  | 'error-handling'
  | 'type-safety'
  | 'contract'
  | 'security'
  | 'dependency'
  | 'logic'
  | 'async';

export type SymbolKind =
  | 'function'
  | 'method'
  | 'class'
  | 'interface'
  | 'type'
  | 'variable'
  | 'import'
  | 'top_level';

export type SemanticChangeKind =
  | 'added'
  | 'deleted'
  | 'logic_modified'
  | 'signature_changed'
  | 'moved'
  | 'noise_format'
  | 'noise_import';

export type FileStatus = 'added' | 'modified' | 'deleted' | 'renamed';

export type LineRange = readonly [startLine: number, endLine: number];

export interface DiffTarget {
  mode: DiffMode;
  baseRef?: string;
  headRef?: string;
}

export interface DiffHunk {
  id: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  header: string;
  lines: string[];
}

export interface RawFileDiff {
  filePath: string;
  previousPath?: string;
  status: FileStatus;
  language?: string;
  isBinary: boolean;
  beforeContent?: string;
  afterContent?: string;
  hunks: DiffHunk[];
}

export interface CallerRef {
  filePath: string;
  line: number;
  symbolName?: string;
  edgeType: 'calls' | 'imports' | 'references' | 'tests';
  updatedInDiff: boolean;
  snippet?: string;
  /** 跨文件符号绑定置信度：verified 表示已通过 import/barrel 或同文件确认；name_only 表示仅同名匹配 */
  confidence?: 'verified' | 'name_only';
}

export interface RiskEvidence {
  beforeSnippet?: string;
  afterSnippet?: string;
  affectedCallers?: CallerRef[];
}

export interface RiskFinding {
  id: string;
  ruleId: string;
  severity: RiskSeverity;
  category: RiskCategory;
  title: string;
  summary: string;
  filePath: string;
  symbolName?: string;
  lineRange: LineRange;
  evidence: RiskEvidence;
  suggestedFixPrompt: string;
}

export interface SemanticUnit {
  id: string;
  filePath: string;
  language: string;
  kind: SymbolKind;
  name: string;
  changeKind: SemanticChangeKind;
  exported: boolean;
  isNoise: boolean;
  riskIds: string[];
  beforeRange?: LineRange;
  afterRange?: LineRange;
  /** 变更前后的导出符号签名文本，供跨文件契约规则判断向后兼容性 */
  beforeSignature?: string;
  afterSignature?: string;
  hunkIds: string[];
}

export interface FileSemanticDiff {
  filePath: string;
  previousPath?: string;
  status: FileStatus;
  language: string;
  addedLines: number;
  deletedLines: number;
  noiseLines: number;
  units: SemanticUnit[];
  hunks: DiffHunk[];
}

export type ReadingGroupKind =
  | 'risks'
  | 'contracts'
  | 'core_logic'
  | 'tests'
  | 'docs'
  | 'config_deps'
  | 'collapsed_noise';

export interface ReadingGroup {
  id: string;
  kind: ReadingGroupKind;
  title: string;
  unitIds: string[];
  defaultCollapsed: boolean;
}

export interface BlastRadiusNode {
  id: string;
  label: string;
  filePath: string;
  line: number;
  nodeType: 'changed_symbol' | 'impacted_caller' | 'test_caller';
  updatedInDiff: boolean;
}

export interface BlastRadiusEdge {
  from: string;
  to: string;
  edgeType: 'calls' | 'imports' | 'references' | 'tests';
}

export interface BlastRadiusGraph {
  nodes: BlastRadiusNode[];
  edges: BlastRadiusEdge[];
  truncated: boolean;
}

export interface ReviewMetrics {
  durationMs: number;
  filesChanged: number;
  totalAddedLines: number;
  totalDeletedLines: number;
  noiseLinesFolded: number;
  noiseReductionRatio: number;
  riskCounts: Record<RiskSeverity, number>;
}

export interface ReviewReport {
  schemaVersion: typeof REVIEW_REPORT_SCHEMA_VERSION;
  generatedAt: string;
  repoRoot: string;
  target: DiffTarget;
  metrics: ReviewMetrics;
  risks: RiskFinding[];
  readingGroups: ReadingGroup[];
  files: FileSemanticDiff[];
  blastRadius: BlastRadiusGraph;
}
