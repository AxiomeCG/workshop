"""Checks the files of `public/kit/hardware` as they are on disk: format, weight, size, closed solids, and collisions.

    python cad/kit/hardware/check_hardware.py [folder]

It needs Node and the package `gltf-validator`, in the folder `VALIDATOR` or in the `node_modules` of the repository.
"""
import json
import os
import subprocess
import sys
from itertools import combinations
from pathlib import Path

import manifold3d as m3
import numpy as np
import trimesh
from pygltflib import GLTF2
from scipy.spatial.transform import Rotation, Slerp

import common  # noqa: F401  first: it opens the folder of the kit
from build_hardware import OUT
from catalog import PARTS
from solid import rotation

REPO = Path(__file__).resolve().parents[3]
FILE_KB, TOTAL_KB = 80, 750
WOOD_KB = {"wood-wedge-key": 25, "drawbore-peg": 25}
# Metalness and roughness, as asked for each finish.
LOOKS = {"magnet-8x3": (0.98, 0.98, 0.12, 0.12), **dict.fromkeys(("cup-hinge-35", "drawer-slide-300", "wood-screw-4x40", "corner-bracket-30", "molly-anchor-m5", "lag-bolt-stud"), (0.92, 0.92, 0.22, 0.28))}
NOT_METAL = {"graphite"}  # the plastic cages of the balls
RED = {"fischer-duopower-8", "molly-setting-tool"}  # the only parts with some of the signal color
NODES = {
    "drawer-slide-300": ["OuterRail", "MiddleRail", "InnerRail"], "cup-hinge-35": ["Cup", "Arm"],
    "butt-hinge-40": ["FixedLeaf", "MovingLeaf"], "cam-lock-15": ["Cam", "Bolt"],
    "molly-anchor-m5": ["Collar", "NutCone", "Screw", *(f"Wing{end}{k}" for k in range(4) for end in ("Front", "Rear"))],
    "fischer-duopower-8": ["Sleeve", "Jaw0", "Jaw1", "Screw"], "molly-setting-tool": ["Jaws", "Handle", "PullRod", "Lever"]}
CLIPS = {"molly-anchor-m5": "Expand", "fischer-duopower-8": "Expand", "molly-setting-tool": "Squeeze"}
SPLIT_AT = -10  # the smooth part of the plug starts here, below its fins
KHRONOS = """
const [,, modules, ...files] = process.argv;
const validator = require(modules + '/gltf-validator');
(async () => {
  const found = [];
  for (const f of files) found.push((await validator.validateBytes(new Uint8Array(require('fs').readFileSync(f)), { maxIssues: 0 })).issues);
  console.log(JSON.stringify({ version: validator.version(), found }));
})();
"""


def say(what, text):
    print(f"{what:20} PASS  {text}")


def read(path):
    """{node: (points in mm, triangles)}, drawn from the origin of each node."""
    gltf = GLTF2().load(str(path))
    blob, found = gltf.binary_blob(), {}

    def values(index, kind, wide):
        a = gltf.accessors[index]
        view = gltf.bufferViews[a.bufferView]
        return np.frombuffer(blob, kind, a.count * wide, (view.byteOffset or 0) + (a.byteOffset or 0)).reshape(-1, wide)

    for node in gltf.nodes:
        assert not (node.scale or node.matrix), node.name
        assert path.stem in CLIPS or not (node.translation or node.rotation), node.name
        if node.mesh is None:
            continue
        points, faces, start = [], [], 0
        for one in gltf.meshes[node.mesh].primitives:
            p = values(one.attributes.POSITION, "<f4", 3).astype(float) * 1000
            faces.append(values(one.indices, "<u2", 1).reshape(-1, 3).astype(int) + start)
            points.append(p)
            start += len(p)
        found[node.name] = np.vstack(points), np.vstack(faces)
    return gltf, found


