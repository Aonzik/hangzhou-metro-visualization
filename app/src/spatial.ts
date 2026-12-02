import { clamp, sum } from './math';
import type { Slice, SpatialMode, Value } from './types';

// Slots use the audited interval starts: 05:15 + 15*i, not the stored end labels.
export const peakWindows = { am: [7, 15], pm: [47, 55] } as const;
export const spatialLabels: Record<SpatialMode, string> = {
  am: '早高峰 07:00–09:00',
  pm: '晚高峰 17:00–19:00',
  time: '单时段演进',
};

export function peakTotals(slice: Slice, mode: 'am' | 'pm'): [Value, Value][] {
  const [start, end] = peakWindows[mode];
  return slice.in.map((values, node) => {
    const a = values.slice(start, end),
      b = slice.out[node].slice(start, end);
    return a.includes(null) || b.includes(null) ? [null, null] : [sum(a), sum(b)];
  });
}

export function maxBubbleRadius(zoom: number) {
  const u = clamp((zoom - 10.5) / 3.5, 0, 1);
  return 17.5 + 10 * u * u * (3 - 2 * u);
}

/** Normalize within the current frame/window; do not compare a peak sum to a daily extreme. */
export function bubbleRadius(value: number, min: number, max: number, zoom: number) {
  const lo = 2.5,
    hi = maxBubbleRadius(zoom);
  if (value <= 0) return lo;
  if (max === min) return (lo + hi) / 2;
  return lo + Math.pow(clamp((value - min) / (max - min), 0, 1), 0.62) * (hi - lo);
}

export function centeredScrollOffset(
  top: number,
  height: number,
  viewport: number,
  content: number,
) {
  return clamp(top + height / 2 - viewport / 2, 0, Math.max(0, content - viewport));
}

export function hasQuadrantPosition(am: Value, pm: Value) {
  return am !== null && pm !== null && Number.isFinite(am) && Number.isFinite(pm);
}

/** SVG plot coordinates to bias values; margins must not produce a crosshair. */
export function quadrantPointer(x: number, y: number) {
  if (x < 35 || x > 295 || y < 35 || y > 295) return null;
  return { am: (x - 165) / 130, pm: (165 - y) / 130 };
}

export function biasColor(value: Value) {
  if (value === null) return 'var(--balance)';
  return `color-mix(in srgb, var(--balance), var(--${value >= 0 ? 'in' : 'out'}) ${clamp(Math.abs(value), 0, 1) * 100}%)`;
}

export function stationRole(am: Value, pm: Value) {
  if (am === null || pm === null) return '缺测 / 零流量，暂不分类';
  if (am >= 0.25 && pm <= -0.2) return '居住通勤端（早出晚归）';
  if (am <= -0.25 && pm >= 0.2) return '就业中心端（早入晚出）';
  return '复合型 / 全天均衡枢纽';
}

/** No invented midnight observations or interpolation across the overnight gap. */
export function advancePlayback(time: number, increment: number, continuous: boolean) {
  return continuous ? (time + increment) % 72 : (Math.round(time) + increment) % 73;
}
