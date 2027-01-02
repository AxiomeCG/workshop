// @vitest-environment node
/** A whole printed model: one defect gives one notice, and the same model without it gives none. */
import type { BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import type { Fit, Space } from '../../model/assemblySchema';
import { AS_DRAWN, modelOf, reportOf, saidOf, type Piece } from './model';
import { errorsOf } from '../profile';
import { box, extrude, insideOut, pin, together, without } from './shapes';

/** A block of 20 × 20 mm whose upper half leans out by 10 mm up, at this angle from the vertical. */
const leaning = (degrees: number) => {
  const out = 10 * Math.tan((degrees * Math.PI) / 180);
  return extrude([[0, 0], [20, 0], [20, 10], [20 + out, 20], [20 + out, 30], [0, 30]], 20);
};
/** A bar of 10 mm in a slot, with `gap` on each side. */
const barInRail = (gap: number) => ({
  bar: box(10 - 2 * gap, 8, 30, [gap, 2, 0]),
  rail: extrude([[-10, -10], [20, -10], [20, 10], [10, 10], [10, 0], [0, 0], [0, 10], [-10, 10]], 30),
});
const SLIDES: Fit = { id: 'bar-in-rail', partIds: ['bar', 'rail'], kind: 'slide' };
/** A lever beside a latch that is 30 mm away. */
const leverTo = (longMm: number) => ({ lever: box(longMm, 10, 15), latch: box(10, 20, 15, [30, 0, 0]) });
const MEETS: Fit = { id: 'lever-on-latch', partIds: ['lever', 'latch'], kind: 'touch' };

type Case = { broken: Record<string, BufferGeometry>; mended: Record<string, BufferGeometry>; fits?: Fit[]; says: string; message: RegExp };
const CASES: Record<string, Case> = {
  'a face at 70°': { broken: { arm: leaning(70) }, mended: { arm: leaning(45) }, says: 'error overhang: arm', message: /goes out 27\.5 mm with nothing under it, 70° from the vertical/ },
  'two parts 0.3 mm into each other': {
    broken: { left: box(20, 10, 20), right: box(20, 10, 20, [19.7, 0, 0]) }, mended: { left: box(20, 10, 20), right: box(20, 10, 20, [22, 0, 0]) },
    says: 'error overlap: left, right', message: /are 0\.3 mm into each other/,
  },
  'a gap 0.09 mm too small': { broken: barInRail(0.11), mended: barInRail(0.2), fits: [SLIDES], says: 'warn too-tight: bar, rail', message: /0\.11 mm on each side along x, where 0\.15 to 0\.275 mm are wanted/ },
  'a lever 0.5 mm too short': { broken: leverTo(29.5), mended: leverTo(30), fits: [MEETS], says: 'error out-of-reach: lever, latch', message: /does not reach .* it is 0\.5 mm short/ },
  'an open mesh': { broken: { block: without(box(20, 20, 20), 4) }, mended: { block: box(20, 20, 20) }, says: 'error open-mesh: block', message: /not closed: at 3 edges/ },
  'a piece that floats': {
    broken: { tower: together(box(20, 10, 20), box(8, 8, 8, [6, 13, 6])) }, mended: { tower: together(box(20, 10, 20), box(8, 8, 8, [6, 10, 6])) },
    says: 'error loose-piece: tower', message: /touches nothing: it is 13 mm over the plate, and 3 mm from the rest/,
  },
};

describe('one known defect', () => {
  it.each(Object.entries(CASES))('%s: is found, and nothing else', (_, { broken, fits, says, message }) => {
    const model = modelOf(broken, { fits });
    expect(saidOf(model)).toEqual([says]);
    const notice = reportOf(model).notices.find(({ code }) => says.includes(code))!;
    expect(notice.message).toMatch(message);
    // The place, what to do, and a number that says where it comes from.
    expect(notice.atMm).toHaveLength(3);
    expect(notice.marks.map(({ partId }) => partId)).toEqual(notice.partIds);
    expect(notice.fix.length).toBeGreaterThan(10);
    expect(notice.evidence.some(({ value, from }) => typeof value === 'number' && from === 'mesh')).toBe(true);
  });

  it.each(Object.entries(CASES))('%s: once it is mended, nothing is left to say', (_, { mended, fits }) => {
    expect(saidOf(modelOf(mended, { fits }))).toEqual([]);
  });
});

describe('two parts that nobody said anything of', () => {
  const beside = (apart: number, more: Partial<Piece> = {}) => ({ a: box(20, 10, 20), b: { mesh: box(20, 10, 20, [20 + apart, 0, 0]), print: AS_DRAWN, ...more } });

  it('are not checked when they are less than 1 mm apart, and that is said once for all of them', () => {
    const said = reportOf(modelOf({ ...beside(0.5), c: box(20, 10, 20, [0, 0, 20]) })).notices.filter(({ level }) => level === 'unchecked');
    expect(said).toHaveLength(1);
    expect(said[0]).toMatchObject({ code: 'unchecked-fit', partIds: ['a', 'b', 'c'] });
    expect(said[0]!.message).toMatch(/“a” and “b”, “a” and “c”/);
    expect(said[0]!.fix).toMatch(/`fits`/);
    expect(saidOf(modelOf(beside(1.1)))).toEqual([]);
  });

  it('are listed in pairs, to write their `fits`', () => {
    // The corners of b and c are 0.5 mm apart.
    expect(reportOf(modelOf({ ...beside(0.5), c: box(20, 10, 20, [0, 0, 20]) })).unsaid).toEqual([['a', 'b'], ['a', 'c'], ['b', 'c']]);
    expect(reportOf(modelOf(barInRail(0.2), { fits: [SLIDES] })).unsaid).toEqual([]);
  });

  it('are in each other also when one is wholly inside', () => {
    expect(saidOf(modelOf({ a: box(40, 40, 40), b: box(12, 12, 12, [14, 14, 14]) }))).toEqual(['error overlap: a, b']);
  });

  it('may be screws in their holes: what is bought cuts into plastic, and is told once', () => {
    expect(saidOf(modelOf(beside(-0.3, { bought: true })))).toEqual(['warn overlap: a, b']);
    const screw = (x: number, deep: number) => ({ mesh: pin(2, 8, [x, 10 - deep, 10]), bought: true });
    const { notices } = reportOf(modelOf({ a: box(60, 10, 20), 's-1': screw(10, 0.2), 's-2': screw(30, 0.4), 's-3': screw(50, 0) }));
    const overlaps = notices.filter(({ code }) => code === 'overlap');
    expect(overlaps).toHaveLength(1);
    expect(overlaps[0]).toMatchObject({ level: 'warn', partIds: ['a', 's-1', 's-2'] });
    expect(overlaps[0]!.message).toMatch(/“a” and “s-2” are 0\.4 mm into each other, and so is another pair with a bought part: “a” and “s-1”/);
    // Each place is shown, and the deepest comes first.
    expect(overlaps[0]!.marks.map(({ partId }) => partId)).toEqual(['a', 's-2', 'a', 's-1']);
    // Two bought parts are none of its business.
    expect(saidOf(modelOf({ a: box(20, 10, 20), b: { mesh: pin(2, 9, [60, 0, 0]), bought: true }, c: { mesh: pin(2, 9, [61, 0, 0]), bought: true } }))).toEqual([]);
  });

  it('are not checked when they are in each other by no more than what is left alone, as when they touch', () => {
    for (const apart of [0.02, 0, -0.03]) expect(saidOf(modelOf(beside(apart)))).toEqual(['unchecked unchecked-fit: a, b']);
    expect(saidOf(modelOf(beside(-0.08)))).toEqual(['error overlap: a, b']);
  });

  it('are in each other also when they are the same solid twice', () => {
    expect(saidOf(modelOf({ a: box(20, 10, 20), b: box(20, 10, 20) }))).toEqual(['error overlap: a, b']);
    expect(saidOf(modelOf({ a: box(20, 10, 20), b: { mesh: box(20, 10, 20), bought: true } }))).toEqual(['warn overlap: a, b']);
  });

  it('are not checked when one of them has no inside, bought or not: with the reason, and not as if they were far apart', () => {
    const block = box(20, 10, 20);
    const beside = (x: number) => box(20, 10, 20, [x, 0, 0]);
    const reported = (b: Piece) => reportOf(modelOf({ a: block, b })).notices.filter(({ code }) => code === 'unchecked-fit');
    const WHY = { 'the mesh of “b” is not closed': (mesh: BufferGeometry) => without(mesh, 4), '“b” is inside out': insideOut, 'faces of “b” are there twice': (mesh: BufferGeometry) => together(mesh, mesh) };
    for (const [why, spoil] of Object.entries(WHY)) {
      // Into each other, against each other, a little apart, and wholly inside: nobody knows which.
      for (const mesh of [beside(18), beside(20), beside(20.5), box(5, 4, 5, [5, 3, 5])]) {
        for (const bought of [true, false]) {
          const [notice, ...others] = reported({ mesh: spoil(mesh), bought, ...(!bought && { print: AS_DRAWN }) });
          expect(others).toEqual([]);
          expect(notice).toMatchObject({ level: 'unchecked', partIds: ['a', 'b'] });
          expect(notice!.message).toContain(why);
          expect(notice!.message).toMatch(/“a” and “b”/);
          expect(notice!.fix).toMatch(/mesh/i);
        }
      }
      // Clearly apart: whatever is wrong with it, it is not in the other.
      expect(reported({ mesh: spoil(beside(22)), bought: true })).toEqual([]);
    }
  });

  it('are told by their reason once for all of them, apart from those that only have no fit', () => {
    const open = (x: number) => ({ mesh: without(box(4, 4, 4, [x, 10, 2]), 4), bought: true });
    const { notices } = reportOf(modelOf({ a: box(60, 10, 20), 'n-1': open(4), 'n-2': open(20), 'n-3': { mesh: box(4, 4, 4, [40, 10, 2]), bought: true } }));
    const unchecked = notices.filter(({ level }) => level === 'unchecked');
    expect(unchecked.map(({ partIds }) => partIds)).toEqual([['a', 'n-1', 'n-2'], ['a', 'n-3']]);
    expect(unchecked[0]!.message).toMatch(/“a” and “n-1” \(the mesh of “n-1” is not closed\), “a” and “n-2” \(the mesh of “n-2” is not closed\)/);
  });
});

describe('the fits of the file', () => {
  it('each have their answer, in their order, also when it is good', () => {
    const { fits } = reportOf(modelOf({ ...barInRail(0.2), stop: box(5, 20, 30, [20, 0, 0]) }, { fits: [SLIDES, { id: 'stop-on-rail', partIds: ['rail', 'stop'], kind: 'touch' }] }));
    expect(fits.map(({ id, answer }) => [id, answer])).toEqual([['bar-in-rail', 'good'], ['stop-on-rail', 'good']]);
  });

  it('say nothing of what is elsewhere when they are for one place: that the two are in each other there is told all the same', () => {
    // A post that only touches a plate at its left end, and is 2 mm into it at its right end.
    const post = box(10, 10, 60, [0, 0, -30]);
    const plate = together(box(10, 10, 8, [10, 0, -28]), box(10, 10, 8, [8, 0, 20]));
    const at = (z: number, kind: Fit['kind'] = 'touch'): Fit => ({ id: `at ${z}`, partIds: ['post', 'plate'], kind, atM: [0.01, 0.005, z / 1000] });
    const report = (...fits: Fit[]) => reportOf(modelOf({ post, plate }, { fits }));
    const left = report(at(-24));
    expect(left.fits[0]).toMatchObject({ answer: 'good', gapMm: 0 });
    expect(left.notices.filter(({ code }) => code === 'overlap')).toMatchObject([{ level: 'error', partIds: ['post', 'plate'], message: expect.stringMatching(/2 mm into each other/) }]);
    expect(left.unsaid).toEqual([]);
    // Once is enough.
    expect(report(at(-24), at(24)).notices.filter(({ code }) => code === 'overlap')).toHaveLength(1);
    expect(report({ id: 'all', partIds: ['post', 'plate'], kind: 'touch' }).notices.filter(({ code }) => code === 'overlap')).toHaveLength(1);
  });

  it('follow what was measured on the printer', () => {
    const model = modelOf(barInRail(0.2), { fits: [SLIDES] });
    // An outside 0.2 mm too wide takes 0.1 mm on each side.
    expect(saidOf(model, errorsOf({ outsideMm: 20.2 }))).toEqual(['warn too-tight: bar, rail']);
    expect(saidOf(model, errorsOf({ outsideMm: 20, holeMm: 9.8 }))).toEqual([]);
  });

  it('are read along the height of the print for a part that lies on its side', () => {
    // The gap is across X: up, for a rail that is printed on its left end.
    const { bar, rail } = barInRail(0.11);
    const said = (down: [number, number, number]) => reportOf(modelOf({ bar: { mesh: bar, print: { down } }, rail: { mesh: rail, print: { down } } }, { fits: [SLIDES] })).fits[0]!.notice!.message;
    expect(said([0, -1, 0])).not.toMatch(/one layer/);
    expect(said([-1, 0, 0])).toMatch(/along the height of the print: it comes out in steps of one layer \(0\.2 mm\)/);
  });
});

describe('the weight', () => {
  // 40 × 40 × 40 mm: 9600 mm² of skin, 64 cm³.
  const cube = (grams: number, mesh = box(40, 40, 40)) => reportOf(modelOf({ cube: mesh }, { grams }));
  const said = (grams: number) => cube(grams).notices.filter(({ code }) => code === 'mass');

  it('is between two usual settings of a slicer', () => {
    const { low, high, solid } = cube(20).grams!;
    // 0.8 mm of skin with 10 % inside, and 1.3 mm with 20 %: 7680 + 5632 mm³, and 12480 + 10304 mm³.
    expect(low).toBeCloseTo(1.24 * 13.312, 1);
    expect(high).toBeCloseTo(1.24 * 22.784, 1);
    expect(solid).toBeCloseTo(1.24 * 64, 1);
  });

  it('is compared with what the file says', () => {
    expect(said(20)).toEqual([]);
    for (const grams of [10, 40]) expect(said(grams)).toMatchObject([{ level: 'note', evidence: expect.arrayContaining([{ name: 'The file says', value: grams, unit: 'g', from: 'written' }]) }]);
    expect(said(40)[0]!.message).toBe('The file says 40 g, and by the meshes it takes 17 to 28 g, or 79 g if it is all solid.');
    expect(said(10)[0]!.message).toBe('The file says 10 g, and by the meshes it takes 17 to 28 g.');
    // More than solid plastic.
    expect(said(90)).toMatchObject([{ level: 'warn' }]);
  });

  it('is not known when a mesh has no inside', () => {
    const report = cube(20, without(box(40, 40, 40), 2));
    expect(report.grams).toBeNull();
    expect(report.notices.map(({ code }) => code)).toEqual(['open-mesh']);
  });

  it('is not that of the supports', () => {
    const { notices } = reportOf(modelOf({ cube: box(40, 40, 40) }, { grams: 40, supports: true }));
    expect(notices.find(({ code }) => code === 'mass')!.message).toMatch(/without the supports/);
  });
});

describe('the room it has to go in', () => {
  const space = (width: number, depth: number, height: number): Space => ({ name: 'Drawer', sizeMm: { width, depth, height } });
  /** 60 mm wide, 30 deep and 40 high, with what is bought. */
  const report = (room?: Space) => reportOf(modelOf({ base: box(60, 20, 30), knob: { mesh: box(10, 20, 10, [0, 20, 0]), bought: true } }, { space: room }));
  const said = (room: Space) => report(room).notices.filter(({ code }) => code === 'no-room');

  it('is large enough, also turned by a quarter', () => {
    expect(said(space(61, 31, 41))).toEqual([]);
    expect(said(space(31, 61, 41))).toEqual([]);
  });

  it('is too low, and by how much', () => {
    expect(said(space(100, 100, 37.5))).toMatchObject([{ level: 'error', partIds: ['knob'], message: '“Model” does not fit in “Drawer”: it is 2.5 mm too high.' }]);
    // Too wide and too deep, whichever way: the better one counts.
    expect(said(space(29, 58, 50))[0]!.message).toMatch(/2 mm too deep and 1 mm too wide, turned by a quarter/);
  });

  it('says how much is left the tightest way, also when it is enough', () => {
    expect(report(space(65, 50, 43)).room).toEqual({ name: 'Drawer', leftMm: 3, turned: false });
    expect(report(space(32, 65, 50)).room).toEqual({ name: 'Drawer', leftMm: 2, turned: true });
    expect(report(space(100, 100, 37.5)).room).toEqual({ name: 'Drawer', leftMm: -2.5, turned: false });
    expect(report().room).toBeNull();
  });

  it('may be too tight to take it out again', () => {
    expect(said(space(100, 100, 40.4))).toMatchObject([{ level: 'warn', message: expect.stringMatching(/0\.4 mm left/) }]);
  });
});

describe('a part that no plate can hold', () => {
  it('is an error, and is checked as it would lie', () => {
    const report = reportOf(modelOf({ slab: box(300, 20, 280), block: box(20, 20, 20, [0, 30, 0]) }));
    expect(report.notices.map(({ level, code, partIds }) => [level, code, ...partIds])).toEqual([['error', 'too-large', 'slab'], ['warn', 'warp', 'slab'], ['note', 'mass', 'slab', 'block']]);
    expect(report.notices[0]!.message).toMatch(/too large for a plate: 300 × 280 mm/);
    expect(report.notices[0]!.evidence).toEqual([
      { name: 'As it lies', value: '300 × 280 × 20', unit: 'mm', from: 'mesh' },
      { name: 'The printer takes', value: '256 × 256 × 256', unit: 'mm', from: 'default' },
    ]);
  });
});

describe('what is said first', () => {
  it('is the most serious', () => {
    // A small base, and nobody said how the two go together; then the open mesh.
    const { notices } = reportOf(modelOf({ post: box(5, 30, 5), block: box(20, 20, 20, [5.5, 0, 0]), broken: without(box(20, 20, 20, [60, 0, 0]), 3) }));
    expect(notices.map(({ level }) => level)).toEqual(['error', 'warn', 'warn', 'unchecked']);
  });
});
