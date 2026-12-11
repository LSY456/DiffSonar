import { readdir, readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, posix, relative, resolve } from 'node:path';

const MAX_TSCONFIG_EXTENDS_DEPTH = 5;
const MAX_WORKSPACE_GLOB_DEPTH = 4;

const IGNORED_WORKSPACE_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  '.diffsonar',
]);

const DEFAULT_WORKSPACE_PATTERNS = ['packages/*', 'apps/*', 'libs/*'];

const STRIPPABLE_EXTENSIONS = [
  '.d.mts',
  '.d.cts',
  '.d.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.ts',
  '.jsx',
  '.mjs',
  '.cjs',
  '.js',
];

const EXPORT_CONDITION_PRIORITY = ['source', 'import', 'default', 'require', 'types'];

interface TsPathRule {
  pattern: string;
  baseDirAbs: string;
  targets: string[];
}

interface ResolvedTsConfig {
  baseUrlAbs: string | null;
  paths: Map<string, TsPathRule>;
}

interface WorkspacePackageInfo {
  name: string;
  dirRel: string;
  main?: string;
  module?: string;
  types?: string;
  exports?: unknown;
}

interface GoModuleInfo {
  modulePath: string;
  dirRel: string;
}

/**
 * 安全剥离 JSONC 中的行注释（`//`）、块注释（`/* ... *\/`）以及对象/数组末尾尾逗号。
 * 严格跳过双引号字符串字面量，避免破坏 URL（如 `"https://example.com"`）或字符串内的逗号。
 */
export function stripJsonCommentsAndTrailingCommas(raw: string): string {
  const withoutComments = stripJsonComments(raw);
  return stripTrailingCommas(withoutComments);
}

function stripJsonComments(raw: string): string {
  const out: string[] = [];
  let inString = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i] ?? '';
    const next = i + 1 < raw.length ? (raw[i + 1] ?? '') : '';

    if (inString) {
      out.push(ch);
      if (ch === '\\' && i + 1 < raw.length) {
        out.push(next);
        i += 1;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out.push(ch);
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < raw.length && raw[i] !== '\n' && raw[i] !== '\r') {
        i += 1;
      }
      // 保留换行符，避免注释后相邻 token 粘连
      const newlineCh = raw[i];
      if (newlineCh !== undefined) {
        out.push(newlineCh);
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      out.push(' ');
      while (i < raw.length) {
        if (raw[i] === '*' && i + 1 < raw.length && raw[i + 1] === '/') {
          i += 1;
          break;
        }
        if (raw[i] === '\n') {
          out.push('\n');
        }
        i += 1;
      }
      continue;
    }

    out.push(ch);
  }

  return out.join('');
}

function stripTrailingCommas(input: string): string {
  const out: string[] = [];
  let inString = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i] ?? '';

    if (inString) {
      out.push(ch);
      if (ch === '\\' && i + 1 < input.length) {
        out.push(input[i + 1] ?? '');
        i += 1;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out.push(ch);
      continue;
    }

    if (ch === ',') {
      let lookahead = i + 1;
      while (lookahead < input.length && isJsonWhitespace(input[lookahead] ?? '')) {
        lookahead += 1;
      }
      if (lookahead < input.length && (input[lookahead] === '}' || input[lookahead] === ']')) {
        continue;
      }
    }

    out.push(ch);
  }

  return out.join('');
}

function isJsonWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRelativeSpecifier(specifier: string): boolean {
  return (
    specifier === '.' ||
    specifier === '..' ||
    specifier.startsWith('./') ||
    specifier.startsWith('../')
  );
}

function stripKnownExtension(filePath: string): string {
  for (const ext of STRIPPABLE_EXTENSIONS) {
    if (filePath.endsWith(ext)) {
      return filePath.slice(0, -ext.length);
    }
  }
  return filePath;
}

function pushUnique(list: string[], value: string | null): void {
  if (!value || value === '.' || list.includes(value)) {
    return;
  }
  list.push(value);
}

/**
 * 仓库级模块解析器：统一支持 TypeScript `tsconfig.json` 路径别名、
 * Monorepo Workspace 跨包解析（优先命中源码 `src/`）与 Go `go.mod` 模块解析。
 */
