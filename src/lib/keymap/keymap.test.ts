import { describe, it, expect } from 'vitest';
import {
  resolveNavigationKey,
  buildNvimNavigationDispatch,
  isCellSelected,
  computePaletteNextIndex,
  isMacPlatform,
  type SelectionState,
} from './index';

const baseEvent = {
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  key: '',
  code: '',
};

describe('isMacPlatform', () => {
  it('detects macOS platform strings accurately', () => {
    expect(isMacPlatform('MacIntel')).toBe(true);
    expect(isMacPlatform('macOS')).toBe(true);
    expect(isMacPlatform('Linux x86_64')).toBe(false);
    expect(isMacPlatform('Win32')).toBe(false);
  });
});

describe('resolveNavigationKey', () => {
  it('resolves Home, End, PageUp, PageDown, and Arrow keys on Linux/Windows and macOS', () => {
    for (const isMac of [false, true]) {
      expect(resolveNavigationKey({ ...baseEvent, key: 'Home', code: 'Home' }, isMac)).toEqual({
        action: 'lineStart',
        shift: false,
        isPageMove: false,
      });
      expect(resolveNavigationKey({ ...baseEvent, key: 'End', code: 'End' }, isMac)).toEqual({
        action: 'lineEnd',
        shift: false,
        isPageMove: false,
      });
      expect(resolveNavigationKey({ ...baseEvent, key: 'PageUp', code: 'PageUp' }, isMac)).toEqual({
        action: 'pageUp',
        shift: false,
        isPageMove: true,
      });
      expect(resolveNavigationKey({ ...baseEvent, key: 'PageDown', code: 'PageDown' }, isMac)).toEqual({
        action: 'pageDown',
        shift: false,
        isPageMove: true,
      });
      expect(resolveNavigationKey({ ...baseEvent, key: 'ArrowLeft', code: 'ArrowLeft', shiftKey: true }, isMac)).toEqual({
        action: 'left',
        shift: true,
        isPageMove: false,
      });
    }
  });

  it('resolves Ctrl+Home/End and Ctrl+ArrowLeft/Right across platforms', () => {
    expect(resolveNavigationKey({ ...baseEvent, ctrlKey: true, key: 'Home', code: 'Home' }, false)).toEqual({
      action: 'docStart',
      shift: false,
      isPageMove: false,
    });
    expect(resolveNavigationKey({ ...baseEvent, ctrlKey: true, shiftKey: true, key: 'End', code: 'End' }, false)).toEqual({
      action: 'docEnd',
      shift: true,
      isPageMove: false,
    });
    expect(resolveNavigationKey({ ...baseEvent, ctrlKey: true, key: 'ArrowLeft', code: 'ArrowLeft' }, false)).toEqual({
      action: 'wordLeft',
      shift: false,
      isPageMove: false,
    });
    expect(resolveNavigationKey({ ...baseEvent, ctrlKey: true, shiftKey: true, key: 'ArrowRight', code: 'ArrowRight' }, true)).toEqual({
      action: 'wordRight',
      shift: true,
      isPageMove: false,
    });
  });

  it('distinguishes macOS Cmd+Arrows from Option+Arrows without cross-triggering on Linux', () => {
    expect(resolveNavigationKey({ ...baseEvent, metaKey: true, key: 'ArrowLeft', code: 'ArrowLeft' }, true)).toEqual({
      action: 'lineStart',
      shift: false,
      isPageMove: false,
    });
    expect(resolveNavigationKey({ ...baseEvent, metaKey: true, shiftKey: true, key: 'ArrowRight', code: 'ArrowRight' }, true)).toEqual({
      action: 'lineEnd',
      shift: true,
      isPageMove: false,
    });
    expect(resolveNavigationKey({ ...baseEvent, metaKey: true, key: 'ArrowUp', code: 'ArrowUp' }, true)).toEqual({
      action: 'docStart',
      shift: false,
      isPageMove: false,
    });
    expect(resolveNavigationKey({ ...baseEvent, metaKey: true, key: 'ArrowDown', code: 'ArrowDown' }, true)).toEqual({
      action: 'docEnd',
      shift: false,
      isPageMove: false,
    });
    expect(resolveNavigationKey({ ...baseEvent, altKey: true, key: 'ArrowLeft', code: 'ArrowLeft' }, true)).toEqual({
      action: 'wordLeft',
      shift: false,
      isPageMove: false,
    });
    expect(resolveNavigationKey({ ...baseEvent, altKey: true, shiftKey: true, key: 'ArrowRight', code: 'ArrowRight' }, true)).toEqual({
      action: 'wordRight',
      shift: true,
      isPageMove: false,
    });

    // Non-Mac should not map Cmd/Alt arrows
    expect(resolveNavigationKey({ ...baseEvent, metaKey: true, key: 'ArrowLeft', code: 'ArrowLeft' }, false)).toBeNull();
    expect(resolveNavigationKey({ ...baseEvent, altKey: true, key: 'ArrowLeft', code: 'ArrowLeft' }, false)).toBeNull();
  });

  it('handles WebKitGTK/IBus key=Process fallback using event.code and Shift+Tab and Numpad nav', () => {
    expect(resolveNavigationKey({ ...baseEvent, key: 'Process', code: 'Home' }, false)).toEqual({
      action: 'lineStart',
      shift: false,
      isPageMove: false,
    });
    expect(resolveNavigationKey({ ...baseEvent, key: 'Unidentified', code: 'PageDown', shiftKey: true }, false)).toEqual({
      action: 'pageDown',
      shift: true,
      isPageMove: true,
    });
    expect(resolveNavigationKey({ ...baseEvent, key: 'Home', code: 'Numpad7' }, false)).toEqual({
      action: 'lineStart',
      shift: false,
      isPageMove: false,
    });
    expect(resolveNavigationKey({ ...baseEvent, shiftKey: true, key: 'Tab', code: 'Tab' }, false)).toEqual({
      action: 'shiftTab',
      shift: true,
      isPageMove: false,
    });
    expect(resolveNavigationKey({ ...baseEvent, key: 'Tab', code: 'Tab' }, false)).toBeNull();
  });
});

