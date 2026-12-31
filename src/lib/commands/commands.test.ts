import { describe, it, expect } from 'vitest';
import { CommandRegistry, type CommandContext } from './index';

describe('CommandRegistry', () => {
  it('registers and executes commands', async () => {
    const reg = new CommandRegistry();
    let executed = false;

    reg.register({
      id: 'view.toggleMode',
      titleKo: '뷰 모드 전환 (렌더링 ↔ 코드)',
      titleEn: 'Toggle View Mode (Rendered ↔ Code)',
      category: 'View',
      defaultShortcut: 'Ctrl+Shift+M',
      action: () => {
        executed = true;
        return 'ok';
      },
    });

    const ctx: CommandContext = {
      activeTab: {
        id: 'tab-1',
        title: 'untitled.md',
        viewMode: 'rendered',
        rawMarkdown: '# Hi',
        dirty: false,
      },
      cursor: { row: 0, col: 0 },
      mode: 'n',
      tabsCount: 1,
      activeTabIndex: 0,
    };

    expect(reg.get('view.toggleMode')).toBeDefined();
    const result = await reg.execute('view.toggleMode', ctx);
    expect(executed).toBe(true);
    expect(result).toBe('ok');
  });

  it('searches commands in both Korean and English', () => {
    const reg = new CommandRegistry();

    reg.register({
      id: 'format.toggleBold',
      titleKo: '굵게 서식 토글',
      titleEn: 'Toggle Bold Format',
      category: 'Format',
      action: () => {},
    });

    reg.register({
      id: 'tab.new',
      titleKo: '새 탭 열기',
      titleEn: 'Open New Tab',
      category: 'Tab',
      action: () => {},
    });

    expect(reg.search('굵게', 'ko')).toHaveLength(1);
    expect(reg.search('bold', 'ko')).toHaveLength(1);
    expect(reg.search('tab', 'en')).toHaveLength(1);
    expect(reg.search('format')).toHaveLength(1);
    expect(reg.search('')).toHaveLength(2);
  });
});

import { createDefaultRegistry } from './defaults';

