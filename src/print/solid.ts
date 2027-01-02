/** The mesh of a part as a solid, in millimeters: its corners joined, what is on the other side of each edge, its bodies, and how it lies on the plate. */

import { Box3, BufferAttribute, BufferGeometry, Quaternion, Vector3 } from 'three';
import { RayGrid } from '../model/rayGrid';

export type Body = {
  /** Under 0, its faces look inwards. */
  volumeMm3: number;
  center: Vector3;
  /** What it is a body of, from 0: itself and the hollows in it. -1 when it is inside out, and no hollow of another. */
  group: number;
};

export type Solid = {
  points: Float64Array;
  /** Three corners for each face. Half edge `3 * f + k` goes from corner `k` of face `f` to the next one. */
  faces: Uint32Array;
  /** Of each half edge, the one that goes the other way along the same edge; -1 where there is none. */
  twins: Int32Array;
  /** How many half edges have none: a mesh with one of them has no inside. */
  openEdges: number;
  /** More than two faces meet at an edge, as where two boxes stand on each other. Each body still has two of them there. */
  isCrowded: boolean;
  /** The faces that are there already: with the same corners, or as all of a body whose skin is on that of others. */
  again: number[];
  bodies: Body[];
  /** Of each face. */
  bodyOf: Int32Array;
  box: Box3;
};

/** As it is printed: turned, and standing at a height of 0. */
export type Lying = Solid & {
  /** How each face looks, and its area. */
  normals: Float64Array;
  areas: Float64Array;
  /** From here to the assembled model, in millimeters, and back. */
  toModel: (at: Vector3) => Vector3;
  toPlate: (at: Vector3) => Vector3;
};

/** Corners that are nearer than that are one. */
const WELD_MM = 0.001;
const CELL_MM = WELD_MM * 4;
/** How much is read before the page gets its turn. */
const AT_ONCE = 1024;

export const nextOf = (halfEdge: number): number => (halfEdge % 3 === 2 ? halfEdge - 2 : halfEdge + 1);

/** Joins the corners that are at the same place. Faces that have two corners left are dropped: nothing is between them. */
function* weld(geometry: BufferGeometry): Generator<void, Pick<Solid, 'points' | 'faces'>, void> {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const total = index ? index.count : position.count;
  const points = new Float64Array(position.count * 3);
  const mask = 2 ** Math.ceil(Math.log2(position.count + 1)) - 1;
  const bucket = (x: number, y: number, z: number) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & mask;
  const chains = () => ({ heads: new Int32Array(mask + 1).fill(-1), next: new Int32Array(position.count) });

  // First those that are exactly the same: what comes near a corner later must not change where it went.
  const same = chains();
  const joined = new Int32Array(position.count);
  const floats = new Float32Array(3);
  const bits = new Int32Array(floats.buffer);
  const twinOf = (i: number): number => {
    // With -0 as 0.
    floats[0] = position.getX(i) + 0;
    floats[1] = position.getY(i) + 0;
    floats[2] = position.getZ(i) + 0;
    const to = bucket(bits[0]!, bits[1]!, bits[2]!);
    for (let j = same.heads[to]!; j >= 0; j = same.next[j]!) if (position.getX(j) === position.getX(i) && position.getY(j) === position.getY(i) && position.getZ(j) === position.getZ(i)) return j;
    same.next[i] = same.heads[to]!;
    same.heads[to] = i;
    return i;
  };

  const { heads, next } = chains();
  let count = 0;
  const at = [0, 0, 0];
  /** The cell of a corner, and the one beside it when it is that near. */
  const [own, beside] = [new Int32Array(3), new Int32Array(3)];
  const join = (i: number): number => {
    at[0] = position.getX(i) * 1000;
    at[1] = position.getY(i) * 1000;
    at[2] = position.getZ(i) * 1000;
    for (let axis = 0; axis < 3; axis++) {
      const cell = Math.floor(at[axis]! / CELL_MM);
      const rest = at[axis]! - cell * CELL_MM;
      own[axis] = cell;
      beside[axis] = rest < WELD_MM ? cell - 1 : rest > CELL_MM - WELD_MM ? cell + 1 : cell;
    }
    for (let way = 0; way < 8; way++) {
      if ([0, 1, 2].some((axis) => way & (1 << axis) && beside[axis] === own[axis])) continue;
      for (let p = heads[bucket((way & 1 ? beside : own)[0]!, (way & 2 ? beside : own)[1]!, (way & 4 ? beside : own)[2]!)]!; p >= 0; p = next[p]!) {
        if (Math.hypot(points[p * 3]! - at[0]!, points[p * 3 + 1]! - at[1]!, points[p * 3 + 2]! - at[2]!) <= WELD_MM) return p;
      }
    }
    const to = bucket(own[0]!, own[1]!, own[2]!);
    points.set(at, count * 3);
    next[count] = heads[to]!;
    heads[to] = count;
    return count++;
  };
  for (let i = 0; i < position.count; i++) {
    const twin = twinOf(i);
    joined[i] = twin === i ? join(i) : joined[twin]!;
    if (i % AT_ONCE === 0) yield;
  }
  yield;
  const faces = new Uint32Array(total);
  let filled = 0;
  for (let i = 0; i + 2 < total; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => joined[index ? index.getX(i + k) : i + k]!) as [number, number, number];
    if (a === b || b === c || c === a) continue;
    faces[filled++] = a;
    faces[filled++] = b;
    faces[filled++] = c;
  }
  return { points: points.slice(0, count * 3), faces: faces.slice(0, filled) };
}

