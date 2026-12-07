import type { Node } from 'web-tree-sitter';
import type { LineRange, RiskFinding } from '../contracts/review-report.js';
import { isJsTsPlugin } from '../plugin/types.js';
import {
  createFinding,
  extractLinesSnippet,
  type RiskRule,
  type RiskRuleContext,
  rangeHasAddedLine,
} from './types.js';

const STUB_THROW_MESSAGE_PATTERN =
  /\b(not\s+implemented|todo|fixme|unimplemented|stub|placeholder)\b/i;
const STUB_COMMENT_PATTERN = /\b(TODO|FIXME|XXX|PLACEHOLDER|STUB|IMPLEMENT\s+ME)\b/i;
const PYTHON_ABSTRACT_DECORATOR_PATTERN = /^@(?:[\w.]+\.)?(?:abstractmethod|overload)\b/;

const TS_FUNCTION_NODE_TYPES = new Set([
  'function_declaration',
  'method_definition',
  'arrow_function',
  'function_expression',
]);

const TS_SELF_COMPARE_OPERATORS = new Set(['===', '==', '<', '>', '<=', '>=']);
const PY_SELF_COMPARE_OPERATORS = new Set(['==', '<', '>', '<=', '>=']);

const TS_TERMINAL_STATEMENTS = new Set([
  'return_statement',
  'throw_statement',
  'break_statement',
  'continue_statement',
]);

const PY_TERMINAL_STATEMENTS = new Set([
  'return_statement',
  'raise_statement',
  'break_statement',
  'continue_statement',
]);

const TS_SKIP_AFTER_TERMINAL = new Set([
  'comment',
  'empty_statement',
  'function_declaration',
  'type_alias_declaration',
  'interface_declaration',
]);

const PY_TASK_SCHEDULER_NAMES = new Set(['create_task', 'ensure_future']);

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

function getNonCommentNamedChildren(node: Node): Node[] {
  const result: Node[] = [];
  for (const child of node.namedChildren) {
    if (child && child.type !== 'comment') {
      result.push(child);
    }
  }
  return result;
}

/**
 * 先序遍历 AST；当 visit 返回 false 时跳过当前节点的子树。
 */
function walkAst(root: Node, visit: (node: Node) => unknown): void {
  const stack: Node[] = [root];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) {
      continue;
    }
    if (visit(current) === false) {
      continue;
    }
    for (let i = current.childCount - 1; i >= 0; i -= 1) {
      const child = current.child(i);
      if (child) {
        stack.push(child);
      }
    }
  }
}

/**
 * 剥离表达式外层的括号节点（TS/JS 与 Python 均为 parenthesized_expression）。
 */
function unwrapParens(node: Node): Node {
  let current = node;
  while (current.type === 'parenthesized_expression') {
    const children = getNonCommentNamedChildren(current);
    if (children.length !== 1 || !children[0]) {
      break;
    }
    current = children[0];
  }
  return current;
}

/**
 * 检查函数或方法节点自身是否带有 async 关键字（不向下递归）。
 */
function hasAsyncKeyword(node: Node): boolean {
  for (let i = 0; i < node.childCount; i += 1) {
    const child = node.child(i);
    if (child && !child.isNamed && child.type === 'async') {
      return true;
    }
  }
  return false;
}

function isEmptyStringLiteral(text: string): boolean {
  const trimmed = text.trim();
  return (
    trimmed === '""' ||
    trimmed === "''" ||
    trimmed === '``' ||
    trimmed === '""""""' ||
    trimmed === "''''''"
  );
}

// ============================================================================
// Rule 1: DS-STUB-001 (Stub / Placeholder Implementation)
// ============================================================================

function extractTsFunctionName(fnNode: Node): string | undefined {
  const directName = fnNode.childForFieldName('name');
  if (directName) {
    return directName.text;
  }

  const parent = fnNode.parent;
  if (!parent) {
    return undefined;
  }
  if (parent.type === 'variable_declarator') {
    return parent.childForFieldName('name')?.text;
  }
  if (parent.type === 'pair') {
    return parent.childForFieldName('key')?.text;
  }
  if (parent.type === 'public_field_definition' || parent.type === 'field_definition') {
    return parent.childForFieldName('name')?.text ?? parent.childForFieldName('property')?.text;
  }
  if (parent.type === 'assignment_expression') {
    return parent.childForFieldName('left')?.text;
  }
  return undefined;
}

