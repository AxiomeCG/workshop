/**
 * Four ways to put the same boards together. The dowels and the screws of a model say where its panels meet; from there,
 * each tier has its own hardware, holes, tools, steps and shopping list. The boards themselves never change.
 */

import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { hardwareStep, isLaserCut, isPrinted, type BomLine, type HardwareItem, type HardwareKind, type Manifest, type Operation, type Part, type Step, type TimelineStage, type Vec3 } from './assemblySchema';
import { sideAxes, TOOL_LABEL } from './buildTimeline';

export type JoineryTierId = 'easy' | 'flat-pack' | 'joiner' | 'japanese';
export type JoineryTier = { id: JoineryTierId; number: string; name: string; joint: string };

export const JOINERY_TIERS: readonly JoineryTier[] = [
  { id: 'easy', number: '01', name: 'Easy', joint: 'Screws & Brackets' },
  { id: 'flat-pack', number: '02', name: 'Flat-pack', joint: 'Minifix 180°' },
  { id: 'joiner', number: '03', name: 'Joiner', joint: 'Dowels & Glue' },
  { id: 'japanese', number: '04', name: 'Japanese', joint: 'Wood-only' },
];
/** What a model is drawn with. */
export const DEFAULT_TIER: JoineryTierId = 'joiner';

/** The loose oak tenon of the last tier: across a panel, and along its edge. */
export const TENON_MM = { thick: 8, wide: 36 };

const MM = 0.001;
/** From the axis of a cam to the edge of its panel, and how deep under the face its bolt runs. */
const CAM = { fromEdge: 21, boltDepth: 8, pocket: 13, diameter: 15 };
/** From the corner to the hole in each wing of a bracket. */
const BRACKET_HOLE = 15;
const PEG = { half: 24, diameter: 10, hole: 46, /** Of its head over the wood. */ proud: 1, /** From a joint to the peg in the panel that ends there. */ fromJoint: 14, /** The longest way from the end of a panel to the middle of a tenon it can lock. */ reach: 50 };
const KEY = { half: 22.5, halfWide: 7 };
/** Along a slide, where the pegs that take its place are. */
const RUNNER_AT = [135, 60, -90];
/** What a cam, a bracket or a peg can go in. */
const PANEL = { least: 14, most: 25 };

type Site = { item: HardwareItem; /** The one that puts it in, also when the model leaves it out. */ step: number | undefined; /** On the line of the fastener, where the two parts meet. */ at: Vector3 };
type Seam = {
  /** The part that ends at the joint, and the one it ends on. */
  edge: Part;
  face: Part;
  /** From the first to the second. */
  toFace: Vector3;
  /** Out of the inner side of the first. */
  inner: Vector3;
  /** Along the joint. */
  along: Vector3;
  sites: Site[];
  /** Both are boards, and neither is thin. */
  panels: boolean;
};

const axisOf = (index: number, sign = 1) => new Vector3().setComponent(index, sign);
const mainAxis = (vector: Vector3) => vector.toArray().reduce((best, value, i, all) => (Math.abs(value) > Math.abs(all[best]!) ? i : best), 0);
const sizeOf = ({ dimensionsMm: { x, y, z } }: Part): Vec3 => [x * MM, y * MM, z * MM];
const thickness = (part: Part) => sizeOf(part)[sideAxes(part).thin]! / MM;
const isPanel = (part: Part) => thickness(part) >= PANEL.least && thickness(part) <= PANEL.most;
const contains = (part: Part, at: Vector3) => sizeOf(part).every((size, i) => Math.abs(at.getComponent(i) - part.assembledCenterM[i]!) <= size / 2 + 0.0005);
const turnOf = ({ rotationDeg = [0, 0, 0] }: HardwareItem) => new Quaternion().setFromEuler(new Euler(...(rotationDeg.map((degrees) => (degrees * Math.PI) / 180) as Vec3)));
/** How far a part reaches from its middle, along one of the axes. */
const half = (part: Part, axis: Vector3) => sizeOf(part)[mainAxis(axis)]! / 2;
/** A point moved along an axis onto the end of a part. */
const onEnd = (at: Vector3, part: Part, out: Vector3): Vector3 => {
  const i = mainAxis(out);
  return at.clone().setComponent(i, part.assembledCenterM[i]! + Math.sign(out.getComponent(i)) * half(part, out));
};

