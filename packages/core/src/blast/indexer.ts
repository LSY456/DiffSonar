import { readFile, stat } from 'node:fs/promises';
import { join, posix } from 'node:path';
import type { Node } from 'web-tree-sitter';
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
import {
  DiskAstIndexCache,
  type SerializedFileAstIndex,
  type SerializedGoImport,
  type SerializedImportBinding,
} from './ast-cache.js';
import { WorkspaceModuleResolver } from './workspace-resolver.js';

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

/** AST 遍历中直接跳过的注释与字符串节点类型 */
const SKIPPED_AST_NODE_TYPES = new Set([
  'comment',
  'line_comment',
  'block_comment',
  'string',
  'string_fragment',
  'template_string',
]);

/** 视为有效标识符的 AST 节点类型 */
const IDENTIFIER_AST_NODE_TYPES = new Set([
  'identifier',
  'type_identifier',
  'property_identifier',
  'field_identifier',
]);

/** 边类型排序权重：真实调用/单测优先于普通引用与导入声明 */
const EDGE_TYPE_PRIORITY: Record<CallerRef['edgeType'], number> = {
  calls: 0,
  tests: 1,
  references: 2,
  imports: 3,
};

const MAX_CANDIDATE_FILE_BYTES = 512 * 1024;
const DEFAULT_MAX_CANDIDATE_FILES = 80;
const MAX_BARREL_HOPS = 2;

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
  /** 是否启用仓库 `.git/diffsonar-ast-cache.json` 磁盘 AST 索引缓存（默认 `true`） */
  enableDiskCache?: boolean;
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

/** 候选文件中提取出的单条本地模块导入/重导出绑定 */
interface ImportBinding {
  specifier: string;
  importedName: string;
  localName: string;
  isNamespace: boolean;
  /** Python 相对导入前导点数（TS/JS 恒为 0） */
  pythonDots: number;
}

/** Barrel 文件中的重导出声明 */
interface ReExportEntry {
  specifier: string;
  exportedName: string;
  originalName: string;
  pythonDots: number;
}

/**
 * 单个候选文件的预构建 AST 索引。
 * 通过单次 queryCaptures('calls') 与单次 DFS 遍历构建，避免每条 grep 命中重复遍历整棵 AST。
 */
interface FileAstIndex {
  callsByLine: Map<number, Set<string>>;
  importsByLine: Map<number, Set<string>>;
  identifierLines: Map<string, Set<number>>;
  imports: ImportBinding[];
  goImports: readonly SerializedGoImport[];
  lines: string[];
}

interface BindingResolution {
  status: 'verified' | 'excluded' | 'name_only';
  /** 若文件通过别名导入目标符号（如 `import { foo as bar }`），记录本地别名以便追踪真实调用行 */
  localAliases: string[];
}

/** 向 Map<K, Set<V>> 中追加元素的小工具 */
function addToSetMap<K, V>(map: Map<K, Set<V>>, key: K, value: V): void {
  let set = map.get(key);
  if (!set) {
    set = new Set<V>();
    map.set(key, set);
  }
  set.add(value);
}

/** 去除字符串字面量首尾引号 */
function stripQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith('`') && trimmed.endsWith('`'))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * 从 TS/JS 的 import_statement 或带 source 的 export_statement AST 节点提取绑定信息。
 */
function collectTsImportBindings(node: Node, out: ImportBinding[]): void {
  const sourceNode = node.childForFieldName('source');
  if (!sourceNode) {
    return;
  }
  const specifier = stripQuotes(sourceNode.text);
  if (!specifier) {
    return;
  }

  // 遍历子节点提取 import_specifier / export_specifier / namespace_import / default import
  const stack: Node[] = [];
  for (let i = node.childCount - 1; i >= 0; i -= 1) {
    const child = node.child(i);
    if (child && child !== sourceNode) {
      stack.push(child);
    }
  }

  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur) {
      continue;
    }

    if (cur.type === 'import_specifier' || cur.type === 'export_specifier') {
      const nameNode = cur.childForFieldName('name');
      if (!nameNode) {
        continue;
      }
      const importedName = nameNode.text.trim();
      const aliasNode = cur.childForFieldName('alias');
      const localName = aliasNode ? aliasNode.text.trim() : importedName;
      out.push({
        specifier,
        importedName,
        localName,
        isNamespace: false,
        pythonDots: 0,
      });
      continue;
    }

    if (cur.type === 'namespace_import') {
      for (let i = 0; i < cur.childCount; i += 1) {
        const child = cur.child(i);
        if (child?.type === 'identifier') {
          out.push({
            specifier,
            importedName: '*',
            localName: child.text.trim(),
            isNamespace: true,
            pythonDots: 0,
          });
        }
      }
      continue;
    }

    // 默认导入：import Foo from './foo.js'
    if (cur.type === 'import_clause') {
      for (let i = cur.childCount - 1; i >= 0; i -= 1) {
        const child = cur.child(i);
        if (!child) {
          continue;
        }
        if (child.type === 'identifier') {
          out.push({
            specifier,
            importedName: 'default',
            localName: child.text.trim(),
            isNamespace: false,
            pythonDots: 0,
          });
        } else {
          stack.push(child);
        }
      }
      continue;
    }

    for (let i = cur.childCount - 1; i >= 0; i -= 1) {
      const child = cur.child(i);
      if (child) {
        stack.push(child);
      }
    }
  }
}

