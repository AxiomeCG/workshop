/** How two meshes stand to each other, worked out by formula from every pair of their triangles, and the same for both. It looks for nothing from points: what `pairs.ts` found is held against it. */

import { Box3, Triangle, Vector3 } from 'three';
import type { Solid } from './solid';

/**
 * The triangles of a part, each beside those that are near it, in boxes within boxes: box `i` has boxes `2 i + 1` and
 * `2 i + 2` in it, and each of the last ones is that of one triangle.
 */
export type Soup = {
  /** Three corners of each triangle, in millimeters, and the way that it looks. */
  corners: Float64Array;
  looks: Float64Array;
  /** Which face of the solid it is, or is a piece of. */
  faces: Uint32Array;
  /** Of each box the least x, y and z, and the most. */
  boxes: Float64Array;
  /** The box of the first triangle: those of all the others come after it. */
  leaves: number;
};
/** Where two triangles are near each other: a point of each, the way from the first part to the second, and how far apart they are that way. Under 0, the one is past the other. */
export type Near = {
  way: Vector3;
  mm: number;
  ends: [Vector3, Vector3];
  faces: [number, number];
  /** For one that is past the plane of a triangle right beside its end: whose triangle that is, and a point beside it. Only where the part goes on there, as in an inner corner, is anything past it. */
  beside?: { part: 0 | 1; at: Vector3 };
};

const AT_ONCE = 4096;
/** A way that is shorter than that says nothing: two edges that go the same way have none across both. */
const TINY = 1e-9;
/** Numbers are not more exact than that. */
const ROUNDED_MM = 1e-5;
/** Nearer than that, they touch: what goes from one to the other has no way any more. */
export const TOUCHING_MM = 1e-3;
/** So far beside a triangle or the end of an edge, for each millimeter of its size, is still on it. */
const EDGE = 1e-6;
/** Two edges that turn from each other by less than that go the same way, and have no way across both. */
const ASLANT = 1e-4;
/** A point that is so deep in an inner corner is no more than so many times as far beside its sides, unless they are less than 15° apart. */
const BESIDE = 8;
/** A face that turns from a way by less than 5° goes along it. */
const ALONG = Math.sin((5 * Math.PI) / 180);

const known = new WeakMap<Solid, Soup>();
/** With a `place`, only what is in a ball around it. With a `face`, only that one. */
export function* soupOf(solid: Solid, place: { at: Vector3; mm: number } | null = null, face: number | null = null): Generator<void, Soup, void> {
  const isAll = !place && face === null;
  const before = isAll ? known.get(solid) : undefined;
  if (before) return before;
  const { points, faces } = solid;
  const loose: number[] | Float64Array = isAll ? new Float64Array(faces.length * 3) : [];
  const [looks, own]: [number[], number[]] = [[], []];
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  for (let h = (face ?? 0) * 3; h < (face === null ? faces.length : face * 3 + 3); h += 3) {
    if (h % AT_ONCE === 0) yield;
    for (const [k, to] of [a, b, c].entries()) to.fromArray(points, faces[h + k]! * 3);
    const look = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    if (loose instanceof Float64Array) {
      for (const [k, corner] of [a, b, c].entries()) corner.toArray(loose, h * 3 + k * 3);
      looks.push(look.x, look.y, look.z);
      own.push(h / 3);
      continue;
    }
    const inside = place ? inBall([a.clone(), b.clone(), c.clone()], place) : [a, b, c];
    for (const three of halved(0, inside.length - 1)) {
      for (const k of three) loose.push(inside[k]!.x, inside[k]!.y, inside[k]!.z);
      looks.push(look.x, look.y, look.z);
      own.push(h / 3);
    }
  }
  const soup = yield* sorted(loose, looks, own);
  if (isAll) known.set(solid, soup);
  return soup;
}

