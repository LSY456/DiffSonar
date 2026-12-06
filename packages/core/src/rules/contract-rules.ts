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

interface ParsedSignature {
  header: string;
  params: ParsedParam[];
  returnType: string;
}

interface ParsedParam {
  typeAnnotation: string;
  isOptional: boolean;
  isRest: boolean;
}

function normalizeCompactSpaces(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * 扫描并拆分顶层参数列表，妥善处理嵌套泛型 `<>`、圆括号 `()`、
 * 对象解构 `{}`、数组 `[]` 与字符串字面量内的逗号。
 */
function splitTopLevelParams(paramsRaw: string): string[] {
  const trimmed = paramsRaw.trim();
  if (!trimmed) {
    return [];
  }

  const parts: string[] = [];
  let current = '';
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let angleDepth = 0;
  let inQuote: "'" | '"' | '`' | undefined;
  let escaped = false;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i] ?? '';
    const prev = i > 0 ? (trimmed[i - 1] ?? '') : '';

    if (inQuote) {
      current += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === inQuote) {
        inQuote = undefined;
      }
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      inQuote = ch;
      current += ch;
      continue;
    }

    if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')' && parenDepth > 0) {
      parenDepth -= 1;
    } else if (ch === '{') {
      braceDepth += 1;
    } else if (ch === '}' && braceDepth > 0) {
      braceDepth -= 1;
    } else if (ch === '[') {
      bracketDepth += 1;
    } else if (ch === ']' && bracketDepth > 0) {
      bracketDepth -= 1;
    } else if (ch === '<') {
      angleDepth += 1;
    } else if (ch === '>' && prev !== '=' && angleDepth > 0) {
      angleDepth -= 1;
    }

    const atTopLevel =
      parenDepth === 0 && braceDepth === 0 && bracketDepth === 0 && angleDepth === 0;
    if (ch === ',' && atTopLevel) {
      const piece = current.trim();
      if (piece) {
        parts.push(piece);
      }
      current = '';
      continue;
    }

    current += ch;
  }

  const tail = current.trim();
  if (tail) {
    parts.push(tail);
  }

  return parts;
}

/**
 * 解析单个参数的必填性、可变参数标识与类型标注。
 * 支持 TS/JS（`param?: T`、`param = default`、`...rest`）
 * 与 Python（`param = default`、`*args`、`**kwargs`、仅关键字分隔符 `*`）。
 */
function parseParam(rawParam: string): ParsedParam {
  const trimmed = rawParam.trim();
  if (trimmed === '*' || trimmed === '/') {
    return { typeAnnotation: trimmed, isOptional: true, isRest: false };
  }

  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let angleDepth = 0;
  let inQuote: "'" | '"' | '`' | undefined;
  let escaped = false;

  let colonIndex = -1;
  let equalsIndex = -1;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i] ?? '';
    const prev = i > 0 ? (trimmed[i - 1] ?? '') : '';
    const next = i + 1 < trimmed.length ? (trimmed[i + 1] ?? '') : '';

    if (inQuote) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === inQuote) {
        inQuote = undefined;
      }
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      inQuote = ch;
      continue;
    }

    if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')' && parenDepth > 0) {
      parenDepth -= 1;
    } else if (ch === '{') {
      braceDepth += 1;
    } else if (ch === '}' && braceDepth > 0) {
      braceDepth -= 1;
    } else if (ch === '[') {
      bracketDepth += 1;
    } else if (ch === ']' && bracketDepth > 0) {
      bracketDepth -= 1;
    } else if (ch === '<') {
      angleDepth += 1;
    } else if (ch === '>' && prev !== '=' && angleDepth > 0) {
      angleDepth -= 1;
    }

    const atTopLevel =
      parenDepth === 0 && braceDepth === 0 && bracketDepth === 0 && angleDepth === 0;
    if (!atTopLevel) {
      continue;
    }

    if (ch === ':' && colonIndex === -1 && equalsIndex === -1) {
      colonIndex = i;
      continue;
    }

    // 仅识别顶层默认值赋值 `=`，跳过箭头 `=>` 与比较运算符
    if (
      ch === '=' &&
      equalsIndex === -1 &&
      next !== '>' &&
      next !== '=' &&
      prev !== '!' &&
      prev !== '<' &&
      prev !== '>' &&
      prev !== '='
    ) {
      equalsIndex = i;
    }
  }

  const nameEnd =
    colonIndex !== -1 ? colonIndex : equalsIndex !== -1 ? equalsIndex : trimmed.length;
  const namePart = trimmed.slice(0, nameEnd).trim();
  const isRest = namePart.startsWith('...') || namePart.startsWith('*');
  const hasOptionalMark = namePart.endsWith('?');
  const hasDefault = equalsIndex !== -1;

  const rawType =
    colonIndex !== -1
      ? trimmed.slice(colonIndex + 1, equalsIndex !== -1 ? equalsIndex : trimmed.length)
      : '';

  return {
    typeAnnotation: normalizeCompactSpaces(rawType),
    isOptional: isRest || hasOptionalMark || hasDefault,
    isRest,
  };
}