/** The half edges that leave each corner: those of corner `p` are `items[starts[p]…starts[p + 1]]`. */
export function edgesFrom(faces: Uint32Array, corners: number): { starts: Uint32Array; items: Uint32Array } {
  const starts = new Uint32Array(corners + 1);
  for (const corner of faces) starts[corner + 1]!++;
  for (let p = 0; p < corners; p++) starts[p + 1]! += starts[p]!;
  const items = new Uint32Array(faces.length);
  const filled = starts.slice();
  faces.forEach((corner, h) => void (items[filled[corner]!++] = h));
  return { starts, items };
}

function pairEdges(faces: Uint32Array, corners: number): Pick<Solid, 'twins' | 'isCrowded' | 'again'> {
  const twins = new Int32Array(faces.length).fill(-1);
  const { starts, items } = edgesFrom(faces, corners);
  let isCrowded = false;
  for (let h = 0; h < faces.length; h++) {
    const to = faces[nextOf(h)]!;
    let [found, best] = [0, -1];
    for (let i = starts[to]!; i < starts[to + 1]!; i++) {
      const other = items[i]!;
      if (faces[nextOf(other)] !== faces[h]) continue;
      found++;
      // A file has one body after the other: of several, the closest one is of the same body.
      if (twins[other]! < 0 && (best < 0 || Math.abs(other - h) < Math.abs(best - h))) best = other;
    }
    isCrowded ||= found > 1;
    if (twins[h]! >= 0 || best < 0) continue;
    twins[h] = best;
    twins[best] = h;
  }
  if (!isCrowded) return { twins, isCrowded, again: [] };
  const again: number[] = [];
  for (let h = 0; h < faces.length; h += 3) {
    const [a, b, c] = [faces[h]!, faces[h + 1]!, faces[h + 2]!];
    for (let i = starts[a]!; i < starts[a + 1]!; i++) {
      const other = items[i]!;
      if (other >= h || faces[nextOf(other)] !== b || faces[nextOf(nextOf(other))] !== c) continue;
      again.push(h / 3);
      break;
    }
  }
  return { twins, isCrowded, again };
}

export const hasCrowdedEdges = (faces: Uint32Array, corners: number): boolean => pairEdges(faces, corners).isCrowded;

