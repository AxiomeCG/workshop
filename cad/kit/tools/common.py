"""What the tools share: how the side views are traced, the battery, slots, screws and blades.

Every tool is drawn as on its side view: u to the right (towards the user), v up, w towards the viewer. `Trace` turns
pixels of that view into millimeters, and `placed` turns the drawing into the frame of the kit: the tool advances to +X,
+Y goes out of the wood, and the blade lies in the XY plane.
"""
import numpy as np

from solid import R, Outline, cut, join, lathe, outline, rect, ribbon, slab, stadium, unit

TO_KIT = np.diag([-1.0, 1.0, -1.0])


def placed(shape):
    return shape.matrix(TO_KIT)


class Trace:
    """Pixels (x right, y down) of a side view to millimeters."""

    def __init__(self, scale, x0, y0):
        self.scale, self.x0, self.y0 = scale, x0, y0

    def at(self, x, y):
        return ((x - self.x0) * self.scale, (self.y0 - y) * self.scale)

    def points(self, points):
        return [(*self.at(*q[:2]), *(r * self.scale for r in q[2:])) for q in points]

    def outline(self, points, r=0.0, step=30):
        return outline(self.points(points), r * self.scale, step)

    def rect(self, x0, y0, x1, y1, r=0.0, step=45):
        return self.outline([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], r, step)


def both(shape):
    """The same on the other side of the tool."""
    return [shape, shape.mirror("z")]


def on(height, q):
    """The height of a side of the body at points, whether it is flat or not."""
    q = np.asarray(q, float)
    return np.full(len(q), float(height)) if not callable(height) else height(q)


def onto(solid):
    """The height of a finished solid, seen from +w, as a function of points: marks then follow its real triangles."""
    corners = solid.p[solid.f]
    a, b, c = corners.transpose(1, 0, 2)
    area = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
    a, b, c, area = (x[area > 1e-6] for x in (a, b, c, area))

    def height(q):
        q = np.asarray(q, float)
        x, y = q[:, None, 0], q[:, None, 1]
        u = ((b[:, 0] - x) * (c[:, 1] - y) - (b[:, 1] - y) * (c[:, 0] - x)) / area
        v = ((c[:, 0] - x) * (a[:, 1] - y) - (c[:, 1] - y) * (a[:, 0] - x)) / area
        inside = (u > -1e-6) & (v > -1e-6) & (u + v < 1 + 1e-6)
        return np.where(inside, u * a[:, 2] + v * b[:, 2] + (1 - u - v) * c[:, 2], -np.inf).max(1)

    return height


def seam(path, height, width=0.5, closed=False, lift=0.15, spacing=5.0):
    """A thin dark line on the side of a body. `path` is an Outline or points (u, v)."""
    q = path.p if isinstance(path, Outline) else np.asarray(path, float)
    closed = closed or isinstance(path, Outline)
    if callable(height):
        dense = []
        for a, b in zip(q, np.roll(q, -1, 0) if closed else q[1:]):
            k = max(1, int(np.ceil(np.linalg.norm(b - a) / spacing)))
            dense += [a + (b - a) * i / k for i in range(k)]
        q = np.array(dense if closed else [*dense, q[-1]])
    z, e = on(height, q), 0.05
    if callable(height):
        n = unit(np.c_[-(height(q + [e, 0]) - height(q - [e, 0])) / (2 * e), -(height(q + [0, e]) - height(q - [0, e])) / (2 * e), np.ones(len(q))])
    else:
        n = np.tile([0.0, 0.0, 1.0], (len(q), 1))
    return ribbon(np.c_[q, z], n, width, closed, lift)


def marks(places, along, normal, width=0.9):
    """Flat ticks: `places` are (centre, length), all along one direction, or one direction each."""
    along = np.broadcast_to(np.asarray(along, float), (len(places), 3))
    return join(*(ribbon([np.array(p) - a * size / 2, np.array(p) + a * size / 2], [normal, normal], width) for (p, size), a in zip(places, along)))


