"""Inspect supplied HIAM tensors; whitelist NumPy pickle types; no mutation of inputs."""
import csv
import gzip
import hashlib
import io
import json
import pickle
import tarfile
from pathlib import Path
from typing import Any
import numpy as np
from h2_paths import find_reference_dir

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT/'hangzhou/hangzhou'


class NumpyOnly(pickle.Unpickler):
    def find_class(self, module, name):
        if (module, name) == ('numpy.core.multiarray', '_reconstruct'):
            return getattr(np, '_core').multiarray._reconstruct
        if module == 'numpy' and name in ('ndarray', 'dtype'):
            return getattr(np, name)
        raise pickle.UnpicklingError((module, name))


def read(path):
    with path.open('rb') as f:
        return NumpyOnly(f).load()


def read_tar(tar, name):
    member = tar.extractfile(name)
    if member is None:
        raise ValueError(f'Expected regular file in archive: {name}')
    with member:
        return NumpyOnly(io.BytesIO(member.read())).load()


def stats(a):
    d: dict[str, Any] = {'shape': list(a.shape), 'dtype': str(a.dtype)}
    if a.dtype.kind == 'M':
        d.update(first=str(a.min()), last=str(a.max()), unique_times=int(len(np.unique(a))))
    else:
        d.update(min=float(a.min()),max=float(a.max()),nan_count=int(np.isnan(a).sum()),
                 non_integer_count=int(np.count_nonzero(a != np.floor(a))))
    return d


def compare(a,b):
    if a.shape != b.shape:
        return {'shape_match':False}
    return {'shape_match':True,'values':int(a.size),'different_values':int(np.count_nonzero(a!=b)),
            'max_abs_difference':float(np.max(np.abs(a.astype(float)-b.astype(float))))}


def collect(series, times, values):
    overlaps = conflicts = 0
    for t,a in zip(times.reshape(-1),values.reshape((-1,)+values.shape[2:])):
        key = str(t)
        if key in series:
            overlaps += 1
            conflicts += int(not np.array_equal(series[key],a))
        else:
            series[key] = a.copy()
    return {'repeated_time_occurrences':overlaps,'different_repeated_arrays':conflicts}


def main():
    manifest: list[dict[str, Any]] = []
    files: dict[str, Any] = {}
    checks: dict[str, Any] = {}
    od_series: dict[str, np.ndarray] = {}
    do_series: dict[str, np.ndarray] = {}
    duplicates = {}
    paths=sorted(DATA.rglob('*.pkl'))
    for path in paths:
        h=hashlib.sha256()
        with path.open('rb') as f:
            for b in iter(lambda:f.read(1024*1024),b''):h.update(b)
        manifest.append({'file':str(path.relative_to(DATA)),'bytes':path.stat().st_size,'sha256':h.hexdigest()})
    with tarfile.open(find_reference_dir()/'hzmetro.tar.gz') as tar:
        graph=read_tar(tar, 'hangzhou/graph_hz_conn.pkl')
        new_graph=read(DATA/'graph_hz_conn.pkl')
        files['graph_hz_conn.pkl']=stats(new_graph)
        checks['graph_equal']=bool(np.array_equal(graph,new_graph))
        for split in ('train','val','test'):
            old=read_tar(tar, f'hangzhou/{split}.pkl')
            od=read(DATA/f'OD/{split}.pkl');do=read(DATA/f'DO/{split}_do.pkl')
            files[f'OD/{split}.pkl']={k:stats(v) for k,v in od.items()}
            files[f'DO/{split}_do.pkl']={k:stats(v) for k,v in do.items()}
            checks[split]={
                'od_xtime_equals_pvcgn':bool(np.array_equal(od['xtime'],old['xtime'])),
                'od_ytime_equals_pvcgn':bool(np.array_equal(od['ytime'],old['ytime'])),
                'do_xtime_equals_pvcgn':bool(np.array_equal(do['xtime'],old['xtime'])),
                'do_ytime_equals_pvcgn':bool(np.array_equal(do['ytime'],old['ytime'])),
                'finished_plus_unfinished_vs_pvcgn_x_channel0':compare(od['finished'].sum(-1)+od['unfinished'][...,0],old['x'][...,0]),
                'complete_od_y_sum_vs_pvcgn_y_channel0':compare(od['y'].sum(-1),old['y'][...,0]),
                'do_x_sum_vs_pvcgn_x_channel1':compare(do['do_x'].sum(-1),old['x'][...,1]),
                'do_y_sum_vs_pvcgn_y_channel1':compare(do['do_y'].sum(-1),old['y'][...,1]),
                'complete_od_y_sum_vs_pvcgn_y_channel1':compare(od['y'].sum(-1),old['y'][...,1]),
                'do_y_sum_vs_pvcgn_y_channel0':compare(do['do_y'].sum(-1),old['y'][...,0]),
                'od_do_vs_do_x':compare(od['do'],do['do_x'])}
            duplicates[split]={
                'complete_od_y':collect(od_series,od['ytime'],od['y']),
                'do_x':collect(do_series,do['xtime'],do['do_x']),
                'do_y':collect(do_series,do['ytime'],do['do_y']),
                'incomplete_finished':collect({},od['xtime'],od['finished'])}
            del old,od,do
            for suffix in ('history_long','history_short'):
                rel=f'OD/{split}_{suffix}.pkl';obj=read(DATA/rel)
                files[rel]={k:stats(v) for k,v in obj.items()}
                del obj
    coverage={}
    for name,series in [('complete_od_y',od_series),('do_x_y',do_series)]:
        ts=sorted(series)
        coverage[name]={'unique_times':len(ts),'station_time_rows':len(ts)*80,
                        'first':ts[0],'last':ts[-1],'daily_times':sorted({t[11:19] for t in ts})}
    reference: dict[str, np.ndarray] = {}
    with gzip.open(find_reference_dir()/'hzmetro_deduplicated.csv.gz','rt') as f:
        for r in csv.DictReader(f):
            t=r['interval_end_as_stored'];node=int(r['node_index'])
            reference.setdefault(t,np.zeros((80,2)))[node]=[float(r['channel_0']),float(r['channel_1'])]
    unique_comparisons={}
    for name,series in [('complete_od_y',od_series),('do_x_y',do_series)]:
        ts=sorted(series)
        values=np.stack([series[t].sum(-1) for t in ts])
        unique_comparisons[name]={f'vs_pvcgn_channel{c}':compare(values,np.stack([reference[t][:,c] for t in ts])) for c in (0,1)}
    result={'dataset_classification':'HIAM HZMOD processed compressed OD/DO training data; not event-level Tianchi records',
            'files_count':len(paths),'total_bytes':sum(x['bytes'] for x in manifest),
            'manifest':manifest,'arrays':files,'pvcgn_comparison':checks,
            'overlap_checks':duplicates,'deduplicated_coverage':coverage,
            'unique_station_time_comparison':unique_comparisons,
            'station_or_pair_mapping_files_in_supplied_directory':[],
            'limitations':['No original transaction records in supplied directory.',
                           'No origin-specific top-25 destination mapping supplied.',
                           'Do not treat 26 columns as global destination station IDs.',
                           'Incomplete finished matrices depend on observation cutoff.']}
    dest=ROOT/'evidence/hiam_inspection.json'
    dest.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({k:result[k] for k in ('files_count','total_bytes','unique_station_time_comparison')},indent=2))


if __name__=='__main__':
    main()
