import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertInsideRepo } from '@diffsonar/core';

export interface McpHandshakeProbeResult {
  ok: boolean;
  toolCount: number;
  durationMs: number;
  error?: string;
}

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
  /** 自动探测推荐的 IDE 标签页 */
  recommendedTab: 'vscode' | 'cursor' | 'claude';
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
  // 单包 bundle 模式：import.meta.url 直接位于 dist/bin.js 或 dist/index.js
  const siblingBin = resolve(currentDir, 'bin.js');
  if (existsSync(siblingBin)) {
    return siblingBin.replace(/\\/g, '/');
  }
  // 源码（src/mcp）或散装构建产物（dist/mcp）向上两级再指向 dist/bin.js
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

  let recommendedTab: 'vscode' | 'cursor' | 'claude' = 'vscode';
  if (cursorProject && !vscodeProject) {
    recommendedTab = 'cursor';
  } else if (projectMcp && !vscodeProject && !cursorProject) {
    recommendedTab = 'claude';
  }

  return {
    binPath,
    repoRoot: normalizedRoot,
    genericJson,
    claudeCodeCmd,
    vscodeJson,
    recommendedTab,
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

/**
 * 真实拉起一次 diffsonar mcp 子进程并发送 initialize + tools/list 握手自检，
 * 向用户证明当前本机配置命令可被任意 IDE 正常启动并返回全部工具。
 */
export async function probeMcpServerHandshake(repoRoot: string): Promise<McpHandshakeProbeResult> {
  const startedAt = performance.now();
  const binPath = resolveDiffSonarBinPath();

  return new Promise<McpHandshakeProbeResult>((resolveProbe) => {
    const child = spawn(process.execPath, [binPath, 'mcp', '--cwd', repoRoot], {
      cwd: repoRoot,
      windowsHide: true,
    });

    let stdoutBuf = '';
    let stderrBuf = '';
    let settled = false;

    const finish = (result: McpHandshakeProbeResult) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      child.kill();
      resolveProbe(result);
    };

    const timer = setTimeout(() => {
      finish({
        ok: false,
        toolCount: 0,
        durationMs: Math.round(performance.now() - startedAt),
        error: `MCP 握手超时（5s）：${stderrBuf.trim() || '无 stderr 输出'}`,
      });
    }, 5000);

    child.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) {
          continue;
        }
        try {
          const msg = JSON.parse(trimmed) as {
            id?: number;
            result?: { tools?: unknown[] };
          };
          if (msg.id === 2 && Array.isArray(msg.result?.tools)) {
            finish({
              ok: true,
              toolCount: msg.result.tools.length,
              durationMs: Math.round(performance.now() - startedAt),
            });
            return;
          }
        } catch {
          // diffsonar-ignore: 忽略非 JSON 片段继续等待下一行
        }
      }
    });

    child.on('error', (err) => {
      finish({
        ok: false,
        toolCount: 0,
        durationMs: Math.round(performance.now() - startedAt),
        error: err.message,
      });
    });

    const initMsg = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { clientInfo: { name: 'diffsonar-self-probe', version: '0.4.0' } },
    });
    const listMsg = JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
    });

    child.stdin.write(`${initMsg}\n${listMsg}\n`);
    child.stdin.end();
  });
}