/**
 * 从 Python 的 import_from_statement AST 节点提取绑定信息。
 */
function collectPythonImportBindings(node: Node, out: ImportBinding[]): void {
  const moduleNode = node.childForFieldName('module_name');
  if (!moduleNode) {
    return;
  }

  const rawModule = moduleNode.text.trim();
  const dotMatch = /^(\.+)(.*)$/.exec(rawModule);
  const pythonDots = dotMatch?.[1]?.length ?? 0;
  const specifier = dotMatch?.[2]?.trim() ?? rawModule;

  for (let i = 0; i < node.childCount; i += 1) {
    const child = node.child(i);
    if (!child || child === moduleNode) {
      continue;
    }

    if (child.type === 'wildcard_import') {
      out.push({
        specifier,
        importedName: '*',
        localName: '*',
        isNamespace: true,
        pythonDots,
      });
      continue;
    }

    if (child.type === 'aliased_import') {
      const nameNode = child.childForFieldName('name');
      if (!nameNode) {
        continue;
      }
      const importedName = nameNode.text.trim();
      const aliasNode = child.childForFieldName('alias');
      const localName = aliasNode ? aliasNode.text.trim() : importedName;
      out.push({
        specifier,
        importedName,
        localName,
        isNamespace: false,
        pythonDots,
      });
      continue;
    }

    if (child.type === 'dotted_name') {
      const importedName = child.text.trim();
      out.push({
        specifier,
        importedName,
        localName: importedName,
        isNamespace: false,
        pythonDots,
      });
    }
  }
}

/** 根据 Go import 路径推导默认包名（兼容 `/v2` 等主版本后缀） */
function inferGoDefaultPackageName(importPath: string): string {
  const segments = importPath.split('/').filter(Boolean);
  if (segments.length === 0) {
    return '';
  }
  const last = segments[segments.length - 1] ?? '';
  if (/^v\d+$/.test(last) && segments.length >= 2) {
    return segments[segments.length - 2] ?? last;
  }
  return last;
}

/**
 * 从 Go AST 根节点提取所有 `import_spec` 导入绑定。
 * 支持显式别名、`.` 点导入、`_` 忽略导入及默认包名推导（兼容 `/v2` 等后缀）。
 */
function collectGoImportBindings(rootNode: Node): SerializedGoImport[] {
  const goImports: SerializedGoImport[] = [];
  if (rootNode.type !== 'source_file') {
    return goImports;
  }

  const stack: Node[] = [];
  for (let i = rootNode.childCount - 1; i >= 0; i -= 1) {
    const child = rootNode.child(i);
    if (child?.type === 'import_declaration') {
      stack.push(child);
    }
  }

  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur) {
      continue;
    }

    if (cur.type === 'import_spec') {
      const pathNode = cur.childForFieldName('path');
      if (!pathNode) {
        continue;
      }
      const importPath = stripQuotes(pathNode.text);
      if (!importPath) {
        continue;
      }

      const nameNode = cur.childForFieldName('name');
      const explicitName = nameNode?.text.trim() ?? '';
      if (explicitName === '.') {
        goImports.push({ alias: '.', importPath, isDot: true });
      } else if (explicitName === '_') {
        goImports.push({ alias: '_', importPath, isDot: false });
      } else if (explicitName) {
        goImports.push({ alias: explicitName, importPath, isDot: false });
      } else {
        goImports.push({
          alias: inferGoDefaultPackageName(importPath),
          importPath,
          isDot: false,
        });
      }
      continue;
    }

    for (let i = cur.childCount - 1; i >= 0; i -= 1) {
      const child = cur.child(i);
      if (child) {
        stack.push(child);
      }
    }
  }

  return goImports;
}

function serializeLineToSymbolsMap(
  map: ReadonlyMap<number, ReadonlySet<string>>,
): Record<string, number[]> {
  const result: Record<string, number[]> = {};
  for (const [line, symbols] of map) {
    for (const symbol of symbols) {
      let lines = result[symbol];
      if (!lines) {
        lines = [];
        result[symbol] = lines;
      }
      lines.push(line);
    }
  }
  return result;
}

