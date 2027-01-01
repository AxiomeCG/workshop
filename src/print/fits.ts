/** Parts that go together: how much room there really is between two meshes, and whether it is what their author wants. */

import { Box3, Vector3, type BufferGeometry } from 'three';
import type { Fit, Vec3 } from '../model/assemblySchema';
import { mesh, mm, round, usual, type Code, type Evidence, type Mark, type Notice } from './notices';
import type { PartName } from './partChecks';
import { FUSES_MM } from './pieces';
import { DEFAULT_ERRORS, type PrinterErrors } from './profile';
import { gridsOf, isInside, prepare, solidOf, TOUCH_MM, type Solid } from './solid';

/** One of the two parts, as it is in the assembled model. */
export type PairSide = {
  part: PartName;
  mesh: BufferGeometry;
  /** Its size is that of its mesh. */
  bought: boolean;
  /** What is up while it is printed, in the assembled model. */
  up: Vector3;
};

/** On each side, as it is drawn, for a printer that makes `DEFAULT_ERRORS`. */
export const LIMITS_MM: Record<Exclude<Fit['kind'], 'touch'>, { from: number; aim: number; to: number }> = {
  press: { from: -0.05, aim: 0.05, to: 0.075 },
  snug: { from: 0.075, aim: 0.1, to: 0.15 },
  slide: { from: 0.15, aim: 0.2, to: 0.275 },
  free: { from: 0.275, aim: 0.35, to: 0.5 },
};
/** Parts that are to go into each other are in front of each other within that. */
const REACH_MM = 3;
/** What counts around the place of a fit. */
const PLACE_MM = 10;
/** A round mesh is made of flats: a gap is not more exact than that. */
const HAIR_MM = 0.005;
/** More samples of one part do not change what is found. */
const MOST_SAMPLES = 5000;
const FINEST_MM = 0.5;

/** In millimeters, in the assembled model. */
export type PairReading = {
  sides: [PairSide, PairSide];
  /** The parts that have no inside: nothing was measured. */
  broken: PartName[];
  /** How deep one is in the other, at most. */
  overlap: { mm: number; at: Vector3 } | null;
  /** Between their nearest points: 0 when they overlap. Null when one of them is not there at all. */
  apart: { mm: number; ends: [Vector3, Vector3] } | null;
  /** On each side, where one is held tightest between two sides of the other, or the only side there is. */
  gap: { mm: number; axis: Vector3; /** Which one is inside. */ inner: 0 | 1; at: [Vector3, Vector3]; facing: [Vector3[], Vector3[]] } | null;
};

/** What a fit asks for, measured. */
export function* readPair(a: PairSide, b: PairSide, { kind, atM }: Pick<Fit, 'kind' | 'atM'>): Generator<void, PairReading, void> {
  const sides: [PairSide, PairSide] = [a, b];
  const solids: [Solid, Solid] = [yield* solidOf(a.mesh), yield* solidOf(b.mesh)];
  const broken = sides.flatMap(({ part }, i) => (hasNoInside(solids[i]!) ? [part] : []));
  const reading: PairReading = { sides, broken, overlap: null, apart: null, gap: null };
  if (broken.length > 0) return reading;
  for (const solid of solids) yield* prepare(solid);
  const place = atM && { at: new Vector3(...atM).multiplyScalar(1000), mm: PLACE_MM };
  const nearby = yield* samplesNear(solids, place ?? null, kind === 'touch' ? 0 : REACH_MM);
  reading.overlap = yield* overlapOf(solids, nearby);
  reading.apart = reading.overlap ? { mm: 0, ends: [reading.overlap.at, reading.overlap.at] } : yield* apartOf(solids, nearby, place ?? null);
  // A press fit is drawn a hair too large: how much is said by the gap.
  if (kind !== 'touch' && (reading.overlap?.mm ?? 0) <= TOUCH_MM) reading.gap = yield* gapOf(solids, nearby);
  return reading;
}

