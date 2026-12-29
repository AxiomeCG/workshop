"""Checks the files of `public/kit`, as they are on disk: size, frame, bones, clips, contacts and collisions.

    python cad/kit/check.py
"""
import json
from itertools import combinations

import manifold3d as m3
import numpy as np
import trimesh
from pygltflib import GLTF2

from build import KIT, MODULES
from figure import body, moves
from gltf import MATERIALS, _linear, quat_matrix
import hand

BUDGET_KB = {"workshop-dummy": 450, "workshop-hand": 250}
TOOL_KB, TOTAL_KB = 180, 2000
SIDES = ("Left", "Right")
BONES = {
    "Hips": None, "Spine": "Hips", "Spine1": "Spine", "Spine2": "Spine1", "Neck": "Spine2", "Head": "Neck",
    **{s + b: (s + p if p in ("Shoulder", "Arm", "ForeArm", "UpLeg", "Leg", "Foot") else p) for s in SIDES for b, p in (
        ("Shoulder", "Spine2"), ("Arm", "Shoulder"), ("ForeArm", "Arm"), ("Hand", "ForeArm"), ("UpLeg", "Hips"), ("Leg", "UpLeg"), ("Foot", "Leg"), ("ToeBase", "Foot"))}}
FINGERS = {f"{f}{k}": f"{f}{k - 1}" if k > 1 else "" for f in ("Thumb", "Index", "Middle", "Ring", "Pinky") for k in (1, 2, 3)}
CLIPS = {"workshop-dummy": ["Idle", "Sit", "Reach", "Push"], "workshop-hand": ["Open", "Grasp", "Pinch", "Push"]}
NODES = {
    "drill-driver": {"Chuck"}, "circular-saw": {"Blade"}, "miter-saw": {"Arm", "Blade"}, "orbital-sander": {"Pad"}, "jigsaw": {"Blade"}, "bar-clamp": {"MovingJaw"}}


class File:
    """A GLB, read back: its tree, its points and its clips. Meters."""

    def __init__(self, path):
        self.gltf = GLTF2().load(str(path))
        self.blob = self.gltf.binary_blob()
        self.nodes = {n.name: n for n in self.gltf.nodes}
        self.parent = {self.gltf.nodes[c].name: n.name for n in self.gltf.nodes for c in n.children or []}

    def read(self, index):
        a = self.gltf.accessors[index]
        view = self.gltf.bufferViews[a.bufferView]
        kind = {5126: "<f4", 5122: "<i2", 5123: "<u2", 5125: "<u4"}[a.componentType]
        data = np.frombuffer(self.blob, kind, a.count * {"SCALAR": 1, "VEC3": 3, "VEC4": 4, "MAT4": 16}[a.type], (view.byteOffset or 0) + (a.byteOffset or 0))
        data = data.reshape(a.count, -1).astype(float)
        return data / 32767 if a.normalized else data

    def points(self, name):
        node = self.nodes[name]
        return np.vstack([self.read(p.attributes.POSITION) for p in self.gltf.meshes[node.mesh].primitives])

    def clip(self, name):
        """Its times, and {(node, "rotation" or "translation"): values at those times}."""
        found = next(a for a in self.gltf.animations if a.name == name)
        times = max((self.read(s.input)[:, 0] for s in found.samplers), key=len)
        tracks = {}
        for c in found.channels:
            sampler = found.samplers[c.sampler]
            at, values = self.read(sampler.input)[:, 0], self.read(sampler.output)
            tracks[self.gltf.nodes[c.target.node].name, c.target.path] = np.column_stack([np.interp(times, at, v) for v in values.T])
        return times, tracks

    def world(self, tracks=None, frame=0):
        """The matrix of every node, at rest or on a frame of a clip."""
        found = {}

        def visit(index, above):
            node = self.gltf.nodes[index]
            turn = tracks[node.name, "rotation"][frame] if tracks and (node.name, "rotation") in tracks else node.rotation or [0, 0, 0, 1]
            at = tracks[node.name, "translation"][frame] if tracks and (node.name, "translation") in tracks else node.translation or [0, 0, 0]
            m = np.eye(4)
            m[:3, :3] = quat_matrix(np.asarray(turn) / np.linalg.norm(turn)) @ np.diag(node.scale or [1, 1, 1])
            m[:3, 3] = at
            found[node.name] = above @ m
            for child in node.children or []:
                visit(child, found[node.name])

        for index in self.gltf.scenes[self.gltf.scene].nodes:
            visit(index, np.eye(4))
        return found

    def placed(self, world, names=None):
        """The points of some nodes, or of all, where they are in the scene."""
        names = names or [n for n, node in self.nodes.items() if node.mesh is not None]
        return np.vstack([self.points(n) @ world[n][:3, :3].T + world[n][:3, 3] for n in names])


