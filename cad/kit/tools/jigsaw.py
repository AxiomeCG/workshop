"""The jigsaw: tip of the blade at the origin, on the line of its teeth, at the low end of its stroke. Cuts towards +X.

`Blade` goes up and down along Y, from 0 to +20 mm.
"""
import numpy as np

from gltf import Node
from solid import R, box, ease, lathe, outline, rect, slab, stadium, tube
from tools.common import Trace, battery, both, onto, overmold, pad, placed, screw, seam, slots

SOLE = 43.0  # Height of the sole above the tip of the blade.
STROKE = 20.0


def build():
    root = Node("jigsaw")
    body = root.node("Body")
    t = Trace(0.288, 152, 775 + SOLE / 0.288)

    whole = t.outline([
        (100, 541, 12), (87, 420, 40), (104, 280, 60), (134, 132, 60), (196, 78, 60), (300, 63, 60), (400, 70, 60), (735, 178, 30), (806, 211, 20), (836, 211, 8), (872, 268, 12), (802, 522, 12),
        (770, 532, 20), (730, 584, 30), (606, 590, 24), (570, 628, 30), (542, 684, 14), (240, 684, 14), (214, 640, 20), (212, 541, 14)], step=20)
    hole = t.outline([(326, 236, 14), (326, 336, 40), (366, 381, 40), (668, 381, 40), (711, 340, 40), (709, 288, 14), (490, 234, 16), (440, 262, 10), (400, 224, 20)], step=24)

    def half(q):
        u, v = q[:, 0], q[:, 1]
        low, nose, rear = 1 - ease(v, 150, 180), 1 - ease(u, 10, 44), ease(u, 158, 182)
        return 17.0 + 14.5 * (1 - (1 - low) * (1 - 0.8 * nose) * (1 - rear))

    def soft(q):
        u, v = q[:, 0], q[:, 1]
        return 1 - 0.68 * np.maximum(ease(u, 164, 186), 1 - ease(v, 72, 92))

    shell = slab([whole, hole], lambda q: -half(q), half, R(12, 3), grid=14, soft=soft)
    gaps = [stadium(t.at(x, 447), t.at(x, 533), 1.7, 90) for x in (377, 397)] + [stadium(t.at(651, y), t.at(699, y), 1.5, 90) for y in (442, 464, 486, 508, 530)]
    shell, floors = slots(shell, gaps, half, 1.6)
    body.add("graphite", *map(placed, floors))

    hood = t.outline([
        (40, 330), (40, 20), (500, 20), (745, 150), (738, 196, 8), (720, 214, 10), (500, 154, 14), (464, 184, 14), (440, 190, 12), (366, 182, 20), (344, 150, 20), (314, 129, 26), (276, 140, 24),
        (250, 184, 40), (238, 288, 14), (222, 304, 14), (162, 328, 20)], step=30)
    under = t.outline([(476, 262), (520, 196, 16), (548, 191, 12), (690, 234, 18), (716, 256, 12), (718, 300, 8), (690, 312), (560, 300)], step=45)
    face = onto(shell)
    shell, rubber = overmold(shell, [whole, hole], half, R(12, 3), [hood, under], 14, soft)
    body.add("shell", placed(shell))
    body.add("graphite", *map(placed, rubber))
    for path, wide in ((t.rect(430, 436, 620, 540, 12), 0.5), (t.outline([(236, 506, 10), (314, 506, 30), (376, 570, 40), (376, 606, 20), (344, 642, 12), (236, 642, 8)], step=30), 0.5)):
        body.add("graphite", *map(placed, both(seam(path, face, wide))))
    line = [t.at(*q) for q in ((108, 432), (170, 416), (222, 392), (236, 340))]
    body.add("graphite", *map(placed, both(seam(line, face, 0.45))))

    # Red controls: lock, trigger, orbit selector, blower, speed.
    body.add("signal", *map(placed, pad(stadium(t.at(303, 206), t.at(303, 168), 4.9, 36), face, 1.4)))
    trigger = slab(t.outline([(322, 226, 6), (372, 214, 20), (462, 244, 6), (446, 292, 10), (424, 286, 10), (392, 266, 16), (356, 272, 16), (334, 292, 6), (322, 290)], step=30), -7.5, 7.5, R(2.4, 2))
    body.add("signal", placed(trigger))
    dial = slab(stadium(t.at(276, 604), t.at(322, 560), 6.6, 30), 30, 38.5, R(1.8, 1), ())
    body.add("signal", placed(dial))
    body.add("graphite", placed(screw(*t.at(284, 604), 25, 5)))
    body.add("signal", placed(box(31, 14, 15, R(2.5, 1), r=3, x=t.at(630, 0)[0], y=t.at(0, 642)[1])))
    slope = -np.degrees(np.arctan2(108 - 68, 280 - 185))
    for material, w, h, high in (("shell", 27, 16, 0.9), ("signal", 20, 9.5, 2.4)):
        button = slab(rect(w, h, 4.7, step=36), -6, high, R(0.9, 1), ()).turn("x", -90).turn("z", -slope).move(*t.at(234, 70), 0)
        body.add(material, placed(button))

    # Sole: a plate with a fork for the blade, and the half tube that holds it.
    fork = outline([(-25, -39, 5), (143, -39, 8), (149, -30, 8), (149, 30, 8), (143, 39, 8), (-25, 39, 5), (-25, 16, 4), (-4, 9, 4), (22, 9, 4), (22, -9, 4), (-4, -9, 4), (-25, -16, 4)], step=45)
    body.add("metal", placed(slab(fork, 0, 5.2, R(1.4, 1), ()).turn("x", -90).move(0, SOLE, 0)))
    saddle = lathe([(0, 0), (23, 0, 1), (23, 70, 1), (0, 70)], 24, step=90).turn("z", -90).move(44, SOLE - 3, 0)
    body.add("metal", placed(saddle & box(80, 24, 60, x=79, y=SOLE + 12)))
    body.add("graphite", *map(placed, both(box(9, 0.8, 5, x=62, y=SOLE + 19.5, z=5))), placed(box(12, 0.8, 7, x=86, y=SOLE + 20.0)))
    body.add("metal", *(placed(box(152, 2.4, 5, R(0.9, 1), x=70, y=SOLE + 6, z=w)) for w in (-34, 34)))

    # Blade holder, wire guard, roller.
    body.add("graphite", placed(lathe([(0, 82), (9.4, 82, 1.6), (9.4, 103, 1.6), (0, 103)], 20, step=90).move(5.8, 0, 0)))
    body.add("signal", placed(lathe([(0, 102), (6.6, 102), (6.6, 112), (0, 112)], 18).move(5.8, 0, 0)))
    wire = [(-13, 114, 10), (-14, 98, 9), (-16, 86, 5.5), (-15, 62, 5.5), (-14, 53, 3), (-14, 51, 0), (-14, 53, -3), (-15, 62, -5.5), (-16, 86, -5.5), (-14, 98, -9), (-13, 114, -10)]
    body.add("metal", placed(tube(wire, 1.25, 7)))
    arm = slab(t.outline([(214, 700, 6), (262, 690, 10), (272, 706, 8), (236, 742, 10), (204, 748, 8), (196, 726, 10)], step=45), -5, 5, R(1.5, 1))
    body.add("graphite", placed(arm), placed(lathe([(0, -5.5), (6.2, -5.5, 1), (6.2, 5.5, 1), (0, 5.5)], 16, step=90).turn("x", 90).move(17.6, SOLE + 13, 0)))
    battery(body, (195.0, 146.5), 75.0, flip=True)

    blade = root.node("Blade")
    teeth, pitch = [], 3.6
    for k in range(17):
        teeth += [(0.0, 5 + k * pitch), (2.2, 5 + k * pitch + pitch * 0.45)]
    points = [(6.5, 0), (11, 7), (11, 84), (1.2, 84), (1.2, 5 + 17 * pitch), *teeth[::-1], (3, 0)]
    blade.add("metal", placed(slab(outline([(0.0, 0.0), *points[:1], *points[1:-1]]), -0.7, 0.7)))
    return root


ABOUT = dict(
    name="Jigsaw", origin="Tip of the blade, on the line of its teeth",
    motions=dict(Blade=dict(motion="slide", axis=[0, 1, 0], rangeM=[0, STROKE / 1000])),
    anchors=dict(sole=[0, SOLE / 1000, 0]))