/** So much of a ball may be left out where it ends: any nearer to that, a large face would be in hundreds of pieces. */
const RIM_MM = 0.01;
/** What is left of a polygon in a ball: nothing beside it, and all that is not right at its rim. It is cut off there, as long as a corner is out of it. */
function inBall(polygon: Vector3[], { at, mm }: { at: Vector3; mm: number }): Vector3[] {
  let left = polygon;
  while (left.length > 2) {
    const far = left.reduce((one, other) => (other.distanceToSquared(at) > one.distanceToSquared(at) ? other : one));
    if (far.distanceTo(at) <= mm) break;
    const way = far.clone().sub(at).normalize();
    left = cutOff(left, way, at.dot(way) + mm - RIM_MM);
  }
  return left;
}
/** A polygon as triangles, by the numbers of its corners: a large one, and ever smaller ones to its sides. Those of a fan would all go across those of another one. */
function halved(from: number, to: number): [number, number, number][] {
  const middle = (from + to) >> 1;
  return to - from < 2 ? [] : [[from, middle, to], ...halved(from, middle), ...halved(middle, to)];
}
/** What is left of a polygon that goes no farther than that along a way. */
const cutOff = (polygon: Vector3[], way: Vector3, mostMm: number): Vector3[] =>
  polygon.flatMap((from, i) => {
    const to = polygon[(i + 1) % polygon.length]!;
    const [over, next] = [from.dot(way) - mostMm, to.dot(way) - mostMm];
    const own = over <= 0 ? [from] : [];
    return (over < 0 && next > 0) || (over > 0 && next < 0) ? [...own, from.clone().lerp(to, over / (over - next))] : own;
  });

/** Ten bits of a number, with two empty ones after each. */
const spread = (bits: number): number => {
  let all = (bits | (bits << 16)) & 0x030000ff;
  all = (all | (all << 8)) & 0x0300f00f;
  all = (all | (all << 4)) & 0x030c30c3;
  return (all | (all << 2)) & 0x09249249;
};

/** Along a line that goes through all of space and stays near where it was: then each box is around what is beside each other on it. */
function* sorted(loose: ArrayLike<number>, ways: number[], own: number[]): Generator<void, Soup, void> {
  const count = loose.length / 9;
  const middleOf = (i: number, axis: number) => (loose[i * 9 + axis]! + loose[i * 9 + 3 + axis]! + loose[i * 9 + 6 + axis]!) / 3;
  const [least, most] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (let i = 0; i < count; i++) {
    if (i % AT_ONCE === 0) yield;
    for (let axis = 0; axis < 3; axis++) {
      least[axis] = Math.min(least[axis]!, middleOf(i, axis));
      most[axis] = Math.max(most[axis]!, middleOf(i, axis));
    }
  }
  const order = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    if (i % AT_ONCE === 0) yield;
    let place = 0;
    for (let axis = 0; axis < 3; axis++) place |= spread(Math.floor((1023 * (middleOf(i, axis) - least[axis]!)) / (most[axis]! - least[axis]! || 1))) << axis;
    order[i] = place * 2 ** 23 + i;
  }
  yield;
  order.sort();
  yield;
  const leaves = Math.max(1, count) - 1;
  const soup: Soup = { corners: new Float64Array(count * 9), looks: new Float64Array(count * 3), faces: new Uint32Array(count), boxes: new Float64Array((2 * leaves + 1) * 6).map((_, k) => (k % 6 < 3 ? Infinity : -Infinity)), leaves };
  const { corners, looks, faces, boxes } = soup;
  for (let to = 0; to < count; to++) {
    if (to % AT_ONCE === 0) yield;
    const i = order[to]! % 2 ** 23;
    const box = (leaves + to) * 6;
    for (let k = 0; k < 9; k++) {
      const value = loose[i * 9 + k]!;
      corners[to * 9 + k] = value;
      boxes[box + (k % 3)] = Math.min(boxes[box + (k % 3)]!, value);
      boxes[box + 3 + (k % 3)] = Math.max(boxes[box + 3 + (k % 3)]!, value);
    }
    for (let k = 0; k < 3; k++) looks[to * 3 + k] = ways[i * 3 + k]!;
    faces[to] = own[i]!;
  }
  for (let box = leaves - 1; box >= 0; box--) {
    for (let k = 0; k < 6; k++) boxes[box * 6 + k] = (k < 3 ? Math.min : Math.max)(boxes[(2 * box + 1) * 6 + k]!, boxes[(2 * box + 2) * 6 + k]!);
  }
  return soup;
}

