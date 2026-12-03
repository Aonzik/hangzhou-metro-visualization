"""Regression tests for audit privacy, alignment, source selection, and export validation."""
import csv
import gzip
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
from aggregate_raw import read_day
from compare_pvcgn import read_aggregate
from export_standard import (
    DATES, ROOT, calendar, coverage, export, geography, make_rows, select_values,
)
from flow_checks import alignment_checks, count, metrics, read_reference
from h2_paths import H2_ROOT, find_reference_dir, protect_output, resolve_h2_path, to_h2_relative
from quality_standard import validate


class AuditTests(unittest.TestCase):
    def test_truncated_fields_are_rejected_without_crashing(self):
        counts, audit = read_day(io.StringIO(
            'time,lineID,stationID,deviceID,status,userID,payType\n'
            ',A,0,d,1,u,1\n2019-01-07 05:30:00,A,0\n'), '2019-01-07', 15, 1)
        self.assertEqual(len(counts), 0)
        self.assertEqual(audit['rejection_reasons'], {'empty_field': 2})

    def test_unsorted_duplicates_inclusive_boundary_privacy_and_paytype(self):
        header = 'time,lineID,stationID,deviceID,status,userID,payType\n'
        events = [
            ('05:01:00', 10, 1, 'secret-user', '2'),
            ('05:00:00', 10, 1, 'secret-user', '1'),
            ('05:00:30', 10, 1, 'secret-user', '2'),
            ('05:02:01', 10, 1, 'secret-user', '1'),
            ('05:00:30', 10, 0, 'secret-user', '3'),
            ('05:00:30', 51, 1, 'secret-user', '3'),
            ('05:00:30', 10, 1, 'another-user', '3')]
        text = header + ''.join(f'2019-01-07 {t},A,{s},secret-device,{status},{u},{p}\n'
                                for t, s, status, u, p in events)
        counts, audit = read_day(io.StringIO(text), '2019-01-07', 15, 1)
        self.assertEqual(audit['payType_record_counts'], {'1': 2, '2': 2, '3': 3})
        self.assertEqual(audit['duplicate_swipes_60s']['pairs'], 3)
        self.assertEqual(audit['duplicate_swipes_60s']['repeat_records'], 2)
        self.assertEqual(audit['duplicate_swipes_60s']['affected_groups'], 1)
        self.assertEqual(sum(map(sum, counts.values())), 7)
        self.assertNotIn('secret-user', json.dumps(audit))
        self.assertNotIn('secret-device', json.dumps(audit))

    def test_identical_swipes_audited_but_retained(self):
        text = ('time,lineID,stationID,deviceID,status,userID,payType\n' +
                '2019-01-07 05:30:00,A,0,d,1,u,1\n' * 3)
        counts, audit = read_day(io.StringIO(text), '2019-01-07', 15, 1)
        self.assertEqual(audit['duplicate_swipes_60s']['pairs'], 3)
        self.assertEqual(audit['duplicate_swipes_60s']['repeat_records'], 2)
        self.assertEqual(sum(map(sum, counts.values())), 3)

    def test_cli_strict_rejection_preserves_audit(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / 'record_2019-01-07.csv'
            source.write_text('time,lineID,stationID,deviceID,status,userID,payType\n'
                              '2019-01-07 05:30:00,A,99,d,1,u,1\n', encoding='utf-8')
            result = subprocess.run([sys.executable, str(ROOT / 'scripts/aggregate_raw.py'),
                                     '--input', str(source), '--out', str(root / 'out'),
                                     '--in-status', '1'], capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            audit = json.loads((root / 'out/audit.json').read_text())
            self.assertEqual(audit['days'][0]['payType_record_counts'], {})
            self.assertEqual(audit['days'][0]['rejected_records'], 1)


class AlignmentTests(unittest.TestCase):
    def test_each_shift_and_channel_mapping(self):
        base = datetime(2019, 1, 7, 8)
        for shift in (-15, 0, 15):
            for swapped in (False, True):
                with self.subTest(shift=shift, swapped=swapped):
                    observed = {(0, base + timedelta(minutes=i * 15)): (i*i + 2, i*7 + 3) for i in range(12)}
                    reference = {(n, t + timedelta(minutes=shift)): v[::-1] if swapped else v
                                 for (n, t), v in observed.items()}
                    report = alignment_checks(observed, reference)
                    self.assertEqual(len(report['scenarios']), 6)
                    self.assertEqual(len({r['compared_values'] for r in report['scenarios']}), 1)
                    self.assertEqual(len(report['best_candidates']), 1)
                    best = report['best_candidates'][0]
                    self.assertEqual(best['reference_shift_minutes'], shift)
                    self.assertEqual(best['different_values'], 0)
                    self.assertEqual(best['channel_mapping'], 'in=channel_1,out=channel_0' if swapped
                                     else 'in=channel_0,out=channel_1')

    def test_no_overlap_fails_and_constant_correlation_is_null(self):
        with self.assertRaises(ValueError):
            alignment_checks({}, {(0, datetime(2019, 1, 1)): (1, 2)})
        self.assertIsNone(metrics([0, 0], [0, 0])['correlation'])

    def test_count_reader_rejects_invalid_numbers(self):
        for value in ('nan', 'inf', '-1', '1.5'):
            with self.subTest(value=value), self.assertRaises(ValueError):
                count(value)

    def test_reference_duplicate_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'ref.csv.gz'
            with gzip.open(path, 'wt') as f:
                f.write('node_index,interval_end_as_stored,channel_0,channel_1\n'
                        '0,2019-01-01T05:30:00,1,2\n' * 1)
                f.write('0,2019-01-01T05:30:00,1,2\n')
            with self.assertRaises(ValueError):
                read_reference(path)


class StandardTests(unittest.TestCase):
    def test_zero_missing_bias_and_fengqi_independence(self):
        first = datetime(2019, 1, 1, 5, 30)
        values = {(0, first): (0, 0), (10, first): (3, 1), (51, first): (1, 5)}
        rows = list(make_rows(values))
        self.assertEqual(len(rows), 146000)
        self.assertEqual(rows[0]['coverage_status'], 'off_hours_zero')
        self.assertIsNone(rows[0]['bias'])
        self.assertEqual(rows[1]['coverage_status'], 'missing')
        self.assertIsNone(rows[1]['total_flow'])
        self.assertEqual(rows[10]['bias'], 0.5)
        self.assertAlmostEqual(rows[51]['bias'], -2/3)
        self.assertEqual(coverage(datetime(2019, 1, 1, 12), (0, 0)), 'observed_zero')
        days = calendar(rows)['days']
        self.assertEqual(days[0]['day_type'], 'holiday')
        self.assertEqual(days[0]['total_flow'], 10)
        self.assertEqual(days[4]['day_type'], 'weekend')
        self.assertEqual(len(days), len(DATES))

    def test_geography_historical_scope(self):
        stations, edges = geography(ROOT.parent / 'H2深入调查/candidate_station_mapping.csv')
        self.assertEqual(len(stations['nodes']), 80)
        self.assertEqual(len({s['physical_station_id'] for s in stations['nodes']}), 79)
        self.assertNotIn(54, [s['station_id'] for s in stations['nodes']])
        self.assertEqual({e['line_2019'] for e in edges['edges']}, {'1', '2', '4'})
        self.assertTrue(any(e['source'] == 53 and e['target'] == 54 for e in edges['edges']))

    def test_protected_inputs_and_ancestor_resolution(self):
        self.assertEqual(find_reference_dir(), ROOT / 'raw/reference')
        self.assertEqual(find_reference_dir(ROOT / 'scripts'), find_reference_dir())
        self.assertEqual(find_reference_dir(H2_ROOT / 'app'), find_reference_dir())
        for path in (ROOT / 'raw/new', ROOT / 'hangzhou/new', find_reference_dir() / 'new'):
            with self.subTest(path=path), self.assertRaises(ValueError):
                protect_output(path)
        with patch('h2_paths.find_reference_dir', side_effect=FileNotFoundError):
            with self.assertRaises(ValueError):
                protect_output(ROOT / 'raw/reference/new')
            self.assertEqual(protect_output(ROOT / 'processed/new'), ROOT / 'processed/new')
        with tempfile.TemporaryDirectory() as tmp, patch('h2_paths.ROOT', Path(tmp)):
            with self.assertRaisesRegex(FileNotFoundError, 'Missing bundled'):
                find_reference_dir(H2_ROOT)

    def test_portable_metadata_and_external_path_roundtrip(self):
        for file in (ROOT / 'processed/standard_v1/metadata.json', H2_ROOT / 'app/public/data/metadata.json'):
            text = file.read_text(encoding='utf-8')
            self.assertNotRegex(text, r'(?i)[a-z]:|BD&V|[/\\]Users[/\\]')
            metadata = json.loads(text)
            paths = [r['path'] for r in metadata['source_manifest']]
            paths += [p for p in metadata['source_paths'].values() if p]
            paths += metadata.get('similarity_graph', {}).get('paths', [])
            for path in paths:
                self.assertNotIn('\\', path)
                resolved = resolve_h2_path(path)
                self.assertTrue(resolved.is_relative_to(H2_ROOT))
                self.assertTrue(resolved.exists(), path)
                self.assertEqual(to_h2_relative(resolved), path)
        with tempfile.TemporaryDirectory() as tmp:
            external = Path(tmp) / 'explicit-input'
            self.assertEqual(to_h2_relative(external), str(external.resolve()))
            self.assertEqual(resolve_h2_path(to_h2_relative(external)), external.resolve())

    def test_quality_validation_is_independent_of_working_directory(self):
        previous = Path.cwd()
        try:
            for cwd in (H2_ROOT / 'app', ROOT / 'scripts'):
                os.chdir(cwd)
                with self.subTest(cwd=cwd):
                    self.assertTrue(validate('H2_原始数据工作包/processed/standard_v1', recheck_hiam=False)['passed'])
                    self.assertEqual(resolve_h2_path('H2_原始数据工作包/raw/reference'), find_reference_dir())
        finally:
            os.chdir(previous)

    def test_raw_priority_unknown_bins_and_invalid_audit(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            audit: dict[str, Any] = {'minutes': 15, 'in_status': 1, 'out_status': 0,
                     'days': [{'date': '2019-01-01', 'rejected_records': 0, 'accepted_records': 4}]}
            (directory / 'audit.json').write_text(json.dumps(audit))
            with gzip.open(directory / 'flow_2019-01-01.csv.gz', 'wt', newline='') as f:
                writer = csv.writer(f)
                writer.writerow(['station_id', 'interval_start', 'interval_end', 'in_count', 'out_count'])
                writer.writerow([10, '2019-01-01T05:15:00', '2019-01-01T05:30:00', 3, 1])
            reference = {(10, datetime(2019, 1, 1, 5, 30)): (99, 88),
                         (51, datetime(2019, 1, 1, 5, 30)): (99, 88)}
            values, tier, _, _ = select_values(reference, directory)
            self.assertEqual(tier, 'raw_aggregated')
            self.assertEqual(list(values.values()), [(3, 1)])
            self.assertEqual(len(values), 1)
            audit['days'][0]['accepted_records'] = 5
            (directory / 'audit.json').write_text(json.dumps(audit))
            with self.assertRaises(ValueError):
                read_aggregate(directory)

    def test_real_export_validate_no_overwrite_and_tamper_detection(self):
        # Real local processed fixtures; no network and no input mutation.
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            out = root / 'standard'
            reference = find_reference_dir() / 'hzmetro_deduplicated.csv.gz'
            mapping = ROOT.parent / 'H2深入调查/candidate_station_mapping.csv'
            result = export(out, reference, mapping, ROOT / 'hangzhou/hangzhou')
            self.assertEqual(result['rows'], 146000)
            self.assertTrue(validate(out)['passed'])
            # Exercise raw priority through the same writer and independent validator.
            raw = root / 'raw_aggregate'
            raw.mkdir()
            (raw / 'audit.json').write_text(json.dumps({
                'minutes': 15, 'in_status': 1, 'out_status': 0,
                'days': [{'date': '2019-01-01', 'rejected_records': 0, 'accepted_records': 4}]}))
            with gzip.open(raw / 'flow_2019-01-01.csv.gz', 'wt') as f:
                f.write('station_id,interval_start,interval_end,in_count,out_count\n'
                        '10,2019-01-01T05:15:00,2019-01-01T05:30:00,3,1\n')
            crosscheck = json.loads((out / 'metadata.json').read_text(encoding='utf-8'))['hiam_cross_validation']
            with patch('export_standard.hiam_checks', return_value=crosscheck):
                raw_result = export(root / 'raw_standard', reference, mapping, ROOT / 'hangzhou/hangzhou', raw)
            self.assertEqual(raw_result['source_tier'], 'raw_aggregated')
            self.assertEqual(raw_result['missing_rows'], 145999)
            raw_meta = json.loads((root / 'raw_standard/metadata.json').read_text(encoding='utf-8'))
            self.assertEqual(raw_meta['source_paths']['aggregate'], str(raw.resolve()))
            self.assertTrue(any(r['path'] == str((raw / 'audit.json').resolve()) for r in raw_meta['source_manifest']))
            self.assertTrue(validate(root / 'raw_standard', recheck_hiam=False)['passed'])
            with self.assertRaises(FileExistsError):
                export(out, reference, mapping, ROOT / 'hangzhou/hangzhou')
            original_flow = (out / 'flow.csv.gz').read_bytes()
            lines = gzip.decompress(original_flow).decode('utf-8').splitlines()
            fields = lines[1].split(',')
            fields[4] = 'NaN'
            lines[1] = ','.join(fields)
            with gzip.open(out / 'flow.csv.gz', 'wt', encoding='utf-8') as f:
                f.write('\n'.join(lines) + '\n')
            with self.assertRaisesRegex(ValueError, 'finite'):
                validate(out, recheck_hiam=False)
            (out / 'flow.csv.gz').write_bytes(original_flow)
            data = json.loads((out / 'calendar.json').read_text(encoding='utf-8'))
            data['days'][0]['day_type'] = 'weekday'
            (out / 'calendar.json').write_text(json.dumps(data), encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'Calendar'):
                validate(out, recheck_hiam=False)

    def test_failed_validation_does_not_publish(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / 'failed'
            with patch('export_standard.hiam_checks', return_value={'channel_direction_passed': False}):
                with self.assertRaisesRegex(ValueError, 'direction'):
                    export(out, find_reference_dir() / 'hzmetro_deduplicated.csv.gz',
                           ROOT.parent / 'H2深入调查/candidate_station_mapping.csv', ROOT / 'hangzhou/hangzhou')
            self.assertFalse(out.exists())


if __name__ == '__main__':
    unittest.main()
