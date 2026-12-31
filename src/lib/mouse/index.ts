export interface DocPos {
  row: number;
  col: number;
}

export type VisualKind = 'v' | 'V' | '\x16';

export interface VisualSelection {
  mode: VisualKind;
  anchor: DocPos;
  head: DocPos;
}

export interface NormalizedRange {
  mode: VisualKind;
  start: DocPos;
  end: DocPos;
}

export interface ContextMenuItemStates {
  cutDisabled: boolean;
  copyDisabled: boolean;
  pasteDisabled: boolean;
  deleteDisabled: boolean;
  selectAllDisabled: boolean;
}

export interface HitTestResult {
  pos: DocPos;
  pastLineEnd: boolean;
}

export function toVisualKind(mode: string): VisualKind | null {
  if (mode.startsWith('v')) return 'v';
  if (mode.startsWith('V')) return 'V';
  if (mode.startsWith('\x16')) return '\x16';
  return null;
}

export function isVisualMode(mode: string): mode is VisualKind {
  return mode === 'v' || mode === 'V' || mode === '\x16';
}

export function compareDocPos(a: DocPos, b: DocPos): number {
  if (a.row !== b.row) return a.row < b.row ? -1 : 1;
  if (a.col !== b.col) return a.col < b.col ? -1 : 1;
  return 0;
}

export function normalizeVisualSelection(sel: VisualSelection): NormalizedRange {
  if (sel.mode === '\x16') {
    const minRow = Math.min(sel.anchor.row, sel.head.row);
    const maxRow = Math.max(sel.anchor.row, sel.head.row);
    const minCol = Math.min(sel.anchor.col, sel.head.col);
    const maxCol = Math.max(sel.anchor.col, sel.head.col);
    return {
      mode: '\x16',
      start: { row: minRow, col: minCol },
      end: { row: maxRow, col: maxCol },
    };
  }

  if (sel.mode === 'V') {
    const minRow = Math.min(sel.anchor.row, sel.head.row);
    const maxRow = Math.max(sel.anchor.row, sel.head.row);
    return {
      mode: 'V',
      start: { row: minRow, col: 0 },
      end: { row: maxRow, col: 0 },
    };
  }

  if (compareDocPos(sel.anchor, sel.head) <= 0) {
    return {
      mode: 'v',
      start: { row: sel.anchor.row, col: sel.anchor.col },
      end: { row: sel.head.row, col: sel.head.col },
    };
  }
  return {
    mode: 'v',
    start: { row: sel.head.row, col: sel.head.col },
    end: { row: sel.anchor.row, col: sel.anchor.col },
  };
}

export function isCellSelected(
  row: number,
  col: number,
  lineLength: number,
  sel: VisualSelection | null
): boolean {
  if (!sel || col < 0 || col >= lineLength) return false;
  const norm = normalizeVisualSelection(sel);
  if (row < norm.start.row || row > norm.end.row) return false;

  if (norm.mode === 'V') {
    return true;
  }

  if (norm.mode === '\x16') {
    return col >= norm.start.col && col <= norm.end.col;
  }

  if (norm.start.row === norm.end.row) {
    return col >= norm.start.col && col <= norm.end.col;
  }
  if (row === norm.start.row) {
    return col >= norm.start.col;
  }
  if (row === norm.end.row) {
    return col <= norm.end.col;
  }
  return true;
}

export function isLineEmptySelected(
  row: number,
  lineLength: number,
  sel: VisualSelection | null
): boolean {
  if (!sel || lineLength > 0) return false;
  const norm = normalizeVisualSelection(sel);
  return row >= norm.start.row && row <= norm.end.row;
}

export function isPointInSelection(
  pos: DocPos,
  lineLength: number,
  sel: VisualSelection | null
): boolean {
  if (!sel) return false;
  const norm = normalizeVisualSelection(sel);
  if (pos.row < norm.start.row || pos.row > norm.end.row) return false;
  if (norm.mode === 'V') return true;
  if (lineLength === 0) return true;
  return isCellSelected(pos.row, pos.col, lineLength, sel);
}

