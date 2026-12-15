import { Icon } from './Icon';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { animate, stagger } from 'animejs';
import { interpolateRgb } from 'd3';
import { useMapCamera } from './useMapCamera';
import {
  geographyPathKind,
  placeGeography,
  prepareGeoCandidates,
  prepareGeography,
} from './geography';
import type { Box } from './math';
import { bubbleRadius, maxBubbleRadius, peakTotals, spatialLabels } from './spatial';
import { bias, clamp, format, gcj02ToWgs84, mercator, monotone, placeLabels } from './math';
import type { Clock, Dataset, Geometry, Slice, SpatialMode } from './types';

interface Props {
  data: Dataset;
  slice: Slice;
  clock: Clock;
  selected: number;
  onSelect: (id: number) => void;
  dark: boolean;
  motion: boolean;
  similar: number[];
  focus: number;
  spatialMode: SpatialMode;
  onSpatialMode: (mode: SpatialMode) => void;
}
const CENTER = mercator(120.2, 30.265);
export function Map({
  data,
  slice,
  clock,
  selected,
  onSelect,
  dark,
  motion,
  similar,
  focus,
  spatialMode,
  onSpatialMode,
}: Props) {
  const host = useRef<HTMLDivElement>(null),
    svg = useRef<SVGSVGElement>(null),
    drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null);
  const [size, setSize] = useState({ w: 700, h: 600 });
  const [controlBoxes, setControlBoxes] = useState<Box[]>([]);
  const projectedGeometry = useMemo(() => {
    const result = new globalThis.Map<Geometry, { points: number[][]; closed: boolean }[]>();
    for (const { geometry: g } of data.geo.features) {
      const rings =
        g.type === 'Polygon'
          ? (g.coordinates as number[][][])
          : g.type === 'MultiPolygon'
            ? (g.coordinates as number[][][][]).flat()
            : g.type === 'LineString'
              ? [g.coordinates as number[][]]
              : [];
      result.set(
        g,
        rings.map((ring) => ({
          points: ring.map(([lng, lat]) => mercator(lng, lat)),
          closed: g.type !== 'LineString',
        })),
      );
    }
    return result;
  }, [data.geo]);
  const geography = useMemo(() => prepareGeography(data.geo), [data.geo]);
  const { view, current, ready, animating, initialize, moveTo, manual, interrupt } = useMapCamera(
    { cx: CENTER[0], cy: CENTER[1], z: 11.2 },
    motion,
  );
  const hoverAfter = useRef(0);
  const lastFocus = useRef(0);
  const overview = useRef<{ cx: number; cy: number; z: number } | null>(null);
  const [mode, setMode] = useState('street'),
    [opacity, setOpacity] = useState(0.65),
    [tip, setTip] = useState<number | null>(null);
  const positions = useMemo(
    () => data.stations.map((s) => mercator(...gcj02ToWgs84(s.longitude_gcj02, s.latitude_gcj02))),
    [data],
  );
  const extent = useMemo(() => {
    const xs = positions.map((p) => p[0]),
      ys = positions.map((p) => p[1]);
    return {
      xmin: Math.min(...xs),
      xmax: Math.max(...xs),
      ymin: Math.min(...ys),
      ymax: Math.max(...ys),
    };
  }, [positions]);
  const fitView = (w: number, h: number) => {
    const canvas = host.current!;
    const origin = canvas.getBoundingClientRect();
    const bounds = (selector: string) => {
      const r = canvas.querySelector(selector)!.getBoundingClientRect();
      return {
        left: r.left - origin.left - 1,
        top: r.top - origin.top - 1,
        right: r.right - origin.left + 1,
        bottom: r.bottom - origin.top + 1,
      };
    };
    const huds = [
      bounds('.map-coordinate'),
      bounds('.map-zoom'),
      bounds('.map-legend'),
      bounds('.attribution'),
    ];
    const cx0 = (extent.xmin + extent.xmax) / 2,
      cy0 = (extent.ymin + extent.ymax) / 2;
    // Check 2D clearance against canvas bounds and corner HUD boxes instead of subtracting full bands.
    const findPan = (z: number) => {
      const scale = 2 ** z,
        pad = maxBubbleRadius(z) + 4;
      let minX = Infinity,
        maxX = -Infinity,
        minY = Infinity,
        maxY = -Infinity;
      const base = positions.map((p, id) => {
        const x = (p[0] - cx0) * scale + w / 2 + (id === 10 ? -7 : id === 51 ? 7 : 0),
          y = (p[1] - cy0) * scale + h / 2;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        return [x, y] as const;
      });
      const oxMin = pad - minX,
        oxMax = w - pad - maxX,
        oyMin = pad - minY,
        oyMax = h - pad - maxY;
      if (oxMin > oxMax || oyMin > oyMax) return null;
      const clear = (ox: number, oy: number) =>
        base.every(([bx, by]) => {
          const sx = bx + ox,
            sy = by + oy;
          return huds.every(
            (hud) =>
              sx + pad <= hud.left ||
              sx - pad >= hud.right ||
              sy + pad <= hud.top ||
              sy - pad >= hud.bottom,
          );
        });
      const cxShift = clamp(0, oxMin, oxMax),
        cyShift = clamp(0, oyMin, oyMax);
      if (clear(cxShift, cyShift)) return { ox: cxShift, oy: cyShift };
      const candidates: Array<{ ox: number; oy: number; dist: number }> = [];
      for (let ix = 0; ix <= 12; ix++) {
        const ox = oxMin + ((oxMax - oxMin) * ix) / 12;
        for (let iy = 0; iy <= 12; iy++) {
          const oy = oyMin + ((oyMax - oyMin) * iy) / 12;
          candidates.push({ ox, oy, dist: ox * ox + oy * oy });
        }
      }
      candidates.sort((a, b) => a.dist - b.dist);
      for (const c of candidates) {
        if (clear(c.ox, c.oy)) return { ox: c.ox, oy: c.oy };
      }
      return null;
    };
    const spanX = Math.max(1e-9, extent.xmax - extent.xmin),
      spanY = Math.max(1e-9, extent.ymax - extent.ymin);
    const zUpper = clamp(
      Math.log2(Math.min(Math.max(1, w - 40) / spanX, Math.max(1, h - 40) / spanY)),
      10,
      11.38,
    );
    const minPan = findPan(10);
    let lo = minPan ? 10 : 9.2,
      hi = zUpper,
      bestZ = lo,
      bestPan = minPan ?? findPan(lo) ?? { ox: 0, oy: 0 };
    const topPan = findPan(hi);
    if (topPan) {
      bestZ = hi;
      bestPan = topPan;
    } else {
      for (let pass = 0; pass < 18; pass++) {
        const mid = (lo + hi) / 2,
          pan = findPan(mid);
        if (pan) {
          lo = mid;
          bestZ = mid;
          bestPan = pan;
        } else {
          hi = mid;
        }
      }
    }
    const scale = 2 ** bestZ;
    return {
      cx: cx0 - bestPan.ox / scale,
      cy: cy0 - bestPan.oy / scale,
      z: bestZ,
    };
  };
  const samplers = useMemo(
    () => slice.in.map((a, i) => [monotone(a), monotone(slice.out[i])]),
    [slice],
  );
  const scale = 2 ** view.z;
  const screen = (p: number[]) => [
    (p[0] - view.cx) * scale + size.w / 2,
    (p[1] - view.cy) * scale + size.h / 2,
  ];
  const points = positions.map((p, id) => {
    const [x, y] = screen(p);
    return { id, x: x + (id === 10 ? -7 : id === 51 ? 7 : 0), y };
  });
  const peaks = useMemo(
    () => (spatialMode === 'time' ? null : peakTotals(slice, spatialMode)),
    [slice, spatialMode],
  );
  const maxRadius = maxBubbleRadius(view.z);
  const labels = placeLabels(
    [...points]
      .sort((a, b) => (a.id === selected ? -1 : b.id === selected ? 1 : 0))
      .map((p) => ({
        ...p,
        w: (data.stations[p.id].name_2019.length + (p.id === 10 || p.id === 51 ? 3 : 0)) * 12,
        r: maxRadius + 2,
      })),
    size.w,
    size.h,
  );
  const tileSet = useMemo(() => new Set(data.manifest.tiles), [data]);
  const geoCandidates = useMemo(
    () =>
      prepareGeoCandidates(geography, view, size.w, size.h).map((place) => ({
        ...place,
        candidates: place.candidates.map((candidate) => {
          const font = Math.max(11, candidate.font);
          return {
            ...candidate,
            font,
            w: candidate.w + (font - candidate.font) * candidate.name.length,
            h: candidate.h + font - candidate.font,
          };
        }),
      })),
    [geography, view, size.w, size.h],
  );
  useLayoutEffect(() => {
    const el = host.current!;
    const controls = [
      ...el.querySelectorAll('.map-coordinate, .map-zoom, .map-legend, .attribution'),
    ];
    const measure = () => {
      const origin = el.getBoundingClientRect();
      const boxes = controls.map((control) => {
        const r = control.getBoundingClientRect();
        return { x: r.x - origin.x - 3, y: r.y - origin.y - 3, w: r.width + 6, h: r.height + 6 };
      });
      setControlBoxes((previous) =>
        JSON.stringify(previous) === JSON.stringify(boxes) ? previous : boxes,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    controls.forEach((control) => observer.observe(control));
    observer.observe(el);
    return () => observer.disconnect();
  }, [size.w, size.h]);
  // Keep decoded Image objects alive across zoom thresholds; a theme change starts a new cache.
  const tileCache = useMemo(
    () =>
      new globalThis.Map<
        string,
        {
          image: HTMLImageElement;
          status: 'loading' | 'decoded' | 'failed';
        }
      >(),
    [dark, tileSet],
  );
  const [, refreshTiles] = useState(0);
  const z = clamp(Math.floor(view.z + 0.3), 10, 14);
  const visibleTiles = (level: number) => {
    const factor = 2 ** (view.z - level),
      tileSize = 256 * factor;
    const left = view.cx * 2 ** level - size.w / (2 * factor);
    const top = view.cy * 2 ** level - size.h / (2 * factor);
    const result = [];
    for (let x = Math.floor(left / 256); x <= Math.floor((left + size.w / factor) / 256); x++)
      for (let y = Math.floor(top / 256); y <= Math.floor((top + size.h / factor) / 256); y++) {
        const key = `${dark ? 'dark' : 'light'}/${level}/${x}/${y}`;
        if (tileSet.has(key))
          result.push({
            key,
            level,
            size: tileSize,
            x: x * tileSize - left * factor,
            y: y * tileSize - top * factor,
          });
      }
    return result;
  };
  const targets = ready ? visibleTiles(z) : [];
  const pending = targets.some((tile) => {
    const status = tileCache.get(tile.key)?.status;
    return status !== 'decoded' && status !== 'failed';
  });
  const fallback = pending
    ? Array.from({ length: 5 }, (_, i) => i + 10)
        .filter((level) => level !== z)
        .flatMap(visibleTiles)
        .filter((tile) => levelNeeded(tile.key))
    : [];
  function levelNeeded(key: string) {
    return tileCache.get(key)?.status === 'decoded';
  }
  const tiles = [...fallback, ...targets];
  const requestedKeys = tiles.map((tile) => tile.key).join('|');
  useLayoutEffect(() => {
    if (mode !== 'street') return;
    let active = true;
    for (const key of requestedKeys.split('|').filter(Boolean)) {
      let entry = tileCache.get(key);
      if (!entry) {
        const image = new Image();
        entry = { image, status: 'loading' };
        tileCache.set(key, entry);
        image.src = `${import.meta.env.BASE_URL}tiles/${key}.jpg`;
      }
      if (entry.status !== 'loading') continue;
      const tile = entry;
      tile.image.decode().then(
        () => {
          if (tile.status !== 'failed') tile.status = 'decoded';
          if (active) refreshTiles((n) => n + 1);
        },
        () => {
          tile.status = 'failed';
          if (active) refreshTiles((n) => n + 1);
        },
      );
    }
    return () => {
      active = false;
    };
  }, [tileCache, requestedKeys, mode]);
  function geometryPath(g: Geometry) {
    return (projectedGeometry.get(g) ?? [])
      .map(
        ({ points, closed }) =>
          points
            .map((p, i) => {
              const [x, y] = screen(p);
              return `${i ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`;
            })
            .join('') + (closed ? 'Z' : ''),
      )
      .join('');
  }
  useLayoutEffect(() => {
    const el = host.current!;
    const measure = () => {
      const { width: w, height: h } = el.getBoundingClientRect();
      if (w <= 0 || h <= 0) return;
      setSize((previous) => (previous.w === w && previous.h === h ? previous : { w, h }));
      const fitted = fitView(w, h),
        previous = overview.current;
      const same = (a: typeof fitted, b: typeof fitted) =>
        Math.abs(a.cx - b.cx) < 1e-10 &&
        Math.abs(a.cy - b.cy) < 1e-10 &&
        Math.abs(a.z - b.z) < 1e-10;
      if (!previous) {
        overview.current = fitted;
        initialize(fitted);
      } else if (same(current.current, previous) && !same(fitted, previous)) {
        overview.current = fitted;
        manual(() => fitted);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [extent, initialize, manual, current]);
  useEffect(() => {
    if (!ready || focus === 0 || lastFocus.current === focus) return;
    lastFocus.current = focus;
    const [cx, cy] = positions[selected];
    moveTo({ cx, cy, z: Math.max(current.current.z, 13) });
  }, [ready, focus, selected, positions, moveTo, current]);
  useEffect(() => {
    const el = host.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      hoverAfter.current = performance.now() + 180;
      setTip(null);
      const r = el.getBoundingClientRect();
      const ox = e.clientX - r.left - r.width / 2,
        oy = e.clientY - r.top - r.height / 2;
      manual((v) => {
        const nz = clamp(v.z - e.deltaY * 0.002, 10, 14);
        return {
          z: nz,
          cx: v.cx + ox / 2 ** v.z - ox / 2 ** nz,
          cy: v.cy + oy / 2 ** v.z - oy / 2 ** nz,
        };
      });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [manual]);
  useLayoutEffect(() => {
    // Reconcile circles and geographic text before camera frames paint, then share the playback clock.
    const circles = svg.current!.querySelectorAll<SVGCircleElement>('.flow-dot');
    // Like the heatmap, resolve colors from props: a child's layout effect precedes the parent's theme update.
    const neutral = dark ? '#475569' : '#CBD5E1';
    const blue = interpolateRgb(neutral, dark ? '#4EA7FF' : '#0062CE');
    const red = interpolateRgb(neutral, dark ? '#FF645A' : '#C8331D');
    const titles = Array.from(circles, (circle) => circle.querySelector('title')!);
    const geographicText = [...svg.current!.querySelectorAll<SVGTextElement>('.geo-labels text')];
    const draw = () => {
      const f = clock.current;
      const t = f.continuous ? f.time : Math.round(f.time);
      const values = peaks ?? samplers.map(([a, b]) => [a(t), b(t)]);
      const totals = values.filter(([a, b]) => a !== null && b !== null).map(([a, b]) => a! + b!);
      const min = Math.min(...totals),
        max = Math.max(...totals);
      const circleBoxes: Box[] = [];
      circles.forEach((circle, n) => {
        const [a, b] = values[n],
          v = bias(a, b);
        const missing = a === null || b === null,
          total = (a ?? 0) + (b ?? 0),
          zero = !missing && total === 0;
        const r = missing ? 2.5 : bubbleRadius(total, min, max, view.z);
        circleBoxes.push({
          x: points[n].x - r - 2,
          y: points[n].y - r - 2,
          w: 2 * (r + 2),
          h: 2 * (r + 2),
        });
        circle.setAttribute('data-in', String(a));
        circle.setAttribute('data-out', String(b));
        circle.setAttribute('r', String(r));
        circle.setAttribute(
          'fill',
          missing || zero ? 'var(--card)' : v === null ? neutral : v >= 0 ? blue(v) : red(-v),
        );
        circle.setAttribute('stroke-dasharray', missing ? '2 2' : 'none');
        circle.setAttribute(
          'data-status',
          missing ? 'missing' : zero ? 'observed_zero' : 'observed',
        );
        const title = `${data.stations[n].name_2019} #${n} · 进 ${format(a)} / 出 ${format(b)} · ${missing ? 'missing' : zero ? 'observed_zero' : peaks ? 'peak_sum' : slice.status[n][Math.floor(t)]}`;
        if (titles[n].textContent !== title) titles[n].textContent = title;
      });
      const placed = new globalThis.Map(
        placeGeography(
          geography,
          view,
          size.w,
          size.h,
          [...controlBoxes, ...labels, ...circleBoxes],
          geoCandidates,
        ).map((l) => [`${l.kind}:${l.name}`, l]),
      );
      for (const text of geographicText) {
        const label = placed.get(`${text.dataset.geoKind}:${text.dataset.name}`);
        text.dataset.placed = String(Boolean(label));
        if (label) {
          text.setAttribute('x', String(label.x + 2));
          text.setAttribute('y', String(label.y + label.font + 1));
        }
      }
    };
    draw();
    if (!peaks) return clock.subscribe(draw);
  }, [clock, samplers, peaks, dark, view, data, slice, geoCandidates, controlBoxes, selected]);
  useEffect(() => {
    if (!motion) return;
    const nodes = svg.current!.querySelectorAll('.pulse');
    const animation = animate(nodes, {
      r: [5, 28],
      opacity: [0.8, 0],
      duration: 1000,
      delay: stagger(180),
      ease: 'out(3)',
    });
    return () => {
      animation.cancel();
    };
  }, [selected, motion]);
  const p = points[selected];
  return (
    <section className="map-panel">
      <div className="spatial-modes glass" role="group" aria-label="空间客流模式">
        {(Object.keys(spatialLabels) as SpatialMode[]).map((value) => (
          <button
            key={value}
            aria-label={spatialLabels[value]}
            aria-pressed={spatialMode === value}
            onClick={() => onSpatialMode(value)}
          >
            <span className="spatial-label">{spatialLabels[value]}</span>
            <span className="spatial-short">
              {value === 'am' ? '早高峰' : value === 'pm' ? '晚高峰' : '时间演进'}
            </span>
          </button>
        ))}
      </div>
      <div className="map-toolbar glass">
        <div className="segmented">
          <button aria-pressed={mode === 'street'} onClick={() => setMode('street')}>
            真实离线街道
          </button>
          <button aria-pressed={mode === 'vector'} onClick={() => setMode('vector')}>
            极简矢量图纸
          </button>
        </div>
        <label>
          底图淡度{' '}
          <input
            aria-label="底图淡度"
            type="range"
            min="0"
            max="1"
            step=".05"
            value={opacity}
            onChange={(e) => setOpacity(+e.target.value)}
          />
        </label>
      </div>
      <div
        className="map-canvas"
        ref={host}
        data-testid="map"
        data-zoom={view.z}
        data-ready={ready}
        data-animating={animating}
        data-center-x={view.cx}
        data-center-y={view.cy}
        data-spatial-mode={spatialMode}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          setTip(null);
          interrupt();
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            cx: current.current.cx,
            cy: current.current.cy,
            moved: false,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x,
            dy = e.clientY - d.y;
          if (Math.hypot(dx, dy) > 3) d.moved = true;
          if (d.moved)
            manual((v) => ({ ...v, cx: d.cx - dx / 2 ** v.z, cy: d.cy - dy / 2 ** v.z }));
        }}
        onPointerUp={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            e.currentTarget.releasePointerCapture(e.pointerId);
          const moved = drag.current?.moved;
          drag.current = null;
          if (!moved) {
            const rect = e.currentTarget.getBoundingClientRect();
            const x = e.clientX - rect.left,
              y = e.clientY - rect.top;
            const nearest = [...points].sort(
              (a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y),
            )[0];
            if (Math.hypot(nearest.x - x, nearest.y - y) < 20) onSelect(nearest.id);
          }
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <svg ref={svg} width={size.w} height={size.h} aria-label="杭州地铁潮汐地图">
          <g opacity={opacity}>
            {data.geo.features
              .filter(
                (f) =>
                  geographyPathKind(f.properties.kind, f.geometry) &&
                  (mode !== 'street' || f.properties.kind !== 'district'),
              )
              .map((f, i) => (
                <path
                  key={i}
                  d={geometryPath(f.geometry)}
                  className={
                    f.properties.kind === 'water'
                      ? `water ${f.geometry.type === 'LineString' ? 'river' : 'water-area'}`
                      : `district ${mode === 'street' ? 'boundary-only' : ''}`
                  }
                  data-name={f.properties.name}
                  data-geometry={f.geometry.type}
                  style={
                    f.properties.kind === 'water' && f.geometry.type === 'LineString'
                      ? { fill: 'none', strokeWidth: clamp(1.5 * 2 ** (view.z - 10), 1.5, 18) }
                      : undefined
                  }
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  fillRule="evenodd"
                />
              ))}
          </g>
          {mode === 'street' && (
            <g opacity={opacity} data-testid="tiles">
              {tiles
                .filter((t) => t.level === z || tileCache.get(t.key)?.status === 'decoded')
                .map((t) => (
                  <image
                    key={t.key}
                    href={`${import.meta.env.BASE_URL}tiles/${t.key}.jpg`}
                    x={t.x}
                    y={t.y}
                    width={t.size + 0.5}
                    height={t.size + 0.5}
                    data-tile-level={t.level}
                    data-tile-role={t.level === z ? 'target' : 'fallback'}
                    data-decoded={tileCache.get(t.key)?.status === 'decoded'}
                    visibility={tileCache.get(t.key)?.status === 'decoded' ? 'visible' : 'hidden'}
                    onLoad={() => {
                      // SVG load alone does not imply decode completion.
                      const entry = tileCache.get(t.key);
                      if (entry?.status === 'decoded') refreshTiles((n) => n + 1);
                    }}
                    onError={(e) => {
                      e.currentTarget.style.visibility = 'hidden';
                      const entry = tileCache.get(t.key);
                      if (entry && entry.status !== 'failed') {
                        entry.status = 'failed';
                        refreshTiles((n) => n + 1);
                      }
                    }}
                  />
                ))}
            </g>
          )}
          {mode === 'street' && (
            <g className="district-overlay" opacity=".15">
              {data.geo.features
                .filter((f) => f.properties.kind === 'district')
                .map((f, i) => (
                  <path key={i} d={geometryPath(f.geometry)} className="district boundary-only" />
                ))}
            </g>
          )}
          <g className="tracks">
            {data.edges.map((e, i) => (
              <line
                key={i}
                x1={points[e.source].x}
                y1={points[e.source].y}
                x2={points[e.target].x}
                y2={points[e.target].y}
                stroke={
                  e.line_2019 === '1' ? '#8C929E' : e.line_2019 === '2' ? '#A69E8B' : '#8B9E99'
                }
              >
                <title>{e.line_2019} 号线 · 轨道相邻关系</title>
              </line>
            ))}
          </g>
          <g className="geo-labels" aria-label="离线地理标注" pointerEvents="none">
            {geoCandidates.map(({ candidates: [l] }) => (
              <text
                key={`${l.kind}:${l.name}`}
                className={`geo-label geo-${l.kind}`}
                data-geo-kind={l.kind}
                data-name={l.name}
                x={l.x + 2}
                y={l.y + l.font + 1}
                style={{ fontSize: `${l.font / 16}rem`, letterSpacing: l.spacing }}
              >
                {l.name}
              </text>
            ))}
          </g>
          {points.map((q) => (
            <g key={q.id}>
              <circle
                className="flow-dot"
                cx={q.x}
                cy={q.y}
                r="3"
                tabIndex={0}
                role="button"
                aria-label={`${data.stations[q.id].name_2019} 节点 ${q.id}`}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(q.id);
                  }
                }}
                onPointerEnter={() => {
                  if (!drag.current && !animating && performance.now() > hoverAfter.current)
                    setTip(q.id);
                }}
                onPointerLeave={() => {
                  if (!drag.current && !animating) setTip(null);
                }}
              >
                <title />
              </circle>
              {similar.includes(q.id) && (
                <circle className="similar-ring" cx={q.x} cy={q.y} r="19" />
              )}
            </g>
          ))}
          <circle className="selected-ring" cx={p.x} cy={p.y} r={maxRadius + 4} />
          {[0, 1].map((i) => (
            <circle key={i} className="pulse" cx={p.x} cy={p.y} r="5" opacity="0" />
          ))}
          <g className="station-labels">
            {labels.map((l) => (
              <text key={l.id} x={l.x} y={l.y + 12} data-id={l.id}>
                {data.stations[l.id].name_2019}
                {l.id === 10 || l.id === 51 ? ` ${l.id}` : ''}
              </text>
            ))}
          </g>
        </svg>
        <div className="map-coordinate glass">
          WGS 84 / WEB MERCATOR
          <span className="coordinate-detail">
            <br />
            HANGZHOU · JAN 2019
          </span>
        </div>
        <div
          className="map-zoom glass"
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
        >
          <button
            aria-label="放大"
            onClick={() => manual((v) => ({ ...v, z: clamp(v.z + 0.5, 10, 14) }))}
          >
            <Icon name="plus" />
          </button>
          <button
            aria-label="缩小"
            onClick={() => manual((v) => ({ ...v, z: clamp(v.z - 0.5, 10, 14) }))}
          >
            <Icon name="minus" />
          </button>
          <button
            aria-label="聚焦主城"
            onClick={() => {
              const [cx, cy] = mercator(120.175, 30.258);
              moveTo({ cx, cy, z: 13 });
            }}
          >
            <Icon name="focus" />
            <span>聚焦主城</span>
          </button>
          <button
            aria-label="全域"
            onClick={() => {
              const fitted = fitView(size.w, size.h);
              overview.current = fitted;
              moveTo(fitted);
            }}
          >
            <Icon name="globe" />
            <span>全域</span>
          </button>
          <span>z {view.z.toFixed(1)}</span>
        </div>
        {tip !== null && !animating && !drag.current && (
          <div className="map-tooltip">
            {data.stations[tip].name_2019} · #{tip.toString().padStart(2, '0')} ·{' '}
            {data.stations[tip].lines_2019.join('/')} 号线
          </div>
        )}
        <div className="map-legend glass">
          <span>出站偏向</span>
          <i />
          <span>进站偏向</span>
          <small>
            <span className="legend-full">
              半径按当前时窗范围归一化 · 空心：零值 · 虚边：缺测
              <br />
              拥挤标签避让后隐藏，放大查看 · 凤起路双节点错位 7px
            </span>
            <span className="legend-compact">空心零值 · 虚边缺测 · 分闸错位 7px</span>
          </small>
        </div>
        <div className="attribution">Esri World Gray Base · © Esri, OpenStreetMap contributors</div>
      </div>
    </section>
  );
}
