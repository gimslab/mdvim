import type { Locale } from '../i18n';
import {
  DEFAULT_FONT_SIZE,
  MIN_FONT_SIZE,
  MAX_FONT_SIZE,
  FONT_SIZE_STEP,
  normalizeFontSize,
} from '../font';

export {
  DEFAULT_FONT_SIZE,
  MIN_FONT_SIZE,
  MAX_FONT_SIZE,
  FONT_SIZE_STEP,
  normalizeFontSize,
};

export type ShortcutTarget = string; // Command ID, e.g. "view.toggleMode", "format.toggleBold", "palette.open", or "nvim"

export type PlatformKind = 'macos' | 'linux' | 'windows';

export interface ShortcutRule {
  key: string; // e.g. "Ctrl+B", "Cmd+C", "Ctrl+Shift+P", "F1"
  when?: 'always' | 'normal' | 'insert' | 'visual';
  os?: 'macos' | 'non-macos';
  command: ShortcutTarget;
}

export interface MdvimConfig {
  locale: Locale;
  theme: 'light' | 'dark';
  fontSize: number;
  autoSaveIntervalMs: number;
  autoSaveDebounceMs: number;
  autoSaveOnBlur: boolean;
  imagePasteDir: string;
  loadUserNvimConfig: boolean;
  showInlineTitle: boolean;
  showToolbar: boolean;
  shortcuts: ShortcutRule[];
}

export const defaultConfig: MdvimConfig = {
  locale: 'ko',
  theme: 'light',
  fontSize: DEFAULT_FONT_SIZE,
  autoSaveIntervalMs: 30000,
  autoSaveDebounceMs: 1500,
  autoSaveOnBlur: true,
  imagePasteDir: './assets',
  loadUserNvimConfig: true,
  showInlineTitle: true,
  showToolbar: false,
  shortcuts: [
    { key: 'Ctrl+Shift+P', when: 'always', command: 'palette.open' },
    { key: 'F1', when: 'always', command: 'palette.open' },
    { key: 'Ctrl+Shift+M', when: 'always', command: 'view.toggleMode' },
    { key: 'Ctrl+=', when: 'always', command: 'view.fontSizeIncrease' },
    { key: 'Ctrl++', when: 'always', command: 'view.fontSizeIncrease' },
    { key: 'Ctrl+-', when: 'always', command: 'view.fontSizeDecrease' },
    { key: 'Ctrl+0', when: 'always', command: 'view.fontSizeReset' },
    { key: 'Ctrl+B', when: 'insert', command: 'format.toggleBold' },
    { key: 'Ctrl+I', when: 'insert', command: 'format.toggleItalic' },
    { key: 'Ctrl+D', when: 'insert', command: 'format.toggleStrikethrough' },
    { key: 'Ctrl+L', when: 'always', command: 'format.toggleCheckbox' },
    { key: 'Ctrl+M', when: 'always', command: 'edit.revealLine' },
    { key: 'Ctrl+T', when: 'always', command: 'tab.new' },
    { key: 'Ctrl+W', when: 'always', command: 'tab.close' },
    { key: 'Ctrl+Tab', when: 'always', command: 'tab.next' },
    { key: 'Ctrl+Shift+Tab', when: 'always', command: 'tab.prev' },
    { key: 'Ctrl+PageDown', when: 'always', command: 'tab.next' },
    { key: 'Ctrl+PageUp', when: 'always', command: 'tab.prev' },
    { key: 'Ctrl+O', when: 'always', command: 'file.open' },
    { key: 'Ctrl+S', when: 'always', command: 'file.save' },
    { key: 'Ctrl+Shift+S', when: 'always', command: 'file.saveAs' },
    { key: 'Ctrl+Q', when: 'always', command: 'app.quit' },
    { key: 'Alt+F4', when: 'always', command: 'app.quit' },
    { key: 'Cmd+C', when: 'always', os: 'macos', command: 'edit.copy' },
    { key: 'Cmd+X', when: 'always', os: 'macos', command: 'edit.cut' },
    { key: 'Cmd+V', when: 'always', os: 'macos', command: 'edit.paste' },
    { key: 'Cmd+A', when: 'always', os: 'macos', command: 'edit.selectAll' },
    { key: 'Ctrl+C', when: 'visual', os: 'non-macos', command: 'edit.copy' },
    { key: 'Ctrl+X', when: 'visual', os: 'non-macos', command: 'edit.cut' },
    { key: 'Ctrl+V', when: 'visual', os: 'non-macos', command: 'edit.paste' },
    { key: 'Ctrl+V', when: 'insert', os: 'non-macos', command: 'edit.paste' },
    { key: 'Ctrl+Shift+C', when: 'always', os: 'non-macos', command: 'edit.copy' },
    { key: 'Ctrl+Shift+X', when: 'always', os: 'non-macos', command: 'edit.cut' },
    { key: 'Ctrl+Shift+V', when: 'always', os: 'non-macos', command: 'edit.paste' },
  ],
};

