"""A small solid modeller for the kit, in millimeters.

Every face keeps the exact normal of the surface it comes from, also through a boolean, so that a light mesh still
shades like the CAD surface. Outlines are drawn in the XY plane and are given their thickness along Z.
"""
import numpy as np
import manifold3d as m3
from scipy.interpolate import PchipInterpolator
from scipy.spatial import Delaunay

TAU = 2 * np.pi


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


# --------------------------------------------------------------------------------------------------------- solids


class Solid:
    """Triangles with a normal on each corner. `a + b`, `a - b` and `a & b` are booleans; `join` only collects."""

    def __init__(self, p, n, f):
        self.p, self.n, self.f = np.asarray(p, float), np.asarray(n, float), np.asarray(f, int).reshape(-1, 3)

    @property
    def volume(self):
        a, b, c = self.p[self.f].transpose(1, 0, 2)
        return float(np.einsum("ij,ij->i", a, np.cross(b, c)).sum() / 6)

    @property
    def bounds(self):
        return np.array([self.p.min(0), self.p.max(0)])

    def outward(self):
        return self if self.volume >= 0 else Solid(self.p, self.n, self.f[:, ::-1])

    def matrix(self, m):
        """Applies a 3 x 3 or a 4 x 4 matrix."""
        m = np.asarray(m, float)
        linear = m[:3, :3]
        shift = m[:3, 3] if m.shape == (4, 4) else 0
        flip = np.linalg.det(linear) < 0
        return Solid(self.p @ linear.T + shift, unit(self.n @ np.linalg.inv(linear)), self.f[:, ::-1] if flip else self.f)

    def move(self, x=0.0, y=0.0, z=0.0):
        return Solid(self.p + [x, y, z], self.n, self.f)

    def turn(self, axis, degrees, about=(0, 0, 0)):
        return self.move(*-np.asarray(about, float)).matrix(rotation(axis, degrees)).move(*about)

    def scale(self, x, y=None, z=None):
        return self.matrix(np.diag([x, x if y is None else y, x if z is None else z]))

    def mirror(self, axis):
        d = np.ones(3)
        d["xyz".index(axis)] = -1
        return self.matrix(np.diag(d))

    def warp(self, f, eps=1e-3):
        """Bends the solid with `f(points) -> points`. The normals follow."""
        p = f(self.p)
        columns = [(f(self.p + e) - f(self.p - e)) / (2 * eps) for e in np.eye(3) * eps]
        a, b, c = columns
        cofactor = np.stack([np.cross(b, c), np.cross(c, a), np.cross(a, b)], axis=1)
        return Solid(p, unit(np.einsum("ijk,ij->ik", cofactor, self.n)), self.f)

    def _manifold(self):
        mesh = m3.Mesh64(
            np.ascontiguousarray(np.hstack([self.p, self.n])), np.ascontiguousarray(self.f.astype(np.uint64)),
            run_index=np.array([0, self.f.size], np.uint64), run_original_id=np.array([m3.Manifold.reserve_ids(1)], np.uint32),
            run_flags=np.array([2], np.uint8))
        return m3.Manifold(mesh.merge())

    @staticmethod
    def _of(manifold):
        assert not manifold.is_empty(), "A boolean left nothing."
        mesh = manifold.to_mesh64()
        v = np.asarray(mesh.vert_properties)
        return weld(v[:, :3], unit(v[:, 3:6]), np.asarray(mesh.tri_verts).astype(int))

    def __add__(self, other):
        return Solid._of(self._manifold() + other._manifold())

    def __sub__(self, other):
        return Solid._of(self._manifold() - other._manifold())

    def __and__(self, other):
        return Solid._of(self._manifold() ^ other._manifold())


def rotation(axis, degrees):
    a = np.radians(degrees)
    v = unit(np.asarray({"x": (1, 0, 0), "y": (0, 1, 0), "z": (0, 0, 1)}.get(axis, axis) if isinstance(axis, str) else axis, float))
    k = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + np.sin(a) * k + (1 - np.cos(a)) * k @ k


def weld(p, n, f):
    """Merges the corners that share a place and a normal, and drops what has no area."""
    key = np.hstack([np.round(p, 4), np.round(n, 2)]) + 0.0
    _, first, back = np.unique(key, axis=0, return_index=True, return_inverse=True)
    f = back.reshape(-1)[f]
    p, n = p[first], n[first]
    area = np.linalg.norm(np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]]), axis=1)
    f = f[area > 1e-6]
    used, f = np.unique(f, return_inverse=True)
    return Solid(p[used], n[used], f.reshape(-1, 3))


