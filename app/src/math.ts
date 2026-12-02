import type { Clock, Frame, Value, Slice, Analysis } from './types';
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const bias = (a: Value, b: Value): Value =>
  a === null || b === null || a + b === 0 ? null : (a - b) / (a + b);
export const sum = (v: Value[]) => v.reduce<number>((s, x) => s + (x ?? 0), 0);
/** One weighted pass for index sparklines; preserve endpoints and never bridge missing samples. */
export function smoothSpark(values: Value[]): Value[] {
  return values.map((value, i) => {
    if (value === null || i === 0 || i === values.length - 1) return value;
    let total = value * 0.5,
      weight = 0.5;
    for (const neighbor of [values[i - 1], values[i + 1]]) {
      if (neighbor !== null) {
        total += neighbor * 0.25;
        weight += 0.25;
      }
    }
    return total / weight;
  });
}
const numberFormats = new Map<number, Intl.NumberFormat>();
export const format = (v: Value, digits = 0) => {
  if (v === null) return '—';
  let formatter = numberFormats.get(digits);
  if (!formatter) {
    formatter = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: digits });
    numberFormats.set(digits, formatter);
  }
  return formatter.format(v);
};
export const hhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(Math.floor(minutes % 60)).padStart(2, '0')}`;
export function timeLabel(f: Frame) {
  const m = 315 + f.time * 15;
  return f.continuous ? `拟合 ${hhmm(m)}` : `实测 ${hhmm(m)}–${hhmm(m + 15)}`;
}
export function createClock(): Clock {
  const listeners = new Set<(f: Frame) => void>();
  return {
    current: { time: 11, continuous: true },
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    set(f) {
      this.current = f;
      listeners.forEach((fn) => fn(f));
    },
  };
}
/** Fritsch–Carlson monotone Hermite interpolation, with no interpolation across missing data. */
export function monotone(values: Value[]): (x: number) => Value {
  const n = values.length,
    d: Value[] = [],
    m: number[] = Array(n).fill(0);
  for (let i = 0; i < n - 1; i++)
    d.push(values[i] === null || values[i + 1] === null ? null : values[i + 1]! - values[i]!);
  m[0] = d[0] ?? 0;
  m[n - 1] = d[n - 2] ?? 0;
  for (let i = 1; i < n - 1; i++)
    m[i] =
      d[i - 1] === null || d[i] === null || d[i - 1]! * d[i]! <= 0 ? 0 : (d[i - 1]! + d[i]!) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === null) continue;
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i]!,
      b = m[i + 1] / d[i]!,
      norm = Math.hypot(a, b);
    if (norm > 3) {
      m[i] = ((3 * a) / norm) * d[i]!;
      m[i + 1] = ((3 * b) / norm) * d[i]!;
    }
  }
  return (x: number) => {
    const p = clamp(x, 0, n - 1),
      i = Math.floor(p),
      t = p - i;
    if (t === 0 || i === n - 1) return values[i];
    if (values[i] === null || values[i + 1] === null) return null;
    return (
      (2 * t ** 3 - 3 * t * t + 1) * values[i]! +
      (t ** 3 - 2 * t * t + t) * m[i] +
      (-2 * t ** 3 + 3 * t * t) * values[i + 1]! +
      (t ** 3 - t * t) * m[i + 1]
    );
  };
}
export function wgs84ToGcj02(lon: number, lat: number): [number, number] {
  if (lon < 72.004 || lon > 137.8347 || lat < 0.8293 || lat > 55.8271) return [lon, lat];
  const x = lon - 105,
    y = lat - 35,
    p = Math.PI;
  let a = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  a +=
    ((20 * Math.sin(6 * x * p) + 20 * Math.sin(2 * x * p)) * 2) / 3 +
    ((20 * Math.sin(y * p) + 40 * Math.sin((y / 3) * p)) * 2) / 3 +
    ((160 * Math.sin((y / 12) * p) + 320 * Math.sin((y * p) / 30)) * 2) / 3;
  let b = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  b +=
    ((20 * Math.sin(6 * x * p) + 20 * Math.sin(2 * x * p)) * 2) / 3 +
    ((20 * Math.sin(x * p) + 40 * Math.sin((x / 3) * p)) * 2) / 3 +
    ((150 * Math.sin((x / 12) * p) + 300 * Math.sin((x / 30) * p)) * 2) / 3;
  const rad = (lat / 180) * p,
    magic = 1 - 0.006693421622965943 * Math.sin(rad) ** 2;
  return [
    lon + (b * 180) / ((6378245 / Math.sqrt(magic)) * Math.cos(rad) * p),
    lat + (a * 180) / (((6378245 * (1 - 0.006693421622965943)) / (magic * Math.sqrt(magic))) * p),
  ];
}
export function gcj02ToWgs84(lon: number, lat: number): [number, number] {
  let x = lon,
    y = lat;
  for (let i = 0; i < 8; i++) {
    const [a, b] = wgs84ToGcj02(x, y);
    x -= a - lon;
    y -= b - lat;
  }
  return [x, y];
}
export function mercator(lon: number, lat: number): [number, number] {
  return [
    ((lon + 180) / 360) * 256,
    ((1 - Math.asinh(Math.tan((clamp(lat, -85, 85) * Math.PI) / 180)) / Math.PI) / 2) * 256,
  ];
}
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export function overlaps(a: Box, b: Box) {
  return a.x < b.x + b.w + 3 && a.x + a.w + 3 > b.x && a.y < b.y + b.h + 3 && a.y + a.h + 3 > b.y;
}
export function placeLabels(
  points: { id: number; x: number; y: number; w: number; r: number }[],
  width: number,
  height: number,
) {
  const placed: (Box & { id: number })[] = [];
  const obstacles = points.map((p) => ({ x: p.x - p.r, y: p.y - p.r, w: p.r * 2, h: p.r * 2 }));
  for (const p of points) {
    const gap = p.r + 7,
      h = 16;
    const candidates = [
      [gap, -h / 2],
      [-gap - p.w, -h / 2],
      [-p.w / 2, -gap - h],
      [-p.w / 2, gap],
      [gap, -gap - h],
      [-gap - p.w, -gap - h],
      [gap, gap],
      [-gap - p.w, gap],
    ];
    for (const [dx, dy] of candidates) {
      const b = { id: p.id, x: p.x + dx, y: p.y + dy, w: p.w, h };
      if (
        b.x < 3 ||
        b.y < 3 ||
        b.x + b.w > width - 3 ||
        b.y + b.h > height - 3 ||
        placed.some((a) => overlaps(a, b)) ||
        obstacles.some((a) => overlaps(a, b))
      )
        continue;
      placed.push(b);
      break;
    }
  }
  return placed;
}
export function separateLabels(values: number[], low: number, high: number, gap: number) {
  const sorted = values.map((y, id) => ({ y: clamp(y, low, high), id })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < sorted.length; i++)
    sorted[i].y = Math.max(sorted[i].y, sorted[i - 1].y + gap);
  if (sorted.at(-1)!.y > high) {
    sorted.at(-1)!.y = high;
    for (let i = sorted.length - 2; i >= 0; i--)
      sorted[i].y = Math.min(sorted[i].y, sorted[i + 1].y - gap);
  }
  return sorted.sort((a, b) => a.id - b.id).map((p) => p.y);
}
export function analyzeSlice(s: Slice): Analysis {
  const stations = s.in.map((a, node) => {
    const b = s.out[node];
    const win = (lo: number, hi: number) =>
      a.slice(lo, hi).includes(null) || b.slice(lo, hi).includes(null)
        ? null
        : bias(sum(a.slice(lo, hi)), sum(b.slice(lo, hi)));
    const am = win(7, 15),
      pm = win(47, 55);
    return {
      node,
      am,
      pm,
      delta: am === null || pm === null ? null : pm - am,
      total: sum(a) + sum(b),
      complete: !a.includes(null) && !b.includes(null),
    };
  });
  const rhythms = s.in.map((a, n) =>
    a.map((v, i) => (v === null || s.out[n][i] === null ? null : v + s.out[n][i]!)),
  );
  const corr = (a: Value[], b: Value[]) => {
    const pairs = a.flatMap((x, i) => (x === null || b[i] === null ? [] : [[x, b[i]!]]));
    if (pairs.length < 2) return null;
    const ax = pairs.reduce((t, p) => t + p[0], 0) / pairs.length,
      ay = pairs.reduce((t, p) => t + p[1], 0) / pairs.length;
    const den = Math.sqrt(
      pairs.reduce((t, p) => t + (p[0] - ax) ** 2, 0) *
        pairs.reduce((t, p) => t + (p[1] - ay) ** 2, 0),
    );
    return den ? pairs.reduce((t, p) => t + (p[0] - ax) * (p[1] - ay), 0) / den : null;
  };
  return { stations, similarity: rhythms.map((a) => rhythms.map((b) => corr(a, b))) };
}