function isTsStubThrowStatement(throwNode: Node): boolean {
  const text = throwNode.text;
  if (!/\b(?:new\s+)?Error\s*\(/.test(text)) {
    return false;
  }

  // 在 throw 语句内检查传入 Error 的字符串或模板字面量参数
  let matched = false;
  walkAst(throwNode, (node) => {
    if (matched) {
      return false;
    }
    if (node.type === 'string' || node.type === 'template_string') {
      if (STUB_THROW_MESSAGE_PATTERN.test(node.text)) {
        matched = true;
        return false;
      }
    }
  });
  return matched;
}

function isDegenerateTsReturn(returnNode: Node): boolean {
  const values = getNonCommentNamedChildren(returnNode);
  if (values.length === 0) {
    return true;
  }
  if (values.length !== 1 || !values[0]) {
    return false;
  }

  const expr = unwrapParens(values[0]);
  if (
    expr.type === 'null' ||
    expr.type === 'undefined' ||
    expr.type === 'false' ||
    expr.type === 'true'
  ) {
    return true;
  }
  if (expr.type === 'identifier' && expr.text === 'undefined') {
    return true;
  }
  if (expr.type === 'number' && expr.text === '0') {
    return true;
  }
  if (
    (expr.type === 'string' || expr.type === 'template_string') &&
    isEmptyStringLiteral(expr.text)
  ) {
    return true;
  }
  if (expr.type === 'object' || expr.type === 'array') {
    return getNonCommentNamedChildren(expr).length === 0;
  }
  return false;
}

function evaluateTsStubFunctions(ctx: RiskRuleContext): RiskFinding[] {
  if (!ctx.afterDoc) {
    return [];
  }

  const findings: RiskFinding[] = [];
  const addedLines = ctx.lineStats.addedLineNumbers;

  walkAst(ctx.afterDoc.rootNode, (fnNode) => {
    if (!TS_FUNCTION_NODE_TYPES.has(fnNode.type)) {
      return;
    }

    const body = fnNode.childForFieldName('body');
    if (body?.type !== 'statement_block') {
      return;
    }

    const symbolName = extractTsFunctionName(fnNode);

    // 情况 A：函数体内包含覆盖新增行的 stub throw 语句（不跨入嵌套函数/类）
    let stubThrowNode: Node | undefined;
    walkAst(body, (child) => {
      if (
        child !== body &&
        (TS_FUNCTION_NODE_TYPES.has(child.type) ||
          child.type === 'class_declaration' ||
          child.type === 'class')
      ) {
        return false;
      }
      if (stubThrowNode) {
        return false;
      }
      if (child.type === 'throw_statement') {
        const range = nodeToRange(child);
        if (rangeHasAddedLine(range, addedLines) && isTsStubThrowStatement(child)) {
          stubThrowNode = child;
          return false;
        }
      }
    });

    if (stubThrowNode) {
      const range = nodeToRange(stubThrowNode);
      const label = symbolName ? `"${symbolName}"` : `line ${range[0]}`;
      findings.push(
        createFinding({
          ruleId: 'DS-STUB-001',
          severity: 'high',
          category: 'logic',
          title: `Unimplemented stub throw in ${label}`,
          summary: `Function ${label} throws a placeholder/not-implemented Error, indicating incomplete implementation.`,
          filePath: ctx.rawFile.filePath,
          symbolName,
          lineRange: range,
          evidence: {
            afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, range, 6),
          },
          suggestedFixPrompt: `Replace the placeholder throw statement in ${ctx.rawFile.filePath}:${range[0]} with the complete implementation.`,
        }),
      );
      return;
    }

    // 情况 B：覆盖新增行的 TODO/FIXME 等占位注释 + 空函数体或单一退化 return
    const effectiveStmts: Node[] = [];
    for (const stmt of getNamedChildren(body)) {
      if (stmt.type === 'comment' || stmt.type === 'empty_statement') {
        continue;
      }
      effectiveStmts.push(stmt);
    }

    const isDegenerateBody =
      effectiveStmts.length === 0 ||
      (effectiveStmts.length === 1 &&
        effectiveStmts[0]?.type === 'return_statement' &&
        isDegenerateTsReturn(effectiveStmts[0]));

    if (!isDegenerateBody) {
      return;
    }

    let stubCommentNode: Node | undefined;
    walkAst(body, (child) => {
      if (
        child !== body &&
        (TS_FUNCTION_NODE_TYPES.has(child.type) ||
          child.type === 'class_declaration' ||
          child.type === 'class')
      ) {
        return false;
      }
      if (stubCommentNode) {
        return false;
      }
      if (child.type === 'comment') {
        const range = nodeToRange(child);
        if (rangeHasAddedLine(range, addedLines) && STUB_COMMENT_PATTERN.test(child.text)) {
          stubCommentNode = child;
          return false;
        }
      }
    });

    if (!stubCommentNode) {
      return;
    }

    const fnRange = nodeToRange(fnNode);
    const label = symbolName ? `"${symbolName}"` : `line ${fnRange[0]}`;
    findings.push(
      createFinding({
        ruleId: 'DS-STUB-001',
        severity: 'high',
        category: 'logic',
        title: `Placeholder stub implementation in ${label}`,
        summary: `Function ${label} contains a TODO/placeholder comment with an empty or degenerate return body.`,
        filePath: ctx.rawFile.filePath,
        symbolName,
        lineRange: fnRange,
        evidence: {
          afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, fnRange, 8),
        },
        suggestedFixPrompt: `Complete the stubbed implementation of ${label} at ${ctx.rawFile.filePath}:${fnRange[0]} and remove the placeholder comment.`,
      }),
    );
  });

  return findings;
}

function hasPythonAbstractOrOverloadDecorator(fnNode: Node): boolean {
  const parent = fnNode.parent;
  if (parent?.type !== 'decorated_definition') {
    return false;
  }
  for (const child of getNamedChildren(parent)) {
    if (child.type === 'decorator' && PYTHON_ABSTRACT_DECORATOR_PATTERN.test(child.text.trim())) {
      return true;
    }
  }
  return false;
}

function isPythonDocstringStatement(stmt: Node): boolean {
  if (stmt.type !== 'expression_statement') {
    return false;
  }
  const children = getNonCommentNamedChildren(stmt);
  return children.length === 1 && children[0]?.type === 'string';
}