def join(*solids):
    """Several solids as one set of triangles, without a boolean."""
    solids = [s for s in solids if s is not None]
    start = np.cumsum([0] + [len(s.p) for s in solids])
    return weld(np.vstack([s.p for s in solids]), np.vstack([s.n for s in solids]), np.vstack([s.f + k for s, k in zip(solids, start)]))


def union(*solids):
    return Solid._of(m3.Manifold.batch_boolean([s._manifold() for s in solids], m3.OpType.Add))


def cut(solid, *tools):
    return Solid._of(m3.Manifold.batch_boolean([s._manifold() for s in (solid, *tools)], m3.OpType.Subtract))


def _quads(p, n):
    """(k, 4, 3) corners, counterclockwise from outside, split along the shorter diagonal."""
    p, n = p.reshape(-1, 4, 3), n.reshape(-1, 4, 3)
    k = np.arange(len(p))[:, None] * 4
    short = (np.linalg.norm(p[:, 0] - p[:, 2], axis=1) <= np.linalg.norm(p[:, 1] - p[:, 3], axis=1) + 1e-9)[:, None]
    f = np.vstack([np.where(short, k + [0, 1, 2], k + [0, 1, 3]), np.where(short, k + [0, 2, 3], k + [1, 2, 3])])
    return p.reshape(-1, 3), n.reshape(-1, 3), f


class _Soup:
    def __init__(self):
        self.parts, self.size = [], 0

    def quads(self, p, n):
        self.triangles(*_quads(p, n))

    def triangles(self, p, n, f):
        self.parts.append((p, n, np.asarray(f, int).reshape(-1, 3) + self.size))
        self.size += len(p)

    def solid(self):
        return weld(*(np.vstack(x) for x in zip(*self.parts)))


# ------------------------------------------------------------------------------------------------------- outlines


class Outline:
    """A closed loop. Each point has the outward normal before it and after it: equal where the loop is smooth."""

    def __init__(self, p, before, after):
        self.p, self.before, self.after = (np.asarray(x, float) for x in (p, before, after))

    @property
    def miter(self):
        return (self.before + self.after) / (1 + (self.before * self.after).sum(1, keepdims=True))

    @property
    def area(self):
        q = np.roll(self.p, -1, 0)
        return float((self.p[:, 0] * q[:, 1] - self.p[:, 1] * q[:, 0]).sum() / 2)

    def grow(self, d):
        """The same loop `d` further out, or further in."""
        p = self.p + d * self.miter
        return Outline(_trim(p) if d < 0 else p, self.before, self.after)

    def move(self, x, y):
        return Outline(self.p + [x, y], self.before, self.after)

    def turn(self, degrees, about=(0, 0)):
        r = rotation("z", degrees)[:2, :2]
        return Outline((self.p - about) @ r.T + about, self.before @ r.T, self.after @ r.T)

    def hole(self):
        """The same loop as the edge of a hole: its normals point into the hole."""
        return Outline(self.p[::-1], -self.after[::-1], -self.before[::-1])

    def split(self, length):
        """No edge longer than `length`."""
        q, end = np.roll(self.p, -1, 0), np.roll(self.before, -1, 0)
        p, before, after = [], [], []
        for a, b, arrive, na, nb in zip(self.p, q, self.before, self.after, end):
            k = max(1, int(np.ceil(np.linalg.norm(b - a) / length - 1e-6)))
            for i in range(k):
                normal = unit(na + (nb - na) * i / k)
                p.append(a + (b - a) * i / k)
                before.append(arrive if i == 0 else normal)
                after.append(na if i == 0 else normal)
        return Outline(p, before, after)


