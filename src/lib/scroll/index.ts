export interface ScrollMetrics {
  /** Current scrollTop of the scrollable editor pane */
  scrollTop: number;
  /** Total scrollable content height of the editor pane */
  scrollHeight: number;
  /** Visible inner height of the editor pane */
  clientHeight: number;
  /** Top edge of the editor pane in viewport coordinates (getBoundingClientRect().top) */
  paneTop: number;
  /** Top edge of the cursor/active-line element in viewport coordinates (getBoundingClientRect().top) */
  targetTop: number;
  /** Bottom edge of the cursor/active-line element in viewport coordinates (getBoundingClientRect().bottom) */
  targetBottom: number;
  /** Current 0-based cursor row index */
  cursorRow: number;
  /** Total number of lines in the document */
  totalLines: number;
  /** Desired top/bottom scroll margin in pixels (default: 28) */
  scrollMargin?: number;
  /** Threshold below which row-0 upward scroll snaps to 0 (accommodates inline title header) */
  topSnapThreshold?: number;
}

export const DEFAULT_SCROLL_MARGIN_PX = 28;

/**
 * Computes the next `scrollTop` value for `.editor-pane` so that the cursor target
 * stays within the visible viewport with a comfortable top/bottom margin (`scrolloff`).
 *
 * Returns the unchanged `scrollTop` if the cursor is already comfortably visible.
 */
export function computeNextScrollTop(m: ScrollMetrics): number {
  if (m.clientHeight <= 0 || m.scrollHeight <= m.clientHeight) {
    return 0;
  }

  const maxScrollTop = Math.max(0, m.scrollHeight - m.clientHeight);
  const desiredMargin = m.scrollMargin ?? DEFAULT_SCROLL_MARGIN_PX;
  const targetHeight = Math.max(0, m.targetBottom - m.targetTop);

  // Prevent margin overlap if viewport height is very small relative to cursor line height
  const effectiveMargin = Math.min(
    desiredMargin,
    Math.max(0, Math.floor((m.clientHeight - targetHeight) / 2))
  );

  const visibleTop = m.paneTop + effectiveMargin;
  const visibleBottom = m.paneTop + m.clientHeight - effectiveMargin;

  let nextScrollTop = m.scrollTop;

  if (m.targetTop < visibleTop) {
    const delta = visibleTop - m.targetTop;
    nextScrollTop = m.scrollTop - delta;
    const topSnap = m.topSnapThreshold ?? desiredMargin;
    // Snap to 0 when on the first line and near the top so top padding and inline title are fully visible
    if (m.cursorRow === 0 && nextScrollTop <= topSnap) {
      nextScrollTop = 0;
    }
  } else if (m.targetBottom > visibleBottom) {
    const delta = m.targetBottom - visibleBottom;
    nextScrollTop = m.scrollTop + delta;
    // Snap to maxScrollTop when on the last line and near the bottom so bottom padding is fully visible
    if (m.cursorRow >= m.totalLines - 1 && maxScrollTop - nextScrollTop <= desiredMargin) {
      nextScrollTop = maxScrollTop;
    }
  } else {
    return m.scrollTop;
  }

  return Math.max(0, Math.min(maxScrollTop, Math.round(nextScrollTop)));
}

export function computeViewportVisibleLines(
  clientHeight: number,
  fontSize: number
): number {
  const lineHeight = Math.max(12, fontSize * 1.5);
  return Math.max(4, Math.min(200, Math.floor(clientHeight / lineHeight)));
}

export function computePageScrollTop(
  m: ScrollMetrics & { prevCursorOffsetInPane: number }
): number {
  if (m.clientHeight <= 0 || m.scrollHeight <= m.clientHeight) {
    return 0;
  }

  const maxScrollTop = Math.max(0, m.scrollHeight - m.clientHeight);

  if (m.cursorRow === 0) {
    return 0;
  }
  if (m.cursorRow >= m.totalLines - 1) {
    return maxScrollTop;
  }

  const targetHeight = Math.max(0, m.targetBottom - m.targetTop);
  const clampedPrevOffset = Math.max(
    0,
    Math.min(Math.max(0, m.clientHeight - targetHeight), m.prevCursorOffsetInPane)
  );
  const rawDesired = m.scrollTop + (m.targetTop - m.paneTop) - clampedPrevOffset;
  const clampedScrollTop = Math.max(0, Math.min(maxScrollTop, Math.round(rawDesired)));
  const scrollDelta = clampedScrollTop - m.scrollTop;

  return computeNextScrollTop({
    ...m,
    scrollTop: clampedScrollTop,
    targetTop: m.targetTop - scrollDelta,
    targetBottom: m.targetBottom - scrollDelta,
  });
}

