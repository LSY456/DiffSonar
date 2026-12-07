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

const COMMENT_AST_TYPES = new Set(['comment', 'line_comment', 'block_comment']);

function collectAstComments(doc: ParsedDocument): Array<{ text: string; range: LineRange }> {
  const comments: Array<{ text: string; range: LineRange }> = [];
  const stack: Node[] = [doc.rootNode];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) {
      continue;
    }
    if (COMMENT_AST_TYPES.has(node.type)) {
      comments.push({
        text: node.text,
        range: [node.startPosition.row + 1, node.endPosition.row + 1],
      });
      continue;
    }
    for (let i = node.childCount - 1; i >= 0; i -= 1) {
      const child = node.child(i);
      if (child) {
        stack.push(child);
      }
    }
  }
  return comments;
}

const SUPPRESSION_PATTERNS: Array<{ regex: RegExp; label: string; fileWide?: boolean }> = [
  { regex: /@ts-nocheck\b/, label: '@ts-nocheck', fileWide: true },
  { regex: /@ts-ignore\b/, label: '@ts-ignore' },
  { regex: /@ts-expect-error\b/, label: '@ts-expect-error' },
  { regex: /eslint-disable(?!-next-line)\b/, label: 'eslint-disable', fileWide: true },
  { regex: /eslint-disable-next-line\b/, label: 'eslint-disable-next-line' },
  { regex: /biome-ignore\b/, label: 'biome-ignore' },
  { regex: /#\s*type:\s*ignore\b/, label: '# type: ignore' },
  { regex: /#\s*noqa\b/, label: '# noqa' },
  { regex: /\/\/\s*nolint\b/, label: '//nolint' },
];

/**
 * DS-TYPE-001: Newly added type-checker or linter suppression directives.
 */
export const suppressionDirectiveRule: RiskRule = {
  id: 'DS-TYPE-001',
  evaluate(ctx: RiskRuleContext): RiskFinding[] {
    if (!ctx.rawFile.afterContent) {
      return [];
    }
    // 跳过 Markdown / 纯文本文档，避免将说明文档中的规则示例误报为代码抑制注释
    if (/\.(md|mdx|rst|txt)$/i.test(ctx.rawFile.filePath)) {
      return [];
    }

    const findings: RiskFinding[] = [];
    const seenLines = new Set<number>();

    // Prefer AST comment nodes for parsed languages to avoid false positives in string literals
    if (ctx.afterDoc) {
      for (const comment of collectAstComments(ctx.afterDoc)) {
        if (!rangeHasAddedLine(comment.range, ctx.lineStats.addedLineNumbers)) {
          continue;
        }
        const lineNum = comment.range[0];
        if (seenLines.has(lineNum)) {
          continue;
        }
        for (const pattern of SUPPRESSION_PATTERNS) {
          const match = pattern.regex.exec(comment.text);
          if (!match) {
            continue;
          }
          seenLines.add(lineNum);
          const trailing = comment.text
            .slice(match.index + match[0].length)
            .replace(/\*\/$/, '')
            .trim();
          const hasReason = trailing.length >= 8;
          const severity = pattern.fileWide || !hasReason ? 'high' : 'medium';

          findings.push(
            createFinding({
              ruleId: 'DS-TYPE-001',
              severity,
              category: 'type-safety',
              title: `Added ${pattern.label} suppression directive`,
              summary: pattern.fileWide
                ? `File-wide check suppression "${pattern.label}" disables static safety across the file.`
                : hasReason
                  ? `Inline suppression "${pattern.label}" added at line ${lineNum}.`
                  : `Unexplained "${pattern.label}" added at line ${lineNum} without justification.`,
              filePath: ctx.rawFile.filePath,
              lineRange: comment.range,
              evidence: { afterSnippet: comment.text.trim() },
              suggestedFixPrompt: `Fix the underlying type/lint issue at ${ctx.rawFile.filePath}:${lineNum} instead of suppressing it with "${pattern.label}".`,
            }),
          );
          break;
        }
      }
      return findings;
    }

    const lines = ctx.rawFile.afterContent.replace(/\r\n/g, '\n').split('\n');
    for (const lineNum of ctx.lineStats.addedLineNumbers) {
      const lineText = lines[lineNum - 1];
      if (!lineText) {
        continue;
      }
      const commentStart = Math.min(
        lineText.includes('//') ? lineText.indexOf('//') : Number.POSITIVE_INFINITY,
        lineText.includes('#') ? lineText.indexOf('#') : Number.POSITIVE_INFINITY,
      );
      if (!Number.isFinite(commentStart) || commentStart < 0) {
        continue;
      }
      const commentPart = lineText.slice(commentStart);

      for (const pattern of SUPPRESSION_PATTERNS) {
        const match = pattern.regex.exec(commentPart);
        if (!match) {
          continue;
        }
        const trailing = commentPart
          .slice(match.index + match[0].length)
          .replace(/\*\/$/, '')
          .trim();
        const hasReason = trailing.length >= 8;
        const severity = pattern.fileWide || !hasReason ? 'high' : 'medium';

        findings.push(
          createFinding({
            ruleId: 'DS-TYPE-001',
            severity,
            category: 'type-safety',
            title: `Added ${pattern.label} suppression directive`,
            summary: pattern.fileWide
              ? `File-wide check suppression "${pattern.label}" disables static safety across the file.`
              : hasReason
                ? `Inline suppression "${pattern.label}" added at line ${lineNum}.`
                : `Unexplained "${pattern.label}" added at line ${lineNum} without justification.`,
            filePath: ctx.rawFile.filePath,
            lineRange: [lineNum, lineNum],
            evidence: {
              afterSnippet: lineText.trim(),
            },
            suggestedFixPrompt: `Fix the underlying type/lint issue at ${ctx.rawFile.filePath}:${lineNum} instead of suppressing it with "${pattern.label}".`,
          }),
        );
        break;
      }
    }

    return findings;
  },
};

/**
 * DS-TYPE-002: Newly added explicit `any` type escape or double cast (`as unknown as ...`).
 * Automatically ignored in test files to avoid mock-related false positives.
 */
export const anyTypeEscapeRule: RiskRule = {
  id: 'DS-TYPE-002',
  evaluate(ctx: RiskRuleContext): RiskFinding[] {
    if (!ctx.plugin || !ctx.afterDoc || ctx.isTestFile) {
      return [];
    }

    const findings: RiskFinding[] = [];
    const seenLines = new Set<number>();

    if (ctx.plugin.id === 'python') {
      // Detect newly added explicit `: Any` or `-> Any` type annotations in Python
      const lines = (ctx.rawFile.afterContent ?? '').replace(/\r\n/g, '\n').split('\n');
      for (const lineNum of ctx.lineStats.addedLineNumbers) {
        const lineText = lines[lineNum - 1] ?? '';
        if (/(:\s*Any\b|->\s*Any\b)/.test(lineText) && !lineText.trim().startsWith('#')) {
          findings.push(
            createFinding({
              ruleId: 'DS-TYPE-002',
              severity: 'medium',
              category: 'type-safety',
              title: `Added explicit "Any" type annotation at line ${lineNum}`,
              summary: 'Using broad "Any" weakens static type checking.',
              filePath: ctx.rawFile.filePath,
              lineRange: [lineNum, lineNum],
              evidence: { afterSnippet: lineText.trim() },
              suggestedFixPrompt: `Replace broad "Any" at ${ctx.rawFile.filePath}:${lineNum} with a concrete type, Protocol, or TypeVar.`,
            }),
          );
        }
      }
      return findings;
    }

    if (!isJsTsPlugin(ctx.plugin.id)) {
      return findings;
    }

    for (const capture of ctx.afterDoc.queryCaptures('risks')) {
      if (capture.name === 'risk.predefined_type' && capture.node.text === 'any') {
        const range: LineRange = [
          capture.node.startPosition.row + 1,
          capture.node.endPosition.row + 1,
        ];
        if (!rangeHasAddedLine(range, ctx.lineStats.addedLineNumbers) || seenLines.has(range[0])) {
          continue;
        }
        seenLines.add(range[0]);
        findings.push(
          createFinding({
            ruleId: 'DS-TYPE-002',
            severity: 'medium',
            category: 'type-safety',
            title: `Added explicit "any" type at line ${range[0]}`,
            summary: 'Introducing explicit "any" bypasses TypeScript compile-time safety.',
            filePath: ctx.rawFile.filePath,
            lineRange: range,
            evidence: {
              afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, range, 3),
            },
            suggestedFixPrompt: `Replace "any" at ${ctx.rawFile.filePath}:${range[0]} with a concrete type or "unknown" with narrowing.`,
          }),
        );
      } else if (
        capture.name === 'risk.as_expression' &&
        /\bas\s+unknown\s+as\b/.test(capture.node.text)
      ) {
        const range: LineRange = [
          capture.node.startPosition.row + 1,
          capture.node.endPosition.row + 1,
        ];
        if (!rangeHasAddedLine(range, ctx.lineStats.addedLineNumbers) || seenLines.has(range[0])) {
          continue;
        }
        seenLines.add(range[0]);
        findings.push(
          createFinding({
            ruleId: 'DS-TYPE-002',
            severity: 'medium',
            category: 'type-safety',
            title: `Added double type cast ("as unknown as ...") at line ${range[0]}`,
            summary: 'Forced double type assertion bypasses structural type compatibility checks.',
            filePath: ctx.rawFile.filePath,
            lineRange: range,
            evidence: {
              afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, range, 3),
            },
            suggestedFixPrompt: `Eliminate the forced "as unknown as" cast at ${ctx.rawFile.filePath}:${range[0]} by aligning the underlying types or adding a type guard.`,
          }),
        );
      }
    }

    return findings;
  },
};