def overmold(shell, outlines, half, edge, regions, grid=14, soft=None, thick=0.8):
    """Wraps regions of a body in rubber, `thick` out of the shell. Gives the shell, open under the rubber, and the rubber."""
    loops = [outlines] if isinstance(outlines, Outline) else outlines
    grown = [q.grow(thick if q.area > 0 and i == 0 else -thick) for i, q in enumerate(loops)]
    skin = slab(grown, lambda q: -half(q) - thick, lambda q: half(q) + thick, edge, grid=grid, soft=soft)
    return cut(shell, *(slab(q.grow(-1.6), -120, 120) for q in regions)), [skin & slab(q, -120, 120) for q in regions]


def slots(bodies, outlines, height, deep=2.2):
    """Cuts slots in both sides of a body. Gives the body and the dark floors."""
    tools, floors = [], []
    for q in outlines:
        z = float(np.min(on(height, q.p)))
        top = float(np.max(on(height, q.p)))
        tools += both(slab(q, z - deep, top + 3))
        floors += both(slab(q.grow(0.05), z - deep - 0.4, z - deep + 0.7))
    return cut(bodies, *tools), floors


def pad(q, height, proud=0.8, sink=1.5, edge=0.4):
    """A small part that stands out of both sides of a body: a button, a plate."""
    z = on(height, q.p)
    return both(slab(q, float(z.min()) - sink, float(z.max()) + proud, R(edge, 1) if edge else (), ()))


def screw(x, y, z, radius=2.6, toward=1):
    """A socket screw, seen from +w or from -w."""
    head = lathe([(0, 0), (radius, 0), (radius * 0.9, 1.1), (radius * 0.5, 1.1), (radius * 0.4, 0.3), (0, 0.3)], 10)
    return head.turn("x", 90 * toward).move(x, y, z)


def battery(node, at, degrees=0.0, face=placed, flip=False, w=0.0):
    """The pack of the kit, 118 x 74 x 48 mm, hung under `at`: v = 0 is the plane of its rail, its latch is on the left.

    `flip` puts the latch on the right, `w` moves the pack across the tool.
    """
    outline_ = outline([(-52, -33, 7), (53, -33, 8), (59, -26, 7), (59, -7, 6), (52, 0, 5), (-24, 0), (-39, 15.5, 1.5), (-43, 15.5, 3), (-59, -3, 4), (-59, -24, 6)], step=45)
    half = 37.0
    body = slab(outline_, -half, half, R(6, 2))
    parts = {"graphite": [body], "shell": [], "signal": []}
    middle = -16.8
    ring = slab([stadium((-38, middle), (39.5, middle), 11.6, 45), stadium((-38, middle), (39.5, middle), 8.4, 45)], half - 0.6, half + 2.2, R(1.1, 1), ())
    label = slab(outline([(-25, middle - 7), (39, middle - 7, 7), (46, middle, 7), (39, middle + 7, 7), (-25, middle + 7)], step=45), half - 0.6, half + 0.9)
    parts["graphite"] += both(ring)
    parts["shell"] += both(label)
    for k in range(4):
        parts["graphite"] += both(slab(rect(2.2, 9.5 + min(k, 1) * 3, 0.0, -41 + k * 4.2, middle), half - 0.6, half + 1.5, R(0.6, 1), ()))
    # The latch, sunk in the slope at the front.
    latch = slab(rect(38, 19, 3.5, step=45), -1.5, 1.8, R(1.2, 1), ()) - slab(outline([(-12, -5.5), (12, -5.5), (14, 4), (-14, 4)]), 0.2, 4)
    slope = np.degrees(np.arctan2(18.5, 16))
    parts["signal"].append(latch.turn("y", -90).turn("z", slope - 90).move(-51.2, 6.4, 0))
    for material, shapes in parts.items():
        for shape in shapes:
            shape = shape.mirror("x") if flip else shape
            node.add(material, face(shape.turn("z", degrees).move(*at, w)))


def saw_blade(radius, teeth, thick=1.8, gullet=5.0):
    """A toothed disc in the XY plane, cutting counterclockwise."""
    points = []
    step = 2 * np.pi / teeth
    for i in range(teeth):
        a = i * step
        for r, t in ((radius, 0.0), (radius - gullet * 0.35, 0.40), (radius - gullet, 0.72)):
            points.append((r * np.cos(a + t * step), r * np.sin(a + t * step)))
    rim = outline(points)
    # The rim is as thin as a line: one normal per point is enough there.
    normal = unit(rim.before + rim.after)
    return slab(Outline(rim.p, normal, normal), -thick / 2, thick / 2)
