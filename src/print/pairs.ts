/**
 * What there is between two meshes: what is in both, all that stops one of them against the other, and what kept it from being
 * measured. Points find it, and every pair of triangles is held against that: see `inWayOf`. `fits.ts` says what it means.
 */

import { Box3, Vector3, type BufferGeometry } from 'three';
import type { Fit } from '../model/assemblySchema';
import { atOnce, type RayGrid } from '../model/rayGrid';
import type { PartName } from './partChecks';
import { awayFrom, cageOf, mostRoom, type Away, type Stop } from './room';
import { crossedBy, faultOf, gridsOf, isInside, nextOf, prepare, solidOf, TOUCH_MM, type Fault, type Solid } from './solid';
import { eachNear, nearestOf, soupOf, soupOfOne, TOUCHING_MM, type Near, type Skips, type Soup } from './triangles';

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
/** What is nearer than was found by less than that is the same. */
const HAIR_MM = 5e-4;
/** How far behind a face a part is looked at: more than its numbers are rounded, and less than anything that is made. */
const BEHIND_MM = 0.002;
/** Two faces that look that nearly the same way are one around a corner. */
const SAME_LOOK = Math.cos((10 * Math.PI) / 180);
/** A face that goes along a way does not stop what goes that way. */
const LOOKS_AT = 0.1;
/** Straight out of a face. */
const STRAIGHT = 0.999;
/** Hardly out of a plane. */
const HARDLY = 2e-3;
/** In the middle, for a printer. */
const CENTERED_MM = 0.002;
const MOST_ROUNDS = 24;
/** What finds more room than that many times in a row is not held: it slips off, as a ring from a ball. */
const SLIPS = 4;
/** Walls that lean by 30° and more are no sides any more: a part only lies on them. */
const LEANS = 0.5;
/** Once two parts are known to be in each other, how deep is asked at one place in so many. */
const ONE_IN = 8;

/** A point on a part, near the other one. */
export type Sample = {
  at: Vector3;
  /** The way the face looks. */
  out: Vector3;
  /** A hair behind the face, where the part is solid. */
  behind: Vector3;
  /** How much of the faces it stands for: 0 for a corner, an edge, or the middle of a face. */
  mm2: number;
  /** For one that is a hair beside an edge or a corner: that place itself, and a face that it is on. Null when the face was only cut off there. */
  edge?: { at: Vector3; face: number } | null;
};
/** A piece of an edge that sticks out, and a face that it is an edge of. */
type Ridge = { from: Vector3; to: Vector3; face: number };
/** What may be the nearest to the other part. */
type Looks = { samples: [Sample[], Sample[]]; ridges: [Ridge[], Ridge[]]; place: Place };
/** The way from the first part to the second in some place, and a point of each there. */
type Where = { way: Vector3; ends: [Vector3, Vector3] };
/** One part stops the other: how far the first one can go that way, and the two points that meet. */
type Met = Stop & Where & {
  /** Whose point it was that met the other part, and how much of its faces that stands for. */
  of: 0 | 1;
  mm2: number;
  /** They are that near, and no plane between the two says which way it stops them. */
  isUnsure?: boolean;
};
export type Meeting = Met & { /** Which of the two is inside of the other there: null when the shapes do not say. */ inner: 0 | 1 | null };
/** One that was found by its two faces. */
type Missed = Meeting & { faces: [number, number] };
export type Faulty = { part: PartName; fault: Fault };

/** In millimeters, in the assembled model. */
export type PairReading = {
  sides: [PairSide, PairSide];
  solids: [Solid, Solid];
  /** The one place that it was asked about. */
  place: Place;
  /** Every triangle of each, or of what is around that place. */
  soups: [Soup, Soup] | null;
  /** The parts that have no inside: nothing was measured. */
  faults: Faulty[];
  /** How deep one is in the other, at most. */
  overlap: { mm: number; at: Vector3 } | null;
  /** Between their nearest points: 0 when they overlap. Null when one of them is not there at all. */
  apart: { mm: number; ends: [Vector3, Vector3] } | null;
  /** The same wherever they are, and not only around the place: for parts that are printed in place. */
  anywhere: PairReading['apart'];
  /** All that stops one against the other within reach. Null when that could not be told. */
  meetings: Meeting[] | null;
  /** Where the first part was moved to for that. */
  by: Vector3;
  /** Which one is inside there. */
  innerAt: (one: Where) => Meeting['inner'];
  /** One is between sides of the other: `meetings` are then those from the middle of them. Else they are as it is drawn. */
  isHeld: boolean;
  /** The one way that it is free to go, where these sides lean. Along it, it was left where it is drawn: higher up it would have more room, and not stay there. */
  goesOff: Away | null;
  /** Of the points all over the faces, those that are in front of the other part. */
  facing: Met[];
};

