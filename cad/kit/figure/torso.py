"""Head, neck, chest, belly and pelvis of the figure, drawn in place."""
import numpy as np

from figure.rig import BONES, HIP, HIPS_AT
from solid import C, R, ball, bulge, curve, cut, ease, lathe, loft, outline, ribbon, slab, tube, unit
from tools.common import onto, seam

CROWN = 1750.0 + BONES["Hips"][1][1] - HIPS_AT[1]


def ring(u, wide, back, front, power=2.3):
    """A section seen from above: u = 0 is the front, a quarter turn is the left."""
    c, s = bulge(u, power)
    return wide * s, np.where(c > 0, front * c, -back * c)


def head():
    # Half width and depth in millimeters at each height, measured on the two views of the sheet. Above, an ellipse.
    over = lambda y, start: np.sqrt(np.clip(1 - (np.maximum(y - start, 0) / (CROWN - start)) ** 2, 0, 1))
    side_ = curve((1500, 38), (1515, 50), (1533, 62), (1550, 72), (1580, 81), (1625, 87), (1650, 88), (1674, 87.5))
    front_ = curve((1500, 97), (1515, 105), (1547, 115), (1561, 118), (1603, 124), (1631, 124), (1655, 118.5))
    back_ = curve((1539, 60), (1575, 77), (1589, 88), (1603, 96), (1617, 100), (1645, 104), (1660, 104))
    middle = 34.0

    def jaw(u):
        c = np.cos(u)
        return np.where(c > 0, 1539 - 37 * ease(c, 0, 0.62), 1539 - 53 * c)

    def at(u, y):
        x, z = ring(u, side_(y) * over(y, 1674), -back_(y) * over(y, 1660), front_(y) * over(y, 1655), 2.2)
        return np.stack([x, y, middle + z], -1)

    def place(u, s):
        return at(u, jaw(u) + (CROWN - jaw(u)) * s)

    parts = {"shell": [loft(place, 28, [0, 0.1, 0.24, 0.42, 0.59, 0.73, 0.84, 0.92, 0.975, 1], ((2.5, 3, 5), ()))], "graphite": [], "signal": []}

    def ear(solid):
        """From a disc along +Y to the side of the head."""
        return both_sides(solid.turn("z", -90).move(0, 1625, 20))

    parts["graphite"] += ear(lathe([(0, 70), (41, 70), (41, 91, 2.5), (34, 91), (34, 88), (0, 88)], 24, step=90))
    parts["shell"] += ear(lathe([(0, 84), (33, 84), (33, 93.5), (31.5, 95), (21, 95), (20, 92.5), (0, 92.5)], 24))

    def on_skull(path, count):
        """A smooth line on the left of the skull through (z, height), with its normals."""
        q = np.array(path, float)
        k, t = np.arange(len(q)), np.linspace(0, len(q) - 1, count)
        z, y = curve(*zip(k, q[:, 0]))(t) - middle, curve(*zip(k, q[:, 1]))(t)
        far = np.where(z > 0, front_(y) * over(y, 1655), back_(y) * over(y, 1660))
        u, e = np.arccos(np.sign(z) * np.minimum(np.abs(z) / far, 1) ** 1.1), 1e-3
        n = unit(np.cross(at(u + e, y) - at(u - e, y), at(u, y + 1) - at(u, y - 1)))
        p = at(u, y)
        return p, n * np.sign((n * (p - [0, 1620, middle])).sum(1, keepdims=True))

    # The arc around the ear, the jaw, the chin and the nape.
    a = np.radians(np.linspace(186, -12, 12))
    for path, count in (
        (np.c_[20 + 77 * np.cos(a), 1626 + 77 * np.sin(a)], 14), ([(61, 1611), (92, 1592), (107, 1573), (119, 1520), (117, 1507)], 10), ([(119, 1520), (126, 1521), (128.2, 1521.5)], 4),
        ([(-64, 1646), (-45, 1639), (-22, 1632)], 4)):
        parts["graphite"] += both_sides(ribbon(*on_skull(path, count), 1.7, lift=0.6))
    # A red stud on the temple.
    (p, *_), (n, *_) = on_skull([(61, 1684), (62, 1684)], 2)
    across = unit(np.cross(n, [0, 0, 1]))
    stud = np.eye(4)
    stud[:3, :3], stud[:3, 3] = np.stack([across, n, np.cross(across, n)], 1), p
    parts["signal"] += both_sides(lathe([(0, -3), (5, -3), (5, 0.9), (0, 0.9)], 10).matrix(stud))
    return parts


