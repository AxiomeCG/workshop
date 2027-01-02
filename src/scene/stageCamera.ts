/** Where to look from at each stage of the build. */

import { Box3, Ray, Vector3, type BufferGeometry, type Quaternion } from 'three';
import type { Manifest, TimelineStage } from '../model/assemblySchema';
import { isWallStage, operationGroups } from '../model/buildTimeline';
import type { CutPlan } from '../model/cutPlan';
import type { Assembly } from '../model/loadAssembly';
import type { Plate } from '../model/printPlates';
import type { Mark } from '../print/notices';
import { benchBounds, layoutBench } from './benchLayout';
import type { CameraPose } from './cameraHome';
import { BED_TOP_M } from './LaserScene';
import { PLATE_TOP_M, shiftOf } from './PrintScene';
import { headOf, turnOf } from './HardwareItems';
import { wallShot } from './WallMountScene';
import { closeUpOf, isBored, onBench, partOf, setUpBounds, setUpFor } from './setUp';

export type Shot = {
  /** What must be in the picture; the size of the view then decides how far the camera stands. */
  bounds: Box3 | null;
  direction?: Vector3;
  /** Room around it: 1 is none. */
  framing?: number;
  /** Asked for by the manifest, for a view wider than it is high. */
  pose?: CameraPose;
};

/** Boards lie flat: they are read from above. */
const OVER_THE_BENCH = new Vector3(0.16, 0.92, 0.72).normalize();
/** Closer, and higher: the pencil line and the chips are on the upper face. */
const AT_THE_HOLE = new Vector3(0.42, 0.66, 1).normalize();
const AT_THE_BENCH = new Vector3(0.5, 0.62, 1).normalize();
/** High enough to read the lines on the sheet, and low enough to see the beam under the head. */
const AT_THE_BED = new Vector3(0.36, 0.72, 0.9).normalize();
export const AT_THE_PLATE = new Vector3(0.62, 0.6, 1).normalize();
/** Around what a check shows: as much of the part as tells where it is. */
const AROUND_MARK = { ofPart: 1 / 3, leastM: 0.04 };
/** From the middle of the plate: all of it at first, then what is printed, with some room around it. */
const PLATE_ROOM_M = { whole: 0.125, print: 0.05, around: 0.033 };

function boxOnceTurned(geometry: BufferGeometry, turn: Quaternion): Box3 {
  const position = geometry.getAttribute('position');
  const [box, corner] = [new Box3(), new Vector3()];
  for (let i = 0; i < position.count; i++) box.expandByPoint(corner.fromBufferAttribute(position, i).applyQuaternion(turn));
  return box;
}

/** Near what a check shows, from the side of the part that it is on. Null when this plate has nothing of it. */
export function shotOfMarks({ geometries }: Pick<Assembly, 'geometries'>, { parts }: Plate, marks: Mark[]): Shot | null {
  const bounds = new Box3();
  const way = AT_THE_PLATE.clone().setY(0).normalize();
  const corner = new Vector3();
  for (const placed of parts) {
    const own = marks.filter(({ partId }) => partId === placed.part.id);
    if (own.length === 0) continue;
    const part = boxOnceTurned(geometries.get(placed.part.id)!, placed.turn);
    const shift = shiftOf(part, placed);
    part.translate(shift);
    const zone = new Box3();
    for (const { atMm, faces = [], lines = [], points = [] } of own) {
      for (const list of [atMm, faces, lines, points]) for (let i = 0; i < list.length; i += 3) zone.expandByPoint(corner.fromArray(list, i).multiplyScalar(0.001).applyQuaternion(placed.turn).add(shift));
    }
    const size = part.getSize(new Vector3());
    const middle = zone.getCenter(new Vector3());
    const least = Math.max(AROUND_MARK.leastM, Math.max(size.x, size.y, size.z) * AROUND_MARK.ofPart);
    bounds.union(zone).union(new Box3().setFromCenterAndSize(middle, corner.setScalar(least)));
    way.addScaledVector(middle.sub(part.getCenter(corner)).setY(0), 6 / Math.max(size.x, size.z));
  }
  if (bounds.isEmpty()) return null;
  const flat = Math.hypot(AT_THE_PLATE.x, AT_THE_PLATE.z);
  return { bounds, direction: way.normalize().multiplyScalar(flat).setY(AT_THE_PLATE.y), framing: 1.2 };
}

