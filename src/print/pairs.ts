/** What there is between two meshes: what is in both, all that stops one of them against the other, and what kept it from being measured. `fits.ts` says what it means. */

import { Box3, Vector3, type BufferGeometry } from 'three';
import type { Fit } from '../model/assemblySchema';
import type { RayGrid } from '../model/rayGrid';
import type { PartName } from './partChecks';
import { awayFrom, mostRoom, type Away, type Stop } from './room';
import { crossedBy, faultOf, gridsOf, isInside, nextOf, prepare, solidOf, surfaceOf, TOUCH_MM, type Fault, type Solid } from './solid';

/** One of the two parts, as it is in the assembled model. */
export type PairSide = {
  part: PartName;
  mesh: BufferGeometry;
  /** Its size is that of its mesh. */
  bought: boolean;
  /** What is up while it is printed, in the assembled model. */
  up: Vector3;
};

/** Parts that are to go into each other are in front of each other within that. */
export const REACH_MM = 3;
/** What counts around the place of a fit. */
export const PLACE_MM = 10;
/** About as many points all over the faces of a part, and as many along its edges. Every corner and every face counts besides. */
const SPREAD = 2500;
const FINEST_MM = 0.5;
/** Along an edge they are no farther from each other than that: one that crosses it between two of them would not be within reach. */
const WIDEST_MM = 4;
/** Nearer than that, they touch: what goes from one to the other has no way any more. */
const CLOSE_MM = 1e-3;
/** How far behind a face a part is looked at: more than its numbers are rounded, and less than anything that is made. */
const BEHIND_MM = 0.002;
/** Two faces that look that nearly the same way are one around a corner. */
const SAME_LOOK = Math.cos((10 * Math.PI) / 180);
/** A face that goes along a way does not stop what goes that way. */
const LOOKS_AT = 0.1;
/** Straight out of a face. */
const STRAIGHT = 0.999;
/** Where they touch, and not face to face, one of them is taken so far back to see which way the other one is. */
const NUDGE_MM = 0.01;
/** In the middle, for a printer. */
const CENTERED_MM = 0.002;
const MOST_ROUNDS = 12;
/** What finds more room than that many times in a row is not held: it slips off, as a ring from a ball. */
const SLIPS = 4;
/** Walls that lean by 30° and more are no sides any more: a part only lies on them. */
const LEANS = 0.5;
/** Once two parts are known to be in each other, how deep is asked at one place in so many. */
const ONE_IN = 8;

/** A point on a part, near the other one. */
export type Sample = { at: Vector3; /** The way the face looks. */ out: Vector3; /** A hair behind the face, where the part is solid. */ behind: Vector3; /** How much of the faces it stands for: 0 for a corner, an edge, or the middle of a face. */ mm2: number; /** On a corner or an edge: the next one along it is no farther than that. 0 for the others. */ nextMm: number };
/** One part stops the other: how far the first one can go that way, and the two points that meet. */
type Met = Stop & { ends: [Vector3, Vector3]; /** Whose point it was that met the other part, and how much of its faces that stands for. */ of: 0 | 1; mm2: number };
export type Meeting = Met & { /** Which of the two is inside of the other there: null when the shapes do not say. */ inner: 0 | 1 | null };
export type Faulty = { part: PartName; fault: Fault };

/** In millimeters, in the assembled model. */
export type PairReading = {
  sides: [PairSide, PairSide];
  /** The parts that have no inside: nothing was measured. */
  faults: Faulty[];
  /** How deep one is in the other, at most. */
  overlap: { mm: number; at: Vector3 } | null;
  /** Between their nearest points: 0 when they overlap. Null when one of them is not there at all. */
  apart: { mm: number; ends: [Vector3, Vector3] } | null;
  /** All that stops one against the other within reach. Null when that could not be told. */
  meetings: Meeting[] | null;
  /** One is between sides of the other: `meetings` are then those from the middle of them. Else they are as it is drawn. */
  isHeld: boolean;
  /** The one way that it is free to go, where these sides lean. Along it, it was left where it is drawn: higher up it would have more room, and not stay there. */
  goesOff: Away | null;
  /** Of the points all over the faces, those that are in front of the other part. */
  facing: Met[];
};

/** What a fit asks for, measured. */
export function* readPair(a: PairSide, b: PairSide, { kind, atM }: Pick<Fit, 'kind' | 'atM'>): Generator<void, PairReading, void> {
  const sides: [PairSide, PairSide] = [a, b];
  const solids: [Solid, Solid] = [yield* solidOf(a.mesh), yield* solidOf(b.mesh)];
  const reading: PairReading = { sides, faults: yield* faultsOf(sides, solids), overlap: null, apart: null, meetings: [], isHeld: false, goesOff: null, facing: [] };
  if (reading.faults.length > 0) return reading;
  for (const solid of solids) yield* prepare(solid);
  const place = atM ? { at: new Vector3(...atM).multiplyScalar(1000), mm: PLACE_MM } : null;
  const nearby = yield* samplesNear(solids, place, REACH_MM);
  reading.overlap = yield* overlapOf(solids, nearby, place);
  reading.apart = reading.overlap ? { mm: 0, ends: [reading.overlap.at, reading.overlap.at] } : yield* apartOf(solids, nearby, place);
  // A press fit is drawn a hair too large: how much is said by the gap.
  if (kind === 'touch' || isInto(reading.overlap)) return reading;
  return { ...reading, ...((yield* meetingsOf(solids, nearby)) ?? { meetings: null }) };
}