/** Two skins that are that near are one. */
const SAME_MM = 2 * WELD_MM;
/**
 * The faces of each body that is there already, hollows and all. Its triangles may be others, and so may its corners: it goes by
 * where its skin is, and which way that looks.
 */
function* copiesIn(solid: Solid): Generator<void, number[], void> {
  const { faces, bodies, bodyOf } = solid;
  const own: { faces: number[]; box: Box3 }[] = [];
  const at = new Vector3();
  for (let h = 0; h < faces.length; h++) {
    if (h % AT_ONCE === 0) yield;
    const face = Math.floor(h / 3);
    const group = (own[bodies[bodyOf[face]!]!.group] ??= { faces: [], box: new Box3() });
    if (h % 3 === 0) group.faces.push(face);
    group.box.expandByPoint(cornerOf(solid, h, at));
  }
  const look = new Vector3();
  const copies = new Set<number>();
  for (let i = own.length - 1; i >= 0; i--) {
    const near = own[i]!.box.clone().expandByScalar(SAME_MM);
    const others = [...own.keys()].filter((j) => j !== i && !copies.has(j) && near.intersectsBox(own[j]!.box));
    if (others.length === 0) continue;
    yield* prepare(solid);
    const isOnThem = (spot: Vector3) => others.map((j) => gridsOf(solid)[j]!).some((grid) => grid.distance(spot, SAME_MM) < SAME_MM && grid.normalOf(grid.nearest, look).dot(at) > 0.99);
    let isCopy = true;
    for (const [count, face] of own[i]!.faces.entries()) {
      if (count % 128 === 0) yield;
      const corners = [0, 1, 2].map((k) => cornerOf(solid, face * 3 + k, new Vector3())) as [Vector3, Vector3, Vector3];
      const middle = corners.reduce((sum, corner) => sum.addScaledVector(corner, 1 / 3), new Vector3());
      at.copy(corners[1]).sub(corners[0]).cross(look.copy(corners[2]).sub(corners[0]));
      // One that is flat to a line looks any way.
      if (at.length() < WELD_MM * Math.max(...corners.map((corner) => corner.distanceTo(middle)))) continue;
      at.normalize();
      // Right at a corner, other faces are as near.
      if (!(isCopy = [middle, ...corners.map((corner) => corner.lerp(middle, 0.05))].every(isOnThem))) break;
    }
    if (isCopy) copies.add(i);
  }
  return [...copies].sort((a, b) => a - b).flatMap((i) => own[i]!.faces);
}

/** Numbers what hangs together: `count` things, of which each names its neighbors. */
export function connected(count: number, neighbors: (one: number, visit: (other: number) => void) => void, takes: (one: number) => boolean = () => true): { of: Int32Array; groups: number } {
  const of = new Int32Array(count).fill(-1);
  let groups = 0;
  const waiting: number[] = [];
  const visit = (other: number) => {
    if (of[other]! >= 0 || !takes(other)) return;
    of[other] = groups;
    waiting.push(other);
  };
  for (let one = 0; one < count; one++) {
    if (of[one]! >= 0 || !takes(one)) continue;
    visit(one);
    while (waiting.length > 0) neighbors(waiting.pop()!, visit);
    groups++;
  }
  return { of, groups };
}

const cornerOf = ({ points, faces }: Pick<Solid, 'points' | 'faces'>, halfEdge: number, to: Vector3): Vector3 => to.fromArray(points, faces[halfEdge]! * 3);

/** A part is read again for each pair it is in. */
const known = new WeakMap<BufferGeometry, Solid>();

