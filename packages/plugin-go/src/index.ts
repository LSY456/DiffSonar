import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  createFinding,
  extractLinesSnippet,
  type LanguagePlugin,
  type LineRange,
  type ParsedDocument,
  type PluginRiskContext,
  type QueryKind,
  type RiskFinding,
  rangeHasAddedLine,
  type TestCaseScope,
  type TestSkipHit,
} from '@diffsonar/core';
import type { Node } from 'web-tree-sitter';

const require = createRequire(import.meta.url);

const GO_TEST_FILE_PATTERN = /_test\.go$/i;
const GO_EXPORTED_NAME_PATTERN = /^[A-Z]/;
const GO_STUB_PANIC_PATTERN = /\b(not\s+implemented|todo|fixme|unimplemented|stub|placeholder)\b/i;
const GO_STUB_COMMENT_PATTERN = /\b(TODO|FIXME|XXX|PLACEHOLDER|STUB|IMPLEMENT\s+ME)\b/i;
const GO_SQL_VERB_PATTERN = /\b(SELECT|INSERT|UPDATE|DELETE|DROP|ALTER)\b/i;
const GO_SQL_CLAUSE_PATTERN = /\b(FROM|INTO|SET|WHERE|TABLE|VALUES)\b/i;
const GO_SQL_METHODS = new Set([
  'Query',
  'QueryContext',
  'QueryRow',
  'QueryRowContext',
  'Exec',
  'ExecContext',
  'Raw',
]);
const GO_LOG_ONLY_PACKAGES = new Set(['fmt', 'log', 'slog']);
const GO_TEST_ASSERT_METHODS = new Set(['Error', 'Errorf', 'Fatal', 'Fatalf', 'Fail', 'FailNow']);
const GO_TEST_SKIP_METHODS = new Set(['Skip', 'Skipf', 'SkipNow']);
const GO_TERMINAL_STATEMENTS = new Set([
  'return_statement',
  'break_statement',
  'continue_statement',
  'goto_statement',
]);

const QUERY_CACHE = new Map<QueryKind, string>();

function loadQuery(kind: QueryKind): string {
  const cached = QUERY_CACHE.get(kind);
  if (cached !== undefined) {
    return cached;
  }
  const bundledPath = fileURLToPath(new URL(`./queries/go/${kind}.scm`, import.meta.url));
  const filePath = existsSync(bundledPath)
    ? bundledPath
    : fileURLToPath(new URL(`../queries/${kind}.scm`, import.meta.url));
  const source = readFileSync(filePath, 'utf8');
  QUERY_CACHE.set(kind, source);
  return source;
}

function resolveGrammarWasm(filename: string): string {
  const bundledPath = fileURLToPath(new URL(`./grammars/${filename}`, import.meta.url));
  if (existsSync(bundledPath)) {
    return bundledPath;
  }
  return require.resolve(`tree-sitter-wasms/out/${filename}`);
}

function nodeToRange(node: Node): LineRange {
  return [node.startPosition.row + 1, node.endPosition.row + 1];
}

function getNamedChildren(node: Node): Node[] {
  const result: Node[] = [];
  for (const child of node.namedChildren) {
    if (child) {
      result.push(child);
    }
  }
  return result;
}

function getBlockStatements(blockNode: Node): Node[] {
  const statements: Node[] = [];
  for (const child of getNamedChildren(blockNode)) {
    if (child.type === 'statement_list') {
      statements.push(...getNamedChildren(child));
    } else {
      statements.push(child);
    }
  }
  return statements;
}

function getSelectorParts(node: Node): { operand: string; field: string } | undefined {
  if (node.type !== 'selector_expression') {
    return undefined;
  }
  const operand = node.childForFieldName('operand')?.text.trim();
  const field = node.childForFieldName('field')?.text.trim();
  if (!operand || !field) {
    return undefined;
  }
  return { operand, field };
}

function countGoAssertions(node: Node): number {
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
        const sel = getSelectorParts(fn);
        if (sel) {
          if (
            GO_TEST_ASSERT_METHODS.has(sel.field) ||
            sel.operand === 'assert' ||
            sel.operand === 'require' ||
            /^(Equal|NoError|Error|True|False|Nil|NotNil|Contains|Len|Panics)/i.test(sel.field)
          ) {
            count += 1;
          }
        }
      }
    }
    for (let i = cur.childCount - 1; i >= 0; i -= 1) {
      const child = cur.child(i);
      if (child) {
        stack.push(child);
      }
    }
  }
  return count;
}

