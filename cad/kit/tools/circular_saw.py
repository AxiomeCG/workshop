"""The circular saw: lowest point of the blade at the origin, blade in the XY plane, cuts towards +X.

`Blade` spins about Z. `Guard` is the lower guard: it turns back about the same axis when the saw enters the wood.
"""
import numpy as np

from gltf import Node
from solid import R, box, circle, cut, ease, lathe, outline, sector, slab, stadium
from tools.common import Trace, battery, both, overmold, pad, placed, saw_blade, screw, seam

RADIUS, TEETH = 82.5, 24
SOLE = 49.0  # Height of the sole above the lowest tooth: the deepest cut.
HANDLE = -22.0  # The handle, the motor and the battery stand beside the blade.


def build():
    root = Node("circular-saw")
    body = root.node("Body")
    t = Trace(0.36, 495, 572 + RADIUS / 0.36)
    hub = (0.0, RADIUS)

    # Upper guard: a drum around the blade, open towards the viewer.
    around = lambda q: q.move(*hub)
    drum = slab(around(sector(20, 96, -14, 184, 34)), -21, 10, R(4, 2))
    room = slab(around(circle(91, 48)), -16, 5.5)
    window = slab(around(circle(59, 40)), 4, 12)
    under = slab(outline([(-130, -10), (130, -10), (130, SOLE + 9), (-130, SOLE + 9)]), -40, 40)
    guard = cut(drum, room, window, under)
    body.add("metal", placed(guard))
    body.add("graphite", placed(seam(t.rect(412, 352, 582, 396, 8), 10, 0.6)))
    arc = np.radians(np.linspace(6, 172, 26))
    body.add("graphite", placed(seam(np.c_[88 * np.cos(arc), RADIUS + 88 * np.sin(arc)], 10, 0.6)))
    body.add("graphite", placed(seam([(59.9 * np.cos(a), RADIUS + 59.9 * np.sin(a)) for a in np.radians(np.linspace(-14, 184, 28))], 10, 1.7)))
    back = slab(around(circle(56, 24)), -21, -15.5)
    body.add("graphite", placed(back))

    # Sole: a plate with a slot for the blade and two raised rails, drawn as (u, w) and laid flat.
    sole = [slab([outline([(-155, -30, 6), (-137, -42, 6), (137, -42, 5), (137, 86, 8), (-140, 86, 8), (-155, 70, 8)]), outline([(-84, -12), (92, -12), (92, 20), (-84, 20)], 3)], 0, 3.2, R(0.8, 1), ()).turn("x", -90).move(0, SOLE, 0)]
    for w, far in ((36, 137), (-81, 137)):
        sole.append(box(far + 128, 9.5, 8, R(1.6, 1), x=(far - 128) / 2 - 1, y=SOLE + 4.75, z=w))
    body.add("metal", *map(placed, sole))

    # Bevel quadrant at the front, with its red wing knob, and the small bracket at the back.
    plate = slab([outline([(-26, 0), (26, 0), (26, 30, 12), (18, 66, 18), (-10, 68, 18), (-26, 40, 20)], step=36), outline([(-13, 22, 3), (-7, 22, 3), (-2, 42, 8), (12, 52, 3), (12, 57, 3), (-8, 48, 10)], step=45)], -1.8, 1.8, R(0.6, 1))
    body.add("metal", placed(plate.turn("y", 90).move(-121, SOLE + 2, -48)))
    knob = slab(outline([(-9, -8, 3), (9, -8, 3), (12, 2, 4), (9, 9, 3), (-9, 9, 3), (-12, 2, 4)]), -8, 8, R(2, 1))
    body.add("signal", placed(knob.turn("y", 90).move(-133, SOLE + 36, -43)))
    body.add("metal", placed(box(30, 16, 24, R(3, 1), x=-101, y=SOLE + 13, z=-34)), placed(box(26, 26, 22, R(3, 1), x=104, y=SOLE + 14, z=-30)))
    body.add("graphite", placed(screw(-101, SOLE + 14, -21.8, 4)), placed(screw(104, SOLE + 16, -18.9, 4)))

    # Motor.
    motor = [("shell", [(0, 0), (40, 0), (40, 16, 3), (36.5, 20, 2), (36.5, 62, 1), (0, 62)]), ("graphite", [(0, 62), (37.6, 62, 1.5), (37.6, 74, 8), (30, 84, 4), (0, 84)])]
    for material, profile in motor:
        part = lathe(profile, 28, step=45)
        if material == "shell":
            cuts = [box(3.2, 18, 9, y=48).move(0, 0, 36.5).turn("y", a) for a in range(-36, 325, 40)]
            part = cut(part, *cuts)
        body.add(material, placed(part.turn("x", -90).move(-20, 112, -20)))
    body.add("graphite", placed(lathe([(0, 40), (34, 40), (34, 58), (0, 58)], 16).turn("x", -90).move(-20, 112, -20)))

    # Handle: one loop from the front knob to the battery.
    whole = t.outline([
        (352, 350), (380, 300, 10), (330, 268, 14), (330, 196, 14), (400, 187, 40), (446, 148, 40), (490, 106, 40), (552, 96, 44), (606, 124, 60), (784, 202, 60),
        (836, 254, 30), (886, 256, 8), (908, 330, 14), (858, 508, 14), (764, 512, 14), (712, 470, 20), (690, 398, 14), (784, 393, 18), (803, 340, 22), (650, 268, 40), (600, 262, 20),
        (512, 234, 22), (478, 306, 30), (474, 350)], step=24)

    def half(q):
        return 15.5 + 17.5 * ease(q[:, 0], 118, 134) + 2.0 * ease(q[:, 1], 200, 232)

    def soft(q):
        return 1 - 0.72 * ease(q[:, 0], 112, 132)

    loop = slab(whole, lambda q: -half(q), half, R(10.5, 3), grid=15, soft=soft)
    top = t.outline([
        (300, 160), (470, 60), (640, 60), (860, 215), (826, 262, 10), (800, 270, 8), (652, 206, 16), (616, 218, 12), (562, 202, 14), (548, 158, 22), (520, 140, 20), (488, 152, 24),
        (458, 205, 40), (394, 306, 10), (366, 312), (300, 300)], step=45)
    under_grip = t.outline([(612, 262), (662, 230, 14), (795, 296, 14), (806, 322, 14), (800, 346, 10), (775, 350), (640, 300)], step=45)
    loop, rubber = overmold(loop, whole, half, R(10.5, 3), [top, under_grip], 15, soft)
    body.add("shell", placed(loop.move(0, 0, HANDLE)))
    body.add("graphite", *(placed(q.move(0, 0, HANDLE)) for q in rubber))
    knob = slab(t.outline([(222, 246, 60), (222, 190, 60), (330, 172, 60), (352, 200, 50), (346, 248, 60), (262, 280, 60)], step=30), -49, 49, R(9, 2))
    body.add("graphite", placed(knob.move(0, 0, HANDLE)))
    cap = slab(t.outline([(242, 246, 50), (242, 204, 50), (322, 192, 50), (338, 208, 40), (332, 238, 50), (264, 262, 50)], step=36), 47, 50, R(1.2, 1), ())
    body.add("shell", *(placed(q.move(0, 0, HANDLE)) for q in both(cap)))
    trigger = slab(t.outline([(506, 232), (600, 260), (596, 272, 6), (570, 294, 8), (548, 290, 8), (526, 262, 20), (504, 252, 6)], step=30), -7.5, 7.5, R(2.5, 2))
    body.add("signal", placed(trigger.move(0, 0, HANDLE)))
    lock = pad(stadium(t.at(508, 184), t.at(524, 162), 5.4, 45), 16.4, 1.3)
    body.add("signal", *(placed(q.move(0, 0, HANDLE)) for q in lock))
    # Dust spout, from the guard to the back.
    spout = lathe([(0, 0), (13.5, 0), (13.5, 40, 2), (0, 40)], 20, step=45).turn("z", -90).move(t.at(720, 0)[0], t.at(0, 432)[1], -6)
    body.add("shell", placed(spout))

    battery(body, (141.0, 149.0), 67.85, flip=True, w=HANDLE)

    blade = root.node("Blade", (0, RADIUS, 0))
    disc = saw_blade(RADIUS, TEETH, 2.0, 6.0)
    blade.add("metal", placed(disc))
    flange = lathe([(0, 0), (18, 0), (18, 2.2, 0.8), (13, 3.6), (0, 3.6)], 20, step=90)
    bolt = slab(circle(6.5, 6), 0, 5, R(0.8, 1), ())
    blade.add("graphite", placed(flange.turn("x", 90).move(0, 0, 1)), *(placed(seam(np.c_[r * np.cos(a), r * np.sin(a)], 1, 1.4)) for a, r in ((np.radians(np.linspace(b, b + 16, 5)), np.linspace(44, 52, 5)) for b in (20, 140, 260))))
    blade.add("metal", placed(bolt.move(0, 0, 4)))

    lower = root.node("Guard", (0, RADIUS, 0))
    p = t.outline([
        (300, 748, 6), (322, 732, 10), (362, 704, 24), (420, 694, 24), (452, 724, 24), (500, 745, 60), (566, 731, 70), (640, 664, 60), (668, 585, 60), (746, 585), (742, 660, 90), (690, 750, 120), (600, 814, 120),
        (495, 829, 140), (400, 808, 60), (334, 776, 20), (308, 784, 10)], step=24).move(0, -RADIUS)
    shield = slab(p, -8.5, 4.6, R(1.6, 1)) - slab(p.grow(-3.2), -6.4, 2.4) - slab(circle(63, 40), -7, 2.4)
    lower.add("metal", placed(shield))
    lever = slab(t.outline([(606, 552, 16), (622, 528, 16), (700, 512, 30), (768, 500, 6), (772, 516, 6), (700, 536, 30), (658, 556, 20), (640, 580, 14), (612, 578, 14)], step=36).move(0, -RADIUS), 9, 20, R(2, 1))
    lower.add("signal", placed(lever))
    lower.add("graphite", placed(screw(*(np.array(t.at(631, 553)) - [0, RADIUS]), 19.6, 3.4)))
    return root


ABOUT = dict(
    name="Circular saw", origin="Lowest point of the blade, in its plane",
    motions=dict(
        Blade=dict(motion="spin", axis=[0, 0, 1], note="165 mm."),
        Guard=dict(motion="turn", axis=[0, 0, -1], rangeRad=[0, 1.88], note="The lower guard. It opens as the blade enters the wood.")),
    anchors=dict(sole=[0, SOLE / 1000, 0]))
