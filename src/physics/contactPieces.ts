/**
 * What a hand feels of a mesh. The physics of a model has one hull for each part, which closes every hole: no finger would
 * go through a handle. Here the mesh is cut into convex pieces, down to where a hollow is too shallow or too narrow for a
 * finger. They are only for the hand: how the model stands, slides and falls does not change.
 */

import type { Vec } from 'box3d-wasm/standard';
import { Box3, Triangle, Vector3, type BufferGeometry, type Matrix4 } from 'three';
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js';
import { RayGrid } from '../model/rayGrid';
import { comesBack } from './soundHull';

/** How much of a hollow a piece may fill. */
const FILLS_M = 0.001;
/** How far the mesh may stick out of a piece, once that has lost some of its corners. */
const LOST_M = 0.0005;
/** What is given to Box3D may be this far from the piece, on both sides: with more, the piece is cut again. */
const MISSES_M = 0.001;
/** Screw holes and grooves under this width: no finger goes in. */
const NARROW_M = 0.008;
/** Smaller pieces are not cut again. */
const LEAST_M = 0.003;
const MOST_PIECES = 160;
/**
 * Where the hand is not sent, a thing may still come to it: it falls, or is pushed. There a few pieces go around the mesh, and close its
 * hollows, as no finger goes in.
 */
const FAR_PIECES = 6;
/** Box3D takes 32 corners in a hull. */
const CORNERS = 30;
/**
 * Box3D never comes back from some hulls that are nearly flat, or that have corners nearly in one plane: a thin one gets thicker,
 * with the same outline, corners are apart, a flat side bulges a little, and corners that it would not come back from go in by up to
 * `nudgeM`, each by its own amount, until it does.
 */
const SOUND = { thinM: 5e-4, apartM: 4e-4, bulgeM: 5e-5, nudgeM: 1e-4, nudgeShare: 2e-4, tries: 24, fewer: [24, 18, 12, 8] };
/** Between two points where a side of a piece is compared with the mesh, and the most of them along an edge. */
const LOOK = { everyM: 0.002, most: 16 };
/** Off the surface, or a ray sees nothing. */
const OFF_M = 5e-6;
const FAR_M = 10;
const SPOT_M = 0.004;
/** Of more points than this, only those that stick out the most one way or another make a hull. */
const MANY = 200;

const around = (count: number) =>
  Array.from({ length: count }, (_, i) => {
    const y = 1 - (2 * i + 1) / count;
    const turn = i * Math.PI * (3 - Math.sqrt(5));
    return new Vector3(Math.cos(turn) * Math.sqrt(1 - y * y), y, Math.sin(turn) * Math.sqrt(1 - y * y));
  });
const SPREAD = around(240);
const WAYS = [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z) => new Vector3(x, y, z)))).filter((way) => way.lengthSq() > 0).map((way) => way.normalize());
/** Along no axis, or a ray would run in the faces of a board. */
const ASKEW = [new Vector3(0.5773, 0.6123, 0.5401), new Vector3(-0.61, 0.31, 0.73), new Vector3(0.21, -0.83, -0.52)].map((way) => way.normalize()) as [Vector3, Vector3, Vector3];
const AXES = ['x', 'y', 'z'] as const;
type Axis = (typeof AXES)[number];

/** Where a hand goes: a few balls, in the world. */
export type Room = { centers: readonly Vector3[]; radiiM: readonly number[] };

export const roomBox = ({ centers, radiiM }: Room): Box3 => centers.reduce((box, center, i) => box.union(new Box3().setFromCenterAndSize(center, new Vector3().setScalar(2 * radiiM[i]!))), new Box3());
export const roomIn = ({ centers, radiiM }: Room, frame: Matrix4): Room => ({ centers: centers.map((center) => center.clone().applyMatrix4(frame)), radiiM });

type Polygon = Vector3[];
type Cell = { box: Box3; faces: Polygon[] };

