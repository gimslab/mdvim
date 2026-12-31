import { CommandRegistry, type CommandDefinition } from './index';

export function createDefaultRegistry(actions: {
  toggleViewMode: () => void | Promise<void>;
  switchViewMode: (mode: 'rendered' | 'code') => void | Promise<void>;
  toggleInlineTitle?: () => void;
  toggleToolbar?: () => void;
  increaseFontSize?: () => unknown;
  decreaseFontSize?: () => unknown;
  resetFontSize?: () => unknown;
  toggleBold: () => void;
  toggleItalic: () => void;
  toggleStrikethrough?: () => void;
  toggleCode: () => void;
  editLink?: () => void;
  revealLine?: () => void;
  toggleCheckbox?: () => void;
  newTab: () => void | Promise<void>;
  nextTab: () => void | Promise<void>;
  prevTab: () => void | Promise<void>;
  closeActiveTab: () => void | Promise<void>;
  toggleInspector: () => void;
  openFile?: () => void | Promise<void>;
  saveFile?: () => void | Promise<void>;
  saveFileAs?: () => void | Promise<void>;
  openConfig?: () => void | Promise<void>;
  installCliPath?: () => void | Promise<void>;
  quitApp?: () => void | Promise<void>;
  copySelection?: () => void | Promise<void>;
  cutSelection?: () => void | Promise<void>;
  pasteClipboard?: () => void | Promise<void>;
  deleteSelection?: () => void | Promise<void>;
  selectAll?: () => void | Promise<void>;
}): CommandRegistry {
  const registry = new CommandRegistry();

  const commands: CommandDefinition[] = [
    {
      id: 'view.toggleMode',
      titleKo: '뷰 전환: 렌더링 뷰 ⟷ 코드 뷰 토글',
      titleEn: 'View: Toggle Rendered / Code View',
      category: 'View',
      defaultShortcut: 'Ctrl+Shift+M',
      action: () => actions.toggleViewMode(),
    },
    {
      id: 'view.setRendered',
      titleKo: '뷰: 렌더링 뷰로 전환',
      titleEn: 'View: Switch to Rendered View',
      category: 'View',
      action: () => actions.switchViewMode('rendered'),
    },
    {
      id: 'view.setCode',
      titleKo: '뷰: 마크다운 코드 뷰로 전환',
      titleEn: 'View: Switch to Code View',
      category: 'View',
      action: () => actions.switchViewMode('code'),
    },
    {
      id: 'view.toggleInlineTitle',
      titleKo: '뷰: 파일 이름 인라인 제목 표시 토글',
      titleEn: 'View: Toggle Inline Document Title',
      category: 'View',
      action: () => actions.toggleInlineTitle?.(),
    },
    {
      id: 'view.toggleToolbar',
      titleKo: '뷰: 상단 툴바 버튼 표시 토글',
      titleEn: 'View: Toggle Top Toolbar Buttons',
      category: 'View',
      action: () => actions.toggleToolbar?.(),
    },
    {
      id: 'view.fontSizeIncrease',
      titleKo: '뷰: 폰트 크기 확대 (+1px)',
      titleEn: 'View: Increase Font Size (+1px)',
      category: 'View',
      defaultShortcut: 'Ctrl+=',
      action: () => actions.increaseFontSize?.(),
    },
    {
      id: 'view.fontSizeDecrease',
      titleKo: '뷰: 폰트 크기 축소 (-1px)',
      titleEn: 'View: Decrease Font Size (-1px)',
      category: 'View',
      defaultShortcut: 'Ctrl+-',
      action: () => actions.decreaseFontSize?.(),
    },
    {
      id: 'view.fontSizeReset',
      titleKo: '뷰: 폰트 크기 기본값으로 초기화',
      titleEn: 'View: Reset Font Size to Default',
      category: 'View',
      defaultShortcut: 'Ctrl+0',
      action: () => actions.resetFontSize?.(),
    },
    {
      id: 'editor.toggleInspector',
      titleKo: '에디터: 마크다운 실시간 원본 패널 토글',
      titleEn: 'Editor: Toggle Markdown Inspector Panel',
      category: 'Editor',
      action: () => actions.toggleInspector(),
    },
    {
      id: 'format.toggleBold',
      titleKo: '서식: 굵게 (Bold) 토글',
      titleEn: 'Format: Toggle Bold',
      category: 'Format',
      defaultShortcut: 'Ctrl+B',
      action: () => actions.toggleBold(),
    },
    {
      id: 'format.toggleItalic',
      titleKo: '서식: 기울임 (Italic) 토글',
      titleEn: 'Format: Toggle Italic',
      category: 'Format',
      defaultShortcut: 'Ctrl+I',
      action: () => actions.toggleItalic(),
    },
    {
      id: 'format.toggleStrikethrough',
      titleKo: '서식: 취소선 (Strikethrough) 토글',
      titleEn: 'Format: Toggle Strikethrough',
      category: 'Format',
      defaultShortcut: 'Ctrl+D',
      action: () => actions.toggleStrikethrough?.(),
    },
    {
      id: 'format.toggleCode',
      titleKo: '서식: 인라인 코드 (Code) 토글',
      titleEn: 'Format: Toggle Inline Code',
      category: 'Format',
      action: () => actions.toggleCode(),
    },
    {
      id: 'edit.revealLine',
      titleKo: '편집: 현재 줄 마크다운 원본 보기/편집 토글',
      titleEn: 'Edit: Toggle Raw Markdown for Current Line',
      category: 'Editor',
      defaultShortcut: 'Ctrl+M',
      action: () => actions.revealLine?.(),
    },
    {
      id: 'edit.copy',
      titleKo: '편집: 복사',
      titleEn: 'Edit: Copy',
      category: 'Editor',
      defaultShortcut: 'Ctrl+C / Cmd+C',
      action: () => actions.copySelection?.(),
    },
    {
      id: 'edit.cut',
      titleKo: '편집: 잘라내기',
      titleEn: 'Edit: Cut',
      category: 'Editor',
      defaultShortcut: 'Ctrl+X / Cmd+X',
      action: () => actions.cutSelection?.(),
    },
    {
      id: 'edit.paste',
      titleKo: '편집: 붙여넣기',
      titleEn: 'Edit: Paste',
      category: 'Editor',
      defaultShortcut: 'Ctrl+V / Cmd+V',
      action: () => actions.pasteClipboard?.(),
    },
    {
      id: 'edit.delete',
      titleKo: '편집: 선택 영역 삭제',
      titleEn: 'Edit: Delete Selection',
      category: 'Editor',
      action: () => actions.deleteSelection?.(),
    },
    {
      id: 'edit.selectAll',
      titleKo: '편집: 모두 선택',
      titleEn: 'Edit: Select All',
      category: 'Editor',
      action: () => actions.selectAll?.(),
    },
    {
      id: 'format.editLink',
      titleKo: '서식: 링크 편집 / 삽입',
      titleEn: 'Format: Edit Link',
      category: 'Format',
      action: () => actions.editLink?.(),
    },
    {
      id: 'format.toggleCheckbox',
      titleKo: '서식: 할 일 체크박스 완료 토글',
      titleEn: 'Format: Toggle Task Checkbox',
      category: 'Format',
      defaultShortcut: 'Ctrl+L',
      action: () => actions.toggleCheckbox?.(),
    },
    {
      id: 'tab.new',
      titleKo: '탭: 새 문서 탭 열기',
      titleEn: 'Tab: New Tab',
      category: 'Tab',
      defaultShortcut: 'Ctrl+T',
      action: () => actions.newTab(),
    },
    {
      id: 'tab.next',
      titleKo: '탭: 다음 탭으로 이동',
      titleEn: 'Tab: Next Tab',
      category: 'Tab',
      defaultShortcut: 'Ctrl+Tab / Ctrl+PageDown',
      action: () => actions.nextTab(),
    },
    {
      id: 'tab.prev',
      titleKo: '탭: 이전 탭으로 이동',
      titleEn: 'Tab: Previous Tab',
      category: 'Tab',
      defaultShortcut: 'Ctrl+Shift+Tab / Ctrl+PageUp',
      action: () => actions.prevTab(),
    },
    {
      id: 'tab.close',
      titleKo: '탭: 현재 탭 닫기',
      titleEn: 'Tab: Close Current Tab',
      category: 'Tab',
      defaultShortcut: 'Ctrl+W',
      action: () => actions.closeActiveTab(),
    },
    {
      id: 'app.quit',
      titleKo: '앱: mdvim 종료',
      titleEn: 'App: Quit mdvim',
      category: 'Editor',
      defaultShortcut: 'Ctrl+Q / Alt+F4',
      action: () => actions.quitApp?.(),
    },
  ];

  if (actions.openFile) {
    commands.push({
      id: 'file.open',
      titleKo: '파일: 문서 열기',
      titleEn: 'File: Open Document',
      category: 'Editor',
      defaultShortcut: 'Ctrl+O',
      action: () => actions.openFile!(),
    });
  }

  if (actions.saveFile) {
    commands.push({
      id: 'file.save',
      titleKo: '파일: 문서 저장',
      titleEn: 'File: Save Document',
      category: 'Editor',
      defaultShortcut: 'Ctrl+S',
      action: () => actions.saveFile!(),
    });
  }

  if (actions.saveFileAs) {
    commands.push({
      id: 'file.saveAs',
      titleKo: '파일: 다른 이름으로 저장',
      titleEn: 'File: Save Document As...',
      category: 'Editor',
      defaultShortcut: 'Ctrl+Shift+S',
      action: () => actions.saveFileAs!(),
    });
  }

  if (actions.openConfig) {
    commands.push({
      id: 'config.open',
      titleKo: '설정: 설정 파일 열기 (config.toml)',
      titleEn: 'Config: Open Configuration File (config.toml)',
      category: 'Editor',
      action: () => actions.openConfig!(),
    });
  }

  if (actions.installCliPath) {
    commands.push({
      id: 'cli.installPath',
      titleKo: "CLI: PATH에 'mdvim' 명령어 설치 (심볼릭 링크)",
      titleEn: "CLI: Install 'mdvim' Command in PATH",
      category: 'Editor',
      action: () => actions.installCliPath!(),
    });
  }

  for (const cmd of commands) {
    registry.register(cmd);
  }

  return registry;
}
