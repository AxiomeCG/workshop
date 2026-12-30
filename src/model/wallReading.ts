/**
 * What the meshes of a model say about the light of its lamps, whatever the plastic is: where it lands, how thick the walls
 * are there, and where what they throw back goes. It is read once; `lighting.ts` then makes light of it.
 */

import { Vector3, type BufferGeometry } from 'three';
import { TessellateModifier } from 'three/examples/jsm/modifiers/TessellateModifier.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Light, Manifest } from './assemblySchema';
import { aimOf, AWAY, carrierOf, FAR_M, firstMet, follow, SKIN_M, wayOut, type Solid, type Walks } from './bounces';
import { isTranslucent } from './filaments';
import type { Assembly } from './loadAssembly';
import { RayGrid } from './rayGrid';

/** A flat face has no point in its middle, and brightness needs some: with edges of this length, or longer ones for a large model, so that all its walls have about this many points. */
const FINE_M = 0.008;
const POINTS = 16000;
/** Of a mesh with edges of 1 m at most, on 1 m². */
const POINTS_PER_M2 = 2.3;
/** Where the light changes at once, as over what stands right behind a wall, its triangles are cut again: by how much from one end of an edge to the other, as a share of the most light. */
const STEP = 0.12;
/** Down to this share of the longest edge there may be. It ends by itself long before this many times. */
const SHORT = 1 / 12;
const CUTS = 16;
/** On an edge, a ray does not know which side of it it runs on: each point is read a little inside its faces, as a share of the way to their middle. */
const INSIDE = 0.2;
/** The ways to the side that are tried at an edge, half way between straight ahead and flat, and how far. */
const ASIDE = 8;
const ASIDE_M = 0.01;
/** Where a wall is cut finer is judged with a plastic that lets half of the light through each millimeter. */
const HALF = 0.5;

/** The ways to look from a spot behind a wall, where light that was turned comes from: as much of it from each. */
export const LOOKS = 32;
/** Turned by this much of a turn from one to the next, they are nowhere close to each other. */
const EVENLY = 0.6180339887;
/** How far these spots are from each other, as a share of the longest edge there may be: that light changes slowly. */
const SPOTS = 1;

type Mesh = { positions: number[]; normals: number[]; index: number[] };
/** A part that lets light through. What is given for each point is of the wall under it. */
export type Wall = Mesh & {
  solid: Solid;
  /** The area it stands for, and that of the same place behind the wall. On a round wall, the inside is smaller, and the light spreads on its way out. */
  areaM2: Float64Array;
  behindM2: Float64Array;
  /** Infinite where the mesh has a hole. */
  wallMm: number[];
  /** Whether the light that leaves it goes away. In front of something else, even clear, it is not out yet. */
  free: boolean[];
  /** At the edge of a box, light comes from the side: it is that of the places next to it, and is not counted twice. */
  edge: boolean[];
  /**
   * By lamp: how much of its light lands right behind it with nothing in the way, in lux for one lumen, and whether the wall
   * is around the lamp. This is how bright each point is, not how much light there is: next to a lamp, a sum of the points is
   * far off.
   */
  landed: number[][];
  around: boolean[][];
  /** Just behind the wall, the way to there from its face, and the other part that is there when it lies against this one. */
  behindAt: number[];
  behindWay: number[];
  against: (Solid | undefined)[];
  /** By lamp, `LOOKS` for each spot behind the wall: the places of `Walks` that are seen from there. */
  sees: Int32Array[];
  /** The spots around each point, and how much each counts: those of point `i` are from `starts[i]` to `starts[i + 1]`. */
  spots: { starts: Int32Array; items: Int32Array; weights: Float32Array };
};

export type Reading = {
  lights: Light[];
  walls: Wall[];
  /** By lamp. */
  walks: Walks[];
  /** Of the walls around the lamps that light comes out through, in millimeters. Null when there are none. */
  wallsMm: { thin: number; usual: number; thick: number } | null;
};

