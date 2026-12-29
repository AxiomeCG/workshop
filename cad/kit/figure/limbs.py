"""Left arm and left leg of the figure. The right ones are their mirror image.

A limb is drawn hanging: its joint is the origin, it goes down to -Y, x is away from the body and z is the front.
"""
import numpy as np

from anim import inverse
from figure.rig import HIP, KNEE, SHOULDER, rest
from figure.torso import ring
from gltf import quat_matrix
from solid import C, R, ball, curve, cut, ease, lathe, loft, outline, ribbon, rotation, slab, unit


def limb(top, bottom, wide, back, front, sides=20, rows=5, power=2.3, rims=((2.5, 4, 10), (2.5, 4, 10)), lean=lambda y: 0.0):
    """A shell around a bone. `top` and `bottom` are heights as functions of the angle, the rest are functions of the height."""
    def place(u, s):
        low, high = bottom(u), top(u)
        y = low + (high - low) * s
        x, z = ring(u, wide(y), back(y), front(y), power)
        return np.stack([x + lean(y), y, z], -1)

    return loft(place, sides, rows, rims), place


def line(place, path, width=1.7, lift=0.9):
    """A seam on a limb: points (degrees around, share of the length)."""
    q = np.array(path, float)
    t = np.linspace(0, len(q) - 1, 3 * (len(q) - 1) + 1)
    u, s = np.radians(np.interp(t, np.arange(len(q)), q[:, 0])), np.interp(t, np.arange(len(q)), q[:, 1])
    e = 1e-3
    n = unit(np.cross(place(u + e, s) - place(u - e, s), place(u, s + e) - place(u, s - e)))
    p = place(u, s)
    out = np.sign((n * (p - p.mean(0) * [0, 1, 0]) * [1, 0, 1]).sum(1, keepdims=True))
    return ribbon(p, n * out, width, lift=lift)


def drum(radius, half, red, sides=20):
    """A joint that turns about x, with a red ring on each end: (graphite, signal)."""
    body = lathe([(0, -half), (radius - 3, -half), (radius, -half + 3), (radius, half - 3), (radius - 3, half), (0, half)], sides).turn("z", -90)
    band = lathe([(red[0], 0), (red[1], 0), (red[1], 1.6), (red[0], 1.6)], sides).turn("z", -90).move(half, 0, 0)
    hub = lathe([(0, 0), (red[0] - 1, 0), (red[0] - 3, 2.6), (0, 2.6)], 12).turn("z", -90).move(half, 0, 0)
    return [body, hub, hub.mirror("x")], [band, band.mirror("x")]


def shoulder():
    """The socket between the chest and the arm, about the centre of the shoulder."""
    disc = lathe([(22, 0), (26, 0), (26, 2.2), (22, 2.2)], 20).turn("x", 90).move(-8, 0, 58)
    face = lathe([(0, -30), (34, -30), (34, 0), (0, 0)], 18).turn("x", 90).move(-8, 0, 58)
    return {"graphite": [ball(61, 16, 8).move(-8, 0, 0), face], "signal": [disc]}


def shoulder_pad():
    """The cap of the shoulder. It is drawn where the standing figure wears it, then hung on the arm."""
    def cap(u, s):
        up, across = np.cos(u), np.sin(u)
        k = np.clip(1 - np.clip(s, 0, 1) ** 2.6, 0, 1) ** 0.42
        # Upright towards the chest, and cut across below, where the arm comes out.
        rim = np.where(up > 0, 183 - 8 * up, 183 + 80 * up**2)
        return np.stack([rim + (278 - rim) * s, 1378 - 36 * np.clip(s, 0, 1) ** 1.8 + np.where(up > 0, 83, 80) * up * k, -17 + 71.5 * across * k], -1) - SHOULDER

    hang = rotation("z", -90) @ quat_matrix(inverse(rest()["LeftArm"]))
    return loft(cap, 24, [0, 0.2, 0.42, 0.64, 0.82, 0.94, 1], ((2, 3, 5), ())).matrix(hang)