export type PairLook = { sides: [PairSide, PairSide]; overlap: PairReading['overlap']; /** Nearer than what was asked, or in each other by no more than what is left alone. */ near: boolean; /** Why nobody knows whether they are in each other. None when they are clearly apart. */ faults: Faulty[] };

/** More than what is left alone: corners are not more exact than a thousandth. */
export const isInto = (overlap: PairReading['overlap']): overlap is NonNullable<PairReading['overlap']> => overlap !== null && overlap.mm > TOUCH_MM + 1e-3;

/** For two parts that nobody said anything of, and there are many: no more than whether they are in each other, or near. */
export function* lookAtPair(a: PairSide, b: PairSide, withinMm: number): Generator<void, PairLook, void> {
  const solids: [Solid, Solid] = [yield* solidOf(a.mesh), yield* solidOf(b.mesh)];
  const look: PairLook = { sides: [a, b], overlap: null, near: false, faults: [] };
  const faults = yield* faultsOf(look.sides, solids);
  if (faults.length > 0) {
    // One may be in the other wherever their boxes are, and nothing tells.
    const surfaces = [[yield* surfaceOf(solids[0])], [yield* surfaceOf(solids[1])]] as const;
    const meet = solids[0].box.intersectsBox(solids[1].box) || (yield* areNear(surfaces, yield* samplesNear(solids, null, withinMm, surfaces), withinMm));
    return { ...look, near: meet, faults: meet ? faults : [] };
  }
  for (const solid of solids) yield* prepare(solid);
  const nearby = yield* samplesNear(solids, null, withinMm);
  const overlap = yield* overlapOf(solids, nearby, null);
  return { ...look, overlap, near: overlap ? !isInto(overlap) : yield* areNear([gridsOf(solids[0]), gridsOf(solids[1])], nearby, withinMm) };
}

function* faultsOf(sides: [PairSide, PairSide], solids: [Solid, Solid]): Generator<void, Faulty[], void> {
  const faults: Faulty[] = [];
  for (const [i, { part }] of sides.entries()) {
    const fault = yield* faultOf(solids[i]!);
    if (fault) faults.push({ part, fault });
  }
  return faults;
}

type Grids = readonly [readonly RayGrid[], readonly RayGrid[]];
const both = [0, 1] as const;
const otherOf = (i: 0 | 1) => (1 - i) as 0 | 1;

function* areNear(grids: Grids, samples: [Sample[], Sample[]], withinMm: number): Generator<void, boolean, void> {
  for (const i of both) {
    let count = 0;
    for (const { at } of samples[i]) {
      if (++count % 64 === 0) yield;
      if (nearestOn(grids[otherOf(i)], at, withinMm)) return true;
    }
  }
  return false;
}

/* ——— Where the two are looked at ——— */

type Place = { at: Vector3; mm: number } | null;

const clipped = (polygon: Vector3[], axis: number, limit: number, keep: 1 | -1): Vector3[] =>
  polygon.flatMap((from, i) => {
    const to = polygon[(i + 1) % polygon.length]!;
    const [a, b] = [(from.getComponent(axis) - limit) * keep, (to.getComponent(axis) - limit) * keep];
    const own = a >= 0 ? [from] : [];
    return (a > 0 && b < 0) || (a < 0 && b > 0) ? [...own, from.clone().lerp(to, a / (a - b))] : own;
  });

const areaOf = (corners: Vector3[], i: number): number => corners[i + 1]!.clone().sub(corners[0]!).cross(corners[i + 2]!.clone().sub(corners[0]!)).length() / 2;

/**
 * Points on the faces of a solid that are in a room: every corner and along every edge, for each way that its faces look, in
 * the middle of every face, and spread over all of them. What is small has corners of its own, and so it is not missed in a
 * mesh of many faces.
 */
