"""What holds a cabinet on a wall: a hollow wall anchor, a nylon plug, a lag screw. Millimeters.

The wall is the plane Z = 0. All of them go into it towards -Z, and their heads are on the +Z side.
"""
from functools import lru_cache

import numpy as np
from scipy.optimize import brentq, fsolve

from common import across, cross, cut, thread, upright
from gltf import Node
from solid import C, _Soup, box, circle, ease, lathe, outline, slab, union, unit

FRAMES = 30  # in the second that each clip lasts
TIMES = np.arange(FRAMES + 1) / FRAMES


def inward(shape):
    """From a part that stands along +Y to one that sticks out of the wall along +Z."""
    return shape.turn("x", 90)


def about(axis, degrees):
    """The quaternions of turns about X or Z."""
    half = np.radians(np.asarray(degrees, float)) / 2
    q = np.zeros((len(half), 4))
    q[:, "xyz".index(axis)], q[:, 3] = np.sin(half), np.cos(half)
    return q


def along_z(values):
    return np.c_[np.zeros((len(values), 2)), values]


def fine_thread(root, crest, pitch, low, high, around=9, tip=0.8):
    """A threaded rod along Y in one skin, lighter than a core with a ridge around it. Its lower end is chamfered."""
    turns = int(np.ceil((high - low) / pitch)) + 3
    a = np.arange(turns * around + 1) / around * 2 * np.pi
    y = low - 1.5 * pitch + a / (2 * np.pi) * pitch
    ring = np.c_[np.cos(a), np.zeros(len(a)), -np.sin(a)]
    up = np.array([0, 1.0, 0])
    peak, foot = ring * crest + up * y[:, None], ring * root + up * (y + pitch / 2)[:, None]
    rise, step = crest - root, pitch / 2
    above, below = unit(ring * step + up * rise), unit(ring * step - up * rise)
    soup, n = _Soup(), around
    for p, q, normal in ((peak, foot, above), (foot[:-n], peak[n:], below[:-n])):
        soup.quads(np.stack([p[:-1], p[1:], q[1:], q[:-1]], 1), np.stack([normal[:-1], normal[1:], normal[1:], normal[:-1]], 1))
    # A fan closes each end. It is cut off right after.
    for loop, at, sign in ((np.vstack([peak[: n + 1], foot[:1]]), y[0], -1), (np.vstack([foot[-n - 1:], peak[-1:]]), y[-1] + pitch, 1)):
        k = np.arange(len(loop))
        f = np.c_[np.full(len(loop), len(loop)), k, np.roll(k, -1)]
        soup.triangles(np.vstack([loop, up * at]), np.tile(up * sign, (len(loop) + 1, 1)), f if sign > 0 else f[:, ::-1])
    big = crest + 1
    return soup.solid().outward() & lathe([(0, low), (crest - tip, low), (big, low + tip + 1), (big, high), (0, high)], 2 * around)


# ----------------------------------------------------------------------------------------- hollow wall anchor M5 x 45

BOARD = 12.5
MOLLY_LENGTH, MOLLY_TRAVEL = 45.0, 28.0
COLLAR_DIAMETER, COLLAR_THICK = 15.0, 1.0
SLEEVE_DIAMETER, SLEEVE_END = 9.8, -13.0
M5, M5_ROOT = 5.0, 2.05
M5_PITCH = 1.4  # A real one is 0.8: this is drawn coarser, to stay light.
HEAD_DIAMETER, HEAD_HEIGHT = 9.2, 3.4
HEAD_OUT = 3.0  # The screw is delivered backed out by this much: the fork of the setting tool goes under its head.
STRAP, STRAP_HALF, STRAP_AT = 0.5, 2.7, 4.05  # thickness, half of the width, and the distance of the outer face from the axis
TUCK = 1.1  # The foot of a leg slips inwards by this much as it folds, down to 0.45 mm from the screw.
KNUCKLE, PLAY = 1.0, 0.1
PULLED, SCREWED = 21, 23  # The frames where the pull ends, and where the screw starts to go back in.


