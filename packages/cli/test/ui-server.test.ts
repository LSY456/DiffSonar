import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ReviewReport, runGit } from '@diffsonar/core';
import { describe, expect, it } from 'vitest';
import { createDefaultRegistry, startUiServer } from '../src/index.js';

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
        expect(writeAgentData.probe.toolCount).toBe(4);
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
      } finally {
        await server.close();
      }
    } finally {
      await rm(repoDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
});