const cache = new WeakMap<Assembly['geometries'], Reading>();
/** The page draws a frame and takes a click between two slices of work. */
const SLICE_MS = 10;
/** The points that are read before the time is looked at. */
const AT_ONCE = 64;

/**
 * Null for a model without a lamp. A large mesh takes a few seconds, in slices that leave the page alive: null too when
 * `stopped` says that nobody waits for it any more. What was read is kept.
 */
export async function readWalls({ manifest, geometries }: Pick<Assembly, 'manifest' | 'geometries'>, stopped = () => false): Promise<Reading | null> {
  const { lights } = manifest;
  if (!lights) return null;
  if (!cache.has(geometries)) {
    const reading = await inSlices(read(manifest, geometries, lights), stopped);
    if (!reading) return null;
    cache.set(geometries, reading);
  }
  return cache.get(geometries)!;
}

/** Does some long work without holding the page up. Null when it was stopped. */
export async function inSlices<T>(work: Generator<void, T, void>, stopped: () => boolean): Promise<T | null> {
  let sinceMs = performance.now();
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
    if (performance.now() - sinceMs <= SLICE_MS) continue;
    await new Promise((resume) => setTimeout(resume));
    if (stopped()) return null;
    sinceMs = performance.now();
  }
}

function* read({ parts, materials }: Manifest, geometries: Assembly['geometries'], lights: Light[]): Generator<void, Reading, void> {
  const solids: Solid[] = [];
  for (const { id, materialId } of parts) {
    solids.push({ id, material: materials[materialId]!, grid: new RayGrid(geometries.get(id)!) });
    yield;
  }
  const clear = solids.filter(({ material }) => isTranslucent(material));
  const edgeM = Math.max(FINE_M, Math.sqrt((POINTS_PER_M2 * clear.reduce((sum, { grid }) => sum + grid.areaM2, 0)) / POINTS));
  const walls: Wall[] = [];
  for (const solid of clear) walls.push(yield* readWall(solid, solids, lights, finer(geometries.get(solid.id)!, edgeM), edgeM));
  const walks: Walks[] = [];
  for (const light of lights) walks.push(yield* follow(light, solids));
  for (const wall of walls) yield* lookAround(wall, solids, walks, edgeM * SPOTS);
  const seen = walls.flatMap(({ areaM2, wallMm, free, edge, around }) => wallMm.flatMap((value, i) => (free[i] && !edge[i] && around.some((one) => one[i]) ? [{ value, weight: areaM2[i]! }] : [])));
  const [thin, usual, thick] = under(seen, 0.05, 0.5, 0.95) as [number, number, number];
  return {
    lights, walls, walks,
    wallsMm: seen.length > 0 ? { thin, usual, thick } : null,
  };
}

const between = new Vector3();

/** Whether nothing is between two points. What light does after a first wall is told by the walks. */
function isClear(from: Vector3, to: Vector3, solids: Solid[], shines?: string): boolean {
  const farM = between.subVectors(to, from).length() - SKIN_M;
  between.normalize();
  // What carries a lamp does not stand in its light.
  return farM <= 0 || solids.every(({ id, grid }) => id === shines || grid.crossings(from, between, farM, true).length === 0);
}

