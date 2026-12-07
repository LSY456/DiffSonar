import type { FileSemanticDiff, RiskFinding, RiskSeverity } from '../contracts/review-report.js';
import { asyncAntiPatternRule, deadLogicRule, stubImplementationRule } from './ai-defect-rules.js';
import { guardClauseRemovedRule, swallowedErrorRule } from './error-rules.js';
import {
  dependencyMutationRule,
  injectionAndDeserializationRule,
  secretAndDangerousExecRule,
  sensitivePathRule,
} from './security-and-dep-rules.js';
import { testAssertionsReducedRule, testSkipAddedRule } from './test-rules.js';
import {
  anyTypeEscapeRule,
  exportRemovedRule,
  suppressionDirectiveRule,
} from './type-and-api-rules.js';
import { type RiskRule, type RiskRuleContext, rangeOverlaps } from './types.js';

const SEVERITY_ORDER: Record<RiskSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  info: 3,
};

export const DEFAULT_PHASE1_RULES: readonly RiskRule[] = [
  testAssertionsReducedRule,
  testSkipAddedRule,
  swallowedErrorRule,
  guardClauseRemovedRule,
  suppressionDirectiveRule,
  anyTypeEscapeRule,
  exportRemovedRule,
  secretAndDangerousExecRule,
  injectionAndDeserializationRule,
  sensitivePathRule,
  dependencyMutationRule,
  stubImplementationRule,
  deadLogicRule,
  asyncAntiPatternRule,
];

const IGNORE_LINE_RE = /diffsonar-ignore(?:-next-line)?\b([^\r\n]*)/i;
const IGNORE_FILE_RE = /diffsonar-ignore-file\b([^\r\n]*)/i;
const RULE_ID_TOKEN_RE = /\bDS-[A-Z]+-\d+\b/gi;

function directiveMatchesRule(restText: string, ruleId: string): boolean {
  const explicitIds = restText.match(RULE_ID_TOKEN_RE);
  if (!explicitIds || explicitIds.length === 0) {
    return true;
  }
  const target = ruleId.toUpperCase();
  return explicitIds.some((id) => id.toUpperCase() === target);
}

/**
 * 统一行内与文件级抑制解析器（全量 DS-* 规则生效）：
 * - 文件顶部 5 行内的 `diffsonar-ignore-file [DS-XXX-NNN]`
 * - 目标行或紧邻上一行的 `diffsonar-ignore [DS-XXX-NNN]` / `diffsonar-ignore-next-line [DS-XXX-NNN]`
 */
export function isFindingSuppressedByComment(
  afterContent: string | undefined,
  lineRange: readonly [number, number],
  ruleId: string,
): boolean {
  if (!afterContent) {
    return false;
  }

  const lines = afterContent.split(/\r?\n/);

  // 1. 检查文件顶部 5 行内的文件级忽略指令
  const headerLimit = Math.min(5, lines.length);
  for (let i = 0; i < headerLimit; i += 1) {
    const fileMatch = IGNORE_FILE_RE.exec(lines[i] ?? '');
    if (fileMatch && directiveMatchesRule(fileMatch[1] ?? '', ruleId)) {
      return true;
    }
  }

  // 2. 检查告警所在行及紧邻上一行的行内忽略指令
  const targetLineIndex = Math.max(0, lineRange[0] - 1);
  const candidateIndices = [targetLineIndex];
  if (targetLineIndex > 0) {
    candidateIndices.push(targetLineIndex - 1);
  }

  for (const idx of candidateIndices) {
    const lineText = lines[idx];
    if (!lineText) {
      continue;
    }
    const lineMatch = IGNORE_LINE_RE.exec(lineText);
    if (!lineMatch) {
      continue;
    }
    // diffsonar-ignore-next-line 仅在上一行生效
    const isNextLineOnly = /diffsonar-ignore-next-line\b/i.test(lineMatch[0]);
    if (isNextLineOnly && idx === targetLineIndex) {
      continue;
    }
    if (directiveMatchesRule(lineMatch[1] ?? '', ruleId)) {
      return true;
    }
  }

  return false;
}

export function evaluateFileRisks(
  ctx: RiskRuleContext,
  fileDiff: FileSemanticDiff,
  rules: readonly RiskRule[] = DEFAULT_PHASE1_RULES,
): RiskFinding[] {
  const findings: RiskFinding[] = [];
  const seenIds = new Set<string>();

  for (const rule of rules) {
    for (const finding of rule.evaluate(ctx)) {
      if (seenIds.has(finding.id)) {
        continue;
      }
      if (
        isFindingSuppressedByComment(ctx.rawFile.afterContent, finding.lineRange, finding.ruleId)
      ) {
        continue;
      }
      seenIds.add(finding.id);
      findings.push(finding);
    }
  }

  // Also include plugin-specific custom risks if provided
  if (ctx.plugin?.extractCustomRisks) {
    const custom = ctx.plugin.extractCustomRisks({
      filePath: ctx.rawFile.filePath,
      isTestFile: ctx.isTestFile,
      beforeContent: ctx.rawFile.beforeContent,
      afterContent: ctx.rawFile.afterContent,
      beforeDoc: ctx.beforeDoc,
      afterDoc: ctx.afterDoc,
      lineStats: ctx.lineStats,
      beforeSymbols: ctx.beforeSymbols,
      afterSymbols: ctx.afterSymbols,
    });
    for (const finding of custom) {
      if (
        !seenIds.has(finding.id) &&
        !isFindingSuppressedByComment(ctx.rawFile.afterContent, finding.lineRange, finding.ruleId)
      ) {
        seenIds.add(finding.id);
        findings.push(finding);
      }
    }
  }

  // Bind findings to overlapping SemanticUnits so Reading Order elevates risky units
  for (const finding of findings) {
    let attached = false;
    for (const unit of fileDiff.units) {
      const targetRange = unit.afterRange ?? unit.beforeRange;
      if (
        (finding.symbolName && unit.name === finding.symbolName) ||
        (targetRange && rangeOverlaps(targetRange, finding.lineRange))
      ) {
        if (!unit.riskIds.includes(finding.id)) {
          unit.riskIds.push(finding.id);
        }
        attached = true;
      }
    }
    if (!attached) {
      fileDiff.units.push({
        id: `unit_risk_${finding.id}`,
        filePath: fileDiff.filePath,
        language: fileDiff.language,
        kind: 'top_level',
        name: `${fileDiff.filePath}:${finding.lineRange[0]}`,
        changeKind: fileDiff.status === 'added' ? 'added' : 'logic_modified',
        exported: false,
        isNoise: false,
        riskIds: [finding.id],
        afterRange: finding.lineRange,
        hunkIds: fileDiff.hunks.map((h) => h.id),
      });
    }
  }

  return findings;
}

export function sortRiskFindings(findings: RiskFinding[]): RiskFinding[] {
  return [...findings].sort((a, b) => {
    const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (sevDiff !== 0) {
      return sevDiff;
    }
    const pathDiff = a.filePath.localeCompare(b.filePath);
    if (pathDiff !== 0) {
      return pathDiff;
    }
    return a.lineRange[0] - b.lineRange[0];
  });
}