/** What a fit asks for, measured. */
export function* readPair(a: PairSide, b: PairSide, { kind, atM, printedInPlace }: Pick<Fit, 'kind' | 'atM' | 'printedInPlace'>): Generator<void, PairReading, void> {
  const sides: [PairSide, PairSide] = [a, b];
  const solids: [Solid, Solid] = [yield* solidOf(a.mesh), yield* solidOf(b.mesh)];
  const place = atM ? { at: new Vector3(...atM).multiplyScalar(1000), mm: PLACE_MM } : null;
  const reading: PairReading = { sides, solids, place, soups: null, faults: yield* faultsOf(sides, solids), overlap: null, apart: null, anywhere: null, meetings: [], by: new Vector3(), innerAt: () => null, isHeld: false, goesOff: null, facing: [] };
  if (reading.faults.length > 0) return reading;
  for (const solid of solids) yield* prepare(solid);
  const rooms = yield* roomsOf(solids, place, REACH_MM);
  const samples: Looks['samples'] = [yield* samplesIn(solids[0], rooms[0], place), yield* samplesIn(solids[1], rooms[1], place)];
  reading.soups = [yield* soupOf(solids[0], place), yield* soupOf(solids[1], place)];
  reading.overlap = yield* deepestOf(reading, yield* overlapOf(solids, samples, place));
  reading.apart = reading.overlap ? { mm: 0, ends: [reading.overlap.at, reading.overlap.at] } : nearestOf(reading.soups, Infinity);
  if (printedInPlace) reading.anywhere = place ? nearestOf([yield* soupOf(solids[0]), yield* soupOf(solids[1])], Infinity) : reading.apart;
  // A press fit is drawn a hair too large: how much is said by the gap.
  if (kind === 'touch' || isInto(reading.overlap)) return reading;
  const ridges: Looks['ridges'] = [yield* ridgesIn(solids[0], rooms[0], place), yield* ridgesIn(solids[1], rooms[1], place)];
  return { ...reading, ...((yield* meetingsOf(solids, reading.soups, { samples, ridges, place })) ?? { meetings: null }) };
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
    const meet = solids[0].box.intersectsBox(solids[1].box) || (yield* areNear(solids, withinMm));
    return { ...look, near: meet, faults: meet ? faults : [] };
  }
  const some = yield* inBoth(solids, withinMm);
  const overlap = some && (yield* deepestOf({ solids, place: null, soups: [yield* soupOf(solids[0]), yield* soupOf(solids[1])], by: new Vector3(), goesOff: null, innerAt: () => null }, some));
  return { ...look, overlap, near: overlap ? !isInto(overlap) : yield* areNear(solids, withinMm) };
}

/** Whether two closed solids go through each other by more than their numbers are rounded, wherever that is: by points, and by every pair of their triangles. Of two that only touch, any such pair is apart some way. */
export function* areThrough(solids: [Solid, Solid]): Generator<void, boolean, void> {
  if (yield* inBoth(solids, 0)) return true;
  let isThrough = false;
  yield* eachNear([yield* soupOf(solids[0]), yield* soupOf(solids[1])], new Vector3(), -2 * TOUCHING_MM, (_, soonest) => void (isThrough ||= soonest.mm < -2 * TOUCHING_MM));
  return isThrough;
}

function* inBoth(solids: [Solid, Solid], withinMm: number): Generator<void, PairReading['overlap'], void> {
  for (const solid of solids) yield* prepare(solid);
  const rooms = yield* roomsOf(solids, null, withinMm);
  return yield* overlapOf(solids, [yield* samplesIn(solids[0], rooms[0], null), yield* samplesIn(solids[1], rooms[1], null)], null);
}

function* faultsOf(sides: [PairSide, PairSide], solids: [Solid, Solid]): Generator<void, Faulty[], void> {
  const faults: Faulty[] = [];
  for (const [i, { part }] of sides.entries()) {
    const fault = yield* faultOf(solids[i]!);
    if (fault) faults.push({ part, fault });
  }
  return faults;
}

const both = [0, 1] as const;
const otherOf = (i: 0 | 1) => (1 - i) as 0 | 1;

function* areNear([a, b]: [Solid, Solid], withinMm: number): Generator<void, boolean, void> {
  return nearestOf([yield* soupOf(a), yield* soupOf(b)], withinMm, { first: true }) !== null;
}

/* ——— Where the two are looked at ——— */

