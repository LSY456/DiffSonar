import { renderClientScript } from './client-script.js';
import { renderStyles } from './styles.js';

/**
 * 组装 DiffSonar 本地交互式审查台完整 HTML 文档。
 * 样式与交互逻辑拆分为 styles.ts 与 client-script.ts，零外部 CDN 依赖，纯离线秒开。
 */
export function renderReviewAppHtml(): string {
  return `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>DiffSonar - Semantic Code Review &amp; AI Risk Radar</title>
<style>${renderStyles()}</style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-left">
      <div class="brand">
        <svg class="sonar-logo" viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <circle cx="10" cy="10" r="8.25" stroke="currentColor" stroke-opacity="0.28" stroke-width="1.4"/>
          <circle cx="10" cy="10" r="4.75" stroke="currentColor" stroke-opacity="0.58" stroke-width="1.4"/>
          <path d="M10 10 L16.2 5.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
          <circle cx="10" cy="10" r="1.8" fill="currentColor"/>
        </svg>
        <span>DiffSonar</span>
      </div>
      <span class="topbar-slash">/</span>
      <span class="repo-meta">
        <span class="live-dot" id="liveDot" title="SSE Live"></span>
        <span class="repo-name" id="repoName">repo</span>
        <span class="mode-text" id="modeLabel">working</span>
      </span>
    </div>

    <div class="topbar-center telemetry" id="telemetryBar"></div>

    <div class="topbar-right">
      <button class="btn btn-ghost" id="langToggle" title="切换语言 / Language">EN</button>
      <button class="btn btn-ghost btn-icon" id="themeToggle" title="Toggle Dark/Light theme" aria-label="Toggle theme"></button>
      <button class="btn btn-ghost btn-icon" id="refreshBtn" title="Re-run analysis" aria-label="Refresh">
        <svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M13.5 8a5.5 5.5 0 1 1-1.35-3.6"/>
          <path d="M13.5 2.75v2.75h-2.75"/>
        </svg>
      </button>
      <button class="btn" id="undoBtn" disabled title="Restore last reverted hunk">Undo (0)</button>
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
          <svg class="ico search-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
            <circle cx="7.2" cy="7.2" r="4.5"/>
            <path d="M10.6 10.6L13.8 13.8"/>
          </svg>
          <input id="searchInput" class="search-input" type="text" placeholder="Filter symbols or files..." />
          <span class="search-kbd">/</span>
        </div>
      </div>
      <div class="sidebar-scroll" id="sidebarList"></div>
      <div class="sidebar-footer">
        <span id="navHintKeys">j / k navigate</span>
        <span id="navHintComment">x mark reviewed</span>
      </div>
    </aside>

    <main class="main-pane" id="mainPane"></main>
  </div>

  <!-- 右侧 Agent 审查闭环抽屉 -->
  <div class="drawer-backdrop" id="drawerBackdrop"></div>
  <section class="drawer" id="agentDrawer" aria-label="Agent Feedback Drawer">
    <div class="panel-hdr">
      <div class="panel-hdr-left">
        <span class="panel-title" id="drawerTitle">Agent Review Loop</span>
        <span class="status-label" id="mcpReadyTag">MCP Ready</span>
      </div>
      <div style="display:flex;gap:6px;align-items:center">
        <button class="btn btn-sm" id="copyPromptDrawerBtn">Copy XML Prompt</button>
        <button class="btn btn-sm btn-ghost btn-icon" id="closeDrawerBtn" aria-label="Close">
          <svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8"/>
          </svg>
        </button>
      </div>
    </div>
    <div class="drawer-body" id="drawerBody"></div>
  </section>

  <!-- 应用内安全回滚确认弹窗 -->
  <div class="modal-backdrop" id="confirmModal" role="dialog" aria-modal="true">
    <div class="modal">
      <div class="panel-hdr">
        <span class="panel-title" id="modalTitle">Confirm Safe Revert</span>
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