describe('buildNvimNavigationDispatch', () => {
  it('routes Normal mode navigation and Shift+selection into Visual mode', () => {
    expect(buildNvimNavigationDispatch({ action: 'lineStart', shift: false, isPageMove: false }, 'n')).toEqual({
      kind: 'keys',
      keys: '<Home>',
    });
    expect(buildNvimNavigationDispatch({ action: 'docEnd', shift: false, isPageMove: false }, 'n')).toEqual({
      kind: 'keys',
      keys: 'G$',
    });
    expect(buildNvimNavigationDispatch({ action: 'lineEnd', shift: true, isPageMove: false }, 'n')).toEqual({
      kind: 'keys',
      keys: 'v<End>',
    });
    expect(buildNvimNavigationDispatch({ action: 'docStart', shift: true, isPageMove: false }, 'n')).toEqual({
      kind: 'keys',
      keys: 'vgg0',
    });
  });

  it('extends Visual mode with or without Shift and keeps Operator-pending plain', () => {
    expect(buildNvimNavigationDispatch({ action: 'lineEnd', shift: false, isPageMove: false }, 'v')).toEqual({
      kind: 'keys',
      keys: '<End>',
    });
    expect(buildNvimNavigationDispatch({ action: 'pageDown', shift: false, isPageMove: true }, 'V')).toEqual({
      kind: 'keys',
      keys: '<PageDown>',
    });
    expect(buildNvimNavigationDispatch({ action: 'docEnd', shift: true, isPageMove: false }, '\x16')).toEqual({
      kind: 'keys',
      keys: 'G$',
    });
    expect(buildNvimNavigationDispatch({ action: 'lineEnd', shift: false, isPageMove: false }, 'no')).toEqual({
      kind: 'keys',
      keys: '<End>',
    });
  });

  it('routes Insert mode plain nav and Shift+selection into Select mode', () => {
    expect(buildNvimNavigationDispatch({ action: 'lineStart', shift: false, isPageMove: false }, 'i')).toEqual({
      kind: 'keys',
      keys: '<Home>',
    });
    expect(buildNvimNavigationDispatch({ action: 'docStart', shift: false, isPageMove: false }, 'i')).toEqual({
      kind: 'keys',
      keys: '<C-Home><Home>',
    });
    expect(buildNvimNavigationDispatch({ action: 'docEnd', shift: false, isPageMove: false }, 'i')).toEqual({
      kind: 'keys',
      keys: '<C-End><End>',
    });
    expect(buildNvimNavigationDispatch({ action: 'lineEnd', shift: true, isPageMove: false }, 'i')).toEqual({
      kind: 'keys',
      keys: '<S-End>',
    });
    expect(buildNvimNavigationDispatch({ action: 'docStart', shift: true, isPageMove: false }, 'i')).toEqual({
      kind: 'keys',
      keys: '<C-S-Home><S-Home>',
    });
    expect(buildNvimNavigationDispatch({ action: 'docEnd', shift: true, isPageMove: false }, 'i')).toEqual({
      kind: 'keys',
      keys: '<C-S-End><S-End>',
    });
    expect(buildNvimNavigationDispatch({ action: 'pageDown', shift: true, isPageMove: true }, 'i')).toEqual({
      kind: 'keys',
      keys: '<S-Down><Cmd>call MdvimPageMoveFromAnchor(1)<CR>',
    });
    expect(buildNvimNavigationDispatch({ action: 'pageUp', shift: true, isPageMove: true }, 'i')).toEqual({
      kind: 'keys',
      keys: '<S-Up><Cmd>call MdvimPageMoveFromAnchor(-1)<CR>',
    });
  });

  it('routes Select mode Shift+nav to extend and non-Shift nav to selectCancelMove', () => {
    expect(buildNvimNavigationDispatch({ action: 'right', shift: true, isPageMove: false }, 's')).toEqual({
      kind: 'keys',
      keys: '<S-Right>',
    });
    expect(buildNvimNavigationDispatch({ action: 'left', shift: false, isPageMove: false }, 's')).toEqual({
      kind: 'selectCancelMove',
      action: 'left',
    });
    expect(buildNvimNavigationDispatch({ action: 'pageDown', shift: false, isPageMove: true }, 's')).toEqual({
      kind: 'selectCancelMove',
      action: 'pageDown',
    });
  });

  it('routes Command-line mode Home/End and Shift+Tab properly', () => {
    expect(buildNvimNavigationDispatch({ action: 'lineStart', shift: false, isPageMove: false }, 'c')).toEqual({
      kind: 'keys',
      keys: '<Home>',
    });
    expect(buildNvimNavigationDispatch({ action: 'lineEnd', shift: false, isPageMove: false }, 'c')).toEqual({
      kind: 'keys',
      keys: '<End>',
    });
    expect(buildNvimNavigationDispatch({ action: 'shiftTab', shift: true, isPageMove: false }, 'i')).toEqual({
      kind: 'keys',
      keys: '<S-Tab>',
    });
  });
});

