/** A small plate to print once for each plastic, and to measure: one outside, and one hole. */

import { ExtrudeGeometry, Path, Shape, Vector2, type BufferGeometry } from 'three';

export const COUPON_FILE = 'workshop-coupon.stl';
/** As it is drawn. */
export const COUPON_MM = { outside: 20, hole: 10 } as const;
const LONG_MM = 34;
const THICK_MM = 5;
/** The first layers spread: this keeps them away from the jaws of the caliper. */
const CHAMFER_MM = 0.6;
/** At one end, so that there is room for the jaws at the other. */
const HOLE_X_MM = 7;
const SIDES = 96;

/** In meters, as it lies on the plate. */
export function couponGeometry(): BufferGeometry {
  const [x, y] = [LONG_MM / 2, COUPON_MM.outside / 2];
  const shape = new Shape([new Vector2(-x, -y), new Vector2(x, -y), new Vector2(x, y), new Vector2(-x, y)]);
  // Its flats are as far apart as the hole is wide, not its corners.
  const radius = COUPON_MM.hole / 2 / Math.cos(Math.PI / SIDES);
  const hole = new Path();
  hole.setFromPoints(
    Array.from({ length: SIDES }, (_, i) => {
      const way = (i / SIDES) * 2 * Math.PI;
      return new Vector2(HOLE_X_MM + radius * Math.cos(way), -radius * Math.sin(way));
    }),
  );
  shape.holes.push(hole);
  // With a chamfer inside of its outline, it has the right size everywhere in between.
  const bevel = { bevelEnabled: true, bevelThickness: CHAMFER_MM, bevelSize: CHAMFER_MM, bevelOffset: -CHAMFER_MM, bevelSegments: 1 };
  return new ExtrudeGeometry(shape, { depth: THICK_MM - 2 * CHAMFER_MM, ...bevel }).rotateX(-Math.PI / 2).translate(0, CHAMFER_MM, 0).scale(0.001, 0.001, 0.001);
}
