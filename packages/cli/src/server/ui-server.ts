import { randomBytes } from 'node:crypto';
import { type FSWatcher, watch } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import {
  analyzeRepository,
  assertInsideRepo,
  type BlastRadiusNode,
  type DiffTarget,
  type LanguageRegistry,
  RevertUndoStack,
  type ReviewReport,
  type RiskFinding,
  resolveRepoRoot,
  revertHunks,
  runGit,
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
  addDismissedRiskKey,
  addReviewComment,
  getSessionFilePath,
  loadReviewComments,
  loadReviewSession,
  type ReviewComment,
  removeReviewComment,
  saveReviewedUnitIds,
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
  /** 兜底轮询间隔（毫秒），默认 1200ms，仅在存在 SSE 连接时生效 */
  pollIntervalMs?: number;
}

export interface RunningUiServer {
  readonly port: number;
  readonly token: string;
  readonly url: string;
  readonly baseUrl: string;
  close(): Promise<void>;
}

// 忽略构建产物与 .git 内部日志对象，保留 .git/index 与 .diffsonar/review-session.json 监听以保证实时刷新
const IGNORED_WATCH_SEGMENTS =
  /(^|[\\/])(node_modules|dist|coverage|\.git[\\/](objects|logs|refs|hooks))([\\/]|$)/;

type RefreshReason = 'watch' | 'poll' | 'manual' | 'action';

async function getFileStatStamp(filePath: string): Promise<string> {
  try {
    const info = await stat(filePath);
    return `${Math.trunc(info.mtimeMs)}:${info.size}`;
  } catch {
    return 'missing';
  }
}

/**
 * 计算工作区与审查会话的轻量指纹，用于 fs.watch 漏事件时的兜底实时检测（典型耗时 <25ms）。
 */
async function computeWorkspaceFingerprint(
  repoRoot: string,
  mode: DiffTarget['mode'],
): Promise<string> {
  const sessionStamp = await getFileStatStamp(getSessionFilePath(repoRoot));
  if (mode === 'range') {
    return `session=${sessionStamp}`;
  }

  const indexStamp = await getFileStatStamp(join(repoRoot, '.git', 'index'));
  let statusLines: string[] = [];
  try {
    const statusResult = await runGit(repoRoot, ['status', '--porcelain=v1', '-uall']);
    statusLines = statusResult.stdout
      .split(/\r?\n/)
      .filter((line) => line.length >= 4 && !line.slice(3).startsWith('.diffsonar/'));
  } catch {
    return `session=${sessionStamp}|index=${indexStamp}`;
  }

  // 对变更文件并行读取 mtime+size，确保同一文件被 Agent 连续修改也能被立刻感知
  const fileStamps = await Promise.all(
    statusLines.slice(0, 80).map(async (line) => {
      const rawPath = line.slice(3).trim();
      const targetPath = rawPath.includes(' -> ')
        ? (rawPath.split(' -> ').pop() ?? rawPath)
        : rawPath;
      const stamp = await getFileStatStamp(join(repoRoot, targetPath));
      return `${line.slice(0, 2)}:${targetPath}:${stamp}`;
    }),
  );

  return `session=${sessionStamp}|index=${indexStamp}|${fileStamps.join('|')}`;
}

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

interface NumberedSourceSnippet {
  startLine: number;
  endLine: number;
  text: string;
}

interface ImpactedCallerContext {
  filePath: string;
  line: number;
  edgeType?: string;
  fallbackSnippet?: string;
}

const MAX_RISK_CONTEXT_CALLERS = 5;

/**
 * 安全读取仓库内指定文件在目标行附近的带行号源码片段，越界或读取失败时返回 null。
 */