function* samplesIn({ points, faces, twins }: Solid, room: Box3, place: Place): Generator<void, Sample[], void> {
  /** `face` for one that is whole: its neighbors have the same corners and edges. */
  const polygons: { corners: Vector3[]; out: Vector3; mm2: number; face: number | null }[] = [];
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  const box = new Box3();
  let areaMm2 = 0;
  const longMm: number[] = [];
  for (let face = 0; face < faces.length / 3; face++) {
    if (face % 1024 === 0) yield;
    for (const [k, to] of [a, b, c].entries()) to.fromArray(points, faces[face * 3 + k]! * 3);
    if (!box.makeEmpty().expandByPoint(a).expandByPoint(b).expandByPoint(c).intersectsBox(room)) continue;
    const out = b.clone().sub(a).cross(c.clone().sub(a));
    if (out.length() === 0) continue;
    let corners = [a.clone(), b.clone(), c.clone()];
    const whole = room.containsBox(box);
    if (!whole) for (const axis of [0, 1, 2]) corners = clipped(clipped(corners, axis, room.min.getComponent(axis), 1), axis, room.max.getComponent(axis), -1);
    if (corners.length < 3) continue;
    const mm2 = corners.slice(2).reduce((sum, _, i) => sum + areaOf(corners, i), 0);
    areaMm2 += mm2;
    corners.forEach((corner, k) => void longMm.push(corner.distanceTo(corners[(k + 1) % corners.length]!)));
    polygons.push({ corners, out: out.normalize(), mm2, face: whole ? face : null });
  }
  const apartMm = Math.max(FINEST_MM, Math.sqrt(areaMm2 / SPREAD));
  // Short edges have their two ends, and that is enough: what there is goes to the long ones. Each is there twice.
  let stepMm = FINEST_MM;
  while (stepMm < WIDEST_MM && longMm.reduce((sum, mm) => sum + (mm > stepMm ? mm / stepMm : 0), 0) > 2 * SPREAD) stepMm = Math.min(WIDEST_MM, stepMm * 1.5);
  const samples: Sample[] = [];
  /** Of each corner, how the faces look that have it already. */
  const seen = new Map<number, Vector3[]>();
  const normalOf = (at: number) => {
    const [from, u, v] = [0, 1, 2].map((k) => new Vector3().fromArray(points, faces[Math.floor(at / 3) * 3 + k]! * 3)) as [Vector3, Vector3, Vector3];
    return u.sub(from).cross(v.sub(from)).normalize();
  };
  let [left, count] = [apartMm ** 2 / 2, 0];
  for (const [i, { corners, out, mm2, face }] of polygons.entries()) {
    if (i % 256 === 0) yield;
    const add = (at: Vector3, behind: Vector3, own: number, nextMm = 0) => void ((!place || at.distanceTo(place.at) <= place.mm) && samples.push({ at, out, behind: behind.addScaledVector(out, -BEHIND_MM), mm2: own, nextMm }));
    const middle = corners.reduce((sum, corner) => sum.add(corner), new Vector3()).divideScalar(corners.length);
    /** On the edge of a face, a point would belong to two: it goes a hair to the middle, and ten times as far to be in the solid. */
    const edge = (at: Vector3) => {
      const towards = (mm: number) => at.clone().lerp(middle, Math.min(0.1, mm / Math.max(1e-6, at.distanceTo(middle))));
      add(towards(BEHIND_MM), towards(BEHIND_MM * 10), 0, stepMm);
    };
    for (const [k, corner] of corners.entries()) {
      if (face === null) edge(corner);
      else {
        const number = faces[face * 3 + k]!;
        const looks = seen.get(number) ?? [];
        if (looks.every((look) => look.dot(out) < SAME_LOOK)) {
          edge(corner);
          seen.set(number, [...looks, out]);
        }
        // The face on its other side has it already.
        const twin = twins[face * 3 + k]!;
        if (twin >= 0 && twin < face * 3 + k && normalOf(twin).dot(out) > SAME_LOOK) continue;
      }
      const next = corners[(k + 1) % corners.length]!;
      const steps = Math.ceil(corner.distanceTo(next) / stepMm);
      for (let step = 1; step < steps; step++) edge(corner.clone().lerp(next, step / steps));
    }
    add(middle, middle.clone(), 0);
    for (left -= mm2; left < 0; left += apartMm ** 2) {
      count++;
      // Somewhere in the triangle, of those that make the polygon, that this much of its area ends in.
      let rest = ((count * 0.3819660113) % 1) * mm2;
      const own = Math.max(0, corners.slice(2).findIndex((_, k) => (rest -= areaOf(corners, k)) <= 0));
      let [u, v] = [(count * 0.7548776662) % 1, (count * 0.569840291) % 1];
      if (u + v > 1) [u, v] = [1 - u, 1 - v];
      const at = corners[0]!.clone().multiplyScalar(1 - u - v).addScaledVector(corners[own + 1]!, u).addScaledVector(corners[own + 2]!, v);
      add(at, at.clone(), apartMm ** 2);
    }
  }
  return samples;
}

