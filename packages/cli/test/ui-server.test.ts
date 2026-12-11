import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ReviewReport, runGit } from '@diffsonar/core';
import { describe, expect, it } from 'vitest';
import { createDefaultRegistry, startUiServer } from '../src/index.js';
import { addReviewComment, markReviewCommentAddressed } from '../src/session/store.js';

describe('diffsonar ui hardened localhost server', () => {
  it('enforces Bearer token and Origin checks, supports comments, prompt export, revert and undo', async () => {
    const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-ui-'));
    try {
      await runGit(repoDir, ['init', '-b', 'main']);
      await runGit(repoDir, ['config', 'user.name', 'Test']);
      await runGit(repoDir, ['config', 'user.email', 'test@local']);

      const targetFile = join(repoDir, 'app.ts');
      await writeFile(
        targetFile,
        'export function greet(name: string) {\n  return name;\n}\n',
        'utf8',
      );
      await runGit(repoDir, ['add', '-A']);
      await runGit(repoDir, ['commit', '-m', 'chore: init']);

      await writeFile(
        targetFile,
        'export function greet(name: any) {\n  try {\n    return name;\n  } catch (e) {}\n}\n',
        'utf8',
      );

      const server = await startUiServer({
        cwd: repoDir,
        target: { mode: 'working' },
        registry: createDefaultRegistry(),
        port: 0,
        watchFiles: false,
      });

      try {
        // 1. Serves redesigned HTML at root (Unified/Split, Theme Toggle, Agent Drawer)
        const htmlRes = await fetch(`${server.baseUrl}/`);
        expect(htmlRes.status).toBe(200);
        const html = await htmlRes.text();
        expect(html).toContain('DiffSonar');
        expect(html).toContain('themeToggle');
        expect(html).toContain('Agent Review Loop');
        expect(html).toContain('Blast Radius Impact Graph');

        // 2. Rejects unauthorized requests with 401
        const unauthRes = await fetch(`${server.baseUrl}/api/report`);
        expect(unauthRes.status).toBe(401);

        // 3. Rejects cross-origin requests with 403
        const csrfRes = await fetch(`${server.baseUrl}/api/report`, {
          headers: {
            Authorization: `Bearer ${server.token}`,
            Origin: 'https://evil.example',
          },
        });
        expect(csrfRes.status).toBe(403);

        // 4. Fetches valid ReviewReport with Bearer token
        const reportRes = await fetch(`${server.baseUrl}/api/report`, {
          headers: { Authorization: `Bearer ${server.token}` },
        });
        expect(reportRes.status).toBe(200);
        const reportBody = (await reportRes.json()) as {
          report: ReviewReport;
          undoCount: number;
        };
        expect(reportBody.report.files).toHaveLength(1);
        expect(reportBody.report.risks.some((r) => r.ruleId === 'DS-ERR-001')).toBe(true);

        // 5. Adds a review comment and exports structured agent prompt
        const cmtRes = await fetch(`${server.baseUrl}/api/comments`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${server.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            filePath: 'app.ts',
            line: 4,
            ruleId: 'DS-ERR-001',
            body: 'Do not swallow errors in catch block.',
          }),
        });
        expect(cmtRes.status).toBe(201);

        const promptRes = await fetch(`${server.baseUrl}/api/export-prompt`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${server.token}` },
        });
        const promptData = (await promptRes.json()) as { prompt: string };
        expect(promptData.prompt).toContain('<code-review-comments tool="diffsonar">');
        expect(promptData.prompt).toContain('Do not swallow errors in catch block.');

        // 6. Reverts hunk over HTTP and verifies disk + Undo
        const hunkId = reportBody.report.files[0]?.hunks[0]?.id;
        expect(hunkId).toBeDefined();

        const revertRes = await fetch(`${server.baseUrl}/api/revert`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${server.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ filePath: 'app.ts', hunkIds: [hunkId] }),
        });
        expect(revertRes.status).toBe(200);
        const afterRevertDisk = await readFile(targetFile, 'utf8');
        expect(afterRevertDisk).toContain('export function greet(name: string)');

        const undoRes = await fetch(`${server.baseUrl}/api/undo`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${server.token}` },
        });
        expect(undoRes.status).toBe(200);
        const afterUndoDisk = await readFile(targetFile, 'utf8');
        expect(afterUndoDisk).toContain('catch (e) {}');

        // 7. Quick MCP setup config & lossless project-level merge install
        await writeFile(
          join(repoDir, '.mcp.json'),
          JSON.stringify({ mcpServers: { existingTool: { command: 'echo' } } }, null, 2),
          'utf8',
        );
        const mcpCfgRes = await fetch(`${server.baseUrl}/api/mcp-config`, {
          headers: { Authorization: `Bearer ${server.token}` },
        });
        expect(mcpCfgRes.status).toBe(200);
        const mcpCfgData = (await mcpCfgRes.json()) as {
          setup: { claudeCodeCmd: string; genericJson: string; vscodeJson: string };
        };
        expect(mcpCfgData.setup.claudeCodeCmd).toContain('claude mcp add diffsonar');
        expect(mcpCfgData.setup.genericJson).toContain('"diffsonar"');
        expect(mcpCfgData.setup.vscodeJson).toContain('"servers"');

        const installRes = await fetch(`${server.baseUrl}/api/mcp-install`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${server.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ target: 'project-mcp' }),
        });
        expect(installRes.status).toBe(200);
        const mergedMcp = JSON.parse(await readFile(join(repoDir, '.mcp.json'), 'utf8')) as {
          mcpServers: Record<string, unknown>;
        };
        expect(mergedMcp.mcpServers.existingTool).toBeDefined();
        expect(mergedMcp.mcpServers.diffsonar).toBeDefined();

        // 8. Unified Write-to-Agent pipeline (.vscode/mcp.json + .diffsonar/agent-prompt.md + live MCP probe)
        const writeAgentRes = await fetch(`${server.baseUrl}/api/write-to-agent`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${server.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ target: 'vscode-project' }),
        });
        expect(writeAgentRes.status).toBe(200);
        const writeAgentData = (await writeAgentRes.json()) as {
          writtenConfigPath: string;
          promptFilePath: string;
          probe: { ok: boolean; toolCount: number };
          agentSync: { lastWrittenAt?: string };
        };
        expect(writeAgentData.writtenConfigPath).toBe('.vscode/mcp.json');
        expect(writeAgentData.promptFilePath).toBe('.diffsonar/agent-prompt.md');
        expect(writeAgentData.probe.ok).toBe(true);
        expect(writeAgentData.probe.toolCount).toBe(6);
        expect(writeAgentData.agentSync.lastWrittenAt).toBeDefined();

        const vscodeMcp = JSON.parse(
          await readFile(join(repoDir, '.vscode', 'mcp.json'), 'utf8'),
        ) as { servers: Record<string, unknown> };
        expect(vscodeMcp.servers.diffsonar).toBeDefined();

        const promptFileText = await readFile(
          join(repoDir, '.diffsonar', 'agent-prompt.md'),
          'utf8',
        );
        expect(promptFileText).toContain('<code-review-comments tool="diffsonar">');

        // 9. v0.5 endpoints: file-context, reviewed persistence, target switch, dismiss-risk (session & inline)
        const ctxRes = await fetch(`${server.baseUrl}/api/file-context?path=app.ts&start=1&end=5`, {
          headers: { Authorization: `Bearer ${server.token}` },
        });
        expect(ctxRes.status).toBe(200);
        const ctxData = (await ctxRes.json()) as { lines: Array<{ line: number; text: string }> };
        expect(ctxData.lines.length).toBeGreaterThan(0);

        const revRes = await fetch(`${server.baseUrl}/api/reviewed`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${server.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ reviewedUnitIds: ['unit_demo_1'] }),
        });
        expect(revRes.status).toBe(200);

        const targetRes = await fetch(`${server.baseUrl}/api/target`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${server.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ mode: 'working' }),
        });
        expect(targetRes.status).toBe(200);
        const targetData = (await targetRes.json()) as { reviewedUnitIds: string[] };
        expect(targetData.reviewedUnitIds).toContain('unit_demo_1');

        const dismissRes = await fetch(`${server.baseUrl}/api/dismiss-risk`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${server.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            mode: 'inline',
            filePath: 'app.ts',
            line: 1,
            ruleId: 'DS-TYPE-002',
          }),
        });
        expect(dismissRes.status).toBe(200);
        const afterIgnoreDisk = await readFile(targetFile, 'utf8');
        expect(afterIgnoreDisk).toContain('diffsonar-ignore-next-line DS-TYPE-002');
      } finally {
        await server.close();
      }
    } finally {
      await rm(repoDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it('pushes real-time SSE report updates when an Agent edits files or marks comments addressed', async () => {
    const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-live-'));
    try {
      await runGit(repoDir, ['init', '-b', 'main']);
      await runGit(repoDir, ['config', 'user.name', 'Test']);
      await runGit(repoDir, ['config', 'user.email', 'test@local']);

      const targetFile = join(repoDir, 'app.ts');
      await writeFile(
        targetFile,
        'export function greet(name: string) {\n  return name;\n}\n',
        'utf8',
      );
      await runGit(repoDir, ['add', '-A']);
      await runGit(repoDir, ['commit', '-m', 'chore: init']);

      await writeFile(
        targetFile,
        'export function greet(name: string) {\n  try {\n    return name;\n  } catch (e) {}\n}\n',
        'utf8',
      );

      const added = await addReviewComment(repoDir, {
        filePath: 'app.ts',
        line: 4,
        ruleId: 'DS-ERR-001',
        body: 'Handle error explicitly.',
      });

      const server = await startUiServer({
        cwd: repoDir,
        target: { mode: 'working' },
        registry: createDefaultRegistry(),
        port: 0,
        watchFiles: true,
        pollIntervalMs: 200,
      });

      const abort = new AbortController();
      try {
        const sseRes = await fetch(`${server.baseUrl}/api/events?token=${server.token}`, {
          signal: abort.signal,
        });
        expect(sseRes.status).toBe(200);
        const reader = sseRes.body?.getReader();
        expect(reader).toBeDefined();

        const decoder = new TextDecoder();
        let buffer = '';
        const nextEvent = async (): Promise<{
          report: ReviewReport;
          comments: Array<{ id: string; status: string; resolutionNote?: string }>;
        }> => {
          const deadline = Date.now() + 8000;
          while (Date.now() < deadline) {
            const sepIdx = buffer.indexOf('\n\n');
            if (sepIdx !== -1) {
              const block = buffer.slice(0, sepIdx);
              buffer = buffer.slice(sepIdx + 2);
              const dataLine = block.split('\n').find((line) => line.startsWith('data: '));
              if (dataLine) {
                return JSON.parse(dataLine.slice(6)) as {
                  report: ReviewReport;
                  comments: Array<{ id: string; status: string; resolutionNote?: string }>;
                };
              }
              continue;
            }
            const chunk = await reader?.read();
            if (!chunk || chunk.done) {
              throw new Error('SSE stream ended unexpectedly');
            }
            buffer += decoder.decode(chunk.value, { stream: true });
          }
          throw new Error('Timed out waiting for SSE report event');
        };

        // 1. 模拟 Agent 修改源码修复 DS-ERR-001，并验证前端 SSE 无需手动刷新即收到最新报告
        await writeFile(
          targetFile,
          'export function greet(name: string) {\n  try {\n    return name;\n  } catch (e) {\n    throw e;\n  }\n}\n',
          'utf8',
        );

        let fixedEvent = await nextEvent();
        while (fixedEvent.report.risks.some((r) => r.ruleId === 'DS-ERR-001')) {
          fixedEvent = await nextEvent();
        }
        expect(fixedEvent.report.risks.some((r) => r.ruleId === 'DS-ERR-001')).toBe(false);

        // 2. 模拟 Agent 调用 MCP mark_review_item_addressed 回标，验证 SSE 实时推送已处理状态
        await markReviewCommentAddressed(repoDir, added.comment.id, 'Rethrew error in catch block');

        let addressedEvent = await nextEvent();
        while (
          !addressedEvent.comments.some(
            (c) => c.id === added.comment.id && c.status === 'addressed',
          )
        ) {
          addressedEvent = await nextEvent();
        }
        const matched = addressedEvent.comments.find((c) => c.id === added.comment.id);
        expect(matched?.status).toBe('addressed');
        expect(matched?.resolutionNote).toBe('Rethrew error in catch block');
      } finally {
        abort.abort();
        await server.close();
      }
    } finally {
      await rm(repoDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it('generates risk fix context with target source and impacted callers via POST /api/risk-fix-context', async () => {
    const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-fix-ctx-'));
    try {
      await runGit(repoDir, ['init', '-b', 'main']);
      await runGit(repoDir, ['config', 'user.name', 'Test']);
      await runGit(repoDir, ['config', 'user.email', 'test@local']);

      const targetFile = join(repoDir, 'app.ts');
      const callerFile = join(repoDir, 'caller.ts');
      await writeFile(
        targetFile,
        'export function greet(name: string) {\n  return name;\n}\n',
        'utf8',
      );
      await writeFile(
        callerFile,
        "import { greet } from './app.js';\n\nexport function runGreeting() {\n  return greet('world');\n}\n",
        'utf8',
      );
      await runGit(repoDir, ['add', '-A']);
      await runGit(repoDir, ['commit', '-m', 'chore: init']);

      // 修改导出函数签名并引入空 catch，触发风险与未更新调用方 Blast Radius
      await writeFile(
        targetFile,
        'export function greet(name: string, prefix: string) {\n  try {\n    return prefix + name;\n  } catch (e) {}\n}\n',
        'utf8',
      );

      const server = await startUiServer({
        cwd: repoDir,
        target: { mode: 'working' },
        registry: createDefaultRegistry(),
        port: 0,
        watchFiles: false,
      });

      try {
        const reportRes = await fetch(`${server.baseUrl}/api/report`, {
          headers: { Authorization: `Bearer ${server.token}` },
        });
        expect(reportRes.status).toBe(200);
        const reportBody = (await reportRes.json()) as { report: ReviewReport };
        const targetRisk = reportBody.report.risks.find((r) => r.filePath === 'app.ts');
        expect(targetRisk).toBeDefined();

        // 1. 缺失 riskId 返回 400
        const badReqRes = await fetch(`${server.baseUrl}/api/risk-fix-context`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${server.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({}),
        });
        expect(badReqRes.status).toBe(400);

        // 2. 不存在的 riskId 返回 404
        const notFoundRes = await fetch(`${server.baseUrl}/api/risk-fix-context`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${server.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ riskId: 'non-existent-risk-id' }),
        });
        expect(notFoundRes.status).toBe(404);

        // 3. 合法 riskId 返回 200 及含目标源码与调用方片段的 <fix-context>
        const okRes = await fetch(`${server.baseUrl}/api/risk-fix-context`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${server.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ riskId: targetRisk?.id }),
        });
        expect(okRes.status).toBe(200);
        const okData = (await okRes.json()) as {
          ok: boolean;
          riskId: string;
          callerCount: number;
          prompt: string;
        };
        expect(okData.ok).toBe(true);
        expect(okData.riskId).toBe(targetRisk?.id);
        expect(okData.callerCount).toBeGreaterThanOrEqual(1);
        expect(okData.prompt).toContain('<fix-context tool="diffsonar">');
        expect(okData.prompt).toContain('</fix-context>');
        expect(okData.prompt).toContain(`Rule: ${targetRisk?.ruleId}`);
        expect(okData.prompt).toContain('<target-source file="app.ts"');
        expect(okData.prompt).toContain('export function greet(name: string, prefix: string)');
        expect(okData.prompt).toContain('<impacted-callers');
        expect(okData.prompt).toContain('file="caller.ts"');
        expect(okData.prompt).toContain("return greet('world');");

        // 4. 若存在带 affectedCallers 的风险，formatAgentPrompt 补充 Impacted callers 行
        const riskWithCallers = reportBody.report.risks.find(
          (r) => (r.evidence.affectedCallers?.length ?? 0) > 0,
        );
        if (riskWithCallers) {
          await fetch(`${server.baseUrl}/api/comments`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${server.token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              filePath: riskWithCallers.filePath,
              line: riskWithCallers.lineRange[0],
              ruleId: riskWithCallers.ruleId,
              body: 'Update downstream callers for the new signature.',
            }),
          });
          const promptRes = await fetch(`${server.baseUrl}/api/export-prompt`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${server.token}` },
          });
          expect(promptRes.status).toBe(200);
          const promptData = (await promptRes.json()) as { prompt: string };
          expect(promptData.prompt).toContain('Impacted callers: caller.ts:');
        }
      } finally {
        await server.close();
      }
    } finally {
      await rm(repoDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
});
