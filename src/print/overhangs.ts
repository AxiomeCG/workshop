/** What a printer would lay in mid-air: where a part starts over the plate, and the faces that go out too far from what carries them. */

import { Vector3 } from 'three';
import { connected, edgesFrom, hullOf, isInside, narrowest, nextIn, nextOf, TOUCH_MM, type Corner, type Lying } from './solid';

const RADIANS = Math.PI / 180;
/** From the vertical. What is drawn at 45° comes out of a mesh a little over or under it. */
const HANGS_DEG = 45;
const ROUND_DEG = 0.1;
/** The plate is near, and the chamfer of a foot is there. */
const FIRST_MM = 1;
/** What goes out by no more than that is left alone. */
export const ALONE_MM = 1;
/** Between two sides that carry it. */
export const BRIDGE_MM = { easy: 10, most: 50 };
/** Up to there, each layer still stands on some of the one below. */
export const SLOPE_DEG = 60;
/** What starts within one layer of the plate, or of what it joins, is on it. */
export const LAYER_MM = 0.2;

export type Overhang = {
  level: 'error' | 'warn';
  /** `start`: nothing is under it. `bridge`: it is carried on two opposite sides. `out`: on one. */
  kind: 'start' | 'bridge' | 'out';
  /** As the part lies. */
  at: Vector3;
  faces: number[];
  /** How far the worst of it goes out from what carries it, or from side to side. For a start, how far over the plate it is. */
  mm: number;
  degrees: number;
};

/** The low points of bodies that only touch the others higher up are found elsewhere: `starts` has one corner of each. `takes` leaves out the bodies that have a worse fault. */
export function* findOverhangs(solid: Lying, starts: number[], takes: (group: number) => boolean): Generator<void, Overhang[], void> {
  const { points, faces, bodies, bodyOf } = solid;
  const around = edgesFrom(faces, points.length / 3);
  const takesFace = (face: number) => takes(bodies[bodyOf[face]!]!.group);
  const low = [...starts, ...(yield* lowPoints(solid, around))].filter((corner) => takesFace(Math.floor(around.items[around.starts[corner]!]! / 3)));
  const { of: patchOf, patches } = patchesOf(solid, takesFace);
  yield;
  const found: Overhang[] = [];
  const told = new Set<number>();
  for (const corner of low) {
    const beside = Array.from(around.items.subarray(around.starts[corner], around.starts[corner + 1]), (h) => Math.floor(h / 3));
    const own = new Set(beside.map((face) => patchOf[face]!).filter((patch) => patch >= 0));
    own.forEach((patch) => told.add(patch));
    const at = new Vector3().fromArray(points, corner * 3);
    found.push({ level: 'error', kind: 'start', at, faces: own.size > 0 ? [...own].flatMap((patch) => patches[patch]!) : beside, mm: at.y, degrees: Math.max(...beside.map((face) => degreesOf(solid, face))) });
  }
  for (const [i, patch] of patches.entries()) {
    if (told.has(i)) continue;
    const worst = yield* worstOf(solid, patch, patchOf);
    if (worst) found.push(worst);
  }
  return found;
}

const degreesOf = ({ normals }: Lying, face: number): number => Math.asin(Math.min(1, Math.max(0, -normals[face * 3 + 1]!))) / RADIANS;
const topOf = ({ points, faces }: Lying, face: number): number => Math.max(points[faces[face * 3]! * 3 + 1]!, points[faces[face * 3 + 1]! * 3 + 1]!, points[faces[face * 3 + 2]! * 3 + 1]!);

