import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  BlastRadiusEdge,
  BlastRadiusGraph,
  BlastRadiusNode,
  CallerRef,
  FileSemanticDiff,
  SemanticUnit,
} from '../contracts/review-report.js';
import { runGit } from '../git/adapter.js';
import { normalizeGitPath } from '../git/diff-parser.js';
import type { ParsedDocument, TreeSitterRuntime } from '../parser/tree-sitter.js';
import type { LanguageRegistry } from '../plugin/types.js';

/** 不值得做全仓检索的过短或极高频通用符号名，避免产生大量无意义候选 */
const SKIPPED_SYMBOL_NAMES = new Set([
  'id',
  'get',
  'set',
  'run',
  'init',
  'main',
  'index',
  'default',
  'toString',
  'valueOf',
]);

/** 忽略的构建产物与依赖目录 */
const IGNORED_GREP_PATH =
  /(^|\/)(node_modules|dist|build|coverage|\.git|\.diffsonar|pnpm-lock\.yaml|package-lock\.json)(\/|$)/;

const MAX_CANDIDATE_FILE_BYTES = 512 * 1024;
const DEFAULT_MAX_CANDIDATE_FILES = 80;

export interface BlastRadiusResult {
  graph: BlastRadiusGraph;
  /** 按 `${filePath}::${symbolName}` 索引每个变更导出符号的所有下游调用方 */
  callersBySymbolKey: Map<string, CallerRef[]>;
}

export interface ComputeBlastRadiusOptions {
  repoRoot: string;
  files: readonly FileSemanticDiff[];
  registry: LanguageRegistry;
  runtime: TreeSitterRuntime;
  maxCandidateFiles?: number;
}

interface TargetSymbol {
  unit: SemanticUnit;
  symbolKey: string;
  nodeId: string;
}

interface GrepHit {
  filePath: string;
  line: number;
  snippet: string;
}

/**
 * 使用单次 git grep 批量并发检索全部变更导出符号（避免在 Windows 上多次拉起 git 进程的开销）。
 * git grep 无匹配时会返回退出码 1，属于正常情况而非异常。
 */
async function grepAllSymbolCandidates(
  repoRoot: string,
  symbolNames: readonly string[],
): Promise<GrepHit[]> {
  if (symbolNames.length === 0) {
    return [];
  }

  const args: string[] = ['grep', '-n', '-F', '-w', '-I', '--untracked'];
  for (const name of symbolNames) {
    args.push('-e', name);
  }

  let stdout = '';
  try {
    const result = await runGit(repoRoot, args);
    stdout = result.stdout;
  } catch (error) {
    const exitCode = (error as { code?: number }).code;
    if (exitCode === 1) {
      return [];
    }
    return [];
  }

  if (!stdout.trim()) {
    return [];
  }

  const hits: GrepHit[] = [];
  const lines = stdout.replace(/\r\n/g, '\n').split('\n');

  for (const rawLine of lines) {
    if (!rawLine) {
      continue;
    }
    const firstColon = rawLine.indexOf(':');
    if (firstColon <= 0) {
      continue;
    }
    const secondColon = rawLine.indexOf(':', firstColon + 1);
    if (secondColon <= firstColon) {
      continue;
    }

    const filePath = normalizeGitPath(rawLine.slice(0, firstColon));
    if (IGNORED_GREP_PATH.test(filePath)) {
      continue;
    }

    const lineNumber = Number.parseInt(rawLine.slice(firstColon + 1, secondColon), 10);
    if (Number.isNaN(lineNumber) || lineNumber <= 0) {
      continue;
    }

    const snippet = rawLine.slice(secondColon + 1).trim();
    hits.push({ filePath, line: lineNumber, snippet });
  }

  return hits;
}

/**
 * 用 Tree-sitter AST 对候选文件中的命中行做二次核验，排除注释与字符串中的同名误报，
 * 并判断引用类型（调用 / 导入 / 普通引用）。
 */
