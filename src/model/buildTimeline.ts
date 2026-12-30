/** The build as a timeline: what each stage shows, in which order and for how long. The 3D view and the bar both read it. */

import { Euler, Vector3 } from 'three';
import { boundsOfPartsMm, isLaserCut, isPrinted, LASER_PHASES, PHASES, PRINT_PHASES, type HardwareItem, type Manifest, type Operation, type Part, type Phase, type Step, type TimelineStage, type ToolId, type Vec3 } from './assemblySchema';
import { boardOf, sidesMm, type CutPlan } from './cutPlan';
import { LASER_S } from './laserCutting';
import type { Plate, PrintPlan } from './printPlates';
import { LAYERS_S } from './printing';
import { easeInOutCubic, FLY_DURATION_S, INSERT_DURATION_S } from './stepAnimation';
import { formatLength, type PanelStock, type UnitSystem } from './storeCatalog';
import { WALL_S, wallActLabel, wallActSpan, wallOperations } from './wallMount';

export const PHASE_LABEL: Record<Phase, string> = {
  stock: 'Stock', cut: 'Cut', prep: 'Prep', 'print-bed': 'Print bed', 'print-layers': 'Print layers',
  'laser-bed': 'Laser bed', 'laser-cut': 'Engrave & cut', assemble: 'Assemble',
};

export const phasesOf = (manifest: Manifest): readonly Phase[] =>
  isPrinted(manifest) ? PRINT_PHASES : isLaserCut(manifest) ? LASER_PHASES : PHASES;

export const TOOL_LABEL: Record<ToolId, string> = {
  'circular-saw': 'Circular saw',
  'miter-saw': 'Miter saw',
  'drill-driver': 'Drill-driver',
  'hole-saw': 'Hole saw',
  jigsaw: 'Jigsaw',
  'orbital-sander': 'Orbital sander',
  'bar-clamp': 'Bar clamp',
  'wood-glue': 'Wood glue',
  mallet: 'Mallet',
  'tape-measure': 'Tape measure',
  'hex-key': 'Hex key',
  screwdriver: 'Screwdriver',
};

/** The timeline of the manifest. A phase it does not tell is made from the cut plan or the plates, the notes of the parts and the steps. */
export function resolveTimeline(manifest: Manifest, plan: CutPlan, prints?: PrintPlan): TimelineStage[] {
  const own = manifest.timeline ?? [];
  return phasesOf(manifest).flatMap((phase) => {
    const told = own.filter((stage) => stage.phase === phase);
    return told.length > 0 ? told : DEFAULTS[phase](manifest, plan, prints);
  });
}

/** Before the plates are laid out, a print still has its two phases. */
const NO_PLATE = [undefined];