/** Reads a mesh in meters as a model has it. */
export function* solidOf(geometry: BufferGeometry): Generator<void, Solid, void> {
  const before = known.get(geometry);
  if (before) return before;
  const { points, faces } = yield* weld(geometry);
  yield;
  const { twins, isCrowded, again } = pairEdges(faces, points.length / 3);
  yield;
  const { of: bodyOf, groups: count } = connected(faces.length / 3, (face, visit) => {
    for (const k of [0, 1, 2]) if (twins[face * 3 + k]! >= 0) visit(Math.floor(twins[face * 3 + k]! / 3));
  });
  yield;
  const box = new Box3();
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  for (let p = 0; p < points.length; p += 3) box.expandByPoint(a.fromArray(points, p));
  const bodies = Array.from({ length: count }, (): Body => ({ volumeMm3: 0, center: new Vector3(), group: -1 }));
  // From the middle, so that what is far from the origin is as exact.
  const middle = box.getCenter(new Vector3());
  for (let face = 0; face < faces.length / 3; face++) {
    const body = bodies[bodyOf[face]!]!;
    for (const [k, to] of [a, b, c].entries()) cornerOf({ points, faces }, face * 3 + k, to).sub(middle);
    const volume = a.dot(b.clone().cross(c)) / 6;
    body.volumeMm3 += volume;
    body.center.addScaledVector(a.add(b).add(c), volume / 4);
    if (face % AT_ONCE === 0) yield;
  }
  for (const body of bodies) body.center.divideScalar(body.volumeMm3 || 1).add(middle);
  yield;
  const openEdges = twins.reduce((sum, twin) => sum + (twin < 0 ? 1 : 0), 0);
  const solid = { points, faces, twins, openEdges, isCrowded, again, bodies, bodyOf, box };
  if (openEdges === 0) yield* groupBodies(solid);
  if (again.length === 0 && bodies.length > 1 && bodies.every(({ group }) => group >= 0)) again.push(...(yield* copiesIn(solid)));
  known.set(geometry, solid);
  yield;
  return solid;
}

export const volumeOf = ({ bodies }: Pick<Solid, 'bodies'>): number => bodies.reduce((sum, { volumeMm3 }) => sum + volumeMm3, 0);
/** What has less than that in it is a crumb. */
export const CRUMB_MM3 = 1;
/** Why nobody can know what is in a mesh. All the checks go by this: none of them answers where another one gave up. */
export type Fault = 'again' | 'open' | 'inside-out' | 'nothing' | 'crossed';
export function* faultOf(solid: Solid): Generator<void, Fault | null, void> {
  if (solid.again.length > 0) return 'again';
  if (solid.openEdges > 0) return 'open';
  if (solid.bodies.some(({ group }) => group < 0)) return 'inside-out';
  if (volumeOf(solid) < CRUMB_MM3) return 'nothing';
  return (yield* turnedIn(solid)).mm2 < TURNED_MM2 ? null : 'crossed';
}

/** Less than that is a fold in a tight bend. */
const TURNED_MM2 = 4;
/** Of a mesh with more faces, all the large ones, and some of the others. */
const MOST_FACES = 8192;
const BEHIND_MM = 0.002;
/** By its faces: they are the same once it lies on the plate. */
const turnedFaces = new WeakMap<Uint32Array, { faces: number[]; mm2: number }>();
/**
 * The faces that have nothing solid behind them, in a body that is not inside out: it goes across itself, and a piece of it
 * is. Some slicers fill that, and others do not.
 */
