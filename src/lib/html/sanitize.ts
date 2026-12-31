/**
 * Zero-dependency allowlist HTML sanitizer for rendering CommonMark 4.6 HTML blocks
 * safely inside Tauri WebViews (WebKitGTK, WKWebView, WebView2) and Node/Vitest.
 */

const DROP_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'applet', 'form', 'input',
  'button', 'select', 'textarea', 'meta', 'link', 'base', 'noscript',
  'template', 'svg', 'math',
]);

const ALLOWED_TAGS = new Set([
  'p', 'div', 'span', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'ins',
  'mark', 'small', 'sub', 'sup', 'code', 'pre', 'kbd', 'samp', 'var',
  'abbr', 'cite', 'q', 'a', 'img', 'br', 'hr', 'details', 'summary',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
  'colgroup', 'col', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'figure', 'figcaption',
  'center', 'picture', 'source',
]);

const VOID_TAGS = new Set(['br', 'hr', 'img', 'col', 'source']);

const GLOBAL_ATTRS = new Set(['align', 'title', 'dir', 'lang', 'id']);

const TAG_ATTRS: Record<string, Set<string>> = {
  a: new Set(['href', 'target', 'rel']),
  img: new Set(['src', 'alt', 'width', 'height', 'loading']),
  td: new Set(['colspan', 'rowspan', 'align', 'valign']),
  th: new Set(['colspan', 'rowspan', 'align', 'valign']),
  details: new Set(['open']),
  ol: new Set(['start', 'type']),
};

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttrValue(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Strips ASCII control chars and whitespace before checking URL protocol schemes.
 */
function normalizeUrlForCheck(url: string): string {
  // eslint-disable-next-line no-control-regex
  return url.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
}

export function isSafeHref(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  const normalized = normalizeUrlForCheck(trimmed);
  if (
    normalized.startsWith('javascript:') ||
    normalized.startsWith('vbscript:') ||
    normalized.startsWith('data:')
  ) {
    return false;
  }
  if (
    normalized.startsWith('http://') ||
    normalized.startsWith('https://') ||
    normalized.startsWith('mailto:') ||
    normalized.startsWith('#') ||
    normalized.startsWith('./') ||
    normalized.startsWith('../') ||
    normalized.startsWith('/')
  ) {
    return true;
  }
  // Allow plain relative filenames/paths without a protocol scheme (e.g. "README.ko.md")
  return !/^[a-z][a-z0-9+.-]*:/i.test(normalized);
}

export function isSafeSrc(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  const normalized = normalizeUrlForCheck(trimmed);
  if (
    normalized.startsWith('javascript:') ||
    normalized.startsWith('vbscript:')
  ) {
    return false;
  }
  if (normalized.startsWith('data:')) {
    return normalized.startsWith('data:image/') && !normalized.startsWith('data:image/svg');
  }
  if (
    normalized.startsWith('http://') ||
    normalized.startsWith('https://') ||
    normalized.startsWith('./') ||
    normalized.startsWith('../') ||
    normalized.startsWith('/')
  ) {
    return true;
  }
  return !/^[a-z][a-z0-9+.-]*:/i.test(normalized);
}

function sanitizeAttribute(tag: string, name: string, value: string): [string, string][] {
  const lower = name.toLowerCase();
  if (lower.startsWith('on') || lower === 'style') return [];
  const allowedForTag = TAG_ATTRS[tag];
  if (!GLOBAL_ATTRS.has(lower) && !(allowedForTag && allowedForTag.has(lower))) {
    return [];
  }
  if (lower === 'href') {
    if (!isSafeHref(value)) return [];
    return [
      ['href', value.trim()],
      ['data-href', value.trim()],
    ];
  }
  if (lower === 'src') {
    if (!isSafeSrc(value)) return [];
    return [['src', value.trim()]];
  }
  if (lower === 'align') {
    const v = value.trim().toLowerCase();
    if (v === 'left' || v === 'center' || v === 'right' || v === 'justify') {
      return [['align', v]];
    }
    return [];
  }
  if (lower === 'open') {
    return [['open', '']];
  }
  return [[lower, value]];
}

function formatAttrs(attrs: [string, string][]): string {
  if (attrs.length === 0) return '';
  return attrs
    .map(([k, v]) => (k === 'open' ? ' open' : ` ${k}="${escapeAttrValue(v)}"`))
    .join('');
}

function sanitizeNodeWithDom(node: Node): string {
  if (node.nodeType === 3 /* TEXT_NODE */) {
    return escapeHtmlText(node.textContent ?? '');
  }
  if (node.nodeType !== 1 /* ELEMENT_NODE */) {
    return '';
  }
  const el = node as Element;
  const tag = el.tagName.toLowerCase();

  if (DROP_TAGS.has(tag)) {
    return '';
  }

  let childrenHtml = '';
  for (let i = 0; i < el.childNodes.length; i++) {
    childrenHtml += sanitizeNodeWithDom(el.childNodes[i]);
  }

  if (!ALLOWED_TAGS.has(tag)) {
    // Unwrap unlisted tags, keeping their sanitized children
    return childrenHtml;
  }

  const cleanAttrs: [string, string][] = [];
  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes[i];
    cleanAttrs.push(...sanitizeAttribute(tag, attr.name, attr.value));
  }

  if (VOID_TAGS.has(tag)) {
    return `<${tag}${formatAttrs(cleanAttrs)}>`;
  }
  return `<${tag}${formatAttrs(cleanAttrs)}>${childrenHtml}</${tag}>`;
}