function isPythonEllipsisStatement(stmt: Node): boolean {
  if (stmt.type !== 'expression_statement') {
    return false;
  }
  const children = getNonCommentNamedChildren(stmt);
  return (children.length === 1 && children[0]?.type === 'ellipsis') || stmt.text.trim() === '...';
}

function isDegeneratePythonReturn(returnNode: Node): boolean {
  const values = getNonCommentNamedChildren(returnNode);
  if (values.length === 0) {
    return true;
  }
  if (values.length !== 1 || !values[0]) {
    return false;
  }

  const expr = unwrapParens(values[0]);
  if (expr.type === 'none' || expr.type === 'false' || expr.type === 'true') {
    return true;
  }
  if (expr.type === 'integer' && expr.text === '0') {
    return true;
  }
  if (expr.type === 'string' && isEmptyStringLiteral(expr.text)) {
    return true;
  }
  if (expr.type === 'dictionary' || expr.type === 'list') {
    return getNonCommentNamedChildren(expr).length === 0;
  }
  return false;
}

function evaluatePythonStubFunctions(ctx: RiskRuleContext): RiskFinding[] {
  if (!ctx.afterDoc) {
    return [];
  }

  const findings: RiskFinding[] = [];
  const addedLines = ctx.lineStats.addedLineNumbers;

  walkAst(ctx.afterDoc.rootNode, (fnNode) => {
    if (fnNode.type !== 'function_definition') {
      return;
    }
    if (hasPythonAbstractOrOverloadDecorator(fnNode)) {
      return;
    }

    const body = fnNode.childForFieldName('body');
    if (body?.type !== 'block') {
      return;
    }

    const symbolName = fnNode.childForFieldName('name')?.text;

    // 情况 A：覆盖新增行的 raise NotImplementedError
    let raiseNode: Node | undefined;
    walkAst(body, (child) => {
      if (
        child !== body &&
        (child.type === 'function_definition' || child.type === 'class_definition')
      ) {
        return false;
      }
      if (raiseNode) {
        return false;
      }
      if (child.type === 'raise_statement' && /\bNotImplementedError\b/.test(child.text)) {
        const range = nodeToRange(child);
        if (rangeHasAddedLine(range, addedLines)) {
          raiseNode = child;
          return false;
        }
      }
    });

    if (raiseNode) {
      const range = nodeToRange(raiseNode);
      const label = symbolName ? `"${symbolName}"` : `line ${range[0]}`;
      findings.push(
        createFinding({
          ruleId: 'DS-STUB-001',
          severity: 'high',
          category: 'logic',
          title: `Unimplemented NotImplementedError in ${label}`,
          summary: `Function ${label} raises NotImplementedError without @abstractmethod/@overload, indicating an unfinished stub.`,
          filePath: ctx.rawFile.filePath,
          symbolName,
          lineRange: range,
          evidence: {
            afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, range, 6),
          },
          suggestedFixPrompt: `Implement the body of ${label} at ${ctx.rawFile.filePath}:${range[0]} instead of raising NotImplementedError (or mark the method with @abstractmethod if intended as an interface).`,
        }),
      );
      return;
    }

    // 情况 B：覆盖新增行的 TODO/FIXME 等注释 + 仅 pass / ... / 退化 return（跳过首行 docstring）
    const nonCommentStmts = getNonCommentNamedChildren(body);
    let startIdx = 0;
    if (
      nonCommentStmts.length > 0 &&
      nonCommentStmts[0] &&
      isPythonDocstringStatement(nonCommentStmts[0])
    ) {
      startIdx = 1;
    }
    const effectiveStmts = nonCommentStmts.slice(startIdx);

    const isDegenerateBody =
      effectiveStmts.length === 0 ||
      (effectiveStmts.length === 1 &&
        effectiveStmts[0] !== undefined &&
        (effectiveStmts[0].type === 'pass_statement' ||
          isPythonEllipsisStatement(effectiveStmts[0]) ||
          (effectiveStmts[0].type === 'return_statement' &&
            isDegeneratePythonReturn(effectiveStmts[0]))));

    if (!isDegenerateBody) {
      return;
    }

    // tree-sitter-python 会将紧跟在 def 头之后、首条语句之前的注释挂在 function_definition 下而非 block 内
    let stubCommentNode: Node | undefined;
    walkAst(fnNode, (child) => {
      if (
        child !== fnNode &&
        (child.type === 'function_definition' || child.type === 'class_definition')
      ) {
        return false;
      }
      if (stubCommentNode) {
        return false;
      }
      if (child.type === 'comment') {
        const range = nodeToRange(child);
        if (rangeHasAddedLine(range, addedLines) && STUB_COMMENT_PATTERN.test(child.text)) {
          stubCommentNode = child;
          return false;
        }
      }
    });

    if (!stubCommentNode) {
      return;
    }

    const fnRange = nodeToRange(fnNode);
    const label = symbolName ? `"${symbolName}"` : `line ${fnRange[0]}`;
    findings.push(
      createFinding({
        ruleId: 'DS-STUB-001',
        severity: 'high',
        category: 'logic',
        title: `Placeholder stub implementation in ${label}`,
        summary: `Function ${label} contains a TODO/placeholder comment with only pass, ellipsis, or a degenerate return.`,
        filePath: ctx.rawFile.filePath,
        symbolName,
        lineRange: fnRange,
        evidence: {
          afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, fnRange, 8),
        },
        suggestedFixPrompt: `Complete the stubbed implementation of ${label} at ${ctx.rawFile.filePath}:${fnRange[0]} and remove the placeholder comment.`,
      }),
    );
  });

  return findings;
}

