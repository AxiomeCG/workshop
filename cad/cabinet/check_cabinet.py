"""Checks the files of `public/demos/cabinet` as they are on disk: format, sizes, closed solids, and the door as it opens.

    python cad/cabinet/check_cabinet.py [folder]

It needs Node and the package `gltf-validator`, in the folder `VALIDATOR` or in the `node_modules` of the repository.
"""
import json
import os
import subprocess
import sys
from itertools import combinations
from pathlib import Path

import numpy as np
from scipy.spatial import ConvexHull

from build_cabinet import DENSITY, OUT, REPO  # first: it opens the folders of the kit
from check_hardware import KHRONOS, near, read, solid
from solid import rotation

WANTED = {
    "bottom-panel": [364, 18, 300], "top-panel": [364, 18, 300], "side-left": [18, 520, 300], "side-right": [18, 520, 300],
    "shelf": [364, 18, 284], "back-panel": [364, 484, 6], "door": [396, 516, 18]}
STILL = [k for k in WANTED if k != "door"]
TOUCH = 0.01  # mm3: boards that touch share nothing but the rounding of the files


def say(what, text):
    print(f"{what:14} PASS  {text}")


def about(pivot, axis, degrees):
    """The 3 x 4 matrix of a turn about an axis that goes through a point."""
    r = rotation(axis, degrees)
    return np.c_[r, pivot - r @ pivot]


def hull(points):
    """The convex outline of points in a plane, counterclockwise."""
    return points[ConvexHull(points).vertices]


def normals(loop):
    d = np.roll(loop, -1, 0) - loop
    return np.c_[d[:, 1], -d[:, 0]] / np.linalg.norm(d, axis=1)[:, None]


def gap(a, b):
    """The widest band between two convex outlines: they are at least this far apart. Below 0 when they meet."""
    best = -np.inf
    for one, other in ((a, b), (b, a)):
        n = normals(one)
        best = max(best, ((other @ n.T).min(0) - (one @ n.T).max(0)).max())
    return best


