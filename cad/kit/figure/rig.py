"""The skeleton of the figure, 1.75 m tall, as a raw Mixamo rig: arms out in a T, every bone is aligned with the world.

Millimeters, Y up, the figure looks to +Z, its left is +X. The places come from the front and side views of the sheet.
"""
import numpy as np

from anim import aim, axis_angle, inverse, multiply, turn_quat

PREFIX = "mixamorig"
UPPER_ARM, FOREARM = 259.0, 256.0
HIP, KNEE, ANKLE = (96.0, 885.0, 30.0), (96.0, 505.0, 8.0), (96.0, 97.0, -24.0)
SHOULDER = (182.0, 1378.0, -16.0)

_MIDDLE = [
    ("Hips", None, (0, 945, 0)), ("Spine", "Hips", (0, 1006, -4)), ("Spine1", "Spine", (0, 1060, -4)), ("Spine2", "Spine1", (0, 1134, -4)),
    ("Neck", "Spine2", (0, 1462, -4)), ("Head", "Neck", (0, 1560, 14))]
_LEFT = [
    ("Shoulder", "Spine2", (52, 1408, -14)), ("Arm", "Shoulder", SHOULDER), ("ForeArm", "Arm", (SHOULDER[0] + UPPER_ARM, *SHOULDER[1:])),
    ("Hand", "ForeArm", (SHOULDER[0] + UPPER_ARM + FOREARM, *SHOULDER[1:])),
    ("UpLeg", "Hips", HIP), ("Leg", "UpLeg", KNEE), ("Foot", "Leg", ANKLE), ("ToeBase", "Foot", (96, 24, 88))]

BONES = {name: (parent, np.array(place, float)) for name, parent, place in _MIDDLE}
for side, sign in (("Left", 1), ("Right", -1)):
    for name, parent, place in _LEFT:
        BONES[side + name] = (parent if parent in BONES else side + parent, np.array(place, float) * [sign, 1, 1])
JOINTS = [PREFIX + name for name in BONES]

# Degrees, read on the two views of the sheet.
STANCE, TOES_OUT = 3.8, 11.0
ARM_DOWN, ARM_BACK, ELBOW, PALM_BACK = 67.6, 9.0, 26.5, 25.0


def rest():
    """The A-pose of the sheet: feet apart, arms along the body, elbows a little bent, the back of the hands half to the front."""
    turns = {name: np.array([0, 0, 0, 1.0]) for name in BONES}
    for side, sign in (("Left", 1), ("Right", -1)):
        arm = turn_quat(axis_angle((1, 0, 0), ARM_BACK), axis_angle((0, 0, 1), -sign * ARM_DOWN))
        forearm = axis_angle((0, 1, 0), -sign * ELBOW)
        palm = np.radians(PALM_BACK)
        hand = aim((sign, 0, 0), (0, 1, 0), (sign * 0.17, -1, 0.14), (sign * np.cos(palm), 0, np.sin(palm)))
        turns[f"{side}Arm"], turns[f"{side}ForeArm"] = arm, forearm
        turns[f"{side}Hand"] = multiply(inverse(multiply(arm, forearm)), hand)
        turns[f"{side}UpLeg"] = axis_angle((0, 0, 1), sign * STANCE)
        turns[f"{side}Foot"] = multiply(axis_angle((0, 0, 1), -sign * STANCE), axis_angle((0, 1, 0), sign * TOES_OUT))
    return turns


# The legs are a little shorter when they are apart: the hips come down by as much, and the soles stay on the floor.
HIPS_AT = BONES["Hips"][1] - [0, (HIP[1] - ANKLE[1]) * (1 - np.cos(np.radians(STANCE))), 0]
