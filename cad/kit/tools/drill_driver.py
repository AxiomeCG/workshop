"""The drill driver: tip of the bit at the origin, bit along -Y, grip to -X.

`Chuck` turns about Y and carries `Bit`, a twist bit of 8 x 62 mm: scale its X and Z for another diameter.
"""
import numpy as np

from gltf import Node
from solid import R, box, ease, grid_solid, lathe, outline, slab, unit
from tools.common import Trace, battery, both, onto, overmold, pad, seam, slots

BIT_DIAMETER, BIT_LENGTH = 8.0, 62.0
# u goes away from the wood, v is the back of the hand, w the side towards the viewer.
TO_KIT = np.array([[0.0, 1, 0], [1, 0, 0], [0, 0, -1]])


def placed(shape):
    return shape.matrix(TO_KIT)


def twist_bit(radius, length, shank=16.0, n=17, around=12):
    """A two-flute bit along +Y, its point at the origin."""
    a = np.arange(around) / around * 2 * np.pi
    # Two lands and two flutes.
    shape = np.where(np.abs(np.cos(a)) > 0.8, 1.0, np.where(np.abs(np.cos(a)) > 0.4, 0.84, 0.46))
    rows, tip = [], radius * 0.62
    heights = np.concatenate([[0, tip], np.linspace(tip, length - shank, n)[1:], [length - shank + 4, length + 12]])
    for y in heights:
        grow = min(1.0, y / tip) if tip else 1.0
        flute = 1 - ease(y, length - shank - 4, length - shank + 4)
        r = radius * grow * (1 + (shape - 1) * flute)
        t = a + y / (radius * 5.2) * np.pi * (1 if y < length - shank else (length - shank) / max(y, 1e-6))
        rows.append(np.c_[r * np.cos(t), np.full(around, y), -r * np.sin(t)])
    p = np.array(rows)
    normal = unit(np.cross(np.roll(p, -1, 1) - np.roll(p, 1, 1), np.gradient(p, axis=0)))
    normal[0] = unit(np.c_[np.cos(a), np.full(around, -1.2), -np.sin(a)])
    outward = np.einsum("ijk,ijk->ij", normal, p * [1, 0, 1]).mean() > 0
    return grid_solid(p, normal if outward else -normal, cap=True, t=np.tile([0.0, 1.0, 0.0], (len(p), 1)))