describe('isCellSelected', () => {
  it('handles charwise inclusive (Visual) and exclusive (Select) single-line ranges', () => {
    const visual: SelectionState = {
      kind: 'char',
      is_select: false,
      start_row: 0,
      start_col_char: 1,
      end_row: 0,
      end_col_char: 3,
      inclusive: true,
    };
    expect([0, 1, 2, 3, 4].map((c) => isCellSelected(visual, 0, c, 5))).toEqual([
      false,
      true,
      true,
      true,
      false,
    ]);

    const select: SelectionState = {
      ...visual,
      is_select: true,
      inclusive: false,
    };
    expect([0, 1, 2, 3, 4].map((c) => isCellSelected(select, 0, c, 5))).toEqual([
      false,
      true,
      true,
      false,
      false,
    ]);
  });

  it('handles multi-line charwise selection including empty middle lines', () => {
    const sel: SelectionState = {
      kind: 'char',
      is_select: true,
      start_row: 0,
      start_col_char: 2,
      end_row: 2,
      end_col_char: 3,
      inclusive: false,
    };
    expect([0, 1, 2, 3].map((c) => isCellSelected(sel, 0, c, 4))).toEqual([false, false, true, true]);
    expect(isCellSelected(sel, 1, 0, 0)).toBe(true); // blank middle line highlighted
    expect([0, 1, 2, 3, 4].map((c) => isCellSelected(sel, 2, c, 5))).toEqual([true, true, true, false, false]);
  });

  it('handles linewise and blockwise selections', () => {
    const lineSel: SelectionState = {
      kind: 'line',
      is_select: false,
      start_row: 1,
      start_col_char: 0,
      end_row: 2,
      end_col_char: 0,
      inclusive: true,
    };
    expect(isCellSelected(lineSel, 0, 0, 3)).toBe(false);
    expect(isCellSelected(lineSel, 1, 0, 0)).toBe(true);
    expect(isCellSelected(lineSel, 2, 2, 4)).toBe(true);

    const blockSel: SelectionState = {
      kind: 'block',
      is_select: false,
      start_row: 0,
      start_col_char: 1,
      end_row: 1,
      end_col_char: 2,
      inclusive: true,
    };
    expect([0, 1, 2, 3].map((c) => isCellSelected(blockSel, 0, c, 4))).toEqual([false, true, true, false]);
    expect([0, 1, 2, 3].map((c) => isCellSelected(blockSel, 1, c, 4))).toEqual([false, true, true, false]);
  });
});

