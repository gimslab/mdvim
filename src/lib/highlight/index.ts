import hljs from 'highlight.js/lib/common';
import type { LineCodeBlockMeta, ProjectedLine } from '../projection';

function decodeHtmlEntity(entity: string): string {
  switch (entity) {
    case '&lt;':
      return '<';
    case '&gt;':
      return '>';
    case '&amp;':
      return '&';
    case '&quot;':
      return '"';
    case '&#x27;':
    case '&#39;':
      return "'";
    default: {
      if (entity.startsWith('&#x') || entity.startsWith('&#X')) {
        const cp = Number.parseInt(entity.slice(3, -1), 16);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : entity;
      }
      if (entity.startsWith('&#')) {
        const cp = Number.parseInt(entity.slice(2, -1), 10);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : entity;
      }
      return entity;
    }
  }
}

/**
 * Parses highlight.js HTML output (`<span class="...">...</span>` + HTML entities)
 * into per-line, per-Unicode-codepoint class arrays matching `Array.from(line)` 1:1.
 */
export function parseHljsHtmlToLineClasses(
  html: string,
  lineCount: number
): (string | undefined)[][] {
  const result: (string | undefined)[][] = [[]];
  const classStack: string[] = [];

  const currentClass = (): string | undefined => {
    if (classStack.length === 0) return undefined;
    const joined = classStack.filter(Boolean).join(' ');
    return joined || undefined;
  };

  let i = 0;
  while (i < html.length) {
    const ch = html[i];
    if (ch === '<') {
      const closeIdx = html.indexOf('>', i);
      if (closeIdx === -1) break;
      const tag = html.slice(i + 1, closeIdx);
      if (tag.startsWith('/')) {
        if (classStack.length > 0) classStack.pop();
      } else {
        const classMatch = /class="([^"]*)"/.exec(tag);
        classStack.push(classMatch ? classMatch[1].trim() : '');
      }
      i = closeIdx + 1;
      continue;
    }

    let text: string;
    if (ch === '&') {
      const semiIdx = html.indexOf(';', i);
      if (semiIdx !== -1 && semiIdx - i <= 10) {
        text = decodeHtmlEntity(html.slice(i, semiIdx + 1));
        i = semiIdx + 1;
      } else {
        text = ch;
        i += 1;
      }
    } else {
      // Read full Unicode code point (handles surrogate pairs properly)
      const cp = html.codePointAt(i)!;
      text = String.fromCodePoint(cp);
      i += text.length;
    }

    const cls = currentClass();
    for (const unit of Array.from(text)) {
      if (unit === '\n') {
        result.push([]);
      } else {
        result[result.length - 1].push(cls);
      }
    }
  }

  while (result.length < lineCount) {
    result.push([]);
  }
  return result.slice(0, lineCount);
}

/**
 * Highlights a fenced code block's body lines using highlight.js and returns
 * per-line, per-codepoint CSS class strings (or empty arrays if unsupported/untagged).
 */
export function highlightCodeBlockLines(
  lines: string[],
  lang: string
): (string | undefined)[][] {
  if (lines.length === 0) return [];
  const langToken = lang.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (!langToken || !hljs.getLanguage(langToken)) {
    return lines.map(() => []);
  }
  try {
    const html = hljs.highlight(lines.join('\n'), {
      language: langToken,
      ignoreIllegals: true,
    }).value;
    return parseHljsHtmlToLineClasses(html, lines.length);
  } catch {
    return lines.map(() => []);
  }
}

/**
 * Computes a map from document row index to per-codepoint highlight.js class names
 * for all body lines inside fenced code blocks.
 */
export function computeCodeHighlightMap(
  model: ProjectedLine[],
  codeBlockLayout: (LineCodeBlockMeta | null)[]
): Map<number, (string | undefined)[]> {
  const map = new Map<number, (string | undefined)[]>();
  let i = 0;

  while (i < codeBlockLayout.length) {
    const meta = codeBlockLayout[i];
    if (!meta || meta.role !== 'body') {
      i++;
      continue;
    }

    const blockId = meta.blockId;
    const lang = meta.lang;
    const bodyRows: number[] = [];
    const bodyLines: string[] = [];

    while (i < codeBlockLayout.length) {
      const cur = codeBlockLayout[i];
      if (!cur || cur.blockId !== blockId || cur.role !== 'body') break;
      bodyRows.push(i);
      bodyLines.push(model[i]?.chars.map((c) => c.c).join('') ?? '');
      i++;
    }

    if (!lang) continue;
    const highlighted = highlightCodeBlockLines(bodyLines, lang);
    for (let k = 0; k < bodyRows.length; k++) {
      if (highlighted[k] && highlighted[k].length > 0) {
        map.set(bodyRows[k], highlighted[k]);
      }
    }
  }

  return map;
}
