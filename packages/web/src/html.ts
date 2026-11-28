/**
 * Self-contained local interactive Web Review Workbench for DiffSonar.
 * Zero external CDN dependencies — works 100% offline/local-first.
 */
export function renderReviewAppHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>DiffSonar — Semantic Code Review & AI Risk Radar</title>
<style>
  :root {
    --bg: #0b0f17;
    --panel: #111827;
    --panel-2: #161f30;
    --border: #243045;
    --text: #e5e7eb;
    --muted: #94a3b8;
    --accent: #38bdf8;
    --critical: #ef4444;
    --high: #f97316;
    --medium: #eab308;
    --info: #3b82f6;
    --green: #22c55e;
    --add-bg: rgba(34, 197, 94, 0.14);
    --del-bg: rgba(239, 68, 68, 0.15);
    --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    --sans: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font-family: var(--sans); height: 100vh; display: flex; flex-direction: column; overflow: hidden; }
  header { display: flex; align-items: center; justify-content: space-between; padding: 10px 16px; background: var(--panel); border-bottom: 1px solid var(--border); gap: 12px; flex-wrap: wrap; }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 15px; letter-spacing: 0.2px; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--green); box-shadow: 0 0 8px var(--green); }
  .pills { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; }
  .pill { padding: 3px 8px; border-radius: 999px; background: var(--panel-2); border: 1px solid var(--border); color: var(--muted); }
  .pill strong { color: var(--text); }
  .pill.crit { border-color: rgba(239,68,68,0.5); color: #fca5a5; }
  .pill.high { border-color: rgba(249,115,22,0.5); color: #fdba74; }
  .pill.med { border-color: rgba(234,179,8,0.5); color: #fde047; }
  .actions { display: flex; align-items: center; gap: 8px; }
  button { background: var(--panel-2); color: var(--text); border: 1px solid var(--border); border-radius: 6px; padding: 6px 10px; font-size: 12px; cursor: pointer; font-weight: 500; }
  button:hover { border-color: var(--accent); }
  button.primary { background: #0284c7; border-color: #0ea5e9; color: #fff; }
  button.primary:hover { background: #0369a1; }
  button.danger { border-color: rgba(239,68,68,0.45); color: #fca5a5; }
  button.danger:hover { background: rgba(239,68,68,0.18); }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  .layout { display: flex; flex: 1; min-height: 0; }
  aside { width: 310px; background: var(--panel); border-right: 1px solid var(--border); display: flex; flex-direction: column; min-height: 0; }
  .aside-tabs { display: flex; padding: 8px; gap: 6px; border-bottom: 1px solid var(--border); }
  .aside-tabs button { flex: 1; }
  .aside-tabs button.active { background: #1e293b; border-color: var(--accent); color: var(--accent); }
  .sidebar-list { flex: 1; overflow-y: auto; padding: 8px; }
  .group { margin-bottom: 10px; }
  .group-header { display: flex; align-items: center; justify-content: space-between; font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; color: var(--muted); padding: 6px 8px; cursor: pointer; border-radius: 6px; }
  .group-header:hover { background: var(--panel-2); }
  .unit-item { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 6px 8px; border-radius: 6px; cursor: pointer; font-size: 12px; margin-top: 2px; border: 1px solid transparent; }
  .unit-item:hover { background: var(--panel-2); }
  .unit-item.active { background: #17253b; border-color: #38bdf8; }
  .unit-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .unit-file { font-size: 11px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .badge { font-size: 10px; padding: 1px 5px; border-radius: 4px; background: var(--panel-2); border: 1px solid var(--border); color: var(--muted); flex-shrink: 0; }
  .badge.risk { border-color: rgba(239,68,68,0.5); color: #fca5a5; }
  main { flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 14px; min-width: 0; }
  .card { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
  .card-header { display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; background: var(--panel-2); border-bottom: 1px solid var(--border); gap: 10px; flex-wrap: wrap; }
  .risk-list { display: flex; flex-direction: column; }
  .risk-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 10px 14px; border-bottom: 1px solid var(--border); font-size: 13px; }
  .risk-row:last-child { border-bottom: none; }
  .sev { font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px; text-transform: uppercase; }
  .sev.critical { background: rgba(239,68,68,0.2); color: #fca5a5; }
  .sev.high { background: rgba(249,115,22,0.2); color: #fdba74; }
  .sev.medium { background: rgba(234,179,8,0.2); color: #fde047; }
  .sev.info { background: rgba(59,130,246,0.2); color: #93c5fd; }
  .hunk-header { font-family: var(--mono); font-size: 11px; color: var(--accent); background: #0f172a; padding: 6px 12px; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center; }
  .diff-table { width: 100%; border-collapse: collapse; font-family: var(--mono); font-size: 12px; line-height: 1.5; }
  .diff-line.add { background: var(--add-bg); }
  .diff-line.del { background: var(--del-bg); }
  .ln { width: 46px; text-align: right; padding: 0 8px; color: #64748b; user-select: none; border-right: 1px solid var(--border); }
  .code { padding: 0 10px; white-space: pre-wrap; word-break: break-all; }
  .add-comment-btn { opacity: 0; border: none; background: #0284c7; color: #fff; padding: 0 5px; border-radius: 3px; font-size: 11px; cursor: pointer; }
  .diff-line:hover .add-comment-btn { opacity: 1; }
  .comments-bar { padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
  .comment-item { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; padding: 8px 10px; background: var(--panel-2); border: 1px solid var(--border); border-radius: 6px; font-size: 12px; }
  .toast { position: fixed; bottom: 18px; right: 18px; background: #1e293b; border: 1px solid var(--accent); color: var(--text); padding: 10px 14px; border-radius: 8px; font-size: 12px; display: none; z-index: 50; }
  .empty { padding: 36px; text-align: center; color: var(--muted); font-size: 14px; }
</style>
</head>
<body>
<header>
  <div class="brand">
    <span class="dot" id="liveDot"></span>
    <span>DiffSonar</span>
    <span class="pill" id="modePill">working</span>
  </div>
  <div class="pills" id="metricsBar"></div>
  <div class="actions">
    <button id="refreshBtn">Refresh</button>
    <button id="undoBtn" disabled>Undo Revert (0)</button>
    <button id="copyPromptBtn" class="primary">Copy Agent Prompt (0)</button>
  </div>
</header>

<div class="layout">
  <aside>
    <div class="aside-tabs">
      <button id="tabSemantic" class="active">Semantic Order</button>
      <button id="tabFiles">Files</button>
    </div>
    <div class="sidebar-list" id="sidebarList"></div>
  </aside>
  <main id="mainPane"></main>
</div>

<div class="toast" id="toast"></div>

<script>
(() => {
  const url = new URL(window.location.href);
  const TOKEN = url.searchParams.get('token') || '';
  if (TOKEN) {
    url.searchParams.delete('token');
    window.history.replaceState({}, '', url.toString());
  }

  let state = {
    report: null,
    undoCount: 0,
    comments: [],
    viewMode: 'semantic',
    selectedUnitId: null,
    selectedFilePath: null,
    collapsedGroups: new Set(['group_collapsed_noise']),
  };

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.style.display = 'block';
    clearTimeout(window.__toastTimer);
    window.__toastTimer = setTimeout(() => { el.style.display = 'none'; }, 2800);
  }

  async function api(path, options = {}) {
    const res = await fetch(path, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + TOKEN,
        ...(options.headers || {}),
      },
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(err.error || res.statusText);
    }
    return res.json();
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function buildUnitMap(report) {
    const map = new Map();
    for (const f of report.files) {
      for (const u of f.units) map.set(u.id, { unit: u, file: f });
    }
    return map;
  }

  function renderHeader() {
    const r = state.report;
    if (!r) return;
    document.getElementById('modePill').textContent = r.target.mode + ' · ' + r.metrics.durationMs + 'ms';
    const m = r.metrics;
    const noisePct = Math.round(m.noiseReductionRatio * 100);
    document.getElementById('metricsBar').innerHTML = [
      '<span class="pill">Files <strong>' + m.filesChanged + '</strong></span>',
      '<span class="pill"><strong style="color:#4ade80">+' + m.totalAddedLines + '</strong> / <strong style="color:#f87171">-' + m.totalDeletedLines + '</strong></span>',
      '<span class="pill">Noise folded <strong>' + noisePct + '%</strong></span>',
      m.riskCounts.critical ? '<span class="pill crit">CRITICAL <strong>' + m.riskCounts.critical + '</strong></span>' : '',
      m.riskCounts.high ? '<span class="pill high">HIGH <strong>' + m.riskCounts.high + '</strong></span>' : '',
      m.riskCounts.medium ? '<span class="pill med">MEDIUM <strong>' + m.riskCounts.medium + '</strong></span>' : '',
    ].join('');
    const undoBtn = document.getElementById('undoBtn');
    undoBtn.textContent = 'Undo Revert (' + state.undoCount + ')';
    undoBtn.disabled = state.undoCount === 0;
    document.getElementById('copyPromptBtn').textContent = 'Copy Agent Prompt (' + state.comments.length + ')';
  }

  function renderSidebar() {
    const r = state.report;
    const container = document.getElementById('sidebarList');
    if (!r || r.files.length === 0) {
      container.innerHTML = '<div class="empty">No changes</div>';
      return;
    }

    if (state.viewMode === 'files') {
      container.innerHTML = r.files.map((f) => {
        const active = state.selectedFilePath === f.filePath ? ' active' : '';
        return '<div class="unit-item' + active + '" data-file="' + esc(f.filePath) + '">'
          + '<div><div class="unit-name">' + esc(f.filePath) + '</div>'
          + '<div class="unit-file">+' + f.addedLines + ' -' + f.deletedLines + '</div></div>'
          + '<span class="badge">' + esc(f.status) + '</span></div>';
      }).join('');
      container.querySelectorAll('[data-file]').forEach((el) => {
        el.addEventListener('click', () => {
          state.selectedFilePath = el.getAttribute('data-file');
          state.selectedUnitId = null;
          render();
        });
      });
      return;
    }

    const unitMap = buildUnitMap(r);
    container.innerHTML = r.readingGroups.map((g) => {
      const collapsed = state.collapsedGroups.has(g.id);
      const itemsHtml = collapsed ? '' : g.unitIds.map((uid) => {
        const entry = unitMap.get(uid);
        if (!entry) return '';
        const u = entry.unit;
        const active = state.selectedUnitId === u.id ? ' active' : '';
        const riskBadge = u.riskIds.length ? '<span class="badge risk">' + u.riskIds.length + ' risk</span>' : '<span class="badge">' + esc(u.changeKind) + '</span>';
        return '<div class="unit-item' + active + '" data-unit="' + esc(u.id) + '">'
          + '<div style="min-width:0"><div class="unit-name">' + esc(u.name) + '</div>'
          + '<div class="unit-file">' + esc(u.filePath) + '</div></div>'
          + riskBadge + '</div>';
      }).join('');
      return '<div class="group">'
        + '<div class="group-header" data-group="' + esc(g.id) + '">'
        + '<span>' + (collapsed ? '▸ ' : '▾ ') + esc(g.title) + '</span>'
        + '<span>' + g.unitIds.length + '</span></div>'
        + itemsHtml + '</div>';
    }).join('');

    container.querySelectorAll('[data-group]').forEach((el) => {
      el.addEventListener('click', () => {
        const gid = el.getAttribute('data-group');
        if (state.collapsedGroups.has(gid)) state.collapsedGroups.delete(gid);
        else state.collapsedGroups.add(gid);
        renderSidebar();
      });
    });
    container.querySelectorAll('[data-unit]').forEach((el) => {
      el.addEventListener('click', () => {
        state.selectedUnitId = el.getAttribute('data-unit');
        state.selectedFilePath = null;
        render();
      });
    });
  }

  function renderHunkTable(file, hunk) {
    let oldL = hunk.oldStart;
    let newL = hunk.newStart;
    const rows = hunk.lines.map((line) => {
      let cls = '';
      let oStr = '';
      let nStr = '';
      let targetLine = newL;
      if (line.startsWith('+')) {
        cls = 'add'; nStr = String(newL); targetLine = newL; newL++;
      } else if (line.startsWith('-')) {
        cls = 'del'; oStr = String(oldL); targetLine = oldL; oldL++;
      } else {
        oStr = String(oldL); nStr = String(newL); targetLine = newL; oldL++; newL++;
      }
      return '<tr class="diff-line ' + cls + '">'
        + '<td class="ln">' + oStr + '</td>'
        + '<td class="ln">' + nStr + '</td>'
        + '<td class="code"><button class="add-comment-btn" data-comment-file="' + esc(file.filePath) + '" data-comment-line="' + targetLine + '">+</button> ' + esc(line) + '</td>'
        + '</tr>';
    }).join('');

    const revertBtn = state.report.target.mode === 'working'
      ? '<button class="danger" data-revert-file="' + esc(file.filePath) + '" data-revert-hunks="' + esc(hunk.id) + '">Revert Hunk</button>'
      : '';

    return '<div class="hunk-header"><span>' + esc(hunk.header) + '</span>' + revertBtn + '</div>'
      + '<table class="diff-table"><tbody>' + rows + '</tbody></table>';
  }

  function renderMain() {
    const r = state.report;
    const main = document.getElementById('mainPane');
    if (!r || r.files.length === 0) {
      main.innerHTML = '<div class="card"><div class="empty">Working tree is clean. Edit code or let an AI agent make changes to see live analysis.</div></div>';
      return;
    }

    const blocks = [];

    // 1. Risk Radar Card（展示风险摘要与受波及下游调用方）
    if (r.risks.length > 0) {
      const rows = r.risks.map((risk) => {
        const callers = (risk.evidence && risk.evidence.affectedCallers) || [];
        const callerHtml = callers.length > 0
          ? '<div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap">'
            + callers.slice(0, 6).map((c) => '<span class="badge risk">' + esc(c.filePath) + ':' + c.line + (c.updatedInDiff ? ' ✓' : ' (stale)') + '</span>').join('')
            + '</div>'
          : '';
        return '<div class="risk-row">'
          + '<div><div><span class="sev ' + esc(risk.severity) + '">' + esc(risk.severity) + '</span> '
          + '<strong>' + esc(risk.ruleId) + '</strong> '
          + '<span style="color:var(--accent)">' + esc(risk.filePath) + ':' + risk.lineRange[0] + '</span> — ' + esc(risk.title) + '</div>'
          + '<div style="color:var(--muted);font-size:12px;margin-top:4px">' + esc(risk.summary) + '</div>'
          + callerHtml + '</div>'
          + '<button data-queue-risk="' + esc(risk.id) + '">+ Queue AI Fix</button>'
          + '</div>';
      }).join('');
      blocks.push('<div class="card"><div class="card-header"><strong>AI Risk Radar (' + r.risks.length + ')</strong></div><div class="risk-list">' + rows + '</div></div>');
    }

    // 1.5 Blast Radius 交互式影响面图谱卡片（零外部依赖原生 SVG）
    if (r.blastRadius && r.blastRadius.nodes && r.blastRadius.nodes.length > 0) {
      const leftNodes = r.blastRadius.nodes.filter((n) => n.nodeType === 'changed_symbol');
      const rightNodes = r.blastRadius.nodes.filter((n) => n.nodeType !== 'changed_symbol');
      const rowH = 38;
      const svgH = Math.max(leftNodes.length, rightNodes.length, 1) * rowH + 24;
      const posMap = new Map();
      const svgParts = [];

      leftNodes.forEach((n, i) => {
        const x = 16;
        const y = 14 + i * rowH;
        posMap.set(n.id, { x: x + 230, y: y + 14 });
        svgParts.push(
          '<g><rect x="' + x + '" y="' + y + '" width="230" height="28" rx="6" fill="#17253b" stroke="#38bdf8" stroke-width="1.2"/>'
          + '<text x="' + (x + 10) + '" y="' + (y + 18) + '" fill="#e5e7eb" font-size="11" font-family="monospace">' + esc(n.label.slice(0, 28)) + '</text></g>'
        );
      });

      rightNodes.forEach((n, i) => {
        const x = 350;
        const y = 14 + i * rowH;
        posMap.set(n.id, { x, y: y + 14 });
        const stroke = n.nodeType === 'test_caller' ? '#a855f7' : (n.updatedInDiff ? '#22c55e' : '#ef4444');
        const fill = n.nodeType === 'test_caller' ? 'rgba(168,85,247,0.14)' : (n.updatedInDiff ? 'rgba(34,197,94,0.14)' : 'rgba(239,68,68,0.16)');
        const tag = n.nodeType === 'test_caller' ? ' [test]' : (n.updatedInDiff ? ' [updated]' : ' [stale]');
        const shortLabel = (n.label.length > 32 ? '...' + n.label.slice(-29) : n.label) + tag;
        svgParts.push(
          '<g><rect x="' + x + '" y="' + y + '" width="310" height="28" rx="6" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.2"/>'
          + '<text x="' + (x + 10) + '" y="' + (y + 18) + '" fill="#e5e7eb" font-size="11" font-family="monospace">' + esc(shortLabel) + '</text></g>'
        );
      });

      r.blastRadius.edges.forEach((e) => {
        const pTo = posMap.get(e.to);
        const pFrom = posMap.get(e.from);
        if (!pTo || !pFrom) return;
        const stroke = e.edgeType === 'tests' ? '#a855f7' : '#64748b';
        const midX = (pTo.x + pFrom.x) / 2;
        svgParts.push(
          '<path d="M ' + pTo.x + ' ' + pTo.y + ' C ' + midX + ' ' + pTo.y + ', ' + midX + ' ' + pFrom.y + ', ' + pFrom.x + ' ' + pFrom.y + '" fill="none" stroke="' + stroke + '" stroke-width="1.4" opacity="0.8"/>'
        );
      });

      const staleCount = rightNodes.filter((n) => n.nodeType === 'impacted_caller' && !n.updatedInDiff).length;
      blocks.push(
        '<div class="card"><div class="card-header"><strong>Blast Radius Impact Graph (' + leftNodes.length + ' symbol -> ' + rightNodes.length + ' caller)</strong>'
        + '<span class="pill' + (staleCount > 0 ? ' crit' : '') + '">Un-updated callers: <strong>' + staleCount + '</strong></span></div>'
        + '<div style="padding:10px 14px;overflow-x:auto"><svg width="680" height="' + svgH + '" viewBox="0 0 680 ' + svgH + '">' + svgParts.join('') + '</svg></div></div>'
      );
    }

    // 2. Queued Review Comments Card（同步展示 MCP 回标后的 ADDRESSED 状态）
    if (state.comments.length > 0) {
      const cRows = state.comments.map((c) => {
        const addressedBadge = c.status === 'addressed'
          ? '<span class="badge" style="border-color:#22c55e;color:#4ade80">ADDRESSED</span> '
          : '';
        return '<div class="comment-item">'
          + '<div>' + addressedBadge + '<strong>' + esc(c.filePath) + ':' + c.line + '</strong> '
          + (c.ruleId ? '<span class="badge risk">' + esc(c.ruleId) + '</span> ' : '')
          + '<div style="margin-top:3px">' + esc(c.body) + '</div>'
          + (c.resolutionNote ? '<div style="margin-top:3px;color:#4ade80;font-size:11px">Agent note: ' + esc(c.resolutionNote) + '</div>' : '')
          + '</div>'
          + '<button class="danger" data-del-comment="' + esc(c.id) + '">Remove</button>'
          + '</div>';
      }).join('');
      blocks.push('<div class="card"><div class="card-header"><strong>Queued Agent Feedback (' + state.comments.length + ')</strong></div><div class="comments-bar">' + cRows + '</div></div>');
    }

    // 3. Selected Unit or File Diff
    const unitMap = buildUnitMap(r);
    let targetFile = null;
    let targetHunks = [];
    let title = '';
    let revertAllIds = [];

    if (state.selectedUnitId && unitMap.has(state.selectedUnitId)) {
      const { unit, file } = unitMap.get(state.selectedUnitId);
      targetFile = file;
      const idSet = new Set(unit.hunkIds);
      targetHunks = file.hunks.filter((h) => idSet.has(h.id));
      title = unit.filePath + ' · ' + unit.kind + ' ' + unit.name + ' [' + unit.changeKind + ']';
      revertAllIds = unit.hunkIds;
    } else {
      targetFile = r.files.find((f) => f.filePath === state.selectedFilePath) || r.files[0];
      targetHunks = targetFile.hunks;
      title = targetFile.filePath + ' (+' + targetFile.addedLines + ' -' + targetFile.deletedLines + ')';
      revertAllIds = targetFile.hunks.map((h) => h.id);
    }

    const revertUnitBtn = (state.report.target.mode === 'working' && revertAllIds.length > 0)
      ? '<button class="danger" data-revert-file="' + esc(targetFile.filePath) + '" data-revert-hunks="' + esc(revertAllIds.join(',')) + '">Revert Selected</button>'
      : '';

    const hunksHtml = targetHunks.length > 0
      ? targetHunks.map((h) => renderHunkTable(targetFile, h)).join('')
      : '<div class="empty">No diff hunks to display for this selection.</div>';

    blocks.push('<div class="card"><div class="card-header"><strong>' + esc(title) + '</strong>' + revertUnitBtn + '</div>' + hunksHtml + '</div>');

    main.innerHTML = blocks.join('');

    main.querySelectorAll('[data-queue-risk]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const risk = r.risks.find((x) => x.id === btn.getAttribute('data-queue-risk'));
        if (!risk) return;
        const data = await api('/api/comments', {
          method: 'POST',
          body: JSON.stringify({
            filePath: risk.filePath,
            line: risk.lineRange[0],
            symbolName: risk.symbolName,
            ruleId: risk.ruleId,
            body: risk.suggestedFixPrompt,
          }),
        });
        state.comments = data.comments;
        render();
        showToast('Queued fix for ' + risk.ruleId);
      });
    });

    main.querySelectorAll('[data-del-comment]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-del-comment');
        const data = await api('/api/comments/' + encodeURIComponent(id), { method: 'DELETE' });
        state.comments = data.comments;
        render();
      });
    });

    main.querySelectorAll('[data-comment-file]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const filePath = btn.getAttribute('data-comment-file');
        const line = Number(btn.getAttribute('data-comment-line') || '1');
        const body = window.prompt('Review comment for ' + filePath + ':' + line);
        if (!body || !body.trim()) return;
        const data = await api('/api/comments', {
          method: 'POST',
          body: JSON.stringify({ filePath, line, body: body.trim() }),
        });
        state.comments = data.comments;
        render();
        showToast('Comment added');
      });
    });

    main.querySelectorAll('[data-revert-file]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const filePath = btn.getAttribute('data-revert-file');
        const hunkIds = (btn.getAttribute('data-revert-hunks') || '').split(',').filter(Boolean);
        if (!window.confirm('Revert ' + hunkIds.length + ' hunk(s) in ' + filePath + '? (Undo is supported)')) return;
        try {
          const data = await api('/api/revert', {
            method: 'POST',
            body: JSON.stringify({ filePath, hunkIds }),
          });
          state.report = data.report;
          state.undoCount = data.undoCount;
          render();
          showToast('Reverted cleanly — click Undo Revert anytime');
        } catch (err) {
          showToast('Revert failed: ' + err.message);
        }
      });
    });
  }

  function render() {
    renderHeader();
    renderSidebar();
    renderMain();
  }

  document.getElementById('tabSemantic').addEventListener('click', () => {
    state.viewMode = 'semantic';
    document.getElementById('tabSemantic').classList.add('active');
    document.getElementById('tabFiles').classList.remove('active');
    renderSidebar();
  });
  document.getElementById('tabFiles').addEventListener('click', () => {
    state.viewMode = 'files';
    document.getElementById('tabFiles').classList.add('active');
    document.getElementById('tabSemantic').classList.remove('active');
    renderSidebar();
  });
  document.getElementById('refreshBtn').addEventListener('click', async () => {
    const data = await api('/api/refresh', { method: 'POST' });
    state.report = data.report;
    state.undoCount = data.undoCount;
    render();
    showToast('Refreshed');
  });
  document.getElementById('undoBtn').addEventListener('click', async () => {
    const data = await api('/api/undo', { method: 'POST' });
    state.report = data.report;
    state.undoCount = data.undoCount;
    render();
    showToast('Restored previous file state');
  });
  document.getElementById('copyPromptBtn').addEventListener('click', async () => {
    const data = await api('/api/export-prompt', { method: 'POST' });
    await navigator.clipboard.writeText(data.prompt);
    showToast('Copied structured Agent prompt to clipboard');
  });

  async function boot() {
    const data = await api('/api/report');
    state.report = data.report;
    state.undoCount = data.undoCount;
    state.comments = data.comments || [];
    const firstNonNoise = state.report.readingGroups.find((g) => !g.defaultCollapsed);
    if (firstNonNoise && firstNonNoise.unitIds[0]) {
      state.selectedUnitId = firstNonNoise.unitIds[0];
    }
    render();

    const es = new EventSource('/api/events?token=' + encodeURIComponent(TOKEN));
    es.addEventListener('report', (ev) => {
      const payload = JSON.parse(ev.data);
      state.report = payload.report;
      state.undoCount = payload.undoCount;
      if (Array.isArray(payload.comments)) {
        state.comments = payload.comments;
      }
      render();
    });
  }

  boot().catch((err) => {
    document.getElementById('mainPane').innerHTML = '<div class="card"><div class="empty">Failed to load DiffSonar: ' + esc(err.message) + '</div></div>';
  });
})();
</script>
</body>
</html>`;
}
