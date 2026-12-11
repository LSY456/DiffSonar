import type { ReviewReport, RiskFinding, RiskSeverity } from '@diffsonar/core';
import { CLI_VERSION } from '../version.js';

const SARIF_SCHEMA_URI = 'https://json.schemastore.org/sarif-2.1.0.json';
const SARIF_VERSION = '2.1.0';
const DIFFSONAR_INFO_URI = 'https://github.com/LSY456/DiffSonar';

type SarifLevel = 'error' | 'warning' | 'note';

interface SarifReportingDescriptor {
  id: string;
  name: string;
  shortDescription: {
    text: string;
  };
  defaultConfiguration: {
    level: SarifLevel;
  };
  properties: {
    tags: string[];
  };
}

interface SarifResult {
  ruleId: string;
  level: SarifLevel;
  message: {
    text: string;
  };
  locations: Array<{
    physicalLocation: {
      artifactLocation: {
        uri: string;
      };
      region: {
        startLine: number;
        endLine: number;
      };
    };
  }>;
  partialFingerprints: {
    primaryLocationLineHash: string;
  };
  properties: {
    severity: RiskSeverity;
    category: RiskFinding['category'];
    symbolName?: string;
  };
}

interface SarifLog {
  $schema: string;
  version: string;
  runs: Array<{
    tool: {
      driver: {
        name: string;
        version: string;
        informationUri: string;
        rules: SarifReportingDescriptor[];
      };
    };
    results: SarifResult[];
  }>;
}

/** 将 DiffSonar 严重级别映射为 SARIF level */
function mapSeverityToSarifLevel(severity: RiskSeverity): SarifLevel {
  if (severity === 'critical' || severity === 'high') {
    return 'error';
  }
  if (severity === 'medium') {
    return 'warning';
  }
  return 'note';
}

/** 将路径标准化为 POSIX 相对路径（去除反斜杠与前导 ./） */
function toPosixRelativeUri(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^(\.\/)+/, '');
}

/** 将单条 RiskFinding 转换为 SARIF Result */
function toSarifResult(finding: RiskFinding): SarifResult {
  const startLine = Math.max(1, finding.lineRange[0]);
  const endLine = Math.max(startLine, finding.lineRange[1]);

  const messageText = `${finding.title}\n${finding.summary}\nSuggested fix: ${finding.suggestedFixPrompt}`;

  const properties: SarifResult['properties'] = {
    severity: finding.severity,
    category: finding.category,
  };
  if (finding.symbolName) {
    properties.symbolName = finding.symbolName;
  }

  return {
    ruleId: finding.ruleId,
    level: mapSeverityToSarifLevel(finding.severity),
    message: {
      text: messageText,
    },
    locations: [
      {
        physicalLocation: {
          artifactLocation: {
            uri: toPosixRelativeUri(finding.filePath),
          },
          region: {
            startLine,
            endLine,
          },
        },
      },
    ],
    partialFingerprints: {
      primaryLocationLineHash: finding.id,
    },
    properties,
  };
}

/** 按 ruleId 去重构建 SARIF tool.driver.rules */
function buildSarifRules(risks: readonly RiskFinding[]): SarifReportingDescriptor[] {
  const seen = new Set<string>();
  const rules: SarifReportingDescriptor[] = [];

  for (const finding of risks) {
    if (seen.has(finding.ruleId)) {
      continue;
    }
    seen.add(finding.ruleId);
    rules.push({
      id: finding.ruleId,
      name: finding.ruleId,
      shortDescription: {
        text: finding.title,
      },
      defaultConfiguration: {
        level: mapSeverityToSarifLevel(finding.severity),
      },
      properties: {
        tags: ['diffsonar', finding.category],
      },
    });
  }

  return rules;
}

/** 将 ReviewReport 格式化为 GitHub Code Scanning 兼容的 SARIF v2.1.0 JSON 字符串 */
export function formatSarifReport(report: ReviewReport, toolVersion = CLI_VERSION): string {
  const rules = buildSarifRules(report.risks);
  const results: SarifResult[] = [];

  for (const finding of report.risks) {
    results.push(toSarifResult(finding));
  }

  const sarifLog: SarifLog = {
    $schema: SARIF_SCHEMA_URI,
    version: SARIF_VERSION,
    runs: [
      {
        tool: {
          driver: {
            name: 'DiffSonar',
            version: toolVersion,
            informationUri: DIFFSONAR_INFO_URI,
            rules,
          },
        },
        results,
      },
    ],
  };

  return `${JSON.stringify(sarifLog, null, 2)}\n`;
}
