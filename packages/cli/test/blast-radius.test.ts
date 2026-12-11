import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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

  it('跨模块同名函数消歧：修改 pricing.ts 签名不误报从 other.ts 导入同名函数的调用方', async () => {
    const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-disambig-'));
    try {
      await runGit(repoDir, ['init', '-b', 'main']);
      await runGit(repoDir, ['config', 'user.name', 'Test']);
      await runGit(repoDir, ['config', 'user.email', 'test@local']);

      await mkdir(join(repoDir, 'src'), { recursive: true });

      await writeFile(
        join(repoDir, 'src', 'pricing.ts'),
        'export function formatAmount(value: number): string {\n  return "$" + String(value);\n}\n',
        'utf8',
      );
      await writeFile(
        join(repoDir, 'src', 'other.ts'),
        'export function formatAmount(value: number): string {\n  return String(value) + " RMB";\n}\n',
        'utf8',
      );
      await writeFile(
        join(repoDir, 'src', 'pricing-consumer.ts'),
        "import { formatAmount } from './pricing.js';\nexport const renderPrice = () => formatAmount(99);\n",
        'utf8',
      );
      await writeFile(
        join(repoDir, 'src', 'other-consumer.ts'),
        "import { formatAmount } from './other.js';\nexport const renderOther = () => formatAmount(42);\n",
        'utf8',
      );

      await runGit(repoDir, ['add', '-A']);
      await runGit(repoDir, ['commit', '-m', 'chore: baseline']);

      // 仅对 src/pricing.ts 做破坏性签名修改（新增必填参数）
      await writeFile(
        join(repoDir, 'src', 'pricing.ts'),
        'export function formatAmount(value: number, currency: string): string {\n  return currency + " " + String(value);\n}\n',
        'utf8',
      );

      const report = await analyzeRepository({
        cwd: repoDir,
        target: { mode: 'working' },
        registry: createDefaultRegistry(),
      });

      const callerFiles = report.blastRadius.nodes
        .filter((n) => n.nodeType !== 'changed_symbol')
        .map((n) => n.filePath);

      expect(callerFiles).toContain('src/pricing-consumer.ts');
      expect(callerFiles).not.toContain('src/other-consumer.ts');

      const apiRisk = report.risks.find((r) => r.ruleId === 'DS-API-001');
      expect(apiRisk?.severity).toBe('critical');
      const affectedFiles = (apiRisk?.evidence.affectedCallers ?? []).map((c) => c.filePath);
      expect(affectedFiles).toContain('src/pricing-consumer.ts');
      expect(affectedFiles).not.toContain('src/other-consumer.ts');
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });

  it('2-hop barrel index.ts re-export 追踪：高置信识别未更新调用方并命中 DS-API-001', async () => {
    const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-barrel-'));
    try {
      await runGit(repoDir, ['init', '-b', 'main']);
      await runGit(repoDir, ['config', 'user.name', 'Test']);
      await runGit(repoDir, ['config', 'user.email', 'test@local']);

      await mkdir(join(repoDir, 'src'), { recursive: true });

      await writeFile(
        join(repoDir, 'src', 'pricing.ts'),
        'export function calculatePrice(base: number): number {\n  return base * 1.1;\n}\n',
        'utf8',
      );
      // 1-hop barrel: src/index.ts 重新导出 calculatePrice
      await writeFile(
        join(repoDir, 'src', 'index.ts'),
        "export { calculatePrice } from './pricing.js';\n",
        'utf8',
      );
      // 2-hop barrel: src/public.ts 通过 export * 再次转发 src/index.ts
      await writeFile(join(repoDir, 'src', 'public.ts'), "export * from './index.js';\n", 'utf8');
      await writeFile(
        join(repoDir, 'src', 'barrel-consumer.ts'),
        "import { calculatePrice } from './index.js';\nexport const subtotal = () => calculatePrice(150);\n",
        'utf8',
      );
      await writeFile(
        join(repoDir, 'src', 'deep-barrel-consumer.ts'),
        "import { calculatePrice } from './public.js';\nexport const deepSubtotal = () => calculatePrice(300);\n",
        'utf8',
      );

      await runGit(repoDir, ['add', '-A']);
      await runGit(repoDir, ['commit', '-m', 'chore: baseline']);

      // 破坏性修改 calculatePrice 签名
      await writeFile(
        join(repoDir, 'src', 'pricing.ts'),
        'export function calculatePrice(base: number, taxRate: number): number {\n  return base * (1 + taxRate);\n}\n',
        'utf8',
      );

      const report = await analyzeRepository({
        cwd: repoDir,
        target: { mode: 'working' },
        registry: createDefaultRegistry(),
      });

      const apiRisk = report.risks.find((r) => r.ruleId === 'DS-API-001');
      expect(apiRisk?.severity).toBe('critical');

      const affectedCallers = apiRisk?.evidence.affectedCallers ?? [];
      const barrelCaller = affectedCallers.find((c) => c.filePath === 'src/barrel-consumer.ts');
      const deepBarrelCaller = affectedCallers.find(
        (c) => c.filePath === 'src/deep-barrel-consumer.ts',
      );

      expect(barrelCaller).toBeDefined();
      expect(barrelCaller?.confidence).toBe('verified');
      expect(barrelCaller?.updatedInDiff).toBe(false);

      expect(deepBarrelCaller).toBeDefined();
      expect(deepBarrelCaller?.confidence).toBe('verified');
      expect(deepBarrelCaller?.updatedInDiff).toBe(false);
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });

  it('向后兼容签名变更免误报：新增尾部可选参数或默认参数时不触发 critical DS-API-001', async () => {
    const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-compat-'));
    try {
      await runGit(repoDir, ['init', '-b', 'main']);
      await runGit(repoDir, ['config', 'user.name', 'Test']);
      await runGit(repoDir, ['config', 'user.email', 'test@local']);

      await mkdir(join(repoDir, 'src'), { recursive: true });

      await writeFile(
        join(repoDir, 'src', 'pricing.ts'),
        [
          'export function formatPrice(base: number): string {',
          '  return "$" + String(base);',
          '}',
          'export function calculatePrice(base: number): number {',
          '  return base * 1.1;',
          '}',
          '',
        ].join('\n'),
        'utf8',
      );
      await writeFile(
        join(repoDir, 'src', 'consumer.ts'),
        [
          "import { calculatePrice, formatPrice } from './pricing.js';",
          'export const display = () => formatPrice(100) + " / " + String(calculatePrice(100));',
          '',
        ].join('\n'),
        'utf8',
      );

      await runGit(repoDir, ['add', '-A']);
      await runGit(repoDir, ['commit', '-m', 'chore: baseline']);

      // 新增尾部可选参数 currency?: string 与默认参数 taxRate = 0.1
      await writeFile(
        join(repoDir, 'src', 'pricing.ts'),
        [
          'export function formatPrice(base: number, currency?: string): string {',
          "  return (currency ?? '$') + String(base);",
          '}',
          'export function calculatePrice(base: number, taxRate = 0.1): number {',
          '  return base * (1 + taxRate);',
          '}',
          '',
        ].join('\n'),
        'utf8',
      );

      const report = await analyzeRepository({
        cwd: repoDir,
        target: { mode: 'working' },
        registry: createDefaultRegistry(),
      });

      const criticalApiRisks = report.risks.filter(
        (r) => r.ruleId === 'DS-API-001' && r.severity === 'critical',
      );
      expect(criticalApiRisks).toHaveLength(0);
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });

  it('调用行精准锚定：Blast Radius 节点 line 与 DS-API-001 affectedCallers 均指向实际调用行而非 import 行', async () => {
    const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-line-anchor-'));
    try {
      await runGit(repoDir, ['init', '-b', 'main']);
      await runGit(repoDir, ['config', 'user.name', 'Test']);
      await runGit(repoDir, ['config', 'user.email', 'test@local']);

      await mkdir(join(repoDir, 'src'), { recursive: true });

      await writeFile(
        join(repoDir, 'src', 'pricing.ts'),
        'export function calculatePrice(base: number): number {\n  return base * 1.1;\n}\n',
        'utf8',
      );
      // 第 1 行是 import，第 4 行才是实际调用
      await writeFile(
        join(repoDir, 'src', 'invoice.ts'),
        [
          "import { calculatePrice } from './pricing.js';",
          '',
          'const baseAmount = 200;',
          'export const invoiceTotal = () => calculatePrice(baseAmount);',
          '',
        ].join('\n'),
        'utf8',
      );

      await runGit(repoDir, ['add', '-A']);
      await runGit(repoDir, ['commit', '-m', 'chore: baseline']);

      await writeFile(
        join(repoDir, 'src', 'pricing.ts'),
        'export function calculatePrice(base: number, taxRate: number): number {\n  return base * (1 + taxRate);\n}\n',
        'utf8',
      );

      const report = await analyzeRepository({
        cwd: repoDir,
        target: { mode: 'working' },
        registry: createDefaultRegistry(),
      });

      const invoiceNode = report.blastRadius.nodes.find((n) => n.filePath === 'src/invoice.ts');
      expect(invoiceNode).toBeDefined();
      expect(invoiceNode?.line).toBe(4);

      const apiRisk = report.risks.find((r) => r.ruleId === 'DS-API-001');
      expect(apiRisk?.severity).toBe('critical');
      const invoiceCallers = (apiRisk?.evidence.affectedCallers ?? []).filter(
        (c) => c.filePath === 'src/invoice.ts',
      );
      expect(invoiceCallers).toHaveLength(1);
      expect(invoiceCallers[0]?.line).toBe(4);
      expect(invoiceCallers[0]?.edgeType).toBe('calls');
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });

  it('tsconfig.json paths 别名消歧：@/pricing 命中 verified + DS-API-001，@/other 同名函数被过滤', async () => {
    const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-tsconfig-paths-'));
    try {
      await runGit(repoDir, ['init', '-b', 'main']);
      await runGit(repoDir, ['config', 'user.name', 'Test']);
      await runGit(repoDir, ['config', 'user.email', 'test@local']);

      await mkdir(join(repoDir, 'src'), { recursive: true });

      await writeFile(
        join(repoDir, 'tsconfig.json'),
        JSON.stringify(
          {
            compilerOptions: {
              baseUrl: '.',
              paths: {
                '@/*': ['src/*'],
              },
            },
          },
          null,
          2,
        ),
        'utf8',
      );
      await writeFile(
        join(repoDir, 'src', 'pricing.ts'),
        'export function calculateTotal(base: number): number {\n  return base * 1.1;\n}\n',
        'utf8',
      );
      await writeFile(
        join(repoDir, 'src', 'other.ts'),
        'export function calculateTotal(base: number): number {\n  return base * 2;\n}\n',
        'utf8',
      );
      await writeFile(
        join(repoDir, 'src', 'checkout.ts'),
        "import { calculateTotal } from '@/pricing';\nexport const runCheckout = () => calculateTotal(100);\n",
        'utf8',
      );
      await writeFile(
        join(repoDir, 'src', 'other-consumer.ts'),
        "import { calculateTotal } from '@/other';\nexport const runOther = () => calculateTotal(50);\n",
        'utf8',
      );

      await runGit(repoDir, ['add', '-A']);
      await runGit(repoDir, ['commit', '-m', 'chore: baseline']);

      await writeFile(
        join(repoDir, 'src', 'pricing.ts'),
        'export function calculateTotal(base: number, taxRate: number): number {\n  return base * (1 + taxRate);\n}\n',
        'utf8',
      );

      const report = await analyzeRepository({
        cwd: repoDir,
        target: { mode: 'working' },
        registry: createDefaultRegistry(),
      });

      const callerFiles = report.blastRadius.nodes
        .filter((n) => n.nodeType !== 'changed_symbol')
        .map((n) => n.filePath);

      expect(callerFiles).toContain('src/checkout.ts');
      expect(callerFiles).not.toContain('src/other-consumer.ts');

      const apiRisk = report.risks.find((r) => r.ruleId === 'DS-API-001');
      expect(apiRisk?.severity).toBe('critical');
      const affectedCallers = apiRisk?.evidence.affectedCallers ?? [];
      const checkoutCaller = affectedCallers.find((c) => c.filePath === 'src/checkout.ts');
      expect(checkoutCaller).toBeDefined();
      expect(checkoutCaller?.confidence).toBe('verified');
      expect(affectedCallers.some((c) => c.filePath === 'src/other-consumer.ts')).toBe(false);
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });

  it('Monorepo Workspace 跨包 + barrel 重导出：@acme/core 经 index.ts 重导出 billing.ts 命中 verified + DS-API-001', async () => {
    const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-workspace-'));
    try {
      await runGit(repoDir, ['init', '-b', 'main']);
      await runGit(repoDir, ['config', 'user.name', 'Test']);
      await runGit(repoDir, ['config', 'user.email', 'test@local']);

      await mkdir(join(repoDir, 'packages', 'core', 'src'), { recursive: true });
      await mkdir(join(repoDir, 'packages', 'app', 'src'), { recursive: true });

      await writeFile(
        join(repoDir, 'package.json'),
        JSON.stringify(
          {
            name: 'acme-monorepo',
            private: true,
            workspaces: ['packages/*'],
          },
          null,
          2,
        ),
        'utf8',
      );
      await writeFile(
        join(repoDir, 'packages', 'core', 'package.json'),
        JSON.stringify(
          {
            name: '@acme/core',
            version: '1.0.0',
            main: './dist/index.js',
            exports: {
              '.': './dist/index.js',
            },
          },
          null,
          2,
        ),
        'utf8',
      );
      await writeFile(
        join(repoDir, 'packages', 'core', 'src', 'billing.ts'),
        'export function computeInvoice(amount: number): number {\n  return amount * 1.05;\n}\n',
        'utf8',
      );
      await writeFile(
        join(repoDir, 'packages', 'core', 'src', 'index.ts'),
        "export { computeInvoice } from './billing.js';\n",
        'utf8',
      );
      await writeFile(
        join(repoDir, 'packages', 'app', 'package.json'),
        JSON.stringify({ name: '@acme/app', version: '1.0.0' }, null, 2),
        'utf8',
      );
      await writeFile(
        join(repoDir, 'packages', 'app', 'src', 'checkout.ts'),
        "import { computeInvoice } from '@acme/core';\nexport const billOrder = () => computeInvoice(250);\n",
        'utf8',
      );

      await runGit(repoDir, ['add', '-A']);
      await runGit(repoDir, ['commit', '-m', 'chore: baseline']);

      await writeFile(
        join(repoDir, 'packages', 'core', 'src', 'billing.ts'),
        'export function computeInvoice(amount: number, region: string): number {\n  return region === "US" ? amount * 1.08 : amount * 1.05;\n}\n',
        'utf8',
      );

      const report = await analyzeRepository({
        cwd: repoDir,
        target: { mode: 'working' },
        registry: createDefaultRegistry(),
      });

      const callerFiles = report.blastRadius.nodes
        .filter((n) => n.nodeType !== 'changed_symbol')
        .map((n) => n.filePath);
      expect(callerFiles).toContain('packages/app/src/checkout.ts');

      const apiRisk = report.risks.find((r) => r.ruleId === 'DS-API-001');
      expect(apiRisk?.severity).toBe('critical');
      const checkoutCaller = (apiRisk?.evidence.affectedCallers ?? []).find(
        (c) => c.filePath === 'packages/app/src/checkout.ts',
      );
      expect(checkoutCaller).toBeDefined();
      expect(checkoutCaller?.confidence).toBe('verified');
      expect(checkoutCaller?.updatedInDiff).toBe(false);
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });

  it('Go go.mod 跨包消歧：billing/calc.go 签名变更命中 checkout/run.go 并过滤 other/run.go 跨包同名调用', async () => {
    const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-go-mod-'));
    try {
      await runGit(repoDir, ['init', '-b', 'main']);
      await runGit(repoDir, ['config', 'user.name', 'Test']);
      await runGit(repoDir, ['config', 'user.email', 'test@local']);

      await mkdir(join(repoDir, 'billing'), { recursive: true });
      await mkdir(join(repoDir, 'checkout'), { recursive: true });
      await mkdir(join(repoDir, 'legacy'), { recursive: true });
      await mkdir(join(repoDir, 'other'), { recursive: true });

      await writeFile(join(repoDir, 'go.mod'), 'module example.com/shop\n\ngo 1.22\n', 'utf8');
      await writeFile(
        join(repoDir, 'billing', 'calc.go'),
        'package billing\n\nfunc ComputeTax(amount int) int {\n\treturn amount / 10\n}\n',
        'utf8',
      );
      await writeFile(
        join(repoDir, 'legacy', 'calc.go'),
        'package legacy\n\nfunc ComputeTax(amount int) int {\n\treturn amount / 20\n}\n',
        'utf8',
      );
      await writeFile(
        join(repoDir, 'checkout', 'run.go'),
        [
          'package checkout',
          '',
          'import "example.com/shop/billing"',
          '',
          'func RunCheckout(amount int) int {',
          '\treturn billing.ComputeTax(amount)',
          '}',
          '',
        ].join('\n'),
        'utf8',
      );
      await writeFile(
        join(repoDir, 'other', 'run.go'),
        [
          'package other',
          '',
          'import "example.com/shop/legacy"',
          '',
          'func RunOther(amount int) int {',
          '\treturn legacy.ComputeTax(amount)',
          '}',
          '',
        ].join('\n'),
        'utf8',
      );

      await runGit(repoDir, ['add', '-A']);
      await runGit(repoDir, ['commit', '-m', 'chore: baseline']);

      await writeFile(
        join(repoDir, 'billing', 'calc.go'),
        'package billing\n\nfunc ComputeTax(amount int, rate int) int {\n\treturn (amount * rate) / 100\n}\n',
        'utf8',
      );

      const report = await analyzeRepository({
        cwd: repoDir,
        target: { mode: 'working' },
        registry: createDefaultRegistry(),
      });

      const callerFiles = report.blastRadius.nodes
        .filter((n) => n.nodeType !== 'changed_symbol')
        .map((n) => n.filePath);

      expect(callerFiles).toContain('checkout/run.go');
      expect(callerFiles).not.toContain('other/run.go');

      const apiRisk = report.risks.find((r) => r.ruleId === 'DS-API-001');
      expect(apiRisk?.severity).toBe('critical');
      const affectedCallers = apiRisk?.evidence.affectedCallers ?? [];
      const checkoutCaller = affectedCallers.find((c) => c.filePath === 'checkout/run.go');
      expect(checkoutCaller).toBeDefined();
      expect(checkoutCaller?.confidence).toBe('verified');
      expect(affectedCallers.some((c) => c.filePath === 'other/run.go')).toBe(false);
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });

  it('磁盘 AST 缓存端到端验证：生成 .git/diffsonar-ast-cache.json、不污染 git status 且两次结果一致', async () => {
    const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-disk-cache-'));
    try {
      await runGit(repoDir, ['init', '-b', 'main']);
      await runGit(repoDir, ['config', 'user.name', 'Test']);
      await runGit(repoDir, ['config', 'user.email', 'test@local']);

      await mkdir(join(repoDir, 'src'), { recursive: true });

      await writeFile(
        join(repoDir, 'src', 'pricing.ts'),
        'export function calculatePrice(base: number): number {\n  return base * 1.1;\n}\n',
        'utf8',
      );
      await writeFile(
        join(repoDir, 'src', 'invoice.ts'),
        "import { calculatePrice } from './pricing.js';\nexport const invoiceTotal = () => calculatePrice(200);\n",
        'utf8',
      );

      await runGit(repoDir, ['add', '-A']);
      await runGit(repoDir, ['commit', '-m', 'chore: baseline']);

      await writeFile(
        join(repoDir, 'src', 'pricing.ts'),
        'export function calculatePrice(base: number, taxRate: number): number {\n  return base * (1 + taxRate);\n}\n',
        'utf8',
      );

      const registry = createDefaultRegistry();
      const firstReport = await analyzeRepository({
        cwd: repoDir,
        target: { mode: 'working' },
        registry,
      });

      const cacheRaw = await readFile(join(repoDir, '.git', 'diffsonar-ast-cache.json'), 'utf8');
      const cacheJson = JSON.parse(cacheRaw) as {
        schemaVersion: number;
        entries: Record<string, unknown>;
      };
      expect(cacheJson.schemaVersion).toBe(1);
      expect(Object.keys(cacheJson.entries)).toContain('src/invoice.ts');

      const statusResult = await runGit(repoDir, ['status', '--short']);
      const statusLines = statusResult.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      expect(statusLines).toEqual(['M src/pricing.ts']);

      const secondReport = await analyzeRepository({
        cwd: repoDir,
        target: { mode: 'working' },
        registry,
      });

      expect(secondReport.blastRadius).toEqual(firstReport.blastRadius);
      expect(secondReport.risks).toEqual(firstReport.risks);
      expect(secondReport.files).toEqual(firstReport.files);
      expect(secondReport.readingGroups).toEqual(firstReport.readingGroups);
    } finally {
      await rm(repoDir, { recursive: true, force: true });
    }
  });
});
