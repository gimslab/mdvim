export interface StyledChar {
  c: string;
  b: boolean; // bold (**text**)
  i: boolean; // italic (*text*)
  s?: boolean; // strikethrough (~~text~~)
  code: boolean; // inline code (`text`)
  href?: string; // link target ([text](href))
}

export interface ProjectedLine {
  prefix: string;
  chars: StyledChar[];
  raw: string;
  dirty: boolean;
  revealed?: boolean; // line temporarily shown as raw markdown source
}

// CommonMark 4.1 Thematic breaks: 0-3 leading spaces, 3+ matching -, *, or _ (with optional spaces/tabs between/after), 4+ leading spaces or leading tab is NOT a thematic break.
export const HR_RE = /^ {0,3}(?:-(?:[ \t]*-){2,}|\*(?:[ \t]*\*){2,}|_(?:[ \t]*_){2,})[ \t]*$/;
// CommonMark 4.2 ATX headings & 5.1 Block quotes allow 0-3 leading spaces; lists allow indentation for sublists.
const PREFIX_RE = /^(?:( {0,3}(?:#{1,6} |>+(?: |$)))|([ \t]*(?:[-*+] \[[ xX]\] |[-*+] |\d+\. )))/;
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})/;
const INLINE_TOKEN_RE = /(\*\*(.+?)\*\*|~~(.+?)~~|`([^`]+)`|\*([^*]+)\*|\[([^\]]+)\]\(([^)\s]+)\))/g;

export function isHorizontalRulePrefix(prefix: string): boolean {
  return HR_RE.test(prefix);
}

export function isQuotePrefix(prefix: string): boolean {
  return /^ {0,3}>+ ?$/.test(prefix);
}

export function parseLine(raw: string): ProjectedLine {
  if (HR_RE.test(raw)) {
    return { prefix: raw, chars: [], raw, dirty: false };
  }
  const m = PREFIX_RE.exec(raw);
  const prefix = m ? (m[1] ?? m[2] ?? '') : '';
  const body = raw.slice(prefix.length);
  const chars: StyledChar[] = [];
  let last = 0;

  for (const tm of body.matchAll(INLINE_TOKEN_RE)) {
    const idx = tm.index ?? 0;
    for (const c of Array.from(body.slice(last, idx))) {
      chars.push({ c, b: false, i: false, s: false, code: false });
    }
    if (tm[2] !== undefined) {
      for (const c of Array.from(tm[2])) {
        chars.push({ c, b: true, i: false, s: false, code: false });
      }
    } else if (tm[3] !== undefined) {
      for (const c of Array.from(tm[3])) {
        chars.push({ c, b: false, i: false, s: true, code: false });
      }
    } else if (tm[4] !== undefined) {
      for (const c of Array.from(tm[4])) {
        chars.push({ c, b: false, i: false, s: false, code: true });
      }
    } else if (tm[5] !== undefined) {
      for (const c of Array.from(tm[5])) {
        chars.push({ c, b: false, i: true, s: false, code: false });
      }
    } else if (tm[6] !== undefined && tm[7] !== undefined) {
      for (const c of Array.from(tm[6])) {
        chars.push({ c, b: false, i: false, s: false, code: false, href: tm[7] });
      }
    }
    last = idx + tm[0].length;
  }
  for (const c of Array.from(body.slice(last))) {
    chars.push({ c, b: false, i: false, s: false, code: false });
  }
  return { prefix, chars, raw, dirty: false };
}

export function parsePlainLine(raw: string): ProjectedLine {
  return {
    prefix: '',
    chars: Array.from(raw).map((c) => ({ c, b: false, i: false, s: false, code: false })),
    raw,
    dirty: false,
  };
}

export function parseMarkdown(text: string): ProjectedLine[] {
  const rawLines = text.split('\n');
  const result: ProjectedLine[] = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (const raw of rawLines) {
    if (inFence) {
      result.push(parsePlainLine(raw));
      const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRe.test(raw)) {
        inFence = false;
      }
      continue;
    }

    const fenceMatch = FENCE_OPEN_RE.exec(raw);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (marker[0] === '~' || !raw.slice(fenceMatch[0].length).includes('`')) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
        result.push(parsePlainLine(raw));
        continue;
      }
    }

    result.push(parseLine(raw));
  }

  return result;
}

export function projectLines(model: ProjectedLine[]): string[] {
  return model.map((l) => l.chars.map((x) => x.c).join(''));
}

function sameStyle(a: StyledChar, b: StyledChar): boolean {
  return a.b === b.b && a.i === b.i && Boolean(a.s) === Boolean(b.s) && a.code === b.code && (a.href ?? '') === (b.href ?? '');
}

export function serializeLine(l: ProjectedLine): string {
  if (!l.dirty) return l.raw;
  if (isHorizontalRulePrefix(l.prefix)) {
    if (l.chars.length === 0) return l.prefix;
    // If user typed characters onto an HR line, drop the HR prefix and serialize the characters
  }
  let out = isHorizontalRulePrefix(l.prefix)
    ? ''
    : l.chars.length > 0 && isQuotePrefix(l.prefix) && !l.prefix.endsWith(' ')
      ? `${l.prefix} `
      : l.prefix;
  let idx = 0;
  const cs = l.chars;
  while (idx < cs.length) {
    let j = idx;
    while (j < cs.length && sameStyle(cs[j], cs[idx])) j++;
    const s = cs
      .slice(idx, j)
      .map((x) => x.c)
      .join('');
    if (cs[idx].href) {
      out += `[${s}](${cs[idx].href})`;
    } else if (cs[idx].code) {
      out += `\`${s}\``;
    } else if (cs[idx].b) {
      const m = /^(\s*)(.*?)(\s*)$/s.exec(s);
      out += m && m[2] ? `${m[1]}**${m[2]}**${m[3]}` : s;
    } else if (cs[idx].s) {
      const m = /^(\s*)(.*?)(\s*)$/s.exec(s);
      out += m && m[2] ? `${m[1]}~~${m[2]}~~${m[3]}` : s;
    } else if (cs[idx].i) {
      const m = /^(\s*)(.*?)(\s*)$/s.exec(s);
      out += m && m[2] ? `${m[1]}*${m[2]}*${m[3]}` : s;
    } else {
      out += s;
    }
    idx = j;
  }
  return out;
}

