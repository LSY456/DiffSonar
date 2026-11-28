import { randomBytes } from 'node:crypto';
import { type FSWatcher, watch } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  analyzeRepository,
  type DiffTarget,
  type LanguageRegistry,
  RevertUndoStack,
  type ReviewReport,
  resolveRepoRoot,
  revertHunks,
  TreeSitterRuntime,
} from '@diffsonar/core';
import { renderReviewAppHtml } from '@diffsonar/web';
import {
  buildMcpSetupInfo,
  installProjectMcpConfig,
  type McpInstallTarget,
  probeMcpServerHandshake,
} from '../mcp/setup.js';
import {
  type AgentSyncStatus,
  addReviewComment,
  loadReviewComments,
  loadReviewSession,
  type ReviewComment,
  removeReviewComment,
  updateAgentSyncStatus,
  writeAgentPromptFile,
} from '../session/store.js';

export type { AgentSyncStatus, ReviewComment } from '../session/store.js';

export interface UiServerOptions {
  cwd: string;
  target: DiffTarget;
  registry: LanguageRegistry;
  port?: number;
  watchFiles?: boolean;
}

export interface RunningUiServer {
  readonly port: number;
  readonly token: string;
  readonly url: string;
  readonly baseUrl: string;
  close(): Promise<void>;
}

// 忽略 .git/构建产物，但允许监听 .diffsonar/review-session.json 以便 MCP 回标后实时刷新页面
const IGNORED_WATCH_SEGMENTS = /(^|[\\/])(\.git|node_modules|dist|coverage)([\\/]|$)/;

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return {};
  }
  return JSON.parse(raw) as Record<string, unknown>;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export function formatAgentPrompt(
  report: ReviewReport,
  comments: readonly ReviewComment[],
): string {
  const lines: string[] = [
    '<code-review-comments tool="diffsonar">',
    `Repository: ${report.repoRoot}`,
    `Mode: ${report.target.mode}`,
    '',
  ];

  if (comments.length === 0 && report.risks.length > 0) {
    lines.push('No manual comments queued. High-priority DiffSonar risks to address:');
    for (const risk of report.risks.slice(0, 10)) {
      lines.push(
        `- [${risk.severity.toUpperCase()} ${risk.ruleId}] ${risk.filePath}:${risk.lineRange[0]} — ${risk.suggestedFixPrompt}`,
      );
    }
  } else {
    for (const comment of comments) {
      const ruleTag = comment.ruleId ? ` rule="${comment.ruleId}"` : '';
      const symTag = comment.symbolName ? ` symbol="${comment.symbolName}"` : '';
      lines.push(
        `  <comment file="${comment.filePath}" line="${comment.line}"${symTag}${ruleTag}>`,
      );
      lines.push(`    ${comment.body}`);
      lines.push('  </comment>');
    }
  }

  lines.push('</code-review-comments>');
  return lines.join('\n');
}

/**
 * Starts the hardened localhost-only DiffSonar review UI server (RFC-001 Section 5.1):
 * - Strictly binds 127.0.0.1
 * - Enforces 32-byte random Bearer Token
 * - Enforces strict Origin validation against CSRF / DNS rebinding
 */
