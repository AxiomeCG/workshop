/** The bodies of a mesh as a slicer takes them: which of them hang together, and which only nearly touch. */

import { Box3, Vector3 } from 'three';
import { connected, gridsOf, isInside, prepare, TOUCH_MM, type Lying } from './solid';

/** Closer than that, two sides that are printed together may come out as one. */
export const FUSES_MM = 0.35;

/** A body with its hollows. */
export type Piece = {
  volumeMm3: number;
  box: Box3;
  /** Its lowest corner, and how high that is. */
  lowest: number;
  lowMm: number;
  /** The lowest place where it touches another one. */
  joinsMm: number;
  touches: number[];
  /** Those that it nearly touches. */
  near: { other: number; mm: number; at: Vector3 }[];
};

export function* piecesOf(lying: Lying): Generator<void, Piece[], void> {
  const { faces, bodies, bodyOf, points } = lying;
  yield* prepare(lying);
  const pieces = gridsOf(lying).map((): Piece => ({ volumeMm3: 0, box: new Box3(), lowest: 0, lowMm: Infinity, joinsMm: Infinity, touches: [], near: [] }));
  yield;
  for (const { group, volumeMm3 } of bodies) pieces[group]!.volumeMm3 += volumeMm3;
  const at = new Vector3();
  faces.forEach((corner, h) => {
    const piece = pieces[bodies[bodyOf[Math.floor(h / 3)]!]!.group]!;
    piece.box.expandByPoint(at.fromArray(points, corner * 3));
    if (at.y < piece.lowMm) [piece.lowest, piece.lowMm] = [corner, at.y];
  });
  for (const [a, one] of pieces.entries()) {
    const room = one.box.clone().expandByScalar(FUSES_MM);
    for (let b = a + 1; b < pieces.length; b++) {
      const other = pieces[b]!;
      if (!room.intersectsBox(other.box)) continue;
      let nearest = { mm: Infinity, at: new Vector3() };
      let lowMm = Infinity;
      for (const [from, to] of [[a, b], [b, a]] as const) {
        const grid = gridsOf(lying)[to]!;
        const around = pieces[to]!.box.clone().expandByScalar(FUSES_MM);
        let count = 0;
        for (const probe of probesOf(lying, from)) {
          if (++count % 64 === 0) yield;
          if (!around.containsPoint(probe)) continue;
          const off = grid.distance(probe, FUSES_MM);
          const apartMm = off === Infinity && isInside(lying, probe, from) ? 0 : off;
          if (apartMm <= TOUCH_MM) lowMm = Math.min(lowMm, probe.y);
          if (apartMm < nearest.mm) nearest = { mm: apartMm, at: probe.clone() };
        }
      }
      if (nearest.mm <= TOUCH_MM) {
        one.touches.push(b);
        other.touches.push(a);
        one.joinsMm = Math.min(one.joinsMm, lowMm);
        other.joinsMm = Math.min(other.joinsMm, lowMm);
      } else if (nearest.mm < FUSES_MM) one.near.push({ other: b, ...nearest });
    }
  }
  return pieces;
}

/** The corners of a piece, and points all over it. The same vector each time. */
export function* probesOf(lying: Lying, group: number): Generator<Vector3, void, void> {
  const { points, faces, bodies, bodyOf } = lying;
  const at = new Vector3();
  const seen = new Set<number>();
  for (let h = 0; h < faces.length; h++) {
    const corner = faces[h]!;
    if (bodies[bodyOf[Math.floor(h / 3)]!]!.group !== group || seen.has(corner)) continue;
    seen.add(corner);
    yield at.fromArray(points, corner * 3);
  }
  const grid = gridsOf(lying)[group]!;
  for (const { at: on } of grid.pointsOn(Math.max(0.5, grid.areaM2 / 4000))) yield on;
}

/** The pieces that hang together, by their numbers. */
export function clustersOf(pieces: Piece[]): number[][] {
  const { of, groups } = connected(pieces.length, (one, visit) => pieces[one]!.touches.forEach(visit));
  return Array.from({ length: groups }, (_, cluster) => pieces.flatMap((_, i) => (of[i] === cluster ? [i] : [])));
}
