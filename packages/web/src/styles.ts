/**
 * DiffSonar 本地审查台完整样式表。
 * 设计风格：Linear / Zed 极客工程美学，支持深色（默认）与浅色双主题切换，零外部字体或 CDN 依赖。
 */
export function renderStyles(): string {
  return `
  :root {
    --bg-canvas: #080c14;
    --bg-surface: #0e1420;
    --bg-elevated: #141c2c;
    --bg-hover: #1a2438;
    --bg-active: #162842;
    --border-subtle: rgba(148, 163, 184, 0.14);
    --border-strong: rgba(148, 163, 184, 0.26);
    --text-primary: #eef2f7;
    --text-secondary: #9aa7bd;
    --text-muted: #64748b;
    --accent: #38bdf8;
    --accent-soft: rgba(56, 189, 248, 0.14);
    --accent-border: rgba(56, 189, 248, 0.42);
    --critical: #ef4444;
    --critical-soft: rgba(239, 68, 68, 0.14);
    --critical-text: #fca5a5;
    --high: #f97316;
    --high-soft: rgba(249, 115, 22, 0.14);
    --high-text: #fdba74;
    --medium: #eab308;
    --medium-soft: rgba(234, 179, 8, 0.14);
    --medium-text: #fde047;
    --info: #3b82f6;
    --info-soft: rgba(59, 130, 246, 0.14);
    --info-text: #93c5fd;
    --green: #22c55e;
    --green-soft: rgba(34, 197, 94, 0.14);
    --green-text: #86efac;
    --purple: #a855f7;
    --purple-soft: rgba(168, 85, 247, 0.14);
    --diff-add-bg: rgba(34, 197, 94, 0.11);
    --diff-add-gutter: rgba(34, 197, 94, 0.2);
    --diff-add-word: rgba(34, 197, 94, 0.34);
    --diff-del-bg: rgba(239, 68, 68, 0.12);
    --diff-del-gutter: rgba(239, 68, 68, 0.22);
    --diff-del-word: rgba(239, 68, 68, 0.36);
    --syn-kw: #c084fc;
    --syn-str: #86efac;
    --syn-num: #fbbf24;
    --syn-cmt: #64748b;
    --syn-type: #38bdf8;
    --syn-fn: #60a5fa;
    --shadow-lg: 0 18px 48px rgba(0, 0, 0, 0.48);
    --mono: 'JetBrains Mono', 'Cascadia Code', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    --sans: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
  }

  [data-theme="light"] {
    --bg-canvas: #f5f7fb;
    --bg-surface: #ffffff;
    --bg-elevated: #f8fafc;
    --bg-hover: #eef2f7;
    --bg-active: #e0f2fe;
    --border-subtle: rgba(15, 23, 42, 0.1);
    --border-strong: rgba(15, 23, 42, 0.18);
    --text-primary: #0f172a;
    --text-secondary: #475569;
    --text-muted: #64748b;
    --accent: #0284c7;
    --accent-soft: rgba(2, 132, 199, 0.1);
    --accent-border: rgba(2, 132, 199, 0.35);
    --critical-soft: rgba(239, 68, 68, 0.1);
    --critical-text: #b91c1c;
    --high-soft: rgba(249, 115, 22, 0.12);
    --high-text: #c2410c;
    --medium-soft: rgba(234, 179, 8, 0.16);
    --medium-text: #a16207;
    --info-soft: rgba(59, 130, 246, 0.12);
    --info-text: #1d4ed8;
    --green-soft: rgba(34, 197, 94, 0.12);
    --green-text: #15803d;
    --diff-add-bg: rgba(34, 197, 94, 0.12);
    --diff-add-gutter: rgba(34, 197, 94, 0.22);
    --diff-add-word: rgba(34, 197, 94, 0.32);
    --diff-del-bg: rgba(239, 68, 68, 0.11);
    --diff-del-gutter: rgba(239, 68, 68, 0.2);
    --diff-del-word: rgba(239, 68, 68, 0.3);
    --syn-kw: #7c3aed;
    --syn-str: #15803d;
    --syn-num: #b45309;
    --syn-cmt: #94a3b8;
    --syn-type: #0369a1;
    --syn-fn: #2563eb;
    --shadow-lg: 0 18px 40px rgba(15, 23, 42, 0.14);
  }

  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; padding: 0; }
  body {
    background: var(--bg-canvas);
    color: var(--text-primary);
    font-family: var(--sans);
    font-size: 13px;
    line-height: 1.5;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    -webkit-font-smoothing: antialiased;
  }

  /* 顶部指挥栏 */
  .topbar {
    height: 54px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 16px;
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border-subtle);
    background-image: radial-gradient(600px 90px at 14% 0%, rgba(56, 189, 248, 0.09), transparent);
    gap: 12px;
  }
  .topbar-left, .topbar-center, .topbar-right {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 9px;
    font-weight: 700;
    font-size: 14px;
    letter-spacing: -0.01em;
    white-space: nowrap;
  }
  .sonar-logo {
    width: 24px;
    height: 24px;
    flex-shrink: 0;
  }
  .live-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    font-weight: 600;
    color: var(--text-secondary);
    padding: 3px 9px;
    border-radius: 999px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    font-variant-numeric: tabular-nums;
  }
  .live-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--green);
    box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.2);
    transition: transform 0.2s ease, box-shadow 0.2s ease;
  }
  .live-dot.pulse {
    transform: scale(1.45);
    box-shadow: 0 0 0 6px rgba(34, 197, 94, 0.35);
  }
  .live-dot.offline {
    background: var(--medium);
    box-shadow: none;
  }

  /* 指标胶囊 */
  .telemetry {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    font-variant-numeric: tabular-nums;
  }
  .stat-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: 8px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    font-size: 12px;
    color: var(--text-secondary);
  }
  .stat-chip strong { color: var(--text-primary); font-weight: 600; }
  .stat-chip.clickable { cursor: pointer; transition: border-color 0.15s, background 0.15s; }
  .stat-chip.clickable:hover { border-color: var(--border-strong); background: var(--bg-hover); }
  .stat-chip.sev-crit { background: var(--critical-soft); border-color: rgba(239, 68, 68, 0.35); color: var(--critical-text); }
  .stat-chip.sev-high { background: var(--high-soft); border-color: rgba(249, 115, 22, 0.35); color: var(--high-text); }
  .stat-chip.sev-med { background: var(--medium-soft); border-color: rgba(234, 179, 8, 0.35); color: var(--medium-text); }
  .stat-chip.sev-ok { background: var(--green-soft); border-color: rgba(34, 197, 94, 0.3); color: var(--green-text); }
  .mini-bar {
    width: 44px;
    height: 5px;
    border-radius: 999px;
    background: var(--bg-hover);
    overflow: hidden;
    display: flex;
  }
  .mini-bar-add { background: var(--green); height: 100%; }
  .mini-bar-del { background: var(--critical); height: 100%; }
  .mini-bar-noise { background: var(--accent); height: 100%; }

  /* 按钮系统 */
  .btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 11px;
    border-radius: 7px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-primary);
    font-size: 12px;
    font-weight: 500;
    font-family: var(--sans);
    cursor: pointer;
    transition: all 0.14s ease;
    white-space: nowrap;
  }
  .btn:hover:not(:disabled) {
    background: var(--bg-hover);
    border-color: var(--border-strong);
  }
  .btn:disabled { opacity: 0.42; cursor: not-allowed; }
  .btn-icon { width: 30px; padding: 0; justify-content: center; }
  .btn-primary {
    background: linear-gradient(180deg, #0ea5e9 0%, #0284c7 100%);
    border-color: #38bdf8;
    color: #ffffff;
    box-shadow: 0 1px 10px rgba(14, 165, 233, 0.25);
  }
  .btn-primary:hover:not(:disabled) {
    background: linear-gradient(180deg, #38bdf8 0%, #0369a1 100%);
    border-color: #7dd3fc;
  }
  .btn-danger {
    background: var(--critical-soft);
    border-color: rgba(239, 68, 68, 0.35);
    color: var(--critical-text);
  }
  .btn-danger:hover:not(:disabled) {
    background: rgba(239, 68, 68, 0.24);
    border-color: rgba(239, 68, 68, 0.6);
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
  .btn-sm { height: 25px; padding: 0 8px; font-size: 11px; border-radius: 6px; }

  /* 主体三区布局 */
  .workspace {
    flex: 1;
    display: flex;
    min-height: 0;
    position: relative;
  }

  /* 左侧语义导航栏 */
  .sidebar {
    width: 324px;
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
    padding: 3px;
    border-radius: 8px;
    background: var(--bg-canvas);
    border: 1px solid var(--border-subtle);
    gap: 3px;
  }
  .segmented button {
    border: none;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 500;
    padding: 5px 8px;
    border-radius: 6px;
    cursor: pointer;
    transition: all 0.14s;
  }
  .segmented button.active {
    background: var(--bg-elevated);
    color: var(--text-primary);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
  }
  .search-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }
  .search-input {
    width: 100%;
    height: 30px;
    padding: 0 28px 0 10px;
    border-radius: 7px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-canvas);
    color: var(--text-primary);
    font-size: 12px;
    outline: none;
    font-family: var(--sans);
  }
  .search-input:focus { border-color: var(--accent); }
  .search-kbd {
    position: absolute;
    right: 7px;
    font-size: 10px;
    font-family: var(--mono);
    color: var(--text-muted);
    padding: 1px 4px;
    border-radius: 4px;
    border: 1px solid var(--border-subtle);
  }

  .sidebar-scroll {
    flex: 1;
    overflow-y: auto;
    padding: 8px;
  }
  .nav-group { margin-bottom: 10px; }
  .nav-group-hdr {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 5px 8px;
    border-radius: 6px;
    cursor: pointer;
    user-select: none;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-secondary);
    border-left: 2px solid transparent;
  }
  .nav-group-hdr:hover { background: var(--bg-hover); }
  .nav-group-hdr.g-risks { border-left-color: var(--critical); color: var(--critical-text); }
  .nav-group-hdr.g-contracts { border-left-color: var(--high); color: var(--high-text); }
  .nav-group-hdr.g-core_logic { border-left-color: var(--accent); }
  .nav-group-hdr.g-tests { border-left-color: var(--purple); }
  .nav-group-hdr.g-docs { border-left-color: var(--info); }
  .nav-group-hdr.g-collapsed_noise { border-left-color: var(--text-muted); color: var(--text-muted); }

  .nav-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 9px;
    margin-top: 2px;
    border-radius: 7px;
    cursor: pointer;
    border: 1px solid transparent;
    transition: background 0.12s, border-color 0.12s;
  }
  .nav-item:hover { background: var(--bg-hover); }
  .nav-item.active {
    background: var(--bg-active);
    border-color: var(--accent-border);
  }
  .nav-item-main {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .kind-dot {
    width: 22px;
    height: 20px;
    border-radius: 5px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-family: var(--mono);
    font-size: 10px;
    font-weight: 700;
    flex-shrink: 0;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    color: var(--accent);
  }
  .kind-dot.k-risk { background: var(--critical-soft); color: var(--critical-text); border-color: rgba(239, 68, 68, 0.3); }
  .kind-dot.k-file { color: var(--text-secondary); }
  .nav-title {
    font-size: 12px;
    font-weight: 500;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .nav-sub {
    font-size: 11px;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--mono);
  }
  .tag {
    font-size: 10px;
    font-weight: 600;
    padding: 2px 6px;
    border-radius: 5px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    color: var(--text-secondary);
    flex-shrink: 0;
    font-family: var(--mono);
  }
  .tag.t-risk { background: var(--critical-soft); border-color: rgba(239, 68, 68, 0.35); color: var(--critical-text); }
  .tag.t-sig { background: var(--high-soft); border-color: rgba(249, 115, 22, 0.35); color: var(--high-text); }
  .tag.t-add { background: var(--green-soft); border-color: rgba(34, 197, 94, 0.35); color: var(--green-text); }
  .tag.t-del { background: var(--critical-soft); border-color: rgba(239, 68, 68, 0.35); color: var(--critical-text); }
  .tag.t-ok { background: var(--green-soft); border-color: rgba(34, 197, 94, 0.35); color: var(--green-text); }

  .sidebar-footer {
    padding: 8px 12px;
    border-top: 1px solid var(--border-subtle);
    font-size: 11px;
    color: var(--text-muted);
    display: flex;
    justify-content: space-between;
  }

  /* 中央主审查区 */
  .main-pane {
    flex: 1;
    overflow-y: auto;
    padding: 16px 20px 40px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    min-width: 0;
  }

  .card {
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: 11px;
    overflow: hidden;
  }
  .card-hdr {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 14px;
    background: var(--bg-elevated);
    border-bottom: 1px solid var(--border-subtle);
    gap: 10px;
    flex-wrap: wrap;
  }
  .card-hdr-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .card-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--text-primary);
  }

  /* 风险雷达面板 */
  .filter-pills {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .filter-pill {
    font-size: 11px;
    padding: 3px 8px;
    border-radius: 999px;
    border: 1px solid var(--border-subtle);
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }
  .filter-pill.active {
    background: var(--accent-soft);
    border-color: var(--accent-border);
    color: var(--accent);
    font-weight: 600;
  }
  .risk-item {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 14px;
    padding: 12px 14px;
    border-bottom: 1px solid var(--border-subtle);
    border-left: 3px solid transparent;
    transition: background 0.12s;
  }
  .risk-item:last-child { border-bottom: none; }
  .risk-item:hover { background: var(--bg-hover); }
  .risk-item.sev-critical { border-left-color: var(--critical); }
  .risk-item.sev-high { border-left-color: var(--high); }
  .risk-item.sev-medium { border-left-color: var(--medium); }
  .risk-item.sev-info { border-left-color: var(--info); }
  .risk-meta {
    display: flex;
    align-items: center;
    gap: 7px;
    flex-wrap: wrap;
  }
  .sev-badge {
    font-size: 10px;
    font-weight: 700;
    padding: 2px 6px;
    border-radius: 4px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .sev-badge.critical { background: var(--critical-soft); color: var(--critical-text); }
  .sev-badge.high { background: var(--high-soft); color: var(--high-text); }
  .sev-badge.medium { background: var(--medium-soft); color: var(--medium-text); }
  .sev-badge.info { background: var(--info-soft); color: var(--info-text); }
  .risk-loc {
    font-family: var(--mono);
    font-size: 12px;
    color: var(--accent);
    cursor: pointer;
    text-decoration: none;
  }
  .risk-loc:hover { text-decoration: underline; }
  .risk-summary {
    margin-top: 4px;
    font-size: 12px;
    color: var(--text-secondary);
  }
  .caller-chips {
    margin-top: 7px;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  /* Blast Radius SVG 影响面图谱 */
  .blast-body {
    padding: 12px 14px;
    overflow-x: auto;
  }
  .blast-legend {
    display: flex;
    align-items: center;
    gap: 14px;
    font-size: 11px;
    color: var(--text-secondary);
    flex-wrap: wrap;
  }
  .legend-dot {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    margin-right: 5px;
  }
  .blast-svg { display: block; width: 100%; min-width: 660px; }
  .blast-node { cursor: pointer; transition: opacity 0.15s; }
  .blast-edge { transition: opacity 0.15s, stroke-width 0.15s; }
  .blast-svg.has-hover .blast-node { opacity: 0.28; }
  .blast-svg.has-hover .blast-edge { opacity: 0.14; }
  .blast-svg.has-hover .blast-node.hi { opacity: 1; }
  .blast-svg.has-hover .blast-edge.hi { opacity: 1; stroke-width: 2.2; }

  /* 增强型 Diff 视图 */
  .hunk-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 14px;
    background: var(--bg-canvas);
    border-top: 1px solid var(--border-subtle);
    border-bottom: 1px solid var(--border-subtle);
    font-family: var(--mono);
    font-size: 11px;
    color: var(--accent);
  }
  .diff-wrap { overflow-x: auto; }
  .diff-table {
    width: 100%;
    border-collapse: collapse;
    font-family: var(--mono);
    font-size: 12px;
    line-height: 1.58;
    table-layout: fixed;
  }
  .diff-table.unified .col-ln { width: 46px; }
  .diff-table.unified .col-act { width: 26px; }
  .diff-table.split .col-ln { width: 44px; }
  .diff-table.split .col-code { width: calc(50% - 44px); }
  .diff-tr.add td { background: var(--diff-add-bg); }
  .diff-tr.add td.ln { background: var(--diff-add-gutter); color: var(--green-text); }
  .diff-tr.del td { background: var(--diff-del-bg); }
  .diff-tr.del td.ln { background: var(--diff-del-gutter); color: var(--critical-text); }
  .diff-tr.flash td { outline: 1px solid var(--accent); }
  .diff-td-add { background: var(--diff-add-bg); }
  .diff-td-del { background: var(--diff-del-bg); }
  .diff-td-empty { background: var(--bg-elevated); opacity: 0.55; }
  td.ln {
    text-align: right;
    padding: 0 8px;
    color: var(--text-muted);
    user-select: none;
    border-right: 1px solid var(--border-subtle);
    vertical-align: top;
    font-variant-numeric: tabular-nums;
  }
  td.act {
    text-align: center;
    vertical-align: top;
    padding: 0 2px;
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
    border: none;
    border-radius: 4px;
    background: var(--accent);
    color: #080c14;
    font-weight: 700;
    font-size: 12px;
    line-height: 18px;
    padding: 0;
    cursor: pointer;
    transition: opacity 0.12s, transform 0.12s;
  }
  .diff-tr:hover .line-add-btn { opacity: 1; }
  .line-add-btn:hover { transform: scale(1.1); }

  /* 词级 Diff 与轻量语法高亮 */
  .w-add { background: var(--diff-add-word); border-radius: 3px; padding: 0 1px; }
  .w-del { background: var(--diff-del-word); border-radius: 3px; padding: 0 1px; }
  .tok-kw { color: var(--syn-kw); font-weight: 500; }
  .tok-str { color: var(--syn-str); }
  .tok-num { color: var(--syn-num); }
  .tok-cmt { color: var(--syn-cmt); font-style: italic; }
  .tok-type { color: var(--syn-type); }

  /* 行内评论框与已留评论条 */
  .inline-thread-row td {
    background: var(--bg-elevated) !important;
    padding: 10px 14px;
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
    min-height: 68px;
    padding: 8px 10px;
    border-radius: 7px;
    border: 1px solid var(--accent-border);
    background: var(--bg-canvas);
    color: var(--text-primary);
    font-family: var(--sans);
    font-size: 12px;
    resize: vertical;
    outline: none;
  }
  .inline-comment-card {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 10px;
    padding: 8px 10px;
    border-radius: 7px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    margin-bottom: 6px;
    font-family: var(--sans);
    font-size: 12px;
  }

  /* 右侧 Agent 反馈抽屉 */
  .drawer-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.45);
    display: none;
    z-index: 40;
  }
  .drawer-backdrop.open { display: block; }
  .drawer {
    position: fixed;
    top: 0;
    right: 0;
    width: 440px;
    max-width: 92vw;
    height: 100vh;
    background: var(--bg-surface);
    border-left: 1px solid var(--border-strong);
    box-shadow: var(--shadow-lg);
    transform: translateX(100%);
    transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
    z-index: 50;
    display: flex;
    flex-direction: column;
  }
  .drawer.open { transform: translateX(0); }
  .drawer-body {
    flex: 1;
    overflow-y: auto;
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .prompt-preview {
    font-family: var(--mono);
    font-size: 11px;
    line-height: 1.5;
    padding: 10px;
    border-radius: 8px;
    background: var(--bg-canvas);
    border: 1px solid var(--border-subtle);
    color: var(--text-secondary);
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 240px;
    overflow-y: auto;
  }

  /* 应用内确认弹窗（替代浏览器丑陋 confirm） */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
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
    border-radius: 12px;
    box-shadow: var(--shadow-lg);
    overflow: hidden;
  }
  .modal-body { padding: 16px; color: var(--text-secondary); font-size: 13px; }
  .modal-footer {
    padding: 12px 16px;
    background: var(--bg-elevated);
    border-top: 1px solid var(--border-subtle);
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  .empty-state {
    padding: 44px 20px;
    text-align: center;
    color: var(--text-secondary);
  }
  .empty-state h3 { margin: 0 0 6px; font-size: 15px; color: var(--text-primary); }

  .toast {
    position: fixed;
    bottom: 20px;
    right: 20px;
    padding: 10px 14px;
    border-radius: 9px;
    background: var(--bg-elevated);
    border: 1px solid var(--accent-border);
    color: var(--text-primary);
    box-shadow: var(--shadow-lg);
    font-size: 12px;
    font-weight: 500;
    display: none;
    z-index: 70;
  }

  /* 滚动条精细化 */
  ::-webkit-scrollbar { width: 8px; height: 8px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: rgba(148, 163, 184, 0.22); border-radius: 999px; }
  ::-webkit-scrollbar-thumb:hover { background: rgba(148, 163, 184, 0.38); }
`;
}
