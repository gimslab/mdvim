import { describe, it, expect } from 'vitest';
import {
  sanitizeHtml,
  sanitizeHtmlPure,
  isSafeHref,
  isSafeSrc,
  renderHtmlBlockWithCursor,
} from './sanitize';

describe('HTML sanitizer', () => {
  it('preserves centered paragraph with strong and relative markdown link', () => {
    const input = `<p align="center">\n  <strong>English</strong> | <a href="./README.ko.md">한국어</a>\n</p>`;
    const output = sanitizeHtml(input);
    expect(output).toBe(
      `<p align="center">\n  <strong>English</strong> | <a href="./README.ko.md" data-href="./README.ko.md">한국어</a>\n</p>`
    );
  });

  it('strips dangerous tags and their children completely', () => {
    const input = `<p>Safe</p><script>alert("xss")</script><iframe src="https://evil.test">nope</iframe><style>body{display:none}</style>`;
    expect(sanitizeHtml(input)).toBe('<p>Safe</p>');
  });

  it('strips event handlers, style attributes, and unsafe URL schemes', () => {
    const input = `<p align="center" onclick="alert(1)" style="color:red"><a href="javascript:alert(1)" onmouseover="x()">Bad</a><img src="javascript:evil()" onerror="hack()" alt="pic"></p>`;
    expect(sanitizeHtml(input)).toBe('<p align="center"><a>Bad</a><img alt="pic"></p>');
  });

  it('preserves details/summary, images with safe src, and tables', () => {
    const input = `<details open><summary>Info</summary><img src="./logo.png" width="120" alt="logo"><table><tr><th colspan="2">H</th></tr></table></details>`;
    expect(sanitizeHtml(input)).toBe(
      `<details open><summary>Info</summary><img src="./logo.png" width="120" alt="logo"><table><tr><th colspan="2">H</th></tr></table></details>`
    );
  });

  it('unwraps unknown tags while preserving safe text', () => {
    expect(sanitizeHtmlPure('<custom-widget>hello <b>world</b></custom-widget>')).toBe(
      'hello <b>world</b>'
    );
  });

  it('validates href and src URLs safely', () => {
    expect(isSafeHref('./README.ko.md')).toBe(true);
    expect(isSafeHref('https://github.com/example')).toBe(true);
    expect(isSafeHref('#section-1')).toBe(true);
    expect(isSafeHref('mailto:test@example.com')).toBe(true);
    expect(isSafeHref('javascript:alert(1)')).toBe(false);
    expect(isSafeHref('  JaVaScRiPt:alert(1)')).toBe(false);
    expect(isSafeHref('data:text/html,<script>alert(1)</script>')).toBe(false);

    expect(isSafeSrc('./img.png')).toBe(true);
    expect(isSafeSrc('https://example.com/a.png')).toBe(true);
    expect(isSafeSrc('data:image/png;base64,abc')).toBe(true);
    expect(isSafeSrc('data:image/svg+xml,<svg/>')).toBe(false);
    expect(isSafeSrc('javascript:alert(1)')).toBe(false);
  });

  it('renders visual cursor on visible characters and snaps from tags/indentation', () => {
    const html = [
      '<p align="center">',
      '  <strong>English</strong> | <a href="./README.ko.md">한국어</a>',
      '</p>',
    ].join('\n');

    // Cursor outside block
    const outside = renderHtmlBlockWithCursor(html, null, 0);
    expect(outside.placement).toBe('none');
    expect(outside.html).not.toContain('html-cursor-char');

    // Cursor on opening tag-only line (<p align="center">)
    const topEdge = renderHtmlBlockWithCursor(html, 0, 0);
    expect(topEdge.placement).toBe('top');
    expect(topEdge.html).not.toContain('html-cursor-char');

    // Cursor on closing tag-only line (</p>)
    const bottomEdge = renderHtmlBlockWithCursor(html, 2, 0);
    expect(bottomEdge.placement).toBe('bottom');
    expect(bottomEdge.html).not.toContain('html-cursor-char');

    // Cursor on leading indentation (col 0) of line 1 snaps to 'E' of English
    const snapped = renderHtmlBlockWithCursor(html, 1, 0);
    expect(snapped.placement).toBe('inline');
    expect(snapped.html).toContain('<strong><span class="cursor-block html-cursor-char">E</span>nglish</strong>');

    // Cursor directly on '한' inside <a href="./README.ko.md">한국어</a>
    const line1 = '  <strong>English</strong> | <a href="./README.ko.md">한국어</a>';
    const hanCol = Array.from(line1).indexOf('한');
    const onKorean = renderHtmlBlockWithCursor(html, 1, hanCol);
    expect(onKorean.placement).toBe('inline');
    expect(onKorean.html).toContain('<span class="cursor-block html-cursor-char">한</span>국어');

    // Bar cursor mode
    const bar = renderHtmlBlockWithCursor(html, 1, hanCol, true);
    expect(bar.html).toContain('<span class="cursor-bar html-cursor-char">한</span>국어');
  });
});
