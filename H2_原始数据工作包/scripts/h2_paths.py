"""Resolve workspace data independently of the process working directory."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def find_reference_dir(anchor=ROOT):
    for parent in (Path(anchor).resolve(), *Path(anchor).resolve().parents):
        candidate = parent / '数据可获取性核查'
        if candidate.is_dir():
            return candidate
    raise FileNotFoundError('Cannot locate BD&V/数据可获取性核查')


def protect_output(path):
    """Reject writes inside any immutable input tree, including symlink targets."""
    target = Path(path).resolve()
    for protected in (ROOT / 'raw', ROOT / 'hangzhou', find_reference_dir()):
        if target == protected.resolve() or protected.resolve() in target.parents:
            raise ValueError(f'Output is inside protected input directory: {protected}')
    return target