export type PairLook = { sides: [PairSide, PairSide]; overlap: PairReading['overlap']; /** They are not in each other, and nearer than what was asked. */ near: boolean };

/** For two parts that nobody said anything of, and there are many: no more than whether they are in each other, or near. */
export function* lookAtPair(a: PairSide, b: PairSide, withinMm: number): Generator<void, PairLook, void> {
  const solids: [Solid, Solid] = [yield* solidOf(a.mesh), yield* solidOf(b.mesh)];
  const look: PairLook = { sides: [a, b], overlap: null, near: false };
  // That a mesh has no inside is said of its part.
  if (solids.some(hasNoInside)) return look;
  for (const solid of solids) yield* prepare(solid);
  const nearby = yield* samplesNear(solids, null, withinMm);
  look.overlap = yield* overlapOf(solids, nearby);
  for (const i of look.overlap ? [] : ([0, 1] as const)) {
    let count = 0;
    for (const { at } of nearby[i]) {
      if (++count % 64 === 0) yield;
      if (distanceTo(solids[1 - i as 0 | 1], at, withinMm) < withinMm) return { ...look, near: true };
    }
  }
  return look;
}

const hasNoInside = ({ openEdges, bodies }: Solid): boolean => openEdges > 0 || bodies.some(({ group }) => group < 0);

type Place = { at: Vector3; mm: number } | null;
type Sample = { at: Vector3; /** The way the face looks. */ out: Vector3; mm2: number };

const clipped = (polygon: Vector3[], axis: number, limit: number, keep: 1 | -1): Vector3[] =>
  polygon.flatMap((from, i) => {
    const to = polygon[(i + 1) % polygon.length]!;
    const [a, b] = [(from.getComponent(axis) - limit) * keep, (to.getComponent(axis) - limit) * keep];
    const own = a >= 0 ? [from] : [];
    return (a > 0 && b < 0) || (a < 0 && b > 0) ? [...own, from.clone().lerp(to, a / (a - b))] : own;
  });

/** Points on the faces of a solid that are in a room: their corners, their edges, and what is between them. */
function* samplesIn(solid: Solid, room: Box3, place: Place): Generator<void, Sample[], void> {
  const { points, faces } = solid;
  const polygons: { corners: Vector3[]; out: Vector3; mm2: number }[] = [];
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  const box = new Box3();
  for (let face = 0; face < faces.length / 3; face++) {
    if (face % 2048 === 0) yield;
    for (const [k, to] of [a, b, c].entries()) to.fromArray(points, faces[face * 3 + k]! * 3);
    if (!box.makeEmpty().expandByPoint(a).expandByPoint(b).expandByPoint(c).intersectsBox(room)) continue;
    const out = b.clone().sub(a).cross(c.clone().sub(a));
    if (out.length() === 0) continue;
    let corners = [a.clone(), b.clone(), c.clone()];
    if (!room.containsBox(box)) for (const axis of [0, 1, 2]) corners = clipped(clipped(corners, axis, room.min.getComponent(axis), 1), axis, room.max.getComponent(axis), -1);
    if (corners.length < 3) continue;
    const mm2 = corners.slice(2).reduce((sum, corner, i) => sum + corners[i + 1]!.clone().sub(corners[0]!).cross(corner.clone().sub(corners[0]!)).length() / 2, 0);
    polygons.push({ corners, out: out.normalize(), mm2 });
  }
  const apartMm = Math.max(FINEST_MM, Math.sqrt(polygons.reduce((sum, { mm2 }) => sum + mm2, 0) / (MOST_SAMPLES / 2)));
  const every = Math.ceil((polygons.length * 4) / MOST_SAMPLES);
  const samples: Sample[] = [];
  let [left, count] = [apartMm ** 2 / 2, 0];
  for (const [i, { corners, out, mm2 }] of polygons.entries()) {
    if (i % 256 === 0) yield;
    const add = (at: Vector3, own: number) => void ((!place || at.distanceTo(place.at) <= place.mm) && samples.push({ at, out, mm2: own }));
    const middle = corners.reduce((sum, corner) => sum.add(corner), new Vector3()).divideScalar(corners.length);
    if (i % every === 0) {
      // A hair inside of the face: on its edge, it would belong to two.
      const inside = (at: Vector3) => at.lerp(middle, Math.min(0.1, 0.01 / Math.max(1e-6, at.distanceTo(middle))));
      for (const [k, corner] of corners.entries()) {
        const next = corners[(k + 1) % corners.length]!;
        const steps = Math.min(200, Math.ceil(corner.distanceTo(next) / apartMm));
        for (let step = 0; step < steps; step++) add(inside(corner.clone().lerp(next, step / steps)), 0);
      }
      add(middle, 0);
    }
    for (left -= mm2; left < 0; left += apartMm ** 2) {
      count++;
      // Somewhere in the triangle, of those that make the polygon, that this much of its area ends in.
      let rest = ((count * 0.3819660113) % 1) * mm2;
      const own = corners.slice(2).findIndex((corner, k) => (rest -= corners[k + 1]!.clone().sub(corners[0]!).cross(corner.clone().sub(corners[0]!)).length() / 2) <= 0);
      const [p, q] = [corners[Math.max(0, own) + 1]!, corners[Math.max(0, own) + 2]!];
      let [u, v] = [(count * 0.7548776662) % 1, (count * 0.569840291) % 1];
      if (u + v > 1) [u, v] = [1 - u, 1 - v];
      add(corners[0]!.clone().multiplyScalar(1 - u - v).addScaledVector(p, u).addScaledVector(q, v), apartMm ** 2);
    }
  }
  return samples;
}

