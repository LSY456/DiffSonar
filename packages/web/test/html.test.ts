import { describe, expect, it } from 'vitest';
import { renderClientScript } from '../src/client-script.js';
import { renderReviewAppHtml } from '../src/html.js';

describe('@diffsonar/web rendered UI integrity', () => {
  it('emits syntactically valid browser JavaScript without runtime syntax errors', () => {
    const script = renderClientScript();
    // 使用 Function 构造器静态校验生成的浏览器脚本语法，提前拦截转义错误
    expect(() => new Function(script)).not.toThrow();
  });

  it('renders complete redesigned HTML shell with dual theme, Split/Unified toggle, and drawer', () => {
    const html = renderReviewAppHtml();
    expect(html).toContain('data-theme="dark"');
    expect(html).toContain('class="skip-link"');
    expect(html).toContain('id="sidebarToggleBtn"');
    expect(html).toContain('id="sidebarResizer"');
    expect(html).toContain('id="reviewProgressBar"');
    expect(html).toContain('id="targetModeSelect"');
    expect(html).toContain('id="langToggle"');
    expect(html).toContain('id="themeToggle"');
    expect(html).toContain('id="searchInput"');
    expect(html).toContain('id="agentDrawer"');
    expect(html).toContain('id="confirmModal"');
    expect(html).toContain('id="shortcutModal"');
    expect(html).toContain('AI 风险雷达');
    expect(html).toContain('Blast Radius Impact Graph');
    expect(html).toContain('复制修复上下文');
    expect(html).toContain('Copy Fix Context');
  });

  it('includes zero-dependency Go syntax highlighting and copy-fix-context action', () => {
    const script = renderClientScript();
    expect(script).toContain("language === 'go'");
    expect(script).toContain('GO_TOKEN_RE');
    expect(script).toContain('package');
    expect(script).toContain('func');
    expect(script).toContain('defer');
    expect(script).toContain('go');
    expect(script).toContain("endsWith('.go')");
    expect(script).toContain("endsWith('.pyi')");
    expect(script).toContain('data-action="copy-fix-context"');
    expect(script).toContain('/api/risk-fix-context');
  });
});
