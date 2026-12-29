"""Builds the kit into `public/kit`: eight GLB files and the manifest that lists them.

    python cad/kit/build.py                 everything
    python cad/kit/build.py jigsaw          only some files, the manifest keeps the others
"""
import json
import sys
from importlib import import_module
from pathlib import Path

import numpy as np

from gltf import LICENSE, world_matrices, write_glb
from hidden import strip

KIT = Path(__file__).resolve().parents[2] / "public/kit"
MODULES = {
    "workshop-dummy": "figure.body", "workshop-hand": "hand", "drill-driver": "tools.drill_driver", "circular-saw": "tools.circular_saw",
    "miter-saw": "tools.miter_saw", "orbital-sander": "tools.orbital_sander", "jigsaw": "tools.jigsaw", "bar-clamp": "tools.bar_clamp"}


def bounds(root):
    """The box around everything, as the file shows it, in meters."""
    world, points = world_matrices(root), []
    for node in root.walk():
        for shape in (s for group in (node.twin or node).shapes.values() for s in group):
            m = world[node.name]
            points.append(shape.p @ m[:3, :3].T + m[:3, 3])
    points = np.vstack(points) / 1000
    return {"min": (points.min(0).round(4) + 0.0).tolist(), "max": (points.max(0).round(4) + 0.0).tolist()}


def build(id_):
    """Writes one file, and gives its entry in the manifest."""
    module = import_module(MODULES[id_])
    about, root = module.ABOUT, module.build()
    joints = getattr(module, "JOINTS", [])
    clips = module.clips(root) if joints else []
    anchors = about.get("anchors", {})
    anchors = {name: [round(float(v), 4) + 0.0 for v in at] for name, at in (anchors(root) if callable(anchors) else anchors).items()}
    entry = dict(
        id=id_, name=about["name"], kind="actor" if joints else "tool", file=f"{'actors' if joints else 'tools'}/{id_}.glb", boundsM=bounds(root),
        actionOrigin=dict(pointM=[0, 0, 0], description=about["origin"]),
        animatedNodes=joints or [name for name, move in about["motions"].items() if move["motion"] != "scale"],
        animations=[clip["name"] for clip in clips], anchors=anchors)
    if clips:
        entry["clips"] = {clip["name"]: dict(durationS=round(float(clip["times"][-1]), 3), **about["clips"][clip["name"]]) for clip in clips}
    else:
        entry["motions"] = about["motions"]
    entry["license"] = LICENSE
    before, after = strip(root)
    size = write_glb(KIT / entry["file"], root, clips, joints)
    print(f"{id_:15} {size / 1000:6.1f} kB  {after:6} triangles, {before - after} hidden ones dropped")
    return entry


def main(ids):
    listed = KIT / "manifest.json"
    known = {} if len(ids) == len(MODULES) else {one["id"]: one for one in json.loads(listed.read_text())["assets"]}
    known.update({id_: build(id_) for id_ in ids})
    manifest = dict(
        name="Workshop kit", version=1, units="m", up="+Y",
        frame="A tool acts at its origin. +Y goes out of the wood and a saw advances to +X, with its blade in the XY plane. A positive turn about the axis of a spin is the way it cuts.",
        license=LICENSE, copyright="2026 Adam Naili", assets=[known[id_] for id_ in MODULES if id_ in known])
    listed.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
    print(f"{'total':15} {sum(f.stat().st_size for f in KIT.rglob('*.glb')) / 1000:6.1f} kB")


if __name__ == "__main__":
    main(sys.argv[1:] or list(MODULES))