const sideOf = ({ boxes }: Soup, box: number): number => boxes[box * 6 + 3]! - boxes[box * 6]! + boxes[box * 6 + 4]! - boxes[box * 6 + 1]! + boxes[box * 6 + 5]! - boxes[box * 6 + 2]!;
/** How far apart two boxes are, times itself. */
function apart2(a: Soup, i: number, b: Soup, j: number, x: number, y: number, z: number): number {
  const [own, other] = [a.boxes, b.boxes];
  const dx = Math.max(0, other[j * 6]! - own[i * 6 + 3]! - x, own[i * 6]! + x - other[j * 6 + 3]!);
  const dy = Math.max(0, other[j * 6 + 1]! - own[i * 6 + 4]! - y, own[i * 6 + 1]! + y - other[j * 6 + 4]!);
  const dz = Math.max(0, other[j * 6 + 2]! - own[i * 6 + 5]! - z, own[i * 6 + 2]! + z - other[j * 6 + 5]!);
  return dx * dx + dy * dy + dz * dz;
}
/** The two boxes that are still to be looked at, and how far apart they are, times itself: first those around all of each. */
const allOf = (a: Soup, b: Soup, { x, y, z }: Vector3): number[] => [0, 0, apart2(a, 0, b, 0, x, y, z)];
/** Every two triangles whose boxes are nearer than `visit` still asks for, the nearest boxes first. The first part is moved by `by`. With `waiting`, it goes on from there, and by no more than so many steps. */
function eachPair(a: Soup, b: Soup, by: Vector3, withinMm: number, visit: (i: number, j: number) => number, waiting = allOf(a, b, by), steps = Infinity): void {
  const { x, y, z } = by;
  let most2 = withinMm * withinMm;
  for (let step = 0; step < steps && waiting.length > 0; step++) {
    const far2 = waiting.pop()!;
    const j = waiting.pop()!;
    const i = waiting.pop()!;
    if (!(far2 < most2)) continue;
    const [isOne, isOther] = [i >= a.leaves, j >= b.leaves];
    if (isOne && isOther) {
      most2 = visit(i - a.leaves, j - b.leaves) ** 2;
      continue;
    }
    const isFirst = isOther || (!isOne && sideOf(a, i) >= sideOf(b, j));
    const [i1, j1] = isFirst ? [2 * i + 1, j] : [i, 2 * j + 1];
    const [i2, j2] = isFirst ? [2 * i + 2, j] : [i, 2 * j + 2];
    const [one, other] = [apart2(a, i1, b, j1, x, y, z), apart2(a, i2, b, j2, x, y, z)];
    if (one < other) waiting.push(i2, j2, other, i1, j1, one);
    else waiting.push(i1, j1, one, i2, j2, other);
  }
}

/* ——— Two triangles ——— */

/** The corners of both, where they are now. */
const [P, Q] = [new Float64Array(9), new Float64Array(9)];
const load = (a: Soup, i: number, by: Vector3, b: Soup, j: number): void => {
  for (let k = 0; k < 9; k += 3) {
    P[k] = a.corners[i * 9 + k]! + by.x;
    P[k + 1] = a.corners[i * 9 + k + 1]! + by.y;
    P[k + 2] = a.corners[i * 9 + k + 2]! + by.z;
    Q[k] = b.corners[j * 9 + k]!;
    Q[k + 1] = b.corners[j * 9 + k + 1]!;
    Q[k + 2] = b.corners[j * 9 + k + 2]!;
  }
};
const reach = (T: Float64Array, x: number, y: number, z: number, sign: 1 | -1): number => sign * Math.max(sign * (T[0]! * x + T[1]! * y + T[2]! * z), sign * (T[3]! * x + T[4]! * y + T[5]! * z), sign * (T[6]! * x + T[7]! * y + T[8]! * z));
/** From the one to the other along that way: under 0 when neither is in front of the other. */
const ahead = (x: number, y: number, z: number): number => Math.max(reach(Q, x, y, z, -1) - reach(P, x, y, z, 1), reach(P, x, y, z, -1) - reach(Q, x, y, z, 1));

