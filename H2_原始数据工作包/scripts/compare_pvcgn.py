"""Compare raw aggregation with PVCGN, including swapped channels and time shifts."""
import argparse
import csv
import gzip
import json
from collections import defaultdict
from datetime import timedelta
from pathlib import Path

from flow_checks import alignment_checks, count, read_reference, timestamp
from h2_paths import find_reference_dir, protect_output


def read_aggregate(directory):
    audit = json.loads((directory / 'audit.json').read_text(encoding='utf-8'))
    if audit['minutes'] != 15 or not audit['days'] or any(d['rejected_records'] for d in audit['days']):
        raise ValueError('Need 15-minute aggregation without rejected rows')
    dates = [d['date'] for d in audit['days']]
    if len(dates) != len(set(dates)):
        raise ValueError('Duplicate audit dates')
    if audit.get('in_status') not in (0, 1) or audit.get('out_status') != 1 - audit['in_status']:
        raise ValueError('Missing explicit raw status mapping')
    raw = {}
    for day in dates:
        total = 0
        with gzip.open(directory / f'flow_{day}.csv.gz', 'rt', encoding='utf-8') as f:
            for r in csv.DictReader(f):
                sid = int(r['station_id'])
                start, end = timestamp(r['interval_start']), timestamp(r['interval_end'])
                if not 0 <= sid <= 80 or start.date().isoformat() != day or end - start != timedelta(minutes=15):
                    raise ValueError('Invalid raw station/date/interval')
                key = (sid, end)
                if key in raw:
                    raise ValueError('Duplicate station/interval key')
                raw[key] = (count(r['in_count']), count(r['out_count']))
                total += sum(raw[key])
        if total != next(d['accepted_records'] for d in audit['days'] if d['date'] == day):
            raise ValueError('Aggregate totals do not match audit')
    return raw, audit


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--aggregate-dir', type=Path, required=True)
    ap.add_argument('--assume-complete-days', action='store_true', required=True,
                    help='Only after auditing complete input days; absent bins then mean zero.')
    ap.add_argument('--reference', type=Path, default=find_reference_dir() / 'hzmetro_deduplicated.csv.gz')
    args = ap.parse_args()
    raw, audit = read_aggregate(args.aggregate_dir)
    dates = {d['date'] for d in audit['days']}
    reference = {k: v for k, v in read_reference(args.reference).items() if k[1].date().isoformat() in dates}
    if not reference:
        ap.error('No dates overlap the reference.')
    observed = {(sid if sid < 54 else sid - 1, t): v for (sid, t), v in raw.items() if sid != 54}
    stats: defaultdict[int, dict[str, int]] = defaultdict(lambda: {'compared_values': 0, 'different_values': 0, 'max_abs_error': 0,
                                 'different_values_if_channels_swapped': 0})
    for (node, t), ref in reference.items():
        v = observed.get((node, t), (0, 0))
        s = stats[node]
        s['candidate_raw_station_id'] = node if node < 54 else node + 1
        for i in range(2):
            delta = abs(v[i] - ref[i])
            s['compared_values'] += 1
            s['different_values'] += int(delta != 0)
            s['max_abs_error'] = max(s['max_abs_error'], delta)
            s['different_values_if_channels_swapped'] += int(v[1-i] != ref[i])
    report = {'dates': sorted(dates), 'assumes_complete_input_days': True,
              'node_mapping_hypothesis': 'raw_id=node if node<54 else node+1',
              'interval': '[start,end), local Asia/Shanghai',
              'all_values_equal': all(s['different_values'] == 0 for s in stats.values()),
              'nodes': dict(stats), 'alignment': alignment_checks(observed, reference, dates),
              'limit': 'Does not establish real station names, map accuracy or provenance of raw files.'}
    dest = protect_output(args.aggregate_dir / 'pvcgn_comparison.json')
    dest.write_text(json.dumps(report, indent=2, allow_nan=False), encoding='utf-8')
    print(json.dumps({'report': str(dest), 'all_values_equal': report['all_values_equal'],
                      'best_candidates': report['alignment']['best_candidates']}))


if __name__ == '__main__':
    main()
