/** The Workshop assembly manifest, v1: types and validation of `spec/assembly-schema.json`. */

import type { SupportType } from '../physics/beamStress';
import { FILAMENTS, NOT_MEASURED, OPTICS_STATUSES, type Optics } from './filaments';
import { checkFits, checkSpace, type Fit, type Space } from './fitSchema';
import { checkHand, type HandScript } from './handScript';
import type { Plate } from './printPlates';
import { checkPlace, libraryRef, NAME, type Expected, type Place, type SceneEvent } from './sceneFile';

export type { Fit, Space };
export type Vec3 = [number, number, number];

export type Material = {
  name: string;
  color: string;
  roughness: number;
  metalness: number;
  densityKgM3: number;
  youngsModulusMPa: number;
  yieldStrengthMPa: number;
  unitCostEur?: number;
  /**
   * For one that lets light through: its numbers with their source, the id of a filament of `filaments.ts`, or “not
   * measured”. Without it, the material is opaque.
   */
  optics?: Optics | string;
};

export type Part = {
  id: string;
  name: string;
  /** `drawer` and `hardware` mean something: what slides, and what is bought and not made. */
  group: string;
  materialId: string;
  file: string;
  dimensionsMm: { x: number; y: number; z: number };
  volumeCm3: number;
  massKg: number;
  assembledCenterM: Vec3;
  explodeOffsetM: Vec3;
  insertOffsetM: Vec3;
  notes?: string;
  /** Of a printed part. What is left out, Workshop chooses. */
  print?: PartPrint;
};

export type PartPrint = {
  /** What lies on the plate: the way out of that face, in the assembled model. `[0, 1, 0]` prints the part upside down. */
  down?: Vec3;
  /** From 1. Those without one go on plates of their own, one material on each. */
  plate?: number;
};

export type Joint = {
  id: string;
  name: string;
  type: 'slider' | 'revolute';
  classcadConstraint: string;
  partIds: string[];
  /** Of the travel, or of the turn: an angle grows as a right hand closes around it, the thumb along the axis. */
  axis: Vec3;
  /** The travel in meters. For a `revolute` joint, the angles in radians: `parseManifest` writes both forms. */
  minM: number;
  maxM: number;
  defaultM: number;
  /** A point of the axis of a `revolute` joint, in the assembled model. Always there for one. */
  pivotM?: Vec3;
  /** The angles of a `revolute` joint as a manifest gives them. */
  minDeg?: number;
  maxDeg?: number;
  defaultDeg?: number;
  /** Of a handle: what turns it back to where it rests when a hand lets go, in newton meters. Without it, it stays where it was left. */
  springBackNm?: number;
};

/**
 * The hardware any model can use, at full size and with one frame each: `src/kit/hardwareKit.ts` draws it, and a file
 * `kit/hardware/<kind>.glb` takes its place.
 */
export const HARDWARE_KINDS = [
  'drawer-slide-300', 'cup-hinge-35', 'butt-hinge-40', 'dowel-8x40', 'wood-screw-4x40', 'cam-lock-15', 'corner-bracket-30',
  'threaded-insert-m4', 'magnet-8x3', 'wood-wedge-key', 'drawbore-peg',
  'molly-anchor-m5', 'fischer-duopower-8', 'lag-bolt-stud', 'molly-setting-tool',
] as const;
export type HardwareKind = (typeof HARDWARE_KINDS)[number];

/** Which joint makes a kind move. The others only go along with what they are in. */
export const HARDWARE_JOINTS: Partial<Record<HardwareKind, Joint['type']>> = {
  'drawer-slide-300': 'slider', 'cup-hinge-35': 'revolute', 'butt-hinge-40': 'revolute',
};

/** Is fixed on what moves, the door, and its arm turns back to stay on the cabinet. The others are fixed on what stays. */
const FIXED_ON_DOOR: HardwareKind = 'cup-hinge-35';

export type HardwareItem = {
  id: string;
  kind: HardwareKind;
  name: string;
  /** Its origin in the assembled model. */
  positionM: Vec3;
  /** Turns about X, then Y, then Z of its own axes (`XYZ` of three.js). */
  rotationDeg?: Vec3;
  /** The other hand of a pair: mirrored along its own X. */
  mirrorX?: boolean;
  /** Goes along with this part. */
  attachToPartId?: string;
  /**
   * What moves a slide or a hinge. A slide and a butt hinge are on a part that the joint leaves in place, a cup hinge is on
   * the door. Anything else goes along with what the joint moves.
   */
  jointId?: string;
  /** Of a hinge: how far its leaf is folded, towards its own +Y, with the joint at 0. */
  restDeg?: number;
  /** The assembly step that puts it in; without it, the step of its part. */
  step?: number;
  /** Of a wedge key: draws the end of the tenon it goes through, whose middle is this far up the key. */
  tenonAtMm?: number;
  /** Of a wall anchor: how many times as wide and as long as the one size of the kit. Written by `withWall`, never in a file. */
  stretch?: [number, number];
};

export type LoadZone = {
  id: string;
  name: string;
  partId: string;
  surfaceCenterM: Vec3;
  spanMm: number;
  widthMm: number;
  thicknessMm: number;
  supportType: SupportType;
};

/** What a piece can be fixed to. `src/physics/wallAnchorPhysics.ts` has the anchor of each, and what it holds. */
export const WALL_MATERIAL_IDS = ['placo-ba13', 'placo-double', 'hollow-brick', 'concrete', 'wood-studs'] as const;
export type WallMaterialId = (typeof WALL_MATERIAL_IDS)[number];
/** Each wall has its own three. */
export const ANCHOR_SIZES = ['small', 'medium', 'large'] as const;
export type AnchorSize = (typeof ANCHOR_SIZES)[number];

/** For a piece that hangs on a wall. The wall is a plane behind it, at `wallZ`. */
export type WallMount = {
  /** Where each anchor goes into the wall, in the assembled model. Those at the top carry the piece. */
  anchorsM: Vec3[];
  /** The height of the edge that leans on the wall, about which the load turns. */
  bottomEdgeY: number;
  wallZ: number;
  /** The wall shown at first. */
  defaultWall: WallMaterialId;
  /** The step that fixes it to the wall: written by `withWall`, never in a file. */
  step?: number;
  /** Written by `withWall`, never in a file; `medium` without it. */
  anchorSize?: AnchorSize;
};

export type Step = {
  step: number;
  title: string;
  description: string;
  partIds: string[];
  fasteners?: string;
  tip?: string;
};

export type BomLine = {
  category: 'panel' | 'hardware' | 'finish';
  name: string;
  spec: string;
  qty: number;
  unit: string;
  /** Cost of the whole line, not of one unit. */
  estCostEur: number;
  partIds?: string[];
};

/** A lamp of the model: a point of light. */
export type Light = {
  id: string;
  name: string;
  /** In the assembled model. */
  positionM: Vec3;
  /** 2700 is warm, 6500 is daylight. */
  kelvin: number;
  lumens: number;
  /** Which way it looks, as an LED on its board: most of its light goes straight ahead, and none behind. Without it, it shines the same all around. */
  aim?: Vec3;
  /** What it is in: the lamp moves with this part, which does not stand in its light, unless it lets light through. */
  partId?: string;
  notes?: string;
};
/** Each one draws the shadows around it, which a phone does for a few. */
export const MOST_LIGHTS = 4;

/** How a model is made. Wood is the default. */
export const MANUFACTURING = ['woodwork', 'fdm-print', 'laser-cut'] as const;
export type Manufacturing = (typeof MANUFACTURING)[number];

