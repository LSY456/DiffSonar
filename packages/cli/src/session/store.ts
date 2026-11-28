import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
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

interface ReviewSessionFile {
  schemaVersion: '1.0.0';
  updatedAt: string;
  comments: ReviewComment[];
}

export function getSessionFilePath(repoRoot: string): string {
  return join(repoRoot, '.diffsonar', 'review-session.json');
}

/**
 * 读取仓库本地保存的审查批注列表；会话文件尚未创建时返回空数组。
 */
export async function loadReviewComments(repoRoot: string): Promise<ReviewComment[]> {
  const filePath = getSessionFilePath(repoRoot);
  let rawText: string;

  try {
    rawText = await readFile(filePath, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return [];
    }
    throw error;
  }

  try {
    const parsed = JSON.parse(rawText) as Partial<ReviewSessionFile>;
    if (!Array.isArray(parsed.comments)) {
      return [];
    }
    // 兼容早期未写入 status 字段的记录，默认视为 pending
    return parsed.comments.map((item) => ({
      ...item,
      status: item.status === 'addressed' ? 'addressed' : 'pending',
    }));
  } catch {
    return [];
  }
}

/**
 * 将最新审查批注列表持久化到 .diffsonar/review-session.json。
 */
export async function saveReviewComments(
  repoRoot: string,
  comments: readonly ReviewComment[],
): Promise<void> {
  const filePath = getSessionFilePath(repoRoot);
  await mkdir(dirname(filePath), { recursive: true });

  const payload: ReviewSessionFile = {
    schemaVersion: '1.0.0',
    updatedAt: new Date().toISOString(),
    comments: [...comments],
  };

  await writeFile(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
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
  const comments = await loadReviewComments(repoRoot);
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

  comments.push(comment);
  await saveReviewComments(repoRoot, comments);
  return { comment, comments };
}

/**
 * 删除指定 ID 的审查批注并更新共享会话文件。
 */
export async function removeReviewComment(
  repoRoot: string,
  commentId: string,
): Promise<ReviewComment[]> {
  const comments = await loadReviewComments(repoRoot);
  const next = comments.filter((item) => item.id !== commentId);
  await saveReviewComments(repoRoot, next);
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
  const comments = await loadReviewComments(repoRoot);
  let updated: ReviewComment | undefined;

  for (const item of comments) {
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
    await saveReviewComments(repoRoot, comments);
  }
  return { updated, comments };
}
