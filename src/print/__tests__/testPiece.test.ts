// @vitest-environment node
/** A piece cut out of a part is closed, lies as the part does, and weighs what it should. */
import { Box3, BufferGeometry, Float32BufferAttribute, Quaternion, Vector3 } from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../model/assemblySchema';
import { geometryToStl } from '../../model/stlExport';
import { cutClosed } from '../cut';
import { hasCrowdedEdges, solidOf, type Solid } from '../solid';
import { cutTestPiece, filesOfPieces, type Refusal, type TestPiece } from '../testPiece';
import { box, crossed, done, extrude, fine, holed, insideOut, otherwise, pin, together, without } from './shapes';

const SETTING = { layerMm: 0.2, supports: false, filament: 'PLA' };
const AS_DRAWN = new Quaternion();
const ON_ITS_SIDE = new Quaternion().setFromUnitVectors(new Vector3(1, 0, 0), new Vector3(0, -1, 0));
const cut = (mesh: BufferGeometry, atMm: Vec3, sizeMm = 20, turn = AS_DRAWN): TestPiece | Refusal => done(cutTestPiece({ id: 'piece', name: 'Piece' }, mesh, turn, { atMm, sizeMm }, SETTING));
const cutWell = (...args: Parameters<typeof cut>) => {
  const piece = cut(...args);
  if ('refused' in piece) throw new Error(piece.refused);
  return { ...piece, solid: done(solidOf(piece.geometry)) };
};
const volumeOf = (geometry: BufferGeometry) => done(solidOf(geometry)).bodies.reduce((sum, { volumeMm3 }) => sum + volumeMm3, 0);
/** What a slicer reads: a file has no triangle without a surface. */
const inFile = (geometry: BufferGeometry) => new STLLoader().parse(geometryToStl(geometry)).scale(0.001, 0.001, 0.001);
const openInFile = ({ cutPoints, faces }: Solid & { cutPoints: Float64Array }) => {
  const position = new Float32BufferAttribute(Array.from(cutPoints, (value) => value / 1000), 3);
  return done(solidOf(inFile(new BufferGeometry().setAttribute('position', position).setIndex(Array.from(faces))))).openEdges;
};

describe('cutting a mesh into cubes', () => {
  const SHAPES: Record<string, BufferGeometry> = {
    'a plate with a hole': holed(50, 12, 40, 11),
    'a round post': pin(14, 30, [0, 0, 0], 96),
    'a clip': extrude([[0, 0], [30, 0], [30, 5], [12, 5], [12, 17], [10, 17], [10, 5], [0, 5]], 10),
    'a box with a hollow': together(box(40, 20, 20), insideOut(box(30, 10, 10, [5, 5, 5]))),
    'two bodies in one another': together(box(20, 20, 20), box(20, 10, 10, [10, 5, 5])),
    'a tilted post': pin(6, 40, [0, 0, 0], 32).rotateX(0.5).rotateZ(0.7),
  };

  it.each(Object.entries(SHAPES))('loses nothing of %s, and closes each piece', (_, mesh) => {
    const solid = done(solidOf(mesh));
    const size = solid.box.getSize(new Vector3());
    const cells = 4;
    let sum = 0;
    for (let i = 0; i < cells ** 3; i++) {
      const at = [i % cells, Math.floor(i / cells) % cells, Math.floor(i / cells ** 2)];
      // The outer ones go past the part. The inner sides are on no corner, nor on one that another cut has made.
      const sides = (share: (k: number, aside: number) => number) => new Vector3(...([0.0113, 0.0171, 0.0237].map((aside, axis) => solid.box.min.getComponent(axis) + size.getComponent(axis) * share(at[axis]!, aside)) as Vec3));
      const cell = new Box3(sides((k, aside) => (k === 0 ? -1 : k / cells + aside)), sides((k, aside) => (k === cells - 1 ? 2 : (k + 1) / cells + aside)));
      const own = done(cutClosed(solid, cell));
      if (own === 'nothing') continue;
      if (own === 'open') throw new Error(`cell ${at} is open`);
      expect(own.openEdges, `cell ${at}`).toBe(0);
      expect(openInFile(own), `cell ${at}, as a file`).toBe(0);
      // Two bodies that are cut by the same side share an edge there; one alone never has more than two faces at one.
      if (solid.bodies.length === 1) expect(hasCrowdedEdges(own.faces, own.points.length / 3), `cell ${at} has an edge with four faces`).toBe(false);
      const [min, max] = [own.toModel(own.box.min), own.toModel(own.box.max)];
      // A hair aside, where an edge would have four faces.
      expect(min.clone().max(cell.min).distanceTo(min)).toBeLessThan(2e-3);
      expect(max.clone().min(cell.max).distanceTo(max)).toBeLessThan(2e-3);
      sum += own.bodies.reduce((total, { volumeMm3 }) => total + volumeMm3, 0);
    }
    const whole = solid.bodies.reduce((total, { volumeMm3 }) => total + volumeMm3, 0);
    expect(sum / whole).toBeCloseTo(1, 5);
  });

  it('works also when its sides go through corners and along faces', () => {
    const solid = done(solidOf(holed(50, 12, 40, 11)));
    for (const [x, z] of [[0, 0], [25, 20], [-25, 0], [11, 0], [0, 11]] as const) {
      const piece = done(cutClosed(solid, new Box3(new Vector3(x - 25, 0, z - 20), new Vector3(x + 25, 12, z + 20))));
      if (typeof piece === 'string') throw new Error(`${x}, ${z}: ${piece}`);
      expect(piece.openEdges, `${x}, ${z}`).toBe(0);
      expect(openInFile(piece), `${x}, ${z}, as a file`).toBe(0);
    }
  });

  it('gives nothing where there is nothing', () => {
    expect(done(cutClosed(done(solidOf(box(10, 10, 10))), new Box3(new Vector3(20, 0, 0), new Vector3(30, 10, 10))))).toBe('nothing');
  });
});