export const PRINTER_IDS = ['bambu-a1', 'bambu-x2d', 'bambu-p3c', 'prusa-mk4', 'prusa-core-one', 'prusa-mini'] as const;
export type PrinterId = (typeof PRINTER_IDS)[number];
export type PrintSpec = {
  printer: PrinterId;
  /** Its kind comes first: `PLA Crystal`. */
  filament: string;
  grams: number;
  printMinutes: number;
  layerHeightMm: number;
  supports: boolean;
};

export const MACHINE_IDS = ['xtool-s1', 'glowforge'] as const;
export type MachineId = (typeof MACHINE_IDS)[number];
/** The sides of a panel as it lies on the bed, seen from above: `top` is the far one, where y is the smallest. */
export const PANEL_EDGES = ['top', 'right', 'bottom', 'left'] as const;
export type FingerJoint = {
  edge: (typeof PANEL_EDGES)[number];
  /** How many tabs. With the gaps between them they share the edge in equal lengths. */
  count: number;
  /** The thickness of the panel that comes into the gaps. */
  depthMm: number;
  /** What the edge begins and ends with: `tab` is the default, and `gap` its counterpart, which has one tab less. */
  start?: 'tab' | 'gap';
  /** Left out of the sharing at both ends, where a third panel meets: the first and the last length are that much longer. */
  insetMm?: number;
};
export type PanelRect = { xMm: number; yMm: number; wMm: number; hMm: number };
export const ENGRAVING_KINDS = ['text', 'rect', 'lines', 'motif'] as const;
export type Engraving = {
  kind: (typeof ENGRAVING_KINDS)[number];
  label?: string;
  /** Strokes, in millimeters from the far left corner of the panel. For `rect`: two opposite corners of an area to burn. */
  linesMm: [[number, number], [number, number]][];
};
/** A panel on the bed. `xMm` and `yMm` are its far left corner, from the one of the bed. */
export type LaserPartLayout = PanelRect & {
  partId: string;
  fingerJoints?: FingerJoint[];
  /** Taken out of the panel, from its own corner: a notch on an edge, a hole anywhere else. */
  cutouts?: PanelRect[];
  engravings?: Engraving[];
};
export type LaserSpec = {
  machine: MachineId;
  bedMm: [number, number];
  material: string;
  thicknessMm: number;
  /** What the beam takes away. The outlines are nominal: the software of the laser moves them by half of it. */
  kerfMm: number;
  powerCutPct: number;
  speedCutMmS: number;
  powerEngravePct: number;
  speedEngraveMmS: number;
  estMinutes: number;
  paths: LaserPartLayout[];
};

/** The build in the order of the work. */
export const PHASES = ['stock', 'cut', 'prep', 'assemble'] as const;
/** The same for what is printed. The first two are made by Workshop: a manifest only tells the assembly. */
export const PRINT_PHASES = ['print-bed', 'print-layers', 'assemble'] as const;
export const LASER_PHASES = ['laser-bed', 'laser-cut', 'assemble'] as const;
export type Phase = (typeof PHASES | typeof PRINT_PHASES | typeof LASER_PHASES)[number];

/** The tools an operation can name; `src/kit/workshopTools.ts` draws them. */
export const TOOL_IDS = [
  'circular-saw', 'miter-saw', 'drill-driver', 'hole-saw', 'jigsaw', 'orbital-sander', 'bar-clamp', 'wood-glue', 'mallet',
  'tape-measure', 'hex-key', 'screwdriver',
] as const;
export type ToolId = (typeof TOOL_IDS)[number];

/** A point on a face of a part, in meters from the middle of the part as assembled, and what the face looks at. */
type OnFace = { partId: string; atLocalM: Vec3; normal: Vec3; callout?: string };
type Bore = OnFace & { diameterMm: number; depthMm: number };

export type Operation =
  | { kind: 'layout-stock'; toolId?: undefined; callout?: string }
  | { kind: 'saw-cut'; toolId: 'circular-saw' | 'miter-saw' | 'jigsaw'; target: 'sheets' | 'bars'; callout?: string }
  | ({ kind: 'drill'; toolId: 'drill-driver' } & Bore)
  | ({ kind: 'hole-saw'; toolId: 'hole-saw' } & Bore)
  | { kind: 'sand'; toolId: 'orbital-sander'; partId: string; callout?: string }
  | { kind: 'clamp'; toolId: 'bar-clamp'; partIds: string[]; spanMm: number; callout?: string }
  | ({
      kind: 'fasten';
      toolId: 'drill-driver' | 'wood-glue' | 'mallet' | 'hex-key' | 'screwdriver';
      /** Before the parts of the step come in. Glue always is, unless it says no. */
      beforeInsert?: boolean;
      /** The piece of hardware it works on: the tool lands on its upper end, in place of the point on the wood. It turns a cam and drives a key or a peg. */
      hardwareId?: string;
    } & OnFace)
  /** Made by `withWall` for the last step of a piece with a `wallMount`: a file cannot have it. */
  | { kind: 'wall-mount'; toolId?: undefined; act: WallAct; callout?: string };

/** A hole, the anchor in it, the anchor opens behind the wall, the piece hangs. */
export const WALL_ACTS = ['drill', 'insert', 'expand', 'hang'] as const;
export type WallAct = (typeof WALL_ACTS)[number];

export type TimelineStage = {
  phase: Phase;
  title: string;
  description?: string;
  /** The assembly step this stage plays: only in the `assemble` phase, and always there. */
  step?: number;
  operations: Operation[];
  camera?: { position: Vec3; target: Vec3 };
  /** What a printing stage shows. Made by Workshop, which lays the plates out: a file cannot have it. */
  plate?: Plate;
};

/** The actors of the kit, and what each one can do. */
export const ACTOR_CLIPS = {
  'workshop-dummy': ['Idle', 'Sit', 'Reach', 'Push'],
  'workshop-hand': ['Open', 'Grasp', 'Pinch', 'SidePinch', 'Push'],
} as const;
export type ActorId = keyof typeof ACTOR_CLIPS;
export type ActorClip = (typeof ACTOR_CLIPS)[ActorId][number];

export type TryActor = {
  assetId: ActorId;
  clip: ActorClip;
  scale?: number;
  /** Its origin in the assembled model: the floor between the feet of the dummy, the wrist of the hand. */
  anchorM: Vec3;
  /** At 0 the dummy looks to +Z, and the fingers of the hand point there. */
  rotationYDeg?: number;
  /** Goes along with what this joint moves. */
  followJointId?: string;
};

export type TryAction = { atS: number } & (
  /** All the way to `maxM`, or to this angle of a revolute joint; closing goes back to `minM`. */
  | { kind: 'open-joint'; jointId: string; toDeg?: number }
  | { kind: 'close-joint'; jointId: string }
  /** Takes the load away that was there; without a zone, on the first one. */
  | { kind: 'set-load'; loadKg: number; zoneId?: string }
  /** On the top edge: from the left (`side`, the default) or from behind (`front`). At 1, a firm shove with one hand. */
  | { kind: 'push'; direction?: 'side' | 'front'; multiplier?: number }
  | { kind: 'actor-clip'; clip: ActorClip }
  /** Hangs the piece on this wall with new anchors, also when it had fallen off another one. Without it, the scenario is played on the floor. */
  | { kind: 'set-wall'; wall: WallMaterialId }
);