@lru_cache
def molly_legs():
    """The lengths of the front and rear legs, and `pose(turn)`: how the four-bar folds when the front leg turns by `turn` radians.

    Each leg is a stiff strap. The two meet on their inner faces, at the knee. The rear one stands on the nut, whose travel
    is exactly MOLLY_TRAVEL, and in the end the knees touch the back of the board.
    """
    foot = lambda a: STRAP_AT - TUCK * np.sin(a)

    def front(a, length):
        root = np.array([foot(a), SLEEVE_END - 0.01 - 0.09 * np.sin(a) ** 2])
        inner = root + STRAP * np.array([-np.cos(a), -np.sin(a)])
        return root, inner, inner + length * np.array([np.sin(a), -np.cos(a)])

    def reach(b, length):
        return foot(b) - STRAP * np.cos(b) + length * np.sin(b)

    def rear(knee, b, length):
        inner = knee[1] - length * np.cos(b)
        return np.array([foot(b), inner - STRAP * np.sin(b)]), inner

    def closed(one, two):
        return SLEEVE_END - 0.01 - one - two

    def errors(v):
        one, two, a, b = v
        _, inner, knee = front(a, one)
        root, under = rear(knee, b, two)
        return [knee[1] + STRAP + BOARD + 0.02, under - inner[1] + 0.02, root[1] - closed(one, two) - MOLLY_TRAVEL, reach(b, two) - knee[0]]

    (one, two, last, _), _, found, why = fsolve(errors, [14.5, 14.52, np.radians(92), np.radians(88)], full_output=True)
    assert found == 1, why

    def pose(a):
        root, _, knee = front(a, one)
        b = brentq(lambda b: reach(b, two) - knee[0], -1e-9, np.radians(89.5)) if a > 1e-9 else 0.0
        back, _ = rear(knee, b, two)
        return root, back, b, back[1] - closed(one, two)

    return one, two, last, closed(one, two), pose


def leg(length, mine):
    """A strap in the plane of its outer face, Y = 0, from the origin along -Z. `mine` are the knuckles at its end: the outer two or the middle one."""
    w, k, short = STRAP_HALF, KNUCKLE, length - STRAP - PLAY
    if mine == "outer":
        far = [(w, length), (k, length), (k, short), (-k, short), (-k, length), (-w, length)]
        barrels = [(k, w), (-w, -k)]
    else:
        k -= PLAY
        far = [(w, short), (k, short), (k, length), (-k, length), (-k, short), (-w, short)]
        barrels = [(-k, k)]
    strap = upright(slab(outline([(-w, 0), (w, 0), *far]), -STRAP, 0))
    return union(strap, *(across(slab(circle(STRAP, 12), a, b)).move(0, -STRAP, -length) for a, b in barrels))


def molly_nut_front():
    return molly_legs()[3] - 0.02


def molly():
    root = Node("molly-anchor-m5")
    collar, nut, screw = (root.node(n) for n in ("Collar", "NutCone", "Screw"))
    big, out, bore = COLLAR_DIAMETER / 2, SLEEVE_DIAMETER / 2, 3.2
    sleeve = lathe([(bore, SLEEVE_END), (out, SLEEVE_END), (out, 0), (big, 0), (big, 0.5), (big - 0.5, COLLAR_THICK), (bore, COLLAR_THICK)], 28)
    # Four claws bent down from the rim, between the wings: they bite in the paper of the board.
    claw = slab(outline([(-1.5, 0.3), (0, -3.2), (1.5, 0.3)]), big - 1.0, big - 0.2)
    collar.add("zinc", inward(union(sleeve, *(claw.turn("y", 45 + 90 * k) for k in range(4)))))

    one, two, _, _, _ = molly_legs()
    front, rear = leg(one, "outer"), leg(two, "middle").matrix(np.diag([1, 1, -1]))
    for k in range(4):
        # Drawn on the +Y side. Both legs only turn about X and move in the plane YZ of their wing.
        wing = root.node(f"Wing{k}", turn=about("z", [90 * k])[0])
        wing.node(f"WingFront{k}", (0, STRAP_AT, SLEEVE_END - 0.01)).add("zinc", front)
        wing.node(f"WingRear{k}", (0, STRAP_AT, molly_legs()[3])).add("zinc", rear)

    face, end, hole = molly_nut_front(), -MOLLY_LENGTH, M5 / 2 + 0.06
    nut.add("zinc", inward(lathe([(hole, end), (3.9, end), (out, face - 0.5), (out, face), (hole, face)], 24)))

    r, seat = HEAD_DIAMETER / 2, COLLAR_THICK + HEAD_OUT
    neck = seat - 15
    head = lathe([(0, neck - 0.5), (M5_ROOT, neck - 0.5), (M5 / 2, neck), (M5 / 2, seat), (r, seat), (r, seat + 1.5), (r - 0.9, seat + 3.0), (r - 2.2, seat + HEAD_HEIGHT), (0, seat + HEAD_HEIGHT)], 18)
    screw.add("nickel", inward(cut(head, cross(5.0, 1.1, seat + HEAD_HEIGHT, 2.0, 0))))
    screw.add("nickel", inward(fine_thread(M5_ROOT, M5 / 2, M5_PITCH, end, neck - 0.3)))
    return root


