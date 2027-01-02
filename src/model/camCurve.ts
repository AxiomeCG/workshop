/** The way of a cam, as a curve through its points that comes back after each turn. */

import type { Cam } from './sceneFile';

export type Curve = { /** Where the follower is for an angle of what it follows, in the units of the points. */ at(degrees: number): number; /** How much farther for each degree. */ slope(degrees: number): number };

/**
 * It is smooth, and never goes over or under the two points it runs between: what rests between two equal points stays still. Those
 * are the cubic pieces of Fritsch and Carlson, with the slopes of Butland.
 */
export function camCurve(cam: Cam): Curve {
  const points = cam.at(-1)![0] === 360 ? cam.slice(0, -1) : cam;
  const count = points.length;
  const width = points.map(([from], i) => (i + 1 < count ? points[i + 1]![0] : 360) - from);
  const rise = points.map(([, low], i) => (points[(i + 1) % count]![1] - low) / width[i]!);
  const slopes = points.map((_, i) => {
    const before = (i + count - 1) % count;
    const [a, b] = [rise[before]!, rise[i]!];
    if (a * b <= 0) return 0;
    const [first, second] = [2 * width[i]! + width[before]!, width[i]! + 2 * width[before]!];
    return (first + second) / (first / a + second / b);
  });
  /** The piece that holds an angle, and how far into it. */
  const find = (degrees: number): [number, number] => {
    const angle = degrees - 360 * Math.floor(degrees / 360);
    let [low, high] = [0, count - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (points[middle]![0] <= angle) low = middle;
      else high = middle - 1;
    }
    return [low, (angle - points[low]![0]) / width[low]!];
  };
  return {
    at(degrees) {
      const [i, t] = find(degrees);
      const [low, high] = [points[i]![1], points[(i + 1) % count]![1]];
      const [out, into] = [slopes[i]! * width[i]!, slopes[(i + 1) % count]! * width[i]!];
      return low + t * (out + t * (3 * (high - low) - 2 * out - into + t * (2 * (low - high) + out + into)));
    },
    slope(degrees) {
      const [i, t] = find(degrees);
      const [low, high] = [points[i]![1], points[(i + 1) % count]![1]];
      const [out, into] = [slopes[i]! * width[i]!, slopes[(i + 1) % count]! * width[i]!];
      return (out + t * (2 * (3 * (high - low) - 2 * out - into) + t * 3 * (2 * (low - high) + out + into))) / width[i]!;
    },
  };
}