const DEFAULTS: Record<Phase, (manifest: Manifest, plan: CutPlan, prints?: PrintPlan) => TimelineStage[]> = {
  stock: (_, { panels, linear }) =>
    panels.length > 0 || linear ? [{ phase: 'stock', title: 'Lay out the boards', operations: [{ kind: 'layout-stock' }] }] : [],
  cut: (_, { panels, linear }) => [
    ...(panels.length > 0
      ? [{ phase: 'cut', title: 'Cut the panels', operations: [{ kind: 'saw-cut', toolId: 'circular-saw', target: 'sheets' }] } satisfies TimelineStage]
      : []),
    ...(linear
      ? [{ phase: 'cut', title: 'Cut the bars', operations: [{ kind: 'saw-cut', toolId: 'miter-saw', target: 'bars' }] } satisfies TimelineStage]
      : []),
  ],
  prep: (manifest, plan) => {
    const operations = [...fingerPull(manifest), ...sanding(plan)];
    return operations.length > 0 ? [{ phase: 'prep', title: 'Shape and sand the pieces', operations }] : [];
  },
  'print-bed': ({ materials }, _, prints) =>
    (prints?.plates ?? NO_PLATE).map((plate): TimelineStage => {
      const parts = plate?.parts.length ?? 1;
      const filaments = [...new Set(plate?.parts.map(({ part }) => materials[part.materialId]!.name))];
      return {
        phase: 'print-bed', plate, operations: [],
        title: parts === 0 ? 'Nothing fits on the plate' : (plate?.of ?? 1) > 1 ? plateName(plate!) : parts === 1 ? 'Place it on the plate' : 'Place the parts on the plate',
        ...(filaments.length > 0 && { description: `${count(parts, 'part')} in ${new Intl.ListFormat('en-GB').format(filaments)}.` }),
      };
    }),
  'print-layers': (_, __, prints) =>
    (prints?.plates ?? NO_PLATE)
      .filter((plate) => plate?.layers !== 0)
      .map((plate): TimelineStage => ({
        phase: 'print-layers', plate, operations: [],
        title: (plate?.of ?? 1) > 1 ? `Print ${plateName(plate!).toLowerCase()}` : 'Print it layer by layer',
      })),
  'laser-bed': ({ laserSpec }) => [{
    phase: 'laser-bed', title: 'Lay the sheet on the bed', operations: [],
    description: `${laserSpec!.paths.length} panels on one sheet of ${laserSpec!.material.toLowerCase()}, ${laserSpec!.thicknessMm} mm. Red is cut, blue is scored, black is burnt.`,
  }],
  'laser-cut': () => [{
    phase: 'laser-cut', title: 'Engrave, then cut', operations: [],
    description: 'The engraving comes first, while the sheet cannot move. Then the laser cuts every panel out, and what is left around them is waste.',
  }],
  assemble: (manifest) => manifest.steps.map((step) => ({ phase: 'assemble', step: step.step, title: step.title, operations: joining(manifest, step) })),
};

const HOLE_SAW_MM = 32;

/** The notes name a finger pull and its size; it is cut in the middle of the top edge, through the thickness. */
function fingerPull({ parts }: Manifest): Operation[] {
  const part = parts.find(({ notes }) => notes && /finger pull/i.test(notes));
  const depth = Number(part?.notes!.match(/(\d+) [x×] (\d+) mm/)?.[2] ?? 0);
  if (!part || depth <= HOLE_SAW_MM / 2) return [];
  const { x, y, z } = part.dimensionsMm;
  const through = x < z ? x : z;
  if (y < HOLE_SAW_MM || y <= through) return [];
  const top = (y / 2 - (depth - HOLE_SAW_MM / 2)) / 1000;
  const [atLocalM, normal]: [Vec3, Vec3] = x < z ? [[x / 2000, top, 0], [1, 0, 0]] : [[0, top, z / 2000], [0, 0, 1]];
  return [{ kind: 'hole-saw', toolId: 'hole-saw', partId: part.id, atLocalM, normal, diameterMm: HOLE_SAW_MM, depthMm: through, callout: 'Finger pull' }];
}

/** The largest panel stands for all of them. */
function sanding({ panels }: CutPlan): Operation[] {
  const pieces = panels.flatMap(({ sheets }) => sheets.flatMap(({ placements }) => placements));
  const [largest] = pieces.sort((a, b) => b.w * b.h - a.w * a.h);
  return largest ? [{ kind: 'sand', toolId: 'orbital-sander', partId: largest.partId, callout: 'Every piece: 120, 180, 240 grit' }] : [];
}

const FASTENERS: [RegExp, Extract<Operation, { kind: 'fasten' }>['toolId']][] = [
  [/glue/i, 'wood-glue'],
  [/dowel/i, 'mallet'],
  [/screw/i, 'drill-driver'],
  [/hex|allen|bolt|cam lock/i, 'hex-key'],
];