export class WorkspaceModuleResolver {
  private readonly repoRoot: string;
  private readonly tsConfigByDir = new Map<string, ResolvedTsConfig | null>();
  private readonly goModByDir = new Map<string, GoModuleInfo | null>();
  private workspacePackagesPromise: Promise<Map<string, WorkspacePackageInfo>> | null = null;

  constructor(repoRoot: string) {
    this.repoRoot = resolve(repoRoot);
  }

  /**
   * 基于最近 `tsconfig.json` 的 `extends`、`baseUrl` 与 `paths` 解析导入候选路径。
   */
  async resolveTsConfigCandidates(fromFilePath: string, specifier: string): Promise<string[]> {
    if (!specifier || isRelativeSpecifier(specifier) || specifier.startsWith('/')) {
      return [];
    }

    const startDirRel = this.getParentDirRel(fromFilePath);
    if (startDirRel === null) {
      return [];
    }

    const config = await this.findNearestTsConfig(startDirRel);
    if (!config) {
      return [];
    }

    const candidates: string[] = [];

    // 1. 优先匹配精确键
    const exactRule = config.paths.get(specifier);
    if (exactRule && !specifier.includes('*')) {
      for (const target of exactRule.targets) {
        const absTarget = resolve(exactRule.baseDirAbs, target);
        pushUnique(candidates, this.toPosixRelative(absTarget));
      }
    }

    // 2. 通配符键按前缀长度降序匹配，保证更具体的别名优先
    const wildcardRules: Array<{ rule: TsPathRule; prefix: string; suffix: string }> = [];
    for (const rule of config.paths.values()) {
      const starIndex = rule.pattern.indexOf('*');
      if (starIndex === -1) {
        continue;
      }
      wildcardRules.push({
        rule,
        prefix: rule.pattern.slice(0, starIndex),
        suffix: rule.pattern.slice(starIndex + 1),
      });
    }
    wildcardRules.sort((a, b) => b.prefix.length - a.prefix.length);

    for (const entry of wildcardRules) {
      if (
        !specifier.startsWith(entry.prefix) ||
        !specifier.endsWith(entry.suffix) ||
        specifier.length < entry.prefix.length + entry.suffix.length
      ) {
        continue;
      }
      const matched = specifier.slice(entry.prefix.length, specifier.length - entry.suffix.length);
      for (const target of entry.rule.targets) {
        const substituted = target.includes('*') ? target.replace('*', matched) : target;
        const absTarget = resolve(entry.rule.baseDirAbs, substituted);
        pushUnique(candidates, this.toPosixRelative(absTarget));
      }
    }

    // 3. `baseUrl` 兜底候选
    if (config.baseUrlAbs) {
      const absTarget = resolve(config.baseUrlAbs, specifier);
      pushUnique(candidates, this.toPosixRelative(absTarget));
    }

    return candidates;
  }

  /**
   * 解析 Monorepo Workspace 内部包导入（支持根导入与子路径导入）。
   * 当 `main`/`exports` 指向 `dist/` 产物时，自动生成对应的 `src/` 候选前缀并优先排列。
   */
  async resolveWorkspacePackageCandidates(specifier: string): Promise<string[]> {
    if (!specifier || isRelativeSpecifier(specifier) || specifier.startsWith('/')) {
      return [];
    }

    const parsed = parsePackageSpecifier(specifier);
    if (!parsed) {
      return [];
    }

    const packages = await this.loadWorkspacePackages();
    const pkg = packages.get(parsed.packageName);
    if (!pkg) {
      return [];
    }

    const rawTargets = collectPackageExportTargets(pkg, parsed.subpath);
    const priorityCandidates: string[] = [];
    const fallbackCandidates: string[] = [];

    for (const rawTarget of rawTargets) {
      const cleaned = rawTarget.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
      if (!cleaned) {
        continue;
      }
      const stripped = stripKnownExtension(cleaned);

      // 若入口指向 dist/ 或 build/，优先映射为 src/ 源码路径
      const distMatch = /^(?:dist|build)\/(.+)$/.exec(stripped);
      if (distMatch) {
        const srcRel = this.resolveInsideRepo(pkg.dirRel, `src/${distMatch[1]}`);
        pushUnique(priorityCandidates, srcRel);
        const origRel = this.resolveInsideRepo(pkg.dirRel, stripped);
        pushUnique(fallbackCandidates, origRel);
        continue;
      }

      if (stripped.startsWith('src/')) {
        pushUnique(priorityCandidates, this.resolveInsideRepo(pkg.dirRel, stripped));
      } else {
        pushUnique(fallbackCandidates, this.resolveInsideRepo(pkg.dirRel, stripped));
      }
    }

    if (parsed.subpath === '') {
      pushUnique(priorityCandidates, this.resolveInsideRepo(pkg.dirRel, 'src/index'));
      pushUnique(fallbackCandidates, this.resolveInsideRepo(pkg.dirRel, 'index'));
    } else {
      pushUnique(priorityCandidates, this.resolveInsideRepo(pkg.dirRel, `src/${parsed.subpath}`));
      pushUnique(fallbackCandidates, this.resolveInsideRepo(pkg.dirRel, parsed.subpath));
    }

    const combined: string[] = [];
    for (const candidate of priorityCandidates) {
      pushUnique(combined, candidate);
    }
    for (const candidate of fallbackCandidates) {
      pushUnique(combined, candidate);
    }
    return combined;
  }

