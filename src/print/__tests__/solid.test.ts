// @vitest-environment node
import { BufferGeometry, Float32BufferAttribute, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { crossedBy, hullOf, isInside, layDown, longest, narrowest, prepare, sectionsAt, solidOf, type Corner, type Solid } from '../solid';
import { box, done, holed, insideOut, pin, together, without } from './shapes';

const read = (geometry: BufferGeometry): Solid => {
  const solid = done(solidOf(geometry));
  done(prepare(solid));
  return solid;
};
const lying = (geometry: BufferGeometry, turn = new Quaternion()) => layDown(read(geometry), turn);

describe('solidOf', () => {
  it('joins the corners of a box, and finds a face on both sides of each edge', () => {
    const solid = read(box(10, 20, 30));
    expect(solid.points.length / 3).toBe(8);
    expect(solid.faces.length / 3).toBe(12);
    expect(solid.openEdges).toBe(0);
    expect(solid.bodies).toHaveLength(1);
    expect(solid.bodies[0]!.volumeMm3).toBeCloseTo(6000, 2);
    expect(solid.bodies[0]!.center.toArray().map((value) => Number(value.toFixed(3)))).toEqual([5, 10, 15]);
  });

  it('joins corners that are 0.0008 mm apart, wherever they are, and not those that are 0.002 mm apart', () => {
    for (let i = 0; i < 40; i++) {
      const x = 0.1 + i * 0.00000037;
      const split = (gapMm: number) =>
        read(new BufferGeometry().setAttribute('position', new Float32BufferAttribute([x, 0, 0, x + 0.01, 0, 0, x, 0.01, 0, x + gapMm / 1000, 0, 0, x, 0.01, 0, x - 0.01, 0, 0], 3))).points.length / 3;
      expect(split(0.0008)).toBe(4);
      expect(split(0.002)).toBe(5);
    }
  });

  it('joins a corner that comes again to the same one, whatever came near it meanwhile', () => {
    // Two loose triangles pass 0.0008 mm from a corner of a closed shape, on both sides of it, each between two of its faces.
    const x = 2e-6;
    const [p, q, r, s] = [[x, x, x], [0.01, 0, 0], [0, 0.01, 0], [0, 0, 0.01]] as const;
    const near = (aside: number) => [x + aside, x, x, x, -0.01, 0, x, 0, -0.01];
    const soup = [...near(8e-7), ...p, ...r, ...q, ...near(-8e-7), ...p, ...q, ...s, ...p, ...s, ...r, ...q, ...r, ...s];
    expect(read(new BufferGeometry().setAttribute('position', new Float32BufferAttribute(soup, 3))).openEdges).toBe(2 * 3);
  });

  it('counts the three edges of a triangle that is not there, and those of one that looks the wrong way', () => {
    expect(read(without(box(10, 10, 10), 4)).openEdges).toBe(3);
    const flipped = box(10, 10, 10).toNonIndexed();
    const position = flipped.getAttribute('position');
    const [a, b] = [0, 1].map((i) => new Vector3().fromBufferAttribute(position, i)) as [Vector3, Vector3];
    position.setXYZ(0, ...b.toArray());
    position.setXYZ(1, ...a.toArray());
    expect(read(flipped).openEdges).toBe(6);
  });

  it('gives a mesh that is inside out a volume under 0', () => {
    expect(read(insideOut(box(10, 10, 10))).bodies[0]!.volumeMm3).toBeCloseTo(-1000, 2);
  });

  it('tells two bodies from one with a hollow in it', () => {
    const two = read(together(box(10, 10, 10), box(5, 5, 5, [20, 0, 0])));
    expect(two.bodies.map(({ volumeMm3, group }) => [Math.round(volumeMm3), group])).toEqual([[1000, 0], [125, 1]]);
    const hollow = read(together(box(10, 10, 10), insideOut(box(4, 4, 4, [3, 3, 3]))));
    expect(hollow.bodies.map(({ volumeMm3, group }) => [Math.round(volumeMm3), group])).toEqual([[1000, 0], [-64, 0]]);
    // It is in nothing: it is no hollow.
    const beside = read(together(box(10, 10, 10), insideOut(box(4, 4, 4, [30, 3, 3]))));
    expect(beside.bodies.map(({ group }) => group)).toEqual([0, -1]);
  });
});

describe('a solid on the plate', () => {
  it('stands at a height of 0 whichever side is down, and knows where each point is in the model', () => {
    const solid = lying(box(10, 20, 30, [100, 50, 0]), new Quaternion().setFromUnitVectors(new Vector3(1, 0, 0), new Vector3(0, -1, 0)));
    expect(solid.box.min.y).toBeCloseTo(0, 6);
    expect(solid.box.max.y).toBeCloseTo(10, 4);
    // What is the lowest was at the far right.
    const at = solid.toModel(new Vector3(solid.box.min.x, 0, solid.box.min.z));
    expect(at.x).toBeCloseTo(110, 3);
  });

  it('is cut at a height into what is solid and what is a hole', () => {
    const [loops] = done(sectionsAt(lying(holed(20, 5, 20, 5)), [2]));
    const areas = loops!.map(({ areaMm2 }) => areaMm2).sort((a, b) => a - b);
    expect(areas).toHaveLength(2);
    // The hole has 64 flats: 32 sin(2π / 64) r².
    expect(areas[0]).toBeCloseTo(-32 * Math.sin(Math.PI / 32) * 25, 2);
    expect(areas[1]).toBeCloseTo(400, 2);
  });

  it('is cut also where its corners are, and not over its top', () => {
    const solid = lying(together(box(10, 5, 10), box(4, 9, 4, [20, 0, 0])));
    const areas = done(sectionsAt(solid, [0, 4.9, 5, 8.9, 9])).map((loops) => loops.map(({ areaMm2 }) => Math.round(areaMm2)).sort((a, b) => a - b));
    expect(areas).toEqual([[16, 100], [16, 100], [16], [16], []]);
  });

  it('has an outline around its section, with its narrowest and its longest way across', () => {
    const [loops] = done(sectionsAt(lying(box(30, 5, 40)), [1]));
    const hull = hullOf(loops!.flatMap(({ corners }) => corners));
    expect(hull).toHaveLength(4);
    expect(narrowest(hull)).toBeCloseTo(30, 4);
    expect(longest(hull).mm).toBeCloseTo(50, 4);
    // Against every side and every corner, tried one by one.
    for (const [w, d] of [[7, 90], [40, 41], [3, 3]]) {
      const round: Corner[] = Array.from({ length: 97 }, (_, i) => [w! * Math.cos((i / 97) * 2 * Math.PI) + 5, d! * Math.sin((i / 97) * 2 * Math.PI) + w! * Math.cos((i / 97) * 2 * Math.PI)]);
      const slanted = hullOf(round);
      const tried = slanted.map(([ax, az], i) => {
        const [bx, bz] = slanted[(i + 1) % slanted.length]!;
        return Math.max(...slanted.map(([x, z]) => Math.abs((bz - az) * (x - ax) - (bx - ax) * (z - az)) / Math.hypot(bx - ax, bz - az)));
      });
      expect(narrowest(slanted)).toBeCloseTo(Math.min(...tried), 9);
    }
  });
});

describe('rays', () => {
  const ray = (geometry: BufferGeometry, from: [number, number, number], way: [number, number, number], far = 100) =>
    crossedBy(read(geometry), new Vector3(...from), new Vector3(...way), far).map(({ fromMm, toMm }) => [fromMm, toMm].map((mm) => Number(mm.toFixed(3))));

  it('say where a part is solid', () => {
    expect(ray(holed(20, 5, 20, 5), [-20, 2, 0.01], [1, 0, 0])).toEqual([[10, 15], [25, 30]]);
    expect(ray(box(10, 10, 10), [5, 5, 5], [1, 0, 0])).toEqual([[0, 5]]);
    expect(ray(box(10, 10, 10), [5, 15, 5], [1, 0, 0])).toEqual([]);
    // Up to there, it meets no face: this is for `isInside`.
    expect(ray(box(10, 10, 10), [5, 5, 5], [1, 0, 0], 2)).toEqual([]);
  });

  it('go through bodies that touch or overlap as through one, also when their sides are level', () => {
    expect(ray(together(box(10, 10, 10), box(10, 10, 10, [10, 0, 0])), [-5, 5, 5], [1, 0, 0])).toEqual([[5, 25]]);
    expect(ray(together(box(20, 10, 10), box(5, 10, 10, [15, 0, 0])), [-5, 5, 5], [1, 0, 0])).toEqual([[5, 25]]);
    expect(ray(together(box(10, 10, 10), insideOut(box(4, 4, 4, [3, 3, 3]))), [-5, 5, 5], [1, 0, 0])).toEqual([[5, 8], [12, 15]]);
  });

  it('say whether a point is in the solid', () => {
    const solid = read(together(box(20, 10, 10), box(5, 10, 10, [15, 0, 0]), pin(2, 30, [40, 0, 0])));
    const inside = (...at: [number, number, number]) => isInside(solid, new Vector3(...at));
    expect([inside(1, 5, 5), inside(16, 5, 5), inside(40, 15, 0), inside(21, 5, 5), inside(37, 15, 0), inside(5, -0.1, 5)]).toEqual([true, true, true, false, false, false]);
  });
});
