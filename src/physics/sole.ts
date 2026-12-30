/**
 * The solid of a mesh in Box3D, and the sole it stands on. Two things of Box3D make a foot smaller than it is:
 * - a hull keeps 32 corners at most, and which ones depends on the order of the mesh;
 * - two shapes touch each other at 4 points at most, so that a round foot holds as a square one, and leans up to twice too far.
 * So what is on the ground also gets its real sole, cut in wedges as a cake: each one has few corners, and its own points of
 * contact. They are inside of the hull, and weigh nothing.
 */

import type { Body, Box3D, Shape, Surface, Vec } from 'box3d-wasm/standard';
import { Quaternion, Vector3, type BufferGeometry } from 'three';
import type { Assembly } from '../model/loadAssembly';
import { hullOf } from './box3dWorld';
import { colliderFor, type ColliderSpec } from './physicsSetup';

/** Corners of a solid in its body, and how far it goes around them when it is round. */
export type Solid = { points: Vec[]; radiusM: number };
type Flat = [number, number];

/** What is this near to the lowest point touches the ground. */
const ON_GROUND_M = 3e-4;
/** Of a sole. A round one with 24 is 1 % off at most. */
const CORNERS = 24;
/** Those that Box3D holds at once: a sole with no more needs no wedges. */
const CONTACTS = 4;
/** How far the sole of the physics may be from the real one: the larger of the two, the share being of the reach of the whole model. */
const ALLOWED = { m: 0.001, share: 0.02 };
const WAYS: Flat[] = Array.from({ length: 72 }, (_, i) => [Math.cos((i * Math.PI) / 36), Math.sin((i * Math.PI) / 36)]);
const UP = new Vector3(0, 1, 0);

const vec = ([x, y, z]: readonly [number, number, number]): Vec => ({ x, y, z });
const cross = (o: Flat, a: Flat, b: Flat) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** The corners around some points, in order. */
function outlineOf(points: Flat[]): Flat[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (from: Flat[]) => {
    const kept: Flat[] = [];
    for (const point of from) {
      while (kept.length > 1 && cross(kept.at(-2)!, kept.at(-1)!, point) <= 0) kept.pop();
      kept.push(point);
    }
    return kept.slice(0, -1);
  };
  return sorted.length < 3 ? sorted : [...half(sorted), ...half(sorted.reverse())];
}

/** The corners that matter most: each time, the one that is the farthest outside of those that are there, until none is by more than `nearM`. */
function thinned(outline: Flat[], most: number, nearM: number): Flat[] {
  if (outline.length <= CONTACTS) return outline;
  const far = (way: Flat) => outline.reduce((best, point, i) => (point[0] * way[0] + point[1] * way[1] > outline[best]![0] * way[0] + outline[best]![1] * way[1] ? i : best), 0);
  const kept = new Set([far([1, 0]), far([-1, 0]), far([0, 1]), far([0, -1])]);
  while (kept.size < most) {
    const order = [...kept].sort((a, b) => a - b);
    let [next, outM] = [-1, nearM];
    order.forEach((from, k) => {
      const to = order[(k + 1) % order.length]!;
      const [a, b] = [outline[from]!, outline[to]!];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      for (let i = (from + 1) % outline.length; i !== to; i = (i + 1) % outline.length) {
        const distance = -cross(a, b, outline[i]!) / length;
        if (distance > outM) [next, outM] = [i, distance];
      }
    });
    if (next < 0) break;
    kept.add(next);
  }
  return [...kept].sort((a, b) => a - b).map((i) => outline[i]!);
}

/** The largest distance between two soles, whichever way one looks. */
function gapOf(real: Flat[], physics: Flat[]): number {
  const reach = (points: Flat[], [c, s]: Flat) => points.reduce((most, [u, v]) => Math.max(most, u * c + v * s), -Infinity);
  return WAYS.reduce((most, way) => Math.max(most, Math.abs(reach(real, way) - reach(physics, way))), 0);
}

