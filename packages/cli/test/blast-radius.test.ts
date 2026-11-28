import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { analyzeRepository, runGit } from '@diffsonar/core';
import { describe, expect, it } from 'vitest';
import { createDefaultRegistry } from '../src/index.js';

describe('局部 Blast Radius 影响面反查、DS-API-001 与 .diffsonarrc.json 配置', () => {
  it('精准识别未更新下游调用方、过滤注释/字符串同名误报并支持配置覆写', async () => {
    const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-blast-'));
    try {
      await runGit(repoDir, ['init', '-b', 'main']);
      await runGit(repoDir, ['config', 'user.name', 'Test']);
      await runGit(repoDir, ['config', 'user.email', 'test@local']);

      await mkdir(join(repoDir, 'src'), { recursive: true });

      // 基线代码：pricing 导出 calculatePrice，被 checkout、invoice 与单测引用；notes 仅在注释和文案中提及
      await writeFile(
        join(repoDir, 'src', 'pricing.ts'),
        'export function calculatePrice(base: number): number {\n  return base * 1.1;\n}\n',
        'utf8',
      );
      await writeFile(
        join(repoDir, 'src', 'checkout.ts'),
        "import { calculatePrice } from './pricing.js';\nexport const checkoutTotal = () => calculatePrice(100);\n",
        'utf8',
      );
      await writeFile(
        join(repoDir, 'src', 'invoice.ts'),
        "import { calculatePrice } from './pricing.js';\nexport const invoiceTotal = () => calculatePrice(200);\n",
        'utf8',
      );
      await writeFile(
        join(repoDir, 'src', 'pricing.test.ts'),
        "import { calculatePrice } from './pricing.js';\nit('prices', () => { expect(calculatePrice(10)).toBe(11); });\n",
        'utf8',
      );
      await writeFile(
        join(repoDir, 'src', 'notes.ts'),
        '// calculatePrice 仅出现在注释和普通字符串中，不应计入影响面\nexport const docText = "calculatePrice";\n',
        'utf8',
      );

      await runGit(repoDir, ['add', '-A']);
      await runGit(repoDir, ['commit', '-m', 'chore: baseline']);

      // 模拟 AI 修改导出函数签名，且只同步改了 checkout.ts，漏改了 invoice.ts
      await writeFile(
        join(repoDir, 'src', 'pricing.ts'),
        'export function calculatePrice(base: number, taxRate: number): number {\n  return base * (1 + taxRate);\n}\n',
        'utf8',
      );
      await writeFile(
        join(repoDir, 'src', 'checkout.ts'),
        "import { calculatePrice } from './pricing.js';\nexport const checkoutTotal = () => calculatePrice(100, 0.1);\n",
        'utf8',
      );

      const registry = createDefaultRegistry();
      const report = await analyzeRepository({
        cwd: repoDir,
        target: { mode: 'working' },
        registry,
      });

      // 1. 验证 Blast Radius 图谱节点准确性（包含真实调用方与单测，排除注释/字符串误报）
      const callerFiles = report.blastRadius.nodes
        .filter((n) => n.nodeType !== 'changed_symbol')
        .map((n) => n.filePath);

      expect(callerFiles).toContain('src/checkout.ts');
      expect(callerFiles).toContain('src/invoice.ts');
      expect(callerFiles).toContain('src/pricing.test.ts');
      expect(callerFiles).not.toContain('src/notes.ts');

      const checkoutNode = report.blastRadius.nodes.find((n) => n.filePath === 'src/checkout.ts');
      const invoiceNode = report.blastRadius.nodes.find((n) => n.filePath === 'src/invoice.ts');
      const testNode = report.blastRadius.nodes.find((n) => n.filePath === 'src/pricing.test.ts');
      expect(checkoutNode?.updatedInDiff).toBe(true);
      expect(invoiceNode?.updatedInDiff).toBe(false);
      expect(testNode?.nodeType).toBe('test_caller');

      // 2. 验证 DS-API-001 命中 critical 并精确指出未更新的 src/invoice.ts
      const apiRisk = report.risks.find((r) => r.ruleId === 'DS-API-001');
      expect(apiRisk?.severity).toBe('critical');
      const stalePaths = (apiRisk?.evidence.affectedCallers ?? []).map((c) => c.filePath);
      expect(stalePaths).toContain('src/invoice.ts');
      expect(stalePaths).not.toContain('src/checkout.ts');

      // 3. 验证 .diffsonarrc.json 规则等级覆写与 ignorePaths 生效
      await writeFile(
        join(repoDir, '.diffsonarrc.json'),
        JSON.stringify(
          {
            ignorePaths: ['src/checkout.ts'],
            rules: {
              'DS-API-001': 'medium',
            },
          },
          null,
          2,
        ),
        'utf8',
      );

      const configuredReport = await analyzeRepository({
        cwd: repoDir,
        target: { mode: 'working' },
        registry,
      });

      expect(configuredReport.files.some((f) => f.filePath === 'src/checkout.ts')).toBe(false);
      const overriddenRisk = configuredReport.risks.find((r) => r.ruleId === 'DS-API-001');
      expect(overriddenRisk?.severity).toBe('medium');
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });
});