export function* turnedIn(solid: Solid): Generator<void, { faces: number[]; mm2: number }, void> {
  const { points, faces, bodies, bodyOf } = solid;
  const before = turnedFaces.get(faces);
  if (before) return before;
  yield* prepare(solid);
  const count = faces.length / 3;
  const [a, b, c, at] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  /** To the middle of a face, and twice its area the way that it looks. */
  const look = (face: number): Vector3 => {
    a.fromArray(points, faces[face * 3]! * 3);
    b.fromArray(points, faces[face * 3 + 1]! * 3);
    c.fromArray(points, faces[face * 3 + 2]! * 3);
    at.copy(a).add(b).add(c).divideScalar(3);
    return b.sub(a).cross(c.sub(a));
  };
  const areas = new Float64Array(count);
  for (let face = 0; face < count; face++) {
    areas[face] = look(face).length() / 2;
    if (face % AT_ONCE === 0) yield;
  }
  const every = Math.ceil(count / MOST_FACES);
  const large = (4 * areas.reduce((sum, mm2) => sum + mm2, 0)) / count;
  const found = { faces: [] as number[], mm2: 0 };
  for (let face = 0, asked = 0; face < count; face++) {
    const isLarge = areas[face]! > large;
    // One that is flat to a line has nothing behind it.
    if ((!isLarge && face % every !== 0) || areas[face]! < WELD_MM) continue;
    if (++asked % 128 === 0) yield;
    const back = look(face).normalize().negate();
    const grid = gridsOf(solid)[bodies[bodyOf[face]!]!.group]!;
    at.addScaledVector(back, BEHIND_MM);
    // From most of them, one look is enough: the far side is seen from behind.
    if (grid.crossings(at, back, FAR_MM, true)[0]?.out || isIn(grid, at)) continue;
    found.faces.push(face);
    found.mm2 += areas[face]! * (isLarge ? 1 : every);
  }
  turnedFaces.set(faces, found);
  return found;
}

/** What is inside out is a hollow of the smallest body around it. */
function* groupBodies({ points, faces, bodies, bodyOf }: Solid): Generator<void, void, void> {
  const full = bodies.flatMap((body, i) => (body.volumeMm3 >= 0 ? [{ body, i }] : []));
  full.forEach(({ body }, group) => void (body.group = group));
  if (full.length === bodies.length) return;
  const around: { body: Body; grid: RayGrid }[] = [];
  for (const { body, i } of full) around.push({ body, grid: yield* gridOf(points, faces, (face) => bodyOf[face] === i) });
  around.sort((a, b) => a.body.volumeMm3 - b.body.volumeMm3);
  const at = new Vector3();
  for (const [i, body] of bodies.entries()) {
    if (body.volumeMm3 >= 0) continue;
    cornerOf({ points, faces }, bodyOf.indexOf(i) * 3, at);
    body.group = around.find(({ grid }) => isIn(grid, at))?.body.group ?? -1;
    yield;
  }
}

function gridOf(points: Float64Array, faces: Uint32Array, takes?: (face: number) => boolean): Generator<void, RayGrid, void> {
  const index = takes ? faces.filter((_, h) => takes(Math.floor(h / 3))) : faces;
  return RayGrid.inSteps(new BufferGeometry().setAttribute('position', new BufferAttribute(points, 3)).setIndex(new BufferAttribute(index, 1)));
}

const grids = new WeakMap<Solid, RayGrid[]>();
/** What rays are cast against: one grid for each group, as those of two bodies may lie in one another. To call before anything that asks where a point or a ray is. */
export function* prepare(solid: Solid): Generator<void, void, void> {
  const { points, faces, bodies, bodyOf } = solid;
  if (grids.has(solid)) return;
  const groups = 1 + bodies.reduce((most, { group }) => Math.max(most, group), -1);
  const all = groups === 1 && bodies.every(({ group }) => group === 0);
  const made: RayGrid[] = [];
  for (let own = 0; own < groups; own++) made.push(yield* gridOf(points, faces, all ? undefined : (face) => bodies[bodyOf[face]!]!.group === own));
  grids.set(solid, made);
}
export const gridsOf = (solid: Solid): RayGrid[] => grids.get(solid)!;

const surfaces = new WeakMap<Solid, RayGrid>();
/** All of its faces, also of a mesh that has no inside: only how far they are can be asked of it. */
export function* surfaceOf(solid: Solid): Generator<void, RayGrid, void> {
  const own = surfaces.get(solid) ?? (yield* gridOf(solid.points, solid.faces));
  surfaces.set(solid, own);
  return own;
}

