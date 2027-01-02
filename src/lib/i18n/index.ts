export type Locale = 'ko' | 'en';

export interface Messages {
  renderedView: string;
  codeView: string;
  newTab: string;
  openFile: string;
  saveFile: string;
  unsaved: string;
  saved: string;
  waitingKey: string;
  composing: string;
  normalMode: string;
  insertMode: string;
  visualMode: string;
  selectMode: string;
  commandMode: string;
  lineCol: (ln: number, col: number) => string;
  fontSizeChanged: (size: number) => string;
  fontSizeReset: (size: number) => string;
  fontSizeMin: (size: number) => string;
  fontSizeMax: (size: number) => string;
  fontSizeResetTooltip: (defaultSize: number) => string;
  ctxCut: string;
  ctxCopy: string;
  ctxPaste: string;
  ctxDelete: string;
  ctxSelectAll: string;
  dropOverlayTitle: string;
  dropOverlayHint: string;
  dropIgnoredDirectory: (name: string) => string;
  dropIgnoredBinary: (name: string) => string;
  dropReadError: (name: string) => string;
}

export const dictionaries: Record<Locale, Messages> = {
  ko: {
    renderedView: '렌더링 뷰',
    codeView: '코드 뷰',
    newTab: '+ 새 탭',
    openFile: '열기',
    saveFile: '저장',
    unsaved: '수정됨',
    saved: '저장됨',
    waitingKey: '키 입력 대기 중',
    composing: '조합 중',
    normalMode: 'NORMAL',
    insertMode: 'INSERT',
    visualMode: 'VISUAL',
    selectMode: 'SELECT',
    commandMode: 'COMMAND',
    lineCol: (ln, col) => `줄 ${ln}, 열 ${col}`,
    fontSizeChanged: (size) => `폰트 크기: ${size}px`,
    fontSizeReset: (size) => `폰트 크기 초기화: ${size}px`,
    fontSizeMin: (size) => `폰트 크기: ${size}px (최소)`,
    fontSizeMax: (size) => `폰트 크기: ${size}px (최대)`,
    fontSizeResetTooltip: (defaultSize) =>
      `클릭하여 기본 폰트 크기(${defaultSize}px)로 초기화 (Ctrl+0)`,
    ctxCut: '잘라내기',
    ctxCopy: '복사',
    ctxPaste: '붙여넣기',
    ctxDelete: '삭제',
    ctxSelectAll: '모두 선택',
    dropOverlayTitle: '파일을 여기에 놓아 열기',
    dropOverlayHint: '마크다운 및 텍스트 파일을 탭으로 엽니다',
    dropIgnoredDirectory: (name) => `폴더는 열 수 없습니다: ${name}`,
    dropIgnoredBinary: (name) => `바이너리/이미지 파일은 열 수 없습니다: ${name}`,
    dropReadError: (name) => `파일을 열 수 없습니다: ${name}`,
  },
  en: {
    renderedView: 'Rendered View',
    codeView: 'Code View',
    newTab: '+ New Tab',
    openFile: 'Open',
    saveFile: 'Save',
    unsaved: 'Modified',
    saved: 'Saved',
    waitingKey: 'Waiting key...',
    composing: 'Composing',
    normalMode: 'NORMAL',
    insertMode: 'INSERT',
    visualMode: 'VISUAL',
    selectMode: 'SELECT',
    commandMode: 'COMMAND',
    lineCol: (ln, col) => `Ln ${ln}, Col ${col}`,
    fontSizeChanged: (size) => `Font size: ${size}px`,
    fontSizeReset: (size) => `Font size reset: ${size}px`,
    fontSizeMin: (size) => `Font size: ${size}px (min)`,
    fontSizeMax: (size) => `Font size: ${size}px (max)`,
    fontSizeResetTooltip: (defaultSize) =>
      `Click to reset font size to default (${defaultSize}px) (Ctrl+0)`,
    ctxCut: 'Cut',
    ctxCopy: 'Copy',
    ctxPaste: 'Paste',
    ctxDelete: 'Delete',
    ctxSelectAll: 'Select All',
    dropOverlayTitle: 'Drop files here to open',
    dropOverlayHint: 'Opens Markdown and text files in tabs',
    dropIgnoredDirectory: (name) => `Cannot open directory: ${name}`,
    dropIgnoredBinary: (name) => `Cannot open binary/image file: ${name}`,
    dropReadError: (name) => `Failed to open file: ${name}`,
  },
};

export function t(locale: Locale): Messages {
  return dictionaries[locale] ?? dictionaries.ko;
}
