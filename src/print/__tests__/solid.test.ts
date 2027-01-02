// @vitest-environment node
import { BufferGeometry, CylinderGeometry, Float32BufferAttribute, Quaternion, TorusKnotGeometry, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { crossedBy, faultOf, hullOf, isInside, layDown, longest, narrowest, prepare, sectionsAt, solidOf, type Corner, type Solid } from '../solid';
import { box, crossed, done, extrude, fine, holed, insideOut, otherwise, pin, together, without } from './shapes';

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

  it('finds the faces that are there again, in whichever order and from whichever corner they are written', () => {
    const cube = box(16, 16, 16);
    const again = (mesh: BufferGeometry) => read(mesh).again.length;
    expect(again(cube)).toBe(0);
    expect(again(together(cube, cube))).toBe(12);
    // Triangle after triangle, the second time from its next corner.
    const { array } = cube.toNonIndexed().getAttribute('position');
    const soup = Array.from({ length: 12 }, (_, i) => [...array.slice(i * 9, i * 9 + 9)]).flatMap((face) => [...face, ...face.slice(3), ...face.slice(0, 3)]);
    expect(again(new BufferGeometry().setAttribute('position', new Float32BufferAttribute(soup, 3)))).toBe(12);
    // One of them, and the same cube with its faces split otherwise.
    expect(again(together(cube, without(cube, 0)))).toBe(11);
    expect(again(together(cube, otherwise(16, 16, 16)))).toBe(12);
  });

  it('finds a body that is there again with other triangles, by where its faces are', () => {
    const why = (mesh: BufferGeometry) => done(faultOf(read(mesh)));
    const cube = box(16, 16, 16);
    const meshed = (each: number) => fine(16, 16, 16, [8, 8, 8], each);
    for (const twice of [together(cube, meshed(2)), together(meshed(2), cube), together(meshed(3), meshed(2)), together(pin(5, 20, [40, 0, 0]), cube, meshed(5))]) expect(why(twice)).toBe('again');
    // The same with a hollow in each, and a round one whose rings are split.
    const hollow = (each: number) => together(fine(24, 24, 24, [8, 8, 8], each), insideOut(cube));
    expect(why(together(hollow(1), hollow(2)))).toBe('again');
    expect(why(together(pin(5, 20), new CylinderGeometry(5, 5, 20, 64, 3).translate(0, 10, 0).scale(0.001, 0.001, 0.001)))).toBe('again');
    // Once as one, and once as two halves.
    const halves = together(box(8, 16, 16), box(8, 16, 16, [8, 0, 0]));
    for (const twice of [together(halves, meshed(3)), together(meshed(3), halves)]) expect(why(twice)).toBe('again');
    // A hollow is no copy, nor is a body in it, nor two that only have the same box and as much in them, nor what stands in something and ends where that does.
    const wedges = together(extrude([[0, 0], [16, 0], [16, 16]], 16), extrude([[0, 0], [16, 16], [0, 16]], 16));
    for (const once of [meshed(2), hollow(2), together(hollow(2), box(8, 8, 8, [4, 4, 4])), halves, wedges, together(cube, box(16, 16, 16, [0, 0, 4])), together(box(40, 5, 40), box(10, 5, 10, [10, 0, 10]))]) expect(why(once)).toBeNull();
  });

  it('keeps bodies apart that share an edge or a face, each with two faces at every edge of its own', () => {
    // Two boxes on each other, two that only meet along an edge, and one that is in the other with its sides level.
    const pairs = [[box(10, 5, 10), box(10, 5, 5, [0, 5, 0])], [box(10, 10, 10), box(10, 10, 10, [10, 10, 0])], [box(30, 5, 10), box(10, 30, 10)], [box(10, 5, 10), box(10, 5, 10, [0, 5, 0])]] as const;
    for (const pair of pairs) {
      const solid = read(together(...pair));
      expect(solid).toMatchObject({ openEdges: 0, again: [], isCrowded: true });
      expect(solid.bodies.map(({ volumeMm3 }) => Math.round(volumeMm3))).toEqual(pair.map((one) => Math.round(read(one).bodies[0]!.volumeMm3)));
      expect(done(faultOf(solid))).toBeNull();
    }
    expect(read(together(box(10, 10, 10), box(5, 5, 5, [2, 2, 2]))).isCrowded).toBe(false);
  });

  it('says why nobody can know what is in a mesh', () => {
    const why = (mesh: BufferGeometry) => done(faultOf(read(mesh)));
    const cube = box(16, 16, 16);
    expect([why(cube), why(together(cube, cube)), why(without(cube, 2)), why(insideOut(cube)), why(box(0.6, 0.6, 0.6))]).toEqual([null, 'again', 'open', 'inside-out', 'nothing']);
    // Twice, and one of them inside out: nothing is left.
    expect(why(together(cube, insideOut(cube)))).not.toBeNull();
  });

  it('says it also of one that goes across itself, with a piece of it inside out', () => {
    const why = (mesh: BufferGeometry) => done(faultOf(read(mesh)));
    expect(read(crossed(10)).bodies.map(({ volumeMm3 }) => Math.round(volumeMm3))).toEqual([1500]);
    expect(why(crossed(10))).toBe('crossed');
    // Among many faces too, and for a mirrored one, of which there is more inside out than not.
    expect(why(together(crossed(10), fine(20, 20, 20, [60, 10, 10], 40)))).toBe('crossed');
    expect(why(insideOut(crossed(10)))).toBe('inside-out');
    // A rope that goes through itself is solid everywhere, and so is what has a hollow.
    expect(why(new TorusKnotGeometry(10, 6, 96, 12).scale(0.001, 0.001, 0.001))).toBeNull();
    expect(why(together(box(20, 20, 20), insideOut(box(6, 6, 6, [3, 3, 3]))))).toBeNull();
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