export const METRICS = ['maxTiltDeg', 'safetyFactor', 'maxDeflectionMm', 'remainsStanding', 'wallAnchorSafety'] as const;
export type Metric = (typeof METRICS)[number];
export type TryAssertion = { metric: Metric; op: '<=' | '>=' | '=='; value: number | boolean; label: string; /** Only while it hangs on this wall. */ wall?: WallMaterialId };

export type TryScenario = {
  id: string;
  /** Short: it is the label of a button. */
  name: string;
  description: string;
  actor?: TryActor;
  actions: TryAction[];
  /** May be empty when something is in `expect`. */
  assertions: TryAssertion[];
  /** Where it is played, when that is not the `environment` of `tryIt`. */
  environment?: Environment;
  /** In a described place: what happens there, and what is expected, as in a `scene.json`. The model is the item `object`. */
  events?: SceneEvent[];
  expect?: Expected[];
  /** A hand that really touches: it pushes, holds and turns with a limited force. Instead of an `actor`. */
  hand?: HandScript;
};

export const ENVIRONMENTS = ['grid', 'bedroom', 'workbench'] as const;
type Scenery = (typeof ENVIRONMENTS)[number];
/** A scenery of the app, the name of one of `places`, a place of the library as `name@version`, or a place described here. */
export type Environment = Scenery | Place | (string & {});
export type TryIt = {
  environment: Environment;
  /** Described places, by name: for scenarios that share one, or change it. */
  places?: Record<string, Place>;
  /** Why it is tried in no particular place, in a sentence that is shown. Without a place and without this, it is not published. */
  neutral?: string;
  scenarios: TryScenario[];
};

/** Keys with a space: no place can be named like them. */
const DESCRIBED = 'described here';

/** The place an environment names: its key among those of the model, and what it is. Null for a scenery of the app. */
export function environmentOf(tryIt: TryIt | undefined, scenario?: TryScenario): { key: string; place: Place; path: string } | null {
  if (!tryIt) return null;
  const own = scenario?.environment !== undefined;
  const environment = own ? scenario!.environment! : tryIt.environment;
  const path = own ? `tryIt.scenarios[${tryIt.scenarios.indexOf(scenario!)}].environment` : 'tryIt.environment';
  if (typeof environment !== 'string') return { key: own ? `scenario ${scenario!.id}` : DESCRIBED, place: environment, path };
  if ((ENVIRONMENTS as readonly string[]).includes(environment)) return null;
  const places = tryIt.places ?? {};
  return Object.hasOwn(places, environment) ? { key: environment, place: places[environment]!, path: `tryIt.places.${environment}` } : { key: environment, place: { use: environment }, path };
}

export type Manifest = {
  schemaVersion: '1.0';
  id: string;
  name: string;
  subtitle?: string;
  source?: { engine?: string; ofbFile?: string; stepFile?: string; sessionHint?: string };
  /** Left out, it is `woodwork`. */
  manufacturing?: Manufacturing;
  /** Goes with `fdm-print`. */
  printSpec?: PrintSpec;
  /** Of what is printed: how its parts go together, and where it has to go in. */
  fits?: Fit[];
  space?: Space;
  /** Goes with `laser-cut`. */
  laserSpec?: LaserSpec;
  units: { mesh: 'meters-yup'; dimensions: 'mm' };
  boundsMm: { width: number; depth: number; height: number };
  materials: Record<string, Material>;
  parts: Part[];
  joints: Joint[];
  /** Bought parts drawn at their place. They are to be seen: their weight and their shape are not in the physics. */
  hardware?: HardwareItem[];
  loadZones: LoadZone[];
  /** The lamps of the model, for Try it. */
  lights?: Light[];
  /** Only for a piece that is fixed to a wall. */
  wallMount?: WallMount;
  steps: Step[];
  bom: BomLine[];
  /** How the build is staged in 3D. Phases that are left out are made from the cut plan, the notes and the steps. */
  timeline?: TimelineStage[];
  /** How the piece is used and tested in Try it. */
  tryIt?: TryIt;
};

export class ManifestError extends Error {
  override name = 'ManifestError';
}

type Obj = Record<string, unknown>;

const fail = (path: string, expected: string): never => {
  throw new ManifestError(`assembly.json: ${path} must be ${expected}.`);
};

const object = (value: unknown, path: string): Obj =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Obj) : fail(path, 'an object');

const array = (value: unknown, path: string): unknown[] => (Array.isArray(value) ? value : fail(path, 'a list'));

/** Checks the named fields of an object; an optional field may be left out. */
const fields = (obj: Obj, path: string, type: 'string' | 'number', names: string[], optional = false) => {
  for (const name of names) {
    const value = obj[name];
    if (optional && value === undefined) continue;
    const valid = type === 'number' ? Number.isFinite(value) : typeof value === 'string';
    if (!valid) fail(path ? `${path}.${name}` : name, type === 'number' ? 'a number' : 'a text');
  }
};

const oneOf = (value: unknown, path: string, options: readonly string[]) => {
  if (!options.includes(value as string)) fail(path, `one of ${options.join(', ')}`);
};

const vector = (value: unknown, path: string) => {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) fail(path, 'three numbers');
};
const direction = (value: unknown, path: string) => {
  vector(value, path);
  if (Math.hypot(...(value as Vec3)) < 1e-6) fail(path, 'a direction');
};

/** What can be done in each phase, and with which tools. */
const OPERATIONS: Record<Exclude<Operation['kind'], 'wall-mount'>, { phases: Phase[]; tools: ToolId[] }> = {
  'layout-stock': { phases: ['stock', 'cut'], tools: [] },
  'saw-cut': { phases: ['cut'], tools: ['circular-saw', 'miter-saw', 'jigsaw'] },
  drill: { phases: ['prep', 'assemble'], tools: ['drill-driver'] },
  'hole-saw': { phases: ['prep', 'assemble'], tools: ['hole-saw'] },
  sand: { phases: ['prep', 'assemble'], tools: ['orbital-sander'] },
  clamp: { phases: ['assemble'], tools: ['bar-clamp'] },
  fasten: { phases: ['prep', 'assemble'], tools: ['drill-driver', 'wood-glue', 'mallet', 'hex-key', 'screwdriver'] },
};
/** Sizes come rounded from the CAD. */
const TOUCH_MM = 1;
/** Only for the last digits of a number: a hole has no more room than its wood. */
const TIP_MM = 0.5;
const AXES = ['x', 'y', 'z'] as const;

/** The size of the box around some parts, in millimeters. */
export function boundsOfPartsMm(parts: Pick<Part, 'assembledCenterM' | 'dimensionsMm'>[]): Vec3 {
  return AXES.map((axis, i) => {
    const ends = parts.map((part) => [-1, 1].map((side) => part.assembledCenterM[i]! * 1000 + (side * part.dimensionsMm[axis]) / 2));
    return Math.max(...ends.map(([, end]) => end!)) - Math.min(...ends.map(([start]) => start!));
  }) as Vec3;
}

