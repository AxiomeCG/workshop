/** The last step of a piece that hangs on a wall: what to buy for that wall, and the four acts that fix it there. */

import { anchorFor, topRow, WALLS, type Anchor } from '../physics/wallAnchorPhysics';
import { WALL_ACTS, type AnchorSize, type BomLine, type HardwareItem, type HardwareKind, type Manifest, type Operation, type ToolId, type Vec3, type WallAct, type WallMaterialId } from './assemblySchema';
import { easeInOutCubic } from './stepAnimation';

/** The whole step, and when each act ends, as a share of it. */
export const WALL_S = 10;
const ENDS: Record<WallAct, number> = { drill: 0.25, insert: 0.5, expand: 0.8, hang: 1 };
export const wallActSpan = (act: WallAct): [number, number] => [ENDS[WALL_ACTS[WALL_ACTS.indexOf(act) - 1]!] ?? 0, ENDS[act]];

const ANCHOR_ID = 'wall-anchor-';
export const isWallAnchor = ({ id }: Pick<HardwareItem, 'id'>): boolean => id.startsWith(ANCHOR_ID);

type Tool = { name: string; spec: string; cost: number };
const PLIERS: Tool = { name: 'Molly setting pliers', spec: 'For M4 to M6 anchors', cost: 24.9 };
/** The usual ones do not take an M8. */
const LARGE_PLIERS: Tool = { ...PLIERS, spec: 'For M4 to M8 anchors', cost: 34.9 };
/** For one anchor, from the small one to the large one. */
const EACH_EUR: Record<WallMaterialId, Record<AnchorSize, number>> = {
  'placo-ba13': { small: 0.35, medium: 0.45, large: 0.6 },
  'placo-double': { small: 0.65, medium: 0.75, large: 1.1 },
  'hollow-brick': { small: 0.25, medium: 0.35, large: 0.6 },
  concrete: { small: 0.25, medium: 0.35, large: 0.6 },
  'wood-studs': { small: 0.2, medium: 0.6, large: 0.95 },
};
const PLUG_SCREW: Record<AnchorSize, string> = { small: '4 × 40', medium: '5 × 50', large: '7 × 60' };

/** What the shop calls it, and the tool it needs. */
function toBuy(wall: WallMaterialId, size: AnchorSize): { name: string; spec: string; tool?: Tool } {
  const { kind, name, short, drillMm, lengthMm } = anchorFor(wall, size);
  if (kind === 'molly-anchor-m5') return { name: `${name} anchors`, spec: `Metal, ${short} × ${lengthMm} mm, Ø ${drillMm} mm hole`, tool: short === 'M8' ? LARGE_PLIERS : PLIERS };
  if (kind === 'fischer-duopower-8') return { name: `${name} anchors`, spec: `Nylon, ${drillMm} × ${lengthMm} mm, with ${PLUG_SCREW[size]} mm screws, Ø ${drillMm} mm hole` };
  const isScrew = name.startsWith('Wood screw');
  return { name: name.replace(/^(Wood screw|Lag bolt)/, '$1s'), spec: `Zinc-plated steel, ${short.slice(2)} × ${lengthMm} mm, ${isScrew ? '' : 'with washers, '}Ø ${drillMm} mm pilot hole` };
}

/** The board in front of the timber. */
const BOARD_MM = 12.5;
function howFor(wall: WallMaterialId, size: AnchorSize): Record<WallAct, string> {
  const { kind, name, holeMm, lengthMm } = anchorFor(wall, size);
  const hang = 'Take the screws out, put them through the back, tighten';
  if (kind === 'molly-anchor-m5') {
    return { drill: 'Straight through the board, without the hammer', insert: 'Push it in until its collar lies on the board', expand: 'Squeeze: four wings fold open behind the board', hang };
  }
  if (kind === 'fischer-duopower-8') {
    return { drill: `${holeMm} mm deep, then blow the dust out`, insert: 'Tap it in, flush with the wall', expand: 'The screw spreads the plug in its hole', hang };
  }
  const what = name.startsWith('Wood screw') ? 'screw' : 'bolt';
  return {
    drill: 'Pilot hole through the board, into the timber', insert: `Start the ${what} by hand`,
    expand: `Its thread bites ${Math.floor(lengthMm - BOARD_MM)} mm into the timber`, hang: `Take the ${what}s out, put them through the back, tighten`,
  };
}

/** One set-up for each act, for the clock, the camera and the list of tools. */
export const wallOperations = (wall: WallMaterialId, size: AnchorSize = 'medium'): Operation[] => WALL_ACTS.map((act) => ({ kind: 'wall-mount', act, callout: howFor(wall, size)[act] }));