def say(what, text):
    print(f"{what:16} PASS  {text}")


def check_files(manifest, files):
    """Everything each file must be, whatever it shows."""
    total = 0
    for entry in manifest["assets"]:
        id_, file = entry["id"], files[entry["id"]]
        path = KIT / entry["file"]
        scene = trimesh.load(path)
        assert scene.geometry and np.isfinite(scene.bounds).all(), id_
        gltf, size = file.gltf, path.stat().st_size / 1000
        total += size
        assert gltf.asset.version == "2.0" and not gltf.extensionsUsed and not gltf.images, id_
        assert size < BUDGET_KB.get(id_, TOOL_KB), (id_, size)
        assert entry["license"] == "MIT" and "MIT" in gltf.asset.copyright, id_
        for material in gltf.materials:
            look, pbr = MATERIALS[material.name], material.pbrMetallicRoughness
            assert np.allclose(pbr.baseColorFactor[:3], _linear(look["color"]), atol=1e-4), (id_, material.name)
            assert (pbr.roughnessFactor, pbr.metallicFactor) == (look["roughness"], look["metalness"]), (id_, material.name)
        for mesh in gltf.meshes:
            for primitive in mesh.primitives:
                normals = np.linalg.norm(file.read(primitive.attributes.NORMAL), axis=1)
                assert np.abs(normals - 1).max() < 1e-3, (id_, mesh.name)
        box = file.placed(file.world())
        assert np.allclose([box.min(0), box.max(0)], [entry["boundsM"]["min"], entry["boundsM"]["max"]], atol=2e-4), id_
        # A second reader finds everything in the same place.
        assert np.allclose(scene.bounds, [box.min(0), box.max(0)], atol=2e-4), id_
        assert set(entry["animatedNodes"]) <= set(file.nodes) and entry["actionOrigin"]["pointM"] == [0, 0, 0], id_
        assert entry["animations"] == [a.name for a in gltf.animations] == CLIPS.get(id_, []), id_
        assert NODES.get(id_, set()) <= set(entry["animatedNodes"]), id_
    assert [e["id"] for e in manifest["assets"]] == list(MODULES) and total < TOTAL_KB
    assert {str(p.relative_to(KIT)) for p in KIT.rglob("*.glb") if p.relative_to(KIT).parts[0] != "hardware"} == {e["file"] for e in manifest["assets"]}
    say("files", f"{len(files)} GLB 2.0, no extension, {total:.0f} kB in all, palette of the sheets, manifest in step")


def check_tools(files):
    """Each tool acts at the origin, also once its nodes have moved."""
    def low(id_, node, turn=None):
        file = files[id_]
        world = file.world(turn, 0) if turn else file.world()
        p = file.placed(world, [node])
        return p[p[:, 1].argmin()], p

    tip, _ = low("drill-driver", "Bit")
    assert np.abs(tip).max() < 2e-4, tip
    tooth, blade = low("circular-saw", "Blade")
    assert abs(tooth[1]) < 2e-4 and abs(blade[:, 0].mean()) < 1e-3 and np.isclose(np.ptp(blade[:, 1]), 0.165, atol=5e-4), tooth
    down = {("Arm", "rotation"): np.array([[0, 0, 0, 1.0]])}
    tooth, blade = low("miter-saw", "Blade", down)
    assert abs(tooth[1]) < 5e-4 and abs(tooth[0]) < 5e-3 and np.isclose(np.ptp(blade[:, 1]), 0.216, atol=1e-3), tooth
    _, disc = low("orbital-sander", "Pad")
    assert abs(disc[:, 1].min()) < 1e-6 and np.allclose(disc[:, [0, 2]].min(0) + disc[:, [0, 2]].max(0), 0, atol=1e-3)
    # The blade ends on a flat: what counts is its corner on the line of the teeth.
    _, blade = low("jigsaw", "Blade")
    end = blade[blade[:, 1] < 2e-4]
    assert len(end) and np.allclose([blade[:, 1].min(), end[:, 0].max(), blade[:, 0].max()], 0, atol=2e-4), end
    clamp = files["bar-clamp"]
    world = clamp.world()
    fixed, moving = clamp.placed(world, ["FixedJaw"]), clamp.placed(world, ["MovingJaw"])
    # The pads are 40.6 mm high. The rail and its marks are lower.
    fixed, moving = (p[np.abs(p[:, 1]) < 0.0204] for p in (fixed, moving))
    assert np.allclose([fixed[:, 0].max(), moving[:, 0].min()], [-0.02, 0.02], atol=2e-4)
    say("tools", "bit, teeth, disc, tip and pads meet the wood at the origin")