/** Along no axis, and along no diagonal: a ray that goes along a face says nothing. */
const ASKEW = [new Vector3(0.3713, 0.7921, 0.4847), new Vector3(-0.6517, 0.2339, 0.7216), new Vector3(0.5129, -0.6863, -0.5158)].map((way) => way.normalize()) as [Vector3, Vector3, Vector3];
const FAR_MM = 1e5;

/** Whether a point is in what one of the grids has. */
export function isIn(grid: RayGrid, at: Vector3): boolean {
  const sees = (way: Vector3) => grid.crossings(at, way, FAR_MM).reduce((sum, { out }) => sum + (out ? 1 : -1), 0) > 0;
  // One of them may slip along an edge: two decide.
  const first = sees(ASKEW[0]);
  return first === sees(ASKEW[1]) ? first : sees(ASKEW[2]);
}

/** `besides` leaves one group out: what is asked is then if another one is there. */
export const isInside = (solid: Solid, at: Vector3, besides?: number): boolean => gridsOf(solid).some((grid, group) => group !== besides && isIn(grid, at));

/** From where to where a ray is in the solid, and how the face looks where it comes in and where it goes out; null when the ray began or ended inside. */
export type Stretch = { fromMm: number; toMm: number; inBy: Vector3 | null; outBy: Vector3 | null };
/** Two bodies that are this near are one for the printer. */
export const TOUCH_MM = 0.05;

/** The nearest first. Nothing is found within `farMm` when the ray is wholly outside, and also when it is wholly inside: `isInside` tells. */
export function crossedBy(solid: Solid, from: Vector3, way: Vector3, farMm: number): Stretch[] {
  const all: Stretch[] = [];
  for (const grid of gridsOf(solid)) {
    let open: Stretch | null = null;
    let first = true;
    for (const { atM: mm, out, face } of grid.crossings(from, way, farMm)) {
      const by = () => grid.normalOf(face, new Vector3());
      if (!out) open ??= { fromMm: mm, toMm: farMm, inBy: by(), outBy: null };
      else if (open || first) {
        all.push({ fromMm: 0, inBy: null, ...open, toMm: mm, outBy: by() });
        open = null;
      }
      first = false;
    }
    if (open) all.push(open);
  }
  if (all.length < 2) return all;
  const merged: Stretch[] = [];
  for (const one of all.sort((a, b) => a.fromMm - b.fromMm)) {
    const last = merged.at(-1);
    if (!last || one.fromMm > last.toMm + 1e-6) merged.push(one);
    else if (one.toMm > last.toMm) Object.assign(last, { toMm: one.toMm, outBy: one.outBy });
  }
  return merged;
}

/** How far ahead a ray comes into another group than this one; `Infinity` when it does not up to there. */
export function nextIn(solid: Solid, from: Vector3, way: Vector3, farMm: number, besides: number): number {
  let nearest = Infinity;
  for (const [group, grid] of gridsOf(solid).entries()) {
    if (group === besides) continue;
    const [first] = grid.crossings(from, way, Math.min(farMm, nearest), true);
    if (first && !first.out) nearest = Math.min(nearest, first.atM);
  }
  return nearest;
}

/** Turns it as it is printed, and puts it down on the plate. */
export function layDown(solid: Solid, turn: Quaternion): Lying {
  const points = new Float64Array(solid.points.length);
  const at = new Vector3();
  const box = new Box3();
  for (let p = 0; p < points.length; p += 3) {
    at.fromArray(solid.points, p).applyQuaternion(turn).toArray(points, p);
    box.expandByPoint(at);
  }
  const lowest = box.min.y;
  for (let p = 1; p < points.length; p += 3) points[p]! -= lowest;
  box.translate(new Vector3(0, -lowest, 0));
  const back = turn.clone().invert();
  const toModel = (from: Vector3) => new Vector3(from.x, from.y + lowest, from.z).applyQuaternion(back);
  const toPlate = (from: Vector3) => from.clone().applyQuaternion(turn).sub(new Vector3(0, lowest, 0));
  const bodies = solid.bodies.map((body) => ({ ...body, center: toPlate(body.center) }));
  return { ...solid, points, box, bodies, toModel, toPlate, ...looksOf({ points, faces: solid.faces, twins: solid.twins }) };
}

