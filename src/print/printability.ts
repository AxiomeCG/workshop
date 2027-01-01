/** What may go wrong with a whole printed model: each part as it lies, how they go together, what they weigh, and the room they have to go in. */

import { Box3, Vector3, type BufferAttribute, type BufferGeometry, type Quaternion } from 'three';
import { printedParts, type Fit, type Manifest, type Part, type Space, type Vec3 } from '../model/assemblySchema';
import type { Assembly } from '../model/loadAssembly';
import { PRINTERS } from '../model/printing';
import type { PrintPlan } from '../model/printPlates';
import { judgeFit, namesOf, overlapsOf, reasonOf, type FitAnswer } from './fits';
import { isInto, lookAtPair, readPair, type PairLook, type PairReading, type PairSide } from './pairs';
import { LEVELS, mesh, mm, round, usual, written, type Evidence, type Mark, type Notice } from './notices';
import { checkPart, type Plastic, type SettingFrom } from './partChecks';
import type { PrinterErrors } from './profile';

export type PrintModel = Pick<Assembly, 'manifest' | 'geometries'> & { /** Of what its `printSpec` says. */ from?: SettingFrom };
/** By the meshes: between two usual settings of a slicer, and as if it were all solid. */
export type Grams = { low: number; high: number; solid: number };
export type PrintedPart = { part: Part; /** From how it is assembled to how it is printed. */ turn: Quaternion; /** As it lies: along X, up, and along Z. */ sizeMm: Vec3; /** Null when its mesh has no inside. */ grams: Grams | null };

/** The room that the file gives it, and how much of that is left the tightest way: under 0 when it does not go in. */
export type Room = { name: string; leftMm: number; /** It goes in better so, by a quarter. */ turned: boolean };

/** All that was read on the meshes. It does not depend on how exact the printer is. */
export type PrintReading = { manifest: Manifest; parts: PrintedPart[]; fits: { fit: Fit; reading: PairReading }[]; unsaid: PrintReport['unsaid']; room: Room | null; notices: Notice[] };
export type PrintReport = {
  /** The most serious first. */
  notices: Notice[];
  /** Of each fit of the file, good or not. */
  fits: FitAnswer[];
  /** The pairs that are near each other, and that the file says nothing of. */
  unsaid: [string, string][];
  parts: PrintedPart[];
  /** Of all of it; null when one part has none. */
  grams: Grams | null;
  /** Null when the file gives none. */
  room: Room | null;
};

/** Two parts that are nearer than that have something to do with each other. */
const NEAR_MM = 1;
/** With less than that left, a thing does not come out of a drawer again. */
const ROOM_MM = 1;
const MOST_NAMED = 4;

/** Takes a second or more: `judgePrint` then says what it means for a printer, at once. */
export function* readPrint({ manifest, geometries, from }: PrintModel, { plates, left, tooLarge }: PrintPlan): Generator<void, PrintReading, void> {
  const { layerHeightMm: layerMm, supports, filament, grams } = manifest.printSpec!;
  const lying = new Map([...plates.flatMap(({ parts }) => parts), ...left].map((one) => [one.part.id, one]));
  const notices = left.map(({ part, sizeMm }, i) => noPlate(part, sizeMm, tooLarge[i]!, manifest));
  const parts: PrintedPart[] = [];
  for (const part of printedParts(manifest)) {
    const { turn, sizeMm } = lying.get(part.id)!;
    const { notices: own, plastic } = yield* checkPart(part, geometries.get(part.id)!, turn, { layerMm, supports, filament, from });
    notices.push(...own);
    parts.push({ part, turn, sizeMm, grams: plastic && weigh(plastic, manifest.materials[part.materialId]!.densityKgM3) });
  }

  const sides = new Map(manifest.parts.map((part): [string, PairSide] => {
    const up = new Vector3(0, 1, 0);
    const own = lying.get(part.id);
    return [part.id, { part, mesh: geometries.get(part.id)!, bought: part.group === 'hardware', up: own ? up.applyQuaternion(own.turn.clone().invert()) : up }];
  }));
  const fits: PrintReading['fits'] = [];
  for (const fit of manifest.fits ?? []) fits.push({ fit, reading: yield* readPair(sides.get(fit.partIds[0])!, sides.get(fit.partIds[1])!, fit) });
  const looks = yield* others([...sides.values()], fits);
  const near = looks.filter((look) => look.near);
  const place = manifest.space ? roomLeft(manifest, [...sides.values()], manifest.space) : { room: null, notices: [] };
  notices.push(...overlapsOf(looks), ...uncheckedOf(near), ...weight(parts, grams, supports), ...place.notices);
  return { manifest, parts, fits, unsaid: near.map(({ sides: [a, b] }) => [a.part.id, b.part.id]), room: place.room, notices };
}

