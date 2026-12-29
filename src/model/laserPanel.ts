/** The panels of a laser in 3D: flat on the bed as they are cut, and how each one lies there. In meters, Y up. */

import { ExtrudeGeometry, BufferGeometry, Float32BufferAttribute, Matrix4, Path, Quaternion, Shape, Vector2, Vector3 } from 'three';
import type { LaserPartLayout, Part } from './assemblySchema';
import { panelLoops, type Loop, type Point } from './laserCutting';

const MM = 0.001;
const AXES = ['x', 'y', 'z'] as const;
/** Half of a size that comes rounded from the CAD. */
const FIT_MM = 1.5;

const pathOf = <T extends Path>(path: T, loop: Loop): T => path.setFromPoints(loop.map(([x, y]) => new Vector2(x * MM, y * MM))) as T;

/** Outlines in millimeters made as thick as the sheet: x to the right, y towards the front, the upper face at 0. */
export function slabOf(outside: Loop, holes: readonly Loop[], thicknessMm: number): BufferGeometry {
  const shape = pathOf(new Shape(), outside);
  shape.holes.push(...holes.map((hole) => pathOf(new Path(), hole)));
  return new ExtrudeGeometry(shape, { depth: thicknessMm * MM, bevelEnabled: false }).rotateX(Math.PI / 2);
}

/** A panel flat on the bed, its middle at the origin. */
export function panelGeometry(layout: LaserPartLayout, thicknessMm: number): BufferGeometry {
  const [outside, ...holes] = panelLoops(layout);
  return slabOf(outside!, holes, thicknessMm).translate((-layout.wMm / 2) * MM, (thicknessMm / 2) * MM, (-layout.hMm / 2) * MM);
}

/** Every way to turn a box onto itself or onto another side. */
const TURNS: Quaternion[] = [0, 1, 2].flatMap((x) =>
  [1, 2].flatMap((next) => {
    const y = (x + next) % 3;
    return [1, -1].flatMap((sx) =>
      [1, -1].map((sy) => {
        const [ax, ay] = [new Vector3().setComponent(x, sx), new Vector3().setComponent(y, sy)];
        return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(ax, ay, new Vector3().crossVectors(ax, ay)));
      }),
    );
  }),
);

/**
 * Turns a part from its place in the model to how it lies on the bed: its thickness upright, its sides as the layout has
 * them, and turned as little as possible. So a lid is engraved on its upper face, and is read as it lies.
 */
export function laidOnBed({ dimensionsMm }: Pick<Part, 'dimensionsMm'>, { wMm, hMm }: Pick<LaserPartLayout, 'wMm' | 'hMm'>): Quaternion {
  const size = AXES.map((axis) => dimensionsMm[axis]);
  const thin = size.indexOf(Math.min(...size));
  const fits = TURNS.filter((turn) => {
    const [w, up, h] = new Vector3(...size).applyQuaternion(turn).toArray().map(Math.abs) as [number, number, number];
    return Math.abs(w - wMm) < FIT_MM && Math.abs(h - hMm) < FIT_MM && Math.abs(up - size[thin]!) < FIT_MM;
  });
  // The outer face of a panel that is not turned over, if both are as good.
  const cost = (turn: Quaternion) => 2 * Math.acos(Math.min(1, Math.abs(turn.w))) - 0.001 * new Vector3().setComponent(thin, 1).applyQuaternion(turn).y;
  const [best] = fits.sort((a, b) => cost(a) - cost(b));
  return best?.clone() ?? new Quaternion();
}

/** The strokes of the beam as flat ribbons, six corners each, so that the first ones can be drawn alone. The face they lie on is at 0. */
export function ribbonGeometry(strokes: readonly { from: Point; to: Point }[], widthMm: number): BufferGeometry {
  const positions: number[] = [];
  const half = (widthMm / 2) * MM;
  for (const { from, to } of strokes) {
    const [ax, az, bx, bz] = [from[0] * MM, from[1] * MM, to[0] * MM, to[1] * MM];
    const length = Math.hypot(bx - ax, bz - az);
    // A point has no direction: it is a square.
    const [ux, uz] = length > 0 ? [((bx - ax) / length) * half, ((bz - az) / length) * half] : [half, 0];
    // Longer by half of its width at both ends, so that corners are closed.
    const [a, b] = [[ax - ux, az - uz], [bx + ux, bz + uz]] as const;
    const corner = ([x, z]: readonly [number, number], side: 1 | -1) => [x - side * uz, 0, z + side * ux];
    positions.push(...corner(a, 1), ...corner(b, 1), ...corner(a, -1), ...corner(a, -1), ...corner(b, 1), ...corner(b, -1));
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(positions.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  return geometry;
}
