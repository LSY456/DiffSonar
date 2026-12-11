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
        'get_blast_radius',
        'verify_fix',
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

  it('支持 get_blast_radius 返回受影响调用方与真实源码上下文片段', async () => {
    const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-mcp-blast-'));
    const runtime = new TreeSitterRuntime();

    try {
      await runGit(repoDir, ['init', '-b', 'main']);
      await runGit(repoDir, ['config', 'user.name', 'Test']);
      await runGit(repoDir, ['config', 'user.email', 'test@local']);

      await writeFile(
        join(repoDir, 'service.ts'),
        'export function fetchOrder(orderId: string) {\n  return { orderId };\n}\n',
        'utf8',
      );
      await writeFile(
        join(repoDir, 'consumer.ts'),
        [
          "import { fetchOrder } from './service.js';",
          '',
          'export function renderOrder(id: string) {',
          '  const order = fetchOrder(id);',
          '  return order.orderId;',
          '}',
          '',
        ].join('\n'),
        'utf8',
      );
      await runGit(repoDir, ['add', '-A']);
      await runGit(repoDir, ['commit', '-m', 'chore: init']);

      // 修改导出函数签名与实现，触发跨文件影响面
      await writeFile(
        join(repoDir, 'service.ts'),
        'export function fetchOrder(orderId: string, strict: boolean) {\n  return { orderId, strict };\n}\n',
        'utf8',
      );

      const ctx = {
        cwd: repoDir,
        target: { mode: 'working' as const },
        registry: createDefaultRegistry(),
        runtime,
        serverVersion: CLI_VERSION,
      };

      const blastRes = await handleMcpMessage(
        {
          jsonrpc: '2.0',
          id: 10,
          method: 'tools/call',
          params: {
            name: 'get_blast_radius',
            arguments: { symbolName: 'fetchOrder' },
          },
        },
        ctx,
      );
      const blastData = parseToolText(blastRes);
      const nodes = blastData.nodes as Array<{ filePath: string; nodeType: string; label: string }>;
      const edges = blastData.edges as Array<{ from: string; to: string; edgeType: string }>;
      const callerSnippets = blastData.callerSnippets as Array<{
        filePath: string;
        line: number;
        snippet: string;
      }>;

      expect(nodes.some((n) => n.nodeType === 'changed_symbol' && n.label === 'fetchOrder')).toBe(
        true,
      );
      expect(
        nodes.some((n) => n.nodeType === 'impacted_caller' && n.filePath === 'consumer.ts'),
      ).toBe(true);
      expect(edges.length).toBeGreaterThan(0);
      expect(callerSnippets.length).toBe(1);
      expect(callerSnippets[0]?.filePath).toBe('consumer.ts');
      expect(callerSnippets[0]?.snippet).toContain('fetchOrder(id)');

      // includeCallerSnippets: false 时不附带源码片段
      const noSnippetRes = await handleMcpMessage(
        {
          jsonrpc: '2.0',
          id: 11,
          method: 'tools/call',
          params: {
            name: 'get_blast_radius',
            arguments: { symbolName: 'fetchOrder', includeCallerSnippets: false },
          },
        },
        ctx,
      );
      const noSnippetData = parseToolText(noSnippetRes);
      expect(noSnippetData.callerSnippets).toEqual([]);
    } finally {
      runtime.dispose();
      await rm(repoDir, { recursive: true, force: true });
    }
  });

  it('支持 verify_fix 实时复验风险并在修复通过后自动回标批注', async () => {
    const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-mcp-verify-'));
    const runtime = new TreeSitterRuntime();

    try {
      await runGit(repoDir, ['init', '-b', 'main']);
      await runGit(repoDir, ['config', 'user.name', 'Test']);
      await runGit(repoDir, ['config', 'user.email', 'test@local']);

      await writeFile(
        join(repoDir, 'service.ts'),
        'export function parseConfig(raw: string) {\n  return JSON.parse(raw);\n}\n',
        'utf8',
      );
      await runGit(repoDir, ['add', '-A']);
      await runGit(repoDir, ['commit', '-m', 'chore: init']);

      // 引入 DS-ERR-001 空 catch 风险
      await writeFile(
        join(repoDir, 'service.ts'),
        [
          'export function parseConfig(raw: string) {',
          '  try {',
          '    return JSON.parse(raw);',
          '  } catch (e) {}',
          '}',
          '',
        ].join('\n'),
        'utf8',
      );

      const { comment } = await addReviewComment(repoDir, {
        filePath: 'service.ts',
        line: 4,
        ruleId: 'DS-ERR-001',
        body: '修复空 catch 异常吞没',
      });

      const ctx = {
        cwd: repoDir,
        target: { mode: 'working' as const },
        registry: createDefaultRegistry(),
        runtime,
        serverVersion: CLI_VERSION,
      };

      // 1. 修复前验证应返回 verified: false 且不自动回标
      const beforeFixRes = await handleMcpMessage(
        {
          jsonrpc: '2.0',
          id: 20,
          method: 'tools/call',
          params: {
            name: 'verify_fix',
            arguments: {
              ruleId: 'DS-ERR-001',
              commentId: comment.id,
              autoMarkAddressed: true,
            },
          },
        },
        ctx,
      );
      const beforeFix = parseToolText(beforeFixRes);
      expect(beforeFix.verified).toBe(false);
      expect(beforeFix.markedAddressed).toBe(false);
      const remainingBefore = beforeFix.remainingTargetRisks as Array<{ ruleId: string }>;
      expect(remainingBefore.some((r) => r.ruleId === 'DS-ERR-001')).toBe(true);

      // 2. 修复源码中的空 catch，显式抛出异常
      await writeFile(
        join(repoDir, 'service.ts'),
        [
          'export function parseConfig(raw: string) {',
          '  try {',
          '    return JSON.parse(raw);',
          '  } catch (error) {',
          '    throw new Error("Invalid config: " + String(error));',
          '  }',
          '}',
          '',
        ].join('\n'),
        'utf8',
      );

      // 3. 再次验证应返回 verified: true 且 markedAddressed: true
      const afterFixRes = await handleMcpMessage(
        {
          jsonrpc: '2.0',
          id: 21,
          method: 'tools/call',
          params: {
            name: 'verify_fix',
            arguments: {
              ruleId: 'DS-ERR-001',
              commentId: comment.id,
              autoMarkAddressed: true,
            },
          },
        },
        ctx,
      );
      const afterFix = parseToolText(afterFixRes);
      expect(afterFix.verified).toBe(true);
      expect(afterFix.markedAddressed).toBe(true);
      expect(afterFix.remainingTargetRisks).toEqual([]);
      expect((afterFix.otherCriticalOrHighRisks as { count: number }).count).toBe(0);

      // 4. 待处理批注应归零
      const pendingRes = await handleMcpMessage(
        {
          jsonrpc: '2.0',
          id: 22,
          method: 'tools/call',
          params: { name: 'get_pending_review_comments' },
        },
        ctx,
      );
      expect(parseToolText(pendingRes).pendingCount).toBe(0);
    } finally {
      runtime.dispose();
      await rm(repoDir, { recursive: true, force: true });
    }
  });
});