def arm():
    shell, place = limb(
        lambda u: -84 + 12 * np.sin(u), lambda u: -226 + 20 * np.clip(np.cos(u), 0, 1) ** 2, curve((-226, 46), (-190, 49), (-150, 49.5), (-90, 47), (-72, 42)),
        curve((-226, -46), (-140, -56), (-90, -53), (-72, -48)), curve((-226, 47), (-140, 55), (-90, 52), (-72, 47)), 20, [0, 0.35, 0.7, 0.9, 1], 2.4)
    lines = [line(place, [(92, 0.86), (92, 0.42), (88, 0.36), (88, 0.02)])]
    core = lathe([(0, -240), (30, -240), (34, -200), (34, -30), (0, -30)], 14)
    return {"shell": [shoulder_pad(), shell], "graphite": [core, *lines]}


def forearm():
    dark, red = drum(33, 47, (21.5, 26))
    shell, place = limb(
        lambda u: -20 - 20 * np.clip(np.cos(u), 0, 1) ** 2 - 10 * np.clip(-np.cos(u), 0, 1), lambda u: -226 + 0 * u, curve((-226, 31), (-192, 33.5), (-157, 39), (-121, 47), (-86, 51), (-50, 50), (-20, 44)),
        curve((-226, -29), (-150, -40), (-70, -52), (-20, -44)), curve((-226, 29), (-150, 39), (-70, 49), (-20, 44)), 20, 5, 2.3)
    lines = [line(place, [(20, 0.82), (30, 0.58), (62, 0.42), (90, 0.5), (118, 0.62), (150, 0.86)])]
    band = lathe([(25.5, -7), (30, -7, 2), (30, 7, 2), (25.5, 7)], 16, step=90).move(0, -236, 0)
    core = lathe([(0, -250), (25.5, -250), (25.5, -200), (30, -60), (28, -14), (0, -14)], 12)
    mark = lathe([(0, 0), (4.5, 0), (4.5, 1.2), (0, 1.2)], 6).turn("x", 90).move(0, -236, 29.6)
    return {"shell": [shell], "graphite": [*dark, core, *lines, band], "signal": [*red, mark]}


def thigh():
    # Local heights: 0 is the hip, -380 the knee. Depths are drawn from the knee, which is behind the hip.
    top = lambda u: -22 + np.where(np.sin(u) > 0, 78, 62) * np.sin(u) - 12 * np.cos(u) ** 2
    bottom = lambda u: -348 + 30 * ease(np.cos(u), 0.35, 0.95) + 15 * ease(-np.cos(u), 0.3, 1)
    wide = curve((-350, 56), (-293, 64), (-242, 72), (-191, 83), (-115, 88), (-60, 87), (0, 84), (30, 79), (47, 71), (57, 57))
    back = curve((-350, -36), (-293, -45), (-242, -50), (-191, -59), (-115, -63), (-30, -74), (50, -70))
    front = curve((-350, 92), (-293, 105), (-242, 116), (-191, 126), (-115, 132), (-45, 132), (50, 110))
    lean = curve((-350, 2), (-293, 3.5), (-242, 6), (-191, 7), (-115, 4), (0, 0))
    shell, place = limb(top, bottom, wide, back, front, 24, [0, 0.2, 0.42, 0.62, 0.78, 0.9, 1], 2.35, ((2.5, 4, 14), (3, 5, 16)), lean)
    # A gasket fills the mouth of the shell, which shows in front when the knee bends.
    gasket, _ = limb(lambda u: bottom(u) + 15, lambda u: bottom(u) + 2.5, lambda y: wide(y) - 3.6, lambda y: back(y) + 3.6, lambda y: front(y) - 3.6, 16, 1, 2.35, ((1.0,), (1.0,)), lean)
    lines = [line(place, [(-22, 0.86), (-20, 0.62), (-34, 0.44), (-62, 0.4)]), line(place, [(112, 0.66), (112, 0.34), (98, 0.26), (98, 0.03)])]
    core = lathe([(0, -376), (36, -376), (44, -250), (52, -40), (0, -40)], 12)
    parts = {"shell": [shell], "graphite": [core.move(0, 0, 8), gasket, *lines]}
    return {material: [s.move(0, 0, KNEE[2] - HIP[2]) for s in solids] for material, solids in parts.items()}


def knee_front(q):
    return 96 - 0.55 * np.maximum(np.abs(q[:, 0]) - 15, 0) - 0.005 * (q[:, 1] - 8) ** 2