export function extractPlainTextRange(lines: string[], sel: VisualSelection): string {
  if (lines.length === 0) return '';
  const norm = normalizeVisualSelection(sel);
  const sRow = Math.max(0, Math.min(norm.start.row, lines.length - 1));
  const eRow = Math.max(sRow, Math.min(norm.end.row, lines.length - 1));

  if (norm.mode === 'V') {
    return lines.slice(sRow, eRow + 1).join('\n');
  }

  if (norm.mode === '\x16') {
    const out: string[] = [];
    for (let r = sRow; r <= eRow; r++) {
      const chars = Array.from(lines[r] ?? '');
      out.push(chars.slice(norm.start.col, norm.end.col + 1).join(''));
    }
    return out.join('\n');
  }

  if (sRow === eRow) {
    const chars = Array.from(lines[sRow] ?? '');
    return chars.slice(norm.start.col, norm.end.col + 1).join('');
  }

  const out: string[] = [];
  for (let r = sRow; r <= eRow; r++) {
    const chars = Array.from(lines[r] ?? '');
    if (r === sRow) {
      out.push(chars.slice(norm.start.col).join(''));
    } else if (r === eRow) {
      out.push(chars.slice(0, norm.end.col + 1).join(''));
    } else {
      out.push(chars.join(''));
    }
  }
  return out.join('\n');
}

function classifyChar(ch: string): 'word' | 'space' | 'punct' {
  if (/\s/.test(ch)) return 'space';
  if (/[\p{L}\p{N}_]/u.test(ch)) return 'word';
  return 'punct';
}

export function findWordBoundsAt(lineText: string, col: number): { start: number; end: number } {
  const chars = Array.from(lineText);
  if (chars.length === 0) return { start: 0, end: 0 };
  const idx = Math.max(0, Math.min(col, chars.length - 1));
  const kind = classifyChar(chars[idx]);
  let start = idx;
  let end = idx;
  while (start > 0 && classifyChar(chars[start - 1]) === kind) start--;
  while (end + 1 < chars.length && classifyChar(chars[end + 1]) === kind) end++;
  return { start, end };
}

export function expandWordSelection(
  lines: string[],
  anchorWord: { row: number; start: number; end: number },
  currentPos: DocPos
): { anchor: DocPos; head: DocPos } {
  const curLine = lines[currentPos.row] ?? '';
  const curLen = Array.from(curLine).length;
  const curWord = curLen > 0 ? findWordBoundsAt(curLine, currentPos.col) : { start: 0, end: 0 };

  if (
    currentPos.row > anchorWord.row ||
    (currentPos.row === anchorWord.row && currentPos.col > anchorWord.end)
  ) {
    return {
      anchor: { row: anchorWord.row, col: anchorWord.start },
      head: { row: currentPos.row, col: curWord.end },
    };
  }
  if (
    currentPos.row < anchorWord.row ||
    (currentPos.row === anchorWord.row && currentPos.col < anchorWord.start)
  ) {
    return {
      anchor: { row: anchorWord.row, col: anchorWord.end },
      head: { row: currentPos.row, col: curWord.start },
    };
  }
  return {
    anchor: { row: anchorWord.row, col: anchorWord.start },
    head: { row: anchorWord.row, col: anchorWord.end },
  };
}

export function expandLineSelection(
  anchorRow: number,
  currentRow: number
): { anchor: DocPos; head: DocPos } {
  return {
    anchor: { row: anchorRow, col: 0 },
    head: { row: currentRow, col: 0 },
  };
}