/** Looks around from behind a wall. Most of what lights a place that does not see the lamp comes from there. */
function* lookAround(wall: Wall, solids: Solid[], walks: Walks[], apartM: number): Generator<void, void, void> {
  const { wallMm, behindAt, behindWay, against } = wall;
  const [behind, inwards, facing, place] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  const spots: { at: Vector3; way: Vector3 }[] = [];
  const sees: number[][] = walks.map(() => []);
  /** One for each cell and each way the wall looks there. They are found again by larger cells, as wide as a spot counts. */
  const known = new Set<number>();
  const reachM = 2 * apartM;
  const inReach = new Map<number, number[]>();
  /** Of the points where another part lies against the wall, by what is seen there. */
  const touching = new Map<string, number>();
  const spotOf = new Int32Array(wallMm.length).fill(-1);
  const cellOf = ({ x, y, z }: Vector3, sizeM: number, dx = 0, dy = 0, dz = 0) => ((Math.floor(x / sizeM) + dx + 4096) * 8192 + Math.floor(y / sizeM) + dy + 4096) * 8192 + Math.floor(z / sizeM) + dz + 4096;

  for (let i = 0; i < wallMm.length; i++) {
    if (i % AT_ONCE === 0) yield;
    if (wallMm[i] === Infinity) continue;
    behind.fromArray(behindAt, i * 3);
    inwards.fromArray(behindWay, i * 3);
    const other = against[i];
    if (other) {
      if (!isTranslucent(other.material)) continue;
      // All that comes here is what comes out of that face.
      facing.copy(inwards).negate();
      place.copy(behind).addScaledVector(facing, 2 * SKIN_M);
      const from = walks.map(({ placeAt }) => placeAt(other, place, facing));
      const key = from.join();
      if (!touching.has(key)) {
        touching.set(key, spots.length);
        spots.push({ at: behind.clone(), way: inwards.clone() });
        from.forEach((one, k) => sees[k]!.push(...Array<number>(LOOKS).fill(one)));
      }
      spotOf[i] = touching.get(key)!;
      continue;
    }
    const key = cellOf(behind, apartM) * 27 + Math.round(inwards.x) * 9 + Math.round(inwards.y) * 3 + Math.round(inwards.z);
    if (known.has(key)) continue;
    known.add(key);
    const cell = cellOf(behind, reachM);
    if (!inReach.has(cell)) inReach.set(cell, []);
    inReach.get(cell)!.push(spots.length);
    spots.push({ at: behind.clone(), way: inwards.clone() });
    for (let look = 0; look < LOOKS; look++) {
      const way = wayOut((look + 0.5) / LOOKS, (look * EVENLY) % 1, inwards);
      const met = firstMet(behind, way, solids);
      if (met) {
        met.solid.grid.normalOf(met.face, facing);
        if (facing.dot(way) > 0) facing.negate();
        place.copy(behind).addScaledVector(way, met.atM).addScaledVector(facing, SKIN_M);
      }
      walks.forEach(({ placeAt }, k) => sees[k]!.push(met ? placeAt(met.solid, place, facing) : AWAY));
    }
  }

  /** Of a cell and those next to it. */
  const near = new Map<number, number[]>();
  const [starts, items, weights]: [Int32Array, number[], number[]] = [new Int32Array(wallMm.length + 1), [], []];
  for (let i = 0; i < wallMm.length; i++) {
    if (i % AT_ONCE === 0) yield;
    if (spotOf[i]! >= 0) {
      items.push(spotOf[i]!);
      weights.push(1);
    } else if (wallMm[i]! < Infinity && !against[i]) {
      behind.fromArray(behindAt, i * 3);
      inwards.fromArray(behindWay, i * 3);
      let sum = 0;
      const cell = cellOf(behind, reachM);
      if (!near.has(cell)) near.set(cell, Array.from({ length: 27 }, (_, n) => inReach.get(cellOf(behind, reachM, (n % 3) - 1, (Math.floor(n / 3) % 3) - 1, Math.floor(n / 9) - 1)) ?? []).flat());
      for (const spot of near.get(cell)!) {
        const { at, way } = spots[spot]!;
        // Nothing jumps from one point to the next: a spot counts less and less, down to nothing.
        const weight = Math.max(0, 1 - at.distanceTo(behind) / reachM) ** 2 * Math.max(0, way.dot(inwards)) ** 4;
        if (weight === 0) continue;
        items.push(spot);
        weights.push(weight);
        sum += weight;
      }
      for (let k = starts[i]!; k < items.length; k++) weights[k]! /= sum;
    }
    starts[i + 1] = items.length;
  }
  wall.sees = sees.map((one) => Int32Array.from(one));
  wall.spots = { starts, items: Int32Array.from(items), weights: Float32Array.from(weights) };
}