/** The nearest two points, `on` first. */
const [on, off] = [new Float64Array(3), new Float64Array(3)];
/** Between the two triangles, when they do not go through each other: from edge to edge, and from a corner straight to a face. */
function nearest2(): number {
  let least = Infinity;
  for (let i = 0; i < 9; i += 3) for (let j = 0; j < 9; j += 3) least = edgeToEdge(i, (i + 3) % 9, j, (j + 3) % 9, least);
  for (let k = 0; k < 9; k += 3) least = cornerToFace(Q, k, P, off, on, cornerToFace(P, k, Q, on, off, least));
  return least;
}
const clamp = (value: number): number => Math.min(1, Math.max(0, value));
/** Under that, two edges go the same way, as the square of the angle: of these, an end is the nearest. What is rounded in a file is more than that. */
const SAME = 1e-14;
function edgeToEdge(a: number, b: number, c: number, d: number, least: number): number {
  const [ux, uy, uz] = [P[b]! - P[a]!, P[b + 1]! - P[a + 1]!, P[b + 2]! - P[a + 2]!];
  const [vx, vy, vz] = [Q[d]! - Q[c]!, Q[d + 1]! - Q[c + 1]!, Q[d + 2]! - Q[c + 2]!];
  const [rx, ry, rz] = [P[a]! - Q[c]!, P[a + 1]! - Q[c + 1]!, P[a + 2]! - Q[c + 2]!];
  const [uu, vv, uv] = [ux * ux + uy * uy + uz * uz, vx * vx + vy * vy + vz * vz, ux * vx + uy * vy + uz * vz];
  const [ur, vr] = [ux * rx + uy * ry + uz * rz, vx * rx + vy * ry + vz * rz];
  const across = uu * vv - uv * uv;
  const isSame = !(across > SAME * uu * vv);
  let nearest = least;
  for (let end = 0; end < (isSame ? 2 : 1); end++) {
    let s = isSame ? end : clamp((uv * vr - ur * vv) / across);
    const t = vv > 0 ? clamp((uv * s + vr) / vv) : 0;
    s = uu > 0 ? clamp((uv * t - ur) / uu) : 0;
    const [x, y, z] = [rx + s * ux - t * vx, ry + s * uy - t * vy, rz + s * uz - t * vz];
    const mm2 = x * x + y * y + z * z;
    if (mm2 >= nearest) continue;
    nearest = mm2;
    for (let k = 0; k < 3; k++) {
      on[k] = P[a + k]! + s * (P[b + k]! - P[a + k]!);
      off[k] = Q[c + k]! + t * (Q[d + k]! - Q[c + k]!);
    }
  }
  return nearest;
}
/** Beside the face, its edges are nearer. */
function cornerToFace(T: Float64Array, k: number, F: Float64Array, own: Float64Array, other: Float64Array, least: number): number {
  const [ux, uy, uz, vx, vy, vz] = [F[3]! - F[0]!, F[4]! - F[1]!, F[5]! - F[2]!, F[6]! - F[0]!, F[7]! - F[1]!, F[8]! - F[2]!];
  const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const nn = nx * nx + ny * ny + nz * nz;
  const [rx, ry, rz] = [T[k]! - F[0]!, T[k + 1]! - F[1]!, T[k + 2]! - F[2]!];
  const v = ((uy * rz - uz * ry) * nx + (uz * rx - ux * rz) * ny + (ux * ry - uy * rx) * nz) / nn;
  const u = ((ry * vz - rz * vy) * nx + (rz * vx - rx * vz) * ny + (rx * vy - ry * vx) * nz) / nn;
  if (!(u >= 0 && v >= 0 && u + v <= 1)) return least;
  const out = (rx * nx + ry * ny + rz * nz) / nn;
  const mm2 = out * out * nn;
  if (mm2 >= least) return least;
  for (let i = 0; i < 3; i++) own[i] = T[k + i]!;
  other[0] = T[k]! - out * nx;
  other[1] = T[k + 1]! - out * ny;
  other[2] = T[k + 2]! - out * nz;
  return mm2;
}

