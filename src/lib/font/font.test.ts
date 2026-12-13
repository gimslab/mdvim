import { describe, it, expect } from 'vitest';
import {
  DEFAULT_FONT_SIZE,
  MIN_FONT_SIZE,
  MAX_FONT_SIZE,
  clampFontSize,
  normalizeFontSize,
  stepFontSize,
  createWheelZoomAccumulator,
} from './index';

describe('font size utilities', () => {
  it('uses 12px default and 8px..36px bounds', () => {
    expect(DEFAULT_FONT_SIZE).toBe(12);
    expect(MIN_FONT_SIZE).toBe(8);
    expect(MAX_FONT_SIZE).toBe(36);
    expect(clampFontSize(5)).toBe(8);
    expect(clampFontSize(40)).toBe(36);
    expect(clampFontSize(14.6)).toBe(15);
  });

  it('normalizes numbers, numeric strings, out-of-range, and invalid values', () => {
    expect(normalizeFontSize(undefined)).toBe(12);
    expect(normalizeFontSize(null)).toBe(12);
    expect(normalizeFontSize(18)).toBe(18);
    expect(normalizeFontSize('16')).toBe(16);
    expect(normalizeFontSize(' 14.4 ')).toBe(14);
    expect(normalizeFontSize(4)).toBe(8);
    expect(normalizeFontSize(99)).toBe(36);
    expect(normalizeFontSize(0)).toBe(12);
    expect(normalizeFontSize(-5)).toBe(12);
    expect(normalizeFontSize(Number.NaN)).toBe(12);
    expect(normalizeFontSize(Number.POSITIVE_INFINITY)).toBe(12);
    expect(normalizeFontSize('')).toBe(12);
    expect(normalizeFontSize('abc')).toBe(12);
    expect(normalizeFontSize('invalid', 14)).toBe(14);
  });

  it('steps font size by 1px and reports min/max bounds', () => {
    expect(stepFontSize(12, 1)).toEqual({ size: 13, changed: true, bound: null });
    expect(stepFontSize(12, -1)).toEqual({ size: 11, changed: true, bound: null });

    expect(stepFontSize(35, 1)).toEqual({ size: 36, changed: true, bound: 'max' });
    expect(stepFontSize(36, 1)).toEqual({ size: 36, changed: false, bound: 'max' });

    expect(stepFontSize(9, -1)).toEqual({ size: 8, changed: true, bound: 'min' });
    expect(stepFontSize(8, -1)).toEqual({ size: 8, changed: false, bound: 'min' });
  });
});

describe('wheel zoom accumulator', () => {
  it('triggers one step per discrete mouse wheel notch', () => {
    const acc = createWheelZoomAccumulator(40, 250);
    expect(acc.consume(-120, 0, 1000)).toBe(1);
    expect(acc.consume(120, 0, 1050)).toBe(-1);
    expect(acc.consume(0, 0, 1100)).toBe(0);
  });

  it('accumulates fine trackpad deltas up to threshold and resets on direction reversal or timeout', () => {
    const acc = createWheelZoomAccumulator(40, 250);
    expect(acc.consume(-10, 0, 1000)).toBe(0);
    expect(acc.consume(-10, 0, 1020)).toBe(0);
    expect(acc.consume(-10, 0, 1040)).toBe(0);
    expect(acc.consume(-10, 0, 1060)).toBe(1);

    // Direction reversal discards prior partial delta
    expect(acc.consume(-25, 0, 2000)).toBe(0);
    expect(acc.consume(15, 0, 2020)).toBe(0);
    expect(acc.consume(25, 0, 2040)).toBe(-1);

    // Timeout (>250ms) resets stale partial delta
    expect(acc.consume(-30, 0, 3000)).toBe(0);
    expect(acc.consume(-15, 0, 3400)).toBe(0);
    expect(acc.consume(-25, 0, 3420)).toBe(1);
  });

  it('normalizes DOM_DELTA_LINE and DOM_DELTA_PAGE modes', () => {
    const acc = createWheelZoomAccumulator(40, 250);
    expect(acc.consume(-1, 1, 1000)).toBe(1);
    expect(acc.consume(1, 1, 1050)).toBe(-1);
    expect(acc.consume(-1, 2, 1100)).toBe(1);
    expect(acc.consume(1, 2, 1150)).toBe(-1);
  });
});
