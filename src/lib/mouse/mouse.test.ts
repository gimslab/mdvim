import { describe, it, expect } from 'vitest';
import {
  isVisualMode,
  toVisualKind,
  compareDocPos,
  normalizeVisualSelection,
  isCellSelected,
  isLineEmptySelected,
  isPointInSelection,
  extractPlainTextRange,
  findWordBoundsAt,
  expandWordSelection,
  expandLineSelection,
  computeDragAutoScrollDelta,
  computeContextMenuPosition,
  computeContextMenuItemStates,
} from './index';

describe('visual selection helpers', () => {
  it('detects characterwise, linewise, and blockwise visual modes', () => {
    expect(isVisualMode('v')).toBe(true);
    expect(isVisualMode('V')).toBe(true);
    expect(isVisualMode('\x16')).toBe(true);
    expect(isVisualMode('n')).toBe(false);
    expect(isVisualMode('i')).toBe(false);

    expect(toVisualKind('v')).toBe('v');
    expect(toVisualKind('V')).toBe('V');
    expect(toVisualKind('\x16')).toBe('\x16');
    expect(toVisualKind('nov')).toBeNull();
  });

  it('normalizes forward, backward, linewise, and blockwise selections', () => {
    expect(compareDocPos({ row: 0, col: 2 }, { row: 1, col: 0 })).toBe(-1);
    expect(compareDocPos({ row: 1, col: 3 }, { row: 1, col: 3 })).toBe(0);
    expect(compareDocPos({ row: 2, col: 1 }, { row: 1, col: 9 })).toBe(1);

    const backward = normalizeVisualSelection({
      mode: 'v',
      anchor: { row: 2, col: 4 },
      head: { row: 0, col: 3 },
    });
    expect(backward).toEqual({
      mode: 'v',
      start: { row: 0, col: 3 },
      end: { row: 2, col: 4 },
    });

    const linewise = normalizeVisualSelection({
      mode: 'V',
      anchor: { row: 3, col: 5 },
      head: { row: 1, col: 2 },
    });
    expect(linewise).toEqual({
      mode: 'V',
      start: { row: 1, col: 0 },
      end: { row: 3, col: 0 },
    });

    const blockwise = normalizeVisualSelection({
      mode: '\x16',
      anchor: { row: 2, col: 5 },
      head: { row: 0, col: 1 },
    });
    expect(blockwise).toEqual({
      mode: '\x16',
      start: { row: 0, col: 1 },
      end: { row: 2, col: 5 },
    });
  });

  it('evaluates isCellSelected and isLineEmptySelected accurately', () => {
    const multi = {
      mode: 'v' as const,
      anchor: { row: 0, col: 2 },
      head: { row: 2, col: 1 },
    };
    expect(isCellSelected(0, 1, 5, multi)).toBe(false);
    expect(isCellSelected(0, 2, 5, multi)).toBe(true);
    expect(isCellSelected(0, 4, 5, multi)).toBe(true);
    expect(isCellSelected(1, 0, 3, multi)).toBe(true);
    expect(isLineEmptySelected(1, 0, multi)).toBe(true);
    expect(isLineEmptySelected(1, 3, multi)).toBe(false);
    expect(isCellSelected(2, 1, 5, multi)).toBe(true);
    expect(isCellSelected(2, 2, 5, multi)).toBe(false);

    const block = {
      mode: '\x16' as const,
      anchor: { row: 0, col: 1 },
      head: { row: 1, col: 3 },
    };
    expect(isCellSelected(0, 0, 5, block)).toBe(false);
    expect(isCellSelected(0, 2, 5, block)).toBe(true);
    expect(isCellSelected(1, 4, 5, block)).toBe(false);

    const linewise = {
      mode: 'V' as const,
      anchor: { row: 1, col: 0 },
      head: { row: 1, col: 0 },
    };
    expect(isCellSelected(1, 0, 4, linewise)).toBe(true);
    expect(isCellSelected(1, 3, 4, linewise)).toBe(true);
    expect(isCellSelected(0, 0, 4, linewise)).toBe(false);
  });

  it('checks isPointInSelection for inside vs outside right-click behavior', () => {
    const sel = {
      mode: 'v' as const,
      anchor: { row: 1, col: 2 },
      head: { row: 1, col: 6 },
    };
    expect(isPointInSelection({ row: 1, col: 4 }, 10, sel)).toBe(true);
    expect(isPointInSelection({ row: 1, col: 1 }, 10, sel)).toBe(false);
    expect(isPointInSelection({ row: 1, col: 7 }, 10, sel)).toBe(false);
    expect(isPointInSelection({ row: 0, col: 4 }, 10, sel)).toBe(false);

    const lineSel = {
      mode: 'V' as const,
      anchor: { row: 1, col: 0 },
      head: { row: 2, col: 0 },
    };
    expect(isPointInSelection({ row: 1, col: 99 }, 5, lineSel)).toBe(true);
    expect(isPointInSelection({ row: 0, col: 0 }, 5, lineSel)).toBe(false);
  });

  it('extracts plain text across Korean/Unicode characterwise, linewise, and blockwise ranges', () => {
    const lines = ['안녕 hello world', '둘째 줄입니다', '셋째 테스트'];
    expect(
      extractPlainTextRange(lines, {
        mode: 'v',
        anchor: { row: 0, col: 0 },
        head: { row: 0, col: 4 },
      })
    ).toBe('안녕 he');

    expect(
      extractPlainTextRange(lines, {
        mode: 'v',
        anchor: { row: 0, col: 3 },
        head: { row: 2, col: 1 },
      })
    ).toBe('hello world\n둘째 줄입니다\n셋째');

    expect(
      extractPlainTextRange(lines, {
        mode: 'V',
        anchor: { row: 2, col: 0 },
        head: { row: 1, col: 3 },
      })
    ).toBe('둘째 줄입니다\n셋째 테스트');

    expect(
      extractPlainTextRange(lines, {
        mode: '\x16',
        anchor: { row: 0, col: 3 },
        head: { row: 2, col: 4 },
      })
    ).toBe('he\n줄입\n테스');
  });
});