/** Every low point of the surface that looks down, and only joins a lower one more than a layer higher up. From the plate upwards: what is under a height hangs together, or is an island. */
function* lowPoints(solid: Lying, { starts, items }: ReturnType<typeof edgesFrom>): Generator<void, number[], void> {
  const { points, faces, normals, areas } = solid;
  const count = points.length / 3;
  const heightOf = (corner: number) => points[corner * 3 + 1]!;
  const order = Uint32Array.from({ length: count }, (_, corner) => corner).sort((a, b) => heightOf(a) - heightOf(b));
  yield;
  /** The island of each corner, named by its lowest one. */
  const islandOf = new Int32Array(count).fill(-1);
  const find = (corner: number): number => {
    while (islandOf[corner] !== corner) corner = islandOf[corner] = islandOf[islandOf[corner]!]!;
    return corner;
  };
  /** A pit has a lowest point too, but what is solid is under it. */
  const looksDown = (corner: number) => {
    let sum = 0;
    for (let i = starts[corner]!; i < starts[corner + 1]!; i++) sum += normals[Math.floor(items[i]! / 3) * 3 + 1]! * areas[Math.floor(items[i]! / 3)]!;
    return sum < 0;
  };
  const found: number[] = [];
  let read = 0;
  for (const corner of order) {
    islandOf[corner] = corner;
    for (let i = starts[corner]!; i < starts[corner + 1]!; i++) {
      const other = faces[nextOf(items[i]!)]!;
      if (islandOf[other]! < 0) continue;
      const [a, b] = [find(corner), find(other)];
      if (a === b) continue;
      const [lower, higher] = heightOf(a) <= heightOf(b) ? [a, b] : [b, a];
      if (heightOf(corner) - heightOf(higher) > LAYER_MM && heightOf(higher) > LAYER_MM && looksDown(higher)) found.push(higher);
      islandOf[higher] = lower;
    }
    if (++read % 8192 === 0) yield;
  }
  return found;
}

/** The faces that hang over, those that share an edge together. */
function patchesOf(solid: Lying, takes: (face: number) => boolean): { of: Int32Array; patches: number[][] } {
  const { faces, twins } = solid;
  const hangs = (face: number) => takes(face) && degreesOf(solid, face) > HANGS_DEG + ROUND_DEG && topOf(solid, face) > FIRST_MM + 1e-3;
  const { of, groups } = connected(
    faces.length / 3,
    (face, visit) => {
      for (const k of [0, 1, 2]) if (twins[face * 3 + k]! >= 0) visit(Math.floor(twins[face * 3 + k]! / 3));
    },
    hangs,
  );
  const patches = Array.from({ length: groups }, (): number[] => []);
  of.forEach((patch, face) => patch >= 0 && patches[patch]!.push(face));
  return { of, patches };
}

/** A piece of the outline of a patch, seen from above. */
type Side = { ax: number; az: number; bx: number; bz: number; carried: boolean };

/** More of them on a large patch do not change what is said. */
const MOST_SAMPLES = 400;
/** How many pieces of an outline are looked at before the page gets its turn. */
const SIDES_AT_ONCE = 8192;
/** Every 15°. */
const WAYS = Array.from({ length: 12 }, (_, i) => [Math.cos((i * Math.PI) / 12), Math.sin((i * Math.PI) / 12)] as const);