def _path(points, r, step, closed):
    """Rounds the corners of a line of points (x, y) or (x, y, radius)."""
    xy = np.array([q[:2] for q in points], float)
    radius = np.array([q[2] if len(q) > 2 else r for q in points], float)
    count = len(xy)
    along = np.roll(xy, -1, 0) - xy
    length = np.linalg.norm(along, axis=1)
    d = unit(along)
    normal = np.c_[d[:, 1], -d[:, 0]]
    before_d = np.roll(d, 1, 0)
    turn = np.arctan2(before_d[:, 0] * d[:, 1] - before_d[:, 1] * d[:, 0], (before_d * d).sum(1))
    if not closed:
        turn[[0, -1]] = 0
    reach = radius * np.tan(np.minimum(np.abs(turn), 3.0) / 2)
    need = reach + np.roll(reach, -1)
    share = np.minimum(1, length / np.maximum(need, 1e-9))
    if not closed:
        share[-1] = 1
    reach = reach * np.minimum(share, np.roll(share, 1))
    p, before, after = [], [], []
    for i in range(count):
        n0, n1 = normal[i - 1], normal[i]
        if not closed and i == 0:
            n0 = n1
        if not closed and i == count - 1:
            n1 = n0
        if reach[i] < 1e-6 or abs(turn[i]) < 1e-3:
            p.append(xy[i]), before.append(n0), after.append(n1)
            continue
        side = np.sign(turn[i])
        size = reach[i] / np.tan(abs(turn[i]) / 2)
        centre = xy[i] - before_d[i] * reach[i] - n0 * size * side
        steps = max(1, round(abs(turn[i]) / np.radians(step)))
        for j in range(steps + 1):
            a = turn[i] * j / steps
            here = np.array([n0[0] * np.cos(a) - n0[1] * np.sin(a), n0[0] * np.sin(a) + n0[1] * np.cos(a)])
            p.append(centre + here * size * side), before.append(here), after.append(here)
    p, before, after = np.array(p), np.array(before), np.array(after)
    far = np.linalg.norm(p - np.roll(p, 1, 0), axis=1) > 1e-5
    if not closed:
        far[0] = True
    # Two arcs that meet leave the same point twice.
    keep = np.flatnonzero(far)
    follow = [(keep[(k + 1) % len(keep)] - 1) % len(p) for k in range(len(keep))]
    if not closed:
        follow[-1] = len(p) - 1
    return p[keep], before[keep], after[follow]


def outline(points, r=0.0, step=30):
    """A closed outline through points, corners rounded: (x, y) or (x, y, radius). Any direction."""
    loop = Outline(*_path(points, r, step, True))
    return loop if loop.area > 0 else Outline(*_path(points[::-1], r, step, True))


def circle(radius, n=32, x=0.0, y=0.0, ry=None):
    a = np.arange(n) / n * TAU
    ry = radius if ry is None else ry
    normal = unit(np.c_[np.cos(a) * ry, np.sin(a) * radius])
    return Outline(np.c_[x + radius * np.cos(a), y + ry * np.sin(a)], normal, normal)


def rect(w, h, r=0.0, x=0.0, y=0.0, step=30):
    return outline([(x - w / 2, y - h / 2), (x + w / 2, y - h / 2), (x + w / 2, y + h / 2), (x - w / 2, y + h / 2)], r, step)


def stadium(a, b, r, step=30):
    """A slot with round ends between two points."""
    a, b = np.array(a, float), np.array(b, float)
    d = unit(b - a)
    side = np.array([-d[1], d[0]]) * r
    return outline([tuple(q) for q in (a - side - d * r, b - side + d * r, b + side + d * r, a + side - d * r)], r * 0.9999, step)


def sector(inner, outer, start, end, n=24):
    """Part of a ring, angles in degrees."""
    a = np.radians(np.linspace(start, end, n + 1))
    ring = np.c_[np.cos(a), np.sin(a)]
    p = np.vstack([ring * outer, ring[::-1] * inner])
    first, last = np.array([ring[0, 1], -ring[0, 0]]), np.array([-ring[-1, 1], ring[-1, 0]])
    before = np.vstack([ring, -ring[::-1]])
    after = before.copy()
    before[0], after[n] = first, last
    before[n + 1], after[-1] = last, first
    return Outline(p, before, after)


# ------------------------------------------------------------------------------------------------- edges of a slab


def R(a, seg=2, b=None):
    """A rounded edge, `a` wide and `b` high."""
    b = a if b is None else b
    t = np.linspace(0, np.pi / 2, seg + 1)
    n = unit(np.c_[np.cos(t) * b, np.sin(t) * a])
    return [np.c_[a * (1 - np.cos(t)), b * (1 - np.sin(t)), n]]


def C(a, b=None):
    """A chamfer, `a` wide and `b` high, with crisp borders."""
    b = a if b is None else b
    n = unit(np.array([[b, a], [b, a]], float))
    return [np.c_[[0, a], [b, 0], n]]



