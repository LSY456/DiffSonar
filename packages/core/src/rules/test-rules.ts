import type { Node } from 'web-tree-sitter';
import type { LineRange, RiskFinding } from '../contracts/review-report.js';
import type { ParsedDocument } from '../parser/tree-sitter.js';
import { isJsTsPlugin, type TestCaseScope } from '../plugin/types.js';
import {
  createFinding,
  extractLinesSnippet,
  type RiskRule,
  type RiskRuleContext,
  rangeHasAddedLine,
} from './types.js';

const TS_TEST_CASE_CALLEES = new Set(['it', 'test']);
const TS_SKIP_RUNNERS = new Set(['it', 'test', 'describe', 'suite']);
const TS_SKIP_MODIFIERS = new Set(['skip', 'only', 'todo']);
const TS_SKIP_STANDALONE = new Set(['xit', 'xtest', 'xdescribe', 'fit', 'fdescribe']);
const TS_ASSERTION_PREFIX = /^(expect|assert|should)/i;

function countTsAssertions(node: Node): number {
  let count = 0;
  const stack: Node[] = [node];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur) {
      continue;
    }
    if (cur.type === 'call_expression') {
      const fn = cur.childForFieldName('function');
      if (fn) {
        if (fn.type === 'identifier' && TS_ASSERTION_PREFIX.test(fn.text)) {
          count += 1;
        } else if (fn.type === 'member_expression') {
          const obj = fn.childForFieldName('object');
          const prop = fn.childForFieldName('property');
          if (
            obj?.type === 'identifier' &&
            (TS_ASSERTION_PREFIX.test(obj.text) ||
              (prop && /^(assert|equal|strictEqual|deepEqual|throws|rejects)/i.test(prop.text)))
          ) {
            count += 1;
          }
        }
      }
    }
    for (let i = 0; i < cur.childCount; i += 1) {
      const child = cur.child(i);
      if (child) {
        stack.push(child);
      }
    }
  }
  return count;
}

function extractTsTestCases(doc: ParsedDocument): TestCaseScope[] {
  const cases: TestCaseScope[] = [];
  const stack: Node[] = [doc.rootNode];

  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) {
      continue;
    }
    if (node.type === 'call_expression') {
      const fn = node.childForFieldName('function');
      const args = node.childForFieldName('arguments');
      let isTestCase = false;

      if (fn?.type === 'identifier' && TS_TEST_CASE_CALLEES.has(fn.text)) {
        isTestCase = true;
      } else if (fn?.type === 'member_expression') {
        const obj = fn.childForFieldName('object');
        if (obj?.type === 'identifier' && TS_TEST_CASE_CALLEES.has(obj.text)) {
          isTestCase = true;
        }
      }

      if (isTestCase && args) {
        const firstArg = args.namedChild(0);
        const testName = firstArg
          ? firstArg.text.replace(/^['"`]|['"`]$/g, '')
          : `line:${node.startPosition.row + 1}`;
        const bodyArg = args.namedChild(1);
        if (bodyArg) {
          cases.push({
            name: testName,
            range: [node.startPosition.row + 1, node.endPosition.row + 1],
            assertionCount: countTsAssertions(bodyArg),
          });
          continue;
        }
      }
    }
    for (let i = node.childCount - 1; i >= 0; i -= 1) {
      const child = node.child(i);
      if (child) {
        stack.push(child);
      }
    }
  }
  return cases;
}

function countPythonAssertions(node: Node): number {
  let count = 0;
  const stack: Node[] = [node];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur) {
      continue;
    }
    if (cur.type === 'assert_statement') {
      count += 1;
    } else if (cur.type === 'call') {
      const fn = cur.childForFieldName('function');
      if (fn?.type === 'attribute') {
        const attr = fn.childForFieldName('attribute');
        if (
          attr &&
          (/^assert/i.test(attr.text) || attr.text === 'raises' || attr.text === 'warns')
        ) {
          count += 1;
        }
      } else if (fn?.type === 'identifier' && /^(assert|expect)/i.test(fn.text)) {
        count += 1;
      }
    }
    for (let i = 0; i < cur.childCount; i += 1) {
      const child = cur.child(i);
      if (child) {
        stack.push(child);
      }
    }
  }
  return count;
}