function deserializeSymbolsToLineMap(
  record: Readonly<Record<string, readonly number[]>>,
): Map<number, Set<string>> {
  const map = new Map<number, Set<string>>();
  for (const [symbol, lines] of Object.entries(record)) {
    if (!Array.isArray(lines)) {
      continue;
    }
    for (const line of lines) {
      addToSetMap(map, line, symbol);
    }
  }
  return map;
}

function serializeFileAstIndex(index: FileAstIndex): SerializedFileAstIndex {
  const identifierLines: Record<string, number[]> = {};
  for (const [name, lines] of index.identifierLines) {
    identifierLines[name] = [...lines];
  }

  const imports: SerializedImportBinding[] = index.imports.map((item) => ({
    localName: item.localName,
    importedName: item.importedName,
    specifier: item.specifier,
    isNamespace: item.isNamespace,
    pythonDots: item.pythonDots,
  }));

  const serialized: SerializedFileAstIndex = {
    callLines: serializeLineToSymbolsMap(index.callsByLine),
    importLines: serializeLineToSymbolsMap(index.importsByLine),
    identifierLines,
    imports,
  };

  if (index.goImports.length > 0) {
    serialized.goImports = [...index.goImports];
  }

  return serialized;
}

function deserializeFileAstIndex(serialized: SerializedFileAstIndex): FileAstIndex {
  const identifierLines = new Map<string, Set<number>>();
  for (const [name, lines] of Object.entries(serialized.identifierLines)) {
    if (Array.isArray(lines)) {
      identifierLines.set(name, new Set(lines));
    }
  }

  const imports: ImportBinding[] = serialized.imports.map((item) => ({
    localName: item.localName,
    importedName: item.importedName,
    specifier: item.specifier,
    isNamespace: item.isNamespace,
    pythonDots: item.pythonDots,
  }));

  return {
    callsByLine: deserializeSymbolsToLineMap(serialized.callLines),
    importsByLine: deserializeSymbolsToLineMap(serialized.importLines),
    identifierLines,
    imports,
    goImports: serialized.goImports ? [...serialized.goImports] : [],
    lines: [],
  };
}

/**
 * 为已解析的候选文件一次性构建 FileAstIndex：
 * - 单次 queryCaptures('calls') 建立 callsByLine / importsByLine 索引
 * - 单次非递归 DFS 遍历收集 identifierLines（跳过注释与字符串）并提取本地 import 绑定
 */
function buildFileAstIndex(doc: ParsedDocument, sourceContent: string): FileAstIndex {
  const callsByLine = new Map<number, Set<string>>();
  const importsByLine = new Map<number, Set<string>>();
  const identifierLines = new Map<string, Set<number>>();
  const imports: ImportBinding[] = [];
  const goImports = collectGoImportBindings(doc.rootNode);

  for (const capture of doc.queryCaptures('calls')) {
    const symbolName = capture.node.text.trim();
    if (!symbolName) {
      continue;
    }
    const startLine = capture.node.startPosition.row + 1;
    const endLine = capture.node.endPosition.row + 1;

    if (capture.name === 'call.name') {
      for (let line = startLine; line <= endLine; line += 1) {
        addToSetMap(callsByLine, line, symbolName);
      }
    } else if (capture.name === 'import.name') {
      for (let line = startLine; line <= endLine; line += 1) {
        addToSetMap(importsByLine, line, symbolName);
      }
    }
  }

  const stack: Node[] = [doc.rootNode];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) {
      continue;
    }

    if (SKIPPED_AST_NODE_TYPES.has(node.type)) {
      continue;
    }

    if (node.type === 'import_statement' || node.type === 'export_statement') {
      collectTsImportBindings(node, imports);
    } else if (node.type === 'import_from_statement') {
      collectPythonImportBindings(node, imports);
    }

    if (IDENTIFIER_AST_NODE_TYPES.has(node.type)) {
      addToSetMap(identifierLines, node.text, node.startPosition.row + 1);
    }

    for (let i = node.childCount - 1; i >= 0; i -= 1) {
      const child = node.child(i);
      if (child) {
        stack.push(child);
      }
    }
  }

  return {
    callsByLine,
    importsByLine,
    identifierLines,
    imports,
    goImports,
    lines: sourceContent.replace(/\r\n/g, '\n').split('\n'),
  };
}

/**
 * 基于预构建的 FileAstIndex 在 O(1) 时间内核验命中行，判断引用类型。
 */
function verifyHitWithIndex(
  astIndex: FileAstIndex,
  symbolName: string,
  lineNumber: number,
  isTestFile: boolean,
): CallerRef['edgeType'] | null {
  if (astIndex.callsByLine.get(lineNumber)?.has(symbolName)) {
    return isTestFile ? 'tests' : 'calls';
  }
  if (astIndex.importsByLine.get(lineNumber)?.has(symbolName)) {
    return 'imports';
  }
  if (astIndex.identifierLines.get(symbolName)?.has(lineNumber)) {
    return isTestFile ? 'tests' : 'references';
  }
  return null;
}