/**
 * DS-STUB-001: 识别新增的未实现占位函数（throw Not Implemented / TODO + 空或退化返回）。
 */
export const stubImplementationRule: RiskRule = {
  id: 'DS-STUB-001',
  evaluate(ctx: RiskRuleContext): RiskFinding[] {
    if (!ctx.plugin || !ctx.afterDoc || ctx.isTestFile) {
      return [];
    }
    if (ctx.plugin.id === 'python') {
      return evaluatePythonStubFunctions(ctx);
    }
    if (!isJsTsPlugin(ctx.plugin.id)) {
      return [];
    }
    return evaluateTsStubFunctions(ctx);
  },
};

// ============================================================================
// Rule 2: DS-LOGIC-001 (Dead Logic: Constant Condition / Self-Comparison / Unreachable)
// ============================================================================

function classifyTsConstantLiteral(rawNode: Node): 'truthy' | 'falsy' | null {
  const node = unwrapParens(rawNode);
  if (node.type === 'true') {
    return 'truthy';
  }
  if (
    node.type === 'false' ||
    node.type === 'null' ||
    node.type === 'undefined' ||
    (node.type === 'identifier' && node.text === 'undefined')
  ) {
    return 'falsy';
  }
  if (node.type === 'number') {
    if (node.text === '0') {
      return 'falsy';
    }
    if (node.text === '1') {
      return 'truthy';
    }
    return null;
  }
  if (node.type === 'string') {
    return isEmptyStringLiteral(node.text) ? 'falsy' : 'truthy';
  }
  return null;
}

function classifyPythonConstantLiteral(rawNode: Node): 'truthy' | 'falsy' | null {
  const node = unwrapParens(rawNode);
  if (node.type === 'true') {
    return 'truthy';
  }
  if (node.type === 'false' || node.type === 'none') {
    return 'falsy';
  }
  if (node.type === 'integer') {
    if (node.text === '0') {
      return 'falsy';
    }
    if (node.text === '1') {
      return 'truthy';
    }
    return null;
  }
  if (node.type === 'string') {
    return isEmptyStringLiteral(node.text) ? 'falsy' : 'truthy';
  }
  return null;
}

function isTsPureExpression(rawNode: Node): boolean {
  const node = unwrapParens(rawNode);
  if (
    node.type === 'identifier' ||
    node.type === 'this' ||
    node.type === 'number' ||
    node.type === 'string' ||
    node.type === 'true' ||
    node.type === 'false' ||
    node.type === 'null' ||
    node.type === 'undefined'
  ) {
    return true;
  }
  if (node.type === 'member_expression') {
    const objectNode = node.childForFieldName('object');
    const propertyNode = node.childForFieldName('property');
    if (!objectNode || !propertyNode) {
      return false;
    }
    return isTsPureExpression(objectNode) && propertyNode.type === 'property_identifier';
  }
  return false;
}

function isPythonPureExpression(rawNode: Node): boolean {
  const node = unwrapParens(rawNode);
  if (
    node.type === 'identifier' ||
    node.type === 'integer' ||
    node.type === 'float' ||
    node.type === 'string' ||
    node.type === 'true' ||
    node.type === 'false' ||
    node.type === 'none'
  ) {
    return true;
  }
  if (node.type === 'attribute') {
    const objectNode = node.childForFieldName('object');
    const attrNode = node.childForFieldName('attribute');
    if (!objectNode || !attrNode) {
      return false;
    }
    return isPythonPureExpression(objectNode) && attrNode.type === 'identifier';
  }
  return false;
}

function normalizeExprText(node: Node): string {
  return unwrapParens(node).text.replace(/\s+/g, '');
}

function extractPythonSingleComparison(
  node: Node,
): { left: Node; operator: string; right: Node } | null {
  const operands = getNonCommentNamedChildren(node);
  if (operands.length !== 2 || !operands[0] || !operands[1]) {
    return null;
  }

  // 单比较运算符在两个操作数之间只有 1 个匿名运算符 token
  const operators: string[] = [];
  for (let i = 0; i < node.childCount; i += 1) {
    const child = node.child(i);
    if (child && !child.isNamed) {
      const text = child.text.trim();
      if (text.length > 0) {
        operators.push(text);
      }
    }
  }
  if (operators.length !== 1 || !operators[0]) {
    return null;
  }
  return { left: operands[0], operator: operators[0], right: operands[1] };
}