def shin():
    # 0 is the knee, -408 the ankle.
    dark, red = drum(38, 55, (23.5, 28.5))
    cap = outline([(-20, 46, 3), (20, 46, 3), (34, 20, 5), (34, -28, 5), (19, -66, 3), (-19, -66, 3), (-34, -28, 5), (-34, 20, 5)], step=60)
    frame = slab(cap.grow(9), 10, lambda q: knee_front(q) - 11, R(4, 1), (), grid=40)
    plate = slab(cap, 40, knee_front, C(4, 3.5), (), grid=30)
    top = lambda u: -34 - 48 * ease(np.cos(u), 0.3, 0.95) - 4 * np.clip(-np.cos(u), 0, 1)
    lag = curve((-408, -32), (-300, -26), (-120, -8), (0, 0))
    shell, place = limb(
        top, lambda u: -375 + 0 * u, curve((-376, 39), (-293, 39.5), (-242, 45), (-192, 58), (-141, 66.5), (-90, 63), (-39, 55)),
        curve((-376, -48), (-293, -47), (-242, -56), (-192, -73), (-141, -87), (-90, -78), (-60, -72), (-30, -58)), curve((-376, 53), (-293, 49), (-217, 51), (-141, 58), (-90, 65), (-60, 71), (-30, 72)),
        24, 7, 2.35, lean=curve((-376, 1), (-268, 3), (-217, 5), (-115, 6), (-39, 5)))
    # The shin leans back towards the ankle.
    shell = shell.warp(lambda p: p + np.c_[0 * p[:, 0], 0 * p[:, 0], lag(p[:, 1])])
    bent = lambda u, s: place(u, s) + np.stack([0 * u, 0 * u, lag(place(u, s)[..., 1])], -1)
    lines = [line(bent, [(a * 40, 0.86), (a * 34, 0.66), (a * 48, 0.46), (a * 84, 0.36)]) for a in (1, -1)]
    pin = lathe([(0, 54), (4, 54), (4, 64.2), (0, 64.2)], 8).turn("z", -90).move(0, -62, -14)
    core = slab(outline([(-34, 0), (14, 8), (34, -30), (12, -90), (-30, -90)], 8), -40, 40, R(3, 1)).turn("y", -90)
    low = lathe([(0, -404), (28, -404), (30, -340), (0, -340)], 14).move(0, 0, -30)
    # The joint sits a little to the outside and to the back of the bone.
    joint = lambda *solids: [q.move(3, 0, -4 if q in dark or q in red else 0) for q in solids]
    return {"shell": [shell, *joint(plate)], "graphite": [*joint(*dark, frame), core, low, *lines], "signal": [*joint(*red), pin]}


def foot():
    """{bone: parts}, both drawn from the ankle, 97 mm over the floor. Side view: (z, height)."""
    dark, red = drum(32, 43, (18.5, 23))
    side = outline([(-64, -97, 10), (-10, -97), (203, -97, 8), (207, -76, 12), (172, -62, 30), (134, -46, 40), (66, 4, 24), (46, 4, 6), (20, -26, 20), (-24, -28, 24), (-52, -10, 12), (-66, -40, 30)], step=30)
    # Seen from above, the toes are round.
    half = lambda q: (34 + 13 * ease(q[:, 0], -20, 110) - 9 * ease(q[:, 1], -50, 10)) * (1 - 0.52 * ease(q[:, 0], 128, 214) ** 1.6)
    soft = lambda q: 0.35 + 0.65 * ease(q[:, 1], -92, -70)

    def across(solid):
        """From (z, height, x) to the figure."""
        return solid.matrix(np.array([[0.0, 0, 1], [0, 1, 0], [1, 0, 0]]))

    whole = slab(side, lambda q: -half(q), half, R(15, 2), grid=30, soft=soft)
    heel = slab(outline([(-90, -120), (-6, -120), (-14, -70, 30), (-34, -20), (-90, -20)]), -80, 80)
    middle = slab(outline([(-1, -120), (106, -120), (112, -70), (128, -30), (110, 30), (-60, 30), (-28, -20), (-9, -70, 30)]), -80, 80)
    toes = slab(outline([(111, -120), (230, -120), (230, 10), (134, -28), (117, -70)]), -80, 80)
    liner = slab(side.grow(-2), lambda q: -half(q) + 2, lambda q: half(q) - 2, R(13, 2), grid=50, soft=soft)
    split = slab(outline([(109, -120), (240, -120), (240, 20), (131, -29), (114.5, -70)]), -80, 80)
    return {
        "Foot": {"shell": [across(whole & heel), across(whole & middle)], "graphite": [*dark, across(cut(liner, split))], "signal": red},
        "ToeBase": {"shell": [across(whole & toes)], "graphite": [across(liner & split)]}}
