"""Resolve workspace data independently of the process working directory."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
H2_ROOT = ROOT.parent


def find_reference_dir(anchor=ROOT):
    """Use the bundled inputs only; anchor is retained for existing callers."""
    candidate = ROOT / 'raw' / 'reference'
    required = ('hzmetro.tar.gz', 'hzmetro_deduplicated.csv.gz')
    missing = [name for name in required if not (candidate / name).is_file()]
    if missing:
        raise FileNotFoundError('Missing bundled H2_原始数据工作包/raw/reference/: ' + ', '.join(missing))
    return candidate


def to_h2_relative(path):
    """Serialize internal sources portably; preserve explicitly external inputs."""
    resolved = Path(path).resolve()
    try:
        return resolved.relative_to(H2_ROOT.resolve()).as_posix()
    except ValueError:
        return str(resolved)


def resolve_h2_path(path_str):
    path = Path(path_str)
    return (path if path.is_absolute() else H2_ROOT / path).resolve()


def protect_output(path):
    """Reject writes inside any immutable input tree, including symlink targets."""
    target = Path(path).resolve()
    protected_roots = [ROOT / 'raw', ROOT / 'raw/reference', ROOT / 'hangzhou']
    try:
        protected_roots.append(find_reference_dir())
    except FileNotFoundError:
        pass  # Protection must still work before the reference archives are installed.
    for protected in protected_roots:
        if target == protected.resolve() or protected.resolve() in target.parents:
            raise ValueError(f'Output is inside protected input directory: {protected}')
    return target
