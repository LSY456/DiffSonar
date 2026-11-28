import type {
  CallerRef,
  FileSemanticDiff,
  LineRange,
  RiskFinding,
} from '../contracts/review-report.js';
import type { LanguageRegistry } from '../plugin/types.js';
import { createFinding } from './types.js';

/** 触发 DS-API-003 缺少测试提醒的最小核心改动行数阈值 */
const MIN_CORE_LINES_FOR_TEST_WARNING = 15;

/**
 * 评估依赖全仓 Blast Radius 信息的跨文件契约风险规则：
 * - DS-API-001：导出符号签名破坏性变更且存在未同步更新的下游调用方（critical）
 * - DS-API-003：核心逻辑大幅修改但本次 Diff 中关联测试零变更（info）
 */
export function evaluateCrossFileContractRules(
  files: readonly FileSemanticDiff[],
  callersBySymbolKey: ReadonlyMap<string, CallerRef[]>,
  registry: LanguageRegistry,
): RiskFinding[] {
  const findings: RiskFinding[] = [];

  // 统计本次 Diff 中是否包含任意测试文件变动
  let hasAnyTestFileChanged = false;
  for (const file of files) {
    const plugin = registry.resolveForFile(file.filePath);
    if (plugin?.isTestFile(file.filePath)) {
      hasAnyTestFileChanged = true;
      break;
    }
  }

  for (const file of files) {
    const plugin = registry.resolveForFile(file.filePath);
    const isTestFile = plugin?.isTestFile(file.filePath) ?? false;
    if (isTestFile || !plugin) {
      continue;
    }

    // 规则 DS-API-001：导出符号改签名/删除，但下游存在未更新的调用方
    for (const unit of file.units) {
      if (!unit.exported) {
        continue;
      }
      if (unit.changeKind !== 'signature_changed' && unit.changeKind !== 'deleted') {
        continue;
      }

      const symbolKey = `${file.filePath}::${unit.name}`;
      const allCallers = callersBySymbolKey.get(symbolKey) ?? [];
      const staleCallers = allCallers.filter((c) => !c.updatedInDiff);

      if (staleCallers.length === 0) {
        continue;
      }

      const range: LineRange = unit.afterRange ?? unit.beforeRange ?? [1, 1];
      const callerListPreview = staleCallers
        .slice(0, 5)
        .map((c) => `${c.filePath}:${c.line}`)
        .join(', ');

      const finding = createFinding({
        ruleId: 'DS-API-001',
        severity: 'critical',
        category: 'contract',
        title: `导出符号 "${unit.name}" 签名变更，波及 ${staleCallers.length} 处未更新调用方`,
        summary: `公共导出 "${unit.name}" 发生 ${unit.changeKind}，但以下调用方未在本次 Diff 中同步更新：${callerListPreview}`,
        filePath: file.filePath,
        symbolName: unit.name,
        lineRange: range,
        evidence: {
          affectedCallers: staleCallers,
        },
        suggestedFixPrompt: `检查并同步更新 "${unit.name}" 的 ${staleCallers.length} 处下游调用方（${callerListPreview}），避免签名不兼容导致运行时或编译失败。`,
      });

      findings.push(finding);
      if (!unit.riskIds.includes(finding.id)) {
        unit.riskIds.push(finding.id);
      }
    }

    // 规则 DS-API-003：核心逻辑大幅修改，但关联测试文件没有任何更新
    const coreLinesChanged = file.addedLines + file.deletedLines - file.noiseLines;
    if (hasAnyTestFileChanged || coreLinesChanged < MIN_CORE_LINES_FOR_TEST_WARNING) {
      continue;
    }

    const primaryCoreUnit = file.units.find(
      (u) => !u.isNoise && (u.changeKind === 'logic_modified' || u.changeKind === 'added'),
    );
    if (!primaryCoreUnit) {
      continue;
    }

    const symbolKey = `${file.filePath}::${primaryCoreUnit.name}`;
    const testCallers = (callersBySymbolKey.get(symbolKey) ?? []).filter(
      (c) => c.edgeType === 'tests',
    );
    const range: LineRange = primaryCoreUnit.afterRange ?? primaryCoreUnit.beforeRange ?? [1, 1];

    const finding = createFinding({
      ruleId: 'DS-API-003',
      severity: 'info',
      category: 'contract',
      title: `核心文件 ${file.filePath} 变更 ${coreLinesChanged} 行，但未同步更新测试`,
      summary:
        testCallers.length > 0
          ? `关联测试文件（${testCallers.map((t) => t.filePath).join(', ')}）未在本次变更中更新，请确认已运行并补充回归用例。`
          : `本次变更修改了 ${coreLinesChanged} 行核心代码，但未包含任何测试文件改动。`,
      filePath: file.filePath,
      symbolName: primaryCoreUnit.name,
      lineRange: range,
      evidence: {
        affectedCallers: testCallers.length > 0 ? testCallers : undefined,
      },
      suggestedFixPrompt: `为 ${file.filePath} 中新增或修改的核心逻辑（如 ${primaryCoreUnit.name}）补充单元测试覆盖。`,
    });

    findings.push(finding);
    if (!primaryCoreUnit.riskIds.includes(finding.id)) {
      primaryCoreUnit.riskIds.push(finding.id);
    }
  }

  return findings;
}