class Clip:
    """The nodes of a file at a time of its clip, as a player that follows the norm shows them. Millimeters."""

    def __init__(self, gltf):
        self.nodes, blob = gltf.nodes, gltf.binary_blob()
        self.above = {c: i for i, node in enumerate(gltf.nodes) for c in node.children}
        self.tracks, self.name, self.times = {}, None, np.array([0.0])

        def values(index):
            a = gltf.accessors[index]
            view, wide = gltf.bufferViews[a.bufferView], {"SCALAR": 1, "VEC3": 3, "VEC4": 4}[a.type]
            found = np.frombuffer(blob, {5126: "<f4", 5122: "<i2"}[a.componentType], a.count * wide, view.byteOffset + (a.byteOffset or 0)).reshape(-1, wide)
            return found / 32767 if a.componentType == 5122 else found.astype(float)

        for clip in gltf.animations:
            self.name = clip.name
            for channel in clip.channels:
                sampler = clip.samplers[channel.sampler]
                assert sampler.interpolation in (None, "LINEAR")
                times, keys = values(sampler.input)[:, 0], values(sampler.output)
                self.times = max(self.times, times, key=len)
                if channel.target.path == "rotation":
                    turn = Slerp(times, Rotation.from_quat(keys))
                    self.tracks[channel.target.node, "rotation"] = lambda t, turn=turn: turn(t)
                else:
                    self.tracks[channel.target.node, "translation"] = lambda t, times=times, keys=keys: np.array([np.interp(t, times, k) for k in keys.T])

    def at(self, t):
        """{node: 4 x 4 matrix}. Without a time, as the file stands."""
        found = {}

        def place(i):
            node, m = self.nodes[i], np.eye(4)
            shift, turn = node.translation or [0, 0, 0], Rotation.from_quat(node.rotation or [0, 0, 0, 1])
            if t is not None:
                shift = self.tracks.get((i, "translation"), lambda t: shift)(t)
                turn = self.tracks.get((i, "rotation"), lambda t: turn)(t)
            m[:3, :3], m[:3, 3] = turn.as_matrix(), np.array(shift) * 1000
            return place(self.above[i]) @ m if i in self.above else m

        for i, node in enumerate(self.nodes):
            found[node.name] = place(i)
        return found


def put(p, m):
    return p @ m[:3, :3].T + m[:3, 3]


def solid(name, p, f):
    """The closed bodies of a node, as one."""
    _, first, back = np.unique(np.round(p, 4), axis=0, return_index=True, return_inverse=True)
    mesh = trimesh.Trimesh(p[first], back.reshape(-1)[f], process=False)
    bodies = []
    for body in mesh.split(only_watertight=False, repair=False):
        assert body.is_watertight and body.is_winding_consistent and body.volume > 0, f"{name}: a body is open or inside out"
        one = m3.Manifold(m3.Mesh64(np.ascontiguousarray(body.vertices), np.ascontiguousarray(body.faces.astype(np.uint64))))
        assert one.status() == m3.Error.NoError, (name, one.status())
        bodies.append(one)
    return m3.Manifold.batch_boolean(bodies, m3.OpType.Add), len(bodies)


def moved(node, move, value):
    """The 3 x 4 matrix of a node at some travel, in millimeters."""
    m, axis = np.eye(4)[:3], np.array(move["axis"], float)
    amount = move["nodes"].get(node, 0) * value
    if move["motion"] == "slide":
        m[:, 3] = axis * amount * 1000
    else:
        m[:, :3] = rotation(axis, amount)
    return m


def near(what, found, wanted, slack=0.02):
    assert np.allclose(found, wanted, atol=slack), (what, np.round(found, 3), wanted)


def span(p, axis, keep=None):
    q = p if keep is None else p[keep]
    return float(np.ptp(q[:, axis]))


def radius(p, a, b):
    return np.hypot(p[:, a], p[:, b])


