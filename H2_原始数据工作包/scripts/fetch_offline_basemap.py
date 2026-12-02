"""Download resumable Esri gray tiles and provenance-bearing WGS84 vector geography."""
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import hashlib
import math
from pathlib import Path
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen

PUBLIC = Path(__file__).resolve().parents[2]/'app/public'
BBOX = (119.98, 30.08, 120.44, 30.44)
DATAV = 'https://geo.datav.aliyun.com/areas_v3/bound/330100_full.json'
ESRI = 'https://services.arcgisonline.com/arcgis/rest/services/Canvas/World_{theme}_Gray_Base/MapServer/tile/{z}/{y}/{x}'
OVERPASS = ('https://overpass.openstreetmap.fr/api/interpreter',
            'https://overpass.kumi.systems/api/interpreter',
            'https://overpass-api.de/api/interpreter',
            'https://overpass.private.coffee/api/interpreter')
SUBDISTRICTS = '武林街道 湖滨街道 长庆街道 四季青街道 南星街道 彭埠街道 九堡街道 拱宸桥街道 上塘街道 西溪街道 文新街道 古荡街道 长河街道 西兴街道 浦沿街道 下沙街道 白杨街道 北干街道 良渚街道 临平街道 余杭街道'.split()
ROADS = '延安路 庆春路 凤起路 莫干山路 天目山路 文一路 文二路 文三路 江南大道 滨盛路 钱江路 秋涛路 解放路 复兴路 环城北路 环城西路 艮山西路 德胜路 上塘路 中河中路 金沙大道 市心北路 杭海路 古墩路'.split()
WATERS = {'西湖', '湘湖', '钱塘江', '大运河'}


def wgs84_to_gcj02(lon, lat):
    if not (72.004 <= lon <= 137.8347 and 0.8293 <= lat <= 55.8271):
        return lon, lat
    x, y = lon-105, lat-35
    a = -100+2*x+3*y+0.2*y*y+0.1*x*y+0.2*math.sqrt(abs(x))
    a += (20*math.sin(6*x*math.pi)+20*math.sin(2*x*math.pi))*2/3
    a += (20*math.sin(y*math.pi)+40*math.sin(y/3*math.pi))*2/3
    a += (160*math.sin(y/12*math.pi)+320*math.sin(y*math.pi/30))*2/3
    b = 300+x+2*y+0.1*x*x+0.1*x*y+0.1*math.sqrt(abs(x))
    b += (20*math.sin(6*x*math.pi)+20*math.sin(2*x*math.pi))*2/3
    b += (20*math.sin(x*math.pi)+40*math.sin(x/3*math.pi))*2/3
    b += (150*math.sin(x/12*math.pi)+300*math.sin(x/30*math.pi))*2/3
    rad = lat/180*math.pi
    magic = 1-0.00669342162296594323*math.sin(rad)**2
    a = a*180/((6378245*(1-0.00669342162296594323))/(magic*math.sqrt(magic))*math.pi)
    b = b*180/(6378245/math.sqrt(magic)*math.cos(rad)*math.pi)
    return lon+b, lat+a


def gcj02_to_wgs84(lon, lat):
    x, y = lon, lat
    for _ in range(8):
        gx, gy = wgs84_to_gcj02(x, y)
        x -= gx-lon; y -= gy-lat
    return x, y


def tile_xy(lon, lat, z):
    return int((lon+180)/360*2**z), int((1-math.asinh(math.tan(math.radians(lat)))/math.pi)/2*2**z)


def tile_keys():
    for theme in ('light', 'dark'):
        for z in range(10, 15):
            xmin, ymax = tile_xy(BBOX[0], BBOX[1], z)
            xmax, ymin = tile_xy(BBOX[2], BBOX[3], z)
            for x in range(xmin, xmax+1):
                for y in range(ymin, ymax+1):
                    yield theme, z, x, y