export function judgePrint({ manifest, parts, fits, unsaid, room, notices }: PrintReading, errors: PrinterErrors): PrintReport {
  const answers = fits.map(({ fit, reading }) => judgeFit(reading, fit, errors, manifest.printSpec!.layerHeightMm));
  const all = [...notices, ...answers.flatMap(({ notice, fuses }) => [notice, fuses].filter((one) => one !== null))];
  return { notices: LEVELS.flatMap((level) => all.filter((one) => one.level === level)), fits: answers, unsaid, parts, grams: together(parts), room };
}

function weigh({ lowMm3, highMm3, solidMm3 }: Plastic, densityKgM3: number): Grams {
  const grams = (mm3: number) => (mm3 * densityKgM3) / 1e6;
  return { low: grams(lowMm3), high: grams(highMm3), solid: grams(solidMm3) };
}

const together = (parts: PrintedPart[]): Grams | null =>
  parts.reduce<Grams | null>((sum, { grams }) => sum && grams && { low: sum.low + grams.low, high: sum.high + grams.high, solid: sum.solid + grams.solid }, { low: 0, high: 0, solid: 0 });

const inMm = (geometry: BufferGeometry): Box3 => {
  const { min, max } = new Box3().setFromBufferAttribute(geometry.getAttribute('position') as BufferAttribute);
  return new Box3(min.multiplyScalar(1000), max.multiplyScalar(1000));
};
const vec = (at: Vector3): Vec3 => at.toArray().map((value) => round(value, 2)) as Vec3;
const named = ({ name }: { name: string }) => `“${name}”`;

function noPlate(part: Part, sizeMm: Vec3, message: string, { printSpec }: Manifest): Notice {
  const { widthMm, depthMm, heightMm } = PRINTERS[printSpec!.printer];
  const [w, h, d] = sizeMm.map((side) => round(side, 1));
  const atMm = part.assembledCenterM.map((value) => round(value * 1000, 2)) as Vec3;
  return {
    code: 'too-large', level: 'error', partIds: [part.id], atMm, message,
    fix: 'Cut it in two parts that fit, make it smaller, or take a larger printer.',
    evidence: [
      { name: 'As it lies', value: `${w} × ${d} × ${h}`, unit: 'mm', from: 'mesh' },
      { name: 'The printer takes', value: `${widthMm} × ${depthMm} × ${heightMm}`, unit: 'mm', from: 'default' },
    ],
    marks: [{ partId: part.id, atMm }],
  };
}

/** The pairs that the file says nothing of, or only something of one place: no more than whether they are in each other can be known. */
function* others(sides: PairSide[], fits: PrintReading['fits']): Generator<void, PairLook[], void> {
  const looks: PairLook[] = [];
  const boxes = sides.map(({ mesh: geometry }) => inMm(geometry));
  for (const [i, a] of sides.entries()) {
    const around = boxes[i]!.clone().expandByScalar(NEAR_MM);
    for (const [j, b] of sides.entries()) {
      if (j <= i || (a.bought && b.bought) || !around.intersectsBox(boxes[j]!)) continue;
      const own = fits.filter(({ fit: { partIds } }) => partIds.includes(a.part.id) && partIds.includes(b.part.id));
      // All of them was read, or what is wrong is already told.
      if (own.some(({ fit, reading: { faults, overlap } }) => !fit.atM || faults.length > 0 || isInto(overlap))) continue;
      const look = yield* lookAtPair(a, b, NEAR_MM);
      looks.push(own.length > 0 ? { ...look, near: false } : look);
    }
  }
  return looks;
}

/** Once for all that nobody can know, and once for all that nobody said. */
function uncheckedOf(near: PairLook[]): Notice[] {
  const notice = (looks: PairLook[], why: string, nameOf: (look: PairLook) => string, fix: string, evidence: Evidence[] = []): Notice[] => {
    if (looks.length === 0) return [];
    const more = looks.length > MOST_NAMED ? `, and ${looks.length - MOST_NAMED} more` : '';
    return [
      {
        code: 'unchecked-fit', level: 'unchecked', partIds: [...new Set(looks.flatMap(({ sides }) => sides.map(({ part }) => part.id)))],
        message: `${why}: ${looks.slice(0, MOST_NAMED).map(nameOf).join(', ')}${more}.`, fix,
        evidence: [{ name: 'Pairs', value: looks.length, from: 'mesh' }, ...evidence],
        marks: [],
      },
    ];
  };
  return [
    ...notice(near.filter(({ faults }) => faults.length > 0), 'Nobody can say whether these are in each other', (look) => `${namesOf(look)} (${reasonOf(look.faults)})`, 'Mend the mesh first: export it again, closed, and with each face once.'),
    ...notice(
      near.filter(({ faults }) => faults.length === 0), 'The file does not say how these go together, so only that they are not in each other was checked', namesOf,
      'Say in `fits` of assembly.json what you expect of each pair: press, snug, slide, free or touch.', [usual('Nearer than', NEAR_MM)],
    ),
  ];
}