export function serializeMarkdown(model: ProjectedLine[]): string {
  return model.map(serializeLine).join('\n');
}

/**
 * Extracts raw/rendered markdown for a given yanked range.
 * If regtype is 'V' (linewise), returns whole lines including markdown prefixes and inline formatting.
 * If regtype is 'v' (characterwise), extracts inline markdown formatted segment.
 */
export function extractMarkdownRange(
  model: ProjectedLine[],
  startRow: number,
  startColChar: number,
  endRow: number,
  endColChar: number,
  regtype: string
): string[] {
  if (model.length === 0) return [];
  const sRow = Math.max(0, Math.min(startRow, model.length - 1));
  const eRow = Math.max(sRow, Math.min(endRow, model.length - 1));

  if (regtype === 'V') {
    const lines: string[] = [];
    for (let r = sRow; r <= eRow; r++) {
      lines.push(serializeLine(model[r]));
    }
    return lines;
  }

  if (regtype === '\x16') {
    const minCol = Math.max(0, Math.min(startColChar, endColChar));
    const maxCol = Math.max(startColChar, endColChar);
    const lines: string[] = [];
    for (let r = sRow; r <= eRow; r++) {
      const chars = model[r].chars.slice(minCol, maxCol + 1);
      lines.push(serializeLine({ prefix: '', chars, raw: '', dirty: true }));
    }
    return lines;
  }

  // Characterwise yank
  if (sRow === eRow) {
    const line = model[sRow];
    const chars = line.chars.slice(startColChar, endColChar + 1);
    const subLine: ProjectedLine = {
      prefix: '',
      chars,
      raw: '',
      dirty: true,
    };
    return [serializeLine(subLine)];
  }

  const lines: string[] = [];
  for (let r = sRow; r <= eRow; r++) {
    const line = model[r];
    if (r === sRow) {
      const chars = line.chars.slice(startColChar);
      lines.push(serializeLine({ prefix: '', chars, raw: '', dirty: true }));
    } else if (r === eRow) {
      const chars = line.chars.slice(0, endColChar + 1);
      lines.push(serializeLine({ prefix: line.prefix, chars, raw: '', dirty: true }));
    } else {
      lines.push(serializeLine(line));
    }
  }
  return lines;
}

function locate(model: ProjectedLine[], idx: number): [number, number] {
  let rest = idx;
  for (let li = 0; li < model.length; li++) {
    const n = model[li].chars.length;
    if (rest <= n) return [li, rest];
    rest -= n + 1;
  }
  return [model.length - 1, model[model.length - 1]?.chars.length ?? 0];
}

function locateFirstDeletedStyle(
  model: ProjectedLine[],
  sl: number,
  sc: number,
  el: number,
  ec: number
): Pick<StyledChar, 'b' | 'i' | 's' | 'code'> | null {
  for (let li = sl; li <= el; li++) {
    const from = li === sl ? sc : 0;
    const to = li === el ? ec : model[li].chars.length;
    if (from < to) {
      const ch = model[li].chars[from];
      return { b: ch.b, i: ch.i, s: Boolean(ch.s), code: ch.code };
    }
  }
  return null;
}

function nextListPrefix(prefix: string): string {
  if (/^\s*[-*+] \[[ xX]\] $/.test(prefix)) {
    return prefix.replace(/\[[xX]\]/, '[ ]');
  }
  const numMatch = /^(\s*)(\d+)(\. )$/.exec(prefix);
  if (numMatch) {
    return `${numMatch[1]}${Number(numMatch[2]) + 1}${numMatch[3]}`;
  }
  if (/^\s*(?:[-*+] |>+ )$/.test(prefix)) {
    return prefix;
  }
  return '';
}

function lineStartsWithMarkdownPrefix(chars: StyledChar[]): boolean {
  if (chars.length === 0) return false;
  const text = chars.map((ch) => ch.c).join('');
  return PREFIX_RE.test(text) || HR_RE.test(text);
}

export function applyProjected(model: ProjectedLine[], newLines: string[]): ProjectedLine[] {
  const oldFlat = Array.from(projectLines(model).join('\n'));
  const newFlat = Array.from(newLines.join('\n'));
  let p = 0;
  while (p < oldFlat.length && p < newFlat.length && oldFlat[p] === newFlat[p]) p++;
  let s = 0;
  while (
    s < oldFlat.length - p &&
    s < newFlat.length - p &&
    oldFlat[oldFlat.length - 1 - s] === newFlat[newFlat.length - 1 - s]
  ) {
    s++;
  }
  if (p === oldFlat.length && p === newFlat.length) return model;

  const a = p;
  const b = oldFlat.length - s;
  const ins = newFlat.slice(p, newFlat.length - s);
  const [sl, sc] = locate(model, a);
  const [el, ec] = locate(model, b);

  const left = model[sl].chars.slice(0, sc);
  const right = model[el].chars.slice(ec);

  let inherited = { b: false, i: false, s: false, code: false };
  const firstDeleted = locateFirstDeletedStyle(model, sl, sc, el, ec);
  if (firstDeleted !== null) {
    inherited = { ...firstDeleted, s: Boolean(firstDeleted.s) };
  } else if (left.length) {
    const prev = left[left.length - 1];
    inherited = { b: prev.b, i: prev.i, s: Boolean(prev.s), code: prev.code };
  }

  // Inherit link target only when inserting strictly inside a link
  const leftHref = left.length ? left[left.length - 1].href : undefined;
  const rightHref = right.length ? right[0].href : undefined;
  const insideHref = leftHref && leftHref === rightHref ? leftHref : undefined;

  const segs: StyledChar[][] = [[]];
  for (const c of ins) {
    if (c === '\n') segs.push([]);
    else segs[segs.length - 1].push({ c, ...inherited, ...(insideHref ? { href: insideHref } : {}) });
  }
  const k = segs.length - 1;
  const mk = (prefix: string, chars: StyledChar[]): ProjectedLine => ({
    prefix,
    chars,
    raw: '',
    dirty: true,
  });

  const result: ProjectedLine[] = [];
  if (k === 0) {
    const prefix = left.length ? model[sl].prefix : model[el].prefix;
    const merged = mk(prefix, [...left, ...segs[0], ...right]);
    if (sl === el && model[sl].revealed) merged.revealed = true;
    result.push(merged);
  } else {
    if (
      k === 1 &&
      left.length === 0 &&
      right.length === 0 &&
      segs[0].length === 0 &&
      segs[1].length === 0 &&
      nextListPrefix(model[sl].prefix) !== ''
    ) {
      result.push(mk('', []));
    } else {
      const firstPrefix =
        (left.length || right.length === 0) &&
        !(left.length === 0 && lineStartsWithMarkdownPrefix(segs[0]))
          ? model[sl].prefix
          : '';
      const contPrefix = nextListPrefix(model[sl].prefix);
      result.push(mk(firstPrefix, [...left, ...segs[0]]));
      for (let i = 1; i < k; i++) {
        const segPrefix = lineStartsWithMarkdownPrefix(segs[i]) ? '' : contPrefix;
        result.push(mk(segPrefix, segs[i]));
      }
      const lastFallbackPrefix = contPrefix || (left.length ? '' : model[el].prefix);
      const lastPrefix = lineStartsWithMarkdownPrefix(segs[k]) ? '' : lastFallbackPrefix;
      result.push(mk(lastPrefix, [...segs[k], ...right]));
    }
  }
  return [...model.slice(0, sl), ...result, ...model.slice(el + 1)];
}