/** The way in which two triangles that touch or go through each other have the least to go until they are apart. */
function wayOut(a: Soup, i: number, b: Soup, j: number): { way: Vector3; mm: number } {
  let [mm, x, y, z] = [-Infinity, 0, 0, 0];
  const attempt = (wx: number, wy: number, wz: number) => {
    const there = reach(Q, wx, wy, wz, -1) - reach(P, wx, wy, wz, 1);
    const back = reach(P, wx, wy, wz, -1) - reach(Q, wx, wy, wz, 1);
    if (there > mm) [mm, x, y, z] = [there, wx, wy, wz];
    if (back > mm) [mm, x, y, z] = [back, -wx, -wy, -wz];
  };
  attempt(a.looks[i * 3]!, a.looks[i * 3 + 1]!, a.looks[i * 3 + 2]!);
  attempt(-b.looks[j * 3]!, -b.looks[j * 3 + 1]!, -b.looks[j * 3 + 2]!);
  for (let k = 0; k < 9; k += 3) {
    const [ux, uy, uz] = [P[(k + 3) % 9]! - P[k]!, P[((k + 3) % 9) + 1]! - P[k + 1]!, P[((k + 3) % 9) + 2]! - P[k + 2]!];
    for (let l = 0; l < 9; l += 3) {
      const [vx, vy, vz] = [Q[(l + 3) % 9]! - Q[l]!, Q[((l + 3) % 9) + 1]! - Q[l + 1]!, Q[((l + 3) % 9) + 2]! - Q[l + 2]!];
      const [wx, wy, wz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      const long = Math.hypot(wx, wy, wz);
      if (long > ASLANT * Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz)) attempt(wx / long, wy / long, wz / long);
    }
  }
  return { way: new Vector3(x, y, z), mm };
}
/** How far apart the lines are that two edges lie on: most are left out by that. */
function apartOf(i: number, j: number): number {
  const [k, l] = [(i + 3) % 9, (j + 3) % 9];
  const [ux, uy, uz] = [P[k]! - P[i]!, P[k + 1]! - P[i + 1]!, P[k + 2]! - P[i + 2]!];
  const [vx, vy, vz] = [Q[l]! - Q[j]!, Q[l + 1]! - Q[j + 1]!, Q[l + 2]! - Q[j + 2]!];
  const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  return Math.abs((P[i]! - Q[j]!) * x + (P[i + 1]! - Q[j + 1]!) * y + (P[i + 2]! - Q[j + 2]!) * z) / Math.hypot(x, y, z);
}
/** Where two triangles touch or go through each other, and are less than that apart: each corner that is straight over the other one, and each two edges that go across each other. With `looks`, only where both look that way: of all the faces that meet in a place, one does. */
function crossings(withinMm: number, looks?: [Vector3, Vector3]): Omit<Near, 'faces'>[] {
  const found: Omit<Near, 'faces'>[] = [];
  const add = (one: Omit<Near, 'faces'>, besideAt: () => Near['beside']) => {
    if (!looks || (looks[0].dot(one.way) > ALONG && looks[1].dot(one.way) < -ALONG)) found.push({ ...one, beside: besideAt() });
  };
  const corner = (T: Float64Array, k: number) => new Vector3(T[k], T[k + 1], T[k + 2]);
  const [own, other] = [P, Q].map((T) => [corner(T, 0), corner(T, 3), corner(T, 6)]) as [Vector3[], Vector3[]];
  /** A hair from a place to the middle of a triangle: on its plane, and off the line that its end is on. */
  const besideOf = (part: 0 | 1, at: Vector3): Near['beside'] => {
    const middle = (part === 0 ? own : other).reduce((sum, to) => sum.addScaledVector(to, 1 / 3), new Vector3());
    return { part, at: at.clone().lerp(middle, TOUCHING_MM / at.distanceTo(middle)) };
  };
  for (const isOwn of [true, false]) {
    const [corners, [a, b, c]] = (isOwn ? [own, other] : [other, own]) as [Vector3[], [Vector3, Vector3, Vector3]];
    const [u, v] = [b.clone().sub(a), c.clone().sub(a)];
    const out = u.clone().cross(v);
    const twice2 = out.lengthSq();
    const [far, long] = [out.dot(a), Math.sqrt(twice2)];
    for (const at of corners) {
      const mm = (out.dot(at) - far) / long;
      if (!(mm < withinMm)) continue;
      const from = at.clone().sub(a);
      const [s, r] = [from.clone().cross(v).dot(out) / twice2, u.clone().cross(from).dot(out) / twice2];
      const way = out.clone().normalize();
      const on = at.clone().addScaledVector(way, -mm);
      const isOver = s >= -EDGE && r >= -EDGE && s + r <= 1 + EDGE;
      if (!isOver && !(new Triangle(a, b, c).closestPointToPoint(on, new Vector3()).distanceTo(on) <= -mm * BESIDE)) continue;
      add(isOwn ? { way: way.negate(), mm, ends: [at, on] } : { way, mm, ends: [on, at] }, () => (isOver ? undefined : besideOf(isOwn ? 1 : 0, on)));
    }
  }
  for (const i of [0, 1, 2]) {
    for (const j of [0, 1, 2]) {
      const [from, to] = [own[i]!, other[j]!];
      if (!(-apartOf(i * 3, j * 3) < withinMm)) continue;
      const [u, v, r] = [own[(i + 1) % 3]!.clone().sub(from), other[(j + 1) % 3]!.clone().sub(to), from.clone().sub(to)];
      const across = u.clone().cross(v);
      if (across.length() < ASLANT * u.length() * v.length()) continue;
      const [s, q] = [v.clone().cross(r).dot(across) / across.lengthSq(), u.clone().cross(r).dot(across) / across.lengthSq()];
      const over = [s, q].map((share) => Math.max(0, -share, share - 1)) as [number, number];
      if (Math.min(...over) > EDGE) continue;
      const ends: [Vector3, Vector3] = [from.clone().addScaledVector(u, s), to.clone().addScaledVector(v, q)];
      const part = over[0] > EDGE ? 0 : over[1] > EDGE ? 1 : null;
      // Which of the two ways is the one out of both is for the solids to say.
      for (const way of [across.normalize(), across.clone().negate()]) {
        const mm = ends[1].clone().sub(ends[0]).dot(way);
        if (!(mm < withinMm)) continue;
        if (part !== null && !(Math.max(over[0] * u.length(), over[1] * v.length()) <= -mm * BESIDE)) continue;
        add({ way, mm, ends }, () => (part === null ? undefined : besideOf(part, ends[part])));
      }
    }
  }
  return found;
}

