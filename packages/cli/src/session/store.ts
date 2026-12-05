import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * 审查批注记录，在 Web UI 与 diffsonar mcp 之间通过 .diffsonar/review-session.json 共享。
 */
export interface ReviewComment {
  id: string;
  filePath: string;
  line: number;
  symbolName?: string;
  ruleId?: string;
  body: string;
  status: 'pending' | 'addressed';
  resolutionNote?: string;
  createdAt: string;
  addressedAt?: string;
}

/**
 * 记录“写入到 Agent”与外部 AI 客户端通过 MCP 拉取提示词的真实回执状态，
 * 让用户在前端一眼确认配置已落盘、以及 AI 编程工具是否真正读取了提示词。
 */
export interface AgentSyncStatus {
  lastWrittenAt?: string;
  promptFilePath?: string;
  mcpConfigPath?: string;
  lastMcpConnectedAt?: string;
  lastMcpClientName?: string;
  lastMcpPulledAt?: string;
  lastMcpPulledCount?: number;
}

export interface ReviewSessionData {
  comments: ReviewComment[];
  agentSync: AgentSyncStatus;
  reviewedUnitIds: string[];
  dismissedRiskKeys: string[];
}

interface ReviewSessionFile {
  schemaVersion: '1.0.0';
  updatedAt: string;
  comments: ReviewComment[];
  agentSync?: AgentSyncStatus;
  reviewedUnitIds?: string[];
  dismissedRiskKeys?: string[];
}

export function getSessionFilePath(repoRoot: string): string {
  return join(repoRoot, '.diffsonar', 'review-session.json');
}

export function getAgentPromptFilePath(repoRoot: string): string {
  return join(repoRoot, '.diffsonar', 'agent-prompt.md');
}

/**
 * 读取完整的本地审查会话（包含批注队列与 MCP 真实拉取回执状态）。
 */
export async function loadReviewSession(repoRoot: string): Promise<ReviewSessionData> {
  const filePath = getSessionFilePath(repoRoot);
  let rawText: string;

  try {
    rawText = await readFile(filePath, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return { comments: [], agentSync: {}, reviewedUnitIds: [], dismissedRiskKeys: [] };
    }
    throw error;
  }

  try {
    const parsed = JSON.parse(rawText) as Partial<ReviewSessionFile>;
    const rawComments = Array.isArray(parsed.comments) ? parsed.comments : [];
    const comments: ReviewComment[] = rawComments.map((item) => ({
      ...item,
      status: item.status === 'addressed' ? 'addressed' : 'pending',
    }));
    const agentSync: AgentSyncStatus =
      parsed.agentSync && typeof parsed.agentSync === 'object' ? parsed.agentSync : {};
    const reviewedUnitIds = Array.isArray(parsed.reviewedUnitIds)
      ? parsed.reviewedUnitIds.filter((x): x is string => typeof x === 'string')
      : [];
    const dismissedRiskKeys = Array.isArray(parsed.dismissedRiskKeys)
      ? parsed.dismissedRiskKeys.filter((x): x is string => typeof x === 'string')
      : [];
    return { comments, agentSync, reviewedUnitIds, dismissedRiskKeys };
  } catch {
    return { comments: [], agentSync: {}, reviewedUnitIds: [], dismissedRiskKeys: [] };
  }
}

/**
 * 仅读取批注列表（向后兼容已有调用方）。
 */
export async function loadReviewComments(repoRoot: string): Promise<ReviewComment[]> {
  const session = await loadReviewSession(repoRoot);
  return session.comments;
}

