/** What is in a box of a solid, as a closed mesh again. */

import { Box3, BufferAttribute, BufferGeometry, Quaternion, ShapeUtils, Vector2, Vector3 } from 'three';
import { hasCrowdedEdges, layDown, nextOf, solidOf, type Lying, type Solid } from './solid';

/** When a cut comes out open, or with more than two faces at an edge, as where it goes along a face, it is made again a little aside. */
const ASIDE_MM = [0, 0.0006, -0.0009, 0.0137, -0.0219, 0.0431];
type Cut = Lying & { /** Its corners, where they were. */ cutPoints: Float64Array };

/** Closed where the sides of the box go through, and put down on the plate. Only bodies that meet at an edge still have the faces of both there. */
export function* cutClosed(whole: Solid, box: Box3): Generator<void, Cut | 'nothing' | 'open', void> {
  let crowded: Cut | null = null;
  for (const aside of ASIDE_MM) {
    const cut = yield* cutOut(whole, box.clone().translate(new Vector3().setScalar(aside)));
    if (!cut) return 'nothing';
    const solid = yield* solidOf(cut);
    if (solid.openEdges > 0 || !turnFlats(solid) || solid.bodies.some(({ group }) => group < 0)) continue;
    const closed = { ...layDown(solid, new Quaternion()), cutPoints: solid.points };
    if (!hasCrowdedEdges(solid.faces, solid.points.length / 3)) return closed;
    crowded ??= closed;
  }
  return crowded ?? 'open';
}

/** What is under it is the rounding of a face without a surface. */
const FLAT_MM2 = 1e-9;

/**
 * Three corners on a straight line make a face without a surface, which no file keeps: the mesh would be open there. Such a
 * face gives the corner in its middle to the face across its longest side. False when one of them is left.
 */
function turnFlats({ points, faces, twins }: Solid): boolean {
  const at = (h: number) => new Vector3().fromArray(points, faces[h]! * 3);
  /** Of a face that is flat, its longest side; null for any other. */
  const longestOf = (face: number): number | null => {
    const sides = [face * 3, face * 3 + 1, face * 3 + 2];
    const long = sides.map((h) => at(h).distanceTo(at(nextOf(h))));
    const twice = at(sides[1]!).sub(at(sides[0]!)).cross(at(sides[2]!).sub(at(sides[0]!))).length();
    return twice < FLAT_MM2 ? sides[long.indexOf(Math.max(...long))]! : null;
  };
  const pair = (a: number, b: number) => void ([twins[a], twins[b]] = [b, a]);
  let flats = Array.from({ length: faces.length / 3 }, (_, face) => face).filter((face) => longestOf(face) !== null);
  for (let left = Infinity; flats.length > 0 && flats.length < left; ) {
    left = flats.length;
    for (const face of flats) {
      const ca = longestOf(face);
      if (ca === null) continue;
      const ac = twins[ca]!;
      const other = Math.floor(ac / 3);
      // That one has to be turned first, from its own longest side.
      if (other === face || longestOf(other) !== null) continue;
      const [ab, bc, cd, da] = [nextOf(ca), nextOf(nextOf(ca)), nextOf(ac), nextOf(nextOf(ac))];
      const [a, b, c, d] = [faces[ab]!, faces[bc]!, faces[ca]!, faces[da]!];
      const [twinAb, twinBc, twinCd, twinDa] = [twins[ab]!, twins[bc]!, twins[cd]!, twins[da]!];
      if (b === d) continue;
      const [first, second] = [face * 3, other * 3];
      faces.set([a, b, d], first);
      faces.set([b, c, d], second);
      pair(first, twinAb);
      pair(first + 1, second + 2);
      pair(first + 2, twinDa);
      pair(second, twinBc);
      pair(second + 1, twinCd);
    }
    flats = Array.from({ length: faces.length / 3 }, (_, face) => face).filter((face) => longestOf(face) !== null);
  }
  return flats.length === 0;
}

/** In meters, out of millimeters. */
export function toGeometry(points: ArrayLike<number>, faces: number[]): BufferGeometry {
  const numbers = new Map<number, number>();
  const index = faces.map((corner) => {
    const known = numbers.get(corner);
    if (known !== undefined) return known;
    numbers.set(corner, numbers.size);
    return numbers.size - 1;
  });
  const position = new Float32Array(numbers.size * 3);
  for (const [corner, i] of numbers) for (const axis of [0, 1, 2]) position[i * 3 + axis] = points[corner * 3 + axis]! / 1000;
  return new BufferGeometry().setAttribute('position', new BufferAttribute(position, 3)).setIndex(index);
}

