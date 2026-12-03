# HZ 杭州地铁客流时空可视分析 (Hangzhou Metro Visualization)

基于 2019 年 1 月杭州地铁（1 · 2 · 4 号线，80 节点 / 79 物理站 × 73 个 15 分钟时段 × 25 天）构建的纯离线时空客流可视化分析系统，采用 Swiss Transit Atlas 视觉体系与离线 Esri 灰阶底图 + WGS-84 行政区/水系矢量底座。

## 目录结构

- [app/](./app/README.md)：React + TypeScript + Vite + D3 + Anime.js v4 前端可视分析应用（含离线 JSON 切片、GeoJSON 矢量与 z10–14 双主题离线瓦片）。
- [H2_原始数据工作包/](./H2_原始数据工作包/README.md)：原始路网核查、HIAM/PVCGN 对齐审计、标准数据导出与质检 Python 脚本（`scripts/`）、原始路网表（`raw/`）、核验记录（`evidence/`）与 `processed/standard_v1/` 标准输出。
- `H2深入调查/`：站点映射核查与道路/站点地理调查证据。

> 说明：`H2_原始数据工作包/hangzhou/` 下的外部基准 `.pkl` 大文件（单个最高达 229 MB）超出 GitHub 单文件体积上限，已通过 [`.gitignore`](./.gitignore) 排除；前端运行所需全部精简离线数据已完整包含于 `app/public/` 与 `H2_原始数据工作包/processed/standard_v1/` 中。

## 快速启动与验证

```powershell
npm run install:app
npm run typecheck
npm run lint
npm run format:check
npm test
npm run build
npm run test:browser
npm run preview
```

默认本地预览地址：`http://127.0.0.1:4173`（详见 [app/README.md](./app/README.md) 与 [H2_原始数据工作包/README.md](./H2_原始数据工作包/README.md)）。

## 自包含目录与 Python 验证

以上及以下命令均在 H2 根目录执行。根 `package.json` 通过 `--prefix ./app` 转发脚本；`npm run format` 与 `npm run format:check` 分别格式化及检查前端文件。两个 `.npmrc` 保留 PowerShell 配置以支持特殊字符路径。首次安装需要 Node.js/npm；Python 审计需要 Python 3.10+ 与 NumPy。应用运行时无需外网。

引用归档内置于 `H2_原始数据工作包/raw/reference/`，不依赖父目录或兄弟目录（未随仓库推送至远端）。复制/打包完整 `H2` 目录时，请一并保留 `H2_原始数据工作包/raw/reference/` 与 `H2_原始数据工作包/hangzhou/` 内的 HIAM 张量（后者因单文件过大通过 `.gitignore` 排除）；仅 `git clone` 仓库不能替代这些本地审计输入。

```powershell
python H2_原始数据工作包/scripts/verify_roadmap.py
python H2_原始数据工作包/scripts/inspect_hiam.py
python H2_原始数据工作包/scripts/build_app_data.py
python H2_原始数据工作包/scripts/quality_standard.py
python H2_原始数据工作包/scripts/fetch_offline_basemap.py --verify-only
python -m unittest discover -s H2_原始数据工作包/scripts -p "test_*.py"
```

标准导出使用 `python H2_原始数据工作包/scripts/export_standard.py --out H2_原始数据工作包/processed/standard_review` 创建新版本；已有版本拒绝覆盖。标准数据及应用数据元信息中的内部路径以 H2 为根，使用 POSIX 分隔符，校验不依赖进程当前目录。显式外部聚合输入保留解析后的绝对路径；交接证据的路径基准也为 H2。
