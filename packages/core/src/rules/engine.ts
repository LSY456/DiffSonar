import type { FileSemanticDiff, RiskFinding, RiskSeverity } from '../contracts/review-report.js';
import { guardClauseRemovedRule, swallowedErrorRule } from './error-rules.js';
import {
  dependencyMutationRule,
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
  sensitivePathRule,
  dependencyMutationRule,
];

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
    });
    for (const finding of custom) {
      if (!seenIds.has(finding.id)) {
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
