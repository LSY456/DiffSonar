import { createHash } from 'node:crypto';
import type {
  LineRange,
  RawFileDiff,
  RiskCategory,
  RiskEvidence,
  RiskFinding,
  RiskSeverity,
} from '../contracts/review-report.js';
import type { DiffLineStats } from '../git/diff-parser.js';
import type { ParsedDocument } from '../parser/tree-sitter.js';
import type { LanguagePlugin, SymbolNode } from '../plugin/types.js';

export interface RiskRuleContext {
  readonly rawFile: RawFileDiff;
  readonly plugin: LanguagePlugin | undefined;
  readonly isTestFile: boolean;
  readonly lineStats: DiffLineStats;
  readonly beforeDoc: ParsedDocument | undefined;
  readonly afterDoc: ParsedDocument | undefined;
  readonly beforeSymbols: readonly SymbolNode[];
  readonly afterSymbols: readonly SymbolNode[];
  readonly beforeExports: ReadonlySet<string>;
  readonly afterExports: ReadonlySet<string>;
}

export interface RiskRule {
  readonly id: string;
  evaluate(ctx: RiskRuleContext): RiskFinding[];
}

export interface CreateFindingInput {
  ruleId: string;
  severity: RiskSeverity;
  category: RiskCategory;
  title: string;
  summary: string;
  filePath: string;
  symbolName?: string;
  lineRange: LineRange;
  evidence?: RiskEvidence;
  suggestedFixPrompt: string;
}

export function createFinding(input: CreateFindingInput): RiskFinding {
  const stableKey = `${input.ruleId}:${input.filePath}:${input.symbolName ?? ''}:${input.lineRange[0]}:${input.lineRange[1]}:${input.title}`;
  const hash = createHash('sha256').update(stableKey).digest('hex').slice(0, 12);
  return {
    id: `risk_${hash}`,
    ruleId: input.ruleId,
    severity: input.severity,
    category: input.category,
    title: input.title,
    summary: input.summary,
    filePath: input.filePath,
    symbolName: input.symbolName,
    lineRange: input.lineRange,
    evidence: input.evidence ?? {},
    suggestedFixPrompt: input.suggestedFixPrompt,
  };
}

export function extractLinesSnippet(
  content: string | undefined,
  range: LineRange,
  maxLines = 8,
): string | undefined {
  if (!content) {
    return undefined;
  }
  const allLines = content.replace(/\r\n/g, '\n').split('\n');
  const startIdx = Math.max(0, range[0] - 1);
  const endIdx = Math.min(allLines.length, Math.min(range[1], startIdx + maxLines));
  if (startIdx >= endIdx) {
    return undefined;
  }
  return allLines.slice(startIdx, endIdx).join('\n');
}

export function rangeHasAddedLine(range: LineRange, addedLines: ReadonlySet<number>): boolean {
  for (let line = range[0]; line <= range[1]; line += 1) {
    if (addedLines.has(line)) {
      return true;
    }
  }
  return false;
}

export function rangeOverlaps(a: LineRange, b: LineRange): boolean {
  return a[0] <= b[1] && b[0] <= a[1];
}