const CLOSING_LEN = (c: StyledChar): number =>
  c.href ? `](${c.href})`.length : c.code ? 1 : c.b ? 2 : c.s ? 2 : c.i ? 1 : 0;

/** Converts a rendered column (char index) to the matching column in the raw markdown source. */
export function renderedColToRawCol(line: ProjectedLine, col: number): number {
  const c = Math.max(0, Math.min(col, line.chars.length));
  const head = serializeLine({ ...line, chars: line.chars.slice(0, c), dirty: true });
  let n = Array.from(head).length;
  const prev = line.chars[c - 1];
  const next = line.chars[c];
  // Cursor in the middle of a styled span: the closing marker lies after the cursor
  if (prev && next && sameStyle(prev, next)) n -= CLOSING_LEN(prev);
  return Math.max(0, n);
}

/** Converts a raw markdown column back to a rendered column (best effort). */
export function rawColToRenderedCol(raw: string, col: number): number {
  return parseLine(Array.from(raw).slice(0, col).join('')).chars.length;
}

/** Returns a line displayed as raw markdown source (all characters plain, no prefix). */
export function revealLine(line: ProjectedLine): ProjectedLine {
  const raw = serializeLine(line);
  return {
    prefix: '',
    chars: Array.from(raw).map((c) => ({ c, b: false, i: false, s: false, code: false })),
    raw,
    dirty: true,
    revealed: true,
  };
}

export interface ReparseOutcome {
  model: ProjectedLine[];
  bufferChanged: boolean;
  newCursorCol: number;
}

export function reparseCompletedLines(
  model: ProjectedLine[],
  prevRow: number,
  prevMode: string,
  newRow: number,
  newCol: number,
  newMode: string
): ReparseOutcome {
  const leftLine = newRow !== prevRow;
  const exitedInsert = prevMode.startsWith('i') && !newMode.startsWith('i');
  if (!leftLine && !exitedInsert) {
    return { model, bufferChanged: false, newCursorCol: newCol };
  }

  let bufferChanged = false;
  let newCursorCol = newCol;
  const nextModel = [...model];

  const hasRevealed = nextModel.some((l) => l.revealed);
  const htmlRanges = hasRevealed ? detectHtmlBlockRanges(nextModel) : [];
  const codeBlockLayout = computeCodeBlockLayout(nextModel);

  for (let i = 0; i < nextModel.length; i++) {
    const isCurrentInsertLine = newMode.startsWith('i') && i === newRow;
    if (isCurrentInsertLine || !nextModel[i].dirty) continue;
    // A revealed (raw source) line stays raw while the cursor remains on it,
    // or within the same HTML block.
    if (nextModel[i].revealed) {
      if (i === newRow) continue;
      const htmlBlock = htmlRanges.find((r) => i >= r.startRow && i <= r.endRow);
      if (htmlBlock && newRow >= htmlBlock.startRow && newRow <= htmlBlock.endRow) continue;
    }

    const rawLine = serializeLine(nextModel[i]);
    const reparsed = codeBlockLayout[i] ? parsePlainLine(rawLine) : parseLine(rawLine);
    const oldVisible = nextModel[i].chars.map((x) => x.c).join('');
    const newVisible = reparsed.chars.map((x) => x.c).join('');

    const styleChanged =
      reparsed.prefix !== nextModel[i].prefix ||
      oldVisible !== newVisible ||
      reparsed.chars.some(
        (ch, idx) =>
          !nextModel[i].chars[idx] ||
          !sameStyle(ch, nextModel[i].chars[idx])
      );

    if (styleChanged || nextModel[i].revealed) {
      if (i === newRow) {
        const removedChars = Array.from(oldVisible).length - Array.from(newVisible).length;
        newCursorCol = Math.max(0, newCursorCol - Math.max(0, removedChars));
      }
      nextModel[i] = reparsed;
      if (oldVisible !== newVisible) {
        bufferChanged = true;
      }
    }
  }

  return { model: nextModel, bufferChanged, newCursorCol };
}

/**
 * Reparses lines touched by a paste operation in Rendered View so inline/block markdown syntax
 * becomes rendered immediately without waiting to leave the line or exit Insert mode.
 */