/** Goes over the points of a part: through the wall behind each one, and from there to the lamps. */
function* readWall(solid: Solid, solids: Solid[], lights: Light[], mesh: Mesh, edgeM: number): Generator<void, Wall, void> {
  const { grid } = solid;
  const wall: Wall = { solid, ...mesh, areaM2: new Float64Array(), behindM2: new Float64Array(), wallMm: [], free: [], edge: [], landed: lights.map(() => []), around: lights.map(() => []), behindAt: [], behindWay: [], against: [], sees: [], spots: { starts: new Int32Array(), items: new Int32Array(), weights: new Float32Array() } };
  const { positions, normals, wallMm, free, edge, landed, around, behindAt, behindWay, against } = wall;
  const lamps = lights.map((light) => ({ at: new Vector3(...light.positionM), aim: aimOf(light), partId: carrierOf(light, solids) }));
  const [at, inwards, outwards, aside, behind, middle, toLamp] = [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3()];

  /** Goes on behind a wall that is this thick, on the way of `inwards`. Whether there is any light there. */
  const lookBehind = (i: number, thickM: number): boolean => {
    wallMm[i] = (thickM + SKIN_M) * 1000;
    behind.copy(at).addScaledVector(inwards, thickM + SKIN_M).toArray(behindAt, i * 3);
    inwards.toArray(behindWay, i * 3);
    // The other side of the space behind the wall. Without one, the wall is not around anything.
    let acrossM = Infinity;
    against[i] = undefined;
    for (const solid of solids) {
      const { material, grid } = solid;
      const clear = isTranslucent(material);
      const met = grid.crossings(behind, inwards, FAR_M, clear);
      // A part that is modeled inside out has an even number of faces ahead.
      if (met[0]?.out && met.length % 2 === 1) against[i] = solid;
      // Inside something opaque that the wall stands on, there is no space.
      if (!clear && against[i] === solid) return false;
      acrossM = Math.min(acrossM, met[0]?.atM ?? Infinity);
    }
    if (acrossM < Infinity) middle.copy(behind).addScaledVector(inwards, acrossM / 2);
    lamps.forEach(({ at: lamp, aim, partId }, k) => {
      around[k]![i] = acrossM < Infinity && isClear(lamp, middle, solids, partId);
      const awayM = toLamp.subVectors(lamp, behind).length();
      const slant = toLamp.dot(inwards) / awayM;
      if (slant <= 0 || !isClear(lamp, behind, solids, partId)) return;
      // The same all around, or as an LED on its board does: most straight ahead, and nothing behind.
      const given = aim ? Math.max(0, -toLamp.dot(aim) / awayM) / Math.PI : 1 / (4 * Math.PI);
      landed[k]![i] = (given * slant) / (awayM * awayM);
    });
    return lamps.some((_, k) => around[k]![i] || landed[k]![i]! > 0);
  };

  /** Straight behind an edge is the next wall, from one end to the other. The light there has come the short way, from the side. */
  const lookAside = (i: number): boolean => {
    let thickM = ASIDE_M;
    for (let turn = 0; turn < ASIDE; turn++) {
      const way = wayOut(0.5, turn / ASIDE, outwards).negate();
      const [end] = grid.crossings(at, way, thickM, true);
      if (!end?.out) continue;
      behind.copy(at).addScaledVector(way, end.atM + SKIN_M);
      if (!lamps.some(({ at: lamp, partId }) => isClear(lamp, behind, solids, partId))) continue;
      thickM = end.atM;
      aside.copy(way);
    }
    if (thickM === ASIDE_M) return false;
    inwards.copy(aside);
    return lookBehind(i, thickM);
  };

  const readPoint = (i: number, places: Float64Array) => {
    outwards.fromArray(normals, i * 3);
    inwards.copy(outwards).negate();
    at.fromArray(places, i * 3).addScaledVector(inwards, SKIN_M);
    // In a coarse mesh, the point is deeper in the wall than its skin.
    const [face] = grid.crossings(at, outwards, FAR_M, true);
    middle.copy(at).addScaledVector(outwards, (face?.out ? face.atM : SKIN_M) + SKIN_M);
    free[i] = solids.every((one) => one.grid.crossings(middle, outwards, FAR_M, true).length === 0);
    wallMm[i] = Infinity;
    for (let axis = 0; axis < 3; axis++) behindAt[i * 3 + axis] = behindWay[i * 3 + axis] = 0;
    lamps.forEach((_, k) => {
      landed[k]![i] = 0;
      around[k]![i] = false;
    });
    const [end] = grid.crossings(at, inwards, FAR_M, true);
    const lit = end?.out === true && lookBehind(i, end.atM);
    edge[i] = !lit && free[i]! && lookAside(i);
  };

  /** About what comes out at a point: what the walls throw back is only known at the end. */
  const comesOut = (i: number, k: number) => HALF ** wallMm[i]! * (landed[k]![i]! + (around[k]![i] ? usual[k]! : 0));
  let [usual, most] = [lights.map(() => 0), lights.map(() => 0)];
  let [known, old] = [0, 0];
  for (let pass = 0; ; pass++) {
    const { areaM2, places } = spread(positions, wall.index);
    wall.areaM2 = areaM2;
    for (; known < areaM2.length; known++) {
      if (known % AT_ONCE === 0) yield;
      readPoint(known, places);
    }
    if (pass === CUTS) break;
    if (pass === 0) {
      usual = landed.map((one, k) => one.reduce((sum, value, i) => (around[k]![i] ? sum + value : sum), 0) / Math.max(1, around[k]!.filter(Boolean).length));
      most = lights.map((_, k) => wallMm.reduce((top, _, i) => Math.max(top, comesOut(i, k)), 0));
    }
    /** Where the light changes at once, where it stops to go away, and where an edge begins. */
    const steps = (a: number, b: number) =>
      lights.some((_, k) => Math.max(comesOut(a, k), comesOut(b, k)) > STEP * most[k]! && (free[a] !== free[b] || edge[a] !== edge[b] || Math.abs(comesOut(a, k) - comesOut(b, k)) > STEP * most[k]!)) &&
      at.fromArray(positions, a * 3).distanceTo(behind.fromArray(positions, b * 3)) > edgeM * SHORT;
    const { length } = wall.index;
    wall.index = cut(wall.index, old, steps, (a, b) => {
      positions.push(...at.fromArray(positions, a * 3).lerp(behind.fromArray(positions, b * 3), 0.5));
      normals.push(...at.fromArray(normals, a * 3).add(behind.fromArray(normals, b * 3)).normalize());
      return positions.length / 3 - 1;
    });
    if (wall.index.length === length) break;
    old = known;
    yield;
  }
  const inside = positions.map((value, i) => (wallMm[Math.floor(i / 3)]! < Infinity && !edge[Math.floor(i / 3)] ? value - (normals[i]! * wallMm[Math.floor(i / 3)]!) / 1000 : value));
  // Next to a hole or a step, the inside is stretched: there, it is taken as large as the outside.
  wall.behindM2 = spread(inside, wall.index).areaM2.map((area, i) => Math.min(area, wall.areaM2[i]!));
  return wall;
}