/** What does each act, for the list of tools. */
export function wallActLabel(act: WallAct, wall: WallMaterialId, size: AnchorSize = 'medium'): string {
  const anchor = anchorFor(wall, size);
  if (act === 'drill') return `Drill-driver · Ø ${anchor.drillMm} mm`;
  if (act === 'insert') return anchor.name;
  if (act === 'hang') return 'Hang and tighten';
  return anchor.kind === 'molly-anchor-m5' ? PLIERS.name : `Drill-driver · ${anchor.name.startsWith('Lag') ? 'bolt' : 'screw'}`;
}

/** The size of the models of the kit: the body of a Molly and of a plug fills its hole, a bolt cuts its own way. */
const KIT_MM: Partial<Record<HardwareKind, { wide: number; long: number }>> = { 'molly-anchor-m5': { wide: 10, long: 0 }, 'fischer-duopower-8': { wide: 8, long: 40 }, 'lag-bolt-stud': { wide: 6, long: 70 } };
/** How many times as wide and as long as the model of the kit. A Molly is as long as its board asks for, which the model already is. */
export function stretchOf({ kind, short, drillMm, lengthMm }: Anchor): [number, number] {
  const { wide, long } = KIT_MM[kind]!;
  return [(kind === 'lag-bolt-stud' ? Number(short.slice(2)) : drillMm) / wide, long > 0 ? lengthMm / long : 1];
}

/** So many anchors at the top, evenly between the outer two. The low ones stay, and one alone has nowhere to go. */
function spread(anchorsM: Vec3[], count: number | undefined): Vec3[] {
  const row = topRow(anchorsM);
  const [first, last] = [row[0]!, row.at(-1)!];
  if (count === undefined || count < 2 || !canSpread(anchorsM)) return anchorsM;
  const between = Array.from({ length: count }, (_, i) => first.map((from, axis) => from + ((last[axis]! - from) * i) / (count - 1)) as Vec3);
  return [...between, ...anchorsM.filter((one) => !row.includes(one))];
}
export const canSpread = (anchorsM: readonly Vec3[]): boolean => {
  const row = topRow(anchorsM);
  return row.at(-1)![0] - row[0]![0] > 0.01;
};

/** What the user may take. */
export const ANCHOR_COUNTS = [2, 3, 4] as const;
export type AnchorPick = { size?: AnchorSize; /** At the top; as many as in the file without it. */ count?: number };

/** The model for this wall and these anchors, with the step that fixes it there. What does not hang on a wall stays as it is. */
export function withWall(manifest: Manifest, wall: WallMaterialId | undefined, { size = 'medium', count: wanted }: AnchorPick = {}): Manifest {
  const { wallMount, steps, timeline, hardware = [], bom } = manifest;
  if (!wallMount || !wall) return manifest;
  const anchor = anchorFor(wall, size);
  const anchorsM = spread(wallMount.anchorsM, wanted);
  const count = anchorsM.length;
  const step = Math.max(0, ...steps.map((one) => one.step)) + 1;
  const title = 'Fix to the wall';
  const { name, spec, tool } = toBuy(wall, size);
  const line = (what: Pick<BomLine, 'name' | 'spec' | 'qty' | 'estCostEur'>): BomLine => ({ category: 'hardware', unit: 'pcs', ...what });
  const lines = [line({ name, spec, qty: count, estCostEur: Number((count * EACH_EUR[wall][size]).toFixed(2)) }), ...(tool ? [line({ name: tool.name, spec: tool.spec, qty: 1, estCostEur: tool.cost })] : [])];
  const finish = bom.findIndex(({ category }) => category === 'finish');
  const at = finish < 0 ? bom.length : finish;
  return {
    ...manifest,
    wallMount: { ...wallMount, anchorsM, anchorSize: size, defaultWall: wall, step },
    steps: [
      ...steps,
      {
        step, title, partIds: [], fasteners: `${count} × ${anchor.name}`,
        description: `Mark the ${count === 1 ? 'hole' : `${count} holes`} with a level, then drill Ø ${anchor.drillMm} mm. ${howFor(wall, size).expand}. Then hang the piece and tighten.`,
        tip: `${WALLS[wall].name}: one anchor holds about ${anchor.pullKg} kg straight out and ${anchor.shearKg} kg down. Look for pipes and cables before you drill.`,
      },
    ],
    // A timeline that tells its own assembly must have every step.
    timeline: timeline?.some(({ phase }) => phase === 'assemble') ? [...timeline, { phase: 'assemble', step, title, operations: wallOperations(wall, size) }] : timeline,
    hardware: [
      ...hardware,
      ...anchorsM.map((positionM, i): HardwareItem => ({ id: `${ANCHOR_ID}${i + 1}`, kind: anchor.kind, name: anchor.name, positionM, step, stretch: stretchOf(anchor) })),
    ],
    bom: [...bom.slice(0, at), ...lines, ...bom.slice(at)],
  };
}

