"""The hand: a right hand, 185 mm from the centre of the wrist to the tip of the middle finger.

It is drawn with x to the thumb, y to the back of the hand and z along the fingers. The bones use the axes of a raw
Mixamo rig instead: with the arms out in a T, every bone is aligned with the world, so the fingers of a right hand run
along -X. `TO_RIG` goes from one to the other, and the root node of the file turns the hand back to +Z.
"""
import numpy as np

from anim import axis_angle, pose_clip, turn_quat
from gltf import Node, quat_matrix
from solid import R, bulge, curve, ease, lathe, loft, outline, slab, union, unit
from tools.common import onto, seam

TO_RIG = np.array([[0.0, 0, -1], [0, 1, 0], [1, 0, 0]])
PREFIX = "mixamorigRightHand"

# Knuckle (x, y, z), the three lengths, widths at each joint and at the tip, fan in degrees.
FINGERS = {
    "Index": ((32.8, 2.0, 91.5), (35.0, 27.0, 21.0), (19.2, 17.6, 15.8), 4.0),
    "Middle": ((10.8, 2.0, 96.0), (37.0, 29.4, 22.6), (19.4, 17.8, 16.0), 0.0),
    "Ring": ((-11.0, 2.0, 94.0), (35.0, 27.4, 21.2), (18.2, 16.8, 15.2), -3.0),
    "Pinky": ((-31.0, 1.0, 88.5), (28.6, 21.8, 18.0), (15.8, 14.6, 13.2), -7.0),
}
THUMB = [np.array(q, float) for q in ((21, -9, 17), (48, -19, 49), (62, -28.5, 76), (74.5, -37, 100))]
THUMB_WIDTHS = (20.5, 18.6, 17.4)


def flat(shape):
    """From a drawing in (x, z) with its height along w, to the hand."""
    return shape.matrix(np.array([[1.0, 0, 0], [0, 0, 1], [0, 1, 0]]))


def frame(along, back):
    """Axes of a finger as columns: the axis it bends about, its back, its length."""
    z = unit(np.asarray(along, float))
    y = unit(np.asarray(back, float) - (np.asarray(back, float) @ z) * z)
    return np.stack([np.cross(y, z), y, z], 1)


def phalanx(length, w0, w1, sides, rows, tip=False):
    """A shell between two joints. Under the finger it stops earlier, to leave room for the bend."""
    near = lambda u: 4.6 + 1.7 * (1 - np.sin(u))
    height = 0.93

    def place(u, s):
        x, y = bulge(u, 2.5)
        y = np.where(y < 0, y * 0.94, y)
        if tip:
            t = near(u) + (length - near(u)) * s
            k = np.clip((t - length * 0.40) / (length * 0.60), 0, 1)
            shrink = (1 - k**2.6) ** (1 / 2.3)
            w = w0 + (w1 - w0) * t / length
            return np.stack([x * w / 2 * shrink, y * w / 2 * height * shrink - 1.6 * k**2, t], -1)
        t = near(u) + (length - 2 * near(u)) * s
        w = w0 + (w1 - w0) * ease(t / length, 0.0, 1.0)
        return np.stack([x * w / 2, y * w / 2 * height, t], -1)

    if tip:
        return loft(place, sides, [0, 0.4, 0.62, 0.78, 0.89, 0.96, 1.0] if rows > 2 else [0, 0.6, 0.9, 1.0], ((0.9,), ()))
    return loft(place, sides, rows, ((0.9,), (0.9,)))


def joint(width, radius, sides, dots=True):
    """A drum across the finger, with a red dot on each end."""
    half = width / 2
    drum = lathe([(0, -half), (radius * 0.8, -half), (radius, -half + 1.2), (radius, half - 1.2), (radius * 0.8, half), (0, half)], sides).turn("z", -90)
    dot = lathe([(0, 0), (radius * 0.36, 0), (radius * 0.36, 0.5), (0, 0.5)], 8).turn("z", -90)
    return drum, [dot.move(half, 0, 0), dot.mirror("x").move(-half, 0, 0)] if dots else []


