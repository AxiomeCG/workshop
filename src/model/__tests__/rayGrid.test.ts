// @vitest-environment node
import { BoxGeometry, DoubleSide, Mesh, MeshBasicMaterial, Raycaster, SphereGeometry, TorusKnotGeometry, Vector3, type BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { RayGrid } from '../rayGrid';

/** The same numbers on every run. */
function randoms(seed: number) {
  let state = seed;
  return () => ((state = (state * 48271) % 2147483647) / 2147483647) * 2 - 1;
}

/** Every triangle, by three.js: slow, and right. */
function tried(geometry: BufferGeometry, from: Vector3, way: Vector3) {
  const found = new Raycaster(from, way).intersectObject(new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide })));
  const all = found.map(({ distance, face }) => ({ atM: distance, out: face!.normal.dot(way) > 0 }));
  return all.filter(({ atM, out }, i) => i === 0 || atM - all[i - 1]!.atM > 1e-7 || out !== all[i - 1]!.out);
}

describe('RayGrid', () => {
  it.each([
    ['a ball', new SphereGeometry(0.05, 48, 32)],
    ['a knot, which a ray goes through many times', new TorusKnotGeometry(0.05, 0.012, 160, 16, 3, 5)],
    ['a flat board, without an index', new BoxGeometry(0.4, 0.004, 0.3).toNonIndexed()],
  ])('finds what trying every triangle finds in %s', (_, geometry) => {
    const grid = new RayGrid(geometry);
    const next = randoms(7);
    let crossed = 0;
    for (let i = 0; i < 400; i++) {
      const from = new Vector3(next(), next(), next()).multiplyScalar(i % 2 === 0 ? 0.2 : 0.04);
      const way = new Vector3(next(), next(), next()).multiplyScalar(0.05).sub(from).normalize();
      const right = tried(geometry, from, way);
      const found = grid.crossings(from, way, 10);
      expect(found.map(({ out }) => out)).toEqual(right.map(({ out }) => out));
      found.forEach(({ atM }, n) => expect(Math.abs(atM - right[n]!.atM)).toBeLessThan(1e-6));
      expect(grid.crossings(from, way, 10, true)).toEqual(found.slice(0, 1));
      crossed += found.length;
    }
    expect(crossed).toBeGreaterThan(300);
  });

  it('goes in and out of a box, also along its axes and through its edges, up to where it is asked', () => {
    const grid = new RayGrid(new BoxGeometry(0.1, 0.1, 0.1));
    const through = (from: [number, number, number], way: [number, number, number], farM = 1) =>
      grid.crossings(new Vector3(...from), new Vector3(...way).normalize(), farM).map(({ atM, out }) => [Number(atM.toFixed(6)), out]);
    expect(through([-0.2, 0, 0], [1, 0, 0])).toEqual([[0.15, false], [0.25, true]]);
    expect(through([0, 0, 0], [0, -1, 0])).toEqual([[0.05, true]]);
    expect(through([-0.2, 0, 0], [1, 0, 0], 0.2)).toEqual([[0.15, false]]);
    expect(through([-0.2, 0, 0], [-1, 0, 0])).toEqual([]);
    expect(through([-0.2, 0.2, 0], [1, 0, 0])).toEqual([]);
  });

  it('spreads points evenly over the faces, however large each is', () => {
    const inCube = [0, 0];
    for (const { at } of new RayGrid(new BoxGeometry(0.1, 0.1, 0.1, 1, 9, 1)).pointsOn(1e-5)) {
      expect(Math.max(...at.toArray().map(Math.abs))).toBeCloseTo(0.05, 6);
      inCube[at.y > 0 ? 1 : 0]!++;
    }
    // 0.06 m² in all.
    for (const half of inCube) expect(Math.abs(half / 3000 - 1)).toBeLessThan(0.03);
  });
});