async function readNumberedSourceSnippet(
  repoRoot: string,
  relPath: string,
  centerLine: number,
  radius: number,
): Promise<NumberedSourceSnippet | null> {
  if (!relPath.trim()) {
    return null;
  }

  let rawContent: string;
  try {
    const fullPath = assertInsideRepo(repoRoot, relPath);
    rawContent = await readFile(fullPath, 'utf8');
  } catch {
    return null;
  }

  const allLines = rawContent.split(/\r?\n/);
  const totalLines = allLines.length;
  if (totalLines === 0) {
    return null;
  }

  const normalizedCenter = Number.isFinite(centerLine) ? Math.trunc(centerLine) : 1;
  const safeCenter = Math.max(1, Math.min(totalLines, normalizedCenter));
  const startLine = Math.max(1, safeCenter - radius);
  const endLine = Math.min(totalLines, safeCenter + radius);
  const lineNumWidth = String(endLine).length;

  const formattedLines: string[] = [];
  for (let ln = startLine; ln <= endLine; ln += 1) {
    const prefix = String(ln).padStart(lineNumWidth, ' ');
    formattedLines.push(`${prefix} | ${allLines[ln - 1] ?? ''}`);
  }

  return {
    startLine,
    endLine,
    text: formattedLines.join('\n'),
  };
}

/**
 * 收集与指定风险关联的未更新调用方（优先使用风险证据，再用 Blast Radius 图补齐，去重后最多 5 个）。
 */
function collectUnupdatedRiskCallers(
  report: ReviewReport,
  risk: RiskFinding,
): ImpactedCallerContext[] {
  const callers: ImpactedCallerContext[] = [];
  const seenKeys = new Set<string>();

  const addCaller = (item: ImpactedCallerContext): void => {
    if (callers.length >= MAX_RISK_CONTEXT_CALLERS) {
      return;
    }
    const normalizedPath = item.filePath.replace(/\\/g, '/');
    const key = `${normalizedPath}:${item.line}`;
    if (seenKeys.has(key)) {
      return;
    }
    seenKeys.add(key);
    callers.push({
      filePath: normalizedPath,
      line: item.line,
      edgeType: item.edgeType,
      fallbackSnippet: item.fallbackSnippet,
    });
  };

  // 1. 优先提取风险自带的受影响调用方证据（仅保留未在本次 Diff 同步更新的调用方）
  const evidenceCallers = risk.evidence.affectedCallers ?? [];
  for (const caller of evidenceCallers) {
    if (caller.updatedInDiff) {
      continue;
    }
    addCaller({
      filePath: caller.filePath,
      line: caller.line,
      edgeType: caller.edgeType,
      fallbackSnippet: caller.snippet,
    });
    if (callers.length >= MAX_RISK_CONTEXT_CALLERS) {
      return callers;
    }
  }

  // 2. 从 Blast Radius 图中匹配与风险文件/符号关联的未更新调用方或测试调用方节点
  const nodeById = new Map<string, BlastRadiusNode>();
  const matchedSymbolNodeIds = new Set<string>();
  const fileSymbolNodeIds = new Set<string>();

  for (const node of report.blastRadius.nodes) {
    nodeById.set(node.id, node);
    if (node.nodeType !== 'changed_symbol' || node.filePath !== risk.filePath) {
      continue;
    }
    fileSymbolNodeIds.add(node.id);
    if (risk.symbolName && node.label === risk.symbolName) {
      matchedSymbolNodeIds.add(node.id);
    }
  }

  const targetSymbolIds = matchedSymbolNodeIds.size > 0 ? matchedSymbolNodeIds : fileSymbolNodeIds;
  if (targetSymbolIds.size === 0) {
    return callers;
  }

  for (const edge of report.blastRadius.edges) {
    if (!targetSymbolIds.has(edge.to)) {
      continue;
    }
    const callerNode = nodeById.get(edge.from);
    if (!callerNode || callerNode.updatedInDiff) {
      continue;
    }
    if (callerNode.nodeType !== 'impacted_caller' && callerNode.nodeType !== 'test_caller') {
      continue;
    }
    addCaller({
      filePath: callerNode.filePath,
      line: callerNode.line,
      edgeType: edge.edgeType,
    });
    if (callers.length >= MAX_RISK_CONTEXT_CALLERS) {
      break;
    }
  }

  return callers;
}

/**
 * 为单条风险拼装包含目标源码与受影响调用方片段的一键精准修复上下文。
 */