def both_sides(solid):
    return [solid, solid.mirror("x")]


def neck():
    rows, y = [], 1436.0
    for k in range(5):
        r = 62 - 1.5 * k
        rows += [(r - 4, y), (r, y + 4), (r, y + 25), (r - 4, y + 28)]
        y += 30
    core = lathe([(0, 1436), *rows, (0, 1584)], 16).matrix(np.array([[1.0, 0, 0, 0], [0, 1, 0, 0], [0, 0.18, 0.98, -262], [0, 0, 0, 1]]))
    cords = both_sides(tube([(59, 1570, 40), (54, 1535, 51), (42, 1490, 62), (27, 1446, 68)], [9, 9.5, 9, 8], 6, flat=0.7))
    return {"graphite": [core, *cords]}


# ---------------------------------------------------------------------------------------------------------- chest

WIDE = curve((1120, 134), (1140, 142), (1190, 158), (1240, 176), (1264, 180), (1300, 172), (1350, 160), (1400, 157), (1450, 157))
FRONT = curve((1120, 146), (1180, 157), (1290, 163), (1340, 146), (1370, 128), (1400, 107), (1440, 84))
BACK = curve((1120, -100), (1135, -100), (1164, -94), (1198, -93), (1232, -105), (1265, -116), (1299, -126), (1333, -132), (1367, -134), (1400, -130), (1440, -114))
MIDDLE = 8.0


def chest_front(q):
    """Depth of the chest seen from the front."""
    x, y = np.abs(q[:, 0]), q[:, 1]
    return MIDDLE + (FRONT(y) - MIDDLE) * np.maximum(1 - (x / WIDE(y)) ** 2.9, 0.02) ** (1 / 2.9)


def pec_lift(q):
    """The plates of the chest rise from the collarbone down."""
    return 1.0 + 9.5 * (1 - ease(q[:, 1], 1325, 1425))


def chest():
    def place(u, s):
        c, k = np.cos(u), np.sin(u)
        # An arch over the belly.
        low = np.where(c > 0, 1140 + 82 * (1 - ease(142 * np.abs(k) ** (2 / 2.9), 25, 118)), 1140 + 4 * c)
        rim = 1412 + 50 * np.abs(k) ** 1.5
        t = np.clip((s - 0.72) / 0.28, 0, 1)
        y = low + (rim - low) * np.minimum(s / 0.72, 1)
        x, z = ring(u, WIDE(y), BACK(y) - MIDDLE, FRONT(y) - MIDDLE, 2.9)
        collar = np.stack([72 * k, 1506 - np.where(c > 0, 68 * np.maximum(c, 0) ** 1.6, 4 * c), 6 + np.where(c > 0, 68 * c, 73 * c)], -1)
        wall = np.stack([x, y, z + MIDDLE], -1)
        across, up = (t**1.02)[..., None], (t**0.82)[..., None]
        return wall + (collar - wall) * np.concatenate([across, up, across], -1)

    # Closer together in front, where the arch is.
    half = np.array([0, 4, 9, 15, 22, 31, 42, 56, 72, 90, 108, 126, 144, 160, 172, 180.0])
    around = np.radians(np.r_[half, 360 - half[-2:0:-1]])
    shell = loft(place, around, [0, 0.14, 0.28, 0.43, 0.58, 0.72, 0.79, 0.9, 1], ((3, 5, 12), (2.5, 4, 14)))
    holes = both_sides(lathe([(0, 133), (84, 133), (96, 220), (0, 220)], 28).turn("z", -90).move(0, 1372, -14))
    shell = cut(shell, *holes)
    face = onto(shell)
    pec = outline([(8, 1296, 18), (8, 1400, 10), (27, 1417, 8), (29, 1427), (112, 1427), (152, 1404, 24), (153, 1326, 16), (120, 1277, 14), (42, 1286, 24)], step=30)
    pads = both_sides(slab(pec, 30, lambda q: chest_front(q) + pec_lift(q), C(16, 10.5), (), grid=24, soft=lambda q: pec_lift(q) / 10.5))
    parts = {"shell": [shell, *(cut(pad, *holes) for pad in pads)], "graphite": [], "signal": []}
    # The dark lining seen through the arm holes.
    parts["graphite"] += both_sides(lathe([(0, 100), (83, 100), (83, 138), (0, 138)], 20).turn("z", -90).move(0, 1372, -14))
    for path in ([(121, 1262), (146, 1243), (138, 1211), (112, 1190)], [(56, 1452), (96, 1448), (136, 1437)], [(29, 1438), (28, 1419), (9, 1403)]):
        parts["graphite"] += both_sides(seam(path, face, 1.7, lift=1.0, spacing=9))
    return parts


