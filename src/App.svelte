<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { invoke } from '@tauri-apps/api/core';
  import { listen } from '@tauri-apps/api/event';
  import { getCurrentWebview } from '@tauri-apps/api/webview';
  import { open, save } from '@tauri-apps/plugin-dialog';
  import {
    classifyReadFileError,
    findExistingTabIndexByPath,
    isBinaryImageExtension,
    isUntouchedEmptyUntitledTab,
  } from './lib/file/dragDrop';
  import {
    defaultConfig,
    resolveShortcut,
    parseTomlConfig,
    mergeShortcutRules,
    buildKeyComboFromEvent,
    normalizeFontSize,
    type MdvimConfig,
    type PlatformKind,
  } from './lib/config';
  import {
    stepFontSize,
    createWheelZoomAccumulator,
  } from './lib/font';
  import { t } from './lib/i18n';
  import {
    parseLine,
    parseMarkdown,
    projectLines,
    serializeLine,
    serializeMarkdown,
    extractMarkdownRange,
    applyProjected,
    reparseCompletedLines,
    reparsePastedLines,
    isHorizontalRulePrefix,
    isQuotePrefix,
    revealLine,
    renderedColToRawCol,
    rawColToRenderedCol,
    computeListLayout,
    computeTableLayout,
    computeCodeBlockLayout,
    computeHtmlBlockLayout,
    findHtmlBlockRange,
    resolveHtmlSkipRow,
    isBlockedKeyOnRenderedHtml,
    resolveTableSeparatorSkipRow,
    snapTableNormalCursorCol,
    formatInlineTitle,
    defaultViewModeForFile,
    type ProjectedLine,
    type StyledChar,
    type LineListMeta,
    type LineTableMeta,
    type LineCodeBlockMeta,
  } from './lib/projection';
  import { renderHtmlBlockWithCursor } from './lib/html/sanitize';
  import { computeCodeHighlightMap } from './lib/highlight';
  import {
    isVisualMode,
    toVisualKind,
    normalizeVisualSelection,
    isCellSelected,
    isLineEmptySelected,
    isPointInSelection,
    extractPlainTextRange,
    findWordBoundsAt,
    expandWordSelection,
    expandLineSelection,
    computeDragAutoScrollDelta,
    computeContextMenuItemStates,
    resolveDocPosFromPoint,
    type DocPos,
    type VisualKind,
    type VisualSelection,
    type NormalizedRange,
  } from './lib/mouse';
  import {
    scrollEditorCursorIntoView,
    scrollEditorToTopline,
    scrollActiveTabIntoView,
    computeViewportVisibleLines,
    measureCursorOffsetInPane,
    measureTopVisibleRow,
    resolveVisibleToplineRow,
  } from './lib/scroll';
  import {
    isInsertMode,
    isSelectMode,
    isCmdlineMode,
    isMacPlatform,
    resolveNavigationKey,
    buildNvimNavigationDispatch,
    isCellSelected as isKeymapCellSelected,
    type SelectionState,
  } from './lib/keymap';
  import { createDefaultRegistry } from './lib/commands/defaults';
  import type { CommandDefinition, CommandContext } from './lib/commands';
  import CommandPalette from './components/CommandPalette.svelte';
  import ContextMenu, {
    type ContextMenuActionId,
    type ContextMenuItem,
  } from './components/ContextMenu.svelte';

  interface YankEvent {
    regname: string;
    regtype: string;
    regcontents: string[];
    start_row: number;
    start_col: number;
    end_row: number;
    end_col: number;
    operator: string;
  }

  interface NvimState {
    lines: string[];
    cursor_row: number;
    cursor_col_byte: number;
    cursor_col_char: number;
    mode: string;
    blocking: boolean;
    cmdline?: string;
    cmdpos?: number;
    cmdpos_char?: number;
    selection?: SelectionState | null;
    last_yank?: YankEvent | null;
    ex_command?: string | null;
    visual_anchor?: { row: number; col_char: number } | null;
    topline?: number;
  }

  interface TabDoc {
    id: string;
    title: string;
    path: string | null;
    viewMode: 'rendered' | 'code';
    mdModel: ProjectedLine[];
    dirty: boolean;
    readonly?: boolean;
    isStdin?: boolean;
    waitToken?: string | null;
    lastMtimeMs?: number;
    diskContent?: string;
    conflictContent?: string | null;
    cursorRow?: number;
    cursorCol?: number;
    scrollTop?: number;
  }

  interface CliFileEntry {
    path: string | null;
    title: string | null;
    content: string;
    mtime_ms: number;
    exists: boolean;
    is_stdin: boolean;
    readonly: boolean;
    view_mode: 'rendered' | 'code' | null;
    target_line: number | null;
    target_col: number | null;
    jump_last_line: boolean;
    search_pattern: string | null;
    commands: string[];
    wait_token: string | null;
  }

  interface RenderSegment {
    text: string;
    cls: string;
    colStart: number;
    colLen: number;
    isPreedit?: boolean;
    isPlaceholder?: boolean;
    href?: string;
  }

  let config = $state({ ...defaultConfig });
  let configFilePath = $state<string | null>(null);
  let msg = $derived(t(config.locale));
  let showInspector = $state(false);
  let showCommandPalette = $state(false);
  let appInitialized = $state(false);
  let statusNotice = $state<string | null>(null);
  let statusNoticeTimer: ReturnType<typeof setTimeout> | null = null;
  let linkDialog = $state<{ row: number; start: number; end: number; text: string; url: string } | null>(null);
  let currentFontSize = $state(defaultConfig.fontSize);
  let isCustomFontSize = $derived(currentFontSize !== config.fontSize);
  let fontSizeToast = $state<string | null>(null);
  let fontSizeToastTimer: ReturnType<typeof setTimeout> | null = null;
  const wheelZoomAccumulator = createWheelZoomAccumulator();
  let currentPlatform = $state<PlatformKind>('linux');
  let returnToInsertAfterVisual = $state(false);
  let contextMenu = $state<{ x: number; y: number } | null>(null);
  let isFileDragOver = $state(false);
  let tabIdCounter = 0;
  let isMouseDragging = $state(false);
  let lastClickPastLineEnd = false;

  function hasBlockingModal(): boolean {
    return showCommandPalette || Boolean(linkDialog) || Boolean(contextMenu);
  }

  function showNotice(text: string, durationMs = 4000) {
    statusNotice = text;
    if (statusNoticeTimer) clearTimeout(statusNoticeTimer);
    statusNoticeTimer = setTimeout(() => {
      statusNotice = null;
      statusNoticeTimer = null;
    }, durationMs);
  }

  function showFontSizeToast(text: string, durationMs = 1200) {
    fontSizeToast = text;
    if (fontSizeToastTimer) clearTimeout(fontSizeToastTimer);
    fontSizeToastTimer = setTimeout(() => {
      fontSizeToast = null;
      fontSizeToastTimer = null;
    }, durationMs);
  }

  function adjustFontSize(deltaSteps: number) {
    const res = stepFontSize(currentFontSize, deltaSteps);
    currentFontSize = res.size;
    if (res.bound === 'max') {
      showFontSizeToast(msg.fontSizeMax(res.size));
    } else if (res.bound === 'min') {
      showFontSizeToast(msg.fontSizeMin(res.size));
    } else {
      showFontSizeToast(msg.fontSizeChanged(res.size));
    }
    return { fontSize: currentFontSize, defaultFontSize: config.fontSize };
  }

  function resetFontSize() {
    currentFontSize = normalizeFontSize(config.fontSize);
    showFontSizeToast(msg.fontSizeReset(currentFontSize));
    return { fontSize: currentFontSize, defaultFontSize: config.fontSize };
  }

  let tabs = $state<TabDoc[]>([
    {
      id: 'tab-1',
      title: 'untitled.md',
      path: null,
      viewMode: 'rendered',
      mdModel: parseMarkdown(''),
      dirty: false,
    },
  ]);
  let activeTabIndex = $state(0);
  let activeTab = $derived(tabs[activeTabIndex]);
  let rawMarkdownPreview = $derived(serializeMarkdown(activeTab.mdModel));
  let renderedListLayout = $derived(
    activeTab.viewMode === 'rendered' ? computeListLayout(activeTab.mdModel) : []
  );
  let renderedTableLayout = $derived(
    activeTab.viewMode === 'rendered' ? computeTableLayout(activeTab.mdModel) : []
  );
  let renderedCodeBlockLayout = $derived(
    activeTab.viewMode === 'rendered' ? computeCodeBlockLayout(activeTab.mdModel) : []
  );
  let renderedCodeHighlightMap = $derived(
    activeTab.viewMode === 'rendered'
      ? computeCodeHighlightMap(activeTab.mdModel, renderedCodeBlockLayout)
      : new Map<number, (string | undefined)[]>()
  );
  let renderedHtmlBlockLayout = $derived(
    activeTab.viewMode === 'rendered' ? computeHtmlBlockLayout(activeTab.mdModel) : []
  );

  function isOnRenderedHtmlBlock(rowIdx = nvimState.cursor_row): boolean {
    const tab = tabs[activeTabIndex];
    if (!tab || tab.viewMode !== 'rendered') return false;
    return Boolean(renderedHtmlBlockLayout[rowIdx] && !tab.mdModel[rowIdx]?.revealed);
  }
  let inlineTitle = $derived(
    activeTab.viewMode === 'rendered' && config.showInlineTitle
      ? formatInlineTitle(activeTab.title, activeTab.isStdin)
      : null
  );

  function range(n: number): number[] {
    return Array.from({ length: n }, (_, i) => i);
  }

  let nvimState = $state<NvimState>({
    lines: [],
    cursor_row: 0,
    cursor_col_byte: 0,
    cursor_col_char: 0,
    mode: 'n',
    blocking: false,
    topline: 0,
  });

  let isComposing = $state(false);
  let preeditText = $state('');
  let imeInputEl: HTMLTextAreaElement | undefined = $state();
  let editorPaneEl: HTMLElement | undefined = $state();
  let tabsBarEl: HTMLElement | undefined = $state();
  let lastSyncedViewportLines = 0;
  let pendingPageScrollOffset: number | null = null;
  let toplineSyncedWithDom = false;
  let lastProgrammaticScrollTop: number | null = null;

  function scrollCursorIntoView(preserveOffsetInPane?: number | null) {
    if (isMouseDragging) {
      pendingPageScrollOffset = null;
      return;
    }
    const effectiveOffset =
      preserveOffsetInPane !== undefined ? preserveOffsetInPane : pendingPageScrollOffset;
    pendingPageScrollOffset = null;
    const prevScrollTop = editorPaneEl?.scrollTop ?? 0;
    scrollEditorCursorIntoView(
      editorPaneEl,
      nvimState.cursor_row,
      nvimState.lines.length,
      undefined,
      effectiveOffset
    );
    if (editorPaneEl) {
      if (editorPaneEl.scrollTop !== prevScrollTop) {
        lastProgrammaticScrollTop = editorPaneEl.scrollTop;
        toplineSyncedWithDom = false;
      }
      if (activeTab) {
        activeTab.scrollTop = editorPaneEl.scrollTop;
      }
    }
  }

  async function syncViewportLinesDirect() {
    if (!editorPaneEl || editorPaneEl.clientHeight <= 0) return;
    const linesCount = computeViewportVisibleLines(editorPaneEl.clientHeight, currentFontSize);
    if (linesCount === lastSyncedViewportLines) return;
    lastSyncedViewportLines = linesCount;
    try {
      await invoke<number>('nvim_set_viewport_lines', { visibleLines: linesCount });
    } catch {
      // Ignore if backend session isn't ready
    }
  }

  function syncViewportLines() {
    return enqueueRpc(() => syncViewportLinesDirect());
  }

  function getModeBadgeClass(mode: string): string {
    if (isInsertMode(mode)) return 'mode-i';
    if (isSelectMode(mode)) return 'mode-s';
    if (isVisualMode(mode)) return 'mode-v';
    if (isCmdlineMode(mode)) return 'mode-c';
    return 'mode-n';
  }

  function getModeBadgeLabel(mode: string): string {
    if (isInsertMode(mode)) return msg.insertMode;
    if (isSelectMode(mode)) return msg.selectMode;
    if (isVisualMode(mode)) return msg.visualMode;
    if (isCmdlineMode(mode)) return msg.commandMode;
    return msg.normalMode;
  }

  function handleTabsBarWheel(e: WheelEvent) {
    if (e.ctrlKey || e.metaKey || !tabsBarEl) return;
    if (tabsBarEl.scrollWidth <= tabsBarEl.clientWidth) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && e.deltaY !== 0) {
      e.preventDefault();
      tabsBarEl.scrollLeft += e.deltaY;
    }
  }

  function saveCurrentTabViewportState() {
    const currentTab = tabs[activeTabIndex];
    if (!currentTab) return;
    currentTab.cursorRow = nvimState.cursor_row;
    currentTab.cursorCol = nvimState.cursor_col_char;
    if (editorPaneEl) {
      currentTab.scrollTop = editorPaneEl.scrollTop;
    }
  }

  let rpcQueue = Promise.resolve();
  function enqueueRpc(fn: () => Promise<void>) {
    rpcQueue = rpcQueue.then(fn, fn);
    return rpcQueue;
  }

  let activeVisualSelection = $derived.by<VisualSelection | null>(() => {
    const vk = toVisualKind(nvimState.mode);
    if (!vk || !nvimState.visual_anchor) return null;
    return {
      mode: vk,
      anchor: {
        row: nvimState.visual_anchor.row,
        col: nvimState.visual_anchor.col_char,
      },
      head: {
        row: nvimState.cursor_row,
        col: nvimState.cursor_col_char,
      },
    };
  });

  /**
   * Builds contiguous segments for a line WITHOUT any template whitespace between characters,
   * eliminating the wide letter-spacing bug caused by white-space: pre-wrap.
   */
  function buildLineSegments(lineText: string, rowIdx: number): RenderSegment[] {
    const chars = Array.from(lineText);
    const isActiveRow = rowIdx === nvimState.cursor_row;
    const cursorCol = nvimState.cursor_col_char;
    const isBarCursor = isInsertMode(nvimState.mode) || isSelectMode(nvimState.mode);
    const keymapSel = nvimState.selection;
    const visualSel = activeVisualSelection;
    const modelChars: StyledChar[] | undefined =
      activeTab.viewMode === 'rendered' ? activeTab.mdModel[rowIdx]?.chars : undefined;
    const hlClasses =
      activeTab.viewMode === 'rendered' ? renderedCodeHighlightMap.get(rowIdx) : undefined;

    const segments: RenderSegment[] = [];

    function pushSeg(
      text: string,
      cls: string,
      colStart: number,
      colLen: number,
      isPreedit = false,
      isPlaceholder = false,
      href?: string
    ) {
      if (!text) return;
      const last = segments[segments.length - 1];
      if (
        last &&
        !last.isPreedit &&
        !isPreedit &&
        !last.isPlaceholder &&
        !isPlaceholder &&
        last.cls === cls &&
        last.href === href &&
        last.colStart + last.colLen === colStart
      ) {
        last.text += text;
        last.colLen += colLen;
      } else {
        segments.push({ text, cls, colStart, colLen, isPreedit, isPlaceholder, href });
      }
    }

    for (let colIdx = 0; colIdx <= chars.length; colIdx++) {
      const isCursor = isActiveRow && colIdx === cursorCol;

      if (isCursor && isComposing && preeditText) {
        pushSeg(preeditText, 'preedit', colIdx, 0, true, true);
      }

      if (colIdx < chars.length) {
        const mc = modelChars?.[colIdx];
        const classes: string[] = [];
        if (mc?.b) classes.push('bold-run');
        if (mc?.i) classes.push('italic-run');
        if (mc?.s) classes.push('strike-run');
        if (mc?.code) {
          classes.push('code-run');
          if (!modelChars?.[colIdx - 1]?.code) classes.push('code-run-start');
          if (!modelChars?.[colIdx + 1]?.code) classes.push('code-run-end');
        }
        if (mc?.href) classes.push('link-run');
        if (activeTab.mdModel[rowIdx]?.revealed) classes.push('raw-run');
        const hlCls = hlClasses?.[colIdx];
        if (hlCls) classes.push(hlCls);
        if (keymapSel?.is_select) {
          if (isKeymapCellSelected(keymapSel, rowIdx, colIdx, chars.length)) {
            classes.push('selection-select-run');
          }
        } else if (visualSel) {
          if (isCellSelected(rowIdx, colIdx, chars.length, visualSel)) {
            classes.push('visual-sel');
          }
        } else if (isKeymapCellSelected(keymapSel, rowIdx, colIdx, chars.length)) {
          classes.push('visual-sel');
        }
        if (isCursor) classes.push(isBarCursor ? 'cursor-bar' : 'cursor-block');
        pushSeg(chars[colIdx], classes.join(' '), colIdx, 1, false, false, mc?.href);
      } else if (isCursor) {
        const classes: string[] = [isBarCursor ? 'cursor-bar' : 'cursor-block'];
        if (keymapSel?.is_select) {
          if (chars.length === 0 && isKeymapCellSelected(keymapSel, rowIdx, 0, 0)) {
            classes.push('selection-select-run');
          }
        } else if (
          visualSel
            ? isLineEmptySelected(rowIdx, chars.length, visualSel)
            : chars.length === 0 && isKeymapCellSelected(keymapSel, rowIdx, 0, 0)
        ) {
          classes.push('visual-sel');
        }
        pushSeg('\u00A0', classes.join(' '), colIdx, 0, false, true);
      }
    }

    if (segments.length === 0) {
      let cls = '';
      if (keymapSel?.is_select) {
        if (chars.length === 0 && isKeymapCellSelected(keymapSel, rowIdx, 0, 0)) {
          cls = 'selection-select-run';
        }
      } else if (
        visualSel
          ? isLineEmptySelected(rowIdx, 0, visualSel)
          : chars.length === 0 && isKeymapCellSelected(keymapSel, rowIdx, 0, 0)
      ) {
        cls = 'visual-sel';
      }
      segments.push({
        text: '\u00A0',
        cls,
        colStart: 0,
        colLen: 0,
        isPlaceholder: true,
      });
    }
    return segments;
  }

  function buildTableCellSegments(
    segments: RenderSegment[],
    tableMeta: LineTableMeta,
    rowIdx: number
  ): RenderSegment[][] {
    const cellCount = tableMeta.cells.length;
    const perCell: RenderSegment[][] = Array.from({ length: cellCount }, () => []);
    let cursorPlaced = false;

    for (let c = 0; c < cellCount; c++) {
      const cell = tableMeta.cells[c];
      const out = perCell[c];
      for (const seg of segments) {
        if (seg.colLen === 0) {
          if (seg.colStart >= cell.startCol && seg.colStart <= cell.endCol) {
            // Avoid placing the same zero-length cursor/preedit segment into two adjacent empty cells
            if (cell.startCol === cell.endCol && cursorPlaced) continue;
            out.push(seg);
            if (seg.cls.includes('cursor-block') || seg.cls.includes('cursor-bar')) {
              cursorPlaced = true;
            }
          }
          continue;
        }

        const segEnd = seg.colStart + seg.colLen;
        const ovStart = Math.max(seg.colStart, cell.startCol);
        const ovEnd = Math.min(segEnd, cell.endCol);
        if (ovStart < ovEnd) {
          const text =
            ovStart === seg.colStart && ovEnd === segEnd
              ? seg.text
              : Array.from(seg.text)
                  .slice(ovStart - seg.colStart, ovEnd - seg.colStart)
                  .join('');
          out.push({
            ...seg,
            text,
            colStart: ovStart,
            colLen: ovEnd - ovStart,
          });
          if (seg.cls.includes('cursor-block') || seg.cls.includes('cursor-bar')) {
            cursorPlaced = true;
          }
        }
      }
    }

    // Ensure cursor/preedit remains visible without ever exposing raw `|` pipe characters
    if (rowIdx === nvimState.cursor_row && !cursorPlaced && cellCount > 0) {
      const cursorCol = nvimState.cursor_col_char;
      const cursorSegs = segments.filter(
        (s) => s.isPreedit || s.cls.includes('cursor-block') || s.cls.includes('cursor-bar')
      );
      if (cursorSegs.length > 0) {
        let targetCell = cellCount - 1;
        let prepend = false;
        const firstCell = tableMeta.cells[0];
        const lastCell = tableMeta.cells[cellCount - 1];

        if (cursorCol < firstCell.rawStart) {
          targetCell = 0;
          prepend = true;
        } else if (cursorCol >= lastCell.rawEnd) {
          targetCell = cellCount - 1;
          prepend = false;
        } else {
          let matched = false;
          for (let c = 0; c < cellCount; c++) {
            const cell = tableMeta.cells[c];
            if (cursorCol >= cell.rawStart && cursorCol <= cell.rawEnd) {
              targetCell = c;
              prepend = cursorCol < cell.startCol;
              matched = true;
              break;
            }
            if (cursorCol < cell.rawStart) {
              targetCell = Math.max(0, c - 1);
              prepend = false;
              matched = true;
              break;
            }
          }
          if (!matched) {
            targetCell = cellCount - 1;
            prepend = false;
          }
        }

        const targetCellSpan = tableMeta.cells[targetCell];
        const isEmptyPaddedCell =
          targetCellSpan.startCol === targetCellSpan.endCol &&
          cursorCol >= targetCellSpan.rawStart &&
          cursorCol < targetCellSpan.rawEnd;

        const decorated = cursorSegs.map((s) => {
          if (s.isPreedit) return s;
          if (isEmptyPaddedCell) {
            return {
              ...s,
              text: '\u00A0',
              isPlaceholder: true,
            };
          }
          return {
            ...s,
            text: '\u200B',
            cls: `${s.cls.replace(/\bcursor-block\b/, 'cursor-bar')} table-boundary-cursor`.trim(),
            isPlaceholder: true,
          };
        });

        if (prepend) {
          perCell[targetCell].unshift(...decorated);
        } else {
          perCell[targetCell].push(...decorated);
        }
      }
    }

    return perCell;
  }

  async function loadTabIntoNvim(
    tab: TabDoc,
    row = 0,
    col = 0,
    restoreScrollTop?: number,
    forceReload = false
  ) {
    contextMenu = null;
    returnToInsertAfterVisual = false;
    lastClickPastLineEnd = false;
    const targetLines =
      tab.viewMode === 'rendered'
        ? projectLines(tab.mdModel)
        : serializeMarkdown(tab.mdModel).split('\n');
    const st = await invoke<NvimState>('nvim_switch_tab', {
      tabId: tab.id,
      lines: targetLines,
      cursorRow: row,
      cursorColChar: col,
      forceReload,
    });
    nvimState = st;
    tab.cursorRow = st.cursor_row;
    tab.cursorCol = st.cursor_col_char;
    await tick();
    toplineSyncedWithDom = false;
    if (editorPaneEl && restoreScrollTop !== undefined) {
      editorPaneEl.scrollTop = restoreScrollTop;
      lastProgrammaticScrollTop = editorPaneEl.scrollTop;
    }
    scrollCursorIntoView();
    imeInputEl?.focus();
  }

  async function syncTabBufferInPlace(tab: TabDoc, row = 0, col = 0) {
    contextMenu = null;
    returnToInsertAfterVisual = false;
    lastClickPastLineEnd = false;
    const targetLines =
      tab.viewMode === 'rendered'
        ? projectLines(tab.mdModel)
        : serializeMarkdown(tab.mdModel).split('\n');
    const st = await invoke<NvimState>('nvim_set_buffer', {
      lines: targetLines,
      cursorRow: row,
      cursorColChar: col,
    });
    nvimState = st;
    tab.cursorRow = st.cursor_row;
    tab.cursorCol = st.cursor_col_char;
    await tick();
    toplineSyncedWithDom = false;
    scrollCursorIntoView();
    imeInputEl?.focus();
  }

  async function syncFromNvimState(
    state: NvimState,
    options?: {
      joinUndoOnReparse?: boolean;
      preserveOffsetInPane?: number | null;
      syncTopline?: boolean;
      toplineDirection?: 1 | -1;
    }
  ) {
    const prevRow = nvimState.cursor_row;
    const prevCol = nvimState.cursor_col_char;
    const prevMode = nvimState.mode;
    const prevTopline = nvimState.topline ?? 0;
    const tab = tabs[activeTabIndex];
    const bufferChangedInStep = state.lines.join('\n') !== nvimState.lines.join('\n');
    const pendingLastYank = state.last_yank;
    const pendingExCommand = state.ex_command;

    if (tab.viewMode === 'rendered') {
      let updatedModel = applyProjected(tab.mdModel, state.lines);
      if (!state.blocking) {
        const outcome = reparseCompletedLines(
          updatedModel,
          prevRow,
          prevMode,
          state.cursor_row,
          state.cursor_col_char,
          state.mode
        );
        updatedModel = outcome.model;
        if (outcome.bufferChanged) {
          state = await invoke<NvimState>('nvim_set_buffer', {
            lines: projectLines(updatedModel),
            cursorRow: state.cursor_row,
            cursorColChar: outcome.newCursorCol,
            ...(options?.joinUndoOnReparse ? { joinUndo: true } : {}),
          });
          if (pendingLastYank && !state.last_yank) state.last_yank = pendingLastYank;
          if (pendingExCommand && !state.ex_command) state.ex_command = pendingExCommand;
        }

        // Skip collapsed separator rows, pipe delimiters, and non-visible HTML tag-only rows seamlessly
        if (!updatedModel[state.cursor_row]?.revealed) {
          const tableLayout = computeTableLayout(updatedModel);
          const htmlLayout = computeHtmlBlockLayout(updatedModel);
          let targetRow = state.cursor_row;
          let targetCol = state.cursor_col_char;

          if (tableLayout[targetRow]?.role === 'separator') {
            if (
              state.mode === 'n' ||
              (state.mode.startsWith('i') && !bufferChangedInStep && prevRow !== targetRow)
            ) {
              targetRow = resolveTableSeparatorSkipRow(
                tableLayout,
                prevRow,
                targetRow,
                state.lines.length
              );
            }
          }

          if (htmlLayout[targetRow]) {
            if (state.mode.startsWith('i') || state.mode.startsWith('R')) {
              state = await invoke<NvimState>('nvim_input', { keys: '<Esc>' });
              if (pendingLastYank && !state.last_yank) state.last_yank = pendingLastYank;
              if (pendingExCommand && !state.ex_command) state.ex_command = pendingExCommand;
              targetRow = state.cursor_row;
              targetCol = state.cursor_col_char;
            }
            if (
              state.mode === 'n' ||
              (state.mode.startsWith('i') && !bufferChangedInStep && prevRow !== targetRow)
            ) {
              targetRow = resolveHtmlSkipRow(
                htmlLayout,
                updatedModel,
                prevRow,
                targetRow,
                state.lines.length
              );
            }
          }

          const targetMeta = tableLayout[targetRow];
          if (
            state.mode === 'n' &&
            targetMeta &&
            targetMeta.role !== 'separator' &&
            !updatedModel[targetRow]?.revealed
          ) {
            targetCol = snapTableNormalCursorCol(
              targetMeta.cells,
              prevRow,
              prevCol,
              targetRow,
              targetCol
            );
          }

          if (targetRow !== state.cursor_row || targetCol !== state.cursor_col_char) {
            state = await invoke<NvimState>('nvim_set_cursor', {
              row: targetRow,
              colChar: targetCol,
              exitVisual: false,
            });
            if (pendingLastYank && !state.last_yank) state.last_yank = pendingLastYank;
            if (pendingExCommand && !state.ex_command) state.ex_command = pendingExCommand;
          }
        }
      }
      tab.mdModel = updatedModel;

      // If a yank operation occurred in rendered mode (excluding blackhole "_"), overwrite register with source markdown
      if (state.last_yank && state.last_yank.regname !== '_') {
        const y = state.last_yank;
        const mdLines = extractMarkdownRange(
          tab.mdModel,
          y.start_row,
          y.start_col > 0 ? y.start_col - 1 : 0,
          y.end_row,
          y.end_col > 0 ? y.end_col - 1 : 0,
          y.regtype
        );
        if (mdLines.length > 0) {
          await invoke('nvim_set_register', {
            regname: y.regname,
            lines: mdLines,
            regtype: y.regtype,
          });
        }
      }
    } else {
      tab.mdModel = parseMarkdown(state.lines.join('\n'));
    }

    // If buffer content changed, mark tab as dirty (unsaved)
    if (state.lines.join('\n') !== nvimState.lines.join('\n')) {
      tab.dirty = true;
      scheduleDebouncedAutoSave(tab);
    }

    pendingPageScrollOffset = options?.preserveOffsetInPane ?? null;
    const toplineChanged = state.topline !== undefined && state.topline !== prevTopline;
    const shouldSyncTopline =
      Boolean(options?.syncTopline) ||
      (toplineChanged &&
        state.cursor_row === prevRow &&
        !bufferChangedInStep &&
        !options?.preserveOffsetInPane);
    nvimState = state;
    tab.cursorRow = state.cursor_row;
    tab.cursorCol = state.cursor_col_char;
    await tick();
    if (shouldSyncTopline && state.topline !== undefined && !isMouseDragging) {
      const dir: 1 | -1 =
        options?.toplineDirection ?? (state.topline < prevTopline ? -1 : 1);
      scrollEditorToTopline(
        editorPaneEl,
        state.topline,
        state.cursor_row,
        state.lines.length,
        dir
      );
      if (editorPaneEl) {
        lastProgrammaticScrollTop = editorPaneEl.scrollTop;
        toplineSyncedWithDom = true;
        if (activeTab) {
          activeTab.scrollTop = editorPaneEl.scrollTop;
        }
      }
    } else {
      scrollCursorIntoView(options?.preserveOffsetInPane);
    }

    if (state.ex_command) {
      await executeExCommand(state.ex_command);
    }
  }

  function sendNvimKeys(keys: string) {
    if (isOnRenderedHtmlBlock() && isBlockedKeyOnRenderedHtml(keys, nvimState.mode)) {
      return Promise.resolve();
    }
    return enqueueRpc(async () => {
      const st = await invoke<NvimState>('nvim_input', { keys });
      await syncFromNvimState(st);
    });
  }

  function sendNvimPaste(text: string) {
    if (isOnRenderedHtmlBlock()) return Promise.resolve();
    return enqueueRpc(async () => {
      const st = await invoke<NvimState>('nvim_paste_text', { text });
      await syncFromNvimState(st);
    });
  }

  async function commitImeDirect(): Promise<void> {
    if (isComposing && imeInputEl) {
      const pending = preeditText;
      isComposing = false;
      preeditText = '';
      pendingEnterAfterComposition = false;
      imeInputEl.blur();
      imeInputEl.value = '';
      imeInputEl.focus({ preventScroll: true });
      if (pending && (isInsertMode(nvimState.mode) || isSelectMode(nvimState.mode))) {
        const st = await invoke<NvimState>('nvim_paste_text', { text: pending });
        await syncFromNvimState(st);
      }
    }
  }

  function extractActiveSelectionText(
    sel: VisualSelection | null = activeVisualSelection
  ): {
    text: string;
    lines: string[];
    regtype: VisualKind;
    norm: NormalizedRange;
  } | null {
    if (!sel) return null;
    const norm = normalizeVisualSelection(sel);
    const tab = tabs[activeTabIndex];
    if (!tab) return null;

    if (tab.viewMode === 'rendered') {
      const mdLines = extractMarkdownRange(
        tab.mdModel,
        norm.start.row,
        norm.start.col,
        norm.end.row,
        norm.end.col,
        norm.mode
      );
      return {
        text: mdLines.join('\n'),
        lines: mdLines,
        regtype: norm.mode,
        norm,
      };
    }

    const plain = extractPlainTextRange(nvimState.lines, sel);
    return {
      text: plain,
      lines: plain.split('\n'),
      regtype: norm.mode,
      norm,
    };
  }

  function copySelection() {
    return enqueueRpc(async () => {
      const extracted = extractActiveSelectionText();
      if (!extracted) return;
      await invoke('app_clipboard_write', {
        text: extracted.text,
        selection: 'clipboard',
      }).catch((err) => console.warn('Clipboard write failed:', err));
      await invoke('nvim_set_register', {
        regname: '',
        lines: extracted.lines,
        regtype: extracted.regtype,
      }).catch(() => {});

      const shouldReturnInsert = returnToInsertAfterVisual;
      returnToInsertAfterVisual = false;

      if (isVisualMode(nvimState.mode)) {
        const st = await invoke<NvimState>('nvim_input', { keys: '<Esc>' });
        await syncFromNvimState(st);
      }

      if (shouldReturnInsert) {
        const targetRow = extracted.norm.end.row;
        const targetCol =
          extracted.norm.mode === 'V'
            ? Array.from(nvimState.lines[targetRow] ?? '').length
            : extracted.norm.end.col + 1;
        const stIns = await invoke<NvimState>('nvim_enter_insert_at', {
          row: targetRow,
          colChar: targetCol,
        });
        await syncFromNvimState(stIns);
      }
    });
  }

  function cutSelection() {
    return enqueueRpc(async () => {
      const tab = tabs[activeTabIndex];
      if (!tab || tab.readonly) return;
      const extracted = extractActiveSelectionText();
      if (!extracted) return;

      await invoke('app_clipboard_write', {
        text: extracted.text,
        selection: 'clipboard',
      }).catch((err) => console.warn('Clipboard write failed:', err));

      const shouldReturnInsert = returnToInsertAfterVisual;
      returnToInsertAfterVisual = false;

      const stDel = await invoke<NvimState>('nvim_input', { keys: '"_d' });
      await syncFromNvimState(stDel);

      await invoke('nvim_set_register', {
        regname: '',
        lines: extracted.lines,
        regtype: extracted.regtype,
      }).catch(() => {});

      if (shouldReturnInsert) {
        const stIns = await invoke<NvimState>('nvim_enter_insert_at', {
          row: extracted.norm.start.row,
          colChar: extracted.norm.start.col,
        });
        await syncFromNvimState(stIns);
      }
    });
  }

  function deleteSelection() {
    return enqueueRpc(async () => {
      const tab = tabs[activeTabIndex];
      if (!tab || tab.readonly || !activeVisualSelection) return;
      const norm = normalizeVisualSelection(activeVisualSelection);

      const shouldReturnInsert = returnToInsertAfterVisual;
      returnToInsertAfterVisual = false;

      const stDel = await invoke<NvimState>('nvim_input', { keys: '"_d' });
      await syncFromNvimState(stDel);

      if (shouldReturnInsert) {
        const stIns = await invoke<NvimState>('nvim_enter_insert_at', {
          row: norm.start.row,
          colChar: norm.start.col,
        });
        await syncFromNvimState(stIns);
      }
    });
  }

  async function pasteLiteralTextDirect(
    rawText: string,
    beforeCursorHint?: boolean
  ): Promise<void> {
    const tab = tabs[activeTabIndex];
    if (!tab || tab.readonly) return;

    const text = rawText.replace(/\r\n?/g, '\n');
    if (!text) return;

    const wasInsert =
      isInsertMode(nvimState.mode) || isSelectMode(nvimState.mode) || returnToInsertAfterVisual;
    const norm = activeVisualSelection
      ? normalizeVisualSelection(activeVisualSelection)
      : null;
    const startRow = norm ? norm.start.row : nvimState.cursor_row;
    const beforeCursor =
      beforeCursorHint !== undefined ? beforeCursorHint : !lastClickPastLineEnd;

    returnToInsertAfterVisual = false;
    lastClickPastLineEnd = false;

    const st = await invoke<NvimState>('nvim_paste_at_cursor', {
      text,
      beforeCursor,
    });
    await syncFromNvimState(st, { joinUndoOnReparse: true });

    if (tab.viewMode === 'rendered') {
      const lineCount = text.split('\n').length;
      const endRow = startRow + lineCount - 1;
      const outcome = reparsePastedLines(
        tab.mdModel,
        startRow,
        endRow,
        nvimState.cursor_row,
        nvimState.cursor_col_char,
        nvimState.mode.startsWith('i')
      );
      if (outcome.model !== tab.mdModel) {
        tab.mdModel = outcome.model;
        tab.dirty = true;
        scheduleDebouncedAutoSave(tab);
      }
      if (outcome.bufferChanged) {
        const st2 = await invoke<NvimState>('nvim_set_buffer', {
          lines: projectLines(outcome.model),
          cursorRow: nvimState.cursor_row,
          cursorColChar: outcome.newCursorCol,
          joinUndo: true,
        });
        nvimState = st2;
        tab.cursorRow = st2.cursor_row;
        tab.cursorCol = st2.cursor_col_char;
        await tick();
        scrollCursorIntoView();
      }
    }

    if (wasInsert && !nvimState.mode.startsWith('i')) {
      const curLineLen = Array.from(nvimState.lines[nvimState.cursor_row] ?? '').length;
      const targetCol = curLineLen > 0 ? nvimState.cursor_col_char + 1 : 0;
      const stIns = await invoke<NvimState>('nvim_enter_insert_at', {
        row: nvimState.cursor_row,
        colChar: targetCol,
      });
      await syncFromNvimState(stIns);
    }
  }

  async function pasteFromClipboardDirect(
    source: 'clipboard' | 'primary' = 'clipboard',
    beforeCursorHint?: boolean
  ): Promise<void> {
    const tab = tabs[activeTabIndex];
    if (!tab || tab.readonly || isOnRenderedHtmlBlock()) return;
    await commitImeDirect();
    const raw = await invoke<string>('app_clipboard_read', {
      selection: source,
    }).catch(() => '');
    if (!raw) return;
    await pasteLiteralTextDirect(raw, beforeCursorHint);
  }

  function pasteFromClipboard(
    source: 'clipboard' | 'primary' = 'clipboard',
    beforeCursorHint?: boolean
  ) {
    return enqueueRpc(() => pasteFromClipboardDirect(source, beforeCursorHint));
  }

  function selectAllDocument() {
    return enqueueRpc(async () => {
      await commitImeDirect();
      if (nvimState.mode.startsWith('i')) {
        returnToInsertAfterVisual = true;
      }
      const lastRow = Math.max(0, nvimState.lines.length - 1);
      const st = await invoke<NvimState>('nvim_set_visual_selection', {
        anchorRow: 0,
        anchorColChar: 0,
        headRow: lastRow,
        headColChar: 0,
        visualMode: 'V',
      });
      await syncFromNvimState(st);
    });
  }

  async function switchViewMode(targetMode: 'rendered' | 'code') {
    const tab = tabs[activeTabIndex];
    if (tab.viewMode === targetMode) return;
    const fullMd = serializeMarkdown(tab.mdModel);
    tab.mdModel = parseMarkdown(fullMd);
    tab.viewMode = targetMode;
    await loadTabIntoNvim(tab, nvimState.cursor_row, nvimState.cursor_col_char, undefined, true);
  }

  function toggleSpanStyleUnderCursor(styleKey: 'b' | 'i' | 's' | 'code') {
    const tab = tabs[activeTabIndex];
    if (tab.viewMode !== 'rendered' || isOnRenderedHtmlBlock()) return;
    const row = tab.mdModel[nvimState.cursor_row];
    if (!row || !row.chars[nvimState.cursor_col_char]) return;
    let s = nvimState.cursor_col_char;
    let end = s;
    while (s > 0 && row.chars[s - 1].c !== ' ') s--;
    while (end < row.chars.length && row.chars[end].c !== ' ') end++;
    const targetState = !row.chars[nvimState.cursor_col_char][styleKey];
    for (let k = s; k < end; k++) {
      row.chars[k][styleKey] = targetState;
    }
    row.dirty = true;
    tab.dirty = true;
    scheduleDebouncedAutoSave(tab);
    tab.mdModel = [...tab.mdModel];
  }

  function handleSegmentClick(e: MouseEvent, href?: string) {
    if (!href || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    invoke('app_open_url', { url: href }).catch((err) => console.error('open url failed:', err));
  }

  function openLinkDialog() {
    const tab = tabs[activeTabIndex];
    if (tab.viewMode !== 'rendered' || isOnRenderedHtmlBlock()) return;
    const row = tab.mdModel[nvimState.cursor_row];
    if (!row) return;
    const col = Math.min(nvimState.cursor_col_char, Math.max(0, row.chars.length - 1));
    let s = col;
    let end = col;
    const cur = row.chars[col];
    if (cur?.href) {
      while (s > 0 && row.chars[s - 1].href === cur.href) s--;
      end = col + 1;
      while (end < row.chars.length && row.chars[end].href === cur.href) end++;
    } else if (cur && cur.c !== ' ') {
      while (s > 0 && row.chars[s - 1].c !== ' ') s--;
      end = col + 1;
      while (end < row.chars.length && row.chars[end].c !== ' ') end++;
    } else {
      s = end = Math.min(nvimState.cursor_col_char, row.chars.length);
    }
    linkDialog = {
      row: nvimState.cursor_row,
      start: s,
      end,
      text: row.chars.slice(s, end).map((x) => x.c).join(''),
      url: cur?.href ?? '',
    };
  }

  function closeLinkDialog() {
    linkDialog = null;
    setTimeout(() => imeInputEl?.focus(), 50);
  }

  async function applyLinkDialog() {
    const d = linkDialog;
    if (!d) return;
    const tab = tabs[activeTabIndex];
    const row = tab.mdModel[d.row];
    if (!row) return closeLinkDialog();
    const url = d.url.trim();
    const text = d.text.length ? d.text : url;
    const chars: StyledChar[] = Array.from(text).map((c) => ({
      c, b: false, i: false, s: false, code: false, ...(url ? { href: url } : {}),
    }));
    row.chars.splice(d.start, d.end - d.start, ...chars);
    row.dirty = true;
    tab.dirty = true;
    scheduleDebouncedAutoSave(tab);
    tab.mdModel = [...tab.mdModel];
    linkDialog = null;
    await syncTabBufferInPlace(tab, d.row, Math.min(d.start, Math.max(0, chars.length ? d.start + chars.length - 1 : d.start)));
  }

  function handleHtmlBlockClick(e: MouseEvent) {
    const targetEl = e.target instanceof Element ? e.target : null;
    const anchor = targetEl?.closest('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      handleSegmentClick(e, anchor.getAttribute('href') ?? undefined);
    }
  }

  /** Toggles the current line (or enclosing HTML block) between rendered and raw markdown source (rendered view only). */
  function toggleRevealLine() {
    const tab = tabs[activeTabIndex];
    if (tab.viewMode !== 'rendered') return Promise.resolve();
    return enqueueRpc(async () => {
      const rowIdx = nvimState.cursor_row;
      const row = tab.mdModel[rowIdx];
      if (!row) return;
      const htmlRange = findHtmlBlockRange(tab.mdModel, rowIdx);
      const model = [...tab.mdModel];
      let targetRow = rowIdx;
      let newCol: number;
      if (htmlRange) {
        const isCurrentlyRevealed = Boolean(row.revealed);
        for (let r = htmlRange.startRow; r <= htmlRange.endRow; r++) {
          const line = model[r];
          if (!line) continue;
          model[r] = isCurrentlyRevealed ? parseLine(serializeLine(line)) : revealLine(line);
        }
        if (isCurrentlyRevealed) {
          targetRow = resolveHtmlSkipRow(
            computeHtmlBlockLayout(model),
            model,
            rowIdx,
            rowIdx,
            model.length
          );
        }
        newCol = isCurrentlyRevealed
          ? rawColToRenderedCol(row.chars.map((x) => x.c).join(''), nvimState.cursor_col_char)
          : renderedColToRawCol(row, nvimState.cursor_col_char);
      } else if (row.revealed) {
        model[rowIdx] = parseLine(serializeLine(row));
        newCol = rawColToRenderedCol(row.chars.map((x) => x.c).join(''), nvimState.cursor_col_char);
      } else {
        model[rowIdx] = revealLine(row);
        newCol = renderedColToRawCol(row, nvimState.cursor_col_char);
      }
      tab.mdModel = model;
      nvimState = await invoke<NvimState>('nvim_set_buffer', {
        lines: projectLines(model),
        cursorRow: targetRow,
        cursorColChar: newCol,
      });
      tab.cursorRow = nvimState.cursor_row;
      tab.cursorCol = nvimState.cursor_col_char;
      await tick();
      scrollCursorIntoView();
      imeInputEl?.focus();
    });
  }

  /**
   * Ctrl+M: in Insert mode just toggles raw source for the current line
   * (and exits Insert mode when collapsing an HTML block back to rendered view).
   * Outside Insert mode it first reveals the raw line (if not already) and then enters Insert mode.
   */
  async function revealLineCommand() {
    const tab = tabs[activeTabIndex];
    if (tab.viewMode !== 'rendered') return;
    if (isInsertMode(nvimState.mode)) {
      const wasRevealedHtml = Boolean(
        findHtmlBlockRange(tab.mdModel, nvimState.cursor_row) &&
        tab.mdModel[nvimState.cursor_row]?.revealed
      );
      await toggleRevealLine();
      if (wasRevealedHtml) {
        await sendNvimKeys('<Esc>');
      }
      return;
    }
    if (isVisualMode(nvimState.mode) || isSelectMode(nvimState.mode)) await sendNvimKeys('<Esc>');
    if (!tabs[activeTabIndex].mdModel[nvimState.cursor_row]?.revealed) await toggleRevealLine();
    await sendNvimKeys('i');
  }

  function toggleBoldUnderCursor() {
    toggleSpanStyleUnderCursor('b');
  }

  function toggleItalicUnderCursor() {
    toggleSpanStyleUnderCursor('i');
  }

  function toggleStrikethroughUnderCursor() {
    toggleSpanStyleUnderCursor('s');
  }

  function toggleCodeUnderCursor() {
    toggleSpanStyleUnderCursor('code');
  }

  async function toggleCheckboxOnLine(rowIdx: number) {
    const tab = tabs[activeTabIndex];
    if (isOnRenderedHtmlBlock(rowIdx)) return;
    let line = tab.mdModel[rowIdx];
    if (!line) return;

    let bufferNeedsSync = tab.viewMode === 'code';
    let newCursorCol = nvimState.cursor_col_char;

    // If the user typed `- [ ] ...` in rendered mode and pressed Ctrl+L before leaving the line,
    // reparse the line first so the prefix is extracted properly.
    if (!/^\s*[-*+] \[[ xX]\] $/.test(line.prefix)) {
      const reparsed = parseLine(serializeLine(line));
      if (reparsed.prefix !== line.prefix) {
        const oldLen = line.chars.length;
        const newLen = reparsed.chars.length;
        if (rowIdx === nvimState.cursor_row && oldLen > newLen) {
          newCursorCol = Math.max(0, newCursorCol - (oldLen - newLen));
        }
        line = reparsed;
        tab.mdModel[rowIdx] = line;
        bufferNeedsSync = true;
      }
    }

    if (/^\s*[-*+] \[ \] $/.test(line.prefix)) {
      line.prefix = line.prefix.replace('[ ]', '[x]');
    } else if (/^\s*[-*+] \[[xX]\] $/.test(line.prefix)) {
      line.prefix = line.prefix.replace(/\[[xX]\]/, '[ ]');
    } else if (/^\s*[-*+] $/.test(line.prefix)) {
      line.prefix = line.prefix.replace(/([-*+]) $/, '$1 [ ] ');
    } else if (line.prefix === '') {
      line.prefix = '- [ ] ';
    } else {
      return;
    }

    line.dirty = true;
    tab.dirty = true;
    scheduleDebouncedAutoSave(tab);
    tab.mdModel = [...tab.mdModel];

    if (bufferNeedsSync) {
      await syncTabBufferInPlace(tab, nvimState.cursor_row, newCursorCol);
    }
  }

  async function getNextUntitledName(excludeTabId?: string): Promise<string> {
    try {
      const reservedNames = tabs
        .filter((t) => t.id !== excludeTabId)
        .map((t) => t.title);
      return await invoke<string>('app_next_untitled_name', { reservedNames });
    } catch {
      return `untitled-${tabs.length + 1}.md`;
    }
  }

  async function addNewTab() {
    saveCurrentTabViewportState();
    const idx = tabs.length + 1;
    const nextTitle = await getNextUntitledName();
    tabs.push({
      id: `tab-${Date.now()}`,
      title: nextTitle,
      path: null,
      viewMode: 'rendered',
      mdModel: parseMarkdown(`# 새 문서 ${idx}\n\n내용을 입력하세요.`),
      dirty: false,
      cursorRow: 0,
      cursorCol: 0,
      scrollTop: 0,
    });
    activeTabIndex = tabs.length - 1;
    await loadTabIntoNvim(tabs[activeTabIndex], 0, 0, 0);
  }

  async function selectTab(idx: number) {
    if (idx < 0 || idx >= tabs.length || idx === activeTabIndex) return;
    saveCurrentTabViewportState();
    const currentTab = tabs[activeTabIndex];
    if (currentTab?.dirty) {
      await autoSaveTab(currentTab);
    }
    activeTabIndex = idx;
    const next = tabs[activeTabIndex];
    await loadTabIntoNvim(next, next.cursorRow ?? 0, next.cursorCol ?? 0, next.scrollTop ?? 0);
  }

  async function nextTab() {
    if (tabs.length <= 1) return;
    const nextIdx = (activeTabIndex + 1) % tabs.length;
    await selectTab(nextIdx);
  }

  async function prevTab() {
    if (tabs.length <= 1) return;
    const prevIdx = (activeTabIndex - 1 + tabs.length) % tabs.length;
    await selectTab(prevIdx);
  }

  async function notifyTabWaitCompletion(tab: TabDoc | undefined, aborted = false) {
    if (!tab?.waitToken) return;
    const tok = tab.waitToken;
    tab.waitToken = null;
    try {
      await invoke('app_complete_wait_tab', {
        waitToken: tok,
        content: serializeMarkdown(tab.mdModel),
        aborted,
      });
    } catch (err) {
      console.error('Failed to complete wait tab:', err);
    }
  }

  function resolveEntryCursor(
    mdModel: ProjectedLine[],
    viewMode: 'rendered' | 'code',
    entry: CliFileEntry
  ): { row: number; col: number } {
    const totalLines = Math.max(1, mdModel.length);
    let row = 0;
    let col = entry.target_col && entry.target_col > 0 ? entry.target_col - 1 : 0;

    if (entry.jump_last_line) {
      row = totalLines - 1;
    } else if (entry.target_line && entry.target_line > 0) {
      row = Math.min(entry.target_line - 1, totalLines - 1);
    } else if (entry.search_pattern) {
      const pat = entry.search_pattern;
      const lines =
        viewMode === 'rendered'
          ? projectLines(mdModel)
          : serializeMarkdown(mdModel).split('\n');
      let foundIdx = lines.findIndex((l) => l.includes(pat));
      if (foundIdx < 0) {
        const lowerPat = pat.toLowerCase();
        foundIdx = lines.findIndex((l) => l.toLowerCase().includes(lowerPat));
      }
      if (foundIdx >= 0) {
        row = foundIdx;
        const matchCol = lines[foundIdx].toLowerCase().indexOf(pat.toLowerCase());
        if (matchCol >= 0 && !entry.target_col) {
          col = matchCol;
        }
      }
    }

    return { row: Math.max(0, row), col: Math.max(0, col) };
  }

  async function runStartupCommands(commands: string[]) {
    if (!commands || commands.length === 0) return;
    for (const rawCmd of commands) {
      const cmd = rawCmd.trim();
      if (!cmd) continue;
      if (commandRegistry.get(cmd)) {
        await commandRegistry.execute(cmd, commandContext);
      } else {
        try {
          const st = await invoke<NvimState>('nvim_exec_command', { command: cmd });
          await syncFromNvimState(st);
        } catch (err) {
          console.warn(`Failed to run CLI command "${cmd}":`, err);
        }
      }
    }
  }

  async function openCliEntries(entries: CliFileEntry[], isInitialStartup = false) {
    if (!entries || entries.length === 0) return;

    saveCurrentTabViewportState();

    let firstTargetIdx = -1;
    let firstEntry: CliFileEntry | null = null;
    let replacedTabId: string | null = null;

    for (let i = 0; i < entries.length; i++) {
      const f = entries[i];
      const existingIdx =
        !f.is_stdin && f.path ? tabs.findIndex((t) => t.path === f.path) : -1;

      if (existingIdx >= 0) {
        const existingTab = tabs[existingIdx];
        if (f.view_mode === 'code' || f.view_mode === 'rendered') {
          existingTab.viewMode = f.view_mode;
        }
        if (f.readonly) {
          existingTab.readonly = true;
        }
        if (f.wait_token) {
          existingTab.waitToken = f.wait_token;
        }
        const pos = resolveEntryCursor(existingTab.mdModel, existingTab.viewMode, f);
        existingTab.cursorRow = pos.row;
        existingTab.cursorCol = pos.col;
        if (firstTargetIdx < 0) {
          firstTargetIdx = existingIdx;
          firstEntry = f;
        }
        continue;
      }

      const viewMode: 'rendered' | 'code' =
        f.view_mode === 'code' || f.view_mode === 'rendered'
          ? f.view_mode
          : defaultViewModeForFile(f.path || f.title, Boolean(f.is_stdin));
      const mdModel = parseMarkdown(f.content);
      const pos = resolveEntryCursor(mdModel, viewMode, f);
      const title =
        f.title ||
        (f.path ? f.path.split(/[/\\]/).pop() : null) ||
        (f.is_stdin ? '[stdin]' : `untitled.md`);

      const newTab: TabDoc = {
        id: `tab-cli-${Date.now()}-${i + 1}`,
        title,
        path: f.path,
        viewMode,
        mdModel,
        dirty: false,
        readonly: Boolean(f.readonly),
        isStdin: Boolean(f.is_stdin),
        waitToken: f.wait_token || null,
        lastMtimeMs: f.mtime_ms,
        diskContent: f.content,
        conflictContent: null,
        cursorRow: pos.row,
        cursorCol: pos.col,
        scrollTop: 0,
      };

      const current = tabs[activeTabIndex];
      const canReplaceUntouched =
        (isInitialStartup && i === 0) ||
        (tabs.length === 1 &&
          current &&
          !current.path &&
          !current.isStdin &&
          !current.waitToken &&
          !current.dirty &&
          current.title.startsWith('untitled'));

      if (canReplaceUntouched && i === 0) {
        replacedTabId = tabs[0]?.id ?? null;
        tabs[0] = newTab;
        if (firstTargetIdx < 0) {
          firstTargetIdx = 0;
          firstEntry = f;
        }
      } else {
        tabs.push(newTab);
        if (firstTargetIdx < 0) {
          firstTargetIdx = tabs.length - 1;
          firstEntry = f;
        }
      }
    }

    if (firstTargetIdx >= 0) {
      activeTabIndex = firstTargetIdx;
      const active = tabs[activeTabIndex];
      await loadTabIntoNvim(active, active.cursorRow ?? 0, active.cursorCol ?? 0, 0);
      if (replacedTabId && replacedTabId !== active.id) {
        await invoke('nvim_close_tab', { tabId: replacedTabId }).catch(() => {});
      }
      if (firstEntry && firstEntry.commands && firstEntry.commands.length > 0) {
        await runStartupCommands(firstEntry.commands);
      }
    }
    await refreshRecentFileCommands();
  }

  async function quitAllTabs(force = false, saveBeforeQuit = false, aborted = false) {
    if (isComposing && preeditText && (isInsertMode(nvimState.mode) || isSelectMode(nvimState.mode))) {
      const pending = preeditText;
      isComposing = false;
      preeditText = '';
      await sendNvimPaste(pending);
    }
    for (const tab of tabs) {
      const timer = autoSaveTimers.get(tab.id);
      if (timer) {
        clearTimeout(timer);
        autoSaveTimers.delete(tab.id);
      }
      if (!aborted && (saveBeforeQuit || !force) && tab.dirty && !tab.readonly && !(tab.isStdin && !tab.path)) {
        await autoSaveTab(tab);
      }
      await notifyTabWaitCompletion(tab, aborted);
    }
    setTimeout(() => {
      invoke('app_exit', { code: aborted ? 1 : 0, aborted }).catch(() => {});
    }, 30);
  }

  async function closeActiveTab(force = false, quitAppIfLast = false, aborted = false) {
    const tabToClose = tabs[activeTabIndex];
    if (!force && !aborted && tabToClose?.dirty && !tabToClose.readonly && !(tabToClose.isStdin && !tabToClose.path)) {
      await autoSaveTab(tabToClose);
    }
    const timer = autoSaveTimers.get(tabToClose?.id);
    if (timer) {
      clearTimeout(timer);
      autoSaveTimers.delete(tabToClose.id);
    }

    await notifyTabWaitCompletion(tabToClose, aborted);

    if (tabs.length <= 1) {
      if (quitAppIfLast) {
        setTimeout(() => {
          invoke('app_exit', { code: aborted ? 1 : 0, aborted }).catch(() => {});
        }, 30);
        return;
      }
      // Don't close the last tab when triggered via Ctrl+W; reset it to a clean untitled document instead
      tabs[0].title = await getNextUntitledName(tabs[0].id);
      tabs[0].path = null;
      tabs[0].readonly = false;
      tabs[0].isStdin = false;
      tabs[0].waitToken = null;
      tabs[0].mdModel = parseMarkdown('');
      tabs[0].dirty = false;
      tabs[0].cursorRow = 0;
      tabs[0].cursorCol = 0;
      tabs[0].scrollTop = 0;
      await loadTabIntoNvim(tabs[0], 0, 0, 0, true);
      return;
    }
    const closedTabId = tabToClose?.id;
    tabs.splice(activeTabIndex, 1);
    activeTabIndex = Math.min(activeTabIndex, tabs.length - 1);
    const active = tabs[activeTabIndex];
    await loadTabIntoNvim(active, active.cursorRow ?? 0, active.cursorCol ?? 0, active.scrollTop ?? 0);
    if (closedTabId && closedTabId !== active.id) {
      await invoke('nvim_close_tab', { tabId: closedTabId }).catch(() => {});
    }
  }

  async function executeExCommand(rawCmd: string) {
    const cmd = rawCmd.trim().replace(/^:+/, '').trim();
    if (
      cmd === 'w' ||
      cmd === 'w!' ||
      cmd === 'write' ||
      cmd === 'write!' ||
      cmd.startsWith('w ') ||
      cmd.startsWith('w! ') ||
      cmd.startsWith('write ') ||
      cmd.startsWith('write! ')
    ) {
      const isForce = cmd.startsWith('w!') || cmd.startsWith('write!');
      const argPath = cmd.replace(/^(?:write!?|w!?)\s*/, '').trim();
      await saveFile(argPath || undefined, isForce);
    } else if (cmd === 'cq' || cmd === 'cq!' || cmd === 'cquit' || cmd === 'cquit!') {
      await quitAllTabs(true, false, true);
    } else if (cmd === 'qa!' || cmd === 'qall!') {
      await quitAllTabs(true, false, false);
    } else if (cmd === 'qa' || cmd === 'qall') {
      await quitAllTabs(false, false, false);
    } else if (cmd === 'wqa' || cmd === 'wqa!' || cmd === 'xa' || cmd === 'xa!') {
      await quitAllTabs(cmd.endsWith('!'), true, false);
    } else if (
      cmd === 'q!' ||
      cmd === 'quit!' ||
      cmd === 'bd!' ||
      cmd === 'bdelete!' ||
      cmd === 'bw!' ||
      cmd === 'bwipeout!' ||
      cmd === 'tabc!' ||
      cmd === 'tabclose!' ||
      cmd === 'close!' ||
      cmd === 'clo!'
    ) {
      await closeActiveTab(true, true, false);
    } else if (
      cmd === 'q' ||
      cmd === 'quit' ||
      cmd === 'bd' ||
      cmd === 'bdelete' ||
      cmd === 'bw' ||
      cmd === 'bwipeout' ||
      cmd === 'tabc' ||
      cmd === 'tabclose' ||
      cmd === 'close' ||
      cmd === 'clo'
    ) {
      await closeActiveTab(false, true, false);
    } else if (
      cmd === 'wq' ||
      cmd === 'wq!' ||
      cmd === 'x' ||
      cmd === 'x!' ||
      cmd === 'xit' ||
      cmd === 'xit!' ||
      cmd === 'exit' ||
      cmd === 'exit!'
    ) {
      const isForce = cmd.endsWith('!');
      const ok = await saveFile(undefined, isForce);
      if (ok || isForce) {
        await closeActiveTab(true, true, false);
      }
    } else if (cmd === 'tabnew' || cmd === 'tabe' || cmd === 'tabedit' || cmd === 'enew' || cmd === 'enew!') {
      await addNewTab();
    } else if (cmd === 'bn' || cmd === 'bnext' || cmd === 'tabn' || cmd === 'tabnext') {
      await nextTab();
    } else if (
      cmd === 'bp' ||
      cmd === 'bprev' ||
      cmd === 'bprevious' ||
      cmd === 'tabp' ||
      cmd === 'tabprev' ||
      cmd === 'tabprevious'
    ) {
      await prevTab();
    } else if (
      cmd === 'e' ||
      cmd === 'edit' ||
      cmd === 'e!' ||
      cmd === 'edit!' ||
      cmd.startsWith('e ') ||
      cmd.startsWith('edit ')
    ) {
      const argPath = cmd.replace(/^(?:edit!?|e!?)\s*/, '').trim();
      await openFile(argPath || undefined);
    }
  }

  async function openFile(targetPath?: string) {
    try {
      let filePath = targetPath;
      if (!filePath) {
        const selected = await open({
          multiple: false,
          filters: [{ name: 'Markdown & Text', extensions: ['md', 'markdown', 'txt', 'text'] }],
        });
        if (!selected) return;
        filePath = typeof selected === 'string' ? selected : (selected as any).path;
      }
      if (!filePath) return;

      const res = await invoke<{ path: string; content: string; mtime_ms: number }>('app_read_file', { path: filePath });
      const resolvedPath = res.path;
      const content = res.content;
      const fileName = resolvedPath.split(/[/\\]/).pop() || 'document.md';

      // Check if current tab is an untouched untitled tab
      const current = tabs[activeTabIndex];
      const isCleanUntitled =
        current && !current.path && !current.isStdin && !current.waitToken && !current.dirty && current.title.startsWith('untitled');

      const newDoc: TabDoc = {
        id: `tab-${Date.now()}`,
        title: fileName,
        path: resolvedPath,
        viewMode: defaultViewModeForFile(resolvedPath),
        mdModel: parseMarkdown(content),
        dirty: false,
        lastMtimeMs: res.mtime_ms,
        diskContent: content,
        conflictContent: null,
      };

      const replacedTabId = isCleanUntitled ? current.id : null;
      if (isCleanUntitled) {
        tabs[activeTabIndex] = newDoc;
      } else {
        saveCurrentTabViewportState();
        tabs.push(newDoc);
        activeTabIndex = tabs.length - 1;
      }

      await loadTabIntoNvim(tabs[activeTabIndex], 0, 0, 0);
      if (replacedTabId && replacedTabId !== tabs[activeTabIndex].id) {
        await invoke('nvim_close_tab', { tabId: replacedTabId }).catch(() => {});
      }
      await refreshRecentFileCommands();
    } catch (err) {
      console.error('Failed to open file:', err);
    }
  }

  async function openDroppedFiles(paths: string[]) {
    if (hasBlockingModal() || paths.length === 0) return;

    const notices: string[] = [];
    let lastOpenedIdx = -1;
    let openedAny = false;
    let replacedTabId: string | null = null;

    for (const filePath of paths) {
      if (!filePath) continue;
      const fileName = filePath.split(/[/\\]/).pop() || filePath;

      if (isBinaryImageExtension(filePath)) {
        notices.push(msg.dropIgnoredBinary(fileName));
        continue;
      }

      try {
        const res = await invoke<{ path: string; content: string; mtime_ms: number }>('app_read_file', {
          path: filePath,
        });
        const resolvedPath = res.path;
        const content = res.content;
        const resolvedName = resolvedPath.split(/[/\\]/).pop() || 'document.md';

        const existingIdx = findExistingTabIndexByPath(tabs, resolvedPath);
        if (existingIdx >= 0) {
          if (existingIdx !== activeTabIndex) {
            saveCurrentTabViewportState();
          }
          activeTabIndex = existingIdx;
          lastOpenedIdx = existingIdx;
          openedAny = true;
          continue;
        }

        const current = tabs[activeTabIndex];
        const canReuseCurrent = isUntouchedEmptyUntitledTab(
          current
            ? {
                path: current.path,
                isStdin: current.isStdin,
                waitToken: current.waitToken,
                dirty: current.dirty,
                title: current.title,
                rawText: serializeMarkdown(current.mdModel),
              }
            : undefined
        );

        const newDoc: TabDoc = {
          id: `tab-${Date.now()}-${++tabIdCounter}`,
          title: resolvedName,
          path: resolvedPath,
          viewMode: defaultViewModeForFile(resolvedPath),
          mdModel: parseMarkdown(content),
          dirty: false,
          lastMtimeMs: res.mtime_ms,
          diskContent: content,
          conflictContent: null,
        };

        if (canReuseCurrent && current) {
          if (!replacedTabId) replacedTabId = current.id;
          tabs[activeTabIndex] = newDoc;
        } else {
          saveCurrentTabViewportState();
          tabs.push(newDoc);
          activeTabIndex = tabs.length - 1;
        }

        lastOpenedIdx = activeTabIndex;
        openedAny = true;
      } catch (err) {
        const kind = classifyReadFileError(err);
        if (kind === 'directory') {
          notices.push(msg.dropIgnoredDirectory(fileName));
        } else if (kind === 'binary') {
          notices.push(msg.dropIgnoredBinary(fileName));
        } else {
          notices.push(msg.dropReadError(fileName));
        }
        console.warn('Skipped dropped file:', filePath, err);
      }
    }

    if (openedAny && lastOpenedIdx >= 0) {
      activeTabIndex = lastOpenedIdx;
      await loadTabIntoNvim(tabs[activeTabIndex], 0, 0, 0);
      if (replacedTabId && replacedTabId !== tabs[activeTabIndex].id) {
        await invoke('nvim_close_tab', { tabId: replacedTabId }).catch(() => {});
      }
      await refreshRecentFileCommands();
      imeInputEl?.focus({ preventScroll: true });
    }

    if (notices.length > 0) {
      showNotice(notices[0]);
    }
  }

  async function saveFileAs(): Promise<boolean> {
    const tab = tabs[activeTabIndex];
    try {
      const filePath = await save({
        defaultPath: tab.path || (tab.isStdin ? 'stdin.md' : tab.title) || 'document.md',
        filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }],
      });
      if (!filePath) return false;

      const markdown = serializeMarkdown(tab.mdModel);
      const resolvedPath = await invoke<string>('app_write_file', {
        path: filePath,
        content: markdown,
      });

      tab.path = resolvedPath;
      tab.title = resolvedPath.split(/[/\\]/).pop() || tab.title;
      tab.readonly = false;
      tab.isStdin = false;
      tab.diskContent = markdown;
      tab.conflictContent = null;
      tab.dirty = false;
      if (configFilePath && resolvedPath === configFilePath) {
        applyTomlConfigText(markdown);
        showNotice(
          config.locale === 'ko'
            ? '설정 파일이 적용되었습니다 (config.toml)'
            : 'Configuration reloaded (config.toml)'
        );
      }
      await refreshRecentFileCommands();
      return true;
    } catch (err) {
      console.error('Failed to save file as:', err);
      return false;
    }
  }

  let autoSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();

  function scheduleDebouncedAutoSave(tab: TabDoc) {
    if (tab.readonly || (tab.isStdin && !tab.path)) return;
    const existingTimer = autoSaveTimers.get(tab.id);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }
    const timer = setTimeout(async () => {
      autoSaveTimers.delete(tab.id);
      if (tab.dirty && !tab.conflictContent && !tab.readonly && !(tab.isStdin && !tab.path)) {
        await autoSaveTab(tab);
      }
    }, config.autoSaveDebounceMs || 1500);
    autoSaveTimers.set(tab.id, timer);
  }

  async function autoSaveTab(tab: TabDoc): Promise<boolean> {
    if (!tab.dirty || tab.conflictContent || tab.readonly || (tab.isStdin && !tab.path)) return false;
    const existing = autoSaveTimers.get(tab.id);
    if (existing) {
      clearTimeout(existing);
      autoSaveTimers.delete(tab.id);
    }
    try {
      const markdown = serializeMarkdown(tab.mdModel);
      let savedPath = tab.path;
      if (tab.path) {
        savedPath = await invoke<string>('app_write_file', {
          path: tab.path,
          content: markdown,
        });
      } else {
        savedPath = await invoke<string>('app_save_draft', {
          name: tab.title || 'untitled.md',
          content: markdown,
        });
        tab.path = savedPath;
        tab.title = savedPath.split(/[/\\]/).pop() || tab.title;
      }
      tab.diskContent = markdown;
      tab.dirty = false;
      if (configFilePath && savedPath === configFilePath) {
        applyTomlConfigText(markdown);
      }
      await refreshRecentFileCommands();
      return true;
    } catch (err) {
      console.error(`Autosave failed for ${tab.path || tab.title}:`, err);
      return false;
    }
  }

  async function autoSaveAllDirtyTabs(): Promise<void> {
    for (const tab of tabs) {
      if (tab.dirty && !tab.conflictContent && !tab.readonly && !(tab.isStdin && !tab.path)) {
        await autoSaveTab(tab);
      }
    }
  }

  async function saveFile(targetPath?: string, force = false): Promise<boolean> {
    const tab = tabs[activeTabIndex];
    if (tab.readonly && !force && !targetPath) {
      showNotice('읽기 전용(Read-only) 문서입니다. 강제 저장하려면 :w! 또는 다른 이름으로 저장(Ctrl+Shift+S)을 사용하세요.');
      return false;
    }
    if (tab.isStdin && !tab.path && !targetPath) {
      if (tab.waitToken) {
        tab.dirty = false;
        return true;
      }
      return await saveFileAs();
    }
    try {
      const markdown = serializeMarkdown(tab.mdModel);
      let resolvedPath: string;
      if (targetPath || tab.path) {
        resolvedPath = await invoke<string>('app_write_file', {
          path: targetPath || tab.path,
          content: markdown,
        });
      } else {
        resolvedPath = await invoke<string>('app_save_draft', {
          name: tab.title || 'untitled.md',
          content: markdown,
        });
      }
      tab.path = resolvedPath;
      tab.title = resolvedPath.split(/[/\\]/).pop() || tab.title;
      if (force) tab.readonly = false;
      tab.isStdin = false;
      tab.diskContent = markdown;
      tab.conflictContent = null;
      tab.dirty = false;
      if (configFilePath && resolvedPath === configFilePath) {
        applyTomlConfigText(markdown);
        showNotice(
          config.locale === 'ko'
            ? '설정 파일이 적용되었습니다 (config.toml)'
            : 'Configuration reloaded (config.toml)'
        );
      }
      await refreshRecentFileCommands();
      return true;
    } catch (err) {
      console.error('Failed to save file:', err);
      return false;
    }
  }

  async function checkExternalFileChanges() {
    for (let i = 0; i < tabs.length; i++) {
      const tab = tabs[i];
      if (!tab.path) continue;
      try {
        const res = await invoke<{ path: string; content: string; mtime_ms: number } | null>(
          'app_check_file_modified',
          {
            path: tab.path,
            knownMtimeMs: tab.lastMtimeMs || 0,
          }
        );
        if (!res) continue;
        tab.lastMtimeMs = res.mtime_ms;
        const currentSerialized = serializeMarkdown(tab.mdModel);
        if (res.content === tab.diskContent || res.content === currentSerialized) {
          tab.diskContent = res.content;
          continue;
        }
        // File was modified externally!
        tab.diskContent = res.content;
        if (!tab.dirty) {
          tab.mdModel = parseMarkdown(res.content);
          tab.conflictContent = null;
          if (i === activeTabIndex) {
            await loadTabIntoNvim(tab, nvimState.cursor_row, nvimState.cursor_col_char, undefined, true);
          }
        } else {
          // Conflict: tab has unsaved local edits AND external file changed
          const existing = autoSaveTimers.get(tab.id);
          if (existing) {
            clearTimeout(existing);
            autoSaveTimers.delete(tab.id);
          }
          tab.conflictContent = res.content;
        }
      } catch (err) {
        // Ignore transient stat/read errors
      }
    }
  }

  async function acceptExternalChanges() {
    const tab = tabs[activeTabIndex];
    if (!tab || tab.conflictContent == null) return;
    const existing = autoSaveTimers.get(tab.id);
    if (existing) {
      clearTimeout(existing);
      autoSaveTimers.delete(tab.id);
    }
    const newContent = tab.conflictContent;
    tab.mdModel = parseMarkdown(newContent);
    tab.diskContent = newContent;
    tab.conflictContent = null;
    tab.dirty = false;
    await loadTabIntoNvim(tab, nvimState.cursor_row, nvimState.cursor_col_char, undefined, true);
  }

  async function keepLocalChanges() {
    const tab = tabs[activeTabIndex];
    if (!tab) return;
    tab.conflictContent = null;
    await saveFile();
  }

  async function installCliToPath() {
    try {
      const resultMsg = await invoke<string>('app_install_cli_path');
      showNotice(resultMsg, 6000);
    } catch (err: any) {
      showNotice(`CLI 설치 실패: ${err?.message || String(err)}`, 6000);
    }
  }

  const commandRegistry = createDefaultRegistry({
    toggleViewMode: () => switchViewMode(activeTab.viewMode === 'rendered' ? 'code' : 'rendered'),
    switchViewMode: (m) => switchViewMode(m),
    toggleInlineTitle: () => { config.showInlineTitle = !config.showInlineTitle; },
    toggleToolbar: () => { config.showToolbar = !config.showToolbar; },
    increaseFontSize: () => adjustFontSize(1),
    decreaseFontSize: () => adjustFontSize(-1),
    resetFontSize: () => resetFontSize(),
    toggleBold: () => toggleBoldUnderCursor(),
    toggleItalic: () => toggleItalicUnderCursor(),
    toggleStrikethrough: () => toggleStrikethroughUnderCursor(),
    toggleCode: () => toggleCodeUnderCursor(),
    editLink: () => openLinkDialog(),
    revealLine: () => revealLineCommand(),
    toggleCheckbox: () => toggleCheckboxOnLine(nvimState.cursor_row),
    newTab: () => addNewTab(),
    nextTab: () => nextTab(),
    prevTab: () => prevTab(),
    closeActiveTab: () => closeActiveTab(false, false, false),
    toggleInspector: () => { showInspector = !showInspector; },
    openFile: () => openFile(),
    saveFile: () => saveFile(),
    saveFileAs: () => saveFileAs(),
    openConfig: () => openConfigFile(),
    installCliPath: () => installCliToPath(),
    quitApp: () => quitAllTabs(false, true, false),
    copySelection: () => copySelection(),
    cutSelection: () => cutSelection(),
    pasteClipboard: () => pasteFromClipboard('clipboard'),
    deleteSelection: () => deleteSelection(),
    selectAll: () => selectAllDocument(),
  });

  async function refreshRecentFileCommands() {
    try {
      const recentPaths = await invoke<string[]>('app_get_recent_files');
      commandRegistry.unregisterPrefix('recent.open.');
      recentPaths.forEach((filePath, idx) => {
        const fileName = filePath.split(/[/\\]/).pop() || filePath;
        commandRegistry.register({
          id: `recent.open.${idx + 1}`,
          titleKo: `최근 파일 열기: ${fileName} (${filePath})`,
          titleEn: `Open Recent: ${fileName} (${filePath})`,
          category: 'Editor',
          when: 'always',
          action: () => openFile(filePath),
        });
      });
    } catch (err) {
      // Ignore error
    }
  }

  let commandContext = $derived<CommandContext>({
    activeTab: {
      id: activeTab.id,
      title: activeTab.title,
      viewMode: activeTab.viewMode,
      rawMarkdown: rawMarkdownPreview,
      dirty: activeTab.dirty,
    },
    cursor: {
      row: nvimState.cursor_row,
      col: nvimState.cursor_col_char,
    },
    mode: nvimState.mode,
    tabsCount: tabs.length,
    activeTabIndex,
  });

  let contextMenuItems = $derived.by<ContextMenuItem[]>(() => {
    const hasSelection = Boolean(activeVisualSelection);
    const isReadonly = Boolean(activeTab?.readonly);
    const hasContent = nvimState.lines.length > 1 || (nvimState.lines[0]?.length ?? 0) > 0;
    const states = computeContextMenuItemStates(hasSelection, isReadonly, hasContent);
    const isMac = currentPlatform === 'macos';
    return [
      {
        id: 'cut',
        label: msg.ctxCut,
        shortcut: isMac ? '⌘X' : isVisualMode(nvimState.mode) ? 'Ctrl+X' : 'Ctrl+Shift+X',
        disabled: states.cutDisabled,
      },
      {
        id: 'copy',
        label: msg.ctxCopy,
        shortcut: isMac ? '⌘C' : isVisualMode(nvimState.mode) ? 'Ctrl+C' : 'Ctrl+Shift+C',
        disabled: states.copyDisabled,
      },
      {
        id: 'paste',
        label: msg.ctxPaste,
        shortcut: isMac
          ? '⌘V'
          : isVisualMode(nvimState.mode) || nvimState.mode.startsWith('i')
            ? 'Ctrl+V'
            : 'Ctrl+Shift+V',
        disabled: states.pasteDisabled,
      },
      {
        id: 'delete',
        label: msg.ctxDelete,
        disabled: states.deleteDisabled,
      },
      {
        id: 'selectAll',
        label: msg.ctxSelectAll,
        shortcut: isMac ? '⌘A' : undefined,
        disabled: states.selectAllDisabled,
        separatorBefore: true,
      },
    ];
  });

  function handleContextMenuAction(actionId: ContextMenuActionId) {
    contextMenu = null;
    imeInputEl?.focus({ preventScroll: true });
    if (actionId === 'cut') {
      cutSelection();
    } else if (actionId === 'copy') {
      copySelection();
    } else if (actionId === 'paste') {
      pasteFromClipboard('clipboard');
    } else if (actionId === 'delete') {
      deleteSelection();
    } else if (actionId === 'selectAll') {
      selectAllDocument();
    }
  }

  interface DragSession {
    kind: 'char' | 'word' | 'line';
    startX: number;
    startY: number;
    lastClientX: number;
    lastClientY: number;
    moved: boolean;
    startedInInsert: boolean;
    anchorPos: DocPos;
    anchorWord?: { row: number; start: number; end: number };
    pendingTarget: { anchor: DocPos; head: DocPos; mode: VisualKind } | null;
    inFlight: boolean;
    rafId: number | null;
    onMove: (ev: MouseEvent) => void;
    onUp: (ev: MouseEvent) => void;
  }

  let activeDrag: DragSession | null = null;

  function clampDragPointToPane(
    paneEl: HTMLElement,
    clientX: number,
    clientY: number
  ): { x: number; y: number } {
    const rect = paneEl.getBoundingClientRect();
    return {
      x: Math.max(rect.left + 2, Math.min(rect.right - 2, clientX)),
      y: Math.max(rect.top + 2, Math.min(rect.bottom - 2, clientY)),
    };
  }

  function flushDragSelection() {
    if (!activeDrag || activeDrag.inFlight || !activeDrag.pendingTarget) return;
    const target = activeDrag.pendingTarget;
    activeDrag.pendingTarget = null;
    activeDrag.inFlight = true;
    const session = activeDrag;

    enqueueRpc(async () => {
      try {
        const st = await invoke<NvimState>('nvim_set_visual_selection', {
          anchorRow: target.anchor.row,
          anchorColChar: target.anchor.col,
          headRow: target.head.row,
          headColChar: target.head.col,
          visualMode: target.mode,
        });
        await syncFromNvimState(st);
      } finally {
        session.inFlight = false;
        if (activeDrag === session && session.pendingTarget) {
          flushDragSelection();
        }
      }
    });
  }

  function updateDragTargetAtPoint(clientX: number, clientY: number) {
    if (!activeDrag || !editorPaneEl) return;
    const clamped = clampDragPointToPane(editorPaneEl, clientX, clientY);
    const hit = resolveDocPosFromPoint(
      editorPaneEl,
      clamped.x,
      clamped.y,
      nvimState.lines,
      false
    );

    let target: { anchor: DocPos; head: DocPos; mode: VisualKind };
    if (activeDrag.kind === 'line') {
      const exp = expandLineSelection(activeDrag.anchorPos.row, hit.pos.row);
      target = { anchor: exp.anchor, head: exp.head, mode: 'V' };
    } else if (activeDrag.kind === 'word' && activeDrag.anchorWord) {
      const exp = expandWordSelection(nvimState.lines, activeDrag.anchorWord, hit.pos);
      target = { anchor: exp.anchor, head: exp.head, mode: 'v' };
    } else {
      target = { anchor: activeDrag.anchorPos, head: hit.pos, mode: 'v' };
    }

    activeDrag.pendingTarget = target;
    flushDragSelection();
  }

  function stopDragSession() {
    if (!activeDrag) return;
    if (activeDrag.rafId !== null) {
      cancelAnimationFrame(activeDrag.rafId);
      activeDrag.rafId = null;
    }
    window.removeEventListener('mousemove', activeDrag.onMove, true);
    window.removeEventListener('mouseup', activeDrag.onUp, true);
    activeDrag = null;
    isMouseDragging = false;
  }

  function startDragAutoScrollLoop(session: DragSession) {
    if (session.rafId !== null) return;
    const step = () => {
      if (activeDrag !== session || !editorPaneEl) return;
      const rect = editorPaneEl.getBoundingClientRect();
      const delta = computeDragAutoScrollDelta(session.lastClientY, rect.top, rect.bottom);
      if (delta !== 0) {
        const prevTop = editorPaneEl.scrollTop;
        const maxTop = Math.max(0, editorPaneEl.scrollHeight - editorPaneEl.clientHeight);
        const nextTop = Math.max(0, Math.min(maxTop, prevTop + delta));
        if (nextTop !== prevTop) {
          editorPaneEl.scrollTop = nextTop;
          if (activeTab) activeTab.scrollTop = nextTop;
          if (session.moved) {
            updateDragTargetAtPoint(session.lastClientX, session.lastClientY);
          }
        }
      }
      session.rafId = requestAnimationFrame(step);
    };
    session.rafId = requestAnimationFrame(step);
  }

  function startDragSession(
    kind: 'char' | 'word' | 'line',
    startX: number,
    startY: number,
    startedInInsert: boolean,
    anchorPos: DocPos,
    anchorWord: { row: number; start: number; end: number } | undefined,
    initiallyMoved: boolean,
    initialTarget?: { anchor: DocPos; head: DocPos; mode: VisualKind }
  ) {
    stopDragSession();
    if (initiallyMoved) {
      isMouseDragging = true;
    }

    const session: DragSession = {
      kind,
      startX,
      startY,
      lastClientX: startX,
      lastClientY: startY,
      moved: initiallyMoved,
      startedInInsert,
      anchorPos,
      anchorWord,
      pendingTarget: initialTarget ?? null,
      inFlight: false,
      rafId: null,
      onMove: (ev: MouseEvent) => {
        if (activeDrag !== session) return;
        session.lastClientX = ev.clientX;
        session.lastClientY = ev.clientY;
        if (!session.moved) {
          if (Math.hypot(ev.clientX - session.startX, ev.clientY - session.startY) < 4) {
            return;
          }
          session.moved = true;
          isMouseDragging = true;
          if (session.startedInInsert) {
            returnToInsertAfterVisual = true;
          }
          startDragAutoScrollLoop(session);
        }
        updateDragTargetAtPoint(ev.clientX, ev.clientY);
      },
      onUp: (ev: MouseEvent) => {
        if (activeDrag !== session) return;
        const didSelect = session.moved;
        if (didSelect) {
          session.lastClientX = ev.clientX;
          session.lastClientY = ev.clientY;
          updateDragTargetAtPoint(ev.clientX, ev.clientY);
        }
        const finalPending = didSelect ? session.pendingTarget : null;
        session.pendingTarget = null;
        stopDragSession();
        if (finalPending) {
          enqueueRpc(async () => {
            const st = await invoke<NvimState>('nvim_set_visual_selection', {
              anchorRow: finalPending.anchor.row,
              anchorColChar: finalPending.anchor.col,
              headRow: finalPending.head.row,
              headColChar: finalPending.head.col,
              visualMode: finalPending.mode,
            });
            await syncFromNvimState(st);
          });
        }
        if (currentPlatform === 'linux' && didSelect) {
          enqueueRpc(async () => {
            const extracted = extractActiveSelectionText();
            if (extracted && extracted.text.length > 0) {
              await invoke('app_clipboard_write', {
                text: extracted.text,
                selection: 'primary',
              }).catch(() => {});
            }
          });
        }
        imeInputEl?.focus({ preventScroll: true });
      },
    };

    activeDrag = session;
    window.addEventListener('mousemove', session.onMove, true);
    window.addEventListener('mouseup', session.onUp, true);

    if (initiallyMoved) {
      startDragAutoScrollLoop(session);
      flushDragSelection();
    }
  }

  function handleEditorMouseDown(e: MouseEvent) {
    if (showCommandPalette || linkDialog) return;
    const targetEl = e.target instanceof Element ? e.target : null;
    if (!targetEl || !editorPaneEl) return;
    if (targetEl.closest('.task-checkbox') || targetEl.closest('.inline-title')) return;
    if (targetEl.closest('.html-block-preview summary')) return;
    if ((e.ctrlKey || e.metaKey) && (targetEl.closest('.link-run[data-href]') || targetEl.closest('.html-block-preview a[href]'))) return;

    if (e.button === 1) {
      e.preventDefault();
      contextMenu = null;
      imeInputEl?.focus({ preventScroll: true });
      const clickX = e.clientX;
      const clickY = e.clientY;
      enqueueRpc(async () => {
        await commitImeDirect();
        const allowPastEnd = nvimState.mode.startsWith('i');
        const hit = resolveDocPosFromPoint(
          editorPaneEl!,
          clickX,
          clickY,
          nvimState.lines,
          allowPastEnd
        );
        returnToInsertAfterVisual = false;
        lastClickPastLineEnd = hit.pastLineEnd;
        const st = await invoke<NvimState>('nvim_set_cursor', {
          row: hit.pos.row,
          colChar: hit.pos.col,
          exitVisual: true,
        });
        await syncFromNvimState(st);
        if (!activeTab?.readonly) {
          await pasteFromClipboardDirect('primary', !hit.pastLineEnd);
        }
      });
      return;
    }

    if (e.button !== 0) return;

    e.preventDefault();
    contextMenu = null;
    imeInputEl?.focus({ preventScroll: true });

    const clickX = e.clientX;
    const clickY = e.clientY;
    const shiftKey = e.shiftKey;
    const detail = e.detail;
    const startedInInsert =
      nvimState.mode.startsWith('i') ||
      (isVisualMode(nvimState.mode) && returnToInsertAfterVisual);

    if (shiftKey) {
      const hit = resolveDocPosFromPoint(editorPaneEl, clickX, clickY, nvimState.lines, false);
      const existingSel = activeVisualSelection;
      const anchor: DocPos = existingSel
        ? existingSel.anchor
        : {
            row: nvimState.cursor_row,
            col: Math.min(
              nvimState.cursor_col_char,
              Math.max(0, Array.from(nvimState.lines[nvimState.cursor_row] ?? '').length - 1)
            ),
          };
      const visualMode: VisualKind = existingSel?.mode ?? 'v';
      if (startedInInsert) {
        returnToInsertAfterVisual = true;
      }
      enqueueRpc(async () => {
        await commitImeDirect();
      });
      startDragSession(
        visualMode === 'V' ? 'line' : 'char',
        clickX,
        clickY,
        startedInInsert,
        anchor,
        undefined,
        true,
        { anchor, head: hit.pos, mode: visualMode }
      );
      return;
    }

    if (detail >= 3) {
      const hit = resolveDocPosFromPoint(editorPaneEl, clickX, clickY, nvimState.lines, false);
      if (startedInInsert) {
        returnToInsertAfterVisual = true;
      }
      enqueueRpc(async () => {
        await commitImeDirect();
      });
      startDragSession(
        'line',
        clickX,
        clickY,
        startedInInsert,
        { row: hit.pos.row, col: 0 },
        undefined,
        true,
        {
          anchor: { row: hit.pos.row, col: 0 },
          head: { row: hit.pos.row, col: 0 },
          mode: 'V',
        }
      );
      return;
    }

    if (detail === 2) {
      const hit = resolveDocPosFromPoint(editorPaneEl, clickX, clickY, nvimState.lines, false);
      const lineText = nvimState.lines[hit.pos.row] ?? '';
      const bounds = findWordBoundsAt(lineText, hit.pos.col);
      const anchorWord = { row: hit.pos.row, start: bounds.start, end: bounds.end };
      if (startedInInsert) {
        returnToInsertAfterVisual = true;
      }
      enqueueRpc(async () => {
        await commitImeDirect();
      });
      startDragSession(
        'word',
        clickX,
        clickY,
        startedInInsert,
        { row: hit.pos.row, col: bounds.start },
        anchorWord,
        true,
        {
          anchor: { row: hit.pos.row, col: bounds.start },
          head: { row: hit.pos.row, col: bounds.end },
          mode: 'v',
        }
      );
      return;
    }

    // Single left click: move cursor immediately and stay ready for drag (>= 4px)
    const initialHit = resolveDocPosFromPoint(
      editorPaneEl,
      clickX,
      clickY,
      nvimState.lines,
      nvimState.mode.startsWith('i')
    );
    const lineLen = Array.from(nvimState.lines[initialHit.pos.row] ?? '').length;
    const initialAnchor: DocPos = {
      row: initialHit.pos.row,
      col: lineLen > 0 ? Math.min(initialHit.pos.col, lineLen - 1) : 0,
    };

    returnToInsertAfterVisual = false;
    startDragSession(
      'char',
      clickX,
      clickY,
      startedInInsert,
      initialAnchor,
      undefined,
      false
    );
    const dragAtStart = activeDrag;

    enqueueRpc(async () => {
      await commitImeDirect();
      if (dragAtStart && dragAtStart.moved) return;
      const allowPastEnd = nvimState.mode.startsWith('i');
      const resolved = resolveDocPosFromPoint(
        editorPaneEl!,
        clickX,
        clickY,
        nvimState.lines,
        allowPastEnd
      );
      lastClickPastLineEnd = resolved.pastLineEnd;
      if (activeDrag === dragAtStart && dragAtStart && !dragAtStart.moved) {
        const rLen = Array.from(nvimState.lines[resolved.pos.row] ?? '').length;
        dragAtStart.anchorPos = {
          row: resolved.pos.row,
          col: rLen > 0 ? Math.min(resolved.pos.col, rLen - 1) : 0,
        };
      }
      const st = await invoke<NvimState>('nvim_set_cursor', {
        row: resolved.pos.row,
        colChar: resolved.pos.col,
        exitVisual: true,
      });
      await syncFromNvimState(st);
    });
  }

  function handleEditorContextMenu(e: MouseEvent) {
    if (showCommandPalette || linkDialog) return;
    const targetEl = e.target instanceof Element ? e.target : null;
    if (targetEl?.closest('.inline-title')) return;
    e.preventDefault();
    if (!editorPaneEl) return;
    imeInputEl?.focus({ preventScroll: true });

    const clickX = e.clientX;
    const clickY = e.clientY;
    enqueueRpc(async () => {
      await commitImeDirect();
      const allowPastEnd = nvimState.mode.startsWith('i');
      const hit = resolveDocPosFromPoint(
        editorPaneEl!,
        clickX,
        clickY,
        nvimState.lines,
        allowPastEnd
      );
      const lineLen = Array.from(nvimState.lines[hit.pos.row] ?? '').length;
      const inside = isPointInSelection(hit.pos, lineLen, activeVisualSelection);

      if (!inside) {
        returnToInsertAfterVisual = false;
        lastClickPastLineEnd = hit.pastLineEnd;
        const st = await invoke<NvimState>('nvim_set_cursor', {
          row: hit.pos.row,
          colChar: hit.pos.col,
          exitVisual: true,
        });
        await syncFromNvimState(st);
      }

      contextMenu = { x: clickX, y: clickY };
    });
  }

  function handleTextareaPaste(e: ClipboardEvent) {
    const text = e.clipboardData?.getData('text/plain');
    e.preventDefault();
    if (text && !activeTab?.readonly) {
      enqueueRpc(async () => {
        await commitImeDirect();
        await pasteLiteralTextDirect(text);
      });
    }
  }

  async function handleExecuteCommand(cmd: CommandDefinition) {
    showCommandPalette = false;
    setTimeout(() => imeInputEl?.focus(), 50);
    try {
      await commandRegistry.execute(cmd.id, commandContext);
    } catch (err) {
      console.error('Failed to execute command:', err);
    }
  }

  let pendingEnterAfterComposition = false;
  let suppressedPreeditCommit: string | null = null;

  function handleCompositionStart() {
    suppressedPreeditCommit = null;
    isComposing = true;
    preeditText = '';
  }

  function handleCompositionUpdate(e: CompositionEvent) {
    isComposing = true;
    preeditText = e.data || '';
  }

  function handleCompositionEnd(e: CompositionEvent) {
    const committed = e.data || '';
    const shouldSendEnter = pendingEnterAfterComposition;
    pendingEnterAfterComposition = false;
    isComposing = false;
    preeditText = '';
    if (suppressedPreeditCommit !== null) {
      const expected = suppressedPreeditCommit;
      suppressedPreeditCommit = null;
      if (committed === expected) {
        if (shouldSendEnter) {
          sendNvimKeys('<CR>');
        }
        return;
      }
    }
    if (committed && (isInsertMode(nvimState.mode) || isSelectMode(nvimState.mode))) {
      sendNvimPaste(committed);
    }
    if (shouldSendEnter) {
      sendNvimKeys('<CR>');
    }
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (showCommandPalette || linkDialog) {
      return;
    }

    if (contextMenu) {
      contextMenu = null;
    }

    // Direct check for Ctrl+Shift+P / F1 before anything else
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'P' || e.key === 'p' || e.code === 'KeyP')) {
      e.preventDefault();
      showCommandPalette = true;
      return;
    }
    if (e.key === 'F1') {
      e.preventDefault();
      showCommandPalette = true;
      return;
    }

    const combo = buildKeyComboFromEvent(e);
    if (combo) {
      const target = resolveShortcut(config, combo, nvimState.mode, currentPlatform);
      if (target === 'palette.open') {
        e.preventDefault();
        showCommandPalette = true;
        return;
      }
      if (target && target !== 'nvim') {
        e.preventDefault();
        commandRegistry.execute(target, commandContext).catch((err) => {
          console.error(`Failed to execute shortcut command ${target}:`, err);
        });
        return;
      }
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      pendingEnterAfterComposition = false;
      returnToInsertAfterVisual = false;
      lastClickPastLineEnd = false;
      if (isComposing && imeInputEl) {
        const pending = preeditText;
        isComposing = false;
        preeditText = '';
        if (pending) {
          suppressedPreeditCommit = pending;
          setTimeout(() => {
            if (suppressedPreeditCommit === pending) suppressedPreeditCommit = null;
          }, 100);
        }
        imeInputEl.blur();
        imeInputEl.value = '';
        imeInputEl.focus({ preventScroll: true });
        if (pending && (isInsertMode(nvimState.mode) || isSelectMode(nvimState.mode))) {
          sendNvimPaste(pending);
        }
      }
      sendNvimKeys('<Esc>');
      return;
    }

    // If Enter is pressed while actively composing Hangul, remember to send <CR> right after compositionend
    if (preeditText && (e.key === 'Enter' || e.code === 'Enter')) {
      pendingEnterAfterComposition = true;
      return;
    }

    // Navigation & selection keys (Home, End, PageUp, PageDown, Arrows, Ctrl/Opt/Cmd variants, Shift+Tab)
    const nav = resolveNavigationKey(e, currentPlatform === 'macos' || isMacPlatform());
    if (nav) {
      e.preventDefault();
      if (contextMenu) contextMenu = null;
      lastClickPastLineEnd = false;
      if (isVisualMode(nvimState.mode) && !nav.shift) {
        returnToInsertAfterVisual = false;
      }
      pendingEnterAfterComposition = false;
      let pendingCommit = '';
      if (preeditText && imeInputEl) {
        pendingCommit = preeditText;
        isComposing = false;
        preeditText = '';
        suppressedPreeditCommit = pendingCommit;
        setTimeout(() => {
          if (suppressedPreeditCommit === pendingCommit) suppressedPreeditCommit = null;
        }, 100);
        imeInputEl.blur();
        imeInputEl.value = '';
        imeInputEl.focus({ preventScroll: true });
      } else {
        isComposing = false;
      }

      enqueueRpc(async () => {
        if (pendingCommit && (isInsertMode(nvimState.mode) || isSelectMode(nvimState.mode))) {
          const pasteSt = await invoke<NvimState>('nvim_paste_text', { text: pendingCommit });
          await syncFromNvimState(pasteSt);
        }
        if (nav.isPageMove) {
          await syncViewportLinesDirect();
        }
        const prevOffset = nav.isPageMove ? measureCursorOffsetInPane(editorPaneEl) : null;
        const dispatch = buildNvimNavigationDispatch(nav, nvimState.mode);
        if (dispatch.kind === 'selectCancelMove') {
          const st = await invoke<NvimState>('nvim_select_cancel_and_move', {
            action: dispatch.action,
          });
          await syncFromNvimState(st, { preserveOffsetInPane: prevOffset });
        } else {
          const st = await invoke<NvimState>('nvim_input', { keys: dispatch.keys });
          await syncFromNvimState(st, { preserveOffsetInPane: prevOffset });
        }
      });
      return;
    }

    // In IBus-Hangul on WebKitGTK, Space or Enter when NOT actively composing Hangul
    // can still report keyCode === 229. Never swallow Space/Enter/Backspace/Delete when preeditText is empty!
    if (!preeditText && (e.code === 'Space' || e.key === ' ')) {
      e.preventDefault();
      isComposing = false;
      lastClickPastLineEnd = false;
      if (isVisualMode(nvimState.mode)) returnToInsertAfterVisual = false;
      sendNvimKeys('<Space>');
      return;
    }

    if (!preeditText && (e.key === 'Enter' || e.code === 'Enter')) {
      e.preventDefault();
      isComposing = false;
      lastClickPastLineEnd = false;
      if (isVisualMode(nvimState.mode)) returnToInsertAfterVisual = false;
      sendNvimKeys('<CR>');
      return;
    }

    if (!preeditText && e.key === 'Backspace') {
      e.preventDefault();
      isComposing = false;
      lastClickPastLineEnd = false;
      if (isVisualMode(nvimState.mode)) returnToInsertAfterVisual = false;
      sendNvimKeys('<BS>');
      return;
    }

    if (
      !preeditText &&
      (e.key === 'Delete' ||
        ((e.key === 'Process' || e.key === 'Unidentified') && e.code === 'Delete'))
    ) {
      e.preventDefault();
      isComposing = false;
      sendNvimKeys('<Del>');
      return;
    }

    if (
      isComposing ||
      e.isComposing ||
      e.keyCode === 229 ||
      e.key === 'Process' ||
      e.key === 'Unidentified'
    ) {
      return;
    }

    if (e.key.length === 1 && e.key.charCodeAt(0) > 127) {
      e.preventDefault();
      return;
    }

    // Do not swallow or forward unhandled Cmd/Alt combinations as plain text into Neovim
    if ((e.metaKey || e.altKey) && !e.ctrlKey) {
      return;
    }

    e.preventDefault();
    lastClickPastLineEnd = false;
    if (isVisualMode(nvimState.mode)) {
      returnToInsertAfterVisual = false;
    }

    const specialMap: Record<string, string> = {
      Backspace: '<BS>',
      Enter: '<CR>',
      Tab: '<Tab>',
      ' ': '<Space>',
      ArrowLeft: '<Left>',
      ArrowRight: '<Right>',
      ArrowUp: '<Up>',
      ArrowDown: '<Down>',
      Delete: '<Del>',
      Home: '<Home>',
      End: '<End>',
      PageUp: '<PageUp>',
      PageDown: '<PageDown>',
    };

    if (specialMap[e.key]) {
      sendNvimKeys(specialMap[e.key]);
      return;
    }

    if (e.ctrlKey && e.code.startsWith('Key')) {
      const letter = e.code[3].toLowerCase();
      const isNormalOrVisualViewport =
        !isInsertMode(nvimState.mode) &&
        !isSelectMode(nvimState.mode) &&
        !isCmdlineMode(nvimState.mode);
      if (isNormalOrVisualViewport && (letter === 'e' || letter === 'y')) {
        const dir: 1 | -1 = letter === 'e' ? 1 : -1;
        enqueueRpc(async () => {
          await syncViewportLinesDirect();
          if (!toplineSyncedWithDom) {
            const domTopRow = measureTopVisibleRow(editorPaneEl);
            if (domTopRow !== null && domTopRow !== (nvimState.topline ?? 0)) {
              await invoke<NvimState>('nvim_set_topline', { topline: domTopRow });
            }
          }
          let st = await invoke<NvimState>('nvim_input', { keys: `<C-${letter}>` });
          if (st.topline !== undefined && editorPaneEl) {
            const visibleTop = resolveVisibleToplineRow(
              editorPaneEl,
              st.topline,
              st.lines.length,
              dir
            );
            if (visibleTop !== st.topline) {
              st = await invoke<NvimState>('nvim_set_topline', { topline: visibleTop });
            }
          }
          await syncFromNvimState(st, { syncTopline: true, toplineDirection: dir });
        });
        return;
      }
      const isNormalOrVisualPaging =
        isNormalOrVisualViewport &&
        (letter === 'f' || letter === 'b' || letter === 'd' || letter === 'u');
      if (isNormalOrVisualPaging) {
        const preserveCursorOffset = letter === 'f' || letter === 'b';
        enqueueRpc(async () => {
          await syncViewportLinesDirect();
          const prevOffset = preserveCursorOffset
            ? measureCursorOffsetInPane(editorPaneEl)
            : null;
          const st = await invoke<NvimState>('nvim_input', { keys: `<C-${letter}>` });
          await syncFromNvimState(st, { preserveOffsetInPane: prevOffset });
        });
        return;
      }
      sendNvimKeys(`<C-${letter}>`);
      return;
    }

    if (e.key.length === 1) {
      const k = e.key === '<' ? '<lt>' : e.key;
      sendNvimKeys(k);
    }
  }

  function computeLineClass(
    rowIdx: number,
    prefix: string | undefined,
    viewMode: string,
    cursorRow: number,
    listMeta?: LineListMeta | null,
    tableMeta?: LineTableMeta | null,
    separatorCollapsed = false,
    codeBlockMeta?: LineCodeBlockMeta | null,
    isFenceCollapsed = false
  ): string {
    let cls = 'line';
    if (rowIdx === cursorRow) cls += ' active-line';
    if (viewMode === 'rendered' && codeBlockMeta) {
      cls += ` code-block-line code-block-${codeBlockMeta.role}`;
      if (isFenceCollapsed) cls += ' code-block-fence-collapsed';
      return cls;
    }
    if (viewMode === 'rendered' && tableMeta) {
      cls += ` table-row table-${tableMeta.role}`;
      if (tableMeta.isFirst) cls += ' table-first';
      if (tableMeta.isLast) cls += ' table-last';
      if (tableMeta.role === 'separator' && separatorCollapsed) {
        cls += ' table-separator-collapsed';
      }
      return cls;
    }
    if (viewMode === 'rendered' && prefix) {
      if (isHorizontalRulePrefix(prefix)) {
        cls += ' hr-line';
        return cls;
      }
      if (listMeta) {
        cls += ` list-line ${listMeta.kind === 'task' ? 'task-item' : listMeta.kind}`;
        return cls;
      }
      const trimmed = prefix.trim();
      if (trimmed === '#') cls += ' h1';
      else if (trimmed === '##') cls += ' h2';
      else if (trimmed === '###') cls += ' h3';
      else if (/^#{4,6}$/.test(trimmed)) cls += ' h4';
      else if (isQuotePrefix(prefix)) cls += ' quote';
    }
    return cls;
  }

  function applyTomlConfigText(tomlContent: string) {
    const parsed = parseTomlConfig(tomlContent);
    const mergedConfig: MdvimConfig = {
      ...defaultConfig,
      ...parsed,
      shortcuts: mergeShortcutRules(defaultConfig.shortcuts, parsed.shortcuts),
    };
    mergedConfig.fontSize = normalizeFontSize(mergedConfig.fontSize, defaultConfig.fontSize);
    config = mergedConfig;
    currentFontSize = mergedConfig.fontSize;
  }

  async function openConfigFile() {
    try {
      const path = configFilePath || (await invoke<string>('app_ensure_config_path'));
      configFilePath = path;
      await openFile(path);
    } catch (err) {
      console.error('Failed to open config.toml:', err);
      showNotice(
        config.locale === 'ko'
          ? '설정 파일(config.toml)을 열지 못했습니다.'
          : 'Failed to open config.toml.'
      );
    }
  }

  onMount(async () => {
    try {
      const plat = await invoke<string>('app_get_platform');
      if (plat === 'macos' || plat === 'windows' || plat === 'linux') {
        currentPlatform = plat;
      }
    } catch {
      const navPlat = (typeof navigator !== 'undefined' ? navigator.platform : '').toLowerCase();
      if (navPlat.includes('mac')) currentPlatform = 'macos';
      else if (navPlat.includes('win')) currentPlatform = 'windows';
      else currentPlatform = 'linux';
    }

    // Ensure & load user configuration from ~/.config/mdvim/config.toml
    try {
      configFilePath = await invoke<string>('app_ensure_config_path');
    } catch (err) {
      console.warn('Failed to ensure config.toml path:', err);
    }
    try {
      const tomlContent = await invoke<string | null>('app_load_config');
      if (tomlContent) {
        applyTomlConfigText(tomlContent);
      }
    } catch (err) {
      console.warn('Failed to load user config.toml, using defaults:', err);
    }
    currentFontSize = normalizeFontSize(config.fontSize, defaultConfig.fontSize);

    // Check if files or stdin buffers were passed via CLI arguments (e.g. `mdvim file.md`, `mdvim +42 file.md`, `cat a.md | mdvim -`)
    let loadedCliEntries = false;
    try {
      const cliFiles = await invoke<CliFileEntry[]>('app_get_cli_files');
      if (cliFiles && cliFiles.length > 0) {
        await openCliEntries(cliFiles, true);
        loadedCliEntries = true;
      }
    } catch (err) {
      console.warn('Failed to load CLI file args:', err);
    }

    if (!loadedCliEntries) {
      if (!tabs[0].path && !tabs[0].isStdin) {
        tabs[0].title = await getNextUntitledName(tabs[0].id);
      }
      await loadTabIntoNvim(tabs[0], 0, 0);
      await refreshRecentFileCommands();
    }

    // Listen for external IPC control requests (mdvim ctl & CLI single-instance handoff)
    const unlisten = await listen<{ id: number; method: string; params: any }>('ctl-request', async (event) => {
      const { id, method, params } = event.payload;
      try {
        if (method === 'open-files') {
          const entries: CliFileEntry[] = Array.isArray(params?.entries) ? params.entries : [];
          await openCliEntries(entries, false);
          await invoke('ctl_response', { reqId: id, result: { status: 'ok' } });
        } else if (method === 'list-commands') {
          const list = commandRegistry.list().map((c) => ({
            id: c.id,
            titleKo: c.titleKo,
            titleEn: c.titleEn,
            category: c.category,
            defaultShortcut: c.defaultShortcut,
          }));
          await invoke('ctl_response', { reqId: id, result: { status: 'ok', commands: list } });
        } else if (method === 'exec') {
          const cmdId = typeof params === 'string' ? params : params?.id;
          const args = typeof params === 'object' ? params?.args : undefined;
          const res = await commandRegistry.execute(cmdId, commandContext, args);
          await invoke('ctl_response', { reqId: id, result: { status: 'ok', result: res ?? null } });
        } else if (method === 'send-keys') {
          const keys = typeof params === 'string' ? params : params?.keys || '';
          await sendNvimKeys(keys);
          await invoke('ctl_response', { reqId: id, result: { status: 'ok' } });
        } else if (method === 'insert-text') {
          const text = typeof params === 'string' ? params : params?.text || '';
          await sendNvimPaste(text);
          await invoke('ctl_response', { reqId: id, result: { status: 'ok' } });
        } else {
          await invoke('ctl_response', {
            reqId: id,
            result: { status: 'error', message: `Unknown method: ${method}` },
          });
        }
      } catch (err: any) {
        await invoke('ctl_response', {
          reqId: id,
          result: { status: 'error', message: err?.message || String(err) },
        });
      }
    });

    // Setup window blur listener for auto-save & focus listener for external file changes
    const onWindowBlur = () => {
      stopDragSession();
      if (config.autoSaveOnBlur) {
        autoSaveAllDirtyTabs().catch((err) => console.error('Blur autosave error:', err));
      }
    };
    const onWindowFocus = () => {
      checkExternalFileChanges().catch((err) => console.error('Focus file watch error:', err));
    };
    const onWindowKeyDown = (e: KeyboardEvent) => {
      const combo = buildKeyComboFromEvent(e);
      if (!combo) return;
      const target = resolveShortcut(config, combo, nvimState.mode, currentPlatform);
      if (target === 'app.quit') {
        e.preventDefault();
        e.stopPropagation();
        quitAllTabs(false, true, false);
        return;
      }
      const evTarget = e.target;
      const inOtherInput =
        (evTarget instanceof HTMLInputElement || evTarget instanceof HTMLTextAreaElement) &&
        evTarget !== imeInputEl;
      if (!showCommandPalette && !linkDialog && !inOtherInput && document.activeElement !== imeInputEl) {
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'P' || e.key === 'p' || e.code === 'KeyP')) {
          e.preventDefault();
          e.stopPropagation();
          showCommandPalette = true;
          return;
        }
        if (e.key === 'F1') {
          e.preventDefault();
          e.stopPropagation();
          showCommandPalette = true;
          return;
        }
        if (target === 'palette.open') {
          e.preventDefault();
          e.stopPropagation();
          showCommandPalette = true;
          return;
        }
        if (target && target !== 'nvim') {
          e.preventDefault();
          e.stopPropagation();
          commandRegistry.execute(target, commandContext).catch((err) => {
            console.error(`Failed to execute shortcut command ${target}:`, err);
          });
        }
      }
    };
    const onWindowWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      if (showCommandPalette || linkDialog) return;
      if (!editorPaneEl || !(e.target instanceof Node) || !editorPaneEl.contains(e.target)) {
        return;
      }
      const step = wheelZoomAccumulator.consume(e.deltaY, e.deltaMode, e.timeStamp);
      if (step > 0) {
        adjustFontSize(1);
      } else if (step < 0) {
        adjustFontSize(-1);
      }
    };
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('keydown', onWindowKeyDown, true);
    window.addEventListener('wheel', onWindowWheel, { passive: false });

    // Setup periodic interval autosave (e.g. every 30s)
    let intervalTimer: ReturnType<typeof setInterval> | undefined;
    if (config.autoSaveIntervalMs && config.autoSaveIntervalMs > 0) {
      intervalTimer = setInterval(() => {
        autoSaveAllDirtyTabs().catch((err) => console.error('Interval autosave error:', err));
      }, config.autoSaveIntervalMs);
    }

    // Setup periodic external file modification watcher (every 1.5s)
    const watcherTimer = setInterval(() => {
      checkExternalFileChanges().catch(() => {});
    }, 1500);

    let resizeObserver: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        syncViewportLines();
        scrollActiveTabIntoView(tabsBarEl);
      });
      if (editorPaneEl) resizeObserver.observe(editorPaneEl);
      if (tabsBarEl) resizeObserver.observe(tabsBarEl);
    }
    syncViewportLines();

    let unlistenDragDrop: (() => void) | null = null;
    try {
      unlistenDragDrop = await getCurrentWebview().onDragDropEvent((event) => {
        const payload = event.payload;
        if (payload.type === 'enter' || payload.type === 'over') {
          isFileDragOver = !hasBlockingModal();
        } else if (payload.type === 'leave') {
          isFileDragOver = false;
        } else if (payload.type === 'drop') {
          isFileDragOver = false;
          if (!hasBlockingModal() && payload.paths.length > 0) {
            void openDroppedFiles(payload.paths);
          }
        }
      });
    } catch (err) {
      console.warn('Failed to register native drag-and-drop listener:', err);
    }

    appInitialized = true;

    return () => {
      stopDragSession();
      unlisten();
      unlistenDragDrop?.();
      resizeObserver?.disconnect();
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('keydown', onWindowKeyDown, true);
      window.removeEventListener('wheel', onWindowWheel);
      if (intervalTimer) clearInterval(intervalTimer);
      clearInterval(watcherTimer);
      if (fontSizeToastTimer) {
        clearTimeout(fontSizeToastTimer);
        fontSizeToastTimer = null;
      }
      for (const t of autoSaveTimers.values()) {
        clearTimeout(t);
      }
      autoSaveTimers.clear();
    };
  });

  // Sync Neovim viewport height whenever fontSize or view mode changes
  $effect(() => {
    if (!appInitialized) return;
    void currentFontSize;
    void activeTab.viewMode;
    syncViewportLines();
  });

  // Keep cursor visible inside .editor-pane viewport whenever cursor/mode/view/composition changes
  $effect(() => {
    void nvimState.cursor_row;
    void nvimState.cursor_col_char;
    void nvimState.mode;
    void nvimState.lines.length;
    void activeTab.viewMode;
    void config.showInlineTitle;
    void currentFontSize;
    void isComposing;
    void preeditText;
    scrollCursorIntoView();
  });

  // Keep active tab scrolled into view inside .tabs-bar whenever selection, tabs, or toolbar visibility changes
  $effect(() => {
    void activeTabIndex;
    void tabs.length;
    void activeTab?.id;
    void activeTab?.title;
    void config.showToolbar;
    tick().then(() => scrollActiveTabIntoView(tabsBarEl));
  });

  // Continuously report current state to backend IPC cache
  $effect(() => {
    if (!appInitialized) return;
    const st = {
      activeTab: {
        id: activeTab.id,
        title: activeTab.title,
        path: activeTab.path,
        viewMode: activeTab.viewMode,
        rawMarkdown: rawMarkdownPreview,
        dirty: activeTab.dirty,
        readonly: Boolean(activeTab.readonly),
        isStdin: Boolean(activeTab.isStdin),
        waitToken: activeTab.waitToken ?? null,
      },
      tabs: tabs.map((t) => ({
        id: t.id,
        title: t.title,
        path: t.path,
        viewMode: t.viewMode,
        dirty: t.dirty,
        hasConflict: Boolean(t.conflictContent != null),
        readonly: Boolean(t.readonly),
        isStdin: Boolean(t.isStdin),
        waitToken: t.waitToken ?? null,
        rawMarkdown: serializeMarkdown(t.mdModel),
      })),
      activeTabIndex,
      cursor: {
        row: nvimState.cursor_row,
        col: nvimState.cursor_col_char,
      },
      mode: nvimState.mode,
      blocking: nvimState.blocking,
      fontSize: currentFontSize,
      defaultFontSize: config.fontSize,
      showToolbar: config.showToolbar,
    };
    invoke('ctl_report_state', { stateJson: st }).catch(() => {});
  });
