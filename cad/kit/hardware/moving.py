"""The parts with nodes that move: the drawer slide, the two hinges and the cam lock. Millimeters, +Y up."""
import numpy as np

from common import across, countersink, cross, cut, thread, upright
from gltf import Node
from solid import C, Outline, R, ball, box, circle, lathe, outline, rect, sector, slab, union

# ---------------------------------------------------------------------------------------------------- drawer slide

SLIDE_LENGTH, SLIDE_HEIGHT, SLIDE_THICK = 300.0, 35.0, 12.5
SHEET = 1.2
BALL = 1.35


def channel(back, front, half, lip=0.0):
    """A C of sheet metal, extruded along the slide. Its web is at x = `back`, its flanges end at x = `front`."""
    side = np.sign(front - back)
    web = back + side * SHEET
    top = [(back, half, 1.0), (front, half)] + ([(front, half - SHEET - lip), (front - side * SHEET, half - SHEET - lip)] if lip else [(front, half - SHEET)])
    if lip:
        top.append((front - side * SHEET, half - SHEET))
    top.append((web, half - SHEET))
    points = top + [(q[0], -q[1], *q[2:]) for q in top[::-1]]
    return slab(outline(points, step=45), -SLIDE_LENGTH / 2, SLIDE_LENGTH / 2)


def oblong(long, high, n=8):
    """A slot with round ends, or a round hole when both sizes are the same."""
    if long == high:
        return circle(long / 2, 2 * n)
    r, turn = min(long, high) / 2, 0 if long > high else np.pi / 2
    a = np.linspace(-np.pi / 2, np.pi / 2, n + 1) + turn
    half = np.c_[np.cos(a), np.sin(a)]
    away = (max(long, high) / 2 - r) * np.array([np.cos(turn), np.sin(turn)])
    normal = np.vstack([half, -half])
    return Outline(np.vstack([half * r + away, -half * r - away]), normal, normal)


def slots(places):
    """Tools that go through a web: (z, length along z, length along y)."""
    return [across(slab(oblong(long, high), -5, 20)).move(0, 0, z) for z, long, high in places]


def ball_race(x, y, start, end, count=6):
    """The two carbon cages of a pair of rails, above and below, with their balls."""
    cage, balls = [], []
    for side in (1, -1):
        cage.append(box(4.0, 1.0, end - start, x=x, y=side * y, z=(start + end) / 2))
        for z in np.linspace(start + 0.5, end - 0.5, count):
            balls.append(ball(BALL, 8, 5).move(x, side * y, z))
    return cage, balls


def drawer_slide():
    root = Node("drawer-slide-300")
    outer, middle, inner = (root.node(n) for n in ("OuterRail", "MiddleRail", "InnerRail"))
    round_, long, high = (4.4, 4.4), (10, 4.4), (4.4, 9)
    outer.add("zinc", cut(channel(0, 10.5, SLIDE_HEIGHT / 2, 0.8), *slots([(-128, *round_), (128, *round_), (-96, *long), (96, *long), (0, *high)])))
    middle.add("zinc", cut(channel(2.4, 10.8, 13.5), *slots([(-96, 34, 12), (96, 34, 12), (0, 34, 12)])))
    inner.add("zinc", cut(channel(SLIDE_THICK, 4.6, 9.5), *slots([(-128, *round_), (128, *round_), (-80, *long), (80, *long), (0, *high)])))
    # Both races ride with the middle rail: its rear half never leaves the outer rail, its front half never leaves the
    # inner one, so that no ball shows in the open, up to the full travel.
    for x, y, start, end in ((6.4, 14.9, -146, -4), (7.4, 10.9, 4, 146)):
        cage, balls = ball_race(x, y, start, end)
        middle.add("graphite", *cage)
        middle.add("nickel", *balls)
    return root


# ------------------------------------------------------------------------------------------------------- cup hinge

CUP_DIAMETER, CUP_DEPTH = 35.0, 12.0
CUP_X, DOOR_Z = 8.0, 6.0
PANEL_X = -5.0


def flat(points, low, high, edge=(), r=0.0, step=30):
    """A profile of (x, distance behind the pivot), given its height along Y."""
    return upright(slab(outline(points, r, step), low, high, edge))