function verifyHitWithAst(
  doc: ParsedDocument,
  symbolName: string,
  lineNumber: number,
  isTestFile: boolean,
): 'calls' | 'imports' | 'references' | 'tests' | null {
  // 先用语言插件声明的 calls.scm 检查明确的调用点与导入点
  for (const capture of doc.queryCaptures('calls')) {
    const startLine = capture.node.startPosition.row + 1;
    const endLine = capture.node.endPosition.row + 1;
    if (lineNumber < startLine || lineNumber > endLine) {
      continue;
    }
    if (capture.node.text.trim() !== symbolName) {
      continue;
    }

    if (capture.name === 'call.name') {
      return isTestFile ? 'tests' : 'calls';
    }
    if (capture.name === 'import.name') {
      return 'imports';
    }
  }

  // 再检查该行是否存在真实的标识符节点（跳过注释与字符串字面量）
  const stack = [doc.rootNode];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) {
      continue;
    }

    const startLine = node.startPosition.row + 1;
    const endLine = node.endPosition.row + 1;
    if (lineNumber < startLine || lineNumber > endLine) {
      continue;
    }

    // 直接跳过注释与字符串节点，彻底消除注释/文案中的同名误报
    if (
      node.type === 'comment' ||
      node.type === 'line_comment' ||
      node.type === 'block_comment' ||
      node.type === 'string' ||
      node.type === 'string_fragment' ||
      node.type === 'template_string'
    ) {
      continue;
    }

    if (
      (node.type === 'identifier' ||
        node.type === 'type_identifier' ||
        node.type === 'property_identifier') &&
      node.text === symbolName
    ) {
      return isTestFile ? 'tests' : 'references';
    }

    for (let i = node.childCount - 1; i >= 0; i -= 1) {
      const child = node.child(i);
      if (child) {
        stack.push(child);
      }
    }
  }

  return null;
}

/**
 * 计算本次 Diff 中被修改或删除的导出符号的局部影响面（Blast Radius）。
 * 采用「git grep 预筛 -> Tree-sitter AST 二次核验」两阶段漏斗，兼顾速度与准确率。
 */
