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
const PREFIX_RE = /^(?:( {0,3}(?:#{1,6} |>+ ))|([ \t]*(?:[-*+] \[[ xX]\] |[-*+] |\d+\. )))/;
const INLINE_TOKEN_RE = /(\*\*(.+?)\*\*|~~(.+?)~~|`([^`]+)`|\*([^*]+)\*|\[([^\]]+)\]\(([^)\s]+)\))/g;

export function isHorizontalRulePrefix(prefix: string): boolean {
  return HR_RE.test(prefix);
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

export function parseMarkdown(text: string): ProjectedLine[] {
  return text.split('\n').map(parseLine);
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
  let out = isHorizontalRulePrefix(l.prefix) ? '' : l.prefix;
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

  for (let i = 0; i < nextModel.length; i++) {
    const isCurrentInsertLine = newMode.startsWith('i') && i === newRow;
    if (isCurrentInsertLine || !nextModel[i].dirty) continue;
    // A revealed (raw source) line stays raw while the cursor remains on it
    if (nextModel[i].revealed && i === newRow) continue;

    const rawLine = serializeLine(nextModel[i]);
    const reparsed = parseLine(rawLine);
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

  for (let i = from; i <= to; i++) {
    const cur = nextModel[i];
    if (!cur || cur.revealed || !cur.dirty) continue;

    const rawLine = serializeLine({ ...cur, dirty: true });
    const reparsed = parseLine(rawLine);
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

