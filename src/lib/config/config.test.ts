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
showToolbar = true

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
    expect(parsed.showToolbar).toBe(true);
    expect(parsed.shortcuts?.length).toBe(4);

    const merged: MdvimConfig = {
      ...defaultConfig,
      ...parsed,
      shortcuts: mergeShortcutRules(defaultConfig.shortcuts, parsed.shortcuts),
    };

    expect(merged.fontSize).toBe(16);
    expect(merged.showInlineTitle).toBe(false);
    expect(merged.showToolbar).toBe(true);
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
    expect(defaultConfig.showToolbar).toBe(false);
    const toml = serializeTomlConfig(defaultConfig);
    expect(toml).toContain('[general]');
    expect(toml).toContain('locale = "ko"');
    expect(toml).toContain('fontSize = 12');
    expect(toml).toContain('showInlineTitle = true');
    expect(toml).toContain('showToolbar = false');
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
    expect(parsed.showToolbar).toBe(false);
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

  it('maps Ctrl+PageDown and Ctrl+PageUp to tab.next and tab.prev in every mode and platform', () => {
    for (const platform of ['linux', 'windows', 'macos'] as const) {
      for (const mode of ['n', 'i', 'v', 'V', 's', 'c']) {
        for (const key of ['Ctrl+PageDown', 'Ctrl+PgDn', 'Cmd+PageDown', 'Ctrl+Tab']) {
          expect(resolveShortcut(defaultConfig, key, mode, platform)).toBe('tab.next');
        }
        for (const key of ['Ctrl+PageUp', 'Ctrl+PgUp', 'Cmd+PageUp', 'Ctrl+Shift+Tab']) {
          expect(resolveShortcut(defaultConfig, key, mode, platform)).toBe('tab.prev');
        }
      }
    }

    const comboNext = buildKeyComboFromEvent({
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      key: 'Process',
      code: 'PageDown',
    });
    expect(comboNext).toBe('Ctrl+PageDown');
    expect(resolveShortcut(defaultConfig, comboNext, 'i')).toBe('tab.next');

    const parsed = parseTomlConfig('[shortcuts.always]\n"Ctrl+PageDown" = "nvim"');
    const merged: MdvimConfig = {
      ...defaultConfig,
      ...parsed,
      shortcuts: mergeShortcutRules(defaultConfig.shortcuts, parsed.shortcuts),
    };
    expect(resolveShortcut(merged, 'Ctrl+PageDown', 'n')).toBe('nvim');
  });

  it('normalizes trailing plus and Shift+= cleanly', () => {
    expect(normalizeKey('Ctrl++')).toBe(normalizeKey('Ctrl+Shift+='));
    expect(normalizeKey('Cmd++')).toBe(normalizeKey('Cmd+NumpadAdd'));
    expect(normalizeKey('Ctrl++')).not.toBe(normalizeKey('Cmd++'));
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
    ).toBe('Cmd++');
    expect(
      buildKeyComboFromEvent({ ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, key: '+', code: 'NumpadAdd' })
    ).toBe('Ctrl++');
    expect(
      buildKeyComboFromEvent({ ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, key: '-', code: 'Minus' })
    ).toBe('Ctrl+-');
    expect(
      buildKeyComboFromEvent({ ctrlKey: false, metaKey: true, altKey: false, shiftKey: false, key: '-', code: 'NumpadSubtract' })
    ).toBe('Cmd+-');
    expect(
      buildKeyComboFromEvent({ ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, key: '0', code: 'Digit0' })
    ).toBe('Ctrl+0');
    expect(
      buildKeyComboFromEvent({ ctrlKey: false, metaKey: true, altKey: false, shiftKey: false, key: '0', code: 'Numpad0' })
    ).toBe('Cmd+0');
    expect(
      buildKeyComboFromEvent({ ctrlKey: false, metaKey: true, altKey: false, shiftKey: false, key: 'c', code: 'KeyC' })
    ).toBe('Cmd+C');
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

  it('normalizes and matches navigation keys (Home, End, PageUp/PgUp, PageDown/PgDn, Arrows, Shift+Tab) and TOML overrides', () => {
    expect(normalizeKey('PgUp')).toBe(normalizeKey('PageUp'));
    expect(normalizeKey('Ctrl+PgDn')).toBe(normalizeKey('Ctrl+PageDown'));
    expect(normalizeKey('Shift+ArrowLeft')).toBe(normalizeKey('Shift+Left'));

    expect(
      buildKeyComboFromEvent({ ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, key: 'Home', code: 'Home' })
    ).toBe('Home');
    expect(
      buildKeyComboFromEvent({ ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, key: 'Process', code: 'PageDown' })
    ).toBe('PageDown');
    expect(
      buildKeyComboFromEvent({ ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, key: 'PageUp', code: 'PageUp' })
    ).toBe('Ctrl+PageUp');
    expect(
      buildKeyComboFromEvent({ ctrlKey: false, metaKey: false, altKey: false, shiftKey: true, key: 'Tab', code: 'Tab' })
    ).toBe('Shift+Tab');

    const toml = `
[shortcuts.always]
"PgDn" = "tab.next"
"Home" = "nvim"
`;
    const parsed = parseTomlConfig(toml);
    const merged: MdvimConfig = {
      ...defaultConfig,
      ...parsed,
      shortcuts: mergeShortcutRules(defaultConfig.shortcuts, parsed.shortcuts),
    };
    expect(resolveShortcut(merged, 'PageDown', 'n')).toBe('tab.next');
    expect(resolveShortcut(merged, 'Home', 'i')).toBe('nvim');
    expect(resolveShortcut(merged, 'Ctrl+B', 's')).toBe('format.toggleBold');
    expect(resolveShortcut(merged, 'Ctrl+B', '\x16')).toBe(null);
  });
});