/** A point must be on the face it names, so that the tool lands on the wood; a hole must stay in it. */
function checkOnFace(operation: Obj, path: string, part: Part) {
  vector(operation.atLocalM, `${path}.atLocalM`);
  vector(operation.normal, `${path}.normal`);
  const at = operation.atLocalM as Vec3;
  const normal = operation.normal as Vec3;
  if (Math.abs(Math.hypot(...normal) - 1) > 0.01) fail(`${path}.normal`, 'one unit long');
  const deepest = normal.reduce((best, value, i) => (Math.abs(value) > Math.abs(normal[best]!) ? i : best), 0);
  const bore = operation.kind === 'drill' || operation.kind === 'hole-saw';
  if (bore) {
    for (const name of ['diameterMm', 'depthMm']) {
      if (!Number.isFinite(operation[name]) || (operation[name] as number) <= 0) fail(`${path}.${name}`, 'a number above 0');
    }
  }
  // A hole saw may open an edge, as for a finger pull: only its middle has to be on the wood.
  const radius = operation.kind === 'drill' ? (operation.diameterMm as number) / 2 : 0;
  const halves = AXES.map((axis) => part.dimensionsMm[axis] / 2);
  halves.forEach((half, i) => {
    const value = at[i]! * 1000;
    if (i !== deepest) {
      if (Math.abs(value) + radius > half + TOUCH_MM) fail(`${path}.atLocalM`, `inside of "${part.id}"`);
    } else if (Math.abs(value * Math.sign(normal[i]!) - half) > TOUCH_MM) {
      fail(`${path}.atLocalM`, `on the face of "${part.id}" that the normal points out of`);
    }
  });
  if (!bore) return;
  const len = Math.hypot(...normal);
  halves.forEach((half, i) => {
    // The depth counts from the face, also when the point is drawn a little above it.
    const u = normal[i]! / len;
    const from = i === deepest ? half * Math.sign(normal[i]!) : at[i]! * 1000;
    const tip = from - u * (operation.depthMm as number);
    // Projection of the circular bit rim onto axis i: 0 along a perpendicular axis, r·sin(theta) when oblique.
    const rim = radius * Math.sqrt(Math.max(0, 1 - u * u));
    if (Math.abs(tip) + rim > half + TIP_MM) {
      fail(`${path}.depthMm`, `short enough to stay in "${part.id}": the hole comes out along ${AXES[i]}`);
    }
  });
}

function checkTimeline(value: unknown, parts: Map<string, Part>, steps: number[], hardwareIds: ReadonlySet<unknown>) {
  let phaseBefore = 0;
  const played: number[] = [];
  const stages = array(value, 'timeline');
  stages.forEach((entry, i) => {
    const path = `timeline[${i}]`;
    const stage = object(entry, path);
    oneOf(stage.phase, `${path}.phase`, [...PHASES]);
    const phase = stage.phase as (typeof PHASES)[number];
    if (PHASES.indexOf(phase) < phaseBefore) fail(`${path}.phase`, `after the ${PHASES[phaseBefore]} phase`);
    phaseBefore = PHASES.indexOf(phase);
    fields(stage, path, 'string', ['title']);
    fields(stage, path, 'string', ['description'], true);
    if (phase === 'assemble') {
      if (!steps.includes(stage.step as number)) fail(`${path}.step`, 'the number of an assembly step');
      played.push(stage.step as number);
    } else if (stage.step !== undefined) fail(`${path}.step`, 'left out before the assemble phase');
    if (stage.plate !== undefined) fail(`${path}.plate`, 'left out: only the app writes it');
    if (stage.camera !== undefined) {
      const camera = object(stage.camera, `${path}.camera`);
      vector(camera.position, `${path}.camera.position`);
      vector(camera.target, `${path}.camera.target`);
    }
    array(stage.operations, `${path}.operations`).forEach((one, j) => {
      const at = `${path}.operations[${j}]`;
      const operation = object(one, at);
      oneOf(operation.kind, `${at}.kind`, Object.keys(OPERATIONS));
      const { phases, tools } = OPERATIONS[operation.kind as keyof typeof OPERATIONS];
      if (!phases.includes(phase)) fail(`${at}.kind`, `one of the ${phases.join(' or ')} phase: "${operation.kind}" is not in the ${phase} phase`);
      if (tools.length > 0) oneOf(operation.toolId, `${at}.toolId`, tools);
      fields(operation, at, 'string', ['callout'], true);
      const known = (id: unknown, where: string) => parts.get(id as string) ?? fail(where, `a known part ("${id}" is not)`);
      if (operation.kind === 'saw-cut') oneOf(operation.target, `${at}.target`, ['sheets', 'bars']);
      if (operation.kind === 'sand') known(operation.partId, `${at}.partId`);
      if (operation.kind === 'clamp') {
        const held = array(operation.partIds, `${at}.partIds`).map((id, k) => known(id, `${at}.partIds[${k}]`) as Part);
        if (held.length === 0) fail(`${at}.partIds`, 'a list with at least one part');
        fields(operation, at, 'number', ['spanMm']);
        const sizes = boundsOfPartsMm(held);
        if (!sizes.some((size) => Math.abs(size - (operation.spanMm as number)) <= TOUCH_MM)) {
          fail(`${at}.spanMm`, `the width, height or depth of its parts together (${sizes.map((size) => size.toFixed(1)).join(', ')})`);
        }
      }
      if (operation.kind === 'drill' || operation.kind === 'hole-saw' || operation.kind === 'fasten') {
        checkOnFace(operation, at, known(operation.partId, `${at}.partId`) as Part);
      }
      if (operation.hardwareId !== undefined && !(operation.kind === 'fasten' && hardwareIds.has(operation.hardwareId))) {
        fail(`${at}.hardwareId`, `the id of a piece of hardware to fasten ("${operation.hardwareId}" is not)`);
      }
      if (operation.beforeInsert !== undefined && typeof operation.beforeInsert !== 'boolean') fail(`${at}.beforeInsert`, 'true or false');
    });
  });
  if (played.length > 0 && played.join() !== steps.join()) fail('timeline', 'a list with every step once and in order in its assemble phase');
}

/** The longest wait before an action: every scenario is really run, 60 steps per second. */
const LAST_ACTION_S = 60;

/** An anchor at the height of the edge that leans on the wall would have no lever to hold the piece with. */
function checkWallMount(value: unknown) {
  const mount = object(value, 'wallMount');
  fields(mount, 'wallMount', 'number', ['bottomEdgeY', 'wallZ']);
  oneOf(mount.defaultWall, 'wallMount.defaultWall', WALL_MATERIAL_IDS);
  if (mount.anchorSize !== undefined) fail('wallMount.anchorSize', 'left out: the user chooses it');
  const anchors = array(mount.anchorsM, 'wallMount.anchorsM');
  if (anchors.length === 0) fail('wallMount.anchorsM', 'a list with at least one anchor');
  anchors.forEach((anchor, i) => {
    vector(anchor, `wallMount.anchorsM[${i}]`);
    const [x, y, z] = anchor as Vec3;
    if (y <= (mount.bottomEdgeY as number)) fail(`wallMount.anchorsM[${i}]`, 'above bottomEdgeY');
    if (Math.abs(z - (mount.wallZ as number)) > TOUCH_MM / 1000) fail(`wallMount.anchorsM[${i}]`, 'on the wall, at wallZ');
    for (let prev = 0; prev < i; prev++) {
      const [px, py, pz] = anchors[prev] as Vec3;
      if (Math.hypot(x - px, y - py, z - pz) < 0.001) fail(`wallMount.anchorsM[${i}]`, `distinct from anchor ${prev}`);
    }
  });
}