export function measureCursorOffsetInPane(
  editorPaneEl: HTMLElement | null | undefined
): number | null {
  if (!editorPaneEl) return null;
  const cursorEl =
    editorPaneEl.querySelector<HTMLElement>('.cursor-block, .cursor-bar') ??
    editorPaneEl.querySelector<HTMLElement>('.line.active-line');
  if (!cursorEl) return null;
  const paneRect = editorPaneEl.getBoundingClientRect();
  const targetRect = cursorEl.getBoundingClientRect();
  return targetRect.top - paneRect.top;
}

function getRectHeight(rect: Pick<DOMRect, 'top' | 'bottom'> & { height?: number }): number {
  return rect.height ?? rect.bottom - rect.top;
}

/**
 * Returns the 0-based `data-row` of the first visible line overlapping the top edge
 * of `editorPaneEl`, or `null` when unavailable.
 */
export function measureTopVisibleRow(
  editorPaneEl: HTMLElement | null | undefined
): number | null {
  if (!editorPaneEl) return null;
  const paneRect = editorPaneEl.getBoundingClientRect();
  const lineEls = editorPaneEl.querySelectorAll<HTMLElement>('.line[data-row]');
  for (const el of lineEls) {
    const rect = el.getBoundingClientRect();
    if (getRectHeight(rect) <= 0) continue;
    if (rect.bottom > paneRect.top + 1) {
      const parsed = Number.parseInt(el.dataset.row ?? '', 10);
      return Number.isNaN(parsed) ? null : parsed;
    }
  }
  return null;
}

/**
 * Resolves `toplineRow` to a visible (non-collapsed, height > 0) row in `editorPaneEl`.
 * Collapsed lines (such as `.html-block-continuation` with `display: none`) are skipped
 * forward when `direction >= 0` or backward when `direction < 0`.
 */
export function resolveVisibleToplineRow(
  editorPaneEl: HTMLElement | null | undefined,
  toplineRow: number,
  totalLines: number,
  direction: 1 | -1 = 1
): number {
  if (!editorPaneEl || totalLines <= 0) return Math.max(0, toplineRow);
  const clamped = Math.max(0, Math.min(totalLines - 1, toplineRow));
  const isRowVisible = (row: number): boolean => {
    const el = editorPaneEl.querySelector<HTMLElement>(`.line[data-row="${row}"]`);
    if (!el) return false;
    return getRectHeight(el.getBoundingClientRect()) > 0;
  };

  if (isRowVisible(clamped)) return clamped;

  const step = direction < 0 ? -1 : 1;
  for (let r = clamped + step; r >= 0 && r < totalLines; r += step) {
    if (isRowVisible(r)) return r;
  }
  // Fallback in opposite direction if boundary only contains collapsed rows
  for (let r = clamped - step; r >= 0 && r < totalLines; r -= step) {
    if (isRowVisible(r)) return r;
  }
  return clamped;
}

/**
 * Scrolls `editorPaneEl` so that the line with `data-row={toplineRow}` sits at the top
 * of the viewport (matching Neovim's `line('w0')` for `<C-e>`, `<C-y>`, `zz`, `zt`, `zb`).
 * Hidden/collapsed rows (`display: none`) are resolved to the nearest visible row in `direction`.
 * Snaps to `scrollTop = 0` when the resolved row is `0`, and only nudges if the cursor falls
 * completely outside the viewport bounds (`scrollMargin = 0`).
 */
