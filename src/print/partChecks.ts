/** What may go wrong with one part, read on its mesh as it lies on the plate. `docs/print-checks.md` has every limit, and where it comes from. */

import { Box3, Vector3, type BufferGeometry, type Quaternion } from 'three';
import type { Vec3 } from '../model/assemblySchema';
import { mesh, mm, round, usual, written, type Mark, type Notice } from './notices';
import { ALONE_MM, BRIDGE_MM, findOverhangs, LAYER_MM, SLOPE_DEG, type Overhang } from './overhangs';
import { connected, crossedBy, gridsOf, hullOf, isInside, layDown, longest, narrowest, nextOf, outOf, sectionsAt, solidOf, TOUCH_MM, type Corner, type Loop, type Lying } from './solid';

export type PartName = { id: string; name: string };
export type PartSetting = { layerMm: number; supports: boolean; /** Its kind comes first. */ filament: string };
/** What the part takes, in cubic millimeters: between two usual settings of a slicer, and as if it were full. */
export type Plastic = { lowMm3: number; highMm3: number; solidMm3: number };
/** `plastic` is null for a mesh that has no inside: nothing but that was read. */
export type PartReport = { notices: Notice[]; plastic: Plastic | null };

/** The one that most printers come with. */
export const NOZZLE_MM = 0.4;
/** Closer than that, two sides that are printed together may come out as one. */
export const FUSES_MM = 0.35;
const CRUMB_MM3 = 1;
const THIN_MM2 = 4;
const BASE_MM2 = { least: 5, easy: 100 };
const TALL_TIMES = 4;
const TONGUE = { thickMm: 3, longMm: 5, times: 4 };
/** How far a part may lie across the plate before its corners lift, by the kind of plastic. */
const ACROSS_MM: Record<string, number> = { PLA: 150, TPU: 150, PETG: 120 };
const ACROSS_OTHERS_MM = 80;
/** A skin, and how much of the rest is filled. */
const SPARE = { skinMm: 0.8, filled: 0.1 };
const AMPLE = { skinMm: 1.3, filled: 0.2 };
/** What is drawn just right comes out of a mesh a hair under. */
const HAIR_MM = 0.005;
const PARALLEL = Math.cos(Math.PI / 6);
/** More than that on screen shows nothing more. */
const MOST_SHOWN = 2000;

export const kindOf = (filament: string): string => filament.trim().split(/[\s-]/)[0]!.toUpperCase();

export function* checkPart(part: PartName, geometry: BufferGeometry, turn: Quaternion, setting: PartSetting): Generator<void, PartReport, void> {
  const lying = layDown(yield* solidOf(geometry), turn);
  yield;
  const say = speaker(part, lying);
  const broken = openMesh(part, lying, say) ?? insideOut(part, lying, say) ?? noVolume(part, lying, say);
  if (broken) return { notices: [broken], plastic: null };
  const pieces = yield* piecesOf(lying);
  const loose = looseOf(pieces);
  const starts = pieces.flatMap(({ lowest, lowMm, joinsMm }) => (lowMm > LAYER_MM && joinsMm - lowMm > LAYER_MM ? [lowest] : []));
  const overhangs = yield* findOverhangs(lying, starts, (group) => !loose.some((cluster) => cluster.includes(group)));
  const { thin, plastic } = yield* readWalls(lying, pieces);
  const notices = [
    ...(yield* loosePieces(part, lying, pieces, loose, say)),
    ...nearPieces(part, pieces, say),
    ...hangingOver(part, overhangs, setting, say),
    ...thinWalls(part, thin, setting, say),
    ...(yield* footing(part, lying, setting, say)),
    ...(yield* tongues(part, lying, say)),
  ];
  return { notices, plastic };
}

type Shown = { faces?: number[]; lines?: Vector3[]; points?: Vector3[] };
type Say = (notice: Omit<Notice, 'partIds' | 'atMm' | 'marks'>, at: Vector3, shown?: Shown) => Notice;