const known = new WeakMap<BufferGeometry, RayGrid>();
export function gridOf(geometry: BufferGeometry): RayGrid {
  const grid = known.get(geometry) ?? new RayGrid(geometry);
  known.set(geometry, grid);
  return grid;
}

const inverted = new WeakMap<RayGrid, boolean>();
/** Some meshes are modeled inside out: from far away, one comes in through a face that looks away. */
function isInverted(grid: RayGrid, near: Vector3): boolean {
  const told = inverted.get(grid);
  if (told !== undefined) return told;
  const seen = SPREAD.flatMap((way) => grid.crossings(near.clone().addScaledVector(way, -FAR_M), way, 2 * FAR_M, true));
  if (seen.length === 0) return false;
  const result = seen.filter(({ out }) => out).length > seen.length / 2;
  inverted.set(grid, result);
  return result;
}

/** Whether a point is in a solid: from in there, the first face is seen from behind. */
export function isInside(grid: RayGrid, at: Vector3): boolean {
  const behind = !isInverted(grid, at);
  const sees = (way: Vector3) => grid.crossings(at, way, FAR_M, true)[0]?.out === behind;
  // A ray may slip through a crack, or along an edge: two of them decide.
  const first = sees(ASKEW[0]);
  return first === sees(ASKEW[1]) ? first : sees(ASKEW[2]);
}

/** What is left of a polygon on one side of a plane across an axis. */
function cut(polygon: Polygon, axis: Axis, at: number, keep: 1 | -1): Polygon {
  const left: Polygon = [];
  polygon.forEach((from, i) => {
    const to = polygon[(i + 1) % polygon.length]!;
    const [a, b] = [(from[axis] - at) * keep, (to[axis] - at) * keep];
    if (a >= 0) left.push(from);
    if ((a > 0 && b < 0) || (a < 0 && b > 0)) left.push(from.clone().lerp(to, a / (a - b)).setComponent(AXES.indexOf(axis), at));
  });
  return left.length < 3 ? [] : left;
}

function half({ box, faces }: Cell, axis: Axis, at: number, keep: 1 | -1): Cell {
  const own = box.clone();
  (keep === 1 ? own.min : own.max)[axis] = at;
  const left: Polygon[] = [];
  for (const face of faces) {
    let [inside, outside] = [false, false];
    for (const corner of face) {
      if ((corner[axis] - at) * keep >= 0) inside = true;
      else outside = true;
    }
    // Most are all on one side.
    if (!inside) continue;
    const part = outside ? cut(face, axis, at, keep) : face;
    if (part.length > 0) left.push(part);
  }
  return { box: own, faces: left };
}

const cornersOf = ({ min, max }: Box3): Vector3[] => Array.from({ length: 8 }, (_, i) => new Vector3(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z));

/** In millimeters: three joins what is too near in meters. */
export type Hull = { faces: { normal: Vector3; constantM: number; corners: [Vector3, Vector3, Vector3] }[]; corners: Vector3[] };
export function hullAround(all: Vector3[]): Hull | null {
  // The triangles share their corners.
  const points = [...new Set(all)];
  let few = points;
  if (points.length > MANY) {
    const [xs, ys, zs] = AXES.map((axis) => Float64Array.from(points, (point) => point[axis])) as [Float64Array, Float64Array, Float64Array];
    few = [...new Set(SPREAD.map(({ x, y, z }) => {
      let [farthest, at] = [-Infinity, 0];
      for (let i = 0; i < xs.length; i++) {
        const along = xs[i]! * x + ys[i]! * y + zs[i]! * z;
        if (along > farthest) [farthest, at] = [along, i];
      }
      return points[at]!;
    }))];
  }
  const once = new Map(few.map((point) => [point.toArray().map((value) => Math.round(value * 1e6)).join(), point]));
  if (once.size < 4) return null;
  const { faces } = new ConvexHull().setFromPoints([...once.values()].map((point) => point.clone().multiplyScalar(1000)));
  if (faces.length < 4) return null;
  const corners = new Map<Vector3, Vector3>();
  const cornerOf = (point: Vector3) => {
    const own = corners.get(point) ?? point.clone().divideScalar(1000);
    corners.set(point, own);
    return own;
  };
  return {
    faces: faces.map(({ normal, constant, edge }) => ({ normal, constantM: constant / 1000, corners: [cornerOf(edge!.tail()!.point), cornerOf(edge!.head().point), cornerOf(edge!.next!.head().point)] })),
    corners: [...corners.values()],
  };
}