export function computeDragAutoScrollDelta(
  clientY: number,
  paneTop: number,
  paneBottom: number,
  edgeZonePx = 28,
  maxSpeedPx = 18
): number {
  if (paneBottom <= paneTop || edgeZonePx <= 0) return 0;
  const topThreshold = paneTop + edgeZonePx;
  const bottomThreshold = paneBottom - edgeZonePx;

  if (clientY < topThreshold) {
    const dist = Math.min(edgeZonePx * 2, topThreshold - clientY);
    const ratio = Math.min(1, dist / edgeZonePx);
    return -Math.max(2, Math.round(ratio * maxSpeedPx));
  }
  if (clientY > bottomThreshold) {
    const dist = Math.min(edgeZonePx * 2, clientY - bottomThreshold);
    const ratio = Math.min(1, dist / edgeZonePx);
    return Math.max(2, Math.round(ratio * maxSpeedPx));
  }
  return 0;
}

export function computeContextMenuPosition(
  clickX: number,
  clickY: number,
  menuWidth: number,
  menuHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 8
): { left: number; top: number } {
  let left = clickX;
  let top = clickY;
  if (left + menuWidth + margin > viewportWidth) {
    left = Math.max(margin, viewportWidth - menuWidth - margin);
  }
  if (top + menuHeight + margin > viewportHeight) {
    top = Math.max(margin, viewportHeight - menuHeight - margin);
  }
  left = Math.max(margin, left);
  top = Math.max(margin, top);
  return { left, top };
}

export function computeContextMenuItemStates(
  hasSelection: boolean,
  isReadonly: boolean,
  hasContent: boolean
): ContextMenuItemStates {
  return {
    cutDisabled: !hasSelection || isReadonly,
    copyDisabled: !hasSelection,
    pasteDisabled: isReadonly,
    deleteDisabled: !hasSelection || isReadonly,
    selectAllDisabled: !hasContent,
  };
}

function codePointOffsetToUtf16(text: string, codePointOffset: number): number {
  if (codePointOffset <= 0) return 0;
  let cp = 0;
  let i = 0;
  for (const ch of text) {
    if (cp >= codePointOffset) break;
    cp++;
    i += ch.length;
  }
  return i;
}

function utf16OffsetToCodePoints(text: string, utf16Offset: number): number {
  if (utf16Offset <= 0) return 0;
  return Array.from(text.slice(0, Math.min(utf16Offset, text.length))).length;
}

function getSegmentTextNode(spanEl: HTMLElement): Text | null {
  for (const child of Array.from(spanEl.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      return child as Text;
    }
  }
  return null;
}

function getCharRectInContent(contentEl: HTMLElement, targetCol: number): DOMRect | null {
  const spans = Array.from(
    contentEl.querySelectorAll<HTMLElement>('[data-col-start]:not([data-placeholder="1"])')
  );
  for (const span of spans) {
    const start = Number(span.dataset.colStart ?? '-1');
    const len = Number(span.dataset.colLen ?? '0');
    if (start < 0 || len <= 0) continue;
    if (targetCol >= start && targetCol < start + len) {
      const textNode = getSegmentTextNode(span);
      if (!textNode) return span.getBoundingClientRect();
      const localCp = targetCol - start;
      const u16Start = codePointOffsetToUtf16(textNode.data, localCp);
      const u16End = codePointOffsetToUtf16(textNode.data, localCp + 1);
      if (u16End <= u16Start) return span.getBoundingClientRect();
      const range = document.createRange();
      range.setStart(textNode, u16Start);
      range.setEnd(textNode, u16End);
      const rects = range.getClientRects();
      if (rects.length > 0) return rects[0];
      return range.getBoundingClientRect();
    }
  }
  return null;
}

