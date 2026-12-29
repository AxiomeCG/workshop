"""The one-hand bar clamp: the origin is midway between the two pads, which close along X.

`MovingJaw` slides on the rail along X and carries the pistol grip: the pads are 40 mm apart at 0. For a wider piece than
the rail allows, scale `Rail` along X: its section does not change.
"""

from gltf import Node
from solid import R, box, circle, ease, lathe, outline, rect, slab
from tools.common import Trace, both, marks, overmold, screw, seam, onto

GAP = 40.0


def build():
    root = Node("bar-clamp")
    t = Trace(0.28, 340, 128)
    rail_v = t.at(0, 340)[1]

    body = root.node("FixedJaw")
    jaw = slab(t.outline([
        (68, 282, 12), (176, 88, 20), (204, 74, 16), (236, 74, 4), (236, 165, 6), (212, 190, 20), (198, 228, 20), (212, 280, 10), (212, 408, 12), (84, 410, 16), (68, 386, 10)], step=30), -14, 14, R(2.4, 1))
    pockets = [t.outline(q, step=60) for q in ([(146, 182, 6), (198, 100, 10), (226, 100, 6), (226, 160, 8), (190, 208, 8)], [(106, 262, 6), (136, 198, 6), (178, 220, 8), (190, 262, 8)])]
    body.add("shell", jaw - slab(pockets[0], 10, 20) - slab(pockets[0], -20, -10) - slab(pockets[1], 10, 20) - slab(pockets[1], -20, -10))
    knob = lathe([(0, 0), (12, 0), (12, 5, 1), (0, 5)], 24, step=90).turn("x", 90)
    slot = box(3, 30, 4, z=5.4).turn("z", 38)
    body.add("graphite", *both((knob - slot).move(*t.at(147, 345), 13.5)))
    body.add("graphite", box(1.2, 17, 5, r=0, x=t.at(68, 0)[0] - 0.2, y=t.at(0, 338)[1]))

    def pad(node, side):
        """A soft pad, its face at half the gap, and the foot that holds it."""
        face = side * GAP / 2
        node.add("graphite", slab(rect(10.6, 40.6, 2.6, face + side * 5.3, 0, step=45), -15.5, 15.5, R(1.8, 1)), slab(rect(9, 25, 1.5, face + side * 11, -31, step=90), -11, 11, R(1.2, 1)))

    pad(body, -1)

    rail = root.node("Rail", (t.at(212, 0)[0], rail_v, 0))
    section = outline([(-3.4, -11.2), (3.4, -11.2), (3.4, -7.2), (2.2, -5.6), (2.2, 5.6), (3.4, 7.2), (3.4, 11.2), (-3.4, 11.2), (-3.4, 7.2), (-2.2, 5.6), (-2.2, -5.6), (-3.4, -7.2)])
    length = (1128 - 212) * 0.28
    rail.add("metal", slab(section, -30, length, R(0.5, 1)).turn("y", 90))
    rail.add("graphite", *(screw(length - 16, 0, side * 2.0, 3.4, side) for side in (1, -1)))
    body.add("graphite", marks([((-31 + k * 5, rail_v + 11.35, 1.6 if k % 2 else 0.9), 3.4 if k % 2 else 4.8) for k in range(1, 24)], (0, 0, 1), (0, 1, 0), 0.6))

    moving = root.node("MovingJaw")
    whole = t.outline([
        (444, 74, 4), (500, 76, 24), (536, 98, 30), (700, 224, 40), (748, 250, 24), (757, 300, 30), (757, 398, 24), (746, 436, 20), (716, 478, 30), (714, 532, 40), (738, 606, 60),
        (748, 690, 60), (747, 742, 8), (738, 764, 10), (684, 780, 12), (660, 766, 14), (646, 640, 60), (606, 474, 30), (590, 446, 16), (490, 438, 24), (467, 408, 24), (467, 286, 20), (494, 244, 20),
        (478, 206, 30), (444, 176, 6)], step=30)

    def half(q):
        return 11.5 + 4.0 * ease(q[:, 1], t.at(0, 500)[1], t.at(0, 440)[1])

    shell = slab(whole, lambda q: -half(q), half, R(3.4, 1), grid=16)
    holes = [t.outline(q, step=60) for q in ([(462, 100, 6), (494, 98, 14), (556, 146, 8), (508, 208, 8), (462, 172, 8)], [(524, 240, 5), (570, 172, 8), (664, 240, 6)])]
    for q in holes:
        shell = shell - slab(q, 11, 20) - slab(q, -20, -11)
    grip = t.outline([(800, 424), (752, 432, 8), (702, 452, 20), (670, 488, 26), (666, 540, 40), (690, 602, 14), (704, 640, 20), (708, 728, 8), (800, 742)], step=30)
    shell, skins = overmold(shell, whole, half, R(3.4, 1), [grip], grid=16)
    moving.add("shell", shell)
    moving.add("graphite", *skins)
    face = onto(shell)
    moving.add("graphite", *both(seam(t.rect(514, 302, 722, 384, 12), face, 0.5)))
    for x, y in ((506, 276), (712, 272), (502, 408), (732, 402)):
        moving.add("graphite", *(screw(*t.at(x, y), side * 15.4, 2.4, side) for side in (1, -1)))
    lever = t.outline([
        (512, 440), (604, 446), (598, 500, 40), (546, 640, 60), (500, 734, 10), (470, 746, 10), (424, 716, 8), (440, 680, 40), (482, 610, 20), (486, 560, 20), (506, 510, 40)], step=30)
    moving.add("graphite", slab(lever, -10.5, 10.5, R(4, 2)))
    trim = t.outline([(604, 480), (598, 500, 40), (546, 640, 60), (508, 722, 6), (500, 734), (516, 730), (556, 646, 60), (606, 508, 40), (612, 480)], step=30)
    moving.add("signal", slab(trim, -5, 5, R(1, 1)))
    trigger = t.outline([(462, 420), (504, 436), (494, 474, 20), (466, 516, 16), (440, 530, 6), (420, 518, 6), (442, 480, 30)], step=30)
    moving.add("signal", slab(trigger, -6, 6, R(2, 1)))
    moving.add("signal", *(slab(circle(2.6, 10, *t.at(690, 742)), side * 11 - 1, side * 11 + 1.2) for side in (1, -1)))
    pad(moving, 1)
    return root


ABOUT = dict(
    name="Bar clamp", origin="Midway between the two pads",
    motions=dict(
        MovingJaw=dict(motion="slide", axis=[1, 0, 0], rangeM=[-GAP / 1000, 0.1], note="At 0 the pads are 40 mm apart."),
        Rail=dict(motion="scale", axis=[1, 0, 0], note="For a wider piece.")),
    anchors=dict(fixedPad=[-GAP / 2000, 0, 0], movingPad=[GAP / 2000, 0, 0]))