/**
 * 从 barrel 文件源码中解析重导出条目（支持 TS/JS `export { ... } from` / `export * from` 与 Python `from ... import ...`）。
 */
function parseReExportsFromContent(filePath: string, content: string): ReExportEntry[] {
  const entries: ReExportEntry[] = [];
  const lowerPath = filePath.toLowerCase();

  if (lowerPath.endsWith('.py') || lowerPath.endsWith('.pyi')) {
    const stripped = content.replace(/#[^\n]*/g, '');
    const pyImportPattern =
      /\bfrom\s+(\.+)?([A-Za-z_][\w.]*)?\s+import\s+(?:\(([^)]+)\)|([^\n;]+))/g;

    for (const match of stripped.matchAll(pyImportPattern)) {
      const pythonDots = match[1]?.length ?? 0;
      const specifier = (match[2] ?? '').trim();
      const rawNames = (match[3] ?? match[4] ?? '').trim();
      if (!rawNames) {
        continue;
      }

      if (rawNames === '*') {
        entries.push({ specifier, exportedName: '*', originalName: '*', pythonDots });
        continue;
      }

      for (const part of rawNames.split(',')) {
        const parsed = /^([A-Za-z_]\w*)(?:\s+as\s+([A-Za-z_]\w*))?$/.exec(part.trim());
        const originalName = parsed?.[1];
        if (!originalName) {
          continue;
        }
        entries.push({
          specifier,
          originalName,
          exportedName: parsed[2] ?? originalName,
          pythonDots,
        });
      }
    }
    return entries;
  }

  // TS / JS barrel 重导出：先剥离块注释与行注释
  const stripped = content.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

  const namedReExportPattern = /\bexport\s+(?:type\s+)?\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g;
  for (const match of stripped.matchAll(namedReExportPattern)) {
    const rawClause = match[1];
    const specifier = match[2]?.trim();
    if (!rawClause || !specifier) {
      continue;
    }

    for (const part of rawClause.split(',')) {
      const cleaned = part.trim().replace(/^type\s+/, '');
      const parsed = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(cleaned);
      const originalName = parsed?.[1];
      if (!originalName) {
        continue;
      }
      entries.push({
        specifier,
        originalName,
        exportedName: parsed[2] ?? originalName,
        pythonDots: 0,
      });
    }
  }

  const starReExportPattern = /\bexport\s+\*\s+from\s*['"]([^'"]+)['"]/g;
  for (const match of stripped.matchAll(starReExportPattern)) {
    const specifier = match[1]?.trim();
    if (!specifier) {
      continue;
    }
    entries.push({
      specifier,
      exportedName: '*',
      originalName: '*',
      pythonDots: 0,
    });
  }

  return entries;
}

/** 构造 TS/JS 相对路径导入可能对应的仓库内候选文件路径列表 */
function buildTsResolveCandidates(rawResolved: string): string[] {
  const candidates: string[] = [];
  if (rawResolved.endsWith('.js')) {
    const stem = rawResolved.slice(0, -3);
    candidates.push(
      `${stem}.ts`,
      `${stem}.tsx`,
      `${stem}.js`,
      `${stem}.jsx`,
      `${stem}.mts`,
      `${stem}.cts`,
    );
  } else if (rawResolved.endsWith('.jsx')) {
    const stem = rawResolved.slice(0, -4);
    candidates.push(`${stem}.tsx`, `${stem}.jsx`, `${stem}.ts`, `${stem}.js`);
  } else if (rawResolved.endsWith('.mjs')) {
    const stem = rawResolved.slice(0, -4);
    candidates.push(`${stem}.mts`, `${stem}.mjs`);
  } else if (rawResolved.endsWith('.cjs')) {
    const stem = rawResolved.slice(0, -4);
    candidates.push(`${stem}.cts`, `${stem}.cjs`);
  } else if (/\.(ts|tsx|mts|cts)$/.test(rawResolved)) {
    candidates.push(rawResolved);
  } else {
    candidates.push(
      rawResolved,
      `${rawResolved}.ts`,
      `${rawResolved}.tsx`,
      `${rawResolved}.js`,
      `${rawResolved}.jsx`,
      `${rawResolved}.mts`,
      `${rawResolved}.cts`,
      `${rawResolved}.mjs`,
      `${rawResolved}.cjs`,
      `${rawResolved}/index.ts`,
      `${rawResolved}/index.tsx`,
      `${rawResolved}/index.js`,
      `${rawResolved}/index.jsx`,
      `${rawResolved}/index.mts`,
      `${rawResolved}/index.mjs`,
    );
  }
  return candidates;
}