const FASTENER_ENDS: Partial<Record<HardwareKind, [number, number]>> = { 'dowel-8x40': [19, -19], 'wood-screw-4x40': [-1, -39] };

/** Where the panels meet, as the dowels and the screws of the model tell. */
function seamsOf(manifest: Manifest): Seam[] {
  const { hardware = [], parts, boundsMm } = manifest;
  const seams = new Map<string, Seam>();
  const middle = new Vector3(0, (boundsMm.height * MM) / 2, 0);
  for (const item of hardware) {
    const ends = FASTENER_ENDS[item.kind];
    if (!ends) continue;
    const axis = new Vector3(0, 1, 0).applyQuaternion(turnOf(item));
    const [from, to] = ends.map((mm) => new Vector3(...item.positionM).addScaledVector(axis, mm * MM)) as [Vector3, Vector3];
    const one = parts.find((part) => contains(part, from));
    const other = parts.find((part) => part !== one && contains(part, to));
    if (!one || !other) continue;
    const i = mainAxis(axis);
    const [oneLies, otherLies] = [one, other].map((part) => sideAxes(part).thin === i);
    if (oneLies === otherLies) continue;
    const [edge, face] = oneLies ? [other, one] : [one, other];
    const toFace = axisOf(i, Math.sign(face.assembledCenterM[i]! - edge.assembledCenterM[i]!));
    const thin = sideAxes(edge).thin;
    const off = edge.assembledCenterM[thin]! - middle.getComponent(thin);
    // A shelf in the middle is worked on from above; the others from the inside of the piece.
    const wholeHalf = ([boundsMm.width, boundsMm.height, boundsMm.depth][thin]! * MM) / 2;
    const inner = axisOf(thin, thin === 1 && Math.abs(off) < wholeHalf / 2 ? 1 : off > 0 ? -1 : 1);
    const key = `${edge.id}|${face.id}|${toFace.getComponent(i)}`;
    const seam = seams.get(key) ?? { edge, face, toFace, inner, along: axisOf(3 - i - thin), sites: [], panels: isPanel(edge) && isPanel(face) };
    const step = hardwareStep(manifest, item) ?? hardwareStep(manifest, { ...item, attachToPartId: edge.id }) ?? undefined;
    seam.sites.push({ item, step, at: onEnd(from, edge, toFace) });
    seams.set(key, seam);
  }
  for (const { sites, along } of seams.values()) sites.sort((a, b) => a.at.dot(along) - b.at.dot(along));
  return [...seams.values()];
}

/** Whether a model can be put together in more than one way: at least two joints of panels with dowels or screws. */
export const hasJoineryTiers = (manifest: Manifest): boolean => !isPrinted(manifest) && !isLaserCut(manifest) && seamsOf(manifest).filter(({ panels }) => panels).length >= 2;

const WOODEN: readonly HardwareKind[] = ['dowel-8x40', 'wood-wedge-key', 'drawbore-peg'];
export const metalPieces = ({ hardware = [] }: Manifest): HardwareItem[] => hardware.filter(({ kind }) => !WOODEN.includes(kind));

const round = (value: number) => Number(value.toFixed(5)) + 0;
const tidy = (vector: Vector3): Vec3 => vector.toArray().map(round) as Vec3;
/** Turns the X and the Y of a piece of hardware to these. */
function facing(x: Vector3, y: Vector3): Vec3 {
  const { x: a, y: b, z: c } = new Euler().setFromRotationMatrix(new Matrix4().makeBasis(x, y, new Vector3().crossVectors(x, y)));
  return [a, b, c].map((angle) => Number(((angle * 180) / Math.PI).toFixed(3)) + 0) as Vec3;
}

type Bore = Extract<Operation, { kind: 'drill' }>;
type Fasten = Extract<Operation, { kind: 'fasten' }>;

/** What a tier adds, joint by joint. */
class Work {
  readonly items: HardwareItem[] = [];
  readonly removed = new Set<HardwareItem>();
  readonly bores: Bore[] = [];
  readonly joining = new Map<number, Fasten[]>();
  tenons = 0;

  /** Before the parts come in, if that is when the fastener it replaces was driven. */
  constructor(private readonly isBefore: (item: HardwareItem) => boolean) {}

