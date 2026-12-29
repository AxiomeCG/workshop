"""Builds the wall cabinet: seven GLB files in `public/demos/cabinet/parts` and `geometry-spec.json` next to them.

    python cad/cabinet/build_cabinet.py
    python cad/cabinet/check_cabinet.py        must print PASS on every line
    python cad/cabinet/sheet_cabinet.py        docs/cabinet-preview.png

Same packages as the kit, see `cad/kit/README.md`. Sizes are in millimeters here, and leave in meters, +Y up. The cabinet
stands on y = 0, its middle is on x = 0 and z = 0, and its door looks to +Z.
"""
import json
import sys
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(REPO / "cad/kit"), str(REPO / "cad/kit/hardware")]

import common  # noqa: E402,F401  the finishes of the hardware
from gltf import MATERIALS, Node, write_glb  # noqa: E402
from moving import CUP_DEPTH, CUP_DIAMETER, CUP_X, DOOR_Z, PANEL_X  # noqa: E402
from solid import C, box, cut, lathe  # noqa: E402

OUT = REPO / "public/demos/cabinet"

WIDTH, DEPTH, HEIGHT = 400.0, 320.0, 520.0  # all in, door shut
PLY, BACK = 18.0, 6.0
DOOR_WIDTH, DOOR_HEIGHT = 396.0, 516.0
DOOR_CHAMFER = 1.0
DOOR_GAP = 2.0  # between the door and the front edges, for the ears of the hinges (1.2 mm)
SHELF_SETBACK = 10.0

# The axis of the door, in its left edge: at half its thickness, and this far from its left face.
PIVOT_INSET = 4.0
OPEN_DEG = 105.0

HINGE_Y = (110.0, 410.0)
CUP_BORE, CUP_BORE_DEPTH = CUP_DIAMETER + 0.2, CUP_DEPTH + 0.5
EAR_X, EAR_Y = CUP_X + 6.0, 24.0  # screws of the cup, from the origin of the hinge
PLATE_Z, PLATE_Y = -38.0, 16.0  # screws of the plate on the side
EAR_PILOT, PLATE_PILOT = (2.5, 11.0), (5.0, 12.0)  # diameter, depth

HANDLE_FROM_EDGE, HANDLE_Y = 48.0, 110.0
DISH_DIAMETER, DISH_DEPTH = 64.0, 11.0
KNOB_DIAMETER, KNOB_NECK = 22.5, 13.0  # the hand of the kit pinches 22.5 mm

LEFT, RIGHT = -WIDTH / 2, WIDTH / 2
REAR, DOOR_FRONT = -DEPTH / 2, DEPTH / 2
DOOR_BACK = DOOR_FRONT - PLY
FRONT = DOOR_BACK - DOOR_GAP  # front edges of the carcass
DOOR_LEFT, DOOR_RIGHT = -DOOR_WIDTH / 2, DOOR_WIDTH / 2
INNER = WIDTH - 2 * PLY
PIVOT = np.array([DOOR_LEFT + PIVOT_INSET, HEIGHT / 2, (DOOR_BACK + DOOR_FRONT) / 2])
HINGE_X, HINGE_Z = LEFT + PLY - PANEL_X, DOOR_BACK - DOOR_Z
HANDLE_X = DOOR_RIGHT - HANDLE_FROM_EDGE

DENSITY = {"birch-ply-18": 680, "birch-ply-6": 680, "oak-solid": 720}
MATERIALS.update({
    "birch-ply-18": dict(color="#DEBE8C", roughness=0.62, metalness=0.0),
    "birch-ply-6": dict(color="#D4B280", roughness=0.62, metalness=0.0),
    "oak-solid": dict(color="#A67646", roughness=0.55, metalness=0.0),
})


def block(x, y, z, edge=()):
    """A board between two places on each axis."""
    return box(x[1] - x[0], y[1] - y[0], z[1] - z[0], edge, x=sum(x) / 2, y=sum(y) / 2, z=sum(z) / 2)


def drill(size, depth, axis, n=24):
    """A blind hole from the origin towards +Z or -X, with its mouth 1 mm out of the wood."""
    hole = lathe([(0, -1), (size / 2, -1), (size / 2, depth), (0, depth)], n)
    return hole.turn("x", 90) if axis == "+z" else hole.turn("z", 90)


