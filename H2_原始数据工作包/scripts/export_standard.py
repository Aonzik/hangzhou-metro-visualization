"""Export the fixed January 2019 standard schema; raw aggregation takes priority."""
import argparse
import csv
import gzip
import io
import json
import tempfile
from collections import Counter
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from aggregate_raw import sha256
from compare_pvcgn import read_aggregate
from flow_checks import hiam_checks, read_reference
from h2_paths import ROOT, find_reference_dir, protect_output, resolve_h2_path, to_h2_relative

FIELDS = ['node_index', 'station_id', 'interval_start', 'interval_end',
          'in_count', 'out_count', 'total_flow', 'bias', 'coverage_status']
DATES = [f'2019-01-{d:02d}' for d in range(1, 26)]
LINE_SEQUENCES = [
    ('1', list(range(28))), ('1', [20] + list(range(28, 34))),
    ('2', list(range(34, 54)) + list(range(55, 67))),
    ('4', list(range(67, 75)) + [5, 75, 76, 77, 46, 78, 79, 80, 15, 16])]
LIMITATIONS = [
    'PVCGN is processed fallback data, not original swipe events; HIAM is also processed.',
    'PVCGN stored labels are provisionally treated as interval ends; start=end-15min. No raw verification of start/end semantics; no silent time shift applied.',
    'The best HIAM alignment compares HIAM(t) to PVCGN(t-15min); high correlation does not mean exact equality.',
    'Station IDs/names remain topology-supported candidates; node 10 and 51 are separate records for Fengqi Road, never summed.',
    'Coordinates are GCJ-02 from the supplied current Amap snapshot, not a 2019 entrance survey.',
    'off_hours_zero is an inferred early/late-window zero (start before 06:00 or at/after 23:00), not verified station operating hours.',
    'Only 73 stored labels per day (05:30..23:30) are exported; no overnight coverage is implied.',
    'Calendar classes are holiday for Jan 1, otherwise Gregorian weekday/weekend; no inferred replacement workdays.',
]


def dump(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2, allow_nan=False) + '\n', encoding='utf-8')


def station_id(node):
    return node if node < 54 else node + 1


def grid():
    for day in DATES:
        first = datetime.fromisoformat(day + 'T05:30:00')
        for slot in range(73):
            end = first + timedelta(minutes=15 * slot)
            for node in range(80):
                yield node, end


def coverage(start, values):
    if values is None:
        return 'missing'
    if sum(values):
        return 'observed'
    return 'off_hours_zero' if start.hour < 6 or start.hour >= 23 else 'observed_zero'


def make_rows(values):
    for node, end in grid():
        start = end - timedelta(minutes=15)
        v = values.get((node, end))
        total = sum(v) if v is not None else None
        yield dict(zip(FIELDS, [node, station_id(node), start.isoformat(), end.isoformat(),
                               v[0] if v is not None else None, v[1] if v is not None else None,
                               total, (v[0] - v[1]) / total if total else None,
                               coverage(start, v)]))


def geography(mapping_path):
    with mapping_path.open(encoding='utf-8-sig', newline='') as f:
        source = list(csv.DictReader(f))
    stations, edges = [], []
    for r in source:
        node = int(r['node_index'])
        sid = int(r['candidate_tianchi_id'])
        if sid != station_id(node):
            raise ValueError('Mapping station ID does not match candidate formula')
        lines = sorted({line for line, seq in LINE_SEQUENCES if sid in seq})
        stations.append({
            'node_index': node, 'station_id': sid, 'name_2019': r['name_2019_candidate'],
            'name_current': r['name_current'], 'longitude_gcj02': float(r['longitude_gcj02']),
            'latitude_gcj02': float(r['latitude_gcj02']), 'coordinate_system': 'GCJ-02',
            'lines_2019': lines, 'physical_station_id': 'fengqi_road' if node in (10, 51) else f'station_{sid}',
            'related_node_indices': [10, 51] if node in (10, 51) else [node],
            'mapping_status': r['mapping_status'], 'coordinate_source': r['coordinate_source']})
    for line, seq in LINE_SEQUENCES:
        for a, b in zip(seq, seq[1:]):
            edges.append({'line_2019': line, 'source': a if a < 54 else a - 1,
                          'target': b if b < 54 else b - 1, 'directed': False})
    return {'nodes': sorted(stations, key=lambda s: s['node_index']), 'physical_station_count': 79,
            'fengqi_policy': 'Independent statistical nodes 10/51; physical interchange only'}, {
                'edges': edges, 'excluded_station_ids': [54], 'scope': '2019 lines 1/2/4 schematic; no modern extensions'}


