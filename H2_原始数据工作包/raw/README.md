# 原始材料放置目录

已取得 `Metro_roadMap.csv` 和独立公开副本 `Metro_roadMap_crosscheck.csv`。它们是赛事编号路网的社区保存副本，来源见上一级 `evidence/acquisition_2026-12-02.json`，矩阵一致性已核验。

**目前没有逐次刷卡 CSV，也没有 Metro_train.zip。** 不要把现有 PVCGN 包、空目录或合成测试当作原始刷卡数据。

后续将完整训练 ZIP 或解压后的 `record_2019-01-01.csv` 至 `record_2019-01-25.csv` 放在这里。先取一日与路网即可启动验证。不把含用户标识的逐条记录复制到网页的公开资源目录。

逐条数据的文件名、实际下载链接、取得日期、字节数、SHA-256、来源声明应另存 manifest。ZIP 中若还有内层 ZIP，应先查看目录并按需解开；聚合脚本支持直接包含每日 CSV 的 ZIP，不自动递归解压。