/** `round` has more corners than Box3D holds at once. */
type SoleParts = { boxed: boolean; round: boolean; wedges: Vec[][] };
type Prepared = {
  collider: ColliderSpec;
  hull: ReturnType<typeof hullOf> | null;
  corners: Vec[];
  /** How low it goes, along what is up for it, and its outline there. */
  lowM: number;
  outline: Flat[];
  /** For a mesh on the ground, by how near its sole must be: whether a box is right, and the wedges, none when it needs none. */
  soles: Map<number, SoleParts>;
};

// Kept while the mesh is: the crowd makes fifty worlds of the same parts.
const known = new WeakMap<BufferGeometry, Map<string, Prepared>>();

const cornersOf = ({ halfExtents: [x, y, z], center }: Extract<ColliderSpec, { kind: 'cuboid' }>): Vec[] =>
  [-1, 1].flatMap((i) => [-1, 1].flatMap((j) => [-1, 1].map((k) => ({ x: center[0] + i * x, y: center[1] + j * y, z: center[2] + k * z }))));

/** From the mesh to the ground: Y is up. */
const levelOf = (up: Vector3) => new Quaternion().setFromUnitVectors(up, UP);
const levelled = (geometry: BufferGeometry, level: Quaternion): Vector3[] => {
  const positions = geometry.getAttribute('position');
  return Array.from({ length: positions.count }, (_, i) => new Vector3().fromBufferAttribute(positions, i).applyQuaternion(level));
};
const outlineAt = (points: Vector3[], lowM: number) => outlineOf(points.filter(({ y }) => y < lowM + ON_GROUND_M).map(({ x, z }): Flat => [x, z]));

function prepared(geometry: BufferGeometry, up: Vector3): Prepared {
  const key = up.toArray().map((one) => one.toFixed(6)).join();
  const ways = known.get(geometry) ?? new Map<string, Prepared>();
  known.set(geometry, ways);
  const found = ways.get(key);
  if (found) return found;
  const collider = colliderFor(geometry);
  const hull = collider.kind === 'hull' ? hullOf(collider.vertices) : null;
  const points = levelled(geometry, levelOf(up));
  const lowM = points.reduce((least, { y }) => Math.min(least, y), Infinity);
  const result: Prepared = { collider, hull, corners: collider.kind === 'cuboid' ? cornersOf(collider) : hull!.points, lowM, outline: outlineAt(points, lowM), soles: new Map() };
  ways.set(key, result);
  return result;
}

/** The ground under some solids that move as one: what is up for them, how low they go, and how near their sole must be to the real one. */
export type Ground = { up: Vector3; lowM: number; allowedM: number };

export function groundOf(geometries: readonly BufferGeometry[], up: Vector3 = UP): Ground {
  const all = geometries.map((geometry) => prepared(geometry, up));
  const lowM = Math.min(...all.map((one) => one.lowM));
  const outline = all.flatMap((one) => (one.lowM < lowM + ON_GROUND_M ? one.outline : []));
  const reachM = Math.max(...[0, 1].map((k) => outline.reduce((most, point) => Math.max(most, point[k]!), -Infinity) - outline.reduce((least, point) => Math.min(least, point[k]!), Infinity))) / 2;
  return { up, lowM, allowedM: Math.max(ALLOWED.m, ALLOWED.share * reachM) };
}

const isOn = ({ lowM }: Prepared, ground: Ground): boolean => lowM < ground.lowM + ON_GROUND_M;