function splitShortcutParts(key: string): string[] {
  const trimmed = key.trim();
  if (!trimmed) return [];
  if (trimmed === '+') return ['+'];

  let parts: string[];
  if (/\+\s*\+$/.test(trimmed)) {
    const prefix = trimmed.replace(/\+\s*\+$/, '');
    parts = prefix
      .split('+')
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
    parts.push('+');
  } else {
    parts = trimmed
      .split('+')
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
  }
  return parts;
}

export function normalizeKey(key: string): string {
  const mapped = splitShortcutParts(key).map((rawPart) => {
    const p = rawPart.toLowerCase();
    if (p === 'cmd' || p === 'command' || p === 'meta' || p === 'super') return 'cmd';
    if (p === 'ctrl' || p === 'control') return 'ctrl';
    if (p === 'opt' || p === 'option') return 'alt';
    if (p === 'equal' || p === 'equals') return '=';
    if (p === 'plus' || p === 'add' || p === 'numpadadd') return '+';
    if (p === 'minus' || p === 'subtract' || p === 'numpadsubtract') return '-';
    if (p === 'pgup' || p === 'pageup') return 'pageup';
    if (p === 'pgdn' || p === 'pagedown') return 'pagedown';
    if (p === 'home') return 'home';
    if (p === 'end') return 'end';
    if (p === 'arrowleft' || p === 'left') return 'left';
    if (p === 'arrowright' || p === 'right') return 'right';
    if (p === 'arrowup' || p === 'up') return 'up';
    if (p === 'arrowdown' || p === 'down') return 'down';
    if (p === 'del' || p === 'delete') return 'delete';
    if (p === 'bs' || p === 'backspace') return 'backspace';
    const digitMatch = /^(?:digit|numpad)([0-9])$/.exec(p);
    if (digitMatch) return digitMatch[1];
    return p;
  });

  // Fold Shift+= into + so "Ctrl+Shift+=" matches "Ctrl++"
  const hasShift = mapped.includes('shift');
  const hasEqual = mapped.includes('=');
  const folded =
    hasShift && hasEqual
      ? mapped.filter((p) => p !== 'shift').map((p) => (p === '=' ? '+' : p))
      : mapped;

  return Array.from(new Set(folded)).sort().join('\u0000');
}

export function foldCmdToCtrl(normKey: string): string {
  const parts = normKey.split('\u0000').map((p) => (p === 'cmd' ? 'ctrl' : p));
  return Array.from(new Set(parts)).sort().join('\u0000');
}

export interface KeyEventLike {
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  key: string;
  code: string;
}

const SPECIAL_KEY_MAP: Record<string, string> = {
  Tab: 'Tab',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowLeft: 'Left',
  Left: 'Left',
  ArrowRight: 'Right',
  Right: 'Right',
  ArrowUp: 'Up',
  Up: 'Up',
  ArrowDown: 'Down',
  Down: 'Down',
  Delete: 'Delete',
  Del: 'Delete',
  Backspace: 'Backspace',
};

const STANDALONE_COMBO_TOKENS = new Set([
  'Tab',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Left',
  'Right',
  'Up',
  'Down',
  'Delete',
  'Backspace',
]);

