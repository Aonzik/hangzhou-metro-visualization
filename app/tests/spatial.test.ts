import { describe, expect, it } from 'vitest';
import { advancePlayback, biasColor, bubbleRadius, peakTotals, stationRole } from '../src/spatial';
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
  it('spans 2.3–24.5 pixels, compresses at city zoom, and handles constant/zero frames', () => {
    expect(bubbleRadius(100, 100, 900, 11)).toBe(2.3);
    expect(bubbleRadius(900, 100, 900, 11)).toBe(24.5);
    expect(bubbleRadius(900, 100, 900, 13)).toBeLessThan(24.5);
    expect(bubbleRadius(900, 100, 900, 14)).toBeGreaterThan(15);
    expect(bubbleRadius(0, 0, 0, 11)).toBe(2.3);
    expect(Number.isFinite(bubbleRadius(10, 10, 10, 11))).toBe(true);
    expect(bubbleRadius(400, 100, 900, 11)).toBeLessThan(bubbleRadius(800, 100, 900, 11));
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
