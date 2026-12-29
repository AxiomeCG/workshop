/**
 * What the anchors of a piece on a wall carry, and what they hold.
 *
 * The load is in front of the wall, so it does two things to the anchors at the top: its weight shears them, and it
 * pulls them out, as it turns about the bottom edge that leans on the wall. Both count together, by the rule for anchors
 * of the European guides (ETAG 001, EN 1992-4): (pull / R)^1.5 + (shear / R)^1.5 ≤ 1.
 *
 * Each anchor holds on to a cone of the wall. Closer than the critical spacing, the cones of two neighbours overlap, and
 * each of them holds less.
 */

import { Vector3 } from 'three';
import { WALL_MATERIAL_IDS, type AnchorSize, type HardwareKind, type LoadZone, type Manifest, type Vec3, type WallMaterialId } from '../model/assemblySchema';
import { GRAVITY } from './beamStress';

/** Where the bottom edge of a hung piece is, over the floor. */
export const HANG_M = 1.15;

export type Anchor = {
  /** The model of the kit: it has one size of each, which is stretched. */
  kind: HardwareKind;
  name: string;
  /** For a button. */
  short: string;
  /** Of the drill bit. */
  drillMm: number;
  /** How deep the bit goes. */
  holeMm: number;
  lengthMm: number;
  /** What one anchor alone holds straight out of the wall, and along it. */
  pullKg: number;
  shearKg: number;
};

export type Wall = {
  /** For a button. */
  label: string;
  name: string;
  /** What the anchor goes through before its end is free; the whole wall where it is solid. */
  thicknessMm: number;
  /** From this distance on, two anchors do not weaken each other. */
  criticalSpacingMm: number;
  anchors: Record<AnchorSize, Anchor>;
};

const molly = (short: string, long: boolean, drillMm: number, lengthMm: number, pullKg: number, shearKg: number): Anchor => ({ kind: 'molly-anchor-m5', name: `Molly ${short}${long ? ' long' : ''}`, short, drillMm, holeMm: long ? 37 : 24, lengthMm, pullKg, shearKg });
const plug = (sizeMm: number, lengthMm: number, pullKg: number, shearKg: number): Anchor => ({ kind: 'fischer-duopower-8', name: `DuoPower Ø ${sizeMm}`, short: `Ø ${sizeMm}`, drillMm: sizeMm, holeMm: lengthMm + 10, lengthMm, pullKg, shearKg });
const bolt = (name: string, sizeMm: number, lengthMm: number, drillMm: number, pullKg: number, shearKg: number): Anchor => ({ kind: 'lag-bolt-stud', name: `${name} Ø ${sizeMm} × ${lengthMm}`, short: `Ø ${sizeMm}`, drillMm, holeMm: lengthMm - 10, lengthMm, pullKg, shearKg });

/** Typical values for one anchor: the data sheet of the real one has the last word. */
export const WALLS: Record<WallMaterialId, Wall> = {
  'placo-ba13': {
    label: 'BA13', name: 'Plasterboard BA13, 12.5 mm', thicknessMm: 12.5, criticalSpacingMm: 150,
    anchors: { small: molly('M4', false, 8, 38, 10, 20), medium: molly('M5', false, 10, 45, 15, 25), large: molly('M6', false, 12, 52, 20, 35) },
  },
  'placo-double': {
    label: 'Double', name: 'Double plasterboard, 25 mm', thicknessMm: 25, criticalSpacingMm: 120,
    anchors: { small: molly('M5', true, 10, 60, 22, 35), medium: molly('M6', true, 12, 60, 30, 45), large: molly('M8', true, 14, 65, 38, 55) },
  },
  'hollow-brick': {
    label: 'Brick', name: 'Hollow brick', thicknessMm: 15, criticalSpacingMm: 120,
    anchors: { small: plug(6, 30, 18, 25), medium: plug(8, 40, 30, 45), large: plug(10, 50, 42, 60) },
  },
  concrete: {
    label: 'Concrete', name: 'Concrete', thicknessMm: 120, criticalSpacingMm: 80,
    anchors: { small: plug(6, 30, 40, 55), medium: plug(8, 40, 65, 85), large: plug(10, 50, 95, 120) },
  },
  'wood-studs': {
    label: 'Studs', name: 'Timber rail between the studs', thicknessMm: 82.5, criticalSpacingMm: 60,
    anchors: { small: bolt('Wood screw', 5, 60, 3, 50, 65), medium: bolt('Lag bolt', 6, 70, 4, 75, 95), large: bolt('Lag bolt', 8, 80, 5, 110, 140) },
  },
};
export const anchorFor = (wall: WallMaterialId, size: AnchorSize = 'medium'): Anchor => WALLS[wall].anchors[size];

