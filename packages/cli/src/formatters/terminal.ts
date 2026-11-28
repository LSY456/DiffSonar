import type { ReviewReport, RiskFinding, RiskSeverity, SemanticUnit } from '@diffsonar/core';

interface Palette {
  bold(s: string): string;
  dim(s: string): string;
  red(s: string): string;
  yellow(s: string): string;
  blue(s: string): string;
  green(s: string): string;
  cyan(s: string): string;
}

function createPalette(useColor: boolean): Palette {
  const wrap = (code: string) => (s: string) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : s);
  return {
    bold: wrap('1'),
    dim: wrap('2'),
    red: wrap('31'),
    yellow: wrap('33'),
    blue: wrap('34'),
    green: wrap('32'),
    cyan: wrap('36'),
  };
}

function formatSeverityBadge(severity: RiskSeverity, p: Palette): string {
  switch (severity) {
    case 'critical':
      return p.bold(p.red('[CRITICAL]'));
    case 'high':
      return p.red('[HIGH]    ');
    case 'medium':
      return p.yellow('[MEDIUM]  ');
    case 'info':
      return p.blue('[INFO]    ');
  }
}

function formatRiskItem(risk: RiskFinding, p: Palette): string[] {
  const location = `${risk.filePath}:${risk.lineRange[0]}`;
  const out = [
    `  ${formatSeverityBadge(risk.severity, p)} ${p.bold(risk.ruleId)} ${p.cyan(location)} — ${risk.title}`,
    `             ${p.dim(risk.summary)}`,
  ];
  if (risk.evidence.afterSnippet) {
    const firstLine = risk.evidence.afterSnippet.split('\n')[0]?.trim();
    if (firstLine) {
      out.push(`             ${p.dim(`> ${firstLine.slice(0, 100)}`)}`);
    }
  }
  if (risk.evidence.affectedCallers && risk.evidence.affectedCallers.length > 0) {
    const callersPreview = risk.evidence.affectedCallers
      .slice(0, 5)
      .map((c) => `${c.filePath}:${c.line}`)
      .join(', ');
    out.push(`             ${p.yellow(`Callers: ${callersPreview}`)}`);
  }
  return out;
}

export function formatTerminalReport(
  report: ReviewReport,
  options: { useColor?: boolean } = {},
): string {
  const useColor = options.useColor ?? (process.stdout.isTTY === true && !process.env.NO_COLOR);
  const p = createPalette(useColor);
  const { metrics } = report;

  if (metrics.filesChanged === 0) {
    return `${p.green('✓')} ${p.bold('DiffSonar')}: No changes detected (${report.target.mode} mode).\n`;
  }

  const lines: string[] = [];
  const totalChanged = metrics.totalAddedLines + metrics.totalDeletedLines;
  const noisePct = Math.round(metrics.noiseReductionRatio * 100);
  const coreLines = Math.max(0, totalChanged - metrics.noiseLinesFolded);

  lines.push(
    `${p.bold('DiffSonar')} ${p.dim(`(${report.target.mode} | ${metrics.durationMs}ms)`)}`,
  );
  lines.push(
    `  Files: ${p.bold(String(metrics.filesChanged))}  |  Lines: ${p.green(`+${metrics.totalAddedLines}`)} ${p.red(`-${metrics.totalDeletedLines}`)}  |  Noise folded: ${p.cyan(`${noisePct}%`)} (${totalChanged} -> ${coreLines} core lines)`,
  );

  const { critical, high, medium, info } = metrics.riskCounts;
  const totalRisks = critical + high + medium + info;
  const riskBar = [
    critical > 0 ? p.bold(p.red(`CRITICAL ${critical}`)) : p.dim('CRITICAL 0'),
    high > 0 ? p.red(`HIGH ${high}`) : p.dim('HIGH 0'),
    medium > 0 ? p.yellow(`MEDIUM ${medium}`) : p.dim('MEDIUM 0'),
    info > 0 ? p.blue(`INFO ${info}`) : p.dim('INFO 0'),
  ].join('  |  ');

  lines.push(`  Risks: ${riskBar}`);
  lines.push('');

  if (totalRisks === 0) {
    lines.push(
      `${p.green('✓')} No AI risk signals detected across ${metrics.filesChanged} changed file(s).`,
    );
  } else {
    lines.push(p.bold(`AI Risk Radar (${totalRisks})`));
    for (const risk of report.risks) {
      lines.push(...formatRiskItem(risk, p));
    }
  }

  // 局部影响面摘要（Blast Radius）
  if (report.blastRadius.nodes.length > 0) {
    const changedNodes = report.blastRadius.nodes.filter((n) => n.nodeType === 'changed_symbol');
    const staleCallers = report.blastRadius.nodes.filter(
      (n) => n.nodeType === 'impacted_caller' && !n.updatedInDiff,
    );
    const testCallers = report.blastRadius.nodes.filter((n) => n.nodeType === 'test_caller');
    lines.push('');
    lines.push(
      `${p.bold('Blast Radius Impact')} ${p.dim(`(${changedNodes.length} changed symbol(s) -> ${report.blastRadius.edges.length} reference(s), ${staleCallers.length} un-updated caller(s), ${testCallers.length} test(s))`)}`,
    );
    for (const caller of staleCallers.slice(0, 6)) {
      lines.push(
        `  ${p.yellow('!')} Un-updated caller: ${p.cyan(`${caller.filePath}:${caller.line}`)}`,
      );
    }
  }

  // Reading Order Summary
  if (report.readingGroups.length > 0) {
    const unitMap = new Map<string, SemanticUnit>();
    for (const file of report.files) {
      for (const unit of file.units) {
        unitMap.set(unit.id, unit);
      }
    }

    lines.push('');
    lines.push(p.bold('Recommended Reading Order'));
    for (const [idx, group] of report.readingGroups.entries()) {
      const collapsedHint = group.defaultCollapsed ? p.dim(' [collapsed by default]') : '';
      lines.push(`  ${idx + 1}. ${p.bold(group.title)} (${group.unitIds.length})${collapsedHint}`);
      if (!group.defaultCollapsed) {
        for (const unitId of group.unitIds.slice(0, 8)) {
          const unit = unitMap.get(unitId);
          if (!unit) {
            continue;
          }
          const line = unit.afterRange?.[0] ?? unit.beforeRange?.[0] ?? 1;
          lines.push(
            `     - [${unit.changeKind}] ${p.cyan(`${unit.filePath}:${line}`)} ${unit.kind} ${p.bold(unit.name)}`,
          );
        }
        if (group.unitIds.length > 8) {
          lines.push(`     ${p.dim(`... and ${group.unitIds.length - 8} more unit(s)`)}`);
        }
      }
    }
  }

  return `${lines.join('\n')}\n`;
}