def check_bones(file, prefix, parents, root):
    for bone, parent in parents.items():
        assert file.parent[prefix + bone] == (root if parent is None else prefix + parent), bone
    meshes = {n for n, node in file.nodes.items() if node.mesh is not None}
    assert all(file.nodes[n].skin is None for n in meshes)
    return meshes


def seams(file, name):
    """The largest step between the first and the last frame."""
    _, tracks = file.clip(name)
    return max(min(np.abs(v[0] - v[-1]).max(), np.abs(v[0] + v[-1]).max() if path == "rotation" else np.inf) for (_, path), v in tracks.items())


def speeds(times, turns):
    """How fast a bone turns between two frames, in degrees per second."""
    turns = turns / np.linalg.norm(turns, axis=1, keepdims=True)
    return np.degrees(2 * np.arccos(np.minimum(1, np.abs((turns[1:] * turns[:-1]).sum(1))))) / np.diff(times)


def angle(q):
    return float(np.degrees(2 * np.arccos(min(1.0, abs(q[3] / np.linalg.norm(q))))))


def check_dummy(file, entry):
    prefix = "mixamorig"
    meshes = check_bones(file, prefix, BONES, "workshop-dummy")
    assert meshes == {prefix + b + ("-shell" if b.startswith("Right") else "") for b in BONES}, "every shell is on its bone"
    box = file.placed(file.world())
    assert abs(np.ptp(box[:, 1]) - 1.75) < 5e-4 and abs(box[:, 1].min()) < 1e-4
    say("dummy", f"{np.ptp(box[:, 1]):.4f} m tall, soles at {box[:, 1].min() * 1000:+.3f} mm, {len(BONES)} Mixamo bones, one rigid shell each")
    for name, clip in entry["clips"].items():
        times, tracks = file.clip(name)
        assert len(tracks) == len(BONES) + 1 and np.isclose(times[-1], clip["durationS"], atol=2e-3), name
        lows = [file.placed(file.world(tracks, i))[:, 1].min() * 1000 for i in range(len(times))]
        assert -2 < min(lows) and max(lows) < 6, (name, min(lows), max(lows))
        assert (seams(file, name) < 1e-3) == clip["loop"], name
        fast = max(speeds(times, v).max() for (_, path), v in tracks.items() if path == "rotation")
        say(f"  {name}", f"{times[-1]:.2f} s, {'loops' if clip['loop'] else 'holds its end'}, lowest point {min(lows):+.1f} to {max(lows):+.1f} mm, fastest bone {fast:.0f} degrees/s")
    _, tracks = file.clip("Sit")
    end = file.world(tracks, -1)
    turns = {b: angle(tracks[prefix + b, "rotation"][-1]) for b in ("LeftLeg", "RightLeg")}
    straight = [end[prefix + b][:3, :3] for b in ("Hips", "LeftUpLeg")]
    hip = np.degrees(np.arccos(np.clip(straight[0][:, 1] @ straight[1][:, 1], -1, 1)))
    seat = file.placed(end, [prefix + "Hips"])[:, 1].min()
    thigh = file.points(prefix + "LeftUpLeg")
    thigh = thigh[thigh[:, 1] > -0.17] @ straight[1].T + end[prefix + "LeftUpLeg"][:3, 3]
    seat = min(seat, thigh[:, 1].min())
    assert all(abs(v - 90) < 0.1 for v in turns.values()) and abs(hip - 90) < 0.1 and abs(seat - 0.45) < 1e-3, (turns, hip, seat)
    say("  seated", f"hips {hip:.1f} degrees, knees {turns['LeftLeg']:.1f} degrees, on a seat at {seat:.4f} m")
    times, tracks = file.clip("Push")
    hands = ("LeftHand", "RightHand-shell")
    reach = np.array([[file.placed(file.world(tracks, i), [prefix + n])[:, 2].max() for n in hands] for i in range(len(times))])
    plane = entry["anchors"]["push"][2]
    held = (times > moves.STRUCK) & (times < moves.STRUCK + moves.PUSH["hold"])
    assert held.sum() > 3 and np.abs(reach[held] - plane).max() < 5e-4 and reach.max() < plane + 5e-4, reach.max()
    top = max(file.placed(file.world(tracks, int(np.argmax(held))), [prefix + n])[:, 1].max() for n in hands)
    assert top < 0.52, top
    say("  shove", f"both hands on the plane at {plane:.3f} m from {moves.STRUCK:.1f} s and never past it, {top:.2f} m high at most")