def check_sizes(p):
    """The sizes that matter on the bench, measured on the points of the files. `p[id][node]` are millimeters."""
    slide = p["drawer-slide-300"]
    near("slide, back face", slide["OuterRail"][:, 0].min(), 0)
    near("slide, rails", [[q[:, 2].min(), q[:, 2].max()] for q in slide.values()], [[-150, 150]] * 3)
    cup = p["cup-hinge-35"]["Cup"]
    bowl = cup[:, 2] > 6.01
    near("cup", [span(cup, 0, bowl), span(cup, 1, bowl), cup[:, 2].max() - 6], [35, 35, 12])
    for name, side in (("FixedLeaf", -1), ("MovingLeaf", 1)):
        leaf = p["butt-hinge-40"][name]
        far = leaf[np.abs(leaf[:, 2]) > 2.4]
        near(name, [span(far, 1), (far[:, 2] * side).min(), (far[:, 2] * side).max(), far[:, 1].max()], [1.5, 2.5, 15, 0])
        rim = lambda y: leaf[(np.abs(leaf[:, 1] - y) < 0.01) & (np.hypot(leaf[:, 0] - 12, leaf[:, 2] * side - 9) < 4)]
        near(f"{name}, holes", [span(rim(-1.5), 0), span(rim(0), 0)], [6, 3.2])
    cam, bolt = p["cam-lock-15"]["Cam"], p["cam-lock-15"]["Bolt"]
    near("cam", [span(cam, 0), span(cam, 1), span(cam, 2), cam[:, 1].max()], [15, 12, 15, 0])
    near("bolt", [span(bolt, 0), span(bolt, 1), span(bolt, 2)], [34, 8, 8])
    r = radius(bolt + [0, 8, 0], 1, 2)
    flange = bolt[r > 3.2][:, 0]
    near("flange", [flange.min(), flange.max(), 2 * r[bolt[:, 0] < 19.3].max(), 2 * r[bolt[:, 0] > 21.1].max()], [19.4, 21, 6, 6])
    top = cam[np.abs(cam[:, 1]) < 0.01]
    near("arrow", [top[(top[:, 0] > 6.6) & (np.abs(top[:, 2]) < 0.1)][:, 0].min(), span(top, 2, (np.abs(top[:, 0] - 5) < 0.01) & (np.abs(top[:, 2]) < 1.6))], [6.7, 3])
    screw = p["wood-screw-4x40"]["wood-screw-4x40"]
    near("screw", [2 * radius(screw, 0, 2).max(), 2 * radius(screw[screw[:, 1] < -10], 0, 2).max(), screw[:, 1].max(), screw[:, 1].min()], [8, 4, 0, -40])
    bracket = p["corner-bracket-30"]["corner-bracket-30"]
    near("bracket", [bracket[bracket[:, 0] > 29.9][:, 1].max(), bracket[:, :2].min()], [2.5, 0], 0.35)
    out = (bracket[:, 0] < 3.99) & (bracket[:, 1] < 3.99) & (np.abs(bracket[:, 2]) > 7.1)
    bend = np.hypot(bracket[out][:, 0] - 4, bracket[out][:, 1] - 4)
    near("bracket, bend", [bend.max(), bend.min()], [4, 1.5], 0.35)
    assert out.sum() >= 16, "the bend is round"
    for a, b in ((0, 1), (1, 0)):
        rim = bracket[np.abs(bracket[:, b]) < 0.01]
        rim = rim[np.hypot(rim[:, a] - 23, rim[:, 2]) < 4]
        near("bracket, hole", [span(rim, a), span(rim, 2), rim[:, 2].mean()], [4.4, 4.4, 0])
    insert = p["threaded-insert-m4"]["threaded-insert-m4"]
    r = radius(insert, 0, 2)
    near("insert", [2 * r.max(), 2 * r.min()], [6, 3.3])
    assert (np.abs(r - 2) < 0.01).sum() > 40, "the bore is 4 mm"
    ring = p["magnet-8x3"]["magnet-8x3"]
    near("magnet, chamfer", radius(ring[ring[:, 1] > 1.49], 0, 2).max(), 3.7)
    key = p["wood-wedge-key"]["wood-wedge-key"]
    lean = key[(key[:, 0] > 0) & (np.abs(np.abs(key[:, 1]) - 21.3) < 0.01) & (np.abs(key[:, 2]) < 4.3)]
    high, low = lean[lean[:, 1] > 0][:, 0].max(), lean[lean[:, 1] < 0][:, 0].max()
    near("key, taper", np.degrees(np.arctan2(high - low, 42.6)), 5)
    peg = p["drawbore-peg"]["drawbore-peg"]
    r = radius(peg, 0, 2)
    wide = [2 * r[np.abs(peg[:, 1] - y) < 0.01].max() for y in (20, -17, -24)]
    near("peg", wide, [10, 10 - 2 / np.cos(np.pi / 8), 10 - 6 / np.cos(np.pi / 8)])
    assert len(np.unique(np.round(np.arctan2(peg[:, 2], peg[:, 0]) / (np.pi / 4), 2) % 8)) == 8, "the peg has eight sides"
    say("features", "cup 35 x 12, leaves 1.5, cam 15 x 12, bolt 6 x 34 with a flange of 8, screw head 8 and thread 4, insert bore 4 and thread 3.3, chamfer 0.3 mm")
    say("wood", f"key {high + 7:.2f} to {low + 7:.2f} mm at 5 degrees, peg {' to '.join(f'{v:.2f}' for v in wide)} mm across its corners")


