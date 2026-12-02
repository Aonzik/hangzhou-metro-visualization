import { mercator, overlaps, type Box } from './math';
import type { Geo, GeoKind, Geometry } from './types';
import type { Camera } from './camera';

export type Point = [number, number];
export interface PreparedPlace {
  name: string;
  kind: GeoKind;
  anchors: Point[];
  lines: Point[][];
  polygons: Point[][][];
}
export const geoPriority: Record<GeoKind, number> = {
  water: 0,
  district: 1,
  subdistrict: 2,
  road: 3,
};
export const geoType: Record<GeoKind, { font: number; spacing: number }> = {
  water: { font: 12, spacing: 1.2 },
  district: { font: 14, spacing: 2.5 },
  subdistrict: { font: 10.5, spacing: 0.4 },
  road: { font: 10, spacing: 0.2 },
};
export const geoVisible = (kind: GeoKind, zoom: number) =>
  kind === 'road' ? zoom >= 12.6 : kind === 'subdistrict' ? zoom >= 11.8 : true;

/** Project immutable WGS84 geography once, not on each camera frame. */
export function prepareGeography(geo: Geo): PreparedPlace[] {
  const groups = new Map<string, PreparedPlace>();
  const line = (coords: number[][]) => coords.map((p) => mercator(p[0], p[1]) as Point);
  for (const { properties: p, geometry: g } of geo.features) {
    const key = `${p.kind}:${p.name}`;
    const place = groups.get(key) ?? {
      name: p.name,
      kind: p.kind,
      anchors: [],
      lines: [],
      polygons: [],
    };
    place.anchors.push(...line(p.anchors ?? []));
    if (g.type === 'LineString') place.lines.push(line(g.coordinates as number[][]));
    if (g.type === 'MultiLineString')
      place.lines.push(...(g.coordinates as number[][][]).map(line));
    const polygons =
      g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    place.polygons.push(...(polygons as number[][][][]).map((poly) => poly.map(line)));
    groups.set(key, place);
  }
  return [...groups.values()].sort((a, b) => geoPriority[a.kind] - geoPriority[b.kind]);
}

export function clipSegment(a: Point, b: Point, box: Box): [Point, Point] | null {
  const dx = b[0] - a[0],
    dy = b[1] - a[1];
  let lo = 0,
    hi = 1;
  for (const [p, q] of [
    [-dx, a[0] - box.x],
    [dx, box.x + box.w - a[0]],
    [-dy, a[1] - box.y],
    [dy, box.y + box.h - a[1]],
  ]) {
    if (p === 0) {
      if (q < 0) return null;
    } else if (p < 0) lo = Math.max(lo, q / p);
    else hi = Math.min(hi, q / p);
    if (lo > hi) return null;
  }
  return [
    [a[0] + lo * dx, a[1] + lo * dy],
    [a[0] + hi * dx, a[1] + hi * dy],
  ];
}

/** Clip first, then sample arc length: even a river whose original midpoint is offscreen is named. */
export function visibleLineAnchors(lines: Point[][], box: Box): Point[] {
  const parts: Point[][] = [];
  for (const line of lines) {
    let current: Point[] | null = null;
    for (let i = 1; i < line.length; i++) {
      const clipped = clipSegment(line[i - 1], line[i], box);
      if (!clipped) {
        current = null;
        continue;
      }
      if (
        current &&
        Math.hypot(current.at(-1)![0] - clipped[0][0], current.at(-1)![1] - clipped[0][1]) < 0.01
      )
        current.push(clipped[1]);
      else {
        current = [...clipped];
        parts.push(current);
      }
    }
  }
  const metrics = parts.map((line) => ({
    line,
    lengths: line.slice(1).map((p, i) => Math.hypot(p[0] - line[i][0], p[1] - line[i][1])),
  }));
  metrics.sort(
    (a, b) => b.lengths.reduce((s, n) => s + n, 0) - a.lengths.reduce((s, n) => s + n, 0),
  );
  const anchors: Point[] = [];
  for (const fraction of [0.5, 0.25, 0.75, 0.125, 0.875, 0.375, 0.625, 0.05, 0.95]) {
    for (const { line, lengths } of metrics) {
      let distance = lengths.reduce((s, n) => s + n, 0) * fraction;
      for (let i = 0; i < lengths.length; i++) {
        if (lengths[i] && distance <= lengths[i]) {
          const t = distance / lengths[i];
          anchors.push([
            line[i][0] + t * (line[i + 1][0] - line[i][0]),
            line[i][1] + t * (line[i + 1][1] - line[i][1]),
          ]);
          break;
        }
        distance -= lengths[i];
      }
    }
  }
  return anchors;
}

