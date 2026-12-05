import { type BlastRadiusResult, computeBlastRadius } from './blast/indexer.js';
import {
  type DiffSonarConfig,
  isPathIgnoredByConfig,
  loadDiffSonarConfig,
  matchesGlobPattern,
  resolveEffectiveRuleSetting,
} from './config/loader.js';
import {
  type BlastRadiusGraph,
  type DiffTarget,
  type FileSemanticDiff,
  type RawFileDiff,
  REVIEW_REPORT_SCHEMA_VERSION,
  type ReviewReport,
  type RiskFinding,
  type RiskSeverity,
} from './contracts/review-report.js';
import { collectRawDiffs, resolveRepoRoot } from './git/adapter.js';
import { extractHunkLineStats } from './git/diff-parser.js';
import { type ParsedDocument, TreeSitterRuntime } from './parser/tree-sitter.js';
import type { LanguageRegistry } from './plugin/types.js';
import { evaluateCrossFileContractRules } from './rules/contract-rules.js';
import {
  DEFAULT_PHASE1_RULES,
  evaluateFileRisks,
  isFindingSuppressedByComment,
  sortRiskFindings,
} from './rules/engine.js';
import { createFinding, type RiskRule } from './rules/types.js';
import { buildSemanticFileDiff } from './semantic/differ.js';
import { buildReadingOrder } from './semantic/reading-order.js';

export interface AnalyzeRawDiffsOptions {
  repoRoot: string;
  target: DiffTarget;
  rawFiles: readonly RawFileDiff[];
  registry: LanguageRegistry;
  runtime?: TreeSitterRuntime;
  rules?: readonly RiskRule[];
  /** 可选项目配置；未传时使用默认行为 */
  config?: DiffSonarConfig;
  /** 是否执行依赖真实 Git 仓库的局部影响面反查（纯内存单测默认关闭） */
  enableBlastRadius?: boolean;
}

export interface AnalyzeRepositoryOptions {
  cwd: string;
  target: DiffTarget;
  registry: LanguageRegistry;
  runtime?: TreeSitterRuntime;
  rules?: readonly RiskRule[];
  config?: DiffSonarConfig;
  /** 默认开启局部影响面反查，可在配置或参数中关闭 */
  enableBlastRadius?: boolean;
}

/**
 * 按 .diffsonarrc.json 中的 rules 覆写规则：
 * - "off"：过滤掉对应规则的告警，并同步清理 SemanticUnit 上的 riskIds 引用
 * - 严重级别字符串：覆写对应告警的 severity
 */
function applyRuleOverrides(
  risks: readonly RiskFinding[],
  files: readonly FileSemanticDiff[],
  config: DiffSonarConfig,
): RiskFinding[] {
  const hasGlobal = Boolean(config.rules && Object.keys(config.rules).length > 0);
  const hasOverrides = Boolean(config.overrides && config.overrides.length > 0);
  if (!hasGlobal && !hasOverrides) {
    return [...risks];
  }

  const kept: RiskFinding[] = [];
  const removedIds = new Set<string>();

  for (const risk of risks) {
    const override = resolveEffectiveRuleSetting(risk.filePath, risk.ruleId, config);
    if (override === 'off') {
      removedIds.add(risk.id);
      continue;
    }
    if (override) {
      kept.push({ ...risk, severity: override });
    } else {
      kept.push(risk);
    }
  }

  if (removedIds.size > 0) {
    for (const file of files) {
      for (const unit of file.units) {
        if (unit.riskIds.length > 0) {
          unit.riskIds = unit.riskIds.filter((id) => !removedIds.has(id));
        }
      }
    }
  }

  return kept;
}

/**
 * 纯内存分析入口：依次执行 AST 解析、语义 Diff、噪音折叠、单文件风险规则、
 * （可选）局部影响面反查与跨文件规则、配置覆写及人类阅读顺序编排。
 */