  /**
   * 基于最近 `go.mod` 的 `module` 声明解析 Go 导入路径对应的仓库相对目录。
   * 第三方包与标准库返回 `null`。
   */
  async resolveGoImportToDir(fromFilePath: string, importPath: string): Promise<string | null> {
    if (!importPath) {
      return null;
    }

    const startDirRel = this.getParentDirRel(fromFilePath);
    if (startDirRel === null) {
      return null;
    }

    const goMod = await this.findNearestGoMod(startDirRel);
    if (!goMod) {
      return null;
    }

    if (importPath === goMod.modulePath) {
      return goMod.dirRel;
    }

    const prefix = `${goMod.modulePath}/`;
    if (!importPath.startsWith(prefix)) {
      return null;
    }

    const subDir = importPath.slice(prefix.length).replace(/\\/g, '/').replace(/\/+$/, '');
    if (!subDir) {
      return goMod.dirRel;
    }

    const resolvedRel = this.resolveInsideRepo(goMod.dirRel, subDir);
    return resolvedRel;
  }

  private getParentDirRel(filePath: string): string | null {
    const normalized = isAbsolute(filePath)
      ? this.toPosixRelative(filePath)
      : this.toPosixRelative(resolve(this.repoRoot, filePath));
    if (normalized === null) {
      return null;
    }
    const dir = posix.dirname(normalized);
    return dir === '' ? '.' : dir;
  }

  private toPosixRelative(absPath: string): string | null {
    const rel = relative(this.repoRoot, absPath);
    if (rel === '') {
      return '.';
    }
    if (isAbsolute(rel)) {
      return null;
    }
    const posixRel = rel.replace(/\\/g, '/');
    if (posixRel === '..' || posixRel.startsWith('../')) {
      return null;
    }
    return posixRel.replace(/\/+$/, '');
  }

  private resolveInsideRepo(baseDirRel: string, targetRel: string): string | null {
    const baseAbs = baseDirRel === '.' ? this.repoRoot : resolve(this.repoRoot, baseDirRel);
    return this.toPosixRelative(resolve(baseAbs, targetRel));
  }

  private async findNearestTsConfig(startDirRel: string): Promise<ResolvedTsConfig | null> {
    const visitedDirs: string[] = [];
    let currentDir = startDirRel;

    while (true) {
      if (this.tsConfigByDir.has(currentDir)) {
        const cached = this.tsConfigByDir.get(currentDir) ?? null;
        for (const dir of visitedDirs) {
          this.tsConfigByDir.set(dir, cached);
        }
        return cached;
      }

      visitedDirs.push(currentDir);
      const absConfigPath =
        currentDir === '.'
          ? join(this.repoRoot, 'tsconfig.json')
          : join(this.repoRoot, currentDir, 'tsconfig.json');

      const parsed = await this.loadTsConfigChain(absConfigPath, 0, new Set<string>());
      if (parsed !== null) {
        for (const dir of visitedDirs) {
          this.tsConfigByDir.set(dir, parsed);
        }
        return parsed;
      }

      if (currentDir === '.') {
        for (const dir of visitedDirs) {
          this.tsConfigByDir.set(dir, null);
        }
        return null;
      }

      const parent = posix.dirname(currentDir);
      currentDir = parent === currentDir ? '.' : parent;
    }
  }