function* worstOf(solid: Lying, patch: number[], patchOf: Int32Array): Generator<void, Overhang | null, void> {
  const { points, faces, bodies, bodyOf } = solid;
  const at = (h: number, to: Vector3) => to.fromArray(points, faces[h]! * 3);
  const corner = new Vector3();
  const corners: Corner[] = patch.flatMap((face) => [0, 1, 2].map((k): Corner => [at(face * 3 + k, corner).x, corner.z]));
  const spread = [0, 1].map((axis) => corners.reduce(([low, high], one) => [Math.min(low!, one[axis]!), Math.max(high!, one[axis]!)], [Infinity, -Infinity]));
  // It cannot go out farther than it is large.
  if (Math.hypot(...spread.map(([low, high]) => high! - low!)) <= ALONE_MM) return null;
  const sides = sidesOf(solid, patch, patchOf);
  const group = bodies[bodyOf[patch[0]!]!]!.group;
  const alone = bodies.every((body) => body.group === group);
  const carried = sides.filter((side) => side.carried);
  // What it hangs on is beside it and not under it: it goes out by all of its width.
  let widthMm: number | null = null;
  const width = () => (widthMm ??= narrowest(hullOf(corners)));
  const floating = alone && carried.length === 0 ? width() : null;
  if (floating !== null && floating <= ALONE_MM) return null;

  let worst: Overhang | null = null;
  const rank = (one: Overhang) => (one.level === 'error' ? 1e6 : 0) + one.mm;
  let read = 0;
  for (const { from, face } of samplesOf(solid, patch)) {
    if ((read += sides.length + 512) > SIDES_AT_ONCE) {
      read = 0;
      yield;
    }
    if (from.y <= FIRST_MM) continue;
    const under = from.clone();
    under.y -= TOUCH_MM * 1.2;
    if (!alone && isInside(solid, under, group)) continue;
    const reach = floating !== null ? { outMm: floating, bridgeMm: Infinity } : reachOf(from, sides, carried, alone ? null : (way, farMm) => nextIn(solid, under, way, farMm, group));
    if (reach.outMm === Infinity) reach.outMm = width();
    if (reach.outMm <= ALONE_MM || reach.bridgeMm <= BRIDGE_MM.easy) continue;
    const degrees = degreesOf(solid, face);
    const isBridge = reach.bridgeMm < Infinity;
    const level = degrees <= SLOPE_DEG + ROUND_DEG || reach.bridgeMm <= BRIDGE_MM.most ? 'warn' : 'error';
    const one: Overhang = { level, kind: isBridge ? 'bridge' : 'out', at: from, faces: patch, mm: isBridge ? reach.bridgeMm : reach.outMm, degrees };
    if (!worst || rank(one) > rank(worst)) worst = one;
  }
  return worst;
}

/** The corners of its faces, a hair inside of them, and points spread over them. */
function* samplesOf({ points, faces, areas }: Lying, patch: number[]): Generator<{ from: Vector3; face: number }, void, void> {
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  const every = Math.ceil(patch.length / MOST_SAMPLES);
  const eachMm2 = Math.max(0.25, patch.reduce((sum, face) => sum + areas[face]!, 0) / MOST_SAMPLES);
  let [left, count] = [eachMm2 / 2, 0];
  for (const [i, face] of patch.entries()) {
    for (const [k, to] of [a, b, c].entries()) to.fromArray(points, faces[face * 3 + k]! * 3);
    if (i % every === 0) {
      const middle = a.clone().add(b).add(c).divideScalar(3);
      for (const corner of [a, b, c]) yield { from: corner.clone().lerp(middle, Math.min(0.1, 0.01 / Math.max(1e-6, corner.distanceTo(middle)))), face };
    }
    for (left -= areas[face]!; left < 0; left += eachMm2) {
      count++;
      let [u, v] = [(count * 0.7548776662) % 1, (count * 0.569840291) % 1];
      if (u + v > 1) [u, v] = [1 - u, 1 - v];
      yield { from: a.clone().multiplyScalar(1 - u - v).addScaledVector(b, u).addScaledVector(c, v), face };
    }
  }
}