</script>

<div class="app-shell">
  <header class="topbar">
    <div class="tabs-bar" bind:this={tabsBarEl} onwheel={handleTabsBarWheel}>
      {#each tabs as tab, idx (tab.id)}
        <button
          type="button"
          class="tab-btn {idx === activeTabIndex ? 'active' : ''}"
          title={tab.path ?? tab.title}
          onclick={() => selectTab(idx)}
        >
          {tab.title}{tab.readonly ? ' [RO]' : ''}{tab.dirty ? ' •' : ''}
        </button>
      {/each}
      <button type="button" class="tab-add-btn" onclick={addNewTab}>{msg.newTab}</button>
    </div>

    {#if config.showToolbar}
      <div class="view-switcher">
        <button
          class="action-btn"
          onclick={() => openFile()}
          title="파일 열기 (Ctrl+O)"
        >
          📂 {msg.openFile}
        </button>
        <button
          class="action-btn"
          onclick={() => saveFile()}
          title="파일 저장 (Ctrl+S)"
        >
          💾 {msg.saveFile}
        </button>
        <button
          class={activeTab.viewMode === 'rendered' ? 'active' : ''}
          onclick={() => switchViewMode('rendered')}
        >
          {msg.renderedView}
        </button>
        <button
          class={activeTab.viewMode === 'code' ? 'active' : ''}
          onclick={() => switchViewMode('code')}
        >
          {msg.codeView}
        </button>
        <button
          class={showInspector ? 'active' : ''}
          onclick={() => (showInspector = !showInspector)}
          title="실제 마크다운 원본 확인 패널 토글"
        >
          MD 원본 확인
        </button>
        <button
          class="lang-btn"
          onclick={() => (config.locale = config.locale === 'ko' ? 'en' : 'ko')}
        >
          {config.locale.toUpperCase()}
        </button>
        <button
          class="palette-btn"
          onclick={() => (showCommandPalette = true)}
          title="커맨드 팔레트 (Ctrl+Shift+P / F1)"
        >
          ⌨ 커맨드 (Ctrl+Shift+P)
        </button>
      </div>
    {/if}
  </header>

  {#if statusNotice}
    <div class="conflict-banner">
      <span>ℹ {statusNotice}</span>
      <div class="conflict-actions">
        <button class="conflict-btn keep" onclick={() => (statusNotice = null)}>
          닫기
        </button>
      </div>
    </div>
  {/if}

  {#if activeTab.conflictContent != null}
    <div class="conflict-banner">
      <span>⚠ 외부에서 파일이 변경되었습니다 ({activeTab.title}).</span>
      <div class="conflict-actions">
        <button class="conflict-btn reload" onclick={acceptExternalChanges}>
          디스크 내용으로 다시 불러오기
        </button>
        <button class="conflict-btn keep" onclick={keepLocalChanges}>
          내 변경사항 유지 (덮어쓰기)
        </button>
      </div>
    </div>
  {/if}

  <div class="workspace {showInspector ? 'with-inspector' : ''}">
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <main
      bind:this={editorPaneEl}
      class="editor-pane {activeTab.viewMode}"
      style="--editor-font-size: {currentFontSize}px;"
      onmousedown={handleEditorMouseDown}
      oncontextmenu={handleEditorContextMenu}
      onscroll={() => {
        if (contextMenu) contextMenu = null;
        if (activeTab && editorPaneEl) {
          activeTab.scrollTop = editorPaneEl.scrollTop;
          if (
            lastProgrammaticScrollTop === null ||
            Math.abs(editorPaneEl.scrollTop - lastProgrammaticScrollTop) > 1
          ) {
            toplineSyncedWithDom = false;
            lastProgrammaticScrollTop = null;
          }
        }
      }}
    >
      <textarea
        bind:this={imeInputEl}
        class="ime-input"
        autocomplete="off"
        autocorrect="off"
        autocapitalize="off"
        spellcheck="false"
        oncompositionstart={handleCompositionStart}
        oncompositionupdate={handleCompositionUpdate}
        oncompositionend={handleCompositionEnd}
        onkeydown={handleKeyDown}
        onpaste={handleTextareaPaste}
      ></textarea>

      {#if inlineTitle}
        <h1 class="inline-title">{inlineTitle}</h1>
      {/if}

      <div class="lines-container">
        {#each nvimState.lines as lineText, rowIdx}
          {@const modelLine = activeTab.mdModel[rowIdx]}
          {@const htmlMeta = renderedHtmlBlockLayout[rowIdx] ?? null}
          {#if htmlMeta && htmlMeta.role === 'continuation'}
            <div class="line html-block-continuation" data-row={rowIdx}></div>
          {:else if htmlMeta && htmlMeta.role === 'start'}
            {@const isHtmlCursorInside = nvimState.cursor_row >= htmlMeta.startRow && nvimState.cursor_row <= htmlMeta.endRow}
            {@const htmlRelRow = isHtmlCursorInside ? nvimState.cursor_row - htmlMeta.startRow : null}
            {@const htmlBlockLines = htmlMeta.endRow - htmlMeta.startRow + 1}
            {@const htmlRender = renderHtmlBlockWithCursor(htmlMeta.rawHtml, htmlRelRow, nvimState.cursor_col_char, isInsertMode(nvimState.mode))}
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
            <div
              class="line html-block-preview {isHtmlCursorInside ? 'html-block-active' : ''}"
              data-row={rowIdx}
              onclick={handleHtmlBlockClick}
            >
              {#if htmlRender.html.trim().length > 0}
                <div class="html-block-body">{@html htmlRender.html}</div>
              {:else}
                <div class="html-block-comment-placeholder">HTML comment (Ctrl+M)</div>
              {/if}
              {#if isHtmlCursorInside}
                <span class="html-block-badge" aria-hidden="true">{htmlBlockLines > 1 && htmlRelRow !== null ? `HTML ${htmlRelRow + 1}/${htmlBlockLines} · Ctrl+M` : 'HTML · Ctrl+M'}</span>
              {/if}
            </div>
          {:else}
          {@const codeBlockMeta = renderedCodeBlockLayout[rowIdx] ?? null}
          {@const isFenceActive = Boolean(codeBlockMeta && codeBlockMeta.role !== 'body' && rowIdx === nvimState.cursor_row)}
          {@const isFenceCollapsed = Boolean(codeBlockMeta && codeBlockMeta.role !== 'body' && !isFenceActive)}
          {@const listMeta = renderedListLayout[rowIdx] ?? null}
          {@const tableMeta = renderedTableLayout[rowIdx] ?? null}
          {@const separatorCollapsed = Boolean(tableMeta && tableMeta.role === 'separator' && !(rowIdx === nvimState.cursor_row && isInsertMode(nvimState.mode)))}
          {@const isHr = activeTab.viewMode === 'rendered' && !codeBlockMeta && modelLine && isHorizontalRulePrefix(modelLine.prefix) && lineText.length === 0}
          {@const segments = buildLineSegments(lineText, rowIdx)}
          <div
            class={computeLineClass(rowIdx, modelLine?.prefix, activeTab.viewMode, nvimState.cursor_row, listMeta, tableMeta, separatorCollapsed, codeBlockMeta, isFenceCollapsed)}
            data-row={rowIdx}
            style={listMeta ? `--list-depth: ${listMeta.depth};` : tableMeta && tableMeta.role !== 'separator' ? `--table-cols: ${tableMeta.colCount}; --table-template: ${tableMeta.colWeights.map((w) => `minmax(64px, ${w}fr)`).join(' ')};` : undefined}
          >{#if codeBlockMeta && codeBlockMeta.role === 'fence-open' && isFenceCollapsed}{#if codeBlockMeta.lang}<span class="code-block-lang">{codeBlockMeta.lang}</span>{/if}{:else if codeBlockMeta && codeBlockMeta.role === 'fence-close' && isFenceCollapsed}{:else if isHr}<span class="hr-bar {rowIdx === nvimState.cursor_row ? 'hr-active' : ''}"></span>{:else if tableMeta && tableMeta.role !== 'separator'}{@const cellSegmentsList = buildTableCellSegments(segments, tableMeta, rowIdx)}{#each cellSegmentsList as cellSegs, cellIdx}<span class="table-cell align-{tableMeta.alignments[cellIdx] ?? 'left'}" data-cell-idx={cellIdx}>{#if cellSegs.length === 0}<span class="table-cell-empty" data-placeholder="1">{'\u00A0'}</span>{:else}{#each cellSegs as seg}<span class={seg.cls || undefined} data-col-start={seg.colStart} data-col-len={seg.colLen} data-placeholder={seg.isPlaceholder ? '1' : undefined} data-href={seg.href} title={seg.href ? `${seg.href} (Ctrl+클릭: 열기)` : undefined} onclick={seg.href ? (e) => handleSegmentClick(e, seg.href) : undefined}>{seg.text}</span>{/each}{/if}</span>{/each}{:else if tableMeta && tableMeta.role === 'separator'}<span class="table-separator-inner">{#each segments as seg}<span class={seg.cls || undefined} data-col-start={seg.colStart} data-col-len={seg.colLen} data-placeholder={seg.isPlaceholder ? '1' : undefined} data-href={seg.href} title={seg.href ? `${seg.href} (Ctrl+클릭: 열기)` : undefined} onclick={seg.href ? (e) => handleSegmentClick(e, seg.href) : undefined}>{seg.text}</span>{/each}</span>{:else if listMeta}{#each range(listMeta.depth) as guideIdx}<span class="indent-guide" style="--guide-level: {guideIdx};" aria-hidden="true"></span>{/each}{#if listMeta.kind === 'task'}<span class="list-marker task-marker"><input type="checkbox" class="task-checkbox" tabindex="-1" checked={Boolean(listMeta.checked)} onchange={() => toggleCheckboxOnLine(rowIdx)} /></span>{:else if listMeta.kind === 'ol'}<span class="list-marker ol-marker" aria-hidden="true">{listMeta.marker}</span>{:else}<span class="list-marker ul-marker" aria-hidden="true">•</span>{/if}<span class="line-content">{#each segments as seg}<span class={seg.cls || undefined} data-col-start={seg.colStart} data-col-len={seg.colLen} data-placeholder={seg.isPlaceholder ? '1' : undefined} data-href={seg.href} title={seg.href ? `${seg.href} (Ctrl+클릭: 열기)` : undefined} onclick={seg.href ? (e) => handleSegmentClick(e, seg.href) : undefined}>{seg.text}</span>{/each}</span>{:else}{#each segments as seg}<span class={seg.cls || undefined} data-col-start={seg.colStart} data-col-len={seg.colLen} data-placeholder={seg.isPlaceholder ? '1' : undefined} data-href={seg.href} title={seg.href ? `${seg.href} (Ctrl+클릭: 열기)` : undefined} onclick={seg.href ? (e) => handleSegmentClick(e, seg.href) : undefined}>{seg.text}</span>{/each}{/if}</div>
          {/if}
        {/each}
      </div>
    </main>

    {#if showInspector}
      <aside class="inspector-pane">
        <div class="inspector-title">실제 마크다운 원본 (실시간 역변환)</div>
        <pre class="raw-md">{rawMarkdownPreview}</pre>
      </aside>
    {/if}

    {#if fontSizeToast}
      <div class="font-size-toast" role="status" aria-live="polite">{fontSizeToast}</div>
    {/if}
  </div>

  <footer class="statusline">
    <div class="status-left">
      <span class="mode-badge {getModeBadgeClass(nvimState.mode)}">
        {getModeBadgeLabel(nvimState.mode)}
      </span>
      {#if isCmdlineMode(nvimState.mode)}
        {@const cmdChars = Array.from(nvimState.cmdline || '')}
        {@const cmdCursor = Math.max(0, Math.min(cmdChars.length, nvimState.cmdpos_char ?? cmdChars.length))}
        <span class="cmdline-display">:{cmdChars.slice(0, cmdCursor).join('')}<span class="cmdline-cursor"></span>{cmdChars.slice(cmdCursor).join('')}</span>
      {:else}
        <span class="cursor-pos">
          {msg.lineCol(nvimState.cursor_row + 1, nvimState.cursor_col_char + 1)}
        </span>
      {/if}
      {#if nvimState.blocking}
        <span class="waiting-badge">[{msg.waitingKey}]</span>
      {/if}
      {#if isComposing && preeditText}
        <span class="preedit-badge">{msg.composing}: "{preeditText}"</span>
      {/if}
    </div>

    <div class="status-right">
      {#if isCustomFontSize}
        <button
          type="button"
          class="font-size-badge"
          title={msg.fontSizeResetTooltip(config.fontSize)}
          onclick={() => {
            resetFontSize();
            imeInputEl?.focus();
          }}
        >
          {currentFontSize}px
        </button>
        <span>•</span>
      {/if}
      <span>{activeTab.title}{activeTab.readonly ? ' [RO]' : ''}</span>
      <span>•</span>
      <span>{activeTab.viewMode === 'rendered' ? msg.renderedView : msg.codeView}</span>
    </div>
  </footer>

  {#if linkDialog}
    <div class="link-overlay" role="presentation" onmousedown={(e) => { if (e.target === e.currentTarget) closeLinkDialog(); }}>
      <form class="link-dialog" onsubmit={(e) => { e.preventDefault(); applyLinkDialog(); }}>
        <label>텍스트 <input bind:value={linkDialog.text} /></label>
        <!-- svelte-ignore a11y_autofocus -->
        <label>URL <input bind:value={linkDialog.url} placeholder="https://… (비우면 링크 제거)" autofocus onkeydown={(e) => { if (e.key === 'Escape') closeLinkDialog(); }} /></label>
        <div class="link-actions">
          <button type="button" onclick={closeLinkDialog}>취소</button>
          <button type="submit">적용</button>
        </div>
      </form>
    </div>
  {/if}

  {#if contextMenu}
    <ContextMenu
      x={contextMenu.x}
      y={contextMenu.y}
      items={contextMenuItems}
      onSelect={handleContextMenuAction}
      onClose={() => {
        contextMenu = null;
        imeInputEl?.focus({ preventScroll: true });
      }}
    />
  {/if}

  {#if showCommandPalette}
    <CommandPalette
      commands={commandRegistry.list()}
      context={commandContext}
      locale={config.locale}
      onClose={() => {
        showCommandPalette = false;
        setTimeout(() => imeInputEl?.focus(), 50);
      }}
      onExecute={handleExecuteCommand}
    />
  {/if}

  {#if isFileDragOver}
    <div class="file-drop-overlay" role="presentation" aria-hidden="true">
      <div class="file-drop-card">
        <div class="file-drop-title">{msg.dropOverlayTitle}</div>
        <div class="file-drop-hint">{msg.dropOverlayHint}</div>
      </div>
    </div>
  {/if}
</div>

<style>
  .app-shell {
    display: flex;
    flex-direction: column;
    height: 100vh;
    background: var(--bg-primary);
    color: var(--text-primary);
  }
  .topbar {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    justify-content: space-between;
    padding: 6px 12px;
    background: var(--bg-secondary);
    border-bottom: 1px solid var(--border-color);
    gap: 12px;
    min-width: 0;
  }
  .tabs-bar {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: 4px;
    flex: 1 1 auto;
    min-width: 0;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
    scroll-padding-inline: 16px;
  }
  @supports not (scrollbar-width: none) {
    .tabs-bar::-webkit-scrollbar {
      display: none;
      width: 0;
      height: 0;
    }
  }
  .tab-btn,
  .tab-add-btn,
  .view-switcher button {
    background: #ffffff;
    color: var(--text-primary);
    border: 1px solid #d4d4d8;
    border-radius: 6px;
    padding: 5px 10px;
    font-size: 12px;
    font-weight: 600;
    line-height: 1.2;
    white-space: nowrap;
    flex-shrink: 0;
    outline-offset: -2px;
    cursor: pointer;
  }
  .tab-btn {
    max-width: 220px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tab-btn.active,
  .view-switcher button.active {
    background: var(--accent-color);
    color: #ffffff;
    border-color: var(--accent-hover);
  }
  .view-switcher {
    display: flex;
    flex-wrap: nowrap;
    flex-shrink: 0;
    align-items: center;
    gap: 6px;
  }
  .palette-btn {
    background: #f1f5f9;
    border-color: #cbd5e1;
    font-weight: 600;
    color: #334155;
  }
  .palette-btn:hover {
    background: #e2e8f0;
    color: #0f172a;
  }
  .workspace {
    position: relative;
    flex: 1;
    display: grid;
    grid-template-columns: 1fr;
    min-height: 0;
  }
  .workspace.with-inspector {
    grid-template-columns: 1fr 340px;
  }
  .editor-pane {
    padding: 24px 36px;
    overflow-y: auto;
    cursor: text;
    position: relative;
  }
  .inspector-pane {
    border-left: 1px solid var(--border-color);
    background: #fafafa;
    padding: 12px;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .inspector-title {
    font-size: 11px;
    font-weight: 700;
    color: var(--text-secondary);
    text-transform: uppercase;
    margin-bottom: 8px;
  }
  .raw-md {
    margin: 0;
    flex: 1;
    font-family: 'D2Coding ligature', 'D2Coding', 'JetBrains Mono', monospace;
    font-size: 12px;
    line-height: 1.5;
    color: #15803d;
    background: #ffffff;
    border: 1px solid var(--border-color);
    border-radius: 6px;
    padding: 10px;
    white-space: pre-wrap;
    tab-size: 4;
    overflow-y: auto;
  }
  .ime-input {
    position: fixed;
    top: 0;
    left: 0;
    opacity: 0;
    pointer-events: none;
    width: 4px;
    height: 16px;
    z-index: -1;
  }
  .inline-title {
    margin: 0 0 0.5em 0;
    padding: 0 6px;
    font-family: 'D2Coding ligature', 'D2Coding', 'JetBrains Mono', monospace;
    font-size: calc(var(--editor-font-size, 13px) * 28 / 15);
    font-weight: 700;
    line-height: 1.2;
    color: var(--text-primary);
    letter-spacing: -0.01em;
    word-break: break-word;
    user-select: text;
  }
  .lines-container {
    user-select: none;
    -webkit-user-select: none;
  }
  .line {
    min-height: 1.5em;
    line-height: 1.5;
    white-space: pre-wrap;
    word-break: break-all;
    tab-size: 4;
    padding: 0 6px;
    border-radius: 4px;
    font-family: 'D2Coding ligature', 'D2Coding', 'JetBrains Mono', monospace;
    font-size: var(--editor-font-size, 13px);
    letter-spacing: normal;
  }
  .line.active-line {
    background: #f4f4f5;
  }
  .rendered .line.h1 {
    font-size: calc(var(--editor-font-size, 13px) * 24 / 15);
    font-weight: 700;
    color: #1d4ed8;
    border-bottom: 1px solid var(--border-color);
    padding-bottom: 4px;
    margin-bottom: 6px;
  }
  .rendered .line.h2 {
    font-size: calc(var(--editor-font-size, 13px) * 20 / 15);
    font-weight: 700;
    color: #1e40af;
  }
  .rendered .line.h3 {
    font-size: calc(var(--editor-font-size, 13px) * 17 / 15);
    font-weight: 700;
    color: #1e3a8a;
  }
  .rendered .line.list-line {
    position: relative;
    display: flex;
    align-items: flex-start;
    white-space: normal;
    padding-left: calc(6px + 14px + var(--list-depth, 0) * var(--editor-font-size, 13px) * 1.6);
  }
  .rendered .line.list-line .line-content {
    flex: 1;
    min-width: 0;
    white-space: pre-wrap;
    word-break: break-all;
  }
  .indent-guide {
    position: absolute;
    top: 0;
    bottom: 0;
    left: calc(6px + 14px + var(--guide-level, 0) * var(--editor-font-size, 13px) * 1.6 + var(--editor-font-size, 13px) * 0.6);
    width: 1px;
    background: #e4e4e7;
    pointer-events: none;
  }
  .list-marker {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    height: 1.5em;
    margin-right: 4px;
    user-select: none;
  }
  .list-marker.ul-marker,
  .list-marker.task-marker {
    width: 1.2em;
  }
  .list-marker.ul-marker {
    color: var(--accent-color);
    font-weight: 700;
    font-size: calc(var(--editor-font-size, 13px) * 16 / 15);
  }
  .list-marker.ol-marker {
    min-width: 1.2em;
    justify-content: flex-end;
    padding-right: 2px;
    color: var(--text-secondary);
    font-weight: 600;
    font-size: 0.92em;
  }
  .rendered .line.quote {
    border-left: 3px solid #93c5fd;
    padding-left: 12px;
    border-radius: 0;
    color: #475569;
  }
  .rendered .line.code-block-line {
    background: #f6f6f4;
    border-left: 1px solid #e5e5e0;
    border-right: 1px solid #e5e5e0;
    border-radius: 0;
    padding: 0 14px;
  }
  .rendered .line.code-block-line.active-line {
    background: #ecece8;
  }
  .rendered .line.code-block-fence-open {
    margin-top: 0.5em;
    border-top: 1px solid #e5e5e0;
    border-top-left-radius: 6px;
    border-top-right-radius: 6px;
    color: #64748b;
  }
  .rendered .line.code-block-fence-open.code-block-fence-collapsed {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    min-height: 10px;
    padding: 4px 12px 2px 14px;
  }
  .code-block-lang {
    font-size: 0.85em;
    color: #64748b;
    user-select: none;
  }
  .rendered .line.code-block-fence-close {
    margin-bottom: 0.5em;
    border-bottom: 1px solid #e5e5e0;
    border-bottom-left-radius: 6px;
    border-bottom-right-radius: 6px;
    color: #64748b;
  }
  .rendered .line.code-block-fence-close.code-block-fence-collapsed {
    min-height: 10px;
    height: 10px;
    padding: 0;
    overflow: hidden;
  }
  .rendered .line.code-block-line :global(.hljs-comment),
  .rendered .line.code-block-line :global(.hljs-quote) {
    color: #8b949e;
    font-style: italic;
  }
  .rendered .line.code-block-line :global(.hljs-keyword),
  .rendered .line.code-block-line :global(.hljs-selector-tag),
  .rendered .line.code-block-line :global(.hljs-type) {
    color: #cf222e;
  }
  .rendered .line.code-block-line :global(.hljs-built_in),
  .rendered .line.code-block-line :global(.hljs-title),
  .rendered .line.code-block-line :global(.hljs-section) {
    color: #b45309;
  }
  .rendered .line.code-block-line :global(.hljs-string),
  .rendered .line.code-block-line :global(.hljs-regexp),
  .rendered .line.code-block-line :global(.hljs-addition) {
    color: #0a3069;
  }
  .rendered .line.code-block-line :global(.hljs-number),
  .rendered .line.code-block-line :global(.hljs-literal),
  .rendered .line.code-block-line :global(.hljs-variable),
  .rendered .line.code-block-line :global(.hljs-template-variable),
  .rendered .line.code-block-line :global(.hljs-attr),
  .rendered .line.code-block-line :global(.hljs-attribute) {
    color: #0550ae;
  }
  .rendered .line.code-block-line :global(.hljs-symbol),
  .rendered .line.code-block-line :global(.hljs-bullet),
  .rendered .line.code-block-line :global(.hljs-link),
  .rendered .line.code-block-line :global(.hljs-meta) {
    color: #6639ba;
  }
  .rendered .line.code-block-line :global(.hljs-deletion) {
    color: #82071e;
  }
  .rendered .line.hr-line {
    display: flex;
    align-items: center;
    min-height: 1.5em;
    padding: 4px 6px;
  }
  .hr-bar {
    display: block;
    width: 100%;
    height: 2px;
    background: #cbd5e1;
    border-radius: 2px;
  }
  .hr-bar.hr-active {
    background: var(--accent-color);
    height: 3px;
  }
  .rendered .line.table-row {
    display: grid;
    grid-template-columns: var(--table-template, repeat(var(--table-cols, 1), minmax(64px, 1fr)));
    padding: 0;
    margin: 0;
    border-radius: 0;
    border-left: 1px solid #d0d7de;
    border-right: 1px solid #d0d7de;
    border-bottom: 1px solid #d0d7de;
    background: #ffffff;
  }
  .rendered .line.table-row.table-first {
    margin-top: 0.6em;
    border-top: 1px solid #d0d7de;
    border-top-left-radius: 6px;
    border-top-right-radius: 6px;
    overflow: hidden;
  }
  .rendered .line.table-row.table-last {
    margin-bottom: 0.6em;
    border-bottom-left-radius: 6px;
    border-bottom-right-radius: 6px;
    overflow: hidden;
  }
  .rendered .line.table-row.table-header {
    background: #f6f8fa;
    font-weight: 600;
  }
  .rendered .line.table-row.active-line {
    background: #f0f7ff;
  }
  .rendered .line.table-row.table-header.active-line {
    background: #e8f1fc;
  }
  .rendered .line.table-row.table-separator-collapsed {
    display: block;
    height: 0;
    min-height: 0;
    overflow: hidden;
    border: none;
    padding: 0;
    margin: 0;
    line-height: 0;
  }
  .rendered .line.table-row.table-separator:not(.table-separator-collapsed) {
    display: block;
    padding: 2px 10px;
    background: #fffbeb;
    font-family: 'D2Coding ligature', 'D2Coding', 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.85em;
    color: #64748b;
    border-left: 1px solid #d0d7de;
    border-right: 1px solid #d0d7de;
    border-bottom: 1px solid #d0d7de;
  }
  .rendered .table-separator-inner {
    display: inline;
  }
  .rendered .table-cell {
    display: block;
    padding: 6px 10px;
    border-right: 1px solid #d0d7de;
    min-width: 0;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
    line-height: 1.5;
  }
  .rendered .table-cell:last-child {
    border-right: none;
  }
  .rendered .table-cell.align-left {
    text-align: left;
  }
  .rendered .table-cell.align-center {
    text-align: center;
  }
  .rendered .table-cell.align-right {
    text-align: right;
  }
  .rendered .table-cell-empty {
    user-select: none;
  }
  .rendered .table-boundary-cursor {
    display: inline-block;
    width: 0;
    overflow: visible;
    vertical-align: baseline;
  }
  .task-checkbox {
    width: 0.95em;
    height: 0.95em;
    margin: 0;
    cursor: pointer;
    accent-color: var(--accent-color);
  }
  .bold-run {
    font-weight: 700;
    color: var(--bold-color);
    background: var(--bold-bg);
  }
  .italic-run {
    font-style: italic;
    color: #4338ca;
  }
  .strike-run {
    text-decoration: line-through;
    color: #64748b;
  }
  .raw-run {
    font-family: 'D2Coding ligature', 'D2Coding', 'JetBrains Mono', monospace;
    background: #fef9c3;
    color: #713f12;
  }
  .link-run {
    color: #2563eb;
    text-decoration: underline;
    cursor: pointer;
  }
  .html-block-continuation {
    display: none;
  }
  .html-block-preview {
    position: relative;
    white-space: normal;
    border-radius: 6px;
    padding: 4px 8px;
    transition: background-color 120ms ease, outline-color 120ms ease;
    outline: 1px solid transparent;
  }
  .html-block-preview.html-block-active {
    background: rgba(37, 99, 235, 0.05);
    outline-color: rgba(37, 99, 235, 0.35);
  }
  .html-block-body :global(.html-cursor-char.cursor-block) {
    background: var(--cursor-block-bg, #2563eb);
    color: var(--cursor-block-fg, #ffffff);
    border-radius: 2px;
    text-decoration: none;
  }
  .html-block-body :global(.html-cursor-char.cursor-bar) {
    border-left: 2px solid var(--cursor-bar-color, #2563eb);
    margin-left: -1px;
  }
  .html-block-badge {
    position: absolute;
    top: 2px;
    right: 6px;
    font-family: 'D2Coding ligature', 'D2Coding', 'JetBrains Mono', monospace;
    font-size: 11px;
    line-height: 1.4;
    padding: 1px 6px;
    border-radius: 4px;
    background: rgba(37, 99, 235, 0.12);
    color: #1d4ed8;
    pointer-events: none;
    user-select: none;
  }
  .html-block-comment-placeholder {
    font-family: 'D2Coding ligature', 'D2Coding', 'JetBrains Mono', monospace;
    font-size: 0.85em;
    color: #94a3b8;
    font-style: italic;
  }
  .html-block-body :global(p) {
    margin: 0.25em 0;
  }
  .html-block-body :global([align="center"]) {
    text-align: center;
  }
  .html-block-body :global([align="right"]) {
    text-align: right;
  }
  .html-block-body :global([align="left"]) {
    text-align: left;
  }
  .html-block-body :global(a) {
    color: #2563eb;
    text-decoration: underline;
    cursor: pointer;
  }
  .html-block-body :global(strong),
  .html-block-body :global(b) {
    font-weight: 700;
  }
  .html-block-body :global(code) {
    font-family: 'D2Coding ligature', 'D2Coding', 'JetBrains Mono', monospace;
    background: rgba(148, 163, 184, 0.18);
    padding: 0.1em 0.35em;
    border-radius: 4px;
    font-size: 0.9em;
  }
  .html-block-body :global(kbd) {
    font-family: 'D2Coding ligature', 'D2Coding', 'JetBrains Mono', monospace;
    font-size: 0.85em;
    padding: 1px 5px;
    border: 1px solid #cbd5e1;
    border-radius: 4px;
    background: #f8fafc;
  }
  .html-block-body :global(details) {
    margin: 0.25em 0;
    padding: 4px 8px;
    border: 1px solid #e2e8f0;
    border-radius: 6px;
  }
  .html-block-body :global(summary) {
    cursor: pointer;
    font-weight: 600;
  }
  .html-block-body :global(img) {
    max-width: 100%;
    height: auto;
    vertical-align: middle;
  }
  .html-block-body :global(table) {
    border-collapse: collapse;
    margin: 0.35em 0;
  }
  .html-block-body :global(th),
  .html-block-body :global(td) {
    border: 1px solid #cbd5e1;
    padding: 4px 10px;
  }
  .link-overlay {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.3);
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 15vh;
    z-index: 1000;
  }
  .link-dialog {
    background: var(--bg-primary, #fff);
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    padding: 16px;
    width: 420px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.25);
  }
  .link-dialog label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 0.85em;
  }
  .link-dialog input {
    padding: 6px 8px;
    border: 1px solid #cbd5e1;
    border-radius: 4px;
    font-size: 1em;
  }
  .link-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .code-run {
    font-family: 'D2Coding ligature', 'D2Coding', 'JetBrains Mono', monospace;
    background: #f1f5f9;
    color: #be123c;
    padding: 1px 0;
    border-radius: 0;
    font-size: 0.92em;
  }
  .code-run-start {
    padding-left: 4px;
    border-top-left-radius: 4px;
    border-bottom-left-radius: 4px;
  }
  .code-run-end {
    padding-right: 4px;
    border-top-right-radius: 4px;
    border-bottom-right-radius: 4px;
  }
  .visual-sel,
  .selection-run {
    background: var(--selection-bg);
    border-radius: 2px;
  }
  .selection-select-run {
    background: var(--selection-select-bg);
    border-radius: 2px;
  }
  .cursor-block {
    background: var(--cursor-block-bg);
    color: var(--cursor-block-fg);
    border-radius: 2px;
  }
  .cursor-bar {
    border-left: 2px solid var(--cursor-bar-color);
    margin-left: -1px;
  }
  .preedit {
    background: var(--preedit-bg);
    color: var(--preedit-fg);
    border-bottom: 2px dashed var(--preedit-border);
    padding: 0 2px;
    border-radius: 2px;
  }
  .statusline {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 14px;
    background: var(--bg-secondary);
    border-top: 1px solid var(--border-color);
    font-family: monospace;
    font-size: 12px;
    color: var(--text-secondary);
  }
  .status-left,
  .status-right {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .font-size-badge {
    background: #dbeafe;
    color: #1d4ed8;
    border: 1px solid #93c5fd;
    border-radius: 4px;
    padding: 1px 6px;
    font-family: inherit;
    font-size: 11px;
    font-weight: 700;
    line-height: 1.4;
    cursor: pointer;
  }
  .font-size-badge:hover {
    background: #bfdbfe;
    border-color: #60a5fa;
  }
  .font-size-toast {
    position: absolute;
    right: 18px;
    bottom: 14px;
    z-index: 50;
    pointer-events: none;
    background: rgba(24, 24, 27, 0.88);
    color: #ffffff;
    font-size: 12px;
    font-weight: 600;
    padding: 6px 12px;
    border-radius: 999px;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.18);
    backdrop-filter: blur(4px);
  }
  .mode-badge {
    padding: 2px 8px;
    border-radius: 4px;
    font-weight: 700;
    color: #ffffff;
  }
  .mode-n {
    background: #2563eb;
  }
  .mode-i {
    background: #ea580c;
  }
  .mode-v {
    background: #9333ea;
  }
  .mode-s {
    background: #d97706;
  }
  .mode-c {
    background: #059669;
  }
  .cmdline-display {
    font-weight: 700;
    color: #0f172a;
    background: #e2e8f0;
    padding: 2px 6px;
    border-radius: 4px;
    font-family: 'D2Coding ligature', 'D2Coding', 'JetBrains Mono', monospace;
    white-space: pre;
  }
  .cmdline-cursor {
    display: inline-block;
    width: 2px;
    height: 1.1em;
    background: #0f172a;
    vertical-align: text-bottom;
    margin: 0 0.5px;
  }
  .waiting-badge {
    color: #b91c1c;
    font-weight: 600;
  }
  .preedit-badge {
    color: #c2410c;
  }
  .conflict-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 16px;
    background: #fef3c7;
    border-bottom: 1px solid #f59e0b;
    color: #92400e;
    font-size: 13px;
    font-weight: 600;
  }
  .conflict-actions {
    display: flex;
    gap: 8px;
  }
  .conflict-btn {
    padding: 4px 10px;
    border-radius: 4px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    border: 1px solid #d97706;
  }
  .conflict-btn.reload {
    background: #d97706;
    color: #ffffff;
  }
  .conflict-btn.keep {
    background: #ffffff;
    color: #92400e;
  }
  .file-drop-overlay {
    position: fixed;
    inset: 0;
    z-index: 900;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(15, 23, 42, 0.28);
    pointer-events: none;
  }
  .file-drop-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 28px 40px;
    border-radius: 12px;
    border: 2px dashed var(--accent-color);
    background: var(--bg-primary);
    color: var(--text-primary);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18);
  }
  .file-drop-title {
    font-size: 16px;
    font-weight: 700;
  }
  .file-drop-hint {
    font-size: 13px;
    color: var(--text-secondary);
  }
</style>