describe('a test piece', () => {
  it('has the size of the cube, or less at the edge of the part', () => {
    // 15 × 20 × 20 mm of a block that is larger than that on the other sides.
    const { solid, sizeMm, plastic } = cutWell(box(60, 50, 40), [5, 25, 20]);
    expect(solid.openEdges).toBe(0);
    expect(sizeMm.map((side) => Number(side.toFixed(2)))).toEqual([15, 20, 20]);
    expect(plastic.solidMm3).toBeCloseTo(6000, 0);
    expect(plastic.lowMm3).toBeLessThan(plastic.highMm3);
    expect(plastic.highMm3).toBeLessThan(plastic.solidMm3);
  });

  it('keeps the foot of the part when the cube goes under the plate', () => {
    // 15 mm of the height is over the plate.
    expect(cutWell(box(60, 50, 40), [30, 5, 20]).sizeMm.map((side) => Number(side.toFixed(2)))).toEqual([20, 15, 20]);
  });

  it('lies as the whole part does: its layers run the same way', () => {
    // A wedge that is printed on its right side: that is where the cut is flat.
    const wedge = extrude([[0, 0], [60, 0], [60, 50], [0, 20]], 40);
    const { geometry, sizeMm } = cutWell(wedge, [40, 15, 20], 20, ON_ITS_SIDE);
    // What was along X stands up, from 30 to 50 mm, and the file has Z up.
    expect(sizeMm[1]).toBeCloseTo(20, 2);
    const { min, max } = new Box3().setFromBufferAttribute(inFile(geometry).getAttribute('position') as Float32BufferAttribute);
    expect([min.z, max.z].map((value) => Number((value * 1000).toFixed(2)))).toEqual([0, 20]);
    // The top of the wedge, which leans, is a wall of the piece now: it is no longer the thickest at its foot.
    expect(sizeMm[0]).toBeCloseTo(20, 2);
  });

  it('weighs what the polygon of its hole leaves', () => {
    // 64 flats: 32 sin(2π / 64) r².
    const { plastic, solid } = cutWell(holed(50, 12, 40, 5), [0, 6, 0], 30);
    expect(solid.openEdges).toBe(0);
    expect(plastic.solidMm3).toBeCloseTo(12 * (900 - 32 * Math.sin(Math.PI / 32) * 25), 0);
  });

  it('is the body that was touched: what else is in the cube is left out, and counted', () => {
    // A fork of two prongs.
    const fork = extrude([[0, 0], [40, 0], [40, 60], [28, 60], [28, 10], [12, 10], [12, 60], [0, 60]], 15);
    const { sizeMm, leftOut } = cutWell(fork, [12, 45, 7], 40);
    expect(leftOut).toBe(1);
    expect(sizeMm[0]).toBeCloseTo(12, 2);
    expect(cutWell(fork, [20, 5, 7], 40)).toMatchObject({ leftOut: 0 });
  });

  it('takes bodies that touch as one, and keeps what is hollow', () => {
    const pair = cutWell(together(box(20, 20, 20), box(20, 10, 10, [20, 5, 5])), [15, 10, 10], 60);
    expect(pair).toMatchObject({ leftOut: 0 });
    expect(volumeOf(inFile(pair.geometry))).toBeCloseTo(8000 + 2000, 0);
    // By a strip of 0.07 mm as well: that is how far one would have to go aside, and not how deep it is in the other.
    expect(cutWell(together(box(20, 20, 20), box(20, 20, 20, [19.93, 20, 0])), [20, 20, 10], 60)).toMatchObject({ leftOut: 0 });
    const hollow = cutWell(together(box(40, 20, 20), insideOut(box(30, 10, 10, [5, 5, 5]))), [20, 10, 10], 20);
    expect(hollow.plastic.solidMm3).toBeCloseTo(20 * (400 - 100), 0);
  });

  it('has the volume of the part that is in the cube, in the file as well', () => {
    const cube = box(16, 16, 16);
    const hollow = together(cube, insideOut(box(10, 10, 10, [3, 3, 3])));
    for (const [mesh, sizeMm, mm3] of [[cube, 36, 4096], [cube, 12, 1728], [hollow, 36, 3096], [hollow, 12, 728]] as const) expect(volumeOf(inFile(cutWell(mesh, [8, 8, 8], sizeMm).geometry))).toBeCloseTo(mm3, 1);
  });

  it('is still closed in the file for the slicer', () => {
    const { geometry, plastic } = cutWell(holed(50, 12, 40, 11), [11, 6, 0], 20);
    expect(done(solidOf(inFile(geometry))).openEdges).toBe(0);
    expect(volumeOf(inFile(geometry))).toBeCloseTo(plastic.solidMm3, 1);
  });

  it('has exactly two faces at each of its edges, in the file as well', () => {
    /** Of each edge, how many faces it has, by where its ends are. */
    const facesAt = (mesh: BufferGeometry) => {
      const { points, faces } = done(solidOf(mesh));
      const count = new Map<string, number>();
      for (let h = 0; h < faces.length; h++) {
        const ends = [faces[h]!, faces[h % 3 === 2 ? h - 2 : h + 1]!].map((corner) => points.slice(corner * 3, corner * 3 + 3).join(' ')).sort().join(', ');
        count.set(ends, (count.get(ends) ?? 0) + 1);
      }
      return [...new Set(count.values())];
    };
    // Two that touch in the middle of a face, one with a hole, and a whole box.
    for (const [mesh, at] of [[together(box(40, 10, 40), box(8, 20, 8, [16, 10, 16])), [20, 10, 20]], [holed(50, 12, 40, 11), [11, 6, 0]], [box(16, 16, 16), [8, 8, 8]]] as const) expect(facesAt(inFile(cutWell(mesh, [...at]).geometry))).toEqual([2]);
  });

  it('says what may go wrong with the piece itself', () => {
    // The arm of a T: cut off its post, it hangs over nothing any more, and lies on the plate. 13 × 10 × 16 mm.
    const tee = extrude([[20, 0], [30, 0], [30, 40], [50, 40], [50, 50], [0, 50], [0, 40], [20, 40]], 20);
    expect(cutWell(tee, [5, 45, 10], 16).notices).toEqual([]);
    expect(cutWell(tee, [25, 40, 10], 40).notices.map(({ code }) => code)).toContain('overhang');
  });
});