def shared(placed, others=None):
    """The largest volume that two bodies share, and which two."""
    pairs = combinations(placed.items(), 2) if others is None else ((a, b) for a in placed.items() for b in others.items())
    return max(((a ^ b).volume(), f"{i} and {j}") for (i, a), (j, b) in pairs)


def check_wall(p, clips, bodies):
    """The wall anchors and their pliers, all along their clips. A step is a tenth of a frame."""
    molly, clip = p["molly-anchor-m5"], clips["molly-anchor-m5"]
    r = radius(molly["Collar"], 0, 1)
    sleeve = r[(molly["Collar"][:, 2] < -3.3)]
    near("collar", [2 * r.max(), 2 * sleeve.max(), molly["Collar"][:, 2].min(), molly["Collar"][:, 2].max()], [15, 9.8, -13, 1])
    assert 2 * sleeve.max() < 10 and (r[(molly["Collar"][:, 2] < -0.01) & (r > 5.0)].min() > 5.5), "the sleeve and the claws fit a hole of 10 mm"
    near("nut", molly["NutCone"][:, 2].min(), -45)
    wings, highest, gap, last = [n for n in molly if n.startswith("Wing")], -99.0, 0.0, None
    one, two = (np.ptp(np.unique(molly[n][:, 2])) - 0.5 for n in ("WingFront0", "WingRear0"))
    for t in np.linspace(0, 1, 301):
        at = clip.at(t)
        every = np.vstack([put(molly[n], at[n]) for n in wings])
        highest = max(highest, every[:, 2].max())
        for k in range(4):
            knees = put(np.array([[0, -0.5, -one]]), at[f"WingFront{k}"]), put(np.array([[0, -0.5, two]]), at[f"WingRear{k}"])
            gap = max(gap, np.linalg.norm(knees[0] - knees[1]))
        last = every
    assert highest < -12.5, ("the wings cut into the board", highest)
    assert gap < 0.05, ("a knee comes apart", gap)
    start, pulled, end = (clip.at(t) for t in (0, 0.7, 1))
    travel = pulled["NutCone"][2, 3] - start["NutCone"][2, 3]
    spread = np.ptp(last[:, 0]), np.ptp(last[:, 1])
    near("travel of the nut", [travel, molly["NutCone"][:, 2].min() + end["NutCone"][2, 3]], [28, -17], 0.01)
    near("spread", spread, [36, 36], 0.05)
    near("wings against the board", last[:, 2].max(), -12.52, 0.01)
    head = molly["Screw"][radius(molly["Screw"], 0, 1) > 4.5][:, 2].min()
    near("head of the screw", [head, head + end["Screw"][2, 3]], [4, 1])
    say("molly, open", f"nut {travel:.2f} mm, {spread[0]:.2f} mm across, wings {-12.5 - last[:, 2].max():.2f} mm behind a board of 12.5, knees within {gap:.3f} mm")

    jaws, clip = p["fischer-duopower-8"], clips["fischer-duopower-8"]
    out = lambda t, n: np.abs(put(jaws[n][jaws[n][:, 2] < jaws[n][:, 2].min() + 0.01], clip.at(t)[n])[:, 1]).max()
    grown = [out(1, n) - out(0, n) for n in ("Jaw0", "Jaw1")]
    near("jaws of the plug", grown, [1.8, 1.8], 0.03)
    body = np.vstack([put(jaws[n], clip.at(0)[n]) for n in ("Sleeve", "Jaw0", "Jaw1")])
    near("plug", [body[:, 2].min(), body[:, 2].max(), 2 * radius(body[body[:, 2] < SPLIT_AT], 0, 1).max()], [-40, 0, 8])
    screw = jaws["Screw"][:, 2] + clip.at(1)["Screw"][2, 3]
    near("screw of the plug", [screw.min(), screw.max()], [-45, 3.2])
    say("plug, open", f"each jaw {grown[0]:.2f} mm out, point of the screw at {screw.min():.1f} mm")

    lag = p["lag-bolt-stud"]["lag-bolt-stud"]
    head, r = lag[lag[:, 2] > 1.7], radius(lag, 0, 1)
    flats = 2 * np.abs(head[:, 1]).max() if np.ptp(head[:, 0]) > np.ptp(head[:, 1]) else 2 * np.abs(head[:, 0]).max()
    near("lag", [flats, 2 * r[lag[:, 2] < -0.1].max(), lag[:, 2].min(), lag[:, 2].max(), 2 * r.max()], [10, 6, -70, 5.6, 18])
    say("lag screw", f"head {flats:.2f} mm across the flats, thread 6.00, washer 18.00 x 1.6")

    tool = clips["molly-setting-tool"]
    turn = np.degrees(Rotation.from_matrix(tool.at(1)["Lever"][:3, :3]).as_rotvec())
    stroke = tool.at(1)["PullRod"][2, 3] - tool.at(0)["PullRod"][2, 3]
    near("pliers", [*turn, stroke, p["molly-setting-tool"]["Jaws"][:, 2].min()], [28, 0, 0, 14, 0], 0.01)
    # The first squeeze, with the anchor in the pliers: the rod and the screw go together.
    clip, worst = clips["molly-anchor-m5"], (0.0, "")
    times = np.linspace(0, 0.7, 2001)
    slid = np.array([clip.at(t)["Screw"][2, 3] for t in times])
    for t in np.linspace(0, 1, 41):
        grip = tool.at(t)
        hold = clip.at(np.interp(grip["PullRod"][2, 3], slid, times))
        pair = [{n: one.transform(at[n][:3]) for n, one in bodies[id_].items()} for id_, at in (("molly-setting-tool", grip), ("molly-anchor-m5", hold))]
        worst = max(worst, shared(*pair))
    assert worst[0] < 0.01, ("the pliers cut into the anchor", worst)
    say("pliers", f"lever {turn[0]:.2f} degrees, rod {stroke:.2f} mm, {worst[0]:.3f} mm3 shared with the anchor during the first squeeze")


