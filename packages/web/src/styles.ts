/**
 * DiffSonar v0.5 全新样式系统：Sonar Precision Instrument（声纳精密仪表美学）。
 * 深色主题为黑曜石碳黑 + 声纳翡翠绿信号色；浅色主题为画廊暖象牙纸白 + 深松石墨色。
 * 零外部 CDN，严格 WCAG AA 对比度，支持响应式布局、无障碍跳过导航与减少动效偏好。
 */
export function renderStyles(): string {
  return `
  :root {
    --bg-canvas: #090a0d;
    --bg-surface: #111318;
    --bg-sidebar: #0d0f14;
    --bg-subtle: #161921;
    --bg-hover: #1d212b;
    --bg-active: #232836;
    --border-subtle: rgba(255, 255, 255, 0.08);
    --border-strong: rgba(255, 255, 255, 0.16);
    --specular: inset 0 1px 0 rgba(255, 255, 255, 0.05);

    --text-primary: #f4f5f7;
    --text-secondary: #a1a8b6;
    --text-muted: #6f7787;

    --sonar: #10b981;
    --sonar-hover: #34d399;
    --sonar-soft: rgba(16, 185, 129, 0.12);
    --sonar-border: rgba(16, 185, 129, 0.34);

    --ink-btn-bg: #f4f5f7;
    --ink-btn-hover: #ffffff;
    --ink-btn-text: #090a0d;
    --link: #34d399;
    --focus-ring: rgba(16, 185, 129, 0.48);

    --critical: #f43f5e;
    --critical-soft: rgba(244, 63, 94, 0.12);
    --critical-border: rgba(244, 63, 94, 0.32);
    --critical-text: #fda4af;
    --high: #f59e0b;
    --high-soft: rgba(245, 158, 11, 0.12);
    --high-border: rgba(245, 158, 11, 0.32);
    --high-text: #fcd34d;
    --medium: #eab308;
    --medium-soft: rgba(234, 179, 8, 0.11);
    --medium-text: #fde047;
    --info: #38bdf8;
    --info-soft: rgba(56, 189, 248, 0.11);
    --info-text: #7dd3fc;
    --green: #10b981;
    --green-soft: rgba(16, 185, 129, 0.12);
    --green-text: #6ee7b7;
    --purple: #a78bfa;
    --purple-soft: rgba(167, 139, 250, 0.12);

    --diff-add-bg: rgba(16, 185, 129, 0.09);
    --diff-add-gutter: rgba(16, 185, 129, 0.16);
    --diff-add-word: rgba(16, 185, 129, 0.28);
    --diff-del-bg: rgba(244, 63, 94, 0.09);
    --diff-del-gutter: rgba(244, 63, 94, 0.17);
    --diff-del-word: rgba(244, 63, 94, 0.28);

    --syn-kw: #c4b5fd;
    --syn-str: #6ee7b7;
    --syn-num: #fcd34d;
    --syn-cmt: #6f7787;
    --syn-type: #7dd3fc;

    --shadow-card: 0 1px 2px rgba(0, 0, 0, 0.36);
    --shadow-overlay: 0 24px 56px rgba(0, 0, 0, 0.62), 0 0 0 1px rgba(255, 255, 255, 0.07);
    --shadow-sticky: 0 6px 14px rgba(0, 0, 0, 0.32);
    --shadow-toast: 0 10px 28px rgba(0, 0, 0, 0.5);
    --ease: cubic-bezier(0.22, 1, 0.36, 1);

    --sidebar-w: 296px;
    --text-base: 14px;
    --text-sm: 12.5px;
    --text-xs: 11.5px;
    --mono: 'JetBrains Mono', 'Geist Mono', 'Cascadia Code', 'SF Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    --sans: 'IBM Plex Sans', 'Inter', 'SF Pro Text', 'Segoe UI', 'Songti SC', 'STSong', 'Noto Serif SC', 'SimSun', sans-serif;
  }

  [data-theme="light"] {
    --bg-canvas: #f6f5f1;
    --bg-surface: #ffffff;
    --bg-sidebar: #efede7;
    --bg-subtle: #f9f8f5;
    --bg-hover: #eceae3;
    --bg-active: #e5e2d9;
    --border-subtle: #e4e1d8;
    --border-strong: #cbc6b8;
    --specular: inset 0 1px 0 rgba(255, 255, 255, 0.9);

    --text-primary: #141619;
    --text-secondary: #4a5059;
    --text-muted: #6c727d;

    --sonar: #059669;
    --sonar-hover: #047857;
    --sonar-soft: rgba(5, 150, 105, 0.10);
    --sonar-border: rgba(5, 150, 105, 0.30);

    --ink-btn-bg: #141619;
    --ink-btn-hover: #272b30;
    --ink-btn-text: #ffffff;
    --link: #047857;
    --focus-ring: rgba(5, 150, 105, 0.35);

    --critical: #e11d48;
    --critical-soft: rgba(225, 29, 72, 0.08);
    --critical-border: rgba(225, 29, 72, 0.25);
    --critical-text: #be123c;
    --high: #d97706;
    --high-soft: rgba(217, 119, 6, 0.09);
    --high-border: rgba(217, 119, 6, 0.26);
    --high-text: #b45309;
    --medium: #ca8a04;
    --medium-soft: rgba(202, 138, 4, 0.10);
    --medium-text: #92400e;
    --info: #0284c7;
    --info-soft: rgba(2, 132, 199, 0.09);
    --info-text: #0369a1;
    --green: #059669;
    --green-soft: rgba(5, 150, 105, 0.10);
    --green-text: #047857;
    --purple: #7c3aed;
    --purple-soft: rgba(124, 58, 237, 0.09);

    --diff-add-bg: #ecfdf5;
    --diff-add-gutter: #d1fae5;
    --diff-add-word: #a7f3d0;
    --diff-del-bg: #fff1f2;
    --diff-del-gutter: #ffe4e6;
    --diff-del-word: #fecdd3;

    --syn-kw: #6d28d9;
    --syn-str: #047857;
    --syn-num: #b45309;
    --syn-cmt: #787d87;
    --syn-type: #0369a1;

    --shadow-card: 0 1px 3px rgba(20, 22, 25, 0.05);
    --shadow-overlay: 0 24px 50px rgba(20, 22, 25, 0.16), 0 0 0 1px rgba(20, 22, 25, 0.07);
    --shadow-sticky: 0 4px 12px rgba(20, 22, 25, 0.06);
    --shadow-toast: 0 10px 24px rgba(20, 22, 25, 0.14);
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
  }

  button, input, textarea, select { font-family: inherit; }
  button:focus-visible, input:focus-visible, textarea:focus-visible, select:focus-visible, [tabindex]:focus-visible, a:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 1px;
  }

  .skip-link {
    position: fixed;
    top: -48px;
    left: 12px;
    z-index: 100;
    padding: 6px 12px;
    border-radius: 6px;
    background: var(--ink-btn-bg);
    color: var(--ink-btn-text);
    font-size: var(--text-sm);
    font-weight: 500;
    text-decoration: none;
    transition: top 0.14s var(--ease);
  }
  .skip-link:focus { top: 10px; }

  .ico {
    width: 14px;
    height: 14px;
    display: inline-block;
    flex-shrink: 0;
    vertical-align: middle;
  }

  /* 顶部指挥栏：50px 精密仪表栏 + 声纳标志 + 在线模式切换 + 审阅细进度条 */
  .topbar {
    height: 50px;
    flex-shrink: 0;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 14px;
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border-subtle);
    box-shadow: var(--specular);
    gap: 12px;
  }
  .review-progress-track {
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    background: transparent;
    pointer-events: none;
  }
  .review-progress-fill {
    height: 100%;
    width: 0%;
    background: var(--sonar);
    transition: width 0.25s var(--ease);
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
    font-weight: 700;
    font-size: 14.5px;
    letter-spacing: -0.025em;
    color: var(--text-primary);
    white-space: nowrap;
  }
  .sonar-logo {
    width: 20px;
    height: 20px;
    flex-shrink: 0;
    color: var(--sonar);
  }
  .topbar-slash {
    color: var(--border-strong);
    user-select: none;
  }
  .repo-meta {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .repo-name {
    color: var(--text-primary);
    font-size: var(--text-sm);
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 148px;
  }
  .mode-select {
    height: 26px;
    padding: 0 8px;
    border-radius: 6px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-subtle);
    color: var(--text-secondary);
    font-size: var(--text-xs);
    font-weight: 500;
    cursor: pointer;
    transition: border-color 0.14s var(--ease), color 0.14s var(--ease), background-color 0.14s var(--ease);
  }
  .mode-select:hover { border-color: var(--border-strong); color: var(--text-primary); }
  .live-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--sonar);
    box-shadow: 0 0 0 3px var(--sonar-soft);
    flex-shrink: 0;
    transition: transform 0.2s var(--ease), box-shadow 0.2s var(--ease);
  }
  .live-dot.pulse {
    transform: scale(1.45);
    box-shadow: 0 0 0 6px var(--sonar-soft);
  }
  .live-dot.offline {
    background: var(--medium);
    box-shadow: none;
  }

  /* 顶部精简遥测条 */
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
  .metric-val { color: var(--text-primary); font-weight: 600; }
  .metric-add { color: var(--green-text); font-family: var(--mono); font-weight: 500; }
  .metric-del { color: var(--critical-text); font-family: var(--mono); font-weight: 500; }
  .metric-btn {
    border: none;
    background: transparent;
    color: inherit;
    font-size: inherit;
    padding: 3px 7px;
    border-radius: 5px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    transition: background-color 0.14s var(--ease);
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
  .sev-dot.ok { background: var(--sonar); }
  .sev-dot.muted { background: var(--text-muted); }

  /* 按钮系统 */
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 30px;
    padding: 0 11px;
    border-radius: 7px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: var(--text-sm);
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    box-shadow: var(--specular);
    transition: background-color 0.14s var(--ease), border-color 0.14s var(--ease), color 0.14s var(--ease);
  }
  .btn:hover:not(:disabled) {
    background: var(--bg-hover);
    border-color: var(--border-strong);
  }
  .btn:disabled { opacity: 0.42; cursor: not-allowed; }
  .btn-icon { width: 30px; padding: 0; }
  .btn-primary {
    background: var(--ink-btn-bg);
    border-color: var(--ink-btn-bg);
    color: var(--ink-btn-text);
    box-shadow: none;
  }
  .btn-primary:hover:not(:disabled) {
    background: var(--ink-btn-hover);
    border-color: var(--ink-btn-hover);
  }
  .btn-sonar {
    background: var(--sonar);
    border-color: var(--sonar);
    color: #ffffff;
    box-shadow: none;
  }
  .btn-sonar:hover:not(:disabled) {
    background: var(--sonar-hover);
    border-color: var(--sonar-hover);
  }
  .btn-danger {
    background: transparent;
    border-color: var(--border-subtle);
    color: var(--critical-text);
  }
  .btn-danger:hover:not(:disabled) {
    background: var(--critical-soft);
    border-color: var(--critical-border);
  }
  .btn-ghost {
    background: transparent;
    border-color: transparent;
    color: var(--text-secondary);
    box-shadow: none;
  }
  .btn-ghost:hover:not(:disabled) {
    background: var(--bg-hover);
    color: var(--text-primary);
  }
  .btn-sm { height: 26px; padding: 0 9px; font-size: var(--text-xs); border-radius: 6px; }
  .btn-count {
    font-family: var(--mono);
    font-size: var(--text-xs);
    font-variant-numeric: tabular-nums;
    padding: 0 5px;
    border-radius: 999px;
    background: rgba(16, 185, 129, 0.24);
    color: inherit;
  }

  /* 主体工作区 */
  .workspace {
    flex: 1;
    display: flex;
    min-height: 0;
    position: relative;
  }

  /* 左侧可拖拽导航栏 */
  .sidebar {
    width: var(--sidebar-w, 296px);
    flex-shrink: 0;
    background: var(--bg-sidebar);
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .sidebar.collapsed,
  .sidebar-resizer.collapsed {
    display: none;
  }
  .sidebar-resizer {
    width: 5px;
    flex-shrink: 0;
    cursor: col-resize;
    background: transparent;
    border-left: 1px solid var(--border-subtle);
    transition: background-color 0.14s var(--ease), border-color 0.14s var(--ease);
  }
  .sidebar-resizer:hover,
  .sidebar-resizer.dragging {
    background: var(--sonar-soft);
    border-left-color: var(--sonar);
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
    border-radius: 7px;
    background: var(--bg-canvas);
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
    border-radius: 5px;
    cursor: pointer;
    transition: background-color 0.14s var(--ease), color 0.14s var(--ease);
  }
  .segmented button:hover:not(.active) { color: var(--text-primary); }
  .segmented button.active {
    background: var(--bg-surface);
    color: var(--text-primary);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);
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
    height: 30px;
    padding: 0 26px 0 28px;
    border-radius: 7px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: var(--text-sm);
    transition: border-color 0.14s var(--ease);
  }
  .search-input::placeholder { color: var(--text-muted); }
  .search-input:focus { border-color: var(--sonar-border); outline: none; }
  .search-kbd {
    position: absolute;
    right: 7px;
    font-size: 10.5px;
    font-family: var(--mono);
    color: var(--text-muted);
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--bg-subtle);
    border: 1px solid var(--border-subtle);
  }

  .sidebar-filter-bar {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
  }
  .sf-tab {
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-muted);
    font-size: var(--text-xs);
    font-weight: 500;
    padding: 4px 6px;
    border-radius: 5px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    font-variant-numeric: tabular-nums;
    transition: background-color 0.14s var(--ease), color 0.14s var(--ease), border-color 0.14s var(--ease);
  }
  .sf-tab:hover { background: var(--bg-hover); color: var(--text-primary); }
  .sf-tab.active {
    background: var(--bg-surface);
    border-color: var(--border-subtle);
    color: var(--text-primary);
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
    font-weight: 600;
    color: var(--text-secondary);
    transition: background-color 0.12s var(--ease), color 0.12s var(--ease);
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
    margin-top: 2px;
    border-radius: 7px;
    cursor: pointer;
    position: relative;
    transition: background-color 0.12s var(--ease);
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
    width: 2.5px;
    border-radius: 2px;
    background: var(--sonar);
  }
  .nav-item.reviewed .nav-title {
    color: var(--text-muted);
    text-decoration: line-through;
    text-decoration-color: var(--border-strong);
  }
  .nav-item.active.reviewed .nav-title { color: var(--text-secondary); }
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
  .nav-meta.m-risk { color: var(--critical-text); font-weight: 600; }
  .nav-meta.m-sig { color: var(--high-text); }
  .nav-meta.m-add { color: var(--green-text); }
  .nav-meta.m-del { color: var(--critical-text); }

  /* 5 格比例 Diff 指示块 */
  .diff-meter {
    display: inline-flex;
    gap: 1.5px;
    align-items: center;
  }
  .diff-meter i {
    display: block;
    width: 4px;
    height: 7px;
    border-radius: 1px;
    background: var(--border-subtle);
  }
  .diff-meter i.a { background: var(--green); }
  .diff-meter i.d { background: var(--critical); }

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
    transition: opacity 0.12s var(--ease), background-color 0.12s var(--ease), border-color 0.12s var(--ease);
  }
  .nav-item:hover .review-check,
  .review-check:focus-visible,
  .review-check.checked { opacity: 1; }
  .review-check.checked {
    background: var(--sonar);
    border-color: var(--sonar);
    color: #ffffff;
  }

  .sidebar-footer {
    padding: 8px 10px;
    border-top: 1px solid var(--border-subtle);
    font-size: var(--text-xs);
    color: var(--text-muted);
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-variant-numeric: tabular-nums;
  }

  /* 中央主审查台 */
  .main-pane {
    flex: 1;
    overflow-y: auto;
    padding: 18px 26px 56px;
    min-width: 0;
  }
  .main-inner {
    max-width: 1280px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  /* 声纳体检总览条（Verdict Instrument Strip） */
  .verdict-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 14px 18px;
    border-radius: 10px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    box-shadow: var(--shadow-card), var(--specular);
    position: relative;
    overflow: hidden;
  }
  .verdict-strip::before {
    content: '';
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 3px;
    background: var(--sonar);
  }
  .verdict-strip.state-critical::before { background: var(--critical); }
  .verdict-strip.state-high::before { background: var(--high); }
  .verdict-left {
    display: flex;
    align-items: center;
    gap: 14px;
    min-width: 0;
  }
  .verdict-beacon {
    width: 36px;
    height: 36px;
    border-radius: 9px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    background: var(--sonar-soft);
    color: var(--sonar);
    border: 1px solid var(--sonar-border);
  }
  .verdict-strip.state-critical .verdict-beacon {
    background: var(--critical-soft);
    color: var(--critical-text);
    border-color: var(--critical-border);
  }
  .verdict-strip.state-high .verdict-beacon {
    background: var(--high-soft);
    color: var(--high-text);
    border-color: var(--high-border);
  }
  .verdict-title {
    font-size: 15px;
    font-weight: 600;
    color: var(--text-primary);
    letter-spacing: -0.015em;
  }
  .verdict-sub {
    margin-top: 2px;
    font-size: var(--text-sm);
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }
  .verdict-right {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-shrink: 0;
  }
  .ring-wrap {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--text-xs);
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }
  .ring-svg { width: 28px; height: 28px; transform: rotate(-90deg); }
  .ring-bg { fill: none; stroke: var(--border-subtle); stroke-width: 3; }
  .ring-fg { fill: none; stroke: var(--sonar); stroke-width: 3; stroke-linecap: round; transition: stroke-dashoffset 0.25s var(--ease); }

  /* 通用面板 */
  .panel {
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: 10px;
    box-shadow: var(--shadow-card);
    overflow: clip;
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
    min-height: 44px;
  }
  .panel-hdr.sticky-hdr {
    position: sticky;
    top: 0;
    z-index: 12;
    border-top-left-radius: 9px;
    border-top-right-radius: 9px;
    box-shadow: var(--shadow-sticky);
  }
  .panel-hdr-left {
    display: flex;
    align-items: center;
    gap: 8px;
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

  /* 风险雷达 */
  .filter-tabs {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }
  .filter-tab {
    font-size: var(--text-xs);
    padding: 4px 8px;
    border-radius: 5px;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    font-variant-numeric: tabular-nums;
    transition: background-color 0.12s var(--ease), color 0.12s var(--ease);
  }
  .filter-tab:hover { background: var(--bg-hover); color: var(--text-primary); }
  .filter-tab.active {
    background: var(--bg-active);
    color: var(--text-primary);
    font-weight: 600;
  }

  .risk-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    padding: 12px 14px;
    border-bottom: 1px solid var(--border-subtle);
    transition: background-color 0.12s var(--ease);
  }
  .risk-row:last-child { border-bottom: none; }
  .risk-row:hover { background: var(--bg-hover); }
  .risk-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .risk-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .risk-sev-text { font-size: var(--text-sm); font-weight: 600; }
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
    font-weight: 600;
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
  .caller-link {
    background: transparent;
    border: none;
    padding: 0;
    cursor: pointer;
    font-family: inherit;
    font-size: inherit;
  }
  .caller-link:hover { text-decoration: underline; }

  /* Blast Radius 影响面图谱 + 调用方源码只读预览面板 */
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
  .blast-svg.has-hover .blast-edge.hi { opacity: 1; stroke-width: 2.2; }

  .caller-peek {
    border-top: 1px solid var(--border-subtle);
    background: var(--bg-canvas);
  }
  .caller-peek-hdr {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 14px;
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border-subtle);
    gap: 10px;
    flex-wrap: wrap;
  }
  .peek-table {
    width: 100%;
    border-collapse: collapse;
    font-family: var(--mono);
    font-size: 12.5px;
    line-height: 1.6;
  }
  .peek-tr.hi td { background: var(--critical-soft); }
  .peek-tr.hi td.ln { color: var(--critical-text); font-weight: 600; }

  /* Diff 视图 + 展开上下文 + 行内风险 */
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
    gap: 10px;
  }
  .hunk-bar-left {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .diff-wrap { overflow-x: auto; }
  .diff-table {
    width: 100%;
    border-collapse: collapse;
    font-family: var(--mono);
    font-size: 13px;
    line-height: 1.68;
    table-layout: fixed;
  }
  .diff-table.unified .col-ln { width: 52px; }
  .diff-table.unified .col-act { width: 28px; }
  .diff-table.split .col-ln { width: 50px; }
  .diff-table.split .col-code { width: calc(50% - 50px); }
  .diff-tr.add td { background: var(--diff-add-bg); }
  .diff-tr.add td.ln { background: var(--diff-add-gutter); color: var(--green-text); }
  .diff-tr.del td { background: var(--diff-del-bg); }
  .diff-tr.del td.ln { background: var(--diff-del-gutter); color: var(--critical-text); }
  .diff-tr.ctx-extra td { background: var(--bg-subtle); opacity: 0.92; }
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
  .ln-risk-dot {
    display: inline-block;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    margin-right: 4px;
    vertical-align: middle;
  }
  .ln-risk-dot.critical { background: var(--critical); }
  .ln-risk-dot.high { background: var(--high); }
  .ln-risk-dot.medium { background: var(--medium); }
  .ln-risk-dot.info { background: var(--info); }

  td.act {
    text-align: center;
    vertical-align: top;
    padding: 3px 2px 0;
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
    transition: opacity 0.12s var(--ease), background-color 0.12s var(--ease);
  }
  .diff-tr:hover .line-add-btn,
  .line-add-btn:focus-visible { opacity: 1; }
  .line-add-btn:hover {
    background: var(--sonar);
    border-color: var(--sonar);
    color: #ffffff;
  }

  /* 行内风险卡片 */
  .inline-risk-row td {
    background: var(--bg-subtle) !important;
    padding: 8px 16px;
    border-top: 1px solid var(--border-subtle);
    border-bottom: 1px solid var(--border-subtle);
  }
  .inline-risk-card {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 14px;
    padding: 9px 12px;
    border-radius: 7px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-left-width: 3px;
    font-family: var(--sans);
  }
  .inline-risk-card.sev-critical { border-left-color: var(--critical); }
  .inline-risk-card.sev-high { border-left-color: var(--high); }
  .inline-risk-card.sev-medium { border-left-color: var(--medium); }
  .inline-risk-card.sev-info { border-left-color: var(--info); }

  /* 词级差异与语法高亮 */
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
    min-height: 74px;
    padding: 8px 10px;
    border-radius: 7px;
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
    border-radius: 7px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    margin-bottom: 6px;
    font-family: var(--sans);
    font-size: var(--text-sm);
  }
  .inline-comment-row:last-child { margin-bottom: 0; }

  /* 右侧 Agent 审查闭环抽屉 */
  .drawer-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.38);
    display: none;
    z-index: 40;
  }
  .drawer-backdrop.open { display: block; }
  .drawer {
    position: fixed;
    top: 0;
    right: 0;
    width: 460px;
    max-width: 94vw;
    height: 100vh;
    background: var(--bg-surface);
    border-left: 1px solid var(--border-subtle);
    box-shadow: var(--shadow-overlay);
    transform: translateX(100%);
    visibility: hidden;
    transition: transform 0.2s var(--ease), visibility 0.2s var(--ease);
    z-index: 50;
    display: flex;
    flex-direction: column;
  }
  .drawer.open { transform: translateX(0); visibility: visible; }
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
    border-radius: 7px;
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
    font-size: var(--text-xs);
    line-height: 1.55;
    padding: 10px 12px;
    border-radius: 7px;
    background: var(--bg-canvas);
    border: 1px solid var(--border-subtle);
    color: var(--text-secondary);
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 240px;
    overflow-y: auto;
  }

  /* 弹窗与快捷键面板 */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.5);
    display: none;
    align-items: center;
    justify-content: center;
    z-index: 60;
    padding: 16px;
  }
  .modal-backdrop.open { display: flex; }
  .modal {
    width: 420px;
    max-width: 100%;
    background: var(--bg-surface);
    border: 1px solid var(--border-strong);
    border-radius: 10px;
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
  .shortcut-grid {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .shortcut-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: var(--text-sm);
    color: var(--text-secondary);
  }
  .kbd {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 22px;
    height: 22px;
    padding: 0 6px;
    border-radius: 4px;
    border: 1px solid var(--border-strong);
    background: var(--bg-subtle);
    color: var(--text-primary);
    font-family: var(--mono);
    font-size: var(--text-xs);
    font-weight: 500;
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
  .empty-actions {
    margin-top: 14px;
    display: inline-flex;
    gap: 8px;
    flex-wrap: wrap;
    justify-content: center;
  }

  .toast {
    position: fixed;
    bottom: 20px;
    right: 20px;
    padding: 9px 14px;
    border-radius: 7px;
    background: var(--ink-btn-bg);
    color: var(--ink-btn-text);
    box-shadow: var(--shadow-toast);
    font-size: var(--text-sm);
    font-weight: 500;
    display: none;
    z-index: 70;
  }

  ::-webkit-scrollbar { width: 7px; height: 7px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: var(--border-strong); border-radius: 999px; }
  ::-webkit-scrollbar-thumb:hover { background: var(--text-muted); }

  @media (max-width: 960px) {
    .topbar-center { display: none; }
    .sidebar { width: 244px; }
    .main-pane { padding: 14px 14px 36px; }
  }
  @media (max-width: 680px) {
    .topbar { padding: 0 10px; gap: 6px; }
    .topbar-left, .topbar-right { gap: 4px; }
    .repo-meta, .topbar-slash, #shortcutBtn, #undoBtn:disabled { display: none; }
    .btn { padding: 0 8px; font-size: 12px; }
    .verdict-strip { flex-direction: column; align-items: flex-start; }
    .risk-row, .inline-risk-card { flex-direction: column; align-items: stretch; gap: 10px; }
    .risk-actions { flex-wrap: wrap; }
    .workspace { flex-direction: column; }
    .sidebar { width: 100%; max-height: 36vh; border-bottom: 1px solid var(--border-subtle); }
    .sidebar-resizer { display: none; }
    .main-pane { padding: 12px 10px 32px; }
  }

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