/** The samples of each part that may be the nearest to the other, or in front of it. */
function* samplesNear(solids: [Solid, Solid], place: Place, reachMm: number): Generator<void, [Sample[], Sample[]], void> {
  // Nothing that is farther than this from the other part is the nearest to it.
  let mostMm = Infinity;
  const at = new Vector3();
  const { points } = solids[0];
  const every = Math.ceil(points.length / 3 / 200);
  for (let p = 0; p < points.length; p += 3 * every) {
    mostMm = Math.min(mostMm, distanceTo(solids[1], at.fromArray(points, p), mostMm));
    if (p % 30 === 0) yield;
  }
  const roomOf = (other: Solid) => {
    const room = other.box.clone().expandByScalar(Math.max(reachMm, place ? place.mm * 2 : mostMm) + FINEST_MM);
    return place ? room.intersect(new Box3().setFromCenterAndSize(place.at, new Vector3().setScalar(2 * place.mm))) : room;
  };
  return [yield* samplesIn(solids[0], roomOf(solids[1]), place), yield* samplesIn(solids[1], roomOf(solids[0]), place)];
}

/** To the surface of a part, up to `withinMm`: beyond it, `Infinity`. */
function distanceTo(solid: Solid, from: Vector3, withinMm: number, to?: Vector3): number {
  let nearest = Infinity;
  const on = new Vector3();
  for (const grid of gridsOf(solid)) {
    const own = grid.distance(from, Math.min(withinMm, nearest), on);
    if (own >= nearest) continue;
    nearest = own;
    to?.copy(on);
  }
  return nearest;
}

const ASKEW = new Vector3(0.4127, 0.2871, 0.8643).normalize();
const FAR_MM = 1e5;
/** One ray up to the first face, which most of the points outside leave from behind: `isInside` takes two or three, through all of the part. */
const mayBeIn = (solid: Solid, at: Vector3): boolean => gridsOf(solid).some((grid) => grid.crossings(at, ASKEW, FAR_MM, true)[0]?.out);

