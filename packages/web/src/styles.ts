/**
 * DiffSonar 本地审查台样式表。
 * 设计语言：Architectural Monochrome & Precision Ink（参考 Linear / Zed / Vercel / GitHub Primer）。
 * 原则：纯中性灰阶基底、零霓虹发光、零无意义胶囊堆叠、清晰 3 级字号体系、深浅双主题同级打磨、零外部字体或 CDN 依赖。
 */
export function renderStyles(): string {
  return `
  :root {
    --bg-canvas: #0a0a0b;
    --bg-surface: #111113;
    --bg-subtle: #161618;
    --bg-hover: #1c1c1f;
    --bg-active: #222226;
    --border-subtle: rgba(255, 255, 255, 0.08);
    --border-strong: rgba(255, 255, 255, 0.16);
    --text-primary: #ededef;
    --text-secondary: #a1a1aa;
    --text-muted: #71717a;

    --ink-btn-bg: #ededef;
    --ink-btn-hover: #ffffff;
    --ink-btn-text: #09090b;
    --link: #60a5fa;
    --focus-ring: rgba(255, 255, 255, 0.24);

    --critical: #ef4444;
    --critical-soft: rgba(239, 68, 68, 0.10);
    --critical-text: #f87171;
    --high: #f59e0b;
    --high-soft: rgba(245, 158, 11, 0.10);
    --high-text: #fbbf24;
    --medium: #eab308;
    --medium-soft: rgba(234, 179, 8, 0.10);
    --medium-text: #fde047;
    --info: #3b82f6;
    --info-soft: rgba(59, 130, 246, 0.10);
    --info-text: #93c5fd;
    --green: #22c55e;
    --green-soft: rgba(34, 197, 94, 0.10);
    --green-text: #4ade80;
    --purple: #a78bfa;
    --purple-soft: rgba(167, 139, 250, 0.12);

    --diff-add-bg: rgba(34, 197, 94, 0.09);
    --diff-add-gutter: rgba(34, 197, 94, 0.15);
    --diff-add-word: rgba(34, 197, 94, 0.26);
    --diff-del-bg: rgba(239, 68, 68, 0.09);
    --diff-del-gutter: rgba(239, 68, 68, 0.16);
    --diff-del-word: rgba(239, 68, 68, 0.28);

    --syn-kw: #d2a8ff;
    --syn-str: #a5d6ff;
    --syn-num: #79c0ff;
    --syn-cmt: #71717a;
    --syn-type: #ffa657;

    --shadow-overlay: 0 20px 48px rgba(0, 0, 0, 0.56), 0 0 0 1px rgba(255, 255, 255, 0.06);
    --shadow-toast: 0 8px 24px rgba(0, 0, 0, 0.45);
    --ease: cubic-bezier(0.22, 1, 0.36, 1);

    --text-base: 13.5px;
    --text-sm: 12px;
    --text-xs: 11px;
    --mono: 'JetBrains Mono', 'Geist Mono', 'Cascadia Code', 'SF Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    --sans: 'Inter', 'SF Pro Text', 'PingFang SC', 'Hiragino Sans GB', 'HarmonyOS Sans SC', 'Noto Sans SC', 'Microsoft YaHei UI', -apple-system, BlinkMacSystemFont, sans-serif;
  }

  [data-theme="light"] {
    --bg-canvas: #fafafa;
    --bg-surface: #ffffff;
    --bg-subtle: #f4f4f5;
    --bg-hover: #f0f0f2;
    --bg-active: #ebebef;
    --border-subtle: #e4e4e7;
    --border-strong: #d4d4d8;
    --text-primary: #111113;
    --text-secondary: #52525b;
    --text-muted: #71717a;

    --ink-btn-bg: #18181b;
    --ink-btn-hover: #27272a;
    --ink-btn-text: #ffffff;
    --link: #2563eb;
    --focus-ring: rgba(24, 24, 27, 0.18);

    --critical: #dc2626;
    --critical-soft: rgba(220, 38, 38, 0.08);
    --critical-text: #b91c1c;
    --high: #d97706;
    --high-soft: rgba(217, 119, 6, 0.09);
    --high-text: #b45309;
    --medium: #ca8a04;
    --medium-soft: rgba(202, 138, 4, 0.10);
    --medium-text: #a16207;
    --info: #2563eb;
    --info-soft: rgba(37, 99, 235, 0.08);
    --info-text: #1d4ed8;
    --green: #16a34a;
    --green-soft: rgba(22, 163, 74, 0.09);
    --green-text: #15803d;
    --purple: #7c3aed;
    --purple-soft: rgba(124, 58, 237, 0.09);

    --diff-add-bg: #f0fdf4;
    --diff-add-gutter: #dcfce7;
    --diff-add-word: #bbf7d0;
    --diff-del-bg: #fef2f2;
    --diff-del-gutter: #fee2e2;
    --diff-del-word: #fecaca;

    --syn-kw: #8250df;
    --syn-str: #0a3069;
    --syn-num: #0550ae;
    --syn-cmt: #71717a;
    --syn-type: #953800;

    --shadow-overlay: 0 20px 44px rgba(17, 17, 19, 0.14), 0 0 0 1px rgba(17, 17, 19, 0.06);
    --shadow-toast: 0 8px 20px rgba(17, 17, 19, 0.10);
  }

  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; padding: 0; }
  body {
    background: var(--bg-canvas);
    color: var(--text-primary);
    font-family: var(--sans);
    font-size: var(--text-base);
    line-height: 1.5;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
    font-feature-settings: "cv02", "cv03", "cv04", "cv11";
  }

  button, input, textarea { font-family: inherit; }
  button:focus-visible, input:focus-visible, textarea:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .ico {
    width: 14px;
    height: 14px;
    display: inline-block;
    flex-shrink: 0;
    vertical-align: middle;
  }

  /* 顶部指挥栏：克制单行架构，无渐变光晕与胶囊堆叠 */
  .topbar {
    height: 48px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 16px;
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border-subtle);
    gap: 16px;
  }
  .topbar-left, .topbar-center, .topbar-right {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: 600;
    font-size: 14px;
    letter-spacing: -0.02em;
    color: var(--text-primary);
    white-space: nowrap;
  }
  .sonar-logo {
    width: 18px;
    height: 18px;
    flex-shrink: 0;
    color: var(--text-primary);
  }
  .topbar-slash {
    color: var(--border-strong);
    font-weight: 400;
    user-select: none;
  }
  .repo-meta {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: var(--text-sm);
    color: var(--text-secondary);
    min-width: 0;
    font-variant-numeric: tabular-nums;
  }
  .repo-name {
    color: var(--text-primary);
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 160px;
  }
  .mode-text {
    color: var(--text-muted);
    white-space: nowrap;
  }
  .live-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--green);
    flex-shrink: 0;
    transition: transform 0.2s var(--ease), box-shadow 0.2s var(--ease);
  }
  .live-dot.pulse {
    transform: scale(1.5);
    box-shadow: 0 0 0 4px var(--green-soft);
  }
  .live-dot.offline {
    background: var(--medium);
    box-shadow: none;
  }

  /* 顶部纯排版遥测条：用细竖线和字重分层，不使用盒状胶囊 */
  .telemetry {
    display: flex;
    align-items: center;
    gap: 0;
    font-size: var(--text-sm);
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .metric-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 10px;
    position: relative;
  }
  .metric-item + .metric-item::before {
    content: '';
    position: absolute;
    left: 0;
    top: 50%;
    transform: translateY(-50%);
    width: 1px;
    height: 12px;
    background: var(--border-subtle);
  }
  .metric-val { color: var(--text-primary); font-weight: 500; }
  .metric-add { color: var(--green-text); font-family: var(--mono); font-weight: 500; }
  .metric-del { color: var(--critical-text); font-family: var(--mono); font-weight: 500; }
  .metric-btn {
    border: none;
    background: transparent;
    color: inherit;
    font-size: inherit;
    padding: 3px 8px;
    border-radius: 5px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    transition: background 0.14s var(--ease), color 0.14s var(--ease);
  }
  .metric-btn:hover { background: var(--bg-hover); }
  .sev-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    flex-shrink: 0;
    display: inline-block;
  }
  .sev-dot.critical { background: var(--critical); }
  .sev-dot.high { background: var(--high); }
  .sev-dot.medium { background: var(--medium); }
  .sev-dot.info { background: var(--info); }
  .sev-dot.ok { background: var(--green); }
  .sev-dot.muted { background: var(--text-muted); }

  /* 按钮系统：高对比中性墨黑/象牙白主按钮，彻底去除霓虹蓝渐变 */
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 28px;
    padding: 0 10px;
    border-radius: 6px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: var(--text-sm);
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.14s var(--ease), border-color 0.14s var(--ease), color 0.14s var(--ease);
  }
  .btn:hover:not(:disabled) {
    background: var(--bg-hover);
    border-color: var(--border-strong);
  }
  .btn:disabled { opacity: 0.4; cursor: not-allowed; }
  .btn-icon { width: 28px; padding: 0; }
  .btn-primary {
    background: var(--ink-btn-bg);
    border-color: var(--ink-btn-bg);
    color: var(--ink-btn-text);
  }
  .btn-primary:hover:not(:disabled) {
    background: var(--ink-btn-hover);
    border-color: var(--ink-btn-hover);
  }
  .btn-danger {
    background: transparent;
    border-color: var(--border-subtle);
    color: var(--critical-text);
  }
  .btn-danger:hover:not(:disabled) {
    background: var(--critical-soft);
    border-color: rgba(239, 68, 68, 0.35);
  }
  .btn-ghost {
    background: transparent;
    border-color: transparent;
    color: var(--text-secondary);
  }
  .btn-ghost:hover:not(:disabled) {
    background: var(--bg-hover);
    color: var(--text-primary);
  }
  .btn-sm { height: 25px; padding: 0 8px; font-size: var(--text-sm); border-radius: 5px; }
  .btn-count {
    font-family: var(--mono);
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
    opacity: 0.78;
    padding-left: 2px;
  }

  /* 主体双栏工作区 */
  .workspace {
    flex: 1;
    display: flex;
    min-height: 0;
    position: relative;
  }

  /* 左侧导航栏 */
  .sidebar {
    width: 292px;
    flex-shrink: 0;
    background: var(--bg-surface);
    border-right: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .sidebar-controls {
    padding: 10px 10px 8px;
    border-bottom: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .segmented {
    display: grid;
    grid-template-columns: 1fr 1fr;
    padding: 2px;
    border-radius: 6px;
    background: var(--bg-subtle);
    border: 1px solid var(--border-subtle);
    gap: 2px;
  }
  .segmented button {
    border: none;
    background: transparent;
    color: var(--text-secondary);
    font-size: var(--text-sm);
    font-weight: 500;
    padding: 4px 8px;
    border-radius: 4px;
    cursor: pointer;
    transition: background 0.14s var(--ease), color 0.14s var(--ease);
  }
  .segmented button:hover:not(.active) { color: var(--text-primary); }
  .segmented button.active {
    background: var(--bg-surface);
    color: var(--text-primary);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
  }
  .search-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }
  .search-ico {
    position: absolute;
    left: 9px;
    color: var(--text-muted);
    pointer-events: none;
  }
  .search-input {
    width: 100%;
    height: 29px;
    padding: 0 26px 0 28px;
    border-radius: 6px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-canvas);
    color: var(--text-primary);
    font-size: var(--text-sm);
    transition: border-color 0.14s var(--ease);
  }
  .search-input::placeholder { color: var(--text-muted); }
  .search-input:focus { border-color: var(--border-strong); outline: none; }
  .search-kbd {
    position: absolute;
    right: 7px;
    font-size: 10px;
    font-family: var(--mono);
    color: var(--text-muted);
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--bg-subtle);
    border: 1px solid var(--border-subtle);
  }

  .sidebar-scroll {
    flex: 1;
    overflow-y: auto;
    padding: 8px 6px;
  }
  .nav-group { margin-bottom: 10px; }
  .nav-group-hdr {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 5px 8px;
    border-radius: 5px;
    cursor: pointer;
    user-select: none;
    font-size: var(--text-sm);
    font-weight: 500;
    color: var(--text-secondary);
    transition: background 0.12s var(--ease), color 0.12s var(--ease);
  }
  .nav-group-hdr:hover { background: var(--bg-hover); color: var(--text-primary); }
  .nav-group-left {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .nav-group-count {
    font-family: var(--mono);
    font-size: var(--text-xs);
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }

  .nav-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    margin-top: 1px;
    border-radius: 6px;
    cursor: pointer;
    position: relative;
    transition: background 0.12s var(--ease);
  }
  .nav-item:hover { background: var(--bg-hover); }
  .nav-item.active {
    background: var(--bg-active);
  }
  .nav-item.active::before {
    content: '';
    position: absolute;
    left: 0;
    top: 6px;
    bottom: 6px;
    width: 2px;
    border-radius: 2px;
    background: var(--text-primary);
  }
  .nav-item.reviewed .nav-title {
    color: var(--text-muted);
    text-decoration: line-through;
    text-decoration-color: var(--border-strong);
  }
  .nav-item.active.reviewed .nav-title {
    color: var(--text-secondary);
  }
  .nav-item-main {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }
  .kind-glyph {
    width: 18px;
    text-align: center;
    font-family: var(--mono);
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-muted);
    flex-shrink: 0;
  }
  .kind-glyph.k-risk { color: var(--critical-text); }
  .nav-title {
    font-size: var(--text-sm);
    font-weight: 500;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .nav-sub {
    font-size: var(--text-xs);
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--mono);
  }
  .nav-right {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }
  .nav-meta {
    font-size: var(--text-xs);
    font-family: var(--mono);
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }
  .nav-meta.m-risk { color: var(--critical-text); font-weight: 500; }
  .nav-meta.m-sig { color: var(--high-text); }
  .nav-meta.m-add { color: var(--green-text); }
  .nav-meta.m-del { color: var(--critical-text); }

  .review-check {
    width: 16px;
    height: 16px;
    border-radius: 4px;
    border: 1px solid var(--border-strong);
    background: transparent;
    color: transparent;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.12s var(--ease), background 0.12s var(--ease), border-color 0.12s var(--ease);
  }
  .nav-item:hover .review-check,
  .review-check.checked { opacity: 1; }
  .review-check.checked {
    background: var(--text-primary);
    border-color: var(--text-primary);
    color: var(--bg-surface);
  }

  .sidebar-footer {
    padding: 8px 12px;
    border-top: 1px solid var(--border-subtle);
    font-size: var(--text-xs);
    color: var(--text-muted);
    display: flex;
    justify-content: space-between;
    font-variant-numeric: tabular-nums;
  }

  /* 中央主审查区 */
  .main-pane {
    flex: 1;
    overflow-y: auto;
    padding: 20px 28px 48px;
    min-width: 0;
  }
  .main-inner {
    max-width: 1240px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .panel {
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: 8px;
    overflow: hidden;
  }
  .panel-hdr {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 9px 14px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border-subtle);
    gap: 12px;
    flex-wrap: wrap;
    min-height: 42px;
  }
  .panel-hdr-left {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    flex-wrap: wrap;
  }
  .panel-title {
    font-size: var(--text-base);
    font-weight: 600;
    color: var(--text-primary);
    letter-spacing: -0.01em;
  }
  .crumb-path {
    font-family: var(--mono);
    font-size: var(--text-sm);
    color: var(--text-secondary);
  }
  .crumb-sep {
    color: var(--text-muted);
    font-size: var(--text-sm);
  }

  /* 语义状态标签：仅用于真正的数据状态，克制留白 */
  .status-label {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--text-secondary);
    font-family: var(--mono);
  }
  .status-label.s-ok { color: var(--green-text); }
  .status-label.s-warn { color: var(--high-text); }
  .status-label.s-risk { color: var(--critical-text); }

  /* 风险雷达面板 */
  .filter-tabs {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }
  .filter-tab {
    font-size: var(--text-sm);
    padding: 3px 8px;
    border-radius: 5px;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    font-variant-numeric: tabular-nums;
    transition: background 0.12s var(--ease), color 0.12s var(--ease);
  }
  .filter-tab:hover { background: var(--bg-hover); color: var(--text-primary); }
  .filter-tab.active {
    background: var(--bg-active);
    color: var(--text-primary);
    font-weight: 500;
  }

  .risk-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    padding: 12px 14px;
    border-bottom: 1px solid var(--border-subtle);
    transition: background 0.12s var(--ease);
  }
  .risk-row:last-child { border-bottom: none; }
  .risk-row:hover { background: var(--bg-hover); }
  .risk-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .risk-sev-text {
    font-size: var(--text-sm);
    font-weight: 600;
  }
  .risk-sev-text.critical { color: var(--critical-text); }
  .risk-sev-text.high { color: var(--high-text); }
  .risk-sev-text.medium { color: var(--medium-text); }
  .risk-sev-text.info { color: var(--info-text); }
  .risk-rule-id {
    font-family: var(--mono);
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .risk-loc {
    font-family: var(--mono);
    font-size: var(--text-sm);
    color: var(--link);
    cursor: pointer;
    text-decoration: none;
  }
  .risk-loc:hover { text-decoration: underline; }
  .risk-heading {
    font-size: var(--text-base);
    font-weight: 500;
    color: var(--text-primary);
  }
  .risk-summary {
    margin-top: 4px;
    font-size: var(--text-sm);
    color: var(--text-secondary);
    max-width: 72ch;
    line-height: 1.55;
  }
  .caller-list {
    margin-top: 7px;
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    font-family: var(--mono);
    font-size: var(--text-xs);
  }

  /* Blast Radius 影响面图谱 */
  .blast-body {
    padding: 14px 16px;
    overflow-x: auto;
  }
  .blast-legend {
    display: flex;
    align-items: center;
    gap: 16px;
    font-size: var(--text-xs);
    color: var(--text-secondary);
    flex-wrap: wrap;
    margin-bottom: 10px;
  }
  .blast-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .blast-svg { display: block; width: 100%; min-width: 660px; }
  .blast-node { cursor: pointer; transition: opacity 0.15s var(--ease); }
  .blast-edge { transition: opacity 0.15s var(--ease), stroke-width 0.15s var(--ease); }
  .blast-svg.has-hover .blast-node { opacity: 0.28; }
  .blast-svg.has-hover .blast-edge { opacity: 0.14; }
  .blast-svg.has-hover .blast-node.hi { opacity: 1; }
  .blast-svg.has-hover .blast-edge.hi { opacity: 1; stroke-width: 2; }

  /* Diff 视图：对齐 GitHub / Zed 精细阅读比例 */
  .hunk-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 5px 14px;
    background: var(--bg-canvas);
    border-top: 1px solid var(--border-subtle);
    border-bottom: 1px solid var(--border-subtle);
    font-family: var(--mono);
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .panel > .hunk-bar:first-of-type { border-top: none; }
  .diff-wrap { overflow-x: auto; }
  .diff-table {
    width: 100%;
    border-collapse: collapse;
    font-family: var(--mono);
    font-size: 12.5px;
    line-height: 1.68;
    table-layout: fixed;
  }
  .diff-table.unified .col-ln { width: 48px; }
  .diff-table.unified .col-act { width: 28px; }
  .diff-table.split .col-ln { width: 46px; }
  .diff-table.split .col-code { width: calc(50% - 46px); }
  .diff-tr.add td { background: var(--diff-add-bg); }
  .diff-tr.add td.ln { background: var(--diff-add-gutter); color: var(--green-text); }
  .diff-tr.del td { background: var(--diff-del-bg); }
  .diff-tr.del td.ln { background: var(--diff-del-gutter); color: var(--critical-text); }
  .diff-tr.flash td { background: var(--high-soft); }
  .diff-td-add { background: var(--diff-add-bg); }
  .diff-td-del { background: var(--diff-del-bg); }
  .diff-td-empty {
    background-color: var(--bg-subtle);
    background-image: repeating-linear-gradient(
      -45deg,
      transparent,
      transparent 5px,
      var(--border-subtle) 5px,
      var(--border-subtle) 6px
    );
  }
  td.ln {
    text-align: right;
    padding: 0 9px;
    color: var(--text-muted);
    user-select: none;
    border-right: 1px solid var(--border-subtle);
    vertical-align: top;
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
  }
  td.act {
    text-align: center;
    vertical-align: top;
    padding: 2px 2px 0;
  }
  td.code {
    padding: 0 12px;
    white-space: pre-wrap;
    word-break: break-word;
    vertical-align: top;
  }
  .line-add-btn {
    opacity: 0;
    width: 18px;
    height: 18px;
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    background: var(--bg-surface);
    color: var(--text-primary);
    font-weight: 600;
    font-size: 12px;
    line-height: 16px;
    padding: 0;
    cursor: pointer;
    transition: opacity 0.12s var(--ease), background 0.12s var(--ease);
  }
  .diff-tr:hover .line-add-btn,
  .line-add-btn:focus-visible { opacity: 1; }
  .line-add-btn:hover {
    background: var(--ink-btn-bg);
    border-color: var(--ink-btn-bg);
    color: var(--ink-btn-text);
  }

  /* 词级差异与克制语法高亮（零横向 padding，保持等宽字符对齐不抖动） */
  .w-add { background: var(--diff-add-word); border-radius: 2px; padding: 1px 0; box-decoration-break: clone; -webkit-box-decoration-break: clone; }
  .w-del { background: var(--diff-del-word); border-radius: 2px; padding: 1px 0; box-decoration-break: clone; -webkit-box-decoration-break: clone; }
  .tok-kw { color: var(--syn-kw); }
  .tok-str { color: var(--syn-str); }
  .tok-num { color: var(--syn-num); }
  .tok-cmt { color: var(--syn-cmt); font-style: italic; }
  .tok-type { color: var(--syn-type); }

  /* 行内评论线程 */
  .inline-thread-row td {
    background: var(--bg-subtle) !important;
    padding: 10px 16px;
    border-top: 1px solid var(--border-subtle);
    border-bottom: 1px solid var(--border-subtle);
  }
  .inline-composer {
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-width: 680px;
  }
  .inline-composer textarea {
    width: 100%;
    min-height: 72px;
    padding: 8px 10px;
    border-radius: 6px;
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: var(--text-sm);
    line-height: 1.5;
    resize: vertical;
  }
  .inline-comment-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 10px;
    padding: 9px 11px;
    border-radius: 6px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    margin-bottom: 6px;
    font-family: var(--sans);
    font-size: var(--text-sm);
  }
  .inline-comment-row:last-child { margin-bottom: 0; }

  /* 右侧 Agent 审查闭环抽屉：无嵌套卡片，扁平细线分区 */
  .drawer-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.36);
    display: none;
    z-index: 40;
  }
  .drawer-backdrop.open { display: block; }
  .drawer {
    position: fixed;
    top: 0;
    right: 0;
    width: 452px;
    max-width: 94vw;
    height: 100vh;
    background: var(--bg-surface);
    border-left: 1px solid var(--border-subtle);
    box-shadow: var(--shadow-overlay);
    transform: translateX(100%);
    transition: transform 0.2s var(--ease);
    z-index: 50;
    display: flex;
    flex-direction: column;
  }
  .drawer.open { transform: translateX(0); }
  .drawer-body {
    flex: 1;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
  }
  .drawer-section {
    padding: 14px 16px;
    border-bottom: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .drawer-section:last-child { border-bottom: none; }
  .drawer-section-hdr {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .drawer-section-title {
    font-size: var(--text-sm);
    font-weight: 600;
    color: var(--text-primary);
  }
  .sync-log {
    padding: 9px 11px;
    border-radius: 6px;
    background: var(--bg-subtle);
    font-size: var(--text-sm);
    line-height: 1.55;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .sync-line {
    display: flex;
    align-items: flex-start;
    gap: 7px;
    color: var(--text-secondary);
  }
  .sync-line.ok { color: var(--green-text); }
  .sync-line.err { color: var(--critical-text); }
  .sync-line .ico { margin-top: 2px; }

  .prompt-preview {
    font-family: var(--mono);
    font-size: 11.5px;
    line-height: 1.55;
    padding: 10px 12px;
    border-radius: 6px;
    background: var(--bg-canvas);
    border: 1px solid var(--border-subtle);
    color: var(--text-secondary);
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 240px;
    overflow-y: auto;
  }

  /* 确认弹窗 */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.48);
    display: none;
    align-items: center;
    justify-content: center;
    z-index: 60;
    padding: 16px;
  }
  .modal-backdrop.open { display: flex; }
  .modal {
    width: 410px;
    max-width: 100%;
    background: var(--bg-surface);
    border: 1px solid var(--border-strong);
    border-radius: 9px;
    box-shadow: var(--shadow-overlay);
    overflow: hidden;
  }
  .modal-body {
    padding: 16px;
    color: var(--text-secondary);
    font-size: var(--text-base);
    line-height: 1.55;
  }
  .modal-footer {
    padding: 10px 16px;
    background: var(--bg-subtle);
    border-top: 1px solid var(--border-subtle);
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  .empty-state {
    padding: 44px 20px;
    text-align: center;
    color: var(--text-secondary);
    font-size: var(--text-sm);
  }
  .empty-state h3 {
    margin: 0 0 6px;
    font-size: 15px;
    font-weight: 600;
    color: var(--text-primary);
  }

  .toast {
    position: fixed;
    bottom: 20px;
    right: 20px;
    padding: 9px 13px;
    border-radius: 7px;
    background: var(--ink-btn-bg);
    color: var(--ink-btn-text);
    box-shadow: var(--shadow-toast);
    font-size: var(--text-sm);
    font-weight: 500;
    display: none;
    z-index: 70;
  }

  /* 精细滚动条 */
  ::-webkit-scrollbar { width: 7px; height: 7px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: var(--border-strong); border-radius: 999px; }
  ::-webkit-scrollbar-thumb:hover { background: var(--text-muted); }

  /* 响应式收窄适配 */
  @media (max-width: 900px) {
    .topbar-center { display: none; }
    .sidebar { width: 240px; }
    .main-pane { padding: 14px 14px 36px; }
  }
  @media (max-width: 680px) {
    .workspace { flex-direction: column; }
    .sidebar { width: 100%; max-height: 36vh; border-right: none; border-bottom: 1px solid var(--border-subtle); }
  }

  /* 主题切换瞬间禁用过渡，避免按钮出现半拍闪烁 */
  html.theme-switching *, html.theme-switching *::before, html.theme-switching *::after {
    transition: none !important;
  }

  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after {
      transition-duration: 0.01ms !important;
      animation-duration: 0.01ms !important;
    }
  }
`;
}