/** How each face looks. One that is flat to a line looks like the one across its longest side. */
function looksOf({ points, faces, twins }: Pick<Solid, 'points' | 'faces' | 'twins'>): Pick<Lying, 'normals' | 'areas'> {
  const count = faces.length / 3;
  const [normals, areas] = [new Float64Array(faces.length), new Float64Array(count)];
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  /** Of the faces that are flat: the face, and the one to look at. */
  let flat: [face: number, across: number][] = [];
  for (let face = 0; face < count; face++) {
    for (const [k, to] of [a, b, c].entries()) cornerOf({ points, faces }, face * 3 + k, to);
    const sides = [a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)];
    const longest = Math.max(...sides);
    const out = b.sub(a).cross(c.sub(a));
    areas[face] = out.length() / 2;
    // Under the size two corners are joined at, which way it looks is chance.
    if (out.length() > longest * WELD_MM) out.normalize().toArray(normals, face * 3);
    else flat.push([face, Math.floor(twins[face * 3 + sides.indexOf(longest)]! / 3)]);
  }
  for (let left = Infinity; flat.length < left; ) {
    left = flat.length;
    flat = flat.filter(([face, across]) => {
      if (across < 0 || (normals[across * 3] === 0 && normals[across * 3 + 1] === 0 && normals[across * 3 + 2] === 0)) return true;
      normals.copyWithin(face * 3, across * 3, across * 3 + 3);
      return false;
    });
  }
  return { normals, areas };
}

export type Corner = [x: number, z: number];
/** A line around a section, seen from above. A hole has an area under 0. */
export type Loop = { corners: Corner[]; areaMm2: number; box: { minX: number; maxX: number; minZ: number; maxZ: number }; group: number };