export type WallLoad = { massKg: number; /** How far the middle of the mass is from the wall. */ cgFromWallM: number };
/** Only the anchors at the top, and how high they are over the bottom edge. */
export type Anchoring = { anchorCount: number; anchorHeightM: number; /** To the nearest other anchor; `Infinity` for one alone. */ minSpacingMm?: number; size?: AnchorSize };

export type Group = { /** What is left of the capacity of each anchor, from 0.5 to 1. */ groupFactor: number; spacingWarning: string | null };

/** What the anchors lose when they are this close to each other in that wall. */
export function groupOf(wall: WallMaterialId, minSpacingMm: number): Group {
  const { label, criticalSpacingMm } = WALLS[wall];
  if (minSpacingMm >= criticalSpacingMm) return { groupFactor: 1, spacingWarning: null };
  const groupFactor = 0.5 + 0.5 * (minSpacingMm / criticalSpacingMm);
  return { groupFactor, spacingWarning: `Spacing ${spacingLabel(minSpacingMm)} < ${criticalSpacingMm} mm on ${label} — group reduction ×${groupFactor.toFixed(2)}` };
}
/** Never rounded up to the limit it is under. */
export const spacingLabel = (spacingMm: number): string => `${Math.floor(spacingMm)} mm`;

export type AnchorStatus = 'safe' | 'warning' | 'fail';
/** What is over its limit: the weight alone, the pull alone, or only both together. */
export type FailureMode = 'shear' | 'pullout' | 'combined';
export type AnchorCheck = WallLoad & Group & {
  wall: WallMaterialId;
  anchor: Anchor;
  anchorCount: number;
  minSpacingMm: number;
  /** What the load does about the bottom edge. */
  momentNm: number;
  /** For each anchor. */
  pullN: number;
  shearN: number;
  pullKg: number;
  shearKg: number;
  /** What each one holds here, next to the others. */
  maxPullKg: number;
  maxShearKg: number;
  /** Of what it holds: 1 is the limit. */
  pullRatio: number;
  shearRatio: number;
  /** Both together, by the rule of the guides: 1 is the limit. */
  utilisation: number;
  /** How many times this load the anchors could take; `Infinity` without one. */
  safetyFactor: number;
  status: AnchorStatus;
  /** Null while it holds. */
  failureMode: FailureMode | null;
  advice: string;
};

const SAFE_FACTOR = 2;
const POWER = 1.5;

export function analyseAnchors(wall: WallMaterialId, { massKg, cgFromWallM, anchorCount, anchorHeightM, minSpacingMm = Infinity, size = 'medium' }: WallLoad & Anchoring): AnchorCheck {
  if (!(massKg >= 0) || !Number.isFinite(cgFromWallM)) throw new RangeError('The mass must be zero or more, at a known distance from the wall.');
  if (!(anchorCount >= 1) || !(anchorHeightM > 0)) throw new RangeError('There must be an anchor above the bottom edge.');
  if (!(minSpacingMm > 0)) throw new RangeError('Two anchors cannot be at the same place.');
  const anchor = anchorFor(wall, size);
  const { groupFactor, spacingWarning } = groupOf(wall, minSpacingMm);
  const [maxPullKg, maxShearKg] = [anchor.pullKg * groupFactor, anchor.shearKg * groupFactor];
  const momentNm = massKg * GRAVITY * cgFromWallM;
  // A load behind the wall would only press on it.
  const pullN = Math.max(0, momentNm / (anchorCount * anchorHeightM));
  const shearN = (massKg * GRAVITY) / anchorCount;
  const [pullKg, shearKg] = [pullN / GRAVITY, shearN / GRAVITY];
  const [pullRatio, shearRatio] = [pullKg / maxPullKg, shearKg / maxShearKg];
  const utilisation = pullRatio ** POWER + shearRatio ** POWER;
  const safetyFactor = utilisation > 0 ? utilisation ** (-1 / POWER) : Infinity;
  const status = safetyFactor >= SAFE_FACTOR ? 'safe' : safetyFactor >= 1 ? 'warning' : 'fail';
  return {
    wall, anchor, anchorCount, minSpacingMm, groupFactor, spacingWarning, massKg, cgFromWallM, momentNm, pullN, shearN, pullKg, shearKg, maxPullKg, maxShearKg, pullRatio, shearRatio, utilisation, safetyFactor, status,
    failureMode: status !== 'fail' ? null : Math.max(pullRatio, shearRatio) <= 1 ? 'combined' : shearRatio > pullRatio ? 'shear' : 'pullout',
    advice: adviceFor(wall, size, status),
  };
}