  place(kind: HardwareKind, id: string, name: string, at: Vector3, [x, y]: [Vector3, Vector3], on: Part, step: number | undefined, more: Partial<HardwareItem> = {}): HardwareItem {
    const item: HardwareItem = { id, kind, name, positionM: tidy(at), rotationDeg: facing(x, y), attachToPartId: on.id, ...(step !== undefined && { step }), ...more };
    this.items.push(item);
    return item;
  }

  bore(part: Part, at: Vector3, normal: Vector3, diameterMm: number, depthMm: number, callout: string) {
    this.bores.push({ kind: 'drill', toolId: 'drill-driver', ...onFace(part, at, normal), diameterMm, depthMm, callout });
  }

  fasten(toolId: Fasten['toolId'], part: Part, at: Vector3, normal: Vector3, callout: string, { item: replaces, step }: Pick<Site, 'item' | 'step'>, hardwareId?: string) {
    // What no step puts in is there from the start: there is no moment to work on it.
    if (step === undefined) return;
    const operation: Fasten = { kind: 'fasten', toolId, ...onFace(part, at, normal), callout, ...(hardwareId && { hardwareId }), ...(this.isBefore(replaces) && { beforeInsert: true }) };
    this.joining.set(step, [...(this.joining.get(step) ?? []), operation]);
  }
}

const onFace = (part: Part, at: Vector3, normal: Vector3) => ({
  partId: part.id, atLocalM: tidy(at.clone().sub(new Vector3(...part.assembledCenterM))), normal: tidy(normal),
});

const back = (vector: Vector3) => vector.clone().negate();
/** The corner between the inner side of the panel that ends there and the other one, next to a fastener. */
const cornerAt = ({ edge, inner }: Seam, { at }: Site) => onEnd(at, edge, inner);
/** The first and the last fastener of a joint. */
const endsOf = ({ sites }: Seam): Site[] => (sites.length > 1 ? [sites[0]!, sites.at(-1)!] : sites);

function easy(seams: Seam[], work: Work) {
  for (const seam of seams) {
    const { edge, face, toFace, inner, sites, panels } = seam;
    // A joint with screws already is what this tier is about.
    if (!panels || sites.every(({ item }) => item.kind !== 'dowel-8x40')) continue;
    for (const { item } of sites) work.removed.add(item);
    for (const site of endsOf(seam)) {
      const corner = cornerAt(seam, site);
      const up = back(toFace);
      work.place('corner-bracket-30', `bracket-${site.item.id}`, 'Corner bracket', corner, [inner, up], edge, site.step);
      for (const [part, at, normal] of [
        [edge, corner.clone().addScaledVector(up, BRACKET_HOLE * MM), inner],
        [face, corner.clone().addScaledVector(inner, BRACKET_HOLE * MM), up],
      ] as const) {
        work.bore(part, at, normal, 3, 12, 'Pilot holes of the brackets');
        work.fasten('drill-driver', part, at, normal, 'Screws 4 × 16 mm, through the bracket', site);
      }
    }
  }
}

function flatPack(seams: Seam[], work: Work) {
  for (const seam of seams) {
    const { edge, face, toFace, inner, panels } = seam;
    if (!panels) continue;
    const ends = endsOf(seam);
    for (const { item } of seam.sites) {
      // What is between two cams stays, without glue: it finds the place.
      if (item.kind !== 'dowel-8x40' || ends.some((site) => site.item === item)) work.removed.add(item);
    }
    for (const site of ends) {
      const corner = cornerAt(seam, site);
      const pocket = corner.clone().addScaledVector(toFace, -CAM.fromEdge * MM);
      const cam = work.place('cam-lock-15', `cam-${site.item.id}`, 'Minifix cam lock', pocket.clone().addScaledVector(inner, 0.0003), [toFace, inner], edge, site.step);
      const bolt = corner.clone().addScaledVector(inner, -CAM.boltDepth * MM);
      work.bore(edge, pocket, inner, CAM.diameter, CAM.pocket, 'Forstner bit, pockets of the cams');
      work.bore(edge, bolt, toFace, 8, 25, 'Bolts, in the edge');
      work.bore(face, bolt, back(toFace), 5, 11, 'Threads of the bolts');
      work.fasten('screwdriver', edge, pocket, inner, 'Half a turn, clockwise: the cam draws the boards together', site, cam.id);
    }
  }
}

