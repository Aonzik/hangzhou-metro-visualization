import { describe, expect, it } from 'vitest';
import {
  clipSegment,
  geographyPathKind,
  geoVisible,
  placeGeography,
  prepareGeoCandidates,
  prepareGeography,
  visibleLineAnchors,
  type PreparedPlace,
} from '../src/geography';
import { mercator, overlaps } from '../src/math';
import type { Geo, GeoKind } from '../src/types';

const camera = { cx: 0, cy: 0, z: 13 };
function place(kind: GeoKind, x = 200, y = 150, name: string = kind): PreparedPlace {
  return { name, kind, anchors: [[(x - 300) / 8192, (y - 200) / 8192]], lines: [], polygons: [] };
}
describe('offline geography', () => {
  it('projects once, merges fragments by kind and name, and preserves the source', () => {
    const geo: Geo = {
      features: [
        {
          properties: { name: '干道', kind: 'road' },
          geometry: {
            type: 'MultiLineString',
            coordinates: [
              [
                [120, 30],
                [120.1, 30.1],
              ],
            ],
          },
        },
        {
          properties: { name: '水系', kind: 'water' },
          geometry: {
            type: 'LineString',
            coordinates: [
              [120, 30],
              [120.1, 30.1],
            ],
          },
        },
        {
          properties: { name: '水系', kind: 'water', anchors: [[120.2, 30.2]] },
          geometry: {
            type: 'LineString',
            coordinates: [
              [120.1, 30.1],
              [120.2, 30.2],
            ],
          },
        },
      ],
    };
    const original = structuredClone(geo),
      prepared = prepareGeography(geo);
    expect(prepared).toHaveLength(2);
    expect(prepared[0].kind).toBe('water');
    expect(prepared[0].lines).toHaveLength(2);
    expect(prepared[0].lines[0][0]).toEqual(mercator(120, 30));
    expect(prepared[0].anchors[0]).toEqual(mercator(120.2, 30.2));
    expect(prepared[1].lines).toHaveLength(1);
    expect(geo).toEqual(original);
  });
  it('isolates district polygons and water paths from reference-only features', () => {
    const polygon = { type: 'Polygon', coordinates: [] },
      line = { type: 'LineString', coordinates: [] };
    expect(geographyPathKind('district', polygon)).toBe('district');
    expect(geographyPathKind('water', polygon)).toBe('water-area');
    expect(geographyPathKind('water', line)).toBe('river');
    expect(geographyPathKind('district', line)).toBeNull();
    expect(geographyPathKind('road', polygon)).toBeNull();
    expect(geographyPathKind('subdistrict', polygon)).toBeNull();
  });
  it('clips crossing, parallel and zero-length segments without invented connections', () => {
    const box = { x: 10, y: 20, w: 100, h: 80 };
    const horizontal = clipSegment([-100, 50], [200, 50], box)!;
    expect(horizontal[0][0]).toBeCloseTo(10, 10);
    expect(horizontal[1]).toEqual([110, 50]);
    expect(clipSegment([50, 0], [50, 200], box)).toEqual([
      [50, 20],
      [50, 100],
    ]);
    expect(clipSegment([0, 0], [0, 200], box)).toBeNull();
    expect(clipSegment([50, 50], [50, 50], box)).toEqual([
      [50, 50],
      [50, 50],
    ]);
    expect(clipSegment([0, 0], [0, 0], box)).toBeNull();
  });
  it('locates a visible river midpoint after clipping and keeps disjoint banks separate', () => {
    const box = { x: 0, y: 0, w: 100, h: 100 };
    const anchors = visibleLineAnchors(
      [
        [
          [-1000, 30],
          [1000, 30],
        ],
        [
          [200, 200],
          [300, 300],
        ],
      ],
      box,
    );
    expect(anchors[0]).toEqual([50, 30]);
    expect(anchors.every(([x, y]) => x >= 0 && x <= 100 && y === 30)).toBe(true);
    const disconnected = visibleLineAnchors(
      [
        [
          [10, 10],
          [20, 10],
        ],
        [
          [80, 90],
          [90, 90],
        ],
      ],
      box,
    );
    expect(disconnected.every(([x]) => x <= 20 || x >= 80)).toBe(true);
    expect(
      visibleLineAnchors(
        [
          [
            [200, 200],
            [300, 300],
          ],
        ],
        box,
      ),
    ).toEqual([]);
  });
  it('enforces precise zoom thresholds in visibility and placement', () => {
    for (const zoom of [10, 11.799, 11.8, 12.599, 12.6, 14]) {
      expect(geoVisible('water', zoom)).toBe(true);
      expect(geoVisible('district', zoom)).toBe(true);
      expect(geoVisible('subdistrict', zoom)).toBe(zoom >= 11.8);
      expect(geoVisible('road', zoom)).toBe(zoom >= 12.6);
      for (const kind of ['water', 'district', 'subdistrict', 'road'] as GeoKind[]) {
        const candidate = { ...place(kind), anchors: [[0, 0] as [number, number]] };
        expect(placeGeography([candidate], { ...camera, z: zoom }, 600, 400, []).length).toBe(
          Number(geoVisible(kind, zoom)),
        );
      }
    }
  });
  it('respects water > district > subdistrict > road regardless of source order', () => {
    const kinds: GeoKind[] = ['water', 'district', 'subdistrict', 'road'];
    for (let i = 0; i < kinds.length; i++) {
      const candidates = kinds
        .slice(i)
        .reverse()
        .map((kind) => place(kind));
      expect(placeGeography(candidates, camera, 600, 400, []).map((p) => p.kind)).toEqual([
        kinds[i],
      ]);
    }
  });
  it('chooses alternative real anchors around station and HUD obstacles with no overlaps', () => {
    const a = place('district', 150, 100, '行政区'),
      b = place('road', 150, 100, '城市干道');
    a.anchors.push(place('district', 300, 200).anchors[0]);
    b.anchors.push(place('road', 450, 300).anchors[0]);
    const obstacles = [
      { x: 100, y: 50, w: 100, h: 100 },
      { x: 0, y: 0, w: 600, h: 35 },
    ];
    const labels = placeGeography([b, a], camera, 600, 400, obstacles);
    expect(labels).toHaveLength(2);
    for (const label of labels) expect(obstacles.some((b) => overlaps(label, b))).toBe(false);
    expect(overlaps(labels[0], labels[1])).toBe(false);
    expect(placeGeography([a], camera, 600, 400, [{ x: 0, y: 0, w: 600, h: 400 }])).toEqual([]);
  });
  it('reuses immutable projected candidates while growing bubbles require a new placement', () => {
    const a = place('district', 200, 150, '区域');
    a.anchors.push(place('district', 400, 250).anchors[0]);
    const cache = prepareGeoCandidates([a], camera, 600, 400),
      original = structuredClone(cache);
    const initial = placeGeography([a], camera, 600, 400, [], cache);
    const bubble = { x: 175, y: 125, w: 50, h: 50 };
    const moved = placeGeography([a], camera, 600, 400, [bubble], cache);
    expect(moved).toHaveLength(1);
    expect(moved[0].x).toBeGreaterThan(initial[0].x);
    expect(overlaps(moved[0], bubble)).toBe(false);
    expect(placeGeography([a], camera, 600, 400, [], cache)).toEqual(initial);
    expect(cache).toEqual(original);
  });
});
