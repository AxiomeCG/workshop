/** Finds where a ray goes through a mesh without trying every triangle: thousands of rays are cast to read its walls. */

import { Box3, Triangle, Vector3, type BufferGeometry } from 'three';

export type Crossing = { atM: number; /** It leaves the solid there; else it comes in. */ out: boolean; /** For `normalOf`. */ face: number };

/** Boxes per triangle, about, and the most along one side. */
const FILL = 2;
const MOST_BOXES = 72;
/** Two triangles that share an edge are crossed once. */
const SAME_M = 1e-7;
const NOTHING: Crossing[] = [];
const [side, onSide] = [new Triangle(), new Vector3()];
/** Of the ray under way, by axis: where it starts and its way, then the box it is in, which way it goes, and how far to the next one. */
const [start, steps] = [new Float64Array(3), new Float64Array(3)];
const [place, ahead, perBox, next] = [new Int32Array(3), new Int32Array(3), new Float64Array(3), new Float64Array(3)];

export class RayGrid {
  private readonly low: Float64Array;
  private readonly high: Float64Array;
  /** Of all its faces. */
  readonly areaM2: number;
  private readonly corners: Float64Array;
  private readonly sizeM: number;
  private readonly count: [number, number, number];
  /** The triangles of box `i` are `items[starts[i]…starts[i + 1]]`. */
  private readonly starts: Int32Array;
  private readonly items: Int32Array;
  /** The last ray that tried each triangle, which may be in several boxes. */
  private readonly tried: Int32Array;
  private ray = 0;

  constructor(geometry: BufferGeometry) {
    const position = geometry.getAttribute('position');
    const index = geometry.getIndex();
    const total = index ? index.count : position.count;
    this.corners = new Float64Array(total * 3);
    const [box, corner] = [new Box3(), new Vector3()];
    for (let i = 0; i < total; i++) {
      box.expandByPoint(corner.fromBufferAttribute(position, index ? index.getX(i) : i));
      [this.corners[i * 3], this.corners[i * 3 + 1], this.corners[i * 3 + 2]] = [corner.x, corner.y, corner.z];
    }
    const triangles = total / 3;
    // So that a ray along a face is still inside.
    box.expandByScalar(1e-6);
    [this.low, this.high] = [Float64Array.from(box.min.toArray()), Float64Array.from(box.max.toArray())];
    const size = box.getSize(new Vector3());
    this.sizeM = Math.max(Math.cbrt((size.x * size.y * size.z) / Math.max(1, triangles * FILL)), Math.max(size.x, size.y, size.z) / MOST_BOXES);
    this.count = size.toArray().map((side) => Math.max(1, Math.ceil(side / this.sizeM))) as [number, number, number];

    const [nx, ny, nz] = this.count;
    this.starts = new Int32Array(nx * ny * nz + 1);
    const spans = new Int32Array(triangles * 6);
    const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
    let areaM2 = 0;
    for (let t = 0; t < triangles; t++) {
      a.fromArray(this.corners, t * 9);
      areaM2 += b.fromArray(this.corners, t * 9 + 3).sub(a).cross(c.fromArray(this.corners, t * 9 + 6).sub(a)).length() / 2;
      for (let axis = 0; axis < 3; axis++) {
        const [a, b, c] = [this.corners[t * 9 + axis]!, this.corners[t * 9 + 3 + axis]!, this.corners[t * 9 + 6 + axis]!];
        spans[t * 6 + axis] = this.boxAt(Math.min(a, b, c), axis);
        spans[t * 6 + 3 + axis] = this.boxAt(Math.max(a, b, c), axis);
      }
    }
    this.areaM2 = areaM2;
    const each = (t: number, visit: (box: number) => void) => {
      for (let z = spans[t * 6 + 2]!; z <= spans[t * 6 + 5]!; z++)
        for (let y = spans[t * 6 + 1]!; y <= spans[t * 6 + 4]!; y++) for (let x = spans[t * 6]!; x <= spans[t * 6 + 3]!; x++) visit(x + nx * (y + ny * z));
    };
    for (let t = 0; t < triangles; t++) each(t, (box) => void this.starts[box + 1]!++);
    for (let i = 1; i < this.starts.length; i++) this.starts[i]! += this.starts[i - 1]!;
    this.items = new Int32Array(this.starts.at(-1)!);
    const filled = this.starts.slice();
    for (let t = 0; t < triangles; t++) each(t, (box) => void (this.items[filled[box]!++] = t));
    this.tried = new Int32Array(triangles);
  }

