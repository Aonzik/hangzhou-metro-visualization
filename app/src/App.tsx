import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { curveMonotoneX, line } from 'd3';
import { animate } from 'animejs';
import { json } from './data';
import { analyzeSlice, createClock, format, smoothSpark, sum } from './math';
import { Icon } from './Icon';
import { Map } from './Map';
import { stationRole } from './spatial';
import { Chart } from './Chart';
import { Timeline } from './Timeline';
import { Calendar, Heatmap, Quadrant, Tide } from './Views';
import type { Dataset, Group, Slice, Value, SpatialMode } from './types';

const views = [
  { name: '空间工作台', short: '工作台', icon: 'map' },
  { name: '80×73 热力图', short: '热力图', icon: 'heatmap' },
  { name: '早晚潮汐对比', short: '潮汐', icon: 'tide' },
  { name: '日历与数据透明', short: '日历', icon: 'calendar' },
] as const;

const groupNames = { weekday: '工作日均值', weekend: '周末均值', holiday: '元旦' };
function saved(key: string, fallback: string) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}
function persist(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Storage may be disabled; controls still work. */
  }
}
function Kpi({ value, motion, label }: { value: number; motion: boolean; label: string }) {
  const ref = useRef<HTMLElement>(null),
    previous = useRef(value);
  useEffect(() => {
    const target = ref.current!;
    if (!motion) {
      target.textContent = format(value);
      previous.current = value;
      return;
    }
    const proxy = { value: previous.current };
    const a = animate(proxy, {
      value,
      duration: 500,
      ease: 'out(3)',
      onUpdate: () => {
        target.textContent = format(proxy.value);
      },
    });
    previous.current = value;
    return () => {
      a.cancel();
    };
  }, [value, motion]);
  return (
    <div className="kpi">
      <span>{label}</span>
      <strong ref={ref}>{format(value)}</strong>
    </div>
  );
}
function Spark({ a, b }: { a: Value[]; b: Value[] }) {
  const max = Math.max(1, ...a.map((v) => v ?? 0), ...b.map((v) => v ?? 0));
  const path = line<Value>()
    .defined((v) => v !== null)
    .curve(curveMonotoneX)
    .x((_, i) => (i / 72) * 85)
    .y((v) => 25 - (v! / max) * 22);
  return (
    <svg viewBox="0 0 86 28" aria-hidden="true">
      <path d={path(smoothSpark(a)) ?? ''} className="spark in" />
      <path d={path(smoothSpark(b)) ?? ''} className="spark out" />
    </svg>
  );
}

