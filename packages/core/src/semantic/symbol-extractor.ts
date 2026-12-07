import { createHash } from 'node:crypto';
import type { Node } from 'web-tree-sitter';
import type { LineRange, SymbolKind } from '../contracts/review-report.js';
import type { ParsedDocument } from '../parser/tree-sitter.js';
import type { LanguagePlugin, SymbolNode } from '../plugin/types.js';

const COMMENT_NODE_TYPES = new Set(['comment', 'line_comment', 'block_comment']);
const IGNORED_FORMAT_TOKENS = new Set([',', ';']);

function sha256Short(input: string): string {
  return createHash('sha256').update(input).digest('hex').slice(0, 16);
}

/**
 * Computes a deterministic AST-normalized hash of a syntax node by walking its
 * non-comment leaf tokens and normalizing whitespace. Formatting-only edits,
 * indentation changes, and comment edits yield identical normalized hashes.
 */
export function computeNormalizedNodeHash(node: Node): string {
  const tokens: string[] = [];
  const stack: Node[] = [node];

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) {
      continue;
    }
    if (COMMENT_NODE_TYPES.has(current.type)) {
      continue;
    }
    if (current.childCount === 0) {
      const text = current.text.trim();
      if (text.length > 0 && !IGNORED_FORMAT_TOKENS.has(text)) {
        tokens.push(text);
      }
      continue;
    }
    for (let i = current.childCount - 1; i >= 0; i -= 1) {
      const child = current.child(i);
      if (child) {
        stack.push(child);
      }
    }
  }

  return sha256Short(tokens.join(' '));
}

function mapCaptureToSymbolKind(captureName: string): SymbolKind | undefined {
  switch (captureName) {
    case 'symbol.function':
      return 'function';
    case 'symbol.method':
      return 'method';
    case 'symbol.class':
      return 'class';
    case 'symbol.interface':
      return 'interface';
    case 'symbol.type':
      return 'type';
    case 'symbol.variable':
      return 'variable';
    default:
      return undefined;
  }
}

export interface ExtractedFileSymbols {
  symbols: SymbolNode[];
  exportedNames: Set<string>;
}

export function extractFileSymbols(
  doc: ParsedDocument,
  plugin: LanguagePlugin,
): ExtractedFileSymbols {
  const exportedNames = new Set<string>();

  for (const capture of doc.queryCaptures('exports')) {
    if (capture.name !== 'export.name') {
      continue;
    }
    const name = capture.node.text.trim();
    if (!name) {
      continue;
    }
    // 委托插件判定符号公开性（向后兼容未实现钩子的 Python 插件）
    const isExported = plugin.isSymbolExported
      ? plugin.isSymbolExported(name)
      : plugin.id !== 'python' || !name.startsWith('_');
    if (!isExported) {
      continue;
    }
    exportedNames.add(name);
  }

  const symbols: SymbolNode[] = [];
  const seenNodeIds = new Set<number>();

  for (const match of doc.queryMatches('symbols')) {
    let rootCapture: Node | undefined;
    let kind: SymbolKind | undefined;
    let nameNode: Node | undefined;
    let paramsNode: Node | undefined;

    for (const capture of match.captures) {
      const mappedKind = mapCaptureToSymbolKind(capture.name);
      if (mappedKind) {
        rootCapture = capture.node;
        kind = mappedKind;
      } else if (capture.name === 'symbol.name') {
        nameNode = capture.node;
      } else if (capture.name === 'symbol.params') {
        paramsNode = capture.node;
      }
    }

    if (!rootCapture || !kind || !nameNode) {
      continue;
    }
    if (seenNodeIds.has(rootCapture.id)) {
      continue;
    }
    seenNodeIds.add(rootCapture.id);

    const name = nameNode.text.trim();
    const rawParams = paramsNode ? paramsNode.text : '';
    const rawSignature = `${kind} ${name}${rawParams}`;
    const signature = plugin.normalizeSignature
      ? plugin.normalizeSignature(rawSignature)
      : rawSignature;

    const range: LineRange = [rootCapture.startPosition.row + 1, rootCapture.endPosition.row + 1];

    // Check export status via export name set or direct parent export_statement
    const isParentExport = rootCapture.parent?.type === 'export_statement';
    const isTopLevelMethod = kind === 'method';
    const exported = !isTopLevelMethod && (isParentExport || exportedNames.has(name));

    symbols.push({
      id: `${kind}:${name}:${range[0]}`,
      kind,
      name,
      signature,
      exported,
      range,
      bodyHash: sha256Short(rootCapture.text),
      normalizedBodyHash: computeNormalizedNodeHash(rootCapture),
    });
  }

  symbols.sort((a, b) => a.range[0] - b.range[0]);
  return { symbols, exportedNames };
}