export async function startUiServer(options: UiServerOptions): Promise<RunningUiServer> {
  const repoRoot = await resolveRepoRoot(options.cwd);
  const token = randomBytes(32).toString('hex');
  const runtime = new TreeSitterRuntime();
  const undoStack = new RevertUndoStack();
  const initialSession = await loadReviewSession(repoRoot);
  let comments: ReviewComment[] = initialSession.comments;
  let agentSync: AgentSyncStatus = initialSession.agentSync;
  const sseClients = new Set<ServerResponse>();

  let currentReport = await analyzeRepository({
    cwd: repoRoot,
    target: options.target,
    registry: options.registry,
    runtime,
  });

  const refreshReport = async (): Promise<ReviewReport> => {
    const latestSession = await loadReviewSession(repoRoot);
    comments = latestSession.comments;
    agentSync = latestSession.agentSync;
    currentReport = await analyzeRepository({
      cwd: repoRoot,
      target: options.target,
      registry: options.registry,
      runtime,
    });
    const eventData = `event: report\ndata: ${JSON.stringify({
      report: currentReport,
      undoCount: undoStack.size(),
      comments,
      agentSync,
    })}\n\n`;
    for (const client of sseClients) {
      client.write(eventData);
    }
    return currentReport;
  };

  let boundPort = options.port ?? 0;

  const isAuthorized = (req: IncomingMessage, reqUrl: URL): boolean => {
    const authHeader = req.headers.authorization;
    if (authHeader === `Bearer ${token}`) {
      return true;
    }
    return reqUrl.searchParams.get('token') === token;
  };

  const isAllowedOrigin = (req: IncomingMessage): boolean => {
    const origin = req.headers.origin;
    if (!origin) {
      return true;
    }
    return origin === `http://127.0.0.1:${boundPort}`;
  };

  const server: Server = createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url ?? '/', `http://127.0.0.1:${boundPort}`);
      const method = req.method ?? 'GET';

      if (method === 'GET' && reqUrl.pathname === '/') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(renderReviewAppHtml());
        return;
      }

      if (!isAllowedOrigin(req)) {
        sendJson(res, 403, { error: 'Forbidden origin' });
        return;
      }

      if (!isAuthorized(req, reqUrl)) {
        sendJson(res, 401, { error: 'Unauthorized: missing or invalid DiffSonar token' });
        return;
      }

      if (method === 'GET' && reqUrl.pathname === '/api/report') {
        const latestSession = await loadReviewSession(repoRoot);
        comments = latestSession.comments;
        agentSync = latestSession.agentSync;
        sendJson(res, 200, {
          report: currentReport,
          undoCount: undoStack.size(),
          comments,
          agentSync,
        });
        return;
      }

      if (method === 'POST' && reqUrl.pathname === '/api/refresh') {
        const report = await refreshReport();
        sendJson(res, 200, { report, undoCount: undoStack.size(), comments, agentSync });
        return;
      }

      if (method === 'POST' && reqUrl.pathname === '/api/revert') {
        if (options.target.mode !== 'working') {
          sendJson(res, 400, { error: 'Revert is only supported in working-tree mode.' });
          return;
        }
        const body = await readJsonBody(req);
        const filePath = typeof body.filePath === 'string' ? body.filePath : '';
        const hunkIds = Array.isArray(body.hunkIds)
          ? body.hunkIds.filter((id): id is string => typeof id === 'string')
          : [];
        const fileDiff = currentReport.files.find((f) => f.filePath === filePath);
        if (!fileDiff) {
          sendJson(res, 404, { error: `File "${filePath}" not found in current diff.` });
          return;
        }
        const reverted = await revertHunks({
          repoRoot,
          fileDiff,
          hunkIds,
          undoStack,
        });
        const report = await refreshReport();
        sendJson(res, 200, { report, undoCount: undoStack.size(), reverted });
        return;
      }

      if (method === 'POST' && reqUrl.pathname === '/api/undo') {
        const undone = await undoStack.undoLast(repoRoot);
        const report = await refreshReport();
        sendJson(res, 200, { report, undoCount: undoStack.size(), undone: undone ?? null });
        return;
      }

      if (method === 'GET' && reqUrl.pathname === '/api/comments') {
        comments = await loadReviewComments(repoRoot);
        sendJson(res, 200, { comments });
        return;
      }

      if (method === 'POST' && reqUrl.pathname === '/api/comments') {
        const body = await readJsonBody(req);
        const filePath = typeof body.filePath === 'string' ? body.filePath : '';
        const line = typeof body.line === 'number' ? body.line : 1;
        const text = typeof body.body === 'string' ? body.body.trim() : '';
        if (!filePath || !text) {
          sendJson(res, 400, { error: 'filePath and body are required.' });
          return;
        }
        const added = await addReviewComment(repoRoot, {
          filePath,
          line,
          symbolName: typeof body.symbolName === 'string' ? body.symbolName : undefined,
          ruleId: typeof body.ruleId === 'string' ? body.ruleId : undefined,
          body: text,
        });
        comments = added.comments;
        sendJson(res, 201, { comment: added.comment, comments });
        return;
      }

      if (method === 'DELETE' && reqUrl.pathname.startsWith('/api/comments/')) {
        const id = decodeURIComponent(reqUrl.pathname.slice('/api/comments/'.length));
        comments = await removeReviewComment(repoRoot, id);
        sendJson(res, 200, { comments });
        return;
      }

      if (method === 'POST' && reqUrl.pathname === '/api/export-prompt') {
        comments = await loadReviewComments(repoRoot);
        const pendingComments = comments.filter((c) => c.status === 'pending');
        sendJson(res, 200, { prompt: formatAgentPrompt(currentReport, pendingComments) });
        return;
      }

      if (method === 'GET' && reqUrl.pathname === '/api/mcp-config') {
        const setup = await buildMcpSetupInfo(repoRoot);
        sendJson(res, 200, { setup });
        return;
      }

      if (method === 'POST' && reqUrl.pathname === '/api/mcp-install') {
        const body = await readJsonBody(req);
        const target = body.target;
        if (
          target !== 'project-mcp' &&
          target !== 'cursor-project' &&
          target !== 'vscode-project'
        ) {
          sendJson(res, 400, {
            error: 'Invalid target (expected: project-mcp | cursor-project | vscode-project).',
          });
          return;
        }
        const installed = await installProjectMcpConfig(repoRoot, target as McpInstallTarget);
        sendJson(res, 200, installed);
        return;
      }

      if (method === 'POST' && reqUrl.pathname === '/api/write-to-agent') {
        const body = await readJsonBody(req);
        const target = body.target;
        if (
          target !== 'project-mcp' &&
          target !== 'cursor-project' &&
          target !== 'vscode-project'
        ) {
          sendJson(res, 400, {
            error: 'Invalid target (expected: project-mcp | cursor-project | vscode-project).',
          });
          return;
        }

        // 1. 无损写入所选 IDE 的项目级 MCP 配置文件
        const installed = await installProjectMcpConfig(repoRoot, target as McpInstallTarget);
        // 2. 将当前最新的待修复提示词同步落盘到 .diffsonar/agent-prompt.md
        const latestSession = await loadReviewSession(repoRoot);
        comments = latestSession.comments;
        const pendingComments = comments.filter((c) => c.status === 'pending');
        const prompt = formatAgentPrompt(currentReport, pendingComments);
        const promptFilePath = await writeAgentPromptFile(repoRoot, prompt);
        // 3. 真实拉起一次 diffsonar mcp 握手自检，确保 IDE 可正常连接
        const probe = await probeMcpServerHandshake(repoRoot);
        // 4. 更新共享回执状态并推送
        agentSync = await updateAgentSyncStatus(repoRoot, {
          lastWrittenAt: new Date().toISOString(),
          promptFilePath,
          mcpConfigPath: installed.writtenPath,
        });

        sendJson(res, 200, {
          writtenConfigPath: installed.writtenPath,
          promptFilePath,
          probe,
          setup: installed.setup,
          agentSync,
          prompt,
        });
        return;
      }

      if (method === 'GET' && reqUrl.pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        res.write(': connected\n\n');
        sseClients.add(res);
        req.on('close', () => {
          sseClients.delete(res);
        });
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendJson(res, 500, { error: message });
    }
  });

  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(boundPort, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo | null;
      if (addr) {
        boundPort = addr.port;
      }
      resolvePromise();
    });
  });

  let watcher: FSWatcher | undefined;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  if (options.watchFiles !== false && options.target.mode === 'working') {
    try {
      watcher = watch(repoRoot, { recursive: true }, (_eventType, filename) => {
        if (filename && IGNORED_WATCH_SEGMENTS.test(filename)) {
          return;
        }
        if (debounceTimer) {
          clearTimeout(debounceTimer);
        }
        debounceTimer = setTimeout(() => {
          void refreshReport();
        }, 250);
      });
    } catch {
      // diffsonar-ignore: 部分 Linux 内核不支持递归 fs.watch，用户仍可通过刷新按钮更新
    }
  }

  const baseUrl = `http://127.0.0.1:${boundPort}`;
  return {
    port: boundPort,
    token,
    baseUrl,
    url: `${baseUrl}/?token=${token}`,
    async close(): Promise<void> {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      watcher?.close();
      for (const client of sseClients) {
        client.end();
      }
      sseClients.clear();
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      });
      runtime.dispose();
    },
  };
}