def cup_hinge():
    root = Node("cup-hinge-35")
    cup, arm = root.node("Cup"), root.node("Arm")
    r = CUP_DIAMETER / 2
    face = DOOR_Z
    # Turned about Y with its mouth up, then laid down: the mouth looks to -Z, out of the door.
    bowl = lathe([(0, -CUP_DEPTH), (r - 0.8, -CUP_DEPTH), (r, -CUP_DEPTH + 0.8), (r, 0), (r - 1.4, 0), (r - 1.4, -CUP_DEPTH + 1.4), (0, -CUP_DEPTH + 1.4)], 36)
    cup.add("zinc", bowl.turn("x", -90).move(CUP_X, 0, face))
    # Two ears, with screws 48 mm apart and 6 mm behind the centre of the cup.
    ears = slab([outline([(-16, -16, 6), (0, -16, 1), (0, -30.5, 6), (12, -30.5, 6), (18.5, -16, 6), (18.5, 16, 6), (12, 30.5, 6), (0, 30.5, 6), (0, 16, 1), (-16, 16, 6)], step=45), circle(r - 3.5, 28)], 0, 1.2, R(0.3, 1), ())
    seats = [countersink(4.2, 7.2, n=16).turn("x", 90).move(6, y, 1.2) for y in (-24, 24)]
    plate = cut(ears, *seats)
    heads = [cut(lathe([(0, -1.1), (2.2, -1.1), (3.4, 0), (0, 0)], 14), cross(4.0, 0.9, 0, 0.9, 0)).turn("x", 90).move(6, y, 1.15) for y in (-24, 24)]
    for shape in (plate, *heads):
        # The face of the plate looks to -Z.
        cup.add("zinc", shape.turn("y", 180).mirror("x").move(CUP_X, 0, face))
    # The lugs that carry the pin stand on the floor of the cup.
    lug = [(-2.9, -1.6, 1.4), (-1.6, 2.9, 1.4), (1.6, 2.9, 1.4), (2.9, -1.6, 1.4), (6.5, -16.9), (-2.9, -16.9)]
    cup.add("zinc", *(flat(lug, low, low + 1.5, step=45) for low in (-7.5, 6.0)))
    cup.add("nickel", lathe([(0, -8.1), (1.3, -8.1), (1.5, -7.9), (1.5, 7.9), (1.3, 8.1), (0, 8.1)], 14))

    # The arm leaves the pin, steps aside, and covers the plate that is screwed to the side of the cabinet.
    eye = upright(slab(circle(2.6, 14), -5.6, 5.6)) + flat([(-1.2, 0), (-1.2, 15), (3.4, 21.5), (3.4, 26), (5, 26), (5, 20.4), (1.2, 14.4), (1.2, 0)], -5.6, 5.6)
    cover = flat([(-2.2, 23), (-2.2, 64), (5, 64, 2), (5, 23)], -8, 8) - flat([(-3, 22), (-3, 65), (3.6, 65), (3.6, 22)], -6.8, 6.8)
    screws = [(-33, 3.1), (-54, 3.1)]
    lever = cut(eye + cover, *(lathe([(0, 2), (q, 2), (q, 7), (0, 7)], 18).matrix([[0, 1, 0], [-1, 0, 0], [0, 0, 1]]).move(0, 0, z) for z, q in screws))
    lever = cut(lever, lathe([(0, -9), (1.55, -9), (1.55, 9), (0, 9)], 14))
    arm.add("zinc", lever)
    to_x = np.array([[0.0, 1, 0], [-1, 0, 0], [0, 0, 1]])
    for (z, q) in screws:
        head = cut(lathe([(0, 2.0), (q - 0.25, 2.0), (q - 0.25, 4.6), (0, 4.6)], 14), cross(4.0, 0.9, 4.6, 1.4, 0))
        arm.add("nickel", head.matrix(to_x).move(0, 0, z))
    # The cross-shaped plate, flat on the side of the cabinet. (u, v) are -z and y.
    wing = outline([(18, -5), (28, -7, 3), (31, -21, 4), (45, -21, 4), (48, -7, 3), (64, -7, 3), (64, 7, 3), (48, 7, 3), (45, 21, 4), (31, 21, 4), (28, 7, 3), (18, 5)], step=45)
    base = across(slab(wing, PANEL_X, PANEL_X + 2, R(0.4, 1), ()))
    seats = [countersink(4.2, 7.0, n=16).matrix(to_x).move(PANEL_X + 2, y, -38) for y in (-16, 16)]
    arm.add("zinc", cut(base, *seats), box(5.4, 11, 42, C(0.4), x=PANEL_X + 4.6, z=-42))
    for y in (-16, 16):
        arm.add("zinc", cut(lathe([(0, -1.1), (2.2, -1.1), (3.3, 0), (0, 0)], 14), cross(3.8, 0.9, 0, 0.9, 0)).matrix(to_x).move(PANEL_X + 1.95, y, -38))
    return root


# ------------------------------------------------------------------------------------------------------ butt hinge

LEAF_LENGTH, HINGE_WIDTH, LEAF_THICK = 40.0, 30.0, 1.5
KNUCKLE = 2.2
PIN = 0.9


