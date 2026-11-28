import type {
  FileSemanticDiff,
  ReadingGroup,
  ReadingGroupKind,
  RiskFinding,
  RiskSeverity,
  SemanticUnit,
} from '../contracts/review-report.js';
import type { LanguageRegistry } from '../plugin/types.js';

const SEVERITY_WEIGHT: Record<RiskSeverity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  info: 1,
};

const CONFIG_DEP_PATTERN =
  /(^|\/)(package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock|pyproject\.toml|requirements.*\.txt|Dockerfile.*|Makefile|tsconfig.*\.json|biome\.json|\.github\/workflows\/.*)$/i;

const DOCS_FILE_PATTERN = /(^|\/)(docs\/.*|.*\.(md|mdx|rst|txt)|LICENSE|CHANGELOG.*)$/i;

function isConfigOrDepFile(filePath: string): boolean {
  return CONFIG_DEP_PATTERN.test(filePath.replace(/\\/g, '/'));
}

function isDocsFile(filePath: string): boolean {
  return DOCS_FILE_PATTERN.test(filePath.replace(/\\/g, '/'));
}

function maxSeverityWeight(unit: SemanticUnit, riskById: Map<string, RiskFinding>): number {
  let max = 0;
  for (const id of unit.riskIds) {
    const risk = riskById.get(id);
    if (risk) {
      max = Math.max(max, SEVERITY_WEIGHT[risk.severity]);
    }
  }
  return max;
}

/**
 * Organizes all semantic units into deterministic human review order (RFC-001 Stage 6):
 * Risks -> Contracts/Exports -> Core Logic -> Tests -> Config/Deps -> Collapsed Noise.
 */
export function buildReadingOrder(
  files: readonly FileSemanticDiff[],
  risks: readonly RiskFinding[],
  registry: LanguageRegistry,
): ReadingGroup[] {
  const riskById = new Map(risks.map((r) => [r.id, r]));

  const buckets: Record<ReadingGroupKind, SemanticUnit[]> = {
    risks: [],
    contracts: [],
    core_logic: [],
    tests: [],
    docs: [],
    config_deps: [],
    collapsed_noise: [],
  };

  for (const file of files) {
    const plugin = registry.resolveForFile(file.filePath);
    const isTest = plugin?.isTestFile(file.filePath) ?? false;
    const isConfig = isConfigOrDepFile(file.filePath);
    const isDoc = isDocsFile(file.filePath);

    for (const unit of file.units) {
      const severity = maxSeverityWeight(unit, riskById);
      if (severity >= SEVERITY_WEIGHT.high) {
        buckets.risks.push(unit);
      } else if (unit.isNoise) {
        buckets.collapsed_noise.push(unit);
      } else if (isConfig) {
        buckets.config_deps.push(unit);
      } else if (isDoc) {
        buckets.docs.push(unit);
      } else if (isTest) {
        buckets.tests.push(unit);
      } else if (
        unit.changeKind === 'signature_changed' ||
        unit.kind === 'interface' ||
        unit.kind === 'type' ||
        (unit.exported && unit.changeKind === 'deleted')
      ) {
        buckets.contracts.push(unit);
      } else {
        buckets.core_logic.push(unit);
      }
    }
  }

  // Sort risks by highest severity descending
  buckets.risks.sort((a, b) => maxSeverityWeight(b, riskById) - maxSeverityWeight(a, riskById));

  // Sort core logic: exported symbols first, then by number of hunks descending
  buckets.core_logic.sort((a, b) => {
    if (a.exported !== b.exported) {
      return a.exported ? -1 : 1;
    }
    return b.hunkIds.length - a.hunkIds.length;
  });

  const groupMeta: Array<{ kind: ReadingGroupKind; title: string; defaultCollapsed: boolean }> = [
    { kind: 'risks', title: 'High-Priority AI Risks', defaultCollapsed: false },
    { kind: 'contracts', title: 'Public Contracts & Signatures', defaultCollapsed: false },
    { kind: 'core_logic', title: 'Core Logic Changes', defaultCollapsed: false },
    { kind: 'tests', title: 'Tests', defaultCollapsed: false },
    { kind: 'docs', title: 'Documentation', defaultCollapsed: false },
    { kind: 'config_deps', title: 'Config & Dependencies', defaultCollapsed: false },
    {
      kind: 'collapsed_noise',
      title: 'Collapsed Noise (Formatting / Imports / Moved)',
      defaultCollapsed: true,
    },
  ];

  const groups: ReadingGroup[] = [];
  for (const meta of groupMeta) {
    const items = buckets[meta.kind];
    if (items.length === 0) {
      continue;
    }
    groups.push({
      id: `group_${meta.kind}`,
      kind: meta.kind,
      title: meta.title,
      unitIds: items.map((u) => u.id),
      defaultCollapsed: meta.defaultCollapsed,
    });
  }

  return groups;
}