function soleFor(geometry: BufferGeometry, { up, allowedM }: Ground): SoleParts {
  const { hull, corners: own, lowM, outline, soles } = prepared(geometry, up);
  const found = soles.get(allowedM);
  if (found) return found;
  const level = levelOf(up);
  const boxed = !hull && gapOf(outline, outlineAt(own.map(({ x, y, z }) => new Vector3(x, y, z).applyQuaternion(level)), lowM)) <= allowedM;
  // A small foot of a large model is near enough with four corners.
  const four = thinned(outline, CONTACTS, 0);
  const corners = gapOf(outline, four) <= allowedM ? four : thinned(outline, CORNERS, allowedM / 2);
  // Box3D keeps all the corners of a small hull.
  const right = corners.length <= CONTACTS && (boxed || (hull !== null && hull.points.length <= hull.maxVertices));
  const result = { boxed, round: corners.length > CONTACTS, wedges: right || corners.length < 3 ? [] : wedgesOf(levelled(geometry, level), lowM, corners).map((wedge) => wedge.map((point) => {
    const { x, y, z } = point.clone().applyQuaternion(level.clone().invert());
    return { x, y, z };
  })) };
  soles.set(allowedM, result);
  return result;
}

/** A sole cut from its middle, two sides of it at a time. Over each corner is the point of the mesh that goes up the straightest from there. */
function wedgesOf(points: Vector3[], lowM: number, corners: Flat[]): Vector3[][] {
  const topM = points.reduce((most, { y }) => Math.max(most, y), -Infinity);
  const highest = points.filter(({ y }) => y > topM - ON_GROUND_M);
  const top = highest.reduce((sum, point) => sum.add(point), new Vector3()).divideScalar(highest.length);
  const middle = corners.reduce((sum, [x, z]) => sum.add(new Vector3(x / corners.length, 0, z / corners.length)), new Vector3(0, lowM, 0));
  const high = points.filter(({ y }) => y >= lowM + (topM - lowM) / 4 && y > lowM + ON_GROUND_M);
  const sides = corners.map(([x, z]) => {
    const [u, v] = [x - middle.x, z - middle.z];
    const lean = (point: Vector3) => ((point.x - x) * u + (point.z - z) * v) / (point.y - lowM);
    return [new Vector3(x, lowM, z), ...(high.length > 0 ? [high.reduce((best, point) => (lean(point) > lean(best) ? point : best))] : [])];
  });
  return Array.from({ length: Math.ceil(corners.length / 2) }, (_, i) => [middle, top, ...[0, 1, 2].flatMap((k) => sides[(2 * i + k) % sides.length]!)]);
}

/**
 * Gives a body the solid of a mesh: a box, or its hull. One that is on the `ground` has its real sole too, in shapes that
 * weigh nothing. A flat or broken mesh has no hull: its bounds stand in for it.
 */
export function addSolid(body: Body, geometry: BufferGeometry, surface: Surface, ground?: Ground): { shape: Shape; sole: Shape[]; solid: Solid } {
  const found = prepared(geometry, ground?.up ?? UP);
  const { collider, corners } = found;
  const { boxed, wedges } = ground && isOn(found, ground) ? soleFor(geometry, ground) : { boxed: true, wedges: [] };
  const solid = { points: corners, radiusM: 0 };
  if (collider.kind === 'cuboid' && boxed) return { shape: body.createBox({ ...surface, halfExtents: vec(collider.halfExtents), offset: vec(collider.center) }), sole: [], solid };
  const own = found.hull ?? hullOf(Float32Array.from(geometry.getAttribute('position').array));
  const shape = body.createHull({ ...surface, ...own });
  if (!shape.isValid()) {
    shape.delete();
    const { min, max } = geometry.boundingBox!;
    const half = max.clone().sub(min).multiplyScalar(0.5).max(new Vector3(1e-4, 1e-4, 1e-4));
    return { shape: body.createBox({ ...surface, halfExtents: half, offset: min.clone().add(max).multiplyScalar(0.5) }), sole: [], solid };
  }
  return { shape, sole: addWedges(body, surface, wedges), solid: { points: own.points, radiusM: 0 } };
}

