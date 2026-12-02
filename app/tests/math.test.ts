import { describe, expect, it } from 'vitest';
import {
  bias,
  gcj02ToWgs84,
  wgs84ToGcj02,
  monotone,
  overlaps,
  placeLabels,
  separateLabels,
  timeLabel,
  analyzeSlice,
  smoothSpark,
} from '../src/math';
describe('sparkline smoothing', () => {
  it('preserves null gaps and renormalizes only valid immediate neighbors', () => {
    const values = [0, 6, null, 30, 0];
    expect(smoothSpark(values)).toEqual([0, 4, null, 20, 0]);
    expect(values).toEqual([0, 6, null, 30, 0]);
    expect(smoothSpark([null, 8, null])).toEqual([null, 8, null]);
    expect(smoothSpark([])).toEqual([]);
    expect(smoothSpark([7])).toEqual([7]);
  });
  it('softens spikes in one pass while retaining endpoints and two distinct peak positions', () => {
    const result = smoothSpark([2, 4, 12, 4, 2, 3, 10, 3, 1]);
    expect(result).toEqual([2, 5.5, 8, 5.5, 2.75, 4.5, 6.5, 4.25, 1]);
    const peaks = result.flatMap((v, i) =>
      i > 0 && i < result.length - 1 && v! > result[i - 1]! && v! > result[i + 1]! ? [i] : [],
    );
    expect(peaks).toEqual([2, 6]);
  });
});
describe('monotone temporal interpolation', () => {
  it('hits every observation and has no overshoot in rising, flat and reversing intervals', () => {
    for (const values of [
      [0, 1, 20, 21, 21, 3, 2, 0],
      [8, 8, 8],
      [0, 0, 1000, 0, 0],
    ]) {
      const f = monotone(values);
      values.forEach((v, i) => expect(f(i)).toBe(v));
      for (let i = 0; i < values.length - 1; i++)
        for (let step = 0; step <= 100; step++) {
          const v = f(i + step / 100)!;
          expect(v).toBeGreaterThanOrEqual(Math.min(values[i], values[i + 1]) - 1e-10);
          expect(v).toBeLessThanOrEqual(Math.max(values[i], values[i + 1]) + 1e-10);
        }
    }
  });
  it('never fills a missing interval or converts zero bias into balance', () => {
    const f = monotone([0, null, 10, 20]);
    expect(f(0.5)).toBeNull();
    expect(f(1.5)).toBeNull();
    expect(f(2)).toBe(10);
    expect(bias(0, 0)).toBeNull();
    expect(bias(null, 3)).toBeNull();
    expect(bias(3, 1)).toBe(0.5);
  });
  it('labels fitted and measured time honestly', () => {
    expect(timeLabel({ time: 11, continuous: false })).toBe('实测 08:00–08:15');
    expect(timeLabel({ time: 11.5, continuous: true })).toBe('拟合 08:07');
  });
});
describe('map geometry and label placement', () => {
  it('inverts GCJ-02 to sub-millimeter coordinate tolerance', () => {
    for (const [lon, lat] of [
      [120.234391, 30.167585],
      [120.16, 30.269],
      [120.44, 30.44],
    ]) {
      const recovered = wgs84ToGcj02(...gcj02ToWgs84(lon, lat));
      expect(recovered[0]).toBeCloseTo(lon, 9);
      expect(recovered[1]).toBeCloseTo(lat, 9);
    }
  });
  it('keeps eight-direction labels collision-free even for coincident stations', () => {
    const points = Array.from({ length: 80 }, (_, id) => ({
      id,
      x: 100 + (id % 10) * 20,
      y: 100 + Math.floor(id / 10) * 20,
      w: 60,
      r: 16,
    }));
    const labels = placeLabels(points, 800, 600);
    expect(labels.length).toBeGreaterThan(0);
    labels.forEach((a, i) =>
      labels.slice(i + 1).forEach((b) => expect(overlaps(a, b)).toBe(false)),
    );
  });
  it('separates all three y labels near both plot boundaries', () => {
    for (const a of [
      [10, 10, 11],
      [220, 221, 222],
    ]) {
      const result = separateLabels(a, 20, 220, 23).sort((a, b) => a - b);
      expect(result[0]).toBeGreaterThanOrEqual(20);
      expect(result[2]).toBeLessThanOrEqual(220);
      expect(result[1] - result[0]).toBeGreaterThanOrEqual(23);
      expect(result[2] - result[1]).toBeGreaterThanOrEqual(23);
    }
  });
  it('uses 07–09 and 17–19 half-open windows for daily analytics', () => {
    const a = Array(73).fill(0),
      b = Array(73).fill(0);
    a[7] = 10;
    b[47] = 10;
    const stat = analyzeSlice({ in: [a], out: [b], status: [Array(73).fill('observed')] })
      .stations[0];
    expect(stat.am).toBe(1);
    expect(stat.pm).toBe(-1);
    expect(stat.delta).toBe(-2);
  });
});
