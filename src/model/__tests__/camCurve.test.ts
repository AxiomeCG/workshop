// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { camCurve } from '../camCurve';
import type { Cam } from '../sceneFile';

const ANGLES = Array.from({ length: 3600 }, (_, i) => i / 10);

describe('the curve of a cam', () => {
  // It rests, goes up at once, rests again, and comes down in two parts.
  const cam: Cam = [[0, 0], [90, 0], [100, 0.01], [200, 0.01], [250, 0.004], [300, 0]];

  it('goes through its points, and is the same after each turn', () => {
    const curve = camCurve(cam);
    for (const [degrees, value] of cam) for (const turns of [-2, 0, 3]) expect(curve.at(degrees + 360 * turns)).toBeCloseTo(value, 12);
    // With or without the point that closes it.
    const closed = camCurve([...cam, [360, 0]]);
    for (const angle of ANGLES) expect(closed.at(angle)).toBe(curve.at(angle));
  });

  it('never goes over or under the points it runs between: what rests stays still', () => {
    const curve = camCurve(cam);
    for (const angle of ANGLES) {
      const next = cam.findIndex(([degrees]) => degrees > angle);
      const [low, high] = [cam[(next === -1 ? cam.length : next) - 1]![1], next === -1 ? 0 : cam[next]![1]].sort((a, b) => a - b) as [number, number];
      expect(curve.at(angle)).toBeGreaterThanOrEqual(low - 1e-15);
      expect(curve.at(angle)).toBeLessThanOrEqual(high + 1e-15);
    }
    for (const angle of [10, 45, 89, 150, 330]) expect(curve.slope(angle)).toBe(0);
  });

  it('has no corner, and its slope is that of the curve', () => {
    const curve = camCurve(cam);
    for (const angle of ANGLES) {
      const step = 1e-4;
      expect(curve.slope(angle)).toBeCloseTo((curve.at(angle + step) - curve.at(angle - step)) / (2 * step), 6);
      expect(Math.abs(curve.slope(angle + 1e-6) - curve.slope(angle - 1e-6))).toBeLessThan(1e-8);
    }
  });

  it('is as near to a round cam as its points allow: 0.1 % of its height with 36', () => {
    const round = (degrees: number) => 0.01 * (1 - Math.cos((degrees * Math.PI) / 180));
    const curve = camCurve(Array.from({ length: 36 }, (_, i) => [i * 10, round(i * 10)]));
    expect(Math.max(...ANGLES.map((angle) => Math.abs(curve.at(angle) - round(angle))))).toBeLessThan(2e-5);
  });
});