def molly_clip():
    """The tool pulls the screw and the nut out by 28 mm, which opens the wings. Then the screw goes back in, down to the collar."""
    _, _, last, _, pose = molly_legs()
    turns = np.linspace(0, last, 2000)
    # The feet roll on their edge at first, and push the nut back by 0.02 mm: that does not count as travel.
    travel = np.maximum.accumulate([pose(a)[3] for a in turns])
    # The legs turn fastest when they start: two half frames more keep the knees together there.
    frames = np.sort(np.r_[np.arange(FRAMES + 1), 0.5, 1.5])
    u = np.clip(frames / PULLED, 0, 1)
    slide = MOLLY_TRAVEL * u * u * (3 - 2 * u)
    angles = np.interp(slide, travel, turns)
    angles[u == 0], angles[u == 1] = 0, last
    poses = [pose(a) for a in angles]
    back = np.clip((frames - SCREWED) / (FRAMES - SCREWED), 0, 1)
    translations = {"NutCone": along_z([p[3] for p in poses]), "Screw": along_z([p[3] - (MOLLY_TRAVEL + HEAD_OUT) * v for p, v in zip(poses, back)])}
    # Clockwise. A real M5 needs 39 turns for this, too fast to be seen.
    rotations = {"Screw": about("z", -720 * back)}
    for k in range(4):
        translations[f"WingFront{k}"] = np.array([[0, *p[0]] for p in poses])
        translations[f"WingRear{k}"] = np.array([[0, *p[1]] for p in poses])
        rotations[f"WingFront{k}"] = about("x", np.degrees(angles))
        rotations[f"WingRear{k}"] = about("x", [-np.degrees(p[2]) for p in poses])
    return dict(name="Expand", times=frames / FRAMES, translations=translations, rotations=rotations)


# ------------------------------------------------------------------------------------------------- nylon plug 8 x 40

PLUG_DIAMETER, PLUG_LENGTH, PLUG_RIM = 8.0, 40.0, 9.6
PLUG_SPREAD = 1.8  # how far out the end of each jaw goes
SPLIT = -14.0  # The sleeve ends here, and the jaws begin.
JAW_PIVOT = np.array([0, 3.9, SPLIT - 0.05])
PLUG_BORE, PLUG_SEAT = 2.6, -26.0  # Below the seat the channel is too narrow for the screw: that is what opens the jaws.
PLUG_SCREW, PLUG_SCREW_LENGTH, PLUG_SCREW_POINT, PLUG_SCREW_OUT = 5.0, 45.0, 6.0, 36.0
JAW_TURN = float(np.degrees(np.arcsin(PLUG_SPREAD / (PLUG_LENGTH + JAW_PIVOT[2]))))


def plug():
    root = Node("fischer-duopower-8")
    sleeve, jaws, screw = root.node("Sleeve"), [root.node("Jaw0", JAW_PIVOT), root.node("Jaw1", JAW_PIVOT * [1, -1, 1], about("z", [180])[0])], root.node("Screw")
    r, rim, bore = PLUG_DIAMETER / 2, PLUG_RIM / 2, PLUG_BORE
    body = inward(lathe([(bore, SPLIT), (r - 0.3, SPLIT), (r - 0.3, -1.4), (rim, -0.6), (rim, 0), (bore + 0.5, 0), (bore, -0.7)], 24))
    # Two red fins under the rim keep the plug from turning with the screw.
    # The two plastics keep 0.02 mm between them, so that each stays a body of its own.
    fin = lambda top, gap: across(slab(outline([(-top, -r + 0.6 - gap), (-top, -rim + 0.1), (0.5, -rim + 0.1), (9.5, -r), (12 - gap, -r + 0.6 - gap)]), -0.7 + gap, 0.7 - gap))
    sleeve.add("nylon", cut(body, fin(1, 0), fin(1, 0).turn("z", 180)))
    sleeve.add("signal", fin(0, 0.02), fin(0, 0.02).turn("z", 180))

    teeth, low, top = [], -PLUG_LENGTH, SPLIT - 0.05
    pitch, count = 4.3, 5
    for k in range(count):
        y = low + 3.4 + k * pitch
        teeth += [(r - 0.55, y), (r, y + 0.6)] if k else [(r - 0.45, y)]
    solid = lathe([(0, low), (r - 1.2, low), *teeth, (r - 0.3, top - 0.6), (r - 0.3, top), (0, top)], 24)
    half = inward(solid) & box(12, 6, 60, y=3.35, z=-30)
    channel = lambda deep: inward(lathe([(0, deep), (PLUG_BORE, deep), (PLUG_BORE, 5), (0, 5)], 20))
    spread = channel(-60).turn("x", -JAW_TURN, JAW_PIVOT)
    half = cut(half, channel(PLUG_SEAT), spread).move(*-JAW_PIVOT)
    stripe = lambda wide: box(wide, 20, 80)
    for jaw in jaws:
        # The second one is the same, turned about Z.
        jaw.add("signal", half & stripe(2.56)).add("nylon", half - stripe(2.6))

    core, crest, seat = 1.65, PLUG_SCREW / 2, PLUG_SCREW_OUT
    tip = seat - PLUG_SCREW_LENGTH
    head = lathe([(0, tip), (0.25, tip), (core, tip + PLUG_SCREW_POINT), (core, seat - 7), (crest - 0.6, seat - 6.4), (crest - 0.6, seat), (4.5, seat), (4.5, seat + 1.2), (3.6, seat + 2.7), (2.4, seat + 3.2), (0, seat + 3.2)], 16)
    screw.add("zinc", inward(cut(head, cross(4.6, 1.0, seat + 3.2, 2.0, 0))))
    screw.add("zinc", inward(thread(core, crest, 3.0, tip + 0.6, seat - 7, 10, 0.5, 0.6, lambda y: float(np.clip((y - tip) / PLUG_SCREW_POINT, 0.12, 1)))))
    return root