/** The corners that are the farthest from each other. */
function fewOf(corners: Vector3[]): Vector3[] {
  const kept = [corners[0]!];
  const gaps = corners.map((corner) => corner.distanceTo(kept[0]!));
  while (kept.length < CORNERS) {
    const far = gaps.reduce((best, gap, i) => (gap > gaps[best]! ? i : best), 0);
    if (gaps[far]! < SOUND.apartM) break;
    kept.push(corners[far]!);
    corners.forEach((corner, i) => (gaps[i] = Math.min(gaps[i]!, corner.distanceTo(corners[far]!))));
  }
  return kept;
}

/** How far some corners are out of the hull of the few that are kept. */
function lostOf(corners: Vector3[], kept: Vector3[]): number {
  const hull = kept.length < corners.length ? hullAround(kept) : null;
  if (!hull) return 0;
  return corners.reduce((most, corner) => Math.max(most, hull.faces.reduce((out, { normal, constantM }) => Math.max(out, normal.dot(corner) - constantM), -Infinity)), 0);
}

const plain = ({ x, y, z }: Vector3): Vec => ({ x, y, z });

/** The same each time, from 0 to 1. */
const chance = (a: number, b: number, c: number) => ((n) => n - Math.floor(n))(Math.sin(a * 12.9898 + b * 78.233 + c * 37.719 + 1) * 43758.5453);

type Frame = readonly [Vector3, Vector3, Vector3];
const STRAIGHT: Frame = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];
const boundsIn = (frame: Frame, points: Vector3[]) => frame.map((way) => points.reduce(([least, most], point) => ((along) => [Math.min(least, along), Math.max(most, along)] as const)(way.dot(point)), [Infinity, -Infinity] as readonly [number, number]));

/** Its thinnest way last, and turned about it as the smallest box around it. */
function frameOf({ faces, corners }: Hull, thin: Vector3): Frame {
  let [best, least] = [null as Frame | null, Infinity];
  for (const { corners: [a, b, c] } of faces) {
    for (const [from, to] of [[a, b], [b, c], [c, a]] as const) {
      const along = to.clone().sub(from).projectOnPlane(thin);
      if (along.length() < SOUND.apartM) continue;
      const frame: Frame = [along.normalize(), thin.clone().cross(along), thin];
      const [u, v] = boundsIn(frame, corners) as [readonly [number, number], readonly [number, number]];
      const area = (u[1] - u[0]) * (v[1] - v[0]);
      if (area < least) [best, least] = [frame, area];
    }
  }
  return best ?? STRAIGHT;
}

/** The corners around a flat thing, seen along the last way of its frame. */
function outlineOf([u, v]: Frame, points: Vector3[]): Vector3[] {
  const flat = points.map((point) => ({ point, x: u.dot(point), y: v.dot(point) })).sort((a, b) => a.x - b.x || a.y - b.y);
  const side = (all: typeof flat) => {
    const kept: typeof flat = [];
    for (const one of all) {
      for (;;) {
        const [a, b] = [kept.at(-2), kept.at(-1)];
        if (!a || !b || (b.x - a.x) * (one.y - a.y) - (b.y - a.y) * (one.x - a.x) > 1e-12) break;
        kept.pop();
      }
      kept.push(one);
    }
    return kept.slice(0, -1);
  };
  return [...side(flat), ...side([...flat].reverse())].map(({ point }) => point);
}