/** What is solid at each of these heights, the lowest first. */
export function* sectionsAt(solid: Lying, heightsMm: number[]): Generator<void, Loop[][], void> {
  const { points, faces } = solid;
  const count = faces.length / 3;
  const heightOf = (h: number) => points[faces[h]! * 3 + 1]!;
  /** The first of the heights that is not under this one. */
  const from = (y: number) => {
    let [low, high] = [0, heightsMm.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (heightsMm[middle]! < y) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const crossed: number[][] = heightsMm.map(() => []);
  for (let face = 0; face < count; face++) {
    const ys = [heightOf(face * 3), heightOf(face * 3 + 1), heightOf(face * 3 + 2)];
    const top = Math.max(...ys);
    for (let i = from(Math.min(...ys)); i < heightsMm.length && heightsMm[i]! < top; i++) crossed[i]!.push(face);
    if (face % 1024 === 0) yield;
  }
  const seen = new Int32Array(count).fill(-1);
  const sections: Loop[][] = [];
  for (const [i, y] of heightsMm.entries()) {
    sections.push(loopsAt(solid, y, crossed[i]!, seen, i));
    yield;
  }
  return sections;
}

/** Walks from face to face: into each where its edge goes down through the height, and out where one goes up. */
function loopsAt({ points, faces, twins, bodyOf, bodies }: Lying, y: number, crossed: number[], seen: Int32Array, mark: number): Loop[] {
  const loops: Loop[] = [];
  for (const first of crossed) {
    if (seen[first] === mark) continue;
    const corners: Corner[] = [];
    let [twice, lastX, lastZ] = [0, 0, 0];
    let [minX, maxX, minZ, maxZ] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let face = first; seen[face] !== mark; ) {
      seen[face] = mark;
      // The corners of the edge that goes up through this height.
      const at = face * 3;
      const over0 = points[faces[at]! * 3 + 1]! > y;
      const over1 = points[faces[at + 1]! * 3 + 1]! > y;
      const over2 = points[faces[at + 2]! * 3 + 1]! > y;
      const up = !over0 && over1 ? at : !over1 && over2 ? at + 1 : at + 2;
      const a = faces[up]! * 3;
      const b = faces[nextOf(up)]! * 3;
      const share = (y - points[a + 1]!) / (points[b + 1]! - points[a + 1]!);
      const x = points[a]! + share * (points[b]! - points[a]!);
      const z = points[a + 2]! + share * (points[b + 2]! - points[a + 2]!);
      twice += lastZ * x - lastX * z;
      lastX = x;
      lastZ = z;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
      corners.push([x, z]);
      // Past the gap of an open mesh there is nothing to walk on.
      if (twins[up]! < 0) break;
      face = Math.floor(twins[up]! / 3);
    }
    const [x, z] = corners[0]!;
    twice += lastZ * x - lastX * z;
    loops.push({ corners, areaMm2: twice / 2, box: { minX, maxX, minZ, maxZ }, group: bodies[bodyOf[first]!]!.group });
  }
  return loops;
}

/** The outline around some corners, without what is hollow in it. */
export function hullOf(corners: Corner[]): Corner[] {
  const sorted = [...corners].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const side = (all: Corner[]) => {
    const way: Corner[] = [];
    for (const [x, z] of all) {
      for (; way.length > 1; way.pop()) {
        const [[ax, az], [bx, bz]] = [way.at(-2)!, way.at(-1)!];
        if ((bx - ax) * (z - az) - (bz - az) * (x - ax) > 1e-9) break;
      }
      way.push([x, z]);
    }
    return way.slice(0, -1);
  };
  return [...side(sorted), ...side(sorted.reverse())];
}

/** How far a point is over a side of an outline: under 0 on the inside. */
function overSide(hull: Corner[], i: number, [x, z]: Corner): number {
  const [[ax, az], [bx, bz]] = [hull[i]!, hull[(i + 1) % hull.length]!];
  return ((bz - az) * (x - ax) - (bx - ax) * (z - az)) / Math.hypot(bx - ax, bz - az);
}

/** Between two straight edges on both sides of it. A round outline has thousands of corners, so that none is looked at twice. */
export function narrowest(hull: Corner[]): number {
  if (hull.length < 3) return 0;
  let best = Infinity;
  for (let i = 0, far = 1; i < hull.length; i++) {
    const width = (corner: number) => -overSide(hull, i, hull[corner % hull.length]!);
    // Around the outline, the corner across from a side only goes forward.
    far = Math.max(far, i + 1);
    while (width(far + 1) > width(far)) far++;
    best = Math.min(best, width(far));
  }
  return best;
}

/** The two corners that are the farthest apart, and how far. */
export function longest(hull: Corner[]): { mm: number; ends: [Corner, Corner] } {
  const [xs, zs] = [Float64Array.from(hull, ([x]) => x), Float64Array.from(hull, ([, z]) => z)];
  let [square, a, b] = [0, 0, 0];
  for (let i = 0; i < xs.length; i++) {
    for (let j = i + 1; j < xs.length; j++) {
      const own = (xs[j]! - xs[i]!) ** 2 + (zs[j]! - zs[i]!) ** 2;
      if (own > square) [square, a, b] = [own, i, j];
    }
  }
  return { mm: Math.sqrt(square), ends: [hull[a] ?? [0, 0], hull[b] ?? [0, 0]] };
}
/** How far out of an outline a point is, at least; 0 inside. */
export const outOf = (hull: Corner[], corner: Corner): number => (hull.length < 3 ? Infinity : Math.max(0, ...hull.map((_, i) => overSide(hull, i, corner))));