  private async loadTsConfigChain(
    absConfigPath: string,
    depth: number,
    seen: Set<string>,
  ): Promise<ResolvedTsConfig | null> {
    if (depth > MAX_TSCONFIG_EXTENDS_DEPTH) {
      return null;
    }
    const normalizedAbs = resolve(absConfigPath);
    if (seen.has(normalizedAbs)) {
      return null;
    }

    const raw = await readFileSafe(normalizedAbs);
    if (raw === null) {
      return null;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(stripJsonCommentsAndTrailingCommas(raw));
    } catch {
      return null;
    }
    if (!isRecord(parsed)) {
      return null;
    }

    seen.add(normalizedAbs);
    const configDir = dirname(normalizedAbs);

    let mergedBaseUrlAbs: string | null = null;
    const mergedPaths = new Map<string, TsPathRule>();

    const extendsField = parsed.extends;
    const extendsList: string[] = [];
    if (typeof extendsField === 'string') {
      extendsList.push(extendsField);
    } else if (Array.isArray(extendsField)) {
      for (const item of extendsField) {
        if (typeof item === 'string') {
          extendsList.push(item);
        }
      }
    }

    for (const extSpecifier of extendsList) {
      if (!isRelativeSpecifier(extSpecifier)) {
        continue;
      }
      const parentConfig = await this.resolveExtendedTsConfig(
        configDir,
        extSpecifier,
        depth + 1,
        seen,
      );
      if (!parentConfig) {
        continue;
      }
      if (parentConfig.baseUrlAbs) {
        mergedBaseUrlAbs = parentConfig.baseUrlAbs;
      }
      for (const [pattern, rule] of parentConfig.paths.entries()) {
        mergedPaths.set(pattern, rule);
      }
    }

    const compilerOptions = isRecord(parsed.compilerOptions) ? parsed.compilerOptions : null;
    if (compilerOptions) {
      if (typeof compilerOptions.baseUrl === 'string' && compilerOptions.baseUrl.length > 0) {
        mergedBaseUrlAbs = resolve(configDir, compilerOptions.baseUrl);
      }

      if (isRecord(compilerOptions.paths)) {
        const pathsBaseDirAbs = mergedBaseUrlAbs ?? configDir;
        for (const [pattern, value] of Object.entries(compilerOptions.paths)) {
          if (!Array.isArray(value)) {
            continue;
          }
          const targets: string[] = [];
          for (const item of value) {
            if (typeof item === 'string' && item.length > 0) {
              targets.push(item);
            }
          }
          if (targets.length > 0) {
            mergedPaths.set(pattern, {
              pattern,
              baseDirAbs: pathsBaseDirAbs,
              targets,
            });
          }
        }
      }
    }

    return {
      baseUrlAbs: mergedBaseUrlAbs,
      paths: mergedPaths,
    };
  }

  private async resolveExtendedTsConfig(
    configDir: string,
    extSpecifier: string,
    nextDepth: number,
    seen: Set<string>,
  ): Promise<ResolvedTsConfig | null> {
    const candidatePaths: string[] = [];
    const baseAbs = resolve(configDir, extSpecifier);
    if (extSpecifier.endsWith('.json')) {
      candidatePaths.push(baseAbs);
    } else {
      candidatePaths.push(`${baseAbs}.json`, baseAbs, join(baseAbs, 'tsconfig.json'));
    }

    for (const candidatePath of candidatePaths) {
      const loaded = await this.loadTsConfigChain(candidatePath, nextDepth, seen);
      if (loaded !== null) {
        return loaded;
      }
    }
    return null;
  }

  private async loadWorkspacePackages(): Promise<Map<string, WorkspacePackageInfo>> {
    if (!this.workspacePackagesPromise) {
      this.workspacePackagesPromise = this.scanWorkspacePackages();
    }
    return this.workspacePackagesPromise;
  }