/** How far corners go out of a piece, or leave some of it out. */
function missOf({ faces, corners }: Hull, points: Vector3[]): number {
  const made = hullAround(points);
  if (!made) return Infinity;
  const [side, on] = [new Triangle(), new Vector3()];
  const farFrom = (hull: Hull['faces'], point: Vector3) =>
    hull.every(({ normal, constantM }) => normal.dot(point) <= constantM) ? 0 : hull.reduce((least, { corners: [a, b, c] }) => Math.min(least, side.set(a, b, c).closestPointToPoint(point, on).distanceTo(point)), Infinity);
  return Math.max(...points.map((point) => farFrom(faces, point)), ...corners.map((corner) => farFrom(made.faces, corner)));
}

/** The corners to give to Box3D, which has to come back from them, and how far they are from the piece. */
export function soundOf(hull: Hull): { points: Vec[]; missM: number } {
  const { faces, corners } = hull;
  const thin = faces.reduce((least, { normal, constantM }) => ((deepM) => (deepM < least.deepM ? { deepM, normal, constantM } : least))(corners.reduce((deep, corner) => Math.max(deep, constantM - normal.dot(corner)), 0)), { deepM: Infinity, normal: STRAIGHT[2], constantM: 0 });
  const few = fewOf(corners);
  const flat = thin.deepM < SOUND.thinM || few.length < 4;
  const tight = frameOf(hull, thin.normal);
  const bounds = boundsIn(tight, corners).map(([least, most]) => ((missing) => [least - missing, most + missing] as const)(Math.max(0, (SOUND.thinM - (most - least)) / 2)));
  const boxed = Array.from({ length: 8 }, (_, i) => tight.reduce((sum, way, k) => sum.addScaledVector(way, bounds[k]![(i >> k) & 1]!), new Vector3()));
  /** Its outline, on both sides of its middle: as flat as it is, and as thick as Box3D needs. */
  const plate = () => {
    const middleM = thin.constantM - thin.deepM / 2;
    const outline = fewOf(outlineOf(tight, corners).map((corner) => corner.clone().addScaledVector(thin.normal, middleM - thin.normal.dot(corner))));
    const sides = (count: number) => outline.slice(0, count).flatMap((corner) => [1, -1].map((to) => corner.clone().addScaledVector(thin.normal, (to * SOUND.thinM) / 2)));
    return outline.length < 3 ? [] : [CORNERS / 2, ...SOUND.fewer.map((one) => one / 2).filter((one) => one < Math.min(outline.length, CORNERS / 2))].map(sides);
  };
  const frame = flat ? tight : STRAIGHT;
  let best: { points: Vec[]; missM: number } = { points: [], missM: Infinity };
  // At last a box, turned as it is: its sides are never too small.
  for (const kept of [...(flat ? plate() : [few.length, ...SOUND.fewer.filter((one) => one < few.length)].map((count) => few.slice(0, count))), boxed]) {
    const middle = kept.reduce((sum, corner) => sum.add(corner), new Vector3()).divideScalar(kept.length);
    const far = Math.max(...kept.map((corner) => corner.distanceTo(middle)));
    // What Box3D joins is farther apart in a large thing.
    const nudgeM = Math.max(SOUND.nudgeM, SOUND.nudgeShare * far);
    const ways = kept === boxed ? tight : frame;
    for (let attempt = 0; attempt < (kept === boxed ? 10 : 1) * SOUND.tries; attempt++) {
      const points = kept.map((corner, i) => {
        const out = corner.clone().sub(middle);
        const nudged = out.clone().multiplyScalar(1 - (kept === boxed ? 0 : SOUND.bulgeM * (out.length() / far) ** 2) / far);
        // Each way by itself: along the way to the middle, those of a wide board would stay in one plane.
        ways.forEach((way, k) => ((along) => nudged.addScaledVector(way, -Math.sign(along) * Math.min(Math.abs(along) / 4, nudgeM * Math.min(1, attempt / 2) * chance(i, attempt, k))))(way.dot(out)));
        return nudged.add(middle);
      });
      if (!comesBack(points)) continue;
      const missM = missOf(hull, points);
      if (missM < best.missM) best = { points: points.map(plain), missM };
      break;
    }
    if (best.missM <= MISSES_M) break;
  }
  return best;
}

