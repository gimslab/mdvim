import { describe, it, expect } from 'vitest';
import {
  parseMarkdown,
  projectLines,
  serializeMarkdown,
  extractMarkdownRange,
  applyProjected,
  reparseCompletedLines,
  computeTableLayout,
  computeCodeBlockLayout,
  computeHtmlBlockLayout,
  findHtmlBlockRange,
  resolveHtmlSkipRow,
  isBlockedKeyOnRenderedHtml,
  resolveTableSeparatorSkipRow,
  snapTableNormalCursorCol,
  isMarkdownFileName,
  isQuotePrefix,
  defaultViewModeForFile,
  revealLine,
} from './index';

describe('mdvim projection engine', () => {
  it('preserves untouched markdown bytes identically', () => {
    const src = '# 안녕하세요\n\n- 항목 **굵게** 테스트\n1. 번호 목록';
    const model = parseMarkdown(src);
    expect(serializeMarkdown(model)).toBe(src);
    expect(projectLines(model)).toEqual([
      '안녕하세요',
      '',
      '항목 굵게 테스트',
      '번호 목록',
    ]);
  });

  it('immediately renders "# Hi" when typed step-by-step and pressing Enter', () => {
    const initial = [
      '# mdvim 에디터',
      '',
      '렌더링 뷰에서 **굵은 글씨**와 Vim 모션을 바로 사용할 수 있습니다.',
      '- 첫 번째 목록 항목',
      '- [ ] 할 일 체크박스 항목',
      '',
      '빈 줄에서 `# 제목` 또는 `**강조**`를 입력하고 Enter나 Esc를 눌러 보세요!',
    ].join('\n');

    let model = parseMarkdown(initial);
    let lines = projectLines(model);

    // User presses 'o' on the last line (line 6) -> opens line 7
    lines = [...lines, ''];
    model = applyProjected(model, lines);
    let out = reparseCompletedLines(model, 6, 'n', 7, 0, 'i');
    model = out.model;

    // User types '#', ' ', 'H', 'i' on line 7
    for (const text of ['#', '# ', '# H', '# Hi']) {
      lines = [...projectLines(model).slice(0, 7), text];
      model = applyProjected(model, lines);
      out = reparseCompletedLines(model, 7, 'i', 7, text.length, 'i');
      model = out.model;
    }

    // User presses Enter -> line 7 is '# Hi', line 8 is ''
    lines = [...projectLines(model).slice(0, 7), '# Hi', ''];
    model = applyProjected(model, lines);
    out = reparseCompletedLines(model, 7, 'i', 8, 0, 'i');
    model = out.model;

    expect(out.bufferChanged).toBe(true);
    expect(model[7].prefix).toBe('# ');
    expect(projectLines(model)[7]).toBe('Hi');
  });

  it('continues list prefix automatically when pressing Enter on a list item', () => {
    let model = parseMarkdown('- 첫 항목');
    model = applyProjected(model, ['첫 항목', '']);
    expect(serializeMarkdown(model)).toBe('- 첫 항목\n- ');
  });

  it('immediately renders "# Hi" when typed on middle empty line (line 5) and pressing Enter', () => {
    const initial = [
      '# mdvim 에디터',
      '',
      '렌더링 뷰에서 **굵은 글씨**와 Vim 모션을 바로 사용할 수 있습니다.',
      '- 첫 번째 목록 항목',
      '- [ ] 할 일 체크박스 항목',
      '',
      '빈 줄에서 `# 제목` 또는 `**강조**`를 입력하고 Enter나 Esc를 눌러 보세요!',
    ].join('\n');

    let model = parseMarkdown(initial);
    let lines = projectLines(model);

    // User moves to line 5 (the empty line before the last line) and types '# Hi'
    for (const text of ['#', '# ', '# H', '# Hi']) {
      lines = [...projectLines(model)];
      lines[5] = text;
      model = applyProjected(model, lines);
      const out = reparseCompletedLines(model, 5, 'i', 5, text.length, 'i');
      model = out.model;
    }

    // Now user presses Enter at the end of line 5 -> line 5 is '# Hi', a new empty line 6 is inserted before old line 6
    lines = [...projectLines(model)];
    lines.splice(6, 0, '');
    model = applyProjected(model, lines);
    const out = reparseCompletedLines(model, 5, 'i', 6, 0, 'i');
    model = out.model;

    expect(out.bufferChanged).toBe(true);
    expect(model[5].prefix).toBe('# ');
    expect(projectLines(model)[5]).toBe('Hi');
  });

  it('immediately renders horizontal rule "---" as a bar when pressing Enter', () => {
    let model = parseMarkdown('첫 줄\n');
    // User types '-', '--', '---' on line 1
    for (const t of ['-', '--', '---']) {
      model = applyProjected(model, ['첫 줄', t]);
      const out = reparseCompletedLines(model, 1, 'i', 1, t.length, 'i');
      model = out.model;
    }
    // User presses Enter on line 1 -> line 1 is '---', line 2 is ''
    model = applyProjected(model, ['첫 줄', '---', '']);
    const out = reparseCompletedLines(model, 1, 'i', 2, 0, 'i');
    model = out.model;

    expect(out.bufferChanged).toBe(true);
    expect(model[1].prefix).toBe('---');
    expect(projectLines(model)).toEqual(['첫 줄', '', '']);
    expect(serializeMarkdown(model)).toBe('첫 줄\n---\n');
  });

  it('follows CommonMark rule: 0-3 leading spaces render HR/heading, 4+ spaces or tabs do NOT', () => {
    const m0 = parseMarkdown('---');
    const m3 = parseMarkdown('   ---');
    const m4 = parseMarkdown('    ---');
    const mTab = parseMarkdown('\t---');
    const h3 = parseMarkdown('   # Title');
    const h4 = parseMarkdown('    # Title');

    expect(m0[0].prefix).toBe('---');
    expect(m3[0].prefix).toBe('   ---');
    expect(m4[0].prefix).toBe('');
    expect(projectLines(m4)).toEqual(['    ---']);
    expect(mTab[0].prefix).toBe('');
    expect(h3[0].prefix).toBe('   # ');
    expect(h4[0].prefix).toBe('');
    expect(projectLines(h4)).toEqual(['    # Title']);
  });

  it('extracts source markdown range for linewise (V) and characterwise (v) yank', () => {
    const src = '# 안녕하세요\n- 항목 **굵은글씨** 테스트\n---';
    const model = parseMarkdown(src);

    // Linewise yank on line 0 (Heading)
    const yLine0 = extractMarkdownRange(model, 0, 0, 0, 4, 'V');
    expect(yLine0).toEqual(['# 안녕하세요']);

    // Linewise yank on line 1 (List item with bold)
    const yLine1 = extractMarkdownRange(model, 1, 0, 1, 10, 'V');
    expect(yLine1).toEqual(['- 항목 **굵은글씨** 테스트']);

    // Characterwise yank on "굵은글씨" (cols 5 to 8 of line 1 chars: '항', '목', ' ', '굵', '은', '글', '씨')
    const yBold = extractMarkdownRange(model, 1, 3, 1, 6, 'v');
    expect(yBold).toEqual(['**굵은글씨**']);
  });

  it('parses, projects, and serializes inline strikethrough (~~text~~)', () => {
    const src = '일반 ~~취소선 텍스트~~ 끝';
    let model = parseMarkdown(src);
    expect(projectLines(model)).toEqual(['일반 취소선 텍스트 끝']);
    expect(model[0].chars[3].s).toBe(true);
    expect(serializeMarkdown(model)).toBe(src);

    // Edit inside strikethrough preserves ~~ markers
    model = applyProjected(model, ['일반 수정된 텍스트 끝']);
    expect(serializeMarkdown(model)).toBe('일반 ~~수정된 텍스트~~ 끝');
  });
});

