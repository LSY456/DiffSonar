import { createInterface } from 'node:readline';
import {
  analyzeRepository,
  type DiffTarget,
  type LanguageRegistry,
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

/** 对外暴露的 4 个核心 MCP 工具定义（遵循 RFC-001 5.2 契约） */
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