/** 构造 Python 导入可能对应的仓库内候选文件路径列表 */
function buildPythonResolveCandidates(
  fromFilePath: string,
  specifier: string,
  pythonDots: number,
): string[] {
  const moduleSegments = specifier ? specifier.split('.').filter(Boolean) : [];
  let basePath: string;

  if (pythonDots > 0) {
    let dir = posix.dirname(fromFilePath);
    for (let i = 1; i < pythonDots; i += 1) {
      if (dir === '.' || dir === '') {
        return [];
      }
      dir = posix.dirname(dir);
    }
    basePath =
      moduleSegments.length > 0 ? posix.normalize(posix.join(dir, ...moduleSegments)) : dir;
  } else {
    if (moduleSegments.length === 0) {
      return [];
    }
    basePath = posix.normalize(moduleSegments.join('/'));
  }

  if (basePath.startsWith('..')) {
    return [];
  }
  if (basePath === '.' || basePath === '') {
    return ['__init__.py'];
  }

  return [`${basePath}.py`, `${basePath}.pyi`, `${basePath}/__init__.py`];
}

/**
 * 仓库内模块路径解析与 2-hop barrel 重导出追踪器（带磁盘 stat 与 barrel 内容缓存）。
 */
class LocalModuleResolver {
  private readonly fileExistsCache = new Map<string, boolean>();
  private readonly resolveCache = new Map<string, string | null>();
  private readonly barrelCache = new Map<string, ReExportEntry[]>();
  private readonly workspaceResolver: WorkspaceModuleResolver;

  constructor(
    private readonly repoRoot: string,
    private readonly knownFilePaths: ReadonlySet<string>,
  ) {
    this.workspaceResolver = new WorkspaceModuleResolver(repoRoot);
  }

  private async fileExists(repoRelativePath: string): Promise<boolean> {
    if (this.knownFilePaths.has(repoRelativePath)) {
      return true;
    }
    const cached = this.fileExistsCache.get(repoRelativePath);
    if (cached !== undefined) {
      return cached;
    }

    try {
      const info = await stat(join(this.repoRoot, repoRelativePath));
      const exists = info.isFile();
      this.fileExistsCache.set(repoRelativePath, exists);
      return exists;
    } catch {
      this.fileExistsCache.set(repoRelativePath, false);
      return false;
    }
  }

  /** 将 TS/JS 相对路径或 Python 模块说明符解析为仓库相对 POSIX 路径 */
  async resolveModulePath(
    fromFilePath: string,
    specifier: string,
    pythonDots: number,
  ): Promise<string | null> {
    const isPython =
      pythonDots > 0 || fromFilePath.endsWith('.py') || fromFilePath.endsWith('.pyi');
    const cacheKey = `${fromFilePath}|${pythonDots}|${specifier}`;
    if (this.resolveCache.has(cacheKey)) {
      return this.resolveCache.get(cacheKey) ?? null;
    }

    let candidates: string[];
    if (isPython) {
      candidates = buildPythonResolveCandidates(fromFilePath, specifier, pythonDots);
    } else if (specifier.startsWith('./') || specifier.startsWith('../')) {
      const rawResolved = posix.normalize(posix.join(posix.dirname(fromFilePath), specifier));
      if (rawResolved.startsWith('..')) {
        this.resolveCache.set(cacheKey, null);
        return null;
      }
      candidates = buildTsResolveCandidates(rawResolved);
    } else {
      const tsConfigPrefixes = await this.workspaceResolver.resolveTsConfigCandidates(
        fromFilePath,
        specifier,
      );
      const workspacePrefixes =
        await this.workspaceResolver.resolveWorkspacePackageCandidates(specifier);
      const uniquePrefixes = [...new Set([...tsConfigPrefixes, ...workspacePrefixes])];
      if (uniquePrefixes.length === 0) {
        this.resolveCache.set(cacheKey, null);
        return null;
      }
      candidates = [];
      for (const prefix of uniquePrefixes) {
        for (const expanded of buildTsResolveCandidates(prefix)) {
          candidates.push(expanded);
        }
      }
    }

    for (const candidate of candidates) {
      const normalized = normalizeGitPath(candidate);
      if (await this.fileExists(normalized)) {
        this.resolveCache.set(cacheKey, normalized);
        return normalized;
      }
    }

    this.resolveCache.set(cacheKey, null);
    return null;
  }

  private async getReExports(filePath: string): Promise<ReExportEntry[]> {
    const cached = this.barrelCache.get(filePath);
    if (cached) {
      return cached;
    }

    try {
      const fullPath = join(this.repoRoot, filePath);
      const info = await stat(fullPath);
      if (!info.isFile() || info.size > MAX_CANDIDATE_FILE_BYTES) {
        this.barrelCache.set(filePath, []);
        return [];
      }
      const content = await readFile(fullPath, 'utf8');
      const entries = parseReExportsFromContent(filePath, content);
      this.barrelCache.set(filePath, entries);
      return entries;
    } catch {
      this.barrelCache.set(filePath, []);
      return [];
    }
  }