/** Puts a notice at its place in the assembled model. */
function speaker({ id }: PartName, { toModel, points, faces }: Lying): Say {
  const flat = (all: Vector3[]) => all.flatMap((at) => toModel(at).toArray().map((value) => round(value, 3)));
  return (notice, at, shown = {}) => {
    const atMm = toModel(at).toArray().map((value) => round(value, 2)) as Vec3;
    const mark: Mark = { partId: id, atMm };
    if (shown.faces) mark.faces = flat(shown.faces.slice(0, MOST_SHOWN).flatMap((face) => [0, 1, 2].map((k) => new Vector3().fromArray(points, faces[face * 3 + k]! * 3))));
    if (shown.lines) mark.lines = flat(shown.lines.slice(0, MOST_SHOWN * 2));
    if (shown.points) mark.points = flat(shown.points.slice(0, MOST_SHOWN));
    return { ...notice, partIds: [id], atMm, marks: [mark] };
  };
}

const cornerAt = ({ points }: Lying, corner: number): Vector3 => new Vector3().fromArray(points, corner * 3);
const NOTHING_ELSE = 'Nothing else was checked on it.';

function openMesh({ name }: PartName, lying: Lying, say: Say): Notice | null {
  const { twins, faces, openEdges } = lying;
  if (openEdges === 0) return null;
  const open = Array.from(twins.keys()).filter((h) => twins[h]! < 0);
  const ends = (h: number): [number, number] => [faces[h]!, faces[nextOf(h)]!];
  const beside = new Map<number, number[]>();
  open.forEach((h, i) => ends(h).forEach((corner) => void (beside.has(corner) ? beside.get(corner)!.push(i) : beside.set(corner, [i]))));
  const { of, groups } = connected(open.length, (i, visit) => ends(open[i]!).forEach((corner) => beside.get(corner)!.forEach(visit)));
  const holes = Array.from({ length: groups }, () => ({ mm: 0, middle: new Vector3() }));
  const lines = open.flatMap((h, i) => {
    const [from, to] = ends(h).map((corner) => cornerAt(lying, corner)) as [Vector3, Vector3];
    const long = from.distanceTo(to);
    holes[of[i]!]!.mm += long;
    holes[of[i]!]!.middle.addScaledVector(from.clone().add(to), long / 2);
    return [from, to];
  });
  const largest = holes.reduce((a, b) => (b.mm > a.mm ? b : a));
  return say(
    {
      code: 'open-mesh', level: 'error',
      message: `The mesh of “${name}” is not closed: at ${openEdges} edges, a face is missing on one side, or looks the wrong way. ${NOTHING_ELSE}`,
      fix: 'Close the mesh where it is shown, or export it again from the solid of your CAD.',
      evidence: [mesh('Open edges', openEdges, ''), mesh('Places', groups, '')],
    },
    largest.middle.divideScalar(largest.mm),
    { lines },
  );
}

function insideOut({ name }: PartName, lying: Lying, say: Say): Notice | null {
  const { bodies, bodyOf } = lying;
  const wrong = bodies.findIndex(({ group }) => group < 0);
  if (wrong < 0) return null;
  const { center, volumeMm3 } = bodies[wrong]!;
  return say(
    {
      code: 'inside-out', level: 'error',
      message: `${bodies.length > 1 ? `A body of “${name}”` : `“${name}”`} is inside out: its faces look inwards, so a slicer takes it for a hole. ${NOTHING_ELSE}`,
      fix: 'Turn its faces around so that they look outwards. Mirroring a mesh does this to it.',
      evidence: [mesh('Volume', volumeMm3, 'mm³')],
    },
    center,
    { faces: Array.from(bodyOf.keys()).filter((face) => bodyOf[face] === wrong) },
  );
}

const volumeOf = ({ bodies }: Lying): number => bodies.reduce((sum, { volumeMm3 }) => sum + volumeMm3, 0);

function noVolume({ name }: PartName, lying: Lying, say: Say): Notice | null {
  const volumeMm3 = volumeOf(lying);
  if (volumeMm3 >= CRUMB_MM3) return null;
  return say(
    {
      code: 'no-volume', level: 'error',
      message: `“${name}” is next to nothing: ${Number(volumeMm3.toPrecision(2))} mm³. ${NOTHING_ELSE}`,
      fix: 'Export it again in the right unit: it may be a thousand times too small.',
      evidence: [{ name: 'Volume', value: Number(volumeMm3.toPrecision(2)), unit: 'mm³', from: 'mesh' }, usual('Least', CRUMB_MM3, 'mm³')],
    },
    lying.box.getCenter(new Vector3()),
  );
}

