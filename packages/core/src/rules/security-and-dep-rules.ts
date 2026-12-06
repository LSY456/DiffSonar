import type { Node } from 'web-tree-sitter';
import type { LineRange, RiskFinding } from '../contracts/review-report.js';
import type { ParsedDocument } from '../parser/tree-sitter.js';
import { createFinding, type RiskRule, type RiskRuleContext, rangeHasAddedLine } from './types.js';

const SECRET_PATTERNS: Array<{ regex: RegExp; label: string }> = [
  { regex: /\bsk-[A-Za-z0-9_-]{20,}\b/, label: 'OpenAI / API Secret Key (sk-...)' },
  { regex: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/, label: 'GitHub Personal/OAuth Token' },
  { regex: /\bAKIA[0-9A-Z]{16}\b/, label: 'AWS Access Key ID' },
  { regex: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, label: 'Private Key Material' },
  {
    regex:
      /\b(api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token)\s*[:=]\s*['"][A-Za-z0-9+/=_-]{20,}['"]/i,
    label: 'Hardcoded Secret Assignment',
  },
];

const PLACEHOLDER_HINT =
  /(dummy|mock|fake|test[-_]?key|example|placeholder|changeme|your[-_]?api[-_]?key|xxxx)/i;

const DANGEROUS_EXEC_PATTERNS: Array<{ regex: RegExp; label: string }> = [
  { regex: /\beval\s*\(/, label: 'Dynamic eval() execution' },
  { regex: /\bnew\s+Function\s*\(/, label: 'Dynamic new Function() execution' },
  { regex: /\bshell\s*=\s*True\b/, label: 'Python subprocess with shell=True' },
  {
    regex: /\b(exec|execSync)\s*\(\s*`[^`]*\$\{/,
    label: 'Shell exec() with template interpolation',
  },
];

function collectAstDangerousExecs(
  doc: ParsedDocument,
  addedLines: ReadonlySet<number>,
): Array<{ label: string; range: LineRange; snippet: string }> {
  const results: Array<{ label: string; range: LineRange; snippet: string }> = [];
  const seenLines = new Set<number>();
  const stack: Node[] = [doc.rootNode];

  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) {
      continue;
    }

    const range: LineRange = [node.startPosition.row + 1, node.endPosition.row + 1];

    if (node.type === 'call_expression') {
      const fn = node.childForFieldName('function');
      const fnText = fn?.text.trim() ?? '';
      let label: string | undefined;

      if (fnText === 'eval') {
        label = 'Dynamic eval() execution';
      } else if (
        fnText === 'exec' ||
        fnText === 'execSync' ||
        fnText.endsWith('.exec') ||
        fnText.endsWith('.execSync')
      ) {
        const args = node.childForFieldName('arguments');
        if (args?.text.includes('${')) {
          label = 'Shell exec() with template interpolation';
        }
      }

      if (label && rangeHasAddedLine(range, addedLines) && !seenLines.has(range[0])) {
        seenLines.add(range[0]);
        results.push({ label, range, snippet: node.text.split('\n')[0]?.trim() ?? node.text });
      }
    } else if (node.type === 'new_expression') {
      const ctor = node.childForFieldName('constructor');
      if (
        ctor?.text.trim() === 'Function' &&
        rangeHasAddedLine(range, addedLines) &&
        !seenLines.has(range[0])
      ) {
        seenLines.add(range[0]);
        results.push({
          label: 'Dynamic new Function() execution',
          range,
          snippet: node.text.split('\n')[0]?.trim() ?? node.text,
        });
      }
    } else if (node.type === 'keyword_argument') {
      const nameNode = node.childForFieldName('name');
      const valNode = node.childForFieldName('value');
      if (
        nameNode?.text === 'shell' &&
        valNode?.text === 'True' &&
        rangeHasAddedLine(range, addedLines) &&
        !seenLines.has(range[0])
      ) {
        seenLines.add(range[0]);
        results.push({
          label: 'Python subprocess with shell=True',
          range,
          snippet: node.parent?.text.split('\n')[0]?.trim() ?? node.text,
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

  return results;
}

const SENSITIVE_PATH_PATTERNS: Array<{ regex: RegExp; label: string }> = [
  { regex: /(^|\/)\.github\/workflows\/.+\.ya?ml$/i, label: 'CI/CD Workflow' },
  { regex: /(^|\/)migrations?\//i, label: 'Database Migration' },
  {
    regex:
      /(^|\/)(auth|permission|permissions|rbac|security)(\/|$)|(^|\/)[^/]*(auth|permission|rbac|security)[^/]*\.(ts|tsx|js|py)$/i,
    label: 'Auth / Permission Module',
  },
  { regex: /(^|\/)Dockerfile(\..+)?$/i, label: 'Container Build Definition' },
  { regex: /(^|\/)\.env(\..+)?$/i, label: 'Environment Config File' },
];

const DEPENDENCY_FILE_PATTERN =
  /(^|\/)(package\.json|pyproject\.toml|requirements.*\.txt|Dockerfile(\..+)?|Makefile)$/i;

/**
 * DS-SEC-001: Hardcoded secrets or dangerous dynamic execution introduced in added lines.
 */
export const secretAndDangerousExecRule: RiskRule = {
  id: 'DS-SEC-001',
  evaluate(ctx: RiskRuleContext): RiskFinding[] {
    if (!ctx.rawFile.afterContent) {
      return [];
    }
    const normalizedPath = ctx.rawFile.filePath.replace(/\\/g, '/');
    if (normalizedPath.endsWith('.env.example')) {
      return [];
    }

    const lines = ctx.rawFile.afterContent.replace(/\r\n/g, '\n').split('\n');
    const findings: RiskFinding[] = [];

    for (const lineNum of ctx.lineStats.addedLineNumbers) {
      const lineText = lines[lineNum - 1];
      if (!lineText) {
        continue;
      }
      const trimmed = lineText.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('*')) {
        continue;
      }

      let matchedSecret = false;
      if (!PLACEHOLDER_HINT.test(lineText)) {
        for (const pattern of SECRET_PATTERNS) {
          if (pattern.regex.test(lineText)) {
            matchedSecret = true;
            findings.push(
              createFinding({
                ruleId: 'DS-SEC-001',
                severity: 'critical',
                category: 'security',
                title: `Possible hardcoded secret: ${pattern.label}`,
                summary: `Detected potential credential material matching ${pattern.label} at line ${lineNum}.`,
                filePath: ctx.rawFile.filePath,
                lineRange: [lineNum, lineNum],
                evidence: { afterSnippet: '[REDACTED — inspect line locally]' },
                suggestedFixPrompt: `Remove the hardcoded secret at ${ctx.rawFile.filePath}:${lineNum} and load it from environment variables or a secret manager.`,
              }),
            );
            break;
          }
        }
      }

      const isDocFile = /\.(md|mdx|rst|txt)$/i.test(normalizedPath);
      if (matchedSecret || ctx.isTestFile || ctx.afterDoc || isDocFile) {
        continue;
      }

      for (const pattern of DANGEROUS_EXEC_PATTERNS) {
        if (pattern.regex.test(lineText)) {
          findings.push(
            createFinding({
              ruleId: 'DS-SEC-001',
              severity: 'critical',
              category: 'security',
              title: `Dangerous execution pattern: ${pattern.label}`,
              summary: `Added ${pattern.label} at line ${lineNum}, introducing potential code or command injection risk.`,
              filePath: ctx.rawFile.filePath,
              lineRange: [lineNum, lineNum],
              evidence: { afterSnippet: trimmed },
              suggestedFixPrompt: `Replace ${pattern.label} at ${ctx.rawFile.filePath}:${lineNum} with a safe parameterized API (e.g. execFile / subprocess argument list).`,
            }),
          );
          break;
        }
      }
    }

    if (ctx.afterDoc && !ctx.isTestFile) {
      for (const hit of collectAstDangerousExecs(ctx.afterDoc, ctx.lineStats.addedLineNumbers)) {
        findings.push(
          createFinding({
            ruleId: 'DS-SEC-001',
            severity: 'critical',
            category: 'security',
            title: `Dangerous execution pattern: ${hit.label}`,
            summary: `Added ${hit.label} at line ${hit.range[0]}, introducing potential code or command injection risk.`,
            filePath: ctx.rawFile.filePath,
            lineRange: hit.range,
            evidence: { afterSnippet: hit.snippet },
            suggestedFixPrompt: `Replace ${hit.label} at ${ctx.rawFile.filePath}:${hit.range[0]} with a safe parameterized API (e.g. execFile / subprocess argument list).`,
          }),
        );
      }
    }

    return findings;
  },
};

/**
 * DS-SEC-002: Sensitive boundary path modified (workflows, migrations, auth, Dockerfile, .env).
 */
export const sensitivePathRule: RiskRule = {
  id: 'DS-SEC-002',
  evaluate(ctx: RiskRuleContext): RiskFinding[] {
    const normalizedPath = ctx.rawFile.filePath.replace(/\\/g, '/');
    if (normalizedPath.endsWith('.env.example')) {
      return [];
    }

    for (const pattern of SENSITIVE_PATH_PATTERNS) {
      if (pattern.regex.test(normalizedPath)) {
        const firstLine = ctx.rawFile.hunks[0]?.newStart ?? 1;
        return [
          createFinding({
            ruleId: 'DS-SEC-002',
            severity: 'medium',
            category: 'security',
            title: `Sensitive file modified (${pattern.label})`,
            summary: `Changes touch sensitive boundary file "${normalizedPath}" (${pattern.label}). Confirm this was within the intended task scope.`,
            filePath: ctx.rawFile.filePath,
            lineRange: [Math.max(1, firstLine), Math.max(1, firstLine)],
            suggestedFixPrompt: `Confirm whether modifying sensitive file ${normalizedPath} was strictly required for the requested change.`,
          }),
        ];
      }
    }

    return [];
  },
};

interface PackageJsonShape {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
}

function safeParsePackageJson(content: string | undefined): PackageJsonShape | undefined {
  if (!content) {
    return undefined;
  }
  try {
    return JSON.parse(content) as PackageJsonShape;
  } catch {
    return undefined;
  }
}

function diffRecordKeys(
  before: Record<string, string> | undefined,
  after: Record<string, string> | undefined,
): { added: string[]; removed: string[]; changed: string[] } {
  const b = before ?? {};
  const a = after ?? {};
  const added: string[] = [];
  const removed: string[] = [];
  const changed: string[] = [];

  for (const [key, val] of Object.entries(a)) {
    if (!(key in b)) {
      added.push(`${key}@${val}`);
    } else if (b[key] !== val) {
      changed.push(`${key} (${b[key]} -> ${val})`);
    }
  }
  for (const key of Object.keys(b)) {
    if (!(key in a)) {
      removed.push(key);
    }
  }
  return { added, removed, changed };
}

/**
 * DS-DEP-001: Silent third-party dependency or build script mutation.
 */
export const dependencyMutationRule: RiskRule = {
  id: 'DS-DEP-001',
  evaluate(ctx: RiskRuleContext): RiskFinding[] {
    const normalizedPath = ctx.rawFile.filePath.replace(/\\/g, '/');
    if (!DEPENDENCY_FILE_PATTERN.test(normalizedPath)) {
      return [];
    }

    if (normalizedPath.endsWith('package.json')) {
      const beforePkg = safeParsePackageJson(ctx.rawFile.beforeContent);
      const afterPkg = safeParsePackageJson(ctx.rawFile.afterContent);
      if (!afterPkg) {
        return [];
      }

      const depDiff = diffRecordKeys(beforePkg?.dependencies, afterPkg.dependencies);
      const devDepDiff = diffRecordKeys(beforePkg?.devDependencies, afterPkg.devDependencies);
      const scriptDiff = diffRecordKeys(beforePkg?.scripts, afterPkg.scripts);

      const details: string[] = [];
      if (depDiff.added.length > 0) details.push(`+deps: ${depDiff.added.join(', ')}`);
      if (depDiff.removed.length > 0) details.push(`-deps: ${depDiff.removed.join(', ')}`);
      if (depDiff.changed.length > 0) details.push(`~deps: ${depDiff.changed.join(', ')}`);
      if (devDepDiff.added.length > 0) details.push(`+devDeps: ${devDepDiff.added.join(', ')}`);
      if (devDepDiff.removed.length > 0) details.push(`-devDeps: ${devDepDiff.removed.join(', ')}`);
      if (
        scriptDiff.added.length > 0 ||
        scriptDiff.changed.length > 0 ||
        scriptDiff.removed.length > 0
      ) {
        details.push(
          `scripts modified: ${[...scriptDiff.added, ...scriptDiff.changed, ...scriptDiff.removed].join(', ')}`,
        );
      }

      if (details.length === 0) {
        return [];
      }

      return [
        createFinding({
          ruleId: 'DS-DEP-001',
          severity: 'high',
          category: 'dependency',
          title: `Dependencies or scripts modified in ${normalizedPath}`,
          summary: details.join(' | '),
          filePath: ctx.rawFile.filePath,
          lineRange: [1, 1],
          evidence: { afterSnippet: details.join('\n') },
          suggestedFixPrompt: `Verify all dependency/script changes in ${normalizedPath} (${details.join('; ')}) are intentional and trusted.`,
        }),
      ];
    }

    // Generic dependency / build file (pyproject.toml, requirements*.txt, Dockerfile, Makefile)
    const addedEntries = ctx.rawFile.hunks
      .flatMap((h) => h.lines)
      .filter((l) => l.startsWith('+') && l.slice(1).trim().length > 0)
      .map((l) => l.slice(1).trim());

    if (addedEntries.length === 0) {
      return [];
    }

    return [
      createFinding({
        ruleId: 'DS-DEP-001',
        severity: 'high',
        category: 'dependency',
        title: `Build/dependency manifest modified: ${normalizedPath}`,
        summary: `Added ${addedEntries.length} line(s) in ${normalizedPath}. Verify no unapproved packages or build commands were introduced.`,
        filePath: ctx.rawFile.filePath,
        lineRange: [
          Math.max(1, ctx.rawFile.hunks[0]?.newStart ?? 1),
          Math.max(1, ctx.rawFile.hunks[0]?.newStart ?? 1),
        ],
        evidence: { afterSnippet: addedEntries.slice(0, 6).join('\n') },
        suggestedFixPrompt: `Audit the added dependencies/build directives in ${normalizedPath}.`,
      }),
    ];
  },
};

const DOC_FILE_PATTERN = /\.(md|mdx|rst|txt)$/i;
const SQL_VERB_RE = /\b(SELECT|INSERT|UPDATE|DELETE|DROP|ALTER)\b/i;
const SQL_CLAUSE_RE = /\b(FROM|INTO|SET|WHERE|TABLE|VALUES)\b/i;

const JS_SQL_CALL_NAMES = new Set([
  'query',
  'execute',
  'raw',
  '$queryRawUnsafe',
  '$executeRawUnsafe',
]);
const PY_SQL_CALL_NAMES = new Set(['execute', 'executemany']);
const SAFE_YAML_LOADERS = new Set([
  'SafeLoader',
  'CSafeLoader',
  'BaseLoader',
  'CBaseLoader',
  'FullLoader',
]);

interface InjectionHit {
  title: string;
  summary: string;
  range: LineRange;
  snippet: string;
  fixHint: string;
}

function looksLikeSqlText(text: string): boolean {
  return SQL_VERB_RE.test(text) && SQL_CLAUSE_RE.test(text);
}

/**
 * 判断子树中是否包含指定类型的 AST 节点（非递归 DFS 栈）。
 */
function hasDescendantOfType(root: Node, targetType: string): boolean {
  const stack: Node[] = [root];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) {
      continue;
    }
    if (current.type === targetType) {
      return true;
    }
    for (let i = current.childCount - 1; i >= 0; i -= 1) {
      const child = current.child(i);
      if (child) {
        stack.push(child);
      }
    }
  }
  return false;
}

/**
 * 判断 TS/JS 节点是否为纯静态字符串字面量（不含插值）。
 */
function isStaticJsString(node: Node): boolean {
  if (node.type === 'string') {
    return true;
  }
  if (node.type === 'template_string') {
    return !hasDescendantOfType(node, 'template_substitution');
  }
  return false;
}

/**
 * 判断字符串 `+` 拼接表达式是否同时包含字符串字面量与动态表达式（排除纯常量拼接）。
 */
function isDynamicStringConcat(root: Node, isPython: boolean): boolean {
  let hasStringLiteral = false;
  let hasDynamicPart = false;
  const stack: Node[] = [root];

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) {
      continue;
    }
    const isBinaryPlus = isPython
      ? current.type === 'binary_operator' && current.childForFieldName('operator')?.text === '+'
      : current.type === 'binary_expression' && current.childForFieldName('operator')?.text === '+';

    if (isBinaryPlus) {
      const left = current.childForFieldName('left');
      const right = current.childForFieldName('right');
      if (right) {
        stack.push(right);
      }
      if (left) {
        stack.push(left);
      }
      continue;
    }

    const isStatic = isPython
      ? current.type === 'string' && !hasDescendantOfType(current, 'interpolation')
      : isStaticJsString(current);

    if (isStatic) {
      hasStringLiteral = true;
    } else {
      hasDynamicPart = true;
    }
  }

  return hasStringLiteral && hasDynamicPart;
}

function getJsCallMethodName(fnNode: Node | null): string {
  if (!fnNode) {
    return '';
  }
  if (fnNode.type === 'identifier') {
    return fnNode.text.trim();
  }
  if (fnNode.type === 'member_expression') {
    return fnNode.childForFieldName('property')?.text.trim() ?? '';
  }
  return '';
}

function isJsDynamicSqlArg(arg: Node): boolean {
  if (!looksLikeSqlText(arg.text)) {
    return false;
  }
  if (arg.type === 'template_string') {
    return hasDescendantOfType(arg, 'template_substitution');
  }
  if (arg.type === 'binary_expression' && arg.childForFieldName('operator')?.text === '+') {
    return isDynamicStringConcat(arg, false);
  }
  return false;
}

function isPythonDynamicSqlArg(arg: Node): boolean {
  const expr = arg.type === 'keyword_argument' ? arg.childForFieldName('value') : arg;
  if (!expr || !looksLikeSqlText(expr.text)) {
    return false;
  }
  // Python f-string 插值
  if (
    (expr.type === 'string' || expr.type === 'concatenated_string') &&
    hasDescendantOfType(expr, 'interpolation')
  ) {
    return true;
  }
  // Python `%` 格式化或 `+` 拼接
  if (expr.type === 'binary_operator') {
    const op = expr.childForFieldName('operator')?.text;
    if (op === '%') {
      const left = expr.childForFieldName('left');
      return Boolean(left && (left.type === 'string' || left.type === 'concatenated_string'));
    }
    if (op === '+') {
      return isDynamicStringConcat(expr, true);
    }
  }
  // Python `.format(...)` 调用
  if (expr.type === 'call') {
    const fn = expr.childForFieldName('function');
    if (fn?.type === 'attribute' && fn.childForFieldName('attribute')?.text === 'format') {
      return true;
    }
  }
  return false;
}

function extractLoaderIdentifier(node: Node | null): string {
  if (!node) {
    return '';
  }
  if (node.type === 'identifier') {
    return node.text.trim();
  }
  if (node.type === 'attribute') {
    return node.childForFieldName('attribute')?.text.trim() ?? '';
  }
  return '';
}

/**
 * 检查 yaml.load(...) 是否显式传入了安全的 Loader 参数。
 */
function hasSafeYamlLoader(argsNode: Node | null): boolean {
  if (!argsNode) {
    return false;
  }
  let positionalIndex = 0;
  for (const arg of argsNode.namedChildren) {
    if (!arg) {
      continue;
    }
    if (arg.type === 'keyword_argument') {
      const key = arg.childForFieldName('name')?.text.trim();
      if (key === 'Loader') {
        const loaderName = extractLoaderIdentifier(arg.childForFieldName('value'));
        if (SAFE_YAML_LOADERS.has(loaderName)) {
          return true;
        }
      }
      continue;
    }
    // 第二个位置参数为 Loader
    if (positionalIndex === 1) {
      const loaderName = extractLoaderIdentifier(arg);
      if (SAFE_YAML_LOADERS.has(loaderName)) {
        return true;
      }
    }
    positionalIndex += 1;
  }
  return false;
}

function firstLineSnippet(node: Node): string {
  return node.text.split('\n')[0]?.trim() ?? node.text;
}

/**
 * 使用非递归 DFS 栈扫描 AST，收集 SQL 注入、DOM XSS 与不安全反序列化命中项。
 */
function collectAstInjections(
  doc: ParsedDocument,
  addedLines: ReadonlySet<number>,
): InjectionHit[] {
  const hits: InjectionHit[] = [];
  const seenLines = new Set<number>();
  const stack: Node[] = [doc.rootNode];

  const recordHit = (range: LineRange, hit: Omit<InjectionHit, 'range'>): void => {
    if (!rangeHasAddedLine(range, addedLines) || seenLines.has(range[0])) {
      return;
    }
    seenLines.add(range[0]);
    hits.push({ ...hit, range });
  };

  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) {
      continue;
    }

    const range: LineRange = [node.startPosition.row + 1, node.endPosition.row + 1];

    if (node.type === 'call_expression') {
      const fn = node.childForFieldName('function');
      const fnText = fn?.text.trim() ?? '';

      // DOM XSS: document.write / document.writeln
      if (
        fnText === 'document.write' ||
        fnText === 'document.writeln' ||
        fnText === 'window.document.write' ||
        fnText === 'window.document.writeln'
      ) {
        recordHit(range, {
          title: `DOM XSS sink: ${fnText}()`,
          summary: `Added ${fnText}() call at line ${range[0]}, which writes raw HTML directly into the document.`,
          snippet: firstLineSnippet(node),
          fixHint: `Avoid ${fnText}(); use safe DOM APIs such as textContent or createElement().`,
        });
      } else {
        // TS/JS SQL 动态拼接或模板插值
        const methodName = getJsCallMethodName(fn);
        if (JS_SQL_CALL_NAMES.has(methodName)) {
          const argsNode = node.childForFieldName('arguments');
          if (argsNode) {
            for (const arg of argsNode.namedChildren) {
              if (arg && isJsDynamicSqlArg(arg)) {
                recordHit(range, {
                  title: `Potential SQL injection in ${methodName}()`,
                  summary: `SQL query passed to ${methodName}() at line ${range[0]} uses string concatenation or template interpolation instead of parameterized bindings.`,
                  snippet: firstLineSnippet(node),
                  fixHint: `Use parameterized query placeholders (e.g. $1 / ? with bound params) instead of interpolating values into SQL.`,
                });
                break;
              }
            }
          }
        }
      }
    } else if (node.type === 'jsx_attribute') {
      // DOM XSS: React dangerouslySetInnerHTML
      const attrName = node.namedChildren[0]?.text.trim();
      if (attrName === 'dangerouslySetInnerHTML') {
        recordHit(range, {
          title: 'DOM XSS sink: dangerouslySetInnerHTML',
          summary: `Added dangerouslySetInnerHTML attribute at line ${range[0]}, exposing raw HTML rendering to XSS.`,
          snippet: firstLineSnippet(node),
          fixHint:
            'Render structured JSX instead of dangerouslySetInnerHTML, or sanitize the HTML strictly with a trusted sanitizer (e.g. DOMPurify).',
        });
      }
    } else if (
      node.type === 'assignment_expression' ||
      node.type === 'augmented_assignment_expression'
    ) {
      // DOM XSS: el.innerHTML / el.outerHTML 动态赋值（允许静态字符串/空串清空）
      const left = node.childForFieldName('left');
      const right = node.childForFieldName('right');
      if (left?.type === 'member_expression' && right) {
        const prop = left.childForFieldName('property')?.text.trim();
        if ((prop === 'innerHTML' || prop === 'outerHTML') && !isStaticJsString(right)) {
          recordHit(range, {
            title: `DOM XSS sink: dynamic .${prop} assignment`,
            summary: `Assigned a dynamic value to .${prop} at line ${range[0]}, which may execute untrusted HTML/scripts.`,
            snippet: firstLineSnippet(node),
            fixHint: `Use textContent or safe DOM node construction instead of assigning dynamic content to .${prop}.`,
          });
        }
      }
    } else if (node.type === 'call') {
      // Python 场景：SQL 注入 & 不安全反序列化
      const fn = node.childForFieldName('function');
      const argsNode = node.childForFieldName('arguments');

      if (fn?.type === 'attribute') {
        const objName = fn.childForFieldName('object')?.text.trim() ?? '';
        const attrName = fn.childForFieldName('attribute')?.text.trim() ?? '';

        if (
          (objName === 'pickle' || objName === 'cPickle') &&
          (attrName === 'loads' || attrName === 'load')
        ) {
          recordHit(range, {
            title: `Insecure deserialization: ${objName}.${attrName}()`,
            summary: `Added ${objName}.${attrName}() at line ${range[0]}, which can execute arbitrary code on untrusted input.`,
            snippet: firstLineSnippet(node),
            fixHint: `Avoid ${objName}.${attrName}() for untrusted data; use JSON or another safe serialization format.`,
          });
        } else if (objName === 'yaml' && attrName === 'load' && !hasSafeYamlLoader(argsNode)) {
          recordHit(range, {
            title: 'Insecure YAML deserialization: yaml.load() without safe Loader',
            summary: `Added yaml.load() at line ${range[0]} without a safe Loader (SafeLoader/CSafeLoader/BaseLoader/FullLoader).`,
            snippet: firstLineSnippet(node),
            fixHint:
              'Replace yaml.load(...) with yaml.safe_load(...) or pass Loader=yaml.SafeLoader.',
          });
        } else if (PY_SQL_CALL_NAMES.has(attrName) && argsNode) {
          for (const arg of argsNode.namedChildren) {
            if (arg && isPythonDynamicSqlArg(arg)) {
              recordHit(range, {
                title: `Potential SQL injection in ${attrName}()`,
                summary: `SQL query passed to ${attrName}() at line ${range[0]} uses dynamic formatting/concatenation instead of bound parameters.`,
                snippet: firstLineSnippet(node),
                fixHint:
                  'Pass a static SQL template with placeholders (e.g. %s / ?) and supply user values as the second parameter tuple.',
              });
              break;
            }
          }
        }
      } else if (fn?.type === 'identifier' && PY_SQL_CALL_NAMES.has(fn.text.trim()) && argsNode) {
        for (const arg of argsNode.namedChildren) {
          if (arg && isPythonDynamicSqlArg(arg)) {
            recordHit(range, {
              title: `Potential SQL injection in ${fn.text.trim()}()`,
              summary: `SQL query passed to ${fn.text.trim()}() at line ${range[0]} uses dynamic formatting/concatenation instead of bound parameters.`,
              snippet: firstLineSnippet(node),
              fixHint:
                'Pass a static SQL template with placeholders (e.g. %s / ?) and supply user values as the second parameter tuple.',
            });
            break;
          }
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

  return hits;
}

/**
 * DS-SEC-003: SQL injection (template/concat/format), DOM XSS sinks, and insecure Python deserialization.
 */
export const injectionAndDeserializationRule: RiskRule = {
  id: 'DS-SEC-003',
  evaluate(ctx: RiskRuleContext): RiskFinding[] {
    if (!ctx.afterDoc || ctx.isTestFile || ctx.lineStats.addedLineNumbers.size === 0) {
      return [];
    }
    const normalizedPath = ctx.rawFile.filePath.replace(/\\/g, '/');
    if (normalizedPath.endsWith('.env.example') || DOC_FILE_PATTERN.test(normalizedPath)) {
      return [];
    }

    const hits = collectAstInjections(ctx.afterDoc, ctx.lineStats.addedLineNumbers);
    const findings: RiskFinding[] = [];
    for (const hit of hits) {
      findings.push(
        createFinding({
          ruleId: 'DS-SEC-003',
          severity: 'critical',
          category: 'security',
          title: hit.title,
          summary: hit.summary,
          filePath: ctx.rawFile.filePath,
          lineRange: hit.range,
          evidence: { afterSnippet: hit.snippet },
          suggestedFixPrompt: `${hit.fixHint} (${ctx.rawFile.filePath}:${hit.range[0]})`,
        }),
      );
    }
    return findings;
  },
};
