import { useEffect, useRef } from 'react';
import { animate } from 'animejs';
import { clamp, format } from './math';
import { biasColor, hasQuadrantPosition } from './spatial';
import type { Analysis, Station } from './types';

interface Props {
  analysis: Analysis;
  stations: Station[];
  selected: number;
  onSelect: (node: number) => void;
  large?: boolean;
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
    };
  }, [active, valid, motion, large, locateToken]);
  return (
    <div
      className={large ? 'quadrant large' : 'quadrant'}
      data-active-node={active}
      data-color-period={colorPeriod}
    >
      <svg viewBox="0 0 335 330" aria-label="早晚潮汐象限图">
        <rect className="quadrant-bg" x="35" y="35" width="260" height="260" />
        <path className="grid-line" d="M35 165H295 M165 35V295" />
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
        <text className="axis" x="161" y="320">
          B_am →
        </text>
        <text className="axis" x="5" y="20">
          B_pm ↑
        </text>
        {[-1, 0, 1].map((v) => (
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
      <p className="micro">
        早高峰 07–09 时 / 晚高峰 17–19 时<br />B = (进 − 出) / (进 + 出)，零值与缺测不入象限
      </p>
      {large && !valid && (
        <p className="quadrant-unavailable" role="status">
          #{active} {stations[active].name_2019}：缺测或零流量，暂无可定位的早晚偏向。
        </p>
      )}
    </div>
  );
}
