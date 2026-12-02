import { describe, expect, it } from 'vitest';
import {
  advancePlayback,
  biasColor,
  bubbleRadius,
  maxBubbleRadius,
  centeredScrollOffset,
  hasQuadrantPosition,
  quadrantPointer,
  peakTotals,
  stationRole,
} from '../src/spatial';
import type { Slice } from '../src/types';

describe('peak windows and station roles', () => {
  it('aggregates exactly eight quarter-hours and does not include boundary neighbours', () => {
    const a = Array.from({ length: 73 }, (_, i) => i),
      b = a.map((v) => v * 2);
    const slice: Slice = { in: [a], out: [b], status: [Array(73).fill('observed')] };
    expect(peakTotals(slice, 'am')).toEqual([[84, 168]]);
    expect(peakTotals(slice, 'pm')).toEqual([[404, 808]]);
    a[6] = 999999;
    a[15] = 999999;
    a[46] = 999999;
    a[55] = 999999;
    expect(peakTotals(slice, 'am')).toEqual([[84, 168]]);
    expect(peakTotals(slice, 'pm')).toEqual([[404, 808]]);
  });
  it('preserves missing peak values and zero totals distinctly', () => {
    const slice: Slice = {
      in: [Array(73).fill(0)],
      out: [Array(73).fill(0)],
      status: [Array(73).fill('observed_zero')],
    };
    expect(peakTotals(slice, 'am')).toEqual([[0, 0]]);
    slice.out[0][10] = null;
    expect(peakTotals(slice, 'am')).toEqual([[null, null]]);
    expect(peakTotals(slice, 'pm')).toEqual([[0, 0]]);
  });
  it('classifies threshold boundaries, balanced and unavailable stations', () => {
    expect(stationRole(0.25, -0.2)).toBe('居住通勤端（早出晚归）');
    expect(stationRole(-0.25, 0.2)).toBe('就业中心端（早入晚出）');
    expect(stationRole(0.249, -0.2)).toBe('复合型 / 全天均衡枢纽');
    expect(stationRole(0, 0)).toBe('复合型 / 全天均衡枢纽');
    expect(stationRole(null, 0.5)).toContain('暂不分类');
  });
});
describe('frame scale and looping', () => {
  it('smoothly expands overview bubbles through city focus to the z14 cap', () => {
    expect(maxBubbleRadius(10)).toBe(17.5);
    expect(maxBubbleRadius(11)).toBeCloseTo(18.05, 1);
    expect(maxBubbleRadius(13)).toBeCloseTo(25.5, 1);
    expect(maxBubbleRadius(14)).toBe(27.5);
    expect(maxBubbleRadius(16)).toBe(27.5);
    const early = maxBubbleRadius(11) - maxBubbleRadius(10.5),
      middle = maxBubbleRadius(12) - maxBubbleRadius(11.5);
    expect(middle).toBeGreaterThan(early * 2);
    for (let z = 10.5; z < 13.99; z += 0.01)
      expect(maxBubbleRadius(z + 0.01)).toBeGreaterThan(maxBubbleRadius(z));
    expect(maxBubbleRadius(10.50001) - maxBubbleRadius(10.5)).toBeLessThan(1e-6);
    expect(bubbleRadius(100, 100, 900, 11)).toBe(2.5);
    expect(bubbleRadius(900, 100, 900, 13)).toBeGreaterThan(bubbleRadius(900, 100, 900, 11));
    expect(bubbleRadius(0, 0, 0, 11)).toBe(2.5);
    expect(Number.isFinite(bubbleRadius(10, 10, 10, 11))).toBe(true);
    expect(bubbleRadius(400, 100, 900, 11)).toBeLessThan(bubbleRadius(800, 100, 900, 11));
  });
  it('centers interior rows and clamps first and last rows', () => {
    expect(centeredScrollOffset(600, 20, 400, 1645)).toBe(410);
    expect(centeredScrollOffset(40, 20, 400, 1645)).toBe(0);
    expect(centeredScrollOffset(1620, 20, 400, 1645)).toBe(1245);
    expect(centeredScrollOffset(20, 20, 400, 200)).toBe(0);
  });
  it('distinguishes balanced quadrant coordinates from missing or nonfinite values', () => {
    expect(hasQuadrantPosition(0, 0)).toBe(true);
    expect(hasQuadrantPosition(-0.5, 0.5)).toBe(true);
    expect(hasQuadrantPosition(null, 0.5)).toBe(false);
    expect(hasQuadrantPosition(NaN, 0.5)).toBe(false);
    expect(hasQuadrantPosition(0, Infinity)).toBe(false);
  });
  it('maps plot corners and midpoint to bias coordinates and rejects margins', () => {
    expect(quadrantPointer(35, 35)).toEqual({ am: -1, pm: 1 });
    expect(quadrantPointer(295, 295)).toEqual({ am: 1, pm: -1 });
    expect(quadrantPointer(165, 165)).toEqual({ am: 0, pm: 0 });
    expect(quadrantPointer(230, 132.5)).toEqual({ am: 0.5, pm: 0.25 });
    expect(quadrantPointer(34, 165)).toBeNull();
    expect(quadrantPointer(165, 296)).toBeNull();
  });
  it('shares positive blue, negative red, neutral gray with quadrant points', () => {
    expect(biasColor(0.6)).toContain('--in');
    expect(biasColor(-0.6)).toContain('--out');
    expect(biasColor(null)).toBe('var(--balance)');
  });
  it('wraps both modes without stopping or inventing an overnight sample', () => {
    expect(advancePlayback(71, 1, false)).toBe(72);
    expect(advancePlayback(72, 1, false)).toBe(0);
    expect(advancePlayback(71.9, 0.2, true)).toBeCloseTo(0.1);
    expect(advancePlayback(72, 0.01, true)).toBeCloseTo(0.01);
    let time = 0;
    for (let i = 0; i < 146; i++) time = advancePlayback(time, 1, false);
    expect(time).toBe(0);
  });
});