export function buildKeyComboFromEvent(e: KeyEventLike): string {
  const hasCtrl = Boolean(e.ctrlKey);
  const hasCmd = Boolean(e.metaKey);
  const hasAlt = Boolean(e.altKey);
  let hasShift = Boolean(e.shiftKey);

  let keyToken = '';
  const key = e.key || '';
  const code = e.code || '';
  const imeFallbackKey =
    key === 'Process' || key === 'Unidentified' || !key ? code : key;

  if (/^F([1-9]|1[0-2])$/.test(key)) {
    keyToken = key;
  } else if (/^F([1-9]|1[0-2])$/.test(code)) {
    keyToken = code;
  } else if (SPECIAL_KEY_MAP[key]) {
    keyToken = SPECIAL_KEY_MAP[key];
  } else if (SPECIAL_KEY_MAP[imeFallbackKey]) {
    keyToken = SPECIAL_KEY_MAP[imeFallbackKey];
  } else if (code === 'NumpadAdd') {
    keyToken = '+';
  } else if (code === 'Equal') {
    if (hasShift) {
      keyToken = '+';
      hasShift = false;
    } else {
      keyToken = '=';
    }
  } else if (code === 'Minus' || code === 'NumpadSubtract') {
    keyToken = '-';
  } else if (/^Digit([0-9])$/.test(code)) {
    keyToken = code.slice(5);
  } else if (/^Numpad([0-9])$/.test(code)) {
    keyToken = code.slice(6);
  } else if (code.startsWith('Key') && code.length > 3) {
    keyToken = code.slice(3).toUpperCase();
  } else if (key === '+') {
    keyToken = '+';
    hasShift = false;
  } else if (key === '=' || key === '-') {
    keyToken = key;
  } else if (key.length === 1 && /[0-9]/.test(key)) {
    keyToken = key;
  } else if (key.length === 1 && /[a-zA-Z]/.test(key)) {
    keyToken = key.toUpperCase();
  }

  if (!keyToken) {
    return '';
  }

  const parts: string[] = [];
  if (hasCmd) parts.push('Cmd');
  if (hasCtrl) parts.push('Ctrl');
  if (hasAlt) parts.push('Alt');
  if (hasShift) parts.push('Shift');
  parts.push(keyToken);

  if (
    parts.length > 1 ||
    /^F([1-9]|1[0-2])$/.test(keyToken) ||
    STANDALONE_COMBO_TOKENS.has(keyToken)
  ) {
    return parts.join('+');
  }
  return '';
}

function parseTomlValue(rawVal: string): string {
  const trimmed = rawVal.trim();
  if (trimmed.startsWith('"')) {
    const m = /^"([^"]*)"(?:\s*(?:#.*)?)?$/.exec(trimmed);
    if (m) return m[1];
  } else if (trimmed.startsWith("'")) {
    const m = /^'([^']*)'(?:\s*(?:#.*)?)?$/.exec(trimmed);
    if (m) return m[1];
  }
  return trimmed.replace(/\s*#.*$/, '').trim();
}

export function parseTomlConfig(tomlStr: string): Partial<MdvimConfig> {
  const result: Partial<MdvimConfig> = {
    shortcuts: [],
  };

  const lines = tomlStr.split('\n');
  let currentSection = '';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const sectionMatch = /^\[([^\]]+)\](?:\s*#.*)?$/.exec(line);
    if (sectionMatch) {
      currentSection = sectionMatch[1].trim();
      continue;
    }

    const kvMatch = /^(?:"([^"]+)"|'([^']+)'|([^=\s]+))\s*=\s*(.*)$/.exec(line);
    if (!kvMatch) continue;

    const key = (kvMatch[1] ?? kvMatch[2] ?? kvMatch[3] ?? '').trim();
    const val = parseTomlValue(kvMatch[4] ?? '');

    if (!currentSection || currentSection === 'general') {
      if (key === 'locale' && (val === 'ko' || val === 'en')) {
        result.locale = val;
      } else if (key === 'theme' && (val === 'light' || val === 'dark')) {
        result.theme = val;
      } else if (key === 'fontSize') {
        result.fontSize = normalizeFontSize(val, DEFAULT_FONT_SIZE);
      } else if (key === 'autoSaveIntervalMs') {
        result.autoSaveIntervalMs = Number(val);
      } else if (key === 'autoSaveDebounceMs') {
        result.autoSaveDebounceMs = Number(val);
      } else if (key === 'autoSaveOnBlur') {
        result.autoSaveOnBlur = val === 'true';
      } else if (key === 'showInlineTitle') {
        result.showInlineTitle = val === 'true';
      } else if (key === 'showToolbar') {
        result.showToolbar = val === 'true';
      }
    } else if (currentSection.startsWith('shortcuts')) {
      // E.g. [shortcuts.always] or [shortcuts.insert] or [shortcuts.normal]
      const sub = currentSection.split('.')[1] || 'always';
      const when = (['always', 'normal', 'insert', 'visual'].includes(sub)
        ? sub
        : 'always') as 'always' | 'normal' | 'insert' | 'visual';
      result.shortcuts!.push({
        key,
        when,
        command: val,
      });
    }
  }

  return result;
}