def palm(fine):
    """Shells and core of the palm: {material: solids}, around the wrist."""
    step = 24 if fine else 45
    # In front, the shell stops 8 mm before each knuckle, so that the fingers have room to turn.
    back = outline([
        (-25, 9, 3), (-14, 12.5, 14), (0, 13.6, 20), (16, 11.5, 14), (27, 6, 3), (32, 24, 30), (36, 45, 30), (43.5, 66, 20), (43.8, 83.5, 4), (23.2, 83.5, 1.5), (21.6, 88, 1.5),
        (1, 88, 1.5), (-1, 86, 1.5), (-20.4, 86, 1.5), (-22.2, 80.5, 1.5), (-39.4, 80.5, 4), (-40, 62, 30), (-35.5, 34, 30)], step=step)
    top = lambda q: 21.5 - 6.0 * ((q[:, 0] - 3) / 42) ** 2 - 5.2 * ease(q[:, 1], 64, 96)
    shell = flat(slab(back, -3.6, top, R(7, 3 if fine else 1), R(0.8, 1), grid=11 if fine else 40))
    if fine:
        # A petal behind each knuckle.
        domes = []
        for (x, _, z), _, (w, *_), _ in FINGERS.values():
            petal = lambda u, s, x=x, z=z, w=w: np.stack([x + np.cos(u) * w * 0.40 * np.cos(s * np.pi / 2), 15.2 - 6 * ((x - 3) / 42) ** 2 + np.sin(s * np.pi / 2) * 6.2, z - 17 + np.sin(u) * 13 * np.cos(s * np.pi / 2)], -1)
            domes.append(loft(petal, 14, 4, ((0.01,), ())))
        shell = union(shell, *domes)
    core = flat(slab(back.grow(-3.2), -10, 6, R(1.5, 1), ()))
    wrist = lathe([(0, -23.5), (12, -23.5, 2), (18.6, -16, 6), (18.6, 16, 6), (12, 23.5, 2), (0, 23.5)], 28 if fine else 12, step=36 if fine else 90).turn("z", -90)
    ring = lathe([(7.4, 0), (9.4, 0), (9.4, 0.7), (7.4, 0.7)], 24 if fine else 10).turn("z", -90)
    under = lambda q: -16.5 + 3.5 * ((q[:, 0] - 2) / 42) ** 2
    pads = [
        outline([(-37.5, 61, 6), (-6, 60, 5), (8, 57, 5), (41, 64, 7), (41, 80, 5), (22, 82, 3), (0, 84, 3), (-21, 80, 3), (-37, 76.5, 5)], step=step),
        outline([(-22, 15, 7), (-6, 17, 6), (-1.5, 30, 14), (-6, 57, 5), (-37, 57.5, 7), (-34.5, 34, 20)], step=step)]
    pads = [flat(slab(q, under, -5.4, R(1, 1), R(5, 2 if fine else 1), grid=14 if fine else 60)) for q in pads]
    parts = {"shell": [shell, *pads], "graphite": [core, wrist], "signal": [ring.move(23.5, 0, 0), ring.mirror("x").move(-23.5, 0, 0)]}
    if fine:
        lid = outline([(-20, 20, 5), (19, 20, 5), (21, 42, 8), (12, 52, 7), (-13, 52, 7), (-22, 42, 8)], step=30)
        # Drawn on the shell itself, seen from above.
        height = onto(shell.matrix(np.array([[1.0, 0, 0], [0, 0, 1], [0, 1, 0]])))
        parts["graphite"].append(flat(seam(lid, height, 0.45)))
    return parts