# ---------------------------------------------------------------------------------------------------------- slabs


def _inside(q, loops):
    odd = np.zeros(len(q), bool)
    for loop in loops:
        a, b = loop, np.roll(loop, -1, 0)
        for (x0, y0), (x1, y1) in zip(a, b):
            if y0 != y1:
                hit = (y0 > q[:, 1]) != (y1 > q[:, 1])
                odd ^= hit & (q[:, 0] < (x1 - x0) * (q[:, 1] - y0) / (y1 - y0) + x0)
    return odd


def _away(q, loops):
    best = np.full(len(q), np.inf)
    for loop in loops:
        for a, b in zip(loop, np.roll(loop, -1, 0)):
            d = b - a
            t = np.clip(((q - a) @ d) / max(d @ d, 1e-12), 0, 1)
            best = np.minimum(best, np.linalg.norm(q - a - t[:, None] * d, axis=1))
    return best


def _trim(q):
    """Removes the loops an inset makes at corners tighter than it: their points gather where it crosses itself."""
    q, count = q.copy(), len(q)
    for _ in range(count):
        d = np.roll(q, -1, 0) - q
        gap = q[None] - q[:, None]
        base = d[:, None, 0] * d[None, :, 1] - d[:, None, 1] * d[None, :, 0]
        with np.errstate(divide="ignore", invalid="ignore"):
            t = (gap[..., 0] * d[None, :, 1] - gap[..., 1] * d[None, :, 0]) / base
            u = (gap[..., 0] * d[:, None, 1] - gap[..., 1] * d[:, None, 0]) / base
        # Two segments that share a point do not cross.
        meet = np.linalg.norm(np.roll(q, -1, 0)[:, None] - q[None], axis=2) < 1e-6
        near = 1e-7
        i, j = np.nonzero((np.abs(base) > 1e-9) & (t > -near) & (t < 1 + near) & (u > -near) & (u < 1 + near) & ~meet & ~meet.T)
        first = i < j
        if not first.any():
            return q
        i, j = i[first], j[first]
        size = np.minimum(j - i, count - (j - i))
        k = np.argmin(size)
        a, b = i[k], j[k]
        cross = q[a] + t[a, b] * d[a]
        inner = np.arange(a + 1, b + 1) if b - a <= count / 2 else np.arange(b + 1, a + count + 1) % count
        q[inner] = cross
    return q


def _constrain(points, f, edges):
    """Puts back the edges a Delaunay triangulation left out: what they cross is filled again, side by side."""
    def side(a, b, q):
        return (b[0] - a[0]) * (q[..., 1] - a[1]) - (b[1] - a[1]) * (q[..., 0] - a[0])

    f = np.where((_turns(points, f) < 0)[:, None], f[:, ::-1], f)
    have = {(int(t[i]), int(t[(i + 1) % 3])) for t in f for i in range(3)}
    for a, b in edges:
        if (a, b) in have or (b, a) in have:
            continue
        pa, pb = points[a], points[b]
        over = side(pa, pb, points)
        over[[a, b]] = 0
        crossed = np.zeros(len(f), bool)
        for i in range(3):
            u, v = f[:, i], f[:, (i + 1) % 3]
            splits = over[u] * over[v] < 0
            pu, pv = points[u], points[v]
            d = pv - pu
            sa = d[:, 0] * (pa[1] - pu[:, 1]) - d[:, 1] * (pa[0] - pu[:, 0])
            sb = d[:, 0] * (pb[1] - pu[:, 1]) - d[:, 1] * (pb[0] - pu[:, 0])
            crossed |= splits & (sa * sb < 0)
        rim = {}
        inner = {(int(t[(i + 1) % 3]), int(t[i])) for t in f[crossed] for i in range(3)}
        for t in f[crossed]:
            for i in range(3):
                e = (int(t[i]), int(t[(i + 1) % 3]))
                if e not in inner:
                    rim[e[0]] = e[1]
        if a not in rim or b not in rim:
            return None
        new = []
        for start, stop in ((a, b), (b, a)):
            chain = [start]
            while chain[-1] != stop:
                chain.append(rim[chain[-1]])
                if len(chain) > len(rim) + 1:
                    return None
            if len(chain) > 2:
                new.append(np.array(chain)[np.asarray(m3.triangulate([np.ascontiguousarray(points[chain])])).astype(int)])
        f = np.vstack([f[~crossed], *new])
        have = {(int(t[i]), int(t[(i + 1) % 3])) for t in f for i in range(3)}
    return f