/** The samples of each part that may be the nearest to the other, or in front of it. */
function* samplesNear(solids: [Solid, Solid], place: Place, reachMm: number, grids: Grids = [gridsOf(solids[0]), gridsOf(solids[1])]): Generator<void, [Sample[], Sample[]], void> {
  // Nothing that is farther than this from the other part is the nearest to it.
  let mostMm = Infinity;
  const at = new Vector3();
  const { points } = solids[0];
  const every = Math.ceil(points.length / 3 / 200);
  for (let p = 0; p < points.length; p += 3 * every) {
    mostMm = nearestOn(grids[1], at.fromArray(points, p), mostMm)?.mm ?? mostMm;
    if (p % 30 === 0) yield;
  }
  const roomOf = (other: Solid) => {
    const room = other.box.clone().expandByScalar(Math.max(reachMm, place ? place.mm * 2 : mostMm) + FINEST_MM);
    return place ? room.intersect(new Box3().setFromCenterAndSize(place.at, new Vector3().setScalar(2 * place.mm))) : room;
  };
  return [yield* samplesIn(solids[0], roomOf(solids[1]), place), yield* samplesIn(solids[1], roomOf(solids[0]), place)];
}

type Near = { mm: number; on: Vector3; grid: RayGrid; face: number };
/** A point of one, and the nearest of the other. */
type Two = Near & { at: Vector3 };
/** From the one to the other, where the first one was moved by `shift`. */
const wayOf = ({ at, on, mm }: Two, shift: Vector3): Vector3 => on.clone().sub(at).sub(shift).divideScalar(mm);
/** The nearest place on a part, nearer than `withinMm`. */
function nearestOn(grids: readonly RayGrid[], from: Vector3, withinMm: number): Near | null {
  let found: Near | null = null;
  const on = new Vector3();
  for (const grid of grids) {
    const mm = grid.distance(from, found?.mm ?? withinMm, on);
    if (mm < (found?.mm ?? withinMm)) found = { mm, on: on.clone(), grid, face: grid.nearest };
  }
  return found;
}

/** Whether a point near a part is in it. Right in front of a face, the face says it. */
function isBehind(solid: Solid, { mm, on, grid, face }: Near, from: Vector3): boolean {
  const aside = from.clone().sub(on).dot(grid.normalOf(face, new Vector3())) / mm;
  return Math.abs(aside) > 0.99 ? aside < 0 : isInside(solid, from);
}

/* ——— What is in both ——— */

const ASKEW = new Vector3(0.4127, 0.2871, 0.8643).normalize();
const FAR_MM = 1e5;
/** One ray up to the first face, which most of the points outside leave from behind: `isInside` takes two or three, through all of the part. */
const mayBeIn = (solid: Solid, at: Vector3): boolean => gridsOf(solid).some((grid) => grid.crossings(at, ASKEW, FAR_MM, true)[0]?.out);

/** The largest ball that is in both parts around here, by how wide it is: from the nearest wall to the middle of what is in both, a few times. */
function ballIn(solids: [Solid, Solid], from: Vector3, leastMm: number): { mm: number; at: Vector3 } | null {
  let best: { mm: number; at: Vector3 } | null = null;
  const at = from.clone();
  for (let round = 0; round < 8; round++) {
    const [one, two] = solids.map((solid) => nearestOn(gridsOf(solid), at, Infinity)!) as [Near, Near];
    const { mm, on } = one.mm < two.mm ? one : two;
    // On a wall, as where two bodies of one part lie against each other, there is no way from it.
    if (mm < CLOSE_MM) break;
    if (round > 0) {
      if (mm * 2 <= (best?.mm ?? leastMm) + 1e-3) break;
      best = { mm: mm * 2, at: at.clone() };
    }
    const way = at.clone().sub(on).divideScalar(mm);
    const across = mm + Math.min(...solids.map((solid) => crossedBy(solid, at, way, FAR_MM)[0]?.toMm ?? 0));
    // Nothing that is wider goes through here.
    if (round === 0 && !(across > leastMm)) return null;
    at.copy(on).addScaledVector(way, across / 2);
  }
  return best && solids.every((solid) => isInside(solid, best!.at)) ? best : null;
}

/**
 * How deep the two are in each other: how far a face of one is in the other, and how thick it is what both have. Two solids
 * in the same place have no face in each other, and everything in both.
 *
 * What is in both has corners. Each of them is a corner of a part, or a place where an edge of one goes through a face of the
 * other: all of these are looked at.
 */
