// @vitest-environment node
/** A piece cut out of a part is closed, lies as the part does, and weighs what it should. */
import { Box3, BufferGeometry, Float32BufferAttribute, Quaternion, Vector3 } from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../model/assemblySchema';
import { geometryToStl } from '../../model/stlExport';
import { cutClosed } from '../cut';
import { solidOf, type Solid } from '../solid';
import { cutTestPiece, type Refusal, type TestPiece } from '../testPiece';
import { box, done, extrude, holed, insideOut, pin, together, without } from './shapes';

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
      const [min, max] = [own.toModel(own.box.min), own.toModel(own.box.max)];
      expect(min.clone().max(cell.min).distanceTo(min)).toBeLessThan(1e-3);
      expect(max.clone().min(cell.max).distanceTo(max)).toBeLessThan(1e-3);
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
    const pair = together(box(20, 20, 20), box(20, 10, 10, [10, 5, 5]));
    expect(cutWell(pair, [5, 10, 10], 40)).toMatchObject({ leftOut: 0 });
    const hollow = cutWell(together(box(40, 20, 20), insideOut(box(30, 10, 10, [5, 5, 5]))), [20, 10, 10], 20);
    expect(hollow.plastic.solidMm3).toBeCloseTo(20 * (400 - 100), 0);
  });

  it('is still closed in the file for the slicer', () => {
    const { geometry, plastic } = cutWell(holed(50, 12, 40, 11), [11, 6, 0], 20);
    expect(done(solidOf(inFile(geometry))).openEdges).toBe(0);
    expect(volumeOf(inFile(geometry))).toBeCloseTo(plastic.solidMm3, 1);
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
