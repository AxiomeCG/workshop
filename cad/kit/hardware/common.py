"""What the hardware parts share: their materials, threads, recesses and holes. Millimeters, +Y up.

The solids and the GLB writer are those of the kit, in the folder above.
"""
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from gltf import MATERIALS  # noqa: E402
from solid import C, _Soup, cut, lathe, outline, slab, unit  # noqa: E402

FINISHES = {
    "zinc": dict(color="#D2D6DB", roughness=0.26, metalness=0.92),
    "aluminium": dict(color="#D5D9DE", roughness=0.42, metalness=0.85),
    "zamak": dict(color="#C3C7CC", roughness=0.30, metalness=0.92),
    "brass": dict(color="#D3A548", roughness=0.28, metalness=0.90),
    "cast": dict(color="#5E646B", roughness=0.62, metalness=0.92),
    "nickel": dict(color="#DDDCD6", roughness=0.22, metalness=0.92),
    "chrome": dict(color="#E9EAEC", roughness=0.12, metalness=0.98),
    "birch": dict(color="#D8BD94", roughness=0.68, metalness=0.0),
    "oak": dict(color="#A67646", roughness=0.55, metalness=0.0),
    "nylon": dict(color="#C6CACF", roughness=0.55, metalness=0.0),
    "gunmetal": dict(color="#474D56", roughness=0.38, metalness=0.88),
    "grip": dict(color="#D9DCE0", roughness=0.50, metalness=0.04),
}
MATERIALS.update(FINISHES)


def upright(shape):
    """From an outline in XY with its thickness along Z, to one that stands along +Y: the +Y of the outline goes to -Z."""
    return shape.turn("x", -90)


def across(shape):
    """The same, with the thickness along +X: the +X of the outline goes to -Z, and +Y stays."""
    return shape.turn("y", 90)


def cross(size, width, top, depth, taper=0.3):
    """The tool that sinks a cross recess below y = `top`. Its blades narrow by `taper` on the way down."""
    a, b = size / 2, width / 2
    loop = outline([(a, -b), (a, b), (b, b), (b, a), (-b, a), (-b, b), (-a, b), (-a, -b), (-b, -b), (-b, -a), (b, -a), (b, -b)])
    return upright(slab(loop, top - depth, top + 1, (), C(taper, depth * 0.8) if taper else ()))


def countersink(hole, head, y=0.0, n=20, through=10.0):
    """The tool that drills down along -Y from a face at `y`, with a 90 degree seat for a screw head."""
    r, big = hole / 2, head / 2
    return lathe([(0, y - through), (r, y - through), (r, y - (big - r)), (big, y), (big, y + 1), (0, y + 1)], n)


def thread(root, crest, pitch, low, high, around=20, base=0.8, fade=0.75, tip=None):
    """A right-handed ridge about Y, from y = `low` to `high`: one closed solid, sunk 0.05 into the core.

    `crest` smaller than `root` gives the thread of a hole. The ridge fades in and out over `fade` turns. `tip` is a
    function of y that scales both radii.
    """
    turns = (high - low) / pitch
    steps = int(np.ceil(turns * around))
    t = np.arange(steps + 1) / around
    t[-1] = turns
    y, a = low + t * pitch, t * 2 * np.pi
    grow = np.clip(np.minimum(t, turns - t) / fade, 0.02, 1)
    scale = np.ones(len(y)) if tip is None else np.array([tip(v) for v in y])
    out, half = np.sign(crest - root), base * pitch / 2
    foot, edge = (root - out * 0.05) * scale, (root + (crest - root) * grow) * scale
    ring = np.c_[np.cos(a), np.zeros(len(a)), -np.sin(a)]
    up = np.array([0, 1.0, 0])
    rows = [ring * foot[:, None] + up * (y - half * grow)[:, None], ring * edge[:, None] + up * y[:, None], ring * foot[:, None] + up * (y + half * grow)[:, None]]
    rise = max(abs(crest - root), 1e-6)
    sides = [unit(ring * out * half - up * rise), unit(ring * out * half + up * rise), -ring * out]
    soup = _Soup()
    for k, normal in enumerate(sides):
        p, q = rows[k], rows[(k + 1) % 3]
        corners, normals = np.stack([p[:-1], p[1:], q[1:], q[:-1]], 1), np.stack([normal[:-1], normal[1:], normal[1:], normal[:-1]], 1)
        soup.quads(corners, normals)
    along = unit(np.c_[-np.sin(a), np.zeros(len(a)), -np.cos(a)])
    for k, sign in ((0, -1), (-1, 1)):
        soup.triangles(np.array([r[k] for r in rows]), np.tile(along[k] * sign, (3, 1)), [[0, 2, 1]] if sign > 0 else [[0, 1, 2]])
    return soup.solid().outward()


__all__ = ["FINISHES", "across", "countersink", "cross", "cut", "thread", "upright"]
