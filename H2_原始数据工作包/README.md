# H2 原始数据优先工作包

主入口为 H2 根目录的 `README.md`。以下命令从 H2 根目录执行；目录说明中的 `scripts/`、`raw/`、`processed/` 均指本工作包内部。

已取得原始站号路网的两份一致副本；**尚未取得逐次刷卡 CSV / Metro_train.zip**。
现有 [HIAM/HZMOD 核验证据](evidence/hiam_inspection.json) 记录处理包交叉比较；
本次新增错位复验，详见 `processed/standard_v1/quality_report.json`，不修改课程文档。

## 脚本与数据

- `scripts/aggregate_raw.py`：严格聚合原始 CSV/ZIP；输出支付类型分布、同用户/站点/状态 0—60 秒重复刷卡的汇总审计。排序后统计，不删除记录，不输出用户明细；跨日重复尚不审计。有拒绝行时非零退出；缺失区间不填零。
- `scripts/compare_pvcgn.py`：保留默认同刻比较，增加原通道/互换通道 × -15/0/+15 分钟六种场景；统一比较覆盖，保留并列最优结果。正时移表示比较 raw(t) 与 PVCGN(t+shift)。仅显式声明完整日后才允许对比时把未出现区间当作零。
- `scripts/verify_roadmap.py`、`scripts/inspect_hiam.py`：只读原始路网与 PKL，更新 evidence 证据。
- `scripts/export_standard.py`：标准导出，默认生成 `processed/standard_v1/`；已有目录拒绝覆盖，使用 `--out` 指定新版本。
- `scripts/quality_standard.py`：独立重读来源、核对哈希并重算质检，失败时非零退出。
- `scripts/test_*.py`：审计、时间/通道检测、原始优先、标准导出和质检测试。
- 引用归档固定内置于 `raw/reference/`：`hzmetro.tar.gz` 与 `hzmetro_deduplicated.csv.gz`。脚本不向 H2 外查找；缺少任一文件会明确报错。

## 标准输出与统计口径

`standard_v1/` 包含 `flow.csv.gz`、`stations.json`、`edges.json`、`calendar.json`、`metadata.json`、`quality_report.json`。

当前输出明确标记 `source_tier=pvcgn_processed_fallback`，映射为 **in_count=channel_1、out_count=channel_0**。
HIAM OD/DO 分别支持进站/出站通道；每个方向均记录两通道 × 三个时移的相关性、平均/最大绝对误差及不相等数量。
另以湘湖、江陵路工作日早晚高峰进行方向合理性检查。这些属于处理数据交叉证据，不等于原始刷卡验证。

固定 80 节点 × 25 天 × 73 时段，共 146,000 行。时间标签保留 PVCGN 原值 05:30—23:30；
暂作 interval_end，interval_start=end-15min，时区 Asia/Shanghai，不自动平移。
**原始起止时间口径未完全核验**；最佳 HIAM 对齐为 HIAM(t) 对 PVCGN(t-15min)，且数值仍非完全相等。

`bias=(in_count-out_count)/total_flow`；总量为零或缺测时是 null。CSV 的 null 写为字面量 `null`，禁止 NaN。
`coverage_status` 为 observed / observed_zero / off_hours_zero / missing。
off_hours_zero 仅指暂定区间起点早于 06:00 或不早于 23:00 的显式零值，是停运时段推定，不能当作已核验运营时刻表。
未出现的原始聚合区间保持 missing，计数为 null，不用备用数据拼补；日汇总说明是否仅统计已观测部分。

80 节点对应 79 个物理站；凤起路 10/51 保留独立计数并标注物理关联，不合并。
站号为路网支持的候选映射；坐标取本地高德快照的 GCJ-02，非历史出入口测绘。
线路边只保留 2019 年 1/2/4 号线示意连接，排除原始站号 54 下宁桥。
日历将 01-01 元旦独立标为 holiday，其余按星期分类 weekday/weekend。

## 运行

在 H2 根目录的 PowerShell 中执行：

```powershell
python 'H2_原始数据工作包/scripts/verify_roadmap.py'
python 'H2深入调查/check_mapping.py'
python 'H2_原始数据工作包/scripts/inspect_hiam.py'
python -m unittest discover -s 'H2_原始数据工作包/scripts' -p 'test_*.py'
python 'H2_原始数据工作包/scripts/export_standard.py' --out 'H2_原始数据工作包/processed/standard_review'
python 'H2_原始数据工作包/scripts/quality_standard.py'
```

默认优先读取 `processed/raw_15min/`（存在时），也可显式指定 `--aggregate-dir <聚合目录>`。
显式指定的原始目录若不存在、审计失败或总量不守恒，立即报错，不降级到备用源。
使用 `--out <新版本目录>` 重新导出；质检用 `--input <版本目录>`。
原始聚合中站号 54 与标准时间窗口外的数据不进入此固定视图，但排除记录数、事件数会写入 metadata。

需 Python 3.10+ 与 NumPy（当前验证环境 Python 3.12 / NumPy 2.2）。
前端位于 H2 根目录的 `app/`，可直接从 H2 根目录执行 `npm run build` / `npm run preview`。`raw/`（含 `raw/reference/`）与 `hangzhou/` 为只读输入。内部来源路径在 metadata 中使用 H2 相对 POSIX 路径；显式指定的外部来源保留完整路径。质检从任意工作目录解析相同的来源文件。
