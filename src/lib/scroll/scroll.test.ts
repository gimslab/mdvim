import { describe, it, expect } from 'vitest';
import {
  computeNextScrollTop,
  computeViewportVisibleLines,
  computePageScrollTop,
  measureTopVisibleRow,
  resolveVisibleToplineRow,
  scrollEditorCursorIntoView,
  scrollEditorToTopline,
  computeNextTabScrollLeft,
  scrollActiveTabIntoView,
  DEFAULT_SCROLL_MARGIN_PX,
  DEFAULT_TAB_SCROLL_MARGIN_PX,
} from './index';

describe('computeNextScrollTop', () => {
  const baseMetrics = {
    scrollTop: 200,
    scrollHeight: 2000,
    clientHeight: 500,
    paneTop: 40, // e.g. topbar height is 40px, so pane visible area is y: 40..540
    targetTop: 250,
    targetBottom: 275,
    cursorRow: 10,
    totalLines: 80,
    scrollMargin: DEFAULT_SCROLL_MARGIN_PX, // 28px -> comfortable zone is y: 68..512
  };

  it('returns 0 when document fits entirely within clientHeight', () => {
    expect(
      computeNextScrollTop({
        ...baseMetrics,
        scrollTop: 0,
        scrollHeight: 400,
        clientHeight: 500,
      })
    ).toBe(0);
  });

  it('does not change scrollTop when cursor is comfortably inside viewport', () => {
    expect(computeNextScrollTop(baseMetrics)).toBe(200);
  });

  it('scrolls down by minimal delta when cursor moves below bottom margin', () => {
    // visibleBottom is 40 + 500 - 28 = 512.
    // Suppose cursor bottom is at 532 (20px below visibleBottom)
    const next = computeNextScrollTop({
      ...baseMetrics,
      targetTop: 507,
      targetBottom: 532,
    });
    expect(next).toBe(220);
  });

  it('scrolls up by minimal delta when cursor moves above top margin', () => {
    // visibleTop is 40 + 28 = 68.
    // Suppose cursor top is at 50 (18px above visibleTop)
    const next = computeNextScrollTop({
      ...baseMetrics,
      targetTop: 50,
      targetBottom: 75,
    });
    expect(next).toBe(182);
  });

  it('snaps to 0 when cursor reaches the first line (row 0) near the top', () => {
    // scrollTop is 30, cursor moves to row 0 with targetTop = 55 (13px above visibleTop 68)
    // Raw nextScrollTop would be 30 - 13 = 17, which is <= 28 margin, so it snaps to 0
    const next = computeNextScrollTop({
      ...baseMetrics,
      scrollTop: 30,
      cursorRow: 0,
      targetTop: 55,
      targetBottom: 80,
    });
    expect(next).toBe(0);
  });

  it('snaps to maxScrollTop when cursor reaches the last line near the bottom', () => {
    // maxScrollTop = 2000 - 500 = 1500.
    // scrollTop is 1470, cursor moves to last row (79) with targetBottom = 522 (10px below 512)
    // Raw nextScrollTop would be 1480, within 28px of 1500, so it snaps to 1500
    const next = computeNextScrollTop({
      ...baseMetrics,
      scrollTop: 1470,
      cursorRow: 79,
      totalLines: 80,
      targetTop: 497,
      targetBottom: 522,
    });
    expect(next).toBe(1500);
  });

  it('handles large jumps (e.g. G or gg) and clamps within [0, maxScrollTop]', () => {
    // Jumping to bottom (G) from top (scrollTop = 0), target is far below at y = 1800
    const jumpBottom = computeNextScrollTop({
      ...baseMetrics,
      scrollTop: 0,
      cursorRow: 79,
      totalLines: 80,
      targetTop: 1775,
      targetBottom: 1800,
    });
    expect(jumpBottom).toBe(1288);

    // Jumping to top (gg) from bottom (scrollTop = 1500), target is far above at y = -1400
    const jumpTop = computeNextScrollTop({
      ...baseMetrics,
      scrollTop: 1500,
      cursorRow: 0,
      totalLines: 80,
      targetTop: -1430,
      targetBottom: -1405,
    });
    expect(jumpTop).toBe(0);
  });
});