function resolveColViaCaretApi(
  contentEl: HTMLElement,
  clientX: number,
  clientY: number
): number | null {
  let node: Node | null = null;
  let offset = 0;

  const docAny = document as unknown as {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };

  if (typeof docAny.caretPositionFromPoint === 'function') {
    const pos = docAny.caretPositionFromPoint(clientX, clientY);
    if (pos) {
      node = pos.offsetNode;
      offset = pos.offset;
    }
  } else if (typeof docAny.caretRangeFromPoint === 'function') {
    const range = docAny.caretRangeFromPoint(clientX, clientY);
    if (range) {
      node = range.startContainer;
      offset = range.startOffset;
    }
  }

  if (!node || !contentEl.contains(node)) return null;

  const parentEl =
    node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
  const segEl = parentEl?.closest<HTMLElement>('[data-col-start]');
  if (!segEl || !contentEl.contains(segEl)) return null;
  if (segEl.dataset.placeholder === '1') {
    const start = Number(segEl.dataset.colStart ?? '0');
    return Number.isFinite(start) ? start : 0;
  }

  const colStart = Number(segEl.dataset.colStart ?? '-1');
  if (!Number.isFinite(colStart) || colStart < 0) return null;

  if (node.nodeType === Node.TEXT_NODE) {
    const text = (node as Text).data;
    return colStart + utf16OffsetToCodePoints(text, offset);
  }
  return null;
}

function resolveColViaRectScan(
  contentEl: HTMLElement,
  clientX: number,
  clientY: number,
  lineCharsLen: number
): number {
  const spans = Array.from(
    contentEl.querySelectorAll<HTMLElement>('[data-col-start]:not([data-placeholder="1"])')
  );
  if (spans.length === 0) return 0;

  // Collect bounding boxes for each character and find the best matching visual line by Y.
  let bestCol = 0;
  let bestVerticalDist = Infinity;
  let bestHorizontalDist = Infinity;

  for (const span of spans) {
    const start = Number(span.dataset.colStart ?? '-1');
    const len = Number(span.dataset.colLen ?? '0');
    if (start < 0 || len <= 0) continue;

    const textNode = getSegmentTextNode(span);
    if (!textNode) continue;

    for (let localCp = 0; localCp < len; localCp++) {
      const col = start + localCp;
      const u16Start = codePointOffsetToUtf16(textNode.data, localCp);
      const u16End = codePointOffsetToUtf16(textNode.data, localCp + 1);
      const range = document.createRange();
      range.setStart(textNode, u16Start);
      range.setEnd(textNode, u16End);
      const rects = range.getClientRects();
      const rect = rects.length > 0 ? rects[0] : range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) continue;

      const vDist =
        clientY < rect.top ? rect.top - clientY : clientY > rect.bottom ? clientY - rect.bottom : 0;
      const midX = (rect.left + rect.right) / 2;
      const hDist = Math.abs(clientX - midX);

      // Candidate caret boundaries: before char (col) or after char (col + 1)
      if (vDist < bestVerticalDist - 0.5) {
        bestVerticalDist = vDist;
        bestHorizontalDist = Math.min(Math.abs(clientX - rect.left), Math.abs(clientX - rect.right));
        bestCol = clientX >= midX ? col + 1 : col;
      } else if (Math.abs(vDist - bestVerticalDist) <= 0.5) {
        const edgeDist = Math.min(Math.abs(clientX - rect.left), Math.abs(clientX - rect.right));
        if (edgeDist < bestHorizontalDist || (edgeDist === bestHorizontalDist && hDist < bestHorizontalDist)) {
          bestHorizontalDist = edgeDist;
          bestCol = clientX >= midX ? col + 1 : col;
        }
      }
    }
  }

  return Math.max(0, Math.min(lineCharsLen, bestCol));
}

