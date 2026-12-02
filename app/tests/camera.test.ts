import { describe, expect, it } from 'vitest';
import { cameraArc, cameraFrame } from '../src/camera';

describe('camera flights', () => {
  const from = { cx: 210, cy: 100, z: 13 },
    far = { cx: 210.2, cy: 100.15, z: 13 };
  it('lands exactly on either endpoint, including clamped progress', () => {
    expect(cameraFrame(from, far, -1)).toEqual(from);
    expect(cameraFrame(from, far, 0)).toEqual(from);
    expect(cameraFrame(from, far, 1)).toEqual(far);
    expect(cameraFrame(from, far, 2)).toEqual(far);
  });
  it('pulls back on long high-zoom flights and interpolates the projected center', () => {
    expect(cameraArc(from, far)).toBeCloseTo(0.65);
    const middle = cameraFrame(from, far, 0.5);
    expect(middle.cx).toBeCloseTo(210.1);
    expect(middle.cy).toBeCloseTo(100.075);
    expect(middle.z).toBeCloseTo(12.35);
    expect(cameraFrame(from, far, 0.25).z).toBeCloseTo(cameraFrame(from, far, 0.75).z);
  });
  it('avoids unnecessary pullback for nearby stations and overview arrivals', () => {
    expect(cameraArc(from, { ...from, cx: 210.001 })).toBe(0);
    const overview = { ...from, z: 10.5 };
    expect(cameraArc(overview, far)).toBe(0);
    let previous = overview.z;
    for (let i = 0; i <= 100; i++) {
      const frame = cameraFrame(overview, far, i / 100);
      expect(frame.z).toBeGreaterThanOrEqual(previous);
      expect(frame.z).toBeLessThanOrEqual(14);
      previous = frame.z;
    }
  });
});