describe('no test piece', () => {
  const why = (...args: Parameters<typeof cut>) => {
    const piece = cut(...args);
    return 'refused' in piece ? piece.refused : 'there is one';
  };

  it('comes out of a mesh that is open, and it says so', () => {
    expect(why(without(box(40, 40, 40), 3), [20, 20, 20])).toMatch(/not closed/);
    expect(why(insideOut(box(40, 40, 40)), [20, 20, 20])).toMatch(/inside out/);
  });

  it('comes out of a mesh whose faces are there twice: it would be there twice as well', () => {
    const cube = box(16, 16, 16);
    for (const mesh of [together(cube, cube), together(cube, otherwise(16, 16, 16)), together(cube, without(cube, 0))]) expect(why(mesh, [8, 8, 8])).toMatch(/Faces of “Piece” are there twice/);
  });

  it('comes out of a body that is there again with other triangles, whatever the size of the cube', () => {
    for (const sizeMm of [12, 16, 20, 25]) expect([sizeMm, why(together(box(16, 16, 16), fine(16, 16, 16, [8, 8, 8], 2)), [8, 8, 8], sizeMm)]).toEqual([sizeMm, expect.stringMatching(/Faces of “Piece” are there twice/)]);
  });

  it('comes out of two bodies that are one in the cube, though neither is a copy of the other: it would be there twice', () => {
    for (const each of [1, 3]) {
      const bars = together(box(16, 40, 16), fine(16, 60, 16, [8, 20, 8], each));
      for (const sizeMm of [12, 20]) expect([each, sizeMm, why(bars, [8, 20, 8], sizeMm)]).toEqual([each, sizeMm, expect.stringMatching(/Two bodies of “Piece” are in the same place there/)]);
      // Under the shorter one, there is only the other.
      expect([each, why(bars, [8, -5, 8], 9)]).toEqual([each, 'there is one']);
    }
    // A hollow stays one, also when it is cut.
    const hollow = cutWell(together(fine(40, 40, 40, [20, 20, 20], 2), insideOut(box(10, 10, 10, [15, 15, 15]))), [20, 20, 20], 30);
    expect(volumeOf(hollow.geometry)).toBeCloseTo(30 ** 3 - 10 ** 3, 0);
  });

  it('comes out of two bodies that go through each other: what they share would be there twice', () => {
    const refused = expect.stringMatching(/Two bodies of “Piece” go through each other there/);
    const cube = box(16, 16, 16, [-8, -8, -8]);
    for (const aside of [0.01, 0.5, 4, 8, 15]) expect([aside, why(together(cube, fine(16, 16, 16, [aside, 0, 0], 2)), [0, 0, 0], 36)]).toEqual([aside, refused]);
    // Two bars across each other, whole and cut.
    const bars = (long: number) => together(box(10, 16, long, [-5, -8, -long / 2]), box(long, 16, 10, [-long / 2, -8, -5]));
    for (const long of [20, 60]) expect([long, why(bars(long), [0, 0, 0], 30)]).toEqual([long, refused]);
    // No corner is in the other one where an edge goes through an edge, and hardly one where a tip only dips into a face.
    const onEdge = (turn: number, y: number) => box(6, 6, 30, [-3, -3, -15]).rotateZ(Math.PI / 4).rotateY(turn).translate(0, y / 1000, 0);
    const feet = [box(20, 4, 4, [-10, -4.5, -12]), box(20, 4, 4, [-10, -4.5, 8])];
    const crossed = (inMm: number) => together(onEdge(0, 0), ...feet, onEdge(Math.PI / 2, 6 * Math.SQRT2 - inMm));
    for (const inMm of [0.01, 0.03, 0.04]) expect([inMm, why(crossed(inMm), [0, 4, 0], 60)]).toEqual([inMm, refused]);
    const tip = box(6, 6, 6, [-3, -3, -3]).rotateZ(Math.PI / 4).rotateX(Math.atan(Math.SQRT1_2)).translate(0, (8 + 3 * Math.sqrt(3) - 0.2) / 1000, 0);
    expect(why(together(cube, tip), [0, 0, 0], 60)).toEqual(refused);
    // All of one in the other.
    expect(why(together(cube, box(4, 4, 4, [-2, -2, -2])), [0, 0, 0], 36)).toEqual(refused);
    // At the end of a bar there is only that one, and a hollow may have another body in it.
    expect(why(bars(60), [0, 0, 24], 12)).toBe('there is one');
    expect(why(together(box(30, 30, 30, [-15, -15, -15]), insideOut(box(20, 20, 20, [-10, -10, -10])), box(6, 6, 6, [-3, -10, -3])), [0, 0, 0], 60)).toBe('there is one');
  });

  it('comes out of a part that goes across itself', () => {
    expect(why(crossed(10), [5, 5, 5])).toMatch(/“Piece” goes across itself/);
  });

  it('comes out of bodies that share an edge: it would have four faces there', () => {
    expect(why(together(box(30, 5, 10), box(10, 30, 10)), [5, 5, 5])).toMatch(/share an edge/);
    // Away from it, there is only one of them.
    expect(why(together(box(60, 5, 10), box(10, 30, 10)), [45, 2, 5])).toBe('there is one');
  });

  it('comes out of thin air', () => {
    expect(why(box(40, 40, 40), [80, 20, 20])).toMatch(/is nothing of “Piece”/);
    // A corner of 0.5 mm.
    expect(why(box(40, 40, 40), [49.5, 49.5, 49.5])).toMatch(/next to nothing of “Piece”/);
  });

  it('stands on next to nothing', () => {
    // A pin of 3.1 mm².
    expect(why(pin(1, 60), [0, 30, 0])).toMatch(/3\.1 mm²/);
  });
});

describe('the file of a test piece', () => {
  it('has a name of its own for each part, also when two ids only differ by a capital, or by what a file name cannot have', () => {
    const names = (...ids: string[]) => [...filesOfPieces({ id: 'box', parts: ids.map((id) => ({ id })) }).values()];
    expect(names('lid', 'tray')).toEqual(['box-lid-test-piece.stl', 'box-tray-test-piece.stl']);
    expect(names('Pin', 'pin', 'pin-2', 'p.in', 'p in')).toEqual(['box-pin-test-piece.stl', 'box-pin-2-test-piece.stl', 'box-pin-2-2-test-piece.stl', 'box-p-in-test-piece.stl', 'box-p-in-2-test-piece.stl']);
    // A part that is called like its model, and two that are the same up to where a name is cut.
    expect(names('box')).toEqual(['box-test-piece.stl']);
    expect(new Set(names('a'.repeat(70), `${'a'.repeat(70)}b`)).size).toBe(2);
  });
});