def plug_clip():
    """The screw goes in by 36 mm and pushes the jaws apart, never sooner than it touches them."""
    u = TIMES
    travel = PLUG_SCREW_OUT * ease(u, -0.12, 1.0)
    travel = (travel - travel[0]) / (travel[-1] - travel[0]) * PLUG_SCREW_OUT
    deep = np.linspace(-PLUG_SEAT, PLUG_LENGTH, 200)
    arm = deep + JAW_PIVOT[2]
    wall = PLUG_BORE - arm * np.sin(np.radians(JAW_TURN))

    def needed(point):
        """The sine of the turn that lets the screw through when its point is this deep."""
        thick = PLUG_SCREW / 2 * np.clip((point - deep) / PLUG_SCREW_POINT, 0, 1)
        return max(0.0, ((thick + 0.06 - wall) / arm)[thick > 0].max(initial=0))

    sines = np.array([needed(PLUG_SCREW_LENGTH - PLUG_SCREW_OUT + s) for s in travel])
    # Between two frames the jaws move in a straight line: they start one frame early.
    sines = np.maximum(sines, np.r_[sines[1:], sines[-1]])
    turn = np.degrees(np.arcsin(sines / sines[-1] * np.sin(np.radians(JAW_TURN))))
    swing = about("x", turn)
    # `Jaw1` starts from its half turn about Z: (0, 0, 1, 0) times each quaternion.
    other = np.c_[-swing[:, 1], swing[:, 0], swing[:, 3], -swing[:, 2]]
    return dict(name="Expand", times=TIMES, translations={"Screw": along_z(-travel)}, rotations={"Jaw0": swing, "Jaw1": other, "Screw": about("z", -2160 * travel / PLUG_SCREW_OUT)})


# --------------------------------------------------------------------------------------------------- lag screw 6 x 70

LAG_DIAMETER, LAG_LENGTH, LAG_HEAD, LAG_HEAD_HEIGHT = 6.0, 70.0, 10.0, 4.0
WASHER_DIAMETER, WASHER_THICK = 18.0, 1.6
LAG_SMOOTH = 28.0


def lag_screw():
    root = Node("lag-bolt-stud")
    r, core, low, point = LAG_DIAMETER / 2, 2.1, -LAG_LENGTH, 8.0
    face, top = WASHER_THICK, WASHER_THICK + LAG_HEAD_HEIGHT
    shank = lathe([(0, low), (0.25, low), (core, low + point), (core, -LAG_SMOOTH - 1), (r, -LAG_SMOOTH), (r, face + 0.5), (0, face + 0.5)], 20)
    corner = LAG_HEAD / np.sqrt(3)
    a = np.arange(6) * np.pi / 3
    # The corners of the hexagon are cut by a cone, as on a forged head.
    head = upright(slab(outline(list(zip(corner * np.cos(a), corner * np.sin(a)))), face, top)) & lathe([(0, face), (9, face), (9, top - 2.0), (4.6, top), (0, top)], 24)
    root.add("zinc", inward(union(shank, head)))
    root.add("zinc", inward(thread(core, r, 2.8, low + 0.8, -LAG_SMOOTH - 1, 12, 0.62, 0.6, lambda y: float(np.clip((y - low) / point, 0.12, 1)))))
    big, bore = WASHER_DIAMETER / 2, LAG_DIAMETER / 2 + 0.2
    root.add("zinc", inward(lathe([(bore, 0), (big, 0), (big, WASHER_THICK - 0.3), (big - 0.3, WASHER_THICK), (bore, WASHER_THICK)], 28)))
    return root
