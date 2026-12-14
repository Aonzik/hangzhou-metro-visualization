import { useEffect, useRef, useState } from 'react';
import { interpolateRgb } from 'd3';
import { animate } from 'animejs';
import { centeredScrollOffset, stationRole } from './spatial';
import { bias, format, hhmm, sum } from './math';
import { Quadrant } from './Quadrant';
import type { Analysis, Clock, Dataset, Slice, Station } from './types';
export { Quadrant } from './Quadrant';

interface HeatmapProps {
  slice: Slice;
  stations: Station[];
  clock: Clock;
  onSelect: (node: number) => void;
  onOpenStation: (node: number) => void;
  dark: boolean;
  selected: number;
  analysis: Analysis;
  motion: boolean;
  locateToken: number;
}
const HEAT_TOP = 40,
  ROW_HEIGHT = 20,
  HEAT_HEIGHT = 1645;
export function Heatmap({
  slice,
  stations,
  clock,
  onSelect,
  onOpenStation,
  dark,
  selected,
  analysis,
  motion,
  locateToken,
}: HeatmapProps) {
  const canvas = useRef<HTMLCanvasElement>(null),
    scroller = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(950),
    [tip, setTip] = useState('');
  const lastClick = useRef<{ node: number; slot: number } | null>(null);
  const cellWidth = (width - 146) / 73;
  const stat = analysis.stations[selected];
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(950, Math.floor(entry.contentRect.width))),
    );
    observer.observe(scroller.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const ctx = canvas.current!.getContext('2d')!,
      ratio = window.devicePixelRatio || 1;
    canvas.current!.width = width * ratio;
    canvas.current!.height = HEAT_HEIGHT * ratio;
    ctx.scale(ratio, ratio);
    ctx.clearRect(0, 0, width, HEAT_HEIGHT);
    const blue = interpolateRgb(dark ? '#475569' : '#CBD5E1', dark ? '#4EA7FF' : '#0062CE');
    const red = interpolateRgb(dark ? '#475569' : '#CBD5E1', dark ? '#FF645A' : '#C8331D');
    ctx.font = '12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.textBaseline = 'middle';
    for (let node = 0; node < 80; node++) {
      ctx.fillStyle = dark ? '#BAC6D5' : '#475569';
      ctx.fillText(
        `${String(node).padStart(2, '0')} ${stations[node].name_2019}`,
        4,
        HEAT_TOP + node * ROW_HEIGHT + 9,
      );
      for (let t = 0; t < 73; t++) {
        const a = slice.in[node][t],
          b = slice.out[node][t],
          v = bias(a, b);
        ctx.fillStyle =
          a === null || b === null
            ? '#202631'
            : v === null
              ? dark
                ? '#1E293B'
                : '#F1F5F9'
              : v >= 0
                ? blue(v)
                : red(-v);
        ctx.fillRect(130 + t * cellWidth, HEAT_TOP + node * ROW_HEIGHT, cellWidth - 1, 18);
      }
    }
    ctx.fillStyle = dark ? '#BAC6D5' : '#475569';
    for (let t = 0; t < 73; t += 8) ctx.fillText(hhmm(315 + t * 15), 130 + t * cellWidth, 22);
    const rowY = HEAT_TOP + selected * ROW_HEIGHT;
    ctx.fillStyle = dark ? 'rgba(78,167,255,.10)' : 'rgba(0,98,206,.08)';
    ctx.fillRect(1, rowY, width - 2, ROW_HEIGHT);
    ctx.strokeStyle = dark ? '#4EA7FF' : '#0062CE';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, rowY - 1, width - 2, ROW_HEIGHT);
  }, [slice, stations, dark, selected, width, cellWidth]);
  useEffect(() => {
    const el = scroller.current!;
    setTip('');
    el.scrollTo({
      top: centeredScrollOffset(
        HEAT_TOP + selected * ROW_HEIGHT,
        ROW_HEIGHT,
        el.clientHeight,
        HEAT_HEIGHT,
      ),
      behavior: motion ? 'smooth' : 'auto',
    });
  }, [selected, locateToken, motion, width]);
  return (
    <section className="full-view heatmap" aria-label="80×73 热力图">
      <div className="view-toolbar heat-toolbar">
        <div className="heat-selection" role="status" data-node={selected}>
          <strong>
            #{selected} {stations[selected].name_2019}
          </strong>
          <span>
            进 {format(sum(slice.in[selected]))} / 出 {format(sum(slice.out[selected]))}
          </span>
          <span>
            早 {format(stat.am, 2)} / 晚 {format(stat.pm, 2)}
          </span>
          <span className="station-role">{stationRole(stat.am, stat.pm)}</span>
        </div>
        <span className="view-hint">双击跳转工作台</span>
        <span className="heat-key">
          出站 <i className="gradient-key" /> 进站
        </span>
      </div>
      <div ref={scroller} className="heat-scroll" tabIndex={0} aria-label="热力矩阵滚动区域">
        <canvas
          ref={canvas}
          style={{ width, height: HEAT_HEIGHT }}
          aria-label="80 站 73 时段热力矩阵"
          data-selected={selected}
          data-selected-y={HEAT_TOP + selected * ROW_HEIGHT}
          data-cell-width={cellWidth}
          onPointerLeave={() => setTip('')}
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect(),
              n = Math.floor((e.clientY - r.top - HEAT_TOP) / ROW_HEIGHT),
              t = Math.floor((e.clientX - r.left - 130) / cellWidth);
            if (n >= 0 && n < 80 && t >= 0 && t < 73)
              setTip(
                `#${n} ${stations[n].name_2019} · ${hhmm(315 + t * 15)} · 进 ${format(slice.in[n][t])} / 出 ${format(slice.out[n][t])} · ${slice.status[n][t]}`,
              );
            else setTip('');
          }}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const hit =
              e.detail > 1 && lastClick.current
                ? lastClick.current
                : {
                    node: Math.floor((e.clientY - r.top - HEAT_TOP) / ROW_HEIGHT),
                    slot: Math.floor((e.clientX - r.left - 130) / cellWidth),
                  };
            lastClick.current = hit;
            if (hit.node >= 0 && hit.node < 80) {
              onSelect(hit.node);
              if (hit.slot >= 0 && hit.slot < 73) clock.set({ time: hit.slot, continuous: false });
            }
          }}
          onDoubleClick={() => {
            // The first click may have scrolled the canvas; retain its station and time.
            const hit = lastClick.current;
            if (hit && hit.node >= 0 && hit.node < 80) {
              if (hit.slot >= 0 && hit.slot < 73) clock.set({ time: hit.slot, continuous: false });
              onOpenStation(hit.node);
            }
          }}
        />
      </div>
      {tip && <output className="heat-hover">{tip}</output>}
    </section>
  );
}

