/** A small piece cut out of a part, to print before the whole of it: closed again where it was cut, and lying as the part does. */

import { Box3, Quaternion, Vector3, type BufferGeometry } from 'three';
import type { Part, Vec3 } from '../model/assemblySchema';
import type { PlacedPart } from '../model/printPlates';
import { cutClosed, toGeometry } from './cut';
import { round, type Notice } from './notices';
import { checkPart, type PartName, type PartSetting, type Plastic } from './partChecks';
import { areThrough } from './pairs';
import { clustersOf, piecesOf } from './pieces';
import type { PrintModel } from './printability';
import { faultOf, gridsOf, isIn, layDown, solidOf, type Fault, type Solid } from './solid';

/** A cube: its middle, in the assembled model, and how long its sides are. */
export type Place = { atMm: Vec3; sizeMm: number };
export type TestPiece = {
  /** In meters, the way up that it is printed. */
  geometry: BufferGeometry;
  /** Along X, up, and along Z. */
  sizeMm: Vec3;
  plastic: Plastic;
  /** How many other bodies the cube cut off. */
  leftOut: number;
  /** What may go wrong with the piece itself. */
  notices: Notice[];
};
/** Why there is no piece. */
export type Refusal = { refused: string };

/** How long a side of the cube may be. */
export const PIECE_MM = { least: 5, usual: 30, most: 100 } as const;
/** For the name of a file. */
export const slugOf = (name: string): string => name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'part';
/** One for each part, and always the same: two ids may be one once they are the name of a file. */
export function filesOfPieces({ id, parts }: { id: string; parts: Pick<Part, 'id'>[] }): Map<string, string> {
  const files = new Map<string, string>();
  const taken = new Set<string>();
  for (const part of parts) {
    const name = [...new Set([slugOf(id), slugOf(part.id)])].join('-');
    let own = name;
    for (let i = 2; taken.has(own); i++) own = `${name}-${i}`;
    taken.add(own);
    files.set(part.id, `${own}-test-piece.stl`);
  }
  return files;
}

export type PieceOfPart = { part: Part; file: string; piece: TestPiece | Refusal };
/** The same cube out of several parts. What is not among those that lie on a plate is bought, and not cut. */
export function* cutTestPieces({ manifest, geometries, from }: PrintModel, lying: Pick<PlacedPart, 'part' | 'turn'>[], { partIds, ...place }: Place & { partIds: string[] }): Generator<void, PieceOfPart[], void> {
  const { layerHeightMm: layerMm, supports, filament } = manifest.printSpec!;
  const files = filesOfPieces(manifest);
  const pieces: PieceOfPart[] = [];
  for (const { part, turn } of partIds.flatMap((id) => lying.filter((one) => one.part.id === id))) pieces.push({ part, file: files.get(part.id)!, piece: yield* cutTestPiece(part, geometries.get(part.id)!, turn, place, { layerMm, supports, filament, from }) });
  return pieces;
}

const REFUSED: Record<Fault, (name: string) => string> = {
  again: (name) => `Faces of “${name}” are there twice, and would be in a piece of it as well. Take the copy out first.`,
  open: (name) => `The mesh of “${name}” is not closed, so no closed piece can be cut out of it.`,
  'inside-out': (name) => `“${name}” is inside out, so no piece can be cut out of it.`,
  nothing: (name) => `“${name}” is next to nothing: there is no piece to cut out of it.`,
  crossed: (name) => `“${name}” goes across itself, and a piece of it is inside out: so would be a piece cut out of it.`,
};

const AS_IT_LIES = new Quaternion();

