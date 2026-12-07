import type { Node } from 'web-tree-sitter';
import type { LineRange, RiskFinding } from '../contracts/review-report.js';
import type { ParsedDocument } from '../parser/tree-sitter.js';
import { isJsTsPlugin } from '../plugin/types.js';
import {
  createFinding,
  extractLinesSnippet,
  type RiskRule,
  type RiskRuleContext,
  rangeHasAddedLine,
} from './types.js';

const IGNORE_COMMENT_PATTERN = /diffsonar-ignore/i;

function isLogOnlyTsStatement(stmt: Node): boolean {
  if (stmt.type === 'empty_statement' || stmt.type === 'comment') {
    return true;
  }
  if (stmt.type === 'expression_statement') {
    const text = stmt.text.trim();
    if (/^console\.(log|warn|debug|info|error)\s*\(/.test(text)) {
      return true;
    }
  }
  return false;
}

function isSwallowedTsCatchBody(bodyNode: Node): 'empty' | 'log_only' | null {
  if (IGNORE_COMMENT_PATTERN.test(bodyNode.text)) {
    return null;
  }
  const meaningful = bodyNode.namedChildren.filter(
    (child): child is Node =>
      child !== null && child.type !== 'comment' && child.type !== 'empty_statement',
  );
  if (meaningful.length === 0) {
    return 'empty';
  }
  if (meaningful.every((stmt) => isLogOnlyTsStatement(stmt))) {
    return 'log_only';
  }
  return null;
}

function isSwallowedPythonExceptBody(bodyNode: Node): 'empty' | 'log_only' | null {
  if (IGNORE_COMMENT_PATTERN.test(bodyNode.text)) {
    return null;
  }
  const meaningful = bodyNode.namedChildren.filter(
    (child): child is Node => child !== null && child.type !== 'comment',
  );
  if (meaningful.length === 0) {
    return 'empty';
  }
  const isPassOrEllipsis = meaningful.every(
    (stmt) =>
      stmt.type === 'pass_statement' ||
      (stmt.type === 'expression_statement' && stmt.text.trim() === '...'),
  );
  if (isPassOrEllipsis) {
    return 'empty';
  }
  const isPrintOnly = meaningful.every(
    (stmt) =>
      stmt.type === 'pass_statement' ||
      (stmt.type === 'expression_statement' &&
        /^(print|logging\.(debug|info|warning|error)|logger\.(debug|info|warning|error))\s*\(/.test(
          stmt.text.trim(),
        )),
  );
  if (isPrintOnly) {
    return 'log_only';
  }
  return null;
}

/**
 * DS-ERR-001: Newly added empty catch/except blocks or log-only exception swallowing.
 */
export const swallowedErrorRule: RiskRule = {
  id: 'DS-ERR-001',
  evaluate(ctx: RiskRuleContext): RiskFinding[] {
    if (!ctx.plugin || !ctx.afterDoc) {
      return [];
    }
    if (ctx.plugin.id !== 'python' && !isJsTsPlugin(ctx.plugin.id)) {
      return [];
    }

    const findings: RiskFinding[] = [];
    const seenLines = new Set<number>();

    for (const match of ctx.afterDoc.queryMatches('risks')) {
      let clauseNode: Node | undefined;
      let bodyNode: Node | undefined;

      for (const capture of match.captures) {
        if (capture.name === 'risk.catch' || capture.name === 'risk.except') {
          clauseNode = capture.node;
        } else if (capture.name === 'risk.catch_body' || capture.name === 'risk.except_body') {
          bodyNode = capture.node;
        }
      }

      if (!clauseNode || !bodyNode) {
        continue;
      }

      const range: LineRange = [clauseNode.startPosition.row + 1, clauseNode.endPosition.row + 1];
      if (!rangeHasAddedLine(range, ctx.lineStats.addedLineNumbers) || seenLines.has(range[0])) {
        continue;
      }

      const swallowed =
        ctx.plugin.id === 'python'
          ? isSwallowedPythonExceptBody(bodyNode)
          : isSwallowedTsCatchBody(bodyNode);

      if (!swallowed) {
        continue;
      }

      seenLines.add(range[0]);
      const kindLabel =
        swallowed === 'empty' ? 'Empty exception handler' : 'Log-only exception swallowing';
      findings.push(
        createFinding({
          ruleId: 'DS-ERR-001',
          severity: 'high',
          category: 'error-handling',
          title: `${kindLabel} added at line ${range[0]}`,
          summary:
            swallowed === 'empty'
              ? 'Caught exception is silently discarded with an empty handler block.'
              : 'Caught exception is only logged without rethrowing or returning an explicit error state.',
          filePath: ctx.rawFile.filePath,
          lineRange: range,
          evidence: {
            afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, range, 6),
          },
          suggestedFixPrompt: `Handle the exception explicitly at ${ctx.rawFile.filePath}:${range[0]} (rethrow, return a typed error result, or document with // diffsonar-ignore if intentionally ignored).`,
        }),
      );
    }

    return findings;
  },
};

function countThrowsInRange(doc: ParsedDocument, captureName: string, range: LineRange): number {
  let count = 0;
  for (const capture of doc.queryCaptures('risks')) {
    if (capture.name !== captureName) {
      continue;
    }
    const line = capture.node.startPosition.row + 1;
    if (line >= range[0] && line <= range[1]) {
      count += 1;
    }
  }
  return count;
}

/**
 * DS-ERR-002: Defensive throw / raise guard clauses removed inside a surviving modified function.
 */
export const guardClauseRemovedRule: RiskRule = {
  id: 'DS-ERR-002',
  evaluate(ctx: RiskRuleContext): RiskFinding[] {
    if (!ctx.plugin || !ctx.beforeDoc || !ctx.afterDoc || ctx.isTestFile) {
      return [];
    }

    const guardSpec =
      ctx.plugin.guardStatementSpec ??
      (ctx.plugin.id === 'python'
        ? { captureName: 'risk.raise', label: 'raise' }
        : isJsTsPlugin(ctx.plugin.id)
          ? { captureName: 'risk.throw', label: 'throw' }
          : undefined);
    if (!guardSpec) {
      return [];
    }

    const captureName = guardSpec.captureName;
    const afterByKey = new Map(ctx.afterSymbols.map((s) => [`${s.kind}:${s.name}`, s]));
    const findings: RiskFinding[] = [];

    for (const beforeSym of ctx.beforeSymbols) {
      if (beforeSym.kind !== 'function' && beforeSym.kind !== 'method') {
        continue;
      }
      const afterSym = afterByKey.get(`${beforeSym.kind}:${beforeSym.name}`);
      if (!afterSym || beforeSym.normalizedBodyHash === afterSym.normalizedBodyHash) {
        continue;
      }

      const beforeCount = countThrowsInRange(ctx.beforeDoc, captureName, beforeSym.range);
      const afterCount = countThrowsInRange(ctx.afterDoc, captureName, afterSym.range);

      if (beforeCount > 0 && afterCount < beforeCount) {
        findings.push(
          createFinding({
            ruleId: 'DS-ERR-002',
            severity: 'high',
            category: 'error-handling',
            title: `Defensive error check removed in "${afterSym.name}" (${beforeCount} -> ${afterCount})`,
            summary: `Function "${afterSym.name}" reduced its ${guardSpec.label} statements from ${beforeCount} to ${afterCount}. Verify guard clauses were not accidentally dropped during refactoring.`,
            filePath: ctx.rawFile.filePath,
            symbolName: afterSym.name,
            lineRange: afterSym.range,
            evidence: {
              beforeSnippet: extractLinesSnippet(ctx.rawFile.beforeContent, beforeSym.range, 6),
              afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, afterSym.range, 6),
            },
            suggestedFixPrompt: `Review "${afterSym.name}" in ${ctx.rawFile.filePath}:${afterSym.range[0]} and restore any missing defensive validation/error throwing unless intentionally moved to a caller.`,
          }),
        );
      }
    }

    return findings;
  },
};