/** What the hardware of a step asks for. Where exactly is not written, so each tool acts in the middle of the face. */
function joining({ parts, steps, wallMount }: Manifest, step: Step): Operation[] {
  if (wallMount?.step === step.step) return wallOperations(wallMount.defaultWall, wallMount.anchorSize);
  const main = step.partIds
    .map((id) => parts.find((part) => part.id === id)!)
    .sort((a, b) => volume(b) - volume(a))
    .find(({ insertOffsetM }) => Math.hypot(...insertOffsetM) > 0);
  if (!main) return [];
  const axis = main.insertOffsetM.reduce((best, value, i) => (Math.abs(value) > Math.abs(main.insertOffsetM[best]!) ? i : best), 0);
  const side = Math.sign(main.insertOffsetM[axis]!);
  const size = [main.dimensionsMm.x, main.dimensionsMm.y, main.dimensionsMm.z];
  const along = (value: number): Vec3 => [0, 1, 2].map((i) => (i === axis ? value : 0)) as Vec3;
  const onFace = { partId: main.id, atLocalM: along((side * size[axis]!) / 2000), normal: along(side) };
  const operations = FASTENERS.filter(([words]) => words.test(step.fasteners ?? '')).map(
    ([, toolId]): Operation => ({ kind: 'fasten', toolId, ...onFace, callout: step.fasteners }),
  );

  if (/clamp/i.test(`${step.description} ${step.tip ?? ''}`)) {
    // The clamps go from the new part to the panel that faces it, on the other side of what is already there.
    const before = new Set(steps.filter((other) => other.step < step.step).flatMap(({ partIds }) => partIds));
    const facing = parts
      .filter((part) => before.has(part.id) && side * (main.assembledCenterM[axis]! - part.assembledCenterM[axis]!) > 0)
      .sort((a, b) => overlap(main, b, axis) - overlap(main, a, axis))[0];
    const held = facing ? [facing, main] : [main];
    operations.push({
      kind: 'clamp', toolId: 'bar-clamp', partIds: held.map(({ id }) => id), spanMm: Number(boundsOfPartsMm(held)[axis]!.toFixed(1)),
      callout: 'Until the glue is dry',
    });
  }
  return operations;
}

const volume = ({ dimensionsMm: { x, y, z } }: Part) => x * y * z;

/** Area in which two parts are in front of each other, seen along an axis. */
function overlap(a: Part, b: Part, axis: number): number {
  const sizes = [a, b].map(({ dimensionsMm: { x, y, z } }) => [x / 1000, y / 1000, z / 1000]);
  return [0, 1, 2]
    .filter((i) => i !== axis)
    .map((i) => {
      const half = (sizes[0]![i]! + sizes[1]![i]!) / 2;
      return Math.max(0, Math.min(half - Math.abs(a.assembledCenterM[i]! - b.assembledCenterM[i]!), sizes[0]![i]!, sizes[1]![i]!));
    })
    .reduce((area, side) => area * side, 1);
}

/** Neighbors of one tool, part, face and size: one set-up of the tool. */
export type OperationGroup = Operation[];

const setUp = (operation: Operation) =>
  JSON.stringify([
    operation.kind,
    operation.toolId,
    'partId' in operation && operation.partId,
    'normal' in operation && operation.normal,
    'diameterMm' in operation && [operation.diameterMm, operation.depthMm],
    'target' in operation && operation.target,
    'spanMm' in operation && [operation.partIds, operation.spanMm],
    'act' in operation && operation.act,
    isBefore(operation),
  ]);

/** Glue goes on before the parts meet. */
export const isBefore = (operation: Operation): boolean =>
  operation.kind === 'fasten' && (operation.beforeInsert ?? operation.toolId === 'wood-glue');

export function operationGroups({ operations, phase }: TimelineStage): OperationGroup[] {
  const groups: OperationGroup[] = [];
  let last = '';
  for (const operation of operations) {
    const key = setUp(operation);
    if (key === last) groups.at(-1)!.push(operation);
    else groups.push([operation]);
    last = key;
  }
  return phase === 'assemble' ? [...groups.filter(([first]) => isBefore(first!)), ...groups.filter(([first]) => !isBefore(first!))] : groups;
}

/** To see the part land on the plate, or the sheet on the bed. */
const PLATE_S = 2;
const TIMES_S = { layout: 2.4, cut: 0.62, settle: 0.9, place: 0.5, hole: 0.42, holeSaw: 2.4, sand: 2.8, mark: 1.1, markCut: 1.6, clamp: 1.4, fasten: 0.55, turn: 1.7, rest: 0.6 };