// ---------------------------------------------------------------------------
// Pure-TS fallback sanitizer for non-DOM environments (e.g. Node / Vitest)
// ---------------------------------------------------------------------------

function parseRawAttributes(attrStr: string): [string, string][] {
  const result: [string, string][] = [];
  const attrRe = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(attrStr)) !== null) {
    const name = m[1];
    const value = m[2] ?? m[3] ?? m[4] ?? '';
    result.push([name, value]);
  }
  return result;
}

export function sanitizeHtmlPure(rawHtml: string): string {
  // Strip comments first
  const withoutComments = rawHtml.replace(/<!--[\s\S]*?-->/g, '');
  const tokenRe = /<\/?([a-zA-Z][a-zA-Z0-9-]*)(\s[^<>]*)?\/?>/g;

  let out = '';
  let lastIndex = 0;
  const dropStack: string[] = [];
  const openStack: string[] = [];

  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(withoutComments)) !== null) {
    const textChunk = withoutComments.slice(lastIndex, m.index);
    if (dropStack.length === 0 && textChunk) {
      out += escapeHtmlText(textChunk);
    }
    lastIndex = m.index + m[0].length;

    const full = m[0];
    const tag = m[1].toLowerCase();
    const attrPart = m[2] ?? '';
    const isClosing = full.startsWith('</');
    const isSelfClosing = full.endsWith('/>') || VOID_TAGS.has(tag);

    if (isClosing) {
      if (dropStack.length > 0) {
        if (dropStack[dropStack.length - 1] === tag) {
          dropStack.pop();
        }
        continue;
      }
      if (ALLOWED_TAGS.has(tag) && !VOID_TAGS.has(tag)) {
        const idx = openStack.lastIndexOf(tag);
        if (idx !== -1) {
          while (openStack.length > idx) {
            out += `</${openStack.pop()}>`;
          }
        }
      }
      continue;
    }

    if (dropStack.length > 0) {
      if (DROP_TAGS.has(tag) && !isSelfClosing) {
        dropStack.push(tag);
      }
      continue;
    }

    if (DROP_TAGS.has(tag)) {
      if (!isSelfClosing) {
        dropStack.push(tag);
      }
      continue;
    }

    if (!ALLOWED_TAGS.has(tag)) {
      // Unwrap unknown tag
      continue;
    }

    const rawAttrs = parseRawAttributes(attrPart);
    const cleanAttrs: [string, string][] = [];
    for (const [k, v] of rawAttrs) {
      cleanAttrs.push(...sanitizeAttribute(tag, k, v));
    }

    if (VOID_TAGS.has(tag)) {
      out += `<${tag}${formatAttrs(cleanAttrs)}>`;
    } else if (isSelfClosing) {
      out += `<${tag}${formatAttrs(cleanAttrs)}></${tag}>`;
    } else {
      out += `<${tag}${formatAttrs(cleanAttrs)}>`;
      openStack.push(tag);
    }
  }

  const tail = withoutComments.slice(lastIndex);
  if (dropStack.length === 0 && tail) {
    out += escapeHtmlText(tail);
  }

  while (openStack.length > 0) {
    out += `</${openStack.pop()}>`;
  }

  return out;
}

/**
 * Sanitizes raw HTML using `DOMParser` when available (browsers / Tauri WebViews),
 * falling back to the matching pure-TS allowlist sanitizer in Node/Vitest.
 */