export function reparsePastedLines(
  model: ProjectedLine[],
  startRow: number,
  endRow: number,
  cursorRow: number,
  cursorCol: number,
  isInsert = true
): ReparseOutcome {
  if (model.length === 0) {
    return { model, bufferChanged: false, newCursorCol: cursorCol };
  }
  const from = Math.max(0, Math.min(startRow, model.length - 1));
  const to = Math.max(from, Math.min(endRow, model.length - 1));
  let bufferChanged = false;
  let newCursorCol = cursorCol;
  const nextModel = [...model];
  const codeBlockLayout = computeCodeBlockLayout(nextModel);

  for (let i = from; i <= to; i++) {
    const cur = nextModel[i];
    if (!cur || cur.revealed || !cur.dirty) continue;

    const rawLine = serializeLine({ ...cur, dirty: true });
    const reparsed = codeBlockLayout[i] ? parsePlainLine(rawLine) : parseLine(rawLine);
    const oldVisible = cur.chars.map((x) => x.c).join('');
    const newVisible = reparsed.chars.map((x) => x.c).join('');

    const styleChanged =
      reparsed.prefix !== cur.prefix ||
      oldVisible !== newVisible ||
      reparsed.chars.length !== cur.chars.length ||
      reparsed.chars.some((ch, idx) => !cur.chars[idx] || !sameStyle(ch, cur.chars[idx]));

    if (styleChanged) {
      if (i === cursorRow) {
        const prefixCodePoints = Array.from(reparsed.prefix).length;
        const curPrefixCodePoints = Array.from(cur.prefix).length;
        const rawPos = curPrefixCodePoints + cursorCol;
        const rawChars = Array.from(rawLine);
        const newLen = Array.from(newVisible).length;
        if (rawPos <= prefixCodePoints) {
          newCursorCol = 0;
        } else if (isInsert) {
          const bodyRawSlice = rawChars.slice(prefixCodePoints, rawPos).join('');
          const bodyRenderedCol = parseLine(bodyRawSlice).chars.length;
          newCursorCol = Math.max(0, Math.min(newLen, bodyRenderedCol));
        } else {
          const inclusiveEnd = Math.min(rawChars.length, rawPos + 1);
          const bodyRawSlice = rawChars.slice(prefixCodePoints, inclusiveEnd).join('');
          const bodyRenderedLen = parseLine(bodyRawSlice).chars.length;
          newCursorCol = Math.max(0, Math.min(Math.max(0, newLen - 1), bodyRenderedLen - 1));
        }
      }
      nextModel[i] = { ...reparsed, dirty: true };
      if (oldVisible !== newVisible) {
        bufferChanged = true;
      }
    }
  }

  return { model: nextModel, bufferChanged, newCursorCol };
}

export type ListItemKind = 'ul' | 'task' | 'ol';

export interface LineListMeta {
  kind: ListItemKind;
  depth: number;
  checked?: boolean;
  marker?: string;
}

export interface ParsedListPrefix {
  kind: ListItemKind;
  indentCols: number;
  checked?: boolean;
  marker?: string;
}

export function getLeadingIndentCols(prefix: string, tabSize = 4): number {
  let cols = 0;
  for (let i = 0; i < prefix.length; i++) {
    const ch = prefix[i];
    if (ch === ' ') {
      cols += 1;
    } else if (ch === '\t') {
      cols += tabSize - (cols % tabSize);
    } else {
      break;
    }
  }
  return cols;
}

export function parseListPrefix(prefix: string): ParsedListPrefix | null {
  if (!prefix) return null;

  const taskMatch = /^([ \t]*)[-*+] \[([ xX])\] $/.exec(prefix);
  if (taskMatch) {
    return {
      kind: 'task',
      indentCols: getLeadingIndentCols(taskMatch[1]),
      checked: taskMatch[2] === 'x' || taskMatch[2] === 'X',
    };
  }

  const ulMatch = /^([ \t]*)[-*+] $/.exec(prefix);
  if (ulMatch) {
    return {
      kind: 'ul',
      indentCols: getLeadingIndentCols(ulMatch[1]),
    };
  }

  const olMatch = /^([ \t]*)(\d+\.) $/.exec(prefix);
  if (olMatch) {
    return {
      kind: 'ol',
      indentCols: getLeadingIndentCols(olMatch[1]),
      marker: olMatch[2],
    };
  }

  return null;
}

export function computeListLayout(model: ProjectedLine[]): (LineListMeta | null)[] {
  const result: (LineListMeta | null)[] = new Array(model.length).fill(null);
  let indentStack: number[] = [];

  for (let i = 0; i < model.length; i++) {
    const line = model[i];
    const parsed = line.revealed
      ? parseListPrefix(parseLine(serializeLine(line)).prefix)
      : parseListPrefix(line.prefix);

    if (!parsed) {
      if (!line.revealed) {
        const isBlank =
          line.prefix === '' && line.chars.every((ch) => ch.c === ' ' || ch.c === '\t');
        if (!isBlank) {
          const rawIndent = getLeadingIndentCols(
            line.prefix || line.chars.map((c) => c.c).join('')
          );
          if (rawIndent === 0 || line.prefix !== '') {
            indentStack = [];
          }
        }
      }
      continue;
    }

    const col = parsed.indentCols;
    if (indentStack.length === 0) {
      if (col >= 4) {
        const levels = Math.floor(col / 4);
        indentStack = Array.from({ length: levels + 1 }, (_, k) => k * 4);
        indentStack[indentStack.length - 1] = col;
      } else {
        indentStack = [col];
      }
    } else {
      while (indentStack.length > 1 && col < indentStack[indentStack.length - 1] + 2) {
        if (col >= indentStack[indentStack.length - 1]) {
          break;
        }
        indentStack.pop();
      }

      const top = indentStack[indentStack.length - 1];
      if (col >= top + 2) {
        const step =
          indentStack.length >= 2
            ? Math.max(2, indentStack[indentStack.length - 1] - indentStack[indentStack.length - 2])
            : col >= 4 && col % 4 === 0
              ? 4
              : col - top;
        if (col - top >= step * 2) {
          const stepsCount = Math.floor((col - top) / step);
          for (let k = 1; k < stepsCount; k++) {
            indentStack.push(top + k * step);
          }
        }
        indentStack.push(col);
      } else if (col < top) {
        indentStack = [col];
      }
    }

    if (!line.revealed) {
      result[i] = {
        kind: parsed.kind,
        depth: indentStack.length - 1,
        ...(parsed.checked !== undefined ? { checked: parsed.checked } : {}),
        ...(parsed.marker !== undefined ? { marker: parsed.marker } : {}),
      };
    }
  }

  return result;
}

export function formatInlineTitle(tabTitle: string, isStdin = false): string | null {
  if (isStdin) return null;
  const trimmed = tabTitle.trim();
  if (!trimmed) return null;
  const stripped = trimmed.replace(/\.(?:md|markdown)$/i, '');
  return stripped.length > 0 ? stripped : trimmed;
}

const MARKDOWN_EXT_RE = /\.(?:md|markdown|mdown|mkd|mkdn|mdx)$/i;

export function isMarkdownFileName(pathOrName: string | null | undefined): boolean {
  if (!pathOrName) return false;
  const base = pathOrName.trim().split(/[/\\]/).pop() ?? '';
  return MARKDOWN_EXT_RE.test(base);
}

