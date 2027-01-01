/** Shapes whose answers are worked out by hand. Sizes in millimeters, Y up; the meshes are in meters, as in a model. */

import { BoxGeometry, BufferGeometry, CylinderGeometry, ExtrudeGeometry, Float32BufferAttribute, Path, Shape, Vector2 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const MM = 0.001;
type Point = [x: number, y: number];

/** Its lowest corner at `at`. */
export const box = (w: number, h: number, d: number, [x, y, z]: [number, number, number] = [0, 0, 0]): BufferGeometry =>
  new BoxGeometry(w, h, d).translate(x + w / 2, y + h / 2, z + d / 2).scale(MM, MM, MM);

/** A profile seen from the front, from z = 0 to `depth`. */
export const extrude = (profile: Point[], depth: number, z = 0): BufferGeometry =>
  new ExtrudeGeometry(new Shape(profile.map((point) => new Vector2(...point))), { depth, bevelEnabled: false }).translate(0, 0, z).scale(MM, MM, MM);

/** Upright, its foot at `at`. With 64 sides, its flats are 0.1 % nearer than its corners. */
export const pin = (radius: number, h: number, [x, y, z]: [number, number, number] = [0, 0, 0], sides = 64): BufferGeometry =>
  new CylinderGeometry(radius, radius, h, sides).translate(x, y + h / 2, z).scale(MM, MM, MM);

/** A plate with an upright round hole through it, in the middle of x = 0, z = 0. */
export function holed(w: number, h: number, d: number, radius: number, y = 0, sides = 64): BufferGeometry {
  const outline = new Shape([new Vector2(-w / 2, -d / 2), new Vector2(w / 2, -d / 2), new Vector2(w / 2, d / 2), new Vector2(-w / 2, d / 2)]);
  const hole = new Path();
  hole.setFromPoints(Array.from({ length: sides }, (_, i) => new Vector2(radius * Math.sin((i / sides) * 2 * Math.PI), radius * Math.cos((i / sides) * 2 * Math.PI))));
  outline.holes.push(hole);
  return new ExtrudeGeometry(outline, { depth: h, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, y, 0).scale(MM, MM, MM);
}

/** Several bodies in one mesh. */
export const together = (...pieces: BufferGeometry[]): BufferGeometry =>
  mergeGeometries(
    pieces.map((piece) => {
      const plain = piece.index ? piece.toNonIndexed() : piece;
      return new BufferGeometry().setAttribute('position', plain.getAttribute('position'));
    }),
  )!;

/** The same mesh without one of its triangles. */
export function without(geometry: BufferGeometry, triangle: number): BufferGeometry {
  const { array } = (geometry.index ? geometry.toNonIndexed() : geometry).getAttribute('position');
  return new BufferGeometry().setAttribute('position', new Float32BufferAttribute([...array].filter((_, i) => Math.floor(i / 9) !== triangle), 3));
}

/** Every face looks the other way. */
export function insideOut(geometry: BufferGeometry): BufferGeometry {
  const plain = (geometry.index ? geometry.toNonIndexed() : geometry).clone();
  const position = plain.getAttribute('position');
  for (let i = 0; i < position.count; i += 3) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    position.setXYZ(i, position.getX(i + 1), position.getY(i + 1), position.getZ(i + 1));
    position.setXYZ(i + 1, x, y, z);
  }
  return plain;
}

/** Runs a piece of long work to its end. */
export function done<T>(work: Generator<void, T, void>): T {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}