function* overlapOf(solids: [Solid, Solid], samples: [Sample[], Sample[]], place: Place): Generator<void, PairReading['overlap'], void> {
  let deepest: PairReading['overlap'] = null;
  let looks = 0;
  const look = (i: 0 | 1, at: Vector3, behind: Vector3 | null) => {
    const { mm, on, grid, face } = nearestOn(gridsOf(solids[otherOf(i)]), at, Infinity)!;
    const way = at.clone().sub(on).divideScalar(mm || 1);
    // Parts that lie against each other are not in each other. In the corner of a hole, its two sides say how deep it is, and not its
    // edge; nor does the far side of a plate that a pin is nearly through.
    const isDeep = mm > 1e-3 && Math.abs(way.dot(grid.normalOf(face, new Vector3()))) > STRAIGHT && (!behind || way.dot(at.clone().sub(behind)) >= LOOKS_AT * BEHIND_MM);
    if (isDeep && mm > (deepest?.mm ?? 0) && isInside(solids[otherOf(i)], at)) deepest = { mm, at };
    if (!behind || (isInto(deepest) && ++looks % ONE_IN > 0)) return;
    deepest = ballIn(solids, behind, Math.max(TOUCH_MM, deepest?.mm ?? 0)) ?? deepest;
  };
  for (const i of both) {
    const other = solids[otherOf(i)];
    let count = 0;
    for (const { at, behind } of samples[i]) {
      if (!other.box.containsPoint(behind)) continue;
      if (++count % 32 === 0) yield;
      if (mayBeIn(other, behind) && isInside(other, behind)) look(i, at, behind);
    }
    for (const { at, behind } of yield* edgesThrough(solids[i], other)) {
      if (!place || at.distanceTo(place.at) <= place.mm) look(i, at, behind);
      yield;
    }
  }
  return deepest;
}

/** Where edges of a part go through the other one: the middle of what is in it. */
function* edgesThrough({ points, faces, twins }: Solid, other: Solid): Generator<void, { at: Vector3; behind: Vector3 | null }[], void> {
  const found: { at: Vector3; behind: Vector3 | null }[] = [];
  const [from, to, way] = [new Vector3(), new Vector3(), new Vector3()];
  const normal = (h: number) => {
    const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromArray(points, faces[Math.floor(h / 3) * 3 + k]! * 3)) as [Vector3, Vector3, Vector3];
    return b.sub(a).cross(c.sub(a)).normalize();
  };
  const { min, max } = other.box;
  for (let h = 0; h < faces.length; h++) {
    if (h % 1024 === 0) yield;
    if (twins[h]! < h) continue;
    from.fromArray(points, faces[h]! * 3);
    to.fromArray(points, faces[nextOf(h)]! * 3);
    if (Math.max(from.x, to.x) < min.x || Math.min(from.x, to.x) > max.x || Math.max(from.y, to.y) < min.y || Math.min(from.y, to.y) > max.y || Math.max(from.z, to.z) < min.z || Math.min(from.z, to.z) > max.z) continue;
    const long = way.copy(to).sub(from).length();
    for (const { fromMm, toMm } of crossedBy(other, from, way.divideScalar(long), long)) {
      // What is in both is no thicker than that here.
      if (toMm - fromMm <= TOUCH_MM) continue;
      const at = from.clone().addScaledVector(way, (fromMm + toMm) / 2);
      const out = normal(h).add(normal(twins[h]!));
      found.push({ at, behind: out.length() > 0.01 ? at.clone().addScaledVector(out.normalize(), -BEHIND_MM) : null });
    }
  }
  return found;
}

/* ——— How near they are ——— */

function* apartOf(solids: [Solid, Solid], samples: [Sample[], Sample[]], place: Place): Generator<void, PairReading['apart'], void> {
  if (samples.some((own) => own.length === 0)) return null;
  let best = { mm: Infinity, ends: [new Vector3(), new Vector3()] as [Vector3, Vector3] };
  const counts = (at: Vector3) => !place || at.distanceTo(place.at) <= place.mm;
  for (const i of both) {
    let count = 0;
    for (const { at } of samples[i]) {
      if (++count % 32 === 0) yield;
      const near = nearestOn(gridsOf(solids[otherOf(i)]), at, best.mm);
      if (near && counts(near.on)) best = { mm: near.mm, ends: i === 0 ? [at.clone(), near.on] : [near.on, at.clone()] };
    }
  }
  // From there to and fro between the two: between round sides, the nearest points are no samples.
  for (let round = 0; round < 60; round++) {
    const i = (round % 2) as 0 | 1;
    const near = nearestOn(gridsOf(solids[i]), best.ends[otherOf(i)], best.mm);
    if (near && counts(near.on)) [best.mm, best.ends[i]] = [near.mm, near.on];
  }
  return best.mm < Infinity ? best : null;
}

/* ——— What stops one against the other ——— */

/**
 * All that would stop the first part, once it was moved by `by`, and how near the two are then. A point of one and the nearest
 * of the other are only a stop when they are straight in front of each other: from aside, there is another point that is nearer.
 * For one that goes off some way, what it only lies on is no stop: it is free to leave it.
 */
