"""Nodes that show the same shape use one mesh: four wings weigh as much as one."""
import json
import struct

WIDTH = {"SCALAR": 1, "VEC3": 3, "VEC4": 4, "MAT4": 16}
BYTES = {5122: 2, 5123: 2, 5125: 4, 5126: 4}


def share_meshes(path):
    """Rewrites a GLB of `gltf.write_glb` without the copies. Returns its size."""
    raw = path.read_bytes()
    length = struct.unpack_from("<I", raw, 12)[0]
    doc, blob = json.loads(raw[20 : 20 + length]), raw[28 + length :]

    def data(index):
        one = doc["accessors"][index]
        start = doc["bufferViews"][one["bufferView"]]["byteOffset"] + one.get("byteOffset", 0)
        return blob[start : start + one["count"] * WIDTH[one["type"]] * BYTES[one["componentType"]]]

    first, kept, place = {}, [], {}
    for i, mesh in enumerate(doc["meshes"]):
        key = tuple((p["material"], data(p["indices"]), *(data(v) for v in p["attributes"].values())) for p in mesh["primitives"])
        if key not in first:
            first[key] = len(kept)
            kept.append(mesh)
        place[i] = first[key]
    if len(kept) == len(doc["meshes"]):
        return len(raw)
    doc["meshes"] = kept
    for node in doc["nodes"]:
        if "mesh" in node:
            node["mesh"] = place[node["mesh"]]

    # What is still in use, view by view, in the same order.
    used = {v for mesh in kept for p in mesh["primitives"] for v in (p["indices"], *p["attributes"].values())}
    used |= {v for clip in doc.get("animations", []) for s in clip["samplers"] for v in (s["input"], s["output"])}
    chunks, number, accessors = [b""] * len(doc["bufferViews"]), {}, []
    seen = {}
    for i, one in enumerate(doc["accessors"]):
        if i not in used:
            continue
        piece, view = data(i), one["bufferView"]
        # Wings that move alike also share their keys.
        number[i] = seen.setdefault((view, one["type"], piece), len(accessors))
        if number[i] < len(accessors):
            continue
        one.pop("byteOffset", None)
        if chunks[view]:
            one["byteOffset"] = len(chunks[view])
        chunks[view] += piece + bytes(-len(piece) % 4)
        accessors.append(one)
    for mesh in kept:
        for p in mesh["primitives"]:
            p["indices"], p["attributes"] = number[p["indices"]], {k: number[v] for k, v in p["attributes"].items()}
    for clip in doc.get("animations", []):
        for s in clip["samplers"]:
            s["input"], s["output"] = number[s["input"]], number[s["output"]]
    start = 0
    for view, chunk in zip(doc["bufferViews"], chunks):
        view["byteOffset"], view["byteLength"] = start, len(chunk)
        start += len(chunk)
    doc["accessors"], doc["buffers"], new = accessors, [dict(byteLength=start)], b"".join(chunks)
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    path.write_bytes(struct.pack("<4sIIII", b"glTF", 2, 28 + len(text) + len(new), len(text), 0x4E4F534A) + text + struct.pack("<II", len(new), 0x004E4942) + new)
    return path.stat().st_size
