import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runGit } from '@diffsonar/core';
import { addReviewComment } from '../session/store.js';

export interface DemoSandbox {
  readonly repoDir: string;
  cleanup(): Promise<void>;
}

/**
 * 创建内置演示沙盒仓库（用于 `diffsonar ui --demo`）：
 * 预置真实 AI 重构典型场景——破坏性导出签名 + 未更新下游调用方、空 catch 吞异常、
 * any 类型逃逸、测试删断言与 .skip、以及 90% 纯格式噪音折叠，方便 10 秒零配置体验全功能。
 */
export async function createDemoSandboxRepo(): Promise<DemoSandbox> {
  const repoDir = await mkdtemp(join(tmpdir(), 'diffsonar-demo-'));
  await mkdir(join(repoDir, 'src'), { recursive: true });
  await mkdir(join(repoDir, 'tests'), { recursive: true });

  await runGit(repoDir, ['init', '-b', 'main']);
  await runGit(repoDir, ['config', 'user.name', 'DiffSonar Demo']);
  await runGit(repoDir, ['config', 'user.email', 'demo@diffsonar.local']);

  await writeFile(
    join(repoDir, 'src', 'billing.ts'),
    [
      'export interface InvoiceItem {',
      '  sku: string;',
      '  price: number;',
      '  qty: number;',
      '}',
      '',
      'export function calculateTotal(items: InvoiceItem[], taxRate: number): number {',
      '  if (taxRate < 0) {',
      '    throw new Error("taxRate must be non-negative");',
      '  }',
      '  const subtotal = items.reduce((sum, item) => sum + item.price * item.qty, 0);',
      '  return Math.round(subtotal * (1 + taxRate) * 100) / 100;',
      '}',
      '',
      'export function syncLedger(orderId: string): boolean {',
      '  if (!orderId) {',
      '    throw new Error("orderId is required");',
      '  }',
      '  return orderId.startsWith("ORD-");',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  await writeFile(
    join(repoDir, 'src', 'checkout.ts'),
    [
      "import { calculateTotal, type InvoiceItem } from './billing.js';",
      '',
      'export function createCheckoutQuote(items: InvoiceItem[]): number {',
      '  const total = calculateTotal(items, 0.08);',
      '  return total;',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  await writeFile(
    join(repoDir, 'src', 'utils.ts'),
    [
      'export function formatMoney(amount: number): string {',
      '  return `$${amount.toFixed(2)}`;',
      '}',
      '',
      'export function clampRate(rate: number): number {',
      '  if (rate < 0) return 0;',
      '  if (rate > 1) return 1;',
      '  return rate;',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  await writeFile(
    join(repoDir, 'tests', 'billing.test.ts'),
    [
      "import { calculateTotal } from '../src/billing.js';",
      '',
      "it('calculates invoice total with tax', () => {",
      "  const total = calculateTotal([{ sku: 'A1', price: 100, qty: 2 }], 0.1);",
      '  expect(total).toBe(220);',
      '  expect(total).toBeGreaterThan(0);',
      '});',
      '',
      "it('rejects negative tax rates', () => {",
      "  expect(() => calculateTotal([{ sku: 'A1', price: 10, qty: 1 }], -0.5)).toThrow();",
      '});',
      '',
    ].join('\n'),
    'utf8',
  );

  await runGit(repoDir, ['add', '-A']);
  await runGit(repoDir, ['commit', '-m', 'chore: initial billing baseline']);

  // 模拟 AI Agent 一次典型的“提速但埋雷”改动
  await writeFile(
    join(repoDir, 'src', 'billing.ts'),
    [
      'export interface InvoiceItem {',
      '  sku: string;',
      '  price: number;',
      '  qty: number;',
      '}',
      '',
      'export function calculateTotal(items: InvoiceItem[], taxRate: number, currency: string): number {',
      '  const subtotal = items.reduce((sum, item) => sum + item.price * item.qty, 0);',
      '  const meta = currency as any;',
      '  if (!meta) return subtotal;',
      '  return Math.round(subtotal * (1 + taxRate) * 100) / 100;',
      '}',
      '',
      'export function syncLedger(orderId: string): boolean {',
      '  try {',
      '    return orderId.startsWith("ORD-");',
      '  } catch (err) {}',
      '  return false;',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  // 纯格式噪音改动（演示 AST 语义降噪折叠）
  await writeFile(
    join(repoDir, 'src', 'utils.ts'),
    [
      'export function formatMoney(amount: number): string {',
      '  return `$${amount.toFixed(2)}`;',
      '}',
      '',
      '',
      'export function clampRate(rate: number): number {',
      '  if (rate < 0) {',
      '    return 0;',
      '  }',
      '  if (rate > 1) {',
      '    return 1;',
      '  }',
      '  return rate;',
      '}',
      '',
    ].join('\n'),
    'utf8',
  );

  // 测试偷偷跳过并删断言
  await writeFile(
    join(repoDir, 'tests', 'billing.test.ts'),
    [
      "import { calculateTotal } from '../src/billing.js';",
      '',
      "it('calculates invoice total with tax', () => {",
      "  const total = calculateTotal([{ sku: 'A1', price: 100, qty: 2 }], 0.1, 'USD');",
      '  expect(total).toBe(220);',
      '});',
      '',
      "it.skip('rejects negative tax rates', () => {",
      "  expect(() => calculateTotal([{ sku: 'A1', price: 10, qty: 1 }], -0.5, 'USD')).toThrow();",
      '});',
      '',
    ].join('\n'),
    'utf8',
  );

  await addReviewComment(repoDir, {
    filePath: 'src/billing.ts',
    line: 17,
    symbolName: 'syncLedger',
    ruleId: 'DS-ERR-001',
    body: '不要静默吞掉 syncLedger 的异常，请显式记录并重新抛出或返回结构化错误。',
  });

  return {
    repoDir,
    async cleanup(): Promise<void> {
      await rm(repoDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}
