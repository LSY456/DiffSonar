import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RiskSeverity } from '../contracts/review-report.js';

/**
 * 项目根目录 .diffsonarrc.json 的配置结构。
 * 所有字段均可选，未配置时使用内置默认行为。
 */
export interface DiffSonarConfig {
  /** 需要忽略的路径前缀或片段（例如 "generated/" 或 "vendor/"） */
  ignorePaths?: string[];
  /** 额外追加的敏感边界路径片段，命中时触发 DS-SEC-002 */
  sensitivePaths?: string[];
  /** 按规则 ID 关闭规则（"off"）或覆写严重级别 */
  rules?: Record<string, 'off' | RiskSeverity>;
  /** 局部影响面反查配置 */
  blastRadius?: {
    enabled?: boolean;
    maxCandidateFiles?: number;
  };
}

/**
 * 读取目标仓库根目录下的 .diffsonarrc.json。
 * 文件不存在时静默返回空配置；若文件存在但 JSON 语法损坏，则明确抛错提示用户修复。
 */
export async function loadDiffSonarConfig(repoRoot: string): Promise<DiffSonarConfig> {
  const configPath = join(repoRoot, '.diffsonarrc.json');
  let rawText: string;

  try {
    rawText = await readFile(configPath, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return {};
    }
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`解析 ${configPath} 失败，请检查 JSON 语法：${reason}`);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${configPath} 的顶层必须是 JSON 对象。`);
  }

  return parsed as DiffSonarConfig;
}

/**
 * 判断文件相对路径是否命中配置中的 ignorePaths。
 */
export function isPathIgnoredByConfig(filePath: string, config: DiffSonarConfig): boolean {
  const ignoreList = config.ignorePaths;
  if (!ignoreList || ignoreList.length === 0) {
    return false;
  }

  const normalized = filePath.replace(/\\/g, '/');
  for (const pattern of ignoreList) {
    const cleanPattern = pattern.replace(/\\/g, '/').trim();
    if (!cleanPattern) {
      continue;
    }
    if (
      normalized === cleanPattern ||
      normalized.startsWith(cleanPattern) ||
      normalized.includes(cleanPattern)
    ) {
      return true;
    }
  }
  return false;
}