function adviceFor(wall: WallMaterialId, size: AnchorSize, status: AnchorStatus): string {
  const anchor = anchorFor(wall, size);
  if (status === 'safe') return `${anchor.name}, in a Ø ${anchor.drillMm} mm ${anchor.kind === 'lag-bolt-stud' ? 'pilot hole' : 'hole'}.`;
  const board = wall === 'placo-ba13';
  if (status === 'warning') return `Close to the limit: ${board ? 'go into a stud, or a double board' : 'add an anchor, or take some load off'}.`;
  const larger = size === 'large' ? '' : 'take larger anchors, or ';
  return board || wall === 'placo-double' ? `Too much for this board: ${larger}go into a stud or masonry.` : `Too much for this wall: ${larger}add anchors, or take load off.`;
}

/** Which anchors carry: those within 1 cm of the highest one, from left to right. */
const SAME_ROW_M = 0.01;
export function topRow(anchorsM: readonly Vec3[]): Vec3[] {
  const top = Math.max(...anchorsM.map(([, y]) => y));
  return anchorsM.filter(([, y]) => top - y <= SAME_ROW_M).sort(([a], [b]) => a - b);
}
export function anchoringOf({ anchorsM, bottomEdgeY, anchorSize }: NonNullable<Manifest['wallMount']>): Required<Anchoring> {
  const row = topRow(anchorsM);
  // A low anchor carries nothing, but its cone is there too.
  const gapsM = row.flatMap((one) => anchorsM.filter((other) => other !== one).map((other) => Math.hypot(...one.map((value, i) => value - other[i]!))));
  return {
    anchorCount: row.length,
    anchorHeightM: Math.max(...row.map(([, y]) => y)) - bottomEdgeY,
    // To the thousandth: 0.14 - 0 in meters is not quite 140 mm.
    minSpacingMm: Math.round(Math.min(...gapsM) * 1e6) / 1e3,
    size: anchorSize ?? 'medium',
  };
}

export type InUse = {
  /** Where each joint is: meters for a slider, radians for a revolute one. */
  openings?: Record<string, number>;
  loadKg?: number;
  /** What the load lies on. */
  zone?: LoadZone;
  /** Parts that are not there. */
  removed?: ReadonlySet<string>;
};

/** The piece with its load, as its doors and drawers stand. */
export function wallLoadOf(manifest: Manifest, { openings = {}, loadKg = 0, zone, removed }: InUse = {}): WallLoad {
  const { parts, joints } = manifest;
  const wallZ = manifest.wallMount!.wallZ;
  let massKg = zone ? loadKg : 0;
  let moment = massKg * (zone ? zone.surfaceCenterM[2] - wallZ : 0);
  for (const part of parts) {
    if (removed?.has(part.id)) continue;
    const at = new Vector3(...part.assembledCenterM);
    const joint = joints.find(({ partIds }) => partIds.includes(part.id));
    if (joint) {
      const value = openings[joint.id] ?? joint.defaultM;
      const axis = new Vector3(...joint.axis).normalize();
      if (joint.type === 'slider') at.addScaledVector(axis, value);
      else {
        const pin = new Vector3(...joint.pivotM!);
        at.sub(pin).applyAxisAngle(axis, value).add(pin);
      }
    }
    massKg += part.massKg;
    moment += part.massKg * (at.z - wallZ);
  }
  return { massKg, cgFromWallM: massKg > 0 ? moment / massKg : 0 };
}

/** Whether the piece, used like this, would stay on that wall. It must have a `wallMount`. */
export const checkWall = (manifest: Manifest, wall: WallMaterialId, use?: InUse): AnchorCheck =>
  analyseAnchors(wall, { ...wallLoadOf(manifest, use), ...anchoringOf(manifest.wallMount!) });

export const WALL_CHOICES = WALL_MATERIAL_IDS.map((id) => ({ value: id, label: WALLS[id].label }));