  /**
   * 判断 modulePath（或其最多 2-hop barrel 重导出链路）是否导出了 targetFilePath 中的 targetSymbolName。
   */
  async moduleReExportsTarget(
    modulePath: string,
    importedName: string,
    targetFilePath: string,
    targetSymbolName: string,
    depth = 0,
    visited = new Set<string>(),
  ): Promise<boolean> {
    if (modulePath === targetFilePath) {
      return (
        importedName === targetSymbolName || importedName === '*' || importedName === 'default'
      );
    }

    if (depth >= MAX_BARREL_HOPS || visited.has(modulePath)) {
      return false;
    }
    visited.add(modulePath);

    const reExports = await this.getReExports(modulePath);
    for (const entry of reExports) {
      const isWildcardMatch = entry.exportedName === '*' || importedName === '*';
      const isNameMatch = entry.exportedName === importedName;
      if (!isWildcardMatch && !isNameMatch) {
        continue;
      }

      const nextModule = await this.resolveModulePath(
        modulePath,
        entry.specifier,
        entry.pythonDots,
      );
      if (!nextModule) {
        continue;
      }

      const nextSymbolName = entry.originalName === '*' ? importedName : entry.originalName;
      const reached = await this.moduleReExportsTarget(
        nextModule,
        nextSymbolName,
        targetFilePath,
        targetSymbolName,
        depth + 1,
        visited,
      );
      if (reached) {
        return true;
      }
    }

    return false;
  }

  /**
   * 对候选文件与目标符号做 import 绑定消歧：
   * - 同文件或显式从目标文件（含 2-hop barrel）导入 -> verified
   * - 显式从其他本地模块导入同名符号且未 re-export 目标文件 -> excluded（过滤误报）
   * - 无法确认来源（无对应本地相对 import）-> name_only
   */
  async resolveCandidateBinding(
    candidateFilePath: string,
    astIndex: FileAstIndex | undefined,
    targetFilePath: string,
    targetSymbolName: string,
    hitSnippets: readonly string[] = [],
  ): Promise<BindingResolution> {
    if (candidateFilePath === targetFilePath) {
      return { status: 'verified', localAliases: [] };
    }

    if (candidateFilePath.endsWith('.go') && targetFilePath.endsWith('.go')) {
      return this.resolveGoCandidateBinding(
        candidateFilePath,
        astIndex,
        targetFilePath,
        targetSymbolName,
        hitSnippets,
      );
    }

    if (!astIndex || astIndex.imports.length === 0) {
      return { status: 'name_only', localAliases: [] };
    }

    // 找出所有直接绑定到目标符号名（原始名或本地别名）的导入语句
    const relevantNamedBindings = astIndex.imports.filter(
      (b) =>
        !b.isNamespace && (b.importedName === targetSymbolName || b.localName === targetSymbolName),
    );

    let hasLocalNamedBinding = false;
    const verifiedAliases = new Set<string>();

    for (const binding of relevantNamedBindings) {
      const resolvedModule = await this.resolveModulePath(
        candidateFilePath,
        binding.specifier,
        binding.pythonDots,
      );
      if (!resolvedModule) {
        continue;
      }
      hasLocalNamedBinding = true;

      const matchesTarget = await this.moduleReExportsTarget(
        resolvedModule,
        binding.importedName,
        targetFilePath,
        targetSymbolName,
      );
      if (matchesTarget) {
        if (binding.localName !== targetSymbolName) {
          verifiedAliases.add(binding.localName);
        }
        return {
          status: 'verified',
          localAliases: [...verifiedAliases],
        };
      }
    }

    // 显式从其他本地模块导入了同名符号，且该模块未重导出目标文件 -> 直接过滤误报
    if (hasLocalNamedBinding) {
      return { status: 'excluded', localAliases: [] };
    }

    // 检查命名空间 / 通配符导入（如 `import * as pricing from './pricing.js'`）
    for (const binding of astIndex.imports) {
      if (!binding.isNamespace) {
        continue;
      }
      const resolvedModule = await this.resolveModulePath(
        candidateFilePath,
        binding.specifier,
        binding.pythonDots,
      );
      if (!resolvedModule) {
        continue;
      }
      const matchesTarget = await this.moduleReExportsTarget(
        resolvedModule,
        '*',
        targetFilePath,
        targetSymbolName,
      );
      if (matchesTarget) {
        return { status: 'verified', localAliases: [] };
      }
    }

    return { status: 'name_only', localAliases: [] };
  }

