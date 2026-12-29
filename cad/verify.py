"""Checks the exported bundle: schema, meshes, dimensions, masses, collisions and assembly paths.

Usage: python cad/verify.py   (needs numpy, trimesh, manifold3d and jsonschema)
"""
import json
from itertools import combinations
from pathlib import Path

import jsonschema
import numpy as np
import trimesh

ROOT = Path(__file__).resolve().parent.parent
DEMO = ROOT / "public/demos/nightstand"
manifest = json.loads((DEMO / "assembly.json").read_text())
schema = json.loads((ROOT / "spec/assembly-schema.json").read_text())
jsonschema.Draft202012Validator.check_schema(schema)
jsonschema.Draft202012Validator(schema).validate(manifest)
print("schema            PASS")

parts = {p["id"]: p for p in manifest["parts"]}
meshes = {}
for id_, part in parts.items():
    mesh = trimesh.load(DEMO / part["file"], force="mesh")
    assert mesh.is_watertight and mesh.is_winding_consistent and mesh.volume > 0, id_
    assert mesh.body_count == 1, id_
    assert abs(mesh.volume * 1e6 / part["volumeCm3"] - 1) < 1e-3, (id_, mesh.volume)
    assert np.allclose(mesh.extents * 1000, list(part["dimensionsMm"].values()), atol=0.06), id_
    density = manifest["materials"][part["materialId"]]["densityKgM3"]
    assert abs(part["massKg"] - part["volumeCm3"] * 1e-6 * density) < 1e-4, id_
    meshes[id_] = mesh
assert {p.stem for p in (DEMO / "parts").glob("*.glb")} == set(parts)
print(f"meshes            PASS  {len(meshes)} GLB, watertight, one body each, outward faces")

union = np.array([m.bounds for m in meshes.values()])
low, high = union[:, 0].min(axis=0), union[:, 1].max(axis=0)
assert np.allclose(high - low, [.42, .52, .36], atol=1e-6) and abs(low[1]) < 1e-6 and abs((low + high)[[0, 2]]).max() < 1e-6
print(f"bounds            PASS  {(high - low).round(6).tolist()} m, min y {low[1]:.6f}")


def overlap(a, b, shift_a=(0, 0, 0), shift_b=(0, 0, 0)):
    """Shared volume in mm3. Faces that only touch give 0."""
    box_a, box_b = meshes[a].bounds + shift_a, meshes[b].bounds + shift_b
    if (np.minimum(box_a[1], box_b[1]) - np.maximum(box_a[0], box_b[0]) < 1e-7).any():
        return 0.0
    moved = [meshes[a].copy().apply_translation(shift_a), meshes[b].copy().apply_translation(shift_b)]
    return abs(trimesh.boolean.intersection(moved, engine="manifold").volume) * 1e9


LIMIT = 0.01
worst = max(overlap(a, b) for a, b in combinations(meshes, 2))
assert worst < LIMIT, worst
print(f"closed            PASS  {len(meshes) * (len(meshes) - 1) // 2} pairs, worst overlap {worst:.6f} mm3")

joint = manifest["joints"][0]
moving, fixed = joint["partIds"], [i for i in meshes if i not in joint["partIds"]]
for travel in np.linspace(joint["minM"], joint["maxM"], 25):
    shift = np.array(joint["axis"]) * travel
    worst = max(overlap(a, b, shift) for a in moving for b in fixed)
    assert worst < LIMIT, (travel, worst)
print(f"drawer 0..{joint['maxM'] * 1000:.0f} mm    PASS  25 positions")

done = []
for step in manifest["steps"]:
    for k in np.linspace(1, 0, 41):
        offset = {i: np.array(parts[i]["insertOffsetM"]) * k for i in step["partIds"]}
        for a in step["partIds"]:
            for b in done + [i for i in step["partIds"] if i > a]:
                shared = overlap(a, b, offset[a], offset.get(b, (0, 0, 0)))
                assert shared < LIMIT, (step["step"], a, b, k, shared)
    done += step["partIds"]
assert sorted(done) == sorted(meshes)
print(f"insert paths      PASS  {len(manifest['steps'])} steps, 41 positions each")

for k in np.linspace(0, 1, 21):
    for a, b in combinations(meshes, 2):
        shared = overlap(a, b, *(np.array(parts[i]["explodeOffsetM"]) * k for i in (a, b)))
        assert shared < LIMIT, ("explode", a, b, k, shared)
print("explode 0..100 %  PASS")

box = {i: m.bounds * 1000 for i, m in meshes.items()}
print("gaps mm           slides L/R", round(box["drawer-left"][0, 0] - box["side-left"][1, 0], 3), round(box["side-right"][0, 0] - box["drawer-right"][1, 0], 3),
      "| front L/R", round(box["drawer-front"][0, 0] - box["side-left"][1, 0], 3), round(box["side-right"][0, 0] - box["drawer-front"][1, 0], 3),
      "| front bottom/top", round(box["drawer-front"][0, 1] - box["mid-shelf"][1, 1], 3), round(box["top-panel"][0, 1] - box["drawer-front"][1, 1], 3),
      "| niche", round(box["mid-shelf"][0, 1] - box["bottom-panel"][1, 1], 3))
for group in ("carcass", "drawer"):
    print(f"mass {group:8}     {sum(p['massKg'] for p in parts.values() if p['group'] == group):.3f} kg")
print(f"total             {sum(p['volumeCm3'] for p in parts.values()):.1f} cm3, {sum(p['massKg'] for p in parts.values()):.3f} kg, "
      f"BOM {sum(b['estCostEur'] for b in manifest['bom']):.2f} EUR (estimate)")