def calendar(rows):
    days: dict[str, dict[str, Any]] = {day: {'date': day, 'weekday': datetime.fromisoformat(day).weekday() + 1,
                  'day_type': 'holiday' if day == '2019-01-01' else
                  ('weekend' if datetime.fromisoformat(day).weekday() >= 5 else 'weekday'),
                  'holiday_name': '元旦' if day == '2019-01-01' else None,
                  'in_count': 0, 'out_count': 0, 'total_flow': 0, 'missing_rows': 0} for day in DATES}
    for r in rows:
        d = days[r['interval_end'][:10]]
        if r['total_flow'] is None:
            d['missing_rows'] += 1
        else:
            for key in ('in_count', 'out_count', 'total_flow'):
                d[key] += r[key]
    for d in days.values():
        d['totals_scope'] = 'observed_rows_only' if d['missing_rows'] else 'complete_export_window'
    return {'days': list(days.values())}


def peak_checks(values):
    checks = []
    for node, name, morning_in in ((0, '湘湖', True), (4, '江陵路', False)):
        totals = {}
        for label, hours in (('morning', (7, 8)), ('evening', (17, 18))):
            pairs = [v for (n, t), v in values.items() if n == node and t.weekday() < 5
                     and t.day != 1 and t.hour in hours]
            totals[label] = {'in_count': sum(v[0] for v in pairs), 'out_count': sum(v[1] for v in pairs),
                             'observed_bins': len(pairs)}
        am, pm = totals['morning'], totals['evening']
        passed = (am['in_count'] > am['out_count'] and pm['in_count'] < pm['out_count']) if morning_in else (
            am['in_count'] < am['out_count'] and pm['in_count'] > pm['out_count'])
        checks.append({'node_index': node, 'name': name,
                       'expected': 'AM in > out, PM out > in' if morning_in else 'AM out > in, PM in > out',
                       **totals, 'passed': passed})
    return {'basis': 'Weekdays excluding Jan 1; stored labels 07:00..08:45 and 17:00..18:45; plausibility check only',
            'stations': checks, 'passed': all(c['passed'] for c in checks)}


def select_values(reference, aggregate_dir):
    if aggregate_dir is None:
        return {k: (v[1], v[0]) for k, v in reference.items()}, 'pvcgn_processed_fallback', None, {}
    raw, audit = read_aggregate(aggregate_dir)
    # Sparse raw aggregation is never densified to zero and never patched with fallback.
    values = {(sid if sid < 54 else sid - 1, t): v for (sid, t), v in raw.items()
              if sid != 54 and (sid if sid < 54 else sid - 1, t) in reference}
    excluded = [v for (sid, t), v in raw.items()
                if sid == 54 or (sid if sid < 54 else sid - 1, t) not in reference]
    return values, 'raw_aggregated', audit, {
        'excluded_observed_station_time_rows': len(excluded),
        'excluded_event_count': sum(sum(v) for v in excluded),
        'reason': 'station 54 or outside the fixed standard export window'}


