"""Writes the GLB files: a tree of nodes, one mesh per node, one primitive per material, and the animation clips.

Shapes come in millimeters and leave in meters, Y up. Nothing but core glTF 2.0: no extension, no texture.
"""
import json
import struct

import numpy as np

from solid import join

LICENSE = "MIT"


def _linear(color):
    c = np.array([int(color[i : i + 2], 16) for i in (1, 3, 5)]) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4).round(5).tolist()


# The palette of the two reference sheets. `smoke` is only for the dust box of the sander.
MATERIALS = {
    "shell": dict(color="#F1F2F4", roughness=0.42, metalness=0.05),
    "graphite": dict(color="#1E232D", roughness=0.72, metalness=0.08),
    "metal": dict(color="#C9CFD8", roughness=0.28, metalness=0.85),
    "signal": dict(color="#E10600", roughness=0.35, metalness=0.10),
    "smoke": dict(color="#4A4F5A", roughness=0.18, metalness=0.0, opacity=0.42),
}


class Node:
    """A place in the tree. `add` puts shapes in it, drawn from its own origin."""

    def __init__(self, name, at=(0, 0, 0), turn=None):
        self.name, self.at = name, np.asarray(at, float)
        self.turn = np.array([0, 0, 0, 1.0]) if turn is None else np.asarray(turn, float)
        self.children, self.shapes = [], {}
        self.twin = None

    def mirror(self, twin):
        """Shows the mesh of another node as in a mirror, left for right, without a second copy of its data."""
        child = self.node(f"{self.name}-shell")
        child.twin = twin
        return child

    def node(self, name, at=(0, 0, 0), turn=None):
        child = Node(name, at, turn)
        self.children.append(child)
        return child

    def add(self, material, *solids):
        if solids:
            self.shapes.setdefault(material, []).extend(solids)
        return self

    def walk(self):
        yield self
        for child in self.children:
            yield from child.walk()


class _Buffer:
    """The binary part: one view per kind of data."""

    def __init__(self):
        self.views, self.accessors = {}, []

    def put(self, view, array, kind, component, bounds=False, normalized=False):
        array = np.ascontiguousarray(array)
        chunks = self.views.setdefault(view, [])
        offset = sum(len(c) for c in chunks)
        data = array.tobytes()
        chunks.append(data + bytes(-len(data) % 4))
        accessor = dict(bufferView=view, byteOffset=offset, componentType=component, count=len(array), type=kind)
        if offset == 0:
            del accessor["byteOffset"]
        if normalized:
            accessor["normalized"] = True
        if bounds:
            flat = array.reshape(len(array), -1)
            accessor["min"], accessor["max"] = flat.min(0).tolist(), flat.max(0).tolist()
        self.accessors.append(accessor)
        return len(self.accessors) - 1

    def close(self):
        """Replaces the names of the views by numbers, and gives the views and the bytes."""
        extra = {"index": dict(target=34963), "position": dict(target=34962, byteStride=12), "normal": dict(target=34962, byteStride=12)}
        views, data, number = [], b"", {}
        for name, chunks in self.views.items():
            blob = b"".join(chunks)
            number[name] = len(views)
            views.append(dict(buffer=0, byteOffset=len(data), byteLength=len(blob), **extra.get(name, {})))
            data += blob
        for accessor in self.accessors:
            accessor["bufferView"] = number[accessor["bufferView"]]
        return views, data