type Place = { at: Vector3; mm: number } | null;
/** What counts for a fit that is asked about one place: both ends of a gap are there. */
const areThere = (place: Place, ...spots: Vector3[]): boolean => !place || spots.every((spot) => spot.distanceTo(place.at) <= place.mm);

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
function* samplesIn(solid: Solid, room: Box3, place: Place): Generator<void, Sample[], void> {
  const { points, faces, twins } = solid;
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
  let [left, count] = [apartMm ** 2 / 2, 0];
  for (const [i, { corners, out, mm2, face }] of polygons.entries()) {
    if (i % 256 === 0) yield;
    const add = (at: Vector3, behind: Vector3, own: number, edge?: Sample['edge']) => void (areThere(place, at) && samples.push({ at, out, behind: behind.addScaledVector(out, -BEHIND_MM), mm2: own, edge }));
    const middle = corners.reduce((sum, corner) => sum.add(corner), new Vector3()).divideScalar(corners.length);
    /** On the edge of a face, a point would belong to two: it goes a hair to the middle, and ten times as far to be in the solid. */
    const edge = (at: Vector3) => {
      const towards = (mm: number) => at.clone().lerp(middle, Math.min(0.1, mm / Math.max(1e-6, at.distanceTo(middle))));
      add(towards(BEHIND_MM), towards(BEHIND_MM * 10), 0, face === null ? null : { at, face });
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
        if (twin >= 0 && twin < face * 3 + k && lookOf(solid, Math.floor(twin / 3)).dot(out) > SAME_LOOK) continue;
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

/** No longer than that, as each of them finds only the nearest place of the other part. */
const PIECE_MM = 4;
/** In a mesh of many faces, every edge that turns by more than 20° counts, and of the others so many. */
const SHARP = Math.cos((20 * Math.PI) / 180);
const MOST_EDGES = 3000;
/** The edges that stick out, in pieces: only there and in the middle of a face is a part the nearest to anything. */
function* ridgesIn(solid: Solid, room: Box3, place: Place): Generator<void, Ridge[], void> {
  const { points, faces, twins } = solid;
  const corner = (h: number) => new Vector3().fromArray(points, faces[h]! * 3);
  const [sharp, round]: [Ridge[], Ridge[]] = [[], []];
  const box = new Box3();
  for (let h = 0; h < faces.length; h++) {
    if (h % 1024 === 0) yield;
    if (twins[h]! < h) continue;
    const [from, to] = [corner(h), corner(nextOf(h))];
    if (!box.makeEmpty().expandByPoint(from).expandByPoint(to).intersectsBox(room)) continue;
    const look = lookOf(solid, Math.floor(h / 3));
    const turn = look.dot(lookOf(solid, Math.floor(twins[h]! / 3)));
    // Level, or in an inner corner.
    if (turn > 1 - 1e-7 || corner(nextOf(nextOf(twins[h]!))).sub(from).dot(look) > 0) continue;
    (turn < SHARP ? sharp : round).push({ from, to, face: Math.floor(h / 3) });
  }
  const every = Math.ceil(round.length / MOST_EDGES);
  const pieceMm = place ? PIECE_MM / 4 : PIECE_MM;
  return [...sharp, ...round.filter((_, i) => i % every === 0)].flatMap(({ from, to, face }) => {
    const pieces = Math.ceil(from.distanceTo(to) / pieceMm);
    return Array.from({ length: pieces }, (_, i) => ({ from: from.clone().lerp(to, i / pieces), to: from.clone().lerp(to, (i + 1) / pieces), face }))
      .filter((one) => box.makeEmpty().expandByPoint(one.from).expandByPoint(one.to).intersectsBox(room) && areThere(place, one.from.clone().add(one.to).divideScalar(2)));
  });
}

/** Around each part, where something of it may be the nearest to the other, or in front of it. */
function* roomsOf(solids: [Solid, Solid], place: Place, reachMm: number): Generator<void, readonly [Box3, Box3], void> {
  // Nothing that is farther than this from the other part is the nearest to it.
  let mostMm = Infinity;
  const at = new Vector3();
  const { points } = solids[0];
  const every = Math.ceil(points.length / 3 / 200);
  for (let p = 0; p < points.length; p += 3 * every) {
    mostMm = nearestOn(gridsOf(solids[1]), at.fromArray(points, p), mostMm)?.mm ?? mostMm;
    if (p % 30 === 0) yield;
  }
  const roomOf = (other: Solid) => {
    const room = other.box.clone().expandByScalar(Math.max(reachMm, place ? place.mm * 2 : mostMm) + FINEST_MM);
    return place ? room.intersect(new Box3().setFromCenterAndSize(place.at, new Vector3().setScalar(2 * place.mm))) : room;
  };
  return [roomOf(solids[1]), roomOf(solids[0])];
}

type Spot = { mm: number; on: Vector3; grid: RayGrid; face: number };
/** The nearest place on a part, nearer than `withinMm`. */
function nearestOn(grids: readonly RayGrid[], from: Vector3, withinMm: number): Spot | null {
  let found: Spot | null = null;
  const on = new Vector3();
  for (const grid of grids) {
    const mm = grid.distance(from, found?.mm ?? withinMm, on);
    if (mm < (found?.mm ?? withinMm)) found = { mm, on: on.clone(), grid, face: grid.nearest };
  }
  return found;
}

/** Whether a point near a part is in it. Right in front of a face, the face says it. */
function isBehind(solid: Solid, { mm, on, grid, face }: Spot, from: Vector3): boolean {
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
    const [one, two] = solids.map((solid) => nearestOn(gridsOf(solid), at, Infinity)!) as [Spot, Spot];
    const { mm, on } = one.mm < two.mm ? one : two;
    // On a wall, as where two bodies of one part lie against each other, there is no way from it.
    if (mm < TOUCHING_MM) break;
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
  const soups = [yield* soupOf(solids[0]), yield* soupOf(solids[1])] as const;
  const look = (i: 0 | 1, at: Vector3, behind: Vector3 | null) => {
    const other = otherOf(i);
    const { mm, on } = nearestOn(gridsOf(solids[other]), at, Infinity)!;
    // Parts that lie against each other are not in each other.
    if (mm > TOUCHING_MM && mm > (deepest?.mm ?? 0) && isInside(solids[other], at)) {
      const way = at.clone().sub(on);
      // In the corner of a hole, its sides say how deep it is, and not its edge. The far side of a plate that a pin is nearly through says nothing.
      const sides = sidesNear(solids[other], soups[other], at, mm).filter((side) => !behind || side.dot(at.clone().sub(behind)) >= LOOKS_AT * BEHIND_MM);
      const deepMm = Math.max(0, ...sides.map((side) => side.dot(way)));
      if (deepMm > (deepest?.mm ?? 0)) deepest = { mm: deepMm, at };
    }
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
      if (areThere(place, at)) look(i, at, behind);
      yield;
    }
  }
  return deepest;
}

/** An edge in an edge has farther to go until it is out than it is thick what both have. Of the ways that go far through both, it is the shortest. */
function* deepestOf(reading: Judged, overlap: PairReading['overlap']): Generator<void, PairReading['overlap'], void> {
  const found = yield* missedAt(reading, new Vector3(), -TOUCH_MM, { ...USUAL, isDrawn: true });
  const far = found.filter(({ mm }) => -mm > 3 * TOUCH_MM).sort((a, b) => b.mm - a.mm).slice(0, 1);
  return [...found.filter(({ mm }) => -mm <= 3 * TOUCH_MM), ...far].reduce((deepest, { mm, ends }) => (-mm > (deepest?.mm ?? 0) ? { mm: -mm, at: ends[0] } : deepest), overlap);
}

/** Straight into a part from each face of it that is no farther from a point than that: in an inner corner, there are several. */
function sidesNear(solid: Solid, soup: Soup, at: Vector3, mm: number): Vector3[] {
  const sides: Vector3[] = [];
  atOnce(eachNear([soupOfOne([at, at, at], 0), soup], new Vector3(), mm + HAIR_MM, (_, { faces }) => void sides.push(lookOf(solid, faces[1]).negate())));
  return sides;
}

/** Whether no body of a part goes on that way from a place on one of them: nothing of it is there, and all that lie there are behind the plane across it. */
function isFree(solid: Solid, soup: Soup, at: Vector3, way: Vector3): boolean {
  if (isInside(solid, at.clone().addScaledVector(way, 10 * BEHIND_MM))) return false;
  let isAll = true;
  atOnce(eachNear([soupOfOne([at, at, at], 0), soup], new Vector3(), 2 * TOUCHING_MM, (_, { faces }) => void (isAll &&= isAllBehind(aroundOf(solid, faces[1], at), way))));
  return isAll;
}

/** Where edges of a part go through the other one: the middle of what is in it. */
function* edgesThrough(solid: Solid, other: Solid): Generator<void, { at: Vector3; behind: Vector3 | null }[], void> {
  const { points, faces, twins } = solid;
  const found: { at: Vector3; behind: Vector3 | null }[] = [];
  const [from, to, way] = [new Vector3(), new Vector3(), new Vector3()];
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
      const out = lookOf(solid, Math.floor(h / 3)).add(lookOf(solid, Math.floor(twins[h]! / 3)));
      found.push({ at, behind: out.length() > 0.01 ? at.clone().addScaledVector(out.normalize(), -BEHIND_MM) : null });
    }
  }
  return found;
}