function checkTryIt(value: unknown, { joints, loadZones, wallMount }: Manifest) {
  const tryIt = object(value, 'tryIt');
  const places = tryIt.places === undefined ? {} : object(tryIt.places, 'tryIt.places');
  for (const [name, place] of Object.entries(places)) {
    if (!NAME.test(name) || (ENVIRONMENTS as readonly string[]).includes(name)) fail(`tryIt.places.${name.slice(0, 40)}`, `a short name of a-z, 0-9, - and _, and not ${ENVIRONMENTS.join(', ')}`);
    checkPlace(place, `tryIt.places.${name}`);
  }
  /** Whether it is a described place. */
  const environmentAt = (environment: unknown, path: string): boolean => {
    if (typeof environment === 'object' && environment !== null) {
      checkPlace(environment, path);
      return true;
    }
    const named = typeof environment === 'string' && (Object.hasOwn(places, environment) || libraryRef(environment) !== null);
    if (!named) oneOf(environment, path, [...ENVIRONMENTS, ...Object.keys(places)]);
    return named;
  };
  const described = environmentAt(tryIt.environment, 'tryIt.environment');
  if (tryIt.neutral !== undefined && (typeof tryIt.neutral !== 'string' || tryIt.neutral.trim() === '' || tryIt.neutral.length > 200)) fail('tryIt.neutral', 'the reason in one sentence, 200 characters at most');
  const scenarios = array(tryIt.scenarios, 'tryIt.scenarios');
  if (scenarios.length === 0) fail('tryIt.scenarios', 'a list with at least one scenario');
  const positive = (value: unknown, path: string) => {
    if (value !== undefined && !(Number.isFinite(value) && (value as number) > 0)) fail(path, 'a number above 0');
  };
  const jointAt = (id: unknown, path: string): Joint => joints.find((joint) => joint.id === id) ?? fail(path, `the id of a joint ("${id}" is not)`);
  const ids = new Set<unknown>();

  scenarios.forEach((entry, i) => {
    const path = `tryIt.scenarios[${i}]`;
    const scenario = object(entry, path);
    fields(scenario, path, 'string', ['id', 'name', 'description']);
    if (ids.has(scenario.id)) fail(`${path}.id`, `unique ("${scenario.id}" is used twice)`);
    ids.add(scenario.id);

    const inPlace = scenario.environment === undefined ? described : environmentAt(scenario.environment, `${path}.environment`);
    for (const name of ['events', 'expect']) {
      if (scenario[name] === undefined) continue;
      array(scenario[name], `${path}.${name}`);
      if (!inPlace) fail(`${path}.${name}`, 'left out: it goes with a described place, as `environment`');
    }

    if (scenario.hand !== undefined) {
      checkHand(scenario.hand, `${path}.hand`, joints, (at, problem) => {
        throw new ManifestError(`assembly.json: ${at} ${problem}.`);
      });
      if (scenario.actor !== undefined) fail(`${path}.actor`, 'left out: this scenario has a `hand`, which does what it is asked to');
      array(scenario.actions, `${path}.actions`).forEach((one, j) => {
        const { kind } = object(one, `${path}.actions[${j}]`);
        if (kind === 'set-wall' || kind === 'set-load') fail(`${path}.actions[${j}].kind`, `left out: “${kind as string}” starts the physics again, and the hand would lose what it holds`);
      });
    }

    let clips: readonly string[] | null = null;
    if (scenario.actor !== undefined) {
      const actor = object(scenario.actor, `${path}.actor`);
      oneOf(actor.assetId, `${path}.actor.assetId`, Object.keys(ACTOR_CLIPS));
      clips = ACTOR_CLIPS[actor.assetId as ActorId];
      oneOf(actor.clip, `${path}.actor.clip`, clips);
      vector(actor.anchorM, `${path}.actor.anchorM`);
      positive(actor.scale, `${path}.actor.scale`);
      fields(actor, `${path}.actor`, 'number', ['rotationYDeg'], true);
      if (actor.followJointId !== undefined) jointAt(actor.followJointId, `${path}.actor.followJointId`);
    }

    let loaded = false;
    const walls = new Set<unknown>();
    array(scenario.actions, `${path}.actions`).forEach((one, j) => {
      const at = `${path}.actions[${j}]`;
      const action = object(one, at);
      if (!Number.isFinite(action.atS) || (action.atS as number) < 0 || (action.atS as number) > LAST_ACTION_S) {
        fail(`${at}.atS`, `a number of seconds from 0 to ${LAST_ACTION_S}`);
      }
      oneOf(action.kind, `${at}.kind`, ['open-joint', 'close-joint', 'set-load', 'push', 'actor-clip', 'set-wall']);
      switch (action.kind as TryAction['kind']) {
        case 'open-joint':
        case 'close-joint': {
          const { type, minDeg, maxDeg } = jointAt(action.jointId, `${at}.jointId`);
          if (action.toDeg === undefined) break;
          if (type !== 'revolute' || action.kind !== 'open-joint') fail(`${at}.toDeg`, 'left out: it goes with opening a revolute joint');
          const to = action.toDeg as number;
          if (!Number.isFinite(to) || to < minDeg! || to > maxDeg!) fail(`${at}.toDeg`, `from ${minDeg} to ${maxDeg}`);
          break;
        }
        case 'set-load':
          if (loadZones.length === 0) fail(`${at}.kind`, 'left out: this model has no load zone');
          if (!Number.isFinite(action.loadKg) || (action.loadKg as number) < 0) fail(`${at}.loadKg`, 'a number of kilograms, 0 or more');
          if (action.zoneId !== undefined && !loadZones.some(({ id }) => id === action.zoneId)) {
            fail(`${at}.zoneId`, `the id of a load zone ("${action.zoneId}" is not)`);
          }
          if ((action.loadKg as number) > 0) loaded = true;
          break;
        case 'push':
          if (action.direction !== undefined) oneOf(action.direction, `${at}.direction`, ['side', 'front']);
          positive(action.multiplier, `${at}.multiplier`);
          break;
        case 'actor-clip':
          if (!clips) fail(`${at}.kind`, 'left out: this scenario has no actor');
          oneOf(action.clip, `${at}.clip`, clips!);
          break;
        case 'set-wall':
          if (!wallMount) fail(`${at}.kind`, 'left out: this model has no wallMount');
          if (inPlace) fail(`${path}.environment`, '"grid", "bedroom" or "workbench": a set-wall action brings its own wall, and a described place has others');
          oneOf(action.wall, `${at}.wall`, WALL_MATERIAL_IDS);
          walls.add(action.wall);
      }
    });

    const assertions = array(scenario.assertions, `${path}.assertions`);
    if (assertions.length === 0 && !(scenario.expect as unknown[] | undefined)?.length) fail(`${path}.assertions`, 'a list with at least one test');
    assertions.forEach((one, j) => {
      const at = `${path}.assertions[${j}]`;
      const assertion = object(one, at);
      fields(assertion, at, 'string', ['label']);
      oneOf(assertion.metric, `${at}.metric`, METRICS);
      if (assertion.wall !== undefined && !walls.has(assertion.wall)) fail(`${at}.wall`, 'a wall of a set-wall action of this scenario');
      if (assertion.metric === 'remainsStanding') {
        oneOf(assertion.op, `${at}.op`, ['==']);
        if (typeof assertion.value !== 'boolean') fail(`${at}.value`, 'true or false');
        return;
      }
      oneOf(assertion.op, `${at}.op`, ['<=', '>=', '==']);
      fields(assertion, at, 'number', ['value']);
      // Without a load both are perfect: the test would always pass.
      if (assertion.metric === 'wallAnchorSafety') {
        if (walls.size === 0) fail(`${at}.metric`, 'used with a wall: this scenario has no set-wall action');
        return;
      }
      if (assertion.metric !== 'maxTiltDeg' && !loaded) fail(`${at}.metric`, 'used with a load: this scenario has no set-load action');
    });
  });
}