def _border(loops):
    edges, start = [], 0
    for p in loops:
        k = np.arange(len(p)) + start
        edges += zip(k.tolist(), np.roll(k, -1).tolist())
        start += len(p)
    return edges


def _turns(points, f):
    a, b, c = points[f].transpose(1, 0, 2)
    return (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])


def _fill(loops, spacing=None):
    """Triangulates a region. With a spacing, it also puts points inside, for a surface that is not flat."""
    loops = [p[np.linalg.norm(p - np.roll(p, 1, 0), axis=1) > 1e-6] for p in loops]
    points = np.vstack(loops)
    area = sum(float((p[:, 0] * np.roll(p[:, 1], -1) - p[:, 1] * np.roll(p[:, 0], -1)).sum() / 2) for p in loops)
    if spacing is None:
        f = np.asarray(m3.triangulate([np.ascontiguousarray(p) for p in loops])).astype(int)
    else:
        lo, hi = points.min(0), points.max(0)
        rows = np.arange(lo[1] + spacing / 2, hi[1], spacing * 0.866)
        grid = np.array([(x, y) for k, y in enumerate(rows) for x in np.arange(lo[0] + spacing * (0.25 + 0.5 * (k % 2)), hi[0], spacing)])
        if len(grid):
            grid = grid[_inside(grid, loops)]
        if len(grid):
            points = np.vstack([points, grid[_away(grid, loops) > spacing * 0.56]])
        f = _constrain(points, Delaunay(points).simplices, _border(loops))
        if f is None:
            return points, np.zeros((0, 3), int), False
        # Points in a row on the border also give flat triangles, which are neither in nor out.
        f = f[_inside(points[f].mean(1), loops) & (_turns(points, f) > 1e-7)]
    turn = _turns(points, f)
    border = set(_border(loops))
    edges = {(int(t[i]), int(t[(i + 1) % 3])) for t in f for i in range(3)}
    good = border <= edges and abs(turn.sum() / 2 - area) < 1e-3 * max(1, abs(area)) and turn.min() > -1e-3 * max(1, abs(area))
    return points, f, good


def _height(z):
    """A height as a function of points, with the upward normal of the surface."""
    if not callable(z):
        return lambda q: (np.full(len(q), float(z)), np.tile([0.0, 0.0, 1.0], (len(q), 1)))

    def at(q, e=0.05):
        dx = (z(q + [e, 0]) - z(q - [e, 0])) / (2 * e)
        dy = (z(q + [0, e]) - z(q - [0, e])) / (2 * e)
        return z(q), unit(np.c_[-dx, -dy, np.ones(len(q))])

    return at


def slab(outlines, z0, z1, top=(), bottom=None, grid=None, soft=None):
    """Gives an outline, and its holes, a thickness from z0 to z1. Either can be a function of (n, 2) points.

    `top` and `bottom` are the edges: R, C or CR. `bottom` follows `top` unless it is given. `soft` is a function of
    points that scales the edges from place to place.
    """
    loops = [outlines] if isinstance(outlines, Outline) else list(outlines)
    loops = [q if (q.area > 0) == (i == 0) else q.hole() for i, q in enumerate(loops)]
    bottom = top if bottom is None else bottom
    curved = [callable(z0), callable(z1)]
    if any(curved) and grid is None:
        grid = 12.0
    for attempt in range(6):
        spacing = None if grid is None else grid * 0.82**attempt
        parts = [q if spacing is None else q.split(spacing) for q in loops]
        soup, good = _Soup(), True
        for side, z, rim in ((1, _height(z1), top), (-1, _height(z0), bottom)):
            inset = rim[-1][-1, 0] if rim else 0.0
            ends = [_inset(q, inset, soft) for q in parts]
            points, f, ok = _fill(ends, spacing if curved[side > 0] else None)
            good &= ok
            height, normal = z(points)
            soup.triangles(np.c_[points, height], normal * side, f if side > 0 else f[:, ::-1])
            for q in parts:
                for strip in rim:
                    for low, high in zip(strip[:-1], strip[1:]):
                        rows = [_row(q, r, z, side, soft) for r in (low, high)]
                        _band(soup, *(rows if side > 0 else rows[::-1]))
        for q in parts:
            walls = []
            for side, z, rim in ((-1, _height(z0), bottom), (1, _height(z1), top)):
                walls.append(_row(q, (0, rim[0][0, 1] if rim else 0, 1, 0), z, side, soft))
            _band(soup, *walls)
        if good:
            return soup.solid()
    raise ValueError("This outline cannot be filled: an edge is larger than what it rounds.")


