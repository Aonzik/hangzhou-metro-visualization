# HZ 杭州地铁客流时空可视分析 (Hangzhou Metro Visualization)

基于 2019 年 1 月杭州地铁（1 · 2 · 4 号线，80 节点 / 79 物理站 × 73 个 15 分钟时段 × 25 天）构建的纯离线时空客流可视化分析系统，采用 Swiss Transit Atlas 视觉体系与离线 Esri 灰阶底图 + WGS-84 行政区/水系矢量底座。

## 目录结构

- [app/](./app/README.md)：React + TypeScript + Vite + D3 + Anime.js v4 前端可视分析应用（含离线 JSON 切片、GeoJSON 矢量与 z10–14 双主题离线瓦片）。
- [H2_原始数据工作包/](./H2_原始数据工作包/README.md)：原始路网核查、HIAM/PVCGN 对齐审计、标准数据导出与质检 Python 脚本（`scripts/`）、原始路网表（`raw/`）、核验记录（`evidence/`）与 `processed/standard_v1/` 标准输出。
- `H2深入调查/`：站点映射核查与道路/站点地理调查证据。

> 说明：`H2_原始数据工作包/hangzhou/` 下的外部基准 `.pkl` 大文件（单个最高达 229 MB）超出 GitHub 单文件体积上限，已通过 [`.gitignore`](./.gitignore) 排除；前端运行所需全部精简离线数据已完整包含于 `app/public/` 与 `H2_原始数据工作包/processed/standard_v1/` 中。

## 快速启动与验证

```powershell
cd app
npm install
npx tsc --noEmit
npm run lint
npm test
npm run build
npm run preview
```

默认本地预览地址：`http://127.0.0.1:4173`（详见 [app/README.md](./app/README.md) 与 [H2_原始数据工作包/README.md](./H2_原始数据工作包/README.md)）。