describe('computePaletteNextIndex', () => {
  it('supports PageUp, PageDown, Arrow wrapping, and conditional Home/End', () => {
    expect(computePaletteNextIndex({ ...baseEvent, key: 'PageDown' }, 2, 20, 6, 0)).toBe(8);
    expect(computePaletteNextIndex({ ...baseEvent, key: 'PageDown' }, 17, 20, 6, 0)).toBe(19);
    expect(computePaletteNextIndex({ ...baseEvent, key: 'PageUp' }, 3, 20, 6, 0)).toBe(0);
    expect(computePaletteNextIndex({ ...baseEvent, key: 'ArrowUp' }, 0, 5, 6, 0)).toBe(4);
    expect(computePaletteNextIndex({ ...baseEvent, key: 'ArrowDown' }, 4, 5, 6, 0)).toBe(0);

    // Home/End jump when query is empty, or with Ctrl/Cmd when query is non-empty
    expect(computePaletteNextIndex({ ...baseEvent, key: 'Home' }, 4, 20, 6, 0)).toBe(0);
    expect(computePaletteNextIndex({ ...baseEvent, key: 'End' }, 4, 20, 6, 0)).toBe(19);
    expect(computePaletteNextIndex({ ...baseEvent, key: 'Home' }, 4, 20, 6, 3)).toBeNull();
    expect(computePaletteNextIndex({ ...baseEvent, key: 'End' }, 4, 20, 6, 3)).toBeNull();
    expect(computePaletteNextIndex({ ...baseEvent, ctrlKey: true, key: 'Home' }, 4, 20, 6, 3)).toBe(0);
    expect(computePaletteNextIndex({ ...baseEvent, metaKey: true, key: 'End' }, 4, 20, 6, 3)).toBe(19);
  });

  it('navigates filtered options when query is non-empty, including IME Process keys and Ctrl+N/P', () => {
    expect(computePaletteNextIndex({ ...baseEvent, key: 'ArrowDown' }, 0, 5, 6, 2)).toBe(1);
    expect(computePaletteNextIndex({ ...baseEvent, key: 'ArrowUp' }, 0, 5, 6, 2)).toBe(4);
    expect(computePaletteNextIndex({ ...baseEvent, key: 'PageDown' }, 1, 10, 4, 2)).toBe(5);
    expect(computePaletteNextIndex({ ...baseEvent, key: 'PageUp' }, 3, 10, 4, 2)).toBe(0);

    // IME / WebKitGTK fallback (e.key === 'Process' or 'Unidentified' with e.code / e.keyCode)
    expect(computePaletteNextIndex({ ...baseEvent, key: 'Process', code: 'ArrowDown' }, 0, 5, 6, 2)).toBe(1);
    expect(computePaletteNextIndex({ ...baseEvent, key: 'Process', code: 'ArrowUp' }, 0, 5, 6, 2)).toBe(4);
    expect(computePaletteNextIndex({ ...baseEvent, key: 'Process', code: 'PageDown' }, 1, 10, 4, 2)).toBe(5);
    expect(computePaletteNextIndex({ ...baseEvent, key: 'Process', code: 'PageUp' }, 3, 10, 4, 2)).toBe(0);
    expect(computePaletteNextIndex({ ...baseEvent, key: 'Unidentified', code: 'ArrowDown' }, 0, 5, 6, 2)).toBe(1);
    expect(computePaletteNextIndex({ ...baseEvent, key: 'Unidentified', keyCode: 40 }, 1, 5, 6, 2)).toBe(2);
    expect(computePaletteNextIndex({ ...baseEvent, key: 'Unidentified', code: 'ArrowUp' }, 0, 5, 6, 2)).toBe(4);
    expect(computePaletteNextIndex({ ...baseEvent, key: 'Unidentified', keyCode: 38 }, 2, 5, 6, 2)).toBe(1);

    // Vim-friendly Ctrl+N / Ctrl+P
    expect(computePaletteNextIndex({ ...baseEvent, ctrlKey: true, key: 'n', code: 'KeyN' }, 1, 5, 6, 2)).toBe(2);
    expect(computePaletteNextIndex({ ...baseEvent, ctrlKey: true, key: 'p', code: 'KeyP' }, 0, 5, 6, 2)).toBe(4);
  });
});