describe('createDefaultRegistry', () => {
  it('registers view.toggleInlineTitle and invokes callback on execution', async () => {
    let toggled = false;
    const reg = createDefaultRegistry({
      toggleViewMode: () => {},
      switchViewMode: () => {},
      toggleInlineTitle: () => {
        toggled = true;
      },
      toggleBold: () => {},
      toggleItalic: () => {},
      toggleCode: () => {},
      newTab: () => {},
      nextTab: () => {},
      prevTab: () => {},
      closeActiveTab: () => {},
      toggleInspector: () => {},
    });

    const ctx: CommandContext = {
      activeTab: {
        id: 'tab-1',
        title: 'test.md',
        viewMode: 'rendered',
        rawMarkdown: '# Hi',
        dirty: false,
      },
      cursor: { row: 0, col: 0 },
      mode: 'n',
      tabsCount: 1,
      activeTabIndex: 0,
    };

    expect(reg.get('view.toggleInlineTitle')).toBeDefined();
    await reg.execute('view.toggleInlineTitle', ctx);
    expect(toggled).toBe(true);
  });

  it('registers view.toggleToolbar and invokes callback on execution', async () => {
    let toggled = false;
    const reg = createDefaultRegistry({
      toggleViewMode: () => {},
      switchViewMode: () => {},
      toggleToolbar: () => {
        toggled = true;
      },
      toggleBold: () => {},
      toggleItalic: () => {},
      toggleCode: () => {},
      newTab: () => {},
      nextTab: () => {},
      prevTab: () => {},
      closeActiveTab: () => {},
      toggleInspector: () => {},
    });

    const ctx: CommandContext = {
      activeTab: {
        id: 'tab-1',
        title: 'test.md',
        viewMode: 'rendered',
        rawMarkdown: '# Hi',
        dirty: false,
      },
      cursor: { row: 0, col: 0 },
      mode: 'n',
      tabsCount: 1,
      activeTabIndex: 0,
    };

    expect(reg.get('view.toggleToolbar')).toBeDefined();
    await reg.execute('view.toggleToolbar', ctx);
    expect(toggled).toBe(true);
  });

  it('registers font size increase, decrease, and reset commands with shortcuts and callbacks', async () => {
    const calls: string[] = [];
    const reg = createDefaultRegistry({
      toggleViewMode: () => {},
      switchViewMode: () => {},
      increaseFontSize: () => calls.push('increase'),
      decreaseFontSize: () => calls.push('decrease'),
      resetFontSize: () => calls.push('reset'),
      toggleBold: () => {},
      toggleItalic: () => {},
      toggleCode: () => {},
      newTab: () => {},
      nextTab: () => {},
      prevTab: () => {},
      closeActiveTab: () => {},
      toggleInspector: () => {},
    });

    const ctx: CommandContext = {
      activeTab: {
        id: 'tab-1',
        title: 'test.md',
        viewMode: 'rendered',
        rawMarkdown: '# Hi',
        dirty: false,
      },
      cursor: { row: 0, col: 0 },
      mode: 'n',
      tabsCount: 1,
      activeTabIndex: 0,
    };

    expect(reg.get('view.fontSizeIncrease')?.defaultShortcut).toBe('Ctrl+=');
    expect(reg.get('view.fontSizeDecrease')?.defaultShortcut).toBe('Ctrl+-');
    expect(reg.get('view.fontSizeReset')?.defaultShortcut).toBe('Ctrl+0');

    expect(reg.search('폰트 크기', 'ko').map((c) => c.id)).toEqual(
      expect.arrayContaining(['view.fontSizeIncrease', 'view.fontSizeDecrease', 'view.fontSizeReset'])
    );
    expect(reg.search('font size', 'en').map((c) => c.id)).toEqual(
      expect.arrayContaining(['view.fontSizeIncrease', 'view.fontSizeDecrease', 'view.fontSizeReset'])
    );

    await reg.execute('view.fontSizeIncrease', ctx);
    await reg.execute('view.fontSizeDecrease', ctx);
    await reg.execute('view.fontSizeReset', ctx);
    expect(calls).toEqual(['increase', 'decrease', 'reset']);
  });

  it('registers edit.copy, edit.cut, edit.paste, edit.delete, and edit.selectAll commands', async () => {
    const calls: string[] = [];
    const reg = createDefaultRegistry({
      toggleViewMode: () => {},
      switchViewMode: () => {},
      toggleBold: () => {},
      toggleItalic: () => {},
      toggleCode: () => {},
      newTab: () => {},
      nextTab: () => {},
      prevTab: () => {},
      closeActiveTab: () => {},
      toggleInspector: () => {},
      copySelection: () => { calls.push('copy'); },
      cutSelection: () => { calls.push('cut'); },
      pasteClipboard: () => { calls.push('paste'); },
      deleteSelection: () => { calls.push('delete'); },
      selectAll: () => { calls.push('selectAll'); },
    });

    const ctx: CommandContext = {
      activeTab: {
        id: 'tab-1',
        title: 'test.md',
        viewMode: 'rendered',
        rawMarkdown: '# Hi',
        dirty: false,
      },
      cursor: { row: 0, col: 0 },
      mode: 'n',
      tabsCount: 1,
      activeTabIndex: 0,
    };

    for (const id of ['edit.copy', 'edit.cut', 'edit.paste', 'edit.delete', 'edit.selectAll']) {
      expect(reg.get(id)).toBeDefined();
      await reg.execute(id, ctx);
    }
    expect(calls).toEqual(['copy', 'cut', 'paste', 'delete', 'selectAll']);
  });

  it('registers tab.next and tab.prev with Ctrl+PageDown and Ctrl+PageUp shortcuts', async () => {
    const calls: string[] = [];
    const reg = createDefaultRegistry({
      toggleViewMode: () => {},
      switchViewMode: () => {},
      toggleBold: () => {},
      toggleItalic: () => {},
      toggleCode: () => {},
      newTab: () => {},
      nextTab: () => { calls.push('next'); },
      prevTab: () => { calls.push('prev'); },
      closeActiveTab: () => {},
      toggleInspector: () => {},
    });

    const ctx: CommandContext = {
      activeTab: {
        id: 'tab-1',
        title: 'test.md',
        viewMode: 'rendered',
        rawMarkdown: '# Hi',
        dirty: false,
      },
      cursor: { row: 0, col: 0 },
      mode: 'n',
      tabsCount: 2,
      activeTabIndex: 0,
    };

    expect(reg.get('tab.next')?.defaultShortcut).toBe('Ctrl+Tab / Ctrl+PageDown');
    expect(reg.get('tab.prev')?.defaultShortcut).toBe('Ctrl+Shift+Tab / Ctrl+PageUp');
    await reg.execute('tab.next', ctx);
    await reg.execute('tab.prev', ctx);
    expect(calls).toEqual(['next', 'prev']);
  });
});

