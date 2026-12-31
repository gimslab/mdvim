import { describe, it, expect } from 'vitest';
import { computeCodeBlockLayout, parseMarkdown } from '../projection';
import { computeCodeHighlightMap, highlightCodeBlockLines } from './index';

describe('code block syntax highlighting', () => {
  it('highlights bash code lines with exact 1:1 codepoint alignment', () => {
    const lines = [
      'echo "hello world"',
      '# Or use the helper script',
      './scripts/dev.sh',
    ];
    const result = highlightCodeBlockLines(lines, 'bash');
    expect(result).toHaveLength(lines.length);
    for (let i = 0; i < lines.length; i++) {
      expect(result[i]).toHaveLength(Array.from(lines[i]).length);
    }

    // "echo" is a built-in, '"hello world"' is a string, '# ...' is a comment
    expect(result[0][0]).toContain('hljs-built_in');
    expect(result[0][6]).toContain('hljs-string');
    expect(result[1][0]).toContain('hljs-comment');
    expect(result[1][result[1].length - 1]).toContain('hljs-comment');
  });

  it('handles HTML special chars, unicode, and multiline block comments in TypeScript', () => {
    const lines = [
      '/* multi-line',
      '   comment 한글 */',
      'const ok = a < b && c > d ? "x" : \'y\';',
    ];
    const result = highlightCodeBlockLines(lines, 'typescript');
    expect(result).toHaveLength(3);
    for (let i = 0; i < lines.length; i++) {
      expect(result[i]).toHaveLength(Array.from(lines[i]).length);
    }

    expect(result[0][0]).toContain('hljs-comment');
    expect(result[1][3]).toContain('hljs-comment');
    expect(result[2][0]).toContain('hljs-keyword');
  });

  it('falls back gracefully for unknown or empty language names', () => {
    expect(highlightCodeBlockLines(['abc', 'def'], 'unknownlang_xyz')).toEqual([[], []]);
    expect(highlightCodeBlockLines(['abc', 'def'], '')).toEqual([[], []]);
  });

  it('maps only fenced code block body rows in computeCodeHighlightMap', () => {
    const md = [
      '# Heading',
      '```bash',
      '# comment line',
      'echo "hi"',
      '```',
      'normal text',
    ].join('\n');
    const model = parseMarkdown(md);
    const layout = computeCodeBlockLayout(model);
    const map = computeCodeHighlightMap(model, layout);

    expect(map.has(0)).toBe(false);
    expect(map.has(1)).toBe(false); // fence-open
    expect(map.has(2)).toBe(true);  // body
    expect(map.has(3)).toBe(true);  // body
    expect(map.has(4)).toBe(false); // fence-close
    expect(map.has(5)).toBe(false);

    expect(map.get(2)?.[0]).toContain('hljs-comment');
    expect(map.get(3)?.[0]).toContain('hljs-built_in');
  });
});
