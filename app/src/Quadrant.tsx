import { useEffect, useRef, useState } from 'react';
import { animate } from 'animejs';
import { clamp, format } from './math';
import { biasColor, hasQuadrantPosition, quadrantPointer } from './spatial';
import type { Analysis, Station } from './types';

interface Props {
  analysis: Analysis;
  stations: Station[];
  selected: number;
  onSelect: (node: number) => void;
  large?: boolean;
  showNotes?: boolean;
  onOpenStation?: (node: number) => void;
  colorPeriod?: 'am' | 'pm';
  highlighted?: number | null;
  motion?: boolean;
  locateToken?: number;
}

export function Quadrant({
  analysis,
  stations,
  selected,
  onSelect,
  large = false,
  showNotes = true,
  onOpenStation,
  colorPeriod = 'am',
  highlighted = null,
  motion = false,
  locateToken = 0,
}: Props) {
  const active = highlighted ?? selected,
    stat = analysis.stations[active];
  const valid = hasQuadrantPosition(stat.am, stat.pm);
  const x = (v: number) => 35 + (v + 1) * 130,
    y = (v: number) => 295 - (v + 1) * 130;
  const pulse = useRef<SVGCircleElement>(null);
  const [pointer, setPointer] = useState<{ am: number; pm: number } | null>(null);
  useEffect(() => {
    const ring = pulse.current;
    if (!ring || !motion || !large || !valid) return;
    const animation = animate(ring, {
      r: [9, 25],
      opacity: [0.9, 0],
      duration: 900,
      ease: 'out(3)',
    });
    return () => {
      animation.cancel();
      ring.setAttribute('opacity', '0');
      ring.style.opacity = '0';
    };
  }, [active, valid, motion, large, locateToken]);
  return (
    <div
      className={large ? 'quadrant large' : 'quadrant'}
      data-active-node={active}
      data-color-period={colorPeriod}
    >
      <svg
        viewBox="0 0 335 330"
        aria-label="早晚潮汐象限图"
        onPointerMove={(e) => {
          if (!large) return;
          const matrix = e.currentTarget.getScreenCTM();
          if (!matrix) return;
          const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
          setPointer(quadrantPointer(p.x, p.y));
        }}
        onPointerLeave={() => setPointer(null)}
      >
        <rect className="quadrant-bg" x="35" y="35" width="260" height="260" />
        {large && (
          <g className="quad-minor-grid" pointerEvents="none">
            {[-0.75, -0.5, -0.25, 0.25, 0.5, 0.75].map((v) => (
              <path
                key={v}
                className={Math.abs(v) === 0.5 ? 'secondary' : ''}
                d={`M35 ${y(v)}H295 M${x(v)} 35V295`}
              />
            ))}
          </g>
        )}
        <path className="grid-line quad-zero-axes" d="M35 165H295 M165 35V295" />
        <text className="axis" x="39" y="49">
          早出 / 晚进
        </text>
        <text className="axis" x="229" y="49">
          早进 / 晚进
        </text>
        <text className="axis" x="39" y="287">
          早出 / 晚出
        </text>
        <text className="axis" x="229" y="287">
          早进 / 晚出
        </text>
        <text className="axis" x="161" y={large ? 327 : 320}>
          B_am →
        </text>
        <text className="axis" x="5" y="20">
          B_pm ↑
        </text>
        {(large ? [-1, -0.5, 0, 0.5, 1] : [-1, 0, 1]).map((v) => (
          <g key={v}>
            <text className="axis" x={x(v)} y="309" textAnchor="middle">
              {v}
            </text>
            <text className="axis" x="29" y={y(v) + 3} textAnchor="end">
              {v}
            </text>
          </g>
        ))}
        {analysis.stations
          .filter((s) => hasQuadrantPosition(s.am, s.pm))
          // Keep the active station above overlapping neighbors so it remains clickable.
          .sort((a, b) => Number(a.node === active) - Number(b.node === active))
          .map((s) => (
            <circle
              key={s.node}
              data-node={s.node}
              data-highlighted={s.node === active}
              cx={x(s.am!)}
              cy={y(s.pm!)}
              r={s.node === active ? (large ? 8 : 7) : 3.5}
              className={s.node === active ? 'quad-selected' : 'quad-point'}
              style={{
                fill: biasColor(s[colorPeriod]),
                opacity: large && s.node !== active ? 0.3 : 1,
              }}
              role="button"
              tabIndex={0}
              aria-label={`象限 ${stations[s.node].name_2019} ${s.node}`}
              onClick={() => onSelect(s.node)}
              onDoubleClick={() => onOpenStation?.(s.node)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelect(s.node);
                }
              }}
            >
              <title>
                {stations[s.node].name_2019} #{s.node} · B_am {format(s.am, 3)} · B_pm{' '}
                {format(s.pm, 3)}
              </title>
            </circle>
          ))}
        {large && pointer && (
          <g
            className="quad-crosshair"
            data-testid="quad-crosshair"
            pointerEvents="none"
            data-am={pointer.am}
            data-pm={pointer.pm}
          >
            <line x1={35} x2={295} y1={y(pointer.pm)} y2={y(pointer.pm)} />
            <line x1={x(pointer.am)} x2={x(pointer.am)} y1={35} y2={295} />
            <g
              className="quad-x-readout"
              transform={`translate(${clamp(x(pointer.am) - 21, 14, 274)},298)`}
            >
              <rect width="42" height="16" />
              <text x="21" y="11" textAnchor="middle">
                {format(pointer.am, 2)}
              </text>
            </g>
            <g
              className="quad-y-readout"
              transform={`translate(0,${clamp(y(pointer.pm) - 8, 27, 287)})`}
            >
              <rect width="32" height="16" />
              <text x="16" y="11" textAnchor="middle">
                {format(pointer.pm, 2)}
              </text>
            </g>
          </g>
        )}
        {large && valid && (
          <g className="quad-location" pointerEvents="none">
            <circle className="quad-focus-ring" cx={x(stat.am!)} cy={y(stat.pm!)} r="12" />
            <circle
              ref={pulse}
              className="quad-pulse"
              cx={x(stat.am!)}
              cy={y(stat.pm!)}
              r="9"
              opacity="0"
            />
            <g
              className="quad-callout"
              transform={`translate(${clamp(x(stat.am!) + 14, 42, 174)},${clamp(y(stat.pm!) - 42, 56, 252)})`}
            >
              <rect width="120" height="32" />
              <text x="6" y="12">
                #{active} {stations[active].name_2019}
              </text>
              <text x="6" y="25">
                早 {format(stat.am, 2)} / 晚 {format(stat.pm, 2)}
              </text>
            </g>
          </g>
        )}
      </svg>
      {showNotes && (
        <p className="micro">
          早高峰 07–09 时 / 晚高峰 17–19 时<br />B = (进 − 出) / (进 + 出)，零值与缺测不入象限
        </p>
      )}
      {large && !valid && (
        <p className="quadrant-unavailable" role="status">
          #{active} {stations[active].name_2019}：缺测或零流量，暂无可定位的早晚偏向。
        </p>
      )}
    </div>
  );
}