/**
 * 将函数/方法签名拆分为头部、参数列表与返回类型后缀。
 */
function parseSignature(signature: string): ParsedSignature | undefined {
  const trimmed = signature.trim();
  if (!trimmed) {
    return undefined;
  }

  // 定位顶层参数列表的左括号，跳过前置泛型 `<...>` 中的括号
  let openParenIndex = -1;
  let angleDepth = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i] ?? '';
    const prev = i > 0 ? (trimmed[i - 1] ?? '') : '';
    if (ch === '<') {
      angleDepth += 1;
    } else if (ch === '>' && prev !== '=' && angleDepth > 0) {
      angleDepth -= 1;
    } else if (ch === '(' && angleDepth === 0) {
      openParenIndex = i;
      break;
    }
  }

  if (openParenIndex === -1) {
    return undefined;
  }

  // 查找与参数列表左括号配对的右括号，尊重嵌套结构与字符串字面量
  let closeParenIndex = -1;
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let paramAngleDepth = 0;
  let inQuote: "'" | '"' | '`' | undefined;
  let escaped = false;

  for (let i = openParenIndex; i < trimmed.length; i += 1) {
    const ch = trimmed[i] ?? '';
    const prev = i > 0 ? (trimmed[i - 1] ?? '') : '';

    if (inQuote) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === inQuote) {
        inQuote = undefined;
      }
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      inQuote = ch;
      continue;
    }

    if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      parenDepth -= 1;
      if (parenDepth === 0 && braceDepth === 0 && bracketDepth === 0 && paramAngleDepth === 0) {
        closeParenIndex = i;
        break;
      }
    } else if (ch === '{') {
      braceDepth += 1;
    } else if (ch === '}' && braceDepth > 0) {
      braceDepth -= 1;
    } else if (ch === '[') {
      bracketDepth += 1;
    } else if (ch === ']' && bracketDepth > 0) {
      bracketDepth -= 1;
    } else if (ch === '<') {
      paramAngleDepth += 1;
    } else if (ch === '>' && prev !== '=' && paramAngleDepth > 0) {
      paramAngleDepth -= 1;
    }
  }

  if (closeParenIndex === -1) {
    return undefined;
  }

  const header = normalizeCompactSpaces(trimmed.slice(0, openParenIndex));
  const paramsRaw = trimmed.slice(openParenIndex + 1, closeParenIndex);
  const returnType = normalizeCompactSpaces(trimmed.slice(closeParenIndex + 1));
  const params = splitTopLevelParams(paramsRaw).map(parseParam);

  return { header, params, returnType };
}

