"""The parts in one piece: dowel, wood screw, corner bracket, threaded insert, magnet, wedge key, drawbore peg. Millimeters, +Y up."""
import numpy as np

from common import countersink, cross, cut, thread, upright
from gltf import Node
from solid import C, circle, lathe, outline, slab, union


def fluted(radius, depth, count, land=0.55):
    """A round outline with `count` grooves. The lands on the axes have a point in
    their middle, so that the size across is exact."""
    points = []
    step = 2 * np.pi / count
    for k in range(count):
        for r, at in ((radius, -land / 2), (radius, 0), (radius, land / 2), (radius - depth, 0.5)):
            if at == 0 and k % (count // 4):
                continue
            a = (k + at) * step
            points.append((r * np.cos(a), r * np.sin(a)))
    return outline(points)


DOWEL_DIAMETER, DOWEL_LENGTH = 8.0, 40.0


def dowel():
    root = Node("dowel-8x40")
    root.add("birch", upright(slab(fluted(DOWEL_DIAMETER / 2, 0.45, 20), -DOWEL_LENGTH / 2, DOWEL_LENGTH / 2, C(0.9, 1.4))))
    return root


SCREW_DIAMETER, SCREW_LENGTH, SCREW_HEAD = 4.0, 40.0, 8.0


def wood_screw():
    root = Node("wood-screw-4x40")
    head, core, point = SCREW_HEAD / 2, 1.3, 6.0
    body = lathe([(0, -SCREW_LENGTH), (core, -SCREW_LENGTH + point), (core, -15.5), (1.45, -15), (1.45, -3.6), (head, -0.5), (head, 0), (0, 0)], 32)

    def tip(y):
        return float(np.clip((y + SCREW_LENGTH) / point, 0.12, 1))

    root.add("zinc", cut(body, cross(4.4, 1.0, 0, 2.3)))
    root.add("zinc", thread(core, SCREW_DIAMETER / 2, 1.8, -SCREW_LENGTH + 1.0, -15.5, 20, 0.62, 0.6, tip))
    return root


BRACKET_LENGTH, BRACKET_WIDTH, BRACKET_THICK = 30.0, 15.0, 2.5
BRACKET_BEND = 1.5  # inside. The outside turns about the same centre: 4 mm.
BRACKET_HOLE, BRACKET_SEAT, BRACKET_HOLE_AT = 4.4, 8.2, 23.0


def corner_bracket():
    root = Node("corner-bracket-30")
    a, t, w = BRACKET_LENGTH, BRACKET_THICK, BRACKET_WIDTH / 2
    angle = slab(outline([(0, 0, BRACKET_BEND + t), (a, 0), (a, t), (t, t, BRACKET_BEND), (t, a), (0, a)], step=11), -w, w, C(0.3))
    rib = slab(outline([(t - 0.5, t - 0.5), (17, t - 0.5), (17, t), (t, 17), (t - 0.5, 17)]), -1.25, 1.25)
    # One hole in the middle of each wing, for the head of a 4 x 40 screw.
    seat = countersink(BRACKET_HOLE, BRACKET_SEAT, t, 32).move(BRACKET_HOLE_AT, 0, 0)
    root.add("zinc", cut(union(angle, rib), seat, seat.matrix([[0, 1, 0], [1, 0, 0], [0, 0, 1]])))
    return root


INSERT_DIAMETER, INSERT_LENGTH, INSERT_BORE = 6.0, 6.0, 4.0


def threaded_insert():
    root = Node("threaded-insert-m4")
    h, bore = INSERT_LENGTH / 2, INSERT_BORE / 2
    root.add("brass", lathe([(bore + 0.25, -h), (2.45, -h), (2.6, -h + 0.5), (2.6, h - 0.1), (2.5, h), (bore + 0.25, h), (bore, h - 0.25), (bore, -h + 0.25)], 28))
    # Two knurled bands, slanted against each other so that the insert neither turns nor comes out.
    for low, high, slant in ((-h + 0.6, -0.55, 1), (0.55, h - 0.15, -1)):
        band = upright(slab([fluted(INSERT_DIAMETER / 2, 0.35, 20, 0.3), circle(2.3, 16)], low, high, C(0.1), ()))

        def twist(p, low=low, slant=slant):
            a = slant * (p[:, 1] - low) / 2.3 * np.radians(18)
            c, s = np.cos(a), np.sin(a)
            return np.c_[p[:, 0] * c + p[:, 2] * s, p[:, 1], -p[:, 0] * s + p[:, 2] * c]

        root.add("brass", band.warp(twist))
    root.add("brass", thread(bore, 1.65, 0.7, -h + 0.4, h - 0.4, 14, 0.8, 0.5))
    return root


MAGNET_DIAMETER, MAGNET_LENGTH, MAGNET_CHAMFER = 8.0, 3.0, 0.3


def magnet():
    root = Node("magnet-8x3")
    r, h, c = MAGNET_DIAMETER / 2, MAGNET_LENGTH / 2, MAGNET_CHAMFER
    root.add("chrome", lathe([(0, -h), (r - c, -h), (r, -h + c), (r, h - c), (r - c, h), (0, h)], 64))
    return root


WEDGE_WIDTH, WEDGE_LENGTH, WEDGE_THICK, WEDGE_TAPER, WEDGE_EDGE = 14.0, 45.0, 10.0, 5.0, 1.2


def wedge_key():
    """One face is plumb and the other leans by the taper, like the mortise it is driven in."""
    root = Node("wood-wedge-key")
    w, h, c = WEDGE_WIDTH / 2, WEDGE_LENGTH / 2, WEDGE_EDGE
    foot = w - (WEDGE_LENGTH - 2 * c) * np.tan(np.radians(WEDGE_TAPER))
    side = outline([(-w, -h + c), (-w + c, -h), (foot - c, -h), (foot, -h + c), (w, h - c), (w - c, h), (-w + c, h), (-w, h - c)])
    root.add("oak", slab(side, -WEDGE_THICK / 2, WEDGE_THICK / 2, C(0.8)))
    return root


PEG_DIAMETER, PEG_LENGTH, PEG_TIP = 10.0, 48.0, 7.0


def drawbore_peg():
    """Eight flats that narrow from the head to a pointed tip, which finds the offset hole of the tenon."""
    root = Node("drawbore-peg")
    a = np.arange(8) * np.pi / 4
    flats = outline(list(zip(PEG_DIAMETER / 2 * np.cos(a), PEG_DIAMETER / 2 * np.sin(a))))
    (body,), (tip,) = C(1.0, PEG_LENGTH - 4 - PEG_TIP), C(2.0, PEG_TIP)
    taper = [body + [0, PEG_TIP, 0, 0], tip + [1.0, 0, 0, 0]]
    root.add("oak", upright(slab(flats, -PEG_LENGTH / 2, PEG_LENGTH / 2, C(0.8), taper)))
    return root