function extractPythonTestCases(doc: ParsedDocument): TestCaseScope[] {
  const cases: TestCaseScope[] = [];
  const stack: Node[] = [doc.rootNode];

  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) {
      continue;
    }
    if (node.type === 'function_definition') {
      const nameNode = node.childForFieldName('name');
      if (nameNode?.text.startsWith('test_')) {
        cases.push({
          name: nameNode.text,
          range: [node.startPosition.row + 1, node.endPosition.row + 1],
          assertionCount: countPythonAssertions(node),
        });
        continue;
      }
    }
    for (let i = node.childCount - 1; i >= 0; i -= 1) {
      const child = node.child(i);
      if (child) {
        stack.push(child);
      }
    }
  }
  return cases;
}

/**
 * DS-TEST-001: Test assertions deleted or net-reduced inside a surviving test case.
 */
export const testAssertionsReducedRule: RiskRule = {
  id: 'DS-TEST-001',
  evaluate(ctx: RiskRuleContext): RiskFinding[] {
    if (!ctx.isTestFile || !ctx.plugin || !ctx.beforeDoc || !ctx.afterDoc) {
      return [];
    }

    const extract = ctx.plugin.extractTestCases
      ? (doc: ParsedDocument) => ctx.plugin?.extractTestCases?.(doc) ?? []
      : ctx.plugin.id === 'python'
        ? extractPythonTestCases
        : isJsTsPlugin(ctx.plugin.id)
          ? extractTsTestCases
          : undefined;
    if (!extract) {
      return [];
    }
    const beforeCases = extract(ctx.beforeDoc);
    const afterCases = extract(ctx.afterDoc);
    const afterMap = new Map(afterCases.map((c) => [c.name, c]));

    const findings: RiskFinding[] = [];

    for (const beforeCase of beforeCases) {
      const afterCase = afterMap.get(beforeCase.name);
      if (!afterCase) {
        if (beforeCase.assertionCount > 0) {
          findings.push(
            createFinding({
              ruleId: 'DS-TEST-001',
              severity: 'info',
              category: 'test',
              title: `Test case "${beforeCase.name}" was removed`,
              summary: `Removed test case "${beforeCase.name}" (${beforeCase.assertionCount} assertion(s)). Verify this removal matches an intentional feature deletion.`,
              filePath: ctx.rawFile.filePath,
              symbolName: beforeCase.name,
              lineRange: beforeCase.range,
              evidence: {
                beforeSnippet: extractLinesSnippet(ctx.rawFile.beforeContent, beforeCase.range, 6),
              },
              suggestedFixPrompt: `Verify whether removing test case "${beforeCase.name}" in ${ctx.rawFile.filePath} was intentional; restore it if the tested behavior still exists.`,
            }),
          );
        }
        continue;
      }

      if (afterCase.assertionCount < beforeCase.assertionCount) {
        const delta = beforeCase.assertionCount - afterCase.assertionCount;
        findings.push(
          createFinding({
            ruleId: 'DS-TEST-001',
            severity: 'critical',
            category: 'test',
            title: `Test assertions reduced in "${afterCase.name}" (${beforeCase.assertionCount} -> ${afterCase.assertionCount})`,
            summary: `Surviving test case "${afterCase.name}" lost ${delta} assertion(s), which may mask a real regression.`,
            filePath: ctx.rawFile.filePath,
            symbolName: afterCase.name,
            lineRange: afterCase.range,
            evidence: {
              beforeSnippet: extractLinesSnippet(ctx.rawFile.beforeContent, beforeCase.range, 6),
              afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, afterCase.range, 6),
            },
            suggestedFixPrompt: `Restore the removed assertion(s) in test case "${afterCase.name}" (${ctx.rawFile.filePath}:${afterCase.range[0]}) instead of weakening the test to make it pass.`,
          }),
        );
      }
    }

    return findings;
  },
};

/**
 * DS-TEST-002: Newly added test skip / focus directives (.skip, .only, xit, @pytest.mark.skip).
 */