export type ScheduledGroup = { operations: OperationGroup; startS: number; endS: number; /** Before the first act, and for each one. */ leadS: number; actS: number };
export type Schedule = {
  groups: ScheduledGroup[];
  /** When the parts of an assembly step leave for their seat. */
  enterS: number;
  /** The last movement, and a moment to look at the result. */
  durationS: number;
};

/** The time before the first act and the time of each act: one per cut, per hole, per screw. */
export function groupTiming(group: OperationGroup, plan: CutPlan): { leadS: number; actS: number; acts: number; tailS: number } {
  const first = group[0]!;
  switch (first.kind) {
    case 'layout-stock':
      return { leadS: 0, actS: TIMES_S.layout, acts: 1, tailS: 0 };
    case 'saw-cut': {
      const acts = first.target === 'sheets'
        ? plan.panels.reduce((sum, { sheets }) => sum + sheets.reduce((cuts, sheet) => cuts + sheet.cuts.length, 0), 0)
        : (plan.linear?.bars.reduce((sum, bar) => sum + bar.cutsMm.length, 0) ?? 0);
      return { leadS: TIMES_S.markCut, actS: TIMES_S.cut, acts, tailS: TIMES_S.settle };
    }
    // The place of a hole is marked before the drill comes.
    case 'drill':
      return { leadS: TIMES_S.mark, actS: TIMES_S.hole, acts: group.length, tailS: 0 };
    case 'hole-saw':
      return { leadS: TIMES_S.mark, actS: TIMES_S.holeSaw, acts: group.length, tailS: 0 };
    case 'sand':
      return { leadS: TIMES_S.place, actS: TIMES_S.sand, acts: 1, tailS: 0 };
    case 'clamp':
      return { leadS: 0, actS: TIMES_S.clamp, acts: 1, tailS: 0 };
    case 'fasten':
      return { leadS: 0.2, actS: first.toolId === 'screwdriver' ? TIMES_S.turn : TIMES_S.fasten, acts: group.length, tailS: 0 };
    case 'wall-mount': {
      const [from, to] = wallActSpan(first.act);
      return { leadS: 0, actS: (to - from) * WALL_S, acts: 1, tailS: 0 };
    }
  }
}

/** The step that fixes the piece to a wall: no part comes in, and its acts begin at once. */
export const isWallStage = ({ operations }: TimelineStage): boolean => operations[0]?.kind === 'wall-mount';

export function scheduleStage(stage: TimelineStage, plan: CutPlan): Schedule {
  if (stage.phase === 'print-bed' || stage.phase === 'laser-bed') return { groups: [], enterS: 0, durationS: PLATE_S };
  if (stage.phase === 'print-layers') return { groups: [], enterS: 0, durationS: LAYERS_S + TIMES_S.rest };
  if (stage.phase === 'laser-cut') return { groups: [], enterS: 0, durationS: LASER_S + TIMES_S.rest };
  const groups: ScheduledGroup[] = [];
  const comesIn = stage.phase === 'assemble' && !isWallStage(stage);
  let clock = comesIn ? FLY_DURATION_S : 0;
  let enterS: number | null = comesIn ? null : 0;
  const enter = () => {
    enterS = clock;
    clock += INSERT_DURATION_S;
  };
  for (const operations of operationGroups(stage)) {
    if (enterS === null && !isBefore(operations[0]!)) enter();
    const { leadS, actS, acts, tailS } = groupTiming(operations, plan);
    const startS = clock;
    clock += leadS + actS * acts + tailS;
    groups.push({ operations, startS, endS: clock, leadS, actS });
  }
  if (enterS === null) enter();
  return { groups, enterS: enterS!, durationS: clock + TIMES_S.rest };
}

/** How far a cam is turned, `p` of the way through its act: the screwdriver first comes to it. */
export const turnShare = (p: number): number => easeInOutCubic((p - 0.25) / 0.5);
/** The same for what is driven in, which goes one third of the way with each stroke of the mallet. */
export const STROKES = [0.34, 0.62, 0.9];
export const driveShare = (p: number): number => STROKES.filter((at) => p >= at).length / STROKES.length;