export function serializeTomlConfig(cfg: MdvimConfig): string {
  const lines: string[] = [
    '# mdvim User Configuration (~/.config/mdvim/config.toml)',
    '',
    '[general]',
    `locale = "${cfg.locale}"`,
    `theme = "${cfg.theme}"`,
    `fontSize = ${normalizeFontSize(cfg.fontSize)}`,
    `autoSaveIntervalMs = ${cfg.autoSaveIntervalMs}`,
    `autoSaveDebounceMs = ${cfg.autoSaveDebounceMs}`,
    `autoSaveOnBlur = ${cfg.autoSaveOnBlur}`,
    `showInlineTitle = ${cfg.showInlineTitle}`,
    `showToolbar = ${cfg.showToolbar}`,
    '',
  ];

  const sections: Record<string, ShortcutRule[]> = {
    always: [],
    normal: [],
    insert: [],
    visual: [],
  };

  for (const s of cfg.shortcuts) {
    const sec = s.when || 'always';
    if (!sections[sec]) sections[sec] = [];
    sections[sec].push(s);
  }

  for (const [secName, rules] of Object.entries(sections)) {
    if (rules.length === 0) continue;
    lines.push(`[shortcuts.${secName}]`);
    for (const r of rules) {
      lines.push(`"${r.key}" = "${r.command}"`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

function matchesPlatform(rule: ShortcutRule, platform: PlatformKind): boolean {
  if (!rule.os) return true;
  if (rule.os === 'macos') return platform === 'macos';
  return platform !== 'macos';
}

function findMatchingRule(
  rules: ShortcutRule[],
  normTarget: string,
  mode: string,
  platform: PlatformKind
): ShortcutRule | undefined {
  const isInsert =
    mode.startsWith('i') ||
    mode.startsWith('R') ||
    mode.startsWith('s') ||
    mode.startsWith('S') ||
    mode.startsWith('\x13');
  const isVisual = mode.startsWith('v') || mode.startsWith('V') || mode.startsWith('\x16');

  // 1. Check mode-specific rule first
  const specificRule = rules.find((r) => {
    if (!matchesPlatform(r, platform)) return false;
    if (normalizeKey(r.key) !== normTarget) return false;
    if (isInsert && r.when === 'insert') return true;
    if (isVisual && r.when === 'visual') return true;
    if (!isInsert && !isVisual && r.when === 'normal') return true;
    return false;
  });

  if (specificRule) {
    return specificRule;
  }

  // 2. Check 'always' (global) rule
  return rules.find(
    (r) =>
      matchesPlatform(r, platform) &&
      (r.when === 'always' || !r.when) &&
      normalizeKey(r.key) === normTarget
  );
}

export function resolveShortcut(
  config: MdvimConfig,
  combo: string,
  mode: string,
  platform: PlatformKind = 'linux'
): string | null {
  const normCombo = normalizeKey(combo);
  if (!normCombo) return null;

  const exact = findMatchingRule(config.shortcuts, normCombo, mode, platform);
  if (exact) {
    return exact.command;
  }

  // Cross-platform defaults written with Ctrl (e.g. Ctrl+Q, Ctrl+S, Ctrl+=) also match Cmd on macOS,
  // while non-macos-scoped rules (e.g. Ctrl+C/X/V) do not leak onto macOS.
  if (normCombo.split('\u0000').includes('cmd')) {
    const folded = foldCmdToCtrl(normCombo);
    const fallback = findMatchingRule(config.shortcuts, folded, mode, platform);
    if (fallback) {
      return fallback.command;
    }
  }

  return null;
}

export function mergeShortcutRules(
  defaults: ShortcutRule[],
  overrides?: ShortcutRule[]
): ShortcutRule[] {
  if (!overrides || overrides.length === 0) {
    return [...defaults];
  }
  const merged = [...defaults];
  for (const ov of overrides) {
    const normKey = normalizeKey(ov.key);
    const when = ov.when || 'always';
    const existingIdx = merged.findIndex(
      (d) => normalizeKey(d.key) === normKey && (d.when || 'always') === when
    );
    if (existingIdx >= 0) {
      merged[existingIdx] = { ...ov, when };
    } else {
      merged.push({ ...ov, when });
    }
  }
  return merged;
}

