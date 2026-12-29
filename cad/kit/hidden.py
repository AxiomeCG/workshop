"""Drops the triangles that nothing outside can see: what is under a grip, inside a joint, behind a label.

Each node is looked at alone, because its neighbors move. That keeps what an animation uncovers.
"""
import numpy as np
import trimesh
from trimesh.ray.ray_pyembree import RayMeshIntersector

from solid import join, weld

CLEAR = {"smoke"}


def _directions(count):
    k = np.arange(count) + 0.5
    z, a = 1 - 2 * k / count, np.pi * (1 + 5**0.5) * k
    r = np.sqrt(1 - z * z)
    # Shuffled, so that the first few already look everywhere.
    return np.random.default_rng(7).permutation(np.c_[r * np.cos(a), r * np.sin(a), z])


def _samples(corners):
    """Points on every triangle, more on the large ones: (place, triangle)."""
    rng = np.random.default_rng(11)
    area = np.linalg.norm(np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0]), axis=1) / 2
    fixed = np.array([[1, 1, 1], [8, 1, 1], [1, 8, 1], [1, 1, 8], [4, 4, 1], [1, 4, 4], [4, 1, 4]], float)
    fixed /= fixed.sum(1, keepdims=True)
    places = [np.einsum("sk,tkd->tsd", fixed, corners).reshape(-1, 3)]
    owner = [np.repeat(np.arange(len(corners)), len(fixed))]
    more = np.minimum((area / 6).astype(int), 60)
    extra = np.repeat(np.arange(len(corners)), more)
    w = rng.dirichlet((1, 1, 1), len(extra))
    places.append(np.einsum("sk,skd->sd", w, corners[extra]))
    owner.append(extra)
    return np.vstack(places), np.concatenate(owner)


def strip(root, looks=220):
    before = after = 0
    directions = _directions(looks)
    for node in root.walk():
        solid = [s for m, group in node.shapes.items() if m not in CLEAR for s in group]
        if not solid:
            continue
        block = join(*solid)
        rays = RayMeshIntersector(trimesh.Trimesh(block.p, block.f, process=False))
        for material, group in node.shapes.items():
            shape = join(*group)
            before += len(shape.f)
            corners = shape.p[shape.f]
            normal = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
            normal /= np.linalg.norm(normal, axis=1, keepdims=True)
            places, owner = _samples(corners)
            starts = places + normal[owner] * 0.02
            seen = np.zeros(len(shape.f), bool)
            for d in directions:
                look = ~seen[owner] & (normal[owner] @ d > 0.03)
                if not look.any():
                    continue
                free = ~rays.intersects_any(starts[look], np.tile(d, (look.sum(), 1)))
                seen[owner[look][free]] = True
            assert seen.any(), f"{node.name}: nothing of its {material} can be seen."
            node.shapes[material] = [weld(shape.p, shape.n, shape.f[seen])]
            after += int(seen.sum())
    return before, after