describe('scrollEditorCursorIntoView', () => {
  it('queries .cursor-block/.cursor-bar and updates editorPaneEl.scrollTop when below viewport', () => {
    const mockCursorEl = {
      getBoundingClientRect: () => ({ top: 530, bottom: 555 }),
    } as unknown as HTMLElement;

    const mockPaneEl = {
      scrollTop: 100,
      scrollHeight: 1600,
      clientHeight: 500,
      getBoundingClientRect: () => ({ top: 40, bottom: 540 }),
      querySelector: (selector: string) =>
        selector.includes('.cursor-block') ? mockCursorEl : null,
    } as unknown as HTMLElement;

    scrollEditorCursorIntoView(mockPaneEl, 25, 100);
    // visibleBottom = 40 + 500 - 28 = 512. targetBottom = 555 -> delta = +43 -> 100 + 43 = 143
    expect(mockPaneEl.scrollTop).toBe(143);
  });

  it('falls back to .line.active-line when no cursor span is present (e.g. horizontal rule line)', () => {
    const mockLineEl = {
      getBoundingClientRect: () => ({ top: 48, bottom: 72 }),
    } as unknown as HTMLElement;

    const mockPaneEl = {
      scrollTop: 300,
      scrollHeight: 1600,
      clientHeight: 500,
      getBoundingClientRect: () => ({ top: 40, bottom: 540 }),
      querySelector: (selector: string) =>
        selector === '.line.active-line' ? mockLineEl : null,
    } as unknown as HTMLElement;

    scrollEditorCursorIntoView(mockPaneEl, 12, 100);
    // visibleTop = 40 + 28 = 68. targetTop = 48 -> delta = -20 -> 300 - 20 = 280
    expect(mockPaneEl.scrollTop).toBe(280);
  });

  it('snaps to 0 when cursor returns to row 0 and .inline-title sits above row 0', () => {
    const mockInlineTitleEl = {
      getBoundingClientRect: () => ({ top: 10, bottom: 46, height: 36 }),
    } as unknown as HTMLElement;
    const mockFirstLineEl = {
      getBoundingClientRect: () => ({ top: 62, bottom: 86 }),
    } as unknown as HTMLElement;
    const mockCursorEl = {
      getBoundingClientRect: () => ({ top: 62, bottom: 86 }),
    } as unknown as HTMLElement;

    const mockPaneEl = {
      scrollTop: 50,
      scrollHeight: 1600,
      clientHeight: 500,
      getBoundingClientRect: () => ({ top: 40, bottom: 540 }),
      querySelector: (selector: string) => {
        if (selector === '.inline-title') return mockInlineTitleEl;
        if (selector === '.line') return mockFirstLineEl;
        if (selector.includes('.cursor-block')) return mockCursorEl;
        return null;
      },
    } as unknown as HTMLElement;

    scrollEditorCursorIntoView(mockPaneEl, 0, 100);
    // topSnapThreshold = (62 - 10) + 28 = 80; raw nextScrollTop = 50 - (68 - 62) = 44 <= 80 -> 0
    expect(mockPaneEl.scrollTop).toBe(0);
  });
});

describe('computeNextScrollTop topSnapThreshold', () => {
  it('snaps to 0 when cursorRow is 0 and nextScrollTop <= topSnapThreshold, but not above it', () => {
    const base = {
      scrollHeight: 2000,
      clientHeight: 500,
      paneTop: 40,
      cursorRow: 0,
      totalLines: 80,
      scrollMargin: DEFAULT_SCROLL_MARGIN_PX,
      topSnapThreshold: 80,
    };

    // visibleTop = 40 + 28 = 68. targetTop = 58 -> delta = 10. 58 - 10 = 48 <= 80 -> snaps to 0
    expect(
      computeNextScrollTop({
        ...base,
        scrollTop: 58,
        targetTop: 58,
        targetBottom: 82,
      })
    ).toBe(0);

    // scrollTop = 130, targetTop = 58 -> delta = 10. 130 - 10 = 120 > 80 -> stays 120
    expect(
      computeNextScrollTop({
        ...base,
        scrollTop: 130,
        targetTop: 58,
        targetBottom: 82,
      })
    ).toBe(120);
  });
});

