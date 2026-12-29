"""The four clips of the figure. Feet that stand do not slide, and hands go where they are sent."""
import numpy as np

from anim import aim, apply, axis_angle, inverse, multiply, reach, slerp, smooth, times_of, turn_quat
from figure.rig import ANKLE, BONES, FOREARM, HIP, HIPS_AT, KNEE, PREFIX, TOES_OUT, UPPER_ARM, rest
from gltf import quat_matrix
from hand import GRASP, TO_RIG

SEAT = 450.0  # Height of what the figure sits on.
SIDES = {"Left": 1, "Right": -1}
THIGH, SHIN = np.array(KNEE) - HIP, np.array(ANKLE) - KNEE
pitch, yaw, roll = (lambda a, v=v: axis_angle(v, a) for v in ((1, 0, 0), (0, 1, 0), (0, 0, 1)))


# What rests on a seat, and how far down the thigh it goes.
SEATED_ON = {"Hips": -999, "LeftUpLeg": -170}


class Pose:
    """A pose in the making: where the hips are, and the turn of each bone in its parent."""

    def __init__(self, turns=None, hips=None):
        self.turns = dict(rest() if turns is None else turns)
        self.hips = np.array(HIPS_AT if hips is None else hips, float)

    def world(self, bone):
        """The place and the turn of a bone."""
        parent, at = BONES[bone]
        if parent is None:
            return self.hips, self.turns[bone]
        place, turn = self.world(parent)
        return place + apply(turn, at - BONES[parent][1]), multiply(turn, self.turns[bone])

    def face(self, bone, turn):
        """Gives a bone a turn in the world."""
        self.turns[bone] = multiply(inverse(self.world(BONES[bone][0])[1]), turn)

    def leg(self, side, ankle, foot, out):
        """Puts an ankle at a place, the knee ahead and `out` degrees to the side."""
        pole = np.array([SIDES[side] * np.sin(np.radians(out)), 0, np.cos(np.radians(out))])
        hip = self.world(f"{side}UpLeg")[0]
        first, second = reach(hip, ankle, np.linalg.norm(THIGH), np.linalg.norm(SHIN), pole)
        across = np.cross(pole, np.asarray(ankle) - hip)
        self.face(f"{side}UpLeg", aim(THIGH, (1, 0, 0), first, across))
        self.face(f"{side}Leg", aim(SHIN, (1, 0, 0), second, across))
        self.face(f"{side}Foot", foot)

    def arm(self, side, wrist, elbow, hand):
        """Puts a wrist at a place, the elbow towards a direction, and gives the hand its turn."""
        sign, start = SIDES[side], self.world(f"{side}Arm")[0]
        first, second = reach(start, wrist, UPPER_ARM, FOREARM, elbow)
        across = np.cross(elbow, np.asarray(wrist) - start)
        self.face(f"{side}Arm", aim((sign, 0, 0), (0, -sign, 0), first, across))
        self.face(f"{side}ForeArm", aim((sign, 0, 0), (0, -sign, 0), second, across))
        self.face(f"{side}Hand", hand)

    def held(self, side):
        """Where an arm is, as `arm` takes it: wrist, elbow, hand."""
        start, middle, (end, hand) = self.world(f"{side}Arm")[0], self.world(f"{side}ForeArm")[0], self.world(f"{side}Hand")
        along = (end - start) / np.linalg.norm(end - start)
        out = middle - start - ((middle - start) @ along) * along
        return end, out / np.linalg.norm(out), hand


# The ankles and the feet do not move, and every clip starts with the arms where they hang.
STANDING = Pose()
FEET = {side: (STANDING.world(f"{side}Foot")[0], yaw(sign * TOES_OUT)) for side, sign in SIDES.items()}
HANGING = {side: STANDING.held(side) for side in SIDES}


def plant(pose):
    for side in SIDES:
        pose.leg(side, *FEET[side], TOES_OUT)
    return pose


def palm(side, fingers, back):
    """The turn of a hand, from where its fingers point and where its back faces."""
    return aim((SIDES[side], 0, 0), (0, 1, 0), fingers, back)


def guide(pose, side, k, goal, arc=(0, 0, 0)):
    """Takes a hand from where it hangs, at k = 0, to a goal (wrist, elbow, hand) at k = 1. `arc` bends its way."""
    (wrist0, elbow0, hand0), (wrist, elbow, hand) = HANGING[side], goal
    elbow = np.asarray(elbow, float) / np.linalg.norm(elbow)
    way = np.multiply(arc, [SIDES[side], 1, 1]) * np.sin(np.pi * k)
    pose.arm(side, wrist0 + (np.asarray(wrist) - wrist0) * k + way, elbow0 + (elbow - elbow0) * k, slerp(hand0, hand, k))