def build():
    root = Node("drill-driver")
    body = root.node("Body")
    t = Trace(0.23, 50 - BIT_LENGTH / 0.23, 240)

    # The housing, the handle and the foot are one shell, as wide as each needs.
    whole = t.outline([
        (455, 122), (500, 104, 60), (800, 104, 60), (832, 110, 60), (928, 110, 46), (972, 172, 60), (968, 300, 60), (915, 380, 60), (768, 416, 64),
        (766, 510, 80), (806, 700, 90), (806, 800, 40), (846, 850, 26), (846, 985), (520, 985), (520, 940), (458, 884, 8), (492, 834, 30), (622, 818, 40),
        (606, 660, 90), (572, 552, 26), (538, 534, 14), (538, 416), (446, 404, 26), (430, 352, 20), (455, 352)], step=18)

    def half(q):
        v = q[:, 1]
        housing, foot = ease(v, -46, -20), 1 - ease(v, -146, -122)
        return 17.0 + 12.2 * housing + 18.2 * foot

    def soft(q):
        return 0.3 + 0.7 * ease(q[:, 1], -152, -122)

    shell = slab(whole, lambda q: -half(q), half, R(14, 3), grid=14, soft=soft)
    vents = [t.outline([(826, y - 5), (888, y - 5), (888, y + 5), (826, y + 5)], 4.5, 90) for y in (190, 214, 238, 262, 287)]
    shell, floors = slots(shell, vents, half, 1.6)
    body.add("graphite", *map(placed, floors))
    face = onto(shell)

    # The soft grip wraps the back of the housing, the back of the handle and its front.
    back = t.outline([
        (830, 60), (836, 150, 12), (905, 162, 16), (914, 250, 60), (906, 316, 14), (836, 326, 12), (816, 340, 10), (708, 346, 26), (650, 398, 30), (650, 474, 30),
        (704, 524, 30), (728, 640, 60), (752, 762, 20), (776, 784, 12), (860, 800), (1010, 700), (1010, 60)], step=45)
    front = t.outline([(520, 556), (566, 545, 10), (604, 526, 20), (650, 540, 26), (676, 580, 40), (692, 650, 60), (714, 748, 24), (690, 780, 26), (655, 792, 20), (560, 800)], step=45)
    shell, rubber = overmold(shell, whole, half, R(14, 3), [back, front], 14, soft)
    body.add("shell", placed(shell))
    body.add("graphite", *map(placed, rubber))

    # Trigger, reverse switch, speed slider, gauge.
    trigger = t.outline([(556, 410), (556, 532), (506, 530, 12), (478, 512, 8), (488, 480, 40), (484, 436, 40), (466, 412, 8)], step=30)
    body.add("signal", placed(slab(trigger, -8.5, 8.5, R(3, 2))))
    body.add("signal", *map(placed, pad(t.outline([(560, 362), (632, 362), (632, 394), (560, 394)], 15, 45), half, 1.1)))
    body.add("signal", placed(slab(t.outline([(606, 116), (606, 100, 6), (622, 88, 8), (652, 88, 8), (668, 100, 6), (668, 116)]), -6.5, 6.5, R(1.5, 1))))
    body.add("graphite", *map(placed, pad(t.rect(522, 182, 556, 300, 12), half, 0.7)))
    body.add("graphite", *map(placed, both(seam(t.rect(582, 182, 802, 300, 14), face, 0.45))), *map(placed, both(seam(t.rect(508, 168, 822, 316, 26), face, 0.35))))
    for y in (163, 314):
        body.add("graphite", *map(placed, pad(t.outline([(642, y - 4), (688, y - 4), (688, y + 4), (642, y + 4)]), half, 0.25, edge=0)))
    body.add("graphite", *map(placed, pad(t.outline([(660, 866), (768, 866), (768, 873), (660, 873)]), half, 0.25, edge=0)))
    body.add("shell", *map(placed, pad(t.outline([(638, 882), (778, 882), (778, 930), (638, 930)], 22, 45), half, 1.0)))
    body.add("graphite", *map(placed, pad(t.outline([(698, 896), (720, 896), (720, 916), (698, 916)]), half, 1.35, edge=0)))

    # The torque ring stays with the body.
    def turned(profile, n=36, **more):
        """A profile of (radius, distance from the tip), turned about the axis of the bit."""
        return lathe([(q[0], q[1], *q[2:]) for q in profile], n, **more)

    x = lambda px: t.at(px, 0)[0]
    teeth = 12
    a = (np.arange(teeth * 4) + np.tile([-0.35, 0.35, -0.35, 0.35], teeth)) / (teeth * 4) * 2 * np.pi
    r = np.where(np.arange(teeth * 4) % 4 < 2, 25.6, 23.6)
    grip = slab(outline(np.c_[r * np.cos(a), r * np.sin(a)].tolist()), x(322), x(420), R(1.4, 1)).turn("x", -90)
    body.add("graphite", grip)
    body.add("signal", turned([(20, x(416)), (26.6, x(416), 0.8), (27.2, x(452), 0.8), (20, x(452))], 36, step=90))
    for k in range(16):
        tick = box(0.7, 3.4, 0.5, y=0).turn("x", 0).move(0, x(434), 27.05).turn("y", k * 360 / 16)
        body.add("shell", tick)
    body.add("graphite", turned([(0, x(450)), (25.5, x(450)), (25.5, x(462)), (0, x(462))], 32))

    chuck = root.node("Chuck")
    n = 26
    a = np.arange(n) / n * 2 * np.pi
    knurl = np.where(np.arange(n) % 2 == 0, 20.7, 19.6)
    chuck.add("graphite", slab(outline(np.c_[knurl * np.cos(a), knurl * np.sin(a)].tolist()), x(172), x(302), R(0.9, 1)).turn("x", -90))
    chuck.add("graphite", turned([(0, x(302)), (21.2, x(302), 0.6), (21.2, x(326)), (0, x(326))], 32, step=90))
    chuck.add("graphite", turned([(0, x(50)), (5.4, x(50), 1.0), (7.6, x(74)), (0, x(74))], 24, step=45))
    chuck.add("metal", turned([(0, x(70)), (8.6, x(70), 1.0), (10.5, x(92)), (18.9, x(150), 2), (18.9, x(174)), (0, x(174))], 32, step=45))
    bit = chuck.node("Bit")
    bit.add("metal", twist_bit(BIT_DIAMETER / 2, BIT_LENGTH))

    battery(body, t.at(630, 945), face=placed)
    return root


ABOUT = dict(
    name="Drill driver", origin="Tip of the bit",
    motions=dict(
        Chuck=dict(motion="spin", axis=[0, -1, 0]),
        Bit=dict(motion="scale", axis=[1, 0, 1], note="An 8 mm bit, 62 mm long, at scale 1.")))