function evaluateTsDeadLogic(ctx: RiskRuleContext): RiskFinding[] {
  if (!ctx.afterDoc) {
    return [];
  }

  const findings: RiskFinding[] = [];
  const addedLines = ctx.lineStats.addedLineNumbers;
  const seen = new Set<string>();

  walkAst(ctx.afterDoc.rootNode, (node) => {
    // 1. 常量条件分支
    if (
      node.type === 'if_statement' ||
      node.type === 'ternary_expression' ||
      node.type === 'while_statement'
    ) {
      const condition = node.childForFieldName('condition');
      if (condition) {
        const range = nodeToRange(condition);
        const kind = classifyTsConstantLiteral(condition);
        // 绝对放行 while (true) 和 while (1)
        const shouldReport = kind !== null && (node.type !== 'while_statement' || kind === 'falsy');

        if (shouldReport && rangeHasAddedLine(range, addedLines)) {
          const key = `const:${range[0]}:${range[1]}`;
          if (!seen.has(key)) {
            seen.add(key);
            const unwrappedText = unwrapParens(condition).text;
            findings.push(
              createFinding({
                ruleId: 'DS-LOGIC-001',
                severity: 'high',
                category: 'logic',
                title: `Constant condition "${unwrappedText}" at line ${range[0]}`,
                summary: `Condition "${unwrappedText}" is always ${kind}, making one branch permanently dead.`,
                filePath: ctx.rawFile.filePath,
                lineRange: range,
                evidence: {
                  afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, nodeToRange(node), 6),
                },
                suggestedFixPrompt: `Replace the constant condition "${unwrappedText}" at ${ctx.rawFile.filePath}:${range[0]} with the intended runtime check or remove the dead branch.`,
              }),
            );
          }
        }
      }
    }

    // 2. 自比较恒真/恒假
    if (node.type === 'binary_expression') {
      const opNode = node.childForFieldName('operator');
      const left = node.childForFieldName('left');
      const right = node.childForFieldName('right');
      if (opNode && left && right && TS_SELF_COMPARE_OPERATORS.has(opNode.text)) {
        const range = nodeToRange(node);
        if (
          rangeHasAddedLine(range, addedLines) &&
          isTsPureExpression(left) &&
          isTsPureExpression(right) &&
          normalizeExprText(left) === normalizeExprText(right)
        ) {
          const key = `self:${range[0]}:${range[1]}`;
          if (!seen.has(key)) {
            seen.add(key);
            findings.push(
              createFinding({
                ruleId: 'DS-LOGIC-001',
                severity: 'high',
                category: 'logic',
                title: `Self-comparison "${node.text}" at line ${range[0]}`,
                summary: `Expression "${node.text}" compares identical side-effect-free operands and always evaluates to a constant boolean.`,
                filePath: ctx.rawFile.filePath,
                lineRange: range,
                evidence: {
                  afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, range, 4),
                },
                suggestedFixPrompt: `Fix the self-comparison "${node.text}" at ${ctx.rawFile.filePath}:${range[0]} to compare the intended distinct variables or properties.`,
              }),
            );
          }
        }
      }
    }

    // 3. 同块不可达代码
    if (node.type === 'statement_block') {
      const stmts = getNamedChildren(node);
      for (let i = 0; i < stmts.length; i += 1) {
        const stmt = stmts[i];
        if (!stmt || !TS_TERMINAL_STATEMENTS.has(stmt.type)) {
          continue;
        }
        // 查找紧随其后的首条有效可执行语句
        let nextExecutable: Node | undefined;
        for (let j = i + 1; j < stmts.length; j += 1) {
          const candidate = stmts[j];
          if (!candidate || TS_SKIP_AFTER_TERMINAL.has(candidate.type)) {
            continue;
          }
          nextExecutable = candidate;
          break;
        }
        if (!nextExecutable) {
          break;
        }

        const termRange = nodeToRange(stmt);
        const unreachableRange = nodeToRange(nextExecutable);
        if (
          rangeHasAddedLine(termRange, addedLines) ||
          rangeHasAddedLine(unreachableRange, addedLines)
        ) {
          const key = `unreachable:${unreachableRange[0]}:${unreachableRange[1]}`;
          if (!seen.has(key)) {
            seen.add(key);
            const snippetRange: LineRange = [termRange[0], unreachableRange[1]];
            findings.push(
              createFinding({
                ruleId: 'DS-LOGIC-001',
                severity: 'high',
                category: 'logic',
                title: `Unreachable code after ${stmt.type.replace('_statement', '')} at line ${unreachableRange[0]}`,
                summary: `Statement at line ${unreachableRange[0]} can never execute because of an unconditional ${stmt.type.replace('_statement', '')} on line ${termRange[0]}.`,
                filePath: ctx.rawFile.filePath,
                lineRange: unreachableRange,
                evidence: {
                  afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, snippetRange, 6),
                },
                suggestedFixPrompt: `Remove the unreachable code at ${ctx.rawFile.filePath}:${unreachableRange[0]} or fix the control flow around line ${termRange[0]}.`,
              }),
            );
          }
        }
        // 每个 block 最多报告首条不可达语句
        break;
      }
    }
  });

  return findings;
}

