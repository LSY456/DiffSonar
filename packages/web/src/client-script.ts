import { renderI18nBundle } from './i18n.js';

/**
 * DiffSonar Web 审查台客户端交互脚本（全面支持简体中文 / English 双语实时切换）。
 * 保持纯原生零依赖实现，内置轻量语法高亮、词级 Diff、Split/Unified 切换、
 * 行内评论编辑器、交互式 Blast Radius 图谱、应用内确认弹窗与右侧 Agent 反馈抽屉。
 */
export function renderClientScript(): string {
  return `
(() => {
  ${renderI18nBundle()}

  // 1. 提取一次性 Bearer Token，存入当前标签页 sessionStorage 后再从地址栏擦除，兼顾防截屏泄露与 F5 正常刷新
  const currentUrl = new URL(window.location.href);
  const tokenStorageKey = 'diffsonar-token:' + window.location.origin;
  let TOKEN = currentUrl.searchParams.get('token') || '';
  if (TOKEN) {
    try {
      window.sessionStorage.setItem(tokenStorageKey, TOKEN);
    } catch {
      // 隐私模式禁用 sessionStorage 时忽略，当前会话仍可正常使用
    }
    currentUrl.searchParams.delete('token');
    window.history.replaceState({}, '', currentUrl.toString());
  } else {
    try {
      TOKEN = window.sessionStorage.getItem(tokenStorageKey) || '';
    } catch {
      TOKEN = '';
    }
  }

  // 2. 应用全局状态
  const state = {
    lang: detectInitialLang(),  // 'zh' | 'en'
    report: null,
    undoCount: 0,
    comments: [],
    viewMode: 'semantic',       // 'semantic' | 'files'
    diffLayout: window.localStorage.getItem('diffsonar-layout') === 'split' ? 'split' : 'unified',
    searchQuery: '',
    riskFilter: 'all',          // 'all' | 'critical' | 'high' | 'medium' | 'info'
    selectedUnitId: null,
    selectedFilePath: null,
    collapsedGroups: new Set(['group_collapsed_noise']),
    collapsedPanels: new Set(), // 可折叠顶部面板：'risks' | 'blast'
    openComposer: null,         // { filePath, line }
    drawerOpen: false,
    cachedPrompt: '',
    pendingRevert: null,        // { filePath, hunkIds, label }
    flashLine: null,
    mcpTab: null,               // null 表示按仓库自动探测 recommendedTab
    mcpSetup: null,
    mcpShowRawConfig: false,
    agentSync: {},
    lastProbe: null,
    writingToAgent: false,
    mcpSetupExpanded: null, // null 表示按是否已连接自动折叠
    reviewedIds: new Set(),
    dismissedRiskKeys: new Set(),
    callerPeek: null,           // { filePath, line, symbolName, lines, loading }
    expandedHunkContext: {},    // hunkKey -> Array<{ line, text }>
    sidebarFilter: 'all',       // 'all' | 'unreviewed' | 'risks'
    sidebarCollapsed: window.localStorage.getItem('diffsonar-sidebar-collapsed') === '1',
    shortcutModalOpen: false,
    lastFocusedEl: null,
    drawerRenderSeq: 0,
    hasBootedSse: false,
  };

  // 轻量内联单色 SVG 图标集（避免 emoji 与杂乱字符破坏专业工具观感）
  const ICONS = {
    sun: '<svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="3"/><path d="M8 1.75v1.5M8 12.75v1.5M1.75 8h1.5M12.75 8h1.5M3.6 3.6l1.05 1.05M11.35 11.35l1.05 1.05M12.4 3.6l-1.05 1.05M4.65 11.35L3.6 12.4"/></svg>',
    moon: '<svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M13.2 9.9A5.4 5.4 0 0 1 6.1 2.8a5.5 5.5 0 1 0 7.1 7.1Z"/></svg>',
    check: '<svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5L6.5 11.5L12.5 4.5"/></svg>',
    checkSm: '<svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.3L5 8.8L9.5 3.5"/></svg>',
    alert: '<svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6"/><path d="M8 5.2v3.3M8 11.1h.01"/></svg>',
    clock: '<svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6"/><path d="M8 4.8v3.4l2.2 1.4"/></svg>',
    link: '<svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 9.5l3-3"/><path d="M5.5 7.2L4.2 8.5a2.3 2.3 0 0 0 3.3 3.3l1.3-1.3M10.5 8.8l1.3-1.3a2.3 2.3 0 1 0-3.3-3.3L7.2 5.5"/></svg>',
    sliders: '<svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/><circle cx="5.5" cy="4.5" r="1.3" fill="var(--bg-surface)"/><circle cx="10.5" cy="8" r="1.3" fill="var(--bg-surface)"/><circle cx="6.5" cy="11.5" r="1.3" fill="var(--bg-surface)"/></svg>',
    copy: '<svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8A1.3 1.3 0 0 0 2.5 3.8v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7"/></svg>',
    arrowRight: '<svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8h10M9 4l4 4-4 4"/></svg>',
    x: '<svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>',
  };

  function dict() {
    return I18N[state.lang] || I18N.zh;
  }

  function t(key, vars) {
    let text = dict()[key] || I18N.en[key] || key;
    if (vars) {
      for (const k of Object.keys(vars)) {
        text = text.replaceAll('{' + k + '}', String(vars[k]));
      }
    }
    return text;
  }

  function localizeSeverity(sev) {
    const d = dict();
    if (sev === 'critical') return d.critShort;
    if (sev === 'high') return d.highShort;
    if (sev === 'medium') return d.medShort;
    return d.infoShort;
  }

  function localizeRiskHeading(risk) {
    if (state.lang === 'zh' && dict().ruleNames[risk.ruleId]) {
      return dict().ruleNames[risk.ruleId];
    }
    return risk.title;
  }

  // 同步刷新静态 DOM 节点的双语文案
  function applyStaticLocale() {
    document.documentElement.lang = state.lang === 'zh' ? 'zh-CN' : 'en';
    const langBtn = document.getElementById('langToggle');
    if (langBtn) {
      langBtn.textContent = state.lang === 'zh' ? 'EN' : '中文';
      langBtn.title = t('langTitle');
    }
    const themeBtn = document.getElementById('themeToggle');
    if (themeBtn) themeBtn.title = t('themeTitle');
    const refreshBtn = document.getElementById('refreshBtn');
    if (refreshBtn) {
      refreshBtn.title = t('refreshTitle');
    }
    const undoBtn = document.getElementById('undoBtn');
    if (undoBtn) undoBtn.title = t('undoTitle');
    const tabSemantic = document.getElementById('tabSemantic');
    if (tabSemantic) tabSemantic.textContent = t('tabSemantic');
    const tabFiles = document.getElementById('tabFiles');
    if (tabFiles) tabFiles.textContent = t('tabFiles');
    const searchInput = document.getElementById('searchInput');
    if (searchInput) searchInput.placeholder = t('searchPlaceholder');
    const hintKeys = document.getElementById('navHintKeys');
    if (hintKeys) hintKeys.textContent = t('navHintKeys');
    const hintComment = document.getElementById('navHintComment');
    if (hintComment) hintComment.textContent = t('navHintComment');
    const drawerTitle = document.getElementById('drawerTitle');
    if (drawerTitle) drawerTitle.textContent = t('drawerTitle');
    const mcpTag = document.getElementById('mcpReadyTag');
    if (mcpTag) mcpTag.textContent = t('mcpReady');
    const copyXml = document.getElementById('copyPromptDrawerBtn');
    if (copyXml) copyXml.textContent = t('copyXml');
    const modalTitle = document.getElementById('modalTitle');
    if (modalTitle) modalTitle.textContent = t('modalTitle');
    const modalCancel = document.getElementById('modalCancel');
    if (modalCancel) modalCancel.textContent = t('cancel');
    const modalConfirm = document.getElementById('modalConfirm');
    if (modalConfirm) modalConfirm.textContent = t('modalConfirm');
    const skipLink = document.getElementById('skipLink');
    if (skipLink) skipLink.textContent = t('skipToMain');
    const sidebarToggleBtn = document.getElementById('sidebarToggleBtn');
    if (sidebarToggleBtn) sidebarToggleBtn.title = t('toggleSidebar');
    const shortcutBtn = document.getElementById('shortcutBtn');
    if (shortcutBtn) shortcutBtn.title = t('shortcutsTitle') + ' (?)';
    const shortcutTitle = document.getElementById('shortcutModalTitle');
    if (shortcutTitle) shortcutTitle.textContent = t('shortcutsTitle');
    const shortcutList = document.getElementById('shortcutList');
    if (shortcutList && Array.isArray(dict().shortcutItems)) {
      shortcutList.innerHTML = dict().shortcutItems.map((item) =>
        '<div class="shortcut-row"><span>' + esc(item[1]) + '</span><kbd class="kbd">' + esc(item[0]) + '</kbd></div>'
      ).join('');
    }
  }

  // 3. 主题初始化（首次跟随系统深浅色，支持手动持久化切换）
  const prefersLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
  const savedTheme = window.localStorage.getItem('diffsonar-theme') || (prefersLight ? 'light' : 'dark');
  document.documentElement.setAttribute('data-theme', savedTheme);
  function updateThemeIcon() {
    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    const btn = document.getElementById('themeToggle');
    if (btn) btn.innerHTML = isLight ? ICONS.moon : ICONS.sun;
  }
  updateThemeIcon();
  applyStaticLocale();

  function showToast(message) {
    const el = document.getElementById('toast');
    el.textContent = message;
    el.style.display = 'block';
    clearTimeout(window.__dsToastTimer);
    window.__dsToastTimer = setTimeout(() => { el.style.display = 'none'; }, 2800);
  }

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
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

  // 4. 零依赖轻量语法高亮（按单遍词法正则着色，绝不破坏 HTML 转义）
  const CODE_TOKEN_RE = /(?<cmt>\\/\\/.*$|\\/\\*[\\s\\S]*?\\*\\/|#.*$)|(?<str>'(?:\\\\.|[^'\\\\])*'|"(?:\\\\.|[^"\\\\])*"|\`(?:\\\\.|[^\`\\\\])*\`)|(?<kw>\\b(?:import|export|from|const|let|var|function|return|if|else|for|while|switch|case|break|continue|try|catch|finally|throw|async|await|class|interface|type|extends|implements|new|readonly|public|private|def|elif|except|raise|pass|with|as|lambda|yield|in|is|not|and|or|None|True|False|true|false|null|undefined)\\b)|(?<type>\\b(?:string|number|boolean|void|unknown|any|never|Promise|Record|Array|Map|Set|Error|int|float|str|bool|dict|list|tuple|Optional|Any)\\b)|(?<num>\\b\\d+(?:\\.\\d+)?\\b)/gm;
  const GO_TOKEN_RE = /(?<cmt>\\/\\/.*$|\\/\\*[\\s\\S]*?\\*\\/)|(?<str>"(?:\\\\.|[^"\\\\])*"|\`[^\`]*\`|'(?:\\\\.|[^'\\\\])*')|(?<kw>\\b(?:package|import|func|return|type|struct|interface|map|chan|go|defer|select|case|default|switch|if|else|for|range|break|continue|var|const|nil|true|false|make|new|len|cap|append|panic|recover)\\b)|(?<type>\\b(?:error|string|int|int64|uint|float64|bool|byte|rune|any)\\b)|(?<num>\\b(?:0[xX][0-9a-fA-F]+|\\d+(?:\\.\\d+)?)\\b)/gm;

  function inferCodeLanguage(filePath) {
    const p = String(filePath || '').toLowerCase();
    if (p.endsWith('.py') || p.endsWith('.pyi')) return 'python';
    if (p.endsWith('.go')) return 'go';
    return 'typescript';
  }

  function highlightCode(rawText, language) {
    if (!rawText) return '';
    if (language === 'plaintext' || !language) {
      return esc(rawText);
    }
    const tokenRe = language === 'go' ? GO_TOKEN_RE : CODE_TOKEN_RE;
    let out = '';
    let lastIndex = 0;
    tokenRe.lastIndex = 0;
    let match;
    while ((match = tokenRe.exec(rawText)) !== null) {
      if (match.index > lastIndex) {
        out += esc(rawText.slice(lastIndex, match.index));
      }
      const g = match.groups || {};
      const tokenText = esc(match[0]);
      if (g.cmt) out += '<span class="tok-cmt">' + tokenText + '</span>';
      else if (g.str) out += '<span class="tok-str">' + tokenText + '</span>';
      else if (g.kw) out += '<span class="tok-kw">' + tokenText + '</span>';
      else if (g.type) out += '<span class="tok-type">' + tokenText + '</span>';
      else if (g.num) out += '<span class="tok-num">' + tokenText + '</span>';
      else out += tokenText;
      lastIndex = match.index + match[0].length;
    }
    if (lastIndex < rawText.length) {
      out += esc(rawText.slice(lastIndex));
    }
    return out;
  }

  // 5. 成对删增行的词级差异高亮
  function renderIntralinePair(oldText, newText, language) {
    let prefix = 0;
    const minLen = Math.min(oldText.length, newText.length);
    while (prefix < minLen && oldText[prefix] === newText[prefix]) {
      prefix++;
    }
    let suffix = 0;
    while (
      suffix < minLen - prefix &&
      oldText[oldText.length - 1 - suffix] === newText[newText.length - 1 - suffix]
    ) {
      suffix++;
    }
    if (prefix === 0 && suffix === 0) {
      return {
        oldHtml: highlightCode(oldText, language),
        newHtml: highlightCode(newText, language),
      };
    }
    const oldMid = oldText.slice(prefix, oldText.length - suffix);
    const newMid = newText.slice(prefix, newText.length - suffix);
    return {
      oldHtml:
        highlightCode(oldText.slice(0, prefix), language)
        + (oldMid ? '<span class="w-del">' + esc(oldMid) + '</span>' : '')
        + highlightCode(oldText.slice(oldText.length - suffix), language),
      newHtml:
        highlightCode(newText.slice(0, prefix), language)
        + (newMid ? '<span class="w-add">' + esc(newMid) + '</span>' : '')
        + highlightCode(newText.slice(newText.length - suffix), language),
    };
  }

  // 6. 将 Hunk 行数组配对解析，同时服务 Unified 与 Split 双视图
  function parseHunkRows(hunk) {
    const raw = [];
    let oldLine = hunk.oldStart;
    let newLine = hunk.newStart;
    for (const line of hunk.lines) {
      if (line.startsWith('+')) {
        raw.push({ type: 'add', oldLine: null, newLine, text: line.slice(1) });
        newLine++;
      } else if (line.startsWith('-')) {
        raw.push({ type: 'del', oldLine, newLine: null, text: line.slice(1) });
        oldLine++;
      } else if (line.startsWith('\\\\')) {
        raw.push({ type: 'meta', oldLine: null, newLine: null, text: line });
      } else {
        raw.push({ type: 'ctx', oldLine, newLine, text: line.slice(1) });
        oldLine++;
        newLine++;
      }
    }

    const paired = [];
    let i = 0;
    while (i < raw.length) {
      if (raw[i].type === 'del') {
        const dels = [];
        while (i < raw.length && raw[i].type === 'del') dels.push(raw[i++]);
        const adds = [];
        while (i < raw.length && raw[i].type === 'add') adds.push(raw[i++]);
        const count = Math.max(dels.length, adds.length);
        for (let k = 0; k < count; k++) {
          paired.push({ left: dels[k] || null, right: adds[k] || null, kind: 'change' });
        }
      } else if (raw[i].type === 'add') {
        paired.push({ left: null, right: raw[i++], kind: 'change' });
      } else {
        const row = raw[i++];
        paired.push({ left: row, right: row, kind: row.type });
      }
    }
    return { raw, paired };
  }

  function buildUnitMap(report) {
    const map = new Map();
    for (const f of report.files) {
      for (const u of f.units) {
        map.set(u.id, { unit: u, file: f });
      }
    }
    return map;
  }

  function symbolKindShort(kind) {
    if (kind === 'function') return 'fn';
    if (kind === 'method') return 'm';
    if (kind === 'class') return 'cls';
    if (kind === 'interface' || kind === 'type') return 'T';
    if (kind === 'import') return 'imp';
    return '§';
  }

  function changeKindLabel(unit) {
    const d = dict();
    if (unit.riskIds.length > 0) {
      return '<span class="nav-meta m-risk">' + unit.riskIds.length + ' ' + esc(d.riskBadgeSuffix) + '</span>';
    }
    const label = d.changeBadges[unit.changeKind] || d.changeBadges.logic_modified;
    if (unit.changeKind === 'signature_changed') return '<span class="nav-meta m-sig">' + esc(label) + '</span>';
    if (unit.changeKind === 'added') return '<span class="nav-meta m-add">' + esc(label) + '</span>';
    if (unit.changeKind === 'deleted') return '<span class="nav-meta m-del">' + esc(label) + '</span>';
    return '<span class="nav-meta">' + esc(label) + '</span>';
  }

  function groupDotClass(kind) {
    if (kind === 'risks') return 'critical';
    if (kind === 'contracts') return 'high';
    if (kind === 'core_logic') return 'info';
    if (kind === 'tests') return 'ok';
    return 'muted';
  }

  function riskKeyOf(risk) {
    return risk.ruleId + ':' + risk.filePath + ':' + (risk.lineRange ? risk.lineRange[0] : 1);
  }

  function getActiveRisks() {
    const r = state.report;
    if (!r || !Array.isArray(r.risks)) return [];
    return r.risks.filter((risk) => !state.dismissedRiskKeys.has(riskKeyOf(risk)));
  }

  async function persistReviewedState() {
    try {
      await api('/api/reviewed', {
        method: 'POST',
        body: JSON.stringify({ reviewedUnitIds: Array.from(state.reviewedIds) }),
      });
    } catch {
      // 忽略网络抖动，本地状态已生效
    }
  }

  function toggleUnitReviewed(uid) {
    if (!uid) return;
    if (state.reviewedIds.has(uid)) state.reviewedIds.delete(uid);
    else state.reviewedIds.add(uid);
    render();
    void persistReviewedState();
  }

  async function switchDiffTarget(targetPayload) {
    try {
      const data = await api('/api/target', {
        method: 'POST',
        body: JSON.stringify(targetPayload),
      });
      state.callerPeek = null;
      state.expandedHunkContext = {};
      applyLivePayload(data, false);
      showToast(t('toastRefreshed'));
    } catch (err) {
      showToast(err.message);
    }
  }

  function renderDiffMeter(added, deleted) {
    const total = added + deleted;
    if (total <= 0) return '';
    const blocks = 5;
    const addBlocks = Math.round((added / total) * blocks);
    const delBlocks = Math.min(blocks - addBlocks, deleted > 0 ? Math.max(1, Math.round((deleted / total) * blocks)) : 0);
    let html = '<span class="diff-meter" aria-hidden="true">';
    for (let i = 0; i < blocks; i++) {
      if (i < addBlocks) html += '<i class="a"></i>';
      else if (i < addBlocks + delBlocks) html += '<i class="d"></i>';
      else html += '<i></i>';
    }
    return html + '</span>';
  }

  // 7. 渲染顶部指挥栏（含在线模式切换器、遥测条与审阅细进度线）
  function renderTopbar() {
    const r = state.report;
    if (!r) return;
    const d = dict();
    const repoName = (r.repoRoot || '').split('/').pop() || 'repo';
    document.getElementById('repoName').textContent = repoName;

    const modeSelect = document.getElementById('targetModeSelect');
    if (modeSelect) {
      const optWorking = modeSelect.querySelector('option[value="working"]');
      const optStaged = modeSelect.querySelector('option[value="staged"]');
      const optLast = modeSelect.querySelector('option[value="last-commit"]');
      if (optWorking) optWorking.textContent = d.targetWorking;
      if (optStaged) optStaged.textContent = d.targetStaged;
      if (optLast) optLast.textContent = d.targetLastCommit;
      let customOpt = modeSelect.querySelector('option[value="custom-range"]');
      if (r.target.mode === 'range' && !(r.target.baseRef === 'HEAD~1' && (!r.target.headRef || r.target.headRef === 'HEAD'))) {
        if (!customOpt) {
          customOpt = document.createElement('option');
          customOpt.value = 'custom-range';
          modeSelect.appendChild(customOpt);
        }
        customOpt.textContent = d.targetRangeCustom + ' (' + (r.target.baseRef || '') + '..' + (r.target.headRef || 'HEAD') + ')';
        modeSelect.value = 'custom-range';
      } else {
        if (customOpt) customOpt.remove();
        modeSelect.value = r.target.mode === 'range' ? 'last-commit' : r.target.mode;
      }
    }

    const m = r.metrics;
    const noisePct = Math.round(m.noiseReductionRatio * 100);
    const totalUnits = r.files.reduce((acc, f) => acc + f.units.length, 0);
    const reviewedUnits = r.files.reduce(
      (acc, f) => acc + f.units.filter((u) => state.reviewedIds.has(u.id)).length,
      0,
    );
    const activeRisks = getActiveRisks();
    const counts = { critical: 0, high: 0, medium: 0, info: 0 };
    for (const rk of activeRisks) counts[rk.severity] = (counts[rk.severity] || 0) + 1;

    const items = [
      '<span class="metric-item"><span class="metric-val">' + m.filesChanged + '</span> ' + esc(d.files) + '</span>',
      '<span class="metric-item"><span class="metric-add">+' + m.totalAddedLines + '</span> <span class="metric-del">-' + m.totalDeletedLines + '</span></span>',
    ];

    if (noisePct > 0) {
      items.push('<span class="metric-item">' + esc(d.noise) + ' <span class="metric-val">' + noisePct + '%</span></span>');
    }

    if (activeRisks.length === 0) {
      items.push('<span class="metric-item"><span class="sev-dot ok"></span>' + esc(d.zeroRisks) + '</span>');
    } else {
      const sevButtons = [];
      if (counts.critical) {
        sevButtons.push('<button class="metric-btn" data-jump-sev="critical"><span class="sev-dot critical"></span><span class="metric-val">' + counts.critical + '</span> ' + esc(d.critShort) + '</button>');
      }
      if (counts.high) {
        sevButtons.push('<button class="metric-btn" data-jump-sev="high"><span class="sev-dot high"></span><span class="metric-val">' + counts.high + '</span> ' + esc(d.highShort) + '</button>');
      }
      if (counts.medium) {
        sevButtons.push('<button class="metric-btn" data-jump-sev="medium"><span class="sev-dot medium"></span><span class="metric-val">' + counts.medium + '</span> ' + esc(d.medShort) + '</button>');
      }
      if (sevButtons.length > 0) {
        items.push('<span class="metric-item" style="gap:2px">' + sevButtons.join('') + '</span>');
      }
    }

    const bar = document.getElementById('telemetryBar');
    bar.innerHTML = items.join('');
    bar.querySelectorAll('[data-jump-sev]').forEach((el) => {
      el.addEventListener('click', () => {
        state.riskFilter = el.getAttribute('data-jump-sev');
        state.collapsedPanels.delete('risks');
        renderMain();
      });
    });

    const undoBtn = document.getElementById('undoBtn');
    undoBtn.textContent = state.undoCount > 0 ? d.undo + ' (' + state.undoCount + ')' : d.undo;
    undoBtn.disabled = state.undoCount === 0;

    const pendingCount = state.comments.filter((c) => c.status !== 'addressed').length;
    const drawerBtn = document.getElementById('drawerBtn');
    drawerBtn.innerHTML = esc(d.agentPrompt) + (pendingCount > 0 ? '<span class="btn-count">' + pendingCount + '</span>' : '');

    const progressBar = document.getElementById('reviewProgressBar');
    if (progressBar) {
      const pct = totalUnits > 0 ? Math.round((reviewedUnits / totalUnits) * 100) : 0;
      progressBar.style.width = pct + '%';
    }
  }

  // 8. 渲染左侧语义导航栏
  function matchesSidebarFilter(unit) {
    if (state.sidebarFilter === 'unreviewed') return !state.reviewedIds.has(unit.id);
    if (state.sidebarFilter === 'risks') return unit.riskIds.length > 0;
    return true;
  }

  function applySidebarLayout() {
    const sidebar = document.getElementById('sidebarPane');
    const resizer = document.getElementById('sidebarResizer');
    const toggleBtn = document.getElementById('sidebarToggleBtn');
    if (sidebar) sidebar.classList.toggle('collapsed', state.sidebarCollapsed);
    if (resizer) resizer.classList.toggle('collapsed', state.sidebarCollapsed);
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', state.sidebarCollapsed ? 'false' : 'true');
  }

  function restoreSidebarWidth() {
    const raw = window.localStorage.getItem('diffsonar-sidebar-width');
    const parsed = raw ? Number(raw) : 296;
    const clamped = Number.isFinite(parsed) ? Math.max(220, Math.min(440, parsed)) : 296;
    document.documentElement.style.setProperty('--sidebar-w', clamped + 'px');
  }

  function renderSidebarFilterTabs() {
    const r = state.report;
    const d = dict();
    const bar = document.getElementById('sidebarFilterBar');
    if (!bar || !r) return;
    const allUnits = r.files.flatMap((f) => f.units);
    const totalCount = allUnits.length;
    const unreviewedCount = allUnits.filter((u) => !state.reviewedIds.has(u.id)).length;
    const riskCount = allUnits.filter((u) => u.riskIds.length > 0).length;
    const tabs = [
      { id: 'all', label: d.filterAll, count: totalCount },
      { id: 'unreviewed', label: d.filterUnreviewed, count: unreviewedCount },
      { id: 'risks', label: d.filterRisks, count: riskCount },
    ];
    bar.innerHTML = tabs.map((item) =>
      '<button class="sf-tab' + (state.sidebarFilter === item.id ? ' active' : '') + '" role="tab" aria-selected="' + (state.sidebarFilter === item.id ? 'true' : 'false') + '" data-sf-filter="' + item.id + '">'
      + esc(item.label) + ' <span>' + item.count + '</span></button>'
    ).join('');
    bar.querySelectorAll('[data-sf-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.sidebarFilter = btn.getAttribute('data-sf-filter');
        renderSidebar();
      });
    });
  }

  function getVisibleUnitIds() {
    const r = state.report;
    if (!r) return [];
    const ids = [];
    const q = state.searchQuery.toLowerCase();
    const unitMap = buildUnitMap(r);
    for (const g of r.readingGroups) {
      if (state.collapsedGroups.has(g.id)) continue;
      for (const uid of g.unitIds) {
        const entry = unitMap.get(uid);
        if (!entry) continue;
        if (!matchesSidebarFilter(entry.unit)) continue;
        if (q && !entry.unit.name.toLowerCase().includes(q) && !entry.unit.filePath.toLowerCase().includes(q)) {
          continue;
        }
        ids.push(uid);
      }
    }
    return ids;
  }

  function jumpToNextUnreviewed() {
    const r = state.report;
    if (!r) return;
    const allUnits = r.files.flatMap((f) => f.units);
    if (allUnits.length === 0) return;
    const curIdx = allUnits.findIndex((u) => u.id === state.selectedUnitId);
    for (let offset = 1; offset <= allUnits.length; offset++) {
      const candidate = allUnits[(Math.max(0, curIdx) + offset) % allUnits.length];
      if (!state.reviewedIds.has(candidate.id)) {
        state.selectedUnitId = candidate.id;
        state.selectedFilePath = null;
        render();
        return;
      }
    }
    showToast(t('allReviewedToast'));
  }

  function renderSidebar() {
    const r = state.report;
    const d = dict();
    const list = document.getElementById('sidebarList');
    renderSidebarFilterTabs();
    if (!r || r.files.length === 0) {
      list.innerHTML = '<div class="empty-state">' + esc(d.noSidebarChanges) + '</div>';
      return;
    }

    const q = state.searchQuery.toLowerCase();

    if (state.viewMode === 'files') {
      const filteredFiles = r.files.filter((f) => {
        if (q && !f.filePath.toLowerCase().includes(q)) return false;
        if (state.sidebarFilter === 'risks') return f.units.some((u) => u.riskIds.length > 0);
        if (state.sidebarFilter === 'unreviewed') return f.units.length === 0 || f.units.some((u) => !state.reviewedIds.has(u.id));
        return true;
      });
      if (filteredFiles.length === 0) {
        list.innerHTML = '<div class="empty-state">' + esc(q ? d.noMatchingFiles : d.emptyFilterResult) + '</div>';
        return;
      }
      list.innerHTML = filteredFiles.map((f) => {
        const active = state.selectedFilePath === f.filePath && !state.selectedUnitId ? ' active' : '';
        const riskCount = f.units.reduce((acc, u) => acc + u.riskIds.length, 0);
        const allReviewed = f.units.length > 0 && f.units.every((u) => state.reviewedIds.has(u.id));
        return '<div class="nav-item' + active + (allReviewed ? ' reviewed' : '') + '" data-file="' + esc(f.filePath) + '">'
          + '<div class="nav-item-main"><span class="kind-glyph ' + (riskCount ? 'k-risk' : '') + '">' + (riskCount ? '!' : 'F') + '</span>'
          + '<div style="min-width:0"><div class="nav-title">' + esc(f.filePath.split('/').pop()) + '</div>'
          + '<div class="nav-sub">' + esc(f.filePath) + '</div></div></div>'
          + '<div class="nav-right">' + renderDiffMeter(f.addedLines, f.deletedLines) + '<span class="nav-meta"><span class="metric-add">+' + f.addedLines + '</span> <span class="metric-del">-' + f.deletedLines + '</span></span></div></div>';
      }).join('');
      list.querySelectorAll('[data-file]').forEach((el) => {
        el.addEventListener('click', () => {
          state.selectedFilePath = el.getAttribute('data-file');
          state.selectedUnitId = null;
          render();
        });
      });
      return;
    }

    const unitMap = buildUnitMap(r);
    const groupsHtml = r.readingGroups.map((g) => {
      const matchedUnits = [];
      for (const uid of g.unitIds) {
        const entry = unitMap.get(uid);
        if (!entry) continue;
        if (!matchesSidebarFilter(entry.unit)) continue;
        if (q && !entry.unit.name.toLowerCase().includes(q) && !entry.unit.filePath.toLowerCase().includes(q)) {
          continue;
        }
        matchedUnits.push(entry);
      }
      if (matchedUnits.length === 0) return '';

      const collapsed = !q && state.sidebarFilter === 'all' && state.collapsedGroups.has(g.id);
      const groupTitle = d.groupTitles[g.kind] || g.title;
      const rows = collapsed ? '' : matchedUnits.map(({ unit }) => {
        const active = state.selectedUnitId === unit.id ? ' active' : '';
        const isReviewed = state.reviewedIds.has(unit.id);
        const glyphCls = unit.riskIds.length ? 'kind-glyph k-risk' : 'kind-glyph';
        return '<div class="nav-item' + active + (isReviewed ? ' reviewed' : '') + '" data-unit="' + esc(unit.id) + '">'
          + '<div class="nav-item-main"><span class="' + glyphCls + '">' + symbolKindShort(unit.kind) + '</span>'
          + '<div style="min-width:0"><div class="nav-title">' + esc(unit.name) + '</div>'
          + '<div class="nav-sub">' + esc(unit.filePath) + '</div></div></div>'
          + '<div class="nav-right">'
          + changeKindLabel(unit)
          + '<button class="review-check' + (isReviewed ? ' checked' : '') + '" data-toggle-review="' + esc(unit.id) + '" title="' + esc(d.markReviewed) + '">' + ICONS.checkSm + '</button>'
          + '</div></div>';
      }).join('');

      return '<div class="nav-group">'
        + '<div class="nav-group-hdr" data-group="' + esc(g.id) + '">'
        + '<span class="nav-group-left"><span class="sev-dot ' + groupDotClass(g.kind) + '"></span><span>' + esc(groupTitle) + '</span></span>'
        + '<span class="nav-group-count">' + matchedUnits.length + '</span></div>'
        + rows + '</div>';
    }).join('');

    list.innerHTML = groupsHtml || '<div class="empty-state">' + esc(q ? d.noMatchingSymbols : d.emptyFilterResult) + '</div>';

    list.querySelectorAll('[data-group]').forEach((el) => {
      el.addEventListener('click', () => {
        const gid = el.getAttribute('data-group');
        if (state.collapsedGroups.has(gid)) state.collapsedGroups.delete(gid);
        else state.collapsedGroups.add(gid);
        renderSidebar();
      });
    });
    list.querySelectorAll('[data-toggle-review]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        toggleUnitReviewed(btn.getAttribute('data-toggle-review'));
      });
    });
    list.querySelectorAll('[data-unit]').forEach((el) => {
      el.addEventListener('click', () => {
        state.selectedUnitId = el.getAttribute('data-unit');
        state.selectedFilePath = null;
        render();
      });
    });
  }

  async function openCallerPeek(filePath, line, label) {
    state.callerPeek = { filePath, line, label: label || filePath, lines: [], loading: true };
    renderMain();
    try {
      const start = Math.max(1, line - 4);
      const end = line + 10;
      const data = await api('/api/file-context?path=' + encodeURIComponent(filePath) + '&start=' + start + '&end=' + end);
      const lines = data.lines || [];
      // 若命中的首行是 import 声明，则自动将高亮下移到片段内真实的调用行
      let highlightLine = line;
      const firstRow = lines.find((row) => row.line === line);
      if (firstRow && /^\\s*(import|from)\\b/.test(firstRow.text)) {
        const callRow = lines.find((row) => row.line > line && !/^\\s*(import|from)\\b/.test(row.text) && /\\(/.test(row.text));
        if (callRow) highlightLine = callRow.line;
      }
      state.callerPeek = { filePath: data.filePath, line: highlightLine, label: label || filePath, lines, loading: false };
      renderMain();
    } catch (err) {
      state.callerPeek = null;
      renderMain();
      showToast(err.message);
    }
  }

  function jumpToLocation(filePath, line, label) {
    const r = state.report;
    if (!r) return;
    const file = r.files.find((f) => f.filePath === filePath);
    if (!file) {
      // 文件不在本次 Diff 中（例如 Blast Radius 未更新的下游调用方）：直接只读预览该调用方代码！
      void openCallerPeek(filePath, line, label);
      return;
    }
    let matchedUnit = null;
    for (const u of file.units) {
      const range = u.afterRange || u.beforeRange;
      if (range && line >= range[0] && line <= range[1]) {
        matchedUnit = u;
        break;
      }
    }
    if (matchedUnit) {
      state.selectedUnitId = matchedUnit.id;
      state.selectedFilePath = null;
    } else {
      state.selectedUnitId = null;
      state.selectedFilePath = filePath;
    }
    state.flashLine = { filePath, line };
    render();
    const targetRow = document.querySelector('[data-diff-line="' + line + '"]');
    if (targetRow) {
      targetRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  // 9. 渲染交互式 Blast Radius SVG 图谱
  function renderBlastRadiusCard(r) {
    if (!r.blastRadius || !r.blastRadius.nodes || r.blastRadius.nodes.length === 0) {
      return '';
    }
    const d = dict();
    const collapsed = state.collapsedPanels.has('blast');
    const leftNodes = r.blastRadius.nodes.filter((n) => n.nodeType === 'changed_symbol');
    const rightNodes = r.blastRadius.nodes.filter((n) => n.nodeType !== 'changed_symbol');
    const staleCount = rightNodes.filter((n) => n.nodeType === 'impacted_caller' && !n.updatedInDiff).length;

    let bodyHtml = '';
    if (!collapsed) {
      const rowH = 40;
      const svgH = Math.max(leftNodes.length, rightNodes.length, 1) * rowH + 26;
      const posMap = new Map();
      const parts = [
        '<defs>'
        + '<marker id="arr-stale" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M 0 1 L 10 5 L 0 9 z" fill="#ef4444"/></marker>'
        + '<marker id="arr-ok" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M 0 1 L 10 5 L 0 9 z" fill="#22c55e"/></marker>'
        + '<marker id="arr-test" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M 0 1 L 10 5 L 0 9 z" fill="#a855f7"/></marker>'
        + '</defs>'
      ];

      leftNodes.forEach((n, i) => {
        const x = 12;
        const y = 12 + i * rowH;
        posMap.set(n.id, { x: x + 286, y: y + 15 });
        const label = n.label.length > 34 ? n.label.slice(0, 32) + '…' : n.label;
        parts.push(
          '<g class="blast-node" data-bnode="' + esc(n.id) + '" data-bfile="' + esc(n.filePath) + '" data-bline="' + n.line + '">'
          + '<rect x="' + x + '" y="' + y + '" width="286" height="30" rx="6" fill="var(--bg-subtle)" stroke="var(--border-strong)" stroke-width="1"/>'
          + '<rect x="' + x + '" y="' + (y + 5) + '" width="2.5" height="20" rx="1" fill="var(--text-primary)"/>'
          + '<text x="' + (x + 12) + '" y="' + (y + 19) + '" fill="var(--text-primary)" font-size="11.5" font-family="var(--mono)">' + esc(label) + '</text>'
          + '</g>'
        );
      });

      const rightMap = new Map(rightNodes.map((n) => [n.id, n]));
      rightNodes.forEach((n, i) => {
        const x = 446;
        const y = 12 + i * rowH;
        posMap.set(n.id, { x, y: y + 15 });
        const barColor = n.nodeType === 'test_caller' ? 'var(--purple)' : (n.updatedInDiff ? 'var(--green)' : 'var(--critical)');
        const suffix = n.nodeType === 'test_caller'
          ? (state.lang === 'zh' ? ' · 测试' : ' · test')
          : (n.updatedInDiff ? ' · ' + d.synced : ' · ' + d.stale);
        const shortPath = n.label.length > 48 ? '…' + n.label.slice(-46) : n.label;
        parts.push(
          '<g class="blast-node" data-bnode="' + esc(n.id) + '" data-bfile="' + esc(n.filePath) + '" data-bline="' + n.line + '">'
          + '<rect x="' + x + '" y="' + y + '" width="462" height="30" rx="6" fill="var(--bg-subtle)" stroke="var(--border-subtle)" stroke-width="1"/>'
          + '<rect x="' + x + '" y="' + (y + 5) + '" width="2.5" height="20" rx="1" fill="' + barColor + '"/>'
          + '<text x="' + (x + 12) + '" y="' + (y + 19) + '" fill="var(--text-primary)" font-size="11.5" font-family="var(--mono)">' + esc(shortPath + suffix) + '</text>'
          + '</g>'
        );
      });

      r.blastRadius.edges.forEach((e) => {
        const pSym = posMap.get(e.to);
        const pCaller = posMap.get(e.from);
        if (!pSym || !pCaller) return;
        const callerNode = rightMap.get(e.from);
        const isTest = e.edgeType === 'tests';
        const isUpdated = callerNode && callerNode.updatedInDiff;
        const stroke = isTest ? '#a78bfa' : (isUpdated ? '#22c55e' : '#ef4444');
        const marker = isTest ? 'url(#arr-test)' : (isUpdated ? 'url(#arr-ok)' : 'url(#arr-stale)');
        const midX = (pSym.x + pCaller.x) / 2;
        parts.push(
          '<path class="blast-edge" data-efrom="' + esc(e.from) + '" data-eto="' + esc(e.to) + '" d="M ' + pSym.x + ' ' + pSym.y + ' C ' + midX + ' ' + pSym.y + ', ' + midX + ' ' + pCaller.y + ', ' + (pCaller.x - 4) + ' ' + pCaller.y + '" fill="none" stroke="' + stroke + '" stroke-width="1.35" opacity="0.62" marker-end="' + marker + '"/>'
        );
      });

      bodyHtml = '<div class="blast-body">'
        + '<div class="blast-legend">'
        + '<span class="blast-legend-item"><span class="sev-dot" style="background:var(--text-primary)"></span>' + esc(d.legendChanged) + '</span>'
        + '<span class="blast-legend-item"><span class="sev-dot critical"></span>' + esc(d.legendStale) + '</span>'
        + '<span class="blast-legend-item"><span class="sev-dot ok"></span>' + esc(d.legendUpdated) + '</span>'
        + '<span class="blast-legend-item"><span class="sev-dot" style="background:var(--purple)"></span>' + esc(d.legendTest) + '</span>'
        + '<span style="margin-left:auto;color:var(--text-muted)">' + esc(d.blastHint) + '</span>'
        + '</div>'
        + '<svg id="blastSvg" class="blast-svg" viewBox="0 0 920 ' + svgH + '" height="' + svgH + '">' + parts.join('') + '</svg>'
        + '</div>';
    }

    let peekHtml = '';
    if (!collapsed && state.callerPeek) {
      const pk = state.callerPeek;
      const rowsHtml = pk.loading
        ? '<div class="empty-state" style="padding:18px">Loading...</div>'
        : '<table class="peek-table"><tbody>' + pk.lines.map((row) =>
            '<tr class="peek-tr' + (row.line === pk.line ? ' hi' : '') + '">'
            + '<td class="ln" style="width:48px">' + row.line + '</td>'
            + '<td class="code">' + highlightCode(row.text, inferCodeLanguage(pk.filePath)) + '</td></tr>'
          ).join('') + '</tbody></table>';
      peekHtml = '<div class="caller-peek">'
        + '<div class="caller-peek-hdr">'
        + '<div class="panel-hdr-left"><span class="status-label s-risk"><span class="sev-dot critical"></span>' + esc(d.callerPeekTitle) + '</span>'
        + '<span class="crumb-path">' + esc(pk.filePath) + ':' + pk.line + '</span></div>'
        + '<div style="display:flex;gap:6px;align-items:center">'
        + '<button class="btn btn-sm btn-sonar" id="btnQueueCallerPeek">' + esc(d.callerPeekQueue) + '</button>'
        + '<button class="btn btn-sm btn-ghost btn-icon" id="btnCloseCallerPeek">' + ICONS.x + '</button>'
        + '</div></div>'
        + rowsHtml + '</div>';
    }

    return '<div class="panel">'
      + '<div class="panel-hdr">'
      + '<div class="panel-hdr-left"><span class="panel-title">' + esc(d.blastTitle) + '</span>'
      + '<span class="status-label">' + leftNodes.length + ' → ' + rightNodes.length + '</span>'
      + (staleCount > 0
          ? '<span class="status-label s-risk"><span class="sev-dot critical"></span>' + staleCount + ' ' + esc(d.blastUnupdated) + '</span>'
          : '<span class="status-label s-ok"><span class="sev-dot ok"></span>' + esc(d.blastAllSynced) + '</span>')
      + '</div>'
      + '<button class="btn btn-sm btn-ghost" data-toggle-panel="blast">' + esc(collapsed ? d.expand : d.collapse) + '</button>'
      + '</div>' + bodyHtml + peekHtml + '</div>';
  }

  // 10. 渲染行内风险卡片与行内评论线程
  function buildFileLineRiskMap(filePath) {
    const map = new Map();
    for (const risk of getActiveRisks()) {
      if (risk.filePath !== filePath) continue;
      const ln = risk.lineRange && risk.lineRange[0] ? risk.lineRange[0] : 1;
      const arr = map.get(ln) || [];
      arr.push(risk);
      map.set(ln, arr);
    }
    return map;
  }

  function renderInlineRiskRow(fileLineRisks, line, colSpan) {
    const risks = fileLineRisks.get(line);
    if (!risks || risks.length === 0) return '';
    const d = dict();
    const queuedKeys = new Set(state.comments.map((c) => c.ruleId + ':' + c.filePath + ':' + c.line));
    const canInlineIgnore = state.report && state.report.target.mode === 'working';
    const cards = risks.map((risk) => {
      const key = riskKeyOf(risk);
      const isQueued = queuedKeys.has(key);
      return '<div class="inline-risk-card sev-' + esc(risk.severity) + '">'
        + '<div style="min-width:0">'
        + '<div class="risk-meta">'
        + '<span class="sev-dot ' + esc(risk.severity) + '"></span>'
        + '<span class="risk-sev-text ' + esc(risk.severity) + '">' + esc(localizeSeverity(risk.severity)) + '</span>'
        + '<span class="risk-rule-id">' + esc(risk.ruleId) + '</span>'
        + '<span class="risk-heading">' + esc(localizeRiskHeading(risk)) + '</span>'
        + '</div>'
        + '<div class="risk-summary">' + esc(risk.summary) + '</div>'
        + '</div>'
        + '<div class="risk-actions">'
        + '<button class="btn btn-sm btn-ghost" data-action="copy-fix-context" data-risk-id="' + esc(risk.id) + '">' + ICONS.copy + ' ' + esc(d.copyFixContext) + '</button>'
        + '<button class="btn btn-sm btn-ghost" data-dismiss-risk="' + esc(risk.id) + '" data-dismiss-mode="session">' + esc(d.dismissRisk) + '</button>'
        + (canInlineIgnore ? '<button class="btn btn-sm btn-ghost" data-dismiss-risk="' + esc(risk.id) + '" data-dismiss-mode="inline">' + esc(d.writeIgnore) + '</button>' : '')
        + '<button class="btn btn-sm ' + (isQueued ? '' : 'btn-sonar') + '" data-queue-risk="' + esc(risk.id) + '" ' + (isQueued ? 'disabled' : '') + '>'
        + (isQueued ? ICONS.checkSm + ' ' : '') + esc(isQueued ? d.queued : d.queueFix) + '</button>'
        + '</div>'
        + '</div>';
    }).join('');
    return '<tr class="inline-risk-row"><td colspan="' + colSpan + '">' + cards + '</td></tr>';
  }

  function renderInlineCommentRow(filePath, line, colSpan) {
    const d = dict();
    const lineComments = state.comments.filter((c) => c.filePath === filePath && c.line === line);
    const isComposerOpen = state.openComposer && state.openComposer.filePath === filePath && state.openComposer.line === line;
    if (lineComments.length === 0 && !isComposerOpen) {
      return '';
    }

    const cards = lineComments.map((c) => {
      const badge = c.status === 'addressed'
        ? '<span class="status-label s-ok"><span class="sev-dot ok"></span>' + esc(d.statusAddressed) + '</span>'
        : '<span class="status-label s-warn"><span class="sev-dot high"></span>' + esc(d.statusPending) + '</span>';
      return '<div class="inline-comment-row">'
        + '<div style="min-width:0"><div style="display:flex;gap:8px;align-items:center;margin-bottom:4px">'
        + badge + (c.ruleId ? '<span class="risk-rule-id">' + esc(c.ruleId) + '</span>' : '')
        + '<span style="color:var(--text-muted);font-size:11px">' + esc(t('linePrefix', { line: c.line })) + '</span></div>'
        + '<div style="color:var(--text-primary)">' + esc(c.body) + '</div>'
        + (c.resolutionNote ? '<div style="margin-top:4px;color:var(--green-text);font-size:11.5px">Agent: ' + esc(c.resolutionNote) + '</div>' : '')
        + '</div>'
        + '<button class="btn btn-sm btn-ghost btn-icon" data-del-comment="' + esc(c.id) + '">' + ICONS.x + '</button>'
        + '</div>';
    }).join('');

    const composer = isComposerOpen
      ? '<div class="inline-composer">'
        + '<textarea id="inlineCommentInput" placeholder="' + esc(t('commentPlaceholder', { file: filePath, line })) + '"></textarea>'
        + '<div style="display:flex;gap:8px;justify-content:flex-end">'
        + '<button class="btn btn-sm" id="cancelInlineComment">' + esc(d.cancel) + '</button>'
        + '<button class="btn btn-sm btn-primary" id="submitInlineComment">' + esc(d.addComment) + '</button>'
        + '</div></div>'
      : '';

    return '<tr class="inline-thread-row"><td colspan="' + colSpan + '">' + cards + composer + '</td></tr>';
  }

  // 11. 渲染单个 Hunk（支持单栏 Unified 与并排 Split 双视图）
  function renderHunkBlock(file, hunk) {
    const d = dict();
    const { raw, paired } = parseHunkRows(hunk);
    const fileLineRisks = buildFileLineRiskMap(file.filePath);
    const lineRiskDot = (ln) => {
      const list = ln ? fileLineRisks.get(ln) : null;
      if (!list || list.length === 0) return '';
      return '<span class="ln-risk-dot ' + esc(list[0].severity) + '" title="' + esc(d.inlineRiskLabel) + '"></span>';
    };
    const hunkKey = file.filePath + ':' + hunk.id;
    const extraAbove = state.expandedHunkContext[hunkKey] || [];
    const expandCount = Math.min(15, Math.max(0, hunk.newStart - 1));
    const canExpandAbove = expandCount > 0 && extraAbove.length === 0;
    const expandBtn = canExpandAbove
      ? '<button class="btn btn-sm btn-ghost" data-expand-hunk="' + esc(hunkKey) + '" data-expand-file="' + esc(file.filePath) + '" data-expand-end="' + (hunk.newStart - 1) + '">' + esc(t('expandAbove', { count: expandCount })) + '</button>'
      : '';
    const extraRowsUnified = extraAbove.map((item) =>
      '<tr class="diff-tr ctx-extra"><td class="ln">' + item.line + '</td><td class="ln">' + item.line + '</td><td class="act"></td><td class="code"><span style="color:var(--text-muted);user-select:none">  </span>' + highlightCode(item.text, file.language) + '</td></tr>'
    ).join('');
    const extraRowsSplit = extraAbove.map((item) =>
      '<tr class="diff-tr ctx-extra"><td class="ln">' + item.line + '</td><td class="code">' + highlightCode(item.text, file.language) + '</td><td class="ln">' + item.line + '</td><td class="code">' + highlightCode(item.text, file.language) + '</td></tr>'
    ).join('');
    const revertBtn = state.report.target.mode === 'working'
      ? '<button class="btn btn-sm btn-danger" data-revert-file="' + esc(file.filePath) + '" data-revert-hunks="' + esc(hunk.id) + '" data-revert-label="' + esc(file.filePath) + '">' + esc(d.revertHunk) + '</button>'
      : '';

    let tableHtml = '';

    if (state.diffLayout === 'split') {
      const renderedRiskLines = new Set();
      const rows = paired.map((pair) => {
        const l = pair.left;
        const r = pair.right;
        let leftHtml = '';
        let rightHtml = '';
        if (pair.kind === 'change' && l && r) {
          const intra = renderIntralinePair(l.text, r.text, file.language);
          leftHtml = intra.oldHtml;
          rightHtml = intra.newHtml;
        } else {
          leftHtml = l ? highlightCode(l.text, file.language) : '';
          rightHtml = r ? highlightCode(r.text, file.language) : '';
        }
        const lCls = l ? (l.type === 'del' ? 'diff-td-del' : '') : 'diff-td-empty';
        const rCls = r ? (r.type === 'add' ? 'diff-td-add' : '') : 'diff-td-empty';
        const targetLine = (r && r.newLine) || (l && l.oldLine) || 1;
        const newLineNum = r && r.newLine ? r.newLine : null;
        const flashCls = state.flashLine && state.flashLine.filePath === file.filePath && state.flashLine.line === targetLine ? ' flash' : '';
        const riskRowHtml = newLineNum && !renderedRiskLines.has(newLineNum) ? renderInlineRiskRow(fileLineRisks, newLineNum, 4) : '';
        if (newLineNum) renderedRiskLines.add(newLineNum);

        return '<tr class="diff-tr' + flashCls + '" data-diff-line="' + targetLine + '">'
          + '<td class="ln ' + lCls + '">' + (l && l.oldLine ? l.oldLine : '') + '</td>'
          + '<td class="code ' + lCls + '">' + leftHtml + '</td>'
          + '<td class="ln ' + rCls + '">' + lineRiskDot(newLineNum) + (newLineNum || '') + '</td>'
          + '<td class="code ' + rCls + '"><button class="line-add-btn" style="margin-right:6px" data-open-composer="' + esc(file.filePath) + '" data-line="' + targetLine + '">+</button>' + rightHtml + '</td>'
          + '</tr>'
          + riskRowHtml
          + (newLineNum ? renderInlineCommentRow(file.filePath, newLineNum, 4) : '');
      }).join('');

      tableHtml = '<table class="diff-table split"><colgroup><col class="col-ln"/><col class="col-code"/><col class="col-ln"/><col class="col-code"/></colgroup><tbody>' + extraRowsSplit + rows + '</tbody></table>';
    } else {
      const renderedRiskLines = new Set();
      const rows = [];
      for (let i = 0; i < raw.length; i++) {
        const cur = raw[i];
        const next = raw[i + 1];
        let codeHtml = highlightCode(cur.text, file.language);
        let skipNext = false;

        if (cur.type === 'del' && next && next.type === 'add') {
          const intra = renderIntralinePair(cur.text, next.text, file.language);
          codeHtml = intra.oldHtml;
          const delLine = cur.oldLine || 1;
          const addLine = next.newLine || 1;
          const addRiskHtml = !renderedRiskLines.has(addLine) ? renderInlineRiskRow(fileLineRisks, addLine, 4) : '';
          renderedRiskLines.add(addLine);
          rows.push(
            '<tr class="diff-tr del" data-diff-line="' + delLine + '">'
            + '<td class="ln">' + delLine + '</td><td class="ln"></td>'
            + '<td class="act"><button class="line-add-btn" data-open-composer="' + esc(file.filePath) + '" data-line="' + delLine + '">+</button></td>'
            + '<td class="code"><span style="color:var(--critical-text);user-select:none">- </span>' + codeHtml + '</td></tr>'
          );
          rows.push(
            '<tr class="diff-tr add" data-diff-line="' + addLine + '">'
            + '<td class="ln"></td><td class="ln">' + lineRiskDot(addLine) + addLine + '</td>'
            + '<td class="act"><button class="line-add-btn" data-open-composer="' + esc(file.filePath) + '" data-line="' + addLine + '">+</button></td>'
            + '<td class="code"><span style="color:var(--green-text);user-select:none">+ </span>' + intra.newHtml + '</td></tr>'
            + addRiskHtml
            + renderInlineCommentRow(file.filePath, addLine, 4)
          );
          skipNext = true;
        }

        if (skipNext) {
          i++;
          continue;
        }

        const prefix = cur.type === 'add' ? '<span style="color:var(--green-text);user-select:none">+ </span>'
          : cur.type === 'del' ? '<span style="color:var(--critical-text);user-select:none">- </span>'
          : '<span style="color:var(--text-muted);user-select:none">  </span>';
        const targetLine = cur.newLine || cur.oldLine || 1;
        const newLineNum = cur.newLine || null;
        const flashCls = state.flashLine && state.flashLine.filePath === file.filePath && state.flashLine.line === targetLine ? ' flash' : '';
        const riskRowHtml = newLineNum && !renderedRiskLines.has(newLineNum) ? renderInlineRiskRow(fileLineRisks, newLineNum, 4) : '';
        if (newLineNum) renderedRiskLines.add(newLineNum);

        rows.push(
          '<tr class="diff-tr ' + cur.type + flashCls + '" data-diff-line="' + targetLine + '">'
          + '<td class="ln">' + (cur.oldLine || '') + '</td>'
          + '<td class="ln">' + lineRiskDot(newLineNum) + (newLineNum || '') + '</td>'
          + '<td class="act"><button class="line-add-btn" data-open-composer="' + esc(file.filePath) + '" data-line="' + targetLine + '">+</button></td>'
          + '<td class="code">' + prefix + codeHtml + '</td></tr>'
          + riskRowHtml
          + (newLineNum ? renderInlineCommentRow(file.filePath, newLineNum, 4) : '')
        );
      }

      tableHtml = '<table class="diff-table unified"><colgroup><col class="col-ln"/><col class="col-ln"/><col class="col-act"/><col/></colgroup><tbody>' + extraRowsUnified + rows.join('') + '</tbody></table>';
    }

    return '<div class="hunk-bar"><div class="hunk-bar-left"><span>' + esc(hunk.header) + '</span>' + expandBtn + '</div>' + revertBtn + '</div>'
      + '<div class="diff-wrap">' + tableHtml + '</div>';
  }

  // 12. 渲染主工作区（声纳体检总览条 + AI 风险雷达 + Blast Radius + Diff）
  function renderVerdictStrip(r, activeRisks) {
    const d = dict();
    const m = r.metrics;
    const critHigh = activeRisks.filter((x) => x.severity === 'critical' || x.severity === 'high');
    const stateCls = critHigh.length > 0 ? 'state-critical' : activeRisks.length > 0 ? 'state-high' : '';
    const iconHtml = critHigh.length > 0 ? ICONS.alert : activeRisks.length > 0 ? ICONS.clock : ICONS.check;
    const title = critHigh.length > 0
      ? t('verdictCritTitle', { count: critHigh.length })
      : activeRisks.length > 0
        ? t('verdictWarnTitle', { count: activeRisks.length })
        : d.verdictPassTitle;
    const sub = t('verdictSub', {
      files: m.filesChanged,
      add: m.totalAddedLines,
      del: m.totalDeletedLines,
      noise: Math.round(m.noiseReductionRatio * 100),
      ms: m.durationMs,
    });

    const totalUnits = r.files.reduce((acc, f) => acc + f.units.length, 0);
    const reviewedUnits = r.files.reduce(
      (acc, f) => acc + f.units.filter((u) => state.reviewedIds.has(u.id)).length,
      0,
    );
    const circ = 2 * Math.PI * 11;
    const ratio = totalUnits > 0 ? reviewedUnits / totalUnits : 1;
    const dashOffset = Math.round((1 - ratio) * circ * 10) / 10;

    const ringHtml = totalUnits > 0
      ? '<div class="ring-wrap"><svg class="ring-svg" viewBox="0 0 28 28"><circle class="ring-bg" cx="14" cy="14" r="11"/><circle class="ring-fg" cx="14" cy="14" r="11" stroke-dasharray="' + circ.toFixed(1) + '" stroke-dashoffset="' + dashOffset + '"/></svg>'
        + '<span>' + esc(d.reviewed) + ' ' + reviewedUnits + '/' + totalUnits + '</span></div>'
      : '';

    const batchBtn = critHigh.length > 0
      ? '<button class="btn btn-sm btn-sonar" id="btnQueueAllHigh">' + esc(d.queueAllHigh) + ' (' + critHigh.length + ')</button>'
      : '';

    return '<div class="verdict-strip ' + stateCls + '">'
      + '<div class="verdict-left">'
      + '<div class="verdict-beacon">' + iconHtml + '</div>'
      + '<div style="min-width:0"><div class="verdict-title">' + esc(title) + '</div>'
      + '<div class="verdict-sub">' + esc(sub) + '</div></div></div>'
      + '<div class="verdict-right">' + ringHtml + batchBtn + '</div></div>';
  }

  function renderMain() {
    const r = state.report;
    const d = dict();
    const main = document.getElementById('mainPane');
    if (!r || r.files.length === 0) {
      main.innerHTML = '<div class="main-inner"><div class="panel"><div class="empty-state"><h3>' + esc(d.noChangesTitle) + '</h3><div>' + esc(d.noChangesDesc) + '</div>'
        + '<div class="empty-actions">'
        + '<button class="btn btn-sonar" id="btnEmptyLastCommit">' + esc(d.emptyTryLastCommit) + '</button>'
        + '<button class="btn" id="btnEmptyStaged">' + esc(d.emptyTryStaged) + '</button>'
        + '</div></div></div></div>';
      const b1 = document.getElementById('btnEmptyLastCommit');
      if (b1) b1.addEventListener('click', () => void switchDiffTarget({ mode: 'range', baseRef: 'HEAD~1', headRef: 'HEAD' }));
      const b2 = document.getElementById('btnEmptyStaged');
      if (b2) b2.addEventListener('click', () => void switchDiffTarget({ mode: 'staged' }));
      return;
    }

    const activeRisks = getActiveRisks();
    const blocks = [renderVerdictStrip(r, activeRisks)];

    // A. AI 风险雷达面板
    if (activeRisks.length > 0) {
      const collapsed = state.collapsedPanels.has('risks');
      const filteredRisks = state.riskFilter === 'all'
        ? activeRisks
        : activeRisks.filter((x) => x.severity === state.riskFilter);
      const queuedRuleLocations = new Set(state.comments.map((c) => c.ruleId + ':' + c.filePath + ':' + c.line));
      const canInlineIgnore = r.target.mode === 'working';

      const counts = { critical: 0, high: 0, medium: 0, info: 0 };
      for (const rk of activeRisks) counts[rk.severity] = (counts[rk.severity] || 0) + 1;

      const tabs = ['all', 'critical', 'high', 'medium', 'info'].map((sev) => {
        const active = state.riskFilter === sev ? ' active' : '';
        const count = sev === 'all' ? activeRisks.length : counts[sev];
        if (sev !== 'all' && !count) return '';
        const label = sev === 'all' ? d.all : localizeSeverity(sev);
        return '<button class="filter-tab' + active + '" data-risk-filter="' + sev + '">' + esc(label) + ' ' + count + '</button>';
      }).join('');

      let listHtml = '';
      if (!collapsed) {
        listHtml = filteredRisks.map((risk) => {
          const callers = (risk.evidence && risk.evidence.affectedCallers) || [];
          const callerHtml = callers.length > 0
            ? '<div class="caller-list">' + callers.slice(0, 6).map((c) =>
                '<button class="caller-link status-label ' + (c.updatedInDiff ? 's-ok' : 's-risk') + '" data-jump-file="' + esc(c.filePath) + '" data-jump-line="' + c.line + '"><span class="sev-dot ' + (c.updatedInDiff ? 'ok' : 'critical') + '"></span>' + esc(c.filePath) + ':' + c.line + ' ' + esc(c.updatedInDiff ? d.synced : d.stale) + '</button>'
              ).join('') + '</div>'
            : '';
          const key = riskKeyOf(risk);
          const isQueued = queuedRuleLocations.has(key);

          return '<div class="risk-row">'
            + '<div style="min-width:0">'
            + '<div class="risk-meta">'
            + '<span class="sev-dot ' + esc(risk.severity) + '"></span>'
            + '<span class="risk-sev-text ' + esc(risk.severity) + '">' + esc(localizeSeverity(risk.severity)) + '</span>'
            + '<span class="risk-rule-id">' + esc(risk.ruleId) + '</span>'
            + '<a class="risk-loc" data-jump-file="' + esc(risk.filePath) + '" data-jump-line="' + risk.lineRange[0] + '">' + esc(risk.filePath) + ':' + risk.lineRange[0] + '</a>'
            + '<span class="risk-heading">' + esc(localizeRiskHeading(risk)) + '</span>'
            + '</div>'
            + '<div class="risk-summary">' + esc(risk.summary) + '</div>'
            + callerHtml
            + '</div>'
            + '<div class="risk-actions">'
            + '<button class="btn btn-sm btn-ghost" data-action="copy-fix-context" data-risk-id="' + esc(risk.id) + '">' + ICONS.copy + ' ' + esc(d.copyFixContext) + '</button>'
            + '<button class="btn btn-sm btn-ghost" data-dismiss-risk="' + esc(risk.id) + '" data-dismiss-mode="session">' + esc(d.dismissRisk) + '</button>'
            + (canInlineIgnore ? '<button class="btn btn-sm btn-ghost" data-dismiss-risk="' + esc(risk.id) + '" data-dismiss-mode="inline">' + esc(d.writeIgnore) + '</button>' : '')
            + '<button class="btn btn-sm ' + (isQueued ? '' : 'btn-sonar') + '" data-queue-risk="' + esc(risk.id) + '" ' + (isQueued ? 'disabled' : '') + '>'
            + (isQueued ? ICONS.checkSm + ' ' : '') + esc(isQueued ? d.queued : d.queueFix) + '</button>'
            + '</div>'
            + '</div>';
        }).join('');
      }

      blocks.push(
        '<div class="panel">'
        + '<div class="panel-hdr">'
        + '<div class="panel-hdr-left"><span class="panel-title">' + esc(d.riskRadar) + '</span><div class="filter-tabs">' + tabs + '</div></div>'
        + '<button class="btn btn-sm btn-ghost" data-toggle-panel="risks">' + esc(collapsed ? d.expand : d.collapse) + '</button>'
        + '</div>'
        + listHtml + '</div>'
      );
    }

    // B. 交互式 Blast Radius 图谱
    const blastCard = renderBlastRadiusCard(r);
    if (blastCard) blocks.push(blastCard);

    // C. 选中单元或文件的 Diff 审查卡片
    const unitMap = buildUnitMap(r);
    let targetFile = null;
    let targetHunks = [];
    let titleHtml = '';
    let revertAllIds = [];
    let revertLabel = '';
    let activeUnitId = null;

    if (state.selectedUnitId && unitMap.has(state.selectedUnitId)) {
      const { unit, file } = unitMap.get(state.selectedUnitId);
      activeUnitId = unit.id;
      targetFile = file;
      const idSet = new Set(unit.hunkIds);
      targetHunks = file.hunks.filter((h) => idSet.has(h.id));
      titleHtml = '<span class="crumb-path">' + esc(unit.filePath) + '</span>'
        + '<span class="crumb-sep">/</span>'
        + '<span class="panel-title">' + esc(unit.name) + '</span>'
        + changeKindLabel(unit);
      revertAllIds = unit.hunkIds;
      revertLabel = unit.name + ' (' + unit.filePath + ')';
    } else {
      targetFile = r.files.find((f) => f.filePath === state.selectedFilePath) || r.files[0];
      targetHunks = targetFile.hunks;
      titleHtml = '<span class="panel-title" style="font-family:var(--mono)">' + esc(targetFile.filePath) + '</span>'
        + '<span class="metric-add" style="font-size:12px">+' + targetFile.addedLines + '</span>'
        + '<span class="metric-del" style="font-size:12px">-' + targetFile.deletedLines + '</span>';
      revertAllIds = targetFile.hunks.map((h) => h.id);
      revertLabel = targetFile.filePath;
    }

    const isReviewedNow = activeUnitId ? state.reviewedIds.has(activeUnitId) : false;
    const copyPathBtn = '<button class="btn btn-sm btn-ghost btn-icon" id="btnCopyFilePath" data-copy-path="' + esc(targetFile.filePath) + '" title="' + esc(d.copyPath) + '" aria-label="' + esc(d.copyPath) + '">' + ICONS.copy + '</button>';
    const hasUnreviewed = r.files.some((f) => f.units.some((u) => !state.reviewedIds.has(u.id)));
    const nextUnreviewedBtn = hasUnreviewed
      ? '<button class="btn btn-sm btn-ghost" id="btnNextUnreviewed" title="' + esc(d.nextUnreviewed) + ' (n)">' + esc(d.nextUnreviewed) + ' ' + ICONS.arrowRight + '</button>'
      : '';
    const reviewToggleBtn = activeUnitId
      ? '<button class="btn btn-sm ' + (isReviewedNow ? 'btn-primary' : '') + '" id="btnToggleReviewed">' + ICONS.checkSm + ' ' + esc(isReviewedNow ? d.reviewed : d.markReviewed) + '</button>'
      : '';

    const layoutToggle = '<div class="segmented" style="width:128px">'
      + '<button id="btnUnified" class="' + (state.diffLayout === 'unified' ? 'active' : '') + '">' + esc(d.unified) + '</button>'
      + '<button id="btnSplit" class="' + (state.diffLayout === 'split' ? 'active' : '') + '">' + esc(d.split) + '</button>'
      + '</div>';

    const revertUnitBtn = state.report.target.mode === 'working' && revertAllIds.length > 0
      ? '<button class="btn btn-sm btn-danger" data-revert-file="' + esc(targetFile.filePath) + '" data-revert-hunks="' + esc(revertAllIds.join(',')) + '" data-revert-label="' + esc(revertLabel) + '">' + esc(d.revertSelected) + '</button>'
      : '';

    const hunksHtml = targetHunks.length > 0
      ? targetHunks.map((h) => renderHunkBlock(targetFile, h)).join('')
      : '<div class="empty-state">' + esc(d.noHunks) + '</div>';

    blocks.push(
      '<div class="panel">'
      + '<div class="panel-hdr sticky-hdr">'
      + '<div class="panel-hdr-left">' + titleHtml + copyPathBtn + '</div>'
      + '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' + nextUnreviewedBtn + reviewToggleBtn + layoutToggle + revertUnitBtn + '</div>'
      + '</div>'
      + hunksHtml + '</div>'
    );

    // 保留滚动位置，避免 Agent 实时改代码时页面跳回顶部打断阅读
    const prevScrollTop = main.scrollTop;
    main.innerHTML = '<div class="main-inner">' + blocks.join('') + '</div>';
    bindMainEvents(main, r);
    main.scrollTop = prevScrollTop;
  }

  function bindMainEvents(main, r) {
    main.querySelectorAll('[data-toggle-panel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-toggle-panel');
        if (state.collapsedPanels.has(key)) state.collapsedPanels.delete(key);
        else state.collapsedPanels.add(key);
        renderMain();
      });
    });

    main.querySelectorAll('[data-risk-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.riskFilter = btn.getAttribute('data-risk-filter');
        renderMain();
      });
    });

    main.querySelectorAll('[data-jump-file]').forEach((el) => {
      el.addEventListener('click', () => {
        jumpToLocation(el.getAttribute('data-jump-file'), Number(el.getAttribute('data-jump-line') || '1'));
      });
    });

    const blastSvg = document.getElementById('blastSvg');
    if (blastSvg) {
      const edges = Array.from(blastSvg.querySelectorAll('.blast-edge'));
      const nodes = Array.from(blastSvg.querySelectorAll('.blast-node'));
      nodes.forEach((nodeEl) => {
        const nid = nodeEl.getAttribute('data-bnode');
        nodeEl.addEventListener('mouseenter', () => {
          blastSvg.classList.add('has-hover');
          const connected = new Set([nid]);
          edges.forEach((edgeEl) => {
            const from = edgeEl.getAttribute('data-efrom');
            const to = edgeEl.getAttribute('data-eto');
            if (from === nid || to === nid) {
              edgeEl.classList.add('hi');
              connected.add(from);
              connected.add(to);
            } else {
              edgeEl.classList.remove('hi');
            }
          });
          nodes.forEach((other) => {
            other.classList.toggle('hi', connected.has(other.getAttribute('data-bnode')));
          });
        });
        nodeEl.addEventListener('mouseleave', () => {
          blastSvg.classList.remove('has-hover');
          edges.forEach((e) => e.classList.remove('hi'));
          nodes.forEach((n) => n.classList.remove('hi'));
        });
        nodeEl.addEventListener('click', () => {
          jumpToLocation(nodeEl.getAttribute('data-bfile'), Number(nodeEl.getAttribute('data-bline') || '1'));
        });
      });
    }

    const btnUnified = document.getElementById('btnUnified');
    const btnSplit = document.getElementById('btnSplit');
    if (btnUnified) btnUnified.addEventListener('click', () => { state.diffLayout = 'unified'; window.localStorage.setItem('diffsonar-layout', 'unified'); renderMain(); });
    if (btnSplit) btnSplit.addEventListener('click', () => { state.diffLayout = 'split'; window.localStorage.setItem('diffsonar-layout', 'split'); renderMain(); });
    const btnCopyPath = document.getElementById('btnCopyFilePath');
    if (btnCopyPath) {
      btnCopyPath.addEventListener('click', async () => {
        const p = btnCopyPath.getAttribute('data-copy-path') || '';
        await navigator.clipboard.writeText(p);
        showToast(t('toastPathCopied', { path: p }));
      });
    }
    const btnNextUnrev = document.getElementById('btnNextUnreviewed');
    if (btnNextUnrev) {
      btnNextUnrev.addEventListener('click', () => jumpToNextUnreviewed());
    }
    const btnReviewed = document.getElementById('btnToggleReviewed');
    if (btnReviewed && state.selectedUnitId) {
      btnReviewed.addEventListener('click', () => toggleUnitReviewed(state.selectedUnitId));
    }

    const btnQueueAllHigh = document.getElementById('btnQueueAllHigh');
    if (btnQueueAllHigh) {
      btnQueueAllHigh.addEventListener('click', async () => {
        const existingKeys = new Set(state.comments.map((c) => c.ruleId + ':' + c.filePath + ':' + c.line));
        const targets = getActiveRisks().filter((rk) => (rk.severity === 'critical' || rk.severity === 'high') && !existingKeys.has(riskKeyOf(rk)));
        for (const rk of targets) {
          const data = await api('/api/comments', {
            method: 'POST',
            body: JSON.stringify({
              filePath: rk.filePath,
              line: rk.lineRange[0],
              symbolName: rk.symbolName,
              ruleId: rk.ruleId,
              body: rk.suggestedFixPrompt,
            }),
          });
          state.comments = data.comments;
        }
        render();
        showToast(t('toastQueued', { rule: targets.length + ' high risk(s)' }));
      });
    }

    const btnClosePeek = document.getElementById('btnCloseCallerPeek');
    if (btnClosePeek) {
      btnClosePeek.addEventListener('click', () => { state.callerPeek = null; renderMain(); });
    }
    const btnQueuePeek = document.getElementById('btnQueueCallerPeek');
    if (btnQueuePeek && state.callerPeek) {
      btnQueuePeek.addEventListener('click', async () => {
        const pk = state.callerPeek;
        const data = await api('/api/comments', {
          method: 'POST',
          body: JSON.stringify({
            filePath: pk.filePath,
            line: pk.line,
            ruleId: 'DS-API-001',
            body: '同步更新下游调用方 ' + pk.filePath + ':' + pk.line + ' 以匹配新的导出签名。',
          }),
        });
        state.comments = data.comments;
        render();
        showToast(t('toastQueued', { rule: pk.filePath + ':' + pk.line }));
      });
    }

    main.querySelectorAll('[data-action="copy-fix-context"]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const riskId = btn.getAttribute('data-risk-id');
        if (!riskId) return;
        btn.disabled = true;
        try {
          const data = await api('/api/risk-fix-context', {
            method: 'POST',
            body: JSON.stringify({ riskId }),
          });
          await navigator.clipboard.writeText(data.prompt || '');
          showToast(t('toastFixContextCopied'));
        } catch (err) {
          showToast(t('toastFixContextFailed', { msg: err.message }));
        } finally {
          btn.disabled = false;
        }
      });
    });

    main.querySelectorAll('[data-dismiss-risk]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const risk = r.risks.find((x) => x.id === btn.getAttribute('data-dismiss-risk'));
        if (!risk) return;
        const mode = btn.getAttribute('data-dismiss-mode') || 'session';
        try {
          const data = await api('/api/dismiss-risk', {
            method: 'POST',
            body: JSON.stringify({
              mode,
              riskKey: riskKeyOf(risk),
              filePath: risk.filePath,
              line: risk.lineRange[0],
              ruleId: risk.ruleId,
            }),
          });
          applyLivePayload(data, false);
          showToast(mode === 'inline' ? t('toastIgnoreWritten') : t('toastDismissed'));
        } catch (err) {
          showToast(err.message);
        }
      });
    });

    main.querySelectorAll('[data-expand-hunk]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const key = btn.getAttribute('data-expand-hunk');
        const fp = btn.getAttribute('data-expand-file');
        const endLine = Number(btn.getAttribute('data-expand-end') || '1');
        const startLine = Math.max(1, endLine - 14);
        try {
          const data = await api('/api/file-context?path=' + encodeURIComponent(fp) + '&start=' + startLine + '&end=' + endLine);
          state.expandedHunkContext[key] = data.lines || [];
          renderMain();
        } catch (err) {
          showToast(err.message);
        }
      });
    });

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
        showToast(t('toastQueued', { rule: risk.ruleId }));
      });
    });

    main.querySelectorAll('[data-open-composer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.openComposer = {
          filePath: btn.getAttribute('data-open-composer'),
          line: Number(btn.getAttribute('data-line') || '1'),
        };
        renderMain();
        const input = document.getElementById('inlineCommentInput');
        if (input) input.focus();
      });
    });

    const cancelBtn = document.getElementById('cancelInlineComment');
    const submitBtn = document.getElementById('submitInlineComment');
    const inputEl = document.getElementById('inlineCommentInput');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => { state.openComposer = null; renderMain(); });
    }
    const doSubmitComment = async () => {
      if (!state.openComposer || !inputEl) return;
      const text = inputEl.value.trim();
      if (!text) return;
      const data = await api('/api/comments', {
        method: 'POST',
        body: JSON.stringify({
          filePath: state.openComposer.filePath,
          line: state.openComposer.line,
          body: text,
        }),
      });
      state.comments = data.comments;
      state.openComposer = null;
      render();
      showToast(t('toastCommentAdded'));
    };
    if (submitBtn) submitBtn.addEventListener('click', doSubmitComment);
    if (inputEl) {
      inputEl.addEventListener('keydown', (ev) => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') doSubmitComment();
        if (ev.key === 'Escape') { state.openComposer = null; renderMain(); }
      });
    }

    main.querySelectorAll('[data-del-comment]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const data = await api('/api/comments/' + encodeURIComponent(btn.getAttribute('data-del-comment')), { method: 'DELETE' });
        state.comments = data.comments;
        render();
      });
    });

    main.querySelectorAll('[data-revert-file]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.pendingRevert = {
          filePath: btn.getAttribute('data-revert-file'),
          hunkIds: (btn.getAttribute('data-revert-hunks') || '').split(',').filter(Boolean),
          label: btn.getAttribute('data-revert-label') || '',
        };
        document.getElementById('modalDesc').textContent = t('modalDesc', {
          count: state.pendingRevert.hunkIds.length,
          label: state.pendingRevert.label,
        });
        document.getElementById('confirmModal').classList.add('open');
      });
    });
  }

  function formatClock(isoStr) {
    if (!isoStr) return '';
    try {
      return new Date(isoStr).toLocaleTimeString([], { hour12: false });
    } catch {
      return isoStr;
    }
  }

  // 13. 渲染右侧「AI 修复清单」抽屉（集成「写入到 Agent」、三步真实回执验证、批注队列与 XML 预览）
  async function renderDrawer() {
    const d = dict();
    const drawer = document.getElementById('agentDrawer');
    const backdrop = document.getElementById('drawerBackdrop');
    drawer.classList.toggle('open', state.drawerOpen);
    backdrop.classList.toggle('open', state.drawerOpen);
    drawer.setAttribute('aria-hidden', state.drawerOpen ? 'false' : 'true');
    if (state.drawerOpen) {
      drawer.removeAttribute('inert');
    } else {
      drawer.setAttribute('inert', '');
      return;
    }

    const seq = ++state.drawerRenderSeq;
    const [promptData, mcpData] = await Promise.all([
      state.cachedPrompt
        ? Promise.resolve({ prompt: state.cachedPrompt })
        : api('/api/export-prompt', { method: 'POST' }),
      state.mcpSetup ? Promise.resolve({ setup: state.mcpSetup }) : api('/api/mcp-config'),
    ]);
    // 防止并发 SSE 推送下旧请求覆盖最新抽屉内容
    if (seq !== state.drawerRenderSeq) return;
    state.cachedPrompt = promptData.prompt || '';
    state.mcpSetup = mcpData.setup;

    const setup = state.mcpSetup;
    if (!state.mcpTab) {
      state.mcpTab = (setup && setup.recommendedTab) || 'vscode';
    }
    const tab = state.mcpTab;
    let targetId = 'vscode-project';
    let snippet = setup.vscodeJson;
    let copyLabel = d.mcpCopyBtn;
    let waitingHint = d.verifyPullWaitingVscode;

    if (tab === 'cursor') {
      targetId = 'cursor-project';
      snippet = setup.genericJson;
      copyLabel = d.mcpCopyBtn;
      waitingHint = d.verifyPullWaitingCursor;
    } else if (tab === 'claude') {
      targetId = 'project-mcp';
      snippet = setup.claudeCodeCmd;
      copyLabel = d.mcpCopyCmdBtn;
      waitingHint = d.verifyPullWaitingClaude;
    }

    const isInstalled = Boolean(setup.installedTargets && setup.installedTargets[targetId]);
    const sync = state.agentSync || {};
    const isConnected = Boolean(sync.lastMcpConnectedAt || sync.lastMcpPulledAt);
    const setupExpanded = state.mcpSetupExpanded === null ? !isConnected : state.mcpSetupExpanded;

    // 顶部 MCP 连接状态指示
    const mcpTag = document.getElementById('mcpReadyTag');
    if (mcpTag) {
      mcpTag.innerHTML = isConnected
        ? '<span class="sev-dot ok"></span>' + esc(sync.lastMcpClientName || d.mcpReady)
        : '<span class="sev-dot muted"></span>' + esc(d.mcpReady);
    }

    // 使用单色 SVG 图标构造克制的三步同步状态区，彻底去掉 emoji
    const statusRows = [];
    if (sync.lastWrittenAt) {
      statusRows.push(
        '<div class="sync-line ok">' + ICONS.check + '<span>'
        + esc(t('verifyDiskOk', { config: sync.mcpConfigPath || targetId, prompt: sync.promptFilePath || '.diffsonar/agent-prompt.md' }))
        + ' (' + esc(formatClock(sync.lastWrittenAt)) + ')</span></div>'
      );
    }
    if (state.lastProbe) {
      if (state.lastProbe.ok) {
        statusRows.push(
          '<div class="sync-line ok">' + ICONS.check + '<span>'
          + esc(t('verifyProbeOk', { count: state.lastProbe.toolCount, ms: state.lastProbe.durationMs }))
          + '</span></div>'
        );
      } else {
        statusRows.push(
          '<div class="sync-line err">' + ICONS.alert + '<span>'
          + esc(t('verifyProbeFail', { err: state.lastProbe.error || 'unknown' }))
          + '</span></div>'
        );
      }
    }
    if (sync.lastMcpConnectedAt) {
      statusRows.push(
        '<div class="sync-line ok">' + ICONS.link + '<span>'
        + esc(t('verifyConnectedOk', {
            client: sync.lastMcpClientName || 'MCP Agent',
            time: formatClock(sync.lastMcpConnectedAt),
          }))
        + '</span></div>'
      );
    }
    if (sync.lastMcpPulledAt) {
      statusRows.push(
        '<div class="sync-line ok" style="font-weight:500">' + ICONS.check + '<span>'
        + esc(t('verifyPullDone', {
            client: sync.lastMcpClientName || 'MCP Agent',
            time: formatClock(sync.lastMcpPulledAt),
            count: sync.lastMcpPulledCount ?? 0,
          }))
        + '</span></div>'
      );
    } else if (sync.lastMcpConnectedAt) {
      statusRows.push(
        '<div class="sync-line">' + ICONS.clock + '<span>'
        + esc(t('verifyConnectedNextStep', { client: sync.lastMcpClientName || 'IDE' }))
        + '</span></div>'
      );
    } else {
      statusRows.push('<div class="sync-line">' + ICONS.clock + '<span>' + esc(waitingHint) + '</span></div>');
    }

    const setupControlsHtml = setupExpanded
      ? '<div class="segmented" style="grid-template-columns:1fr 1fr 1fr">'
        + '<button class="' + (tab === 'vscode' ? 'active' : '') + '" data-mcp-tab="vscode">' + esc(d.mcpTabVscode) + '</button>'
        + '<button class="' + (tab === 'cursor' ? 'active' : '') + '" data-mcp-tab="cursor">' + esc(d.mcpTabCursor) + '</button>'
        + '<button class="' + (tab === 'claude' ? 'active' : '') + '" data-mcp-tab="claude">' + esc(d.mcpTabClaude) + '</button>'
        + '</div>'
        + '<div style="display:flex;gap:6px;flex-wrap:wrap">'
        + '<button class="btn btn-sm" id="drawerCopyMcpBtn">' + esc(copyLabel) + '</button>'
        + '<button class="btn btn-sm btn-ghost" id="toggleMcpRawBtn">' + esc(state.mcpShowRawConfig ? d.mcpHideConfig : d.mcpShowConfig) + '</button>'
        + '</div>'
        + (state.mcpShowRawConfig ? '<div class="prompt-preview" style="max-height:150px">' + esc(snippet) + '</div>' : '')
      : '';

    const mcpSectionHtml =
      '<div class="drawer-section">'
      + '<div class="drawer-section-hdr">'
      + '<div style="display:flex;align-items:center;gap:8px">'
      + '<span class="drawer-section-title">' + esc(d.mcpSectionTitle) + '</span>'
      + (isInstalled ? '<span class="status-label s-ok">' + esc(d.mcpInstalledBadge) + '</span>' : '')
      + '</div>'
      + '<button class="btn btn-sm btn-ghost" id="toggleSetupSectionBtn">' + ICONS.sliders + ' ' + esc(setupExpanded ? d.mcpHideSettings : d.mcpSettingsToggle) + '</button>'
      + '</div>'
      + '<div style="display:flex;gap:8px;flex-wrap:wrap">'
      + '<button class="btn btn-primary" id="writeToAgentBtn" ' + (state.writingToAgent ? 'disabled' : '') + '>' + esc(state.writingToAgent ? d.writingToAgent : d.writeToAgent) + '</button>'
      + '<button class="btn" id="copyTriggerBtn">' + esc(d.copyTriggerPrompt) + '</button>'
      + '</div>'
      + setupControlsHtml
      + '<div class="sync-log">' + statusRows.join('') + '</div>'
      + '</div>';

    const listHtml = state.comments.length === 0
      ? '<div class="empty-state" style="padding:18px">' + esc(d.noQueuedComments) + '</div>'
      : state.comments.map((c) => {
          const statusTag = c.status === 'addressed'
            ? '<span class="status-label s-ok"><span class="sev-dot ok"></span>' + esc(d.statusAddressed) + '</span>'
            : '<span class="status-label s-warn"><span class="sev-dot high"></span>' + esc(d.statusPending) + '</span>';
          return '<div class="inline-comment-row">'
            + '<div style="min-width:0"><div style="display:flex;gap:8px;align-items:center;margin-bottom:4px;flex-wrap:wrap">'
            + statusTag + '<span style="font-family:var(--mono);font-size:11.5px;color:var(--text-primary);font-weight:500">' + esc(c.filePath) + ':' + c.line + '</span>'
            + (c.ruleId ? '<span class="risk-rule-id">' + esc(c.ruleId) + '</span>' : '')
            + '</div><div style="color:var(--text-secondary)">' + esc(c.body) + '</div>'
            + (c.resolutionNote ? '<div style="margin-top:4px;color:var(--green-text);font-size:11.5px">Agent: ' + esc(c.resolutionNote) + '</div>' : '')
            + '</div><button class="btn btn-sm btn-ghost btn-icon" data-drawer-del="' + esc(c.id) + '">' + ICONS.x + '</button></div>';
        }).join('');

    const hasAddressed = state.comments.some((c) => c.status === 'addressed');
    const clearAddressedBtn = hasAddressed
      ? '<button class="btn btn-sm btn-ghost" id="btnClearAddressed">' + esc(d.clearAddressed) + '</button>'
      : '';
    const body = document.getElementById('drawerBody');
    body.innerHTML =
      mcpSectionHtml
      + '<div class="drawer-section"><div class="drawer-section-hdr"><div style="display:flex;align-items:center;gap:8px"><span class="drawer-section-title">' + esc(d.queuedComments) + '</span><span class="nav-group-count">' + state.comments.length + '</span></div>' + clearAddressedBtn + '</div>' + listHtml + '</div>'
      + '<div class="drawer-section"><div class="drawer-section-hdr"><span class="drawer-section-title">' + esc(d.promptPreview) + '</span></div>'
      + '<div class="prompt-preview">' + esc(state.cachedPrompt) + '</div></div>';

    const clearAddrBtn = document.getElementById('btnClearAddressed');
    if (clearAddrBtn) {
      clearAddrBtn.addEventListener('click', async () => {
        const addressed = state.comments.filter((c) => c.status === 'addressed');
        for (const item of addressed) {
          const data = await api('/api/comments/' + encodeURIComponent(item.id), { method: 'DELETE' });
          state.comments = data.comments;
        }
        render();
      });
    }

    const toggleSetupBtn = document.getElementById('toggleSetupSectionBtn');
    if (toggleSetupBtn) {
      toggleSetupBtn.addEventListener('click', () => {
        state.mcpSetupExpanded = !setupExpanded;
        void renderDrawer();
      });
    }

    body.querySelectorAll('[data-mcp-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.mcpTab = btn.getAttribute('data-mcp-tab');
        void renderDrawer();
      });
    });

    const toggleRawBtn = document.getElementById('toggleMcpRawBtn');
    if (toggleRawBtn) {
      toggleRawBtn.addEventListener('click', () => {
        state.mcpShowRawConfig = !state.mcpShowRawConfig;
        void renderDrawer();
      });
    }

    const copyMcpBtn = document.getElementById('drawerCopyMcpBtn');
    if (copyMcpBtn) {
      copyMcpBtn.addEventListener('click', async () => {
        await navigator.clipboard.writeText(snippet);
        showToast(t('toastMcpCopied'));
      });
    }

    const triggerBtn = document.getElementById('copyTriggerBtn');
    if (triggerBtn) {
      triggerBtn.addEventListener('click', async () => {
        await navigator.clipboard.writeText(t('triggerSentence'));
        showToast(t('toastTriggerCopied'));
      });
    }

    document.getElementById('writeToAgentBtn').addEventListener('click', async () => {
      state.writingToAgent = true;
      void renderDrawer();
      try {
        const res = await api('/api/write-to-agent', {
          method: 'POST',
          body: JSON.stringify({ target: targetId }),
        });
        state.mcpSetup = res.setup;
        state.agentSync = res.agentSync || state.agentSync;
        state.lastProbe = res.probe || null;
        showToast(t('toastWrittenToAgent', { config: res.writtenConfigPath, prompt: res.promptFilePath }));
      } catch (err) {
        showToast(t('toastWriteFailed', { msg: err.message }));
      } finally {
        state.writingToAgent = false;
        void renderDrawer();
      }
    });

    body.querySelectorAll('[data-drawer-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const data = await api('/api/comments/' + encodeURIComponent(btn.getAttribute('data-drawer-del')), { method: 'DELETE' });
        state.comments = data.comments;
        render();
      });
    });
  }

  function render() {
    applyStaticLocale();
    applySidebarLayout();
    renderTopbar();
    renderSidebar();
    renderMain();
    if (state.drawerOpen) {
      void renderDrawer();
    }
  }

  function setShortcutModal(open) {
    state.shortcutModalOpen = open;
    const modal = document.getElementById('shortcutModal');
    if (!modal) return;
    if (open) {
      state.lastFocusedEl = document.activeElement;
      modal.classList.add('open');
      const closeBtn = document.getElementById('shortcutCloseBtn');
      if (closeBtn) closeBtn.focus();
    } else {
      modal.classList.remove('open');
      if (state.lastFocusedEl && typeof state.lastFocusedEl.focus === 'function') {
        state.lastFocusedEl.focus();
        state.lastFocusedEl = null;
      }
    }
  }

  const modeSelectEl = document.getElementById('targetModeSelect');
  if (modeSelectEl) {
    modeSelectEl.addEventListener('change', () => {
      const val = modeSelectEl.value;
      if (val === 'working') void switchDiffTarget({ mode: 'working' });
      else if (val === 'staged') void switchDiffTarget({ mode: 'staged' });
      else if (val === 'last-commit') void switchDiffTarget({ mode: 'range', baseRef: 'HEAD~1', headRef: 'HEAD' });
    });
  }

  // 14. 全局事件绑定、侧边栏拖拽与完整键盘流
  restoreSidebarWidth();
  applySidebarLayout();

  const sidebarToggleBtn = document.getElementById('sidebarToggleBtn');
  if (sidebarToggleBtn) {
    sidebarToggleBtn.addEventListener('click', () => {
      state.sidebarCollapsed = !state.sidebarCollapsed;
      window.localStorage.setItem('diffsonar-sidebar-collapsed', state.sidebarCollapsed ? '1' : '0');
      applySidebarLayout();
    });
  }

  const sidebarResizer = document.getElementById('sidebarResizer');
  if (sidebarResizer) {
    sidebarResizer.addEventListener('pointerdown', (ev) => {
      if (state.sidebarCollapsed) return;
      ev.preventDefault();
      sidebarResizer.classList.add('dragging');
      const onMove = (moveEv) => {
        const clamped = Math.max(220, Math.min(440, moveEv.clientX));
        document.documentElement.style.setProperty('--sidebar-w', clamped + 'px');
      };
      const onUp = (upEv) => {
        sidebarResizer.classList.remove('dragging');
        const clamped = Math.max(220, Math.min(440, upEv.clientX));
        window.localStorage.setItem('diffsonar-sidebar-width', String(clamped));
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    });
    sidebarResizer.addEventListener('keydown', (ev) => {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
      ev.preventDefault();
      const cur = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--sidebar-w'), 10) || 296;
      const next = Math.max(220, Math.min(440, cur + (ev.key === 'ArrowRight' ? 16 : -16)));
      document.documentElement.style.setProperty('--sidebar-w', next + 'px');
      window.localStorage.setItem('diffsonar-sidebar-width', String(next));
    });
  }

  const shortcutBtn = document.getElementById('shortcutBtn');
  if (shortcutBtn) shortcutBtn.addEventListener('click', () => setShortcutModal(true));
  const shortcutCloseBtn = document.getElementById('shortcutCloseBtn');
  if (shortcutCloseBtn) shortcutCloseBtn.addEventListener('click', () => setShortcutModal(false));
  const shortcutModal = document.getElementById('shortcutModal');
  if (shortcutModal) {
    shortcutModal.addEventListener('click', (ev) => {
      if (ev.target === shortcutModal) setShortcutModal(false);
    });
  }
  document.getElementById('langToggle').addEventListener('click', () => {
    state.lang = state.lang === 'zh' ? 'en' : 'zh';
    window.localStorage.setItem('diffsonar-lang', state.lang);
    render();
  });

  document.getElementById('themeToggle').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    document.documentElement.classList.add('theme-switching');
    document.documentElement.setAttribute('data-theme', next);
    window.localStorage.setItem('diffsonar-theme', next);
    updateThemeIcon();
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        document.documentElement.classList.remove('theme-switching');
      });
    });
  });

  document.getElementById('tabSemantic').addEventListener('click', () => {
    state.viewMode = 'semantic';
    document.getElementById('tabSemantic').classList.add('active');
    document.getElementById('tabSemantic').setAttribute('aria-selected', 'true');
    document.getElementById('tabFiles').classList.remove('active');
    document.getElementById('tabFiles').setAttribute('aria-selected', 'false');
    renderSidebar();
  });

  document.getElementById('tabFiles').addEventListener('click', () => {
    state.viewMode = 'files';
    document.getElementById('tabFiles').classList.add('active');
    document.getElementById('tabFiles').setAttribute('aria-selected', 'true');
    document.getElementById('tabSemantic').classList.remove('active');
    document.getElementById('tabSemantic').setAttribute('aria-selected', 'false');
    renderSidebar();
  });

  document.getElementById('searchInput').addEventListener('input', (ev) => {
    state.searchQuery = ev.target.value || '';
    renderSidebar();
  });

  document.getElementById('refreshBtn').addEventListener('click', async () => {
    const data = await api('/api/refresh', { method: 'POST' });
    state.report = data.report;
    state.undoCount = data.undoCount;
    state.comments = data.comments || state.comments;
    state.agentSync = data.agentSync || state.agentSync;
    if (typeof data.prompt === 'string') state.cachedPrompt = data.prompt;
    render();
    showToast(t('toastRefreshed'));
  });

  document.getElementById('undoBtn').addEventListener('click', async () => {
    const data = await api('/api/undo', { method: 'POST' });
    state.report = data.report;
    state.undoCount = data.undoCount;
    render();
    showToast(t('toastRestored'));
  });

  document.getElementById('drawerBtn').addEventListener('click', () => {
    state.drawerOpen = !state.drawerOpen;
    void renderDrawer();
  });
  document.getElementById('closeDrawerBtn').addEventListener('click', () => {
    state.drawerOpen = false;
    void renderDrawer();
  });
  document.getElementById('drawerBackdrop').addEventListener('click', () => {
    state.drawerOpen = false;
    void renderDrawer();
  });
  document.getElementById('copyPromptDrawerBtn').addEventListener('click', async () => {
    const data = await api('/api/export-prompt', { method: 'POST' });
    await navigator.clipboard.writeText(data.prompt);
    showToast(t('toastCopied'));
  });

  document.getElementById('modalCancel').addEventListener('click', () => {
    state.pendingRevert = null;
    document.getElementById('confirmModal').classList.remove('open');
  });
  document.getElementById('modalConfirm').addEventListener('click', async () => {
    if (!state.pendingRevert) return;
    const req = state.pendingRevert;
    state.pendingRevert = null;
    document.getElementById('confirmModal').classList.remove('open');
    try {
      const data = await api('/api/revert', {
        method: 'POST',
        body: JSON.stringify({ filePath: req.filePath, hunkIds: req.hunkIds }),
      });
      state.report = data.report;
      state.undoCount = data.undoCount;
      render();
      showToast(t('toastReverted'));
    } catch (err) {
      showToast(t('toastRevertFailed', { msg: err.message }));
    }
  });

  window.addEventListener('keydown', (ev) => {
    const tag = (ev.target && ev.target.tagName) || '';
    const typing = tag === 'INPUT' || tag === 'TEXTAREA';
    if (ev.key === 'Escape') {
      if (state.shortcutModalOpen) { setShortcutModal(false); return; }
      if (state.drawerOpen) { state.drawerOpen = false; void renderDrawer(); }
      if (state.pendingRevert) { state.pendingRevert = null; document.getElementById('confirmModal').classList.remove('open'); }
      if (state.openComposer) { state.openComposer = null; renderMain(); }
      return;
    }
    if (typing) return;
    if (ev.key === '/') {
      ev.preventDefault();
      if (state.sidebarCollapsed) {
        state.sidebarCollapsed = false;
        applySidebarLayout();
      }
      document.getElementById('searchInput').focus();
    } else if (ev.key === '?') {
      ev.preventDefault();
      setShortcutModal(!state.shortcutModalOpen);
    } else if (ev.key === '[') {
      state.sidebarCollapsed = !state.sidebarCollapsed;
      window.localStorage.setItem('diffsonar-sidebar-collapsed', state.sidebarCollapsed ? '1' : '0');
      applySidebarLayout();
    } else if (ev.key === 's') {
      state.diffLayout = state.diffLayout === 'split' ? 'unified' : 'split';
      window.localStorage.setItem('diffsonar-layout', state.diffLayout);
      renderMain();
    } else if (ev.key === 'n') {
      jumpToNextUnreviewed();
    } else if (ev.key === 'x' && state.selectedUnitId) {
      toggleUnitReviewed(state.selectedUnitId);
    } else if (ev.key === 'd') {
      state.drawerOpen = !state.drawerOpen;
      void renderDrawer();
    } else if (ev.key === 'r') {
      document.getElementById('refreshBtn').click();
    } else if (ev.key === 'j' || ev.key === 'k') {
      const ids = getVisibleUnitIds();
      if (ids.length === 0) return;
      const curIdx = ids.indexOf(state.selectedUnitId);
      const nextIdx = ev.key === 'j'
        ? Math.min(ids.length - 1, curIdx + 1)
        : Math.max(0, curIdx <= 0 ? 0 : curIdx - 1);
      state.selectedUnitId = ids[nextIdx];
      state.selectedFilePath = null;
      render();
    }
  });

  function pulseLiveDot() {
    const dot = document.getElementById('liveDot');
    if (!dot) return;
    dot.classList.remove('offline');
    dot.classList.add('pulse');
    setTimeout(() => dot.classList.remove('pulse'), 550);
  }

  function applyLivePayload(payload, showFeedback) {
    const prevAddressed = new Set(
      state.comments.filter((c) => c.status === 'addressed').map((c) => c.id),
    );
    const prevMetricsKey = state.report
      ? JSON.stringify([
          state.report.metrics.filesChanged,
          state.report.metrics.totalAddedLines,
          state.report.metrics.totalDeletedLines,
          state.report.risks.length,
        ])
      : '';

    state.report = payload.report;
    state.undoCount = payload.undoCount;
    if (Array.isArray(payload.comments)) {
      state.comments = payload.comments;
    }
    if (payload.agentSync) {
      state.agentSync = payload.agentSync;
    }
    if (Array.isArray(payload.reviewedUnitIds)) {
      state.reviewedIds = new Set(payload.reviewedUnitIds);
    }
    if (Array.isArray(payload.dismissedRiskKeys)) {
      state.dismissedRiskKeys = new Set(payload.dismissedRiskKeys);
    }
    if (typeof payload.prompt === 'string') {
      state.cachedPrompt = payload.prompt;
    } else {
      state.cachedPrompt = '';
    }

    // 若当前选中的单元已被 Agent 修复并消失，自动回退到首个有效变更单元
    const unitMap = buildUnitMap(state.report);
    if (state.selectedUnitId && !unitMap.has(state.selectedUnitId)) {
      const firstGroup = state.report.readingGroups.find((g) => !g.defaultCollapsed && g.unitIds.length > 0);
      state.selectedUnitId = firstGroup ? firstGroup.unitIds[0] : null;
    }

    render();
    pulseLiveDot();

    if (!showFeedback) return;
    const newlyAddressed = state.comments.filter(
      (c) => c.status === 'addressed' && !prevAddressed.has(c.id),
    ).length;
    if (newlyAddressed > 0) {
      showToast(t('toastAgentAddressed', { count: newlyAddressed }));
      return;
    }

    const nextMetricsKey = JSON.stringify([
      state.report.metrics.filesChanged,
      state.report.metrics.totalAddedLines,
      state.report.metrics.totalDeletedLines,
      state.report.risks.length,
    ]);
    if ((payload.reason === 'watch' || payload.reason === 'poll') && nextMetricsKey !== prevMetricsKey) {
      showToast(t('toastLiveUpdated', { risks: state.report.risks.length }));
    }
  }

  async function syncLatestFromServer() {
    try {
      const data = await api('/api/report');
      applyLivePayload(data, false);
    } catch {
      // 忽略瞬时断网，等待 SSE 自动重连
    }
  }

  async function boot() {
    const data = await api('/api/report');
    state.report = data.report;
    state.undoCount = data.undoCount;
    state.comments = data.comments || [];
    state.agentSync = data.agentSync || {};
    if (Array.isArray(data.reviewedUnitIds)) state.reviewedIds = new Set(data.reviewedUnitIds);
    if (Array.isArray(data.dismissedRiskKeys)) state.dismissedRiskKeys = new Set(data.dismissedRiskKeys);
    if (typeof data.prompt === 'string') state.cachedPrompt = data.prompt;
    const firstNonNoise = state.report.readingGroups.find((g) => !g.defaultCollapsed);
    if (firstNonNoise && firstNonNoise.unitIds[0]) {
      state.selectedUnitId = firstNonNoise.unitIds[0];
    }
    render();

    const dot = document.getElementById('liveDot');
    const es = new EventSource('/api/events?token=' + encodeURIComponent(TOKEN));
    es.onopen = () => {
      if (dot) dot.classList.remove('offline');
      // 断线重连后立即拉一次最新快照，防止漏掉断线期间的 Agent 改动
      if (state.hasBootedSse) {
        void syncLatestFromServer();
      }
      state.hasBootedSse = true;
    };
    es.onerror = () => { if (dot) dot.classList.add('offline'); };
    es.addEventListener('report', (ev) => {
      const payload = JSON.parse(ev.data);
      applyLivePayload(payload, true);
    });

    // 切换回浏览器标签页时同步一次最新状态，确保零延迟
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        void syncLatestFromServer();
      }
    });
  }

  boot().catch((err) => {
    document.getElementById('mainPane').innerHTML =
      '<div class="main-inner"><div class="panel"><div class="empty-state"><h3>' + esc(t('loadFailed')) + '</h3><div>' + esc(err.message) + '</div></div></div></div>';
  });
})();
`;
}
