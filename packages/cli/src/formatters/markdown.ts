import type { BlastRadiusNode, ReviewReport, RiskFinding, RiskSeverity } from '@diffsonar/core';

export const MARKDOWN_COMMENT_MARKER = '<!-- diffsonar-review-comment -->';

/** 转义 Markdown 表格单元格中的管道符与换行符，防止破坏表格结构 */
function escapeTableCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

/** 格式化风险严重级别标签 */
function formatSeverityLabel(severity: RiskSeverity): string {
  if (severity === 'critical') {
    return 'CRITICAL';
  }
  if (severity === 'high') {
    return 'HIGH';
  }
  if (severity === 'medium') {
    return 'MEDIUM';
  }
  return 'INFO';
}

/** 根据风险计数生成整体风险状态描述 */
function getRiskStatus(report: ReviewReport): string {
  const { critical, high, medium, info } = report.metrics.riskCounts;
  if (critical > 0) {
    return 'Critical Risks Detected';
  }
  if (high > 0) {
    return 'High Risks Detected';
  }
  if (medium > 0) {
    return 'Medium Risks Detected';
  }
  if (info > 0) {
    return 'Info Findings Only';
  }
  return 'Clean';
}

/** 将文件路径与行号范围格式化为行内代码定位 */
function formatLocation(risk: RiskFinding): string {
  const startLine = Math.max(1, risk.lineRange[0]);
  const endLine = Math.max(startLine, risk.lineRange[1]);
  const posixPath = risk.filePath.replace(/\\/g, '/');
  if (endLine > startLine) {
    return `\`${posixPath}:${startLine}-${endLine}\``;
  }
  return `\`${posixPath}:${startLine}\``;
}

/** 构建 Blast Radius 受影响调用方折叠块 */
function buildBlastRadiusSection(
  nodes: readonly BlastRadiusNode[],
  edgeCount: number,
  truncated: boolean,
): string[] {
  const changedSymbols: BlastRadiusNode[] = [];
  const staleCallers: BlastRadiusNode[] = [];
  const updatedCallers: BlastRadiusNode[] = [];
  const testCallers: BlastRadiusNode[] = [];

  for (const node of nodes) {
    if (node.nodeType === 'changed_symbol') {
      changedSymbols.push(node);
    } else if (node.nodeType === 'test_caller') {
      testCallers.push(node);
    } else if (node.nodeType === 'impacted_caller') {
      if (node.updatedInDiff) {
        updatedCallers.push(node);
      } else {
        staleCallers.push(node);
      }
    }
  }

  const lines: string[] = [
    '',
    `<details><summary>Blast Radius Impact (${changedSymbols.length} changed symbol(s), ${edgeCount} reference(s), ${staleCallers.length} un-updated caller(s), ${testCallers.length} test(s))</summary>`,
    '',
    `- **Changed symbols**: ${changedSymbols.length}`,
    `- **Un-updated callers**: ${staleCallers.length}`,
    `- **Updated callers**: ${updatedCallers.length}`,
    `- **Test callers**: ${testCallers.length}`,
  ];

  if (staleCallers.length > 0) {
    lines.push('');
    lines.push('**Un-updated callers:**');
    const maxPreview = Math.min(staleCallers.length, 15);
    for (let i = 0; i < maxPreview; i += 1) {
      const caller = staleCallers[i];
      if (!caller) {
        continue;
      }
      const posixPath = caller.filePath.replace(/\\/g, '/');
      lines.push(`- \`${posixPath}:${caller.line}\` (${escapeTableCell(caller.label)})`);
    }
    if (staleCallers.length > maxPreview) {
      lines.push(`- ... and ${staleCallers.length - maxPreview} more un-updated caller(s)`);
    }
  }

  if (truncated) {
    lines.push('');
    lines.push('_Note: Blast radius graph was truncated due to size limits._');
  }

  lines.push('');
  lines.push('</details>');
  return lines;
}

/** 构建 Suggested Fix Prompts 折叠块 */
function buildFixPromptsSection(risks: readonly RiskFinding[]): string[] {
  const lines: string[] = ['', '<details><summary>Suggested Fix Prompts</summary>', ''];

  for (let i = 0; i < risks.length; i += 1) {
    const risk = risks[i];
    if (!risk) {
      continue;
    }
    const location = formatLocation(risk);
    lines.push(`${i + 1}. **\`${risk.ruleId}\`** (${location}) — ${escapeTableCell(risk.title)}`);
    const quotedPrompt = risk.suggestedFixPrompt.trim().replace(/\r?\n/g, '\n   > ');
    lines.push(`   > ${quotedPrompt}`);
  }

  lines.push('');
  lines.push('</details>');
  return lines;
}

/** 将 ReviewReport 格式化为幂等 PR 评论友好的 Markdown 报告 */
export function formatMarkdownReport(report: ReviewReport): string {
  const { metrics } = report;
  const { critical, high, medium, info } = metrics.riskCounts;
  const noisePct = Math.round(metrics.noiseReductionRatio * 100);
  const status = getRiskStatus(report);

  const lines: string[] = [
    MARKDOWN_COMMENT_MARKER,
    '## DiffSonar Review Report',
    '',
    `- **Status**: ${status}`,
    `- **Scope**: ${metrics.filesChanged} file(s) changed (\`+${metrics.totalAddedLines}\` / \`-${metrics.totalDeletedLines}\`), noise folded **${noisePct}%**`,
    `- **Risks**: Critical **${critical}** | High **${high}** | Medium **${medium}** | Info **${info}**`,
    '',
  ];

  if (report.risks.length === 0) {
    lines.push('No deterministic AI risks detected.');
  } else {
    lines.push('| Severity | Rule | Location | Finding |');
    lines.push('| --- | --- | --- | --- |');
    for (const risk of report.risks) {
      const severity = escapeTableCell(formatSeverityLabel(risk.severity));
      const rule = `\`${escapeTableCell(risk.ruleId)}\``;
      const location = escapeTableCell(formatLocation(risk));
      const finding = `**${escapeTableCell(risk.title)}**: ${escapeTableCell(risk.summary)}`;
      lines.push(`| ${severity} | ${rule} | ${location} | ${finding} |`);
    }
  }

  if (report.blastRadius.nodes.length > 0) {
    const blastLines = buildBlastRadiusSection(
      report.blastRadius.nodes,
      report.blastRadius.edges.length,
      report.blastRadius.truncated,
    );
    for (const line of blastLines) {
      lines.push(line);
    }
  }

  if (report.risks.length > 0) {
    const fixLines = buildFixPromptsSection(report.risks);
    for (const line of fixLines) {
      lines.push(line);
    }
  }

  return `${lines.join('\n')}\n`;
}