export function resolveDocPosFromPoint(
  editorPaneEl: HTMLElement,
  clientX: number,
  clientY: number,
  lines: string[],
  allowPastEnd: boolean
): HitTestResult {
  const lineEls = Array.from(
    editorPaneEl.querySelectorAll<HTMLElement>('.line[data-row]:not(.table-separator-collapsed)')
  );
  if (lineEls.length === 0 || lines.length === 0) {
    return { pos: { row: 0, col: 0 }, pastLineEnd: false };
  }

  let targetLineEl: HTMLElement | null = null;
  const hitEl = document.elementFromPoint(clientX, clientY);
  if (hitEl && editorPaneEl.contains(hitEl)) {
    const closest = hitEl.closest<HTMLElement>('.line[data-row]');
    if (
      closest &&
      editorPaneEl.contains(closest) &&
      !closest.classList.contains('table-separator-collapsed')
    ) {
      targetLineEl = closest;
    }
  }

  if (!targetLineEl) {
    const firstRect = lineEls[0].getBoundingClientRect();
    if (clientY < firstRect.top) {
      return { pos: { row: 0, col: 0 }, pastLineEnd: false };
    }
    const lastEl = lineEls[lineEls.length - 1];
    const lastRect = lastEl.getBoundingClientRect();
    if (clientY > lastRect.bottom) {
      const lastRow = Math.max(
        0,
        Math.min(lines.length - 1, Number(lastEl.dataset.row ?? lines.length - 1))
      );
      const lastLen = Array.from(lines[lastRow] ?? '').length;
      return {
        pos: {
          row: lastRow,
          col: allowPastEnd ? lastLen : Math.max(0, lastLen - 1),
        },
        pastLineEnd: true,
      };
    }

    let bestDist = Infinity;
    for (const el of lineEls) {
      const r = el.getBoundingClientRect();
      if (clientY >= r.top && clientY <= r.bottom) {
        targetLineEl = el;
        break;
      }
      const dist = clientY < r.top ? r.top - clientY : clientY - r.bottom;
      if (dist < bestDist) {
        bestDist = dist;
        targetLineEl = el;
      }
    }
  }

  if (!targetLineEl) {
    return { pos: { row: 0, col: 0 }, pastLineEnd: false };
  }

  const row = Math.max(
    0,
    Math.min(lines.length - 1, Number(targetLineEl.dataset.row ?? '0'))
  );
  const lineCharsLen = Array.from(lines[row] ?? '').length;

  if (targetLineEl.classList.contains('hr-line') || lineCharsLen === 0) {
    return { pos: { row, col: 0 }, pastLineEnd: false };
  }

  const contentEl = targetLineEl.querySelector<HTMLElement>('.line-content') ?? targetLineEl;
  const contentRect = contentEl.getBoundingClientRect();

  if (clientX < contentRect.left) {
    return { pos: { row, col: 0 }, pastLineEnd: false };
  }

  let caretCol = resolveColViaCaretApi(contentEl, clientX, clientY);
  if (caretCol === null) {
    caretCol = resolveColViaRectScan(contentEl, clientX, clientY, lineCharsLen);
  }
  caretCol = Math.max(0, Math.min(lineCharsLen, caretCol));

  if (allowPastEnd) {
    const pastLineEnd = caretCol >= lineCharsLen;
    return {
      pos: { row, col: caretCol },
      pastLineEnd,
    };
  }

  // Normal / Visual mode: block cursor sits ON a character [0..lineCharsLen - 1]
  if (caretCol === 0) {
    return { pos: { row, col: 0 }, pastLineEnd: false };
  }

  const prevRect = getCharRectInContent(contentEl, caretCol - 1);
  if (caretCol >= lineCharsLen) {
    const pastLineEnd = prevRect ? clientX >= prevRect.right - 0.5 : true;
    return {
      pos: { row, col: lineCharsLen - 1 },
      pastLineEnd,
    };
  }

  if (prevRect && clientY >= prevRect.top - 1 && clientY <= prevRect.bottom + 1 && clientX < prevRect.right) {
    return { pos: { row, col: caretCol - 1 }, pastLineEnd: false };
  }

  const nextRect = getCharRectInContent(contentEl, caretCol);
  if (prevRect && nextRect && clientY < nextRect.top - 1 && clientX >= prevRect.right) {
    return { pos: { row, col: caretCol - 1 }, pastLineEnd: false };
  }

  return { pos: { row, col: caretCol }, pastLineEnd: false };
}