export function scrollEditorToTopline(
  editorPaneEl: HTMLElement | undefined | null,
  toplineRow: number,
  cursorRow: number,
  totalLines: number,
  direction: 1 | -1 = 1
): void {
  if (!editorPaneEl) return;
  if (editorPaneEl.clientHeight <= 0 || editorPaneEl.scrollHeight <= editorPaneEl.clientHeight) {
    if (editorPaneEl.scrollTop !== 0) {
      editorPaneEl.scrollTop = 0;
    }
    return;
  }

  const maxScrollTop = Math.max(0, editorPaneEl.scrollHeight - editorPaneEl.clientHeight);
  const effectiveRow = resolveVisibleToplineRow(editorPaneEl, toplineRow, totalLines, direction);
  if (effectiveRow <= 0) {
    if (editorPaneEl.scrollTop !== 0) {
      editorPaneEl.scrollTop = 0;
    }
    scrollEditorCursorIntoView(editorPaneEl, cursorRow, totalLines, 0);
    return;
  }

  const targetEl = editorPaneEl.querySelector<HTMLElement>(`.line[data-row="${effectiveRow}"]`);
  if (!targetEl) {
    scrollEditorCursorIntoView(editorPaneEl, cursorRow, totalLines);
    return;
  }

  const paneRect = editorPaneEl.getBoundingClientRect();
  const targetRect = targetEl.getBoundingClientRect();
  if (getRectHeight(targetRect) <= 0) {
    scrollEditorCursorIntoView(editorPaneEl, cursorRow, totalLines, 0);
    return;
  }
  const rawNext = editorPaneEl.scrollTop + (targetRect.top - paneRect.top);
  const nextScrollTop = Math.max(0, Math.min(maxScrollTop, Math.round(rawNext)));
  if (nextScrollTop !== editorPaneEl.scrollTop) {
    editorPaneEl.scrollTop = nextScrollTop;
  }
  scrollEditorCursorIntoView(editorPaneEl, cursorRow, totalLines, 0);
}

/**
 * Measures the active cursor element (or active line fallback) inside `editorPaneEl`
 * and updates `editorPaneEl.scrollTop` immediately if the cursor is outside the
 * comfortable viewport bounds (or preserves relative cursor offset for page moves).
 */
export function scrollEditorCursorIntoView(
  editorPaneEl: HTMLElement | undefined | null,
  cursorRow: number,
  totalLines: number,
  scrollMargin = DEFAULT_SCROLL_MARGIN_PX,
  preserveOffsetInPane?: number | null
): void {
  if (!editorPaneEl) return;

  const cursorEl =
    editorPaneEl.querySelector<HTMLElement>('.cursor-block, .cursor-bar') ??
    editorPaneEl.querySelector<HTMLElement>('.line.active-line');

  if (!cursorEl) return;

  const paneRect = editorPaneEl.getBoundingClientRect();
  const targetRect = cursorEl.getBoundingClientRect();

  let topSnapThreshold = scrollMargin;
  const inlineTitleEl = editorPaneEl.querySelector<HTMLElement>('.inline-title');
  if (inlineTitleEl) {
    const titleRect = inlineTitleEl.getBoundingClientRect();
    const firstLineEl = editorPaneEl.querySelector<HTMLElement>('.line');
    if (firstLineEl) {
      const firstLineRect = firstLineEl.getBoundingClientRect();
      topSnapThreshold = Math.max(
        scrollMargin,
        Math.ceil(firstLineRect.top - titleRect.top) + scrollMargin
      );
    } else {
      topSnapThreshold = Math.max(scrollMargin, Math.ceil(titleRect.height) + scrollMargin);
    }
  }

  const baseMetrics: ScrollMetrics = {
    scrollTop: editorPaneEl.scrollTop,
    scrollHeight: editorPaneEl.scrollHeight,
    clientHeight: editorPaneEl.clientHeight,
    paneTop: paneRect.top,
    targetTop: targetRect.top,
    targetBottom: targetRect.bottom,
    cursorRow,
    totalLines,
    scrollMargin,
    topSnapThreshold,
  };

  const nextScrollTop =
    preserveOffsetInPane !== undefined && preserveOffsetInPane !== null
      ? computePageScrollTop({
          ...baseMetrics,
          prevCursorOffsetInPane: preserveOffsetInPane,
        })
      : computeNextScrollTop(baseMetrics);

  if (nextScrollTop !== editorPaneEl.scrollTop) {
    editorPaneEl.scrollTop = nextScrollTop;
  }
}

