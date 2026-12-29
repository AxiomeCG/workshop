"""Builds `public/kit/hardware`: fifteen GLB files and the manifest that lists them.

    python cad/kit/hardware/build_hardware.py
    python cad/kit/hardware/check_hardware.py        must print PASS on every line
    python cad/kit/hardware/sheet_hardware.py        docs/hardware-preview.png
    python cad/kit/hardware/sheet_hardware.py docs/wall-anchors-preview.png "" anchors.html

Same packages as the kit, see `cad/kit/README.md`.
"""
import json
import sys
from pathlib import Path

import numpy as np

import common  # noqa: F401  first: it opens the folder of the kit
from catalog import PARTS
from gltf import LICENSE, world_matrices, write_glb
from share import share_meshes

OUT = Path(__file__).resolve().parents[3] / "public/kit/hardware"


def bounds(root):
    world = world_matrices(root)
    p = np.vstack([s.p @ world[n.name][:3, :3].T + world[n.name][:3, 3] for n in root.walk() for group in n.shapes.values() for s in group]) / 1000
    return dict(min=(p.min(0).round(5) + 0.0).tolist(), max=(p.max(0).round(5) + 0.0).tolist())


def main(out=OUT):
    assets, total = [], 0
    for id_, about in PARTS.items():
        root, move, clip = about["build"](), about.get("travel"), about.get("clip")
        keys = [clip["build"]()] if clip else []
        size = write_glb(out / f"{id_}.glb", root, keys)
        if clip:
            size = share_meshes(out / f"{id_}.glb")
        total += size
        entry = dict(
            id=id_, name=about["name"], kind="hardware", file=f"{id_}.glb", boundsM=bounds(root), nominalMm=about["nominalMm"], origin=about["origin"],
            animatedNodes=list(move["nodes"]) if move else list(keys[0]["translations"] | keys[0]["rotations"]) if clip else [], pivotAxis=move["axis"] if move and move["motion"] == "turn" else None, travel=move)
        if clip:
            entry["clips"] = [dict(name=keys[0]["name"], seconds=float(keys[0]["times"][-1]), loop=False, **clip["more"], nodes=clip["about"])]
        if "mount" in about:
            entry["mount"] = about["mount"]
        if "note" in about:
            entry["note"] = about["note"]
        assets.append(dict(entry, stores=about["stores"], license=LICENSE))
        print(f"{id_:20} {size / 1000:6.1f} kB")
    manifest = dict(
        name="Workshop hardware", version=1, units="m", up="+Y", license=LICENSE, copyright="2026 Adam Naili",
        frame="Files are next to this manifest. A positive travel moves each node by its factor, along `travel.axis` or about it by the right-hand rule. At 0 a part is as in its file.",
        prices="Rough estimates for one piece, not read in a store. Labels are what to search for, not the name of a product.", assets=assets)
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
    print(f"{'total':20} {total / 1000:6.1f} kB")


if __name__ == "__main__":
    main(*(Path(a) for a in sys.argv[1:]))