describe('platform-aware clipboard shortcuts', () => {
  it('maps Cmd+C/X/V/A on macOS across all modes while keeping Ctrl+C/X/V/A pure Vim', () => {
    for (const mode of ['n', 'i', 'v', 'V', '\x16']) {
      expect(resolveShortcut(defaultConfig, 'Cmd+C', mode, 'macos')).toBe('edit.copy');
      expect(resolveShortcut(defaultConfig, 'Cmd+X', mode, 'macos')).toBe('edit.cut');
      expect(resolveShortcut(defaultConfig, 'Cmd+V', mode, 'macos')).toBe('edit.paste');
      expect(resolveShortcut(defaultConfig, 'Cmd+A', mode, 'macos')).toBe('edit.selectAll');

      // Pure Vim Ctrl keys must not be intercepted on macOS
      expect(resolveShortcut(defaultConfig, 'Ctrl+C', mode, 'macos')).toBeNull();
      expect(resolveShortcut(defaultConfig, 'Ctrl+X', mode, 'macos')).toBeNull();
      expect(resolveShortcut(defaultConfig, 'Ctrl+V', mode, 'macos')).toBeNull();
      expect(resolveShortcut(defaultConfig, 'Ctrl+A', mode, 'macos')).toBeNull();
    }
    expect(resolveShortcut(defaultConfig, 'Cmd++', 'n', 'macos')).toBe('view.fontSizeIncrease');
    expect(resolveShortcut(defaultConfig, 'Cmd+Q', 'n', 'macos')).toBe('app.quit');
  });

  it('maps Linux/Windows clipboard shortcuts without clobbering Normal mode Ctrl+C/X/V/A', () => {
    for (const platform of ['linux', 'windows'] as const) {
      // Normal mode keeps Ctrl+C/X/V/A as pure Vim
      expect(resolveShortcut(defaultConfig, 'Ctrl+C', 'n', platform)).toBeNull();
      expect(resolveShortcut(defaultConfig, 'Ctrl+X', 'n', platform)).toBeNull();
      expect(resolveShortcut(defaultConfig, 'Ctrl+V', 'n', platform)).toBeNull();
      expect(resolveShortcut(defaultConfig, 'Ctrl+A', 'n', platform)).toBeNull();

      // Visual modes (v, V, \x16) support Ctrl+C/X/V
      for (const vmode of ['v', 'V', '\x16']) {
        expect(resolveShortcut(defaultConfig, 'Ctrl+C', vmode, platform)).toBe('edit.copy');
        expect(resolveShortcut(defaultConfig, 'Ctrl+X', vmode, platform)).toBe('edit.cut');
        expect(resolveShortcut(defaultConfig, 'Ctrl+V', vmode, platform)).toBe('edit.paste');
      }

      // Insert mode supports Ctrl+V while preserving Ctrl+C/X if needed
      expect(resolveShortcut(defaultConfig, 'Ctrl+V', 'i', platform)).toBe('edit.paste');
      expect(resolveShortcut(defaultConfig, 'Ctrl+C', 'i', platform)).toBeNull();

      // Ctrl+Shift+C/X/V work in all modes
      for (const mode of ['n', 'i', 'v']) {
        expect(resolveShortcut(defaultConfig, 'Ctrl+Shift+C', mode, platform)).toBe('edit.copy');
        expect(resolveShortcut(defaultConfig, 'Ctrl+Shift+X', mode, platform)).toBe('edit.cut');
        expect(resolveShortcut(defaultConfig, 'Ctrl+Shift+V', mode, platform)).toBe('edit.paste');
      }
    }
  });
});