def main(folder=OUT):
    spec = json.loads((folder / "geometry-spec.json").read_text())
    listed = {one["id"]: one for one in spec["parts"]}
    files = {id_: folder / one["file"] for id_, one in listed.items()}
    assert set(listed) == set(WANTED) and {q.name for q in (folder / "parts").iterdir()} == {f"{k}.glb" for k in WANTED}

    modules = Path(os.environ.get("VALIDATOR", REPO / "node_modules")).resolve()
    answer = subprocess.run(["node", "-e", KHRONOS, "-", str(modules), *map(str, files.values())], capture_output=True, text=True)
    assert answer.returncode == 0, answer.stderr
    khronos = json.loads(answer.stdout)
    assert len(khronos["found"]) == 7 and all(v == 0 for one in khronos["found"] for k, v in one.items() if k.startswith("num")), khronos

    bodies, points = {}, {}
    for id_, path in files.items():
        one, (_, nodes) = listed[id_], read(path)
        p = points[id_] = np.vstack([q for q, _ in nodes.values()])
        near(id_, np.ptp(p, axis=0), WANTED[id_], 1e-3)
        near(id_, [p.min(0), p.max(0)], np.array([one["boundsM"]["min"], one["boundsM"]["max"]]) * 1000, 1e-3)
        near(id_, (p.min(0) + p.max(0)) / 2, np.array(one["assembledCenterM"]) * 1000, 0.01)
        assert list(nodes) == list(one["nodes"]), id_
        made = {name: solid(f"{id_} {name}", q, f) for name, (q, f) in nodes.items()}
        assert all(count == 1 for _, count in made.values()), (id_, "each node is one body")
        volume = {name: body.volume() for name, (body, _) in made.items()}
        near(f"{id_}, volume", sum(volume.values()) / 1000, one["volumeCm3"], 0.01)
        near(f"{id_}, mass", sum(v * 1e-9 * DENSITY[one["nodes"][k]] for k, v in volume.items()), one["massKg"], 1e-3)
        whole = [body for body, _ in made.values()]
        assert sum(((a ^ b).volume() for a, b in combinations(whole, 2)), 0.0) < TOUCH, id_
        bodies[id_] = sum(whole[1:], whole[0])
        say(id_, f"{' x '.join(f'{v:.1f}' for v in np.ptp(p, axis=0))} mm, {sum(volume.values()) / 1000:.1f} cm3, {path.stat().st_size / 1000:.1f} kB, {len(made)} closed")
    everything = np.vstack(list(points.values()))
    near("cabinet", [everything.min(0), everything.max(0)], [[-200, 0, -160], [200, 520, 160]], 1e-3)
    say("cabinet", "400 x 320 x 520 mm, on y = 0, door shut and looking to +Z")

    worst = max((bodies[a] ^ bodies[b]).volume() for a, b in combinations(STILL, 2))
    assert worst < TOUCH, worst
    say("carcass", f"{worst:.4f} mm3 shared at most by two of its six boards")

    # The hinges, from the file of the kit.
    _, nodes = read(REPO / "public" / spec["hinges"][0]["file"])
    hinge = {name: solid(name, q, f)[0] for name, (q, f) in nodes.items()}
    cups, arms = ([hinge[name].translate(np.array(h["positionM"]) * 1000) for h in spec["hinges"]] for name in ("Cup", "Arm"))
    near("hinges", [h["positionM"][1] for h in spec["hinges"]], [0.11, 0.41], 1e-9)
    for cup in cups:
        assert (cup ^ bodies["door"]).volume() < TOUCH, "the cup does not fit in its bore"

    joint = spec["doorJoint"]
    pivot, axis = np.array(joint["pivotM"]) * 1000, joint["axis"]
    shared = dict.fromkeys(("door / carcass", "door / arms", "cups / carcass", "arms / carcass", "cups / arms"), 0.0)

    def meet(name, one, others):
        shared[name] = max(shared[name], *((one ^ other).volume() for other in others))

    boards = [bodies[k] for k in STILL]
    for arm in arms:
        meet("arms / carcass", arm, boards)
    angles = np.arange(0, joint["maxDeg"] + 0.25, 0.5)
    for angle in angles:
        turn = about(pivot, axis, angle)
        leaf = bodies["door"].transform(turn)
        meet("door / carcass", leaf, boards)
        meet("door / arms", leaf, arms)
        for cup, arm in zip(cups, arms):
            meet("cups / carcass", cup.transform(turn), boards)
            meet("cups / arms", cup.transform(turn), [arm])
    for name in ("door / carcass", "door / arms", "cups / carcass", "arms / carcass"):
        assert shared[name] < TOUCH, (name, shared[name])
    say("collisions", f"{len(angles)} angles from 0 to {joint['maxDeg']:g} degrees: {shared['door / carcass']:.4f} mm3 between the door and the carcass, {shared['door / arms']:.4f} with the arms, {shared['cups / carcass']:.4f} between the cups and the carcass")

    # Between two angles too. From above, the door and the carcass are inside two convex outlines. In a step of the angle no
    # point of the door goes further than its distance from the axis times that step.
    door, case = hull(points["door"][:, [0, 2]]), hull(np.vstack([points[k] for k in STILL])[:, [0, 2]])
    centre, step = pivot[[0, 2]], 0.01
    reach = np.linalg.norm(door - centre, axis=1).max()

    def at(angle):
        c, s = np.cos(np.radians(angle)), np.sin(np.radians(angle))
        return (door - centre) @ np.array([[c, s], [-s, c]]) + centre

    near("the turn", at(90)[:, 1].max(), pivot[2] + (198 - pivot[0]), 1e-3)
    every = np.arange(0, joint["maxDeg"] + step / 2, step)
    gaps = np.array([gap(at(a), case) for a in every])
    sure = gaps.min() - reach * np.radians(step) / 2
    assert sure > 1, sure
    near("clearance", gaps.min(), joint["minClearanceMm"], 0.01)
    say("clearance", f"{gaps.min():.3f} mm at {every[gaps.argmin()]:.1f} degrees, and never under {sure:.3f} at any angle from 0 to {joint['maxDeg']:g}")
    beyond = next((a for a in np.arange(joint["maxDeg"], 270, 0.1) if gap(at(a), case) <= 0), None)
    say("beyond", f"the door first touches the cabinet at {beyond:.1f} degrees" if beyond else "the door touches nothing up to 270 degrees")
    side = at(90)[:, 0].min()
    say("at 90 degrees", f"the door is {-200 - side:.1f} mm wider than the cabinet on the left")

    # The same door about the pin of the hinge file, to show why the axis is not there.
    pin = np.array(spec["hinges"][0]["positionM"]) * 1000
    wrong = max(sum((bodies["door"].transform(about(pin, axis, a)) ^ b).volume() for b in boards) for a in range(0, 106, 5))
    assert wrong > 1000, "the check does not see a door that goes into the side"
    say("control", f"about the pin of the hinge file, the door would go {wrong / 1000:.1f} cm3 into the cabinet: this check sees it")
    away = np.linalg.norm((about(pivot, axis, joint["maxDeg"]) @ [*pin, 1]) - pin)
    near("pin", away, spec["hingeMotion"]["pinTravelMm"], 0.01)
    assert shared["cups / arms"] < 40, shared
    say("hinge files", f"on screen, the cup leaves the arm by {away:.1f} mm at {joint['maxDeg']:g} degrees, and brushes it on the way by {shared['cups / arms']:.1f} mm3 at most: the file has no links")

    handle = spec["handle"]
    _, nodes = read(files["door"])
    knob = nodes[handle["node"]][0]
    near("knob", [*(knob.min(0) + knob.max(0))[:2] / 2, knob[:, 2].max(), np.ptp(knob[:, 0])], [*np.array(handle["centerM"]) * 1000, handle["knobDiameterMm"]])
    say("handle", f"knob of {np.ptp(knob[:, 0]):.1f} mm, flush, {handle['distanceToAxisMm']:.0f} mm from the axis")
    say("khronos", f"glTF Validator {khronos['version']}: 0 errors, 0 warnings, 0 infos, 0 hints on 7 files")


if __name__ == "__main__":
    main(*(Path(a) for a in sys.argv[1:]))