function* metAt(solids: [Solid, Solid], samples: [Sample[], Sample[]], by: Vector3, goesOff: Vector3 | null = null): Generator<void, { met: Met[]; facing: Met[]; leastMm: number }, void> {
  const [met, facing]: [Met[], Met[]] = [[], []];
  let leastMm = Infinity;
  const from = new Vector3();
  // As it was drawn, they are in each other by no more than that.
  const mayBeInMm = by.length() + 2 * TOUCH_MM;
  for (const i of both) {
    const other = solids[otherOf(i)];
    const sign = i === 0 ? 1 : -1;
    const shift = by.clone().multiplyScalar(sign);
    const isUnder = (way: Vector3) => goesOff !== null && way.dot(goesOff) * sign < -LEANS;
    let count = 0;
    for (const { at, out, nextMm, mm2 } of samples[i]) {
      if (++count % 32 === 0) yield;
      const near = isUnder(out) ? null : nearestOn(gridsOf(other), from.copy(at).add(shift), REACH_MM);
      if (!near) continue;
      leastMm = Math.min(leastMm, near.mm);
      const add = (own: Vector3, on: Vector3, way: Vector3, mm: number, isStop = true) => {
        if (isUnder(way)) return;
        const one: Met = { way: way.multiplyScalar(sign), mm, ends: i === 0 ? [own, on] : [on, own], of: i, mm2 };
        if (mm2 > 0) facing.push(one);
        if (isStop) met.push(one);
      };
      // What touches may also slide along the other one: then nothing of it is in front, once it is taken back.
      const touch = (two: Two) => {
        const back = out.clone().multiplyScalar(-NUDGE_MM);
        const moved = back.clone().add(shift);
        const pair = settled(gridsOf(solids[i]), gridsOf(other), moved, { ...two, mm: NUDGE_MM }, Infinity);
        if (pair.mm <= CLOSE_MM || !pair.isThere) return;
        const to = wayOf(pair, moved);
        add(pair.at, pair.on, to, pair.mm + back.dot(to));
      };
      const toWall = near.grid.normalOf(near.face, new Vector3()).negate();
      if (near.mm <= CLOSE_MM) {
        if (out.dot(toWall) > STRAIGHT) add(at, near.on, toWall, near.mm);
        continue;
      }
      const here: Two = { at, ...near };
      const way = wayOf(here, shift);
      const isIn = near.mm <= mayBeInMm && isBehind(other, near, from);
      if (isIn) way.negate();
      const isOut = way.dot(out) > STRAIGHT;
      if (way.dot(out) >= LOOKS_AT && (isOut || way.dot(toWall) > STRAIGHT)) {
        // A hair beside the end of a face, it goes straight out of it all the same.
        const mm = isIn ? -near.mm : near.mm;
        add(at, near.on, (way.dot(out) > way.dot(toWall) ? out : toWall).clone(), mm, isOut || endsAt(gridsOf(solids[i]), at, out, way));
        leastMm = Math.min(leastMm, mm);
      }
      // An edge may come nearer farther along it, where it crosses another one. Beyond the next sample, it is for that one to find.
      if (isOut || isIn || nextMm === 0) continue;
      const pair = settled(gridsOf(solids[i]), gridsOf(other), shift, here, nextMm);
      leastMm = Math.min(leastMm, pair.mm);
      if (!pair.isThere) continue;
      if (pair.mm > CLOSE_MM) add(pair.at, pair.on, wayOf(pair, shift), pair.mm);
      // Only along the edge itself, `out` is still the way out.
      else if (Math.abs(pair.at.clone().sub(at).dot(out)) <= CLOSE_MM) touch(pair);
    }
  }
  return { met, facing, leastMm };
}

/** Whether a part ends there, at a corner or an edge. Else its face goes on that way, and has a point that is nearer to what is in front. */
function endsAt(own: readonly RayGrid[], at: Vector3, out: Vector3, way: Vector3): boolean {
  const on = way.clone().addScaledVector(out, -way.dot(out)).setLength(10 * BEHIND_MM);
  return !nearestOn(own, on.add(at), BEHIND_MM / 10);
}

type Settled = Two & { /** Else it is nearer still, a little farther on. */ isThere: boolean };
/**
 * From an edge, to and fro between the two parts until each point is the nearest to the other: where two edges cross, that is
 * hardly ever a sample.
 */
function settled(own: readonly RayGrid[], other: readonly RayGrid[], shift: Vector3, start: Two, farMm: number): Settled {
  let now = start;
  for (let round = 0; round < 24 && now.at.distanceTo(start.at) <= farMm; round++) {
    const back = nearestOn(own, now.on.clone().sub(shift), now.mm + CLOSE_MM);
    if (!back) break;
    const stepMm = back.on.distanceTo(now.at);
    now = { ...now, at: back.on, mm: back.mm, ...nearestOn(other, back.on.clone().add(shift), back.mm) };
    if (stepMm < CLOSE_MM / 100) return { ...now, isThere: true };
  }
  return { ...now, isThere: false };
}