function* overlapOf(solids: [Solid, Solid], samples: [Sample[], Sample[]]): Generator<void, PairReading['overlap'], void> {
  let deepest: PairReading['overlap'] = null;
  for (const i of [0, 1] as const) {
    const other = solids[1 - i as 0 | 1];
    let count = 0;
    for (const { at } of samples[i]) {
      if (!other.box.containsPoint(at)) continue;
      if (++count % 32 === 0) yield;
      if (!mayBeIn(other, at) || !isInside(other, at)) continue;
      const own = distanceTo(other, at, Infinity);
      // Parts that lie against each other are not in each other.
      if (own > 1e-3 && own > (deepest?.mm ?? 0)) deepest = { mm: own, at };
    }
  }
  return deepest;
}

function* apartOf(solids: [Solid, Solid], samples: [Sample[], Sample[]], place: Place): Generator<void, PairReading['apart'], void> {
  if (samples.some((own) => own.length === 0)) return null;
  let best = { mm: Infinity, ends: [new Vector3(), new Vector3()] as [Vector3, Vector3] };
  const counts = (at: Vector3) => !place || at.distanceTo(place.at) <= place.mm;
  const on = new Vector3();
  for (const i of [0, 1] as const) {
    let count = 0;
    for (const { at } of samples[i]) {
      if (++count % 32 === 0) yield;
      const own = distanceTo(solids[1 - i as 0 | 1], at, best.mm, on);
      if (own >= best.mm || !counts(on)) continue;
      best = { mm: own, ends: i === 0 ? [at.clone(), on.clone()] : [on.clone(), at.clone()] };
    }
  }
  // From there to and fro between the two: between round sides, the nearest points are no samples.
  for (let round = 0; round < 60; round++) {
    const i = (round % 2) as 0 | 1;
    const own = distanceTo(solids[i], best.ends[1 - i as 0 | 1], best.mm, on);
    if (own < best.mm && counts(on)) [best.mm, best.ends[i]] = [own, on.clone()];
  }
  return best.mm < Infinity ? best : null;
}

/** From a point to where a ray comes into a part: under 0 when the point is in it, and came in behind. Null when there is nothing within `farMm`. */
function gapAhead(solid: Solid, from: Vector3, way: Vector3, farMm: number): { mm: number; facing: number } | null {
  const start = from.clone().addScaledVector(way, -REACH_MM);
  let nearest: { mm: number; facing: number } | null = null;
  for (const grid of gridsOf(solid)) {
    const crossings = grid.crossings(start, way, REACH_MM + farMm);
    const behind = crossings.filter(({ atM }) => atM <= REACH_MM + 1e-6).at(-1);
    const entry = behind && !behind.out ? behind : crossings.find(({ atM, out }) => !out && atM > REACH_MM + 1e-6);
    if (entry && (!nearest || entry.atM - REACH_MM < nearest.mm)) nearest = { mm: entry.atM - REACH_MM, facing: -grid.normalOf(entry.face, new Vector3()).dot(way) };
  }
  return nearest;
}

/** Two ways that are that near are one. */
const SAME_WAY = Math.cos((10 * Math.PI) / 180);
const OPPOSED = Math.cos(Math.PI / 6);
const MOST_AXES = 16;

/** The ways in which faces of the two parts are in front of each other: those with the most of it first. */
function* axesOf(solids: [Solid, Solid], samples: [Sample[], Sample[]]): Generator<void, Vector3[], void> {
  const axes: { sum: Vector3; way: Vector3; weight: number }[] = [];
  for (const i of [0, 1] as const) {
    const every = Math.ceil(samples[i].length / 1500);
    for (let k = 0; k < samples[i].length; k += every) {
      if (k % (every * 32) === 0) yield;
      const { at, out, mm2 } = samples[i][k]!;
      const ahead = gapAhead(solids[1 - i as 0 | 1], at, out, REACH_MM);
      if (!ahead || ahead.facing < OPPOSED) continue;
      const weight = mm2 + 0.01;
      const known = axes.find(({ way }) => Math.abs(way.dot(out)) > SAME_WAY);
      if (!known) axes.push({ sum: out.clone().multiplyScalar(weight), way: out.clone(), weight });
      else {
        known.sum.addScaledVector(out, Math.sign(known.way.dot(out)) * weight);
        known.way.copy(known.sum).normalize();
        known.weight += weight;
      }
    }
  }
  return axes.sort((a, b) => b.weight - a.weight).slice(0, MOST_AXES).map(({ way }) => way);
}