import { parseLine as _pl, serializeLine as _sl } from './index';
describe('links', () => {
  it('parses and round-trips [text](url)', () => {
    const l = _pl('see [Google](https://google.com) now');
    expect(l.chars.map((c) => c.c).join('')).toBe('see Google now');
    expect(l.chars[4].href).toBe('https://google.com');
    l.dirty = true;
    expect(_sl(l)).toBe('see [Google](https://google.com) now');
  });
});

import { revealLine as _rv, renderedColToRawCol as _r2r, reparseCompletedLines as _rc } from './index';
describe('reveal line', () => {
  it('shows raw source and maps columns', () => {
    const l = _pl('a **bold** z');
    const r = _rv(l);
    expect(r.chars.map((c) => c.c).join('')).toBe('a **bold** z');
    expect(_r2r(l, 0)).toBe(0);
    expect(_r2r(l, 4)).toBe(6); // on the 'l' of bold, after the opening **
    expect(_r2r(l, 6)).toBe(10); // after the bold span: outside, closing marker precedes
  });
  it('stays raw on the same row, reparses when leaving', () => {
    const m = [_rv(_pl('**x**')), _pl('next')];
    const stay = _rc(m, 0, 'n', 0, 0, 'n');
    expect(stay.model[0].revealed).toBe(true);
    const left = _rc(m, 0, 'n', 1, 0, 'n');
    expect(left.model[0].revealed).toBeUndefined();
    expect(left.model[0].chars.map((c) => c.c).join('')).toBe('x');
    expect(left.bufferChanged).toBe(true);
  });
});

import {
  getLeadingIndentCols,
  parseListPrefix,
  computeListLayout,
  formatInlineTitle,
} from './index';