describe('computeViewportVisibleLines and computePageScrollTop', () => {
  it('scales visible line count inversely with editor fontSize and clamps to [4, 200]', () => {
    const lines12 = computeViewportVisibleLines(600, 12);
    const lines24 = computeViewportVisibleLines(600, 24);
    expect(lines12).toBeGreaterThan(lines24);
    expect(computeViewportVisibleLines(20, 36)).toBe(4);
    expect(computeViewportVisibleLines(10000, 8)).toBe(200);
  });

  it('preserves cursor offset on PageDown and snaps to top/bottom boundaries', () => {
    const pageDown = computePageScrollTop({
      scrollTop: 200,
      scrollHeight: 2000,
      clientHeight: 500,
      paneTop: 40,
      targetTop: 640, // moved 600px below paneTop
      targetBottom: 665,
      cursorRow: 30,
      totalLines: 80,
      prevCursorOffsetInPane: 100,
    });
    // desired = 200 + (640 - 40) - 100 = 700
    expect(pageDown).toBe(700);

    // Snap to 0 when cursor hits row 0
    expect(
      computePageScrollTop({
        scrollTop: 300,
        scrollHeight: 2000,
        clientHeight: 500,
        paneTop: 40,
        targetTop: -240,
        targetBottom: -215,
        cursorRow: 0,
        totalLines: 80,
        prevCursorOffsetInPane: 100,
      })
    ).toBe(0);

    // Snap to maxScrollTop when cursor hits last line
    expect(
      computePageScrollTop({
        scrollTop: 1100,
        scrollHeight: 2000,
        clientHeight: 500,
        paneTop: 40,
        targetTop: 900,
        targetBottom: 925,
        cursorRow: 79,
        totalLines: 80,
        prevCursorOffsetInPane: 100,
      })
    ).toBe(1500);
  });
});

describe('computeNextTabScrollLeft', () => {
  const baseMetrics = {
    scrollLeft: 100,
    scrollWidth: 1000,
    clientWidth: 400,
    barLeft: 20, // visible zone with 16px margin is x: 36..404
    tabLeft: 120,
    tabRight: 220,
    scrollMargin: DEFAULT_TAB_SCROLL_MARGIN_PX,
  };

  it('returns 0 when tabs fit inside container', () => {
    expect(
      computeNextTabScrollLeft({
        ...baseMetrics,
        scrollLeft: 0,
        scrollWidth: 350,
        clientWidth: 400,
      })
    ).toBe(0);
  });

  it('keeps scrollLeft unchanged when active tab is already visible', () => {
    expect(computeNextTabScrollLeft(baseMetrics)).toBe(100);
  });

  it('scrolls right with margin when active tab overflows right edge', () => {
    // visibleRight = 20 + 400 - 16 = 404. tabRight = 450 -> delta = +46 -> 146
    expect(
      computeNextTabScrollLeft({
        ...baseMetrics,
        tabLeft: 350,
        tabRight: 450,
      })
    ).toBe(146);
  });

  it('scrolls left with margin when active tab overflows left edge', () => {
    // visibleLeft = 20 + 16 = 36. tabLeft = 10 -> delta = -26 -> 74
    expect(
      computeNextTabScrollLeft({
        ...baseMetrics,
        tabLeft: 10,
        tabRight: 110,
      })
    ).toBe(74);
  });

  it('snaps to 0 for first tab and maxScrollLeft for last tab', () => {
    expect(
      computeNextTabScrollLeft({
        ...baseMetrics,
        scrollLeft: 30,
        tabLeft: 18,
        tabRight: 118,
        isFirstTab: true,
      })
    ).toBe(0);

    // maxScrollLeft = 1000 - 400 = 600. scrollLeft = 580, tabRight = 415 -> raw = 591 (within 16px of 600)
    expect(
      computeNextTabScrollLeft({
        ...baseMetrics,
        scrollLeft: 580,
        tabLeft: 315,
        tabRight: 415,
        isLastTab: true,
      })
    ).toBe(600);
  });

  it('clamps cleanly when active tab is wider than container', () => {
    expect(
      computeNextTabScrollLeft({
        ...baseMetrics,
        scrollLeft: 100,
        clientWidth: 150,
        tabLeft: 10,
        tabRight: 230,
      })
    ).toBe(90);
  });
});

describe('scrollActiveTabIntoView', () => {
  it('scrolls .tab-btn.active into view when off-screen right or left', () => {
    const rightTabEl = {
      getBoundingClientRect: () => ({ left: 380, right: 480 }),
    } as unknown as HTMLElement;
    const barRight = {
      scrollLeft: 50,
      scrollWidth: 1000,
      clientWidth: 400,
      getBoundingClientRect: () => ({ left: 0, right: 400 }),
      querySelector: (selector: string) =>
        selector === '.tab-btn.active' ? rightTabEl : null,
      querySelectorAll: () => [{} as HTMLElement, rightTabEl],
    } as unknown as HTMLElement;

    scrollActiveTabIntoView(barRight);
    // visibleRight = 400 - 16 = 384. tabRight = 480 -> delta = +96 -> 146
    expect(barRight.scrollLeft).toBe(146);

    const leftTabEl = {
      getBoundingClientRect: () => ({ left: -20, right: 80 }),
    } as unknown as HTMLElement;
    const barLeft = {
      scrollLeft: 100,
      scrollWidth: 1000,
      clientWidth: 400,
      getBoundingClientRect: () => ({ left: 0, right: 400 }),
      querySelector: (selector: string) =>
        selector === '.tab-btn.active' ? leftTabEl : null,
      querySelectorAll: () => [leftTabEl, {} as HTMLElement],
    } as unknown as HTMLElement;

    scrollActiveTabIntoView(barLeft);
    // visibleLeft = 16. tabLeft = -20 -> delta = -36 -> 64
    expect(barLeft.scrollLeft).toBe(64);
  });
});