# ---------------------------------------------------------------------------------------------------------- belly


def belly_front(q):
    """Flat in the middle, then a plane to each side."""
    x, y = np.abs(q[:, 0]), q[:, 1]
    return 147 + 8 * ease(y, 985, 1190) - 0.42 * np.maximum(x - 27, 0) - 0.55 * np.maximum(x - 58, 0)


def plate(half):
    loop = outline(half + [(-x, *q) for x, *q in half[::-1]], step=36)
    return slab(loop, 104, belly_front, C(4, 3.5), (), grid=40)


def waist(low, high, wide):
    """One dark segment of the waist."""
    def place(u, s):
        x, z = ring(u, wide, -86, 104, 3.0)
        return np.stack([x, low + (high - low) * s, z + 2], -1)

    return loft(place, 24, 1, ((4,), (4,)))


def bolt(x, y, z=104.0):
    return both_sides(lathe([(0, 0), (6.5, 0), (6.5, 7), (0, 7)], 6).turn("x", 90).turn("y", 38).move(x, y, z))


def belly():
    """{bone: parts}: each plate goes with the bone at its height."""
    top = plate([(14, 1210, 40), (42, 1200, 36), (76, 1156, 7), (55, 1131, 10), (18, 1125, 60)])
    middle = plate([(18, 1117, 60), (52, 1124, 8), (75, 1132, 6), (66, 1080, 10), (48, 1064, 12), (18, 1057, 60)])
    low = plate([(18, 1049, 60), (48, 1055, 8), (70, 1062, 6), (63, 1006, 10), (46, 989, 14), (18, 981, 60)])
    return {
        "Spine2": {"shell": [top], "graphite": [waist(1128, 1200, 112)]},
        "Spine1": {"shell": [middle], "graphite": [waist(1086, 1134, 130), waist(1062, 1092, 116)], "signal": bolt(86, 1139, 96)},
        "Spine": {"shell": [low], "graphite": [waist(1032, 1080, 130), waist(985, 1040, 114)], "signal": [*bolt(80, 1070, 101), *bolt(84, 1006, 97)]}}


# --------------------------------------------------------------------------------------------------------- pelvis


def pelvis():
    wide = curve((800, 146), (900, 149), (950, 149), (995, 150), (1022, 143), (1034, 136))
    front = curve((800, 84), (826, 124), (860, 144), (894, 154), (930, 154), (961, 152), (1034, 144))
    back = curve((800, -58), (840, -78), (890, -97), (950, -90), (1000, -75), (1034, -63))

    def place(u, s):
        high = 1034 - 64 * ease(np.cos(u), 0.35, 1.0)
        y = 800 + (high - 800) * s
        x, z = ring(u, wide(y), back(y), front(y), 2.6)
        return np.stack([x, y, z], -1)

    body = loft(place, 30, 6, ((8,), (3, 5, 10)))
    half = [(26, 810, 14), (46, 822, 20), (66, 866, 40), (104, 915, 50), (152, 938, 8), (158, 960, 8), (160, 1060)]
    brief = outline(half + [(-x, *r) for x, *r in half[::-1]], step=30)
    shell = body & slab(brief, -140, 180, R(7, 2))
    parts = {"shell": [shell], "graphite": [], "signal": []}

    def depth(q):
        x, y = np.abs(q[:, 0]), q[:, 1]
        return front(y) * np.maximum(1 - (x / wide(y)) ** 2.6, 0.02) ** (1 / 2.6)

    parts["graphite"] += both_sides(seam([(72, 968), (54, 948), (42, 925), (46, 898)], depth, 1.7, lift=1.0, spacing=9))
    # The hip joints.
    parts["graphite"] += both_sides(ball(73, 18, 9).move(*HIP))
    core = loft(lambda u, s: np.stack([92 * np.sin(u), 850 + 170 * s, 74 * np.cos(u)], -1), 16, 1, ((4,), (4,)))
    parts["graphite"].append(core)
    return parts
