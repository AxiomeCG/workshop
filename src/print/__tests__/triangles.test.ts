// @vitest-environment node
/** How far apart two triangles are: each answer is proven by two points on them and a plane between them, and not by the same formula again. */
import { BufferGeometry, Float32BufferAttribute, TorusKnotGeometry, Triangle, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { solidOf } from '../solid';
import { eachNear, nearestOf, soupOf, soupOfOne } from '../triangles';
import { chanceOf, type Chance } from './randomPairs';
import { done } from './shapes';

type Corners = [Vector3, Vector3, Vector3];
const pointIn = (chance: Chance, size: number) => new Vector3(chance() - 0.5, chance() - 0.5, chance() - 0.5).multiplyScalar(size);
const any = (chance: Chance, size: number): Corners => [pointIn(chance, size), pointIn(chance, size), pointIn(chance, size)];

/** In one plane, with an edge along one of the other, with a corner right on it, long and thin, or any way. */
function pairOf(chance: Chance): [Corners, Corners] {
  const one = any(chance, 4);
  const [a, b, c] = one;
  const along = (s: number, t: number) => a.clone().addScaledVector(b.clone().sub(a), s).addScaledVector(c.clone().sub(a), t);
  const off = b.clone().sub(a).cross(c.clone().sub(a)).normalize().multiplyScalar(chance() * 0.3);
  const which = Math.floor(chance() * 6);
  if (which === 0) return [one, [along(1.2 + chance(), 0), along(1.5, chance()), along(2, 2)]];
  if (which === 1) return [one, [a.clone().add(off), b.clone().add(off), pointIn(chance, 6)]];
  if (which === 2) return [one, [along(chance() / 2, chance() / 2), pointIn(chance, 6), pointIn(chance, 6)]];
  if (which === 3) return [one, [along(0.3, 0.3).add(off), along(1.3, 0.2).add(off), along(0.1, 1.4).add(off)]];
  if (which === 4) return [any(chance, 30), [a, a.clone().add(pointIn(chance, 0.05)), a.clone().add(pointIn(chance, 30))]];
  return [one, any(chance, 4)];
}
const isOn = (corners: Corners, at: Vector3): boolean => new Triangle(...corners).closestPointToPoint(at, new Vector3()).distanceTo(at) < 1e-6;
/** An edge of one that goes from one side of the other to its other side, within it. */
const isThrough = (one: Corners, other: Corners): boolean => {
  const volume = (a: Vector3, b: Vector3, c: Vector3, d: Vector3) => b.clone().sub(a).cross(c.clone().sub(a)).dot(d.clone().sub(a));
  return [[one, other], [other, one]].some(([from, to]) =>
    from!.some((p, i) => {
      const q = from![(i + 1) % 3]!;
      const [a, b, c] = to as Corners;
      const sides = [volume(p, q, a, b), volume(p, q, b, c), volume(p, q, c, a)];
      return volume(a, b, c, p) * volume(a, b, c, q) <= 1e-9 && (sides.every((side) => side >= -1e-9) || sides.every((side) => side <= 1e-9));
    }),
  );
};

describe('two triangles', () => {
  it('are as far apart as two points on them, with a plane at each that has all of it on the other side', () => {
    const chance = chanceOf(7);
    let [apart, through] = [0, 0];
    for (let n = 0; n < 4000; n++) {
      const [one, other] = pairOf(chance);
      const { mm, ends: [on, off] } = nearestOf([soupOfOne(one, 0), soupOfOne(other, 0)], Infinity)!;
      if (mm === 0) {
        expect([n, isThrough(one, other)]).toEqual([n, true]);
        through++;
        continue;
      }
      expect([n, isOn(one, on), isOn(other, off), Math.abs(on.distanceTo(off) - mm) < 1e-9]).toEqual([n, true, true, true]);
      const way = off.clone().sub(on).divideScalar(mm);
      const gap = Math.min(...other.map((at) => at.dot(way))) - Math.max(...one.map((at) => at.dot(way)));
      expect([n, mm - gap < 2e-5]).toEqual([n, true]);
      apart++;
    }
    expect(apart).toBeGreaterThan(2000);
    expect(through).toBeGreaterThan(200);
  });
});

describe('two parts of many triangles', () => {
  const knot = (p: number, q: number, x: number) => new TorusKnotGeometry(8, 1.2, 120, 7, p, q).translate(x, 0, 0).scale(0.001, 0.001, 0.001);

  it('have the same triangles near each other as one by one, and none is left out', () => {
    for (const by of [new Vector3(), new Vector3(0.4, -1.1, 0.3)]) {
      const soups = [done(soupOf(done(solidOf(knot(2, 3, 0))))), done(soupOf(done(solidOf(knot(3, 4, 5)))))] as const;
      const [own, others] = soups.map(({ corners }) => Array.from({ length: corners.length / 9 }, (_, i) => soupOfOne([0, 3, 6].map((k) => new Vector3().fromArray(corners, i * 9 + k)) as Corners, i)));
      let nearest = Infinity;
      let count = 0;
      for (const a of own!) {
        for (const b of others!) {
          const near = nearestOf([a, b], 0.9, { by });
          if (!near) continue;
          count++;
          nearest = Math.min(nearest, near.mm);
        }
      }
      let found = 0;
      done(eachNear(soups, by, 0.9, () => void found++));
      expect(count).toBeGreaterThan(100);
      expect([found, nearestOf(soups, Infinity, { by })!.mm]).toEqual([count, nearest]);
    }
  });

  it('may have a face that is flat to a line', () => {
    const flat = new BufferGeometry().setAttribute('position', new Float32BufferAttribute([0, 0, 0, 0.001, 0, 0, 0.002, 0, 0], 3));
    const near = nearestOf([done(soupOf(done(solidOf(flat)))), soupOfOne([new Vector3(1, 0.5, -1), new Vector3(1, 0.5, 1), new Vector3(3, 2, 0)], 0)], 3);
    expect(near?.mm).toBeCloseTo(0.5, 6);
  });
});