function inRing(p: Point, ring: Point[]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i],
      b = ring[j];
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      inside = !inside;
  }
  return inside;
}
function inPolygon(p: Point, poly: Point[][]) {
  return inRing(p, poly[0]) && !poly.slice(1).some((r) => inRing(p, r));
}
function polygonCandidates(polygons: Point[][][], box: Box): Point[] {
  const result: Point[] = [];
  for (const poly of polygons) {
    const xs = poly[0].map((p) => p[0]),
      ys = poly[0].map((p) => p[1]);
    const left = Math.max(box.x, Math.min(...xs)),
      right = Math.min(box.x + box.w, Math.max(...xs));
    const top = Math.max(box.y, Math.min(...ys)),
      bottom = Math.min(box.y + box.h, Math.max(...ys));
    if (left >= right || top >= bottom) continue;
    const points: Point[] = [];
    for (let y = 0; y < 13; y++)
      for (let x = 0; x < 13; x++) {
        const p: Point = [
          left + ((x + 0.5) / 13) * (right - left),
          top + ((y + 0.5) / 13) * (bottom - top),
        ];
        if (inPolygon(p, poly)) points.push(p);
      }
    points.sort(
      (a, b) =>
        Math.hypot(a[0] - (left + right) / 2, a[1] - (top + bottom) / 2) -
        Math.hypot(b[0] - (left + right) / 2, b[1] - (top + bottom) / 2),
    );
    result.push(...points);
  }
  return result;
}

export interface GeoLabel extends Box {
  name: string;
  kind: GeoKind;
  font: number;
  spacing: number;
}
export interface GeoCandidates {
  name: string;
  kind: GeoKind;
  candidates: GeoLabel[];
}
export function prepareGeoCandidates(
  places: PreparedPlace[],
  camera: Camera,
  width: number,
  height: number,
): GeoCandidates[] {
  const scale = 2 ** camera.z;
  const project = (p: Point): Point => [
    (p[0] - camera.cx) * scale + width / 2,
    (p[1] - camera.cy) * scale + height / 2,
  ];
  const viewport = { x: 8, y: 8, w: width - 16, h: height - 16 };
  const groups: GeoCandidates[] = [];
  for (const place of [...places].sort((a, b) => geoPriority[a.kind] - geoPriority[b.kind])) {
    if (!geoVisible(place.kind, camera.z)) continue;
    const { font, spacing } = geoType[place.kind];
    // Conservative full-width CJK metrics include a 2px safety margin around the ink.
    const w = place.name.length * (font + spacing) + 4,
      h = font + 6;
    const lines = place.lines.map((l) => l.map(project));
    const polygons = place.polygons.map((poly) => poly.map((r) => r.map(project)));
    const anchors = lines.length ? visibleLineAnchors(lines, viewport) : place.anchors.map(project);
    if (polygons.length) anchors.push(...polygonCandidates(polygons, viewport));
    const offsets =
      place.kind === 'water'
        ? [
            [0, 0],
            [0, -14],
            [0, 14],
            [-16, 0],
            [16, 0],
            [0, -26],
            [0, 26],
            [-26, 0],
            [26, 0],
            [-26, -20],
            [-26, 20],
            [26, -20],
            [26, 20],
            [-40, 0],
            [40, 0],
          ]
        : [[0, 0]];
    const candidates: GeoLabel[] = [];
    for (const anchor of anchors) {
      for (const [dx, dy] of offsets) {
        const b = { x: anchor[0] + dx - w / 2, y: anchor[1] + dy - h / 2, w, h };
        if (b.x < 8 || b.y < 8 || b.x + w > width - 8 || b.y + h > height - 8) continue;
        candidates.push({ ...b, name: place.name, kind: place.kind, font, spacing });
      }
    }
    if (candidates.length) groups.push({ name: place.name, kind: place.kind, candidates });
  }
  return groups;
}

/** Candidate projection is cached during playback; only inexpensive boxes are tested per frame. */
export function placeGeography(
  places: PreparedPlace[],
  camera: Camera,
  width: number,
  height: number,
  obstacles: Box[],
  cache?: GeoCandidates[],
): GeoLabel[] {
  const placed: GeoLabel[] = [];
  for (const group of cache ?? prepareGeoCandidates(places, camera, width, height)) {
    const candidate = group.candidates.find(
      (b) => !obstacles.some((o) => overlaps(o, b)) && !placed.some((o) => overlaps(o, b)),
    );
    if (candidate) placed.push(candidate);
  }
  return placed;
}

export function geographyPathKind(kind: GeoKind, geometry: Geometry) {
  if (kind === 'district' && ['Polygon', 'MultiPolygon'].includes(geometry.type)) return 'district';
  if (kind !== 'water') return null;
  return geometry.type === 'LineString'
    ? 'river'
    : ['Polygon', 'MultiPolygon'].includes(geometry.type)
      ? 'water-area'
      : null;
}