  private boxAt(value: number, axis: number): number {
    return Math.min(this.count[axis]! - 1, Math.max(0, Math.floor((value - this.low[axis]!) / this.sizeM)));
  }

  /** The faces a ray goes through up to `farM`, the nearest first; with `first`, only that one. `way` is one unit long. */
  crossings(from: Vector3, way: Vector3, farM: number, first = false): Crossing[] {
    // A model has many parts, and a ray misses most of them.
    let [near, far] = [0, farM];
    start[0] = from.x;
    start[1] = from.y;
    start[2] = from.z;
    steps[0] = way.x;
    steps[1] = way.y;
    steps[2] = way.z;
    for (let axis = 0; axis < 3; axis++) {
      const at = start[axis]!;
      const step = steps[axis]!;
      const low = this.low[axis]!;
      const high = this.high[axis]!;
      if (Math.abs(step) < 1e-12) {
        if (at < low || at > high) return NOTHING;
        continue;
      }
      const one = (low - at) / step;
      const other = (high - at) / step;
      near = Math.max(near, Math.min(one, other));
      far = Math.min(far, Math.max(one, other));
      if (near > far) return NOTHING;
    }

    const found: Crossing[] = [];
    this.ray++;
    for (let axis = 0; axis < 3; axis++) {
      const at = start[axis]!;
      const step = steps[axis]!;
      const box = this.boxAt(at + step * near, axis);
      place[axis] = box;
      ahead[axis] = Math.sign(step);
      perBox[axis] = step === 0 ? Infinity : this.sizeM / Math.abs(step);
      next[axis] = step === 0 ? Infinity : (this.low[axis]! + (box + (step > 0 ? 1 : 0)) * this.sizeM - at) / step;
    }
    const [nx, ny] = this.count;
    for (;;) {
      const box = place[0]! + nx * (place[1]! + ny * place[2]!);
      for (let i = this.starts[box]!; i < this.starts[box + 1]!; i++) this.cross(this.items[i]!, from, way, farM, found);
      const axis = next[0]! < next[1]! ? (next[0]! < next[2]! ? 0 : 2) : next[1]! < next[2]! ? 1 : 2;
      // What was found in this box is before anything of the next ones.
      if (next[axis]! > far || (first && found.some(({ atM }) => atM <= next[axis]!))) break;
      place[axis]! += ahead[axis]!;
      if (place[axis]! < 0 || place[axis]! >= this.count[axis]!) break;
      next[axis]! += perBox[axis]!;
    }
    if (found.length < 2) return found;
    found.sort((a, b) => a.atM - b.atM);
    const once = found.filter(({ atM, out }, i) => i === 0 || atM - found[i - 1]!.atM > SAME_M || out !== found[i - 1]!.out);
    return first ? once.slice(0, 1) : once;
  }

  /** The face that `distance` found. */
  nearest = -1;

  /** How far the surface is from a point, up to `withinM`: beyond it, `Infinity`. The nearest point of it goes to `to`. */
  distance(from: Vector3, withinM: number, to?: Vector3): number {
    let best = withinM;
    let found = false;
    start[0] = from.x;
    start[1] = from.y;
    start[2] = from.z;
    this.ray++;
    const [nx, ny] = this.count;
    // One ring of boxes after the other, until what is left is farther than what was found.
    for (let ring = 0; ; ring++) {
      if ((ring - 1) * this.sizeM > best) break;
      let any = false;
      for (let axis = 0; axis < 3; axis++) place[axis] = Math.floor((start[axis]! - this.low[axis]!) / this.sizeM);
      for (let z = Math.max(0, place[2]! - ring); z <= Math.min(this.count[2] - 1, place[2]! + ring); z++) {
        for (let y = Math.max(0, place[1]! - ring); y <= Math.min(ny - 1, place[1]! + ring); y++) {
          const whole = Math.abs(z - place[2]!) === ring || Math.abs(y - place[1]!) === ring;
          for (let x = place[0]! - ring; x <= place[0]! + ring; x += whole ? 1 : Math.max(1, 2 * ring)) {
            if (x < 0 || x >= nx) continue;
            any = true;
            const box = x + nx * (y + ny * z);
            for (let i = this.starts[box]!; i < this.starts[box + 1]!; i++) {
              const t = this.items[i]!;
              if (this.tried[t] === this.ray) continue;
              this.tried[t] = this.ray;
              side.a.fromArray(this.corners, t * 9);
              side.b.fromArray(this.corners, t * 9 + 3);
              side.c.fromArray(this.corners, t * 9 + 6);
              const atM = side.closestPointToPoint(from, onSide).distanceTo(from);
              if (atM >= best) continue;
              best = atM;
              found = true;
              this.nearest = t;
              to?.copy(onSide);
            }
          }
        }
      }
      // All of the grid is behind.
      if (!any && [0, 1, 2].every((axis) => place[axis]! - ring < 0 && place[axis]! + ring >= this.count[axis]!)) break;
    }
    return found ? best : Infinity;
  }

