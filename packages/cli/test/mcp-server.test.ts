import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runGit, TreeSitterRuntime } from '@diffsonar/core';
import { describe, expect, it } from 'vitest';
import {
  addReviewComment,
  CLI_VERSION,
  createDefaultRegistry,
  handleMcpMessage,
} from '../src/index.js';
import { loadReviewSession } from '../src/session/store.js';

function parseToolText(response: { result?: unknown } | null): Record<string, unknown> {
  const result = response?.result as { content?: Array<{ text?: string }> } | undefined;
  const text = result?.content?.[0]?.text ?? '{}';
  return JSON.parse(text) as Record<string, unknown>;
}

describe('diffsonar mcp 双向审查闭环（JSON-RPC 2.0）', () => {
  it('完整跑通 initialize -> tools/list -> 摘要/风险查询 -> 拉取批注 -> 回标已处理', async () => {
    const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-mcp-'));
    const runtime = new TreeSitterRuntime();

    try {
      await runGit(repoDir, ['init', '-b', 'main']);
      await runGit(repoDir, ['config', 'user.name', 'Test']);
      await runGit(repoDir, ['config', 'user.email', 'test@local']);

      await writeFile(
        join(repoDir, 'service.ts'),
        'export function loadData(id: string) {\n  return id;\n}\n',
        'utf8',
      );
      await runGit(repoDir, ['add', '-A']);
      await runGit(repoDir, ['commit', '-m', 'chore: init']);

      // 制造高危改动（空 catch + any）
      await writeFile(
        join(repoDir, 'service.ts'),
        'export function loadData(id: any) {\n  try {\n    return id;\n  } catch (e) {}\n}\n',
        'utf8',
      );

      const ctx = {
        cwd: repoDir,
        target: { mode: 'working' as const },
        registry: createDefaultRegistry(),
        runtime,
        serverVersion: CLI_VERSION,
      };

      // 1. 握手与通知
      const initRes = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'initialize' }, ctx);
      const initResult = initRes?.result as { serverInfo?: { name?: string } };
      expect(initResult.serverInfo?.name).toBe('diffsonar');

      const notifyRes = await handleMcpMessage(
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        ctx,
      );
      expect(notifyRes).toBeNull();

      // 2. 工具列表检查
      const listRes = await handleMcpMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, ctx);
      const listResult = listRes?.result as { tools?: Array<{ name: string }> };
      const toolNames = (listResult.tools ?? []).map((t) => t.name);
      expect(toolNames).toEqual([
        'get_diff_summary',
        'get_risk_findings',
        'get_pending_review_comments',
        'mark_review_item_addressed',
      ]);

      // 3. 调用 get_diff_summary 与 get_risk_findings
      const summaryRes = await handleMcpMessage(
        { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_diff_summary' } },
        ctx,
      );
      const summary = parseToolText(summaryRes);
      expect((summary.metrics as { filesChanged: number }).filesChanged).toBe(1);

      const riskRes = await handleMcpMessage(
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'get_risk_findings', arguments: { severity: 'high' } },
        },
        ctx,
      );
      const riskData = parseToolText(riskRes);
      const findings = riskData.findings as Array<{ ruleId: string }>;
      expect(findings.some((f) => f.ruleId === 'DS-ERR-001')).toBe(true);

      // 4. 模拟人类审查者在 Web UI 留批注 -> MCP 拉取 -> 修复后回标 addressed
      const { comment } = await addReviewComment(repoDir, {
        filePath: 'service.ts',
        line: 4,
        ruleId: 'DS-ERR-001',
        body: '请勿吞掉异常，改为显式抛出或返回错误对象',
      });

      const pendingRes = await handleMcpMessage(
        {
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: { name: 'get_pending_review_comments' },
        },
        ctx,
      );
      const pendingData = parseToolText(pendingRes);
      expect(pendingData.pendingCount).toBe(1);

      const markRes = await handleMcpMessage(
        {
          jsonrpc: '2.0',
          id: 6,
          method: 'tools/call',
          params: {
            name: 'mark_review_item_addressed',
            arguments: {
              commentId: comment.id,
              resolutionNote: '已改为返回显式错误结果并补充校验',
            },
          },
        },
        ctx,
      );
      const markData = parseToolText(markRes);
      expect(markData.remainingPendingCount).toBe(0);

      // 5. 再次拉取待处理列表应为空，includeAddressed=true 可查到历史记录
      const afterPendingRes = await handleMcpMessage(
        {
          jsonrpc: '2.0',
          id: 7,
          method: 'tools/call',
          params: { name: 'get_pending_review_comments' },
        },
        ctx,
      );
      expect(parseToolText(afterPendingRes).pendingCount).toBe(0);

      const historyRes = await handleMcpMessage(
        {
          jsonrpc: '2.0',
          id: 8,
          method: 'tools/call',
          params: {
            name: 'get_pending_review_comments',
            arguments: { includeAddressed: true },
          },
        },
        ctx,
      );
      const historyComments = parseToolText(historyRes).comments as Array<{
        status: string;
        resolutionNote?: string;
      }>;
      expect(historyComments[0]?.status).toBe('addressed');
      expect(historyComments[0]?.resolutionNote).toContain('显式错误结果');

      // 6. 验证 MCP 握手与拉取回执已持久化记录，供 Web UI 实时展示确认状态
      const session = await loadReviewSession(repoDir);
      expect(session.agentSync.lastMcpConnectedAt).toBeDefined();
      expect(session.agentSync.lastMcpPulledAt).toBeDefined();
      expect(session.agentSync.lastMcpPulledCount).toBe(0);
    } finally {
      runtime.dispose();
      await rm(repoDir, { recursive: true, force: true });
    }
  });
});
