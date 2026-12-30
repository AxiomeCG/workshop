/**
 * Whether Box3D comes back from making a hull. Two things break its links, and it then goes round for ever, which nothing can stop in
 * a page:
 * - a side smaller than 0.06 mm² has no direction for it: it takes that side to be in one plane with all the others, and joins what it
 *   should not;
 * - it never gives back the sides that it takes away on its way, and has room for `5 * maxVertices - 10` of them: with more, it writes
 *   over its own memory.
 * So its way is walked here first, with its own numbers and in its order (`hull.c`): corners that would give it such a side, make it
 * join any two of them, or need more room, are not given to it.
 */

import type { Vec } from 'box3d-wasm/standard';

type V = [number, number, number];
type Plane = { normal: V; offset: number };
type Face = Plane & { corners: [number, number, number]; middle: V; /** The corners that are outside of it, and the farthest one. */ out: number[]; far: number; farAt: number };

/** To give to Box3D with these corners, which are fewer: it is also how much room it takes. */
export const HULL_ROOM = 64;
const MOST_SIDES = 5 * HULL_ROOM - 10;

const f = Math.fround;
/** As a `float` of 32 bits rounds it. */
const EPSILON = 2 ** -23;
/** How much farther from one plane two sides must be than what Box3D would join. */
const CLEAR = 2;
/** Twice the area of a side, in square meters: under `FLT_EPSILON`, Box3D gives it no direction. */
const SMALL_M2 = 1.5 * EPSILON;

const sub = (a: V, b: V): V => [f(a[0] - b[0]), f(a[1] - b[1]), f(a[2] - b[2])];
const cross = (a: V, b: V): V => [f(f(a[1] * b[2]) - f(a[2] * b[1])), f(f(a[2] * b[0]) - f(a[0] * b[2])), f(f(a[0] * b[1]) - f(a[1] * b[0]))];
const dot = (a: V, b: V): number => f(f(f(a[0] * b[0]) + f(a[1] * b[1])) + f(a[2] * b[2]));
const over = ({ normal, offset }: Plane, at: V): number => f(dot(normal, at) - offset);
function planeOf(a: V, b: V, c: V): Plane | null {
  const way = cross(sub(b, a), sub(c, a));
  const length = f(Math.sqrt(dot(way, way)));
  if (length < SMALL_M2) return null;
  const one = f(1 / length);
  const normal: V = [f(one * way[0]), f(one * way[1]), f(one * way[2])];
  return { normal, offset: dot(normal, a) };
}
/** Which of them has the most, and how much; -1 when none has more than `least`. */
function mostOf(count: number, least: number, of: (i: number) => number): number {
  let [most, at] = [least, -1];
  for (let i = 0; i < count; i++) {
    const own = of(i);
    if (own > most) [most, at] = [own, i];
  }
  return at;
}

