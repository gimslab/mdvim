import { describe, it, expect } from 'vitest';
import {
  defaultConfig,
  parseTomlConfig,
  serializeTomlConfig,
  resolveShortcut,
  mergeShortcutRules,
  normalizeKey,
  buildKeyComboFromEvent,
  type MdvimConfig,
} from './index';

describe('mdvim configuration system', () => {
  it('has default fontSize of 12 matching Obsidian baseline', () => {
    expect(defaultConfig.fontSize).toBe(12);
  });

  it('resolves default shortcuts properly according to mode', () => {
    // Ctrl+Shift+P should always resolve to palette.open
    expect(resolveShortcut(defaultConfig, 'Ctrl+Shift+P', 'n')).toBe('palette.open');
    expect(resolveShortcut(defaultConfig, 'Ctrl+Shift+P', 'i')).toBe('palette.open');

    // Ctrl+B in insert mode should resolve to format.toggleBold
    expect(resolveShortcut(defaultConfig, 'Ctrl+B', 'i')).toBe('format.toggleBold');

    // Ctrl+B in normal mode has no override (falls through to Neovim)
    expect(resolveShortcut(defaultConfig, 'Ctrl+B', 'n')).toBe(null);

    // Case insensitivity & key order insensitivity (e.g. Shift+Ctrl+P)
    expect(resolveShortcut(defaultConfig, 'Shift+Ctrl+P', 'n')).toBe('palette.open');
  });

  it('parses custom shortcuts and fontSize from TOML string and merges with defaults', () => {
    const toml = `
[general]
locale = "en"
theme = "dark"
fontSize = 16 # custom font size
showInlineTitle = false

[shortcuts.always]
"Ctrl+K" = "editor.toggleInspector"
"Ctrl+=" = "nvim"

[shortcuts.normal]
"Ctrl+D" = "nvim"

[shortcuts.insert]
"Ctrl+U" = "format.toggleCode"
`;

    const parsed = parseTomlConfig(toml);
    expect(parsed.locale).toBe('en');
    expect(parsed.theme).toBe('dark');
    expect(parsed.fontSize).toBe(16);
    expect(parsed.showInlineTitle).toBe(false);
    expect(parsed.shortcuts?.length).toBe(4);

    const merged: MdvimConfig = {
      ...defaultConfig,
      ...parsed,
      shortcuts: mergeShortcutRules(defaultConfig.shortcuts, parsed.shortcuts),
    };

    expect(merged.fontSize).toBe(16);
    expect(merged.showInlineTitle).toBe(false);
    expect(resolveShortcut(merged, 'Ctrl+K', 'n')).toBe('editor.toggleInspector');
    expect(resolveShortcut(merged, 'Ctrl+=', 'n')).toBe('nvim');
    expect(resolveShortcut(merged, 'Ctrl+L', 'n')).toBe('format.toggleCheckbox');
    expect(resolveShortcut(merged, 'Ctrl+L', 'i')).toBe('format.toggleCheckbox');
    expect(resolveShortcut(merged, 'Ctrl+D', 'i')).toBe('format.toggleStrikethrough');
    expect(resolveShortcut(merged, 'Ctrl+U', 'i')).toBe('format.toggleCode');
    expect(resolveShortcut(merged, 'Ctrl+U', 'n')).toBe(null);
  });

  it('clamps and falls back invalid fontSize values from TOML', () => {
    expect(parseTomlConfig('[general]\nfontSize = 4').fontSize).toBe(8);
    expect(parseTomlConfig('[general]\nfontSize = 99').fontSize).toBe(36);
    expect(parseTomlConfig('[general]\nfontSize = 14.6').fontSize).toBe(15);
    expect(parseTomlConfig('[general]\nfontSize = -3').fontSize).toBe(12);
    expect(parseTomlConfig('[general]\nfontSize = "invalid"').fontSize).toBe(12);
  });

  it('serializes config roundtrip cleanly including fontSize and quoted =/+ shortcuts', () => {
    expect(defaultConfig.showInlineTitle).toBe(true);
    const toml = serializeTomlConfig(defaultConfig);
    expect(toml).toContain('[general]');
    expect(toml).toContain('locale = "ko"');
    expect(toml).toContain('fontSize = 12');
    expect(toml).toContain('showInlineTitle = true');
    expect(toml).toContain('[shortcuts.always]');
    expect(toml).toContain('"Ctrl+Shift+P" = "palette.open"');
    expect(toml).toContain('"Ctrl+=" = "view.fontSizeIncrease"');
    expect(toml).toContain('"Ctrl++" = "view.fontSizeIncrease"');
    expect(toml).toContain('"Ctrl+-" = "view.fontSizeDecrease"');
    expect(toml).toContain('"Ctrl+0" = "view.fontSizeReset"');

    const parsed = parseTomlConfig(toml);
    expect(parsed.locale).toBe('ko');
    expect(parsed.fontSize).toBe(12);
    expect(parsed.showInlineTitle).toBe(true);
    expect(parsed.shortcuts?.length).toBe(defaultConfig.shortcuts.length);
  });
});