function evaluatePythonDeadLogic(ctx: RiskRuleContext): RiskFinding[] {
  if (!ctx.afterDoc) {
    return [];
  }

  const findings: RiskFinding[] = [];
  const addedLines = ctx.lineStats.addedLineNumbers;
  const seen = new Set<string>();

  walkAst(ctx.afterDoc.rootNode, (node) => {
    // 1. 常量条件分支
    if (
      node.type === 'if_statement' ||
      node.type === 'elif_clause' ||
      node.type === 'while_statement' ||
      node.type === 'conditional_expression'
    ) {
      let condition: Node | null = null;
      if (node.type === 'conditional_expression') {
        // Python 三元表达式: <consequence> if <condition> else <alternative>
        const parts = getNonCommentNamedChildren(node);
        condition = parts[1] ?? null;
      } else {
        condition = node.childForFieldName('condition');
      }

      if (condition) {
        const range = nodeToRange(condition);
        const kind = classifyPythonConstantLiteral(condition);
        // 绝对放行 while True: 和 while 1:
        const shouldReport = kind !== null && (node.type !== 'while_statement' || kind === 'falsy');

        if (shouldReport && rangeHasAddedLine(range, addedLines)) {
          const key = `const:${range[0]}:${range[1]}`;
          if (!seen.has(key)) {
            seen.add(key);
            const unwrappedText = unwrapParens(condition).text;
            findings.push(
              createFinding({
                ruleId: 'DS-LOGIC-001',
                severity: 'high',
                category: 'logic',
                title: `Constant condition "${unwrappedText}" at line ${range[0]}`,
                summary: `Condition "${unwrappedText}" is always ${kind}, making one branch permanently dead.`,
                filePath: ctx.rawFile.filePath,
                lineRange: range,
                evidence: {
                  afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, nodeToRange(node), 6),
                },
                suggestedFixPrompt: `Replace the constant condition "${unwrappedText}" at ${ctx.rawFile.filePath}:${range[0]} with the intended runtime check or remove the dead branch.`,
              }),
            );
          }
        }
      }
    }

    // 2. 自比较恒真/恒假（仅单比较运算符）
    if (node.type === 'comparison_operator') {
      const parsed = extractPythonSingleComparison(node);
      if (parsed && PY_SELF_COMPARE_OPERATORS.has(parsed.operator)) {
        const range = nodeToRange(node);
        if (
          rangeHasAddedLine(range, addedLines) &&
          isPythonPureExpression(parsed.left) &&
          isPythonPureExpression(parsed.right) &&
          normalizeExprText(parsed.left) === normalizeExprText(parsed.right)
        ) {
          const key = `self:${range[0]}:${range[1]}`;
          if (!seen.has(key)) {
            seen.add(key);
            findings.push(
              createFinding({
                ruleId: 'DS-LOGIC-001',
                severity: 'high',
                category: 'logic',
                title: `Self-comparison "${node.text}" at line ${range[0]}`,
                summary: `Expression "${node.text}" compares identical side-effect-free operands and always evaluates to a constant boolean.`,
                filePath: ctx.rawFile.filePath,
                lineRange: range,
                evidence: {
                  afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, range, 4),
                },
                suggestedFixPrompt: `Fix the self-comparison "${node.text}" at ${ctx.rawFile.filePath}:${range[0]} to compare the intended distinct variables or attributes.`,
              }),
            );
          }
        }
      }
    }

    // 3. 同块不可达代码
    if (node.type === 'block') {
      const stmts = getNamedChildren(node);
      for (let i = 0; i < stmts.length; i += 1) {
        const stmt = stmts[i];
        if (!stmt || !PY_TERMINAL_STATEMENTS.has(stmt.type)) {
          continue;
        }
        let nextExecutable: Node | undefined;
        for (let j = i + 1; j < stmts.length; j += 1) {
          const candidate = stmts[j];
          if (!candidate || candidate.type === 'comment') {
            continue;
          }
          nextExecutable = candidate;
          break;
        }
        if (!nextExecutable) {
          break;
        }

        const termRange = nodeToRange(stmt);
        const unreachableRange = nodeToRange(nextExecutable);
        if (
          rangeHasAddedLine(termRange, addedLines) ||
          rangeHasAddedLine(unreachableRange, addedLines)
        ) {
          const key = `unreachable:${unreachableRange[0]}:${unreachableRange[1]}`;
          if (!seen.has(key)) {
            seen.add(key);
            const snippetRange: LineRange = [termRange[0], unreachableRange[1]];
            findings.push(
              createFinding({
                ruleId: 'DS-LOGIC-001',
                severity: 'high',
                category: 'logic',
                title: `Unreachable code after ${stmt.type.replace('_statement', '')} at line ${unreachableRange[0]}`,
                summary: `Statement at line ${unreachableRange[0]} can never execute because of an unconditional ${stmt.type.replace('_statement', '')} on line ${termRange[0]}.`,
                filePath: ctx.rawFile.filePath,
                lineRange: unreachableRange,
                evidence: {
                  afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, snippetRange, 6),
                },
                suggestedFixPrompt: `Remove the unreachable code at ${ctx.rawFile.filePath}:${unreachableRange[0]} or fix the control flow around line ${termRange[0]}.`,
              }),
            );
          }
        }
        break;
      }
    }
  });

  return findings;
}

/**
 * DS-LOGIC-001: 识别新增的常量条件分支、自比较恒真/恒假表达式及同块不可达代码。
 */
export const deadLogicRule: RiskRule = {
  id: 'DS-LOGIC-001',
  evaluate(ctx: RiskRuleContext): RiskFinding[] {
    if (!ctx.plugin || !ctx.afterDoc || ctx.isTestFile) {
      return [];
    }
    if (ctx.plugin.id === 'python') {
      return evaluatePythonDeadLogic(ctx);
    }
    if (!isJsTsPlugin(ctx.plugin.id)) {
      return [];
    }
    return evaluateTsDeadLogic(ctx);
  },
};

// ============================================================================
// Rule 3: DS-ASYNC-001 (Async Anti-Patterns)
// ============================================================================

function isAsyncCallbackArg(argsNode: Node | null): boolean {
  if (!argsNode) {
    return false;
  }
  const firstArg = getNonCommentNamedChildren(argsNode)[0];
  if (!firstArg) {
    return false;
  }
  const unwrapped = unwrapParens(firstArg);
  if (unwrapped.type !== 'arrow_function' && unwrapped.type !== 'function_expression') {
    return false;
  }
  return hasAsyncKeyword(unwrapped);
}