/** From the middle of what holds one of them, if anything does. Null when no such place was found. */
function* meetingsOf(solids: [Solid, Solid], samples: [Sample[], Sample[]]): Generator<void, Pick<PairReading, 'meetings' | 'isHeld' | 'goesOff' | 'facing'> | null, void> {
  const drawn = yield* metAt(solids, samples, new Vector3());
  const { facing } = drawn;
  let goesOff: Away | null = null;
  let middle = yield* middleOf(solids, samples, drawn, null);
  if (middle && 'gain' in middle && middle.gain < LEANS) {
    goesOff = middle;
    middle = yield* middleOf(solids, samples, yield* metAt(solids, samples, new Vector3(), goesOff.way), goesOff.way);
  }
  if (!middle) return null;
  if ('gain' in middle) return { meetings: yield* ordered(solids, drawn.met, null), isHeld: false, goesOff: null, facing };
  return { meetings: yield* ordered(solids, middle.met, goesOff?.way ?? null), isHeld: true, goesOff, facing };
}

/** Moved to where it has as much room on all sides, but not along `goesOff`. Or else the way it goes off. Null when neither was found. */
function* middleOf(solids: [Solid, Solid], samples: [Sample[], Sample[]], drawn: { met: Met[]; leastMm: number }, goesOff: Vector3 | null): Generator<void, { met: Met[] } | Away | null, void> {
  const by = new Vector3();
  let now = drawn;
  /** Where it was to go, as long as there was more room each time. */
  let path: { to: Vector3; mm: number }[] = [];
  for (let round = 0; round < MOST_ROUNDS; round++) {
    yield;
    const room = mostRoom(now.met, goesOff);
    if (room === 'unknown') return null;
    if (room === 'free') return awayFrom(now.met);
    if (!(room.mm > path.at(-1)?.mm! + CENTERED_MM)) path = [];
    path.push({ to: by.clone().add(room.by), mm: room.mm });
    if (path.length > SLIPS) {
      const way = path.at(-1)!.to.clone().sub(path[0]!.to);
      return { gain: (room.mm - path[0]!.mm) / way.length(), way: way.normalize() };
    }
    // Nothing at all is nearer than that, and it would be no farther from what holds it anywhere else. What goes off leaves first what it lies on.
    const isThere = !goesOff || room.by.length() < CENTERED_MM;
    const { leastMm } = goesOff && isThere ? yield* metAt(solids, samples, by.clone().addScaledVector(goesOff, Math.max(0, room.mm))) : now;
    if (isThere && leastMm > room.mm - CENTERED_MM) return { met: now.met };
    by.add(room.by.clampLength(0, REACH_MM));
    now = yield* metAt(solids, samples, by, goesOff);
  }
  return null;
}

/** Of those that go the same way with the same part inside, only the nearest stops anything. */
function* ordered(solids: [Solid, Solid], met: Met[], goesOff: Vector3 | null): Generator<void, Meeting[], void> {
  if (met.length === 0) return [];
  const nearest = <T extends Met>(all: T[], keyOf: (one: T) => string): T[] => {
    const kept = new Map<string, T>();
    for (const one of all) {
      const key = keyOf(one);
      if (!(one.mm >= kept.get(key)?.mm!)) kept.set(key, one);
    }
    return [...kept.values()];
  };
  const roughly = ({ way: { x, y, z } }: Met, fine: number) => `${Math.round(x * fine)} ${Math.round(y * fine)} ${Math.round(z * fine)}`;
  // First one for each place, as the same way may have another part inside elsewhere.
  const places = nearest(met, (one) => `${roughly(one, 20)} ${one.ends[0].toArray().map((value) => Math.round(value / 2)).join(' ')}`);
  yield;
  const out = goesOff ?? outWay(nearest(met, (one) => roughly(one, 20)));
  const told: (Met & { inner: Inner })[] = [];
  for (const [i, one] of places.entries()) {
    if (i % 16 === 0) yield;
    told.push({ ...one, inner: innerOf(solids, one, out) });
  }
  yield;
  const known = told.filter(({ inner }) => inner !== 'none');
  /** From the floor of a groove nothing looks back: it goes by what holds the part on it. */
  const heldOnIt = ({ way }: Met): Inner => {
    const against = new Set(known.filter((one) => one.way.dot(way) < -LOOKS_AT).map((one) => one.inner));
    return against.size === 1 ? [...against][0]! : 'none';
  };
  const meetings = told.map((one): Meeting => {
    const inner = one.inner === 'none' ? heldOnIt(one) : one.inner;
    return { ...one, inner: typeof inner === 'number' ? inner : null };
  });
  return nearest(meetings, (one) => `${one.inner} ${roughly(one, 40)}`);
}

type Inner = 0 | 1 | 'either' | 'none';

/** How far ahead a part begins again. */
function ahead(grids: readonly RayGrid[], from: Vector3, way: Vector3): number {
  const start = from.clone().addScaledVector(way, 10 * BEHIND_MM);
  let nearest = Infinity;
  for (const grid of grids) {
    const [first] = grid.crossings(start, way, FAR_MM, true);
    if (first && !first.out) nearest = Math.min(nearest, first.atM);
  }
  return nearest;
}