def check_nightstand():
    """The slide fills the gap beside the drawer of the demo."""
    parts = {one["id"]: one for one in json.loads((REPO / "public/demos/nightstand/assembly.json").read_text())["parts"]}
    side, drawer = parts["side-left"], parts["drawer-left"]
    size = lambda one: next(v["x"] for v in one.values() if isinstance(v, dict) and "x" in v)
    gap = (drawer["assembledCenterM"][0] - side["assembledCenterM"][0]) * 1000 - (size(side) + size(drawer)) / 2
    near("gap of the nightstand", gap, 12.5, 1e-3)
    say("nightstand", f"{gap:.2f} mm between the side and the drawer, as thick as the slide")


def main(folder=OUT):
    manifest = json.loads((folder / "manifest.json").read_text())
    entries = {one["id"]: one for one in manifest["assets"]}
    assert list(entries) == list(PARTS) and {q.name for q in folder.iterdir()} == {"manifest.json", *(f"{id_}.glb" for id_ in PARTS)}
    paths = [folder / one["file"] for one in entries.values()]

    modules = Path(os.environ.get("VALIDATOR", REPO / "node_modules")).resolve()
    answer = subprocess.run(["node", "-e", KHRONOS, "-", str(modules), *map(str, paths)], capture_output=True, text=True)
    assert answer.returncode == 0, answer.stderr
    khronos = json.loads(answer.stdout)
    assert len(khronos["found"]) == len(paths)

    total, points, clips, whole = 0, {}, {}, {}
    for (id_, entry), path, issues in zip(entries.items(), paths, khronos["found"]):
        assert all(issues[k] == 0 for k in ("numErrors", "numWarnings", "numInfos", "numHints")), (id_, issues)
        gltf, nodes = read(path)
        size = path.stat().st_size / 1000
        total += size
        assert size < WOOD_KB.get(id_, FILE_KB), (id_, size)
        for look in gltf.materials:
            pbr, (m0, m1, r0, r1) = look.pbrMetallicRoughness, LOOKS.get(id_, (0, 1, 0, 1))
            assert look.name in NOT_METAL or (m0 <= pbr.metallicFactor <= m1 and r0 <= pbr.roughnessFactor <= r1), (id_, look.name)
            assert look.name != "signal" or id_ in RED, (id_, "no paint")
        assert entry["license"] == "MIT" and "MIT" in gltf.asset.copyright and not gltf.extensionsUsed, id_
        clip = clips[id_] = Clip(gltf)
        rest = clip.at(None)
        p = np.vstack([put(q, rest[name]) for name, (q, _) in nodes.items()])
        near(id_, np.ptp(p, axis=0), entry["nominalMm"])
        near(id_, [p.min(0), p.max(0)], np.array([entry["boundsM"]["min"], entry["boundsM"]["max"]]) * 1000)
        assert list(nodes) == NODES.get(id_, [id_]), (id_, list(nodes))
        assert set(entry["stores"]) == {"FR", "US", "UK", "DE"} and all(s["unitPrice"] > 0 and s["label"] for s in entry["stores"].values()), id_
        points[id_] = {name: q for name, (q, _) in nodes.items()}
        bodies = {name: solid(f"{id_} {name}", q, f) for name, (q, f) in nodes.items()}
        text = " x ".join(f"{v:.2f}" for v in np.ptp(p, axis=0)) + f" mm, {size:.1f} kB, {sum(len(f) for _, f in nodes.values())} triangles, {sum(n for _, n in bodies.values())} closed bodies"
        whole[id_] = {name: body for name, (body, _) in bodies.items()}
        assert clip.name == CLIPS.get(id_) and [c["name"] for c in entry.get("clips", [])] == ([CLIPS[id_]] if id_ in CLIPS else []), id_
        if clip.name:
            assert entry["clips"][0]["seconds"] == clip.times[-1] == 1 and clip.times[0] == 0, id_
            assert set(entry["animatedNodes"]) == {gltf.nodes[i].name for i, _ in clip.tracks}, id_
            first = clip.at(0)
            assert all(np.allclose(rest[n], first[n], atol=0.002) for n in rest), (id_, "the clip does not start as the file stands")
            worst = max((*shared({n: b.transform(at[n][:3]) for n, b in whole[id_].items()}), float(t)) for t in np.linspace(0, 1, 151) for at in [clip.at(t)])
            assert worst[0] < 0.01, (id_, "nodes cut into each other", worst)
            text += f", {clip.name} {clip.times[-1]:.1f} s with {worst[0]:.3f} mm3 shared at most"
        move = entry["travel"]
        if move:
            assert entry["animatedNodes"] == list(move["nodes"]) and set(move["nodes"]) <= set(nodes), id_
            worst = 0.0
            for value in np.linspace(move["min"], move["max"], 37):
                placed = {name: body.transform(moved(name, move, value)) for name, (body, _) in bodies.items()}
                for a, b in combinations(placed, 2):
                    worst = max(worst, (placed[a] ^ placed[b]).volume())
            assert worst < 0.01, (id_, "nodes cut into each other", worst)
            text += f", {worst:.3f} mm3 shared at most from {move['min']} to {move['max']} {move['unit']}"
        say(id_, text)
    assert total < TOTAL_KB, total
    check_sizes(points)
    check_wall(points, clips, whole)
    # Where the moving leaf goes, as the manifest tells it.
    leaf, move = points["butt-hinge-40"]["MovingLeaf"], entries["butt-hinge-40"]["travel"]
    up, shut = (leaf @ moved("MovingLeaf", move, v)[:, :3].T for v in (90, 180))
    near("leaf", [up[:, 1].max(), shut[:, 2].min()], [15, -15])
    check_nightstand()
    say("khronos", f"glTF Validator {khronos['version']}: 0 errors, 0 warnings, 0 infos, 0 hints on {len(paths)} files")
    say("total", f"{total:.1f} kB, under {TOTAL_KB}")


if __name__ == "__main__":
    main(*(Path(a) for a in sys.argv[1:]))