function collectTsAsyncFunctionNames(root: Node): Set<string> {
  const names = new Set<string>();
  walkAst(root, (node) => {
    if (node.type === 'function_declaration' || node.type === 'method_definition') {
      if (hasAsyncKeyword(node)) {
        const nameNode = node.childForFieldName('name');
        if (nameNode) {
          names.add(nameNode.text);
        }
      }
      return;
    }

    if (node.type === 'variable_declarator') {
      const nameNode = node.childForFieldName('name');
      const valueNode = node.childForFieldName('value');
      if (nameNode?.type !== 'identifier' || !valueNode) {
        return;
      }
      const unwrapped = unwrapParens(valueNode);
      if (
        (unwrapped.type === 'arrow_function' || unwrapped.type === 'function_expression') &&
        hasAsyncKeyword(unwrapped)
      ) {
        names.add(nameNode.text);
      }
    }
  });
  return names;
}

function extractTsDirectCalleeName(callNode: Node): string | undefined {
  const funcNode = callNode.childForFieldName('function');
  if (!funcNode) {
    return undefined;
  }
  if (funcNode.type === 'identifier') {
    return funcNode.text;
  }
  if (funcNode.type === 'member_expression') {
    const obj = funcNode.childForFieldName('object');
    const prop = funcNode.childForFieldName('property');
    if (obj?.type === 'this' && prop?.type === 'property_identifier') {
      return prop.text;
    }
  }
  return undefined;
}

function evaluateTsAsyncAntiPatterns(ctx: RiskRuleContext): RiskFinding[] {
  if (!ctx.afterDoc) {
    return [];
  }

  const findings: RiskFinding[] = [];
  const addedLines = ctx.lineStats.addedLineNumbers;
  const seen = new Set<string>();
  const asyncNames = collectTsAsyncFunctionNames(ctx.afterDoc.rootNode);

  walkAst(ctx.afterDoc.rootNode, (node) => {
    // 模式 A：*.forEach(async (...) => ...)
    if (node.type === 'call_expression') {
      const funcNode = node.childForFieldName('function');
      if (
        funcNode?.type === 'member_expression' &&
        funcNode.childForFieldName('property')?.text === 'forEach' &&
        isAsyncCallbackArg(node.childForFieldName('arguments'))
      ) {
        const range = nodeToRange(node);
        const key = `foreach:${range[0]}:${range[1]}`;
        if (rangeHasAddedLine(range, addedLines) && !seen.has(key)) {
          seen.add(key);
          findings.push(
            createFinding({
              ruleId: 'DS-ASYNC-001',
              severity: 'high',
              category: 'async',
              title: `Async callback passed to Array.forEach at line ${range[0]}`,
              summary:
                'Array.prototype.forEach ignores returned Promises, so async iterations run concurrently without awaiting or propagating rejections.',
              filePath: ctx.rawFile.filePath,
              lineRange: range,
              evidence: {
                afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, range, 6),
              },
              suggestedFixPrompt: `Replace .forEach(async ...) at ${ctx.rawFile.filePath}:${range[0]} with a for...of loop (sequential) or await Promise.all(items.map(async ...)) (concurrent).`,
            }),
          );
        }
      }
    }

    // 模式 B：new Promise(async (...) => ...)
    if (node.type === 'new_expression') {
      const ctor = node.childForFieldName('constructor');
      if (ctor?.text === 'Promise' && isAsyncCallbackArg(node.childForFieldName('arguments'))) {
        const range = nodeToRange(node);
        const key = `promise:${range[0]}:${range[1]}`;
        if (rangeHasAddedLine(range, addedLines) && !seen.has(key)) {
          seen.add(key);
          findings.push(
            createFinding({
              ruleId: 'DS-ASYNC-001',
              severity: 'high',
              category: 'async',
              title: `Async executor passed to new Promise at line ${range[0]}`,
              summary:
                'Passing an async function as the Promise executor hides thrown errors from the outer Promise and can leave it permanently unsettled.',
              filePath: ctx.rawFile.filePath,
              lineRange: range,
              evidence: {
                afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, range, 6),
              },
              suggestedFixPrompt: `Refactor new Promise(async ...) at ${ctx.rawFile.filePath}:${range[0]} into a regular async function using await directly.`,
            }),
          );
        }
      }
    }

    // 模式 C：async 函数体内直接调用同文件 async 函数但未 await（排除 void / .then/.catch/.finally）
    if (TS_FUNCTION_NODE_TYPES.has(node.type) && hasAsyncKeyword(node)) {
      const body = node.childForFieldName('body');
      if (!body || asyncNames.size === 0) {
        return;
      }

      walkAst(body, (child) => {
        // 不跨入嵌套函数，避免误判非 async 嵌套函数或重复遍历嵌套 async 函数
        if (child !== body && TS_FUNCTION_NODE_TYPES.has(child.type)) {
          return false;
        }
        if (child.type !== 'expression_statement') {
          return;
        }

        const exprs = getNonCommentNamedChildren(child);
        if (exprs.length !== 1 || !exprs[0]) {
          return;
        }
        const expr = unwrapParens(exprs[0]);
        // await_expression、void foo() (unary_expression)、foo().then() 都不会匹配此处的直接调用
        if (expr.type !== 'call_expression') {
          return;
        }

        const calleeName = extractTsDirectCalleeName(expr);
        if (!calleeName || !asyncNames.has(calleeName)) {
          return;
        }

        const range = nodeToRange(child);
        const key = `unawaited:${range[0]}:${range[1]}:${calleeName}`;
        if (!rangeHasAddedLine(range, addedLines) || seen.has(key)) {
          return;
        }

        seen.add(key);
        findings.push(
          createFinding({
            ruleId: 'DS-ASYNC-001',
            severity: 'high',
            category: 'async',
            title: `Unawaited async call "${calleeName}()" at line ${range[0]}`,
            summary: `Async function "${calleeName}" is invoked as a standalone statement inside an async context without await, risking silent unhandled rejections or race conditions.`,
            filePath: ctx.rawFile.filePath,
            symbolName: calleeName,
            lineRange: range,
            evidence: {
              afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, range, 4),
            },
            suggestedFixPrompt: `Add "await" before "${calleeName}(...)" at ${ctx.rawFile.filePath}:${range[0]}, or explicitly mark fire-and-forget calls with "void" and attach error handling.`,
          }),
        );
      });
    }
  });

  return findings;
}