const addWedges = (body: Body, surface: Surface, wedges: Vec[][]): Shape[] =>
  wedges.map((points) => body.createHull({ ...surface, density: 0, points: points.map(({ x, y, z }) => ({ x, y, z })) })).filter((wedge) => {
    if (wedge.isValid()) return true;
    wedge.delete();
    return false;
  });

/** The same sole for a shape that Box3D has already as a hull with few corners, and whose fine mesh is this one: none when it is not round. */
export function addRoundSole(body: Body, geometry: BufferGeometry, surface: Surface, ground: Ground): Shape[] {
  if (!isOn(prepared(geometry, ground.up), ground)) return [];
  const { round, wedges } = soleFor(geometry, ground);
  return round ? addWedges(body, surface, wedges) : [];
}

/** How high above the ground a ray measures the sole of the physics. */
const RAY_M = 3e-4;
/** How far beside a corner, in radians. */
const BESIDE = 1e-3;

export type Sole = { name: string; /** The most that the physics is off, on any side. */ gapM: number; allowedM: number };

/** For each part on the ground: how far the sole that Box3D has is from the real one, measured with rays all around it. */
export function solesOf(b3: Box3D, { manifest, geometries }: Pick<Assembly, 'manifest' | 'geometries'>): Sole[] {
  const ground = groundOf(manifest.parts.map(({ id }) => geometries.get(id)!));
  return manifest.parts.filter(({ id }) => isOn(prepared(geometries.get(id)!, UP), ground)).map(({ id, name }) => {
    const geometry = geometries.get(id)!;
    const { outline, lowM } = prepared(geometry, UP);
    const [us, vs] = [outline.map(([u]) => u), outline.map(([, v]) => v)];
    const middle: Flat = [(Math.min(...us) + Math.max(...us)) / 2, (Math.min(...vs) + Math.max(...vs)) / 2];
    geometry.computeBoundingSphere();
    const farM = geometry.boundingSphere!.radius * 3 + 0.01;
    const world = new b3.World({ gravity: { x: 0, y: 0, z: 0 } });
    const body = world.createBody({ type: 'dynamic' });
    try {
      const { shape, sole } = addSolid(body, geometry, { density: 1000 }, ground);
      shape.delete();
      for (const wedge of sole) wedge.delete();
      // All around, and on both sides of each corner: rays alone would pass by the ends of a long part.
      const { min, max } = geometry.boundingBox!;
      const ends: Flat[] = [...thinned(outline, CORNERS, 0), [min.x, min.z], [min.x, max.z], [max.x, min.z], [max.x, max.z]];
      const aside = ends.flatMap(([u, v]) => [-BESIDE, BESIDE].map((by): Flat => {
        const angle = Math.atan2(v - middle[1], u - middle[0]) + by;
        return [Math.cos(angle), Math.sin(angle)];
      }));
      const met = [...WAYS, ...aside].flatMap(([c, s]): Flat[] => {
        const hit = world.castRayClosest({ x: middle[0] + farM * c, y: lowM + RAY_M, z: middle[1] + farM * s }, { x: -farM * c, y: 0, z: -farM * s });
        hit.shape?.delete();
        return hit.hit ? [[hit.point.x, hit.point.z]] : [];
      });
      return { name, gapM: gapOf(outline, met.length > 0 ? met : [middle]), allowedM: ground.allowedM };
    } finally {
      world.destroy();
      body.delete();
      world.delete();
    }
  });
}

const off = ({ name, gapM }: Sole) => `“${name}” on its real sole: it is up to ${Number((gapM * 1000).toFixed(1))} mm off`;

/** What to tell when the physics has another sole than the model. */
export const soleNotes = (b3: Box3D, model: Pick<Assembly, 'manifest' | 'geometries'>): string[] =>
  solesOf(b3, model).filter(({ gapM, allowedM }) => gapM > allowedM).map((sole) => `The physics does not stand ${off(sole)}. Its mesh is flat or open, or is no solid: what is said here of its balance may come from that.`);