export function App({ data }: { data: Dataset }) {
  const [dark, setDark] = useState(() => {
      const preference = saved('h2-theme', 'system');
      return (
        preference === 'dark' ||
        (preference !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)
      );
    }),
    [motionChoice, setMotionChoice] = useState(() => saved('h2-motion', 'on') === 'on');
  const [reduced, setReduced] = useState(
    () => matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const motion = motionChoice && !reduced;
  const [spatialMode, setSpatialMode] = useState<SpatialMode>('time');
  const [view, setView] = useState('空间工作台'),
    [group, setGroup] = useState<Group>('weekday'),
    [date, setDate] = useState(''),
    [daily, setDaily] = useState<Slice | null>(null),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(10),
    [search, setSearch] = useState(''),
    [sort, setSort] = useState('delta'),
    [reverse, setReverse] = useState(false),
    [compare, setCompare] = useState<number[]>([]),
    [similarOn, setSimilarOn] = useState(false),
    [focus, setFocus] = useState(0),
    [drawer, setDrawer] = useState(false),
    [sidebar, setSidebar] = useState(() => matchMedia('(min-width: 900px)').matches);
  const clock = useMemo(createClock, []),
    slice = daily ?? data.groups[group],
    station = data.stations[selected];
  const analysis = useMemo(
    () => (daily ? analyzeSlice(daily) : data.analytics[group]),
    [data, group, daily],
  );
  const stat = analysis.stations[selected],
    inTotal = sum(slice.in[selected]),
    outTotal = sum(slice.out[selected]);
  const similar = useMemo(
    () =>
      analysis.similarity[selected]
        .map((value, node) => ({ value, node }))
        .filter((s) => s.node !== selected && s.value !== null)
        .sort((a, b) => b.value! - a.value!)
        .slice(0, 5),
    [analysis, selected],
  );
  const rows = useMemo(
    () =>
      data.stations
        .filter(
          (s) =>
            s.name_2019.includes(search) ||
            String(s.node_index).includes(search) ||
            String(s.station_id) === search,
        )
        .sort((a, b) => {
          const x = analysis.stations[a.node_index],
            y = analysis.stations[b.node_index];
          const delta =
            sort === 'order'
              ? a.node_index - b.node_index
              : sort === 'total'
                ? y.total - x.total
                : sort === 'am'
                  ? (y.am ?? -Infinity) - (x.am ?? -Infinity)
                  : Math.abs(y.delta ?? 0) - Math.abs(x.delta ?? 0);
          return reverse ? -delta : delta;
        }),
    [data, search, analysis, sort, reverse],
  );
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', dark ? '#000000' : '#FFFFFF');
  }, [dark]);
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const change = () => {
      if (!['light', 'dark'].includes(saved('h2-theme', 'system'))) setDark(media.matches);
    };
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  useEffect(() => {
    persist('h2-motion', motionChoice ? 'on' : 'off');
  }, [motionChoice]);
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)'),
      change = () => setReduced(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  useEffect(() => {
    if (!date) {
      setDaily(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError('');
    json<Slice>(`data/daily/${date}.json`, controller.signal)
      .then((s) => {
        setDaily(s);
        setLoading(false);
      })
      .catch((e: Error) => {
        if (e.name !== 'AbortError') {
          setError(`逐日切片加载失败：${e.message}`);
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [date]);
  useEffect(() => {
    if (!drawer) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawer(false);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [drawer]);
  const select = (id: number, locate = false) => {
    setSelected(id);
    if (locate) {
      setFocus((f) => f + 1);
    }
  };
  const openStation = (id: number) => {
    setSelected(id);
    setFocus((f) => f + 1);
    setView('空间工作台');
  };
  const toggleCompare = (id: number) =>
    setCompare((c) => (c.includes(id) ? c.filter((n) => n !== id) : [...c.slice(-3), id]));
  return (
    <div className={`app-shell ${sidebar ? '' : 'sidebar-collapsed'}`}>
      <header className="topbar toolbar glass">
        <button
          className="icon-button sidebar-toggle"
          aria-label={sidebar ? '折叠站点边栏' : '展开站点边栏'}
          aria-expanded={sidebar}
          aria-controls="station-index"
          onClick={() => setSidebar((v) => !v)}
        >
          <Icon name="sidebar" />
        </button>
        <div className="brand">
          <b>HZ</b>
          <div>
            杭州地铁客流时空可视分析<small>杭州 · JANUARY 2019</small>
          </div>
        </div>
        <nav className="view-navigation" aria-label="主视图">
          {views.map((v) => (
            <button
              key={v.name}
              aria-label={v.name}
              aria-current={view === v.name ? 'page' : undefined}
              onClick={() => setView(v.name)}
            >
              <Icon name={v.icon} />
              <span>{v.short}</span>
            </button>
          ))}
        </nav>
        <div className="preferences">
          <select
            aria-label="日期分组"
            value={date ? 'daily' : group}
            onChange={(e) => {
              if (e.target.value === 'daily') return;
              setDate('');
              setDaily(null);
              setGroup(e.target.value as Group);
            }}
          >
            {Object.entries(groupNames).map(([v, n]) => (
              <option key={v} value={v}>
                {n}
              </option>
            ))}
            {date && <option value="daily">{date}</option>}
          </select>
          <button
            className="source-button"
            aria-label="来源与质量…"
            onClick={() => setDrawer(true)}
          >
            <Icon name="info" />
            <span>来源与质量…</span>
          </button>

          <button
            className="motion-button"
            aria-label={`动效：${motion ? '开' : '关'}${reduced ? ' · 系统减弱' : ''}`}
            onClick={() => setMotionChoice((v) => !v)}
          >
            动效：{motion ? '开' : '关'}
            {reduced && <span className="motion-system"> · 系统减弱</span>}
          </button>
          <button
            className="icon-button"
            onClick={() => {
              persist('h2-theme', dark ? 'light' : 'dark');
              setDark((v) => !v);
            }}
            aria-label="切换深浅色"
            aria-pressed={dark}
          >
            <Icon name={dark ? 'sun' : 'moon'} />
          </button>
        </div>
      </header>
      {error && (
        <div className="error" role="alert">
          {error}
          <button
            onClick={() => {
              setDate('');
              setDaily(null);
              setError('');
            }}
          >
            返回分组均值
          </button>
        </div>
      )}
      {loading && (
        <div className="loading-strip" role="status">
          正在加载 {date}，当前画面仍为上一切片…
        </div>
      )}
      <main className={view === '空间工作台' ? 'workspace' : 'workspace expanded'}>
        <aside
          id="station-index"
          className="station-index sidebar glass"
          hidden={!sidebar}
          aria-label="站点索引"
        >
          <div className="index-heading">
            <span className="eyebrow">STATION INDEX</span>
            <h2>
              站点索引 <span>{rows.length.toString().padStart(2, '0')}</span>
            </h2>
            <input
              type="search"
              aria-label="搜索站名或编号"
              placeholder="搜索站名 / 节点编号"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div className="sort-controls">
              <div className="sort-buttons" role="group" aria-label="站点排序">
                {(
                  [
                    ['delta', '反转 ΔB'],
                    ['total', '日均量'],
                    ['am', '早偏向'],
                    ['order', '站序'],
                  ] as const
                ).map(([value, label]) => (
                  <button key={value} aria-pressed={sort === value} onClick={() => setSort(value)}>
                    {label}
                  </button>
                ))}
              </div>
              <button
                onClick={() => setReverse((v) => !v)}
                aria-label="反转排序"
                aria-pressed={reverse}
              >
                <Icon name="sort" />
              </button>
            </div>
          </div>
          <div className="index-column-labels">
            <span>NODE / STATION</span>
            <span>DAILY RHYTHM</span>
          </div>
          <div className="station-list">
            {rows.map((s) => (
              <button
                key={s.node_index}
                data-node={s.node_index}
                className={`station-row ${selected === s.node_index ? 'selected' : ''} ${similarOn && similar.some((v) => v.node === s.node_index) ? 'similar' : ''}`}
                onClick={() => select(s.node_index, true)}
                onDoubleClick={() => {
                  if (view !== '空间工作台') openStation(s.node_index);
                }}
              >
                <span className="node-number">{String(s.node_index).padStart(2, '0')}</span>
                <span className="station-name">
                  {s.name_2019}
                  <small>
                    {s.lines_2019.join(' / ')} 号线 · Δ{' '}
                    {format(analysis.stations[s.node_index].delta, 2)}
                  </small>
                </span>
                <Spark a={slice.in[s.node_index]} b={slice.out[s.node_index]} />
              </button>
            ))}
            {!rows.length && <p className="empty">没有匹配站点</p>}
          </div>
          <footer className="index-footer">
            蓝 / 进站 红 / 出站
            <br />全 73 时段 · 独立节点统计
          </footer>
        </aside>
        {view === '空间工作台' ? (
          <>
            <div className="center-workspace">
              <Map
                data={data}
                slice={slice}
                clock={clock}
                selected={selected}
                onSelect={(n) => select(n)}
                dark={dark}
                motion={motion}
                similar={similarOn ? similar.map((s) => s.node) : []}
                focus={focus}
                spatialMode={spatialMode}
                onSpatialMode={setSpatialMode}
              />
              <Timeline
                clock={clock}
                reduced={reduced}
                active={spatialMode === 'time'}
                onActivate={() => setSpatialMode('time')}
              />
            </div>
            <aside className="analysis-panel" aria-label="站点检测面板">
              <section className="station-band" aria-label="选中站基础信息">
                <div className="station-identity">
                  <div className="detail-title">
                    <h2>{station.name_2019}</h2>
                    <span className="line-badge">{station.lines_2019.join(' / ')} 号线</span>
                    <span className="micro">#{selected}</span>
                  </div>
                  <span className="station-role">{stationRole(stat.am, stat.pm)}</span>
                  <span className="plate-label">{date || groupNames[group]}</span>
                </div>
                <div className="kpis">
                  <Kpi label="进站 / 覆盖时窗" value={inTotal} motion={motion} />
                  <Kpi label="出站 / 覆盖时窗" value={outTotal} motion={motion} />
                </div>
                <div className="bias-summary">
                  <span>
                    早偏向 <b>{format(stat.am, 3)}</b>
                  </span>
                  <span>
                    晚偏向 <b>{format(stat.pm, 3)}</b>
                  </span>
                  <span>
                    ΔB <b>{format(stat.delta, 3)}</b>
                  </span>
                </div>
                {(selected === 10 || selected === 51) && (
                  <div className="fengqi">
                    <strong>凤起路 10 / 51 · 独立统计</strong>
                    <div>
                      <button onClick={() => select(selected === 10 ? 51 : 10, true)}>
                        切换分闸 #{selected === 10 ? 51 : 10}
                      </button>
                      <button
                        aria-pressed={compare.includes(selected === 10 ? 51 : 10)}
                        onClick={() => toggleCompare(selected === 10 ? 51 : 10)}
                      >
                        并列对比 10 / 51
                      </button>
                    </div>
                  </div>
                )}
              </section>

              <section className="station-detail">
                <h3>
                  日内进出剖面 <small>73 QUARTERS</small>
                </h3>
                <Chart
                  slice={slice}
                  stations={data.stations}
                  selected={selected}
                  compare={compare}
                  spatialMode={spatialMode}
                  clock={clock}
                  motion={motion}
                />
                <div className="comparison-controls">
                  <button onClick={() => toggleCompare(selected)}>
                    {compare.includes(selected) ? '移出对比' : '加入多站对比'}
                  </button>
                  <button aria-pressed={similarOn} onClick={() => setSimilarOn((v) => !v)}>
                    相似节律{similarOn ? '：开' : ''}
                  </button>
                </div>
                {compare.length > 0 && (
                  <div className="chips">
                    {compare.map((n) => (
                      <button key={n} onClick={() => toggleCompare(n)}>
                        #{n} {data.stations[n].name_2019} ×
                      </button>
                    ))}
                  </div>
                )}
                {similarOn && (
                  <div className="similar-list">
                    {similar.map((s) => (
                      <button key={s.node} data-node={s.node} onClick={() => select(s.node, true)}>
                        {data.stations[s.node].name_2019}
                        <span>r {format(s.value, 3)}</span>
                      </button>
                    ))}
                    <p className="micro">总量节律 Pearson 相关；不表示站间客流。</p>
                  </div>
                )}
              </section>
              <section className="quadrant-panel">
                <h3>
                  <span>早晚潮汐象限</span>
                  <span
                    className="quad-legend"
                    aria-label="点色表示早潮偏向：红色出站，灰色均衡，蓝色进站"
                  >
                    <span>早潮出站</span>
                    <i className="gradient-key" aria-hidden="true" />
                    <span>进站</span>
                  </span>
                </h3>
                <div className="quadrant-stage">
                  <Quadrant
                    analysis={analysis}
                    stations={data.stations}
                    selected={selected}
                    onSelect={(n) => select(n, true)}
                    showNotes={false}
                  />
                  <aside className="quadrant-sidebar">
                    <div className="group-comparison" role="group" aria-label="分组快切">
                      {(['holiday', 'weekday', 'weekend'] as Group[]).map((g) => {
                        const st = data.analytics[g].stations[selected];
                        return (
                          <button
                            key={g}
                            aria-pressed={!date && group === g}
                            title={`${groupNames[g]} · ${format(st.total)} 人次 · Δ ${format(st.delta, 2)}`}
                            onClick={() => {
                              setGroup(g);
                              setDate('');
                              setDaily(null);
                            }}
                          >
                            <span>{groupNames[g]}</span>
                          </button>
                        );
                      })}
                    </div>
                    <p className="micro">
                      早高峰 07–09 时<br />
                      晚高峰 17–19 时
                    </p>
                    <p className="micro">B = (进 − 出) / (进 + 出)，零值与缺测不入象限</p>
                  </aside>
                </div>
              </section>
            </aside>
          </>
        ) : (
          <div className={`alternate-view ${view === '日历与数据透明' ? 'calendar-view' : ''}`}>
            {view === '80×73 热力图' ? (
              <Heatmap
                onOpenStation={openStation}
                slice={slice}
                stations={data.stations}
                clock={clock}
                onSelect={(n) => select(n, true)}
                dark={dark}
                selected={selected}
                analysis={analysis}
                motion={motion}
                locateToken={focus}
              />
            ) : view === '早晚潮汐对比' ? (
              <Tide
                onOpenStation={openStation}
                locateToken={focus}
                analysis={analysis}
                stations={data.stations}
                selected={selected}
                onSelect={(n) => select(n, true)}
                motion={motion}
              />
            ) : (
              <Calendar
                data={data}
                onDate={(d) => {
                  setDate(d);
                  setView('空间工作台');
                }}
                onTransparency={() => setDrawer(true)}
              />
            )}
          </div>
        )}
      </main>
      <nav className="tabbar glass" aria-label="移动主视图">
        {views.map((v) => (
          <button
            key={v.name}
            aria-label={v.name}
            aria-current={view === v.name ? 'page' : undefined}
            onClick={() => setView(v.name)}
          >
            <Icon name={v.icon} />
            <span>{v.short}</span>
          </button>
        ))}
      </nav>
      <footer className="app-footer">
        <span>HZ / 杭州地铁客流时空可视分析</span>
        <span>源：PVCGN processed fallback · 非原始刷卡事件 · 时段与站名映射待原始记录验证</span>
        <span>LOCAL DATA / NO RUNTIME NETWORK</span>
      </footer>
      {drawer && <Transparency data={data} onClose={() => setDrawer(false)} />}
    </div>
  );
}

function Transparency({ data, onClose }: { data: Dataset; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement) trigger.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="transparency sheet glass"
      aria-labelledby="transparency-title"
      onCancel={onClose}
    >
      <div className="grabber" aria-hidden="true" />
      <header>
        <div>
          <span className="eyebrow">DATA TRANSPARENCY</span>
          <h2 id="transparency-title">来源、边界与质量</h2>
        </div>
        <button autoFocus onClick={onClose} aria-label="关闭透明抽屉">
          <Icon name="close" />
        </button>
      </header>
      <div className="drawer-body">
        <p>
          本图谱使用已审计的 <b>PVCGN 处理数据回退源</b>
          。原始刷卡事件未取得，不能据此宣称站名映射与起止时段已经原始记录验证。
        </p>
        <dl>
          <dt>覆盖</dt>
          <dd>2019-01-01 至 01-25 · 80 节点 × 73 时段 × 25 天</dd>
          <dt>均值</dt>
          <dd>元旦单独归类；每格保留有效样本数，缺测不填零。</dd>
          <dt>零值 / 缺测</dt>
          <dd>
            observed_zero 是观测零；off_hours_zero 是原数据推断的非营业时窗零；missing
            表示缺测，偏向为空。
          </dd>
          <dt>凤起路</dt>
          <dd>10 / 51 是独立统计节点。地图轻微错位展示，永不求和合并。</dd>
          <dt>连续拟合</dt>
          <dd>Fritsch–Carlson 单调三次插值；仅是时段间视觉估计，不新增实测样本。</dd>
          <dt>相似度与连接线</dt>
          <dd>
            相似度是 73 时段总量 Pearson 相关。未找到 graph_hz_sml.pkl；连接线仅为现有 1/2/4
            号线轨道拓扑，不是 OD。
          </dd>
          <dt>底图</dt>
          <dd>
            {data.manifest.verified} / {data.manifest.expected} 离线瓦片。GCJ-02 坐标迭代反算为
            WGS-84；OSM 原始 WGS-84 不重复转换。Esri World Gray Base · © Esri, OpenStreetMap
            contributors
          </dd>
        </dl>
        <details>
          <summary>完整 metadata.json</summary>
          <pre>{JSON.stringify(data.metadata, null, 2)}</pre>
        </details>
        <details>
          <summary>完整 quality_report.json</summary>
          <pre>{JSON.stringify(data.quality, null, 2)}</pre>
        </details>
        <div className="download-links">
          {['metadata', 'quality_report', 'calendar', 'analytics', 'stations', 'edges'].map((n) => (
            <a key={n} href={`${import.meta.env.BASE_URL}data/${n}.json`} download>
              {n}.json ↓
            </a>
          ))}
        </div>
      </div>
    </dialog>
  );
}
