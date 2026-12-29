/** Puts the tools of the kit files in the frame of `workshopTools.ts`: they act at the origin, +Y out of the wood. */

import { Group, Quaternion, Vector3 } from 'three';
import type { ToolId } from '../model/assemblySchema';
import type { KitModel } from './kitAssets';
import { CLAMP_REACH_MM, type Tool, type ToolOptions } from './workshopTools';

const MM = 0.001;
/** The files have the lowest tooth, or the tip of the blade, at their origin. This is how far above it the wood is. */
const SAW_SOLE_M = 0.049;
const JIGSAW_SOLE_M = 0.043;
const MITER_TABLE_MM = 5;
const BIT_MM = 8;
/** The pads of the clamp are this far apart in the file. */
const CLAMP_GAP_M = 0.04;
const RAIL_LENGTH_M = 0.25;
/** The rail begins behind the fixed jaw, and comes out of the moving one. */
const RAIL_MORE_M = 0.13;
/** From the clamp of the file, which closes along X with its rail below, to one that closes along Y with its rail on −X. */
const CLAMP_TURN = new Quaternion().setFromAxisAngle(new Vector3(1, 1, 0).normalize(), Math.PI);

type Fitted = Partial<Pick<Tool, 'spin' | 'arm' | 'stroke'>> | null;

const FITS: Partial<Record<ToolId, (model: KitModel, group: Group, options: ToolOptions) => Fitted>> = {
  'drill-driver': ({ scene }, _, { diameterMm = BIT_MM }) => {
    const chuck = scene.getObjectByName('Chuck');
    if (!chuck) return null;
    scene.getObjectByName('Bit')?.scale.set(diameterMm / BIT_MM, 1, diameterMm / BIT_MM);
    return { spin: { object: chuck, axis: 'y' } };
  },
  'circular-saw': ({ scene, anchors }) => {
    const blade = scene.getObjectByName('Blade');
    if (!blade) return null;
    scene.position.y = -(anchors.sole?.[1] ?? SAW_SOLE_M);
    return { spin: { object: blade, axis: 'z' } };
  },
  'miter-saw': ({ scene }, _, { depthMm = 40 }) => {
    const [blade, arm] = [scene.getObjectByName('Blade'), scene.getObjectByName('Arm')];
    if (!blade || !arm) return null;
    scene.position.y = -(depthMm + MITER_TABLE_MM) * MM;
    return { spin: { object: blade, axis: 'z' }, arm };
  },
  'orbital-sander': ({ scene }) => {
    const pad = scene.getObjectByName('Pad');
    return pad ? { spin: { object: pad, axis: 'y' } } : null;
  },
  jigsaw: ({ scene, anchors }) => {
    const blade = scene.getObjectByName('Blade');
    if (!blade) return null;
    scene.position.y = -(anchors.sole?.[1] ?? JIGSAW_SOLE_M);
    return { stroke: blade };
  },
  'bar-clamp': ({ scene }, group, { spanMm = 420 }) => {
    const [jaw, rail] = [scene.getObjectByName('MovingJaw'), scene.getObjectByName('Rail')];
    if (!jaw || !rail) return null;
    const span = spanMm * MM;
    jaw.position.x += span - CLAMP_GAP_M;
    rail.scale.x = Math.max(1, (span + RAIL_MORE_M) / RAIL_LENGTH_M);
    scene.quaternion.copy(CLAMP_TURN);
    // The rail comes where the scene expects a bar, to stay clear of the wood.
    scene.position.set(-CLAMP_REACH_MM * MM - rail.position.y, CLAMP_GAP_M / 2, 0);
    group.updateMatrixWorld(true);
    return {};
  },
};

export const KIT_TOOL_IDS = Object.keys(FITS) as ToolId[];

/** Null when the file does not have the nodes to animate: the tool is then drawn by the app. */
export function fitKitTool(id: ToolId, model: KitModel, options: ToolOptions): Tool | null {
  const group = new Group();
  group.name = `tool-${id}`;
  const fitted = FITS[id]?.(model, group.add(model.scene), options);
  if (!fitted) return null;
  model.scene.traverse((node) => {
    node.castShadow = true;
    node.receiveShadow = true;
    // A tool never hides a part from a click.
    node.raycast = () => {};
  });
  return { group, spin: null, arm: null, ...fitted, dispose: () => {} };
}