def clip(name, duration, at, fps=12):
    times = times_of(duration, fps)
    poses = [at(t) for t in times]
    return dict(
        name=name, times=times, translations={PREFIX + "Hips": np.array([p.hips for p in poses])},
        rotations={PREFIX + b: np.array([p.turns[b] for p in poses]) for b in BONES})


def cycle(t, going, holding, coming):
    """0 at rest, 1 while the pose holds, 0 again."""
    if t < going:
        return float(smooth(t / going))
    return 1.0 if t < going + holding else float(1 - smooth((t - going - holding) / coming))


# ----------------------------------------------------------------------------------------------------------- idle


def idle(t, period=2.4):
    """Breath and a slow sway. The last frame is the first."""
    w = 2 * np.pi * t / period
    breath, sway = (1 - np.cos(w)) / 2, np.sin(w)
    pose = Pose(hips=HIPS_AT + [6 * sway, -5 + 1.6 * breath, 1.5 * np.sin(w + 1)])
    turns = pose.turns
    turns["Hips"] = turn_quat(roll(-0.5 * sway), yaw(0.7 * sway))
    turns["Spine"], turns["Spine1"] = turn_quat(roll(0.35 * sway), pitch(0.5 * breath)), pitch(-0.5 * breath)
    turns["Spine2"] = turn_quat(roll(0.3 * sway), pitch(-1.3 * breath), yaw(-0.5 * sway))
    turns["Neck"], turns["Head"] = pitch(0.6 * breath), turn_quat(yaw(1.4 * np.sin(w - 0.6)), pitch(0.7 * breath))
    for side, sign in SIDES.items():
        turns[f"{side}Shoulder"] = roll(sign * 1.1 * breath)
        turns[f"{side}Arm"] = multiply(turn_quat(roll(sign * 0.6 * breath), pitch(1.0 * np.sin(w - 0.9))), turns[f"{side}Arm"])
        turns[f"{side}ForeArm"] = multiply(turns[f"{side}ForeArm"], yaw(-sign * (1.5 + 1.5 * np.sin(w - 1.2))))
    return plant(pose)


# ------------------------------------------------------------------------------------------------------------ sit


def points_of(root, bone):
    """What hangs on a bone, seen from it. The right side is the left one in a mirror."""
    twin = "Left" + bone[5:] if bone.startswith("Right") else bone
    node = next(n for n in root.walk() if n.name == PREFIX + twin)
    return np.vstack([s.p for group in node.shapes.values() for s in group]) * [1 if twin == bone else -1, 1, 1]


def lowest(root, bones):
    """A function that gives the lowest point of some bones in a pose. `bones` says how far down each one counts."""
    points = {b: p[p[:, 1] > far] for b, far in bones.items() for p in [points_of(root, b)]}

    def at(pose):
        return min((pose.world(b)[0] + p @ quat_matrix(pose.world(b)[1]).T)[:, 1].min() for b, p in points.items())

    return at


def seated(contact):
    """Hips and knees at 90 degrees, soles flat, on a seat at `SEAT`. `contact(pose)` gives the lowest point that touches it."""
    out = np.degrees(np.arcsin((abs(FEET["Left"][0][0]) - HIP[0]) / np.linalg.norm(THIGH)))

    def at(height):
        """The pelvis leans just enough for the thighs to meet the knees."""
        low, high = -20.0, 20.0
        for _ in range(60):
            lean = (low + high) / 2
            pose = Pose(hips=[0, height, 0])
            pose.turns["Hips"] = pitch(lean)
            for side, sign in SIDES.items():
                pose.turns[f"{side}UpLeg"], pose.turns[f"{side}Leg"] = turn_quat(yaw(sign * out), pitch(-90)), pitch(90)
            low, high = (lean, high) if pose.world("LeftFoot")[0][1] > ANKLE[1] else (low, lean)
        return pose, lean

    low, high = 450.0, 660.0
    for _ in range(40):
        height = (low + high) / 2
        pose, lean = at(height)
        low, high = (height, high) if contact(pose) < SEAT else (low, height)
    pose.hips[2] = FEET["Left"][0][2] - pose.world("LeftFoot")[0][2]
    pose.turns.update({"Spine": pitch(-lean * 0.6), "Spine1": pitch(2), "Spine2": pitch(-lean * 0.4 + 1), "Neck": pitch(-1), "Head": pitch(-2)})
    for side, sign in SIDES.items():
        pose.face(f"{side}Foot", FEET[side][1])
        # The hands lie on the thighs.
        hip, knee = pose.world(f"{side}UpLeg")[0], pose.world(f"{side}Leg")[0]
        ahead = (knee - hip) / np.linalg.norm(knee - hip)
        pose.arm(side, hip + ahead * 208 + [sign * 38, 161, 0], np.array([sign * 0.8, -0.3, -0.5]), palm(side, ahead + [-sign * 0.12, -0.14, 0], (0, 1, 0.1)))
    return pose


