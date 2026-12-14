import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { clamp, timeLabel } from './math';
import { advancePlayback } from './spatial';
import type { Clock } from './types';
export function Timeline({
  clock,
  reduced,
  active,
  onActivate,
}: {
  clock: Clock;
  reduced: boolean;
  active: boolean;
  onActivate: () => void;
}) {
  const [playing, setPlaying] = useState(false),
    [continuous, setContinuous] = useState(clock.current.continuous),
    [speed, setSpeed] = useState(1);
  const mode = useRef(clock.current.continuous);
  const label = useRef<HTMLOutputElement>(null),
    slider = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const update = () => {
      label.current!.textContent = timeLabel(clock.current);
      slider.current!.value = String(clock.current.time);
      if (mode.current !== clock.current.continuous) {
        mode.current = clock.current.continuous;
        setContinuous(mode.current);
      }
    };
    update();
    return clock.subscribe(update);
  }, [clock]);
  useEffect(() => {
    if (reduced) {
      setPlaying(false);
      setContinuous(false);
      clock.set({ time: Math.round(clock.current.time), continuous: false });
    }
  }, [reduced, clock]);
  useEffect(() => {
    if (!active) setPlaying(false);
  }, [active]);
  useEffect(() => {
    if (!playing || !active || (reduced && continuous)) return;
    let raf = 0,
      last = 0,
      elapsed = 0;
    const tick = (now: number) => {
      if (last) {
        const dt = Math.min(now - last, 100);
        elapsed += dt;
        if (continuous) {
          clock.set({
            time: advancePlayback(clock.current.time, (dt / 1000) * speed, true),
            continuous: true,
          });
        } else if (elapsed >= 1000 / speed) {
          elapsed = 0;
          clock.set({ time: advancePlayback(clock.current.time, 1, false), continuous: false });
        }
      }
      last = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, continuous, speed, clock, active, reduced]);
  return (
    <section className="timeline glass">
      <div className="timeline-top">
        <div>
          <span className="eyebrow">
            {active ? '时间演进 · 循环播放' : '高峰汇总中 · 操作时间轴返回单时段'}
          </span>
          <output ref={label} data-testid="time-label" />
        </div>
        <div className="timeline-controls">
          <button
            aria-label="前一时段"
            onClick={() => {
              onActivate();
              setPlaying(false);
              clock.set({
                time: clamp(Math.floor(clock.current.time) - 1, 0, 72),
                continuous: false,
              });
              setContinuous(false);
            }}
          >
            <Icon name="previous" />
          </button>
          <button
            className="primary"
            aria-label={playing ? '暂停' : '播放'}
            onClick={() => {
              onActivate();
              setPlaying((p) => !p);
            }}
          >
            <Icon name={playing ? 'pause' : 'play'} />
            <span>{playing ? '暂停' : '播放'}</span>
          </button>
          <button
            aria-label="后一时段"
            onClick={() => {
              onActivate();
              setPlaying(false);
              clock.set({
                time: clamp(Math.floor(clock.current.time) + 1, 0, 72),
                continuous: false,
              });
              setContinuous(false);
            }}
          >
            <Icon name="next" />
          </button>
          <select
            aria-label="演进方式"
            value={continuous ? 'smooth' : 'step'}
            onChange={(e) => {
              onActivate();
              setPlaying(false);
              const c = e.target.value === 'smooth';
              setContinuous(c);
              clock.set({
                time: c ? clock.current.time : Math.round(clock.current.time),
                continuous: c,
              });
            }}
          >
            <option value="smooth" disabled={reduced}>
              连续拟合平滑
            </option>
            <option value="step">15分钟步进</option>
          </select>
          <select aria-label="播放倍速" value={speed} onChange={(e) => setSpeed(+e.target.value)}>
            {[0.5, 1, 2, 4, 8].map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
        </div>
      </div>
      <input
        ref={slider}
        aria-label="时间轴"
        type="range"
        min="0"
        max="72"
        step={continuous ? '.01' : '1'}
        defaultValue="11"
        onInput={(e) => {
          onActivate();
          setPlaying(false);
          clock.set({ time: +e.currentTarget.value, continuous });
        }}
      />
      <div className="timeline-ticks">
        <span>05:15</span>
        <span>09:00</span>
        <span>13:00</span>
        <span>17:00</span>
        <span>23:15</span>
      </div>
    </section>
  );
}