function checkPrintSpec(value: unknown) {
  const spec = object(value, 'printSpec');
  oneOf(spec.printer, 'printSpec.printer', PRINTER_IDS);
  fields(spec, 'printSpec', 'string', ['filament']);
  for (const name of ['grams', 'printMinutes', 'layerHeightMm']) {
    if (!(Number.isFinite(spec[name]) && (spec[name] as number) > 0)) fail(`printSpec.${name}`, 'a number above 0');
  }
  if (typeof spec.supports !== 'boolean') fail('printSpec.supports', 'true or false');
}

/** What one sees. */
const WAVELENGTHS_NM = [380, 780] as const;

/** A number without its source is refused: a guess must say that it is one. */
function checkOptics(value: unknown, path: string) {
  if (typeof value === 'string') return oneOf(value, path, [NOT_MEASURED, ...FILAMENTS.map(({ id }) => id)]);
  const optics = object(value, path);
  fields(optics, path, 'number', ['absorptionPerMm', 'scatteringPerMm', 'wavelengthNm']);
  if ((optics.absorptionPerMm as number) < 0) fail(`${path}.absorptionPerMm`, 'a number, 0 or more');
  if ((optics.scatteringPerMm as number) <= 0) fail(`${path}.scatteringPerMm`, 'a number above 0');
  const nm = optics.wavelengthNm as number;
  if (nm < WAVELENGTHS_NM[0] || nm > WAVELENGTHS_NM[1]) fail(`${path}.wavelengthNm`, `from ${WAVELENGTHS_NM[0]} to ${WAVELENGTHS_NM[1]}`);
  oneOf(optics.status, `${path}.status`, OPTICS_STATUSES);
  fields(optics, path, 'string', ['source']);
  fields(optics, path, 'string', ['url', 'notes'], true);
  if ((optics.source as string).trim() === '') fail(`${path}.source`, 'where the numbers come from');
  if (optics.url !== undefined && !/^https?:\/\//.test(optics.url as string)) fail(`${path}.url`, 'an address that starts with http');
}

/** From a candle to a clear sky: the range the color of a light is known for. */
const KELVINS = [1700, 20000] as const;

function checkLights(value: unknown, partIds: ReadonlySet<string>) {
  const lights = array(value, 'lights');
  if (lights.length === 0 || lights.length > MOST_LIGHTS) fail('lights', `a list of 1 to ${MOST_LIGHTS} lamps`);
  const ids = new Set<unknown>();
  lights.forEach((entry, i) => {
    const path = `lights[${i}]`;
    const light = object(entry, path);
    fields(light, path, 'string', ['id', 'name']);
    fields(light, path, 'string', ['notes'], true);
    if (ids.has(light.id)) fail(`${path}.id`, `unique ("${light.id}" is used twice)`);
    ids.add(light.id);
    vector(light.positionM, `${path}.positionM`);
    fields(light, path, 'number', ['kelvin', 'lumens']);
    const kelvin = light.kelvin as number;
    if (kelvin < KELVINS[0] || kelvin > KELVINS[1]) fail(`${path}.kelvin`, `from ${KELVINS[0]} to ${KELVINS[1]}`);
    if ((light.lumens as number) <= 0) fail(`${path}.lumens`, 'a number above 0');
    if (light.aim !== undefined) direction(light.aim, `${path}.aim`);
    if (light.partId !== undefined && !partIds.has(light.partId as string)) fail(`${path}.partId`, `a known part ("${light.partId}" is not)`);
  });
}

const MOST_PLATES = 99;

function checkPartPrint(value: unknown, path: string, { group }: Obj) {
  if (group === 'hardware') fail(path, 'left out: a part of the group "hardware" is bought, not printed');
  const { down, plate } = object(value, path);
  if (down !== undefined) direction(down, `${path}.down`);
  if (plate !== undefined && !(Number.isInteger(plate) && (plate as number) >= 1 && (plate as number) <= MOST_PLATES)) fail(`${path}.plate`, `a whole number from 1 to ${MOST_PLATES}`);
}

const RADIANS = Math.PI / 180;
/** The limits of a revolute joint of Box3D. */
const WIDEST_DEG = 178;

/** Checks the angles of a revolute joint, and gives them in degrees and in radians whichever way they came. */
function hingeOf(joint: Obj, path: string): Joint {
  vector(joint.pivotM, `${path}.pivotM`);
  if (Math.hypot(...(joint.axis as Vec3)) < 1e-6) fail(`${path}.axis`, 'a direction');
  const angle = (name: 'min' | 'max' | 'default', otherwise?: number): number => {
    const [deg, rad] = [joint[`${name}Deg`], joint[`${name}M`]];
    if (deg === undefined && rad === undefined && otherwise !== undefined) return otherwise;
    if (rad !== undefined) fields(joint, path, 'number', [`${name}M`]);
    if (deg === undefined && rad !== undefined) return (rad as number) / RADIANS;
    fields(joint, path, 'number', [`${name}Deg`]);
    if (rad !== undefined && Math.abs((rad as number) / RADIANS - (deg as number)) > 0.01) fail(`${path}.${name}M`, `the same angle as ${name}Deg, in radians`);
    return deg as number;
  };
  const [minDeg, maxDeg] = [angle('min'), angle('max')];
  const defaultDeg = angle('default', Math.min(maxDeg, Math.max(minDeg, 0)));
  if (Math.abs(minDeg) > WIDEST_DEG) fail(`${path}.minDeg`, `from -${WIDEST_DEG} to ${WIDEST_DEG}`);
  if (maxDeg <= minDeg || maxDeg > WIDEST_DEG) fail(`${path}.maxDeg`, `above minDeg, and ${WIDEST_DEG} at most`);
  if (defaultDeg < minDeg || defaultDeg > maxDeg) fail(`${path}.defaultDeg`, 'from minDeg to maxDeg');
  if (joint.springBackNm !== undefined && !(Number.isFinite(joint.springBackNm) && (joint.springBackNm as number) > 0 && (joint.springBackNm as number) <= 50)) fail(`${path}.springBackNm`, 'above 0, and 50 newton meters at most');
  return { ...(joint as unknown as Joint), minDeg, maxDeg, defaultDeg, minM: minDeg * RADIANS, maxM: maxDeg * RADIANS, defaultM: defaultDeg * RADIANS };
}

/** Whether a kind on a joint is fixed on the side that does not move. */
const staysInPlace = (kind: HardwareKind): boolean => HARDWARE_JOINTS[kind] !== undefined && kind !== FIXED_ON_DOOR;

function checkHardware(value: unknown, { joints, steps }: Manifest, partIds: ReadonlySet<string>) {
  const ids = new Set<unknown>();
  array(value, 'hardware').forEach((entry, i) => {
    const path = `hardware[${i}]`;
    const item = object(entry, path);
    fields(item, path, 'string', ['id', 'name']);
    if (ids.has(item.id)) fail(`${path}.id`, `unique ("${item.id}" is used twice)`);
    ids.add(item.id);
    oneOf(item.kind, `${path}.kind`, HARDWARE_KINDS);
    vector(item.positionM, `${path}.positionM`);
    if (item.rotationDeg !== undefined) vector(item.rotationDeg, `${path}.rotationDeg`);
    if (item.mirrorX !== undefined && typeof item.mirrorX !== 'boolean') fail(`${path}.mirrorX`, 'true or false');
    fields(item, path, 'number', ['restDeg', 'tenonAtMm'], true);
    if (item.stretch !== undefined) fail(`${path}.stretch`, 'left out: only the app writes it');
    if (item.step !== undefined && !steps.some(({ step }) => step === item.step)) fail(`${path}.step`, 'the number of an assembly step');
    const partId = item.attachToPartId as string | undefined;
    if (partId !== undefined && !partIds.has(partId)) fail(`${path}.attachToPartId`, `a known part ("${partId}" is not)`);
    if (item.jointId === undefined) return;
    const joint = joints.find(({ id }) => id === item.jointId) ?? fail(`${path}.jointId`, `the id of a joint ("${item.jointId}" is not)`);
    const wanted = HARDWARE_JOINTS[item.kind as HardwareKind];
    if (wanted && joint.type !== wanted) fail(`${path}.jointId`, `a ${wanted} joint, for a ${item.kind}`);
    const stays = staysInPlace(item.kind as HardwareKind);
    if (partId !== undefined && joint.partIds.includes(partId) === stays) {
      fail(`${path}.attachToPartId`, `a part that the joint "${joint.id}" ${stays ? 'leaves in place: the joint moves the other side' : 'moves'}`);
    }
  });
}

const LASER_NUMBERS = ['thicknessMm', 'kerfMm', 'powerCutPct', 'speedCutMmS', 'powerEngravePct', 'speedEngraveMmS', 'estMinutes'] as const;
/** What a text or a list may add up to: a file made by mistake must not stop the page. */
const MOST_TABS = 200;

function checkLaserSpec(value: unknown, parts: Part[]) {
  const spec = object(value, 'laserSpec');
  oneOf(spec.machine, 'laserSpec.machine', MACHINE_IDS);
  fields(spec, 'laserSpec', 'string', ['material']);
  const above0 = (from: Obj, path: string, names: readonly string[]) => {
    for (const name of names) if (!(Number.isFinite(from[name]) && (from[name] as number) > 0)) fail(`${path}.${name}`, 'a number above 0');
  };
  above0(spec, 'laserSpec', LASER_NUMBERS);
  for (const name of ['powerCutPct', 'powerEngravePct']) if ((spec[name] as number) > 100) fail(`laserSpec.${name}`, '100 at most');
  const bed = array(spec.bedMm, 'laserSpec.bedMm') as number[];
  if (bed.length !== 2 || !bed.every((side) => Number.isFinite(side) && side > 0)) fail('laserSpec.bedMm', 'two numbers above 0');

  const placed: LaserPartLayout[] = [];
  const paths = array(spec.paths, 'laserSpec.paths');
  if (paths.length === 0) fail('laserSpec.paths', 'a list with at least one panel');
  paths.forEach((entry, i) => {
    const path = `laserSpec.paths[${i}]`;
    const layout = object(entry, path) as unknown as LaserPartLayout;
    const part = parts.find(({ id }) => id === layout.partId) ?? fail(`${path}.partId`, `a part that is not in the group "hardware" ("${layout.partId}" is not)`);
    if (placed.some(({ partId }) => partId === part.id)) fail(`${path}.partId`, `unique ("${part.id}" is there twice)`);
    fields(layout as unknown as Obj, path, 'number', ['xMm', 'yMm']);
    above0(layout as unknown as Obj, path, ['wMm', 'hMm']);
    const { xMm: x, yMm: y, wMm: w, hMm: h } = layout;
    if (x < 0 || y < 0 || x + w > bed[0]! || y + h > bed[1]!) fail(path, `on the bed of ${bed.join(' × ')} mm`);
    const sizes = [w, h, spec.thicknessMm as number].sort((a, b) => a - b);
    const { x: px, y: py, z: pz } = part.dimensionsMm;
    if ([px, py, pz].sort((a, b) => a - b).some((side, k) => Math.abs(side - sizes[k]!) > TOUCH_MM)) fail(path, `as large as "${part.id}", and as thick as the sheet`);
    const under = placed.find((other) => x < other.xMm + other.wMm && other.xMm < x + w && y < other.yMm + other.hMm && other.yMm < y + h);
    if (under) fail(path, `clear of "${under.partId}"`);
    placed.push(layout);

    if (layout.fingerJoints !== undefined) {
      array(layout.fingerJoints, `${path}.fingerJoints`).forEach((one, j) => {
        const at = `${path}.fingerJoints[${j}]`;
        const joint = object(one, at);
        oneOf(joint.edge, `${at}.edge`, PANEL_EDGES);
        if (!Number.isInteger(joint.count) || (joint.count as number) < 1 || (joint.count as number) > MOST_TABS) fail(`${at}.count`, `a whole number from 1 to ${MOST_TABS}`);
        const across = joint.edge === 'top' || joint.edge === 'bottom';
        above0(joint, at, ['depthMm']);
        if ((joint.depthMm as number) >= (across ? h : w)) fail(`${at}.depthMm`, 'less than the panel');
        if (joint.start !== undefined) oneOf(joint.start, `${at}.start`, ['tab', 'gap']);
        if (joint.insetMm !== undefined && !((joint.insetMm as number) >= 0 && (joint.insetMm as number) < (across ? w : h) / 2)) fail(`${at}.insetMm`, 'from 0 to half of the edge');
      });
    }
    if (layout.cutouts !== undefined) {
      array(layout.cutouts, `${path}.cutouts`).forEach((one, j) => {
        const at = `${path}.cutouts[${j}]`;
        const cutout = object(one, at);
        fields(cutout, at, 'number', ['xMm', 'yMm']);
        above0(cutout, at, ['wMm', 'hMm']);
      });
    }
    if (layout.engravings !== undefined) {
      array(layout.engravings, `${path}.engravings`).forEach((one, j) => {
        const at = `${path}.engravings[${j}]`;
        const engraving = object(one, at);
        oneOf(engraving.kind, `${at}.kind`, ENGRAVING_KINDS);
        fields(engraving, at, 'string', ['label'], true);
        array(engraving.linesMm, `${at}.linesMm`).forEach((line, k) => {
          const ends = Array.isArray(line) && line.length === 2 ? (line as unknown[]) : [];
          const inside = ends.length === 2 && ends.every((end) => Array.isArray(end) && end.length === 2 && end.every(Number.isFinite) && end[0] >= 0 && end[0] <= w && end[1] >= 0 && end[1] <= h);
          if (!inside) fail(`${at}.linesMm[${k}]`, 'two points [x, y] inside of the panel');
        });
      });
    }
  });
  const left = parts.find(({ id }) => !placed.some(({ partId }) => partId === id));
  if (left) fail('laserSpec.paths', `a list with "${left.id}": everything outside of the group "hardware" is cut`);
}

/** Validates a parsed `assembly.json`; the error names the first field that is wrong. */
export function parseManifest(input: unknown): Manifest {
  const root = object(input, 'the file');
  oneOf(root.schemaVersion, 'schemaVersion', ['1.0']);
  fields(root, '', 'string', ['id', 'name']);
  fields(root, '', 'string', ['subtitle'], true);

  const units = object(root.units, 'units');
  oneOf(units.mesh, 'units.mesh', ['meters-yup']);
  oneOf(units.dimensions, 'units.dimensions', ['mm']);
  fields(object(root.boundsMm, 'boundsMm'), 'boundsMm', 'number', ['width', 'depth', 'height']);

  const materials = object(root.materials, 'materials');
  for (const [id, value] of Object.entries(materials)) {
    const path = `materials.${id}`;
    const material = object(value, path);
    fields(material, path, 'string', ['name', 'color']);
    if (!/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(material.color as string)) {
      fail(`${path}.color`, 'a hex color (#RGB or #RRGGBB)');
    }
    fields(material, path, 'number', ['roughness', 'metalness', 'densityKgM3', 'youngsModulusMPa', 'yieldStrengthMPa']);
    fields(material, path, 'number', ['unitCostEur'], true);
    if (material.optics !== undefined) checkOptics(material.optics, `${path}.optics`);
  }

  const partIds = new Set<string>();
  array(root.parts, 'parts').forEach((value, i) => {
    const path = `parts[${i}]`;
    const part = object(value, path);
    fields(part, path, 'string', ['id', 'name', 'group', 'materialId', 'file']);
    fields(part, path, 'string', ['notes'], true);
    fields(part, path, 'number', ['volumeCm3', 'massKg']);
    fields(object(part.dimensionsMm, `${path}.dimensionsMm`), `${path}.dimensionsMm`, 'number', ['x', 'y', 'z']);
    for (const name of ['assembledCenterM', 'explodeOffsetM', 'insertOffsetM']) vector(part[name], `${path}.${name}`);
    if (!Object.hasOwn(materials, part.materialId as string)) {
      fail(`${path}.materialId`, `a known material ("${part.materialId}" is not)`);
    }
    if (partIds.has(part.id as string)) fail(`${path}.id`, `unique ("${part.id}" is used twice)`);
    partIds.add(part.id as string);
    if (part.print !== undefined) checkPartPrint(part.print, `${path}.print`, part);
  });
  if (partIds.size === 0) fail('parts', 'a list with at least one part');

  const knownPart = (value: unknown, path: string) => {
    if (!partIds.has(value as string)) fail(path, `a known part ("${value}" is not)`);
  };
  const knownParts = (value: unknown, path: string) =>
    array(value, path).forEach((id, i) => knownPart(id, `${path}[${i}]`));

  const jointIds = new Set<unknown>();
  const joints = array(root.joints, 'joints').map((value, i): Joint => {
    const path = `joints[${i}]`;
    const joint = object(value, path);
    fields(joint, path, 'string', ['id', 'name', 'classcadConstraint']);
    if (jointIds.has(joint.id)) fail(`${path}.id`, `unique ("${joint.id}" is used twice)`);
    jointIds.add(joint.id);
    oneOf(joint.type, `${path}.type`, ['slider', 'revolute']);
    vector(joint.axis, `${path}.axis`);
    knownParts(joint.partIds, `${path}.partIds`);
    if (joint.type === 'revolute') return hingeOf(joint, path);
    fields(joint, path, 'number', ['minM', 'maxM', 'defaultM']);
    return joint as unknown as Joint;
  });

  array(root.loadZones, 'loadZones').forEach((value, i) => {
    const path = `loadZones[${i}]`;
    const zone = object(value, path);
    fields(zone, path, 'string', ['id', 'name']);
    knownPart(zone.partId, `${path}.partId`);
    vector(zone.surfaceCenterM, `${path}.surfaceCenterM`);
    fields(zone, path, 'number', ['spanMm', 'widthMm', 'thicknessMm']);
    oneOf(zone.supportType, `${path}.supportType`, ['simply-supported', 'fixed-ends', 'cantilever']);
  });

  array(root.steps, 'steps').forEach((value, i) => {
    const path = `steps[${i}]`;
    const step = object(value, path);
    if (!Number.isInteger(step.step) || (step.step as number) < 1) fail(`${path}.step`, 'a whole number from 1');
    fields(step, path, 'string', ['title', 'description']);
    fields(step, path, 'string', ['fasteners', 'tip'], true);
    knownParts(step.partIds, `${path}.partIds`);
  });

  array(root.bom, 'bom').forEach((value, i) => {
    const path = `bom[${i}]`;
    const line = object(value, path);
    oneOf(line.category, `${path}.category`, ['panel', 'hardware', 'finish']);
    fields(line, path, 'string', ['name', 'spec', 'unit']);
    fields(line, path, 'number', ['qty', 'estCostEur']);
    if (line.partIds !== undefined) knownParts(line.partIds, `${path}.partIds`);
  });

  const manifest = { ...(root as unknown as Manifest), joints };
  if (root.manufacturing !== undefined) oneOf(root.manufacturing, 'manufacturing', MANUFACTURING);
  if (root.printSpec !== undefined || isPrinted(manifest)) checkPrintSpec(root.printSpec);
  if (isPrinted(manifest) && printedParts(manifest).length === 0) fail('parts', 'a list with a part to print, outside of the "hardware" group');
  for (const name of ['fits', 'space']) if (root[name] !== undefined && !isPrinted(manifest)) fail(name, 'left out: it goes with what is printed, `fdm-print`');
  if (root.fits !== undefined) checkFits(root.fits, manifest.parts, fail);
  if (root.space !== undefined) checkSpace(root.space, fail);
  if (root.laserSpec !== undefined || isLaserCut(manifest)) checkLaserSpec(root.laserSpec, laserParts(manifest));
  if (root.hardware !== undefined) checkHardware(root.hardware, manifest, partIds);
  if (root.timeline !== undefined) {
    const parts = new Map(manifest.parts.map((part) => [part.id, part]));
    checkTimeline(root.timeline, parts, manifest.steps.map(({ step }) => step).sort((a, b) => a - b), new Set(manifest.hardware?.map(({ id }) => id)));
  }
  if (root.lights !== undefined) checkLights(root.lights, partIds);
  if (root.wallMount !== undefined) checkWallMount(root.wallMount);
  if (root.tryIt !== undefined) checkTryIt(root.tryIt, manifest);
  return { ...manifest, steps: [...manifest.steps].sort((a, b) => a.step - b.step) };
}

export const isPrinted = ({ manufacturing }: Manifest): boolean => manufacturing === 'fdm-print';

export const isLaserCut = ({ manufacturing }: Manifest): boolean => manufacturing === 'laser-cut';

/** What comes off the plate: all that is not bought. */
export const printedParts = ({ parts }: Manifest): Part[] => parts.filter(({ group }) => group !== 'hardware');
/** The same for the bed of the laser. */
export const laserParts = printedParts;

/** Where an action sends a joint: meters for a slider, radians for a revolute one. */
export const jointTarget = ({ minM, maxM }: Joint, action: Extract<TryAction, { kind: 'open-joint' | 'close-joint' }>): number =>
  action.kind === 'close-joint' ? minM : action.toDeg !== undefined ? action.toDeg * RADIANS : maxM;

/** The step that puts a piece of hardware in; null when it is there from the start. */
export const hardwareStep = ({ steps }: Manifest, { step, attachToPartId }: HardwareItem): number | null =>
  step ?? steps.find(({ partIds }) => attachToPartId !== undefined && partIds.includes(attachToPartId))?.step ?? null;

/** The joint that carries a piece of hardware; null when it stays on the frame. The side that is fixed on a part counts. */
export function carrierOf({ joints }: Pick<Manifest, 'joints'>, { kind, attachToPartId, jointId }: HardwareItem): string | null {
  if (jointId !== undefined && !staysInPlace(kind)) return jointId;
  return joints.find(({ partIds }) => attachToPartId !== undefined && partIds.includes(attachToPartId))?.id ?? null;
}

export function totalMassKg(manifest: Manifest): number {
  return manifest.parts.reduce((sum, part) => sum + part.massKg, 0);
}

/** What a joint moves, in one word: the contract names the joint, but one on the "drawer" group is a drawer. */
export const jointNoun = (manifest: Manifest, joint: Joint): string =>
  manifest.parts.some((part) => part.group === 'drawer' && joint.partIds.includes(part.id)) ? 'drawer' : joint.name.toLowerCase();

export const formatDimensions = ({ x, y, z }: Part['dimensionsMm']) =>
  [x, y, z]
    .sort((a, b) => b - a)
    .map((value) => Number(value.toFixed(1)))
    .join(' × ');