/** A tenon far from the end of its panel comes nearer, so that a peg from that end reaches it. */
function nearEnd(at: Vector3, part: Part, along: Vector3): Vector3 {
  const i = mainAxis(along);
  const off = at.getComponent(i) - part.assembledCenterM[i]!;
  const least = half(part, along) - PEG.reach * MM;
  return Math.abs(off) >= least ? at : at.clone().setComponent(i, part.assembledCenterM[i]! + Math.sign(off || 1) * least);
}

function japanese(manifest: Manifest, seams: Seam[], work: Work) {
  const { hardware = [], parts, boundsMm } = manifest;
  /** Into the end of a panel, along the joint, through the tenon that is there. */
  const peg = (part: Part, at: Vector3, along: Vector3, site: Site, id: string) => {
    const { item, step } = site;
    const i = mainAxis(along);
    const out = axisOf(i, at.getComponent(i) >= part.assembledCenterM[i]! ? 1 : -1);
    const end = onEnd(at, part, out);
    const middle = end.clone().addScaledVector(out, (PEG.proud - PEG.half) * MM);
    const placed = work.place('drawbore-peg', `peg-${id}-${item.id}`, 'Drawbore peg', middle, [axisOf((i + 1) % 3), out], part, step);
    work.bore(part, end, out, PEG.diameter, PEG.hole, 'Pegs, through the tenon');
    work.fasten('mallet', part, end, out, 'Drive the peg in: it pulls the joint shut', site, placed.id);
  };

  for (const seam of seams) {
    const { edge, face, toFace, along, sites, panels } = seam;
    for (const { item } of sites) work.removed.add(item);
    const outer = (at: Vector3) => onEnd(at, face, toFace);
    if (!panels) {
      // The tenon of a leg comes through the panel, and a key spreads it from above. A thin back has no fastener.
      if (isPanel(edge) || !isPanel(face)) continue;
      const top = outer(sites.reduce((sum, { at }) => sum.add(at), new Vector3()).divideScalar(sites.length));
      const [site] = sites as [Site];
      const { item, step } = site;
      const key = work.place('wood-wedge-key', `key-${item.id}`, 'Wedge key', top.clone().addScaledVector(toFace, (PEG.proud - KEY.half) * MM), [along, toFace], face, step);
      work.bore(face, top, toFace, 10, thickness(face), 'Mortise of the leg: drill, then square it with a chisel');
      work.fasten('mallet', face, top, toFace, 'Drive the key into the end of the tenon', site, key.id);
      continue;
    }
    const lies = sideAxes(edge).thin === 1 && Math.abs(toFace.y) < 0.5 && edge.group !== 'drawer';
    for (const site of endsOf(seam)) {
      const { item, step } = site;
      const at = nearEnd(site.at, edge, along);
      work.tenons++;
      work.bore(edge, at, toFace, TENON_MM.thick, 29, `Mortise ${TENON_MM.wide} × ${TENON_MM.thick} mm for an oak tenon: drill, then chisel`);
      if (lies) {
        // The tenon of a shelf comes out of the side, and a key across it holds it there. It stays over the floor and under the top.
        const through = outer(at);
        const y = Math.min(boundsMm.height - KEY.half - 0.5, Math.max(KEY.half + 0.5, at.y / MM)) * MM;
        const key = work.place('wood-wedge-key', `key-${item.id}`, 'Wedge key', through.clone().setY(y).addScaledVector(toFace, KEY.halfWide * MM), [toFace, axisOf(1)], face, step, { tenonAtMm: round((at.y - y) / MM) });
        work.bore(face, through, toFace, TENON_MM.thick, thickness(face), `Through mortise ${TENON_MM.wide} × ${TENON_MM.thick} mm: drill, then chisel`);
        work.fasten('mallet', face, through, toFace, 'Drive the key down: it pulls the tenon tight', site, key.id);
        peg(edge, at.clone().addScaledVector(toFace, -PEG.fromJoint * MM), along, site, 'edge');
      } else {
        work.bore(face, at, back(toFace), TENON_MM.thick, 12, `Mortise ${TENON_MM.wide} × ${TENON_MM.thick} mm for an oak tenon: drill, then chisel`);
        peg(edge, at.clone().addScaledVector(toFace, -PEG.fromJoint * MM), along, site, 'edge');
        peg(face, at.clone().addScaledVector(toFace, half(face, toFace)), along, site, 'face');
      }
    }
  }

  // A drawer without steel runs on oak pegs, which stand out of the sides into a groove.
  for (const slide of hardware.filter(({ kind }) => kind === 'drawer-slide-300')) {
    work.removed.add(slide);
    const side = parts.find(({ id }) => id === slide.attachToPartId);
    if (!side) continue;
    const step = hardwareStep(manifest, slide) ?? undefined;
    const { thin } = sideAxes(side);
    const out = axisOf(thin, side.assembledCenterM[thin]! > 0 ? 1 : -1);
    const runs = new Vector3(0, 0, 1).applyQuaternion(turnOf(slide));
    RUNNER_AT.forEach((mm, i) => {
      const end = onEnd(new Vector3(...slide.positionM).addScaledVector(runs, mm * MM), side, out);
      const placed = work.place('drawbore-peg', `runner-${slide.id}-${i + 1}`, 'Runner peg of the drawer', end.clone().addScaledVector(out, (PEG.proud - PEG.half) * MM), [runs, out], side, step);
      work.bore(side, end, out, PEG.diameter, thickness(side), 'Runner pegs of the drawer, through');
      work.fasten('mallet', side, end, out, 'Runner pegs, waxed', { item: slide, step }, placed.id);
    });
  }
}