/** Between two boards, until their cams draw them together. */
const GAP_M = 0.008;
const NOWHERE: Vec3 = [0, 0, 0];

export type HardwareWork = {
  spans: ReadonlyMap<string, { startS: number; endS: number }>;
  /** What a tool has done to a piece of hardware by then, from 0 to 1. What no tool works on in this stage is done. */
  share: (hardwareId: string, clockS: number) => number;
  /** How far a part that comes in at this step still is from its seat, because its cams are not locked. */
  gap: (partId: string, clockS: number) => Vec3;
};

/** The cams, keys and pegs that the tools of an assembly step work on, one after the other. */
export function hardwareWork(manifest: Manifest, stage: TimelineStage, { groups }: Schedule): HardwareWork {
  const spans = new Map<string, { startS: number; endS: number }>();
  for (const { operations, startS, leadS, actS } of groups) {
    operations.forEach((one, i) => {
      if (one.kind === 'fasten' && one.hardwareId) spans.set(one.hardwareId, { startS: startS + leadS + actS * i, endS: startS + leadS + actS * (i + 1) });
    });
  }
  const items = new Map(manifest.hardware?.map((item) => [item.id, item]));
  const share = (id: string, clockS: number) => {
    const span = spans.get(id);
    if (!span) return 1;
    return (items.get(id)?.kind === 'cam-lock-15' ? turnShare : driveShare)((clockS - span.startS) / (span.endS - span.startS));
  };

  const coming = manifest.steps.find(({ step }) => step === stage.step)?.partIds ?? [];
  /** The cams that pull on each part that comes in, and where to. */
  const pulls = new Map<string, { id: string; back: Vector3 }[]>();
  for (const id of spans.keys()) {
    const item = items.get(id);
    if (item?.kind !== 'cam-lock-15' || !item.attachToPartId) continue;
    const { along, partId } = boltOf(manifest, item);
    const ends = [{ part: item.attachToPartId, back: along.clone().negate() }, { part: partId, back: along }];
    const moving = ends.filter(({ part }) => part && coming.includes(part) && manifest.parts.some(({ id: one, insertOffsetM }) => one === part && Math.hypot(...insertOffsetM) > 0));
    if (moving.length === 1) pulls.set(moving[0]!.part!, [...(pulls.get(moving[0]!.part!) ?? []), { id, back: moving[0]!.back }]);
  }
  return {
    spans,
    share,
    gap(partId, clockS) {
      const cams = pulls.get(partId);
      if (!cams) return NOWHERE;
      const open = cams.reduce((sum, { id }) => sum + 1 - share(id, clockS), 0) / cams.length;
      const back = cams.reduce((sum, one) => sum.add(one.back), new Vector3()).divideScalar(cams.length);
      return back.multiplyScalar(GAP_M * open).toArray().map((value) => Number(value.toFixed(9)) + 0) as Vec3;
    },
  };
}

/** Where the bolt of a cam goes, and the part it ends in. */
function boltOf({ parts }: Manifest, { positionM, rotationDeg = [0, 0, 0] }: HardwareItem): { along: Vector3; partId: string | undefined } {
  const turn = new Euler(...(rotationDeg.map((degrees) => (degrees * Math.PI) / 180) as Vec3));
  const tip = new Vector3(0.03, -0.008, 0).applyEuler(turn).add(new Vector3(...positionM)).toArray();
  const partId = parts.find(({ assembledCenterM, dimensionsMm: { x, y, z } }) => [x, y, z].every((size, i) => Math.abs(tip[i]! - assembledCenterM[i]!) <= size / 2000 + 1e-6))?.id;
  return { along: new Vector3(1, 0, 0).applyEuler(turn), partId };
}

/** Which group is at work; the next one while the parts move. */
export function groupAt({ groups }: Schedule, clockS: number): number {
  const index = groups.findIndex(({ endS }) => clockS < endS);
  return index < 0 ? groups.length - 1 : index;
}