/**
 * The corners of each convex piece of a mesh, in its frame. With a `room`, it is cut finely only there, where the hand goes. `among` are the
 * other meshes of the model: a hollow that they close is not cut, as no finger gets there.
 */
export function piecesOf(geometry: BufferGeometry, room?: Room, among: readonly RayGrid[] = []): Vec[][] {
  const made = kept.get(geometry)?.get(keyOf(room));
  if (made) return made;
  const cutting = cutUp(geometry, room, among);
  for (;;) {
    const step = cutting.next();
    if (step.done) return keep(geometry, room, step.value);
  }
}

/** The same ahead of time, a little at each frame: a fine mesh takes a second or more. Stops when `signal` says so. */
export async function warmPieces(geometry: BufferGeometry, room: Room | undefined, among: readonly RayGrid[], signal: AbortSignal): Promise<void> {
  if (kept.get(geometry)?.has(keyOf(room))) return;
  const cutting = cutUp(geometry, room, among);
  let untilMs = performance.now() + SLICE_MS;
  for (;;) {
    const step = cutting.next();
    if (step.done) return void keep(geometry, room, step.value);
    if (performance.now() < untilMs) continue;
    await new Promise((resolve) => setTimeout(resolve));
    if (signal.aborted) return;
    untilMs = performance.now() + SLICE_MS;
  }
}

/** Of the last hands that went to each mesh: a scenario is played again and again. */
const kept = new WeakMap<BufferGeometry, Map<string, Vec[][]>>();
const KEPT = 8;
const SLICE_MS = 12;
const keyOf = (room?: Room) => (room ? room.centers.map((center, i) => `${center.toArray().map((value) => value.toFixed(4)).join()} ${room.radiiM[i]!.toFixed(4)}`).join() : 'all');
function keep(geometry: BufferGeometry, room: Room | undefined, pieces: Vec[][]): Vec[][] {
  const own = kept.get(geometry) ?? new Map<string, Vec[][]>();
  if (own.size >= KEPT) own.delete(own.keys().next().value!);
  kept.set(geometry, own.set(keyOf(room), pieces));
  return pieces;
}