describe('list indentation layout', () => {
  it('computes leading indent columns with spaces and tabs', () => {
    expect(getLeadingIndentCols('')).toBe(0);
    expect(getLeadingIndentCols('  ')).toBe(2);
    expect(getLeadingIndentCols('    ')).toBe(4);
    expect(getLeadingIndentCols('\t')).toBe(4);
    expect(getLeadingIndentCols('\t\t')).toBe(8);
    expect(getLeadingIndentCols('  \t')).toBe(4);
    expect(getLeadingIndentCols(' \t- item')).toBe(4);
  });

  it('parses unordered, task, and ordered list prefixes', () => {
    expect(parseListPrefix('- ')).toEqual({ kind: 'ul', indentCols: 0 });
    expect(parseListPrefix('  * ')).toEqual({ kind: 'ul', indentCols: 2 });
    expect(parseListPrefix('\t+ ')).toEqual({ kind: 'ul', indentCols: 4 });
    expect(parseListPrefix('- [ ] ')).toEqual({ kind: 'task', indentCols: 0, checked: false });
    expect(parseListPrefix('\t- [x] ')).toEqual({ kind: 'task', indentCols: 4, checked: true });
    expect(parseListPrefix('  - [X] ')).toEqual({ kind: 'task', indentCols: 2, checked: true });
    expect(parseListPrefix('1. ')).toEqual({ kind: 'ol', indentCols: 0, marker: '1.' });
    expect(parseListPrefix('  12. ')).toEqual({ kind: 'ol', indentCols: 2, marker: '12.' });
    expect(parseListPrefix('# ')).toBeNull();
    expect(parseListPrefix('> ')).toBeNull();
    expect(parseListPrefix('---')).toBeNull();
    expect(parseListPrefix('')).toBeNull();
  });

  it('computes nested depths for 2-space and 4-space lists', () => {
    const twoSpace = parseMarkdown([
      '- A',
      '- B',
      '  - B1',
      '  - B2',
      '    - B2a',
      '  - B3',
      '- C',
    ].join('\n'));
    expect(computeListLayout(twoSpace).map((m) => m?.depth ?? null)).toEqual([0, 0, 1, 1, 2, 1, 0]);

    const fourSpace = parseMarkdown([
      '- A',
      '    - A1',
      '        - A1a',
      '    - A2',
      '- B',
    ].join('\n'));
    expect(computeListLayout(fourSpace).map((m) => m?.depth ?? null)).toEqual([0, 1, 2, 1, 0]);
  });

  it('computes nested depths for tab-indented bullets and task checkboxes', () => {
    const md = [
      'CouPlanner',
      'Status (12/11)',
      '- Workday Data Collection: 9 tables DONE',
      '- CouIST Data APIs: 8 / 11 DONE',
      '\t- /base-org-mapping(GET)',
      '\t- /teams(GET)',
      '\t- [ ] /reports/dem-cap(POST)',
      '\t- [x] /reports/cap-brkd(POST)',
      '\t- /reports/hire-list(POST)',
      '- CouIST Batch Control APIs:',
      '\t- /batch-run-request(GET,POST,PATCH)',
    ].join('\n');

    const layout = computeListLayout(parseMarkdown(md));
    expect(layout[0]).toBeNull();
    expect(layout[1]).toBeNull();
    expect(layout[2]).toEqual({ kind: 'ul', depth: 0 });
    expect(layout[3]).toEqual({ kind: 'ul', depth: 0 });
    expect(layout[4]).toEqual({ kind: 'ul', depth: 1 });
    expect(layout[5]).toEqual({ kind: 'ul', depth: 1 });
    expect(layout[6]).toEqual({ kind: 'task', depth: 1, checked: false });
    expect(layout[7]).toEqual({ kind: 'task', depth: 1, checked: true });
    expect(layout[8]).toEqual({ kind: 'ul', depth: 1 });
    expect(layout[9]).toEqual({ kind: 'ul', depth: 0 });
    expect(layout[10]).toEqual({ kind: 'ul', depth: 1 });
  });

  it('handles ordered lists with markers and nested bullets', () => {
    const md = ['1. First', '   - Nested', '2. Second'].join('\n');
    expect(computeListLayout(parseMarkdown(md))).toEqual([
      { kind: 'ol', depth: 0, marker: '1.' },
      { kind: 'ul', depth: 1 },
      { kind: 'ol', depth: 0, marker: '2.' },
    ]);
  });

  it('preserves depth across blank lines in loose lists and resets on headings/paragraphs', () => {
    const md = ['- A', '', '  - A1', '', 'Paragraph', '  - B1'].join('\n');
    expect(computeListLayout(parseMarkdown(md)).map((m) => m?.depth ?? null)).toEqual([
      0,
      null,
      1,
      null,
      null,
      0,
    ]);
  });

  it('skips revealed lines without resetting child list depth', () => {
    const model = parseMarkdown('- Parent\n  - Child');
    model[0] = _rv(model[0]);
    expect(computeListLayout(model)).toEqual([null, { kind: 'ul', depth: 1 }]);
  });

  it('handles multi-level jumps and single-space tolerance', () => {
    const jump = parseMarkdown('- Root\n\t\t- Deep');
    expect(computeListLayout(jump).map((m) => m?.depth ?? null)).toEqual([0, 2]);

    const tolerant = parseMarkdown('- A\n - B');
    expect(computeListLayout(tolerant).map((m) => m?.depth ?? null)).toEqual([0, 0]);
  });
});

import { reparsePastedLines as _rp } from './index';

describe('formatInlineTitle', () => {
  it('strips .md and .markdown extensions and handles special titles', () => {
    expect(formatInlineTitle('261211(Fr) Transfer Daily Report.md')).toBe(
      '261211(Fr) Transfer Daily Report'
    );
    expect(formatInlineTitle('notes.markdown')).toBe('notes');
    expect(formatInlineTitle('README.MD')).toBe('README');
    expect(formatInlineTitle('2026.12.11 log.md')).toBe('2026.12.11 log');
    expect(formatInlineTitle('untitled.md')).toBe('untitled');
    expect(formatInlineTitle('notes.txt')).toBe('notes.txt');
    expect(formatInlineTitle('[stdin]', true)).toBeNull();
  });
});

