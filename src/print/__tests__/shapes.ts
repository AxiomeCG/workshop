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

/** An upright hole through a plate, and what goes in it: the same outline, smaller by `gap` on every side. */
export const regular = (sides: number, toSide: number, [x, y]: Point = [0, 0]): Point[] =>
  Array.from({ length: sides }, (_, i) => {
    const way = ((i + 0.5) / sides) * 2 * Math.PI;
    const out = toSide / Math.cos(Math.PI / sides);
    return [x + out * Math.cos(way), y + out * Math.sin(way)];
  });

/** A profile seen from the front with openings in it, from z = 0 to `depth`. */
export function cutThrough(profile: Point[], openings: Point[][], depth: number, z = 0): BufferGeometry {
  const shape = new Shape(profile.map((point) => new Vector2(...point)));
  for (const opening of openings) shape.holes.push(new Path(opening.map((point) => new Vector2(...point))));
  return new ExtrudeGeometry(shape, { depth, bevelEnabled: false }).translate(0, 0, z).scale(MM, MM, MM);
}
/** Its middle at 0, 0. */
export const square = (w: number, h = w): Point[] => [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];

/** A box of many small faces, its middle at `at`. */
export const fine = (w: number, h: number, d: number, [x, y, z]: [number, number, number], each: number): BufferGeometry => new BoxGeometry(w, h, d, each, each, each).translate(x, y, z).scale(MM, MM, MM);

/** Several bodies in one mesh. */
export const together = (...pieces: BufferGeometry[]): BufferGeometry =>
  mergeGeometries(
    pieces.map((piece) => {
      const plain = piece.index ? piece.toNonIndexed() : piece;
      return new BufferGeometry().setAttribute('position', plain.getAttribute('position'));
    }),
  )!;

/** The same box, with its faces split along their other diagonal. */
export function otherwise(w: number, h: number, d: number): BufferGeometry {
  const mirrored = new BoxGeometry(w, h, d).scale(-1, 1, 1).translate(w / 2, h / 2, d / 2).scale(MM, MM, MM);
  // A mirror turns it inside out.
  return insideOut(mirrored);
}

/**
 * A block of 200 mm² seen from the front, whose outline goes on across itself: a lobe of 50 mm² above it, left of x = 0 and
 * from y = 20 to 30, is inside out. Each edge has its two faces, and there is more of it than of the lobe.
 */
export function crossed(depth: number): BufferGeometry {
  const outline: Point[] = [[0, 0], [20, 0], [-10, 30], [0, 30]];
  const at = (i: number, z: number) => [...outline[i % 4]!, z].map((value) => value * MM);
  const lids = [1, 2].flatMap((i) => [at(0, depth), at(i, depth), at(i + 1, depth), at(0, 0), at(i + 1, 0), at(i, 0)]);
  const sides = [0, 1, 2, 3].flatMap((i) => [at(i, 0), at(i + 1, 0), at(i + 1, depth), at(i, 0), at(i + 1, depth), at(i, depth)]);
  return new BufferGeometry().setAttribute('position', new Float32BufferAttribute([...lids, ...sides].flat(), 3));
}

/** A square bar on its edge in a guide: so far from its two walls, and so far under and over two ribs that go across its edges aslant, drawn aside by so much. */
export function ribbed(wall: number, rib: number, aside = 0): Record<'a' | 'b', { mesh: BufferGeometry; /** What is up while it is printed. */ up: [number, number, number] }> {
  const up: [number, number, number] = [1, 0, 0];
  const out = Math.sqrt(18);
  const [x, y] = [out + wall, out + rib];
  const guide = cutThrough([[-8, -13], [8, -13], [8, 13], [-8, 13]], [[[x, 9], [0, y], [-x, 9], [-x, -9], [0, -y], [x, -9]]], 22, -11);
  const at = guide.getAttribute('position');
  for (let i = 0; i < at.count; i++) if (at.getX(i) === 0) at.setX(i, aside / 1000 + at.getZ(i) * Math.tan((12 * Math.PI) / 180));
  return { a: { mesh: box(6, 6, 30, [-3, -3, -15]).rotateZ(Math.PI / 4), up }, b: { mesh: guide, up } };
}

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