type Move = { mm: number; /** On each part, where they meet first. */ ends: [Vector3, Vector3] };

/** How far the first part can go one way before it meets the second, once it was moved by `offset`. */
function* travel(solids: [Solid, Solid], samples: [Sample[], Sample[]], axis: Vector3, offset: Vector3): Generator<void, Move | null, void> {
  let best: Move | null = null;
  const from = new Vector3();
  for (const i of [0, 1] as const) {
    const way = i === 0 ? axis : axis.clone().negate();
    let count = 0;
    for (const { at, out } of samples[i]) {
      // What goes along the face does not stop it.
      if (out.dot(way) < 0.1) continue;
      if (++count % 32 === 0) yield;
      const ahead = gapAhead(solids[1 - i as 0 | 1], from.copy(at).addScaledVector(offset, i === 0 ? 1 : -1), way, Math.min(REACH_MM, best?.mm ?? Infinity));
      if (!ahead || ahead.mm >= (best?.mm ?? Infinity)) continue;
      // Where that is in the model as it was drawn.
      const met = from.clone().addScaledVector(way, ahead.mm).addScaledVector(offset, i === 0 ? 0 : 1);
      best = { mm: ahead.mm, ends: i === 0 ? [at, met] : [met.sub(offset), at] };
    }
  }
  return best;
}

/** Of each part, to put one in the middle of the other. */
const FEW_SAMPLES = 800;
/** The tightest ways are measured again with all of the samples. */
const AGAIN = 4;
const CENTERED_MM = 0.002;

type Held = { mm: number; axis: Vector3; to: Move; fro: Move };

function* gapOf(solids: [Solid, Solid], samples: [Sample[], Sample[]]): Generator<void, PairReading['gap'], void> {
  const offset = new Vector3();
  const few = samples.map((own) => own.filter((_, i) => i % Math.ceil(own.length / FEW_SAMPLES) === 0)) as [Sample[], Sample[]];
  function* measured(axes: Vector3[], with_: [Sample[], Sample[]]): Generator<void, { held: Held[]; free: Omit<Held, 'fro'>[] }, void> {
    const [held, free]: [Held[], Omit<Held, 'fro'>[]] = [[], []];
    for (const axis of axes) {
      const back = axis.clone().negate();
      const [to, fro] = [yield* travel(solids, with_, axis, offset), yield* travel(solids, with_, back, offset)];
      if (to && fro) held.push({ mm: (to.mm + fro.mm) / 2, axis, to, fro });
      else if (to) free.push({ mm: to.mm, axis, to });
      else if (fro) free.push({ mm: fro.mm, axis: back, to: fro });
    }
    return { held: held.sort((a, b) => a.mm - b.mm), free: free.sort((a, b) => a.mm - b.mm) };
  }

  const axes = yield* axesOf(solids, samples);
  let found = yield* measured(axes, few);
  // A pin that rests on one side of its hole can hardly go across: it is measured from the middle.
  for (let round = 0; round < 8 && found.held.length > 0; round++) {
    const aside = ({ to, fro }: Held) => (to.mm - fro.mm) / 2;
    const farthest = found.held.reduce((a, b) => (Math.abs(aside(b)) > Math.abs(aside(a)) ? b : a));
    if (Math.abs(aside(farthest)) < CENTERED_MM) break;
    offset.addScaledVector(farthest.axis, aside(farthest));
    found = yield* measured(axes, few);
  }
  const ways = found.held.length > 0 ? found.held : found.free;
  const { held, free } = yield* measured(ways.slice(0, AGAIN).map(({ axis }) => axis), samples);
  const facing = (axis: Vector3): [Vector3[], Vector3[]] => samples.map((own) => own.filter(({ out, mm2 }) => mm2 > 0 && Math.abs(out.dot(axis)) > 0.5).map(({ at }) => at)) as [Vector3[], Vector3[]];
  const [two, one] = [held[0], free[0]];
  if (two) {
    const { mm, axis, to, fro } = two;
    // The one whose sides that look outwards are the farthest apart is inside.
    const inner = to.ends[0].clone().sub(fro.ends[0]).dot(axis) > 0 ? 0 : 1;
    return { mm, axis, inner, at: to.ends, facing: facing(axis) };
  }
  return one ? { mm: one.mm, axis: one.axis, inner: 0, at: one.to.ends, facing: facing(one.axis) } : null;
}