describe('word and line click-drag selection helpers', () => {
  it('finds Unicode-aware word, whitespace, and punctuation boundaries', () => {
    const line = '안녕 hello_world, 123!';
    expect(findWordBoundsAt(line, 0)).toEqual({ start: 0, end: 1 }); // 안녕
    expect(findWordBoundsAt(line, 2)).toEqual({ start: 2, end: 2 }); // space
    expect(findWordBoundsAt(line, 5)).toEqual({ start: 3, end: 13 }); // hello_world
    expect(findWordBoundsAt(line, 14)).toEqual({ start: 14, end: 14 }); // ,
    expect(findWordBoundsAt(line, 17)).toEqual({ start: 16, end: 18 }); // 123
    expect(findWordBoundsAt('', 0)).toEqual({ start: 0, end: 0 });
  });

  it('expands double-click word selection forward and backward across lines', () => {
    const lines = ['first second third', 'alpha beta'];
    const anchorWord = { row: 0, start: 6, end: 11 }; // "second"

    // Drag forward onto "third"
    expect(expandWordSelection(lines, anchorWord, { row: 0, col: 14 })).toEqual({
      anchor: { row: 0, col: 6 },
      head: { row: 0, col: 17 },
    });

    // Drag backward onto "first"
    expect(expandWordSelection(lines, anchorWord, { row: 0, col: 2 })).toEqual({
      anchor: { row: 0, col: 11 },
      head: { row: 0, col: 0 },
    });

    // Drag to next line "beta"
    expect(expandWordSelection(lines, anchorWord, { row: 1, col: 7 })).toEqual({
      anchor: { row: 0, col: 6 },
      head: { row: 1, col: 9 },
    });
  });

  it('expands triple-click linewise selection', () => {
    expect(expandLineSelection(2, 4)).toEqual({
      anchor: { row: 2, col: 0 },
      head: { row: 4, col: 0 },
    });
    expect(expandLineSelection(4, 1)).toEqual({
      anchor: { row: 4, col: 0 },
      head: { row: 1, col: 0 },
    });
  });
});

describe('drag auto-scroll and context menu helpers', () => {
  it('computes auto-scroll deltas near top/bottom pane edges', () => {
    expect(computeDragAutoScrollDelta(200, 50, 500)).toBe(0);
    expect(computeDragAutoScrollDelta(60, 50, 500)).toBeLessThan(0);
    expect(computeDragAutoScrollDelta(10, 50, 500)).toBe(-18);
    expect(computeDragAutoScrollDelta(490, 50, 500)).toBeGreaterThan(0);
    expect(computeDragAutoScrollDelta(540, 50, 500)).toBe(18);
  });

  it('clamps context menu position within viewport boundaries', () => {
    expect(computeContextMenuPosition(100, 120, 200, 180, 1000, 800)).toEqual({
      left: 100,
      top: 120,
    });
    expect(computeContextMenuPosition(950, 750, 200, 180, 1000, 800)).toEqual({
      left: 792,
      top: 612,
    });
    expect(computeContextMenuPosition(-10, -5, 200, 180, 1000, 800)).toEqual({
      left: 8,
      top: 8,
    });
  });

  it('computes disabled states for context menu items based on selection and readonly', () => {
    expect(computeContextMenuItemStates(false, false, true)).toEqual({
      cutDisabled: true,
      copyDisabled: true,
      pasteDisabled: false,
      deleteDisabled: true,
      selectAllDisabled: false,
    });
    expect(computeContextMenuItemStates(true, false, true)).toEqual({
      cutDisabled: false,
      copyDisabled: false,
      pasteDisabled: false,
      deleteDisabled: false,
      selectAllDisabled: false,
    });
    expect(computeContextMenuItemStates(true, true, true)).toEqual({
      cutDisabled: true,
      copyDisabled: false,
      pasteDisabled: true,
      deleteDisabled: true,
      selectAllDisabled: false,
    });
    expect(computeContextMenuItemStates(false, true, false)).toEqual({
      cutDisabled: true,
      copyDisabled: true,
      pasteDisabled: true,
      deleteDisabled: true,
      selectAllDisabled: true,
    });
  });
});