export async function computeBlastRadius(
  options: ComputeBlastRadiusOptions,
): Promise<BlastRadiusResult> {
  const maxFiles = options.maxCandidateFiles ?? DEFAULT_MAX_CANDIDATE_FILES;
  const changedFileSet = new Set(options.files.map((f) => f.filePath));
  const targetSymbols: TargetSymbol[] = [];
  const seenSymbolKeys = new Set<string>();

  // 1. 收集本次变更中需要追踪影响面的导出符号
  for (const file of options.files) {
    const plugin = options.registry.resolveForFile(file.filePath);
    if (plugin?.isTestFile(file.filePath)) {
      continue;
    }

    for (const unit of file.units) {
      if (!unit.exported || unit.isNoise) {
        continue;
      }
      if (
        unit.changeKind !== 'signature_changed' &&
        unit.changeKind !== 'deleted' &&
        unit.changeKind !== 'logic_modified'
      ) {
        continue;
      }
      if (unit.name.length < 2 || SKIPPED_SYMBOL_NAMES.has(unit.name)) {
        continue;
      }

      const symbolKey = `${file.filePath}::${unit.name}`;
      if (seenSymbolKeys.has(symbolKey)) {
        continue;
      }
      seenSymbolKeys.add(symbolKey);

      targetSymbols.push({
        unit,
        symbolKey,
        nodeId: `sym:${symbolKey}`,
      });
    }
  }

  if (targetSymbols.length === 0) {
    return {
      graph: { nodes: [], edges: [], truncated: false },
      callersBySymbolKey: new Map(),
    };
  }

  // 2. 第一阶段：使用单次 git grep 批量初筛所有变更导出符号的候选命中
  const uniqueNames = [...new Set(targetSymbols.map((t) => t.unit.name))];
  const allRawHits = await grepAllSymbolCandidates(options.repoRoot, uniqueNames);
  const hitsBySymbol = new Map<string, GrepHit[]>();
  const candidateFilesToParse = new Set<string>();
  let truncated = false;

  for (const target of targetSymbols) {
    const filteredHits: GrepHit[] = [];
    const wordMatcher = new RegExp(
      `\\b${target.unit.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`,
    );

    for (const hit of allRawHits) {
      if (!wordMatcher.test(hit.snippet)) {
        continue;
      }

      // 跳过符号自身定义所在的行范围
      const defRange = target.unit.afterRange ?? target.unit.beforeRange;
      if (
        hit.filePath === target.unit.filePath &&
        defRange &&
        hit.line >= defRange[0] &&
        hit.line <= defRange[1]
      ) {
        continue;
      }

      if (!candidateFilesToParse.has(hit.filePath)) {
        if (candidateFilesToParse.size >= maxFiles) {
          truncated = true;
          continue;
        }
        candidateFilesToParse.add(hit.filePath);
      }
      filteredHits.push(hit);
    }

    hitsBySymbol.set(target.symbolKey, filteredHits);
  }

  // 3. 第二阶段：按候选文件一次性解析 AST（解析完统一释放 WASM 内存）
  const parsedDocs = new Map<string, ParsedDocument>();
  try {
    for (const filePath of candidateFilesToParse) {
      const plugin = options.registry.resolveForFile(filePath);
      if (!plugin) {
        continue;
      }

      const fullPath = join(options.repoRoot, filePath);
      try {
        const info = await stat(fullPath);
        if (!info.isFile() || info.size > MAX_CANDIDATE_FILE_BYTES) {
          continue;
        }
        const content = await readFile(fullPath, 'utf8');
        const doc = await options.runtime.parse(plugin, content);
        parsedDocs.set(filePath, doc);
      } catch {
        // diffsonar-ignore: 候选文件在分析间隙可能被删除或不可读，跳过不影响其余文件
      }
    }

    // 4. 核验每一条命中并组装 BlastRadiusGraph 与 callersBySymbolKey
    const nodes: BlastRadiusNode[] = [];
    const edges: BlastRadiusEdge[] = [];
    const addedNodeIds = new Set<string>();
    const addedEdgeKeys = new Set<string>();
    const callersBySymbolKey = new Map<string, CallerRef[]>();

    for (const target of targetSymbols) {
      const hits = hitsBySymbol.get(target.symbolKey) ?? [];
      const callers: CallerRef[] = [];
      const seenCallerKeys = new Set<string>();

      for (const hit of hits) {
        const plugin = options.registry.resolveForFile(hit.filePath);
        const isTestFile = plugin?.isTestFile(hit.filePath) ?? false;
        const doc = parsedDocs.get(hit.filePath);

        let edgeType: 'calls' | 'imports' | 'references' | 'tests' | null = null;
        if (doc) {
          edgeType = verifyHitWithAst(doc, target.unit.name, hit.line, isTestFile);
        } else {
          // 非 AST 语言文件（如配置文件）保留基础引用
          edgeType = isTestFile ? 'tests' : 'references';
        }

        if (!edgeType) {
          continue;
        }

        const callerKey = `${hit.filePath}:${hit.line}`;
        if (seenCallerKeys.has(callerKey)) {
          continue;
        }
        seenCallerKeys.add(callerKey);

        const updatedInDiff = changedFileSet.has(hit.filePath);
        callers.push({
          filePath: hit.filePath,
          line: hit.line,
          edgeType,
          updatedInDiff,
          snippet: hit.snippet.slice(0, 120),
        });

        // 只有存在真实下游调用方时，才把该变更符号节点与下游节点加入影响图
        if (!addedNodeIds.has(target.nodeId)) {
          addedNodeIds.add(target.nodeId);
          nodes.push({
            id: target.nodeId,
            label: target.unit.name,
            filePath: target.unit.filePath,
            line: target.unit.afterRange?.[0] ?? target.unit.beforeRange?.[0] ?? 1,
            nodeType: 'changed_symbol',
            updatedInDiff: true,
          });
        }

        const callerNodeId = `caller:${hit.filePath}`;
        if (!addedNodeIds.has(callerNodeId)) {
          addedNodeIds.add(callerNodeId);
          nodes.push({
            id: callerNodeId,
            label: hit.filePath,
            filePath: hit.filePath,
            line: hit.line,
            nodeType: isTestFile ? 'test_caller' : 'impacted_caller',
            updatedInDiff,
          });
        }

        const edgeKey = `${callerNodeId}->${target.nodeId}:${edgeType}`;
        if (!addedEdgeKeys.has(edgeKey)) {
          addedEdgeKeys.add(edgeKey);
          edges.push({
            from: callerNodeId,
            to: target.nodeId,
            edgeType,
          });
        }
      }

      if (callers.length > 0) {
        callersBySymbolKey.set(target.symbolKey, callers);
      }
    }

    return {
      graph: { nodes, edges, truncated },
      callersBySymbolKey,
    };
  } finally {
    // 无论是否抛错，确保释放所有临时解析出来的 WASM AST 树
    for (const doc of parsedDocs.values()) {
      doc.dispose();
    }
  }
}