describe('paste and blockwise projection helpers', () => {
  it('extracts blockwise (\\x16) markdown range across lines', () => {
    const model = parseMarkdown('ab**cd**ef\n123456');
    const extracted = extractMarkdownRange(model, 0, 1, 1, 3, '\x16');
    expect(extracted).toEqual(['b**cd**', '234']);
  });

  it('reparses pasted inline and block markdown immediately via reparsePastedLines', () => {
    let model = parseMarkdown('hello ');
    model = applyProjected(model, ['hello **world** and [site](https://example.com)']);
    const out = _rp(model, 0, 0, 0, 48);
    expect(out.bufferChanged).toBe(true);
    expect(projectLines(out.model)).toEqual(['hello world and site']);
    expect(out.model[0].chars[6].b).toBe(true);
    expect(out.model[0].chars[16].href).toBe('https://example.com');
    expect(out.newCursorCol).toBe(20);
  });

  it('avoids double-prefixing when pasting multi-line markdown list items inside a list', () => {
    let model = parseMarkdown('- ');
    model = applyProjected(model, ['- item A', '- item B']);
    const out = _rp(model, 0, 1, 1, 8);
    expect(serializeMarkdown(out.model)).toBe('- item A\n- item B');
    expect(out.model[0].prefix).toBe('- ');
    expect(out.model[1].prefix).toBe('- ');
    expect(projectLines(out.model)).toEqual(['item A', 'item B']);
  });

  it('maps Normal-mode cursor on closing marker of pasted bold span to last rendered char', () => {
    let model = parseMarkdown(' world');
    model = applyProjected(model, ['**bold** world']);
    // In Normal mode after pasting "**bold**", cursor sits on the closing '*' at col 7
    const out = _rp(model, 0, 0, 0, 7, false);
    expect(projectLines(out.model)).toEqual(['bold world']);
    expect(out.newCursorCol).toBe(3); // 'd'
  });

  it('detects basic GFM table with alignments, inline formatting, and proportional weights', () => {
    const src = [
      '## 주요 기능 단축키',
      '',
      '| 단축키 | 동작 모드 | 기능 설명 |',
      '|:---|:---:|---:|',
      '| `Ctrl + E` | 항상 (`always`) | **단일 패인 뷰 전환**: 위지윅 ⟷ 코드 |',
      '| `Ctrl + T` | 항상 | 새 탭 열기 |',
      '',
      '다음 문단',
    ].join('\n');
    const model = parseMarkdown(src);
    const layout = computeTableLayout(model);

    expect(layout[0]).toBeNull();
    expect(layout[1]).toBeNull();
    expect(layout[6]).toBeNull();
    expect(layout[7]).toBeNull();

    const header = layout[2]!;
    const sep = layout[3]!;
    const row1 = layout[4]!;
    const row2 = layout[5]!;

    expect(header.role).toBe('header');
    expect(header.isFirst).toBe(true);
    expect(header.isLast).toBe(false);
    expect(header.colCount).toBe(3);
    expect(header.alignments).toEqual(['left', 'center', 'right']);
    expect(header.tableId).toBe(1);

    expect(sep.role).toBe('separator');
    expect(sep.isFirst).toBe(false);
    expect(sep.isLast).toBe(false);
    expect(sep.tableId).toBe(1);

    expect(row1.role).toBe('body');
    expect(row1.isLast).toBe(false);
    expect(row2.role).toBe('body');
    expect(row2.isLast).toBe(true);

    // Check exact projected text slices match cell content without pipes
    const proj = projectLines(model);
    const cellText = (rowIdx: number, c: number) => {
      const span = layout[rowIdx]!.cells[c];
      return Array.from(proj[rowIdx]).slice(span.startCol, span.endCol).join('');
    };
    expect(cellText(2, 0)).toBe('단축키');
    expect(cellText(2, 1)).toBe('동작 모드');
    expect(cellText(2, 2)).toBe('기능 설명');
    expect(cellText(4, 0)).toBe('Ctrl + E');
    expect(cellText(4, 1)).toBe('항상 (always)');
    expect(cellText(4, 2)).toBe('단일 패인 뷰 전환: 위지윅 ⟷ 코드');

    // Wider third column gets larger proportional weight than first column
    expect(header.colWeights[2]).toBeGreaterThan(header.colWeights[0]);
    expect(serializeMarkdown(model)).toBe(src);
  });

  it('supports GFM tables without outer pipes and ignores pipes inside inline code or escaped pipes', () => {
    const src = [
      'Col A | Col B',
      '---|---:',
      '`a|b` | foo \\| bar',
    ].join('\n');
    const model = parseMarkdown(src);
    const layout = computeTableLayout(model);

    expect(layout[0]?.role).toBe('header');
    expect(layout[0]?.colCount).toBe(2);
    expect(layout[0]?.alignments).toEqual(['left', 'right']);
    expect(layout[2]?.role).toBe('body');

    const proj = projectLines(model);
    const body = layout[2]!;
    expect(Array.from(proj[2]).slice(body.cells[0].startCol, body.cells[0].endCol).join('')).toBe('a|b');
    expect(Array.from(proj[2]).slice(body.cells[1].startCol, body.cells[1].endCol).join('')).toBe('foo \\| bar');
  });

  it('normalizes body rows with fewer or extra cells and ignores non-table pipe lines', () => {
    const src = [
      'just | a | pipe | line',
      'not a separator',
      '',
      '| A | B |',
      '|---|---|',
      '| only one |',
      '| one | two | three |',
    ].join('\n');
    const model = parseMarkdown(src);
    const layout = computeTableLayout(model);

    expect(layout[0]).toBeNull();
    expect(layout[1]).toBeNull();
    expect(layout[3]?.role).toBe('header');
    expect(layout[5]?.cells).toHaveLength(2);
    expect(layout[5]?.cells[1].startCol).toBe(layout[5]?.cells[1].endCol);
    expect(layout[6]?.cells).toHaveLength(2);

    const proj = projectLines(model);
    const mergedCell = layout[6]!.cells[1];
    expect(Array.from(proj[6]).slice(mergedCell.startCol, mergedCell.endCol).join('')).toBe('two | three');
  });

  it('excludes revealed lines from table layout without breaking surrounding table rows and numbers multiple tables distinctly', () => {
    const src = [
      '| H1 | H2 |',
      '|---|---|',
      '| R1 | R2 |',
      '| R3 | R4 |',
      '',
      '| X | Y |',
      '|---|---|',
      '| 1 | 2 |',
    ].join('\n');
    const model = parseMarkdown(src);
    model[2] = revealLine(model[2]);
    const layout = computeTableLayout(model);

    expect(layout[0]?.tableId).toBe(1);
    expect(layout[1]?.tableId).toBe(1);
    expect(layout[2]).toBeNull(); // revealed row shown as raw markdown
    expect(layout[3]?.tableId).toBe(1);
    expect(layout[3]?.isLast).toBe(true);

    expect(layout[5]?.tableId).toBe(2);
    expect(layout[5]?.isFirst).toBe(true);
    expect(layout[7]?.tableId).toBe(2);
    expect(layout[7]?.isLast).toBe(true);
  });

  it('skips GFM table separator rows on vertical cursor navigation', () => {
    const src = ['| H1 | H2 |', '|---|---|', '| B1 | B2 |'].join('\n');
    const layout = computeTableLayout(parseMarkdown(src));

    // Down from header (0) onto separator (1) -> body (2)
    expect(resolveTableSeparatorSkipRow(layout, 0, 1, 3)).toBe(2);
    // Up from body (2) onto separator (1) -> header (0)
    expect(resolveTableSeparatorSkipRow(layout, 2, 1, 3)).toBe(0);
    // Non-separator rows pass through unchanged
    expect(resolveTableSeparatorSkipRow(layout, 0, 2, 3)).toBe(2);

    // Header + separator only edge case falls back to header (0)
    const headerOnly = computeTableLayout(parseMarkdown('| H1 | H2 |\n|---|---|'));
    expect(resolveTableSeparatorSkipRow(headerOnly, 0, 1, 2)).toBe(0);
  });

  it('snaps Normal-mode cursor off GFM table pipe delimiters and outer padding', () => {
    // "| foo | bar |   |"
    // col 0='|', 1=' ', 2..4='foo', 5=' ', 6='|', 7=' ', 8..10='bar', 11=' ', 12='|', 13..15='   ', 16='|'
    const src = '| foo | bar |   |';
    const sep = '|---|---|---|';
    const layout = computeTableLayout(parseMarkdown(`${src}\n${sep}`));
    const cells = layout[0]!.cells;

    // Vertical arrival at col 0 ('|') snaps to first cell start ('f' at col 2)
    expect(snapTableNormalCursorCol(cells, 2, 0, 0, 0)).toBe(2);
    // Stepping right from 'o' (4) onto padding (5) or '|' (6) snaps to next cell start ('b' at col 8)
    expect(snapTableNormalCursorCol(cells, 0, 4, 0, 5)).toBe(8);
    expect(snapTableNormalCursorCol(cells, 0, 4, 0, 6)).toBe(8);
    // Stepping left from 'b' (8) onto padding (7) or '|' (6) snaps to previous cell end ('o' at col 4)
    expect(snapTableNormalCursorCol(cells, 0, 8, 0, 7)).toBe(4);
    expect(snapTableNormalCursorCol(cells, 0, 8, 0, 6)).toBe(4);
    // Empty padded cell (rawStart=13..rawEnd=16) allows landing at rawStart (13)
    expect(snapTableNormalCursorCol(cells, 0, 10, 0, 11)).toBe(13);
    expect(snapTableNormalCursorCol(cells, 0, 13, 0, 13)).toBe(13);
    // End '$' on trailing '|' (16) clamps to empty cell slot (13)
    expect(snapTableNormalCursorCol(cells, 0, 2, 0, 16)).toBe(13);
    // Inside cell content stays unchanged
    expect(snapTableNormalCursorCol(cells, 0, 2, 0, 3)).toBe(3);
  });

  it('defaults non-markdown files to code view and markdown files to rendered view', () => {
    expect(isMarkdownFileName('README.md')).toBe(true);
    expect(isMarkdownFileName('/tmp/notes.MARKDOWN')).toBe(true);
    expect(isMarkdownFileName('C:\\docs\\guide.mdx')).toBe(true);
    expect(isMarkdownFileName('notes.txt')).toBe(false);
    expect(isMarkdownFileName('/tmp/.git/COMMIT_EDITMSG')).toBe(false);
    expect(isMarkdownFileName('config.toml')).toBe(false);

    expect(defaultViewModeForFile('README.md')).toBe('rendered');
    expect(defaultViewModeForFile('/path/to/plain.txt')).toBe('code');
    expect(defaultViewModeForFile('/path/to/data.json')).toBe('code');
    expect(defaultViewModeForFile('/tmp/COMMIT_EDITMSG')).toBe('code');
    expect(defaultViewModeForFile(null, true)).toBe('rendered');
    expect(defaultViewModeForFile('', false)).toBe('rendered');
  });

  it('detects multiline and single-line CommonMark 4.6 HTML blocks and ignores fenced code blocks', () => {
    const src = [
      '# Title',
      '<p align="center">',
      '  <strong>English</strong> | <a href="./README.ko.md">한국어</a>',
      '</p>',
      '',
      '<p>Single line</p>',
      '',
      '```html',
      '<div class="ignored">',
      '  not an html block',
      '</div>',
      '```',
      '',
      '<details>',
      '  <summary>More</summary>',
      '  <p>Body</p>',
      '</details>',
    ].join('\n');

    const model = parseMarkdown(src);
    const layout = computeHtmlBlockLayout(model);

    expect(layout[0]).toBeNull();
    expect(layout[1]).toEqual({
      startRow: 1,
      endRow: 3,
      role: 'start',
      rawHtml: '<p align="center">\n  <strong>English</strong> | <a href="./README.ko.md">한국어</a>\n</p>',
    });
    expect(layout[2]?.role).toBe('continuation');
    expect(layout[3]?.role).toBe('continuation');
    expect(layout[4]).toBeNull();
    expect(layout[5]).toEqual({
      startRow: 5,
      endRow: 5,
      role: 'start',
      rawHtml: '<p>Single line</p>',
    });

    // Fenced code block HTML must be ignored
    expect(layout[8]).toBeNull();
    expect(layout[9]).toBeNull();
    expect(layout[10]).toBeNull();

    // Details block
    expect(layout[13]?.role).toBe('start');
    expect(layout[13]?.startRow).toBe(13);
    expect(layout[13]?.endRow).toBe(16);
    expect(layout[14]?.role).toBe('continuation');
    expect(layout[16]?.role).toBe('continuation');

    // Original raw HTML is preserved identically
    expect(serializeMarkdown(model)).toBe(src);
  });

  it('hides HTML preview when any line in the block is revealed, while findHtmlBlockRange still locates the block', () => {
    const src = [
      '<p align="center">',
      '  <strong>English</strong> | <a href="./README.ko.md">한국어</a>',
      '</p>',
      'normal paragraph',
    ].join('\n');

    const model = parseMarkdown(src);
    model[0] = revealLine(model[0]);
    model[1] = revealLine(model[1]);
    model[2] = revealLine(model[2]);

    const layout = computeHtmlBlockLayout(model);
    expect(layout[0]).toBeNull();
    expect(layout[1]).toBeNull();
    expect(layout[2]).toBeNull();

    expect(findHtmlBlockRange(model, 0)).toEqual({ startRow: 0, endRow: 2 });
    expect(findHtmlBlockRange(model, 1)).toEqual({ startRow: 0, endRow: 2 });
    expect(findHtmlBlockRange(model, 2)).toEqual({ startRow: 0, endRow: 2 });
    expect(findHtmlBlockRange(model, 3)).toBeNull();
  });

  it('keeps all lines of a revealed HTML block raw while cursor moves inside it, and collapses all when leaving', () => {
    const src = [
      '<p align="center">',
      '  <strong>English</strong> | <a href="./README.ko.md">한국어</a>',
      '</p>',
      'after block',
    ].join('\n');

    let model = parseMarkdown(src);
    // Reveal the entire HTML block (as Ctrl+M does)
    model[0] = revealLine(model[0]);
    model[1] = revealLine(model[1]);
    model[2] = revealLine(model[2]);

    // Move cursor from row 0 to row 1 (still inside HTML block)
    let out = reparseCompletedLines(model, 0, 'n', 1, 0, 'n');
    model = out.model;
    expect(model[0].revealed).toBe(true);
    expect(model[1].revealed).toBe(true);
    expect(model[2].revealed).toBe(true);

    // Move cursor from row 1 to row 3 (outside HTML block)
    out = reparseCompletedLines(model, 1, 'n', 3, 0, 'n');
    model = out.model;
    expect(model[0].revealed).toBeFalsy();
    expect(model[1].revealed).toBeFalsy();
    expect(model[2].revealed).toBeFalsy();
    expect(serializeMarkdown(model)).toBe(src);
  });

  it('skips non-visible tag-only lines in rendered HTML blocks during vertical navigation', () => {
    const src = [
      '# md line',
      '<p align="center">',
      '  <strong>English</strong> | <a href="./README.ko.md">한국어</a>',
      '</p>',
      'next line',
    ].join('\n');

    const model = parseMarkdown(src);
    const htmlLayout = computeHtmlBlockLayout(model);

    // Moving down from row 0 (# md line) -> row 1 (<p>) skips to row 2 (visible text)
    expect(resolveHtmlSkipRow(htmlLayout, model, 0, 1, model.length)).toBe(2);
    // Moving down from row 2 -> row 3 (</p>) skips to row 4 (next line)
    expect(resolveHtmlSkipRow(htmlLayout, model, 2, 3, model.length)).toBe(4);
    // Moving up from row 4 -> row 3 (</p>) skips to row 2 (visible text)
    expect(resolveHtmlSkipRow(htmlLayout, model, 4, 3, model.length)).toBe(2);
    // Moving up from row 2 -> row 1 (<p>) skips to row 0 (# md line)
    expect(resolveHtmlSkipRow(htmlLayout, model, 2, 1, model.length)).toBe(0);
    // Already on visible row 2 -> stays on row 2
    expect(resolveHtmlSkipRow(htmlLayout, model, 0, 2, model.length)).toBe(2);
  });

  it('handles document boundaries, comment-only blocks, and revealed HTML blocks in resolveHtmlSkipRow', () => {
    // HTML block at top of document (row 0 is <p align="center">)
    const topSrc = [
      '<p align="center">',
      '  <strong>English</strong>',
      '</p>',
    ].join('\n');
    const topModel = parseMarkdown(topSrc);
    const topLayout = computeHtmlBlockLayout(topModel);

    // Moving up from row 1 to row 0 hits top boundary -> stays on nearest visible row 1
    expect(resolveHtmlSkipRow(topLayout, topModel, 1, 0, topModel.length)).toBe(1);
    // Moving down from row 1 to row 2 hits bottom boundary -> stays on nearest visible row 1
    expect(resolveHtmlSkipRow(topLayout, topModel, 1, 2, topModel.length)).toBe(1);

    // Comment-only HTML block has no visible lines -> startRow (row 1) is kept as stop, continuation rows skipped
    const commentSrc = [
      'before',
      '<!--',
      '  hidden comment',
      '-->',
      'after',
    ].join('\n');
    const commentModel = parseMarkdown(commentSrc);
    const commentLayout = computeHtmlBlockLayout(commentModel);

    expect(resolveHtmlSkipRow(commentLayout, commentModel, 0, 1, commentModel.length)).toBe(1);
    expect(resolveHtmlSkipRow(commentLayout, commentModel, 1, 2, commentModel.length)).toBe(4);
    expect(resolveHtmlSkipRow(commentLayout, commentModel, 4, 3, commentModel.length)).toBe(1);

    // Revealed HTML block -> no skipping
    topModel[0] = revealLine(topModel[0]);
    topModel[1] = revealLine(topModel[1]);
    topModel[2] = revealLine(topModel[2]);
    const revealedLayout = computeHtmlBlockLayout(topModel);
    expect(resolveHtmlSkipRow(revealedLayout, topModel, 1, 0, topModel.length)).toBe(0);
    expect(resolveHtmlSkipRow(revealedLayout, topModel, 1, 2, topModel.length)).toBe(2);
  });

  it('blocks editing and mutation keys on rendered HTML blocks while allowing navigation and cmdline', () => {
    for (const key of ['i', 'I', 'a', 'A', 'o', 'O', 'p', 'P', 'd', 'D', 'c', 'C', 'x', 'X', 'r', 'R', 's', 'S', 'J', '~', '<Del>', '<BS>']) {
      expect(isBlockedKeyOnRenderedHtml(key, 'n')).toBe(true);
    }

    for (const key of ['h', 'j', 'k', 'l', 'w', 'b', '0', '$', 'g', 'G', 'y', 'Y', 'v', 'V', ':', '/', '<Esc>', '<Down>', '<Up>']) {
      expect(isBlockedKeyOnRenderedHtml(key, 'n')).toBe(false);
    }

    // Cmdline typing is always allowed
    expect(isBlockedKeyOnRenderedHtml('i', 'c')).toBe(false);
    expect(isBlockedKeyOnRenderedHtml('p', 'c')).toBe(false);

    // Visual mode blocks case mutation u/U
    expect(isBlockedKeyOnRenderedHtml('u', 'v')).toBe(true);
    expect(isBlockedKeyOnRenderedHtml('U', 'V')).toBe(true);
    expect(isBlockedKeyOnRenderedHtml('y', 'v')).toBe(false);

    // Safety net in Insert mode blocks everything except <Esc> and <C-c>
    expect(isBlockedKeyOnRenderedHtml('a', 'i')).toBe(true);
    expect(isBlockedKeyOnRenderedHtml('<Esc>', 'i')).toBe(false);
  });

  it('parses empty blockquote lines as quote prefixes and keeps consecutive quote blocks seamless', () => {
    const emptyQuotes = parseMarkdown('>\n>>\n   >\n    >');
    expect(emptyQuotes[0].prefix).toBe('>');
    expect(emptyQuotes[0].chars).toEqual([]);
    expect(isQuotePrefix(emptyQuotes[0].prefix)).toBe(true);

    expect(emptyQuotes[1].prefix).toBe('>>');
    expect(emptyQuotes[1].chars).toEqual([]);
    expect(isQuotePrefix(emptyQuotes[1].prefix)).toBe(true);

    expect(emptyQuotes[2].prefix).toBe('   >');
    expect(emptyQuotes[2].chars).toEqual([]);
    expect(isQuotePrefix(emptyQuotes[2].prefix)).toBe(true);

    // CommonMark 5.1: 4+ leading spaces is indented code, not a blockquote
    expect(emptyQuotes[3].prefix).toBe('');
    expect(projectLines([emptyQuotes[3]])).toEqual(['    >']);
    expect(isQuotePrefix(emptyQuotes[3].prefix)).toBe(false);

    const multiLineQuote = [
      '> **Cross-platform Markdown & Text Editor**',
      '>',
      '> A cross-platform desktop editor.',
    ].join('\n');
    const model = parseMarkdown(multiLineQuote);
    expect(serializeMarkdown(model)).toBe(multiLineQuote);
    expect(projectLines(model)).toEqual([
      'Cross-platform Markdown & Text Editor',
      '',
      'A cross-platform desktop editor.',
    ]);
    expect(model.every((line) => isQuotePrefix(line.prefix))).toBe(true);

    // Typing text onto an empty '>' line serializes cleanly as '> text'
    const edited = applyProjected(model, [
      'Cross-platform Markdown & Text Editor',
      'middle text',
      'A cross-platform desktop editor.',
    ]);
    expect(serializeMarkdown(edited)).toBe(
      [
        '> **Cross-platform Markdown & Text Editor**',
        '> middle text',
        '> A cross-platform desktop editor.',
      ].join('\n')
    );
  });

  it('keeps markdown syntax unparsed inside fenced code blocks and computes code block layout with raw language label', () => {
    const src = [
      '# Title',
      '```bash',
      '# Or use the helper script',
      '- not a list **not bold**',
      '---',
      '> not a quote',
      '| a | b |',
      '| --- | --- |',
      '| 1 | 2 |',
      '```',
      '~~~',
      'plain',
      '~~~',
      '```rust',
      'fn main() {}',
    ].join('\n');

    const model = parseMarkdown(src);
    expect(serializeMarkdown(model)).toBe(src);
    expect(projectLines(model)).toEqual([
      'Title',
      '```bash',
      '# Or use the helper script',
      '- not a list **not bold**',
      '---',
      '> not a quote',
      '| a | b |',
      '| --- | --- |',
      '| 1 | 2 |',
      '```',
      '~~~',
      'plain',
      '~~~',
      '```rust',
      'fn main() {}',
    ]);

    // Inside code block, no markdown prefixes or inline bold styling
    expect(model[2].prefix).toBe('');
    expect(model[3].prefix).toBe('');
    expect(model[3].chars.every((ch) => !ch.b && !ch.i && !ch.code)).toBe(true);
    expect(model[4].prefix).toBe('');
    expect(model[5].prefix).toBe('');

    const codeLayout = computeCodeBlockLayout(model);
    expect(codeLayout[0]).toBeNull();
    expect(codeLayout[1]).toMatchObject({ role: 'fence-open', lang: 'bash', startRow: 1, endRow: 9 });
    expect(codeLayout[2]).toMatchObject({ role: 'body', lang: 'bash', isFirstBody: true, isLastBody: false });
    expect(codeLayout[8]).toMatchObject({ role: 'body', lang: 'bash', isFirstBody: false, isLastBody: true });
    expect(codeLayout[9]).toMatchObject({ role: 'fence-close', lang: 'bash', startRow: 1, endRow: 9 });

    // Tilde fence without language -> empty lang
    expect(codeLayout[10]).toMatchObject({ role: 'fence-open', lang: '', startRow: 10, endRow: 12 });
    expect(codeLayout[11]).toMatchObject({ role: 'body', lang: '', isFirstBody: true, isLastBody: true });
    expect(codeLayout[12]).toMatchObject({ role: 'fence-close', lang: '', startRow: 10, endRow: 12 });

    // Unclosed fence extends to EOF
    expect(codeLayout[13]).toMatchObject({ role: 'fence-open', lang: 'rust', startRow: 13, endRow: 14 });
    expect(codeLayout[14]).toMatchObject({ role: 'body', lang: 'rust', isFirstBody: true, isLastBody: true });

    // Pipe table inside fenced code block is ignored by computeTableLayout
    const tableLayout = computeTableLayout(model);
    expect(tableLayout[6]).toBeNull();
    expect(tableLayout[7]).toBeNull();
    expect(tableLayout[8]).toBeNull();
  });

  it('keeps edited lines inside a fenced code block as plain text on reparseCompletedLines', () => {
    const src = ['```bash', 'echo hi', '```'].join('\n');
    const model = parseMarkdown(src);
    const edited = applyProjected(model, ['```bash', '# comment **bold**', '```']);
    const reparsed = reparseCompletedLines(edited, 1, 'i', 2, 0, 'n');
    expect(reparsed.model[1].prefix).toBe('');
    expect(projectLines(reparsed.model)[1]).toBe('# comment **bold**');
    expect(reparsed.model[1].chars.every((ch) => !ch.b)).toBe(true);
    expect(serializeMarkdown(reparsed.model)).toBe(['```bash', '# comment **bold**', '```'].join('\n'));
  });
});