/** The triangles with each edge that has a step on it cut in two, by a point that `half` makes. Edges between two points before `fresh` are known to have none. */
function cut(index: number[], fresh: number, steps: (a: number, b: number) => boolean, half: (a: number, b: number) => number): number[] {
  const halves = new Map<number, number>();
  const between = (a: number, b: number) => {
    if (a < fresh && b < fresh) return -1;
    // Two triangles share an edge: they get the same point.
    const key = Math.min(a, b) * 2 ** 26 + Math.max(a, b);
    if (!halves.has(key)) halves.set(key, steps(a, b) ? half(a, b) : -1);
    return halves.get(key)!;
  };
  const result: number[] = [];
  for (let i = 0; i < index.length; i += 3) {
    let [a, b, c] = [index[i]!, index[i + 1]!, index[i + 2]!];
    let [ab, bc, ca] = [between(a, b), between(b, c), between(c, a)];
    const cuts = [ab, bc, ca].filter((one) => one >= 0).length;
    if (cuts === 0) result.push(a, b, c);
    else if (cuts === 3) result.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
    else {
      // Turned until the first edge is cut and, of two, the last one is not.
      while (ab < 0 || (cuts === 2 && ca >= 0)) [a, b, c, ab, bc, ca] = [b, c, a, bc, ca, ab];
      result.push(a, ab, c, ...(cuts === 1 ? [ab, b, c] : [ab, bc, c, ab, b, bc]));
    }
  }
  return result;
}