export function* cutTestPiece(part: PartName, mesh: BufferGeometry, turn: Quaternion, { atMm, sizeMm }: Place, setting: PartSetting): Generator<void, TestPiece | Refusal, void> {
  const whole = layDown(yield* solidOf(mesh), turn);
  yield;
  const fault = yield* faultOf(whole);
  if (fault) return { refused: REFUSED[fault](part.name) };
  const at = whole.toPlate(new Vector3(...atMm));
  const cut = yield* cutClosed(whole, new Box3().setFromCenterAndSize(at, new Vector3().setScalar(sizeMm)));
  if (cut === 'nothing') return { refused: `There is nothing of “${part.name}” in a cube of ${sizeMm} mm around that place.` };
  if (cut === 'open') return { refused: `The cut through “${part.name}” does not give a closed body there. Try another size, or a place beside it.` };

  const pieces = yield* piecesOf(cut);
  const clusters = clustersOf(pieces);
  const own = new Set(nearest(cut, clusters, cut.toPlate(at)));
  const box = new Box3();
  for (const i of own) box.union(pieces[i]!.box);
  // Where it was cut: put elsewhere, its corners would be rounded again.
  const geometryOf = (takes: (group: number) => boolean) => toGeometry(cut.cutPoints, Array.from(cut.faces).filter((_, h) => takes(cut.bodies[cut.bodyOf[Math.floor(h / 3)]!]!.group)));
  const geometry = geometryOf((group) => own.has(group));
  const { again, isCrowded } = yield* solidOf(geometry);
  if (again.length > 0) return { refused: `Two bodies of “${part.name}” are in the same place there, and a file with both would have all of it twice. Join them in your CAD first, or try a place where there is only one.` };
  if (isCrowded) return { refused: `Two bodies of “${part.name}” share an edge there, and a file with both would have four faces at it. Join them in your CAD first, or try a place where there is only one.` };
  // Each body is closed by itself. What two of them share would still be in the file twice, and one without the other is not what is there.
  const bodies = new Map<number, BufferGeometry>();
  for (const one of own) {
    for (const [other, { box: room }] of pieces.entries()) {
      if (one === other || (own.has(other) && other < one) || !room.intersectsBox(pieces[one]!.box)) continue;
      for (const body of [one, other]) if (!bodies.has(body)) bodies.set(body, geometryOf((group) => group === body));
      if (yield* areThrough([yield* solidOf(bodies.get(one)!), yield* solidOf(bodies.get(other)!)])) return { refused: `Two bodies of “${part.name}” go through each other there, and a file with both would have twice what they share. Join them in your CAD first, or try a place where there is only one.` };
    }
  }

  const { notices, plastic } = yield* checkPart({ id: part.id, name: `${part.name}, test piece` }, geometry, AS_IT_LIES, setting);
  // That it has no volume is all that can be wrong with a piece that is closed like that.
  if (!plastic) return { refused: `There is next to nothing of “${part.name}” in a cube of ${sizeMm} mm around that place.` };
  const bare = notices.find(({ code, level }) => code === 'small-base' && level === 'error');
  if (bare) return { refused: `The piece would stand on ${bare.evidence[0]!.value} mm² only, and not stay on the plate. Try a larger cube, or a place where the part is wider.` };
  return { geometry, sizeMm: box.getSize(new Vector3()).toArray(), plastic, leftOut: clusters.length - 1, notices };
}

/** In words: how large it is, what it weighs, and what is not in it. */
export function describePiece({ sizeMm, plastic, leftOut }: TestPiece, densityKgM3: number): string {
  const [w, h, d] = sizeMm.map((side) => round(side, 1));
  const [low, high] = [plastic.lowMm3, plastic.highMm3].map((mm3) => round((mm3 * densityKgM3) / 1e6, 1));
  const others = leftOut > 0 ? ` ${leftOut === 1 ? 'Another body was' : `${leftOut} other bodies were`} in the cube, and left out.` : '';
  return `${w} × ${d} × ${h} mm, ${low === high ? low : `${low} to ${high}`} g by its mesh.${others}`;
}

/** The cluster that a point is in, or the closest to it. */
function nearest(solid: Solid, clusters: number[][], at: Vector3): number[] {
  const grids = gridsOf(solid);
  const gapTo = (group: number) => (isIn(grids[group]!, at) ? 0 : grids[group]!.distance(at, Infinity));
  const gaps = clusters.map((cluster) => Math.min(...cluster.map(gapTo)));
  return clusters[gaps.indexOf(Math.min(...gaps))]!;
}
