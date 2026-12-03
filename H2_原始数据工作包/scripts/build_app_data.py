"""Compile audited, station-major offline slices. Never modify standard_v1."""
import csv
import gzip
import hashlib
import json
import math
from pathlib import Path
from h2_paths import to_h2_relative

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'processed/standard_v1'
OUT = ROOT.parent / 'app/public/data'


def dump(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False), encoding='utf-8')


def bias(a, b):
    return (a-b)/(a+b) if a is not None and b is not None and a+b else None


def mean_slice(days):
    result = {'in': [], 'out': [], 'status': [], 'samples': [], 'days': len(days)}
    for node in range(80):
        ins, outs, statuses, samples = [], [], [], []
        for slot in range(73):
            valid = [d for d in days if d['in'][node][slot] is not None and d['out'][node][slot] is not None]
            n = len(valid)
            a = sum(d['in'][node][slot] for d in valid)/n if n else None
            b = sum(d['out'][node][slot] for d in valid)/n if n else None
            ins.append(a); outs.append(b); samples.append(n)
            statuses.append('missing' if not n else 'observed_zero' if a+b == 0 else 'partial' if n < len(days) else 'observed')
        result['in'].append(ins); result['out'].append(outs)
        result['status'].append(statuses); result['samples'].append(samples)
    return result


def correlation(a, b):
    pairs = [(x, y) for x, y in zip(a, b) if x is not None and y is not None]
    if len(pairs) < 2:
        return None
    xs, ys = zip(*pairs)
    xm, ym = sum(xs)/len(xs), sum(ys)/len(ys)
    den = math.sqrt(sum((x-xm)**2 for x in xs)*sum((y-ym)**2 for y in ys))
    return sum((x-xm)*(y-ym) for x, y in pairs)/den if den else None


def analyze(data, times):
    stats = []
    for node in range(80):
        a, b = data['in'][node], data['out'][node]
        def window(start, end):
            slots = [i for i, t in enumerate(times) if start <= t < end]
            if any(a[i] is None or b[i] is None for i in slots):
                return None
            return bias(sum(a[i] for i in slots), sum(b[i] for i in slots))
        am, pm = window('07:00', '09:00'), window('17:00', '19:00')
        total = sum(x+y for x, y in zip(a, b) if x is not None and y is not None)
        stats.append({'node': node, 'am': am, 'pm': pm, 'delta': pm-am if am is not None and pm is not None else None,
                      'total': total, 'complete': all(x is not None for x in a+b)})
    rhythms = [[x+y if x is not None and y is not None else None for x, y in zip(a, b)] for a, b in zip(data['in'], data['out'])]
    return {'stations': stats, 'similarity': [[correlation(a, b) for b in rhythms] for a in rhythms]}


def build():
    metadata = json.loads((SOURCE/'metadata.json').read_text('utf-8'))
    calendar = json.loads((SOURCE/'calendar.json').read_text('utf-8'))
    dates = {d['date']: d['day_type'] for d in calendar['days']}
    daily = {d: {'in': [[None]*73 for _ in range(80)], 'out': [[None]*73 for _ in range(80)],
                 'status': [['missing']*73 for _ in range(80)]} for d in dates}
    with gzip.open(SOURCE/'flow.csv.gz', 'rt', encoding='utf-8') as f:
        rows = list(csv.DictReader(f))
    times = sorted({r['interval_start'][11:16] for r in rows})
    if len(times) != 73:
        raise ValueError('Expected exactly 73 stored intervals')
    seen = set()
    for r in rows:
        day, node, slot = r['interval_start'][:10], int(r['node_index']), times.index(r['interval_start'][11:16])
        key = day, node, slot
        if key in seen or not 0 <= node < 80:
            raise ValueError(f'Duplicate or invalid row: {key}')
        seen.add(key)
        for source, target in [('in_count', 'in'), ('out_count', 'out')]:
            value = r[source]
            daily[day][target][node][slot] = None if value in ('null', '') else float(value)
        daily[day]['status'][node][slot] = r['coverage_status']
    for day, data in daily.items():
        dump(OUT/'daily'/f'{day}.json', data)
    analytics = {'windows': {'am': ['07:00', '09:00'], 'pm': ['17:00', '19:00']},
                 'bias_formula': '(in-out)/(in+out); null at zero/missing', 'delta_formula': 'B_pm-B_am',
                 'similarity_formula': 'Pearson correlation of 73 total-flow slots; null for constant rhythms', 'groups': {}}
    for group in ('weekday', 'weekend', 'holiday'):
        selected = [daily[d] for d in dates if dates[d] == group]
        if group == 'weekday' and dates['2019-01-01'] == group:
            raise ValueError('New Year cannot enter weekday mean')
        data = mean_slice(selected)
        data['dates'] = [d for d in dates if dates[d] == group]
        dump(OUT/f'{group}.json', data)
        analytics['groups'][group] = analyze(data, times)
    for name in ('stations', 'edges', 'calendar', 'quality_report'):
        dump(OUT/f'{name}.json', json.loads((SOURCE/f'{name}.json').read_text('utf-8')))
    # This distribution has no graph_hz_sml.pkl. Preserve verified topology rather than inventing similarities.
    graphs = list(ROOT.parent.rglob('graph_hz_sml.pkl'))
    metadata['similarity_graph'] = {'available': bool(graphs), 'paths': [to_h2_relative(p) for p in graphs],
                                    'fallback': 'computed Pearson rhythm similarity, not OD or track adjacency'}
    metadata['app'] = {'schema': 'h2_app_v1', 'times': times, 'groups': ['weekday', 'weekend', 'holiday'],
                       'flow_sha256': hashlib.sha256((SOURCE/'flow.csv.gz').read_bytes()).hexdigest(),
                       'mean_policy': 'paired nonmissing observations; per-cell samples retained',
                       'source_directory': 'H2_原始数据工作包/processed/standard_v1'}
    dump(OUT/'metadata.json', metadata)
    dump(OUT/'analytics.json', analytics)
    status_path = ROOT/'evidence/handoff_status.json'
    status = json.loads(status_path.read_text('utf-8'))
    status.update(app='app/', app_data='app/public/data/', path_base='H2_ROOT',
                  entry_document='app/README.md')
    if 'app_verification' in status:
        status['app_verification']['browser_report'] = 'app/test-results/results.json'
    if 'hiam_processed_data' in status:
        candidates = list(ROOT.parent.glob('*HIAM*.md'))
        if candidates:
            status['hiam_processed_data']['report'] = to_h2_relative(candidates[0])
        else:
            status['hiam_processed_data']['report'] = to_h2_relative(ROOT/'evidence/hiam_inspection.json')
    status_path.write_text(json.dumps(status, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'Compiled {len(daily)} days, 3 means, 80 nodes x 73 slots; graph_hz_sml available={bool(graphs)}')


if __name__ == '__main__':
    build()