/** In meters; null when there is nothing. */
function* cutOut({ points: corners, faces, bodies, bodyOf }: Solid, { min, max }: Box3): Generator<void, BufferGeometry | null, void> {
  const points = Array.from(corners);
  const left: number[] = [];
  // Each body by itself: the outlines of two that are in one another cross.
  for (const group of new Set(bodies.map((body) => body.group))) {
    let own = Array.from(faces).filter((_, h) => bodies[bodyOf[Math.floor(h / 3)]!]!.group === group);
    for (const axis of [0, 2, 1]) {
      for (const [at, side] of [[min.getComponent(axis), 1], [max.getComponent(axis), -1]] as const) {
        own = clip(points, own, axis, at, side);
        yield;
      }
    }
    for (const corner of own) left.push(corner);
  }
  return left.length > 0 ? toGeometry(points, left) : null;
}

/** No corner may be that near to a cut: it would be neither on one side nor on the other. */
const CLEAR_MM = 1e-4;

/** The faces on one side of a plane across an axis, and new ones in the plane. Their corners are added to `points`. */
function clip(points: number[], faces: number[], axis: number, wantedMm: number, side: 1 | -1): number[] {
  const heights = Array.from(new Set(faces), (corner) => points[corner * 3 + axis]!);
  let at = wantedMm;
  for (let i = 1; heights.some((value) => Math.abs(value - at) < CLEAR_MM); i++) at = wantedMm + CLEAR_MM * 3.7 * i * (i % 2 === 0 ? 1 : -1);
  if (heights.every((value) => (value - at) * side > 0)) return faces;
  const keeps = (corner: number) => (points[corner * 3 + axis]! - at) * side > 0;

  const count = points.length / 3;
  const crossings = new Map<number, number>();
  /** The same corner for both faces of an edge. */
  const crossing = (a: number, b: number): number => {
    const [from, to] = a < b ? [a, b] : [b, a];
    const known = crossings.get(from * count + to);
    if (known !== undefined) return known;
    const share = (at - points[from * 3 + axis]!) / (points[to * 3 + axis]! - points[from * 3 + axis]!);
    const corner = points.length / 3;
    for (const k of [0, 1, 2]) points.push(k === axis ? at : points[from * 3 + k]! + share * (points[to * 3 + k]! - points[from * 3 + k]!));
    crossings.set(from * count + to, corner);
    return corner;
  };
  const left: number[] = [];
  /** Around the new faces: of each new corner, the one after it. */
  const after = new Map<number, number>();
  for (let i = 0; i < faces.length; i += 3) {
    const own = [faces[i]!, faces[i + 1]!, faces[i + 2]!];
    const kept = own.filter(keeps).length;
    if (kept === 3) left.push(...own);
    if (kept === 0 || kept === 3) continue;
    // From the corner that is alone on its side.
    const first = own.findIndex((corner) => keeps(corner) === (kept === 1));
    const [a, b, c] = [own[first]!, own[(first + 1) % 3]!, own[(first + 2) % 3]!];
    const [ab, ca] = [crossing(a, b), crossing(c, a)];
    if (kept === 1) {
      left.push(a, ab, ca);
      after.set(ca, ab);
    } else {
      left.push(b, c, ca, b, ca, ab);
      after.set(ab, ca);
    }
  }
  for (const corner of capOf(points, after, axis, side)) left.push(corner);
  return left;
}

/** A line around what is cut, as it is seen from outside of the piece. A hole has an area under 0. */
type Ring = { corners: number[]; flat: Vector2[]; area: number; /** Which of its corners do not lie on a straight line. */ bends: number[] };