def butt_hinge():
    root = Node("butt-hinge-40")
    fixed, moving = root.node("FixedLeaf"), root.node("MovingLeaf")
    step, play = LEAF_LENGTH / 5, 0.12
    # The wood is on the plane of the pin, on the +Y side, and the heads of the screws are on the other.
    low = -LEAF_THICK

    def leaf(mine):
        """Drawn towards +Z. `mine` are the knuckles, out of five, that belong to it."""
        edge, wide = KNUCKLE + 0.3, HINGE_WIDTH / 2
        plate = upright(slab(rect(LEAF_LENGTH, wide - edge, 0, 0, -(wide + edge) / 2), low, low + LEAF_THICK))
        parts = [plate]
        for k in mine:
            a, b = -LEAF_LENGTH / 2 + k * step + (play if k else 0), -LEAF_LENGTH / 2 + (k + 1) * step - (play if k < 4 else 0)
            barrel = across(slab(circle(KNUCKLE, 24), a, b))
            tongue = upright(slab(outline([(a, -edge - 0.5), (b, -edge - 0.5), (b, 0), (a, 0)]), low, low + LEAF_THICK))
            parts += [barrel, tongue]
        bore = across(slab(circle(PIN + 0.05, 16), -30, 30))
        return cut(union(*parts), bore, *(countersink(3.2, 6.0, LEAF_THICK).mirror("y").move(x, 0, 9) for x in (-12, 12)))

    fixed.add("brass", leaf((1, 3)).turn("y", 180))
    moving.add("brass", leaf((0, 2, 4)))
    fixed.add("brass", across(slab(circle(PIN, 16), -LEAF_LENGTH / 2, LEAF_LENGTH / 2, C(0.2))))
    return root


# -------------------------------------------------------------------------------------------------------- cam lock

CAM_DIAMETER, CAM_DEPTH = 15.0, 12.0
BOLT_DIAMETER, BOLT_LENGTH = 6.0, 34.0
BOLT_Y, BOLT_START = -8.0, -1.5
FLANGE_DIAMETER, FLANGE_START, FLANGE_END = 8.0, 19.4, 21.0


def cam_lock():
    root = Node("cam-lock-15")
    cam, bolt = root.node("Cam"), root.node("Bolt")
    r = CAM_DIAMETER / 2
    body = lathe([(0, -CAM_DEPTH), (r - 0.5, -CAM_DEPTH), (r, -CAM_DEPTH + 0.5), (r, -0.4), (r - 0.4, 0), (0, 0)], 48)
    # A room for the head of the bolt, the opening it comes in by, and the slot its neck runs in when the cam turns.
    room = lathe([(0, BOLT_Y - 3.1), (5.4, BOLT_Y - 3.1), (5.4, BOLT_Y + 3.1), (0, BOLT_Y + 3.1)], 32)
    door = upright(slab(sector(4.5, 9, -27, 27, 6), BOLT_Y - 3.1, BOLT_Y + 3.1))
    slot = upright(slab(sector(4.5, 9, 0, 200, 24), BOLT_Y - 1.8, BOLT_Y + 1.8))
    arrow = outline([(4.0, -0.55), (5.0, -0.55), (5.0, -1.5), (6.7, 0), (5.0, 1.5), (5.0, 0.55), (4.0, 0.55)])
    # The arrow stands in a sunken field, and its top is flush with the panel.
    field = upright(slab([sector(3.85, 6.95, -34, 34, 8), arrow], -0.6, 1))
    cam.add("zamak", cut(body, room, door, slot, cross(7.2, 1.5, 0, 3.0, 0.25), field))
    # The floor of the field stays rough from the mould, so that the bright arrow is easy to read.
    cam.add("cast", upright(slab([sector(3.8, 7.0, -34.5, 34.5, 8), arrow.grow(-0.04)], -0.8, -0.55)))

    def turned(profile, n=24):
        """A profile of (radius, distance from the axis of the cam), laid along +X."""
        return lathe(profile, n).turn("z", -90).move(0, BOLT_Y, 0)

    end, big, stop = BOLT_START + BOLT_LENGTH, BOLT_DIAMETER / 2, FLANGE_DIAMETER / 2
    bolt.add("zinc", turned([(0, BOLT_START), (2.2, BOLT_START), (2.7, BOLT_START + 0.5), (2.7, 1.0), (1.5, 2.2), (1.5, 8.2), (big - 0.4, 8.2), (big, 8.6), (big, FLANGE_START), (stop - 0.3, FLANGE_START), (stop, FLANGE_START + 0.3), (stop, FLANGE_END - 0.3), (stop - 0.3, FLANGE_END), (2.2, FLANGE_END), (2.2, end - 1.6), (1.2, end), (0, end)]))
    bolt.add("zinc", thread(2.2, big, 1.6, 21.8, end - 1.4, 20).turn("z", -90).move(0, BOLT_Y, 0))
    return root