function weight(parts: PrintedPart[], says: number, supports: boolean): Notice[] {
  const grams = together(parts);
  if (!grams) return [];
  const [low, high, solid] = [grams.low, grams.high, grams.solid].map((value) => round(value, value < 10 ? 1 : 0)) as [number, number, number];
  if (says >= low && says <= high) return [];
  const over = says > solid;
  const counted = supports ? ' without the supports' : '';
  return [
    {
      code: 'mass', level: over ? 'warn' : 'note', partIds: parts.map(({ part }) => part.id),
      message: over
        ? `The file says ${says} g, more than it would weigh if it were all solid: ${solid} g by the meshes${counted}.`
        : `The file says ${says} g, and by the meshes it takes ${low} to ${high} g${counted}${says > high ? `, or ${solid} g if it is all solid` : ''}.`,
      fix: over ? 'Look at the scale of the meshes, at `densityKgM3`, and at `printSpec.grams`.' : 'Put what your slicer says in `printSpec.grams`. The range is for 2 to 3 walls and 10 to 20 % of infill.',
      evidence: [written('The file says', says, 'g'), mesh('At least', low, 'g'), mesh('At most', high, 'g'), mesh('All solid', solid, 'g')],
      marks: [],
    },
  ];
}

/** The model as it is assembled, in the room it has: it may be turned by a quarter. */
function roomLeft({ name }: Manifest, sides: PairSide[], { name: where, sizeMm }: Space): { room: Room; notices: Notice[] } {
  const boxes = sides.map(({ part, mesh: geometry }) => ({ part, box: inMm(geometry) }));
  const size = boxes.reduce((sum, { box }) => sum.union(box), new Box3()).getSize(new Vector3());
  const ways = [false, true].map((turned) => {
    const over = [['wide', turned ? size.z : size.x, sizeMm.width, turned ? 2 : 0], ['deep', turned ? size.x : size.z, sizeMm.depth, turned ? 0 : 2], ['high', size.y, sizeMm.height, 1]] as const;
    const sidesOver = over.map(([word, own, most, axis]) => ({ word, own, most, axis, mm: own - most })).sort((a, b) => b.mm - a.mm);
    return { turned, sides: sidesOver, worst: sidesOver[0]! };
  });
  const { turned, sides: all, worst } = ways.reduce((a, b) => (b.worst.mm < a.worst.mm ? b : a));
  const room: Room = { name: where, leftMm: round(-worst.mm, 2) + 0, turned };
  if (-worst.mm >= ROOM_MM) return { room, notices: [] };
  // What reaches the farthest that way.
  const { part, box } = boxes.reduce((a, b) => (b.box.max.getComponent(worst.axis) > a.box.max.getComponent(worst.axis) ? b : a));
  const at = vec(box.getCenter(new Vector3()).setComponent(worst.axis, box.max.getComponent(worst.axis)));
  const marks: Mark[] = [{ partId: part.id, atMm: at }];
  const how = turned ? ', turned by a quarter' : '';
  const missing = all.filter((one) => one.mm > 0);
  const evidence = (missing.length > 0 ? missing : [worst]).flatMap(({ word, own, most }) => [mesh(`The model is ${word}`, own), written(`The room is ${word}`, most, 'mm')]);
  const notice: Notice =
    missing.length > 0
      ? {
          code: 'no-room', level: 'error', partIds: [part.id], atMm: at, marks, evidence,
          message: `${named({ name })} does not fit in ${named({ name: where })}: it is ${missing.map((one) => `${mm(one.mm)} too ${one.word}`).join(' and ')}${how}.`,
          fix: `Make it ${missing.map((one) => `${mm(one.mm + ROOM_MM)} less ${one.word}`).join(' and ')}, or find it another place.`,
        }
      : {
          code: 'no-room', level: 'warn', partIds: [part.id], atMm: at, marks, evidence,
          message: `${named({ name })} goes in ${named({ name: where })} with ${mm(-worst.mm)} left only${how}: it may be hard to take it out.`,
          fix: `Make it ${mm(ROOM_MM + worst.mm)} less ${worst.word}. A print is a little larger than its drawing.`,
        };
  return { room, notices: [notice] };
}