/** Whether an operation is a hole or a screw on the line of a fastener. */
function isOf(operation: Operation, item: HardwareItem, parts: Part[]): boolean {
  if (!('atLocalM' in operation)) return false;
  const part = parts.find(({ id }) => id === operation.partId)!;
  const axis = new Vector3(0, 1, 0).applyQuaternion(turnOf(item));
  if (Math.abs(axis.dot(new Vector3(...operation.normal))) < 0.9) return false;
  const away = new Vector3(...operation.atLocalM).add(new Vector3(...part.assembledCenterM)).sub(new Vector3(...item.positionM));
  const down = away.dot(axis);
  return away.addScaledVector(axis, -down).length() < 0.0015 && Math.abs(down) < 0.025;
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
/** What each tier has no use for. The hinges of a door are not joinery: they stay in every one. */
const GONE: Record<Exclude<JoineryTierId, 'joiner'>, RegExp> = { easy: /glue|dowel|clamp/i, 'flat-pack': /glue|dowel|clamp/i, japanese: /glue|dowel|clamp|screw|pilot|slides?\b/i };
const HINGE = /hinge/i;

const PRICES = { bracket: 0.9, bracketScrew: 0.05, cam: 0.55, key: 0.4, peg: 0.35, tenon: 0.6 };

/** The same model in another tier. The third one is the model itself. */
export function withJoinery(manifest: Manifest, tier: JoineryTierId): Manifest {
  if (tier === 'joiner') return manifest;
  const { hardware = [], parts, timeline = [] } = manifest;
  const seams = seamsOf(manifest);
  const joining = timeline.filter(({ phase }) => phase === 'assemble').flatMap(({ operations }) => operations);
  const slidesFirst = joining.some((one) => one.kind === 'fasten' && one.beforeInsert && /slide/i.test(one.callout ?? ''));
  const work = new Work((item) =>
    item.kind === 'drawer-slide-300' ? slidesFirst : joining.some((one) => one.kind === 'fasten' && one.toolId === 'drill-driver' && one.beforeInsert === true && isOf(one, item, parts)),
  );
  if (tier === 'easy') easy(seams, work);
  else if (tier === 'flat-pack') flatPack(seams, work);
  else japanese(manifest, seams, work);

  const removed = [...work.removed];
  const isRemoved = (operation: Operation) => removed.some((item) => isOf(operation, item, parts));
  const kept = hardware.filter((item) => !work.removed.has(item));
  const all = [...kept, ...work.items];

  /** Glue, clamps and the knocks of the third tier go; so do the screws of what is no longer screwed. */
  const stays = (one: Operation) =>
    HINGE.test(one.callout ?? '') ||
    (one.toolId !== 'wood-glue' && one.toolId !== 'mallet' && one.kind !== 'clamp' && !isRemoved(one) && !(tier === 'japanese' && one.kind === 'fasten'));
  const stages = timeline.map((stage): TimelineStage => {
    if (stage.phase === 'prep') {
      const own = stage.operations.filter((one) => one.kind !== 'drill' || !isRemoved(one));
      const sanding = own.filter(({ kind }) => kind === 'sand');
      return { ...stage, operations: [...own.filter(({ kind }) => kind !== 'sand'), ...inOrder(work.bores), ...sanding] };
    }
    if (stage.phase !== 'assemble') return stage;
    return { ...stage, operations: [...stage.operations.filter(stays), ...inOrder(work.joining.get(stage.step!) ?? [])] };
  });

  return {
    ...manifest,
    hardware: all,
    timeline: timeline.length > 0 ? stages : undefined,
    steps: manifest.steps.map((step) => stepFor(step, tier, manifest, work, kept)),
    bom: bomFor(manifest.bom, tier, work, kept),
  };
}

/** What one set-up of a tool does comes together: the same part, face and size. */
function inOrder<T extends Bore | Fasten>(operations: T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const one of operations) {
    const key = JSON.stringify([one.partId, one.normal, one.toolId, 'diameterMm' in one && [one.diameterMm, one.depthMm], one.callout]);
    groups.set(key, [...(groups.get(key) ?? []), one]);
  }
  return [...groups.values()].flat();
}

