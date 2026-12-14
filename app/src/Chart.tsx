import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { area, line } from 'd3';
import { peakWindows } from './spatial';
import { animate, svg as animeSvg } from 'animejs';
import { clamp, format, hhmm, monotone, separateLabels, sum } from './math';
import type { Clock, Slice, Station, Value, SpatialMode } from './types';

interface Props {
  slice: Slice;
  stations: Station[];
  selected: number;
  compare: number[];
  clock: Clock;
  motion: boolean;
  compact?: boolean;
  spatialMode: SpatialMode;
}
const W = 520,
  H = 265,
  L = 46,
  R = 506,
  T = 20,
  B = 222;
export function Chart({
  slice,
  stations,
  selected,
  compare,
  clock,
  motion,
  compact = false,
  spatialMode,
}: Props) {
  const [smooth, setSmooth] = useState(true),
    [fill, setFill] = useState(true),
    [percent, setPercent] = useState(false);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const root = useRef<SVGSVGElement>(null),
    cursor = useRef<SVGLineElement>(null),
    id = useId().replace(/:/g, '');
  const nodes = useMemo(
    () => [selected, ...compare.filter((n) => n !== selected)],
    [selected, compare],
  );
  const series = useMemo(
    () =>
      nodes.map((n) => {
        const total = sum(slice.in[n]) + sum(slice.out[n]);
        const convert = (a: Value[]) =>
          a.map((v) => (v === null ? null : percent ? (total ? (v / total) * 100 : 0) : v));
        const a = convert(slice.in[n]),
          b = convert(slice.out[n]);
        const linear = (v: Value[]) => (t: number) => {
          const i = Math.floor(t),
            f = t - i;
          if (!f || i === 72) return v[i];
          return v[i] === null || v[i + 1] === null ? null : v[i]! * (1 - f) + v[i + 1]! * f;
        };
        const fa = smooth ? monotone(a) : linear(a),
          fb = smooth ? monotone(b) : linear(b);
        return {
          n,
          a,
          b,
          fa,
          fb,
          points: Array.from({ length: 577 }, (_, i) => ({ t: i / 8, a: fa(i / 8), b: fb(i / 8) })),
        };
      }),
    [slice, nodes, percent, smooth],
  );
  const ymax = Math.max(1, ...series.flatMap((s) => [...s.a, ...s.b].map((v) => v ?? 0))) * 1.12;
  const x = (t: number) => L + (t / 72) * (R - L),
    y = (v: number) => B - (v / ymax) * (B - T);
  type Point = (typeof series)[number]['points'][number];
  const path = (channel: 'a' | 'b') =>
    line<Point>()
      .defined((p) => p[channel] !== null)
      .x((p) => x(p.t))
      .y((p) => y(p[channel]!));
  const band = (channel: 'a' | 'b', top: boolean) =>
    area<Point>()
      .defined((p) => p.a !== null && p.b !== null)
      .x((p) => x(p.t))
      .y0(top ? T : B)
      .y1((p) => y(p[channel]!));
  useEffect(() => {
    const draw = () =>
      cursor.current?.setAttribute('x1', String(L + (clock.current.time / 72) * (R - L))) ||
      undefined;
    const update = () => {
      draw();
      cursor.current?.setAttribute('x2', String(L + (clock.current.time / 72) * (R - L)));
    };
    update();
    return clock.subscribe(update);
  }, [clock]);
  useEffect(() => {
    if (!motion) return;
    const paths = root.current!.querySelectorAll<SVGPathElement>('.main-curve');
    const animation = animate(animeSvg.createDrawable(paths), {
      draw: ['0 0', '0 1'],
      duration: 650,
      ease: 'out(2)',
    });
    return () => {
      animation.cancel();
      paths.forEach((p) => {
        p.style.removeProperty('stroke-dasharray');
        p.style.removeProperty('stroke-dashoffset');
        p.removeAttribute('stroke-dasharray');
        p.removeAttribute('stroke-dashoffset');
      });
    };
  }, [selected, slice, motion, smooth, percent]);
  const h = hover
    ? {
        t: clamp(((hover.x - L) / (R - L)) * 72, 0, 72),
        value: clamp(((B - hover.y) / (B - T)) * ymax, 0, ymax),
      }
    : null;
  const av = h ? series[0].fa(h.t) : null,
    bv = h ? series[0].fb(h.t) : null;
  const positions = hover
    ? separateLabels([hover.y, y(av ?? 0), y(bv ?? 0)], T + 8, B - 8, 23)
    : [];
  const label = (v: Value) => `${format(v, percent ? 2 : 0)}${percent ? '%' : ''}`;
  return (
    <div className={compact ? 'chart compact' : 'chart'}>
      <div className="chart-options">
        <label>
          <input type="checkbox" checked={smooth} onChange={(e) => setSmooth(e.target.checked)} />
          单调平滑
        </label>
        <label>
          <input type="checkbox" checked={fill} onChange={(e) => setFill(e.target.checked)} />
          净差填充
        </label>
        <label>
          <input type="checkbox" checked={percent} onChange={(e) => setPercent(e.target.checked)} />
          日占比 %
        </label>
      </div>
      <svg
        ref={root}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="73 时段进出站曲线"
        onPointerMove={(e) => {
          const matrix = e.currentTarget.getScreenCTM();
          if (!matrix) return;
          const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
          setHover({
            x: clamp(point.x, L, R),
            y: clamp(point.y, T, B),
          });
        }}
        onPointerLeave={() => setHover(null)}
        onClick={() => {
          if (h) clock.set({ time: h.t, continuous: true });
        }}
      >
        <defs>
          <clipPath id={`${id}out`}>
            <path d={band('b', true)(series[0].points) ?? ''} />
          </clipPath>
          <clipPath id={`${id}in`}>
            <path d={band('a', true)(series[0].points) ?? ''} />
          </clipPath>
        </defs>
        {spatialMode !== 'time' && (
          <rect
            className="peak-window"
            data-testid="peak-window"
            data-period={spatialMode}
            x={x(peakWindows[spatialMode][0])}
            y={T}
            width={x(peakWindows[spatialMode][1]) - x(peakWindows[spatialMode][0])}
            height={B - T}
          />
        )}
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <g key={t}>
            <line className="grid-line" x1={L} x2={R} y1={y(ymax * t)} y2={y(ymax * t)} />
            <text className="axis" x={L - 7} y={y(ymax * t) + 4} textAnchor="end">
              {format(ymax * t, percent ? 1 : 0)}
            </text>
          </g>
        ))}
        {[0, 15, 31, 47, 72].map((t) => (
          <text
            key={t}
            className="axis chart-x-tick"
            x={x(t)}
            y={B + 22}
            textAnchor={t === 72 ? 'end' : 'middle'}
          >
            {hhmm(315 + t * 15)}
          </text>
        ))}
        {fill && (
          <g data-testid="net-fill">
            <path
              d={band('a', false)(series[0].points) ?? ''}
              clipPath={`url(#${id}out)`}
              className="net-in"
            />
            <path
              d={band('b', false)(series[0].points) ?? ''}
              clipPath={`url(#${id}in)`}
              className="net-out"
            />
          </g>
        )}
        {series.map((s, index) => (
          <g key={s.n} opacity={index ? Math.max(0.3, 0.65 - index * 0.1) : 1}>
            <path
              d={path('a')(s.points) ?? ''}
              className={`curve in ${index ? '' : 'main-curve'}`}
              strokeWidth={index ? 1.2 : 2.3}
            />
            <path
              d={path('b')(s.points) ?? ''}
              className={`curve out ${index ? '' : 'main-curve'}`}
              strokeWidth={index ? 1.2 : 2.3}
            />
          </g>
        ))}
        <line
          ref={cursor}
          visibility={spatialMode === 'time' ? 'visible' : 'hidden'}
          className="playhead"
          x1={L}
          x2={L}
          y1={T}
          y2={B}
        />
        {h && hover && (
          <g className="crosshair" data-testid="crosshair">
            <line x1={x(h.t)} x2={x(h.t)} y1={T} y2={B} />
            <line x1={L} x2={R} y1={hover.y} y2={hover.y} />
            {[av, bv].map(
              (v, i) =>
                v !== null && (
                  <circle
                    key={i}
                    cx={x(h.t)}
                    cy={y(v)}
                    r="3.5"
                    className={i ? 'out-point' : 'in-point'}
                  />
                ),
            )}
            {[h.value, av, bv].map((v, i) => (
              <g key={i} className={`y-tag tag-${i}`}>
                <line x1={L} x2={L - 6} y1={i === 0 ? hover.y : y(v ?? 0)} y2={positions[i]} />
                <rect x={2} y={positions[i] - 10} width="96" height="20" />
                <text x={6} y={positions[i] + 4}>
                  {i === 0 ? label(v) : `${i === 1 ? '进站' : '出站'} ${label(v)}`}
                </text>
              </g>
            ))}
            <text x={clamp(x(h.t), L + 35, R - 35)} y={T - 7} textAnchor="middle" className="axis">
              {hhmm(315 + h.t * 15)}
            </text>
          </g>
        )}
      </svg>
      <div className="chart-legend">
        <span className="blue">━ 进站</span>
        <span className="red">━ 出站</span>
        <span>{percent ? '占该站当日进出总量' : '人次 / 15 分钟'}</span>
      </div>
      {nodes.length > 1 && (
        <div className="compare-legend">
          {nodes.map((n, i) => (
            <span key={n} style={{ opacity: i ? 0.7 : 1 }}>
              {i ? '对照' : '主站'} #{n} {stations[n].name_2019}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
