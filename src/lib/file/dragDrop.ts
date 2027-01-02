const BINARY_IMAGE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'ico',
  'tif',
  'tiff',
  'avif',
  'heic',
  'heif',
]);

export type ReadFileErrorKind = 'directory' | 'binary' | 'read_error';

export function isBinaryImageExtension(filePath: string): boolean {
  const base = filePath.split(/[/\\]/).pop() ?? '';
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === base.length - 1) return false;
  const ext = base.slice(dotIdx + 1).toLowerCase();
  return BINARY_IMAGE_EXTENSIONS.has(ext);
}

export function classifyReadFileError(err: unknown): ReadFileErrorKind {
  const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : String(err ?? '');
  if (msg.includes('ERR_IS_DIRECTORY:')) return 'directory';
  if (msg.includes('ERR_BINARY_FILE:')) return 'binary';
  return 'read_error';
}

export interface UntitledTabCheckInput {
  path: string | null;
  isStdin?: boolean;
  waitToken?: string | null;
  dirty: boolean;
  title: string;
  rawText: string;
}

export function isUntouchedEmptyUntitledTab(tab: UntitledTabCheckInput | undefined): boolean {
  if (!tab) return false;
  return (
    !tab.path &&
    !tab.isStdin &&
    !tab.waitToken &&
    !tab.dirty &&
    tab.title.startsWith('untitled') &&
    tab.rawText.length === 0
  );
}

export function findExistingTabIndexByPath(
  tabs: ReadonlyArray<{ path: string | null }>,
  resolvedPath: string
): number {
  return tabs.findIndex((t) => t.path === resolvedPath);
}