function stepFor(step: Step, tier: Exclude<JoineryTierId, 'joiner'>, manifest: Manifest, { items, removed }: Work, kept: HardwareItem[]): Step {
  const { parts } = manifest;
  const gone = (text: string) => GONE[tier].test(text) && !HINGE.test(text);
  const here = (list: Iterable<HardwareItem>, ...kinds: HardwareKind[]) => [...list].filter((item) => kinds.includes(item.kind) && hardwareStep(manifest, item) === step.step).length;
  const [brackets, cams, keys] = [here(items, 'corner-bracket-30'), here(items, 'cam-lock-15'), here(items, 'wood-wedge-key')];
  const runners = items.filter(({ id, step: at }) => at === step.step && id.startsWith('runner-')).length;
  const pegs = here(items, 'drawbore-peg') - runners;
  const [pins, screws, lost] = [here(kept, 'dowel-8x40'), here(kept, 'wood-screw-4x40'), here(removed, 'wood-screw-4x40', 'dowel-8x40', 'drawer-slide-300')];
  const isGlued = gone(`${step.description} ${step.fasteners ?? ''} ${step.tip ?? ''}`);
  if (!isGlued && lost === 0 && brackets + cams + keys + pegs + runners === 0) return step;

  // Where nothing is screwed any more, `and screw it to the shelf` goes, and what comes before it stays.
  const sentences = step.description.split(/(?<=\.)\s+/).map((one) => (lost && !screws && !HINGE.test(one) ? one.replace(/,? (?:then|and) screw [^.]*/i, '') : one));
  const said = sentences.filter((sentence) => !gone(sentence));
  if (said.length === 0) {
    const names = step.partIds.map((id) => parts.find((part) => part.id === id)!.name.toLowerCase());
    said.push(names.length === 1 ? `Bring the ${names[0]} to its place.` : `Bring the ${names.slice(0, -1).join(', the ')} and the ${names.at(-1)} to their places.`);
  }
  if (brackets) said.push(`Hold each corner square, and screw ${count(brackets, 'bracket')} into it.`);
  if (cams) said.push(`Screw the bolts in${pins ? `, and put ${count(pins, 'pin')} in dry to find the place` : ''}. Push the boards together, then give each of the ${count(cams, 'cam')} half a turn.`);
  if (keys + pegs) said.push(`Fit the joints dry, then drive ${[keys && count(keys, 'oak key'), pegs && count(pegs, 'oak peg')].filter(Boolean).join(' and ')} in with the mallet.`);
  if (runners) said.push(`Plough a groove 10 mm wide along both drawer sides, and wax it: the drawer runs on ${count(runners, 'oak peg')} that stand out of the sides.`);
  if (screws && !said.some((sentence) => /screw/i.test(sentence))) said.push(`Drive ${count(screws, 'wood screw')}.`);
  if (tier === 'japanese' && keys + pegs + runners === 0 && lost) said.push('Press it in dry: it fills the opening exactly.');

  const fasteners = (step.fasteners ?? '').split(/,\s*/).filter((one) => one && !gone(one)).map((one) => (/screw/i.test(one) && screws ? one.replace(/^\d+/, String(screws)) : one));
  // Screws that this tier took out, of a step that has no other.
  const own = fasteners.filter((one) => !(/^\d+ × wood screw/i.test(one) && !screws && lost));
  if (brackets) own.push(`${brackets} × corner bracket 30 mm`, `${brackets * 2} × screw 4 × 16 mm`);
  if (cams) own.push(`${cams} × Minifix cam lock 15 mm`);
  if (pins && tier === 'flat-pack') own.push(`${pins} × pin 8 × 40 mm, dry`);
  if (keys) own.push(`${keys} × oak wedge key`);
  if (pegs + runners) own.push(`${pegs + runners} × oak peg 10 × 48 mm`);
  return {
    ...step,
    description: said.join(' '),
    fasteners: own.length > 0 ? own.join(', ') : undefined,
    tip: step.tip && !gone(step.tip) ? step.tip : undefined,
  };
}

