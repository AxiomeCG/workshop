"""Turns, limbs that reach a point, and clips made from poses."""
import numpy as np

FPS = 15


def axis_angle(axis, degrees):
    """A quaternion (x, y, z, w)."""
    axis = np.asarray(axis, float)
    half = np.radians(degrees) / 2
    return np.array([*(axis / np.linalg.norm(axis) * np.sin(half)), np.cos(half)])


def multiply(a, b):
    x1, y1, z1, w1 = a
    x2, y2, z2, w2 = b
    return np.array([
        w1 * x2 + x1 * w2 + y1 * z2 - z1 * y2, w1 * y2 - x1 * z2 + y1 * w2 + z1 * x2,
        w1 * z2 + x1 * y2 - y1 * x2 + z1 * w2, w1 * w2 - x1 * x2 - y1 * y2 - z1 * z2])


def turn_quat(*turns):
    """Several turns as one. The last is done first, as in a product of matrices."""
    q = np.array([0, 0, 0, 1.0])
    for t in turns:
        q = multiply(q, t)
    return q


def inverse(q):
    return np.asarray(q) * [-1, -1, -1, 1]


def apply(q, v):
    return multiply(multiply(q, [*v, 0.0]), inverse(q))[:3]



def aim(along, side, new_along, new_side):
    """The turn that takes a direction and its side to new ones."""
    def frame(a, s):
        a = np.asarray(a, float) / np.linalg.norm(a)
        s = np.asarray(s, float) - (np.asarray(s, float) @ a) * a
        s /= np.linalg.norm(s)
        return np.stack([a, s, np.cross(a, s)], 1)

    return matrix_quat(frame(new_along, new_side) @ frame(along, side).T)


def matrix_quat(m):
    """The quaternion of a rotation matrix."""
    m = np.asarray(m, float)[:3, :3]
    q = np.array([m[2, 1] - m[1, 2], m[0, 2] - m[2, 0], m[1, 0] - m[0, 1], 1 + np.trace(m)])
    if q[3] < 1e-3:
        i = int(np.argmax(np.diag(m)))
        j, k = (i + 1) % 3, (i + 2) % 3
        q = np.zeros(4)
        q[i], q[j], q[k], q[3] = 1 + m[i, i] - m[j, j] - m[k, k], m[j, i] + m[i, j], m[k, i] + m[i, k], m[k, j] - m[j, k]
    return q / np.linalg.norm(q)


def slerp(a, b, t):
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = a @ b
    b, d = (-b, -d) if d < 0 else (b, d)
    if d > 0.99999:
        q = a + (b - a) * t
    else:
        w = np.arccos(np.clip(d, -1, 1))
        q = (np.sin((1 - t) * w) * a + np.sin(t * w) * b) / np.sin(w)
    return q / np.linalg.norm(q)


def smooth(t):
    """From 0 to 1 with a still start and a still end."""
    t = np.clip(t, 0, 1)
    return t**3 * (10 - 15 * t + 6 * t * t)


def times_of(duration, fps=FPS):
    return np.linspace(0, duration, int(round(duration * fps)) + 1)


def pose_clip(name, keys, late=None, fps=FPS):
    """A clip through poses: keys are (time, {node: quaternion}). `late` delays a node, in seconds."""
    late = late or {}
    times = times_of(keys[-1][0], fps)
    tracks = {}
    for node in keys[0][1]:
        values = []
        for t in times:
            for (t0, p0), (t1, p1) in zip(keys[:-1], keys[1:]):
                if t <= t1 + 1e-9:
                    wait = min(late.get(node, 0.0), (t1 - t0) * 0.35)
                    span = (t1 - t0) - max(late.values(), default=0.0)
                    values.append(slerp(p0[node], p1[node], smooth((t - t0 - wait) / max(span, 1e-6))))
                    break
        tracks[node] = np.array(values)
    return dict(name=name, times=times, rotations=tracks)


def reach(root, target, first, second, pole):
    """Two bones from `root` that end at `target`, with the middle joint on the side of `pole`. Gives the two directions."""
    root, target, pole = (np.asarray(v, float) for v in (root, target, pole))
    line = target - root
    far = np.clip(np.linalg.norm(line), abs(first - second) + 1e-6, first + second - 1e-6)
    ahead = line / np.linalg.norm(line)
    side = pole - (pole @ ahead) * ahead
    side /= np.linalg.norm(side)
    a = (first**2 + far**2 - second**2) / (2 * far)
    middle = root + ahead * a + side * np.sqrt(max(first**2 - a * a, 0))
    end = root + ahead * far
    return (middle - root) / first, (end - middle) / second
