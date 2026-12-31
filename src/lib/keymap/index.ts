import type { KeyEventLike } from '../config';

export type NavigationAction =
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'lineStart'
  | 'lineEnd'
  | 'pageUp'
  | 'pageDown'
  | 'docStart'
  | 'docEnd'
  | 'wordLeft'
  | 'wordRight'
  | 'shiftTab';

export interface ResolvedNavigation {
  action: NavigationAction;
  shift: boolean;
  isPageMove: boolean;
}

export type NvimNavigationDispatch =
  | { kind: 'keys'; keys: string }
  | { kind: 'selectCancelMove'; action: Exclude<NavigationAction, 'shiftTab'> };

export interface SelectionState {
  kind: 'char' | 'line' | 'block';
  is_select: boolean;
  start_row: number;
  start_col_char: number;
  end_row: number;
  end_col_char: number;
  inclusive: boolean;
}

export function isInsertMode(mode: string): boolean {
  return mode.startsWith('i') || mode.startsWith('R');
}

export function isVisualMode(mode: string): boolean {
  return mode.startsWith('v') || mode.startsWith('V') || mode.startsWith('\x16');
}

export function isSelectMode(mode: string): boolean {
  return mode.startsWith('s') || mode.startsWith('S') || mode.startsWith('\x13');
}

export function isOperatorPendingMode(mode: string): boolean {
  return mode.startsWith('no');
}

export function isCmdlineMode(mode: string): boolean {
  return mode.startsWith('c');
}

export function isMacPlatform(platform?: string): boolean {
  if (platform !== undefined) {
    return /mac|darwin|iphone|ipad/i.test(platform);
  }
  if (typeof navigator === 'undefined') {
    return false;
  }
  const navAny = navigator as Navigator & { userAgentData?: { platform?: string } };
  const detected = navAny.userAgentData?.platform || navigator.platform || navigator.userAgent || '';
  return /mac|darwin|iphone|ipad/i.test(detected);
}

const CODE_TO_NAV_KEY: Record<string, string> = {
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowLeft: 'ArrowLeft',
  ArrowRight: 'ArrowRight',
  ArrowUp: 'ArrowUp',
  ArrowDown: 'ArrowDown',
  Tab: 'Tab',
};

function getEffectiveNavKey(e: KeyEventLike): string {
  const k = e.key || '';
  if (k && k !== 'Process' && k !== 'Unidentified') {
    return k;
  }
  return CODE_TO_NAV_KEY[e.code || ''] || '';
}

export function resolveNavigationKey(
  e: KeyEventLike,
  isMac: boolean
): ResolvedNavigation | null {
  const key = getEffectiveNavKey(e);
  if (!key) return null;

  const ctrl = Boolean(e.ctrlKey);
  const alt = Boolean(e.altKey);
  const meta = Boolean(e.metaKey);
  const shift = Boolean(e.shiftKey);

  // Shift+Tab (unindent / reverse tab)
  if (key === 'Tab' && shift && !ctrl && !alt && !meta) {
    return { action: 'shiftTab', shift: true, isPageMove: false };
  }

  // Unmodified or Shift-only navigation keys
  if (!ctrl && !alt && !meta) {
    switch (key) {
      case 'Home':
        return { action: 'lineStart', shift, isPageMove: false };
      case 'End':
        return { action: 'lineEnd', shift, isPageMove: false };
      case 'PageUp':
        return { action: 'pageUp', shift, isPageMove: true };
      case 'PageDown':
        return { action: 'pageDown', shift, isPageMove: true };
      case 'ArrowLeft':
        return { action: 'left', shift, isPageMove: false };
      case 'ArrowRight':
        return { action: 'right', shift, isPageMove: false };
      case 'ArrowUp':
        return { action: 'up', shift, isPageMove: false };
      case 'ArrowDown':
        return { action: 'down', shift, isPageMove: false };
      default:
        return null;
    }
  }

  // Ctrl + navigation (all platforms: document jump & word motion)
  if (ctrl && !alt && !meta) {
    switch (key) {
      case 'Home':
        return { action: 'docStart', shift, isPageMove: false };
      case 'End':
        return { action: 'docEnd', shift, isPageMove: false };
      case 'ArrowLeft':
        return { action: 'wordLeft', shift, isPageMove: false };
      case 'ArrowRight':
        return { action: 'wordRight', shift, isPageMove: false };
      default:
        return null;
    }
  }

  // macOS Option + Left/Right -> word motion
  if (isMac && alt && !ctrl && !meta) {
    switch (key) {
      case 'ArrowLeft':
        return { action: 'wordLeft', shift, isPageMove: false };
      case 'ArrowRight':
        return { action: 'wordRight', shift, isPageMove: false };
      default:
        return null;
    }
  }

  // macOS Cmd + Arrow/Home/End -> line start/end and document start/end
  if (isMac && meta && !ctrl && !alt) {
    switch (key) {
      case 'ArrowLeft':
        return { action: 'lineStart', shift, isPageMove: false };
      case 'ArrowRight':
        return { action: 'lineEnd', shift, isPageMove: false };
      case 'ArrowUp':
      case 'Home':
        return { action: 'docStart', shift, isPageMove: false };
      case 'ArrowDown':
      case 'End':
        return { action: 'docEnd', shift, isPageMove: false };
      default:
        return null;
    }
  }

  return null;
}