/* ——— What stops one against the other ——— */

/**
 * What would stop the first part, once it was moved by `by`. A point of one and the nearest of the other are only a stop when
 * they are straight in front of each other: from aside, there is another point that is nearer. For one that goes off some way,
 * what it only lies on is no stop: it is free to leave it.
 */
function* metAt(solids: [Solid, Solid], { samples, ridges, place }: Looks, by: Vector3, goesOff: Vector3 | null = null): Generator<void, { met: Met[]; facing: Met[] }, void> {
  const [met, facing]: [Met[], Met[]] = [[], []];
  const from = new Vector3();
  // As it was drawn, they are in each other by no more than that.
  const mayBeInMm = by.length() + 2 * TOUCH_MM;
  const soups = [yield* soupOf(solids[0]), yield* soupOf(solids[1])] as const;
  for (const i of both) {
    const other = solids[otherOf(i)];
    const sign = i === 0 ? 1 : -1;
    const shift = by.clone().multiplyScalar(sign);
    const isUnder = (way: Vector3) => goesOff !== null && way.dot(goesOff) * sign < -LEANS;
    let count = 0;
    const add = (own: Vector3, on: Vector3, way: Vector3, mm: number, mm2 = 0, isStop = true) => {
      if (isUnder(way) || !areThere(place, own, on)) return;
      const one: Met = { way: way.multiplyScalar(sign), mm, ends: i === 0 ? [own, on] : [on, own], of: i, mm2 };
      if (mm2 > 0) facing.push(one);
      if (isStop) met.push(one);
    };
    for (const { at, out, mm2, edge } of samples[i]) {
      if (++count % 32 === 0) yield;
      const near = isUnder(out) ? null : nearestOn(gridsOf(other), from.copy(at).add(shift), REACH_MM);
      if (!near) continue;
      const toWall = near.grid.normalOf(near.face, new Vector3()).negate();
      if (near.mm <= TOUCHING_MM) {
        if (out.dot(toWall) > STRAIGHT) add(at, near.on, toWall, near.mm, mm2);
        continue;
      }
      const way = near.on.clone().sub(at).sub(shift).divideScalar(near.mm);
      const isIn = near.mm <= mayBeInMm && isBehind(other, near, from);
      // What is in front of the other one with an edge is looked at below, right where that is.
      if (edge !== undefined && !isIn) continue;
      if (isIn) way.negate();
      const isOut = way.dot(out) > STRAIGHT;
      if (way.dot(out) < LOOKS_AT || (!isOut && way.dot(toWall) <= STRAIGHT)) continue;
      const mm = isIn ? -near.mm : near.mm;
      add(at, near.on, (way.dot(out) > way.dot(toWall) ? out : toWall).clone(), mm, mm2, isOut || (edge != null && isAllBehind(aroundOf(solids[i], edge.face, edge.at), way)));
    }
    // An edge may come nearer where it crosses another one, and that is hardly ever a sample.
    const isFloor: Skips | undefined = goesOff ? (part, x, y, z) => part === 1 && isUnder(new Vector3(-x, -y, -z)) : undefined;
    for (const { from: start, to, face } of ridges[i]) {
      if (++count % 32 === 0) yield;
      const near = nearestOf([soupOfOne([start, to, to], face), soups[otherOf(i)]], REACH_MM, { by: shift, skips: isFloor });
      if (!near) continue;
      const [own, on] = [near.ends[0].sub(shift), near.ends[1]];
      const around = [aroundOf(solids[i], face, own), aroundOf(other, near.faces[1], on)] as const;
      const way = on.clone().sub(own).sub(shift);
      if (near.mm > TOUCHING_MM) {
        if (isBetween(around, way.divideScalar(near.mm))) add(own, on, way, near.mm);
        continue;
      }
      const ways = waysBetween(around);
      if (!ways.some(isUnder)) for (const through of ways) add(own, on, through, way.dot(through));
    }
  }
  return { met, facing };
}