def fetch(url):
    for attempt in range(4):
        try:
            with urlopen(Request(url, headers={'User-Agent': 'H2TransitAtlas/1.0 educational offline map'}), timeout=60) as r:
                return r.read()
        except Exception:
            if attempt == 3:
                raise
            time.sleep(1+attempt)


def valid_image(data):
    return len(data) > 100 and (data.startswith(b'\xff\xd8') and data.endswith(b'\xff\xd9') or data.startswith(b'\x89PNG\r\n\x1a\n'))


def download_tile(key):
    theme, z, x, y = key
    path = PUBLIC/f'tiles/{theme}/{z}/{x}/{y}.jpg'
    if path.exists() and valid_image(path.read_bytes()):
        return
    data = fetch(ESRI.format(theme=theme.title(), z=z, x=x, y=y))
    if not valid_image(data):
        raise ValueError(f'Invalid image: {key}')
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix('.part'); tmp.write_bytes(data); tmp.replace(path)


def convert_coords(coords):
    if coords and isinstance(coords[0], (int, float)):
        return list(gcj02_to_wgs84(*coords[:2]))
    return [convert_coords(c) for c in coords]


def close_water_rings(features):
    """Join OSM relation member ways by their exact shared endpoints, never by proximity."""
    groups = {}
    result = []
    for f in features:
        if f['properties'].get('kind') == 'water' and f['geometry']['type'] == 'LineString':
            groups.setdefault((f['properties']['osm_id'], f['properties']['name']), []).append(f)
        else:
            result.append(f)
    for members in groups.values():
        pending = [f['geometry']['coordinates'][:] for f in members]
        while pending:
            ring = pending.pop(0)
            while ring[0] != ring[-1]:
                found = False
                for i, part in enumerate(pending):
                    if ring[-1] == part[0]: ring.extend(part[1:])
                    elif ring[-1] == part[-1]: ring.extend(part[-2::-1])
                    elif ring[0] == part[-1]: ring = part[:-1] + ring
                    elif ring[0] == part[0]: ring = part[:0:-1] + ring
                    else: continue
                    pending.pop(i); found = True; break
                if not found: break
            closed = len(ring) >= 4 and ring[0] == ring[-1]
            result.append({'type': 'Feature', 'properties': members[0]['properties'],
                           'geometry': {'type': 'Polygon' if closed else 'LineString', 'coordinates': [ring] if closed else ring}})
    return result


def base_vectors():
    path = PUBLIC/'geo/hangzhou_vector.json'
    if path.exists():
        data = json.loads(path.read_text('utf-8'))
        if {'西湖', '湘湖', '钱塘江'} <= {f['properties'].get('name') for f in data['features']}:
            return
    districts = json.loads(fetch(DATAV))
    features = []
    for f in districts['features']:
        f['geometry']['coordinates'] = convert_coords(f['geometry']['coordinates'])
        f['properties'] = {'name': f['properties']['name'], 'kind': 'district', 'source': 'DataV GCJ-02 → WGS-84'}
        features.append(f)
    query = '[out:json][timeout:90];(way["natural"="water"]["name"~"西湖|湘湖|钱塘江"](30.08,119.98,30.44,120.44);relation["natural"="water"]["name"~"西湖|湘湖|钱塘江"](30.08,119.98,30.44,120.44);way["waterway"="river"]["name"="钱塘江"](30.08,119.98,30.44,120.44););out geom;'
    osm = None
    for host in OVERPASS:
        try:
            osm = json.loads(fetch(host+'?'+urlencode({'data': query})))
            break
        except Exception as exc:
            print(f'OSM endpoint retry: {type(exc).__name__}', flush=True)
    if osm is None:
        raise RuntimeError('OSM water download failed; no fabricated geometry will be substituted')
    for e in osm['elements']:
        name = e.get('tags', {}).get('name', '')
        parts = [e] if e['type'] == 'way' else [m for m in e.get('members', []) if m.get('role') != 'inner']
        for part in parts:
            coords = [[p['lon'], p['lat']] for p in part.get('geometry', []) if p]
            if len(coords) < 2:
                continue
            polygon = coords[0] == coords[-1] and len(coords) >= 4
            features.append({'type': 'Feature', 'properties': {'kind': 'water', 'name': name, 'source': 'OpenStreetMap', 'osm_id': e['id']},
                             'geometry': {'type': 'Polygon' if polygon else 'LineString', 'coordinates': [coords] if polygon else coords}})
    names = {f['properties']['name'] for f in features}
    if not {'西湖', '湘湖', '钱塘江'} <= names:
        raise ValueError(f'Incomplete water geography: {names}')
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({'type': 'FeatureCollection', 'crs_note': 'WGS84; only DataV coordinates transformed; OSM already WGS84',
                                'sources': [DATAV, 'https://www.openstreetmap.org/copyright'], 'features': close_water_rings(features)}, ensure_ascii=False), encoding='utf-8')