/**
 * DS-API-002: Exported public symbol deleted or renamed without re-export compatibility.
 */
export const exportRemovedRule: RiskRule = {
  id: 'DS-API-002',
  evaluate(ctx: RiskRuleContext): RiskFinding[] {
    if (!ctx.plugin || ctx.isTestFile || ctx.rawFile.status === 'added') {
      return [];
    }
    if (ctx.beforeExports.size === 0) {
      return [];
    }

    const beforeSymByName = new Map(ctx.beforeSymbols.map((s) => [s.name, s]));
    const findings: RiskFinding[] = [];

    for (const exportedName of ctx.beforeExports) {
      if (ctx.afterExports.has(exportedName)) {
        continue;
      }
      const sym = beforeSymByName.get(exportedName);
      const range: LineRange = sym?.range ?? [1, 1];
      findings.push(
        createFinding({
          ruleId: 'DS-API-002',
          severity: 'high',
          category: 'contract',
          title: `Exported symbol "${exportedName}" was removed or renamed`,
          summary: `Public export "${exportedName}" existed before this change and is no longer exported from ${ctx.rawFile.filePath}.`,
          filePath: ctx.rawFile.filePath,
          symbolName: exportedName,
          lineRange: range,
          evidence: {
            beforeSnippet: extractLinesSnippet(ctx.rawFile.beforeContent, range, 4),
          },
          suggestedFixPrompt: `Verify no callers depend on removed export "${exportedName}" from ${ctx.rawFile.filePath}, or preserve a deprecated re-export alias.`,
        }),
      );
    }

    return findings;
  },
};