const cornersOf = ({ points, faces }: Solid, face: number) => [0, 1, 2].map((k) => new Vector3().fromArray(points, faces[face * 3 + k]! * 3)) as [Vector3, Vector3, Vector3];
/** The way a face looks. */
function lookOf(solid: Solid, face: number): Vector3 {
  const [a, b, c] = cornersOf(solid, face);
  return b.sub(a).cross(c.sub(a)).normalize();
}
/** How a solid goes on from a place on it, by the faces that are there: one, both at an edge, or all that meet in a corner. */
type Around = { /** To each of their corners, one unit long. */ rim: Vector3[]; /** About the way that they look, each by its angle there: however a corner is split into faces, it is the same. */ out: Vector3 };
function aroundOf(solid: Solid, face: number, at: Vector3): Around {
  const { points, faces, twins } = solid;
  const towards = (h: number) => new Vector3().fromArray(points, faces[h]! * 3).sub(at);
  const own = [0, 1, 2].map((k) => face * 3 + k);
  const corner = own.find((h) => towards(h).length() < TOUCHING_MM);
  const all = [face];
  if (corner !== undefined) {
    // From each to the one beside it.
    for (let h = twins[nextOf(nextOf(corner))]!; h !== corner; h = twins[nextOf(nextOf(h))]!) all.push(Math.floor(h / 3));
  } else {
    const offMm = own.map((h) => {
      const [from, way] = [towards(h), towards(nextOf(h))];
      way.sub(from);
      return from.addScaledVector(way, -from.dot(way) / way.lengthSq()).length();
    });
    // Near a sharp corner of a face, two of its edges are that near: it is on the nearest one.
    const least = Math.min(...offMm);
    if (least < TOUCHING_MM) all.push(Math.floor(twins[own[offMm.indexOf(least)]!]! / 3));
  }
  const out = new Vector3();
  const rim = all.flatMap((one) => {
    const ways = [0, 1, 2].map((k) => towards(one * 3 + k)).filter((to) => to.length() >= TOUCHING_MM).map((to) => to.normalize());
    out.addScaledVector(lookOf(solid, one), ways.reduce((sum, to, i) => sum + to.angleTo(ways[(i + 1) % ways.length]!), 0));
    return ways;
  });
  return { rim, out };
}
/** Whether all of a solid around a place is behind the plane there that goes straight across this way. */
const isAllBehind = ({ rim, out }: Around, way: Vector3): boolean => out.dot(way) > 0 && rim.every((to) => to.dot(way) <= HARDLY);
/** Whether such a plane has all of the first one on its side, and all of the other in front, around a place of each. */
const isBetween = ([own, other]: readonly [Around, Around], way: Vector3): boolean => isAllBehind(own, way) && isAllBehind(other, way.clone().negate());
/** Where two parts touch: every such way, as far as it can be turned. */
function waysBetween(around: readonly [Around, Around]): Vector3[] {
  const ways: Vector3[] = [];
  const rim = around.flatMap((one) => one.rim);
  for (const [i, one] of rim.entries()) {
    for (const two of rim.slice(i + 1)) {
      const across = one.clone().cross(two);
      if (across.length() < 0.01) continue;
      across.normalize();
      for (const way of [across, across.clone().negate()]) if (isBetween(around, way) && ways.every((known) => known.dot(way) < SAME_LOOK)) ways.push(way);
    }
  }
  return ways;
}

/** From the middle of what holds one of them, if anything does. Null when no such place was found. */
function* meetingsOf(solids: [Solid, Solid], soups: [Soup, Soup], looks: Looks): Generator<void, Pick<PairReading, 'meetings' | 'by' | 'innerAt' | 'isHeld' | 'goesOff' | 'facing'> | null, void> {
  const { met, facing } = yield* metAt(solids, looks, new Vector3());
  let goesOff: Away | null = null;
  let middle = yield* middleOf(solids, soups, looks, met, null);
  if (middle && 'gain' in middle && middle.gain < LEANS) {
    goesOff = middle;
    middle = yield* middleOf(solids, soups, looks, (yield* metAt(solids, looks, new Vector3(), goesOff.way)).met, goesOff);
  }
  if (!middle) return null;
  if ('gain' in middle) return { ...(yield* ordered(solids, met, null)), by: new Vector3(), isHeld: false, goesOff: null, facing };
  return { ...(yield* ordered(solids, middle.met, goesOff?.way ?? null)), by: middle.by, isHeld: true, goesOff, facing };
}

