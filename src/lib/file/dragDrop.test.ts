import { describe, expect, it } from 'vitest';
import {
  classifyReadFileError,
  findExistingTabIndexByPath,
  isBinaryImageExtension,
  isUntouchedEmptyUntitledTab,
} from './dragDrop';

describe('dragDrop helpers', () => {
  describe('isBinaryImageExtension', () => {
    it('detects common binary image extensions case-insensitively', () => {
      expect(isBinaryImageExtension('/tmp/photo.png')).toBe(true);
      expect(isBinaryImageExtension('C:\\images\\PIC.JPG')).toBe(true);
      expect(isBinaryImageExtension('cover.jpeg')).toBe(true);
      expect(isBinaryImageExtension('anim.gif')).toBe(true);
      expect(isBinaryImageExtension('hero.webp')).toBe(true);
      expect(isBinaryImageExtension('icon.ico')).toBe(true);
      expect(isBinaryImageExtension('scan.TIFF')).toBe(true);
      expect(isBinaryImageExtension('photo.heic')).toBe(true);
      expect(isBinaryImageExtension('photo.avif')).toBe(true);
    });

    it('allows markdown, text, code, and svg files', () => {
      expect(isBinaryImageExtension('/tmp/readme.md')).toBe(false);
      expect(isBinaryImageExtension('/tmp/notes.txt')).toBe(false);
      expect(isBinaryImageExtension('/tmp/diagram.svg')).toBe(false);
      expect(isBinaryImageExtension('/tmp/Makefile')).toBe(false);
      expect(isBinaryImageExtension('/tmp/.png')).toBe(false);
    });
  });

  describe('classifyReadFileError', () => {
    it('classifies directory errors', () => {
      expect(classifyReadFileError('ERR_IS_DIRECTORY:/tmp/folder')).toBe('directory');
      expect(classifyReadFileError(new Error('ERR_IS_DIRECTORY:/tmp/folder'))).toBe('directory');
    });

    it('classifies binary errors', () => {
      expect(classifyReadFileError('ERR_BINARY_FILE:/tmp/app.bin')).toBe('binary');
      expect(classifyReadFileError(new Error('ERR_BINARY_FILE:/tmp/photo.png'))).toBe('binary');
    });

    it('falls back to read_error for other errors', () => {
      expect(classifyReadFileError('Permission denied')).toBe('read_error');
      expect(classifyReadFileError(null)).toBe('read_error');
    });
  });

  describe('isUntouchedEmptyUntitledTab', () => {
    const base = {
      path: null,
      isStdin: false,
      waitToken: null,
      dirty: false,
      title: 'untitled.md',
      rawText: '',
    };

    it('returns true for an empty, clean untitled tab', () => {
      expect(isUntouchedEmptyUntitledTab(base)).toBe(true);
      expect(isUntouchedEmptyUntitledTab({ ...base, title: 'untitled-2.md' })).toBe(true);
    });

    it('returns false when undefined, dirty, non-empty, backed by path/stdin/waitToken, or non-untitled', () => {
      expect(isUntouchedEmptyUntitledTab(undefined)).toBe(false);
      expect(isUntouchedEmptyUntitledTab({ ...base, dirty: true })).toBe(false);
      expect(isUntouchedEmptyUntitledTab({ ...base, rawText: 'hello' })).toBe(false);
      expect(isUntouchedEmptyUntitledTab({ ...base, path: '/tmp/a.md' })).toBe(false);
      expect(isUntouchedEmptyUntitledTab({ ...base, isStdin: true })).toBe(false);
      expect(isUntouchedEmptyUntitledTab({ ...base, waitToken: 'tok-1' })).toBe(false);
      expect(isUntouchedEmptyUntitledTab({ ...base, title: 'notes.md' })).toBe(false);
    });
  });

  describe('findExistingTabIndexByPath', () => {
    it('returns matching tab index or -1', () => {
      const tabs = [{ path: null }, { path: '/tmp/a.md' }, { path: '/tmp/b.md' }];
      expect(findExistingTabIndexByPath(tabs, '/tmp/a.md')).toBe(1);
      expect(findExistingTabIndexByPath(tabs, '/tmp/b.md')).toBe(2);
      expect(findExistingTabIndexByPath(tabs, '/tmp/c.md')).toBe(-1);
    });
  });
});