describe('default shortcuts', () => {
  it('maps Ctrl+M to edit.revealLine in every mode', () => {
    for (const mode of ['n', 'i', 'v']) {
      expect(resolveShortcut(defaultConfig, 'Ctrl+M', mode)).toBe('edit.revealLine');
    }
  });

  it('maps OS quit shortcuts (Ctrl+Q, Cmd+Q, Alt+F4) to app.quit in every mode', () => {
    for (const mode of ['n', 'i', 'v', 'c']) {
      expect(resolveShortcut(defaultConfig, 'Ctrl+Q', mode)).toBe('app.quit');
      expect(resolveShortcut(defaultConfig, 'Cmd+Q', mode)).toBe('app.quit');
      expect(resolveShortcut(defaultConfig, 'Command+Q', mode)).toBe('app.quit');
      expect(resolveShortcut(defaultConfig, 'Meta+Q', mode)).toBe('app.quit');
      expect(resolveShortcut(defaultConfig, 'Alt+F4', mode)).toBe('app.quit');
      expect(resolveShortcut(defaultConfig, 'Option+F4', mode)).toBe('app.quit');
    }
  });

  it('maps font size increase, decrease, and reset shortcuts in every mode including Cmd and Numpad', () => {
    for (const mode of ['n', 'i', 'v', 'c']) {
      for (const key of [
        'Ctrl+=',
        'Cmd+=',
        'Ctrl++',
        'Cmd++',
        'Ctrl+Shift+=',
        'Ctrl+Plus',
        'Ctrl+NumpadAdd',
      ]) {
        expect(resolveShortcut(defaultConfig, key, mode)).toBe('view.fontSizeIncrease');
      }

      for (const key of ['Ctrl+-', 'Cmd+-', 'Ctrl+NumpadSubtract']) {
        expect(resolveShortcut(defaultConfig, key, mode)).toBe('view.fontSizeDecrease');
      }

      for (const key of ['Ctrl+0', 'Cmd+0', 'Ctrl+Numpad0', 'Ctrl+Digit0']) {
        expect(resolveShortcut(defaultConfig, key, mode)).toBe('view.fontSizeReset');
      }
    }
  });

  it('normalizes trailing plus and Shift+= cleanly', () => {
    expect(normalizeKey('Ctrl++')).toBe(normalizeKey('Ctrl+Shift+='));
    expect(normalizeKey('Ctrl++')).toBe(normalizeKey('Cmd+NumpadAdd'));
    expect(normalizeKey('Ctrl+=')).not.toBe(normalizeKey('Ctrl++'));
  });
});

describe('buildKeyComboFromEvent', () => {
  it('builds combos for Ctrl/Cmd + Equal, Shift+Equal, NumpadAdd, Minus, NumpadSubtract, Digit0, Numpad0', () => {
    expect(
      buildKeyComboFromEvent({ ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, key: '=', code: 'Equal' })
    ).toBe('Ctrl+=');
    expect(
      buildKeyComboFromEvent({ ctrlKey: false, metaKey: true, altKey: false, shiftKey: true, key: '+', code: 'Equal' })
    ).toBe('Ctrl++');
    expect(
      buildKeyComboFromEvent({ ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, key: '+', code: 'NumpadAdd' })
    ).toBe('Ctrl++');
    expect(
      buildKeyComboFromEvent({ ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, key: '-', code: 'Minus' })
    ).toBe('Ctrl+-');
    expect(
      buildKeyComboFromEvent({ ctrlKey: false, metaKey: true, altKey: false, shiftKey: false, key: '-', code: 'NumpadSubtract' })
    ).toBe('Ctrl+-');
    expect(
      buildKeyComboFromEvent({ ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, key: '0', code: 'Digit0' })
    ).toBe('Ctrl+0');
    expect(
      buildKeyComboFromEvent({ ctrlKey: false, metaKey: true, altKey: false, shiftKey: false, key: '0', code: 'Numpad0' })
    ).toBe('Ctrl+0');
  });

  it('returns empty string for unmodified =, +, -, and 0 so Vim motions and typing remain intact', () => {
    expect(
      buildKeyComboFromEvent({ ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, key: '=', code: 'Equal' })
    ).toBe('');
    expect(
      buildKeyComboFromEvent({ ctrlKey: false, metaKey: false, altKey: false, shiftKey: true, key: '+', code: 'Equal' })
    ).toBe('');
    expect(
      buildKeyComboFromEvent({ ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, key: '-', code: 'Minus' })
    ).toBe('');
    expect(
      buildKeyComboFromEvent({ ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, key: '0', code: 'Digit0' })
    ).toBe('');
  });
});