function* cutUp(geometry: BufferGeometry, room?: Room, among: readonly RayGrid[] = []): Generator<void, Vec[][]> {
  geometry.computeBoundingBox();
  const grid = gridOf(geometry);
  const inside = (at: Vector3) => isInside(grid, at);
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const total = index ? index.count : position.count;
  const faces: Polygon[] = [];
  const corners = new Map<string, Vector3>();
  const cornerAt = (i: number) => {
    const key = `${position.getX(i)},${position.getY(i)},${position.getZ(i)}`;
    const corner = corners.get(key) ?? new Vector3().fromBufferAttribute(position, i);
    corners.set(key, corner);
    return corner;
  };
  for (let i = 0; i < total; i += 3) faces.push([0, 1, 2].map((k) => cornerAt(index ? index.getX(i + k) : i + k)));
  const all: Cell = { box: geometry.boundingBox!.clone(), faces };
  const isInRoom = (box: Box3) => !room || room.centers.some((center, i) => box.distanceToPoint(center) < room.radiiM[i]!);
  /** What is around the room, in a few large cells, then what is in it. */
  const cells: { cell: Cell; far: boolean }[] = [];
  let left = all;
  const within = room && roomBox(room);
  if (within && !within.intersectsBox(all.box)) cells.push({ cell: all, far: true });
  else {
    for (const axis of within ? AXES : []) {
      for (const keep of [1, -1] as const) {
        const at = (keep === 1 ? within!.min : within!.max)[axis];
        if (keep === 1 ? at <= left.box.min[axis] : at >= left.box.max[axis]) continue;
        cells.push({ cell: half(left, axis, at, keep === 1 ? -1 : 1), far: true });
        left = half(left, axis, at, keep);
      }
    }
    cells.push({ cell: left, far: false });
  }

  /** Something is close on both sides, one way or another. */
  const isNarrow = (at: Vector3, normal: Vector3, along: Vector3) => {
    const across = along.clone().cross(normal).normalize();
    const reach = (way: Vector3) => grid.crossings(at, way, NARROW_M, true)[0]?.atM ?? NARROW_M;
    return [0, 1, 2, 3].some((i) => {
      const way = along.clone().multiplyScalar(Math.cos((i * Math.PI) / 4)).addScaledVector(across, Math.sin((i * Math.PI) / 4));
      return reach(way) + reach(way.clone().negate()) < NARROW_M;
    });
  };
  /** Where a hollow was found closed: what is next to it is closed too, and is not looked at again. */
  const closed = new Set<string>();
  const spotOf = ({ x, y, z }: Vector3) => `${Math.floor(x / SPOT_M)},${Math.floor(y / SPOT_M)},${Math.floor(z / SPOT_M)}`;
  const isOpen = (at: Vector3) => WAYS.some((way) => [grid, ...among].every((one) => one.crossings(at, way, FAR_M, true).length === 0));
  const [at, towards] = [new Vector3(), new Vector3()];
  /** Whether a finger would feel that a hull is not the mesh. */
  const fillsHollow = (hull: Hull, middle: Vector3): boolean =>
    hull.faces.some(({ normal, corners: [a, b, c] }) => {
      const steps = Math.min(LOOK.most, Math.max(1, Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / LOOK.everyM)));
      for (let i = 0; i <= steps; i++) {
        for (let j = 0; j <= steps - i; j++) {
          at.copy(a).multiplyScalar(i / steps).addScaledVector(b, j / steps).addScaledVector(c, (steps - i - j) / steps);
          at.addScaledVector(towards.copy(middle).sub(at).normalize(), OFF_M);
          const spot = spotOf(at);
          if (closed.has(spot) || inside(at) || WAYS.some((way) => grid.crossings(at, way, FILLS_M + 2 * OFF_M, true).length > 0)) continue;
          if (isNarrow(at, normal, towards.copy(b).sub(a).normalize().clone())) continue;
          if (isOpen(at)) return true;
          closed.add(spot);
        }
      }
      return false;
    });

  const sizeOf = ({ box }: Cell) => box.getSize(new Vector3()).length();
  const todo = cells.map((one) => ({ ...one, sizeM: sizeOf(one.cell) }));
  const pieces: Vec[][] = [];
  const count = { near: 0, far: 0 };
  while (todo.length > 0) {
    yield;
    // The largest first: when there are too many, what is left is as fine everywhere.
    const largest = todo.reduce((best, one, i) => (one.sizeM > todo[best]!.sizeM ? i : best), 0);
    const [{ cell, far: apart }] = todo.splice(largest, 1) as [(typeof todo)[number]];
    const far = apart || !isInRoom(cell.box);
    if (cell.faces.length === 0 && !inside(cell.box.getCenter(at))) continue;
    const hull = hullAround([...cell.faces.flat(), ...cornersOf(cell.box).filter(inside)]);
    if (!hull) continue;
    const box = new Box3().setFromPoints(hull.corners);
    const size = box.getSize(new Vector3());
    const mayCut = Math.max(...size.toArray()) > LEAST_M && (far ? count.far < FAR_PIECES : count.near + todo.filter((one) => !one.far).length < MOST_PIECES);
    if (!mayCut || !(lostOf(hull.corners, fewOf(hull.corners)) > LOST_M || (!far && fillsHollow(hull, box.getCenter(new Vector3()))))) {
      const { points, missM } = soundOf(hull);
      if (!mayCut || missM <= MISSES_M) {
        count[far ? 'far' : 'near']++;
        if (points.length > 0) pieces.push(points);
        continue;
      }
    }
    const axis = AXES.reduce((best, one) => (size[one] > size[best] ? one : best));
    for (const keep of [1, -1] as const) {
      const part = half(cell, axis, (box.min[axis] + box.max[axis]) / 2, keep);
      todo.push({ cell: part, far, sizeM: sizeOf(part) });
    }
  }
  return pieces;
}
