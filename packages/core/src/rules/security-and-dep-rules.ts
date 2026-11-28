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
