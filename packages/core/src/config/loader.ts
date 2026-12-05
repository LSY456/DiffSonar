import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RiskSeverity } from '../contracts/review-report.js';

export interface DiffSonarRuleOverride {
  /** 命中的文件 glob 或路径模式（例如 "scripts/**" 或 "*.test.ts"） */
  files: string[];
  /** 覆写的规则开关或严重级别 */
  rules: Record<string, 'off' | RiskSeverity>;
}

/**
 * 项目根目录 .diffsonarrc.json 的配置结构。
 * 所有字段均可选，未配置时使用内置默认行为。
 */
export interface DiffSonarConfig {
  /** 需要忽略的路径 glob 或前缀（例如 "generated/**"、"vendor/"） */
  ignorePaths?: string[];
  /** 额外追加的敏感边界路径 glob 或片段，命中时触发 DS-SEC-002 */
  sensitivePaths?: string[];
  /** 按规则 ID 关闭规则（"off"）或覆写严重级别 */
  rules?: Record<string, 'off' | RiskSeverity>;
  /** 按文件路径局部覆写规则配置 */
  overrides?: DiffSonarRuleOverride[];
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
 * 零依赖轻量 glob 匹配，支持 **、*、?，同时兼容无通配符的目录前缀与路径片段写法。
 */
export function matchesGlobPattern(filePath: string, rawPattern: string): boolean {
  const normalized = filePath.replace(/\\/g, '/').replace(/^\.\//, '');
  const pattern = rawPattern.replace(/\\/g, '/').replace(/^\.\//, '').trim();
  if (!pattern) {
    return false;
  }

  if (!pattern.includes('*') && !pattern.includes('?')) {
    return (
      normalized === pattern ||
      normalized.startsWith(pattern.endsWith('/') ? pattern : `${pattern}/`) ||
      normalized.includes(pattern)
    );
  }

  let regexText = '^';
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        if (pattern[i + 2] === '/') {
          regexText += '(?:.*/)?';
          i += 2;
        } else {
          regexText += '.*';
          i += 1;
        }
      } else {
        regexText += '[^/]*';
      }
    } else if (ch === '?') {
      regexText += '[^/]';
    } else if (ch && /[.+^${}()|[\]\\]/.test(ch)) {
      regexText += `\\${ch}`;
    } else if (ch) {
      regexText += ch;
    }
  }
  regexText += '$';

  return new RegExp(regexText).test(normalized);
}

/**
 * 判断文件相对路径是否命中配置中的 ignorePaths。
 */
export function isPathIgnoredByConfig(filePath: string, config: DiffSonarConfig): boolean {
  const ignoreList = config.ignorePaths;
  if (!ignoreList || ignoreList.length === 0) {
    return false;
  }

  for (const pattern of ignoreList) {
    if (matchesGlobPattern(filePath, pattern)) {
      return true;
    }
  }
  return false;
}

/**
 * 计算某文件上指定规则的最终生效配置（全局 rules 与匹配的 overrides 依次叠加）。
 */
export function resolveEffectiveRuleSetting(
  filePath: string,
  ruleId: string,
  config: DiffSonarConfig,
): 'off' | RiskSeverity | undefined {
  let effective = config.rules?.[ruleId];

  if (config.overrides && config.overrides.length > 0) {
    for (const entry of config.overrides) {
      if (!entry || !Array.isArray(entry.files) || !entry.rules) {
        continue;
      }
      const matched = entry.files.some((pattern) => matchesGlobPattern(filePath, pattern));
      if (matched && entry.rules[ruleId] !== undefined) {
        effective = entry.rules[ruleId];
      }
    }
  }

  return effective;
}