export function comesBack(corners: readonly Vec[]): boolean {
  const first = corners[0];
  if (!first || corners.length < 4 || corners.length > HULL_ROOM) return false;
  const start: V = [f(first.x), f(first.y), f(first.z)];
  const points = corners.map(({ x, y, z }) => sub([f(x), f(y), f(z)], start));
  const reach = [0, 1, 2].map((k) => points.reduce((most, point) => Math.max(most, Math.abs(point[k]!)), 0)) as V;
  const longest = Math.max(...reach);
  const tolerance = (3 * Math.min(Math.sqrt(3) * longest, reach[0] + reach[1] + reach[2]) * 1.01 + longest) * EPSILON;
  const joins = 4 * tolerance;
  const outside = 2 * joins;

  // Its first four corners: the ends of the longest side, then the farthest from that line, then from that plane.
  const spans = [0, 1, 2].map((k) => {
    const [least, most] = [mostOf(points.length, -Infinity, (i) => -points[i]![k]!), mostOf(points.length, -Infinity, (i) => points[i]![k]!)];
    return { least, most, m: points[most]![k]! - points[least]![k]! };
  });
  const { least: a, most: b } = spans.reduce((best, one) => (one.m > best.m ? one : best));
  if (a === b) return false;
  const along = sub(points[b]!, points[a]!);
  const c = mostOf(points.length, 0, (i) => (i === a || i === b ? 0 : ((away) => dot(away, away))(cross(sub(points[i]!, points[a]!), along))));
  const base = c < 0 ? null : planeOf(points[a]!, points[b]!, points[c]!);
  if (!base) return false;
  const d = mostOf(points.length, CLEAR * joins, (i) => (i === a || i === b || i === c ? 0 : Math.abs(over(base, points[i]!))));
  if (d < 0) return false;
  const [p, q, r] = over(base, points[d]!) > 0 ? [a, c, b] : [a, b, c];
  const center = [0, 1, 2].map((k) => (points[a]![k]! + points[b]![k]! + points[c]![k]! + points[d]![k]!) / 4) as V;

  const faces = new Set<Face>();
  let made = 0;
  /** The side that has each edge, by its two corners in order. */
  const sides: (Face | null)[] = new Array(points.length ** 2).fill(null);
  const keyOf = (from: number, to: number) => from * points.length + to;
  const add = (x: number, y: number, z: number): Face | null => {
    const [u, v, w] = [points[x]!, points[y]!, points[z]!];
    const plane = planeOf(u, v, w);
    if (!plane || over(plane, center) > -joins || ++made > MOST_SIDES) return null;
    const face: Face = { ...plane, corners: [x, y, z], middle: [0, 1, 2].map((k) => f(f(1 / 3) * f(u[k]! + f(v[k]! + w[k]!)))) as V, out: [], far: outside, farAt: -1 };
    faces.add(face);
    for (const [from, to] of [[x, y], [y, z], [z, x]] as const) sides[keyOf(from, to)] = face;
    return face;
  };
  const edgesOf = ({ corners: [x, y, z] }: Face) => [[x, y], [y, z], [z, x]] as const;
  /** Both sides of each of its edges are clearly not in one plane. */
  const isClear = (face: Face) => edgesOf(face).every(([from, to]) => {
    const other = sides[keyOf(to, from)];
    return other && over(face, other.middle) < -CLEAR * joins && over(other, face.middle) < -CLEAR * joins;
  });
  const give = (i: number, to: readonly Face[]) => {
    const at = mostOf(to.length, outside, (k) => over(to[k]!, points[i]!));
    if (at < 0) return;
    const face = to[at]!;
    const farM = over(face, points[i]!);
    face.out.push(i);
    if (farM > face.far) [face.far, face.farAt] = [farM, i];
  };

  const four = [add(p, q, r), add(d, q, p), add(d, r, q), add(d, p, r)];
  if (!four.every((face) => face !== null) || !four.every(isClear)) return false;
  for (let i = 0; i < points.length; i++) if (![a, b, c, d].includes(i)) give(i, four);

  for (let added = 4; added <= points.length; added++) {
    let from: Face | null = null;
    for (const face of faces) if (face.farAt >= 0 && face.far > (from?.far ?? 0)) from = face;
    if (!from) return true;
    const top = from.farAt;
    // What this corner sees goes away, and it is joined to the edge of the rest.
    const seen = new Set([from]);
    const rim: (readonly [number, number])[] = [];
    for (const face of seen) {
      for (const [x, y] of edgesOf(face)) {
        const next = sides[keyOf(y, x)]!;
        if (seen.has(next)) continue;
        const high = over(next, points[top]!);
        if (Math.abs(high) < CLEAR * joins) return false;
        if (high > 0) seen.add(next);
        else rim.push([x, y]);
      }
    }
    for (const face of seen) {
      faces.delete(face);
      for (const [x, y] of edgesOf(face)) sides[keyOf(x, y)] = null;
    }
    const cone = rim.filter(([x, y]) => sides[keyOf(y, x)]).map(([x, y]) => add(top, x, y));
    if (cone.length < 3 || !cone.every((face) => face !== null) || !cone.every(isClear)) return false;
    for (const face of seen) for (const i of face.out) if (i !== top) give(i, cone);
  }
  return false;
}