def write_glb(path, root, clips=(), joints=(), name=None):
    """`clips` are dicts: name, times, rotations {node: (k, 4)}, translations {node: (k, 3)} in millimeters.

    `joints` are the bones, in order. They make a glTF skin, so that Three.js builds real `Bone` objects and Blender an
    armature. No mesh uses it: the shells are rigid children of their bones.
    """
    buffer = _Buffer()
    nodes, meshes, used, index, made = [], [], [], {}, {}
    tree = list(root.walk())
    for i, node in enumerate(tree):
        index[node.name] = i
    assert len(index) == len(tree), "Two nodes share a name."
    for node in tree:
        item = dict(name=node.name)
        if np.abs(node.at).max() > 1e-9:
            item["translation"] = (node.at / 1000).round(6).tolist()
        if np.abs(node.turn - [0, 0, 0, 1]).max() > 1e-9:
            item["rotation"] = (node.turn / np.linalg.norm(node.turn)).round(7).tolist()
        if node.children:
            item["children"] = [index[c.name] for c in node.children]
        primitives = []
        for material, solids in node.shapes.items():
            shape = join(*solids)
            if material not in used:
                used.append(material)
            wide = len(shape.p) > 65535
            primitives.append(dict(
                attributes=dict(
                    POSITION=buffer.put("position", (shape.p / 1000).astype("<f4"), "VEC3", 5126, bounds=True),
                    NORMAL=buffer.put("normal", shape.n.astype("<f4"), "VEC3", 5126)),
                indices=buffer.put("index", shape.f.reshape(-1).astype("<u4" if wide else "<u2"), "SCALAR", 5125 if wide else 5123),
                material=used.index(material)))
        if primitives:
            item["mesh"] = len(meshes)
            meshes.append(dict(name=node.name, primitives=primitives))
        if node.twin:
            item["mesh"], item["scale"] = made[node.twin.name], [-1, 1, 1]
        elif primitives:
            made[node.name] = item["mesh"]
        nodes.append(item)

    materials = []
    for key in used:
        look = MATERIALS[key]
        material = dict(name=key, pbrMetallicRoughness=dict(
            baseColorFactor=[*_linear(look["color"]), look.get("opacity", 1.0)], metallicFactor=look["metalness"], roughnessFactor=look["roughness"]))
        if "opacity" in look:
            material.update(alphaMode="BLEND", doubleSided=True)
        materials.append(material)

    animations = []
    for clip in clips:
        samplers, channels, inputs = [], [], {}

        def input_of(still):
            """The times of the frames, or only the first and the last for what does not move."""
            if still not in inputs:
                inputs[still] = buffer.put("time", np.asarray(clip["times"], "<f4")[[0, -1] if still else slice(None)], "SCALAR", 5126, bounds=True)
            return inputs[still]

        for kind, tracks in (("translation", clip.get("translations", {})), ("rotation", clip.get("rotations", {}))):
            for target, values in tracks.items():
                values = np.asarray(values, float)
                fixed = np.abs(values - values[0]).max() < 1e-6
                values = values[[0, -1]] if fixed else values
                if kind == "rotation":
                    values = values / np.linalg.norm(values, axis=1, keepdims=True)
                    for k in range(1, len(values)):
                        if values[k] @ values[k - 1] < 0:
                            values[k] = -values[k]
                    output = buffer.put("rotation", np.round(values * 32767).astype("<i2"), "VEC4", 5122, normalized=True)
                else:
                    output = buffer.put("translation", (values / 1000).astype("<f4"), "VEC3", 5126)
                channels.append(dict(sampler=len(samplers), target=dict(node=index[target], path=kind)))
                samplers.append(dict(input=input_of(bool(fixed)), output=output))
        animations.append(dict(name=clip["name"], samplers=samplers, channels=channels))

    document = dict(
        asset=dict(version="2.0", generator="Workshop kit, cad/kit/build.py", copyright="2026 Adam Naili, MIT"),
        scene=0, scenes=[dict(name=name or root.name, nodes=[0])], nodes=nodes, meshes=meshes, materials=materials)
    if animations:
        document["animations"] = animations
    if joints:
        world = world_matrices(root)
        inverse = np.array([np.linalg.inv(world[j]).T for j in joints])
        inverse[:, 3, :3] /= 1000
        document["skins"] = [dict(
            name=f"{root.name}-rig", skeleton=index[joints[0]], joints=[index[j] for j in joints],
            inverseBindMatrices=buffer.put("matrix", inverse.reshape(-1, 16).astype("<f4"), "MAT4", 5126))]
    views, data = buffer.close()
    document.update(accessors=buffer.accessors, bufferViews=views, buffers=[dict(byteLength=len(data))])
    text = json.dumps(document, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    blob = struct.pack("<4sII", b"glTF", 2, 20 + len(text) + 8 + len(data)) + struct.pack("<I4s", len(text), b"JSON") + text
    blob += struct.pack("<I4s", len(data), b"BIN\0") + data
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(blob)
    return len(blob)


def quat_matrix(q):
    x, y, z, w = q
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def world_matrices(root, pose=None):
    """The 4 x 4 matrix of every node, in millimeters. `pose` replaces rotations and places: {name: (turn, at)}."""
    found = {}

    def visit(node, above):
        turn, at = (pose or {}).get(node.name, (None, None))
        m = np.eye(4)
        m[:3, :3] = quat_matrix(node.turn if turn is None else turn)
        m[:3, 3] = node.at if at is None else at
        if node.twin:
            m[:3, 0] *= -1
        found[node.name] = above @ m
        for child in node.children:
            visit(child, found[node.name])

    visit(root, np.eye(4))
    return found
