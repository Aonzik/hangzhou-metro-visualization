"""Download resumable Esri gray tiles and provenance-bearing WGS84 vector geography."""
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import math
from pathlib import Path
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen

PUBLIC = Path(__file__).resolve().parents[2]/'app/public'
BBOX = (119.98, 30.08, 120.44, 30.44)
DATAV = 'https://geo.datav.aliyun.com/areas_v3/bound/330100_full.json'
ESRI = 'https://services.arcgisonline.com/arcgis/rest/services/Canvas/World_{theme}_Gray_Base/MapServer/tile/{z}/{y}/{x}'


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


def vectors():
    path = PUBLIC/'geo/hangzhou_vector.json'
    if path.exists():
        data = json.loads(path.read_text('utf-8'))
        if {'西湖', '湘湖', '钱塘江'} <= {f['properties'].get('name') for f in data['features']}:
            data['features'] = close_water_rings(data['features'])
            path.write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')
            return
    districts = json.loads(fetch(DATAV))
    features = []
    for f in districts['features']:
        f['geometry']['coordinates'] = convert_coords(f['geometry']['coordinates'])
        f['properties'] = {'name': f['properties']['name'], 'kind': 'district', 'source': 'DataV GCJ-02 → WGS-84'}
        features.append(f)
    query = '[out:json][timeout:90];(way["natural"="water"]["name"~"西湖|湘湖|钱塘江"](30.08,119.98,30.44,120.44);relation["natural"="water"]["name"~"西湖|湘湖|钱塘江"](30.08,119.98,30.44,120.44);way["waterway"="river"]["name"="钱塘江"](30.08,119.98,30.44,120.44););out geom;'
    osm = None
    for host in ('https://overpass.kumi.systems/api/interpreter', 'https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'):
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


def validate():
    keys = list(tile_keys())
    bad = [k for k in keys if not (PUBLIC/f'tiles/{k[0]}/{k[1]}/{k[2]}/{k[3]}.jpg').exists()
           or not valid_image((PUBLIC/f'tiles/{k[0]}/{k[1]}/{k[2]}/{k[3]}.jpg').read_bytes())]
    geo = json.loads((PUBLIC/'geo/hangzhou_vector.json').read_text('utf-8'))
    assert {'西湖', '湘湖', '钱塘江'} <= {f['properties']['name'] for f in geo['features']}
    if bad:
        raise ValueError(f'{len(bad)} missing/invalid tiles; first={bad[:2]}')
    manifest = {'bbox': BBOX, 'zooms': [10, 11, 12, 13, 14], 'expected': len(keys), 'verified': len(keys),
                'attribution': 'Esri World Gray Base · © Esri, OpenStreetMap contributors',
                'tiles': ['/'.join(map(str, k)) for k in keys], 'vector_features': len(geo['features'])}
    (PUBLIC/'tiles/manifest.json').write_text(json.dumps(manifest), encoding='utf-8')
    print(f'Verified {len(keys)} tiles; {len(geo["features"])} WGS84 vector features')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(); parser.add_argument('--verify-only', action='store_true'); args = parser.parse_args()
    if not args.verify_only:
        jobs = list(tile_keys())
        with ThreadPoolExecutor(max_workers=12) as pool:
            futures = [pool.submit(download_tile, k) for k in jobs]
            for n, f in enumerate(as_completed(futures), 1):
                f.result()
                if n % 250 == 0:
                    print(f'Tiles {n}/{len(jobs)}', flush=True)
        vectors()
    validate()