def _size(q, soft):
    return np.ones((len(q.p), 1)) if soft is None else np.asarray(soft(q.p), float).reshape(-1, 1)


def _inset(q, inset, soft):
    return _trim(q.p - inset * _size(q, soft) * q.miter) if inset else q.p


def _row(q, row, z, side, soft):
    """One line around the slab: places, and the normals before and after each."""
    inset, drop, out, up = row
    size = _size(q, soft)
    xy = _inset(q, inset, soft)
    height, normal = z(xy)
    p = np.c_[xy, height - side * drop * size[:, 0]]
    flat = np.zeros((len(xy), 1))
    before, after = (unit(out * np.hstack([n, flat]) + up * side * normal) for n in (q.before, q.after))
    return p, before, after


def _band(soup, low, high):
    (p0, b0, a0), (p1, b1, a1) = low, high
    j = np.roll(np.arange(len(p0)), -1)
    soup.quads(np.stack([p0, p0[j], p1[j], p1], 1), np.stack([a0, b0[j], b1[j], a1], 1))


def box(w, h, d, edge=(), r=0.0, x=0.0, y=0.0, z=0.0):
    """A block centred on (x, y, z). `r` rounds the four corners of its outline, `edge` the rest."""
    return slab(rect(w, h, r, x, y), z - d / 2, z + d / 2, edge)


# -------------------------------------------------------------------------------------------------- turned solids


def lathe(profile, n=32, r=0.0, step=30, arc=360.0, start=0.0):
    """Turns a profile of (radius, height[, corner radius]), from the bottom up, about the Y axis.

    A profile that begins and ends on the axis gives a full solid. Any other is closed into a ring.
    """
    axis = abs(profile[0][0]) < 1e-9 and abs(profile[-1][0]) < 1e-9
    if axis:
        p, before, after = _path(profile, r, step, False)
        edges = [(i, i + 1) for i in range(len(p) - 1)]
    else:
        loop = outline(profile, r, step)
        p, before, after = loop.p, loop.before, loop.after
        edges = [(i, (i + 1) % len(p)) for i in range(len(p))]
    full = arc >= 360
    a = np.radians(start + np.linspace(0, arc, n + 1))
    if full:
        a[-1] = a[0]
    ring = np.stack([np.cos(a), np.zeros(n + 1), -np.sin(a)], 1)
    up = np.array([0.0, 1.0, 0.0])

    def spin(q):
        return ring * q[0] + up * q[1]

    soup = _Soup()
    for i, j in edges:
        if p[i][0] < 1e-9 and p[j][0] < 1e-9:
            continue
        lo, hi, n0, n1 = spin(p[i]), spin(p[j]), spin(after[i]), spin(before[j])
        soup.quads(np.stack([lo[:-1], lo[1:], hi[1:], hi[:-1]], 1), np.stack([n0[:-1], n0[1:], n1[1:], n1[:-1]], 1))
    if not full:
        flat = np.asarray(m3.triangulate([np.ascontiguousarray(p)])).astype(int)
        for k, sign in ((0, -1), (-1, 1)):
            places = np.array([ring[k] * q[0] + up * q[1] for q in p])
            tangent = np.array([-np.sin(a[k]), 0, -np.cos(a[k])]) * sign
            soup.triangles(places, np.tile(tangent, (len(p), 1)), flat if sign < 0 else flat[:, ::-1])
    return soup.solid().outward()