def side_left():
    pilots = [drill(*PLATE_PILOT, "-x").move(LEFT + PLY, y + v, HINGE_Z + PLATE_Z) for y in HINGE_Y for v in (-PLATE_Y, PLATE_Y)]
    return cut(block((LEFT, LEFT + PLY), (0, HEIGHT), (REAR, FRONT)), *pilots)


def door():
    """A plain board: two cups and their pilots behind, a turned dish in front."""
    board = block((DOOR_LEFT, DOOR_RIGHT), ((HEIGHT - DOOR_HEIGHT) / 2, (HEIGHT + DOOR_HEIGHT) / 2), (DOOR_BACK, DOOR_FRONT), C(DOOR_CHAMFER))
    tools = []
    for y in HINGE_Y:
        tools.append(drill(CUP_BORE, CUP_BORE_DEPTH, "+z", 64).move(HINGE_X + CUP_X, y, DOOR_BACK))
        tools += [drill(*EAR_PILOT, "+z", 16).move(HINGE_X + EAR_X, y + v, DOOR_BACK) for v in (-EAR_Y, EAR_Y)]
    r, d = DISH_DIAMETER / 2, DISH_DEPTH
    dish = lathe([(0, -d), (r - 5, -d), (r - 1, -d + 4), (r - 1, -1), (r, 0), (r, 1), (0, 1)], 72)
    return cut(board, *tools, dish.turn("x", 90).move(HANDLE_X, HANDLE_Y, DOOR_FRONT))


def knob():
    """Turned oak, in the dish and flush with the door: nothing sticks out of the 18 mm."""
    r, n, d = KNOB_DIAMETER / 2, KNOB_NECK / 2, DISH_DEPTH
    profile = [(0, -d), (n + 1, -d), (n, -d + 1), (n, -6.2), (r - 0.6, -4.2), (r, -3.6), (r, -1.2), (r - 1.2, 0), (0, 0)]
    return lathe(profile, 48).turn("x", 90).move(HANDLE_X, HANDLE_Y, DOOR_FRONT)


def parts():
    """id: (name, [(node, material, solid)]). The first node carries the name of the file."""
    x, z = (LEFT + PLY, RIGHT - PLY), (REAR, FRONT)
    inside = (REAR + BACK, FRONT - SHELF_SETBACK)
    middle = (HEIGHT / 2 - PLY / 2, HEIGHT / 2 + PLY / 2)
    ply = "birch-ply-18"
    return {
        "bottom-panel": ("Bottom panel", [("bottom-panel", ply, block(x, (0, PLY), z))]),
        "top-panel": ("Top panel", [("top-panel", ply, block(x, (HEIGHT - PLY, HEIGHT), z))]),
        "side-left": ("Left side", [("side-left", ply, side_left())]),
        "side-right": ("Right side", [("side-right", ply, block((RIGHT - PLY, RIGHT), (0, HEIGHT), z))]),
        "shelf": ("Middle shelf", [("shelf", ply, block(x, middle, inside))]),
        "back-panel": ("Back panel", [("back-panel", "birch-ply-6", block(x, (PLY, HEIGHT - PLY), (REAR, REAR + BACK)))]),
        "door": ("Door", [("door", ply, door()), ("DoorKnob", "oak-solid", knob())]),
    }


def meters(v, digits=5):
    return (np.round(np.asarray(v, float) / 1000, digits) + 0.0).tolist()


def clearance():
    """Between the turning door and the front edges. A corner gets no lower than its distance from the axis allows."""
    a, b, c = PIVOT_INSET, PLY / 2, DOOR_CHAMFER
    return PIVOT[2] - FRONT - max(np.hypot(a, b - c), np.hypot(a - c, b))