export async function analyzeRawDiffs(options: AnalyzeRawDiffsOptions): Promise<ReviewReport> {
  const startedAt = performance.now();
  const ownsRuntime = !options.runtime;
  const runtime = options.runtime ?? new TreeSitterRuntime();
  const rules = options.rules ?? DEFAULT_PHASE1_RULES;
  const config = options.config ?? {};

  const files: FileSemanticDiff[] = [];
  const allRisks: RiskFinding[] = [];
  const afterContentByFile = new Map<string, string>();
  let blastRadius: BlastRadiusGraph = { nodes: [], edges: [], truncated: false };

  try {
    // 1. 逐文件解析 AST、计算语义单元并运行单文件确定性规则
    for (const rawFile of options.rawFiles) {
      if (rawFile.isBinary) {
        continue;
      }
      if (isPathIgnoredByConfig(rawFile.filePath, config)) {
        continue;
      }

      const plugin = options.registry.resolveForFile(rawFile.filePath);
      const isTestFile = plugin?.isTestFile(rawFile.filePath) ?? false;
      const lineStats = extractHunkLineStats(rawFile.hunks);

      let beforeDoc: ParsedDocument | undefined;
      let afterDoc: ParsedDocument | undefined;

      try {
        if (plugin && rawFile.beforeContent !== undefined) {
          beforeDoc = await runtime.parse(plugin, rawFile.beforeContent);
        }
        if (plugin && rawFile.afterContent !== undefined) {
          afterDoc = await runtime.parse(plugin, rawFile.afterContent);
        }

        const semantic = buildSemanticFileDiff(rawFile, plugin, beforeDoc, afterDoc);
        const fileRisks = evaluateFileRisks(
          {
            rawFile,
            plugin,
            isTestFile,
            lineStats,
            beforeDoc,
            afterDoc,
            beforeSymbols: semantic.beforeSymbols,
            afterSymbols: semantic.afterSymbols,
            beforeExports: semantic.beforeExports,
            afterExports: semantic.afterExports,
          },
          semantic.fileDiff,
          rules,
        );

        if (rawFile.afterContent !== undefined) {
          afterContentByFile.set(rawFile.filePath, rawFile.afterContent);
        }

        // 追加配置中用户自定义的敏感边界路径检查（DS-SEC-002）
        if (config.sensitivePaths && config.sensitivePaths.length > 0) {
          const normalizedPath = rawFile.filePath.replace(/\\/g, '/');
          for (const customPath of config.sensitivePaths) {
            const pattern = customPath.replace(/\\/g, '/').trim();
            if (pattern && matchesGlobPattern(normalizedPath, pattern)) {
              const firstLine = Math.max(1, rawFile.hunks[0]?.newStart ?? 1);
              if (
                !isFindingSuppressedByComment(
                  rawFile.afterContent,
                  [firstLine, firstLine],
                  'DS-SEC-002',
                )
              ) {
                const customRisk = createFinding({
                  ruleId: 'DS-SEC-002',
                  severity: 'medium',
                  category: 'security',
                  title: `命中自定义敏感边界路径 (${pattern})`,
                  summary: `文件 "${normalizedPath}" 命中 .diffsonarrc.json 中配置的敏感路径 "${pattern}"。`,
                  filePath: rawFile.filePath,
                  lineRange: [firstLine, firstLine],
                  suggestedFixPrompt: `确认对自定义敏感路径文件 ${normalizedPath} 的修改符合预期。`,
                });
                fileRisks.push(customRisk);
              }
              break;
            }
          }
        }

        files.push(semantic.fileDiff);
        allRisks.push(...fileRisks);
      } finally {
        beforeDoc?.dispose();
        afterDoc?.dispose();
      }
    }

    // 2. 局部影响面反查与跨文件契约规则（DS-API-001 / DS-API-003）
    const shouldRunBlast =
      options.enableBlastRadius === true && config.blastRadius?.enabled !== false;

    if (shouldRunBlast && files.length > 0) {
      const blastResult: BlastRadiusResult = await computeBlastRadius({
        repoRoot: options.repoRoot,
        files,
        registry: options.registry,
        runtime,
        maxCandidateFiles: config.blastRadius?.maxCandidateFiles,
      });
      blastRadius = blastResult.graph;

      const crossFileRisks = evaluateCrossFileContractRules(
        files,
        blastResult.callersBySymbolKey,
        options.registry,
      ).filter(
        (risk) =>
          !isFindingSuppressedByComment(
            afterContentByFile.get(risk.filePath),
            risk.lineRange,
            risk.ruleId,
          ),
      );
      allRisks.push(...crossFileRisks);
    }
  } finally {
    if (ownsRuntime) {
      runtime.dispose();
    }
  }

  // 3. 应用 .diffsonarrc.json 规则覆写并生成最终阅读顺序
  const effectiveRisks = applyRuleOverrides(allRisks, files, config);
  const sortedRisks = sortRiskFindings(effectiveRisks);
  const readingGroups = buildReadingOrder(files, sortedRisks, options.registry);

  let totalAddedLines = 0;
  let totalDeletedLines = 0;
  let noiseLinesFolded = 0;
  for (const file of files) {
    totalAddedLines += file.addedLines;
    totalDeletedLines += file.deletedLines;
    noiseLinesFolded += file.noiseLines;
  }

  const totalChangedLines = totalAddedLines + totalDeletedLines;
  const noiseReductionRatio =
    totalChangedLines > 0 ? Math.round((noiseLinesFolded / totalChangedLines) * 1000) / 1000 : 0;

  const riskCounts: Record<RiskSeverity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    info: 0,
  };
  for (const risk of sortedRisks) {
    riskCounts[risk.severity] += 1;
  }

  const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;

  return {
    schemaVersion: REVIEW_REPORT_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    repoRoot: options.repoRoot.replace(/\\/g, '/'),
    target: options.target,
    metrics: {
      durationMs,
      filesChanged: files.length,
      totalAddedLines,
      totalDeletedLines,
      noiseLinesFolded,
      noiseReductionRatio,
      riskCounts,
    },
    risks: sortedRisks,
    readingGroups,
    files,
    blastRadius,
  };
}

/**
 * 完整仓库分析入口：定位 Git 根目录、读取 .diffsonarrc.json、拉取 Diff，
 * 并默认开启局部 Blast Radius 反查，输出标准 ReviewReport v1。
 */
export async function analyzeRepository(options: AnalyzeRepositoryOptions): Promise<ReviewReport> {
  const repoRoot = await resolveRepoRoot(options.cwd);
  const config = options.config ?? (await loadDiffSonarConfig(repoRoot));
  const rawFiles = await collectRawDiffs(repoRoot, options.target);

  return analyzeRawDiffs({
    repoRoot,
    target: options.target,
    rawFiles,
    registry: options.registry,
    runtime: options.runtime,
    rules: options.rules,
    config,
    enableBlastRadius: options.enableBlastRadius ?? true,
  });
}