  /**
   * Go 同包/跨包消歧：
   * - 同目录 -> verified
   * - 跨目录且存在解析到 targetDir 的 import -> verified
   * - 跨目录无指向 targetDir 的 import，但存在指向仓库内其他目录的 import 或显式调用 `${alias}.${symbol}` -> excluded
   * - 其余回退 name_only
   */
  private async resolveGoCandidateBinding(
    candidateFilePath: string,
    astIndex: FileAstIndex | undefined,
    targetFilePath: string,
    targetSymbolName: string,
    hitSnippets: readonly string[],
  ): Promise<BindingResolution> {
    const candidateDir = posix.dirname(candidateFilePath);
    const targetDir = posix.dirname(targetFilePath);
    if (candidateDir === targetDir) {
      return { status: 'verified', localAliases: [] };
    }

    if (!astIndex || astIndex.goImports.length === 0) {
      return { status: 'name_only', localAliases: [] };
    }

    let hasOtherRepoImport = false;
    let hasOtherQualifiedCall = false;

    for (const imp of astIndex.goImports) {
      if (imp.alias === '_') {
        continue;
      }
      const resolvedDir = await this.workspaceResolver.resolveGoImportToDir(
        candidateFilePath,
        imp.importPath,
      );
      if (resolvedDir === targetDir) {
        return { status: 'verified', localAliases: [] };
      }
      if (resolvedDir !== null) {
        hasOtherRepoImport = true;
      }
      if (
        !imp.isDot &&
        imp.alias &&
        hitSnippets.some((snippet) => snippet.includes(`${imp.alias}.${targetSymbolName}`))
      ) {
        hasOtherQualifiedCall = true;
      }
    }

    if (hasOtherRepoImport || hasOtherQualifiedCall) {
      return { status: 'excluded', localAliases: [] };
    }

    return { status: 'name_only', localAliases: [] };
  }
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

/** 按边类型优先级（calls/tests 优先于 references/imports）与行号升序排列调用方列表 */
function compareCallers(a: CallerRef, b: CallerRef): number {
  const priorityDiff = EDGE_TYPE_PRIORITY[a.edgeType] - EDGE_TYPE_PRIORITY[b.edgeType];
  if (priorityDiff !== 0) {
    return priorityDiff;
  }
  return a.line - b.line;
}

/**
 * 计算本次 Diff 中被修改或删除的导出符号的局部影响面（Blast Radius）。
 * 采用「git grep 预筛 -> 单次 AST 索引构建 -> import/barrel 消歧 -> 调用行精准锚定」漏斗。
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

  // 3. 第二阶段：为每个候选文件构建一次 FileAstIndex（优先复用磁盘缓存）并立即释放 WASM AST 内存
  const diskCache = await DiskAstIndexCache.open(options.repoRoot, {
    enabled: options.enableDiskCache ?? true,
  });
  const astIndexByFile = new Map<string, FileAstIndex>();
  for (const filePath of candidateFilesToParse) {
    const plugin = options.registry.resolveForFile(filePath);
    if (!plugin) {
      continue;
    }

    const fullPath = join(options.repoRoot, filePath);
    let doc: ParsedDocument | undefined;
    try {
      const info = await stat(fullPath);
      if (!info.isFile() || info.size > MAX_CANDIDATE_FILE_BYTES) {
        continue;
      }
      const cached = diskCache.get(filePath, info.mtimeMs, info.size, plugin.id);
      if (cached) {
        astIndexByFile.set(filePath, deserializeFileAstIndex(cached));
        continue;
      }
      const content = await readFile(fullPath, 'utf8');
      doc = await options.runtime.parse(plugin, content);
      const builtIndex = buildFileAstIndex(doc, content);
      astIndexByFile.set(filePath, builtIndex);
      diskCache.set(
        filePath,
        info.mtimeMs,
        info.size,
        plugin.id,
        serializeFileAstIndex(builtIndex),
      );
    } catch {
      // diffsonar-ignore: 候选文件在分析间隙可能被删除或不可读，跳过不影响其余文件
    } finally {
      doc?.dispose();
    }
  }
  await diskCache.flush();

  // 4. 第三阶段：结合 import/barrel 绑定消歧核验命中，并组装影响面图谱
  const resolver = new LocalModuleResolver(options.repoRoot, changedFileSet);
  const nodes: BlastRadiusNode[] = [];
  const edges: BlastRadiusEdge[] = [];
  const addedSymbolNodeIds = new Set<string>();
  const callerNodeById = new Map<string, { node: BlastRadiusNode; bestPriority: number }>();
  const addedEdgeKeys = new Set<string>();
  const callersBySymbolKey = new Map<string, CallerRef[]>();

  for (const target of targetSymbols) {
    const hits = hitsBySymbol.get(target.symbolKey) ?? [];
    if (hits.length === 0) {
      continue;
    }

    const callers: CallerRef[] = [];
    const seenCallerKeys = new Set<string>();
    const bindingCacheForTarget = new Map<string, BindingResolution>();
    const aliasScannedFiles = new Set<string>();

    for (const hit of hits) {
      const plugin = options.registry.resolveForFile(hit.filePath);
      const isTestFile = plugin?.isTestFile(hit.filePath) ?? false;
      const astIndex = astIndexByFile.get(hit.filePath);

      let binding = bindingCacheForTarget.get(hit.filePath);
      if (!binding) {
        const fileSnippets = hits.filter((h) => h.filePath === hit.filePath).map((h) => h.snippet);
        binding = await resolver.resolveCandidateBinding(
          hit.filePath,
          astIndex,
          target.unit.filePath,
          target.unit.name,
          fileSnippets,
        );
        bindingCacheForTarget.set(hit.filePath, binding);
      }

      // 明确来自其他本地模块的同名符号直接过滤，消除跨模块同名误报
      if (binding.status === 'excluded') {
        continue;
      }

      let edgeType: CallerRef['edgeType'] | null = null;
      if (astIndex) {
        edgeType = verifyHitWithIndex(astIndex, target.unit.name, hit.line, isTestFile);
      } else {
        // 非 AST 语言文件（如配置文件）保留基础引用
        edgeType = isTestFile ? 'tests' : 'references';
      }

      if (!edgeType) {
        continue;
      }

      const updatedInDiff = changedFileSet.has(hit.filePath);
      const confidence = binding.status;

      const callerKey = `${hit.filePath}:${hit.line}`;
      if (!seenCallerKeys.has(callerKey)) {
        seenCallerKeys.add(callerKey);
        callers.push({
          filePath: hit.filePath,
          line: hit.line,
          edgeType,
          updatedInDiff,
          snippet: hit.snippet.slice(0, 120),
          confidence,
        });
      }

      // 若文件使用别名导入（如 `import { foo as bar }`），补全别名在文件中的真实调用行
      if (astIndex && binding.localAliases.length > 0 && !aliasScannedFiles.has(hit.filePath)) {
        aliasScannedFiles.add(hit.filePath);
        if (astIndex.lines.length === 0) {
          try {
            const raw = await readFile(join(options.repoRoot, hit.filePath), 'utf8');
            astIndex.lines = raw.replace(/\r\n/g, '\n').split('\n');
          } catch {
            // diffsonar-ignore: 磁盘缓存命中但源码行懒加载失败时退化为空片段
          }
        }
        for (const alias of binding.localAliases) {
          for (const [line, calledNames] of astIndex.callsByLine) {
            if (!calledNames.has(alias)) {
              continue;
            }
            const aliasKey = `${hit.filePath}:${line}`;
            if (seenCallerKeys.has(aliasKey)) {
              continue;
            }
            seenCallerKeys.add(aliasKey);
            callers.push({
              filePath: hit.filePath,
              line,
              edgeType: isTestFile ? 'tests' : 'calls',
              updatedInDiff,
              snippet: (astIndex.lines[line - 1] ?? '').trim().slice(0, 120),
              confidence: 'verified',
            });
          }
        }
      }
    }

    if (callers.length === 0) {
      continue;
    }

    // 按 calls/tests 优先于 references/imports 排序，保证调用方列表首项指向真实调用点
    callers.sort(compareCallers);
    callersBySymbolKey.set(target.symbolKey, callers);

    if (!addedSymbolNodeIds.has(target.nodeId)) {
      addedSymbolNodeIds.add(target.nodeId);
      nodes.push({
        id: target.nodeId,
        label: target.unit.name,
        filePath: target.unit.filePath,
        line: target.unit.afterRange?.[0] ?? target.unit.beforeRange?.[0] ?? 1,
        nodeType: 'changed_symbol',
        updatedInDiff: true,
      });
    }

    for (const caller of callers) {
      const plugin = options.registry.resolveForFile(caller.filePath);
      const isTestFile = plugin?.isTestFile(caller.filePath) ?? false;
      const callerNodeId = `caller:${caller.filePath}`;
      const priority = EDGE_TYPE_PRIORITY[caller.edgeType];

      const existing = callerNodeById.get(callerNodeId);
      if (!existing) {
        const node: BlastRadiusNode = {
          id: callerNodeId,
          label: caller.filePath,
          filePath: caller.filePath,
          line: caller.line,
          nodeType: isTestFile ? 'test_caller' : 'impacted_caller',
          updatedInDiff: caller.updatedInDiff,
        };
        callerNodeById.set(callerNodeId, { node, bestPriority: priority });
        nodes.push(node);
      } else if (
        priority < existing.bestPriority ||
        (priority === existing.bestPriority && caller.line < existing.node.line)
      ) {
        // 将下游节点行号精准锚定到优先级更高的 calls/tests 真实调用行
        existing.node.line = caller.line;
        existing.bestPriority = priority;
      }

      const edgeKey = `${callerNodeId}->${target.nodeId}:${caller.edgeType}`;
      if (!addedEdgeKeys.has(edgeKey)) {
        addedEdgeKeys.add(edgeKey);
        edges.push({
          from: callerNodeId,
          to: target.nodeId,
          edgeType: caller.edgeType,
        });
      }
    }
  }

  return {
    graph: { nodes, edges, truncated },
    callersBySymbolKey,
  };
}