def sit(end, duration=1.6, hold=0.2):
    """From standing to the seat. It ends seated, and holds."""
    start = plant(Pose())

    def at(t):
        k = float(smooth(t / duration))
        # The hips go back first, then down, while the chest comes forward to keep the balance.
        back, down = float(smooth(min(1, t / duration * 1.12))), float(smooth(max(0, t / duration * 1.12 - 0.12)))
        bow = np.sin(np.pi * k) ** 1.3
        pose = Pose({b: slerp(start.turns[b], end.turns[b], k) for b in BONES}, start.hips + (end.hips - start.hips) * [1, down, back])
        pose.turns["Hips"] = multiply(pitch(28 * bow), pose.turns["Hips"])
        for bone, a in (("Spine", 2), ("Spine1", 2), ("Spine2", 2), ("Neck", -8), ("Head", -10)):
            pose.turns[bone] = multiply(pose.turns[bone], pitch(a * bow))
        # The hands go around the thighs and land on them last.
        for side in SIDES:
            guide(pose, side, float(smooth(max(0, t / duration * 1.1 - 0.1))), end.held(side), (25, 10, 70))
        return plant(pose) if t < duration - 1e-6 else end

    return clip("Sit", duration + hold, at)


# ---------------------------------------------------------------------------------------------------------- reach

# The wrist goes to a handle ahead.
REACH = dict(wrist=np.array([-160.0, 1090.0, 545.0]), going=0.9, holding=0.5, coming=0.9)


def reaching(t):
    """The right hand goes to a handle ahead, waits there, and comes back."""
    k = cycle(t, REACH["going"], REACH["holding"], REACH["coming"])
    pose = Pose(hips=HIPS_AT + np.array([-6, -6, 26]) * k)
    pose.turns.update({
        "Hips": turn_quat(yaw(6 * k), pitch(6 * k)), "Spine": turn_quat(yaw(3 * k), pitch(1.5 * k)), "Spine1": turn_quat(yaw(3 * k), pitch(1.5 * k)),
        "Spine2": turn_quat(yaw(4 * k), pitch(1.5 * k)), "Neck": yaw(-8 * k), "Head": turn_quat(yaw(-8 * k), pitch(9 * k))})
    pose.turns["LeftArm"] = multiply(pitch(9 * k), pose.turns["LeftArm"])
    guide(pose, "Right", k, (REACH["wrist"], (-1, -1, -0.3), palm("Right", (0.05, -0.06, 1), (-0.35, 1, 0))))
    return plant(pose)


# ----------------------------------------------------------------------------------------------------------- push

# Most of what is made here is lower than the hips: it goes down on its right knee and shoves with both hands. The side is
# `plane` ahead of where it stands. The hands are on it when `down` and `shove` have passed.
PUSH = dict(plane=495.0, windup=95.0, down=0.85, shove=0.25, hold=0.4, up=1.05)
# On one knee: places of the ankles and wrists, how far the pelvis goes, and turns in degrees.
KNEEL = dict(
    left=(-12.0, 270.0), right=(-112.0, -505.0), hips=-42.0, wrists=dict(Left=188.0, Right=162.0), height=468.0, elbow=(1.1, 0.7, -1.0), fingers=(0.16, -0.93, -0.27),
    foot=60.0, toes=26.0, open=6.0, lean=dict(Hips=26.5, Spine=2.6, Spine1=2.6, Spine2=2.6, Neck=-12, Head=-14))
# The parts of the way down that each one takes. The right foot leaves when the left one is on the floor. The body dips
# with the first step by a share of the whole, and goes down with the second.
STEPS = dict(left=(0, 0.52), right=(0.48, 1), dip=(0, 0.52), body=(0.48, 1))
DIP = 0.28