/** How far a point is from what carries its patch, and how long the shortest bridge over it is. `beside` looks for another body that way. */
function reachOf({ x, z }: Vector3, sides: Side[], carried: Side[], beside: ((way: Vector3, farMm: number) => number) | null): { outMm: number; bridgeMm: number } {
  let outMm = Infinity;
  let toward: readonly [number, number] | null = null;
  for (const { ax, az, bx, bz } of carried) {
    const [dx, dz] = [bx - ax, bz - az];
    const share = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    const [gx, gz] = [ax + share * dx - x, az + share * dz - z];
    const gap = Math.hypot(gx, gz);
    if (gap >= outMm) continue;
    outMm = gap;
    toward = gap > 1e-6 ? [gx / gap, gz / gap] : null;
  }
  if (outMm <= ALONE_MM) return { outMm, bridgeMm: Infinity };
  let bridgeMm = Infinity;
  for (const [dx, dz] of toward ? [toward, ...WAYS] : WAYS) {
    /** Ahead and behind: how far the edge of the patch is, and whether something carries it there. */
    const ends = [{ mm: Infinity, carried: false }, { mm: Infinity, carried: false }];
    for (const side of sides) {
      const [ax, az, bx, bz] = [side.ax - x, side.az - z, side.bx - x, side.bz - z];
      const [ca, cb] = [dx * az - dz * ax, dx * bz - dz * bx];
      if (ca * cb > 0 || ca === cb) continue;
      const share = ca / (ca - cb);
      const t = dx * (ax + share * (bx - ax)) + dz * (az + share * (bz - az));
      if (Math.abs(t) < 1e-6) continue;
      const end = ends[t > 0 ? 0 : 1]!;
      if (Math.abs(t) < end.mm - 1e-6) Object.assign(end, { mm: Math.abs(t), carried: side.carried });
      else if (Math.abs(t) < end.mm + 1e-6) end.carried ||= side.carried;
    }
    if (beside) {
      for (const [i, sign] of [1, -1].entries()) {
        const gap = beside(new Vector3(dx * sign, 0, dz * sign), Math.min(1e4, ends[i]!.mm + TOUCH_MM * 1.2));
        if (gap === Infinity) continue;
        ends[i] = { mm: gap, carried: true };
        outMm = Math.min(outMm, gap);
      }
    }
    if (ends[0]!.carried && ends[1]!.carried) bridgeMm = Math.min(bridgeMm, ends[0]!.mm + ends[1]!.mm);
  }
  return { outMm, bridgeMm };
}

/** The outline of a patch over the first millimeter, and which pieces of it something carries. */
function sidesOf(solid: Lying, patch: number[], patchOf: Int32Array): Side[] {
  const { points, faces, twins } = solid;
  const [a, b] = [new Vector3(), new Vector3()];
  const sides: Side[] = [];
  const add = (from: Vector3, to: Vector3, carried: boolean) => sides.push({ ax: from.x, az: from.z, bx: to.x, bz: to.z, carried });
  const atFirst = (from: Vector3, to: Vector3) => from.clone().lerp(to, (FIRST_MM - from.y) / (to.y - from.y));
  for (const face of patch) {
    const cut: Vector3[] = [];
    for (const k of [0, 1, 2]) {
      const h = face * 3 + k;
      a.fromArray(points, faces[h]! * 3);
      b.fromArray(points, faces[nextOf(h)]! * 3);
      const [low, high] = [a.y <= FIRST_MM, b.y <= FIRST_MM];
      if (low !== high) cut.push(atFirst(a, b));
      const twin = twins[h]!;
      const other = Math.floor(twin / 3);
      if ((low && high) || (twin >= 0 && patchOf[other] === patchOf[face])) continue;
      const carried = twin >= 0 && (topOf(solid, other) <= FIRST_MM + 1e-3 || carries(solid, h, other));
      add(low ? cut.at(-1)! : a, high ? cut.at(-1)! : b, carried);
    }
    if (cut.length === 2) add(cut[0]!, cut[1]!, true);
  }
  return sides;
}

/** Whether what is beside a hanging face, across this edge, goes down from it at 45° or less from the vertical, with the plastic behind it. */
function carries({ points, faces, normals }: Lying, h: number, other: number): boolean {
  const along = new Vector3().fromArray(points, faces[nextOf(h)]! * 3).sub(new Vector3().fromArray(points, faces[h]! * 3)).normalize();
  const out = new Vector3().fromArray(normals, Math.floor(h / 3) * 3);
  const into = out.clone().cross(along);
  const intoOther = new Vector3().fromArray(normals, other * 3).cross(along.clone().negate());
  /** From the face through the plastic, all the way around the edge. */
  const turned = (way: Vector3) => (Math.atan2(-way.dot(out), way.dot(into)) + 2 * Math.PI) % (2 * Math.PI);
  const down = new Vector3(0, -1, 0).addScaledVector(along, along.y);
  return turned(intoOther) >= turned(down) - (HANGS_DEG + ROUND_DEG) * RADIANS;
}