/* ——— Two parts ——— */

/** Whether the triangles of one of the two parts that look this way are left out. */
export type Skips = (part: 0 | 1, x: number, y: number, z: number) => boolean;
const isOut = ({ looks }: Soup, i: number, part: 0 | 1, skips: Skips | undefined): boolean => skips !== undefined && skips(part, looks[i * 3]!, looks[i * 3 + 1]!, looks[i * 3 + 2]!);
/** Whether one look at each of the two is enough to know that they are as far apart as that. */
const areFar = (a: Soup, i: number, b: Soup, j: number, mm: number): boolean =>
  ahead(a.looks[i * 3]!, a.looks[i * 3 + 1]!, a.looks[i * 3 + 2]!) >= mm || ahead(b.looks[j * 3]!, b.looks[j * 3 + 1]!, b.looks[j * 3 + 2]!) >= mm;
/** Between the nearest points nothing of the two is past the other. Else they go through each other, and their edges are only near that. */
const isGap = (mm: number): boolean => mm > TINY && ahead((off[0]! - on[0]!) / mm, (off[1]! - on[1]!) / mm, (off[2]! - on[2]!) / mm) > mm - ROUNDED_MM;

/**
 * Every two triangles that are nearer than that, the first part moved by `by`: where one may stop the other, and how they come
 * apart the soonest. None is left out but those that `skips` names. Parts may also be in each other where no triangle goes
 * through another one: with `deepMm`, that is seen up to so deep.
 */