interface TideProps {
  analysis: Analysis;
  stations: Station[];
  selected: number;
  onSelect: (node: number) => void;
  onOpenStation: (node: number) => void;
  motion: boolean;
  locateToken: number;
}
export function Tide({
  analysis,
  stations,
  selected,
  onSelect,
  onOpenStation,
  motion,
  locateToken,
}: TideProps) {
  const [period, setPeriod] = useState<'am' | 'pm'>('am');
  const [hovered, setHovered] = useState<number | null>(null),
    [focused, setFocused] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null),
    list = useRef<HTMLDivElement>(null);
  const keepPointerTarget = useRef(false);
  const active = hovered ?? focused ?? selected,
    stat = analysis.stations[active];
  const ranked = [...analysis.stations].sort(
    (a, b) => Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0),
  );
  useEffect(() => {
    if (!motion) return;
    const bars = ref.current!.querySelectorAll<HTMLElement>('.tide-bar');
    const animation = animate(bars, {
      opacity: [0.2, 1],
      scaleX: [0.75, 1],
      duration: 420,
      ease: 'out(3)',
    });
    return () => {
      animation.cancel();
      bars.forEach((bar) => {
        bar.style.removeProperty('opacity');
        bar.style.removeProperty('transform');
      });
    };
  }, [period, motion]);
  useEffect(() => {
    const el = list.current!,
      row = el.querySelector<HTMLElement>(`[data-node="${selected}"]`);
    setHovered(null);
    // Clicking an already visible row must not move it between native double-click events.
    if (keepPointerTarget.current) {
      keepPointerTarget.current = false;
      return;
    }
    if (row)
      el.scrollTo({
        top: centeredScrollOffset(
          row.offsetTop,
          row.offsetHeight,
          el.clientHeight,
          el.scrollHeight,
        ),
        behavior: motion ? 'smooth' : 'auto',
      });
  }, [selected, locateToken, analysis, motion]);
  return (
    <section className="full-view tide-view" aria-label="早晚潮汐对比">
      <div className="view-toolbar tide-toolbar">
        <span className="micro">悬停定位 · 单击选中 · 双击跳转工作台</span>
        <div className="segmented">
          <button aria-pressed={period === 'am'} onClick={() => setPeriod('am')}>
            早潮 07–09
          </button>
          <button aria-pressed={period === 'pm'} onClick={() => setPeriod('pm')}>
            晚潮 17–19
          </button>
        </div>
      </div>
      <div className="tide-layout">
        <section className="tide-chart">
          <h3>
            早晚潮汐象限 <small>早高峰 × 晚高峰</small>
          </h3>
          <div className="tide-chart-meta">
            <p className="color-period">{period === 'am' ? '设色：早潮偏向' : '设色：晚潮偏向'}</p>
            <span
              className="quad-legend"
              aria-label="散点色带图例：红色出站偏向，灰色均衡，蓝色进站偏向"
            >
              <span>出站 −1</span>
              <i className="gradient-key" aria-hidden="true" />
              <span>+1 进站</span>
            </span>
          </div>
          <Quadrant
            analysis={analysis}
            stations={stations}
            selected={selected}
            onSelect={onSelect}
            onOpenStation={onOpenStation}
            large
            colorPeriod={period}
            highlighted={hovered ?? focused}
            motion={motion}
            locateToken={locateToken}
          />
          <div className="tide-detail" role="status" data-node={active}>
            <div className="tide-detail-head">
              <strong>
                #{active} {stations[active].name_2019}
              </strong>
              <span className="station-role">{stationRole(stat.am, stat.pm)}</span>
            </div>
            <div className="tide-detail-metrics">
              <div>
                <span>早高峰偏向</span>
                <b>{format(stat.am, 3)}</b>
              </div>
              <div>
                <span>晚高峰偏向</span>
                <b>{format(stat.pm, 3)}</b>
              </div>
              <div>
                <span>偏向反转 ΔB</span>
                <b>{format(stat.delta, 3)}</b>
              </div>
            </div>
          </div>
        </section>
        <section ref={ref} className="tide-ranking">
          <h3>
            偏向反转 ΔB <small>晚潮 − 早潮</small>
          </h3>
          <div ref={list} className="tide-list" tabIndex={0} aria-label="偏向反转站点列表">
            {ranked.map((s) => (
              <button
                key={s.node}
                data-node={s.node}
                aria-pressed={selected === s.node}
                className={`tide-row ${selected === s.node ? 'selected' : ''} ${active === s.node ? 'highlighted' : ''}`}
                onPointerEnter={() => setHovered(s.node)}
                onPointerLeave={() => setHovered(null)}
                onFocus={() => setFocused(s.node)}
                onBlur={() => setFocused(null)}
                onClick={() => {
                  keepPointerTarget.current = true;
                  onSelect(s.node);
                }}
                onDoubleClick={() => onOpenStation(s.node)}
              >
                <span>
                  #{s.node} {stations[s.node].name_2019}
                </span>
                <div className="tide-track">
                  <i
                    className={`tide-bar ${(s[period] ?? 0) >= 0 ? 'positive' : 'negative'}`}
                    style={{
                      width: `${Math.abs(s[period] ?? 0) * 50}%`,
                      left:
                        (s[period] ?? 0) >= 0 ? '50%' : `${50 - Math.abs(s[period] ?? 0) * 50}%`,
                    }}
                  />
                </div>
                <b>{format(s[period], 2)}</b>
                <small>Δ {format(s.delta, 2)}</small>
              </button>
            ))}
          </div>
        </section>
      </div>
    </section>
  );
}
export function Calendar({
  data,
  onDate,
  onTransparency,
}: {
  data: Dataset;
  onDate: (date: string) => void;
  onTransparency: () => void;
}) {
  const total = data.calendar.reduce((s, d) => s + d.total_flow, 0),
    max = Math.max(...data.calendar.map((d) => d.total_flow));
  return (
    <section className="full-view">
      <div className="view-heading">
        <div>
          <span className="eyebrow">JANUARY 2019 · PROVENANCE FIRST</span>
          <h2>日历与数据透明</h2>
        </div>
        <button onClick={onTransparency}>打开来源与质量</button>
      </div>
      <div className="calendar-summary">
        <strong>
          {format(total)}
          <small>25 天已覆盖时窗总进出人次</small>
        </strong>
        <p>
          元旦独立分组。普通工作日与周末按公历划分。
          <br />
          仅包含 05:15–23:30 的 73 个存储时段，不代表完整自然日。
        </p>
      </div>
      <div className="calendar-grid">
        {['一', '二', '三', '四', '五', '六', '日'].map((t) => (
          <div className="weekday-label" key={t}>
            {t}
          </div>
        ))}
        <div />
        {Array.from({ length: 31 }, (_, i) => {
          const d = data.calendar.find(
            (d) => d.date === `2019-01-${String(i + 1).padStart(2, '0')}`,
          );
          return (
            <button
              key={i}
              disabled={!d}
              className={`day ${d?.day_type ?? 'missing-day'}`}
              onClick={() => d && onDate(d.date)}
            >
              <strong>{String(i + 1).padStart(2, '0')}</strong>
              <span>
                {d
                  ? d.day_type === 'holiday'
                    ? '元旦'
                    : d.day_type === 'weekend'
                      ? '周末'
                      : '工作日'
                  : '未覆盖'}
              </span>
              <i style={{ width: d ? `${(d.total_flow / max) * 100}%` : '0' }} />
              <small>{d ? `${format(d.total_flow / 10000, 1)} 万人次` : 'missing'}</small>
            </button>
          );
        })}
      </div>
      <p className="source-note">
        当前来源：PVCGN
        处理数据。原始刷卡记录未取得；站名映射为拓扑支持的候选关系。点击日期载入该日切片。
      </p>
    </section>
  );
}