export type Answer = 'overlap' | 'too-tight' | 'good' | 'too-loose' | 'out-of-reach' | 'unchecked';
export type FitAnswer = {
  id: string;
  kind: Fit['kind'];
  partIds: [string, string];
  answer: Answer;
  /** On each side; for a `touch`, between the two. Null when it was not measured. */
  gapMm: number | null;
  overlapMm: number;
  /** For this printer. */
  wantedMm: { from: number; aim: number; to: number } | null;
  atMm: Vec3 | null;
  /** Null when it is good. */
  notice: Notice | null;
  /** For what is printed in place. */
  fuses: Notice | null;
};

const vec = (at: Vector3): Vec3 => at.toArray().map((value) => round(value, 2)) as Vec3;

const namesOf = ({ sides }: Pick<PairLook, 'sides'>): string => sides.map(({ part: { name } }) => `“${name}”`).join(' and ');

/** For parts that the file says nothing of. What is bought may cut its way in: all of these are told at once. */
export function overlapsOf(looks: PairLook[]): Notice[] {
  const deepest = (some: PairLook[]) => some.filter(({ overlap }) => overlap && overlap.mm > TOUCH_MM).sort((a, b) => b.overlap!.mm - a.overlap!.mm);
  const withBought = (one: PairLook) => one.sides.some(({ bought }) => bought);
  const notice = (all: PairLook[], level: 'error' | 'warn', more: string): Notice => {
    const [worst] = all as [PairLook];
    const places = all.map(({ sides, overlap }) => ({ sides, atMm: vec(overlap!.at) }));
    return {
      code: 'overlap', level, partIds: [...new Set(looks.flatMap((one) => (all.includes(one) ? one.sides.map(({ part }) => part.id) : [])))], atMm: places[0]!.atMm,
      message: `${namesOf(worst)} are ${mm(worst.overlap!.mm)} into each other${more}.`,
      fix: `Take ${mm(worst.overlap!.mm)} off one of them there, or move it. If one goes into the other, say how in \`fits\` of assembly.json.`,
      evidence: [mesh('Into each other', worst.overlap!.mm), usual('Left alone up to', TOUCH_MM), ...(all.length > 1 ? [{ name: 'Pairs', value: all.length, from: 'mesh' } as const] : [])],
      marks: places.flatMap(({ sides, atMm }) => sides.map(({ part }) => ({ partId: part.id, atMm }))),
    };
  };
  const printed = deepest(looks.filter((one) => !withBought(one))).map((one) => notice([one], 'error', ''));
  const screws = deepest(looks.filter(withBought));
  if (screws.length === 0) return printed;
  const others = screws.slice(1);
  const so = others.length > 0 ? `, and so ${others.length === 1 ? 'is another pair' : `are ${others.length} other pairs`} with a bought part: ${others.map(namesOf).join(', ')}` : '';
  return [...printed, notice(screws, 'warn', `${so}. This is right for a screw that cuts its own thread, and for nothing else`)];
}