def ball(radius, n=24, rings=12, cut_low=-90.0, cut_high=90.0):
    a = np.radians(np.linspace(cut_low, cut_high, rings + 1))
    ring = np.c_[np.cos(a) * radius, np.sin(a) * radius]
    soup = _Soup()
    t = np.arange(n + 1) / n * TAU
    t[-1] = 0
    turn = np.stack([np.cos(t), np.zeros(n + 1), -np.sin(t)], 1)
    grid = np.array([turn * max(x, 0) + [0, y, 0] for x, y in ring])
    soup.quads(np.stack([grid[:-1, :-1], grid[:-1, 1:], grid[1:, 1:], grid[1:, :-1]], 2), unit(np.stack([grid[:-1, :-1], grid[:-1, 1:], grid[1:, 1:], grid[1:, :-1]], 2)))
    for k, sign in ((0, -1), (-1, 1)):
        if ring[k, 0] > 1e-6:
            places = np.vstack([grid[k, :-1], [0, ring[k, 1], 0]])
            i = np.arange(n)
            f = np.c_[np.full(n, n), i, (i + 1) % n]
            soup.triangles(places, np.tile([0.0, sign, 0.0], (n + 1, 1)), f if sign > 0 else f[:, ::-1])
    return soup.solid().outward()


# -------------------------------------------------------------------------------------------------- free surfaces


def tube(points, radius, n=10, closed=False, cap=True, flat=1.0, up=None):
    """A round bar along points. `radius` can be one per point, `flat` squeezes it across `up`."""
    c = np.asarray(points, float)
    k = len(c)
    radius = np.broadcast_to(np.asarray(radius, float), (k,))
    t = unit(np.roll(c, -1, 0) - np.roll(c, 1, 0)) if closed else unit(np.gradient(c, axis=0))
    side = np.zeros_like(c)
    first = np.array(up, float) if up is not None else np.eye(3)[np.argmin(np.abs(t[0]))]
    for i in range(k):
        reference = first if i == 0 or up is not None else side[i - 1]
        side[i] = unit(reference - (reference @ t[i]) * t[i])
    other = np.cross(t, side)
    a = np.arange(n) / n * TAU
    ring = side[:, None] * np.cos(a)[None, :, None] * flat + other[:, None] * np.sin(a)[None, :, None]
    normal = unit(side[:, None] * np.cos(a)[None, :, None] / flat + other[:, None] * np.sin(a)[None, :, None])
    p = c[:, None] + ring * radius[:, None, None]
    return grid_solid(p, normal, closed, cap, t)


