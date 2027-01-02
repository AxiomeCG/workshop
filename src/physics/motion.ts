/** How things go, and the sums of what makes them go. */

import type { Body, Vec } from 'box3d-wasm/standard';
import { Quaternion, Vector3 } from 'three';

export const RAD = Math.PI / 180;
export const vec = ({ x, y, z }: Vec): Vec => ({ x, y, z });
export const AXES = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)] as const;

export type Place = { at: Vector3; turn: Quaternion };
/** How fast the middle of something goes, and how fast it turns; or how far; or the knock that makes it. */
export type Motion = { go: Vector3; spin: Vector3 };

export const placeOf = (body: Body): Place => {
  const [{ x, y, z }, { x: i, y: j, z: k, w }] = [body.getPosition(), body.getRotation()];
  return { at: new Vector3(x, y, z), turn: new Quaternion(i, j, k, w) };
};
export const motionOf = (body: Body): Motion => ({ go: new Vector3().copy(body.getLinearVelocity()), spin: new Vector3().copy(body.getAngularVelocity()) });
/** The turn about a direction, by its length. */
export const turnBy = (spin: Vector3): Quaternion => new Quaternion().setFromAxisAngle(spin.clone().normalize(), spin.length());
/** What turns one into the other: about its direction, by its length. */
export const turnBetween = (from: Quaternion, to: Quaternion): Vector3 => {
  const { x, y, z, w } = to.clone().multiply(from.clone().invert());
  const half = new Vector3(x, y, z).multiplyScalar(w < 0 ? -1 : 1);
  const sine = half.length();
  return sine < 1e-9 ? half.multiplyScalar(2) : half.multiplyScalar((2 * Math.atan2(sine, Math.abs(w))) / sine);
};

export const NONE: Motion = { go: new Vector3(), spin: new Vector3() };
export const sum = (...all: (readonly [Motion, number])[]): Motion => {
  const result: Motion = { go: new Vector3(), spin: new Vector3() };
  for (const [{ go, spin }, by] of all) {
    result.go.addScaledVector(go, by);
    result.spin.addScaledVector(spin, by);
  }
  return result;
};
export const same = (a: Motion, b: Motion) => a.go.equals(b.go) && a.spin.equals(b.spin);
export const dot = (a: Motion, b: Motion) => a.go.dot(b.go) + a.spin.dot(b.spin);
/** How a point goes that is this far from the middle of what goes so. */
export const at = ({ go, spin }: Motion, arm: Vector3): Motion => ({ go: spin.clone().cross(arm).add(go), spin });

/** Which ones belong together, out of pairs that do. */
export function together<T>(all: readonly T[], pairs: readonly (readonly [T, T])[]): Map<T, Set<T>> {
  const sets = new Map(all.map((one) => [one, new Set([one])]));
  for (const [a, b] of pairs) {
    const both = new Set([...sets.get(a)!, ...sets.get(b)!]);
    for (const one of both) sets.set(one, both);
  }
  return sets;
}

export const plus = (a: Float64Array, b: Float64Array, by = 1) => a.map((one, i) => one + b[i]! * by);
export const product = (a: Float64Array, b: Float64Array) => a.reduce((all, one, i) => all + one * b[i]!, 0);
/** The product of two matrices, row by row. `inner`: the columns of the first, and the rows of the second. */
export function times(a: Float64Array, b: Float64Array, inner: number): Float64Array {
  if (inner === 0) return new Float64Array(0);
  const [rows, columns] = [a.length / inner, b.length / inner];
  const result = new Float64Array(rows * columns);
  for (let i = 0; i < rows; i++) {
    for (let k = 0; k < inner; k++) {
      const by = a[i * inner + k]!;
      if (by !== 0) for (let j = 0; j < columns; j++) result[i * columns + j]! += by * b[k * columns + j]!;
    }
  }
  return result;
}
export const transposed = (matrix: Float64Array, rows: number, columns: number) => Float64Array.from(matrix, (_, k) => matrix[(k % rows) * columns + Math.floor(k / rows)]!);

/** Pushes that hold the same thing share it, each of them giving way by this much. */
const SHARES = 1e-11;
/**
 * How hard each of some pushes is when all act at once: as hard as it takes to get what it wants, or all that it may give. `gets`:
 * how much each one gets for 1 of each other one. As long as one is wrong, the first of them changes sides, from what it is now to
 * all that it may give or back: with such a matrix, that comes to an end. Null when it takes too long.
 */
export function balanced(gets: Float64Array, wants: Float64Array, least: Float64Array, most: Float64Array, from: Float64Array): Float64Array | null {
  const count = wants.length;
  // All on one scale, for what is light and what is heavy.
  const unit = wants.map((_, i) => 1 / Math.sqrt(gets[i * count + i]!));
  const even = gets.map((one, k) => one * unit[Math.floor(k / count)]! * unit[k % count]! + (k % (count + 1) === 0 ? SHARES : 0));
  const [low, high] = [least, most].map((end) => end.map((one, i) => one / unit[i]!)) as [Float64Array, Float64Array];
  const by = from.map((one, i) => one / unit[i]!);
  const side = Array.from(by, (one, i) => (one <= low[i]! ? -1 : one >= high[i]! ? 1 : 0));
  const lacks = (i: number) => by.reduce((all, one, k) => all - even[i * count + k]! * one, wants[i]! * unit[i]!);
  for (let turn = 0; turn < 100 * count; turn++) {
    const free = side.flatMap((one, i) => (one === 0 ? [i] : []));
    side.forEach((one, i) => (by[i] = one === 0 ? 0 : one < 0 ? low[i]! : high[i]!));
    const back = inverse(Float64Array.from({ length: free.length ** 2 }, (_, k) => even[free[Math.floor(k / free.length)]! * count + free[k % free.length]!]!), free.length);
    // Once more and again, for the last digits.
    for (let again = 0; again < 3; again++) times(back, Float64Array.from(free, lacks), free.length).forEach((more, k) => (by[free[k]!]! += more));
    const digits = 1e-11 * by.reduce((all, one) => Math.max(all, Math.abs(one)), 0);
    const over = (i: number) => (side[i] === 0 ? Math.max(low[i]! - by[i]!, by[i]! - high[i]!) : -side[i]! * lacks(i));
    const wrong = side.findIndex((_, i) => over(i) > 1e-9 * unit[i]! + digits);
    if (wrong < 0) return by.map((one, i) => (side[i] === 0 ? Math.min(most[i]!, Math.max(least[i]!, one * unit[i]!)) : side[i]! < 0 ? least[i]! : most[i]!));
    side[wrong] = side[wrong] !== 0 ? 0 : by[wrong]! < low[wrong]! ? -1 : 1;
  }
  return null;
}

/** Of a symmetric matrix that is positive: no row needs to change its place. */
export function inverse(matrix: Float64Array, count: number): Float64Array {
  const left = Float64Array.from(matrix);
  const right = Float64Array.from(matrix, (_, k) => (Math.floor(k / count) === k % count ? 1 : 0));
  for (let pivot = 0; pivot < count; pivot++) {
    const by = 1 / left[pivot * count + pivot]!;
    for (let k = 0; k < count; k++) {
      left[pivot * count + k]! *= by;
      right[pivot * count + k]! *= by;
    }
    for (let row = 0; row < count; row++) {
      const over = left[row * count + pivot]!;
      if (row === pivot || over === 0) continue;
      for (let k = 0; k < count; k++) {
        left[row * count + k]! -= over * left[pivot * count + k]!;
        right[row * count + k]! -= over * right[pivot * count + k]!;
      }
    }
  }
  return right;
}