/** Any way across this one. */
const beside = (way: Vector3): Vector3 => new Vector3(Math.abs(way.x) < 0.6 ? 1 : 0, Math.abs(way.x) < 0.6 ? 0 : 1, 0).cross(way).normalize();

/** The way a part goes in and out: the one that is the most across what stops it the nearest. Between two faces alone, any way along them. */
function outWay(met: Stop[]): Vector3 {
  const some = [...met].sort((one, two) => one.mm - two.mm).slice(0, 24);
  let [best, least] = [beside(some[0]!.way), Infinity];
  for (const [i, { way: a }] of some.entries()) {
    for (const { way: b } of some.slice(i + 1)) {
      const across = a.clone().cross(b);
      if (across.length() < 0.1) continue;
      const along = some.reduce((sum, { way }) => sum + way.dot(across) ** 2, 0) / across.lengthSq();
      if (along < least - 1e-9) [best, least] = [across.normalize(), along];
    }
  }
  return best;
}

/** How far a part goes on that way, from a point in it. */
const goesOn = (solid: Solid, from: Vector3, way: Vector3): number => crossedBy(solid, from, way, FAR_MM)[0]?.toMm ?? 0;

/** So many ways are looked at, all around. */
const SIDES = 16;
/** On how many sides a part has the other one within reach: all around from the middle of it, in the plane of these two ways. */
function sidesOf(own: Solid, other: Solid, from: Vector3, way: Vector3, aside: Vector3): number {
  const middle = from.clone();
  for (const along of [way, aside, way]) middle.addScaledVector(along, (goesOn(own, middle, along) - goesOn(own, middle, along.clone().negate())) / 2);
  let count = 0;
  for (let k = 0; k < SIDES; k++) {
    const angle = (k / SIDES) * 2 * Math.PI;
    const to = way.clone().multiplyScalar(Math.cos(angle)).addScaledVector(aside, Math.sin(angle));
    if (ahead(gridsOf(other), middle, to) - goesOn(own, middle, to) <= REACH_MM) count++;
  }
  return count;
}

/** A hair in each of the two where they meet, clear of its edges: beside the place itself when that is on one of them. */
function solidAt(solids: [Solid, Solid], ends: [Vector3, Vector3], way: Vector3, [up, aside]: [Vector3, Vector3]): [Vector3, Vector3] | null {
  const hairMm = 10 * BEHIND_MM;
  for (const mm of [0, 2 * hairMm, 10 * hairMm]) {
    for (let k = 0; k < (mm > 0 ? 8 : 1); k++) {
      const by = up.clone().multiplyScalar(mm * Math.cos((k * Math.PI) / 4)).addScaledVector(aside, mm * Math.sin((k * Math.PI) / 4));
      const starts = both.map((i) => ends[i].clone().add(by).addScaledVector(way, i === 0 ? -hairMm : hairMm)) as [Vector3, Vector3];
      if (both.every((i) => !nearestOn(gridsOf(solids[i]), starts[i], hairMm / 2) && isInside(solids[i], starts[i]))) return starts;
    }
  }
  return null;
}

/**
 * Which of the two is inside of the other where they meet: the one that is around has another side there that looks back.
 * Each may be around the other, as with two pins in two holes. Then it is the one that has the other on more of its sides:
 * the pin, and not what is between the holes. `out` is the way it goes in and out.
 */
function innerOf(solids: [Solid, Solid], { way, ends }: Met, out: Vector3): Inner {
  const isOut = out.clone().cross(way).length() < 0.1;
  const aside = isOut ? beside(way) : out.clone().cross(way).normalize();
  // Where the sides lean, the other one is straight across, and not where they look.
  const across = isOut ? way.clone() : aside.clone().cross(out).normalize();
  const up = way.clone().cross(aside);
  const starts = solidAt(solids, ends, way, [up, aside]);
  if (!starts) return 'none';
  // In the middle of where both are: at the rim of a hole nothing is beside the pin, and in a corner all of it is too near.
  for (const along of [up, aside]) {
    const [more, less] = [along, along.clone().negate()].map((to) => Math.min(...both.map((i) => goesOn(solids[i], starts[i], to)))) as [number, number];
    for (const start of starts) start.addScaledVector(along, (more - less) / 2);
  }
  const isAround = both.map((i) => {
    const to = i === 0 ? across : across.clone().negate();
    return ahead(gridsOf(solids[i]), starts[i].clone().addScaledVector(to, 10 * BEHIND_MM), to) < Infinity;
  });
  if (isAround[0] !== isAround[1]) return isAround[0] ? 1 : 0;
  if (!isAround[0]) return 'none';
  const sides = both.map((i) => sidesOf(solids[i], solids[otherOf(i)], starts[i], across, aside)) as [number, number];
  for (const i of both) {
    const more = sides[i] - sides[otherOf(i)];
    // All around is in a hole, however little is missing of the other one.
    if (more >= SIDES / 4 || (more > 0 && sides[i] === SIDES)) return i;
  }
  return 'either';
}