export function* eachNear([a, b]: readonly [Soup, Soup], by: Vector3, withinMm: number, visit: (places: Near[], soonest: Near) => void, { skips, deepMm = 0 }: { skips?: Skips; deepMm?: number } = {}): Generator<void, void, void> {
  const mostMm = Math.max(TOUCHING_MM, withinMm, deepMm);
  const look = (i: number, j: number): number => {
    if (isOut(a, i, 0, skips) || isOut(b, j, 1, skips)) return mostMm;
    load(a, i, by, b, j);
    if (areFar(a, i, b, j, mostMm)) return mostMm;
    const mm = Math.sqrt(nearest2());
    const faces: [number, number] = [a.faces[i]!, b.faces[j]!];
    const ends: [Vector3, Vector3] = [new Vector3(...on), new Vector3(...off)];
    const named = (places: Omit<Near, 'faces'>[]): Near[] => places.map((one) => ({ ...one, faces }));
    if (mm <= TOUCHING_MM || !isGap(mm)) visit(named(crossings(withinMm)), { ...wayOut(a, i, b, j), ends, faces });
    else if (mm < mostMm) {
      const near: Near = { way: ends[1].clone().sub(ends[0]).divideScalar(mm), mm, ends, faces };
      visit([...(mm < withinMm ? [near] : []), ...(mm < deepMm ? named(crossings(Math.min(0, withinMm), [new Vector3().fromArray(a.looks, i * 3), new Vector3().fromArray(b.looks, j * 3)])) : [])], near);
    }
    return mostMm;
  };
  for (const waiting = allOf(a, b, by); waiting.length > 0; yield) eachPair(a, b, by, mostMm, look, waiting, AT_ONCE);
}

/** The nearest points of two parts, and the faces that they are on. */
export type Nearest = Pick<Near, 'mm' | 'ends' | 'faces'>;
/** When that is nearer than `withinMm`: 0 apart where a face goes through another one. With `first`, any points that are. */
export function nearestOf([a, b]: readonly [Soup, Soup], withinMm: number, { by = new Vector3(), skips, first = false }: { by?: Vector3; skips?: Skips; first?: boolean } = {}): Nearest | null {
  let found: Nearest | null = null;
  let mostMm = withinMm;
  eachPair(a, b, by, withinMm, (i, j) => {
    if (isOut(a, i, 0, skips) || isOut(b, j, 1, skips)) return mostMm;
    load(a, i, by, b, j);
    if (areFar(a, i, b, j, mostMm)) return mostMm;
    const mm = Math.sqrt(nearest2());
    const apart = isGap(mm);
    if (apart && mm >= mostMm) return mostMm;
    mostMm = apart ? mm : 0;
    found = { mm: mostMm, ends: [new Vector3(...on), new Vector3(...off)], faces: [a.faces[i]!, b.faces[j]!] };
    return first ? 0 : mostMm;
  });
  return found;
}

/** One triangle by itself. A piece of an edge is one too, with two corners in one place. */
export function soupOfOne(corners: [Vector3, Vector3, Vector3], face: number): Soup {
  const [a, b, c] = corners;
  const look = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
  const box = new Box3().setFromPoints(corners);
  return { corners: Float64Array.of(...a, ...b, ...c), looks: Float64Array.of(...look), faces: Uint32Array.of(face), boxes: Float64Array.of(...box.min, ...box.max), leaves: 0 };
}