export const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
export const plateName = ({ number, of }: Plate) => `Plate ${number} of ${of}`;

type Bore = Extract<Operation, { depthMm: number }>;

/** The board of the store that a hole goes right through, when it is not as thick as the part drawn in the model. */
function throughBoard({ depthMm, normal }: Bore, part: Part, plan: CutPlan): PanelStock | null {
  const board = boardOf(plan, part.id);
  // A piece may also be sawn from another board than the one of the model, to buy one less.
  if (!board || (board.actualMm === board.modelMm && Math.abs(board.modelMm - sidesMm(part)[2]) <= 1)) return null;
  const across = Math.abs(normal[sideAxes(part).thin]!);
  // In an edge, a hole has the whole width of the part.
  if (across < 0.7) return null;
  return depthMm * across >= Math.min(board.actualMm, sidesMm(part)[2]) - 0.25 ? board : null;
}

/** `Ø 8 × 29 mm`, or `Ø 5/16" × 1 1/8"`; `Ø 3/16" · Through · 11.5 mm / ½"` when the board of the store sets the depth. */
export function boreSize(bore: Bore, part: Part, plan: CutPlan, system: UnitSystem): string {
  const board = throughBoard(bore, part, plan);
  if (board) {
    const measured = `${board.actualMm} mm`;
    return `Ø ${formatLength(bore.diameterMm, system)} · Through · ${measured === board.short ? measured : `${measured} / ${board.short}`}`;
  }
  return system === 'metric'
    ? `Ø ${bore.diameterMm} × ${bore.depthMm} mm`
    : `Ø ${formatLength(bore.diameterMm, system)} × ${formatLength(bore.depthMm, system)}`;
}

/** One line for a set-up: the tool, its size and how often it acts. */
export function groupLabel(group: OperationGroup, { parts, wallMount }: Manifest, plan: CutPlan, system: UnitSystem): string {
  const first = group[0]!;
  if (first.kind === 'wall-mount') return wallActLabel(first.act, wallMount!.defaultWall, wallMount!.anchorSize);
  const tool = TOOL_LABEL[first.toolId ?? 'tape-measure'];
  switch (first.kind) {
    case 'layout-stock':
      return tool;
    case 'saw-cut':
      return `${tool} · ${first.target === 'sheets' ? 'panels' : 'bars'}`;
    case 'drill':
    case 'hole-saw':
      return `${tool} · ${boreSize(first, parts.find(({ id }) => id === first.partId)!, plan, system)} · ${count(group.length, 'hole')}`;
    case 'clamp':
      return `2 × ${tool} · ${formatLength(first.spanMm, system)}`;
    case 'fasten':
      return `${tool} · ${count(group.length, first.toolId === 'drill-driver' ? 'screw' : first.toolId === 'screwdriver' ? 'cam' : 'point')}`;
    case 'sand':
      return tool;
  }
}

/** How far a hole is from the two nearest edges of its face, in millimeters: what to mark with a square. */
export function edgeDistancesMm(part: Part, atLocalM: Vec3, normal: Vec3): [number, number] {
  const size = [part.dimensionsMm.x, part.dimensionsMm.y, part.dimensionsMm.z];
  const depth = normal.reduce((best, value, i) => (Math.abs(value) > Math.abs(normal[best]!) ? i : best), 0);
  const distances = [0, 1, 2].filter((i) => i !== depth).map((i) => Number((size[i]! / 2 - Math.abs(atLocalM[i]! * 1000)).toFixed(1)));
  return distances as [number, number];
}

/** The axis of the thickness, of the width and of the length of a part. */
export function sideAxes(part: Part): { thin: number; middle: number; long: number } {
  const size = [part.dimensionsMm.x, part.dimensionsMm.y, part.dimensionsMm.z];
  const [long] = sidesMm(part);
  const longest = size.indexOf(long);
  const [middle, thin] = [0, 1, 2].filter((i) => i !== longest).sort((a, b) => size[b]! - size[a]!) as [number, number];
  return { thin, middle, long: longest };
}
