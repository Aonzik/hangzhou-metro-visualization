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
  const geography = useMemo(() => prepareGeography(data.geo), [data.geo]);
  const { view, current, ready, animating, initialize, moveTo, manual, interrupt } = useMapCamera(
    { cx: CENTER[0], cy: CENTER[1], z: 11.2 },
    motion,
  );
  const lastFocus = useRef(0);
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
  const fitView = (w: number, h: number) => ({
    cx: (extent.xmin + extent.xmax) / 2,
    cy: (extent.ymin + extent.ymax) / 2,
    z: clamp(
      Math.log2(
        Math.min(
          Math.max(100, w - 100) / (extent.xmax - extent.xmin),
          Math.max(100, h - 100) / (extent.ymax - extent.ymin),
        ),
      ),
      10,
      14,
    ),
  });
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
    () => prepareGeoCandidates(geography, view, size.w, size.h),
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
    return () => observer.disconnect();
  }, [size.w, size.h]);
  const tiles = [];
  const z = clamp(Math.floor(view.z + 0.3), 10, 14),
    factor = 2 ** (view.z - z),
    tileSize = 256 * factor;
  const left = view.cx * 2 ** z - size.w / (2 * factor),
    top = view.cy * 2 ** z - size.h / (2 * factor);
  for (let x = Math.floor(left / 256); x <= Math.floor((left + size.w / factor) / 256); x++)
    for (let y = Math.floor(top / 256); y <= Math.floor((top + size.h / factor) / 256); y++) {
      const key = `${dark ? 'dark' : 'light'}/${z}/${x}/${y}`;
      if (tileSet.has(key))
        tiles.push({ key, x: x * tileSize - left * factor, y: y * tileSize - top * factor });
    }
  function geometryPath(g: Geometry) {
    const project = (coords: number[][], closed: boolean) =>
      coords
        .map((p, i) => {
          const [x, y] = screen(mercator(p[0], p[1]));
          return `${i ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`;
        })
        .join('') + (closed ? 'Z' : '');
    if (g.type === 'Polygon')
      return (g.coordinates as number[][][]).map((c) => project(c, true)).join('');
    if (g.type === 'MultiPolygon')
      return (g.coordinates as number[][][][])
        .flatMap((c) => c.map((r) => project(r, true)))
        .join('');
    if (g.type === 'LineString') return project(g.coordinates as number[][], false);
    return '';
  }
  useEffect(() => {
    const el = host.current!;
    const observer = new ResizeObserver(([e]) => {
      const { width: w, height: h } = e.contentRect;
      setSize({ w, h });
      if (w > 0 && h > 0) initialize(fitView(w, h));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [extent, initialize]);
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
    const blue = interpolateRgb(neutral, dark ? '#38BDF8' : '#0B4F9C');
    const red = interpolateRgb(neutral, dark ? '#EF4444' : '#D13B24');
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
        text.style.display = label ? '' : 'none';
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
      <div className="spatial-modes" role="group" aria-label="空间客流模式">
        {(Object.keys(spatialLabels) as SpatialMode[]).map((value) => (
          <button
            key={value}
            aria-pressed={spatialMode === value}
            onClick={() => onSpatialMode(value)}
          >
            {spatialLabels[value]}
          </button>
        ))}
      </div>
      <div className="map-toolbar">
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
              .filter((f) => geographyPathKind(f.properties.kind, f.geometry))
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
              {tiles.map((t) => (
                <image
                  key={t.key}
                  href={`${import.meta.env.BASE_URL}tiles/${t.key}.jpg`}
                  x={t.x}
                  y={t.y}
                  width={tileSize + 0.5}
                  height={tileSize + 0.5}
                  onError={(e) => {
                    e.currentTarget.style.visibility = 'hidden';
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
                style={{ fontSize: l.font, letterSpacing: l.spacing, display: 'none' }}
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
                onPointerEnter={() => setTip(q.id)}
                onPointerLeave={() => setTip(null)}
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
        <div className="map-coordinate">
          WGS 84 / WEB MERCATOR
          <br />
          HANGZHOU · JAN 2019
        </div>
        <div
          className="map-zoom"
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
        >
          <button
            aria-label="放大"
            onClick={() => manual((v) => ({ ...v, z: clamp(v.z + 0.5, 10, 14) }))}
          >
            ＋
          </button>
          <button
            aria-label="缩小"
            onClick={() => manual((v) => ({ ...v, z: clamp(v.z - 0.5, 10, 14) }))}
          >
            −
          </button>
          <button
            onClick={() => {
              const [cx, cy] = mercator(120.175, 30.258);
              moveTo({ cx, cy, z: 13 });
            }}
          >
            聚焦主城
          </button>
          <button onClick={() => moveTo(fitView(size.w, size.h))}>全域</button>
          <span>z {view.z.toFixed(1)}</span>
        </div>
        {tip !== null && (
          <div className="map-tooltip">
            {data.stations[tip].name_2019} · #{tip.toString().padStart(2, '0')} ·{' '}
            {data.stations[tip].lines_2019.join('/')} 号线
          </div>
        )}
        <div className="map-legend">
          <span>出站偏向</span>
          <i />
          <span>进站偏向</span>
          <small>
            半径按当前时窗范围归一化 · 空心：零值 · 虚边：缺测
            <br />
            拥挤标签避让后隐藏，放大查看 · 凤起路双节点错位 7px
          </small>
        </div>
        <div className="attribution">Esri World Gray Base · © Esri, OpenStreetMap contributors</div>
      </div>
    </section>
  );
}