  private async scanWorkspacePackages(): Promise<Map<string, WorkspacePackageInfo>> {
    const patterns = await this.readWorkspacePatterns();
    const includePatterns: string[] = [];
    const excludePatterns: string[] = [];

    for (const rawPattern of patterns) {
      const trimmed = rawPattern.trim().replace(/\\/g, '/');
      if (!trimmed) {
        continue;
      }
      if (trimmed.startsWith('!')) {
        const cleanExclude = trimmed.slice(1).replace(/^\.\//, '').replace(/\/+$/, '');
        if (cleanExclude) {
          excludePatterns.push(cleanExclude);
        }
      } else {
        const cleanInclude = trimmed.replace(/^\.\//, '').replace(/\/+$/, '');
        if (cleanInclude) {
          includePatterns.push(cleanInclude);
        }
      }
    }

    const effectivePatterns =
      includePatterns.length > 0 ? includePatterns : DEFAULT_WORKSPACE_PATTERNS;
    const candidateDirSet = new Set<string>();

    for (const pattern of effectivePatterns) {
      const matchedDirs = await this.expandWorkspacePattern(pattern);
      for (const dirRel of matchedDirs) {
        if (!matchesAnySimpleGlob(dirRel, excludePatterns)) {
          candidateDirSet.add(dirRel);
        }
      }
    }

    const packages = new Map<string, WorkspacePackageInfo>();
    for (const dirRel of candidateDirSet) {
      const pkgJsonPath =
        dirRel === '.'
          ? join(this.repoRoot, 'package.json')
          : join(this.repoRoot, dirRel, 'package.json');
      const raw = await readFileSafe(pkgJsonPath);
      if (raw === null) {
        continue;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        continue;
      }
      if (!isRecord(parsed) || typeof parsed.name !== 'string' || parsed.name.length === 0) {
        continue;
      }

      packages.set(parsed.name, {
        name: parsed.name,
        dirRel,
        main: typeof parsed.main === 'string' ? parsed.main : undefined,
        module: typeof parsed.module === 'string' ? parsed.module : undefined,
        types: typeof parsed.types === 'string' ? parsed.types : undefined,
        exports: parsed.exports,
      });
    }

    return packages;
  }

  private async readWorkspacePatterns(): Promise<string[]> {
    const patterns: string[] = [];

    // 1. 尝试读取根 package.json 的 workspaces 字段
    const rootPkgRaw = await readFileSafe(join(this.repoRoot, 'package.json'));
    if (rootPkgRaw !== null) {
      try {
        const parsed: unknown = JSON.parse(rootPkgRaw);
        if (isRecord(parsed)) {
          if (Array.isArray(parsed.workspaces)) {
            for (const item of parsed.workspaces) {
              if (typeof item === 'string') {
                patterns.push(item);
              }
            }
          } else if (isRecord(parsed.workspaces) && Array.isArray(parsed.workspaces.packages)) {
            for (const item of parsed.workspaces.packages) {
              if (typeof item === 'string') {
                patterns.push(item);
              }
            }
          }
        }
      } catch {
        // 忽略损坏的 package.json
      }
    }

    // 2. 尝试读取 pnpm-workspace.yaml 的 packages 列表
    const pnpmWorkspaceRaw = await readFileSafe(join(this.repoRoot, 'pnpm-workspace.yaml'));
    if (pnpmWorkspaceRaw !== null) {
      const yamlPatterns = parsePnpmWorkspaceYaml(pnpmWorkspaceRaw);
      for (const pattern of yamlPatterns) {
        patterns.push(pattern);
      }
    }

    return patterns;
  }

  private async expandWorkspacePattern(pattern: string): Promise<string[]> {
    const segments = pattern.split('/').filter((segment) => segment.length > 0);
    if (segments.length === 0) {
      return [];
    }

    const results: string[] = [];
    await this.walkWorkspaceSegments('.', segments, 0, results);
    return results;
  }

  private async walkWorkspaceSegments(
    currentDirRel: string,
    segments: readonly string[],
    segmentIndex: number,
    results: string[],
  ): Promise<void> {
    if (segmentIndex >= segments.length) {
      results.push(currentDirRel);
      return;
    }

    const segment = segments[segmentIndex];
    if (segment === undefined) {
      return;
    }
    const currentAbs =
      currentDirRel === '.' ? this.repoRoot : resolve(this.repoRoot, currentDirRel);

    if (segment === '*') {
      const subdirs = await listSubdirectories(currentAbs);
      for (const name of subdirs) {
        const nextRel = currentDirRel === '.' ? name : `${currentDirRel}/${name}`;
        await this.walkWorkspaceSegments(nextRel, segments, segmentIndex + 1, results);
      }
      return;
    }

    if (segment === '**') {
      await this.collectRecursiveDirs(currentDirRel, 0, results);
      return;
    }

    const nextRel = currentDirRel === '.' ? segment : `${currentDirRel}/${segment}`;
    const safeRel = this.toPosixRelative(resolve(this.repoRoot, nextRel));
    if (safeRel === null) {
      return;
    }
    await this.walkWorkspaceSegments(safeRel, segments, segmentIndex + 1, results);
  }

  private async collectRecursiveDirs(
    currentDirRel: string,
    depth: number,
    results: string[],
  ): Promise<void> {
    if (depth > MAX_WORKSPACE_GLOB_DEPTH) {
      return;
    }
    const currentAbs =
      currentDirRel === '.' ? this.repoRoot : resolve(this.repoRoot, currentDirRel);
    const subdirs = await listSubdirectories(currentAbs);
    for (const name of subdirs) {
      const nextRel = currentDirRel === '.' ? name : `${currentDirRel}/${name}`;
      results.push(nextRel);
      await this.collectRecursiveDirs(nextRel, depth + 1, results);
    }
  }

  private async findNearestGoMod(startDirRel: string): Promise<GoModuleInfo | null> {
    const visitedDirs: string[] = [];
    let currentDir = startDirRel;

    while (true) {
      if (this.goModByDir.has(currentDir)) {
        const cached = this.goModByDir.get(currentDir) ?? null;
        for (const dir of visitedDirs) {
          this.goModByDir.set(dir, cached);
        }
        return cached;
      }

      visitedDirs.push(currentDir);
      const goModPath =
        currentDir === '.'
          ? join(this.repoRoot, 'go.mod')
          : join(this.repoRoot, currentDir, 'go.mod');
      const raw = await readFileSafe(goModPath);
      if (raw !== null) {
        const modulePath = parseGoModulePath(raw);
        if (modulePath) {
          const info: GoModuleInfo = { modulePath, dirRel: currentDir };
          for (const dir of visitedDirs) {
            this.goModByDir.set(dir, info);
          }
          return info;
        }
      }

      if (currentDir === '.') {
        for (const dir of visitedDirs) {
          this.goModByDir.set(dir, null);
        }
        return null;
      }

      const parent = posix.dirname(currentDir);
      currentDir = parent === currentDir ? '.' : parent;
    }
  }
}

function parsePackageSpecifier(specifier: string): { packageName: string; subpath: string } | null {
  const parts = specifier.split('/').filter((part) => part.length > 0);
  const first = parts[0];
  if (!first) {
    return null;
  }
  if (first.startsWith('@')) {
    const second = parts[1];
    if (!second) {
      return null;
    }
    return {
      packageName: `${first}/${second}`,
      subpath: parts.slice(2).join('/'),
    };
  }
  return {
    packageName: first,
    subpath: parts.slice(1).join('/'),
  };
}

function collectPackageExportTargets(pkg: WorkspacePackageInfo, subpath: string): string[] {
  const targets: string[] = [];

  if (subpath === '') {
    if (typeof pkg.exports === 'string') {
      targets.push(pkg.exports);
    } else if (isRecord(pkg.exports)) {
      if ('.' in pkg.exports) {
        extractExportConditionStrings(pkg.exports['.'], targets);
      } else {
        const keys = Object.keys(pkg.exports);
        const hasSubpathKeys = keys.some((key) => key.startsWith('.'));
        if (!hasSubpathKeys) {
          extractExportConditionStrings(pkg.exports, targets);
        }
      }
    }
    if (pkg.module) {
      targets.push(pkg.module);
    }
    if (pkg.main) {
      targets.push(pkg.main);
    }
    if (pkg.types) {
      targets.push(pkg.types);
    }
    return targets;
  }

  if (isRecord(pkg.exports)) {
    const exactKey = `./${subpath}`;
    if (exactKey in pkg.exports) {
      extractExportConditionStrings(pkg.exports[exactKey], targets);
    }

    // 支持通配符子路径导出（如 `"./*": "./dist/*.js"`）
    const wildcardKeys: Array<{ key: string; prefix: string; suffix: string }> = [];
    for (const key of Object.keys(pkg.exports)) {
      const starIndex = key.indexOf('*');
      if (starIndex === -1) {
        continue;
      }
      wildcardKeys.push({
        key,
        prefix: key.slice(0, starIndex),
        suffix: key.slice(starIndex + 1),
      });
    }
    wildcardKeys.sort((a, b) => b.prefix.length - a.prefix.length);

    for (const entry of wildcardKeys) {
      if (
        !exactKey.startsWith(entry.prefix) ||
        !exactKey.endsWith(entry.suffix) ||
        exactKey.length < entry.prefix.length + entry.suffix.length
      ) {
        continue;
      }
      const matched = exactKey.slice(entry.prefix.length, exactKey.length - entry.suffix.length);
      const rawExpanded: string[] = [];
      extractExportConditionStrings(pkg.exports[entry.key], rawExpanded);
      for (const item of rawExpanded) {
        targets.push(item.includes('*') ? item.replace('*', matched) : item);
      }
    }
  }

  return targets;
}

function extractExportConditionStrings(node: unknown, out: string[]): void {
  if (typeof node === 'string') {
    out.push(node);
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      extractExportConditionStrings(item, out);
    }
    return;
  }
  if (!isRecord(node)) {
    return;
  }

  const visited = new Set<string>();
  for (const key of EXPORT_CONDITION_PRIORITY) {
    if (key in node) {
      visited.add(key);
      extractExportConditionStrings(node[key], out);
    }
  }
  for (const [key, value] of Object.entries(node)) {
    if (visited.has(key)) {
      continue;
    }
    extractExportConditionStrings(value, out);
  }
}

function parsePnpmWorkspaceYaml(raw: string): string[] {
  const patterns: string[] = [];
  const lines = raw.split(/\r?\n/);
  let inPackagesSection = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    if (/^packages\s*:/.test(trimmed)) {
      inPackagesSection = true;
      continue;
    }

    // 遇到其他顶层键则结束 packages 区块
    if (
      inPackagesSection &&
      !line.startsWith(' ') &&
      !line.startsWith('\t') &&
      !trimmed.startsWith('-')
    ) {
      inPackagesSection = false;
      continue;
    }

    if (!inPackagesSection) {
      continue;
    }

    const match = /^-\s*(?:'([^']+)'|"([^"]+)"|([^\s#]+))/.exec(trimmed);
    if (!match) {
      continue;
    }
    const pattern = match[1] ?? match[2] ?? match[3];
    if (pattern) {
      patterns.push(pattern);
    }
  }

  return patterns;
}