function capOf(points: number[], after: Map<number, number>, axis: number, side: 1 | -1): number[] {
  const [u, v] = side === 1 ? [(axis + 2) % 3, (axis + 1) % 3] : [(axis + 1) % 3, (axis + 2) % 3];
  const flatOf = (corner: number) => new Vector2(points[corner * 3 + u]!, points[corner * 3 + v]!);
  const waiting = new Set(after.keys());
  const rings: Ring[] = [];
  for (const first of after.keys()) {
    const corners: number[] = [];
    for (let corner: number | undefined = first; corner !== undefined && waiting.delete(corner); corner = after.get(corner)) corners.push(corner);
    const flat = corners.map(flatOf);
    if (corners.length > 0) rings.push({ corners, flat, area: ShapeUtils.area(flat), bends: bendsOf(flat) });
  }
  const wide = rings.filter(({ bends }) => bends.length > 2);
  const outlines = wide.filter(({ area }) => area >= 0).map((ring) => ({ ring, holes: [] as Ring[] }));
  for (const hole of wide.filter(({ area }) => area < 0)) {
    const [around] = outlines.filter(({ ring }) => isAround(ring, hole)).sort((a, b) => a.ring.area - b.ring.area);
    around?.holes.push(hole);
  }
  // One without a surface is closed too: the faces beside it are there.
  const folds = rings.filter(({ bends }) => bends.length <= 2).flatMap(({ corners }) => corners.slice(2).flatMap((corner, i) => [corners[0]!, corners[i + 1]!, corner]));
  return [...folds, ...outlines.flatMap(({ ring, holes }) => filled([ring, ...holes], after, flatOf))];
}

/** The corners where a ring turns. With the others, those on a straight line, a triangulation goes wrong by chance. */
function bendsOf(flat: Vector2[]): number[] {
  // The farthest one from any point surely is one: no other lies beyond it.
  const first = flat.reduce((best, at, i) => (at.distanceToSquared(flat[0]!) > flat[best]!.distanceToSquared(flat[0]!) ? i : best), 0);
  const bends = [first];
  for (let step = 1; step < flat.length; step++) {
    const i = (first + step) % flat.length;
    const [a, b, c] = [flat[bends.at(-1)!]!, flat[i]!, flat[(i + 1) % flat.length]!];
    const long = a.distanceTo(c);
    const aside = long > CLEAR_MM ? Math.abs((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / long : a.distanceTo(b);
    if (aside >= CLEAR_MM) bends.push(i);
  }
  return bends;
}

/** Most of its corners: one of them may be on the line. */
const isAround = (ring: Ring, { flat }: Ring): boolean => flat.filter((at) => isWithin(ring, at)).length > flat.length / 2;

function isWithin({ flat }: Ring, { x, y }: Vector2): boolean {
  let inside = false;
  for (let i = 0, j = flat.length - 1; i < flat.length; j = i++) {
    const [a, b] = [flat[i]!, flat[j]!];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

type Face = [number, number, number];

/** Faces between an outline and its holes. They use every corner, also those on a straight line: the faces beside them do. */
function filled(rings: Ring[], after: Map<number, number>, flatOf: (corner: number) => Vector2): number[] {
  const corners = rings.flatMap((ring) => ring.corners);
  const used = rings.flatMap((ring) => ring.bends.map((i) => ring.corners[i]!));
  const [outline, ...holes] = rings.map(({ flat, bends }) => bends.map((i) => flat[i]!));
  const found = ShapeUtils.triangulateShape(outline!, holes).map((face) => face.map((i) => used[i]!) as Face);
  const twice = found.reduce((sum, [a, b, c]) => sum + flatOf(b).sub(flatOf(a)).cross(flatOf(c).sub(flatOf(a))), 0);
  const faces = twice < 0 ? found.map(([a, b, c]): Face => [a, c, b]) : found;

  const count = corners.reduce((most, corner) => Math.max(most, corner), 0) + 1;
  const sides = new Set(faces.flatMap(([a, b, c]) => [a * count + b, b * count + c, c * count + a]));
  /** What the outline has between two corners that were joined straight. */
  const skipped = (from: number, to: number): number[] => {
    const between: number[] = [];
    if (sides.has(to * count + from)) return between;
    for (let corner = after.get(from); corner !== undefined && corner !== to; corner = after.get(corner)) if (between.push(corner) > corners.length) return [];
    return between;
  };
  const closed: number[] = [];
  while (faces.length > 0) {
    const [a, b, c] = faces.pop()!;
    const short = ([[a, b, c], [b, c, a], [c, a, b]] as Face[]).map(([from, to, across]) => ({ from, to, across, between: skipped(from, to) })).find(({ between }) => between.length > 0);
    if (!short) {
      closed.push(a, b, c);
      continue;
    }
    const line = [short.from, ...short.between, short.to];
    line.slice(1).forEach((to, i) => faces.push([line[i]!, to, short.across]));
    // The sides that go across are new, and have both of their faces.
    for (const corner of short.between) sides.add(corner * count + short.across).add(short.across * count + corner);
  }
  return closed;
}
