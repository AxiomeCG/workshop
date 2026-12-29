"""The orbital sander: centre of the abrasive disc at the origin, disc in the XZ plane, front to +X.

`Pad` turns about Y. The orbit is a small circle on top of that turn: move `Pad` by 1.25 mm in X and Z to show it.
"""

from gltf import Node
from solid import R, box, cut, ease, lathe, rect, slab, stadium
from tools.common import Trace, battery, both, onto, overmold, placed, seam, slots

PAD = 75.0  # Radius: a 150 mm disc.


def build():
    root = Node("orbital-sander")
    body = root.node("Body")
    t = Trace(0.33, 295, 637)

    # The skirt is round, the head is a palm grip: they meet at the shoulder.
    skirt = lathe([(0, 19), (66, 19, 2), (67.6, 24, 3), (67.6, 47, 3), (55, 65, 10), (47, 74), (0, 74)], 56, step=30)
    whole = t.outline([
        (150, 520), (140, 430, 30), (153, 330, 30), (150, 268, 26), (104, 226, 40), (98, 160, 40), (128, 108, 40), (250, 88, 90), (420, 98, 30), (488, 106, 10), (522, 152, 14),
        (516, 384, 14), (476, 386, 24), (456, 420, 24), (470, 520)], step=15)

    def half(q):
        u, v = q[:, 0], q[:, 1]
        return 30 + 7 * ease(v, 112, 142) + 16 * (1 - ease(v, 62, 92)) + 2.0 * ease(u, 52, 66)

    def soft(q):
        return 1 - 0.72 * ease(q[:, 0], 44, 62)

    shell = slab(whole, lambda q: -half(q), half, R(18, 3), grid=15, soft=soft)
    vents = [stadium(t.at(x + 6, y), t.at(x + w - 6, y), 1.7, 90) for x, w in ((240, 78), (330, 70)) for y in (170, 191)]
    shell, floors = slots(shell, vents, half, 1.6)
    body.add("graphite", *map(placed, floors))
    face = onto(shell)
    slit = [box(74, 6.5, 40, r=3, x=4, y=31, z=side * 68) for side in (-1, 1)]
    body.add("shell", placed(cut(skirt, *slit)))
    body.add("graphite", placed(lathe([(40, 26), (63.5, 26), (63.5, 36), (40, 36)], 48)))

    grip = t.outline([
        (60, 40), (424, 40), (412, 118, 10), (398, 140, 12), (250, 140, 20), (216, 160, 20), (212, 196, 14), (232, 218, 14), (392, 226, 6), (374, 284, 12), (358, 296, 10), (248, 302, 14),
        (234, 318, 14), (218, 396, 12), (206, 410, 12), (60, 410)], step=30)
    shell, rubber = overmold(shell, whole, half, R(18, 3), [grip], 15, soft, 0.9)
    body.add("shell", placed(shell))
    body.add("graphite", *map(placed, rubber))
    panel = t.outline([(262, 318, 10), (390, 312, 12), (398, 400, 12), (386, 410, 10), (246, 410, 10), (244, 398, 10)], step=45)
    body.add("graphite", *map(placed, both(seam(panel, face, 0.55))))

    # The switch, at the tip of the head.
    switch = slab(rect(21, 23, 4, step=45), -3, 1.6, R(1.6, 1), ())
    frame = slab(rect(26, 28, 6, step=45), -5, 0.4, R(1.4, 1), ())
    for material, part in (("shell", frame), ("signal", switch)):
        body.add(material, placed(part.turn("y", -90).turn("z", 3).move(t.at(97, 0)[0] - 0.6, t.at(0, 186)[1], 0)))

    # Dust port and its box, tilted up to the back.
    def tilted(profile, n=36, **more):
        return placed(lathe(profile, n, **more).turn("z", -90).turn("z", 6.3).move(*t.at(560, 526), 0))

    body.add("shell", tilted([(0, -34), (17, -34), (15, 3), (0, 3)], 24))
    body.add("graphite", tilted([(0, 0), (17, 0, 1), (18.5, 24), (0, 24)]), tilted([(18, 24), (24, 24), (32, 32), (32, 54, 1), (26, 54), (18, 40)]), tilted([(0, 114), (32, 114, 1), (32, 131, 5), (0, 132)], step=45))
    body.add("smoke", tilted([(31, 54), (31, 114), (29.8, 114), (29.8, 54)]))
    body.add("shell", tilted([(0, 40), (15, 40), (15, 92), (12, 95), (0, 95)], 16))
    body.add("graphite", tilted([(0, 38), (30, 38), (30, 53), (0, 53)], 20), tilted([(0, 112), (30, 112), (30, 114.5), (0, 114.5)], 20))

    battery(body, (76.6, 135.7), 90, flip=True)

    pad = root.node("Pad")
    pad.add("graphite", placed(lathe([(0, 1.6), (PAD - 0.4, 1.6), (PAD, 3.5, 0.6), (63.5, 17, 1), (0, 17)], 60, step=60)))
    pad.add("metal", placed(lathe([(0, 0), (PAD, 0), (PAD, 1.6), (0, 1.6)], 60)))
    return root


ABOUT = dict(
    name="Orbital sander", origin="Centre of the abrasive disc, on the wood",
    motions=dict(Pad=dict(motion="spin", axis=[0, 1, 0], note="150 mm. It also moves on a circle of 1.25 mm in X and Z.")))
