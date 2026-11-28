import { renderClientScript } from './client-script.js';
import { renderStyles } from './styles.js';

/**
 * 组装 DiffSonar 本地交互式审查台完整 HTML 文档。
 * 样式与交互逻辑已拆分为 styles.ts 与 client-script.ts，零外部 CDN 依赖，纯离线秒开。
 */
export function renderReviewAppHtml(): string {
  return `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>DiffSonar — Semantic Code Review &amp; AI Risk Radar</title>
<style>${renderStyles()}</style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-left">
      <div class="brand">
        <svg class="sonar-logo" viewBox="0 0 28 28" fill="none" aria-hidden="true">
          <circle cx="14" cy="14" r="12" stroke="#38bdf8" stroke-opacity="0.28" stroke-width="1.5"/>
          <circle cx="14" cy="14" r="7.5" stroke="#38bdf8" stroke-opacity="0.55" stroke-width="1.5"/>
          <path d="M14 14 L23 7.5 A11.5 11.5 0 0 1 25.5 14 Z" fill="#38bdf8" fill-opacity="0.35"/>
          <circle cx="14" cy="14" r="2.6" fill="#38bdf8"/>
        </svg>
        <span>DiffSonar</span>
      </div>
      <span class="live-chip">
        <span class="live-dot" id="liveDot"></span>
        <span id="repoName">repo</span>
        <span style="opacity:0.4">|</span>
        <span id="modeLabel">working</span>
      </span>
    </div>

    <div class="topbar-center telemetry" id="telemetryBar"></div>

    <div class="topbar-right">
      <button class="btn" id="langToggle" title="切换语言 / Language">EN</button>
      <button class="btn btn-icon" id="themeToggle" title="Toggle Dark/Light theme">☀</button>
      <button class="btn" id="refreshBtn" title="Re-run analysis">Refresh</button>
      <button class="btn" id="undoBtn" disabled title="Restore last reverted hunk">Undo (0)</button>
      <button class="btn" id="mcpSetupBtn">Connect MCP</button>
      <button class="btn btn-primary" id="drawerBtn">Agent Prompt (0)</button>
    </div>
  </header>

  <div class="workspace">
    <aside class="sidebar">
      <div class="sidebar-controls">
        <div class="segmented">
          <button id="tabSemantic" class="active">Semantic Order</button>
          <button id="tabFiles">File Tree</button>
        </div>
        <div class="search-wrap">
          <input id="searchInput" class="search-input" type="text" placeholder="Filter symbols or files..." />
          <span class="search-kbd">/</span>
        </div>
      </div>
      <div class="sidebar-scroll" id="sidebarList"></div>
      <div class="sidebar-footer">
        <span id="navHintKeys">j / k navigate</span>
        <span id="navHintComment">+ inline comment</span>
      </div>
    </aside>

    <main class="main-pane" id="mainPane"></main>
  </div>

  <!-- 右侧 Agent 反馈与 Prompt 抽屉 -->
  <div class="drawer-backdrop" id="drawerBackdrop"></div>
  <section class="drawer" id="agentDrawer" aria-label="Agent Feedback Drawer">
    <div class="card-hdr">
      <div class="card-hdr-left">
        <span class="card-title" id="drawerTitle">Agent Review Loop</span>
        <span class="tag" id="mcpReadyTag">MCP Ready</span>
      </div>
      <div style="display:flex;gap:6px">
        <button class="btn btn-sm btn-primary" id="copyPromptDrawerBtn">Copy XML Prompt</button>
        <button class="btn btn-sm btn-ghost" id="closeDrawerBtn">✕</button>
      </div>
    </div>
    <div class="drawer-body" id="drawerBody"></div>
  </section>

  <!-- 快捷接入 MCP 弹窗 -->
  <div class="modal-backdrop" id="mcpModal" role="dialog" aria-modal="true">
    <div class="modal" style="width:580px;max-width:96vw">
      <div class="card-hdr">
        <span class="card-title" id="mcpModalTitle">Quick MCP Setup</span>
        <button class="btn btn-sm btn-ghost" id="mcpModalCloseTop">✕</button>
      </div>
      <div class="modal-body" id="mcpModalBody" style="display:flex;flex-direction:column;gap:12px"></div>
      <div class="modal-footer">
        <button class="btn" id="mcpModalClose">Close</button>
      </div>
    </div>
  </div>

  <!-- 应用内 Revert 确认弹窗 -->
  <div class="modal-backdrop" id="confirmModal" role="dialog" aria-modal="true">
    <div class="modal">
      <div class="card-hdr">
        <span class="card-title" id="modalTitle">Confirm Safe Revert</span>
      </div>
      <div class="modal-body" id="modalDesc"></div>
      <div class="modal-footer">
        <button class="btn" id="modalCancel">Cancel</button>
        <button class="btn btn-danger" id="modalConfirm">Revert Hunks</button>
      </div>
    </div>
  </div>

  <div class="toast" id="toast"></div>

  <script>${renderClientScript()}</script>
</body>
</html>`;
}