/** For each share, the value that this part of all the weight is under; 0 when there is none. */
export function under(values: Weighed<number>[], ...shares: number[]): number[] {
  const sorted = [...values].sort((a, b) => a.value - b.value);
  const all = sorted.reduce((sum, { weight }) => sum + weight, 0);
  return shares.map((share) => {
    let left = all * share;
    return (sorted.find(({ weight }) => (left -= weight) <= 0) ?? sorted.at(-1))?.value ?? 0;
  });
}
export type Weighed<T> = { value: T; weight: number };

/** The mesh without an edge longer than this, and each point once. */
function finer(geometry: BufferGeometry, edgeM: number): Mesh {
  const plain = geometry.getIndex() ? geometry.toNonIndexed() : geometry.clone();
  const position = plain.getAttribute('position');
  const [a, b] = [new Vector3(), new Vector3()];
  let long = false;
  for (let i = 0; i < position.count && !long; i++) {
    const next = i % 3 === 2 ? i - 2 : i + 1;
    long = a.fromBufferAttribute(position, i).distanceTo(b.fromBufferAttribute(position, next)) > edgeM;
  }
  const merged = mergeVertices(long ? new TessellateModifier(edgeM, 12).modify(plain) : plain, 1e-6);
  merged.normalizeNormals();
  const numbers = (name: string) => Array.from(merged.getAttribute(name).array);
  return { positions: numbers('position'), normals: numbers('normal'), index: Array.from(merged.getIndex()!.array) };
}

/** What each point stands for: a third of each of its faces, and the place where it is read. */
function spread(positions: number[], index: number[]): { areaM2: Float64Array; places: Float64Array } {
  const areaM2 = new Float64Array(positions.length / 3);
  const places = new Float64Array(positions.length);
  const [a, b, c, middle] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  for (let i = 0; i < index.length; i += 3) {
    [a, b, c].forEach((corner, n) => corner.fromArray(positions, index[i + n]! * 3));
    middle.copy(a).add(b).add(c).divideScalar(3);
    const third = b.sub(a).cross(c.sub(a)).length() / 6;
    for (let n = 0; n < 3; n++) {
      const corner = index[i + n]!;
      areaM2[corner]! += third;
      for (let axis = 0; axis < 3; axis++) places[corner * 3 + axis]! += middle.getComponent(axis) * third;
    }
  }
  areaM2.forEach((area, i) => {
    a.fromArray(positions, i * 3);
    if (area > 0) a.lerp(b.fromArray(places, i * 3).divideScalar(area), INSIDE);
    places[i * 3] = a.x;
    places[i * 3 + 1] = a.y;
    places[i * 3 + 2] = a.z;
  });
  return { areaM2, places };
}
