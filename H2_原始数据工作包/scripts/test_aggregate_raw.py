"""Synthetic unit checks only: never evidence of real-data completeness."""
import io
import csv
import gzip
import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from aggregate_raw import read_day


class Boundaries(unittest.TestCase):
    def test_boundaries_rejections_and_preserved_ids(self):
        data = ('time,lineID,stationID,deviceID,status,userID,payType\n'
                '2019-01-07 05:29:59,A,55,d,1,synthetic,1\n'
                '2019-01-07 05:30:00,A,55,d,0,synthetic,1\n'
                '2019-01-07 23:59:59,A,10,d,1,synthetic,1\n'
                '2019-01-08 00:00:00,A,10,d,1,synthetic,1\n'
                '2019-01-07 05:30:00,A,81,d,1,synthetic,1\n')
        counts, audit = read_day(io.StringIO(data), '2019-01-07', 15, 1)
        self.assertEqual(counts[(55,'2019-01-07T05:15:00','2019-01-07T05:30:00')], [1,0])
        self.assertEqual(counts[(55,'2019-01-07T05:30:00','2019-01-07T05:45:00')], [0,1])
        self.assertEqual(counts[(10,'2019-01-07T23:45:00','2019-01-08T00:00:00')], [1,0])
        self.assertEqual((audit['rows_read'],audit['accepted_records'],audit['rejected_records']), (5,3,2))
        self.assertEqual(len(counts), 3)

    def test_reject_incompatible_schema(self):
        with self.assertRaises(ValueError):
            read_day(io.StringIO('time,stationID\n'), '2019-01-07', 15, 1)

    def test_zip_to_aggregate_to_reference(self):
        scripts = Path(__file__).resolve().parent
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with zipfile.ZipFile(root/'synthetic.zip','w') as z:
                z.writestr('Metro_train/record_2019-01-07.csv',
                           'time,lineID,stationID,deviceID,status,userID,payType\n'
                           '2019-01-07 05:15:00,A,55,d,1,synthetic,1\n')
            subprocess.run([sys.executable,str(scripts/'aggregate_raw.py'),'--input',str(root/'synthetic.zip'),
                            '--out',str(root/'out'),'--in-status','1'],check=True,capture_output=True)
            with gzip.open(root/'reference.csv.gz','wt',newline='') as f:
                w=csv.writer(f)
                w.writerow(['interval_end_as_stored','node_index','channel_0','channel_1'])
                w.writerow(['2019-01-07T05:30:00.000000000',54,1,0])
            subprocess.run([sys.executable,str(scripts/'compare_pvcgn.py'),'--aggregate-dir',str(root/'out'),
                            '--reference',str(root/'reference.csv.gz'),'--assume-complete-days'],
                           check=True,capture_output=True)
            audit=json.loads((root/'out/audit.json').read_text())
            result=json.loads((root/'out/pvcgn_comparison.json').read_text())
            self.assertEqual(audit['days'][0]['accepted_records'],1)
            self.assertTrue(result['all_values_equal'])
            self.assertFalse(audit['release_ready'])


if __name__ == '__main__':
    unittest.main()
