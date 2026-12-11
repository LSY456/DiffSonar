import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import {
  analyzeRepository,
  assertInsideRepo,
  type BlastRadiusEdge,
  type BlastRadiusNode,
  type DiffTarget,
  type LanguageRegistry,
  type RiskFinding,
  type RiskSeverity,
  resolveRepoRoot,
  TreeSitterRuntime,
} from '@diffsonar/core';
import {
  loadReviewComments,
  markReviewCommentAddressed,
  updateAgentSyncStatus,
} from '../session/store.js';

const SUPPORTED_MCP_PROTOCOLS = new Set(['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']);
const DEFAULT_MCP_PROTOCOL_VERSION = '2025-03-26';
const MAX_CALLER_SNIPPETS = 12;
const CALLER_SNIPPET_CONTEXT_LINES = 3;

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
  };
}

export interface McpServerContext {
  cwd: string;
  target: DiffTarget;
  registry: LanguageRegistry;
  runtime: TreeSitterRuntime;
  serverVersion: string;
}

/** 对外暴露的 6 个核心 MCP 工具定义（遵循 RFC-001 5.2 与 MCP v2 自愈闭环契约） */
const MCP_TOOLS = [
  {
    name: 'get_diff_summary',
    description:
      '获取当前 Git 仓库 Diff 的精简体检摘要（风险分级统计、噪音折叠率、影响面节点数与高危项标题），避免向模型灌入冗长原始 Diff。',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: '可选，指定目标 Git 仓库路径（默认使用服务启动目录）' },
        mode: {
          type: 'string',
          enum: ['working', 'staged', 'range'],
          description: '可选，覆盖默认分析模式（working / staged / range）',
        },
        baseRef: { type: 'string', description: 'range 模式下的基准分支或提交' },
        headRef: { type: 'string', description: 'range 模式下的目标分支或提交' },
      },
    },
  },
  {
    name: 'get_risk_findings',
    description:
      '返回 DiffSonar 确定性扫描出的 AI 风险告警详情、源码证据、受影响的未更新下游调用方列表以及修复建议。',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: '可选，指定目标 Git 仓库路径' },
        mode: {
          type: 'string',
          enum: ['working', 'staged', 'range'],
          description: '可选，覆盖默认分析模式',
        },
        baseRef: { type: 'string', description: 'range 模式下的基准分支或提交' },
        headRef: { type: 'string', description: 'range 模式下的目标分支或提交' },
        severity: {
          type: 'string',
          enum: ['critical', 'high', 'medium', 'info'],
          description: '可选，仅返回指定严重级别的风险项',
        },
        filePath: {
          type: 'string',
          description: '可选，仅返回指定相对路径文件的风险项',
        },
      },
    },
  },
  {
    name: 'get_pending_review_comments',
    description:
      '读取用户在 DiffSonar Web UI 中标记的所有待处理审查批注与勾选的 AI 修复项（包含精确文件路径、行号与用户要求）。',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: '可选，指定目标 Git 仓库路径' },
        includeAddressed: {
          type: 'boolean',
          description: '是否一并返回已标记处理的批注，默认 false',
        },
      },
    },
  },
  {
    name: 'mark_review_item_addressed',
    description:
      '当 Agent 完成对应批注的修复后调用，将指定批注回标为已处理（addressed）并同步到 Web UI。',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: '可选，指定目标 Git 仓库路径' },
        commentId: {
          type: 'string',
          description: '由 get_pending_review_comments 返回的批注 ID（例如 cmt_xxxx）',
        },
        resolutionNote: {
          type: 'string',
          description: '可选，简述修复方式供人类审查者核对',
        },
      },
      required: ['commentId'],
    },
  },
  {
    name: 'get_blast_radius',
    description:
      '查询本次 Diff 变更符号的跨文件调用影响面（受影响调用方与测试文件节点、边关系），并可附加调用点上下 3 行真实源码片段。',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: '可选，指定目标 Git 仓库路径' },
        mode: {
          type: 'string',
          enum: ['working', 'staged', 'range'],
          description: '可选，覆盖默认分析模式',
        },
        baseRef: { type: 'string', description: 'range 模式下的基准分支或提交' },
        headRef: { type: 'string', description: 'range 模式下的目标分支或提交' },
        symbolName: {
          type: 'string',
          description: '可选，按变更符号名称过滤关联影响面节点与边',
        },
        filePath: {
          type: 'string',
          description: '可选，按相对文件路径过滤关联影响面节点与边',
        },
        includeCallerSnippets: {
          type: 'boolean',
          description: '可选，是否读取受影响调用方 line ± 3 行真实源码片段，默认 true',
        },
      },
    },
  },
  {
    name: 'verify_fix',
    description:
      '实时重跑 DiffSonar 确定性扫描，验证指定规则/文件/符号的风险是否已彻底消除，同时回报其余 critical/high 风险以防修 A 破 B；验证通过时可自动回标批注为已处理。',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: '可选，指定目标 Git 仓库路径' },
        mode: {
          type: 'string',
          enum: ['working', 'staged', 'range'],
          description: '可选，覆盖默认分析模式',
        },
        baseRef: { type: 'string', description: 'range 模式下的基准分支或提交' },
        headRef: { type: 'string', description: 'range 模式下的目标分支或提交' },
        ruleId: {
          type: 'string',
          description: '可选，限定验证的目标风险规则 ID（例如 DS-ERR-001）',
        },
        filePath: {
          type: 'string',
          description: '可选，限定验证的目标相对文件路径',
        },
        symbolName: {
          type: 'string',
          description: '可选，限定验证的目标符号名称',
        },
        commentId: {
          type: 'string',
          description: '可选，关联的审查批注 ID（配合 autoMarkAddressed 使用）',
        },
        autoMarkAddressed: {
          type: 'boolean',
          description:
            '可选，当 verified 为 true 且提供 commentId 时自动回标批注为已处理，默认 false',
        },
      },
    },
  },
];