function matchesAnySimpleGlob(dirRel: string, patterns: readonly string[]): boolean {
  for (const pattern of patterns) {
    if (pattern === dirRel) {
      return true;
    }
    if (pattern.endsWith('/*')) {
      const prefix = pattern.slice(0, -1);
      if (dirRel.startsWith(prefix) && !dirRel.slice(prefix.length).includes('/')) {
        return true;
      }
    }
    if (pattern.endsWith('/**')) {
      const prefix = pattern.slice(0, -2);
      if (dirRel.startsWith(prefix)) {
        return true;
      }
    }
  }
  return false;
}

function parseGoModulePath(goModContent: string): string | null {
  const lines = goModContent.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('//')) {
      continue;
    }
    const match = /^module\s+(?:"([^"]+)"|(\S+))/.exec(trimmed);
    if (match) {
      return match[1] ?? match[2] ?? null;
    }
  }
  return null;
}

async function listSubdirectories(dirAbs: string): Promise<string[]> {
  try {
    const entries = await readdir(dirAbs, { withFileTypes: true });
    const dirs: string[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }
      if (IGNORED_WORKSPACE_DIRS.has(entry.name)) {
        continue;
      }
      dirs.push(entry.name);
    }
    return dirs;
  } catch {
    return [];
  }
}

async function readFileSafe(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, 'utf8');
  } catch {
    return null;
  }
}