def cuff():
    """The end of the forearm. It does not follow the hand, and is cut back above and below for it to bend."""
    front = lambda u: -9 - 12 * np.abs(np.sin(u)) ** 1.5
    sleeve = lambda u, s: np.stack([28.5 * np.cos(u), 22.5 * np.sin(u), front(u) + (-43 - front(u)) * s], -1)
    end = lambda u, s: np.stack([24.8 * np.cos(u), 18.8 * np.sin(u), -43 + 2 * s], -1)
    return {"shell": [loft(sleeve, 30, 1, ((1.2, 2.4, 7), (1.2, 2.4, 1.6)))], "graphite": [loft(end, 20, 1, ((0.2,), (0.2,)))]}


def digits(fine=True):
    """Every bone with its shapes: {bone: (parent, pivot, axes, {material: solids})}, pivots in the hand, shapes about them."""
    sides, rows = (14, 3) if fine else (6, 1)
    bones = {"": (None, np.zeros(3), np.eye(3), palm(fine))}
    for name, (knuckle, lengths, widths, fan) in FINGERS.items():
        place, parent, axes = np.array(knuckle), "", np.eye(3)
        for k in range(3):
            w0 = widths[k]
            w1 = widths[k + 1] if k < 2 else widths[k] * 0.94
            drum, dots = joint(w0 - 1.8, w0 * 0.345, 14 if fine else 6, fine)
            shapes = {"shell": [phalanx(lengths[k], w0, w1, sides, rows, k == 2)], "graphite": [drum]}
            if dots:
                shapes["signal"] = dots
            bones[f"{name}{k + 1}"] = (parent, place, axes, shapes)
            parent, place = f"{name}{k + 1}", place + [0, 0, lengths[k]]
    # The thumb: its first bone lies under the palm and carries the mound.
    first = frame(THUMB[1] - THUMB[0], (0.55, -0.1, -0.2))
    length = np.linalg.norm(THUMB[1] - THUMB[0])
    wide, high = curve((0, 5), (0.18, 12.5), (0.5, 16.4), (0.8, 13.6), (1, 10.6)), curve((0, 5), (0.18, 11.5), (0.5, 14.0), (0.8, 12.2), (1, 10.0))

    def mound(u, s):
        x, y = bulge(u, 2.3)
        t = -10 + (length - 6 + 1.5 * np.sin(u) + 10) * s
        return np.stack([x * high(s), y * wide(s), t], -1)

    thumb = {"shell": [loft(mound, 18 if fine else 8, 7 if fine else 3, ((3.5,), (1.0,)))], "graphite": [lathe([(0, 6), (9, 6), (9, length - 2), (0, length - 2)], 10 if fine else 6).turn("x", 90)]}
    bones["Thumb1"] = ("", THUMB[0], first, thumb)
    parent = "Thumb1"
    for k in (1, 2):
        axes = frame(THUMB[k + 1] - THUMB[k], (0.80, 0.55, 0))
        length = np.linalg.norm(THUMB[k + 1] - THUMB[k])
        drum, dots = joint(THUMB_WIDTHS[k] - 1.4, THUMB_WIDTHS[k] * 0.36, 14 if fine else 6, fine)
        shapes = {"shell": [phalanx(length, THUMB_WIDTHS[k], THUMB_WIDTHS[min(k + 1, 2)], sides, rows, k == 2)], "graphite": [drum]}
        if dots:
            shapes["signal"] = dots
        bones[f"Thumb{k + 1}"] = (parent, THUMB[k], axes, shapes)
        parent = f"Thumb{k + 1}"
    return bones


# ---------------------------------------------------------------------------------------------------------- poses


def bend(name, flex, fan=0.0):
    """The turn of a finger bone in the axes of the rig: `flex` closes the hand, `fan` leans to the thumb."""
    across, back = TO_RIG @ BEND_AXES[name], TO_RIG @ np.array([0.0, 1, 0])
    return turn_quat(axis_angle(back, fan), axis_angle(across, flex))


