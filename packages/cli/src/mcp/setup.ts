import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertInsideRepo } from '@diffsonar/core';

export type McpInstallTarget = 'project-mcp' | 'cursor-project' | 'vscode-project';

export interface McpSetupInfo {
  binPath: string;
  repoRoot: string;
  /** Cursor / Antigravity / Windsurf / Claude Desktop 通用 mcpServers JSON */
  genericJson: string;
  /** Claude Code CLI 一键注册命令 */
  claudeCodeCmd: string;
  /** VS Code .vscode/mcp.json 格式（servers 字段） */
  vscodeJson: string;
  /** 当前仓库内各项目级 MCP 配置文件是否已包含 diffsonar */
  installedTargets: Record<McpInstallTarget, boolean>;
}

const TARGET_FILE_MAP: Record<
  McpInstallTarget,
  { relPath: string; rootKey: 'mcpServers' | 'servers' }
> = {
  'project-mcp': { relPath: '.mcp.json', rootKey: 'mcpServers' },
  'cursor-project': { relPath: '.cursor/mcp.json', rootKey: 'mcpServers' },
  'vscode-project': { relPath: '.vscode/mcp.json', rootKey: 'servers' },
};

/**
 * 解析当前运行的 diffsonar CLI 入口脚本绝对路径（统一正斜杠，兼容 Windows/macOS/Linux）。
 */
export function resolveDiffSonarBinPath(): string {
  const currentDir = dirname(fileURLToPath(import.meta.url));
  // 源码（src/mcp）与构建产物（dist/mcp）向上一级再指向 dist/bin.js
  const pkgRoot = resolve(currentDir, '..', '..');
  return resolve(pkgRoot, 'dist', 'bin.js').replace(/\\/g, '/');
}

async function readJsonObjectOrEmpty(filePath: string): Promise<Record<string, unknown>> {
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {};
    }
    throw error;
  }

  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    throw new Error(`现有配置文件 ${filePath} 不是合法 JSON，为防止损坏已取消写入。`);
  }
}

async function checkTargetInstalled(repoRoot: string, target: McpInstallTarget): Promise<boolean> {
  const meta = TARGET_FILE_MAP[target];
  const fullPath = assertInsideRepo(repoRoot, meta.relPath);
  try {
    const raw = await readFile(fullPath, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const section = parsed[meta.rootKey];
    return Boolean(section && typeof section === 'object' && 'diffsonar' in section);
  } catch {
    // diffsonar-ignore: 探测配置文件是否存在，不存在时直接视为未安装
    return false;
  }
}

/**
 * 生成针对当前机器真实路径与当前仓库的开箱即用 MCP 接入配置与命令。
 */
export async function buildMcpSetupInfo(repoRoot: string): Promise<McpSetupInfo> {
  const binPath = resolveDiffSonarBinPath();
  const normalizedRoot = repoRoot.replace(/\\/g, '/');

  const serverEntry = {
    command: 'node',
    args: [binPath, 'mcp', '--cwd', normalizedRoot],
  };

  const genericJson = JSON.stringify(
    {
      mcpServers: {
        diffsonar: serverEntry,
      },
    },
    null,
    2,
  );

  const vscodeJson = JSON.stringify(
    {
      servers: {
        diffsonar: {
          type: 'stdio',
          ...serverEntry,
        },
      },
    },
    null,
    2,
  );

  const claudeCodeCmd = `claude mcp add diffsonar -- node "${binPath}" mcp --cwd "${normalizedRoot}"`;

  const [projectMcp, cursorProject, vscodeProject] = await Promise.all([
    checkTargetInstalled(repoRoot, 'project-mcp'),
    checkTargetInstalled(repoRoot, 'cursor-project'),
    checkTargetInstalled(repoRoot, 'vscode-project'),
  ]);

  return {
    binPath,
    repoRoot: normalizedRoot,
    genericJson,
    claudeCodeCmd,
    vscodeJson,
    installedTargets: {
      'project-mcp': projectMcp,
      'cursor-project': cursorProject,
      'vscode-project': vscodeProject,
    },
  };
}

/**
 * 以“无损合并”方式将 diffsonar MCP 配置写入当前仓库的项目级配置文件中，
 * 保留用户已有的其他 MCP Server，且严格校验目标路径不越界出仓库根目录。
 */
export async function installProjectMcpConfig(
  repoRoot: string,
  target: McpInstallTarget,
): Promise<{ writtenPath: string; setup: McpSetupInfo }> {
  const meta = TARGET_FILE_MAP[target];
  if (!meta) {
    throw new Error(`不支持的 MCP 写入目标: ${String(target)}`);
  }

  const fullPath = assertInsideRepo(repoRoot, meta.relPath);
  const existing = await readJsonObjectOrEmpty(fullPath);

  const currentSection = existing[meta.rootKey];
  const mergedSection: Record<string, unknown> =
    currentSection && typeof currentSection === 'object' && !Array.isArray(currentSection)
      ? { ...(currentSection as Record<string, unknown>) }
      : {};

  const binPath = resolveDiffSonarBinPath();
  const normalizedRoot = repoRoot.replace(/\\/g, '/');

  if (target === 'vscode-project') {
    mergedSection.diffsonar = {
      type: 'stdio',
      command: 'node',
      args: [binPath, 'mcp', '--cwd', normalizedRoot],
    };
  } else {
    mergedSection.diffsonar = {
      command: 'node',
      args: [binPath, 'mcp', '--cwd', normalizedRoot],
    };
  }

  existing[meta.rootKey] = mergedSection;

  await mkdir(dirname(fullPath), { recursive: true });
  await writeFile(fullPath, `${JSON.stringify(existing, null, 2)}\n`, 'utf8');

  const setup = await buildMcpSetupInfo(repoRoot);
  return { writtenPath: meta.relPath, setup };
}