async function writeSessionFile(repoRoot: string, session: ReviewSessionData): Promise<void> {
  const filePath = getSessionFilePath(repoRoot);
  await mkdir(dirname(filePath), { recursive: true });

  const payload: ReviewSessionFile = {
    schemaVersion: '1.0.0',
    updatedAt: new Date().toISOString(),
    comments: [...session.comments],
    agentSync: { ...session.agentSync },
    reviewedUnitIds: [...new Set(session.reviewedUnitIds)],
    dismissedRiskKeys: [...new Set(session.dismissedRiskKeys)],
  };

  // 先写临时文件再原子 rename，避免 UI Server 与 MCP 进程并发写导致 JSON 截断
  const tmpPath = `${filePath}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  await rename(tmpPath, filePath);
}

/**
 * 将最新审查批注列表持久化到 .diffsonar/review-session.json（保留已有回执与审阅状态）。
 */
export async function saveReviewComments(
  repoRoot: string,
  comments: readonly ReviewComment[],
): Promise<void> {
  const current = await loadReviewSession(repoRoot);
  await writeSessionFile(repoRoot, {
    ...current,
    comments: [...comments],
  });
}

/**
 * 局部更新 MCP 同步与拉取回执状态，供 Web UI 通过 SSE 实时展示。
 */
export async function updateAgentSyncStatus(
  repoRoot: string,
  patch: Partial<AgentSyncStatus>,
): Promise<AgentSyncStatus> {
  const current = await loadReviewSession(repoRoot);
  const nextSync: AgentSyncStatus = {
    ...current.agentSync,
    ...patch,
  };
  await writeSessionFile(repoRoot, {
    ...current,
    agentSync: nextSync,
  });
  return nextSync;
}

/**
 * 持久化已审阅的语义单元 ID 集合。
 */
export async function saveReviewedUnitIds(
  repoRoot: string,
  reviewedUnitIds: readonly string[],
): Promise<string[]> {
  const current = await loadReviewSession(repoRoot);
  const deduped = [...new Set(reviewedUnitIds)];
  await writeSessionFile(repoRoot, {
    ...current,
    reviewedUnitIds: deduped,
  });
  return deduped;
}

/**
 * 将某条风险键（ruleId:filePath:line）标记为本次会话已忽略（误报消音）。
 */
export async function addDismissedRiskKey(repoRoot: string, riskKey: string): Promise<string[]> {
  const current = await loadReviewSession(repoRoot);
  const next = [...new Set([...current.dismissedRiskKeys, riskKey])];
  await writeSessionFile(repoRoot, {
    ...current,
    dismissedRiskKeys: next,
  });
  return next;
}

/**
 * 将结构化修复提示词直接落盘至 .diffsonar/agent-prompt.md，方便任意 IDE 通过 @ 引用或 MCP 读取。
 */
export async function writeAgentPromptFile(repoRoot: string, promptText: string): Promise<string> {
  const fullPath = getAgentPromptFilePath(repoRoot);
  await mkdir(dirname(fullPath), { recursive: true });
  await writeFile(fullPath, `${promptText}\n`, 'utf8');
  return '.diffsonar/agent-prompt.md';
}

export interface AddReviewCommentInput {
  filePath: string;
  line: number;
  body: string;
  symbolName?: string;
  ruleId?: string;
}

/**
 * 新增一条待处理审查批注并写入共享会话文件。
 */
export async function addReviewComment(
  repoRoot: string,
  input: AddReviewCommentInput,
): Promise<{ comment: ReviewComment; comments: ReviewComment[] }> {
  const session = await loadReviewSession(repoRoot);
  const comment: ReviewComment = {
    id: `cmt_${randomBytes(5).toString('hex')}`,
    filePath: input.filePath,
    line: input.line,
    symbolName: input.symbolName,
    ruleId: input.ruleId,
    body: input.body.trim(),
    status: 'pending',
    createdAt: new Date().toISOString(),
  };

  session.comments.push(comment);
  await writeSessionFile(repoRoot, session);
  return { comment, comments: session.comments };
}

/**
 * 删除指定 ID 的审查批注并更新共享会话文件。
 */
export async function removeReviewComment(
  repoRoot: string,
  commentId: string,
): Promise<ReviewComment[]> {
  const session = await loadReviewSession(repoRoot);
  const next = session.comments.filter((item) => item.id !== commentId);
  await writeSessionFile(repoRoot, { ...session, comments: next });
  return next;
}

/**
 * 由 MCP Agent 在修复完成后调用，将指定批注回标为已处理（addressed）。
 */
export async function markReviewCommentAddressed(
  repoRoot: string,
  commentId: string,
  resolutionNote?: string,
): Promise<{ updated: ReviewComment | undefined; comments: ReviewComment[] }> {
  const session = await loadReviewSession(repoRoot);
  let updated: ReviewComment | undefined;

  for (const item of session.comments) {
    if (item.id === commentId) {
      item.status = 'addressed';
      item.addressedAt = new Date().toISOString();
      if (resolutionNote) {
        item.resolutionNote = resolutionNote;
      }
      updated = item;
      break;
    }
  }

  if (updated) {
    await writeSessionFile(repoRoot, session);
  }
  return { updated, comments: session.comments };
}