def wrap(name, radius, centre, limits=(95, 100, 62)):
    """The three bends that lay a finger on a bar across the hand: `centre` is (y, z), and the bar runs along x."""
    knuckle, lengths, widths, _ = FINGERS[name]
    here, total, turns = np.array([knuckle[1], knuckle[2]]), 0.0, []
    for k in range(3):
        dy, dz = centre[0] - here[0], centre[1] - here[1]
        far = np.hypot(dy, dz)
        reach = radius + widths[k] / 2 * 0.93 * 0.94
        aim = np.degrees(np.arctan2(-dy, dz)) % 360 - np.degrees(np.arcsin(min(1.0, reach / far)))
        flex = float(np.clip(aim - total, 0, limits[k]))
        total += flex
        turns.append(flex)
        here = here + lengths[k] * np.array([-np.sin(np.radians(total)), np.cos(np.radians(total))])
    return turns


BEND_AXES = {f"{n}{k}": np.array([1.0, 0, 0]) for n in FINGERS for k in (1, 2, 3)}
BEND_AXES["Thumb1"] = frame(THUMB[1] - THUMB[0], (0.55, -0.1, -0.2))[:, 0]
BEND_AXES.update({f"Thumb{k}": frame(THUMB[k] - THUMB[k - 1], (0.80, 0.55, 0))[:, 0] for k in (2, 3)})


def pose(fingers, thumb, wrist=(0, 0, 0), spread=1.0):
    """{bone: quaternion}. `fingers` maps a name to three bends. `thumb` is (swing, roll, twist, base, middle, tip): the
    first three turn it about the back of the hand, the length of the hand and its own length, the last three bend it."""
    turns = {}
    for name, (_, _, _, fan) in FINGERS.items():
        a, b, c = fingers[name]
        turns[f"{name}1"], turns[f"{name}2"], turns[f"{name}3"] = bend(f"{name}1", a, fan * spread), bend(f"{name}2", b), bend(f"{name}3", c)
    swing, roll, twist, base, middle, tip = thumb
    along = TO_RIG @ unit(THUMB[1] - THUMB[0])
    turns["Thumb1"] = turn_quat(axis_angle(TO_RIG @ np.array([0.0, 0, 1]), roll), axis_angle(TO_RIG @ np.array([0.0, 1, 0]), swing), axis_angle(along, twist), axis_angle(TO_RIG @ BEND_AXES["Thumb1"], base))
    turns["Thumb2"], turns["Thumb3"] = bend("Thumb2", middle), bend("Thumb3", tip)
    turns[""] = turn_quat(axis_angle(TO_RIG @ np.array([1.0, 0, 0]), wrist[0]), axis_angle(TO_RIG @ np.array([0.0, 1, 0]), wrist[1]), axis_angle(TO_RIG @ np.array([0.0, 0, 1]), wrist[2]))
    return turns


GRASP = dict(radius=15.0, centre=(-31.5, 77.0))

STRAIGHT = {n: (0, 0, 0) for n in FINGERS}
OPEN = pose(STRAIGHT, (0, 0, 0, 0, 0, 0))
RELAXED = pose({"Index": (20, 24, 14), "Middle": (24, 28, 16), "Ring": (28, 32, 18), "Pinky": (32, 34, 20)}, (-14, -8, 0, 6, 12, 12), spread=0.5)
CURLED = pose({"Index": (34, 42, 24), "Middle": (38, 46, 26), "Ring": (42, 50, 28), "Pinky": (46, 52, 30)}, (-20, -14, 0, 10, 20, 18), spread=0.3)
# The thumb closes over the index finger. In the pinch, it faces the index finger across a round of 22.5 mm: the round
# may lie along X or stand along Y, down from the palm. The thumb swings in from the side: when it lies along X, it stays
# clear on the way up to a length of 40 mm.
CLOSED = pose({n: wrap(n, **GRASP) for n in FINGERS}, (14.6, -67.7, -34.5, -5.0, 0.0, 36.7), spread=0.0)
PINCH = dict(radius=11.25, centre=(35.0, -68.0, 90.0))
PINCHED = pose({"Index": (62.7, 22.0, 14.2), "Middle": (38, 42, 22), "Ring": (46, 48, 26), "Pinky": (52, 52, 28)}, (23.6, -42.3, -60.3, -26.1, 33.3, 17.9), spread=0.4)
FLAT = pose({n: (-7, 3, 2) for n in FINGERS}, (8, 0, 0, -6, -4, -4), wrist=(-75, 0, 0), spread=1.5)