/** Whether a board that is there by this step stands between a slot and the eye, as the front of a drawer does. */
function isHidden({ parts, steps }: Manifest, step: number, { at, normal }: { at: Vector3; normal: Vector3 }, direction: Vector3): boolean {
  const here = new Set(steps.filter((one) => one.step <= step).flatMap(({ partIds }) => partIds));
  const sight = new Ray(at.clone().addScaledVector(normal, 0.002), direction);
  return parts.some(({ id, dimensionsMm: { x, y, z }, assembledCenterM }) => here.has(id) && sight.intersectsBox(new Box3().setFromCenterAndSize(new Vector3(...assembledCenterM), new Vector3(x, y, z).multiplyScalar(0.001))));
}

/**
 * The shot of a stage; null bounds mean the model itself. `group` is the set-up shown, for the stages that have one piece at a time, and
 * `working` whether its tool is there already: a screwdriver is only looked at once the boards have come in.
 */
export function shotOf(manifest: Manifest, plan: CutPlan, stage: TimelineStage, group: number, working = true): Shot {
  const pose = stage.camera && { position: new Vector3(...stage.camera.position), target: new Vector3(...stage.camera.target) };
  if (isWallStage(stage)) return wallShot(manifest, group);
  if (stage.phase === 'assemble') {
    const turned = working ? (operationGroups(stage)[group] ?? []).flatMap((one) => (one.toolId === 'screwdriver' && 'hardwareId' in one ? (manifest.hardware ?? []).filter(({ id }) => id === one.hardwareId) : [])) : [];
    if (turned.length === 0) return { bounds: null, pose };
    const heads = turned.map(headOf);
    // On the side of the slot, from the open front, and level with a board that comes down: from above, it would hide its own cams.
    const bolt = new Vector3(1, 0, 0).applyQuaternion(turnOf(turned[0]!));
    const direction = heads[0]!.normal.clone().multiplyScalar(0.55).add(new Vector3(0, bolt.y > 0.5 ? 0.02 : 0.25, 1)).normalize();
    // The one in front, with the length of the tool: the others are behind it.
    const nearest = heads.reduce((best, one) => (one.at.z > best.at.z ? one : best));
    if (isHidden(manifest, stage.step!, nearest, direction)) return { bounds: null, pose };
    const bounds = new Box3().setFromPoints([nearest.at, nearest.at.clone().addScaledVector(nearest.normal, 0.11), nearest.at.clone().addScaledVector(bolt, 0.04)]).expandByScalar(0.03);
    return { bounds, direction, framing: 1.05 };
  }
  if (stage.phase === 'prep') {
    const operations = operationGroups(stage)[group];
    const id = operations && partOf(operations);
    const part = manifest.parts.find((candidate) => candidate.id === id);
    const first = operations?.[0];
    if (!part || !first || !('partId' in first)) return { bounds: null, pose };
    const setUp = setUpFor(first, part);
    if (!isBored(first)) return { bounds: setUpBounds(setUp), direction: AT_THE_BENCH, framing: 1.12, pose };
    const holes = operations.flatMap((one) => ('atLocalM' in one ? [onBench(setUp, one.atLocalM)] : []));
    return { bounds: closeUpOf(holes), direction: AT_THE_HOLE, framing: 1.02, pose };
  }
  if (stage.phase === 'print-bed' || stage.phase === 'print-layers') {
    const parts = stage.plate?.parts ?? [];
    const layers = stage.phase === 'print-layers';
    const reach = (ends: number[]) => (layers ? Math.max(PLATE_ROOM_M.print, Math.max(0, ...ends) / 1000 + PLATE_ROOM_M.around) : PLATE_ROOM_M.whole);
    const [x, z] = [reach(parts.map(({ xMm, sizeMm }) => Math.abs(xMm) + sizeMm[0] / 2)), reach(parts.map(({ zMm, sizeMm }) => Math.abs(zMm) + sizeMm[2] / 2))];
    const tall = Math.max(0, ...parts.map(({ sizeMm }) => sizeMm[1])) / 1000;
    // Room for the head over the last layer.
    const over = layers ? 0.03 : 0;
    return { bounds: new Box3(new Vector3(-x, 0, -z), new Vector3(x, PLATE_TOP_M + tall + over, z)), direction: AT_THE_PLATE, framing: 1.04, pose };
  }
  if (stage.phase === 'laser-bed' || stage.phase === 'laser-cut') {
    const [halfW, halfD] = manifest.laserSpec!.bedMm.map((side) => side / 2000 + 0.02) as [number, number];
    // Room for the gantry over the sheet.
    const over = stage.phase === 'laser-cut' ? 0.07 : 0.01;
    return { bounds: new Box3(new Vector3(-halfW, 0, -halfD), new Vector3(halfW, BED_TOP_M + over, halfD)), direction: AT_THE_BED, framing: 1.02, pose };
  }
  return { bounds: benchBounds(layoutBench(manifest, plan)), direction: OVER_THE_BENCH, framing: 1.03, pose };
}