def clip_segment(a, b, bounds=BBOX):
    """Liang–Barsky clipping; no endpoint-to-endpoint invented river closure."""
    dx, dy = b[0]-a[0], b[1]-a[1]
    lo, hi = 0., 1.
    for p, q in ((-dx, a[0]-bounds[0]), (dx, bounds[2]-a[0]),
                 (-dy, a[1]-bounds[1]), (dy, bounds[3]-a[1])):
        if p == 0:
            if q < 0: return None
        elif p < 0: lo = max(lo, q/p)
        else: hi = min(hi, q/p)
        if lo > hi: return None
    return [[a[0]+lo*dx, a[1]+lo*dy], [a[0]+hi*dx, a[1]+hi*dy]]


def clip_line(coords, bounds=BBOX):
    result = []
    for a, b in zip(coords, coords[1:]):
        seg = clip_segment(a, b, bounds)
        if not seg or seg[0] == seg[1]: continue
        if result and result[-1][-1] == seg[0]: result[-1].append(seg[1])
        else: result.append(seg)
    return result


def clip_ring(ring, bounds=BBOX):
    points = ring[:-1] if ring and ring[0] == ring[-1] else ring[:]
    for axis, edge, sign in ((0, bounds[0], 1), (0, bounds[2], -1),
                             (1, bounds[1], 1), (1, bounds[3], -1)):
        output = []
        for a, b in zip(points, points[1:]+points[:1]):
            ai, bi = (a[axis]-edge)*sign >= 0, (b[axis]-edge)*sign >= 0
            if ai: output.append(a)
            if ai != bi:
                t = (edge-a[axis])/(b[axis]-a[axis])
                output.append([a[0]+t*(b[0]-a[0]), a[1]+t*(b[1]-a[1])])
        points = output
    return points+[points[0]] if len(points) >= 3 else []


def in_ring(p, ring):
    inside = False
    for a, b in zip(ring, ring[1:]):
        if (a[1] > p[1]) != (b[1] > p[1]) and p[0] < (b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0]:
            inside = not inside
    return inside


def polygons(geometry):
    if geometry['type'] == 'Polygon': return [geometry['coordinates']]
    if geometry['type'] == 'MultiPolygon': return geometry['coordinates']
    return []


def inside(p, geometry):
    return any(in_ring(p, poly[0]) and not any(in_ring(p, h) for h in poly[1:]) for poly in polygons(geometry))


