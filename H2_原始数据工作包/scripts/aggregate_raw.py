"""Stream Tianchi daily CSV/ZIP. No network; preserve original station IDs.

Only observed station/interval pairs are emitted. Missing pairs are NOT silently
filled with zero. File completeness must be established before densification.
"""
import argparse
import csv
import gzip
import hashlib
import io
import json
import re
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from pathlib import Path
from h2_paths import protect_output, to_h2_relative

REQUIRED = {'time', 'lineID', 'stationID', 'deviceID', 'status', 'userID', 'payType'}
DAY_FILE = re.compile(r'record_(2019-01-\d{2})\.csv$')


def bucket(timestamp, minutes):
    t = datetime.fromisoformat(timestamp.strip())
    if t.tzinfo is not None:
        raise ValueError('Expected naive Hangzhou local time')
    start = t.replace(minute=t.minute // minutes * minutes, second=0, microsecond=0)
    return t, start, start + timedelta(minutes=minutes)


def sha256(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for b in iter(lambda: f.read(1024 * 1024), b''):
            h.update(b)
    return h.hexdigest()


def read_day(stream, day, minutes, in_status):
    if minutes not in (5, 10, 15, 30, 60) or in_status not in (0, 1):
        raise ValueError('Invalid interval or status mapping')
    reader = csv.DictReader(stream)
    if not REQUIRED.issubset(reader.fieldnames or []):
        raise ValueError('Missing required columns: ' + str(REQUIRED - set(reader.fieldnames or [])))
    counts: defaultdict[tuple[int, str, str], list[int]] = defaultdict(lambda: [0, 0])
    station_counts: Counter[int] = Counter()
    line_counts: Counter[tuple[int, str]] = Counter()
    statuses: Counter[int] = Counter()
    devices = defaultdict(set)
    pay_types: Counter[str] = Counter()
    swipe_times = defaultdict(list)
    rejected: Counter[str] = Counter()
    total = 0
    first, last = None, None
    for r in reader:
        total += 1
        try:
            if None in r:
                raise ValueError('extra_fields')
            if any(r[k] is None or not r[k].strip() for k in REQUIRED):
                raise ValueError('empty_field')
            t, start, end = bucket(r['time'], minutes)
            if t.date().isoformat() != day:
                raise ValueError('date_mismatch')
            sid, status = int(r['stationID']), int(r['status'])
            if not 0 <= sid <= 80 or status not in (0, 1):
                raise ValueError('station_or_status_out_of_range')
        except (TypeError, ValueError, KeyError) as e:
            # Count reasons, never output user/device records or identifiers.
            reason = str(e)
            rejected[reason if reason in ('date_mismatch', 'extra_fields', 'empty_field',
                                         'station_or_status_out_of_range') else 'parse_error'] += 1
            continue
        counts[(sid, start.isoformat(), end.isoformat())][0 if status == in_status else 1] += 1
        station_counts[sid] += 1
        line_counts[(sid, r['lineID'])] += 1
        statuses[status] += 1
        devices[sid].add(r['deviceID'])
        pay_types[r['payType'].strip()] += 1
        # Keep identifiers in memory only; never write per-user evidence.
        swipe_times[(r['userID'], sid, status)].append(t)
        first = min(first, t) if first else t
        last = max(last, t) if last else t
    accepted = sum(sum(v) for v in counts.values())
    assert accepted + sum(rejected.values()) == total
    repeat_records = close_pairs = affected_groups = 0
    for times in swipe_times.values():
        times.sort()  # Input order need not be chronological.
        left = 0
        group_repeats = 0
        for right, t in enumerate(times):
            while (t - times[left]).total_seconds() > 60:
                left += 1
            close_pairs += right - left
            group_repeats += int(right > left)
        repeat_records += group_repeats
        affected_groups += int(group_repeats > 0)
    audit = {'date': day, 'rows_read': total, 'accepted_records': accepted,
             'rejected_records': sum(rejected.values()), 'rejection_reasons': dict(rejected),
             'first_event': str(first), 'last_event': str(last),
             'station_record_counts': dict(station_counts), 'status_record_counts': dict(statuses),
             'payType_record_counts': dict(sorted(pay_types.items())),
             'duplicate_swipes_60s': {
                 'repeat_records': repeat_records, 'pairs': close_pairs,
                 'affected_groups': affected_groups, 'window_seconds': 60,
                 'key': 'userID + stationID + status',
                 'scope': 'accepted rows within each daily file; cross-day pairs not audited',
                 'policy': 'inclusive 0..60 seconds; sorted by event time; counted, not removed'},
             'station_line_counts': [{'station_id': s, 'line_id': l, 'records': n}
                                     for (s, l), n in sorted(line_counts.items())],
             'distinct_devices_per_station': {s: len(v) for s, v in devices.items()},
             'completeness': 'NOT_VERIFIED', 'duplicates': 'not_deduplicated; original rows counted'}
    return counts, audit


def sources(path):
    if path.is_dir():
        return [(p, None, match.group(1))
                for p in sorted(path.rglob('record_2019-01-*.csv')) if (match := DAY_FILE.fullmatch(p.name))]
    if zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as z:
            return [(path, n, match.group(1))
                    for n in z.namelist() if (match := DAY_FILE.fullmatch(Path(n).name))]
    m = DAY_FILE.fullmatch(path.name)
    return [(path, None, m.group(1))] if m else []


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--input', type=Path, required=True, help='CSV, directory, or direct daily-CSV ZIP')
    ap.add_argument('--out', type=Path, required=True, help='New output directory; will not overwrite')
    ap.add_argument('--date', help='Process one YYYY-MM-DD; omitted = all Jan 1-25 files')
    ap.add_argument('--minutes', type=int, choices=[5, 10, 15, 30, 60], default=15)
    ap.add_argument('--in-status', type=int, choices=[0, 1], required=True,
                    help='Explicit status meaning; public baseline uses 1=in, 0=out')
    args = ap.parse_args()
    selected = [(p, n, d) for p, n, d in sources(args.input)
                if '2019-01-01' <= d <= '2019-01-25' and (not args.date or d == args.date)]
    if not selected:
        ap.error('No matching daily CSV. Nested ZIPs must be separately unpacked first.')
    days = [d for _, _, d in selected]
    if len(set(days)) != len(days):
        ap.error('Duplicate date sources; choose one copy to avoid double counting.')
    args.out = protect_output(args.out)
    args.out.mkdir(parents=True, exist_ok=False)
    audits = []
    for p, member, day in selected:
        if member:
            with zipfile.ZipFile(p) as z, z.open(member) as b, io.TextIOWrapper(b, encoding='utf-8-sig') as f:
                counts, audit = read_day(f, day, args.minutes, args.in_status)
        else:
            with p.open(encoding='utf-8-sig', newline='') as f:
                counts, audit = read_day(f, day, args.minutes, args.in_status)
        with gzip.open(args.out / f'flow_{day}.csv.gz', 'wt', encoding='utf-8', newline='') as f:
            w = csv.writer(f)
            w.writerow(['station_id', 'interval_start', 'interval_end', 'in_count', 'out_count'])
            for key, values in sorted(counts.items()):
                w.writerow([*key, *values])
        audit.update(source=to_h2_relative(p), zip_member=member)
        audits.append(audit)
        print(json.dumps({'date': day, 'records': audit['accepted_records'],
                          'rejected': audit['rejected_records']}, ensure_ascii=True), flush=True)
    report = {'timezone': 'Asia/Shanghai', 'interval': '[start,end)', 'minutes': args.minutes,
              'in_status': args.in_status, 'out_status': 1-args.in_status,
              'source_sha256': {to_h2_relative(p): sha256(p) for p in {p for p, _, _ in selected}},
              'output_semantics': 'observed pairs only; absent pairs are unknown until coverage audit',
              'days': audits, 'release_ready': False}
    (args.out / 'audit.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    if any(a['rejected_records'] for a in audits):
        raise SystemExit('Rejected rows exist; inspect audit.json before any release.')


if __name__ == '__main__':
    main()