export type WallPose = {
  /** How deep the hole is. */
  drilledMm: number;
  /** Where the tip of the bit is, from the face of the wall: positive in the wall. Null when the drill is away. */
  bitMm: number | null;
  anchor: boolean;
  /** How far the anchor still is from its seat. */
  anchorOutMm: number;
  /** Of the wings or the jaws, from 0 to 1. */
  expand: number;
  /** Under the head of the screw, from the face of the wall. Null while the screw is not there, or goes along with its anchor. */
  screwOutMm: number | null;
  tool: ToolId | HardwareKind | null;
  /** From where it works. */
  toolOutMm: number;
  /** Of the handles of the pliers, from 0 to 1. */
  squeeze: number;
  turning: boolean;
  /** How far the piece still is from the wall; null before it comes. */
  cabinetOutM: number | null;
};

const share = (value: number, from: number, to: number) => Math.min(1, Math.max(0, (value - from) / (to - from)));
const ease = (value: number, from: number, to: number) => easeInOutCubic(share(value, from, to));

/** The back of the piece, under the heads of the screws. */
const BACK_MM = 6;
/** The nut of a Molly draws its screw out by as much, in two squeezes. */
export const MOLLY_STROKE_MM = 28;
const DRILL = { fromMm: 60, down: [0.12, 0.62], up: [0.68, 0.96] } as const;
const SQUEEZES = [[0.2, 0.46], [0.54, 0.8]] as const;
const CABINET_FROM_M = 0.34;

/** Everything that moves in the step, `progress` of the way through it. The same share always gives the same picture. */
export function wallPose(wall: WallMaterialId, progress: number, size: AnchorSize = 'medium'): WallPose {
  const anchor = anchorFor(wall, size);
  const isMolly = anchor.kind === 'molly-anchor-m5';
  const isBolt = anchor.kind === 'lag-bolt-stud';
  const [drill, insert, expanding, hang] = WALL_ACTS.map((act) => share(progress, ...wallActSpan(act))) as [number, number, number, number];
  const pose: WallPose = { drilledMm: 0, bitMm: null, anchor: false, anchorOutMm: 0, expand: 0, screwOutMm: null, tool: null, toolOutMm: 0, squeeze: 0, turning: false, cabinetOutM: null };

  const down = DRILL.fromMm + anchor.holeMm;
  const deepest = down * ease(drill, ...DRILL.down) - DRILL.fromMm;
  pose.drilledMm = Math.max(0, deepest);
  if (insert === 0) {
    pose.bitMm = deepest - down * ease(drill, ...DRILL.up);
    pose.tool = 'drill-driver';
    pose.turning = drill > 0.05 && drill < 0.95;
    return pose;
  }

  /** The bolt is its own anchor: its tip started by hand, and driven in the next act. */
  const startedMm = anchor.lengthMm - 8;
  pose.anchor = true;
  pose.anchorOutMm = isBolt ? 0 : 75 * (1 - ease(insert, 0.05, 0.8));
  if (isBolt) pose.screwOutMm = 110 - (110 - startedMm) * ease(insert, 0.05, 0.8);
  if (expanding === 0) return pose;

  if (isMolly) {
    pose.tool = 'molly-setting-tool';
    pose.toolOutMm = 90 * (1 - ease(expanding, 0, 0.16) + ease(expanding, 0.88, 1));
    pose.expand = SQUEEZES.reduce((sum, [from, to]) => sum + ease(expanding, from, to) / SQUEEZES.length, 0);
    pose.squeeze = SQUEEZES.reduce((most, [from, to]) => Math.max(most, ease(expanding, from, to) - ease(expanding, to, to + 0.06)), 0);
    pose.screwOutMm = pose.expand * MOLLY_STROKE_MM;
  } else {
    const [from, to] = isBolt ? [startedMm, 1] : [70, 2];
    const driven = ease(expanding, 0.14, 0.82);
    pose.screwOutMm = from - (from - to) * driven;
    pose.tool = 'drill-driver';
    pose.toolOutMm = 60 * (1 - ease(expanding, 0, 0.14) + ease(expanding, 0.86, 1));
    pose.turning = driven > 0 && driven < 1;
    pose.expand = isBolt ? 0 : share(driven, 0.35, 0.95);
  }
  if (expanding === 1 && hang === 0) pose.tool = null;
  if (hang === 0) return pose;

  // Out again, through the back of the piece, and home.
  const set = pose.screwOutMm!;
  const carriedMm = BACK_MM + Math.max(62, isBolt ? startedMm : 0);
  const out = set + (carriedMm - set) * ease(hang, 0, 0.18);
  const comes = ease(hang, 0.2, 0.55);
  const home = ease(hang, 0.6, 0.92);
  pose.cabinetOutM = CABINET_FROM_M * (1 - comes);
  pose.screwOutMm = out - (carriedMm - BACK_MM) * home;
  pose.tool = home > 0 && hang < 1 ? 'drill-driver' : null;
  pose.toolOutMm = 0;
  pose.turning = home > 0 && home < 1;
  return pose;
}