export function defaultViewModeForFile(
  pathOrName: string | null | undefined,
  isStdin = false
): 'rendered' | 'code' {
  if (isStdin) return 'rendered';
  if (!pathOrName || !pathOrName.trim()) return 'rendered';
  return isMarkdownFileName(pathOrName) ? 'rendered' : 'code';
}

export type TableAlignment = 'left' | 'center' | 'right';

export interface TableCellSpan {
  startCol: number;
  endCol: number;
  rawStart: number;
  rawEnd: number;
}

export interface LineTableMeta {
  tableId: number;
  role: 'header' | 'separator' | 'body';
  isFirst: boolean;
  isLast: boolean;
  colCount: number;
  alignments: TableAlignment[];
  colWeights: number[];
  cells: TableCellSpan[];
}

function isEscapedCharAt(chars: StyledChar[], idx: number): boolean {
  let backslashes = 0;
  for (let k = idx - 1; k >= 0; k--) {
    if (!chars[k].code && chars[k].c === '\\') {
      backslashes++;
    } else {
      break;
    }
  }
  return backslashes % 2 === 1;
}

function isAsciiSpaceOrTab(c: string): boolean {
  return c === ' ' || c === '\t';
}

/**
 * Splits a projected markdown line into GFM table cell column spans.
 * Operates on `line.chars` so `startCol`/`endCol` match Neovim projected columns.
 * Returns null if the line has a block prefix or no unescaped non-code `|`.
 */
export function splitTableRowSpans(line: ProjectedLine): TableCellSpan[] | null {
  if (line.prefix !== '' || line.revealed) return null;
  const chars = line.chars;
  if (chars.length === 0) return null;

  const pipeIndices: number[] = [];
  for (let i = 0; i < chars.length; i++) {
    if (!chars[i].code && chars[i].c === '|' && !isEscapedCharAt(chars, i)) {
      pipeIndices.push(i);
    }
  }
  if (pipeIndices.length === 0) return null;

  let firstNonWs = 0;
  while (firstNonWs < chars.length && isAsciiSpaceOrTab(chars[firstNonWs].c)) {
    firstNonWs++;
  }
  let lastNonWs = chars.length - 1;
  while (lastNonWs >= 0 && isAsciiSpaceOrTab(chars[lastNonWs].c)) {
    lastNonWs--;
  }
  if (firstNonWs > lastNonWs) return null;

  let startIdx = firstNonWs;
  let endIdx = lastNonWs + 1;
  let firstPipeIdx = 0;
  let lastPipeIdx = pipeIndices.length - 1;

  // Strip optional single leading pipe
  if (pipeIndices[firstPipeIdx] === firstNonWs) {
    startIdx = firstNonWs + 1;
    firstPipeIdx++;
  }
  // Strip optional single trailing pipe (distinct from the leading pipe)
  if (lastPipeIdx >= firstPipeIdx && pipeIndices[lastPipeIdx] === lastNonWs) {
    endIdx = lastNonWs;
    lastPipeIdx--;
  }

  const innerPipes = pipeIndices.slice(firstPipeIdx, lastPipeIdx + 1);
  const boundaries: [number, number][] = [];
  let cursor = startIdx;
  for (const p of innerPipes) {
    boundaries.push([cursor, p]);
    cursor = p + 1;
  }
  if (cursor <= endIdx) {
    boundaries.push([cursor, endIdx]);
  }
  if (boundaries.length === 0) return null;

  return boundaries.map(([rawStart, rawEnd]) => {
    let s = rawStart;
    let e = rawEnd;
    while (s < e && isAsciiSpaceOrTab(chars[s].c)) s++;
    while (e > s && isAsciiSpaceOrTab(chars[e - 1].c)) e--;
    return { startCol: s, endCol: e, rawStart, rawEnd };
  });
}

/**
 * Parses a GFM table delimiter row (e.g. `|---|:---:|---:|`) into column alignments.
 * Returns null if the line is not a valid GFM table delimiter row.
 */
export function parseTableDelimiterRow(line: ProjectedLine): TableAlignment[] | null {
  const cells = splitTableRowSpans(line);
  if (!cells || cells.length === 0) return null;

  const alignments: TableAlignment[] = [];
  for (const cell of cells) {
    if (cell.startCol >= cell.endCol) return null;
    let text = '';
    for (let i = cell.startCol; i < cell.endCol; i++) {
      if (line.chars[i].code) return null;
      text += line.chars[i].c;
    }
    if (!/^:?-{1,}:?$/.test(text)) return null;
    const startsColon = text.startsWith(':');
    const endsColon = text.endsWith(':');
    if (startsColon && endsColon) {
      alignments.push('center');
    } else if (endsColon) {
      alignments.push('right');
    } else {
      alignments.push('left');
    }
  }
  return alignments;
}

function normalizeRowCells(
  cells: TableCellSpan[],
  colCount: number,
  lineLen: number
): TableCellSpan[] {
  if (cells.length === colCount) return cells;
  if (cells.length < colCount) {
    const padded = cells.slice();
    while (padded.length < colCount) {
      padded.push({
        startCol: lineLen,
        endCol: lineLen,
        rawStart: lineLen,
        rawEnd: lineLen,
      });
    }
    return padded;
  }
  // Merge extra cells into the last column so no characters are lost
  const merged = cells.slice(0, colCount - 1);
  const firstExtra = cells[colCount - 1];
  const lastExtra = cells[cells.length - 1];
  merged.push({
    startCol: firstExtra.startCol,
    endCol: Math.max(firstExtra.endCol, lastExtra.endCol),
    rawStart: firstExtra.rawStart,
    rawEnd: lastExtra.rawEnd,
  });
  return merged;
}

function computeColumnWeights(
  headerCells: TableCellSpan[],
  bodyRows: TableCellSpan[][],
  colCount: number
): number[] {
  const weights: number[] = [];
  for (let c = 0; c < colCount; c++) {
    let maxLen = headerCells[c] ? headerCells[c].endCol - headerCells[c].startCol : 0;
    for (const row of bodyRows) {
      const cell = row[c];
      if (cell) {
        const len = cell.endCol - cell.startCol;
        if (len > maxLen) maxLen = len;
      }
    }
    weights.push(Math.max(6, Math.min(42, maxLen)));
  }
  return weights;
}

/**
 * Computes GFM table layout metadata for every line in the projected document model.
 * Non-table lines and `revealed` lines map to `null`.
 */