/** Says what a reading means for this printer. Takes no time: `errors` may change while one types. */
export function judgeFit(reading: PairReading, fit: Pick<Fit, 'id' | 'kind' | 'printedInPlace'>, errors: PrinterErrors, layerMm: number): FitAnswer {
  const { sides, broken, overlap, apart, gap } = reading;
  const [a, b] = sides;
  const { kind } = fit;
  const names = [a, b].map(({ part: { name } }) => `“${name}”`) as [string, string];
  const marks = (ends: [Vector3, Vector3], points?: [Vector3[], Vector3[]]): Mark[] =>
    sides.map(({ part }, i) => ({ partId: part.id, atMm: vec(ends[i]!), ...(points && { points: thinned(points[i]!).flatMap(vec) }) }));
  const notice = (code: Code, level: Notice['level'], ends: [Vector3, Vector3] | null, text: Pick<Notice, 'message' | 'fix'>, evidence: Evidence[], points?: [Vector3[], Vector3[]]): Notice => ({
    code, level, partIds: [a.part.id, b.part.id], ...(ends && { atMm: vec(ends[0]) }), ...text, evidence, marks: ends ? marks(ends, points) : [],
  });
  const base = { id: fit.id, kind, partIds: [a.part.id, b.part.id] as [string, string], gapMm: null, overlapMm: overlap ? round(overlap.mm, 3) : 0, wantedMm: null, atMm: null, notice: null, fuses: null };

  if (broken.length > 0) {
    const which = broken.map(({ name }) => `“${name}”`).join(' and ');
    return {
      ...base, answer: 'unchecked',
      notice: notice('unchecked-fit', 'unchecked', null, { message: `The ${kind} fit of ${names[0]} and ${names[1]} was not checked: the mesh of ${which} has no inside.`, fix: 'Mend the mesh first.' }, []),
    };
  }
  const fuses = fit.printedInPlace && apart && !overlap && apart.mm < FUSES_MM - HAIR_MM
    ? notice('may-fuse', 'warn', apart.ends, {
        message: `${names[0]} and ${names[1]} are printed in place, ${mm(apart.mm)} apart where they are the nearest: they may come out as one.`,
        fix: `Leave ${FUSES_MM} mm between them all around.`,
      }, [mesh('Apart', apart.mm), usual('Stays apart from', FUSES_MM)])
    : null;
  if (overlap && overlap.mm > TOUCH_MM) {
    const aim = kind === 'touch' ? '' : `, and leave ${LIMITS_MM[kind].aim} mm on each side for a ${kind} fit`;
    return {
      ...base, answer: 'overlap', atMm: vec(overlap.at), fuses,
      notice: notice('overlap', 'error', [overlap.at, overlap.at], { message: `${names[0]} and ${names[1]} are ${mm(overlap.mm)} into each other.`, fix: `Take ${mm(overlap.mm)} off one of them there, or move it${aim}.` }, [
        mesh('Into each other', overlap.mm), usual('Left alone up to', TOUCH_MM),
      ]),
    };
  }
  if (kind === 'touch') {
    if (apart && apart.mm <= TOUCH_MM) return { ...base, answer: 'good', gapMm: round(apart.mm, 3), atMm: vec(apart.ends[0]), fuses };
    return {
      ...base, answer: 'out-of-reach', gapMm: apart && round(apart.mm, 3), atMm: apart && vec(apart.ends[0]), fuses,
      notice: apart
        ? notice('out-of-reach', 'error', apart.ends, { message: `${names[0]} does not reach ${names[1]}: it is ${mm(apart.mm)} short.`, fix: `Bring them together there: ${mm(apart.mm)} longer, or nearer.` }, [
            mesh('Apart', apart.mm), usual('Touches up to', TOUCH_MM),
          ])
        : notice('out-of-reach', 'error', null, { message: `${names[0]} and ${names[1]} should touch, but one of them is not within ${PLACE_MM} mm of the place that was given.`, fix: 'Look at `atM` of this fit, in meters in the assembled model, and at where the parts are.' }, []),
    };
  }
  if (!gap) {
    return {
      ...base, answer: 'out-of-reach', atMm: apart && vec(apart.ends[0]), fuses,
      notice: notice('out-of-reach', 'error', apart?.ends ?? null, {
        message: `${names[0]} and ${names[1]} should go into each other, and nothing of one is in front of the other within ${REACH_MM} mm.`,
        fix: 'Look at where they are in the assembled model, and at their sizes.',
      }, apart ? [mesh('Apart', apart.mm)] : []),
    };
  }

  const [inner, outer] = [sides[gap.inner], sides[1 - gap.inner as 0 | 1]];
  const upright = (side: PairSide) => !side.bought && Math.abs(side.up.dot(gap.axis)) > Math.SQRT1_2;
  const inLayers = [inner, outer].some(upright);
  // What was measured is across the plate, and says nothing of heights. What is bought has the size of its mesh.
  const errorOf = (side: PairSide, which: 'outsideMm' | 'holeMm') => (side.bought ? 0 : (upright(side) ? DEFAULT_ERRORS : errors)[which]);
  const usualRoom = DEFAULT_ERRORS.outsideMm - DEFAULT_ERRORS.holeMm;
  const more = (errorOf(inner, 'outsideMm') - errorOf(outer, 'holeMm') - usualRoom) / 2;
  const limits = LIMITS_MM[kind];
  const wantedMm = { from: round(limits.from + more, 3), aim: round(limits.aim + more, 3), to: round(limits.to + more, 3) };
  const answer = gap.mm < wantedMm.from - HAIR_MM ? 'too-tight' : gap.mm > wantedMm.to + HAIR_MM ? 'too-loose' : 'good';
  const found = { ...base, answer, gapMm: round(gap.mm, 3), wantedMm, atMm: vec(gap.at[0]), fuses } satisfies FitAnswer;
  if (answer === 'good') return found;

  const offMm = Math.abs(wantedMm.aim - gap.mm) * 2;
  const [inside, outside] = [`“${inner.part.name}”`, `“${outer.part.name}”`];
  const range = `${round(gap.mm, 2)} mm on each side, where ${wantedMm.from} to ${wantedMm.to} mm are wanted`;
  const measured = [...(inner.bought || upright(inner) ? [] : [{ name: 'Outsides come out', value: round(errors.outsideMm, 2), unit: 'mm', from: errors.from.outside }]), ...(outer.bought || upright(outer) ? [] : [{ name: 'Holes come out', value: round(errors.holeMm, 2), unit: 'mm', from: errors.from.hole }])] satisfies Evidence[];
  const unsure = measured.some(({ from }) => from === 'default') ? ' These limits are usual values, not measured on your printer.' : '';
  const steps = inLayers ? ` This gap is along the height of the print: it comes out in steps of one layer (${layerMm} mm).` : '';
  return {
    ...found,
    notice: notice(answer, 'warn', gap.at, {
      message: `${inside} is ${answer === 'too-tight' ? 'too tight' : 'too loose'} in ${outside} for a ${kind} fit: ${range}.${steps}${unsure}`,
      fix: answer === 'too-tight' ? `Make the opening ${mm(offMm, 2)} wider, or what goes into it ${mm(offMm, 2)} narrower.` : `Make the opening ${mm(offMm, 2)} narrower, or what goes into it ${mm(offMm, 2)} wider.`,
    }, [
      mesh('Gap on each side', gap.mm, 'mm', 2),
      usual('Wanted from', wantedMm.from),
      usual('Wanted to', wantedMm.to),
      ...measured,
    ], gap.facing),
  };
}

/** As many as show where it is. */
const thinned = <T>(all: T[], most = 400): T[] => all.filter((_, i) => i % Math.ceil(all.length / most) === 0);