def export(out, reference_path, mapping_path, hiam_dir, aggregate_dir=None):
    out = protect_output(resolve_h2_path(out))
    reference_path, mapping_path, hiam_dir = map(resolve_h2_path, (reference_path, mapping_path, hiam_dir))
    if out.exists():
        raise FileExistsError(f'Refusing to overwrite version directory: {out}')
    if aggregate_dir is not None:
        aggregate_dir = resolve_h2_path(aggregate_dir)
        if out == aggregate_dir or aggregate_dir in out.parents:
            raise ValueError('Output must not be inside raw aggregate input')
    reference = read_reference(reference_path)
    if set(reference) != set(grid()):
        raise ValueError('PVCGN reference must contain exactly 80 x 25 x 73 unique keys')
    values, tier, audit, exclusions = select_values(reference, aggregate_dir)
    rows = list(make_rows(values))
    stations, edges = geography(mapping_path)
    crosscheck = hiam_checks(reference, hiam_dir)
    peaks = peak_checks({k: (v[1], v[0]) for k, v in reference.items()})
    if not crosscheck['channel_direction_passed'] or not peaks['passed']:
        raise ValueError('PVCGN channel direction verification failed')
    inputs = [reference_path, mapping_path]
    inputs += [hiam_dir / d / f'{s}{"_do" if d == "DO" else ""}.pkl'
               for d in ('OD', 'DO') for s in ('train', 'val', 'test')]
    if aggregate_dir is not None:
        inputs += [aggregate_dir / 'audit.json'] + [aggregate_dir / f'flow_{d["date"]}.csv.gz' for d in audit['days']]
    manifest = [{'path': to_h2_relative(p), 'sha256': sha256(p)} for p in inputs]
    meta = {'schema_version': 'standard_v1', 'source_tier': tier, 'timezone': 'Asia/Shanghai',
            'node_count': 80, 'physical_station_count': 79, 'days': 25, 'intervals_per_day': 73,
            'expected_rows': 146000, 'minutes': 15, 'interval_semantics': '[start,end), provisional for PVCGN',
            'bias_formula': '(in_count-out_count)/total_flow; null when total_flow=0 or missing',
            'csv_null': 'null', 'pvcgn_channel_mapping': {'in_count': 'channel_1', 'out_count': 'channel_0'},
            'applied_timestamp_shift_minutes': 0, 'source_manifest': manifest,
            'source_paths': {'reference': to_h2_relative(reference_path), 'mapping': to_h2_relative(mapping_path),
                             'hiam': to_h2_relative(hiam_dir),
                             'aggregate': to_h2_relative(aggregate_dir) if aggregate_dir else None},
            'raw_status_mapping': {'in_status': audit['in_status'], 'out_status': audit['out_status']} if audit else None,
            'raw_exclusions': exclusions, 'hiam_cross_validation': crosscheck, 'limitations': LIMITATIONS}
    quality = {'source_tier': tier, 'rows': len(rows), 'nan_count': 0,
               'missing_rows': sum(r['coverage_status'] == 'missing' for r in rows),
               'zero_total_rows': sum(r['total_flow'] == 0 for r in rows),
               'zero_in_count_rows': sum(r['in_count'] == 0 for r in rows),
               'zero_out_count_rows': sum(r['out_count'] == 0 for r in rows),
               'coverage_counts': dict(Counter(r['coverage_status'] for r in rows)),
               'hiam_cross_validation': crosscheck, 'representative_peak_direction': peaks,
               'peak_check_source_tier': 'pvcgn_processed_fallback',
               'channel_direction_passed': True, 'limitations': LIMITATIONS}
    out.parent.mkdir(parents=True, exist_ok=True)
    # Publish only a fully written and validated version; existing versions are immutable.
    with tempfile.TemporaryDirectory(prefix='.standard-build-', dir=out.parent) as temporary:
        staging = Path(temporary) / 'data'
        staging.mkdir()
        with (staging / 'flow.csv.gz').open('wb') as binary:
            with gzip.GzipFile(filename='', mode='wb', fileobj=binary, mtime=0) as compressed:
                with io.TextIOWrapper(compressed, encoding='utf-8', newline='') as f:
                    writer = csv.DictWriter(f, fieldnames=FIELDS)
                    writer.writeheader()
                    writer.writerows({k: 'null' if v is None else v for k, v in r.items()} for r in rows)
        for name, obj in [('stations', stations), ('edges', edges), ('calendar', calendar(rows)),
                          ('metadata', meta), ('quality_report', quality)]:
            dump(staging / f'{name}.json', obj)
        from quality_standard import validate
        summary = validate(staging, recheck_hiam=False)
        staging.rename(out)
    return {'output': str(out), **summary}


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--out', type=Path, default=ROOT / 'processed/standard_v1')
    ap.add_argument('--aggregate-dir', type=Path, help='Explicit raw aggregation; invalid/missing input is fatal')
    ap.add_argument('--reference', type=Path, default=find_reference_dir() / 'hzmetro_deduplicated.csv.gz')
    ap.add_argument('--mapping', type=Path, default=ROOT.parent / 'H2深入调查/candidate_station_mapping.csv')
    ap.add_argument('--hiam-dir', type=Path, default=ROOT / 'hangzhou/hangzhou')
    args = ap.parse_args()
    aggregate = args.aggregate_dir
    if aggregate is None and (ROOT / 'processed/raw_15min').exists():
        aggregate = ROOT / 'processed/raw_15min'
    print(json.dumps(export(args.out, args.reference, args.mapping, args.hiam_dir, aggregate), ensure_ascii=True))


if __name__ == '__main__':
    main()