export interface LineCodeBlockMeta {
  blockId: number;
  role: 'fence-open' | 'body' | 'fence-close';
  lang: string;
  startRow: number;
  endRow: number;
  isFirstBody: boolean;
  isLastBody: boolean;
}

/**
 * Computes CommonMark 4.5 fenced code block metadata for every line in the projected document model.
 * Non-code-block lines map to `null`.
 */
export function computeCodeBlockLayout(model: ProjectedLine[]): (LineCodeBlockMeta | null)[] {
  const result: (LineCodeBlockMeta | null)[] = new Array(model.length).fill(null);
  let blockId = 0;
  let i = 0;

  while (i < model.length) {
    const raw = serializeLine(model[i]);
    const fenceMatch = FENCE_OPEN_RE.exec(raw);
    if (!fenceMatch) {
      i++;
      continue;
    }
    const marker = fenceMatch[1];
    const infoRaw = raw.slice(fenceMatch[0].length);
    if (marker[0] === '`' && infoRaw.includes('`')) {
      i++;
      continue;
    }

    const fenceChar = marker[0];
    const fenceLen = marker.length;
    const lang = infoRaw.trim();
    const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
    const startRow = i;
    let endRow = model.length - 1;
    let hasClose = false;

    for (let j = i + 1; j < model.length; j++) {
      if (closeRe.test(serializeLine(model[j]))) {
        endRow = j;
        hasClose = true;
        break;
      }
    }

    const currentBlockId = ++blockId;
    const firstBodyRow = startRow + 1;
    const lastBodyRow = hasClose ? endRow - 1 : endRow;

    result[startRow] = {
      blockId: currentBlockId,
      role: 'fence-open',
      lang,
      startRow,
      endRow,
      isFirstBody: false,
      isLastBody: false,
    };

    for (let r = firstBodyRow; r <= lastBodyRow; r++) {
      result[r] = {
        blockId: currentBlockId,
        role: 'body',
        lang,
        startRow,
        endRow,
        isFirstBody: r === firstBodyRow,
        isLastBody: r === lastBodyRow,
      };
    }

    if (hasClose) {
      result[endRow] = {
        blockId: currentBlockId,
        role: 'fence-close',
        lang,
        startRow,
        endRow,
        isFirstBody: false,
        isLastBody: false,
      };
    }

    i = endRow + 1;
  }

  return result;
}

export function computeTableLayout(model: ProjectedLine[]): (LineTableMeta | null)[] {
  const result: (LineTableMeta | null)[] = new Array(model.length).fill(null);
  const codeBlockLayout = computeCodeBlockLayout(model);
  let tableId = 0;
  let i = 0;

  while (i < model.length - 1) {
    if (codeBlockLayout[i] || codeBlockLayout[i + 1]) {
      i++;
      continue;
    }
    const headerLine = model[i];
    const sepLine = model[i + 1];
    const effectiveHeader = headerLine.revealed ? parseLine(serializeLine(headerLine)) : headerLine;
    const effectiveSep = sepLine.revealed ? parseLine(serializeLine(sepLine)) : sepLine;

    const headerCells = splitTableRowSpans(effectiveHeader);
    const alignments = parseTableDelimiterRow(effectiveSep);
    if (!headerCells || !alignments || headerCells.length !== alignments.length) {
      i++;
      continue;
    }

    const colCount = alignments.length;
    const sepCells = normalizeRowCells(
      splitTableRowSpans(effectiveSep) ?? [],
      colCount,
      effectiveSep.chars.length
    );

    const bodyIndices: number[] = [];
    const bodyCellsList: TableCellSpan[][] = [];
    let j = i + 2;
    while (j < model.length) {
      if (codeBlockLayout[j]) break;
      const bodyLine = model[j];
      const effectiveBody = bodyLine.revealed ? parseLine(serializeLine(bodyLine)) : bodyLine;
      const bodyCells = splitTableRowSpans(effectiveBody);
      if (!bodyCells || bodyCells.length === 0) break;
      bodyIndices.push(j);
      bodyCellsList.push(normalizeRowCells(bodyCells, colCount, effectiveBody.chars.length));
      j++;
    }

    const colWeights = computeColumnWeights(headerCells, bodyCellsList, colCount);
    const currentTableId = ++tableId;
    const lastRowIdx = bodyIndices.length > 0 ? bodyIndices[bodyIndices.length - 1] : i + 1;

    if (!headerLine.revealed) {
      result[i] = {
        tableId: currentTableId,
        role: 'header',
        isFirst: true,
        isLast: lastRowIdx === i,
        colCount,
        alignments,
        colWeights,
        cells: headerCells,
      };
    }

    if (!sepLine.revealed) {
      result[i + 1] = {
        tableId: currentTableId,
        role: 'separator',
        isFirst: false,
        isLast: lastRowIdx === i + 1,
        colCount,
        alignments,
        colWeights,
        cells: sepCells,
      };
    }

    for (let b = 0; b < bodyIndices.length; b++) {
      const rowIdx = bodyIndices[b];
      if (!model[rowIdx].revealed) {
        result[rowIdx] = {
          tableId: currentTableId,
          role: 'body',
          isFirst: false,
          isLast: rowIdx === lastRowIdx,
          colCount,
          alignments,
          colWeights,
          cells: bodyCellsList[b],
        };
      }
    }

    i = j;
  }

  return result;
}

/**
 * When vertical navigation lands on a GFM table separator row (`|---|---|`),
 * returns the next row in the movement direction so the separator stays hidden.
 */
export function resolveTableSeparatorSkipRow(
  tableLayout: (LineTableMeta | null)[],
  prevRow: number,
  newRow: number,
  totalLines: number
): number {
  if (tableLayout[newRow]?.role !== 'separator') return newRow;
  if (prevRow < newRow && newRow + 1 < totalLines) return newRow + 1;
  if (prevRow > newRow && newRow - 1 >= 0) return newRow - 1;
  return newRow + 1 < totalLines ? newRow + 1 : Math.max(0, newRow - 1);
}

/**
 * Snaps a Normal-mode cursor column off GFM table pipe delimiters and outer cell padding
 * so moving across cells never lands on or flashes raw `|` characters.
 */
