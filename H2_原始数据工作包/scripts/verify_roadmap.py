"""Reproduce original-roadmap vs PVCGN comparison. Requires NumPy."""
import csv
import hashlib
import io
import json
import pickle
import tarfile
from pathlib import Path
import numpy as np
from h2_paths import find_reference_dir

ROOT = Path(__file__).resolve().parents[1]


class NumpyOnly(pickle.Unpickler):
    def find_class(self, module, name):
        if (module, name) == ('numpy.core.multiarray', '_reconstruct'):
            return getattr(np, '_core').multiarray._reconstruct
        if module == 'numpy' and name in ('ndarray', 'dtype'):
            return getattr(np, name)
        raise pickle.UnpicklingError((module, name))


def main():
    paths = [ROOT/'raw/Metro_roadMap.csv', ROOT/'raw/Metro_roadMap_crosscheck.csv']
    matrices = []
    for p in paths:
        with p.open(encoding='utf-8-sig') as f:
            rows = list(csv.reader(f))
        assert [int(x) for x in rows[0][1:]] == list(range(81))
        assert [int(r[0]) for r in rows[1:]] == list(range(81))
        a = np.array([[int(x) for x in r[1:]] for r in rows[1:]])
        assert a.shape == (81, 81) and set(np.unique(a)) <= {0, 1}
        matrices.append(a)
    with tarfile.open(find_reference_dir()/'hzmetro.tar.gz') as t:
        member = t.extractfile('hangzhou/graph_hz_conn.pkl')
        if member is None:
            raise ValueError('Missing graph file in PVCGN archive')
        with member:
            g = NumpyOnly(io.BytesIO(member.read())).load()
    a, b = matrices
    idx = [i for i in range(81) if i != 54]
    sub = a[np.ix_(idx, idx)].copy()
    np.fill_diagonal(sub, 1)
    diffs = [{'node_pair': [int(i), int(j)], 'raw_pair': [idx[i], idx[j]],
              'roadmap': int(sub[i, j]), 'pvcgn': int(g[i, j])} for i, j in np.argwhere(sub != g)]
    sub[idx.index(53), idx.index(55)] = 1
    sub[idx.index(55), idx.index(53)] = 1
    result = {'raw_shape': list(a.shape), 'mirrors_matrix_equal': bool(np.array_equal(a, b)),
              'raw_nonzero': int(np.count_nonzero(a)), 'raw_54_neighbors': np.flatnonzero(a[54]).tolist(),
              'differences_after_delete54_and_add_self_loops': diffs,
              'equal_after_also_connecting_raw53_55': bool(np.array_equal(sub, g)),
              'sha256': {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in paths},
              'limit': 'Graph correspondence only; no raw flow or station-name verification.'}
    (ROOT/'evidence').mkdir(exist_ok=True)
    (ROOT/'evidence/roadmap_comparison.json').write_text(json.dumps(result, indent=2), encoding='utf-8')
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