def interior_anchors(geometry, bounds=BBOX):
    """Clipped area centroids plus a distributed interior grid, checked against holes."""
    candidates = []
    for poly in polygons(geometry):
        ring = clip_ring(poly[0], bounds)
        if not ring: continue
        cross = [a[0]*b[1]-b[0]*a[1] for a, b in zip(ring, ring[1:])]
        area = sum(cross)
        if abs(area) < 1e-12: continue
        centroid = [sum((a[k]+b[k])*c for a, b, c in zip(ring, ring[1:], cross))/(3*area) for k in (0,1)]
        xmin, xmax = min(p[0] for p in ring), max(p[0] for p in ring)
        ymin, ymax = min(p[1] for p in ring), max(p[1] for p in ring)
        grid = [[xmin+(x+.5)/9*(xmax-xmin), ymin+(y+.5)/9*(ymax-ymin)] for y in range(9) for x in range(9)]
        grid.sort(key=lambda p: (p[0]-centroid[0])**2+(p[1]-centroid[1])**2)
        candidates.extend(p for p in [centroid]+grid if inside(p, geometry))
    unique = list(dict.fromkeys(tuple(round(v, 7) for v in p) for p in candidates))
    if len(unique) <= 40: return [list(p) for p in unique]
    # Preserve the centroid and spread alternatives across the entire visible area.
    chosen = [unique.pop(0)]
    while len(chosen) < 40:
        p = max(unique, key=lambda p: min((p[0]-q[0])**2+(p[1]-q[1])**2 for q in chosen))
        chosen.append(p); unique.remove(p)
    return [list(p) for p in chosen]


def join_lines(lines):
    pending = [line[:] for line in lines if len(line) > 1]
    joined = []
    while pending:
        line = pending.pop(0)
        changed = True
        while changed:
            changed = False
            for i, part in enumerate(pending):
                if line[-1] == part[0]: line += part[1:]
                elif line[-1] == part[-1]: line += part[-2::-1]
                elif line[0] == part[-1]: line = part[:-1]+line
                elif line[0] == part[0]: line = part[:0:-1]+line
                else: continue
                pending.pop(i); changed = True; break
        joined.append(line)
    return joined


