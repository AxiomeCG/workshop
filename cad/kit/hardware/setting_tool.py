"""The pliers that set a hollow wall anchor. Millimeters, in the frame of the anchor: the wall is Z = 0, the tool is on +Z.

The nose fits around the collar of `molly-anchor-m5` and the fork of the rod is under the head of its screw, so that both
files share one origin.
"""
import numpy as np

from anchors import COLLAR_DIAMETER, COLLAR_THICK, HEAD_DIAMETER, HEAD_HEIGHT, HEAD_OUT, M5, TIMES, about, along_z, inward
from common import across, cut
from gltf import Node
from solid import C, R, box, circle, ease, lathe, outline, slab, union

SQUEEZE, STROKE = 28.0, 14.0
ARM = STROKE / 2 / np.sin(np.radians(SQUEEZE / 2))  # The arm swings as far before the vertical as after it.
PIVOT = np.array([0, -28.5, 62.0])
NOSE_DIAMETER, NOSE_BORE, NOSE_END = 19.0, 5.6, 32.0
ROD, ROD_END = 4.9, 87.0
BODY_END, HALF = 84.0, 10.5  # the back of the housing, and half of its thickness
CHEEK = 4.0  # The lever runs between two cheeks, in a slot of twice this.
BALL = 2.6  # the round end of the arm, in the slot of the rod


def side(points, x0, x1, edge=(), r=0.0, step=30):
    """An outline of (z, y), given its thickness along X."""
    return across(slab(outline([(-p[0], *p[1:]) for p in points], r, step), x0, x1, edge))


def rod(profile, n=18):
    return inward(lathe(profile, n))


def setting_tool():
    root = Node("molly-setting-tool")
    jaws, handle, pull = (root.node(n) for n in ("Jaws", "Handle", "PullRod"))
    lever = root.node("Lever", PIVOT)

    # The nose stands on the collar and lets the head of the screw in from above.
    big = NOSE_DIAMETER / 2
    collar, seat = COLLAR_DIAMETER / 2 + 0.1, COLLAR_THICK + 0.02
    nose = rod([(NOSE_BORE, 0), (big - 0.8, 0), (big, 0.8), (big, 21), (big - 1.5, 22.5), (big - 1.5, NOSE_END), (NOSE_BORE, NOSE_END)], 28)
    recess = rod([(0, -1), (collar, -1), (collar, seat), (0, seat)], 28)
    jaws.add("gunmetal", cut(nose, recess, box(2 * collar, 20, 2, y=10, z=seat - 1), box(2 * NOSE_BORE, 20, 12, y=10, z=4)))

    # One piece of light grey: the housing, its two cheeks and the fixed handle, in front.
    shape = [(23, 13, 5), (BODY_END, 13, 5), (BODY_END, -10, 7), (77, -27, 10), (72, -42.5, 11), (52, -42.5, 6), (45.5, -50, 8), (43, -128, 7), (25, -128, 7), (29.5, -34, 14), (23, -13, 6)]
    body = side(shape, -HALF, HALF, R(3.0, 2), step=36)
    bore = rod([(0, 10), (big + 1, 10), (big + 1, 22.6), (big - 1.45, 22.6), (big - 1.45, NOSE_END + 0.05), (NOSE_BORE, NOSE_END + 0.05), (NOSE_BORE, 76), (ROD + 0.15, 76), (ROD + 0.15, 100), (0, 100)], 28)
    slot = box(2 * CHEEK, 57, 60, y=-31.5, z=78)
    pin = across(slab(circle(3.1, 14), -20, 20)).move(*PIVOT)
    handle.add("grip", cut(body, bore, slot, pin))
    handle.add("gunmetal", across(slab(circle(3.0, 14), -HALF - 0.4, HALF + 0.4, C(0.4))).move(*PIVOT))

    # The rod: a fork under the head of the screw, a pocket for the head, and a slot for the lever.
    under, head = COLLAR_THICK + HEAD_OUT - 0.05, HEAD_DIAMETER / 2 + 0.2
    wide = NOSE_BORE - 0.2
    front = rod([(0, 1.3), (wide, 1.3), (wide, 12), (ROD, 12.6), (ROD, ROD_END - 1), (ROD - 1, ROD_END), (0, ROD_END)])
    neck = union(rod([(0, 0), (M5 / 2 + 0.3, 0), (M5 / 2 + 0.3, 5), (0, 5)], 16), box(M5 + 0.6, 10, 5, y=5, z=2.5))
    top = under + HEAD_HEIGHT + 0.35
    pocket = union(rod([(0, under), (head, under), (head, top), (0, top)], 20), box(2 * head, 10, top - under, y=5, z=(top + under) / 2))
    middle = PIVOT[2] - STROKE / 2
    band = rod([(ROD - 0.48, 74.02), (ROD, 74.02), (ROD, 82.98), (ROD - 0.48, 82.98)])
    groove = rod([(ROD - 0.5, 74), (ROD + 1, 74), (ROD + 1, 83), (ROD - 0.5, 83)])
    pull.add("gunmetal", cut(front, neck, pocket, box(5.0, 20, 2 * BALL + 0.1, z=middle), groove))
    # It only comes out of the housing at the end of the stroke.
    pull.add("signal", band)

    # Drawn squeezed, about its pivot, then opened.
    a = np.radians(SQUEEZE / 2)
    up, over = ARM * np.array([np.sin(a), np.cos(a)]), np.array([np.cos(a), -np.sin(a)])
    line = lambda far, off: tuple(up * far + over * off)
    ball = across(slab(circle(BALL, 18), -2.2, 2.2)).move(0, up[1], up[0])
    arm = side([line(0, -8), line(0.5, -5.5), line(0.8, -1.3), line(1, -1.3), line(1, 1.3), line(0.8, 1.3), line(0.5, 5.5), line(0, 8)], -2.2, 2.2)
    plate = side([(-9.5, 5, 6), (8, 7, 6), (9, -10, 4), (6, -30, 1), (-10, -30, 1)], -CHEEK + 0.3, CHEEK - 0.3)
    grip = side([(-10.5, -20, 4), (4, -18.5, 5), (7, -60, 30), (3, -96, 6), (-13, -96, 6), (-10.5, -60, 40)], -9, 9, R(3.5, 2), step=30)
    hole = across(slab(circle(3.12, 14), -20, 20))
    lever.add("graphite", cut(union(ball, arm, plate, grip), hole).turn("x", -SQUEEZE))
    return root


def squeeze_clip():
    """From open to squeezed. Played backwards, it lets go."""
    turn = SQUEEZE * ease(TIMES, 0, 1)
    start = np.radians(-SQUEEZE / 2)
    return dict(name="Squeeze", times=TIMES, translations={"PullRod": along_z(ARM * (np.sin(start + np.radians(turn)) - np.sin(start)))}, rotations={"Lever": about("x", turn)})