describe('measureTopVisibleRow and scrollEditorToTopline', () => {
  it('returns the first non-collapsed line overlapping pane top', () => {
    const lines = [
      { dataset: { row: '0' }, getBoundingClientRect: () => ({ top: -40, bottom: -16, height: 24 }) },
      { dataset: { row: '1' }, getBoundingClientRect: () => ({ top: -16, bottom: 0, height: 0 }) },
      { dataset: { row: '2' }, getBoundingClientRect: () => ({ top: 20, bottom: 44, height: 24 }) },
      { dataset: { row: '3' }, getBoundingClientRect: () => ({ top: 44, bottom: 68, height: 24 }) },
    ];
    const mockPane = {
      getBoundingClientRect: () => ({ top: 40, bottom: 540 }),
      querySelectorAll: () => lines,
    } as unknown as HTMLElement;

    expect(measureTopVisibleRow(mockPane)).toBe(2);
  });

  it('aligns topline row to pane top and snaps to 0 when toplineRow is 0', () => {
    const mockRow0 = {
      getBoundingClientRect: () => ({ top: 20, bottom: 44 }),
    } as unknown as HTMLElement;
    const mockRow5 = {
      getBoundingClientRect: () => ({ top: 140, bottom: 164 }),
    } as unknown as HTMLElement;
    const mockCursor = {
      getBoundingClientRect: () => ({ top: 140, bottom: 164 }),
    } as unknown as HTMLElement;

    const mockPane = {
      scrollTop: 100,
      scrollHeight: 1600,
      clientHeight: 500,
      getBoundingClientRect: () => ({ top: 40, bottom: 540 }),
      querySelector: (selector: string) => {
        if (selector === '.line[data-row="0"]') return mockRow0;
        if (selector === '.line[data-row="5"]') return mockRow5;
        if (selector.includes('.cursor-block')) return mockCursor;
        return null;
      },
    } as unknown as HTMLElement;

    // target top is 140, pane top is 40 -> scrollTop = 100 + (140 - 40) = 200
    scrollEditorToTopline(mockPane, 5, 5, 40);
    expect(mockPane.scrollTop).toBe(200);

    // toplineRow 0 snaps to 0
    scrollEditorToTopline(mockPane, 0, 5, 40);
    expect(mockPane.scrollTop).toBe(0);
  });

  it('skips zero-height collapsed rows (e.g. .html-block-continuation) in resolveVisibleToplineRow and scrollEditorToTopline', () => {
    const rectsByRow: Record<number, { top: number; bottom: number; height: number }> = {
      0: { top: 40, bottom: 100, height: 60 },
      1: { top: 0, bottom: 0, height: 0 },
      2: { top: 0, bottom: 0, height: 0 },
      3: { top: 108, bottom: 132, height: 24 },
      4: { top: 132, bottom: 156, height: 24 },
    };
    const mockCursor = {
      getBoundingClientRect: () => ({ top: 108, bottom: 132, height: 24 }),
    } as unknown as HTMLElement;
    const mockPane = {
      scrollTop: 0,
      scrollHeight: 1600,
      clientHeight: 500,
      getBoundingClientRect: () => ({ top: 40, bottom: 540, height: 500 }),
      querySelector: (selector: string) => {
        const match = selector.match(/data-row="(\d+)"/);
        if (match) {
          const r = rectsByRow[Number(match[1])];
          return r ? ({ getBoundingClientRect: () => r } as unknown as HTMLElement) : null;
        }
        if (selector.includes('.cursor-block')) return mockCursor;
        return null;
      },
    } as unknown as HTMLElement;

    expect(resolveVisibleToplineRow(mockPane, 1, 5, 1)).toBe(3);
    expect(resolveVisibleToplineRow(mockPane, 2, 5, -1)).toBe(0);

    // Scrolling to collapsed row 1 downward resolves to visible row 3 (top 108 vs paneTop 40 -> scrollTop 68)
    scrollEditorToTopline(mockPane, 1, 3, 5, 1);
    expect(mockPane.scrollTop).toBe(68);
  });
});
