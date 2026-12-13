export const DEFAULT_FONT_SIZE = 12;
export const MIN_FONT_SIZE = 8;
export const MAX_FONT_SIZE = 36;
export const FONT_SIZE_STEP = 1;
export const WHEEL_ZOOM_THRESHOLD = 40;
export const WHEEL_ACCUMULATOR_RESET_MS = 250;

export function clampFontSize(size: number): number {
  return Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, Math.round(size)));
}

export function normalizeFontSize(value: unknown, fallback = DEFAULT_FONT_SIZE): number {
  const safeFallback = clampFontSize(
    typeof fallback === 'number' && Number.isFinite(fallback) && fallback > 0
      ? fallback
      : DEFAULT_FONT_SIZE
  );

  let num: number;
  if (typeof value === 'number') {
    num = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return safeFallback;
    num = Number(trimmed);
  } else {
    return safeFallback;
  }

  if (!Number.isFinite(num) || num <= 0) {
    return safeFallback;
  }

  return clampFontSize(Math.round(num));
}

export function stepFontSize(
  current: number,
  deltaSteps: number
): { size: number; changed: boolean; bound: 'min' | 'max' | null } {
  const next = clampFontSize(current + deltaSteps * FONT_SIZE_STEP);
  const changed = next !== current;
  let bound: 'min' | 'max' | null = null;
  if (deltaSteps > 0 && next >= MAX_FONT_SIZE) {
    bound = 'max';
  } else if (deltaSteps < 0 && next <= MIN_FONT_SIZE) {
    bound = 'min';
  }
  return { size: next, changed, bound };
}

export function createWheelZoomAccumulator(
  threshold = WHEEL_ZOOM_THRESHOLD,
  resetMs = WHEEL_ACCUMULATOR_RESET_MS
): {
  consume: (deltaY: number, deltaMode?: number, nowMs?: number) => -1 | 0 | 1;
  reset: () => void;
} {
  let acc = 0;
  let lastTs = 0;

  function reset(): void {
    acc = 0;
    lastTs = 0;
  }

  function consume(deltaY: number, deltaMode = 0, nowMs = Date.now()): -1 | 0 | 1 {
    if (!Number.isFinite(deltaY) || deltaY === 0) {
      return 0;
    }

    let normalized: number;
    if (deltaMode === 1) {
      normalized = deltaY * threshold;
    } else if (deltaMode === 2) {
      normalized = deltaY * threshold * 3;
    } else {
      normalized = deltaY;
    }

    if (!Number.isFinite(normalized) || normalized === 0) {
      return 0;
    }

    if (Math.abs(normalized) >= threshold) {
      acc = 0;
      lastTs = nowMs;
      return normalized < 0 ? 1 : -1;
    }

    if (acc !== 0 && (nowMs - lastTs > resetMs || (acc < 0 && normalized > 0) || (acc > 0 && normalized < 0))) {
      acc = 0;
    }

    acc += normalized;
    lastTs = nowMs;

    if (Math.abs(acc) >= threshold) {
      const step: -1 | 1 = acc < 0 ? 1 : -1;
      acc = 0;
      return step;
    }

    return 0;
  }

  return { consume, reset };
}