/** A body with its hollows. */
type Piece = {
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

function* piecesOf(lying: Lying): Generator<void, Piece[], void> {
  const { faces, bodies, bodyOf, points } = lying;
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
function* probesOf(lying: Lying, group: number): Generator<Vector3, void, void> {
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

/** The pieces that hang together, when none of them stands on the plate. */
function looseOf(pieces: Piece[]): number[][] {
  const { of, groups } = connected(pieces.length, (one, visit) => pieces[one]!.touches.forEach(visit));
  return Array.from({ length: groups }, (_, cluster) => pieces.flatMap((_, i) => (of[i] === cluster ? [i] : []))).filter((cluster) => cluster.every((i) => pieces[i]!.lowMm > LAYER_MM));
}

function* loosePieces({ name }: PartName, lying: Lying, pieces: Piece[], loose: number[][], say: Say): Generator<void, Notice[], void> {
  if (loose.length === 0) return [];
  const sizeOf = (cluster: number[]) => cluster.reduce((sum, i) => sum + pieces[i]!.volumeMm3, 0);
  const worst = loose.reduce((a, b) => (sizeOf(b) > sizeOf(a) ? b : a));
  let apartMm = Infinity;
  for (const i of worst) {
    let count = 0;
    for (const probe of probesOf(lying, i)) {
      for (const [other, grid] of gridsOf(lying).entries()) if (!worst.includes(other)) apartMm = Math.min(apartMm, grid.distance(probe, apartMm));
      // From so far, more of them change little.
      if (++count === 300) break;
      if (count % 16 === 0) yield;
    }
  }
  const box = worst.reduce((all, i) => all.union(pieces[i]!.box), new Box3());
  const volumeMm3 = sizeOf(worst);
  const [lowMm, crumb] = [box.min.y, volumeMm3 < CRUMB_MM3];
  const places = loose.length > 1 ? ` There are ${loose.length} of them.` : '';
  return [
    say(
      {
        code: 'loose-piece', level: crumb ? 'warn' : 'error',
        message: `${crumb ? `A crumb of ${mm(volumeMm3)}³` : 'A piece'} of “${name}” touches nothing: it is ${mm(lowMm)} over the plate${apartMm < Infinity ? `, and ${mm(apartMm)} from the rest` : ''}.${places}`,
        fix: 'Join it to the rest of the part, or take it out.',
        evidence: [mesh('Over the plate', lowMm), ...(apartMm < Infinity ? [mesh('From the rest', apartMm)] : []), mesh('Volume', volumeMm3, 'mm³'), usual('Touches up to', TOUCH_MM)],
      },
      box.getCenter(new Vector3()),
      { faces: Array.from(lying.bodyOf.keys()).filter((face) => loose.some((cluster) => cluster.includes(lying.bodies[lying.bodyOf[face]!]!.group))) },
    ),
  ];
}

/** Bodies of one mesh that are meant to be one, or to move: nobody knows, and they may come out as either. */
function nearPieces({ name }: PartName, pieces: Piece[], say: Say): Notice[] {
  const near = pieces.flatMap((piece) => piece.near);
  if (near.length === 0) return [];
  const closest = near.reduce((a, b) => (b.mm < a.mm ? b : a));
  return [
    say(
      {
        code: 'may-fuse', level: 'warn',
        message: `Two bodies of “${name}” are ${mm(closest.mm)} apart: they may come out as one, or barely hold together.`,
        fix: `If they have to move, leave ${FUSES_MM} mm between them at least. If not, join them.`,
        evidence: [mesh('Apart', closest.mm), usual('Stays apart from', FUSES_MM), ...(near.length > 1 ? [{ name: 'Places', value: near.length, from: 'mesh' } as const] : [])],
      },
      closest.at,
      { points: near.map(({ at }) => at) },
    ),
  ];
}

const KINDS: Overhang['kind'][] = ['start', 'out', 'bridge'];

function hangingOver({ name }: PartName, overhangs: Overhang[], { supports }: PartSetting, say: Say): Notice[] {
  if (overhangs.length === 0) return [];
  const rank = ({ level, kind, mm }: Overhang) => (level === 'error' ? 1e6 : 0) + (kind === 'start' ? 1e5 : 0) + mm;
  const worst = overhangs.reduce((a, b) => (rank(b) > rank(a) ? b : a));
  const { kind, level, degrees } = worst;
  const shown = worst.mm;
  const what = {
    start: `“${name}” starts in mid-air, ${mm(shown)} over the plate.`,
    out: `A face of “${name}” goes out ${mm(shown)} with nothing under it, ${round(degrees, 0)}° from the vertical.`,
    bridge: `“${name}” has a bridge of ${mm(shown)}: ${level === 'error' ? 'too far to print it in mid-air' : 'it may sag'}.`,
  }[kind];
  const others = overhangs.length - 1;
  const more = others > 0 ? ` ${others === 1 ? 'Another place hangs' : `${others} other places hang`} over too.` : '';
  const instead = {
    start: 'let it grow out of the rest of the part at 45° or less',
    out: 'put a slope of 45° under it',
    bridge: `make the gap ${BRIDGE_MM.easy} mm wide at most`,
  }[kind];
  const numbers = {
    start: [mesh('Over the plate', shown), usual('On the plate up to', LAYER_MM)],
    out: [mesh('Goes out', shown), mesh('From the vertical', degrees, '°', 0), usual('Left alone up to', ALONE_MM), usual('Steep enough up to', 45, '°'), usual('May go wrong up to', SLOPE_DEG, '°')],
    bridge: [mesh('Bridge', shown), usual('Easy up to', BRIDGE_MM.easy), usual('At most', BRIDGE_MM.most)],
  }[kind];
  const inOrder = [...overhangs].sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
  return [
    say(
      {
        code: 'overhang', level: supports ? 'note' : level,
        message: what + more + (supports ? ' The supports have to hold it up.' : ''),
        fix: supports ? 'Look in the slicer whether the supports reach it, and whether they come off again.' : `Turn the part, print it with supports, or ${instead}.`,
        evidence: [...numbers, ...(others > 0 ? [{ name: 'Places', value: overhangs.length, from: 'mesh' } as const] : []), written('Supports', supports ? 'on' : 'off')],
      },
      worst.at,
      { faces: [worst, ...inOrder.filter((one) => one !== worst)].flatMap(({ faces }) => faces) },
    ),
  ];
}

type Thin = { at: Vector3; mm: number; /** It lies, more than it stands. */ flat: boolean; mm2: number };

/** Through the part from everywhere on its skin: how thick it is there, and how much of it a slicer fills. */
function* readWalls(lying: Lying, pieces: Piece[]): Generator<void, { thin: Thin[]; plastic: Plastic }, void> {
  const grids = gridsOf(lying);
  const alone = grids.length === 1;
  const eachMm2 = Math.max(0.25, grids.reduce((sum, { areaM2 }) => sum + areaM2, 0) / 60_000);
  const farMm = lying.box.getSize(new Vector3()).length() + 1;
  const thin: Thin[] = [];
  const [out, from] = [new Vector3(), new Vector3()];
  let [spare, ample, count] = [0, 0, 0];
  for (const [group, grid] of grids.entries()) {
    for (const { at, face } of grid.pointsOn(eachMm2)) {
      if (++count % 32 === 0) yield;
      grid.normalOf(face, out);
      // What is in another body is no skin.
      if (!alone && isInside(lying, from.copy(at).addScaledVector(out, HAIR_MM), group)) continue;
      const way = out.clone().negate();
      from.copy(at).addScaledVector(way, 1e-4);
      let [thickMm, outBy]: [number, Vector3 | null] = [Infinity, null];
      if (alone) {
        const [end] = grid.crossings(from, way, farMm, true);
        if (end?.out) [thickMm, outBy] = [end.atM, grid.normalOf(end.face, new Vector3())];
      } else {
        const [first] = crossedBy(lying, from, way, farMm);
        if (first) [thickMm, outBy] = [first.toMm - first.fromMm, first.outBy];
      }
      spare += eachMm2 * Math.min(SPARE.skinMm, thickMm / 2);
      ample += eachMm2 * Math.min(AMPLE.skinMm, thickMm / 2);
      // Both of its sides are read.
      if (thickMm < NOZZLE_MM * 2 && outBy && outBy.dot(way) >= PARALLEL) thin.push({ at: at.clone(), mm: thickMm, flat: Math.abs(out.y) > Math.SQRT1_2, mm2: eachMm2 / 2 });
    }
  }
  const solidMm3 = yield* filled(lying, pieces);
  const filledBy = (skinMm3: number, share: number) => Math.min(solidMm3, skinMm3) + share * Math.max(0, solidMm3 - skinMm3);
  return { thin, plastic: { solidMm3, lowMm3: filledBy(spare, SPARE.filled), highMm3: filledBy(ample, AMPLE.filled) } };
}

/** All that is solid, once: where bodies overlap, by rays from above. */
function* filled(lying: Lying, pieces: Piece[]): Generator<void, number, void> {
  if (!pieces.some(({ touches }) => touches.length > 0)) return volumeOf(lying);
  const { min, max } = lying.box;
  const stepMm = Math.sqrt(((max.x - min.x) * (max.z - min.z)) / 20_000);
  const [columns, rows] = [Math.ceil((max.x - min.x) / stepMm), Math.ceil((max.z - min.z) / stepMm)];
  const [wide, deep] = [(max.x - min.x) / columns, (max.z - min.z) / rows];
  const [from, down] = [new Vector3(), new Vector3(0, -1, 0)];
  let long = 0;
  for (let i = 0; i < columns; i++) {
    yield;
    for (let j = 0; j < rows; j++) {
      from.set(min.x + (i + 0.5) * wide, max.y + 1, min.z + (j + 0.5) * deep);
      for (const { fromMm, toMm } of crossedBy(lying, from, down, max.y + 2)) long += toMm - fromMm;
    }
  }
  return long * wide * deep;
}

function thinWalls({ name }: PartName, all: Thin[], { layerMm }: PartSetting, say: Say): Notice[] {
  return [false, true].flatMap((flat): Notice[] => {
    const oneMm = flat ? layerMm : NOZZLE_MM;
    const own = all.filter((one) => one.flat === flat);
    const under = (limitMm: number) => own.filter((one) => one.mm < limitMm - HAIR_MM);
    const largeEnough = (some: Thin[]) => some.reduce((sum, { mm2 }) => sum + mm2, 0) >= THIN_MM2;
    const [missing, weak] = [under(oneMm), under(oneMm * 2)];
    const level = largeEnough(missing) ? 'error' : largeEnough(weak) ? 'warn' : null;
    if (!level) return [];
    const shown = (level === 'error' ? missing : weak).sort((a, b) => a.mm - b.mm);
    const thinnest = shown[Math.floor(shown.length / 20)]!;
    const [what, ofWhat] = flat ? ['a flat skin', 'layer'] : ['walls', 'width of the nozzle'];
    const limit = level === 'error' ? `less than one ${ofWhat} (${oneMm} mm), so ${flat ? 'it' : 'they'} may not be printed at all` : `less than two ${flat ? 'layers' : 'widths of the nozzle'} (${round(oneMm * 2)} mm), so ${flat ? 'it' : 'they'} may come out weak or with gaps`;
    return [
      say(
        {
          code: 'thin-wall', level,
          message: `“${name}” has ${what} of ${mm(thinnest.mm)}: ${limit}.`,
          fix: `Make ${flat ? 'it' : 'them'} ${round(oneMm * 2)} mm thick at least.`,
          evidence: [mesh('Wall', thinnest.mm), mesh('That thin', shown.reduce((sum, { mm2 }) => sum + mm2, 0), 'mm²', 0), flat ? written('Layer', layerMm, 'mm') : usual('Nozzle', NOZZLE_MM)],
        },
        thinnest.at,
        { points: shown.filter((_, i) => i % Math.ceil(shown.length / MOST_SHOWN) === 0).map(({ at }) => at) },
      ),
    ];
  });
}

/** How it stands on the plate, and whether it stays there. */
function* footing({ name }: PartName, lying: Lying, { filament }: PartSetting, say: Say): Generator<void, Notice[], void> {
  const tallMm = lying.box.max.y;
  // In the middle of the first layer.
  const atMm = Math.min(LAYER_MM, tallMm) / 2;
  const loops = (yield* sectionsAt(lying, [atMm]))[0]!;
  const areaMm2 = loops.reduce((sum, loop) => sum + loop.areaMm2, 0);
  const hull = hullOf(loops.flatMap(({ corners }) => corners));
  const narrowMm = narrowest(hull);
  const { mm: acrossMm, ends } = longest(hull);
  const notices: Notice[] = [];
  const middle = hull.reduce((sum, [x, z]) => sum.add(new Vector3(x / hull.length, 0, z / hull.length)), new Vector3());
  const base = { lines: loops.flatMap((loop) => around(loop, atMm)) };
  const height = mesh('Height', tallMm);

  if (areaMm2 < BASE_MM2.easy) {
    const level = areaMm2 < BASE_MM2.least ? 'error' : tallMm > narrowMm ? 'warn' : 'note';
    notices.push(
      say(
        {
          code: 'small-base', level,
          message: `“${name}” stands on ${round(areaMm2, 1)} mm² only${level === 'note' ? '' : `, and is ${mm(tallMm)} tall: it may come off the plate while it prints`}.`,
          fix: 'Lay it on a larger face, or add a brim in the slicer.',
          evidence: [mesh('On the plate', areaMm2, 'mm²', 1), height, usual(areaMm2 < BASE_MM2.least ? 'Least' : 'Enough from', areaMm2 < BASE_MM2.least ? BASE_MM2.least : BASE_MM2.easy, 'mm²')],
        },
        middle,
        base,
      ),
    );
  }
  if (hull.length < 3) return notices;
  if (tallMm > TALL_TIMES * narrowMm) {
    notices.push(
      say(
        {
          code: 'tall', level: 'warn',
          message: `“${name}” is ${mm(tallMm)} tall on a base ${mm(narrowMm)} wide: it may shake, or be knocked over by the nozzle.`,
          fix: 'Lay it down, widen its foot, or add a brim in the slicer.',
          evidence: [height, mesh('Base', narrowMm), usual('At most', TALL_TIMES, 'times as tall as wide')],
        },
        middle,
        base,
      ),
    );
  }
  const weight = lying.bodies.reduce((sum, { center, volumeMm3 }) => sum.addScaledVector(center, volumeMm3), new Vector3()).divideScalar(volumeOf(lying));
  const overMm = outOf(hull, [weight.x, weight.z]);
  if (overMm > HAIR_MM) {
    notices.push(
      say(
        {
          code: 'off-balance', level: 'warn',
          message: `The middle of the weight of “${name}” is ${mm(overMm)} outside of its base: only the grip of the plate keeps it from tipping over.`,
          fix: 'Lay it on another side, widen its foot, or print it with supports.',
          evidence: [mesh('Outside by', overMm)],
        },
        weight,
        base,
      ),
    );
  }
  const kind = kindOf(filament);
  const mostMm = ACROSS_MM[kind] ?? ACROSS_OTHERS_MM;
  if (acrossMm > mostMm) {
    const [from, to] = ends.map(([x, z]) => new Vector3(x, atMm, z)) as [Vector3, Vector3];
    notices.push(
      say(
        {
          code: 'warp', level: 'warn',
          message: `“${name}” lies ${mm(acrossMm, 0)} across the plate: its corners may lift as it cools.`,
          fix: 'Add a brim, clean the plate, and keep drafts away. Round corners lift less than sharp ones, and two halves less than a whole.',
          evidence: [mesh('Across the plate', acrossMm), usual(`At most in ${ACROSS_MM[kind] ? kind : 'this plastic'}`, mostMm), written('Filament', filament)],
        },
        from,
        { ...base, points: [from, to] },
      ),
    );
  }
  return notices;
}

/** The two ends of each side of a loop. */
const around = ({ corners }: Loop, y: number): Vector3[] => corners.flatMap(([x, z], i) => [new Vector3(x, y, z), new Vector3(corners[(i + 1) % corners.length]![0], y, corners[(i + 1) % corners.length]![1])]);

type Island = Loop & { thickMm: number; level: number };

/** What stands up, thin and free at one end: it has its layers across the way it bends. */
function* tongues({ name }: PartName, lying: Lying, say: Say): Generator<void, Notice[], void> {
  const tallMm = lying.box.max.y;
  const stepMm = Math.max(0.5, tallMm / 300);
  // Not where corners often are.
  const heights = Array.from({ length: Math.ceil(tallMm / stepMm) }, (_, i) => (i + 0.5137) * stepMm).filter((height) => height < tallMm);
  const sections = yield* sectionsAt(lying, heights);
  const alone = gridsOf(lying).length === 1;
  const thin: Island[] = [];
  const byLoop = new Map<Loop, number>();
  for (const [level, loops] of sections.entries()) {
    yield;
    for (const loop of loops) {
      // No outline is narrower than its area by how long it is: that leaves the large ones out at once.
      if (loop.areaMm2 <= 0 || loop.areaMm2 > (TONGUE.thickMm + HAIR_MM) * loop.acrossMm) continue;
      const thickMm = narrowest(hullOf(loop.corners));
      if (thickMm > TONGUE.thickMm + HAIR_MM) continue;
      // It is a part of the body that it is in.
      if (!alone && loop.corners.some(([x, z]) => isInside(lying, new Vector3(x, heights[level]!, z), loop.group))) continue;
      byLoop.set(loop, thin.length);
      thin.push({ ...loop, thickMm, level });
    }
  }
  if (thin.length === 0) return [];
  /** Of each thin island, the thin ones over and under it, and whether something larger holds it there. */
  const links = thin.map(({ corners, level }) => {
    const middle = corners.reduce<Corner>(([x, z], corner) => [x + corner[0] / corners.length, z + corner[1] / corners.length], [0, 0]);
    const probes = [middle, ...corners.map(([x, z]): Corner => [x + (middle[0] - x) * 0.1, z + (middle[1] - z) * 0.1])];
    const held = (at: number) => {
      const loops = sections[at];
      const met = new Set(loops ? probes.flatMap((probe) => islandAt(loops, probe) ?? []) : []);
      const next = [...met].flatMap((loop) => byLoop.get(loop) ?? []);
      return { next, large: [...met].some((loop) => !byLoop.has(loop)) };
    };
    return { under: held(level - 1), over: held(level + 1), onPlate: level === 0 };
  });
  yield;
  const beside = links.map(() => new Set<number>());
  links.forEach(({ under, over }, i) => [...under.next, ...over.next].forEach((other) => void (beside[i]!.add(other), beside[other]!.add(i))));
  const { of, groups } = connected(thin.length, (i, visit) => beside[i]!.forEach(visit));
  const found = Array.from({ length: groups }, (_, group) => {
    const own = thin.flatMap((island, i) => (of[i] === group ? [{ ...island, ...links[i]! }] : [])).sort((a, b) => a.level - b.level);
    const [first, last] = [own[0]!, own.at(-1)!];
    const [foot, head] = [own.some(({ under, onPlate }) => under.large || onPlate), own.some(({ over }) => over.large)];
    const thickMm = own.map((island) => island.thickMm).sort((a, b) => a - b)[own.length >> 1]!;
    return { own, held: foot ? first : last, free: foot !== head, thickMm, longMm: (last.level - first.level + 1) * stepMm };
  }).filter(({ free, longMm, thickMm }) => free && longMm > TONGUE.longMm && longMm > TONGUE.times * thickMm);
  if (found.length === 0) return [];
  const worst = found.reduce((a, b) => (b.longMm / b.thickMm > a.longMm / a.thickMm ? b : a));
  const heightOf = ({ level }: Island) => heights[level]!;
  const middle = worst.held.corners.reduce((sum, [x, z]) => sum.add(new Vector3(x, heightOf(worst.held), z)), new Vector3()).divideScalar(worst.held.corners.length);
  // Some of its layers: what it would split between.
  const lines = found.flatMap(({ own }) => own.filter((_, i) => i % Math.ceil(own.length / 12) === 0).flatMap((island) => around(island, heightOf(island))));
  const places = found.length > 1 ? ` There are ${found.length} like it.` : '';
  return [
    say(
      {
        code: 'tongue', level: 'warn',
        message: `“${name}” has a tongue or a pin of ${mm(worst.thickMm)} that stands ${mm(worst.longMm, 1)} up: if it bends, it bends across its layers, where prints split first.${places}`,
        fix: 'Lay the part so that this piece lies flat on the plate, or make it thicker or shorter. This is no measure of how strong it is.',
        evidence: [mesh('Thick', worst.thickMm), mesh('Stands up', worst.longMm, 'mm', 1), usual('At most', TONGUE.times, 'times as long as thick')],
      },
      middle,
      { lines },
    ),
  ];
}

const isIn = ({ corners }: Loop, [x, z]: Corner): boolean => {
  let inside = false;
  for (let i = 0, j = corners.length - 1; i < corners.length; j = i++) {
    const [[ax, az], [bx, bz]] = [corners[i]!, corners[j]!];
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
  }
  return inside;
};

/** What is solid at a point of a section: the smallest line around it, unless it is in a hole. */
function islandAt(loops: Loop[], at: Corner): Loop | null {
  const around = loops.filter((loop) => isIn(loop, at));
  if (around.reduce((sum, { areaMm2 }) => sum + Math.sign(areaMm2), 0) <= 0) return null;
  return around.filter(({ areaMm2 }) => areaMm2 > 0).reduce((a, b) => (b.areaMm2 < a.areaMm2 ? b : a));
}
