"""Shared strict readers and explicit channel/time alignment diagnostics."""
import csv
import gzip
from datetime import datetime, timedelta
from typing import Any

import numpy as np


def timestamp(value):
    t = datetime.fromisoformat(value)
    if t.tzinfo is not None or t.second or t.microsecond or t.minute % 15:
        raise ValueError(f'Expected naive local quarter-hour timestamp: {value}')
    return t


def count(value):
    n = float(value)
    if not np.isfinite(n) or n < 0 or n != int(n):
        raise ValueError('Counts must be finite nonnegative integers')
    return int(n)


def read_reference(path):
    records = {}
    with gzip.open(path, 'rt', encoding='utf-8-sig', newline='') as f:
        for r in csv.DictReader(f):
            node = int(r['node_index'])
            if not 0 <= node < 80:
                raise ValueError('Reference node out of range')
            key = (node, timestamp(r['interval_end_as_stored']))
            if key in records:
                raise ValueError('Duplicate reference station/time key')
            records[key] = (count(r['channel_0']), count(r['channel_1']))
    if not records:
        raise ValueError('Empty reference')
    return records


def metrics(a, b):
    a, b = np.asarray(a, dtype=float).ravel(), np.asarray(b, dtype=float).ravel()
    if a.shape != b.shape or not a.size or not np.isfinite(a).all() or not np.isfinite(b).all():
        raise ValueError('Comparison needs matching finite nonempty arrays')
    delta = np.abs(a - b)
    corr = float(np.corrcoef(a, b)[0, 1]) if np.std(a) > 0 and np.std(b) > 0 else None
    return {'compared_values': int(a.size), 'different_values': int(np.count_nonzero(delta)),
            'max_abs_error': float(delta.max()), 'mean_abs_error': float(delta.mean()),
            'correlation': corr}


def alignment_checks(observed, reference, complete_dates=()):
    """Compare observed (in,out) at t with reference at t + shift.

    Only explicitly audited complete dates permit absent observed bins to mean zero.
    All scenarios use identical reference keys to avoid overlap selection bias.
    """
    shifts = (-15, 0, 15)
    dates = set(complete_dates)
    keys = [key for key in sorted(reference) if all(
        (key[0], key[1] - timedelta(minutes=s)) in observed
        or (key[1] - timedelta(minutes=s)).date().isoformat() in dates for s in shifts)]
    if not keys:
        raise ValueError('No common coverage for -15/0/+15 minute comparisons')
    results = []
    for shift in shifts:
        a = [observed.get((node, t - timedelta(minutes=shift)), (0, 0)) for node, t in keys]
        for swapped in (False, True):
            b = [reference[key][::-1] if swapped else reference[key] for key in keys]
            results.append({'reference_shift_minutes': shift,
                            'channel_mapping': 'in=channel_1,out=channel_0' if swapped
                            else 'in=channel_0,out=channel_1', **metrics(a, b)})
    best_error = min(r['mean_abs_error'] for r in results)
    return {'shift_definition': 'compare observed(t) with PVCGN(t + reference_shift_minutes)',
            'common_station_time_rows': len(keys), 'scenarios': results,
            'best_candidates': [r for r in results if r['mean_abs_error'] == best_error]}


def hiam_checks(reference, data_dir):
    from inspect_hiam import collect, read

    result: dict[str, Any] = {'shift_definition': 'compare HIAM(t) with PVCGN(t + reference_shift_minutes)',
              'series': {}, 'channel_direction_passed': False}
    for direction, expected_channel in (('OD', 1), ('DO', 0)):
        series: dict[Any, np.ndarray] = {}
        conflicts = 0
        for split in ('train', 'val', 'test'):
            suffix = '_do' if direction == 'DO' else ''
            obj = read(data_dir / direction / f'{split}{suffix}.pkl')
            pairs = [('ytime', 'y')] if direction == 'OD' else [('xtime', 'do_x'), ('ytime', 'do_y')]
            for tk, vk in pairs:
                values = obj[vk].sum(-1)
                if values.shape[-1] != 80 or not np.isfinite(values).all() or (values < 0).any():
                    raise ValueError('Invalid HIAM station counts')
                conflicts += collect(series, obj[tk], values)['different_repeated_arrays']
            del obj
        if conflicts:
            raise ValueError('Conflicting HIAM sliding-window observations')
        series = {timestamp(t): v for t, v in series.items()}
        times = [t for t in sorted(series) if all((n, t + timedelta(minutes=s)) in reference
                 for s in (-15, 0, 15) for n in range(80))]
        if not times:
            raise ValueError('No HIAM overlap')
        a = np.stack([series[t] for t in times])
        scenarios = []
        for shift in (-15, 0, 15):
            for channel in (0, 1):
                b = [[reference[n, t + timedelta(minutes=shift)][channel] for n in range(80)] for t in times]
                scenarios.append({'reference_shift_minutes': shift, 'pvcgn_channel': channel,
                                  **metrics(a, b)})
        best = max(scenarios, key=lambda r: r['correlation'] if r['correlation'] is not None else -2)
        result['series'][direction] = {'common_times': len(times), 'overlap_conflicts': conflicts,
                                      'scenarios': scenarios, 'best_by_correlation': best,
                                      'direction_passed': best['pvcgn_channel'] == expected_channel
                                      and best['correlation'] > 0.99}
    result['channel_direction_passed'] = all(s['direction_passed'] for s in result['series'].values())
    result['limitation'] = 'High shifted correlation is processed-data evidence, not raw time-boundary verification or exact equality.'
    return result
