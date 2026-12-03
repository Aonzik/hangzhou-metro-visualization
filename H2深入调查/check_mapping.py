from pathlib import Path
import csv,json,io,pickle,tarfile,math,collections,gzip
import numpy as np
ROOT=Path(__file__).resolve().parent
REFERENCE = ROOT.parent / 'H2_原始数据工作包' / 'raw' / 'reference'
if not all((REFERENCE/name).is_file() for name in ('hzmetro.tar.gz', 'hzmetro_deduplicated.csv.gz')):
 raise FileNotFoundError('Missing bundled H2_原始数据工作包/raw/reference/ archives')
class U(pickle.Unpickler):
 def find_class(self,m,n):
  if (m,n)==('numpy.core.multiarray','_reconstruct'):return getattr(np,'_core').multiarray._reconstruct
  if m=='numpy' and n in ('ndarray','dtype'):return getattr(np,n)
  raise ValueError((m,n))
with tarfile.open(REFERENCE/'hzmetro.tar.gz') as t:
 member=t.extractfile('hangzhou/graph_hz_conn.pkl')
 if member is None:raise ValueError('Missing graph file in PVCGN archive')
 with member:g=U(io.BytesIO(member.read())).load()
source=list(csv.DictReader((ROOT/'station_poi.csv').open(encoding='utf-8-sig')))
byid={int(r['stationID']):r for r in source}
amap=json.loads((ROOT/'amap_hangzhou.json').read_text(encoding='utf-8'))
named: dict[str, dict[str, str]] = {}
for line in amap['l']:
 for s in line['st']:named.setdefault(s['n'],s)
aliases={'余杭高铁':'临平南高铁站'}
def normalize(s):
 s=s.replace('凤起路A站','凤起路').replace('凤起路B站','凤起路')
 return s[:-1] if s.endswith('站') and s not in ('城站','火车东站') else s
rows=[]
for i in range(80):
 raw=i if i<54 else i+1;r=byid[raw];old=normalize(r['站点']);name=aliases.get(old,old)
 s=named.get(name);loc=s.get('sl','').split(',') if s else []
 rows.append({'node_index':i,'candidate_tianchi_id':raw,'name_2019_candidate':old,'name_current':name,
  'longitude_gcj02':loc[0] if len(loc)==2 else '', 'latitude_gcj02':loc[1] if len(loc)==2 else '',
  'amap_station_id':s.get('sid','') if s else '',
  'mapping_status':'candidate_topology_checked_not_raw_flow_verified',
  'coordinate_source':'https://map.amap.com/service/subway?srhdata=3301_drw_hangzhou.json'})
def node(raw):return raw if raw<54 else raw-1
line_raw=[list(range(28)),[20]+list(range(28,34)),list(range(34,54))+list(range(55,67)),list(range(67,75))+[5,75,76,77,46,78,79,80,15,16]]
expected=set()
for seq in line_raw:
 for a,b in zip(seq,seq[1:]):expected.add(tuple(sorted((node(a),node(b)))))
# Alias nodes 10 and 51 represent the same named interchange: compare after collapsing.
def physical(i):return 10 if i==51 else i
collapse=lambda es:{tuple(sorted((physical(a),physical(b)))) for a,b in es if physical(a)!=physical(b)}
actual={(i,j) for i in range(80) for j in range(i+1,80) if g[i,j]}
ap,ep=collapse(actual),collapse(expected)
oldrows=[r for r in csv.reader((ROOT/'stations.csv').read_text(encoding='gb18030').splitlines()) if r]
groups=collections.defaultdict(list)
errors=[]
for line,name,x,y in oldrows:
 groups[(x,y)].append(name)
 s=named.get(aliases.get(normalize(name),normalize(name)))
 if s:
  lon,lat=map(float,s['sl'].split(','));dx=(float(x)-lon)*math.cos(math.radians(lat))*111.32;dy=(float(y)-lat)*111.32
  dist=math.hypot(dx,dy)
  if dist>1:errors.append({'name':name,'difference_km':round(dist,2)})
summary={'candidate_nodes':80,'unique_historical_names':len({r['name_2019_candidate'] for r in rows}),
 'matched_current_coordinates':sum(bool(r['longitude_gcj02']) for r in rows),
 'unmatched':[r for r in rows if not r['longitude_gcj02']],
 'graph_nonzero':int(np.count_nonzero(g)),'graph_self_loops':int(np.trace(g)),
 'graph_undirected_nonself_edges':len(actual),'collapsed_actual_edges':len(ap),'collapsed_expected_edges':len(ep),
 'unexpected_collapsed_edges':sorted(ap-ep),'missing_collapsed_edges':sorted(ep-ap),
 'old_coordinate_duplicates':[v for v in groups.values() if len(set(v))>1],
 'old_vs_amap_over_1km':errors,
 'limits':'Candidate ID formula assumes original station 54 removed and order preserved; no raw transaction aggregation comparison completed. Coordinate alignment is current source, not historical entrance survey.'}
with (ROOT/'candidate_station_mapping.csv').open('w',encoding='utf-8-sig',newline='') as f:w=csv.DictWriter(f,fieldnames=list(rows[0]));w.writeheader();w.writerows(rows)
(ROOT/'mapping_checks.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
perm=list(range(80));perm[10],perm[51]=51,10
flows: dict[int, list[list[float]]] = {10:[],51:[]}
with gzip.open(REFERENCE/'hzmetro_deduplicated.csv.gz','rt',encoding='utf-8') as f:
 for r in csv.DictReader(f):
  i=int(r['node_index'])
  if i in flows:flows[i].append([float(r['channel_0']),float(r['channel_1'])])
flow_a,flow_b=np.array(flows[10]),np.array(flows[51])
fengqi={'graph_invariant_under_swap_10_51':bool(np.array_equal(g,g[np.ix_(perm,perm)])),
 'node_10_channel_totals':flow_a.sum(axis=0).tolist(),'node_51_channel_totals':flow_b.sum(axis=0).tolist(),
 'flow_values_equal':bool(np.array_equal(flow_a,flow_b)),'different_scalar_values':int((flow_a!=flow_b).sum()),
 'scalar_values_compared':int(flow_a.size)}
(ROOT/'fengqi_checks.json').write_text(json.dumps(fengqi,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(summary,ensure_ascii=True,indent=2))
print(json.dumps(fengqi,ensure_ascii=True,indent=2))