export function snapTableNormalCursorCol(
  cells: TableCellSpan[],
  prevRow: number,
  prevCol: number,
  newRow: number,
  newCol: number
): number {
  if (cells.length === 0) return newCol;

  const ranges = cells.map((cell) => {
    if (cell.startCol < cell.endCol) {
      return {
        minCol: cell.startCol,
        maxCol: cell.endCol - 1,
        rawStart: cell.rawStart,
        rawEnd: cell.rawEnd,
      };
    }
    // Empty cell (padded with spaces or tight `||`)
    return {
      minCol: cell.rawStart,
      maxCol: cell.rawStart,
      rawStart: cell.rawStart,
      rawEnd: cell.rawEnd,
    };
  });

  for (const r of ranges) {
    if (newCol >= r.minCol && newCol <= r.maxCol) {
      return newCol;
    }
  }

  const first = ranges[0];
  const last = ranges[ranges.length - 1];

  if (prevRow === newRow && newCol > prevCol) {
    const next = ranges.find((r) => r.minCol >= newCol);
    return next ? next.minCol : last.maxCol;
  }

  if (prevRow === newRow && newCol < prevCol) {
    for (let i = ranges.length - 1; i >= 0; i--) {
      if (ranges[i].maxCol <= newCol) {
        return ranges[i].maxCol;
      }
    }
    return first.minCol;
  }

  for (const r of ranges) {
    if (newCol >= r.rawStart && newCol <= r.rawEnd) {
      return newCol < r.minCol ? r.minCol : r.maxCol;
    }
  }

  if (newCol <= first.minCol) return first.minCol;
  if (newCol >= last.maxCol) return last.maxCol;

  let bestCol = first.minCol;
  let bestDist = Infinity;
  for (const r of ranges) {
    for (const candidate of [r.minCol, r.maxCol]) {
      const dist = Math.abs(newCol - candidate);
      if (dist < bestDist) {
        bestDist = dist;
        bestCol = candidate;
      }
    }
  }
  return bestCol;
}

// ---------------------------------------------------------------------------
// CommonMark 4.6 HTML block detection
// ---------------------------------------------------------------------------

export interface HtmlBlockRange {
  startRow: number;
  endRow: number;
}

export interface HtmlBlockMeta {
  startRow: number;
  endRow: number;
  role: 'start' | 'continuation';
  rawHtml: string;
}

const HTML_BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'base', 'basefont', 'blockquote', 'body',
  'caption', 'center', 'col', 'colgroup', 'dd', 'details', 'dialog', 'dir',
  'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
  'frame', 'frameset', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'header',
  'hr', 'html', 'iframe', 'legend', 'li', 'link', 'main', 'menu', 'menuitem',
  'nav', 'noframes', 'ol', 'optgroup', 'option', 'p', 'param', 'search',
  'section', 'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead',
  'title', 'tr', 'track', 'ul',
]);

const HTML_VOID_TAGS = new Set([
  'area', 'base', 'basefont', 'br', 'col', 'embed', 'frame', 'hr', 'img',
  'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

const HTML_COMMENT_START_RE = /^ {0,3}<!--/;
const HTML_BLOCK_TAG_OPEN_RE = /^ {0,3}<([a-zA-Z][a-zA-Z0-9-]*)(?:[\s/>]|$)/;

function countTagDelta(line: string, tagName: string): number {
  const openRe = new RegExp(`<${tagName}(?:[\\s/>]|$)`, 'gi');
  const closeRe = new RegExp(`</${tagName}\\s*>`, 'gi');
  let delta = 0;

  let m: RegExpExecArray | null;
  while ((m = openRe.exec(line)) !== null) {
    // Check if this specific opening tag is self-closing (e.g. <div />)
    const gtIdx = line.indexOf('>', m.index);
    const isSelfClosing = gtIdx !== -1 && line[gtIdx - 1] === '/';
    if (!isSelfClosing) delta++;
  }
  while (closeRe.exec(line) !== null) {
    delta--;
  }
  return delta;
}

/**
 * Detects CommonMark 4.6 HTML block line ranges in the document model,
 * ignoring fenced code blocks and regardless of each line's `revealed` state.
 */
export function detectHtmlBlockRanges(model: ProjectedLine[]): HtmlBlockRange[] {
  const ranges: HtmlBlockRange[] = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let i = 0;

  while (i < model.length) {
    const raw = serializeLine(model[i]);

    // Track fenced code blocks so HTML inside them is never treated as an HTML block
    if (inFence) {
      const closeRe = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRe.test(raw)) {
        inFence = false;
      }
      i++;
      continue;
    }

    const fenceMatch = FENCE_OPEN_RE.exec(raw);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (marker[0] === '~' || !raw.slice(fenceMatch[0].length).includes('`')) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
        i++;
        continue;
      }
    }

    // CommonMark 4.6 Rule 2: HTML comment <!-- ... -->
    if (HTML_COMMENT_START_RE.test(raw)) {
      let j = i;
      while (j < model.length) {
        if (serializeLine(model[j]).includes('-->')) break;
        j++;
      }
      const endRow = Math.min(j, model.length - 1);
      ranges.push({ startRow: i, endRow });
      i = endRow + 1;
      continue;
    }

    // CommonMark 4.6 Rule 6: Block-level HTML tag
    const tagMatch = HTML_BLOCK_TAG_OPEN_RE.exec(raw);
    if (tagMatch) {
      const tagName = tagMatch[1].toLowerCase();
      if (HTML_BLOCK_TAGS.has(tagName)) {
        if (HTML_VOID_TAGS.has(tagName)) {
          ranges.push({ startRow: i, endRow: i });
          i++;
          continue;
        }

        let depth = countTagDelta(raw, tagName);
        let j = i;
        while (depth > 0 && j + 1 < model.length) {
          const nextRaw = serializeLine(model[j + 1]);
          if (/^\s*$/.test(nextRaw)) break;
          if (FENCE_OPEN_RE.test(nextRaw)) break;
          j++;
          depth += countTagDelta(nextRaw, tagName);
        }
        ranges.push({ startRow: i, endRow: j });
        i = j + 1;
        continue;
      }
    }

    i++;
  }

  return ranges;
}

/**
 * Returns the HTML block range containing `rowIdx` (ignoring `revealed` state), or `null`.
 */
export function findHtmlBlockRange(model: ProjectedLine[], rowIdx: number): HtmlBlockRange | null {
  if (rowIdx < 0 || rowIdx >= model.length) return null;
  const ranges = detectHtmlBlockRanges(model);
  for (const r of ranges) {
    if (rowIdx >= r.startRow && rowIdx <= r.endRow) return r;
  }
  return null;
}