export function sanitizeHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
    let out = '';
    for (let i = 0; i < doc.body.childNodes.length; i++) {
      out += sanitizeNodeWithDom(doc.body.childNodes[i]);
    }
    return out;
  }
  return sanitizeHtmlPure(rawHtml);
}

export type HtmlCursorPlacement = 'inline' | 'top' | 'bottom' | 'none';

export interface HtmlBlockRenderResult {
  html: string;
  placement: HtmlCursorPlacement;
}

const CURSOR_OPEN_SENTINEL = '\uE000';
const CURSOR_CLOSE_SENTINEL = '\uE001';

interface VisibleTokenSpan {
  start: number; // code-point index (inclusive)
  end: number;   // code-point index (exclusive)
  isSpace: boolean;
}

function collectVisibleSpans(chars: string[]): VisibleTokenSpan[] {
  const spans: VisibleTokenSpan[] = [];
  let i = 0;
  let inTag = false;

  while (i < chars.length) {
    if (inTag) {
      if (chars[i] === '>') inTag = false;
      i++;
      continue;
    }
    if (chars[i] === '<') {
      // Check for HTML comment <!-- ... -->
      if (
        chars[i + 1] === '!' &&
        chars[i + 2] === '-' &&
        chars[i + 3] === '-'
      ) {
        let j = i + 4;
        while (j + 2 < chars.length && !(chars[j] === '-' && chars[j + 1] === '-' && chars[j + 2] === '>')) {
          j++;
        }
        i = j + 2 < chars.length ? j + 3 : chars.length;
        continue;
      }
      inTag = true;
      i++;
      continue;
    }

    // Keep HTML entities (&amp;, &nbsp;, &#123;, &#x1f;) intact as a single span
    if (chars[i] === '&') {
      let j = i + 1;
      while (j < chars.length && j - i <= 12 && /[a-zA-Z0-9#]/.test(chars[j])) {
        j++;
      }
      if (j > i + 1 && j < chars.length && chars[j] === ';') {
        spans.push({ start: i, end: j + 1, isSpace: false });
        i = j + 1;
        continue;
      }
    }

    spans.push({ start: i, end: i + 1, isSpace: /\s/.test(chars[i]) });
    i++;
  }

  // Trim leading and trailing pure whitespace spans so indentation snaps to visible text
  let lo = 0;
  let hi = spans.length;
  while (lo < hi && spans[lo].isSpace) lo++;
  while (hi > lo && spans[hi - 1].isSpace) hi--;
  return spans.slice(lo, hi);
}

/**
 * Renders a sanitized HTML block with a visual cursor marker at `(relRow, colChar)`
 * without mutating the underlying raw HTML source.
 */
export function renderHtmlBlockWithCursor(
  rawHtml: string,
  relRow: number | null,
  colChar: number,
  isBarCursor = false
): HtmlBlockRenderResult {
  if (relRow === null) {
    return { html: sanitizeHtml(rawHtml), placement: 'none' };
  }

  const lines = rawHtml.split('\n');
  if (relRow < 0 || relRow >= lines.length) {
    return { html: sanitizeHtml(rawHtml), placement: 'none' };
  }

  const chars = Array.from(lines[relRow]);
  const spans = collectVisibleSpans(chars);

  if (spans.length === 0) {
    return {
      html: sanitizeHtml(rawHtml),
      placement: relRow === 0 ? 'top' : 'bottom',
    };
  }

  let target = spans.find((s) => colChar >= s.start && colChar < s.end);
  if (!target) {
    target = spans.find((s) => s.start >= colChar) ?? spans[spans.length - 1];
  }

  const markedLine =
    chars.slice(0, target.start).join('') +
    CURSOR_OPEN_SENTINEL +
    chars.slice(target.start, target.end).join('') +
    CURSOR_CLOSE_SENTINEL +
    chars.slice(target.end).join('');

  const markedLines = [...lines];
  markedLines[relRow] = markedLine;

  const sanitized = sanitizeHtml(markedLines.join('\n'));
  const cursorCls = isBarCursor ? 'cursor-bar html-cursor-char' : 'cursor-block html-cursor-char';
  const html = sanitized.replace(
    /\uE000([\s\S]*?)\uE001/,
    `<span class="${cursorCls}">$1</span>`
  );

  // If the cursor sentinel was inside a dropped tag (e.g. <script>), fall back cleanly
  if (html === sanitized) {
    return {
      html: sanitized.replace(/[\uE000\uE001]/g, ''),
      placement: relRow === 0 ? 'top' : 'bottom',
    };
  }

  return { html, placement: 'inline' };
}