function bomFor(bom: BomLine[], tier: Exclude<JoineryTierId, 'joiner'>, { items, removed, tenons }: Work, kept: HardwareItem[]): BomLine[] {
  const left = (list: Iterable<HardwareItem>, kind: HardwareKind) => [...list].filter((item) => item.kind === kind).length;
  const cents = (value: number) => Number(value.toFixed(2));
  const lines = bom.flatMap((line): BomLine[] => {
    if (line.category === 'panel' || HINGE.test(line.name)) return [line];
    if (tier === 'flat-pack' && /dowel/i.test(line.name)) {
      const qty = left(kept, 'dowel-8x40');
      return qty > 0 ? [{ ...line, name: 'Locating dowels', spec: `${line.spec}, no glue`, qty, estCostEur: cents((line.estCostEur / line.qty) * qty) }] : [];
    }
    if (GONE[tier].test(line.name)) return [];
    if (/screw/i.test(line.name)) {
      const qty = line.qty - left(removed, 'wood-screw-4x40');
      return qty > 0 ? [{ ...line, qty, estCostEur: cents((line.estCostEur / line.qty) * qty) }] : [];
    }
    return [line];
  });
  const bought = (name: string, spec: string, qty: number, price: number): BomLine[] =>
    qty > 0 ? [{ category: 'hardware', name, spec, qty, unit: 'pcs', estCostEur: cents(qty * price) }] : [];
  const added = [
    ...bought('Corner brackets', 'Zinc-plated steel, 30 × 30 × 15 mm', left(items, 'corner-bracket-30'), PRICES.bracket),
    ...bought('Bracket screws', '4 × 16 mm', left(items, 'corner-bracket-30') * 2, PRICES.bracketScrew),
    ...bought('Minifix cam locks', 'Ø 15 mm, with bolt 34 mm', left(items, 'cam-lock-15'), PRICES.cam),
    ...bought('Wedge keys', 'Solid oak, 14 × 45 × 10 mm', left(items, 'wood-wedge-key'), PRICES.key),
    ...bought('Drawbore pegs', 'Solid oak, octagonal, 10 × 48 mm', left(items, 'drawbore-peg'), PRICES.peg),
    ...bought('Loose tenons', `Solid oak, ${TENON_MM.wide} × ${TENON_MM.thick} mm, cut to the joint`, tenons, PRICES.tenon),
  ];
  const finish = lines.findIndex(({ category }) => category === 'finish');
  return finish < 0 ? [...lines, ...added] : [...lines.slice(0, finish), ...added, ...lines.slice(finish)];
}

export type JoineryFacts = { difficulty: string; demountable: string; metal: number; tools: string[] };

const FACTS: Record<JoineryTierId, Omit<JoineryFacts, 'metal' | 'tools'> & { alsoNeeds?: string[] }> = {
  easy: { difficulty: 'Beginner', demountable: 'Comes apart with a drill, a few times' },
  'flat-pack': { difficulty: 'Easy, but drill with care', demountable: '100 % demountable: turn the cams back' },
  joiner: { difficulty: 'Intermediate', demountable: 'Permanent once the glue is dry' },
  japanese: { difficulty: 'Expert', demountable: 'Demountable: knock the keys and pegs out', alsoNeeds: ['Chisel'] },
};

/** What to know before you choose: read from the hardware and the tools of the tier. */
export function joineryFacts(manifest: Manifest, tier: JoineryTierId): JoineryFacts {
  const { alsoNeeds = [], ...facts } = FACTS[tier];
  const used = new Set((manifest.timeline ?? []).flatMap(({ operations }) => operations).filter(({ kind }) => kind === 'drill' || kind === 'fasten' || kind === 'clamp').map(({ toolId }) => toolId!));
  return { ...facts, metal: metalPieces(manifest).length, tools: [...[...used].map((id) => TOOL_LABEL[id]), ...alsoNeeds] };
}