type MoveAction = Exclude<NavigationAction, 'shiftTab'>;

const PLAIN_NVIM_KEY: Record<MoveAction, string> = {
  left: '<Left>',
  right: '<Right>',
  up: '<Up>',
  down: '<Down>',
  lineStart: '<Home>',
  lineEnd: '<End>',
  pageUp: '<PageUp>',
  pageDown: '<PageDown>',
  docStart: '<C-Home>',
  docEnd: '<C-End>',
  wordLeft: '<C-Left>',
  wordRight: '<C-Right>',
};

const SHIFT_NVIM_KEY: Record<MoveAction, string> = {
  left: '<S-Left>',
  right: '<S-Right>',
  up: '<S-Up>',
  down: '<S-Down>',
  lineStart: '<S-Home>',
  lineEnd: '<S-End>',
  pageUp: '<S-PageUp>',
  pageDown: '<S-PageDown>',
  docStart: '<C-S-Home><S-Home>',
  docEnd: '<C-S-End><S-End>',
  wordLeft: '<C-S-Left>',
  wordRight: '<C-S-Right>',
};

export function buildNvimNavigationDispatch(
  nav: ResolvedNavigation,
  mode: string
): NvimNavigationDispatch {
  if (nav.action === 'shiftTab') {
    return { kind: 'keys', keys: '<S-Tab>' };
  }

  const action = nav.action;

  if (isCmdlineMode(mode)) {
    const cmdlineKeys: Record<MoveAction, string> = {
      left: '<Left>',
      right: '<Right>',
      up: '<Up>',
      down: '<Down>',
      lineStart: '<Home>',
      lineEnd: '<End>',
      pageUp: '<PageUp>',
      pageDown: '<PageDown>',
      docStart: '<Home>',
      docEnd: '<End>',
      wordLeft: '<C-Left>',
      wordRight: '<C-Right>',
    };
    return { kind: 'keys', keys: cmdlineKeys[action] };
  }

  if (isSelectMode(mode)) {
    if (nav.shift) {
      return { kind: 'keys', keys: SHIFT_NVIM_KEY[action] };
    }
    return { kind: 'selectCancelMove', action };
  }

  if (isInsertMode(mode)) {
    if (nav.shift) {
      if (action === 'pageDown') {
        return { kind: 'keys', keys: '<S-Down><Cmd>call MdvimPageMoveFromAnchor(1)<CR>' };
      }
      if (action === 'pageUp') {
        return { kind: 'keys', keys: '<S-Up><Cmd>call MdvimPageMoveFromAnchor(-1)<CR>' };
      }
      return { kind: 'keys', keys: SHIFT_NVIM_KEY[action] };
    }
    if (action === 'docStart') {
      return { kind: 'keys', keys: '<C-Home><Home>' };
    }
    if (action === 'docEnd') {
      return { kind: 'keys', keys: '<C-End><End>' };
    }
    return { kind: 'keys', keys: PLAIN_NVIM_KEY[action] };
  }

  if (isVisualMode(mode) || isOperatorPendingMode(mode)) {
    if (action === 'docStart') {
      return { kind: 'keys', keys: 'gg0' };
    }
    if (action === 'docEnd') {
      return { kind: 'keys', keys: 'G$' };
    }
    return { kind: 'keys', keys: PLAIN_NVIM_KEY[action] };
  }

  // Normal mode
  const normalMotion =
    action === 'docStart' ? 'gg0' : action === 'docEnd' ? 'G$' : PLAIN_NVIM_KEY[action];
  if (nav.shift) {
    return { kind: 'keys', keys: `v${normalMotion}` };
  }
  return { kind: 'keys', keys: normalMotion };
}

