import { clamp } from './math';

export interface Camera {
  cx: number;
  cy: number;
  z: number;
}

/** High-zoom, long-distance flights briefly pull back; nearby selections do not. */
export function cameraArc(from: Camera, to: Camera) {
  const pixels = Math.hypot(to.cx - from.cx, to.cy - from.cy) * 2 ** Math.min(from.z, to.z);
  return from.z >= 12.5 ? 0.65 * clamp((pixels - 180) / 800, 0, 1) : 0;
}

export function cameraFrame(from: Camera, to: Camera, progress: number): Camera {
  const t = clamp(progress, 0, 1);
  if (t === 0) return { ...from };
  if (t === 1) return { ...to };
  return {
    cx: from.cx + (to.cx - from.cx) * t,
    cy: from.cy + (to.cy - from.cy) * t,
    z: clamp(from.z + (to.z - from.z) * t - cameraArc(from, to) * Math.sin(Math.PI * t), 10, 14),
  };
}