def simplify(line, tolerance=0.000025):
    if len(line) <= 2: return line
    a, b = line[0], line[-1]
    dx, dy = b[0]-a[0], b[1]-a[1]
    def distance(p):
        t = max(0, min(1, ((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy))) if dx or dy else 0
        return math.hypot(p[0]-a[0]-t*dx, p[1]-a[1]-t*dy)
    index = max(range(1, len(line)-1), key=lambda i: distance(line[i]))
    if distance(line[index]) <= tolerance: return [a, b]
    return simplify(line[:index+1], tolerance)[:-1]+simplify(line[index:], tolerance)


def line_anchors(lines, count=24):
    segments = [(a,b,math.hypot(b[0]-a[0],b[1]-a[1])) for line in lines for a,b in zip(line,line[1:])]
    total = sum(s[2] for s in segments)
    anchors = []
    for i in range(count):
        remaining = total*(i+.5)/count
        for a,b,length in segments:
            if remaining <= length and length:
                t = remaining/length
                anchors.append([round(a[k]+t*(b[k]-a[k]),7) for k in (0,1)]); break
            remaining -= length
    return anchors


def element_lines(element, roles=None):
    parts = [element] if element['type'] == 'way' else element.get('members', [])
    return [[[p['lon'],p['lat']] for p in part.get('geometry',[]) if p]
            for part in parts if roles is None or part.get('role') in roles]


def normalized_road(tags):
    name = tags.get('name:zh') or tags.get('name', '')
    # Normalize bilingual suffixes, never substitute a different road or an unnamed way.
    name = name.split(' ')[0]
    return name if name in ROADS else None


def enrich_vectors(base, osm, digest):
    features = [f for f in base['features'] if f['properties']['kind'] == 'district'
                or f['properties']['name'] in ('西湖','湘湖','钱塘江')]
    for f in features:
        if polygons(f['geometry']): f['properties']['anchors'] = interior_anchors(f['geometry'])
    elements = osm['elements']
    # A relation includes the main-stream ways even when their own name tags are absent.
    canal = {}
    for e in elements:
        if e.get('tags',{}).get('name') != '京杭大运河': continue
        parts = [e] if e['type'] == 'way' else [m for m in e.get('members',[]) if m.get('role') in ('main_stream','') and m.get('type') == 'way']
        for part in parts:
            key = part.get('ref',part.get('id'))
            coords = [[p['lon'],p['lat']] for p in part.get('geometry',[]) if p]
            if len(coords) > 1: canal[key] = coords
    for osm_id, coords in sorted(canal.items()):
        for line in clip_line(coords):
            line = simplify(line)
            features.append({'type':'Feature','properties':{'kind':'water','name':'大运河','source':'OpenStreetMap WGS84','osm_ids':[osm_id]},
                             'geometry':{'type':'LineString','coordinates':line}})
    for name in SUBDISTRICTS:
        matches = [e for e in elements if e.get('tags',{}).get('name') == name]
        relations = [e for e in matches if e['type'] == 'relation' and e.get('tags',{}).get('admin_level') == '8']
        anchors, ids, method = [], [], 'OSM place node'
        nodes = [e for e in matches if e['type'] == 'node' and BBOX[0] <= e['lon'] <= BBOX[2] and BBOX[1] <= e['lat'] <= BBOX[3]]
        if nodes:
            anchors = [[nodes[0]['lon'],nodes[0]['lat']]]; ids.append(nodes[0]['id'])
        for e in relations:
            outer = [r for r in join_lines(element_lines(e, {'outer',''})) if len(r)>3 and r[0]==r[-1]]
            holes = [r for r in join_lines(element_lines(e, {'inner'})) if len(r)>3 and r[0]==r[-1]]
            geometry = {'type':'MultiPolygon','coordinates':[[r]+[h for h in holes if in_ring(h[0],r)] for r in outer]}
            points = interior_anchors(geometry)
            if points:
                anchors.extend(points); ids.append(e['id'])
                method = 'OSM place node / clipped boundary interior' if nodes else 'clipped boundary interior'
        if anchors:
            features.append({'type':'Feature','properties':{'kind':'subdistrict','name':name,'source':'OpenStreetMap WGS84','osm_ids':ids,'anchor_method':method,'anchors':anchors[:24]},
                             'geometry':{'type':'Point','coordinates':anchors[0]}})
    for name in ROADS:
        matches = [e for e in elements if e['type']=='way' and e.get('tags',{}).get('highway') in ('primary','secondary','tertiary','trunk','primary_link','secondary_link','trunk_link') and normalized_road(e['tags']) == name]
        lines = [part for e in matches for line in element_lines(e) for part in clip_line(line)]
        lines = [simplify(line) for line in join_lines(lines)]
        if lines:
            features.append({'type':'Feature','properties':{'kind':'road','name':name,'source':'OpenStreetMap WGS84','osm_ids':[e['id'] for e in matches],'anchors':line_anchors(lines)},
                             'geometry':{'type':'MultiLineString','coordinates':lines}})
    names = {f['properties']['name'] for f in features}
    return {**base, 'schema_version':2, 'features':features,
            'label_provenance':{'osm_sha256':digest,'osm_elements':len(elements),'bbox':BBOX,
                                'coordinates':'OSM WGS84 unchanged; DataV was converted once to WGS84',
                                'unavailable_subdistricts':[n for n in SUBDISTRICTS if n not in names],
                                'unavailable_roads':[n for n in ROADS if n not in names]}}


def vectors(osm_cache=None):
    path = PUBLIC/'geo/hangzhou_vector.json'
    base_vectors()
    base = json.loads(path.read_text('utf-8'))
    if osm_cache:
        raw = Path(osm_cache).read_bytes()
    else:
        bbox = f'{BBOX[1]},{BBOX[0]},{BBOX[3]},{BBOX[2]}'
        query = f'[out:json][timeout:120];(nwr["name"="京杭大运河"]({bbox});relation["boundary"="administrative"]["admin_level"="8"]({bbox});node["place"]["name"~"街道$"]({bbox});way["highway"~"^(primary|secondary|tertiary|trunk)(_link)?$"]["name"]({bbox}););out geom;'
        for host in OVERPASS:
            try:
                raw = fetch(host+'?'+urlencode({'data':query})); break
            except Exception as exc:
                print(f'OSM endpoint retry: {type(exc).__name__}', flush=True)
        else: raise RuntimeError('OSM download failed; use --osm-cache with real Overpass JSON')
    osm = json.loads(raw)
    if not isinstance(osm.get('elements'),list): raise ValueError('OSM cache must contain elements')
    result = enrich_vectors(base, osm, hashlib.sha256(raw).hexdigest())
    verify_vectors(result)
    path.write_text(json.dumps(result, ensure_ascii=False, separators=(',',':')),encoding='utf-8')
    print('Unavailable in source:',result['label_provenance']['unavailable_subdistricts'],result['label_provenance']['unavailable_roads'])


def verify_vectors(geo):
    features = geo['features']
    names = {f['properties']['name'] for f in features}
    assert WATERS <= names, 'Missing water geography'
    counts = {kind:sum(f['properties']['kind']==kind for f in features) for kind in ('district','water','subdistrict','road')}
    assert counts['district'] >= 8 and counts['subdistrict'] >= 18 and counts['road'] >= 20, counts
    for kind in ('road','subdistrict'):
        named = [f['properties']['name'] for f in features if f['properties']['kind']==kind]
        assert len(named)==len(set(named)), f'Duplicate {kind} names'
    for f in features:
        p,g = f['properties'],f['geometry']
        if p['name'] in ('钱塘江','大运河'):
            assert g['type']=='LineString' and g['coordinates'][0]!=g['coordinates'][-1]
        if p['kind']=='district':
            assert all(inside(a,g) for a in p.get('anchors',[])), p['name']
        for a in p.get('anchors',[]):
            assert BBOX[0]<=a[0]<=BBOX[2] and BBOX[1]<=a[1]<=BBOX[3], (p['name'],a)
    for name in ('上城区','拱墅区','西湖区','滨江区','萧山区','余杭区','临平区','钱塘区'):
        assert any(f['properties']['name']==name and f['properties'].get('anchors') for f in features), name
    return counts


def validate():
    keys = list(tile_keys())
    bad = [k for k in keys if not (PUBLIC/f'tiles/{k[0]}/{k[1]}/{k[2]}/{k[3]}.jpg').exists()
           or not valid_image((PUBLIC/f'tiles/{k[0]}/{k[1]}/{k[2]}/{k[3]}.jpg').read_bytes())]
    geo = json.loads((PUBLIC/'geo/hangzhou_vector.json').read_text('utf-8'))
    counts = verify_vectors(geo)
    if bad: raise ValueError(f'{len(bad)} missing/invalid tiles; first={bad[:2]}')
    manifest = {'bbox':BBOX,'zooms':[10,11,12,13,14],'expected':len(keys),'verified':len(keys),
                'attribution':'Esri World Gray Base · © Esri, OpenStreetMap contributors',
                'tiles':['/'.join(map(str,k)) for k in keys],'vector_features':len(geo['features']),
                'vector_kinds':counts,'vector_schema':2}
    (PUBLIC/'tiles/manifest.json').write_text(json.dumps(manifest),encoding='utf-8')
    print(f'Verified {len(keys)} tiles; {len(geo["features"])} WGS84 vector features; {counts}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--verify-only',action='store_true')
    parser.add_argument('--osm-cache',type=Path,help='Read a real Overpass JSON response without requesting OSM')
    args = parser.parse_args()
    if not args.verify_only:
        jobs = list(tile_keys())
        with ThreadPoolExecutor(max_workers=12) as pool:
            futures = [pool.submit(download_tile,k) for k in jobs]
            for n,f in enumerate(as_completed(futures),1):
                f.result()
                if n%250==0: print(f'Tiles {n}/{len(jobs)}',flush=True)
        vectors(args.osm_cache)
    validate()