/**
 * Moved to where it has as much room on all sides, but not along `goesOff`. Or else the way it goes off. Null when neither was
 * found. What the points say is held against every pair of triangles each time: where it was to go, and also that nothing is in
 * the way when it is free.
 */
function* middleOf(solids: [Solid, Solid], soups: [Soup, Soup], looks: Looks, drawn: Met[], goesOff: Away | null): Generator<void, { met: Met[]; by: Vector3 } | Away | null, void> {
  const by = new Vector3();
  let met = drawn;
  /** What the points missed, by its two faces: they may miss it again. */
  let missed = new Map<string, Missed>();
  /** Where it went, with more room each time, and how much it has now. */
  const path: { to: Vector3; mm: number }[] = [];
  let hasMm = -Infinity;
  for (let round = 0; round < MOST_ROUNDS; round++) {
    yield;
    const stops = [...met, ...missed.values()];
    const all = mostRoom(stops, goesOff?.way);
    const room = all === 'free' ? mostRoom([...stops, ...CAGE], goesOff?.way) : all;
    if (typeof room === 'string') return null;
    const step = room.by.clone().clampLength(0, REACH_MM);
    const inWay = yield* inWayOf({ solids, place: looks.place, soups, by, goesOff, innerAt: () => null }, step, (share) => Math.min(...stops.map(({ way, mm }) => mm - share * way.dot(step))) - CENTERED_MM, { reachMm: all === 'free' ? REACH_MM : Infinity });
    for (const one of inWay) missed.set(one.faces.join(' '), one);
    if (inWay.length > 0) continue;
    if (all === 'free') return awayFrom(stops);
    // What was not sure on the way there is looked at again before anything is said.
    if (room.by.length() < CENTERED_MM || room.mm < hasMm + CENTERED_MM) return { met: stops.filter(({ isUnsure }) => !isUnsure), by };
    path.push({ to: by.clone().add(room.by), mm: room.mm });
    if (path.length > SLIPS) {
      const way = path.at(-1)!.to.clone().sub(path[0]!.to);
      return { gain: (room.mm - path[0]!.mm) / way.length(), way: way.normalize() };
    }
    // From there, something else may be the nearest, and look another way.
    by.add(step);
    hasMm = step.equals(room.by) ? room.mm : -Infinity;
    met = (yield* metAt(solids, looks, by, goesOff?.way)).met;
    missed = new Map([...missed].map(([key, one]) => [key, fromThere(solids, looks.place, one, by, step)]));
  }
  return null;
}
/** What holds nothing within reach is free. */
const CAGE = cageOf(REACH_MM);
/** The same two faces, once the first part was moved by a step to `by`. */
function fromThere(solids: [Solid, Solid], place: Place, one: Missed, by: Vector3, step: Vector3): Missed {
  const near = nearestOf([atOnce(soupOf(solids[0], place, one.faces[0])), atOnce(soupOf(solids[1], place, one.faces[1]))], Infinity, { by })!;
  const way = near.ends[1].clone().sub(near.ends[0]);
  // In each other, they have no other way out than the one that they had.
  if (near.mm <= TOUCHING_MM || one.mm <= TOUCHING_MM) return { ...one, mm: one.mm - one.way.dot(step) };
  return { ...one, way: way.divideScalar(near.mm), mm: near.mm, ends: [near.ends[0].sub(by), near.ends[1]] };
}

/** Of those that go the same way with the same part inside, only the nearest stops anything. */
function* ordered(solids: [Solid, Solid], met: Met[], goesOff: Vector3 | null): Generator<void, Pick<PairReading, 'innerAt'> & { meetings: Meeting[] }, void> {
  if (met.length === 0) return { meetings: [], innerAt: () => null };
  const nearest = <T extends Met>(all: T[], keyOf: (one: T) => string): T[] => {
    const kept = new Map<string, T>();
    for (const one of all) {
      const key = keyOf(one);
      if (!(one.mm >= kept.get(key)?.mm!)) kept.set(key, one);
    }
    return [...kept.values()];
  };
  const roughly = ({ way: { x, y, z } }: Where, fine: number) => `${Math.round(x * fine)} ${Math.round(y * fine)} ${Math.round(z * fine)}`;
  // First one for each place, as the same way may have another part inside elsewhere.
  const places = nearest(met, (one) => `${roughly(one, 20)} ${one.ends[0].toArray().map((value) => Math.round(value / 2)).join(' ')}`);
  yield;
  const out = goesOff ?? outWay(nearest(met, (one) => roughly(one, 20)));
  const asked: (Met & { inner: Inner })[] = [];
  for (const [i, one] of places.entries()) {
    if (i % 16 === 0) yield;
    asked.push({ ...one, inner: innerOf(solids, one, out) });
  }
  yield;
  /** From the floor of a groove nothing looks back: it goes by what holds the part on it. */
  const told = (inner: Inner, { way }: Where): Meeting['inner'] => {
    const all = inner === 'none' ? [...new Set(asked.filter((one) => one.inner !== 'none' && one.way.dot(way) < -LOOKS_AT).map((one) => one.inner))] : [inner];
    return all.length === 1 && typeof all[0] === 'number' ? all[0] : null;
  };
  const roles = asked.map((one): Meeting => ({ ...one, inner: told(one.inner, one) }));
  /** As in the nearest place the same way that was asked about: at the very end of an edge, the shapes say less. */
  const innerAt = (one: Where): Meeting['inner'] => {
    let near: { mm: number; inner: Meeting['inner'] } | null = null;
    for (const { way, ends, inner } of roles) {
      const mm = ends[0].distanceTo(one.ends[0]);
      if (mm < (near?.mm ?? REACH_MM) && way.dot(one.way) > SAME_LOOK) near = { mm, inner };
    }
    return near ? near.inner : told(innerOf(solids, one, out), one);
  };
  return { meetings: nearest(roles, (one) => `${one.inner} ${roughly(one, 40)}`), innerAt };
}