def build(start=OPEN):
    root = Node("workshop-hand", turn=axis_angle((0, 1, 0), 90))
    nodes, parts = {}, digits()
    for name, (parent, pivot, axes, shapes) in parts.items():
        above = root if parent is None else nodes[parent]
        base = np.zeros(3) if parent is None else parts[parent][1]
        nodes[name] = above.node(PREFIX + name, TO_RIG @ (pivot - base), start[name])
        for material, solids in shapes.items():
            nodes[name].add(material, *(s.matrix(TO_RIG @ axes) for s in solids))
    sleeve = root.node("Cuff")
    for material, solids in cuff().items():
        sleeve.add(material, *(s.matrix(TO_RIG) for s in solids))
    return root


def clips(root):
    named = lambda q: {PREFIX + k: v for k, v in q.items()}
    # Each finger starts a little after its neighbor.
    late = {PREFIX + f"{n}{k}": 0.05 * i for i, n in enumerate(("Pinky", "Ring", "Middle", "Index", "Thumb")) for k in (1, 2, 3)}
    return [
        pose_clip("Open", [(0, named(CURLED)), (0.7, named(OPEN)), (0.8, named(OPEN))], late=late),
        pose_clip("Grasp", [(0, named(OPEN)), (0.8, named(CLOSED)), (0.9, named(CLOSED))], late=late),
        pose_clip("Pinch", [(0, named(OPEN)), (0.8, named(PINCHED)), (0.9, named(PINCHED))], late=late),
        pose_clip("Push", [(0, named(OPEN)), (0.7, named(FLAT)), (0.8, named(FLAT))]),
    ]


def baked(fine=False, turns=RELAXED):
    """The whole hand as {material: solids} in the axes of the rig, in one pose: for the figure, whose fingers do not move."""
    world, out = {}, {}
    parts = digits(fine)
    for name, (parent, pivot, axes, shapes) in parts.items():
        m = np.eye(4)
        m[:3, :3] = quat_matrix(turns[name]) if parent is not None else np.eye(3)
        m[:3, 3] = TO_RIG @ (pivot - (np.zeros(3) if parent is None else parts[parent][1]))
        world[name] = m if parent is None else world[parent] @ m
        for material, solids in shapes.items():
            out.setdefault(material, []).extend(s.matrix(TO_RIG @ axes).matrix(world[name]) for s in solids)
    return out


JOINTS = [PREFIX + n for n in ["", *(f"{f}{k}" for f in ("Thumb", "Index", "Middle", "Ring", "Pinky") for k in (1, 2, 3))]]

ABOUT = dict(
    name="Hand", origin="Centre of the wrist. A right hand: fingers to +Z, palm to -Y",
    clips=dict(
        Open=dict(loop=False, note="From half closed to flat."),
        Grasp=dict(loop=False, note=f"Closes on a bar {2 * GRASP['radius']:.0f} mm thick that lies along X at the anchor `grasp`."),
        Pinch=dict(loop=False, note=f"Holds a round {2 * PINCH['radius']:g} mm thick that lies along X, or stands along Y, at the anchor `pinch`."),
        Push=dict(loop=False, note="Open palm to +Z.")),
    anchors=dict(grasp=[0, *(v / 1000 for v in GRASP["centre"])], pinch=[v / 1000 for v in PINCH["centre"]]))