function collectPythonAsyncFunctionNames(root: Node): Set<string> {
  const names = new Set<string>();
  walkAst(root, (node) => {
    if (node.type === 'function_definition' && hasAsyncKeyword(node)) {
      const nameNode = node.childForFieldName('name');
      if (nameNode) {
        names.add(nameNode.text);
      }
    }
  });
  return names;
}

function extractPythonDirectCalleeName(callNode: Node): string | undefined {
  const funcNode = callNode.childForFieldName('function');
  if (!funcNode) {
    return undefined;
  }
  if (funcNode.type === 'identifier') {
    if (PY_TASK_SCHEDULER_NAMES.has(funcNode.text)) {
      return undefined;
    }
    return funcNode.text;
  }
  if (funcNode.type === 'attribute') {
    const obj = funcNode.childForFieldName('object');
    const attr = funcNode.childForFieldName('attribute');
    if (!obj || !attr) {
      return undefined;
    }
    if (PY_TASK_SCHEDULER_NAMES.has(attr.text)) {
      return undefined;
    }
    if (obj.type === 'identifier' && (obj.text === 'self' || obj.text === 'cls')) {
      return attr.text;
    }
  }
  return undefined;
}

function evaluatePythonAsyncAntiPatterns(ctx: RiskRuleContext): RiskFinding[] {
  if (!ctx.afterDoc) {
    return [];
  }

  const asyncNames = collectPythonAsyncFunctionNames(ctx.afterDoc.rootNode);
  if (asyncNames.size === 0) {
    return [];
  }

  const findings: RiskFinding[] = [];
  const addedLines = ctx.lineStats.addedLineNumbers;
  const seen = new Set<string>();

  walkAst(ctx.afterDoc.rootNode, (fnNode) => {
    if (fnNode.type !== 'function_definition' || !hasAsyncKeyword(fnNode)) {
      return;
    }
    const body = fnNode.childForFieldName('body');
    if (!body) {
      return;
    }

    walkAst(body, (child) => {
      if (
        child !== body &&
        (child.type === 'function_definition' || child.type === 'class_definition')
      ) {
        return false;
      }
      if (child.type !== 'expression_statement') {
        return;
      }

      const exprs = getNonCommentNamedChildren(child);
      if (exprs.length !== 1 || !exprs[0]) {
        return;
      }
      const expr = unwrapParens(exprs[0]);
      // await foo() 的节点类型为 await，不会匹配此处的 call
      if (expr.type !== 'call') {
        return;
      }

      const calleeName = extractPythonDirectCalleeName(expr);
      if (!calleeName || !asyncNames.has(calleeName)) {
        return;
      }

      const range = nodeToRange(child);
      const key = `unawaited:${range[0]}:${range[1]}:${calleeName}`;
      if (!rangeHasAddedLine(range, addedLines) || seen.has(key)) {
        return;
      }

      seen.add(key);
      findings.push(
        createFinding({
          ruleId: 'DS-ASYNC-001',
          severity: 'high',
          category: 'async',
          title: `Unawaited coroutine call "${calleeName}()" at line ${range[0]}`,
          summary: `Coroutine "${calleeName}" is called as a standalone statement inside an async function without await, so it will never execute.`,
          filePath: ctx.rawFile.filePath,
          symbolName: calleeName,
          lineRange: range,
          evidence: {
            afterSnippet: extractLinesSnippet(ctx.rawFile.afterContent, range, 4),
          },
          suggestedFixPrompt: `Add "await" before "${calleeName}(...)" at ${ctx.rawFile.filePath}:${range[0]} or schedule it explicitly with asyncio.create_task(...).`,
        }),
      );
    });
  });

  return findings;
}

/**
 * DS-ASYNC-001: 识别高风险异步反模式（forEach(async)、new Promise(async)、同文件未 await 的 async 调用）。
 */
export const asyncAntiPatternRule: RiskRule = {
  id: 'DS-ASYNC-001',
  evaluate(ctx: RiskRuleContext): RiskFinding[] {
    if (!ctx.plugin || !ctx.afterDoc || ctx.isTestFile) {
      return [];
    }
    if (ctx.plugin.id === 'python') {
      return evaluatePythonAsyncAntiPatterns(ctx);
    }
    if (!isJsTsPlugin(ctx.plugin.id)) {
      return [];
    }
    return evaluateTsAsyncAntiPatterns(ctx);
  },
};
