from pathlib import Path
from urllib.request import urlopen,Request
from urllib.parse import quote
from concurrent.futures import ThreadPoolExecutor
import json
ROOT=Path(__file__).resolve().parent
sources={
'stations.csv':'https://raw.githubusercontent.com/aeternae/TianChi_Metro_Predict/master/station_poi/杭州地铁.csv',
'station_poi.csv':'https://raw.githubusercontent.com/aeternae/TianChi_Metro_Predict/master/station_poi/station_poi_data.csv',
'poi.csv':'https://raw.githubusercontent.com/aeternae/TianChi_Metro_Predict/master/station_poi/poi数据.csv',
'libcity_hzmetro.py.txt':'https://raw.githubusercontent.com/LibCity/Bigscity-LibCity-Datasets/master/hzmetro.py',
'paper.html':'https://xnjdxb.swjtu.edu.cn/cn/article/doi/10.3969/j.issn.0258-2724.20191133',
'paper.pdf':'https://www.researchgate.net/profile/Jinqu-Chen/publication/343962418_Repair_Strategies_for_Failure_of_Urban_Rail_Transit_Stations/links/5f4a0e7f299bf13c504f2960/Repair-Strategies-for-Failure-of-Urban-Rail-Transit-Stations.pdf',
}
def get(it):
 name,url=it;out={'file':name,'url':url}
 try:
  with urlopen(Request(quote(url,safe=':/%?=&'),headers={'User-Agent':'Mozilla/5.0'}),timeout=25) as r:
   b=r.read(15_000_001)
   if len(b)>15_000_000:raise ValueError('size limit')
   (ROOT/name).write_bytes(b);out.update(status=r.status,bytes=len(b))
 except Exception as e:out['error']=str(e)
 print(json.dumps(out,ensure_ascii=True));return out
if __name__=='__main__':
 with ThreadPoolExecutor(max_workers=5) as pool:r=list(pool.map(get,sources.items()))
 (ROOT/'download_log.json').write_text(json.dumps(r,ensure_ascii=False,indent=2),encoding='utf-8')
