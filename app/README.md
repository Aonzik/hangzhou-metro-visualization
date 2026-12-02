# HZ 杭州地铁客流时空可视分析

React + TypeScript + Vite + D3 + Anime.js v4 实现的离线 Swiss Transit Atlas。运行时仅请求本地 JSON、瓦片和打包资源。

在本目录运行：

```powershell
npm install
npx tsc --noEmit
npm run lint
npm test
npm run build
npm run preview
```

预览地址为 `http://127.0.0.1:4173`。数据通过 HTTP 加载，请使用本地预览服务。项目 `.npmrc` 为 Windows 配置 PowerShell，避免 `BD&V` 的 `&` 被 cmd 错误解析。其他操作系统可用 `npm --script-shell=/bin/sh run build`。

真实浏览器验收：`npm run test:browser`。默认使用本机 Microsoft Edge，自动启动生产预览，覆盖全离线请求、零 404、主题持久化、所有地图层级标签碰撞、滚轮与拖拽、双底图、凤起路对比、曲线填充与三标签、连续/步进播放、分组/逐日数据、热力图、潮汐象限、减弱动效与移动布局。截图写入 `test-results/`。

在工作区根目录重建静态数据与底图：

```powershell
python -B "BD&V/H2/H2_原始数据工作包/scripts/build_app_data.py"
python -B "BD&V/H2/H2_原始数据工作包/scripts/fetch_offline_basemap.py"
python -B "BD&V/H2/H2_原始数据工作包/scripts/fetch_offline_basemap.py" --verify-only
$env:PYTHONDONTWRITEBYTECODE = '1'
python -m unittest discover -s "BD&V/H2/H2_原始数据工作包/scripts" -p "test_*.py"
```

底图下载支持续传与重试；完整清单为 `public/tiles/manifest.json`，指定范围 z10–14 两个主题共 1,192 张。DataV 行政区 GCJ-02 反算至 WGS-84；OSM 西湖/湘湖闭合水面与钱塘江线几何已是 WGS-84，不再转换。湖泊关系成员通过完全相同的端点拼接；不会按距离猜测连接。矢量作为底层始终保留，瓦片缺失/损坏会透出底层；范围以外不请求不存在的瓦片。底图署名：Esri World Gray Base · © Esri, OpenStreetMap contributors。

数据边界：

- `standard_v1` 只读，25 天 × 80 节点 × 73 时段；逐日文件为站点优先数组，`in/out` 中 `null` 表示缺测，`status` 保留原覆盖分类。
- 工作日、周末、元旦三类均值互斥。均值只使用成对有效观测，保留 `samples`；不把缺测当零。元旦始终独立。
- `analytics.json` 的 B = (进−出)/(进+出)，总量为零或缺测时为空；早峰 [07:00,09:00)，晚峰 [17:00,19:00)，ΔB = B_pm−B_am。
- 未找到规范提及的 `graph_hz_sml.pkl`，在 metadata 与来源抽屉中明确记录。节律相似度使用 73 时段进出总量的 Pearson 相关；常量曲线返回空值。轨道连线来自原有 `edges.json`，不解释为 OD。
- 数据仍是 PVCGN processed fallback，非原始刷卡事件。站名与编号是拓扑支持的候选映射，时间起止语义未获原始记录核验。完整原始质量报告与 metadata 均可从透明抽屉下载。
- 凤起路 10/51 永不合并。地图采用屏幕水平 ±7px 展开两个节点，支持分闸切换与同时叠图比较。

工程结构：`math.ts` 实现可测试的坐标、单调插值、偏向、碰撞和逐日分析；`Map.tsx` 承载地图；`Chart.tsx` 实现双向裁剪净差带与悬停标签；`Timeline.tsx` 通过共享时钟将每帧更新发送到 SVG 圆点与曲线游标，不每帧重渲染应用；`Views.tsx` 提供热力矩阵、潮汐与日历；`App.tsx` 负责状态与透明抽屉。

拥挤区域标签在八向候选均冲突时隐藏，放大后恢复，保证已显示标签互不重叠。字号恒定为 12 屏幕像素，随深浅主题切换的底色描边。连续模式是 Fritsch–Carlson 单调三次插值的视觉估计，不额外创造实测样本。日占比的分母是该站当日已覆盖进出总量。

主题与动效偏好使用 localStorage；系统 prefers-reduced-motion 优先关闭装饰动画并默认步进。所有动画在选择或数据变化时取消旧实例；播放通过 requestAnimationFrame 驱动，不堆积动画队列。

本轮验收修复：桌面 1440×900 的信息带、地图、时间轴、日内剖面与潮汐象限一屏显示；窄屏正常堆叠。索引排序提供四个并列按钮。地图控件隔离指针事件，支持聚焦主城（WGS-84 120.175, 30.258，z13）。地图文字禁止拖选。

水系按几何类型渲染：Polygon/MultiPolygon 使用偶奇填充，钱塘江开放 LineString 仅描边，绝不闭合填充；街道模式行政区不填色，仅绘制淡边界。原 GeoJSON 几何正确，本轮未改数据文件或 app 之外的下载脚本。

早高峰/晚高峰按八个时段汇总；任一组成时段缺测则该站汇总缺测，不悄悄求部分和。对应曲线窗口同步高亮。气泡在当前窗口/帧内归一化，全景半径 2.3–24.5px，主城放大后收敛。象限采用与地图一致的偏向色阶；站点分类阈值由 `src/spatial.ts` 统一定义。

两种演进模式均循环播放；切换空间模式或演进方式、拖动时间轴会暂停。注意数据只覆盖 73 个时段：首段 05:15–05:30，末段 23:15–23:30（存储末标签 05:30–23:30）。末端回卷首端，不虚构 24:00 样本，也不跨夜插值。