/**
 * 确定性判断导出符号的签名变更是否向后兼容：
 * - 返回类型与签名头部未发生不兼容变化；
 * - 已有位置参数数量未减少、类型未改变且必填性未变严格；
 * - 所有新增尾部参数均为可选（`?:`、默认值、`...rest`、`*args`、`**kwargs`）。
 */
export function isBackwardsCompatibleSignatureChange(beforeSig: string, afterSig: string): boolean {
  if (normalizeCompactSpaces(beforeSig) === normalizeCompactSpaces(afterSig)) {
    return true;
  }

  const before = parseSignature(beforeSig);
  const after = parseSignature(afterSig);
  if (!before || !after) {
    return false;
  }

  if (before.header !== after.header || before.returnType !== after.returnType) {
    return false;
  }

  // 删除已有参数必定属于破坏性变更
  if (after.params.length < before.params.length) {
    return false;
  }

  // 逐位校验已有参数的类型、可变性与必填约束
  for (let i = 0; i < before.params.length; i += 1) {
    const beforeParam = before.params[i];
    const afterParam = after.params[i];
    if (!beforeParam || !afterParam) {
      return false;
    }
    if (beforeParam.isRest !== afterParam.isRest) {
      return false;
    }
    if (beforeParam.typeAnnotation !== afterParam.typeAnnotation) {
      return false;
    }
    if (beforeParam.isOptional && !afterParam.isOptional) {
      return false;
    }
  }

  // 所有新增尾部参数必须均为可选
  for (let i = before.params.length; i < after.params.length; i += 1) {
    const addedParam = after.params[i];
    if (!addedParam?.isOptional) {
      return false;
    }
  }

  return true;
}

/**
 * 过滤并去重 DS-API-001 的未更新高置信调用方：
 * - 忽略已在本次 Diff 中更新的调用方以及仅同名匹配（`confidence === 'name_only'`）的弱关联；
 * - 若同一文件内同时命中真实调用/测试行（`calls`/`tests`）与 `imports` 行，优先保留真实调用行并剔除冗余导入行。
 */
function selectStaleContractCallers(allCallers: readonly CallerRef[]): CallerRef[] {
  const highConfidenceStale = allCallers.filter(
    (c) => !c.updatedInDiff && c.confidence !== 'name_only',
  );

  const filesWithDirectUsage = new Set<string>();
  for (const caller of highConfidenceStale) {
    if (caller.edgeType === 'calls' || caller.edgeType === 'tests') {
      filesWithDirectUsage.add(caller.filePath);
    }
  }

  const deduped: CallerRef[] = [];
  const seenKeys = new Set<string>();

  for (const caller of highConfidenceStale) {
    if (caller.edgeType === 'imports' && filesWithDirectUsage.has(caller.filePath)) {
      continue;
    }
    const key = `${caller.filePath}:${caller.line}:${caller.edgeType}`;
    if (seenKeys.has(key)) {
      continue;
    }
    seenKeys.add(key);
    deduped.push(caller);
  }

  return deduped;
}

/**
 * 评估依赖全仓 Blast Radius 信息的跨文件契约风险规则：
 * - DS-API-001：导出符号签名破坏性变更且存在未同步更新的高置信下游调用方（critical）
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

    // 规则 DS-API-001：导出符号改签名/删除，但下游存在未更新的高置信调用方
    for (const unit of file.units) {
      if (!unit.exported) {
        continue;
      }
      if (unit.changeKind !== 'signature_changed' && unit.changeKind !== 'deleted') {
        continue;
      }

      // 仅新增尾部可选参数等向后兼容签名变更不触发破坏性告警
      if (
        unit.changeKind === 'signature_changed' &&
        unit.beforeSignature &&
        unit.afterSignature &&
        isBackwardsCompatibleSignatureChange(unit.beforeSignature, unit.afterSignature)
      ) {
        continue;
      }

      const symbolKey = `${file.filePath}::${unit.name}`;
      const allCallers = callersBySymbolKey.get(symbolKey) ?? [];
      const staleCallers = selectStaleContractCallers(allCallers);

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
