"""Hangs every shell of the figure on its bone. `build.py` asks this module for `build`, `clips`, `JOINTS` and `ABOUT`."""
import numpy as np

import hand
from figure import limbs, moves, torso
from figure.moves import anchors, clips
from figure.rig import BONES, HIPS_AT, JOINTS, PREFIX, rest
from gltf import Node
from solid import rotation


def shapes():
    """{bone: {material: solids}}, each drawn from its bone, in the T-pose."""
    parts = {}

    def put(bone, found, place=lambda s: s):
        for material, solids in found.items():
            parts.setdefault(bone, {}).setdefault(material, []).extend(place(s) for s in solids)

    for bone, found in {"Head": torso.head(), "Neck": torso.neck(), "Spine2": torso.chest(), "Hips": torso.pelvis()}.items():
        put(bone, found, lambda s, at=BONES[bone][1]: s.move(*-at))
    for bone, found in torso.belly().items():
        put(bone, found, lambda s, at=BONES[bone][1]: s.move(*-at))
    # An arm is drawn hanging: a quarter turn puts it in the T. The right side is the left one in a mirror.
    raised = rotation("z", 90)
    for bone, found in {"Arm": limbs.arm(), "ForeArm": limbs.forearm()}.items():
        put("Left" + bone, found, lambda s: s.matrix(raised))
    for bone, found in {"UpLeg": limbs.thigh(), "Leg": limbs.shin(), **limbs.foot()}.items():
        put("Left" + bone, found, lambda s, at=BONES["LeftFoot"][1] - BONES["LeftToeBase"][1] if bone == "ToeBase" else np.zeros(3): s.move(*at))
    put("LeftShoulder", limbs.shoulder(), lambda s: s.move(*(BONES["LeftArm"][1] - BONES["LeftShoulder"][1])))
    # The hand of the kit is a right one.
    put("LeftHand", hand.baked(), lambda s: s.mirror("x"))
    return parts


def build():
    root, nodes, parts, turns = Node("workshop-dummy"), {}, shapes(), rest()
    for bone, (parent, place) in BONES.items():
        above = root if parent is None else nodes[parent]
        at = HIPS_AT if parent is None else place - BONES[parent][1]
        nodes[bone] = above.node(PREFIX + bone, at, turns[bone])
        for material, solids in parts.get(bone, {}).items():
            nodes[bone].add(material, *solids)
        if bone.startswith("Right"):
            nodes[bone].mirror(nodes["Left" + bone[5:]])
    return root


ABOUT = dict(name="Dummy", origin="On the floor, between the feet. It is 1.75 m tall and looks to +Z", clips=moves.CLIPS, anchors=anchors)