function extractGoTestCases(doc: ParsedDocument): TestCaseScope[] {
  const cases: TestCaseScope[] = [];
  const stack: Node[] = [doc.rootNode];

  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) {
      continue;
    }
    if (node.type === 'function_declaration') {
      const nameNode = node.childForFieldName('name');
      const bodyNode = node.childForFieldName('body');
      if (nameNode && bodyNode && /^Test[A-Z0-9_]/.test(nameNode.text)) {
        cases.push({
          name: nameNode.text,
          range: nodeToRange(node),
          assertionCount: countGoAssertions(bodyNode),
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

function extractGoTestSkips(doc: ParsedDocument): TestSkipHit[] {
  const hits: TestSkipHit[] = [];
  const stack: Node[] = [doc.rootNode];

  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) {
      continue;
    }
    if (node.type === 'call_expression') {
      const fn = node.childForFieldName('function');
      const sel = fn ? getSelectorParts(fn) : undefined;
      if (sel && GO_TEST_SKIP_METHODS.has(sel.field)) {
        const label = `${sel.operand}.${sel.field}()`;
        hits.push({
          label,
          range: nodeToRange(node),
        });
      }
    }
    for (let i = node.childCount - 1; i >= 0; i -= 1) {
      const child = node.child(i);
      if (child) {
        stack.push(child);
      }
    }
  }

  return hits;
}

function unwrapGoExprStmt(stmt: Node): Node {
  if (stmt.type === 'expression_statement') {
    return stmt.namedChild(0) ?? stmt;
  }
  return stmt;
}

function isGoLogOnlyStatement(rawStmt: Node): boolean {
  const stmt = unwrapGoExprStmt(rawStmt);
  if (stmt.type !== 'call_expression') {
    return false;
  }
  const fn = stmt.childForFieldName('function');
  const sel = fn ? getSelectorParts(fn) : undefined;
  if (!sel) {
    return false;
  }
  return (
    GO_LOG_ONLY_PACKAGES.has(sel.operand) &&
    /^(Print|Printf|Println|Info|Warn|Debug|Error)/.test(sel.field)
  );
}

function isGoErrNotNilCondition(cond: Node): boolean {
  if (cond.type !== 'binary_expression') {
    return false;
  }
  const text = cond.text.replace(/\s+/g, '');
  return text === 'err!=nil' || text === 'nil!=err';
}

function isTrivialGoReturn(stmt: Node): boolean {
  if (stmt.type !== 'return_statement') {
    return false;
  }
  const normalized = stmt.text.replace(/\s+/g, ' ').trim();
  return /^return(?:\s+(?:nil|""|``|0|false|true|\{\}|\[\](?:\w+)\{\})(?:\s*,\s*(?:nil|""|``|0|false|true))*)?$/.test(
    normalized,
  );
}

function isGoDynamicSqlArg(arg: Node): boolean {
  const text = arg.text;
  if (!GO_SQL_VERB_PATTERN.test(text) || !GO_SQL_CLAUSE_PATTERN.test(text)) {
    return false;
  }
  if (arg.type === 'binary_expression') {
    return arg.text.includes('+');
  }
  if (arg.type === 'call_expression') {
    const fn = arg.childForFieldName('function');
    const sel = fn ? getSelectorParts(fn) : undefined;
    return sel?.operand === 'fmt' && sel.field === 'Sprintf';
  }
  return false;
}

function isGoPanicCall(rawStmt: Node): boolean {
  const stmt = unwrapGoExprStmt(rawStmt);
  if (stmt.type !== 'call_expression') {
    return false;
  }
  return stmt.childForFieldName('function')?.text.trim() === 'panic';
}

function evaluateGoCustomRisks(ctx: PluginRiskContext): RiskFinding[] {
  if (
    !ctx.afterDoc ||
    !ctx.lineStats ||
    ctx.lineStats.addedLineNumbers.size === 0 ||
    ctx.isTestFile
  ) {
    return [];
  }

  const addedLines = ctx.lineStats.addedLineNumbers;
  const findings: RiskFinding[] = [];
  const seenKeys = new Set<string>();
  const stack: Node[] = [ctx.afterDoc.rootNode];

  const pushUnique = (key: string, finding: RiskFinding): void => {
    if (seenKeys.has(key)) {
      return;
    }
    seenKeys.add(key);
    findings.push(finding);
  };

  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) {
      continue;
    }

    // 1. DS-ERR-001: 空 `if err != nil {}` 或仅打印吞错
    if (node.type === 'if_statement') {
      const cond = node.childForFieldName('condition');
      const consequence = node.childForFieldName('consequence');
      const range = nodeToRange(node);

      if (cond && consequence && rangeHasAddedLine(range, addedLines)) {
        if (isGoErrNotNilCondition(cond) && !/diffsonar-ignore/i.test(consequence.text)) {
          const stmts = getBlockStatements(consequence).filter((s) => s.type !== 'comment');
          if (stmts.length === 0) {
            pushUnique(
              `DS-ERR-001:${range[0]}`,
              createFinding({
                ruleId: 'DS-ERR-001',
                severity: 'high',
                category: 'error-handling',
                title: `Empty error check block (if err != nil) at line ${range[0]}`,
                summary: 'Error branch is empty and silently discards the returned Go error.',
                filePath: ctx.filePath,
                lineRange: range,
                evidence: { afterSnippet: extractLinesSnippet(ctx.afterContent, range, 5) },
                suggestedFixPrompt: `Handle or return "err" explicitly at ${ctx.filePath}:${range[0]} instead of leaving an empty if err != nil block.`,
              }),
            );
          } else if (stmts.every((s) => isGoLogOnlyStatement(s))) {
            pushUnique(
              `DS-ERR-001:${range[0]}`,
              createFinding({
                ruleId: 'DS-ERR-001',
                severity: 'high',
                category: 'error-handling',
                title: `Log-only error swallowing (if err != nil) at line ${range[0]}`,
                summary: 'Error branch only logs the error without returning or handling failure.',
                filePath: ctx.filePath,
                lineRange: range,
                evidence: { afterSnippet: extractLinesSnippet(ctx.afterContent, range, 5) },
                suggestedFixPrompt: `Return or handle "err" explicitly at ${ctx.filePath}:${range[0]} instead of only logging it.`,
              }),
            );
          }
        }

        // 2. DS-LOGIC-001: 常量条件 if true / if false
        const condText = cond.text.trim();
        if (condText === 'true' || condText === 'false') {
          pushUnique(
            `DS-LOGIC-001:cond:${range[0]}`,
            createFinding({
              ruleId: 'DS-LOGIC-001',
              severity: 'high',
              category: 'logic',
              title: `Constant condition "if ${condText}" at line ${range[0]}`,
              summary: `Branch condition is always ${condText}, leaving dead or unconditional code.`,
              filePath: ctx.filePath,
              lineRange: [range[0], range[0]],
              evidence: {
                afterSnippet: extractLinesSnippet(ctx.afterContent, [range[0], range[0]], 2),
              },
              suggestedFixPrompt: `Remove the constant "if ${condText}" guard at ${ctx.filePath}:${range[0]} and keep only the intended logic.`,
            }),
          );
        }
      }
    }

    // 3. DS-STUB-001: 函数/方法内的 panic("not implemented") 或 TODO + 空/退化返回
    if (node.type === 'function_declaration' || node.type === 'method_declaration') {
      const body = node.childForFieldName('body');
      const nameNode = node.childForFieldName('name');
      const symbolName = nameNode?.text.trim();
      const fnRange = nodeToRange(node);

      if (body && rangeHasAddedLine(fnRange, addedLines)) {
        const allChildren = getBlockStatements(body);
        const meaningful = allChildren.filter((s) => s.type !== 'comment');
        const hasAddedTodoComment = allChildren.some(
          (s) =>
            s.type === 'comment' &&
            GO_STUB_COMMENT_PATTERN.test(s.text) &&
            rangeHasAddedLine(nodeToRange(s), addedLines),
        );

        let flaggedStub = false;
        for (const stmt of meaningful) {
          if (
            isGoPanicCall(stmt) &&
            GO_STUB_PANIC_PATTERN.test(stmt.text) &&
            rangeHasAddedLine(nodeToRange(stmt), addedLines)
          ) {
            const r = nodeToRange(stmt);
            pushUnique(
              `DS-STUB-001:${fnRange[0]}`,
              createFinding({
                ruleId: 'DS-STUB-001',
                severity: 'high',
                category: 'logic',
                title: `Unimplemented stub panic in "${symbolName ?? 'func'}" at line ${r[0]}`,
                summary: `Function "${symbolName ?? 'anonymous'}" panics with an unimplemented placeholder message.`,
                filePath: ctx.filePath,
                symbolName,
                lineRange: r,
                evidence: { afterSnippet: extractLinesSnippet(ctx.afterContent, r, 4) },
                suggestedFixPrompt: `Implement "${symbolName ?? 'this function'}" at ${ctx.filePath}:${r[0]} instead of panicking with a placeholder.`,
              }),
            );
            flaggedStub = true;
            break;
          }
        }

        const firstStmt = meaningful[0];
        if (
          !flaggedStub &&
          hasAddedTodoComment &&
          (meaningful.length === 0 ||
            (meaningful.length === 1 && firstStmt !== undefined && isTrivialGoReturn(firstStmt)))
        ) {
          pushUnique(
            `DS-STUB-001:${fnRange[0]}`,
            createFinding({
              ruleId: 'DS-STUB-001',
              severity: 'high',
              category: 'logic',
              title: `Placeholder TODO stub in "${symbolName ?? 'func'}" at line ${fnRange[0]}`,
              summary: `Function "${symbolName ?? 'anonymous'}" contains a TODO placeholder with an empty or trivial return body.`,
              filePath: ctx.filePath,
              symbolName,
              lineRange: fnRange,
              evidence: { afterSnippet: extractLinesSnippet(ctx.afterContent, fnRange, 6) },
              suggestedFixPrompt: `Complete the implementation of "${symbolName ?? 'this function'}" at ${ctx.filePath}:${fnRange[0]}.`,
            }),
          );
        }
      }
    }

    // 4. DS-LOGIC-001: 同块内 return / panic / break / continue 后的不可达代码
    if (node.type === 'block') {
      const stmts = getBlockStatements(node).filter((s) => s.type !== 'comment');
      for (let i = 0; i < stmts.length - 1; i += 1) {
        const cur = stmts[i];
        const next = stmts[i + 1];
        if (!cur || !next) {
          continue;
        }
        if (!GO_TERMINAL_STATEMENTS.has(cur.type) && !isGoPanicCall(cur)) {
          continue;
        }
        const curRange = nodeToRange(cur);
        const nextRange = nodeToRange(next);
        if (rangeHasAddedLine(curRange, addedLines) || rangeHasAddedLine(nextRange, addedLines)) {
          pushUnique(
            `DS-LOGIC-001:dead:${nextRange[0]}`,
            createFinding({
              ruleId: 'DS-LOGIC-001',
              severity: 'high',
              category: 'logic',
              title: `Unreachable statement after ${cur.type.replace('_statement', '')} at line ${nextRange[0]}`,
              summary: `Statement at line ${nextRange[0]} can never execute because the preceding statement unconditionally exits the block.`,
              filePath: ctx.filePath,
              lineRange: nextRange,
              evidence: { afterSnippet: extractLinesSnippet(ctx.afterContent, nextRange, 3) },
              suggestedFixPrompt: `Remove or relocate the unreachable code at ${ctx.filePath}:${nextRange[0]}.`,
            }),
          );
          break;
        }
      }
    }

    // 5. DS-SEC-003: Go SQL fmt.Sprintf / 字符串拼接注入
    if (node.type === 'call_expression') {
      const fn = node.childForFieldName('function');
      const args = node.childForFieldName('arguments');
      const sel = fn ? getSelectorParts(fn) : undefined;
      const range = nodeToRange(node);

      if (sel && args && GO_SQL_METHODS.has(sel.field) && rangeHasAddedLine(range, addedLines)) {
        const argNodes = getNamedChildren(args);
        const hasDynamicSql = argNodes.some((arg) => isGoDynamicSqlArg(arg));
        if (hasDynamicSql) {
          pushUnique(
            `DS-SEC-003:${range[0]}`,
            createFinding({
              ruleId: 'DS-SEC-003',
              severity: 'critical',
              category: 'security',
              title: `Potential SQL injection in ${sel.operand}.${sel.field}() at line ${range[0]}`,
              summary: `SQL query passed to ${sel.field}() is dynamically built with fmt.Sprintf or string concatenation.`,
              filePath: ctx.filePath,
              lineRange: range,
              evidence: { afterSnippet: extractLinesSnippet(ctx.afterContent, range, 4) },
              suggestedFixPrompt: `Use parameterized SQL placeholders ($1 / ?) in ${sel.operand}.${sel.field}() at ${ctx.filePath}:${range[0]} instead of fmt.Sprintf or string concatenation.`,
            }),
          );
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

  return findings;
}

export const goLanguagePlugin: LanguagePlugin = {
  id: 'go',
  displayName: 'Go',
  extensions: ['.go'],
  wasmPath: resolveGrammarWasm('tree-sitter-go.wasm'),
  isTestFile(filePath: string): boolean {
    const normalized = filePath.replace(/\\/g, '/');
    return GO_TEST_FILE_PATTERN.test(normalized);
  },
  isSymbolExported(name: string): boolean {
    return GO_EXPORTED_NAME_PATTERN.test(name);
  },
  getQuerySource: loadQuery,
  normalizeSignature(rawSignature: string): string {
    return rawSignature.replace(/\s+/g, ' ').trim();
  },
  extractTestCases: extractGoTestCases,
  extractTestSkips: extractGoTestSkips,
  guardStatementSpec: {
    captureName: 'risk.panic',
    label: 'panic',
  },
  extractCustomRisks: evaluateGoCustomRisks,
};