/* ——— What was missed ——— */

export type Asked = {
  /** What each way needs over the room that there must be: more or less for the one that is inside there, or for null when the shapes do not say. */
  more: (inner: Meeting['inner'], way: Vector3) => number;
  /** The least and the most that this can be. */
  range: readonly [number, number];
  /** What was farther from it than that before the step is left out. */
  reachMm: number;
  /** It was not moved there step by step: what is deep in the other part was not seen on the way. */
  isDrawn: boolean;
};
type Judged = Pick<PairReading, 'solids' | 'place' | 'soups' | 'by' | 'goesOff' | 'innerAt'>;
const USUAL: Asked = { more: () => 0, range: [0, 0], reachMm: Infinity, isDrawn: false };
/** Faces that turn from a way by less than 8° go along it. */
const LEANS_OUT = Math.sin((8 * Math.PI) / 180);
/** It is looked at no farther from the last place than that, which is the thinnest that a printer makes: it would come out on the other side of something. */
const STEP_MM = 0.4;
/** The same where the two may be in each other: what gets too deep is seen as soon as it does. */
const DEEPER_MM = TOUCH_MM;

/**
 * All that stops the first part too soon when it goes by a step from where `meetings` are: the first that it comes to, and none
 * when it gets there. `roomAt` says how much room there must be after so much of it.
 */
export function* inWayOf(reading: Judged, step: Vector3, roomAt: (share: number) => number, asked: Partial<Asked>): Generator<void, Missed[], void> {
  const look = (share: number) => missedAt(reading, step.clone().multiplyScalar(share), roomAt(share), { ...USUAL, ...asked });
  const mayBeIn = Math.min(roomAt(0), roomAt(1)) + (asked.range ?? USUAL.range)[0] < 0;
  const steps = Math.ceil(step.length() / (mayBeIn ? DEEPER_MM : STEP_MM)) || 1;
  for (let i = 1; i <= steps; i++) {
    let [free, at] = [(i - 1) / steps, i / steps];
    let missed = yield* look(at);
    // In something, it says nothing of how it came there: back to where the two only touch.
    for (let time = 0; time < 10 && missed.some(({ isUnsure }) => isUnsure); time++) {
      const between = (free + at) / 2;
      const sooner = yield* look(between);
      if (sooner.length === 0) free = between;
      else [at, missed] = [between, sooner];
    }
    if (missed.length > 0) return missed;
  }
  return [];
}

/**
 * By every pair of triangles, and not by points, what is too near in one place, `by` from where `meetings` are.
 *
 * Where two solids are the nearest to each other, a plane between them has all of each on its own side around that place. What
 * else is near is only beside such a place, and stops nothing by itself. Should it be nearer than anything may be, and no such
 * place be found, it counts all the same: none is dropped without a word.
 */
