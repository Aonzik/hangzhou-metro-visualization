"""Independently validate a standard export against its recorded local inputs."""
import argparse
import csv
import gzip
import json
import math
from collections import Counter
from pathlib import Path
from typing import Any

from aggregate_raw import sha256
from flow_checks import count, hiam_checks, read_reference, timestamp
from h2_paths import ROOT, resolve_h2_path


def require(condition, message):
    if not condition:
        raise ValueError(message)


def reject_constant(value):
    raise ValueError(f'Nonfinite JSON number: {value}')


def load(path):
    return json.loads(path.read_text(encoding='utf-8'), parse_constant=reject_constant)


def validate(directory, recheck_hiam=True):
    from export_standard import (
        FIELDS, LIMITATIONS, calendar, geography, grid, make_rows, peak_checks, select_values,
    )

    directory = resolve_h2_path(directory)
    meta = load(directory / 'metadata.json')
    quality = load(directory / 'quality_report.json')
    stations = load(directory / 'stations.json')
    edges = load(directory / 'edges.json')
    dates = load(directory / 'calendar.json')
    require(meta['schema_version'] == 'standard_v1', 'Unknown schema')
    require(meta['expected_rows'] == 146000 and meta['node_count'] == 80
            and meta['days'] == 25 and meta['intervals_per_day'] == 73, 'Invalid shape metadata')
    require(meta['pvcgn_channel_mapping'] == {'in_count': 'channel_1', 'out_count': 'channel_0'},
            'Incorrect channel mapping')
    require(meta['applied_timestamp_shift_minutes'] == 0, 'Unexpected timestamp shift')
    require(meta['limitations'] == LIMITATIONS and quality['limitations'] == LIMITATIONS, 'Missing limitations')
    paths = meta['source_paths']
    reference_path, mapping_path, hiam_dir = (resolve_h2_path(paths[k]) for k in ('reference', 'mapping', 'hiam'))
    aggregate = resolve_h2_path(paths['aggregate']) if paths['aggregate'] else None
    reference = read_reference(reference_path)
    require(set(reference) == set(grid()), 'Reference coverage mismatch')
    values, tier, audit, exclusions = select_values(reference, aggregate)
    require(meta['source_tier'] == tier == quality['source_tier'], 'Source tier mismatch')
    require(meta['raw_exclusions'] == exclusions, 'Raw excluded counts mismatch')
    expected_status = {'in_status': audit['in_status'], 'out_status': audit['out_status']} if audit else None
    require(meta['raw_status_mapping'] == expected_status, 'Raw status mapping mismatch')
    required_inputs = {reference_path.resolve(), mapping_path.resolve()}
    required_inputs.update((hiam_dir / d / f'{s}{"_do" if d == "DO" else ""}.pkl').resolve()
                           for d in ('OD', 'DO') for s in ('train', 'val', 'test'))
    if aggregate:
        required_inputs.add((aggregate / 'audit.json').resolve())
        required_inputs.update((aggregate / f'flow_{d["date"]}.csv.gz').resolve() for d in audit['days'])
    require({resolve_h2_path(r['path']) for r in meta['source_manifest']} == required_inputs,
            'Incomplete source manifest')
    for record in meta['source_manifest']:
        require(sha256(resolve_h2_path(record['path'])) == record['sha256'], 'Source hash mismatch')
    expected_stations, expected_edges = geography(mapping_path)
    require(stations == expected_stations and edges == expected_edges, 'Geography differs from source')
    nodes = stations['nodes']
    require([s['node_index'] for s in nodes] == list(range(80)), 'Station coverage mismatch')
    require(len({s['station_id'] for s in nodes}) == 80 and all(s['station_id'] != 54 for s in nodes),
            'Duplicate/excluded station ID')
    require(len({s['physical_station_id'] for s in nodes}) == 79, 'Physical station count mismatch')
    for s in nodes:
        require(math.isfinite(s['longitude_gcj02']) and math.isfinite(s['latitude_gcj02'])
                and 119 < s['longitude_gcj02'] < 121 and 29 < s['latitude_gcj02'] < 31,
                'Invalid Hangzhou coordinates')
        require(s['lines_2019'] and set(s['lines_2019']) <= {'1', '2', '4'}, 'Unexpected historical line')
    require(nodes[10]['physical_station_id'] == nodes[51]['physical_station_id']
            and nodes[10]['related_node_indices'] == nodes[51]['related_node_indices'] == [10, 51],
            'Fengqi relationship mismatch')
    expected_rows = make_rows(values)
    rows, seen = [], set()
    with gzip.open(directory / 'flow.csv.gz', 'rt', encoding='utf-8', newline='') as f:
        reader = csv.DictReader(f)
        require(reader.fieldnames == FIELDS, 'Flow schema mismatch')
        for record in reader:
            r: dict[str, Any] = dict(record)
            require(None not in r and all(v is not None for v in r.values()), 'Malformed CSV row')
            key = (int(r['node_index']), timestamp(r['interval_end']))
            require(key not in seen, 'Duplicate flow key')
            seen.add(key)
            for k in ('node_index', 'station_id'):
                r[k] = int(r[k])
            for k in ('in_count', 'out_count', 'total_flow'):
                r[k] = None if r[k] == 'null' else count(r[k])
            r['bias'] = None if r['bias'] == 'null' else float(r['bias'])
            require(r['bias'] is None or math.isfinite(r['bias']), 'Nonfinite bias')
            expected = next(expected_rows, None)
            require(expected is not None and r == expected, f'Flow/source mismatch at {key}')
            rows.append(r)
    require(len(rows) == 146000 and seen == set(grid()), 'Expected 80 x 25 x 73 rows')
    require(dates == calendar(rows), 'Calendar totals/classification mismatch')
    require(dates['days'][0]['day_type'] == 'holiday' and dates['days'][0]['holiday_name'] == '元旦',
            'Jan 1 holiday missing')
    observed = Counter(r['coverage_status'] for r in rows)
    require(quality['rows'] == len(rows) and quality['coverage_counts'] == dict(observed), 'Coverage statistics mismatch')
    require(quality['nan_count'] == 0 and quality['missing_rows'] == observed['missing'], 'Missing/NaN statistics mismatch')
    for field, stat_key in [('total_flow', 'zero_total_rows'), ('in_count', 'zero_in_count_rows'),
                       ('out_count', 'zero_out_count_rows')]:
        require(quality[stat_key] == sum(r[field] == 0 for r in rows), 'Zero statistics mismatch')
    if tier == 'pvcgn_processed_fallback':
        require(observed['missing'] == 0, 'Fallback must be complete')
    peaks = peak_checks({k: (v[1], v[0]) for k, v in reference.items()})
    require(quality['representative_peak_direction'] == peaks and peaks['passed'], 'Peak direction check failed')
    require(quality['peak_check_source_tier'] == 'pvcgn_processed_fallback', 'Unlabelled peak evidence')
    crosscheck = hiam_checks(reference, hiam_dir) if recheck_hiam else meta['hiam_cross_validation']
    require(meta['hiam_cross_validation'] == quality['hiam_cross_validation'] == crosscheck,
            'HIAM evidence mismatch')
    require(crosscheck['channel_direction_passed'] and quality['channel_direction_passed'],
            'HIAM channel direction failed')
    for direction, channel in (('OD', 1), ('DO', 0)):
        best = crosscheck['series'][direction]['best_by_correlation']
        require(best['pvcgn_channel'] == channel and best['correlation'] > 0.99, 'HIAM channel evidence failed')
    return {'passed': True, 'source_tier': tier, 'rows': len(rows), 'nodes': 80, 'days': 25,
            'intervals_per_day': 73, 'physical_stations': 79, 'missing_rows': observed['missing'],
            'nan_count': 0, 'channel_direction_passed': True}


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--input', type=Path, default=ROOT / 'processed/standard_v1')
    args = ap.parse_args()
    print(json.dumps(validate(args.input), ensure_ascii=True))


if __name__ == '__main__':
    main()