export const testSkipAddedRule: RiskRule = {
  id: 'DS-TEST-002',
  evaluate(ctx: RiskRuleContext): RiskFinding[] {
    if (!ctx.isTestFile || !ctx.plugin || !ctx.afterDoc) {
      return [];
    }

    const findings: RiskFinding[] = [];
    const seenLines = new Set<number>();

    // 优先委托语言插件提供的测试跳过提取钩子（如 Go t.Skip / t.Skipf / t.SkipNow）
    if (ctx.plugin.extractTestSkips) {
      for (const hit of ctx.plugin.extractTestSkips(ctx.afterDoc)) {
        if (
          !rangeHasAddedLine(hit.range, ctx.lineStats.addedLineNumbers) ||
          seenLines.has(hit.range[0])
        ) {
          continue;
        }
        seenLines.add(hit.range[0]);
        findings.push(
          createFinding({
            ruleId: 'DS-TEST-002',
            severity: 'critical',
            category: 'test',
            title: `Added test skip directive (${hit.label})`,
            summary: `Newly added "${hit.label}" disables test execution at line ${hit.range[0]}.`,
            filePath: ctx.rawFile.filePath,
            lineRange: hit.range,
            evidence: {
              afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, hit.range, 3),
            },
            suggestedFixPrompt:
              hit.suggestedFixPrompt ??
              `Remove "${hit.label}" at ${ctx.rawFile.filePath}:${hit.range[0]} so the full test suite runs.`,
          }),
        );
      }
      return findings;
    }

    if (ctx.plugin.id === 'python') {
      for (const capture of ctx.afterDoc.queryCaptures('risks')) {
        if (capture.name !== 'risk.decorator') {
          continue;
        }
        const text = capture.node.text;
        if (!/(pytest\.mark\.skip|pytest\.mark\.xfail|unittest\.skip)/i.test(text)) {
          continue;
        }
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
            ruleId: 'DS-TEST-002',
            severity: 'critical',
            category: 'test',
            title: `Added test skip decorator (${text.trim()})`,
            summary: `Newly added skip/xfail decorator disables test execution at line ${range[0]}.`,
            filePath: ctx.rawFile.filePath,
            lineRange: range,
            evidence: {
              afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, range, 4),
            },
            suggestedFixPrompt: `Remove "${text.trim()}" at ${ctx.rawFile.filePath}:${range[0]} and fix the underlying test failure.`,
          }),
        );
      }
      return findings;
    }

    if (!isJsTsPlugin(ctx.plugin.id)) {
      return findings;
    }

    // TypeScript / JavaScript: member calls (it.skip, test.only) and standalone calls (xit, fit)
    for (const match of ctx.afterDoc.queryMatches('risks')) {
      let callNode: Node | undefined;
      let runner: string | undefined;
      let modifier: string | undefined;

      for (const capture of match.captures) {
        if (capture.name === 'risk.test_call') {
          callNode = capture.node;
        } else if (capture.name === 'risk.test_runner') {
          runner = capture.node.text;
        } else if (capture.name === 'risk.test_modifier') {
          modifier = capture.node.text;
        }
      }

      if (
        callNode &&
        runner &&
        modifier &&
        TS_SKIP_RUNNERS.has(runner) &&
        TS_SKIP_MODIFIERS.has(modifier)
      ) {
        const range: LineRange = [
          callNode.startPosition.row + 1,
          Math.min(callNode.endPosition.row + 1, callNode.startPosition.row + 2),
        ];
        if (rangeHasAddedLine(range, ctx.lineStats.addedLineNumbers) && !seenLines.has(range[0])) {
          seenLines.add(range[0]);
          findings.push(
            createFinding({
              ruleId: 'DS-TEST-002',
              severity: 'critical',
              category: 'test',
              title: `Added ${runner}.${modifier}() in test suite`,
              summary: `Newly added "${runner}.${modifier}" skips or isolates test execution at line ${range[0]}.`,
              filePath: ctx.rawFile.filePath,
              lineRange: range,
              evidence: {
                afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, range, 3),
              },
              suggestedFixPrompt: `Replace "${runner}.${modifier}" with "${runner}" at ${ctx.rawFile.filePath}:${range[0]} so the full test suite runs.`,
            }),
          );
        }
      }
    }

    // Standalone xit / xtest / fit
    for (const capture of ctx.afterDoc.queryCaptures('risks')) {
      if (capture.name !== 'risk.assertion_callee') {
        continue;
      }
      const name = capture.node.text;
      if (!TS_SKIP_STANDALONE.has(name)) {
        continue;
      }
      const range: LineRange = [
        capture.node.startPosition.row + 1,
        capture.node.endPosition.row + 1,
      ];
      if (rangeHasAddedLine(range, ctx.lineStats.addedLineNumbers) && !seenLines.has(range[0])) {
        seenLines.add(range[0]);
        findings.push(
          createFinding({
            ruleId: 'DS-TEST-002',
            severity: 'critical',
            category: 'test',
            title: `Added ${name}() test skip/focus call`,
            summary: `Newly added "${name}()" bypasses normal test execution at line ${range[0]}.`,
            filePath: ctx.rawFile.filePath,
            lineRange: range,
            evidence: {
              afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, range, 3),
            },
            suggestedFixPrompt: `Remove "${name}()" at ${ctx.rawFile.filePath}:${range[0]} and run the test normally.`,
          }),
        );
      }
    }

    return findings;
  },
};