  /** How far one face is from a point. */
  distanceTo(face: number, from: Vector3): number {
    side.a.fromArray(this.corners, face * 9);
    side.b.fromArray(this.corners, face * 9 + 3);
    side.c.fromArray(this.corners, face * 9 + 6);
    return side.closestPointToPoint(from, onSide).distanceTo(from);
  }

  /** Möller and Trumbore. */
  private cross(triangle: number, from: Vector3, way: Vector3, farM: number, found: Crossing[]): void {
    if (this.tried[triangle] === this.ray) return;
    this.tried[triangle] = this.ray;
    const c = this.corners;
    const i = triangle * 9;
    // This runs millions of times: numbers one by one are faster than a few of them in a list.
    const ax = c[i]!;
    const ay = c[i + 1]!;
    const az = c[i + 2]!;
    const ux = c[i + 3]! - ax;
    const uy = c[i + 4]! - ay;
    const uz = c[i + 5]! - az;
    const vx = c[i + 6]! - ax;
    const vy = c[i + 7]! - ay;
    const vz = c[i + 8]! - az;
    const dx = way.x;
    const dy = way.y;
    const dz = way.z;
    const px = dy * vz - dz * vy;
    const py = dz * vx - dx * vz;
    const pz = dx * vy - dy * vx;
    // Below 0, the ray goes the way the face looks: it comes out.
    const facing = ux * px + uy * py + uz * pz;
    if (Math.abs(facing) < 1e-18) return;
    const sx = from.x - ax;
    const sy = from.y - ay;
    const sz = from.z - az;
    const u = (sx * px + sy * py + sz * pz) / facing;
    if (u < -1e-9 || u > 1 + 1e-9) return;
    const qx = sy * uz - sz * uy;
    const qy = sz * ux - sx * uz;
    const qz = sx * uy - sy * ux;
    const v = (dx * qx + dy * qy + dz * qz) / facing;
    if (v < -1e-9 || u + v > 1 + 1e-9) return;
    const atM = (vx * qx + vy * qy + vz * qz) / facing;
    if (atM > 0 && atM <= farM) found.push({ atM, out: facing < 0, face: triangle });
  }

  /** Points that are spread evenly over all its faces, one for each `eachM2`, with the face they are on. The same vector each time. */
  *pointsOn(eachM2: number): Generator<{ at: Vector3; face: number }, void, void> {
    const [at, a, b, c] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
    let [left, count] = [eachM2 / 2, 0];
    for (let face = 0; face < this.tried.length; face++) {
      a.fromArray(this.corners, face * 9);
      b.fromArray(this.corners, face * 9 + 3).sub(a);
      c.fromArray(this.corners, face * 9 + 6).sub(a);
      for (left -= at.copy(b).cross(c).length() / 2; left < 0; left += eachM2) {
        count++;
        let [u, v] = [(count * 0.7548776662) % 1, (count * 0.569840291) % 1];
        if (u + v > 1) [u, v] = [1 - u, 1 - v];
        yield { at: at.copy(a).addScaledVector(b, u).addScaledVector(c, v), face };
      }
    }
  }

  /** The way a face looks, out of the solid. */
  normalOf(face: number, to: Vector3): Vector3 {
    const [a, b, c] = [0, 3, 6].map((corner) => new Vector3().fromArray(this.corners, face * 9 + corner)) as [Vector3, Vector3, Vector3];
    return to.copy(b).sub(a).cross(c.sub(a)).normalize();
  }
}