def main(out=OUT):
    listed = []
    for id_, (name, bodies) in parts().items():
        root = Node(bodies[0][0]).add(*bodies[0][1:])
        for node, material, solid in bodies[1:]:
            root.node(node).add(material, solid)
        size = write_glb(out / f"parts/{id_}.glb", root)
        p = np.vstack([s.p for *_, s in bodies])
        low, high = p.min(0), p.max(0)
        listed.append(dict(
            id=id_, name=name, group="door" if id_ == "door" else "carcass", materialId=bodies[0][1], file=f"parts/{id_}.glb",
            nodes={node: material for node, material, _ in bodies}, dimensionsMm=dict(zip("xyz", (high - low).round(2).tolist())),
            boundsM=dict(min=meters(low), max=meters(high)), assembledCenterM=meters((low + high) / 2),
            volumeCm3=round(sum(s.volume for *_, s in bodies) / 1000, 3),
            massKg=round(sum(s.volume * 1e-9 * DENSITY[m] for _, m, s in bodies), 4)))
        print(f"{id_:14} {size / 1000:6.1f} kB")

    pin = np.array([HINGE_X, 0, HINGE_Z]) - [PIVOT[0], 0, PIVOT[2]]
    spec = dict(
        id="cabinet", name="Wall Cabinet", version=1, license="MIT", copyright="2026 Adam Naili",
        units=dict(mesh="meters-yup", dimensions="mm"),
        frame="Every file is in the frame of the assembled cabinet, door shut: no part has a place of its own. The bottom is at y = 0, x = 0 and z = 0 are in the middle, the door looks to +Z.",
        boundsMm=dict(width=WIDTH, depth=DEPTH, height=HEIGHT), boundsM=dict(min=meters([LEFT, 0, REAR]), max=meters([RIGHT, HEIGHT, DOOR_FRONT])),
        materials={k: dict(color=MATERIALS[k]["color"], roughness=MATERIALS[k]["roughness"], metalness=0, densityKgM3=d) for k, d in DENSITY.items()},
        parts=listed,
        doorJoint=dict(
            id="door-hinge", name="Door hinge", type="revolute", partIds=["door"], axis=[0, -1, 0], pivotM=meters(PIVOT), minDeg=0, maxDeg=OPEN_DEG, defaultDeg=0,
            minClearanceMm=round(float(clearance()), 3),
            note="A positive angle opens the door towards +Z, by the right-hand rule about `axis`. In Three.js, with the door in a group at `pivotM`: rotation.y = -angle. The axis is in the left edge of the door, 4 mm from its left face and at half its thickness."),
        hinges=[dict(
            id=f"hinge-{place}", kind="cup-hinge-35", file="kit/hardware/cup-hinge-35.glb", positionM=meters([HINGE_X, y, HINGE_Z]), rotationDeg=[0, 0, 0], mirrorX=False,
            attach=dict(Cup="door", Arm="side-left"), cupCenterM=meters([HINGE_X + CUP_X, y, DOOR_BACK]),
            cupBoreMm=dict(diameter=CUP_BORE, depth=CUP_BORE_DEPTH), cupScrewsM=[meters([HINGE_X + EAR_X, y + v, DOOR_BACK]) for v in (-EAR_Y, EAR_Y)],
            plateScrewsM=[meters([LEFT + PLY, y + v, HINGE_Z + PLATE_Z]) for v in (-PLATE_Y, PLATE_Y)]) for place, y in zip(("bottom", "top"), HINGE_Y)],
        hingeMotion=dict(
            cup="Goes with the door, about `doorJoint.pivotM`.", arm="Stays on the side of the cabinet: no motion at all.",
            pinOffsetMm=dict(x=round(float(pin[0]), 3), z=round(float(pin[2]), 3)),
            pinTravelMm=round(float(2 * np.hypot(pin[0], pin[2]) * np.sin(np.radians(OPEN_DEG / 2))), 2),
            note="The pin of the file is not the axis of the door: about that pin the door would cut into the side. A real hinge has links that carry the cup from one to the other, and the file has none. So the cup leaves the arm as the door opens, by `pinTravelMm` when it is wide open. Do not turn `Arm` back about its pin here: its plate would leave the side."),
        handle=dict(
            type="oak knob in a milled dish", partId="door", node="DoorKnob", centerM=meters([HANDLE_X, HANDLE_Y, DOOR_FRONT]), normal=[0, 0, 1],
            knobDiameterMm=KNOB_DIAMETER, dishDiameterMm=DISH_DIAMETER, dishDepthMm=DISH_DEPTH, distanceToAxisMm=round(float(HANDLE_X - PIVOT[0]), 3),
            note="With the door shut. It turns with the door. The knob is flush with the front."))
    (out / "geometry-spec.json").write_text(json.dumps(spec, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"axis of the door {spec['doorJoint']['pivotM']} m, {clearance():.3f} mm clear of the front edges")


if __name__ == "__main__":
    main(*(Path(a) for a in sys.argv[1:]))