export async function buildRiskFixContextPrompt(
  repoRoot: string,
  report: ReviewReport,
  risk: RiskFinding,
): Promise<{ prompt: string; callerCount: number }> {
  const targetStart = risk.lineRange[0];
  const targetEnd = risk.lineRange[1];
  const targetSnippet = await readNumberedSourceSnippet(repoRoot, risk.filePath, targetStart, 6);
  const callers = collectUnupdatedRiskCallers(report, risk);

  const lines: string[] = [
    '<fix-context tool="diffsonar">',
    `Repository: ${report.repoRoot}`,
    `Rule: ${risk.ruleId}`,
    `Severity: ${risk.severity.toUpperCase()}`,
    `Location: ${risk.filePath}:${targetStart}-${targetEnd}`,
  ];

  if (risk.symbolName) {
    lines.push(`Symbol: ${risk.symbolName}`);
  }
  lines.push(`Title: ${risk.title}`);
  lines.push(`Summary: ${risk.summary}`);
  lines.push(`Suggested Fix: ${risk.suggestedFixPrompt}`);
  lines.push('');

  if (targetSnippet) {
    lines.push(
      `<target-source file="${risk.filePath}" lines="${targetSnippet.startLine}-${targetSnippet.endLine}">`,
    );
    lines.push(targetSnippet.text);
    lines.push('</target-source>');
  } else if (risk.evidence.afterSnippet) {
    lines.push(`<target-source file="${risk.filePath}" lines="${targetStart}-${targetEnd}">`);
    lines.push(risk.evidence.afterSnippet);
    lines.push('</target-source>');
  }

  if (callers.length > 0) {
    lines.push('');
    lines.push(`<impacted-callers count="${callers.length}">`);
    for (const caller of callers) {
      const callerSnippet = await readNumberedSourceSnippet(
        repoRoot,
        caller.filePath,
        caller.line,
        3,
      );
      const edgeAttr = caller.edgeType ? ` edge="${caller.edgeType}"` : '';
      lines.push(`  <caller file="${caller.filePath}" line="${caller.line}"${edgeAttr}>`);
      if (callerSnippet) {
        lines.push(callerSnippet.text);
      } else if (caller.fallbackSnippet) {
        lines.push(`${caller.line} | ${caller.fallbackSnippet}`);
      } else {
        lines.push('(source unavailable)');
      }
      lines.push('  </caller>');
    }
    lines.push('</impacted-callers>');
  }

  lines.push('</fix-context>');
  return {
    prompt: lines.join('\n'),
    callerCount: callers.length,
  };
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
      if (comment.ruleId) {
        const matchedRisk = report.risks.find(
          (risk) =>
            risk.filePath === comment.filePath &&
            risk.ruleId === comment.ruleId &&
            (risk.evidence.affectedCallers?.length ?? 0) > 0,
        );
        if (matchedRisk?.evidence.affectedCallers) {
          const callerLabels: string[] = [];
          const seenCallers = new Set<string>();
          for (const caller of matchedRisk.evidence.affectedCallers) {
            const label = `${caller.filePath}:${caller.line}`;
            if (seenCallers.has(label)) {
              continue;
            }
            seenCallers.add(label);
            callerLabels.push(label);
            if (callerLabels.length >= MAX_RISK_CONTEXT_CALLERS) {
              break;
            }
          }
          if (callerLabels.length > 0) {
            lines.push(`    Impacted callers: ${callerLabels.join(', ')}`);
          }
        }
      }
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
  let activeTarget: DiffTarget = { ...options.target };
  let comments: ReviewComment[] = initialSession.comments;
  let agentSync: AgentSyncStatus = initialSession.agentSync;
  let reviewedUnitIds: string[] = initialSession.reviewedUnitIds;
  let dismissedRiskKeys: string[] = initialSession.dismissedRiskKeys;
  const sseClients = new Set<ServerResponse>();

  let currentReport = await analyzeRepository({
    cwd: repoRoot,
    target: activeTarget,
    registry: options.registry,
    runtime,
  });

  let closed = false;
  let lastFingerprint = await computeWorkspaceFingerprint(repoRoot, activeTarget.mode);
  let refreshInFlight: Promise<ReviewReport> | null = null;
  let queuedRefreshReason: RefreshReason | null = null;

  const buildReportPayload = (reason: RefreshReason) => {
    const pendingComments = comments.filter((c) => c.status === 'pending');
    return {
      report: currentReport,
      undoCount: undoStack.size(),
      comments,
      agentSync,
      reviewedUnitIds,
      dismissedRiskKeys,
      prompt: formatAgentPrompt(currentReport, pendingComments),
      reason,
      updatedAt: new Date().toISOString(),
    };
  };

  const broadcastReport = (reason: RefreshReason): void => {
    if (sseClients.size === 0) {
      return;
    }
    const eventData = `event: report\ndata: ${JSON.stringify(buildReportPayload(reason))}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(eventData);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  /**
   * 串行合并执行分析与 SSE 推送：避免 Agent 连续改多个文件时并发分析导致旧结果覆盖新结果。
   */
  const refreshReport = async (reason: RefreshReason = 'manual'): Promise<ReviewReport> => {
    if (closed) {
      return currentReport;
    }
    if (refreshInFlight) {
      queuedRefreshReason = reason;
      return refreshInFlight;
    }

    const run = async (): Promise<ReviewReport> => {
      const latestSession = await loadReviewSession(repoRoot);
      if (closed) {
        return currentReport;
      }
      comments = latestSession.comments;
      agentSync = latestSession.agentSync;
      reviewedUnitIds = latestSession.reviewedUnitIds;
      dismissedRiskKeys = latestSession.dismissedRiskKeys;
      currentReport = await analyzeRepository({
        cwd: repoRoot,
        target: activeTarget,
        registry: options.registry,
        runtime,
      });
      if (closed) {
        return currentReport;
      }
      lastFingerprint = await computeWorkspaceFingerprint(repoRoot, activeTarget.mode);
      broadcastReport(reason);
      return currentReport;
    };

    refreshInFlight = run();
    try {
      return await refreshInFlight;
    } finally {
      refreshInFlight = null;
      if (!closed && queuedRefreshReason) {
        const nextReason = queuedRefreshReason;
        queuedRefreshReason = null;
        void refreshReport(nextReason).catch(() => {
          // diffsonar-ignore: 后台重试刷新失败（如瞬时 git 锁）时不中断服务
        });
      }
    }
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
        reviewedUnitIds = latestSession.reviewedUnitIds;
        dismissedRiskKeys = latestSession.dismissedRiskKeys;
        sendJson(res, 200, buildReportPayload('manual'));
        return;
      }

      if (method === 'POST' && reqUrl.pathname === '/api/refresh') {
        await refreshReport('manual');
        sendJson(res, 200, buildReportPayload('manual'));
        return;
      }

      // 在线切换对比模式或提交区间（无需重启 CLI）
      if (method === 'POST' && reqUrl.pathname === '/api/target') {
        const body = await readJsonBody(req);
        const mode = body.mode;
        if (mode !== 'working' && mode !== 'staged' && mode !== 'range') {
          sendJson(res, 400, { error: 'Invalid mode (expected: working | staged | range).' });
          return;
        }
        const nextTarget: DiffTarget = {
          mode,
          baseRef:
            typeof body.baseRef === 'string' && body.baseRef.trim()
              ? body.baseRef.trim()
              : undefined,
          headRef:
            typeof body.headRef === 'string' && body.headRef.trim()
              ? body.headRef.trim()
              : undefined,
        };
        activeTarget = nextTarget;
        await refreshReport('action');
        sendJson(res, 200, buildReportPayload('action'));
        return;
      }

      // 只读拉取仓库内任意文件指定行范围源码（支撑 Hunk 展开上下文 + Blast Radius 调用方预览）
      if (method === 'GET' && reqUrl.pathname === '/api/file-context') {
        const relPath = reqUrl.searchParams.get('path') ?? '';
        const rawStart = Number.parseInt(reqUrl.searchParams.get('start') ?? '1', 10);
        const rawEnd = Number.parseInt(reqUrl.searchParams.get('end') ?? '20', 10);
        if (!relPath.trim()) {
          sendJson(res, 400, { error: 'path query parameter is required.' });
          return;
        }
        const fullPath = assertInsideRepo(repoRoot, relPath);
        const content = await readFile(fullPath, 'utf8');
        const allLines = content.split(/\r?\n/);
        const totalLines = allLines.length;
        const startLine = Math.max(1, Math.min(totalLines, Number.isNaN(rawStart) ? 1 : rawStart));
        const endLine = Math.max(
          startLine,
          Math.min(totalLines, startLine + 149, Number.isNaN(rawEnd) ? startLine + 20 : rawEnd),
        );
        const lines: Array<{ line: number; text: string }> = [];
        for (let ln = startLine; ln <= endLine; ln += 1) {
          lines.push({ line: ln, text: allLines[ln - 1] ?? '' });
        }
        sendJson(res, 200, {
          filePath: relPath.replace(/\\/g, '/'),
          totalLines,
          startLine,
          endLine,
          lines,
        });
        return;
      }

      // 误报一键处置：支持本次会话消音（session）或安全写入行内 diffsonar-ignore-next-line 注释（inline）
      if (method === 'POST' && reqUrl.pathname === '/api/dismiss-risk') {
        const body = await readJsonBody(req);
        const mode = body.mode === 'inline' ? 'inline' : 'session';
        const riskKey = typeof body.riskKey === 'string' ? body.riskKey.trim() : '';

        if (mode === 'inline') {
          const filePath = typeof body.filePath === 'string' ? body.filePath.trim() : '';
          const line = typeof body.line === 'number' ? body.line : 1;
          const ruleId = typeof body.ruleId === 'string' ? body.ruleId.trim() : '';
          if (!filePath || !ruleId) {
            sendJson(res, 400, { error: 'filePath and ruleId are required for inline ignore.' });
            return;
          }
          const fullPath = assertInsideRepo(repoRoot, filePath);
          const rawContent = await readFile(fullPath, 'utf8');
          const eol = rawContent.includes('\r\n') ? '\r\n' : '\n';
          const lines = rawContent.split(/\r?\n/);
          const insertIdx = Math.max(0, Math.min(lines.length, line - 1));
          const targetLineText = lines[insertIdx] ?? '';
          const indentMatch = /^([ \t]*)/.exec(targetLineText);
          const indent = indentMatch?.[1] ?? '';
          const commentPrefix = filePath.endsWith('.py') ? '#' : '//';
          const ignoreLine = `${indent}${commentPrefix} diffsonar-ignore-next-line ${ruleId}`;
          lines.splice(insertIdx, 0, ignoreLine);
          await writeFile(fullPath, lines.join(eol), 'utf8');
          await refreshReport('action');
          sendJson(res, 200, buildReportPayload('action'));
          return;
        }

        if (!riskKey) {
          sendJson(res, 400, { error: 'riskKey is required.' });
          return;
        }
        dismissedRiskKeys = await addDismissedRiskKey(repoRoot, riskKey);
        broadcastReport('action');
        sendJson(res, 200, buildReportPayload('action'));
        return;
      }

      // 持久化已审阅单元列表
      if (method === 'POST' && reqUrl.pathname === '/api/reviewed') {
        const body = await readJsonBody(req);
        const ids = Array.isArray(body.reviewedUnitIds)
          ? body.reviewedUnitIds.filter((id): id is string => typeof id === 'string')
          : [];
        reviewedUnitIds = await saveReviewedUnitIds(repoRoot, ids);
        broadcastReport('action');
        sendJson(res, 200, { reviewedUnitIds });
        return;
      }

      if (method === 'POST' && reqUrl.pathname === '/api/revert') {
        if (activeTarget.mode !== 'working') {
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
        broadcastReport('action');
        sendJson(res, 201, { comment: added.comment, comments });
        return;
      }

      if (method === 'DELETE' && reqUrl.pathname.startsWith('/api/comments/')) {
        const id = decodeURIComponent(reqUrl.pathname.slice('/api/comments/'.length));
        comments = await removeReviewComment(repoRoot, id);
        broadcastReport('action');
        sendJson(res, 200, { comments });
        return;
      }

      // 为单条风险生成含源码上下文与受影响调用方的一键精准修复提示词
      if (method === 'POST' && reqUrl.pathname === '/api/risk-fix-context') {
        const body = await readJsonBody(req);
        const riskId = typeof body.riskId === 'string' ? body.riskId.trim() : '';
        if (!riskId) {
          sendJson(res, 400, { error: 'riskId is required.' });
          return;
        }
        const risk = currentReport.risks.find((item) => item.id === riskId);
        if (!risk) {
          sendJson(res, 404, { error: `Risk "${riskId}" not found in latest report.` });
          return;
        }
        const context = await buildRiskFixContextPrompt(repoRoot, currentReport, risk);
        sendJson(res, 200, {
          ok: true,
          riskId: risk.id,
          callerCount: context.callerCount,
          prompt: context.prompt,
        });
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
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let pollingBusy = false;

  const scheduleWatchRefresh = (): void => {
    if (closed) {
      return;
    }
    if (debounceTimer) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = setTimeout(() => {
      if (closed) {
        return;
      }
      void refreshReport('watch').catch(() => {
        // diffsonar-ignore: 文件变更瞬间可能遇到 git 锁或临时文件消失，等待下次轮询/事件重试
      });
    }, 150);
  };

  if (options.watchFiles !== false) {
    // 1. 主通道：原生 fs.watch 毫秒级推送（所有模式均监听，range 模式仅关注 .diffsonar 会话变更）
    try {
      watcher = watch(repoRoot, { recursive: true }, (_eventType, filename) => {
        if (filename) {
          const normalized = filename.replace(/\\/g, '/');
          if (IGNORED_WATCH_SEGMENTS.test(normalized)) {
            return;
          }
          if (normalized === '.diffsonar/agent-prompt.md') {
            return;
          }
          if (activeTarget.mode === 'range' && !normalized.startsWith('.diffsonar/')) {
            return;
          }
        }
        scheduleWatchRefresh();
      });
    } catch {
      // diffsonar-ignore: 部分环境不支持递归 fs.watch，由下方轻量指纹轮询兜底
    }

    // 2. 兜底通道：仅当存在浏览器 SSE 连接时按指纹轮询，防止 Windows/原子写入漏事件
    const pollMs = Math.max(150, options.pollIntervalMs ?? 1200);
    pollTimer = setInterval(() => {
      if (closed || sseClients.size === 0 || pollingBusy || refreshInFlight) {
        return;
      }
      pollingBusy = true;
      void computeWorkspaceFingerprint(repoRoot, activeTarget.mode)
        .then((nextFingerprint) => {
          if (!closed && nextFingerprint !== lastFingerprint) {
            lastFingerprint = nextFingerprint;
            void refreshReport('poll').catch(() => {
              // diffsonar-ignore: 兜底轮询触发分析失败时不中断服务
            });
          }
        })
        .catch(() => {
          // diffsonar-ignore: 单次轮询失败不影响下一次检测
        })
        .finally(() => {
          pollingBusy = false;
        });
    }, pollMs);
  }

  // 3. SSE 保活心跳，防止浏览器标签页或本地代理静默断开长连接
  heartbeatTimer = setInterval(() => {
    for (const client of sseClients) {
      try {
        client.write(': keepalive\n\n');
      } catch {
        sseClients.delete(client);
      }
    }
  }, 25000);

  const baseUrl = `http://127.0.0.1:${boundPort}`;
  return {
    port: boundPort,
    token,
    baseUrl,
    url: `${baseUrl}/?token=${token}`,
    async close(): Promise<void> {
      closed = true;
      queuedRefreshReason = null;
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      if (pollTimer) {
        clearInterval(pollTimer);
      }
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
      }
      watcher?.close();
      for (const client of sseClients) {
        client.end();
      }
      sseClients.clear();
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      });
      if (refreshInFlight) {
        await refreshInFlight.catch(() => {});
      }
      runtime.dispose();
    },
  };
}
