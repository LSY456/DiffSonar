import { randomBytes } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { runGit } from '../git/adapter.js';

const CACHE_SCHEMA_VERSION = 1;
const DEFAULT_MAX_ENTRIES = 2000;
const CACHE_FILE_NAME = 'diffsonar-ast-cache.json';

/** 对齐 indexer.ts 中 ImportBinding 的可序列化结构 */
export interface SerializedImportBinding {
  localName: string;
  importedName: string;
  specifier: string;
  isNamespace: boolean;
  pythonDots: number;
}

export interface SerializedGoImport {
  alias: string;
  importPath: string;
  isDot: boolean;
}

/** 单个候选文件的可持久化 AST 索引 */
export interface SerializedFileAstIndex {
  callLines: Record<string, number[]>;
  importLines: Record<string, number[]>;
  identifierLines: Record<string, number[]>;
  imports: SerializedImportBinding[];
  goImports?: SerializedGoImport[];
}

export interface DiskAstIndexCacheOptions {
  enabled?: boolean;
  maxEntries?: number;
}

interface CacheEntryRecord {
  mtimeMs: number;
  size: number;
  pluginId: string;
  lastAccess: number;
  index: SerializedFileAstIndex;
}

interface DiskCacheEnvelope {
  schemaVersion: number;
  entries: Record<string, CacheEntryRecord>;
}

function normalizeCacheKey(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidCacheEntry(value: unknown): value is CacheEntryRecord {
  if (!isRecord(value)) {
    return false;
  }
  if (
    typeof value.mtimeMs !== 'number' ||
    typeof value.size !== 'number' ||
    typeof value.pluginId !== 'string' ||
    typeof value.lastAccess !== 'number' ||
    !isRecord(value.index)
  ) {
    return false;
  }
  return (
    isRecord(value.index.callLines) &&
    isRecord(value.index.importLines) &&
    isRecord(value.index.identifierLines) &&
    Array.isArray(value.index.imports)
  );
}

/**
 * 持久化 AST 索引磁盘缓存。
 * 缓存文件写入 `<git-common-dir>/diffsonar-ast-cache.json`，不污染仓库工作区。
 */
export class DiskAstIndexCache {
  private readonly enabled: boolean;
  private readonly maxEntries: number;
  private readonly cacheFilePath: string | null;
  private readonly entries: Map<string, CacheEntryRecord>;
  private dirty = false;
  private lastTimestamp = 0;

  private constructor(
    enabled: boolean,
    maxEntries: number,
    cacheFilePath: string | null,
    entries: Map<string, CacheEntryRecord>,
    maxLoadedTimestamp: number,
  ) {
    this.enabled = enabled;
    this.maxEntries = maxEntries;
    this.cacheFilePath = cacheFilePath;
    this.entries = entries;
    this.lastTimestamp = maxLoadedTimestamp;
  }

  /**
   * 打开仓库对应的 AST 磁盘缓存。
   * 若 `enabled === false` 或目标目录非 Git 仓库，返回安全的内存 no-op 实例。
   */
  static async open(
    repoRoot: string,
    options?: DiskAstIndexCacheOptions,
  ): Promise<DiskAstIndexCache> {
    const enabled = options?.enabled ?? true;
    const maxEntries = Math.max(1, options?.maxEntries ?? DEFAULT_MAX_ENTRIES);

    if (!enabled) {
      return new DiskAstIndexCache(false, maxEntries, null, new Map(), 0);
    }

    let gitCommonDirRaw = '';
    try {
      const result = await runGit(repoRoot, ['rev-parse', '--git-common-dir']);
      gitCommonDirRaw = result.stdout.trim();
    } catch {
      return new DiskAstIndexCache(false, maxEntries, null, new Map(), 0);
    }

    if (!gitCommonDirRaw) {
      return new DiskAstIndexCache(false, maxEntries, null, new Map(), 0);
    }

    const gitCommonDirAbs = resolve(repoRoot, gitCommonDirRaw);
    const cacheFilePath = join(gitCommonDirAbs, CACHE_FILE_NAME);
    const entries = new Map<string, CacheEntryRecord>();
    let maxLoadedTimestamp = 0;

    try {
      const raw = await readFile(cacheFilePath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (
        isRecord(parsed) &&
        parsed.schemaVersion === CACHE_SCHEMA_VERSION &&
        isRecord(parsed.entries)
      ) {
        for (const [rawKey, rawEntry] of Object.entries(parsed.entries)) {
          if (!isValidCacheEntry(rawEntry)) {
            continue;
          }
          const key = normalizeCacheKey(rawKey);
          entries.set(key, rawEntry);
          if (rawEntry.lastAccess > maxLoadedTimestamp) {
            maxLoadedTimestamp = rawEntry.lastAccess;
          }
        }
      }
    } catch {
      // 缓存文件不存在或内容损坏时静默视为空缓存
    }

    return new DiskAstIndexCache(true, maxEntries, cacheFilePath, entries, maxLoadedTimestamp);
  }

  get(
    filePath: string,
    mtimeMs: number,
    size: number,
    pluginId: string,
  ): SerializedFileAstIndex | undefined {
    if (!this.enabled) {
      return undefined;
    }

    const key = normalizeCacheKey(filePath);
    const entry = this.entries.get(key);
    if (!entry) {
      return undefined;
    }

    if (entry.mtimeMs !== mtimeMs || entry.size !== size || entry.pluginId !== pluginId) {
      return undefined;
    }

    entry.lastAccess = this.nextTimestamp();
    return entry.index;
  }

  set(
    filePath: string,
    mtimeMs: number,
    size: number,
    pluginId: string,
    index: SerializedFileAstIndex,
  ): void {
    if (!this.enabled) {
      return;
    }

    const key = normalizeCacheKey(filePath);
    this.entries.set(key, {
      mtimeMs,
      size,
      pluginId,
      lastAccess: this.nextTimestamp(),
      index,
    });
    this.dirty = true;
  }

  /**
   * 淘汰超出 `maxEntries` 的最旧条目并通过「临时文件 + rename」原子落盘。
   * 任何 I/O 或权限异常均静默降级，不向调用方抛出。
   */
  async flush(): Promise<void> {
    if (!this.enabled || !this.dirty || !this.cacheFilePath) {
      return;
    }

    if (this.entries.size > this.maxEntries) {
      const sorted = Array.from(this.entries.entries()).sort(
        (a, b) => a[1].lastAccess - b[1].lastAccess,
      );
      const excessCount = this.entries.size - this.maxEntries;
      for (let i = 0; i < excessCount; i += 1) {
        const pair = sorted[i];
        if (pair) {
          this.entries.delete(pair[0]);
        }
      }
    }

    const serializedEntries: Record<string, CacheEntryRecord> = {};
    for (const [key, entry] of this.entries.entries()) {
      serializedEntries[key] = entry;
    }

    const envelope: DiskCacheEnvelope = {
      schemaVersion: CACHE_SCHEMA_VERSION,
      entries: serializedEntries,
    };

    const tmpFilePath = `${this.cacheFilePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      await writeFile(tmpFilePath, JSON.stringify(envelope), 'utf8');
      await rename(tmpFilePath, this.cacheFilePath);
      this.dirty = false;
    } catch {
      try {
        await rm(tmpFilePath, { force: true });
      } catch {
        // 忽略临时文件清理失败
      }
    }
  }

  private nextTimestamp(): number {
    const now = Date.now();
    this.lastTimestamp = now > this.lastTimestamp ? now : this.lastTimestamp + 1;
    return this.lastTimestamp;
  }
}
