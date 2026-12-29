/**
 * The hardware of the nightstand at its real place: two slides in the 12.5 mm on each side of the drawer, every dowel
 * and every screw of 4 × 40 mm. `hardware` in `public/demos/nightstand/assembly.json` is the output of this file for
 * `CLASSCAD_NIGHTSTAND`; a test keeps them equal.
 */

import { Euler, Vector3 } from 'three';
import type { HardwareItem, HardwareKind, Vec3 } from '../model/assemblySchema';
import type { NightstandJoints } from './nightstandTimeline';

const SIDES = [{ id: 'left', x: -1 }, { id: 'right', x: 1 }] as const;
const SHELF_Y = 0.327;
/** The inner face of a side of the carcass. */
const FLANK_X = 0.192;
/** The rails end 2 mm behind the drawer front. */
const SLIDE_Z = 0.01;
/** A dowel of 40 mm is 12 mm in the face of a panel and 28 mm in the edge of the other: its middle is 8 mm from the joint. */
const FROM_JOINT = 0.008;

/** Every screw is countersunk this deep: neither its head nor its tip is seen on a face of the wood. */
const SUNK = 0.002;

/** Turns +Y, the way a screw comes out, to the outside of a face. */
const OUT = { left: [0, 0, 90], right: [0, 0, -90], back: [-90, 0, 0], front: [90, 0, 0] } as const satisfies Record<string, Vec3>;

const round = (value: number) => Number(value.toFixed(5)) + 0;

export function nightstandHardware({ drawerSideY, dowelZ, shelf, front, backScrews }: NightstandJoints): HardwareItem[] {
  const items: HardwareItem[] = [];
  const add = (kind: HardwareKind, id: string, name: string, at: Vec3, step: number, attachToPartId: string, more: Partial<HardwareItem> = {}) =>
    items.push({ id, kind, name, positionM: at.map(round) as Vec3, attachToPartId, step, ...more });
  /** The places of screws are on the face they go through. */
  const many = (kind: 'dowel-8x40' | 'wood-screw-4x40', id: string, name: string, places: Vec3[], step: number, attachToPartId: string, rotationDeg?: Vec3) => {
    const [x, y, z] = (rotationDeg ?? [0, 0, 0]).map((degrees) => (degrees * Math.PI) / 180) as Vec3;
    const sunk = new Vector3(0, kind === 'wood-screw-4x40' ? -SUNK : 0, 0).applyEuler(new Euler(x, y, z));
    places.forEach((at, i) => add(kind, `${id}-${i + 1}`, name, new Vector3(...at).add(sunk).toArray(), step, attachToPartId, rotationDeg && { rotationDeg: [...rotationDeg] }));
  };

  const legs = SIDES.flatMap(({ x }) => [0.135, -0.135].flatMap((z) => [-0.007, 0.007].map((offset): Vec3 => [x * 0.165 + offset, 0.138, z])));
  many('wood-screw-4x40', 'screw-leg', 'Leg screw', legs, 1, 'bottom-panel');

  for (const { id, x } of SIDES) {
    const side = `side-${id}`;
    many('dowel-8x40', `dowel-bottom-${id}`, 'Dowel, under the side', dowelZ.map((z): Vec3 => [x * 0.201, 0.138 + FROM_JOINT, z]), 2, side);
    if (shelf === 'dowels') many('dowel-8x40', `dowel-shelf-${id}`, 'Dowel of the shelf', dowelZ.map((z): Vec3 => [x * (FLANK_X - FROM_JOINT), SHELF_Y, z]), 3, 'mid-shelf', OUT[id]);
    else many('wood-screw-4x40', `screw-shelf-${id}`, 'Shelf screw', [-0.06, 0, 0.06].map((z): Vec3 => [x * 0.21, SHELF_Y, z]), 3, side, OUT[id]);
    many('dowel-8x40', `dowel-top-${id}`, 'Dowel, under the top', dowelZ.map((z): Vec3 => [x * 0.201, 0.502 - FROM_JOINT, z]), 5, 'top-panel');
    many('wood-screw-4x40', `screw-drawer-${id}`, 'Screw of the drawer back', [-0.035, 0.035].map((dy): Vec3 => [x * 0.1795, drawerSideY + dy, -0.1405]), 6, `drawer-${id}`, OUT[id]);
    add('drawer-slide-300', `slide-${id}`, `Drawer slide, ${id}`, [x * FLANK_X, drawerSideY, SLIDE_Z], 6, side, { jointId: 'drawer-slide', ...(x > 0 && { mirrorX: true }) });
    if (front === 'dowels') many('dowel-8x40', `dowel-front-${id}`, 'Dowel of the drawer front', [-0.04, 0.04].map((dy): Vec3 => [x * 0.172, drawerSideY + dy, 0.162 - FROM_JOINT]), 7, `drawer-${id}`, OUT.front);
  }
  // The back of the built-in nightstand is held by shorter screws, which are not in the kit.
  if (shelf === 'screws') many('wood-screw-4x40', 'screw-back', 'Screw of the back', backScrews.map(([x, y]): Vec3 => [x, y, -0.174]), 4, 'back-panel', OUT.back);
  return items;
}