function makeToolResult(payload: unknown, isError = false) {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(payload, null, 2),
      },
    ],
    isError,
  };
}

function resolveTargetFromArgs(
  defaultTarget: DiffTarget,
  args: Record<string, unknown>,
): DiffTarget {
  const mode = args.mode;
  if (mode === 'working' || mode === 'staged' || mode === 'range') {
    return {
      mode,
      baseRef: typeof args.baseRef === 'string' ? args.baseRef : defaultTarget.baseRef,
      headRef: typeof args.headRef === 'string' ? args.headRef : defaultTarget.headRef,
    };
  }
  return defaultTarget;
}

function readOptionalTrimmedString(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeRelPath(filePath: string): string {
  return filePath.replace(/\\/g, '/');
}

/**
 * 按 symbolName / filePath 过滤影响面图谱，保留目标符号节点及其关联调用方节点和边。
 */
function filterBlastRadiusGraph(
  nodes: readonly BlastRadiusNode[],
  edges: readonly BlastRadiusEdge[],
  symbolName?: string,
  filePath?: string,
): { nodes: BlastRadiusNode[]; edges: BlastRadiusEdge[] } {
  if (!symbolName && !filePath) {
    return {
      nodes: [...nodes],
      edges: [...edges],
    };
  }

  const normalizedFile = filePath ? normalizeRelPath(filePath) : undefined;
  const seedNodeIds = new Set<string>();

  for (const node of nodes) {
    const nodePath = normalizeRelPath(node.filePath);
    if (symbolName && normalizedFile) {
      if (
        node.nodeType === 'changed_symbol' &&
        node.label === symbolName &&
        nodePath === normalizedFile
      ) {
        seedNodeIds.add(node.id);
      }
      continue;
    }
    if (symbolName) {
      if (node.nodeType === 'changed_symbol' && node.label === symbolName) {
        seedNodeIds.add(node.id);
      }
      continue;
    }
    if (normalizedFile && nodePath === normalizedFile) {
      seedNodeIds.add(node.id);
    }
  }

  if (seedNodeIds.size === 0) {
    return { nodes: [], edges: [] };
  }

  const filteredEdges: BlastRadiusEdge[] = [];
  const includedNodeIds = new Set<string>(seedNodeIds);

  for (const edge of edges) {
    if (seedNodeIds.has(edge.to) || seedNodeIds.has(edge.from)) {
      filteredEdges.push(edge);
      includedNodeIds.add(edge.from);
      includedNodeIds.add(edge.to);
    }
  }

  const filteredNodes: BlastRadiusNode[] = [];
  for (const node of nodes) {
    if (includedNodeIds.has(node.id)) {
      filteredNodes.push(node);
    }
  }

  return {
    nodes: filteredNodes,
    edges: filteredEdges,
  };
}

interface CallerSnippetItem {
  filePath: string;
  line: number;
  snippet: string;
}

/**
 * 安全读取受影响调用方节点（impacted_caller / test_caller）的 line ± 3 行源码片段。
 */
async function collectCallerSnippets(
  repoRoot: string,
  nodes: readonly BlastRadiusNode[],
): Promise<CallerSnippetItem[]> {
  const snippets: CallerSnippetItem[] = [];
  const fileLinesCache = new Map<string, string[]>();

  for (const node of nodes) {
    if (snippets.length >= MAX_CALLER_SNIPPETS) {
      break;
    }
    if (node.nodeType !== 'impacted_caller' && node.nodeType !== 'test_caller') {
      continue;
    }

    let safePath: string;
    try {
      safePath = assertInsideRepo(repoRoot, node.filePath);
    } catch {
      continue;
    }

    let lines = fileLinesCache.get(safePath);
    if (!lines) {
      try {
        const raw = await readFile(safePath, 'utf8');
        lines = raw.replace(/\r\n/g, '\n').split('\n');
        fileLinesCache.set(safePath, lines);
      } catch {
        continue;
      }
    }

    if (lines.length === 0) {
      continue;
    }

    const startLine = Math.max(1, node.line - CALLER_SNIPPET_CONTEXT_LINES);
    const endLine = Math.min(lines.length, node.line + CALLER_SNIPPET_CONTEXT_LINES);
    const snippet = lines.slice(startLine - 1, endLine).join('\n');

    snippets.push({
      filePath: node.filePath,
      line: node.line,
      snippet,
    });
  }

  return snippets;
}

function matchesVerifyTarget(
  risk: RiskFinding,
  ruleId?: string,
  filePath?: string,
  symbolName?: string,
): boolean {
  if (ruleId && risk.ruleId !== ruleId) {
    return false;
  }
  if (filePath && normalizeRelPath(risk.filePath) !== filePath) {
    return false;
  }
  if (symbolName && risk.symbolName !== symbolName) {
    return false;
  }
  return true;
}

/**
 * 处理单条 MCP JSON-RPC 2.0 请求。
 * 通知类消息（无 id）按协议约定返回 null（不发送响应帧）。
 */
export async function handleMcpMessage(
  request: JsonRpcRequest,
  ctx: McpServerContext,
): Promise<JsonRpcResponse | null> {
  // 无 id 的消息是 JSON-RPC Notification，无需回复
  if (request.id === undefined) {
    return null;
  }

  const id = request.id;

  if (request.method === 'initialize') {
    const clientInfo = request.params?.clientInfo as { name?: string } | undefined;
    const clientName =
      typeof clientInfo?.name === 'string' && clientInfo.name.trim()
        ? clientInfo.name.trim()
        : 'MCP Agent';
    // 跳过内部自检探针，仅记录真实外部 AI 客户端连接回执
    if (clientName !== 'diffsonar-self-probe') {
      try {
        const repoRoot = await resolveRepoRoot(ctx.cwd);
        await updateAgentSyncStatus(repoRoot, {
          lastMcpConnectedAt: new Date().toISOString(),
          lastMcpClientName: clientName,
        });
      } catch {
        // diffsonar-ignore: 回执写入失败不影响 MCP 正常握手响应
      }
    }

    const requestedVersion =
      typeof request.params?.protocolVersion === 'string'
        ? request.params.protocolVersion
        : DEFAULT_MCP_PROTOCOL_VERSION;
    const negotiatedVersion = SUPPORTED_MCP_PROTOCOLS.has(requestedVersion)
      ? requestedVersion
      : DEFAULT_MCP_PROTOCOL_VERSION;

    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: negotiatedVersion,
        capabilities: { tools: {} },
        serverInfo: {
          name: 'diffsonar',
          version: ctx.serverVersion,
        },
      },
    };
  }

  if (request.method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (request.method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: MCP_TOOLS },
    };
  }

  if (request.method !== 'tools/call') {
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32601,
        message: `不支持的 MCP 方法: ${request.method}`,
      },
    };
  }

  const params = request.params ?? {};
  const toolName = typeof params.name === 'string' ? params.name : '';
  const args =
    params.arguments && typeof params.arguments === 'object'
      ? (params.arguments as Record<string, unknown>)
      : {};

  try {
    const effectiveCwd =
      typeof args.cwd === 'string' && args.cwd.trim() ? args.cwd.trim() : ctx.cwd;

    if (toolName === 'get_diff_summary') {
      const target = resolveTargetFromArgs(ctx.target, args);
      const report = await analyzeRepository({
        cwd: effectiveCwd,
        target,
        registry: ctx.registry,
        runtime: ctx.runtime,
      });

      const summary = {
        repoRoot: report.repoRoot,
        target: report.target,
        metrics: report.metrics,
        blastRadiusStats: {
          nodes: report.blastRadius.nodes.length,
          edges: report.blastRadius.edges.length,
          truncated: report.blastRadius.truncated,
        },
        topRisks: report.risks.slice(0, 10).map((r) => ({
          id: r.id,
          ruleId: r.ruleId,
          severity: r.severity,
          filePath: r.filePath,
          line: r.lineRange[0],
          title: r.title,
        })),
      };

      return { jsonrpc: '2.0', id, result: makeToolResult(summary) };
    }

    if (toolName === 'get_risk_findings') {
      const target = resolveTargetFromArgs(ctx.target, args);
      const report = await analyzeRepository({
        cwd: effectiveCwd,
        target,
        registry: ctx.registry,
        runtime: ctx.runtime,
      });

      const severityFilter =
        typeof args.severity === 'string' ? (args.severity as RiskSeverity) : undefined;
      const fileFilter = typeof args.filePath === 'string' ? args.filePath : undefined;

      const filtered = report.risks.filter((risk) => {
        if (severityFilter && risk.severity !== severityFilter) {
          return false;
        }
        if (fileFilter && risk.filePath !== fileFilter) {
          return false;
        }
        return true;
      });

      return {
        jsonrpc: '2.0',
        id,
        result: makeToolResult({
          total: filtered.length,
          findings: filtered,
        }),
      };
    }

    if (toolName === 'get_pending_review_comments') {
      const repoRoot = await resolveRepoRoot(effectiveCwd);
      const allComments = await loadReviewComments(repoRoot);
      const includeAddressed = args.includeAddressed === true;
      const pendingCount = allComments.filter((c) => c.status === 'pending').length;
      const selected = includeAddressed
        ? allComments
        : allComments.filter((c) => c.status === 'pending');

      // 记录真实拉取回执，Web UI 收到 SSE 后即刻展示“AI 工具已确认收到提示词”
      await updateAgentSyncStatus(repoRoot, {
        lastMcpPulledAt: new Date().toISOString(),
        lastMcpPulledCount: pendingCount,
      });

      return {
        jsonrpc: '2.0',
        id,
        result: makeToolResult({
          repoRoot: repoRoot.replace(/\\/g, '/'),
          pendingCount,
          comments: selected,
        }),
      };
    }

    if (toolName === 'mark_review_item_addressed') {
      const commentId = typeof args.commentId === 'string' ? args.commentId.trim() : '';
      if (!commentId) {
        return {
          jsonrpc: '2.0',
          id,
          result: makeToolResult({ error: '缺少必填参数 commentId' }, true),
        };
      }

      const resolutionNote =
        typeof args.resolutionNote === 'string' ? args.resolutionNote.trim() : undefined;
      const repoRoot = await resolveRepoRoot(effectiveCwd);
      const { updated, comments } = await markReviewCommentAddressed(
        repoRoot,
        commentId,
        resolutionNote,
      );

      if (!updated) {
        return {
          jsonrpc: '2.0',
          id,
          result: makeToolResult({ error: `未找到批注 ID: ${commentId}` }, true),
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        result: makeToolResult({
          addressed: updated,
          remainingPendingCount: comments.filter((c) => c.status === 'pending').length,
        }),
      };
    }

    if (toolName === 'get_blast_radius') {
      const target = resolveTargetFromArgs(ctx.target, args);
      const report = await analyzeRepository({
        cwd: effectiveCwd,
        target,
        registry: ctx.registry,
        runtime: ctx.runtime,
      });

      const symbolName = readOptionalTrimmedString(args.symbolName);
      const filePath = readOptionalTrimmedString(args.filePath);
      const includeCallerSnippets = args.includeCallerSnippets !== false;

      const filtered = filterBlastRadiusGraph(
        report.blastRadius.nodes,
        report.blastRadius.edges,
        symbolName,
        filePath,
      );

      let callerSnippets: CallerSnippetItem[] = [];
      if (includeCallerSnippets) {
        const repoRoot = await resolveRepoRoot(effectiveCwd);
        callerSnippets = await collectCallerSnippets(repoRoot, filtered.nodes);
      }

      return {
        jsonrpc: '2.0',
        id,
        result: makeToolResult({
          repoRoot: report.repoRoot,
          target: report.target,
          truncated: report.blastRadius.truncated,
          nodes: filtered.nodes,
          edges: filtered.edges,
          callerSnippets,
        }),
      };
    }

    if (toolName === 'verify_fix') {
      const target = resolveTargetFromArgs(ctx.target, args);
      const report = await analyzeRepository({
        cwd: effectiveCwd,
        target,
        registry: ctx.registry,
        runtime: ctx.runtime,
      });

      const ruleId = readOptionalTrimmedString(args.ruleId);
      const rawFilePath = readOptionalTrimmedString(args.filePath);
      const filePath = rawFilePath ? normalizeRelPath(rawFilePath) : undefined;
      const symbolName = readOptionalTrimmedString(args.symbolName);
      const commentId = readOptionalTrimmedString(args.commentId);
      const autoMarkAddressed = args.autoMarkAddressed === true;
      const hasTargetFilter = Boolean(ruleId || filePath || symbolName);

      const remainingTargetRisks: RiskFinding[] = [];
      const otherCriticalOrHighItems: Array<{
        id: string;
        ruleId: string;
        severity: RiskSeverity;
        filePath: string;
        line: number;
        symbolName?: string;
        title: string;
      }> = [];

      for (const risk of report.risks) {
        const isTarget =
          !hasTargetFilter || matchesVerifyTarget(risk, ruleId, filePath, symbolName);
        if (isTarget) {
          remainingTargetRisks.push(risk);
          continue;
        }
        if (risk.severity === 'critical' || risk.severity === 'high') {
          otherCriticalOrHighItems.push({
            id: risk.id,
            ruleId: risk.ruleId,
            severity: risk.severity,
            filePath: risk.filePath,
            line: risk.lineRange[0],
            symbolName: risk.symbolName,
            title: risk.title,
          });
        }
      }

      const verified = remainingTargetRisks.length === 0;
      let markedAddressed = false;

      if (verified && commentId && autoMarkAddressed) {
        const repoRoot = await resolveRepoRoot(effectiveCwd);
        const { updated } = await markReviewCommentAddressed(repoRoot, commentId);
        markedAddressed = Boolean(updated);
      }

      return {
        jsonrpc: '2.0',
        id,
        result: makeToolResult({
          verified,
          totalRisks: report.risks.length,
          remainingTargetRisks,
          otherCriticalOrHighRisks: {
            count: otherCriticalOrHighItems.length,
            items: otherCriticalOrHighItems,
          },
          markedAddressed,
        }),
      };
    }

    return {
      jsonrpc: '2.0',
      id,
      result: makeToolResult({ error: `未知的 MCP 工具: ${toolName}` }, true),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      jsonrpc: '2.0',
      id,
      result: makeToolResult({ error: message }, true),
    };
  }
}