def kneeler(root):
    """A function that gives the pose on the way down: `x` goes from 0, standing, to 1, on one knee."""
    knee, sole = lowest(root, {"RightLeg": -200}), lowest(root, {"RightFoot": -999, "RightToeBase": -999})
    hands = {side: palm(side, np.multiply(KNEEL["fingers"], [sign, 1, 1]), (0, 0, -1)) for side, sign in SIDES.items()}
    ahead = max((points_of(root, f"{side}Hand") @ quat_matrix(turn).T)[:, 2].max() for side, turn in hands.items())

    def body(x, shove, height):
        """The legs, the back and the head. The arms still hang."""
        left, right, dip, down = (float(smooth((x - a) / (b - a))) for a, b in STEPS.values())
        down = DIP * dip + (1 - DIP) * down
        pose = Pose(hips=HIPS_AT + (np.array([0, height, KNEEL["hips"]]) - HIPS_AT) * down + [0, 0, 26 * shove])
        pose.turns.update({b: pitch(a * down + (1.5 * shove if a > 0 else 0)) for b, a in KNEEL["lean"].items()})
        (x0, y0, z0), (x1, z1) = FEET["Left"][0], KNEEL["left"]
        out = TOES_OUT + (KNEEL["open"] - TOES_OUT) * left
        pose.leg("Left", (x0 + (x1 - x0) * left, y0 + 55 * np.sin(np.pi * left), z0 + (z1 - z0) * left), yaw(out), out)
        # The right foot goes back and stands on its toes: its height is what keeps them on the floor.
        (x0, y0, z0), (x1, z1) = FEET["Right"][0], KNEEL["right"]
        turn = turn_quat(yaw(-TOES_OUT * (1 - right)), pitch(KNEEL["foot"] * right))
        pose.turns["RightToeBase"] = pitch(-KNEEL["toes"] * right)
        for lift in (0, 0, 28 * np.sin(np.pi * right)):
            pose.leg("Right", (x0 + (x1 - x0) * right, y0 + lift, z0 + (z1 - z0) * right), turn, TOES_OUT * (1 - right))
            y0 -= sole(pose)
        return pose

    def shoving(shove, height):
        """On one knee, with both hands on their way to the side."""
        pose = body(1, shove, height)
        for side, sign in SIDES.items():
            wrist = (sign * KNEEL["wrists"][side], KNEEL["height"], PUSH["plane"] - ahead - PUSH["windup"] * (1 - shove))
            pose.arm(side, wrist, np.multiply(KNEEL["elbow"], [sign, 1, 1]), hands[side])
        return pose

    def height_at(shove):
        """How high the pelvis is for the right knee to be on the floor."""
        low, high = 400.0, 640.0
        for _ in range(24):
            height = (low + high) / 2
            low, high = (height, high) if knee(body(1, shove, height)) < 0 else (low, height)
        return height

    ends = [height_at(0), height_at(1)]
    ready = shoving(0, ends[0])

    def at(x, shove):
        if x >= 1:
            return shoving(shove, np.interp(shove, (0, 1), ends))
        pose = body(x, 0, ends[0])
        for bone in (side + part for side in SIDES for part in ("Arm", "ForeArm", "Hand")):
            pose.turns[bone] = slerp(STANDING.turns[bone], ready.turns[bone], float(smooth(x)))
        return pose

    return at


def push(root):
    kneeling = kneeler(root)

    def at(t):
        start, end = PUSH["down"], PUSH["down"] + PUSH["shove"] + PUSH["hold"]
        x = t / start if t < start else 1 - max(0, t - end - PUSH["shove"]) / PUSH["up"]
        return kneeling(min(x, 1), cycle(max(0, t - start), PUSH["shove"], PUSH["hold"], PUSH["shove"]))

    return clip("Push", PUSH["down"] + 2 * PUSH["shove"] + PUSH["hold"] + PUSH["up"], at, 15)


def clips(root):
    end = seated(lowest(root, SEATED_ON))
    return [clip("Idle", 2.4, idle), sit(end), clip("Reach", REACH["going"] + REACH["holding"] + REACH["coming"], reaching), push(root)]


def anchors(root):
    """What the figure touches, in meters: the seat, a handle, and the side it shoves."""
    def grip(pose, side):
        place, turn = pose.world(f"{side}Hand")
        x, y, z = TO_RIG @ [0, *GRASP["centre"]]
        return place + apply(turn, [x * -SIDES[side], y, z])

    end = seated(lowest(root, SEATED_ON))
    under = np.vstack([end.world(b)[0] + points_of(root, b) @ quat_matrix(end.world(b)[1]).T for b in SEATED_ON])
    seat = under[under[:, 1] < SEAT + 6][:, 2]
    side = kneeler(root)(1, 1)
    height = np.mean([grip(side, s)[1] for s in SIDES])
    found = dict(seat=(0, SEAT, (seat.min() + seat.max()) / 2), reach=grip(reaching(REACH["going"]), "Right"), push=(0, height, PUSH["plane"]))
    return {name: [round(float(v) / 1000, 3) for v in at] for name, at in found.items()}


STRUCK = PUSH["down"] + PUSH["shove"]
CLIPS = dict(
    Idle=dict(loop=True, note="Breath and a slow sway."),
    Sit=dict(loop=False, note="From standing to a seat 0.45 m high, at the anchor `seat`. The feet stay, the hips go back. It ends seated: play it once, or back and forth."),
    Reach=dict(loop=True, note="The right hand goes to a handle at the anchor `reach`, waits, and comes back."),
    Push=dict(loop=True, note=f"On one knee, both hands shove a low side at the anchor `push`, {STRUCK:.1f} s after the start."))
