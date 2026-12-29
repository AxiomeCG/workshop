"""The miter saw: the lowest point of the blade once the arm is down is the origin. The user stands at +X.

`Arm` turns about Z: at 0 the blade is down, 5 mm under the table. The file shows it raised, as on the sheet. `Blade`
spins about Z inside it.
"""
import numpy as np

from gltf import Node
from solid import R, box, circle, lathe, outline, rect, sector, slab, stadium
from tools.common import Trace, battery, marks, saw_blade, screw, seam

RADIUS, TEETH = 108.0, 40
TABLE = 5.0  # Top of the table above the lowest point of the blade.
RAISED = 30.5  # Degrees.
CENTRE = -86.0  # Axis of the round table.


def build():
    root = Node("miter-saw")
    body = root.node("Body")
    t = Trace(0.59, 606, 738 + TABLE / 0.59)
    floor = t.at(0, 885)[1]

    def flat(shape, height):
        """Lays a drawing made as (u, -w) at a height."""
        return shape.turn("x", -90).move(0, height, 0)

    # Two side blocks on feet, and the bridge behind the table.
    foot = t.outline([
        (155, 853, 8), (182, 842, 10), (288, 842, 20), (322, 738, 8), (550, 738, 8), (576, 846, 20), (662, 850, 8), (662, 885), (546, 885, 6), (514, 840, 14), (356, 840, 14), (330, 885, 6), (155, 885)], step=90)
    well = flat(slab(circle(129, 40, CENTRE), -100, 40), 0)
    for side in (-1, 1):
        block = slab(foot, 104, 222, R(3, 1), ()) - well
        body.add("metal", block if side > 0 else block.mirror("z"))
        body.add("graphite", *(flat(slab(circle(4, 10, x, -side * 206), 0, 0.3), floor + 27.4) for x in (-250, 18)))
        body.add("graphite", marks([((-105 + 55, TABLE + 0.15, side * 176), 90)], (1, 0, 0), (0, 1, 0), 1.2))
    body.add("metal", box(66, 46, 216, R(3, 1), x=-186, y=TABLE - 23))

    # Protractor under the table, with its scale.
    scale = flat(slab(sector(100, 146, -62, 62, 18).move(CENTRE, 0), 0, 13), -60)
    body.add("metal", scale)
    angles = np.radians(np.arange(-50, 51, 5))
    spokes = np.c_[np.cos(angles), np.zeros(21), -np.sin(angles)]
    body.add("graphite", marks([([CENTRE, -46.8, 0] + q * (144 - size / 2), size) for q, size in zip(spokes, np.where(np.arange(-10, 11) % 3 == 0, 10, 5))], spokes, (0, 1, 0), 1.1))

    table = flat(slab(circle(126, 40, CENTRE), 0, 41, R(1.5, 1), ()), TABLE - 41)
    tongue = flat(slab(outline([(CENTRE, -34), (112, -34), (142, -24, 6), (142, 24, 6), (112, 34), (CENTRE, 34)]), 0, 43, R(2, 1)), TABLE - 43)
    groove = flat(slab(rect(236, 27, 3, 18, 0), 0, 4), TABLE - 2.2)
    body.add("metal", (table + tongue) - groove)
    kerf = flat(slab(rect(206, 4.5, 0, 18, 0), -1, 5), TABLE - 1.6)
    body.add("signal", flat(slab(rect(235, 26, 2.6, 18, 0), 0, 2.6, R(0.4, 1), ()), TABLE - 2.2) - kerf)
    body.add("graphite", flat(slab(rect(206, 4.5, 0, 18, 0), 0, 0.3), TABLE - 1.8))
    body.add("signal", box(5, 25, 9, R(1, 1), x=41.5, y=-24, z=30))

    # Handle of the table, and its cam lever.
    grip = [(0, 0), (8, 0), (8, 14), (17, 16), (19, 26), (19, 72), (15, 78), (0, 78)]
    body.add("graphite", lathe(grip, 16).turn("z", -90).move(140, -20, 0))
    body.add("graphite", slab(t.outline([(706, 815, 6), (752, 818, 10), (800, 830, 10), (868, 836, 8), (882, 858, 8), (850, 862, 8), (780, 852, 10), (712, 852, 6)], step=90), -9, 9, R(2.5, 1)))

    # The fence, open for the blade, with a rule on its face.
    fence = [(9, TABLE - 2), (214, TABLE - 2), (214, 76, 3), (172, 76, 5), (160, 56, 5), (22, 56, 3), (9, 30, 3)]
    for side in (-1, 1):
        plate = slab(outline([(side * x, y, *r) for x, y, *r in fence]), -4.5, 4.5, R(1, 1)).turn("y", 90)
        body.add("metal", plate.move(-108, 0, 0))
        rule = [((-103.3, TABLE + 4 + size / 2, side * (34 + k * 10)), size) for k, size in enumerate([12 if k % 5 == 0 else 7 for k in range(18)])]
        body.add("graphite", marks(rule, (0, 1, 0), (1, 0, 0)))

    # Column and bevel knob.
    column = slab(t.outline([(236, 795), (236, 610, 20), (262, 556, 34), (300, 556, 34), (326, 600, 20), (326, 795)], step=30), -31, 31, R(3, 1)) - box(200, 90, 38, x=-196, y=122)
    body.add("metal", column, box(40, 30, 54, R(3, 1), x=-150, y=20))
    body.add("graphite", slab(t.outline([(146, 628, 8), (180, 628, 8), (190, 700, 20), (180, 774, 8), (146, 774, 8)], step=45), -13, 13, R(3, 1)), lathe([(0, 0), (9, 0), (9, 40), (0, 40)], 12).turn("z", -90).move(-250, t.at(0, 702)[1], 0))
    body.add("graphite", *(screw(*t.at(272, 597), z, 7, toward) for z, toward in ((31, 1), (-31, -1))))

    # Hold-down clamp on the near side.
    post = lathe([(0, 0), (5, 0), (5, 86), (0, 86)], 10)
    body.add("metal", post.move(-70, TABLE, 196), post.scale(0.8, 0.62, 0.8).move(-70, TABLE + 14, 160), slab(stadium((160, 0), (196, 0), 9, 45), -5.5, 5.5, R(1.2, 1)).turn("x", 90).turn("y", -90).move(-70, TABLE + 54, 0), lathe([(0, 0), (12, 0), (12, 4), (5, 9), (0, 9)], 12).move(-70, TABLE + 8, 160))
    a = np.arange(12) / 12 * 2 * np.pi
    star = np.where(np.arange(12) % 2 == 0, 14.0, 12.0)
    body.add("signal", flat(slab(outline(np.c_[star * np.cos(a), star * np.sin(a)].tolist()), 0, 15, R(1.5, 1)), TABLE + 66).move(-70, 0, 160))
    body.add("signal", box(16, 9, 9, R(2, 1), x=-108, y=TABLE + 2, z=225), box(9, 20, 9, R(2, 1), x=-164, y=30, z=36))

    # Everything that swings, drawn raised about the hinge.
    pivot = np.array(t.at(272, 597))
    arm = root.node("Arm", (*pivot, 0), (0, 0, np.sin(np.radians(RAISED) / 2), np.cos(np.radians(RAISED) / 2)))

    def hung(shape):
        return shape.move(-pivot[0], -pivot[1], 0).turn("z", -RAISED)

    hub = np.array(t.at(543, 398))
    edge = np.degrees(np.arctan2(398 - 290, 720 - 543))
    guard = slab(sector(24, 130, edge, 196, 26).move(*hub), -20, 14, R(5, 2), ()) - slab(circle(122, 32, *hub), -15, 9)
    arm.add("metal", hung(guard))
    arm.add("graphite", hung(seam(np.array([hub + 88 * np.array([np.cos(q), np.sin(q)]) for q in np.radians(np.linspace(edge + 2, 128, 14))]), 14, 0.7)))
    arm.add("graphite", hung(seam(outline([tuple(hub + r * np.array([np.cos(np.radians(q)), np.sin(np.radians(q))])) for r, q in ((98, 98), (98, 128), (120, 128), (120, 98))], 2), 14, 0.7)))
    # The lower guard, a rim that leaves the teeth in sight.
    rim = slab(sector(112.5, 118.5, -166, edge + 4, 32).move(*hub), -8, 8)
    arm.add("metal", hung(rim))
    beam = slab(t.outline([(232, 520, 14), (290, 438, 14), (352, 372, 30), (470, 330, 30), (520, 420, 20), (470, 470, 20), (332, 578, 10), (290, 566, 10)], step=30), -28, 13, R(5, 2))
    arm.add("shell", hung(beam))
    ear = slab(t.outline([(166, 520, 12), (190, 498, 12), (222, 510, 20), (318, 570, 20), (322, 600, 24), (292, 632, 24), (250, 622, 24), (214, 566, 30), (178, 540, 14)], step=36), -18.4, 18.4, R(1.5, 1))
    arm.add("metal", hung(ear))
    link = [slab(outline([(*t.at(*a[:2]), *(r * 0.59 for r in a[2:])) for a in [(170, 528, 14), (178, 500, 14), (262, 410, 30), (440, 344, 40), (522, 300, 14), (546, 318, 14), (534, 338, 14), (450, 376, 40), (286, 436, 40), (206, 526, 14), (190, 536, 14)]], step=45), 15, 21, R(1.5, 1), ())]
    arm.add("graphite", *map(hung, link))
    arm.add("metal", hung(screw(*t.at(188, 520), 21, 4.5)), hung(screw(*t.at(530, 320), 21, 4)))
    coil = [(13 if k % 2 else 10.5, -17 + k * 5) for k in range(8)]
    arm.add("graphite", hung(lathe([(0, -17), *coil, (0, 18)], 12).turn("z", 20).move(*t.at(388, 568), 0)))

    # Motor on the far side.
    for material, profile in (("shell", [(0, 0), (41, 0), (41, 24), (37.5, 28), (37.5, 92), (0, 92)]), ("graphite", [(0, 92), (38.6, 92), (38.6, 106, 8), (30, 116), (0, 116)])):
        arm.add(material, hung(lathe(profile, 24, step=60).turn("x", -90).move(hub[0] + 24, hub[1] + 16, -20)))
    arm.add("graphite", hung(lathe([(0, 0), (9, 0), (9, 2), (5, 2), (5, 1), (0, 1)], 10).turn("z", -90).move(hub[0] + 24 + 36.6, hub[1] + 16, -88)))

    # The handle: a loop across the saw, drawn as (-w, distance from the guard).
    ring = outline([(-14, -26), (-14, 62, 22), (14, 100, 22), (112, 100, 26), (132, 78, 24), (132, 26, 30), (92, -4, 24), (26, -26)], step=30)
    hole = outline([(17, 12, 12), (17, 58, 12), (28, 69, 10), (94, 69, 12), (101, 60, 10), (101, 36, 16), (78, 16, 14), (40, 12, 14)], step=45)
    loop = slab([ring, hole], -16, 16, R(9.5, 2))
    skin = slab([ring.grow(0.8), hole.grow(-0.8)], -16.8, 16.8, R(9.5, 2)) & slab(outline([(24, 60), (30, 120), (106, 120), (106, 60), (60, 60)]), -40, 40)
    lean = np.degrees(np.arctan2(95, 130))
    foot_ = np.array(t.at(664, 170))

    def held(shape):
        # (x, y, z) of the drawing: across the saw, along the handle, and its thickness.
        along = np.array([np.cos(np.radians(lean)), np.sin(np.radians(lean)), 0])
        across = np.array([0, 0, -1.0])
        m = np.eye(4)
        m[:3, 0], m[:3, 1], m[:3, 2] = across, along, np.cross(across, along)
        m[:3, 3] = [*foot_, 0]
        return hung(shape.matrix(m))

    arm.add("shell", held(loop))
    arm.add("graphite", held(skin))
    arm.add("signal", held(slab(outline([(34, 72), (34, 58, 6), (58, 50, 12), (84, 60, 6), (84, 72)]), -7, 7, R(2, 1))))
    arm.add("signal", hung(slab(outline([(-13, -11, 2), (13, -11, 2), (13, 11, 2), (-13, 11, 2)]), -4, 17, R(2.5, 1)).turn("z", -40).move(*t.at(702, 232), 0)))

    pack = np.array(t.at(150, 385))
    tilt = -56.0
    normal = np.array([np.cos(np.radians(tilt + 90)), np.sin(np.radians(tilt + 90))])
    battery(arm, tuple(pack + normal * 16.8), tilt, face=hung, w=-26)
    mount = slab(outline([(-46, -14), (44, -14), (40, 26, 8), (-24, 34, 8)]), -60, 8, R(6, 2)).turn("z", tilt).move(*(pack + normal * 16.8), 0)
    arm.add("shell", hung(mount))

    centre = (rotate(hub - pivot, -RAISED))
    blade = arm.node("Blade", (*centre, 0))
    blade.add("metal", saw_blade(RADIUS, TEETH, 2.2, 7.0))
    blade.add("graphite", lathe([(0, 0), (26, 0), (26, 2.4), (15, 5), (0, 5)], 20).turn("x", 90).move(0, 0, 1))
    blade.add("graphite", seam(circle(74, 32), 1.1, 0.7))
    blade.add("metal", slab(circle(8, 6), 5, 10, R(1, 1), ()))
    return root


def rotate(q, degrees):
    a = np.radians(degrees)
    return np.array([q[0] * np.cos(a) - q[1] * np.sin(a), q[0] * np.sin(a) + q[1] * np.cos(a)])


ABOUT = dict(
    name="Miter saw", origin="Lowest point of the blade when the arm is down",
    motions=dict(
        Arm=dict(motion="turn", axis=[0, 0, 1], rangeRad=[0, round(float(np.radians(RAISED)), 4)], note="0 is down, at the end of the cut. The file shows it raised."),
        Blade=dict(motion="spin", axis=[0, 0, -1], note="216 mm.")),
    anchors=dict(table=[0, TABLE / 1000, 0]))