def check_hand(file, entry):
    prefix = "mixamorigRightHand"
    check_bones(file, prefix, {"": None, **FINGERS}, "workshop-hand")
    world = file.world()
    long = file.placed(world, [prefix + "Middle3"])[:, 2].max()
    assert abs(long - 0.185) < 2e-4 and np.abs(world[prefix][:3, 3]).max() < 1e-6
    thumb = world[prefix + "Thumb3"][:3, 3]
    assert thumb[0] > 0.05 and thumb[1] < -0.02, "a right hand, palm down"
    say("hand", f"{long * 1000:.1f} mm from the wrist, at the origin, to the tip of the middle finger, {len(FINGERS) + 1} Mixamo bones")
    for name, clip in entry["clips"].items():
        assert np.isclose(file.clip(name)[0][-1], clip["durationS"], atol=2e-3) and (seams(file, name) < 1e-3) == clip["loop"], name


# ------------------------------------------------------------------------------------------------------ collisions


def shells(root):
    """The white shells of each node as one closed solid, before what is hidden is dropped. Millimeters."""
    found = {}
    for node in root.walk():
        solids = [s for s in (node.twin or node).shapes.get("shell", [])]
        if solids:
            found[node.name] = m3.Manifold.batch_boolean([s._manifold() for s in solids], m3.OpType.Add)
    return found


def overlaps(file, name, solids):
    """The largest volume shared by two shells during a clip, in cm3: {(a, b): volume}."""
    times, tracks = file.clip(name)
    worst = {}
    for i in range(len(times)):
        world, placed = file.world(tracks, i), {}
        for node, solid in solids.items():
            m = world[node].copy()
            m[:3, 3] *= 1000
            placed[node] = (solid.transform(m[:3]))
        boxes = {n: np.array(s.bounding_box()).reshape(2, 3) for n, s in placed.items()}
        for a, b in combinations(placed, 2):
            if (boxes[a][0] < boxes[b][1]).all() and (boxes[b][0] < boxes[a][1]).all():
                shared = (placed[a] ^ placed[b]).volume() / 1000
                if shared > worst.get((a, b), 0):
                    worst[a, b] = shared
    return worst


def check_collisions(files):
    solids = shells(body.build())
    groin = lambda pair: any("Hips" in n for n in pair) and any("UpLeg" in n for n in pair)
    for name in CLIPS["workshop-dummy"]:
        found = overlaps(files["workshop-dummy"], name, solids)
        fold = max((v for pair, v in found.items() if groin(pair)), default=0)
        (pair, most) = max(((p, v) for p, v in found.items() if not groin(p)), key=lambda q: q[1], default=(("-", "-"), 0))
        assert most < 25 and fold < 750, (name, pair, most, fold)
        names = " and ".join(n.removeprefix("mixamorig").removesuffix("-shell") for n in pair)
        say(f"  {name}", f"shells share {most:.1f} cm3 at most ({names}); at the groin the thigh goes {fold:.0f} cm3 into the pelvis")
    # The ball of the thumb is set into the edge of the palm, at rest too.
    solids = shells(hand.build())
    for name in CLIPS["workshop-hand"]:
        found = overlaps(files["workshop-hand"], name, solids)
        root = max((v for pair, v in found.items() if any(n.endswith("Thumb1") for n in pair)), default=0)
        most = max((v for pair, v in found.items() if not any(n.endswith("Thumb1") for n in pair)), default=0)
        assert most < 0.1 and root < 3, (name, most, root)
        say(f"  {name}", f"fingers share {most:.2f} cm3 at most, and the ball of the thumb is {root:.1f} cm3 into the palm")
    file = files["workshop-hand"]
    for name, anchor, radius in (("Grasp", hand.GRASP, hand.GRASP["radius"]), ("Pinch", hand.PINCH, hand.PINCH["radius"])):
        times, tracks = file.clip(name)
        world = file.world(tracks, len(times) - 1)
        at = anchor["centre"] if len(anchor["centre"]) == 3 else (0, *anchor["centre"])
        held = m3.Manifold.cylinder(40, radius, radius, 64, True).rotate([0, 90, 0]).translate(at)
        near = {}
        for node, solid in solids.items():
            m = world[node].copy()
            m[:3, 3] *= 1000
            placed = solid.transform(m[:3])
            assert (placed ^ held).volume() < 20, (name, node)
            near[node] = placed.min_gap(held, 40)
        touching = sorted(n.removeprefix("mixamorigRightHand") or "palm" for n, gap in near.items() if gap < 1)
        say(f"  {name}", f"holds a round of {2 * radius:.0f} mm without going in: {', '.join(touching)} within 1 mm")


def main():
    manifest = json.loads((KIT / "manifest.json").read_text())
    files = {entry["id"]: File(KIT / entry["file"]) for entry in manifest["assets"]}
    entries = {entry["id"]: entry for entry in manifest["assets"]}
    check_files(manifest, files)
    check_tools(files)
    check_dummy(files["workshop-dummy"], entries["workshop-dummy"])
    check_hand(files["workshop-hand"], entries["workshop-hand"])
    check_collisions(files)


if __name__ == "__main__":
    main()