/**
 * 启动基于 stdio（按行分隔 JSON-RPC 2.0）的本地 MCP Server。
 * 所有诊断日志严格写往 stderr，保证 stdout 仅输出合法 MCP 协议帧。
 */
export async function startMcpStdioServer(
  options: Omit<McpServerContext, 'runtime'>,
): Promise<void> {
  const runtime = new TreeSitterRuntime();
  const ctx: McpServerContext = { ...options, runtime };

  const rl = createInterface({
    input: process.stdin,
    crlfDelay: Number.POSITIVE_INFINITY,
  });

  process.stderr.write(`DiffSonar MCP server ready (cwd=${ctx.cwd}, mode=${ctx.target.mode})\n`);

  try {
    for await (const rawLine of rl) {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        continue;
      }

      let request: JsonRpcRequest;
      try {
        request = JSON.parse(trimmed) as JsonRpcRequest;
      } catch {
        const parseError: JsonRpcResponse = {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'JSON 解析失败' },
        };
        process.stdout.write(`${JSON.stringify(parseError)}\n`);
        continue;
      }

      const response = await handleMcpMessage(request, ctx);
      if (response) {
        process.stdout.write(`${JSON.stringify(response)}\n`);
      }
    }
  } finally {
    runtime.dispose();
  }
}
