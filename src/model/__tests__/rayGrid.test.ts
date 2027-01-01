// @vitest-environment node
import { BoxGeometry, DoubleSide, ExtrudeGeometry, Mesh, MeshBasicMaterial, Path, Raycaster, Shape, SphereGeometry, TorusKnotGeometry, Vector2, Vector3, type BufferGeometry } from 'three';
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

  /** A plate with a round hole, made of long thin triangles as a CAD file has them, along no axis. */
  const plate = (sides: number) => {
    const outline = new Shape([new Vector2(-0.05, -0.04), new Vector2(0.05, -0.04), new Vector2(0.05, 0.04), new Vector2(-0.05, 0.04)]);
    outline.holes.push(new Path().setFromPoints(Array.from({ length: sides }, (_, i) => new Vector2(0.03 * Math.sin((i / sides) * 2 * Math.PI), 0.03 * Math.cos((i / sides) * 2 * Math.PI)))));
    return new ExtrudeGeometry(outline, { depth: 0.01, bevelEnabled: false });
  };

  it.each([
    ['a ball', new SphereGeometry(0.05, 48, 32)],
    ['a knot', new TorusKnotGeometry(0.05, 0.012, 160, 16, 3, 5)],
    ['a flat board', new BoxGeometry(0.4, 0.004, 0.3)],
    ['a plate along the axes', plate(600)],
    ['a tilted plate', plate(600).rotateX(0.7).rotateY(0.4)],
  ])('finds the same when a triangle is only in the boxes it goes through: %s', (_, geometry) => {
    const all = new RayGrid(geometry);
    const work = RayGrid.inSteps(geometry);
    let step = work.next();
    while (!step.done) step = work.next();
    const exact = step.value;
    const next = randoms(3);
    let crossed = 0;
    for (let i = 0; i < 1500; i++) {
      const from = new Vector3(next(), next(), next()).multiplyScalar(i % 2 === 0 ? 0.2 : 0.05);
      // Some along an axis, where a ray may run along a face, or between two boxes.
      const way = i % 5 === 0 ? new Vector3().setComponent(i % 3, next() < 0 ? 1 : -1) : new Vector3(next(), next(), next()).multiplyScalar(0.05).sub(from).normalize();
      const seen = ({ atM, out }: { atM: number; out: boolean }) => `${atM.toFixed(9)} ${out}`;
      const found = exact.crossings(from, way, 10).map(seen);
      expect(found).toEqual(all.crossings(from, way, 10).map(seen));
      expect(exact.crossings(from, way, 10, true).map(seen)).toEqual(found.slice(0, 1));
      for (const withinM of [0.002, Infinity]) expect(exact.distance(from, withinM)).toBe(all.distance(from, withinM));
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