export function isCellSelected(
  sel: SelectionState | null | undefined,
  rowIdx: number,
  colIdx: number,
  lineLen: number
): boolean {
  if (!sel) return false;
  if (rowIdx < sel.start_row || rowIdx > sel.end_row) return false;

  if (sel.kind === 'line') {
    if (lineLen === 0) return colIdx === 0;
    return colIdx >= 0 && colIdx < lineLen;
  }

  if (sel.kind === 'block') {
    if (lineLen === 0) {
      return (
        colIdx === 0 &&
        sel.start_col_char === 0 &&
        (sel.inclusive || sel.end_col_char > 0)
      );
    }
    if (colIdx < 0 || colIdx >= lineLen) return false;
    return sel.inclusive
      ? colIdx >= sel.start_col_char && colIdx <= sel.end_col_char
      : colIdx >= sel.start_col_char && colIdx < sel.end_col_char;
  }

  // Characterwise ('char')
  if (sel.start_row === sel.end_row) {
    if (lineLen === 0) {
      return sel.inclusive && colIdx === 0;
    }
    if (colIdx < 0 || colIdx >= lineLen) return false;
    return sel.inclusive
      ? colIdx >= sel.start_col_char && colIdx <= sel.end_col_char
      : colIdx >= sel.start_col_char && colIdx < sel.end_col_char;
  }

  if (rowIdx === sel.start_row) {
    if (lineLen === 0) return colIdx === 0;
    return colIdx >= sel.start_col_char && colIdx < lineLen;
  }

  if (rowIdx < sel.end_row) {
    // Middle lines: highlight entire line including blank lines
    if (lineLen === 0) return colIdx === 0;
    return colIdx >= 0 && colIdx < lineLen;
  }

  // Last line (rowIdx === sel.end_row)
  if (lineLen === 0) {
    return sel.inclusive && colIdx === 0;
  }
  if (colIdx < 0 || colIdx >= lineLen) return false;
  return sel.inclusive ? colIdx <= sel.end_col_char : colIdx < sel.end_col_char;
}

export function computePaletteNextIndex(
  e: Pick<KeyEventLike, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'> & {
    code?: string;
    keyCode?: number;
  },
  currentIndex: number,
  totalItems: number,
  pageSize: number,
  queryLength: number
): number | null {
  if (totalItems <= 0) return null;
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const clampedCurrent = Math.max(0, Math.min(totalItems - 1, currentIndex));

  const isCtrlOnly = e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;

  if (
    e.key === 'ArrowDown' ||
    e.code === 'ArrowDown' ||
    e.keyCode === 40 ||
    (isCtrlOnly && (e.key === 'n' || e.key === 'N' || e.code === 'KeyN'))
  ) {
    return (clampedCurrent + 1) % totalItems;
  }
  if (
    e.key === 'ArrowUp' ||
    e.code === 'ArrowUp' ||
    e.keyCode === 38 ||
    (isCtrlOnly && (e.key === 'p' || e.key === 'P' || e.code === 'KeyP'))
  ) {
    return (clampedCurrent - 1 + totalItems) % totalItems;
  }
  if (e.key === 'PageDown' || e.code === 'PageDown' || e.keyCode === 34) {
    return Math.min(totalItems - 1, clampedCurrent + safePageSize);
  }
  if (e.key === 'PageUp' || e.code === 'PageUp' || e.keyCode === 33) {
    return Math.max(0, clampedCurrent - safePageSize);
  }
  if (e.key === 'Home') {
    if (queryLength === 0 || e.ctrlKey || e.metaKey) {
      return 0;
    }
    return null;
  }
  if (e.key === 'End') {
    if (queryLength === 0 || e.ctrlKey || e.metaKey) {
      return totalItems - 1;
    }
    return null;
  }
  return null;
}