def grid_solid(p, normal, closed=False, cap=True, t=None):
    """A closed surface from rings of points: (rings, around, 3)."""
    k, n = p.shape[:2]
    i = np.arange(k if closed else k - 1)
    j, u, v = (i + 1) % k, np.arange(n), (np.arange(n) + 1) % n
    pick = lambda q: np.stack([q[i][:, u], q[i][:, v], q[j][:, v], q[j][:, u]], 2)
    soup = _Soup()
    soup.quads(pick(p), pick(normal))
    if cap and not closed:
        for e, sign in ((0, -1), (-1, 1)):
            ring = p[e]
            d = t[e] * sign if t is not None else unit(np.cross(ring[1] - ring[0], ring[n // 3] - ring[0])) * sign
            f = np.c_[np.full(n, n), u, v]
            soup.triangles(np.vstack([ring, ring.mean(0)]), np.tile(d, (n + 1, 1)), f if sign > 0 else f[:, ::-1])
    return soup.solid().outward()


def loft(place, around, along, rim=((1.0,), (1.0,)), creases=(), folds=(), eps=1e-4):
    """A closed shell. `place(u, s)` gives points for an angle u and s from 0 to 1, as arrays of one shape.

    `around` is a number of sides or a list of angles, `along` a number of rows or a list of s. `creases` are angles and
    `folds` are values of s where the surface breaks. Each end has a `rim`: () when the surface closes on itself, (c,)
    for an edge rounded by c and a flat end, (c, w, d) for a wall w thick around a recess d deep.
    """
    u = np.arange(around) / around * TAU if np.isscalar(around) else np.asarray(around, float)
    s = np.linspace(0, 1, along + 1) if np.isscalar(along) else np.asarray(along, float)
    uu, ss = np.meshgrid(u, s)
    p = place(uu, ss)
    sharp_u = np.isin(np.round(u, 6), np.round(creases, 6))
    sharp_s = np.isin(np.round(s, 6), np.round(folds, 6))

    def slope(sharp, step_u, step_s, ahead):
        """The derivative, taken from one side only where the surface breaks."""
        forth = np.where(sharp, 1.0 if ahead else 0.0, 1.0)
        back = np.where(sharp, 0.0 if ahead else 1.0, 1.0)
        shape = (1, -1) if step_u else (-1, 1)
        f, b = forth.reshape(shape), back.reshape(shape)
        return place(uu + eps * step_u * f, ss + eps * step_s * f) - place(uu - eps * step_u * b, ss - eps * step_s * b)

    du = {a: slope(sharp_u, 1, 0, a) for a in (True, False)}
    ds = {a: slope(sharp_s, 0, 1, a) for a in (True, False)}
    normal = {(a, b): unit(np.cross(du[a], ds[b])) for a in (True, False) for b in (True, False)}
    if sum(((q - q.mean(0)) * n).sum() for q, n in zip(p, normal[True, True])) < 0:
        # `place` goes around the other way: `outward` turns the faces at the end.
        normal = {k: -n for k, n in normal.items()}
    for row, inner in ((0, 1), (-1, -2)):
        if np.linalg.norm(p[row] - p[row].mean(0), axis=1).max() < 1e-3:
            for n in normal.values():
                n[row] = unit(n[inner].mean(0))
    i = np.arange(len(u))
    j = np.roll(i, -1)
    soup = _Soup()
    soup.quads(
        np.stack([p[:-1][:, i], p[:-1][:, j], p[1:][:, j], p[1:][:, i]], 2),
        np.stack([normal[True, True][:-1][:, i], normal[False, True][:-1][:, j], normal[False, False][1:][:, j], normal[True, False][1:][:, i]], 2))
    for row, side, edge in ((0, -1, rim[0]), (-1, 1, rim[1])):
        if not edge:
            continue
        ring = p[row]
        out = unit(normal[True, True][row] + normal[False, False][row])
        ahead = unit(np.cross(unit(np.roll(ring, -1, 0) - np.roll(ring, 1, 0)), out)) * -side
        if ((ring - p[row - side].mean(0)) * ahead).sum() < 0:
            ahead = -ahead
        c = edge[0]
        lines = [(ring, out), (ring + (ahead - out) * c, ahead)]
        if len(edge) == 3:
            land = ring + ahead * c - out * (c + edge[1])
            lines += [(land, ahead), None, (land, -out), (land - ahead * edge[2], -out)]
        base = lines[-1][0]
        for a, b in zip(lines[:-1], lines[1:]):
            if a is None or b is None:
                continue
            q, m = np.stack([a[0][i], a[0][j], b[0][j], b[0][i]], 1), np.stack([a[1][i], a[1][j], b[1][j], b[1][i]], 1)
            soup.quads(q if side > 0 else q[:, ::-1], m if side > 0 else m[:, ::-1])
        f = np.c_[np.full(len(u), len(u)), i, j]
        soup.triangles(np.vstack([base, base.mean(0)]), np.vstack([ahead, unit(ahead.mean(0))]), f if side > 0 else f[:, ::-1])
    return soup.solid().outward()


def bulge(a, power=2.0):
    """Cosine and sine of a superellipse: 2 is round, more is squarer."""
    c, s = np.cos(a), np.sin(a)
    return np.sign(c) * np.abs(c) ** (2 / power), np.sign(s) * np.abs(s) ** (2 / power)


def curve(*points):
    """A smooth function through (s, value) points, without overshoot."""
    x, y = np.array(points, float).T
    f = PchipInterpolator(x, y)
    return lambda s: f(np.clip(s, x[0], x[-1]))


def ribbon(points, normals, width, closed=False, lift=0.0):
    """A flat strip along points on a surface: a seam, a mark. It is a sheet, not a solid."""
    c, n = np.asarray(points, float), unit(np.asarray(normals, float))
    ahead = np.roll(c, -1, 0) - c
    behind = c - np.roll(c, 1, 0)
    if not closed:
        ahead[-1], behind[0] = behind[-1], ahead[0]
    s0, s1 = unit(np.cross(n, behind)), unit(np.cross(n, ahead))
    side = (s0 + s1) / np.maximum(1 + (s0 * s1).sum(1, keepdims=True), 0.5)
    left, right = c + side * width / 2 + n * lift, c - side * width / 2 + n * lift
    i = np.arange(len(c) if closed else len(c) - 1)
    j = (i + 1) % len(c)
    soup = _Soup()
    soup.quads(np.stack([right[i], right[j], left[j], left[i]], 1), np.stack([n[i], n[j], n[j], n[i]], 1))
    return soup.solid()



def ease(x, a, b):
    """0 below a, 1 above b, smooth in between."""
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)