function* missedAt({ solids, place, soups, by: start, goesOff, innerAt }: Judged, by: Vector3, roomMm: number, { more, range, reachMm, isDrawn }: Asked): Generator<void, Missed[], void> {
  const at = start.clone().add(by);
  // What it only lies on is no stop: it is free to leave it.
  const isUnder = (way: Vector3) => goesOff !== null && way.dot(goesOff.way) < -LEANS;
  const skips: Skips | undefined = goesOff ? (side, x, y, z) => isUnder(new Vector3(x, y, z).multiplyScalar(side === 0 ? 1 : -1)) : undefined;
  const asDrawn = ({ way, ends: [own, on] }: Near): Where => ({ way, ends: [own.clone().sub(at), on] });
  const stop = (near: Near, inner: Meeting['inner'], isUnsure: boolean): Missed => ({ ...asDrawn(near), mm: near.mm + near.way.dot(by), of: 0, mm2: 0, inner, faces: near.faces, isUnsure });
  /** No plane is between what is beside the floor and the part that lies on it: the floor is as near. */
  const isByFloor = ({ mm, ends }: Near): boolean =>
    goesOff !== null && both.some((i) => {
      const other = otherOf(i);
      const sides = sidesNear(solids[other], soups![other], i === 0 ? ends[0] : ends[1].clone().sub(at), Math.max(mm, TOUCHING_MM));
      return sides.some((side) => isUnder(side.multiplyScalar(i === 0 ? 1 : -1)));
    });
  /** All the way from there to what is past it. */
  const goesOnAt = ({ beside, ends }: Near) => {
    const { part, at: from } = beside!;
    const to = from.clone().add(ends[part === 0 ? 1 : 0]).sub(ends[part]);
    return [from, to].every((one) => isInside(solids[part], part === 0 ? one.clone().sub(at) : one));
  };
  /** Where one body of a part ends, another one may go on: then it is no end of the part. */
  const isEnd = ({ way, mm, beside }: Near, { ends }: Where) =>
    mm > TOUCHING_MM || beside !== undefined || both.every((i) => solids[i].bodies.length < 2 || isFree(solids[i], soups![i], ends[i], i === 0 ? way : way.clone().negate()));
  const found: Missed[] = [];
  let unsure: Near | null = null;
  const leastMm = roomMm + range[0] - HAIR_MM;
  // Deeper than that, the way may go through all of a part along its side, and is no way out of it.
  const deepestMm = Math.min(0, leastMm) - 2 * TOUCH_MM;
  const isWayOut = ({ way, mm, faces, beside }: Near, soonest: Near) => !beside && mm > 4 * soonest.mm && both.every((i) => Math.abs(lookOf(solids[i], faces[i]).dot(way)) > LEANS_OUT);
  yield* eachNear(soups!, at, roomMm + range[1] - HAIR_MM, (places, soonest) => {
    const isLying = isUnder(soonest.way);
    if ((isLying && soonest.mm <= TOUCHING_MM) || soonest.mm + soonest.way.dot(by) > reachMm) return;
    let isStop = false;
    for (const near of places) {
      if (isUnder(near.way) || (near.mm < deepestMm && !(isDrawn && isWayOut(near, soonest)))) continue;
      const drawn = asDrawn(near);
      if (!areThere(place, ...drawn.ends)) continue;
      const around = both.map((i) => aroundOf(solids[i], near.faces[i], drawn.ends[i])) as [Around, Around];
      if (goesOff && near.mm <= TOUCHING_MM && waysBetween(around).some(isUnder)) return;
      if (!isBetween(around, near.way) || (near.beside && !goesOnAt(near)) || !isEnd(near, drawn)) continue;
      isStop = true;
      const inner = innerAt(drawn);
      if (near.mm < roomMm + more(inner, near.way) - HAIR_MM) found.push(stop(near, inner, false));
    }
    // In an inner corner, two that are pressed have farther to go than they are in each of its sides: there, only what is much deeper tells.
    const isNear = leastMm > 0 ? soonest.mm < leastMm : soonest.mm < deepestMm;
    if (!isStop && !isLying && isNear && !(soonest.mm >= unsure?.mm!) && !isByFloor(soonest)) unsure = soonest;
  }, { skips, deepMm: TOUCH_MM - Math.min(0, leastMm) });
  return found.length > 0 || !unsure ? found : [stop(unsure, null, true)];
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

/** In a part, a little behind a place on it and clear of its faces: where that is an edge, a little to one side as well. */
function solidBehind(solid: Solid, place: Vector3, back: Vector3, [up, aside]: [Vector3, Vector3]): Vector3 | null {
  for (const mm of [10 * BEHIND_MM, 40 * BEHIND_MM, 160 * BEHIND_MM]) {
    for (const far of [0, 0.5, 1, 2]) {
      for (let k = 0; k < (far > 0 ? 8 : 1); k++) {
        const angle = (k * Math.PI) / 4;
        const at = place.clone().addScaledVector(back, mm).addScaledVector(up, far * mm * Math.cos(angle)).addScaledVector(aside, far * mm * Math.sin(angle));
        if (!nearestOn(gridsOf(solid), at, 5 * BEHIND_MM) && isInside(solid, at)) return at;
      }
    }
  }
  return null;
}

/**
 * Which of the two is inside of the other where they meet: the one that is around has another side there that looks back.
 * Each may be around the other, as with two pins in two holes. Then it is the one that has the other on more of its sides:
 * the pin, and not what is between the holes. `out` is the way it goes in and out.
 */
function innerOf(solids: [Solid, Solid], { way, ends }: Where, out: Vector3): Inner {
  const isOut = out.clone().cross(way).length() < 0.1;
  const aside = isOut ? beside(way) : out.clone().cross(way).normalize();
  // Where the sides lean, the other one is straight across, and not where they look.
  const across = isOut ? way.clone() : aside.clone().cross(out).normalize();
  const up = way.clone().cross(aside);
  const starts = both.map((i) => solidBehind(solids[i], ends[i], i === 0 ? way.clone().negate() : way, [up, aside])) as [Vector3, Vector3];
  if (!starts[0] || !starts[1]) return 'either';
  // In the middle of where both are: at the rim of a hole nothing is beside the pin, and in a corner all of it is too near.
  for (const along of [up, aside]) {
    const [more, less] = [along, along.clone().negate()].map((to) => Math.min(...both.map((i) => goesOn(solids[i], starts[i], to)))) as [number, number];
    for (const start of starts) start.addScaledVector(along, (more - less) / 2);
  }
  const isAround = both.map((i) => crossedBy(solids[i], starts[i], i === 0 ? across : across.clone().negate(), FAR_MM).length > 1);
  if (isAround[0] !== isAround[1]) return isAround[0] ? 1 : 0;
  const sides = both.map((i) => sidesOf(solids[i], solids[otherOf(i)], starts[i], across, aside)) as [number, number];
  for (const i of both) {
    const more = sides[i] - sides[otherOf(i)];
    // All around is in a hole, however little is missing of the other one. With nothing that looks back, it must be on most sides.
    if (isAround[0] ? more >= SIDES / 4 || (more > 0 && sides[i] === SIDES) : more >= SIDES / 4 && sides[i] > SIDES / 2) return i;
  }
  return isAround[0] ? 'either' : 'none';
}