export const DEFAULT_TAB_SCROLL_MARGIN_PX = 16;

export interface TabScrollMetrics {
  /** Current scrollLeft of the scrollable tabs bar */
  scrollLeft: number;
  /** Total scrollable content width of the tabs bar */
  scrollWidth: number;
  /** Visible inner width of the tabs bar */
  clientWidth: number;
  /** Left edge of the tabs bar in viewport coordinates (getBoundingClientRect().left) */
  barLeft: number;
  /** Left edge of the active tab element in viewport coordinates */
  tabLeft: number;
  /** Right edge of the active tab element in viewport coordinates */
  tabRight: number;
  /** Whether the active tab is the first tab */
  isFirstTab?: boolean;
  /** Whether the active tab is the last tab */
  isLastTab?: boolean;
  /** Desired left/right scroll margin in pixels (default: 16) */
  scrollMargin?: number;
}

/**
 * Computes the next `scrollLeft` value for `.tabs-bar` so that the active tab
 * stays within the visible horizontal viewport with a comfortable margin.
 */
export function computeNextTabScrollLeft(m: TabScrollMetrics): number {
  if (m.clientWidth <= 0 || m.scrollWidth <= m.clientWidth) {
    return 0;
  }

  const maxScrollLeft = Math.max(0, m.scrollWidth - m.clientWidth);
  const desiredMargin = m.scrollMargin ?? DEFAULT_TAB_SCROLL_MARGIN_PX;
  const tabWidth = Math.max(0, m.tabRight - m.tabLeft);
  const effectiveMargin = Math.min(
    desiredMargin,
    Math.max(0, Math.floor((m.clientWidth - tabWidth) / 2))
  );

  const visibleLeft = m.barLeft + effectiveMargin;
  const visibleRight = m.barLeft + m.clientWidth - effectiveMargin;

  let nextScrollLeft = m.scrollLeft;

  if (m.tabLeft < visibleLeft) {
    nextScrollLeft = m.scrollLeft - (visibleLeft - m.tabLeft);
    if (m.isFirstTab && nextScrollLeft <= desiredMargin) {
      nextScrollLeft = 0;
    }
  } else if (m.tabRight > visibleRight) {
    nextScrollLeft = m.scrollLeft + (m.tabRight - visibleRight);
    if (m.isLastTab && maxScrollLeft - nextScrollLeft <= desiredMargin) {
      nextScrollLeft = maxScrollLeft;
    }
  } else {
    return m.scrollLeft;
  }

  return Math.max(0, Math.min(maxScrollLeft, Math.round(nextScrollLeft)));
}

/**
 * Measures the active `.tab-btn.active` element inside `tabsBarEl` and updates
 * `tabsBarEl.scrollLeft` immediately if it falls outside the visible viewport bounds.
 */
export function scrollActiveTabIntoView(
  tabsBarEl: HTMLElement | null | undefined,
  scrollMargin = DEFAULT_TAB_SCROLL_MARGIN_PX
): void {
  if (!tabsBarEl) return;

  const activeTabEl = tabsBarEl.querySelector<HTMLElement>('.tab-btn.active');
  if (!activeTabEl) return;

  const allTabEls = tabsBarEl.querySelectorAll<HTMLElement>('.tab-btn');
  const isFirstTab = allTabEls.length > 0 && allTabEls[0] === activeTabEl;
  const isLastTab = allTabEls.length > 0 && allTabEls[allTabEls.length - 1] === activeTabEl;

  const barRect = tabsBarEl.getBoundingClientRect();
  const tabRect = activeTabEl.getBoundingClientRect();

  const nextScrollLeft = computeNextTabScrollLeft({
    scrollLeft: tabsBarEl.scrollLeft,
    scrollWidth: tabsBarEl.scrollWidth,
    clientWidth: tabsBarEl.clientWidth,
    barLeft: barRect.left,
    tabLeft: tabRect.left,
    tabRight: tabRect.right,
    isFirstTab,
    isLastTab,
    scrollMargin,
  });

  if (nextScrollLeft !== tabsBarEl.scrollLeft) {
    tabsBarEl.scrollLeft = nextScrollLeft;
  }
}