/**
 * Computes HTML block preview layout metadata for every line in the projected document model.
 * Non-HTML lines and any HTML block with at least one `revealed` line map to `null`.
 */
export function computeHtmlBlockLayout(model: ProjectedLine[]): (HtmlBlockMeta | null)[] {
  const result: (HtmlBlockMeta | null)[] = new Array(model.length).fill(null);
  const ranges = detectHtmlBlockRanges(model);

  for (const { startRow, endRow } of ranges) {
    let anyRevealed = false;
    for (let r = startRow; r <= endRow; r++) {
      if (model[r].revealed) {
        anyRevealed = true;
        break;
      }
    }
    if (anyRevealed) continue;

    const rawLines: string[] = [];
    for (let r = startRow; r <= endRow; r++) {
      rawLines.push(serializeLine(model[r]));
    }
    const rawHtml = rawLines.join('\n');

    result[startRow] = { startRow, endRow, role: 'start', rawHtml };
    for (let r = startRow + 1; r <= endRow; r++) {
      result[r] = { startRow, endRow, role: 'continuation', rawHtml };
    }
  }

  return result;
}

/**
 * Returns true if a line inside an HTML block contributes visible content
 * (text outside tags/comments, or self-rendering void elements like <img> / <hr>).
 */
export function isHtmlLineVisible(rawLine: string): boolean {
  const withoutComments = rawLine.replace(/<!--[\s\S]*?-->/g, '');
  if (/<(?:img|hr)\b/i.test(withoutComments)) return true;
  // Also handle multi-line comment interiors or partial comment markers
  const trimmed = withoutComments.trim();
  if (trimmed.startsWith('<!--') || trimmed.endsWith('-->')) return false;
  const textOnly = withoutComments.replace(/<[^>]*>/g, '');
  return textOnly.trim().length > 0;
}

/**
 * When vertical navigation lands on a non-visible tag-only line inside a rendered
 * (non-revealed) HTML block, skips in the movement direction to the nearest visible
 * line (or outside the block). For blocks with no visible lines at all (e.g. comments),
 * keeps only `startRow` as a valid cursor stop.
 */
export function resolveHtmlSkipRow(
  htmlLayout: (HtmlBlockMeta | null)[],
  model: ProjectedLine[],
  prevRow: number,
  newRow: number,
  totalLines: number
): number {
  if (newRow < 0 || newRow >= totalLines) return newRow;
  if (!htmlLayout[newRow]) return newRow;

  const blockHasVisibleCache = new Map<number, boolean>();
  const blockHasVisible = (meta: HtmlBlockMeta): boolean => {
    const cached = blockHasVisibleCache.get(meta.startRow);
    if (cached !== undefined) return cached;
    // Comment-only blocks (starting with <!--) have no visible lines
    const firstRaw = serializeLine(model[meta.startRow] ?? { prefix: '', chars: [], raw: '', dirty: false });
    if (HTML_COMMENT_START_RE.test(firstRaw)) {
      blockHasVisibleCache.set(meta.startRow, false);
      return false;
    }
    let has = false;
    for (let k = meta.startRow; k <= meta.endRow; k++) {
      if (model[k] && isHtmlLineVisible(serializeLine(model[k]))) {
        has = true;
        break;
      }
    }
    blockHasVisibleCache.set(meta.startRow, has);
    return has;
  };

  const isSkippable = (r: number): boolean => {
    const meta = htmlLayout[r];
    if (!meta) return false;
    if (!blockHasVisible(meta)) {
      return r !== meta.startRow;
    }
    return !model[r] || !isHtmlLineVisible(serializeLine(model[r]));
  };

  if (!isSkippable(newRow)) return newRow;

  const step = newRow < prevRow ? -1 : 1;
  let cand = newRow + step;
  while (cand >= 0 && cand < totalLines && isSkippable(cand)) {
    cand += step;
  }
  if (cand >= 0 && cand < totalLines) return cand;

  // Hit document boundary: search in the opposite direction for nearest non-skippable row
  cand = newRow - step;
  while (cand >= 0 && cand < totalLines && isSkippable(cand)) {
    cand -= step;
  }
  if (cand >= 0 && cand < totalLines) return cand;

  return newRow;
}

const RENDERED_HTML_BLOCKED_NORMAL_KEYS = new Set([
  'i', 'I', 'a', 'A', 'o', 'O',
  's', 'S', 'c', 'C', 'r', 'R',
  'x', 'X', 'd', 'D', 'p', 'P',
  'J', '~', '>', '<', '=',
]);

const RENDERED_HTML_BLOCKED_SPECIAL_KEYS = new Set([
  '<del>', '<bs>', '<c-a>', '<c-x>',
]);

const RENDERED_HTML_BLOCKED_MULTI_KEYS = new Set([
  'gp', 'gP', 'gJ', 'gu', 'gU', 'g~', 'gq', 'gw',
]);

/**
 * Returns true if a Vim key sequence should be blocked while the cursor is on a
 * rendered (non-revealed) HTML block so it cannot enter Insert/Replace mode or
 * mutate the underlying HTML source.
 */
export function isBlockedKeyOnRenderedHtml(keys: string, mode: string): boolean {
  if (!keys) return false;
  // Allow cmdline typing (:w, /search, etc.)
  if (mode.startsWith('c')) return false;

  const lower = keys.toLowerCase();
  // Safety net if somehow in Insert/Replace mode: allow only Escape / Ctrl-C
  if (mode.startsWith('i') || mode.startsWith('R')) {
    return lower !== '<esc>' && lower !== '<c-c>';
  }

  if (RENDERED_HTML_BLOCKED_NORMAL_KEYS.has(keys)) return true;
  if (RENDERED_HTML_BLOCKED_SPECIAL_KEYS.has(lower)) return true;
  if (RENDERED_HTML_BLOCKED_MULTI_KEYS.has(keys)) return true;

  // In Visual/Select modes, `u` and `U` mutate case of selection
  if (
    (mode === 'v' || mode === 'V' || mode === '\x16' || mode === 's' || mode === 'S' || mode === '\x13') &&
    (keys === 'u' || keys === 'U')
  ) {
    return true;
  }

  return false;
}

