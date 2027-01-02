// @vitest-environment node
/** Pairs whose gap is drawn by hand: what is measured must be that gap, and the answer must follow the printer. */
import { Quaternion, Vector3, type BufferGeometry } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { Fit } from '../../model/assemblySchema';
import { judgeFit, type FitAnswer } from '../fits';
import { readPair, type PairSide } from '../pairs';
import { DEFAULT_ERRORS, type PrinterErrors } from '../profile';
import { box, crossed, cutThrough, done, extrude, fine, holed, insideOut, pin, regular, square, together, without } from './shapes';

// Meshes are measured all over here, while other tests run.
vi.setConfig({ testTimeout: 20_000 });

const side = (id: string, mesh: BufferGeometry, rest: Partial<PairSide> = {}): PairSide => ({ part: { id, name: id }, mesh, bought: false, up: new Vector3(0, 1, 0), ...rest });
const ask = (kind: Fit['kind'], a: PairSide, b: PairSide, rest: Partial<Fit> = {}, errors: PrinterErrors = DEFAULT_ERRORS): FitAnswer => {
  const fit: Fit = { id: 'fit', partIds: [a.part.id, b.part.id], kind, ...rest };
  return judgeFit(done(readPair(a, b, fit)), fit, errors, 0.2);
};
const answers = (...args: Parameters<typeof ask>) => ask(...args).answer;

/** A plate with a round hole of 20 mm, and a pin in it that leaves `gap` on each side, moved to the right by `aside`. */
const inHole = (gap: number, aside = 0): [PairSide, PairSide] => [side('pin', pin(10 - gap, 20, [aside, -5, 0])), side('plate', holed(40, 10, 40, 10))];
/** A bar of 10 mm in a slot, with `gap` on each side. */
const inSlot = (gap: number, aside = 0): [PairSide, PairSide] => [
  side('bar', box(10 - 2 * gap, 8, 30, [gap + aside, 2, 0])),
  side('rail', extrude([[-10, -10], [20, -10], [20, 10], [10, 10], [10, 0], [0, 0], [0, 10], [-10, 10]], 30)),
];

describe('the gap on each side', () => {
  it('is the one that was drawn, for a round pin and for a bar', () => {
    for (const gap of [0.06, 0.1, 0.2, 0.35, 1]) {
      expect(ask('slide', ...inSlot(gap)).gapMm!).toBeCloseTo(gap, 3);
      // A hole of 64 flats is a hair narrower than its corners: 10 (1 − cos(π / 64)).
      expect(Math.abs(ask('slide', ...inHole(gap)).gapMm! - gap)).toBeLessThan(0.013);
    }
  });

  it('is half of what it can move, wherever it was drawn', () => {
    expect(ask('slide', ...inSlot(0.2, 0.2)).gapMm!).toBeCloseTo(0.2, 3);
    expect(ask('slide', ...inSlot(0.2, -0.15)).gapMm!).toBeCloseTo(0.2, 3);
    expect(Math.abs(ask('slide', ...inHole(0.2, 0.19)).gapMm! - 0.2)).toBeLessThan(0.013);
  });

  it('is the same whichever part is named first, and however they are turned', () => {
    const [a, b] = inHole(0.2);
    expect(ask('slide', b, a).gapMm!).toBeCloseTo(ask('slide', a, b).gapMm!, 3);
    const turn = new Quaternion().setFromAxisAngle(new Vector3(1, 2, 3).normalize(), 0.9);
    const turned = [a, b].map((one) => ({ ...one, mesh: one.mesh.clone().applyQuaternion(turn) })) as [PairSide, PairSide];
    expect(Math.abs(ask('slide', ...turned).gapMm! - 0.2)).toBeLessThan(0.015);
  });

  it('is the tightest one: a slot that is wide one way may be narrow the other way', () => {
    const peg = side('peg', box(9, 10, 9.8, [0.5, -2, 0.1]));
    const plate = side('plate', together(box(5, 5, 20, [-5, 0, -5]), box(5, 5, 20, [10, 0, -5]), box(10, 5, 5, [0, 0, -5]), box(10, 5, 5, [0, 0, 10])));
    expect(ask('slide', peg, plate).gapMm!).toBeCloseTo(0.1, 3);
  });

  it('does not count the floor that a part rests on', () => {
    // A bar that lies in its slot, with the slot wider by 0.2 mm on each side.
    const bar = side('bar', box(9.6, 10, 30, [0.2, 0, 0]));
    expect(ask('slide', bar, inSlot(0)[1])).toMatchObject({ answer: 'good' });
  });
});

describe('each kind of fit', () => {
  const at = (gap: number, kind: Fit['kind']) => answers(kind, ...inSlot(gap));

  it('has its own limits', () => {
    expect([at(0.02, 'press'), at(0.05, 'press'), at(0.1, 'press')]).toEqual(['good', 'good', 'too-loose']);
    expect([at(0.05, 'snug'), at(0.1, 'snug'), at(0.2, 'snug')]).toEqual(['too-tight', 'good', 'too-loose']);
    expect([at(0.1, 'slide'), at(0.2, 'slide'), at(0.3, 'slide')]).toEqual(['too-tight', 'good', 'too-loose']);
    expect([at(0.2, 'free'), at(0.35, 'free'), at(0.6, 'free')]).toEqual(['too-tight', 'good', 'too-loose']);
  });

  it('says by how much a slide fit is 0.09 mm too tight, and that its limits were not measured', () => {
    // 0.2 − 0.09 on each side.
    const answer = ask('slide', ...inSlot(0.11));
    expect(answer).toMatchObject({ answer: 'too-tight', wantedMm: { from: 0.15, aim: 0.2, to: 0.275 } });
    const notice = answer.notice!;
    expect(notice).toMatchObject({ code: 'too-tight', level: 'warn', partIds: ['bar', 'rail'] });
    // Both sides together, back to the aim.
    expect(notice.fix).toContain('0.18 mm');
    expect(notice.evidence.find(({ name }) => name === 'Wanted from')).toMatchObject({ value: 0.15, from: 'default' });
    expect(notice.evidence.find(({ name }) => name === 'Gap on each side')).toMatchObject({ value: 0.11, from: 'mesh' });
    expect(notice.marks.map(({ partId }) => partId)).toEqual(['bar', 'rail']);
  });

  it('that is good has no notice', () => {
    expect(ask('slide', ...inSlot(0.2)).notice).toBeNull();
  });

  it('with nothing in front of it within 3 mm is out of reach', () => {
    expect(answers('slide', side('bar', box(10, 8, 30, [0, 30, 0])), inSlot(0)[1])).toBe('out-of-reach');
    // 4 mm from both sides, and as far from the bottom of the slot.
    expect(answers('slide', side('bar', box(2, 4, 30, [4, 4, 0])), inSlot(0)[1])).toBe('out-of-reach');
    // Under 3 mm it is in front, and too loose.
    const apart = (gap: number) => answers('slide', side('a', box(16, 16, 16)), side('b', box(16, 16, 16, [16 + gap, 0, 0])));
    expect([apart(2.95), apart(3.05)]).toEqual(['too-loose', 'out-of-reach']);
  });
});

describe('parts that are in each other', () => {
  it('are told with how deep they are', () => {
    const overlapping = (deep: number) => [side('left', box(10, 10, 10)), side('right', box(10, 10, 10, [10 - deep, 0, 0]))] as const;
    const answer = ask('touch', ...overlapping(0.3));
    expect(answer.answer).toBe('overlap');
    expect(answer.overlapMm).toBeCloseTo(0.3, 2);
    expect(answer.notice).toMatchObject({ code: 'overlap', level: 'error' });
    expect(answers('touch', ...overlapping(0))).toBe('good');
    expect(answers('touch', ...overlapping(0.03))).toBe('good');
  });

  it('are so for every kind of fit, also when they would go in from another side', () => {
    expect(answers('slide', ...inSlot(-0.3))).toBe('overlap');
    expect(answers('press', ...inSlot(-0.03))).toBe('good');
    expect(answers('press', ...inSlot(-0.1))).toBe('overlap');
    expect(answers('slide', ...inSlot(0.2, 0.5))).toBe('overlap');
  });

  it('may be so by what a press fit asks for, all around: a corner is no deeper than its two sides', () => {
    const into = (gap: number) => answers('press', ...inFrame(12 + 2 * gap, 12 + 2 * gap));
    expect([-0.03, -0.045, -0.05, -0.08].map(into)).toEqual(['good', 'good', 'good', 'overlap']);
    // A corner that goes into a face has no side to go by: it is as deep as it is.
    const corner = (deep: number) => box(8, 8, 8, [-4, -4, -4]).applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(1, 1, 1).normalize(), new Vector3(1, 0, 0))).translate((deep - 4 * Math.sqrt(3)) / 1000, 0, 0);
    expect([0.04, 0.07].map((deep) => answers('touch', side('a', corner(deep)), side('b', box(4, 30, 30, [0, -15, -15]))))).toEqual(['good', 'overlap']);
  });

  it('are found when one is wholly inside of the other', () => {
    expect(answers('touch', side('nut', box(5, 5, 5, [10, 10, 10])), side('block', box(30, 30, 30)))).toBe('overlap');
  });
});

describe('parts that have to touch', () => {
  /** A lever that should reach a latch at x = 50. */
  const lever = (short: number) => [side('lever', box(50 - short, 4, 8, [0, 20, 0])), side('latch', box(6, 40, 8, [50, 0, 0]))] as const;

  it('do, or are said to be 0.5 mm short', () => {
    expect(answers('touch', ...lever(0))).toBe('good');
    expect(answers('touch', ...lever(0.04))).toBe('good');
    const answer = ask('touch', ...lever(0.5));
    expect(answer.answer).toBe('out-of-reach');
    expect(answer.gapMm).toBeCloseTo(0.5, 3);
    expect(answer.notice).toMatchObject({ code: 'out-of-reach', level: 'error' });
    expect(answer.notice!.message).toContain('0.5 mm');
  });

  it('are found far away too', () => {
    expect(ask('touch', ...lever(30)).gapMm).toBeCloseTo(30, 2);
  });

  it('touch also with round sides, and along crossed edges', () => {
    const upright = side('post', pin(5, 40, [0, 0, 0]));
    const lying = (gap: number) => side('rod', pin(5, 40, [0, -20, 0]).rotateZ(Math.PI / 2).translate(0, 0.02, 0.01 + gap / 1000));
    expect(answers('touch', upright, lying(0))).toBe('good');
    expect(ask('touch', upright, lying(0.5)).gapMm).toBeCloseTo(0.5, 1);
  });

  it('are asked about one place when it is given', () => {
    // A bar that rests on a post at its left end, and does not reach the stop at its right end.
    const bracket = side('bracket', extrude([[0, 0], [80, 0], [80, 30], [70, 30], [70, 5], [10, 5], [10, 20], [0, 20]], 10));
    const bar = side('bar', box(69, 5, 10, [0, 20, 0]));
    expect(answers('touch', bar, bracket)).toBe('good');
    expect(answers('touch', bar, bracket, { atM: [0.005, 0.02, 0.005] })).toBe('good');
    const answer = ask('touch', bar, bracket, { atM: [0.07, 0.022, 0.005] });
    expect(answer.answer).toBe('out-of-reach');
    expect(answer.gapMm).toBeCloseTo(1, 3);
    // A place where there is nothing of one of them.
    expect(ask('touch', bar, bracket, { atM: [0.04, 0.06, 0.005] })).toMatchObject({ answer: 'out-of-reach', gapMm: null });
  });

  it('is not in a wall that it only passes below, over the floor of another body', () => {
    // A tip 0.004 mm over a floor that leans by 6°, and 0.09 mm past a wall that ends right above it: straight back from the tip is the floor, and not the wall.
    const tip = extrude([[5.09, 0], [-5, 3], [-5, 1.3]], 10, -5);
    const floor = box(40, 5, 40, [-20, -5, -20]).rotateZ((-6 * Math.PI) / 180).translate(0.00509, -0.000004, 0);
    for (const wall of [box(5, 10, 20, [5, 0.1, -10]), box(5, 10, 20, [5, 0.06, -10])]) {
      for (const turn of [0, 1, 2]) {
        const sides = [tip, together(floor, wall)].map((mesh, i) => side(['tip', 'rest'][i]!, mesh.clone().rotateX(turn).rotateY(turn * 0.7))) as [PairSide, PairSide];
        expect([turn, ask('touch', ...sides)]).toEqual([turn, expect.objectContaining({ answer: 'good', gapMm: expect.closeTo(0.004, 3) })]);
      }
    }
  });

  it('counts how far an edge is in an edge, and not how thick it is what both have', () => {
    /** A ridge that goes up to there, so sharp. */
    const ridge = (sharpDeg: number) => extrude([[0, 0], [-8 * Math.tan((sharpDeg * Math.PI) / 360), -8], [8 * Math.tan((sharpDeg * Math.PI) / 360), -8]], 40, -20);
    for (const sharpDeg of [90, 60, 30, 20]) {
      for (const turnDeg of [90, 35, 12]) {
        for (const inMm of [0.03, 0.06, 0.14, 0.17, 0.4]) {
          const over = ridge(sharpDeg).rotateZ(Math.PI).rotateY((turnDeg * Math.PI) / 180).translate(0, -inMm / 1000, 0);
          const { answer, overlapMm } = ask('touch', side('under', ridge(sharpDeg)), side('over', over));
          expect([sharpDeg, turnDeg, inMm, answer, overlapMm]).toEqual([sharpDeg, turnDeg, inMm, ...(inMm > 0.05 ? ['overlap', expect.closeTo(inMm, 2)] : ['good', overlapMm])]);
        }
      }
    }
  });
});

describe('another printer', () => {
  it('whose outsides are 0.09 mm too wide needs 0.045 mm more on each side', () => {
    const measured: PrinterErrors = { outsideMm: 0.09, holeMm: -0.2, from: { outside: 'measured', hole: 'default' } };
    const answer = ask('slide', ...inSlot(0.17), {}, measured);
    expect(answer.wantedMm!.from).toBeCloseTo(0.195, 6);
    expect(answer.answer).toBe('too-tight');
    expect(answers('slide', ...inSlot(0.17))).toBe('good');
    // The limit is a usual value, moved by what was measured.
    expect(answer.notice!.evidence).toContainEqual({ name: 'Outsides come out', value: 0.09, unit: 'mm', from: 'measured' });
    expect(answer.notice!.evidence).toContainEqual({ name: 'Holes come out', value: -0.2, unit: 'mm', from: 'default' });
  });

  it('whose holes come out as drawn needs 0.1 mm less', () => {
    const answer = ask('slide', ...inSlot(0.1), {}, { outsideMm: 0, holeMm: 0, from: { outside: 'measured', hole: 'measured' } });
    expect(answer).toMatchObject({ answer: 'good' });
    expect(answer.wantedMm!.aim).toBeCloseTo(0.1, 6);
  });

  it('does not change what is bought', () => {
    const [bar, rail] = inSlot(0.1);
    // A bought rail has the slot that was drawn: its hole does not shrink.
    expect(answers('slide', bar, { ...rail, bought: true })).toBe('good');
    expect(answers('slide', bar, rail)).toBe('too-tight');
    // A bought bar does not grow.
    const wide: PrinterErrors = { outsideMm: 0.2, holeMm: -0.2, from: { outside: 'measured', hole: 'measured' } };
    expect(ask('slide', { ...bar, bought: true }, rail, {}, wide).wantedMm!.aim).toBeCloseTo(0.2, 6);
    expect(ask('slide', bar, rail, {}, wide).wantedMm!.aim).toBeCloseTo(0.3, 6);
  });

  it('does not change a gap along the height of the print: it says so', () => {
    const measured: PrinterErrors = { outsideMm: 0.09, holeMm: -0.2, from: { outside: 'measured', hole: 'measured' } };
    const upright = { up: new Vector3(1, 0, 0) };
    const [bar, rail] = inSlot(0.11);
    const answer = ask('slide', { ...bar, ...upright }, { ...rail, ...upright }, {}, measured);
    expect(answer.wantedMm!.aim).toBeCloseTo(0.2, 6);
    expect(answer.notice!.message).toMatch(/layer/);
  });
});

describe('parts that are printed in place', () => {
  it('may come out as one under 0.35 mm, at their nearest', () => {
    const near = ask('free', ...inSlot(0.3), { printedInPlace: true });
    expect(near.fuses).toMatchObject({ code: 'may-fuse', level: 'warn' });
    expect(ask('free', ...inSlot(0.4), { printedInPlace: true }).fuses).toBeNull();
    // As it was drawn, one side is nearer.
    expect(ask('free', ...inSlot(0.4, 0.2), { printedInPlace: true }).fuses).not.toBeNull();
    expect(ask('free', ...inSlot(0.3)).fuses).toBeNull();
  });
});

describe('a part that has no inside', () => {
  it('is not checked, and never good: the reason is given', () => {
    const [bar, rail] = inSlot(0.2);
    const why = (mesh: BufferGeometry) => {
      const answer = ask('slide', { ...bar, mesh }, rail);
      expect(answer).toMatchObject({ answer: 'unchecked', gapMm: null, notice: { code: 'unchecked-fit', level: 'unchecked' } });
      return answer.notice!.message;
    };
    expect(why(without(bar.mesh, 2))).toMatch(/was not checked: the mesh of “bar” is not closed/);
    expect(why(insideOut(bar.mesh))).toMatch(/“bar” is inside out/);
    expect(why(together(bar.mesh, bar.mesh))).toMatch(/faces of “bar” are there twice/);
    // All of its other checks stop there too.
    expect(why(box(0.6, 0.6, 0.6, [0.2, 2, 0]))).toMatch(/“bar” is next to nothing/);
    expect(why(crossed(10))).toMatch(/“bar” goes across itself, and a piece of it is inside out/);
  });

  it('is not checked either when it would touch right there: a piece that is inside out may be solid, or a hole', () => {
    // Against the lobe, and 2 mm into it.
    for (const x of [0, -2]) expect(ask('touch', side('a', crossed(10)), side('b', box(10, 6, 10, [x, 23, 0])))).toMatchObject({ answer: 'unchecked', notice: { level: 'unchecked' } });
  });
});

describe('solids in the same place', () => {
  const inEachOther = (a: BufferGeometry, b: BufferGeometry) => {
    const answer = ask('touch', side('a', a), side('b', b));
    expect(answer).toMatchObject({ answer: 'overlap', notice: { code: 'overlap', level: 'error' } });
    return answer.overlapMm;
  };

  it('are in each other, also when their faces are the same, or nearly', () => {
    const cube = box(16, 16, 16);
    expect(inEachOther(cube, box(16, 16, 16))).toBeCloseTo(16, 1);
    expect(inEachOther(cube, box(16, 16, 16, [0.02, 0, 0]))).toBeCloseTo(16, 1);
    expect(inEachOther(cube, box(15.96, 15.96, 15.96, [0.02, 0.02, 0.02]))).toBeCloseTo(16, 1);
    expect(inEachOther(cube, fine(16, 16, 16, [8, 8, 8], 9))).toBeCloseTo(16, 1);
    // It is no less so for a hair more than what is left alone.
    expect(inEachOther(cube, box(16, 16, 16, [0.1, 0, 0]))).toBeGreaterThan(15);
  });

  it('are found one by one: one of several bodies, a pin that both parts have, a thin sheet', () => {
    const block = box(16, 16, 16);
    const nut = box(5, 5, 5, [30, 0, 0]);
    expect(inEachOther(together(block, nut), nut.clone())).toBeCloseTo(5, 1);
    expect(inEachOther(block, together(box(8, 16, 16), box(8, 16, 16, [8, 0, 0])))).toBeGreaterThan(7.9);
    const pinned = (y: number) => together(box(30, 5, 30, [0, y, 0]), pin(2, 10, [15, 5, 15]));
    expect(inEachOther(pinned(0), pinned(15))).toBeGreaterThan(3.9);
    expect(inEachOther(box(30, 0.3, 30), box(30, 0.3, 30))).toBeCloseTo(0.3, 2);
  });

  it('are not where they only meet: along a face, along an edge, in a hollow, or flush with each other', () => {
    const cube = box(16, 16, 16);
    for (const other of [box(16, 16, 16, [16, 0, 0]), box(16, 16, 16, [16, 16, 0]), box(16, 8, 30, [16, 4, -3]), fine(16, 16, 16, [24, 8, 8], 9)]) expect(answers('touch', side('a', cube), side('b', other))).toBe('good');
    const hollow = (w: number) => together(box(30, 30, 30), insideOut(box(w, w, w, [15 - w / 2, 15 - w / 2, 15 - w / 2])));
    expect(ask('touch', side('a', box(10, 10, 10, [10, 10, 10])), side('b', hollow(11.4)))).toMatchObject({ answer: 'out-of-reach', gapMm: 0.7 });
    expect(ask('slide', side('a', box(10, 10, 10, [10, 10, 10])), side('b', hollow(10.4)))).toMatchObject({ answer: 'good', gapMm: 0.2 });
    expect(answers('touch', side('a', box(10, 10, 10, [10, 10, 10])), side('b', hollow(10)))).toBe('good');
  });

  it('are found where two ridges cross, however little', () => {
    const turned = (axis: Vector3) => new Quaternion().setFromAxisAngle(axis, Math.PI / 4);
    const low = box(10, 10, 80, [-5, -5, -40]).applyQuaternion(turned(new Vector3(0, 0, 1))).translate(0, -0.005 * Math.SQRT2, 0);
    const crossing = (deep: number) => [side('low', low), side('high', box(80, 10, 10, [-40, -5, -5]).applyQuaternion(turned(new Vector3(1, 0, 0))).translate(0.00331, 0.005 * Math.SQRT2 - deep / 1000, 0.00173))] as const;
    expect(answers('touch', ...crossing(0))).toBe('good');
    // As far as one has to go up to be out of the other, though what both have is no thicker than 0.12 sin 45°.
    expect(ask('touch', ...crossing(0.12))).toMatchObject({ answer: 'overlap', overlapMm: expect.closeTo(0.12, 3) });
    expect(ask('touch', ...crossing(-0.3)).gapMm).toBeCloseTo(0.3, 2);
  });
});

/** A bar of 12 mm along Z through a frame. */
const inFrame = (w: number, h: number, more: Partial<PairSide> = {}): [PairSide, PairSide] => [side('bar', box(12, 12, 25, [-6, -6, -12.5]), more), side('frame', cutThrough(square(26), [square(w, h)], 20, -10), more)];
/** Its outsides come out 0.3 mm too wide, and its holes 0.2 mm too narrow. */
const MEASURED: PrinterErrors = { outsideMm: 0.3, holeMm: -0.2, from: { outside: 'measured', hole: 'measured' } };

describe('a part that is held in several ways', () => {
  it('is judged by each of them, with what was measured for that way', () => {
    // Printed upright: across X it needs 0.15 + 0.3 / 2, and along the height no more than 0.15.
    for (const high of [12.33, 12.8]) {
      const answer = ask('slide', ...inFrame(12.4, high), {}, MEASURED);
      expect(answer).toMatchObject({ answer: 'too-tight', gapMm: 0.2, way: [1, 0, 0], measured: true, wantedMm: { from: 0.3, aim: 0.35, to: 0.425 } });
      expect(answer.notice!.message).toMatch(/0\.2 mm on each side along x, where 0\.3 to 0\.425 mm are wanted/);
    }
    expect(ask('slide', ...inFrame(12.7, 12.33), {}, MEASURED)).toMatchObject({ answer: 'good' });
  });

  it('says that the coupon knows nothing of the height, also when it is good', () => {
    const upright = ask('slide', ...inFrame(12.7, 12.33), {}, MEASURED);
    expect(upright.remark).toMatch(/along the height of the print.*coupon/i);
    // Also where another way leaves it less.
    expect(ask('slide', ...inFrame(12.4, 12.5))).toMatchObject({ answer: 'good', way: [1, 0, 0], remark: expect.stringMatching(/^Along the height of the print it has 0\.25 mm on each side: /) });
    // Lying down, both ways are across the plate.
    const flat = ask('slide', ...inFrame(12.7, 12.7, { up: new Vector3(0, 0, 1) }), {}, MEASURED);
    expect(flat).toMatchObject({ answer: 'good', measured: true, remark: null });
  });

  it('is measured right when its sides are not in front of each other, wherever it was drawn', () => {
    for (const sides of [3, 5, 6, 7, 9]) {
      for (const [x, y] of [[0, 0], [0.07, -0.04]] as const) {
        const plate = side('plate', cutThrough(square(40), [regular(sides, 8.14)], 12));
        const peg = side('peg', cutThrough(regular(sides, 8, [x, y]), [], 20, -4));
        expect(Math.abs(ask('slide', peg, plate).gapMm! - 0.14), `${sides} sides`).toBeLessThan(0.003);
        expect(answers('slide', peg, plate)).toBe('too-tight');
      }
    }
  });

  it('is stopped by its ridges as by its sides', () => {
    // A square bar on its edge in a square tunnel, with more room at its ends.
    const turned = box(10, 10, 30, [-5, -5, -15]).applyQuaternion(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 4));
    const tunnel = (gap: number) => together(box(40, 40, 60, [-20, -20, -30]), insideOut(box(10 * Math.SQRT2 + 2 * gap, 10 * Math.SQRT2 + 2 * gap, 30.5, [-5 * Math.SQRT2 - gap, -5 * Math.SQRT2 - gap, -15.25])));
    expect(ask('slide', side('bar', turned), side('tunnel', tunnel(0.05)))).toMatchObject({ answer: 'too-tight', gapMm: 0.05 });
    expect(ask('slide', side('bar', turned), side('tunnel', tunnel(0.2)))).toMatchObject({ answer: 'good', gapMm: 0.2 });
  });

  it('is stopped where two long edges cross, also among many others', () => {
    // A bar on its edge: 0.2 mm from a wall on both sides, and 0.05 mm from a ridge across it over and under it. Both parts have 60 fins elsewhere.
    const half = 5 * Math.SQRT2;
    const onEdge = (long: number, axis: Vector3) => box(...((axis.x ? [long, 10, 10] : [10, 10, long]) as [number, number, number]), axis.x ? [-long / 2, -5, -5] : [-5, -5, -long / 2]).applyQuaternion(new Quaternion().setFromAxisAngle(axis, Math.PI / 4));
    const fins = (y: number, z: number, h: number) => Array.from({ length: 60 }, (_, i) => box(60, h, 0.3, [-30, y, z + i / 2]));
    const [x, z] = [5.6, 11.4];
    const bar = side('bar', together(onEdge(80, new Vector3(0, 0, 1)).translate(x / 1000, 0, 0), ...fins(-20, -75, 40)));
    const ridge = (y: number) => onEdge(80, new Vector3(1, 0, 0)).translate(0, y / 1000, z / 1000);
    const frame = (gap: number) => side('frame', together(ridge(2 * half + gap), ridge(-2 * half - gap), box(2, 10, 40, [x + half + 0.2, -5, -10]), box(2, 10, 40, [x - half - 2.2, -5, -10]), ...fins(16, -40, 3)));
    expect(ask('slide', bar, frame(0.05))).toMatchObject({ answer: 'too-tight', gapMm: 0.05, way: [0, 1, 0] });
    expect(ask('slide', bar, frame(0.4))).toMatchObject({ answer: 'good', gapMm: 0.2, way: [1, 0, 0] });
    // It makes no difference that it lies on the lower one.
    const lying = side('bar', bar.mesh.clone().translate(0, -0.00005, 0));
    expect(ask('slide', lying, frame(0.05))).toMatchObject({ answer: 'too-tight', gapMm: 0.05, way: [0, 1, 0] });
  });

  it('is not stopped by what it only slides along: a bar in the corner of a hole touches the rim of it, and can still go up', () => {
    const [w, h] = [17.038, 19.583];
    const lying = (right: number, over: number, long: number) => {
      const [x, y] = [(w + 2 * right) / 2, (h + 2 * over) / 2];
      const bar = side('bar', box(w, h, long, [-x, y - h, -long / 2]));
      return [side('frame', cutThrough(square(36.332, 26.375), [square(2 * x, 2 * y)], 16.107, -8.053)), bar] as const;
    };
    // 0.92 mm and 0.27 mm on each side. It was held by the rim, with nothing on each side: good for a press fit.
    for (const long of [17.862, 30]) {
      const pair = lying(0.9183, 0.2723, long);
      expect(ask('press', ...pair)).toMatchObject({ answer: 'too-loose', gapMm: expect.closeTo(0.272, 2), way: [0, 1, 0] });
      expect(ask('press', pair[1], pair[0])).toMatchObject({ answer: 'too-loose', gapMm: expect.closeTo(0.272, 2), way: [0, 1, 0] });
      expect(ask('slide', ...pair).answer).toBe('good');
    }
    // And by 0.0006 mm too wide, it is held by these two sides alone.
    expect(ask('press', ...lying(0.0698, -0.0006, 28.956))).toMatchObject({ answer: 'good', gapMm: expect.closeTo(0, 2), way: [0, 1, 0] });
  });

  it('is stopped by its corners in a round hole, straight and not aslant', () => {
    // Each corner is 0.016 mm from the middle of a flat.
    const half = 7.411;
    const sides = 64;
    const hole = regular(sides, half * Math.SQRT2 + 0.016).map(([x, y]): [number, number] => [(x - y) * Math.SQRT1_2, (x + y) * Math.SQRT1_2]);
    const turn = new Quaternion().setFromAxisAngle(new Vector3(0.4, -0.3, 0.9).normalize(), 1.1);
    const pair = [side('bar', box(2 * half, 2 * half, 20, [0.0017 - half, -0.0008 - half, -10])), side('plate', cutThrough(square(40, 41), [hole], 12, -6))].map((one) => side(one.part.id, one.mesh.applyQuaternion(turn), { up: new Vector3(1, 0, 0).applyQuaternion(turn) })) as [PairSide, PairSide];
    const reading = done(readPair(...pair, { kind: 'snug' }));
    const near = reading.meetings!.filter(({ mm }) => mm < 0.1);
    expect(near.length).toBeGreaterThan(3);
    for (const { way, mm } of near) {
      const [x, y] = way.clone().applyQuaternion(turn.clone().invert()).toArray().map(Math.abs) as [number, number];
      // Or a side of the bar is in front of the wall, beside the corner. That is farther.
      if (Math.max(x, y) > 0.999) expect(mm).toBeGreaterThan(0.02);
      else expect([mm, x, y]).toEqual([expect.closeTo(0.016, 2), expect.closeTo(Math.SQRT1_2, 2), expect.closeTo(Math.SQRT1_2, 2)]);
    }
    expect(reading.isHeld).toBe(true);
  });

  it('may touch all around by its corners alone: that is no gap, and not nothing within reach', () => {
    // Each corner of the bar is on the middle of a flat of the hole.
    const corners = (sides: number, toCorner: number) => regular(sides, toCorner * Math.cos(Math.PI / sides));
    for (const sides of [8, 16]) {
      const bar = side('bar', extrude(corners(sides, 6), 20, -10));
      const plate = side('plate', cutThrough(square(30, 31), [regular(64, 6).map(([x, y]): [number, number] => [x * Math.cos(Math.PI / sides) - y * Math.sin(Math.PI / sides), x * Math.sin(Math.PI / sides) + y * Math.cos(Math.PI / sides)])], 12, -6));
      for (const pair of [[bar, plate], [plate, bar]] as const) {
        expect([sides, ask('press', ...pair)]).toEqual([sides, expect.objectContaining({ answer: 'good', gapMm: expect.closeTo(0, 2), held: true })]);
        expect([sides, ask('slide', ...pair)]).toEqual([sides, expect.objectContaining({ answer: 'too-tight', gapMm: expect.closeTo(0, 2), held: true })]);
      }
    }
  });

  it('may lie on the floor of a groove with leaning walls: it is measured from the middle of the three', () => {
    // The walls lean over it by 45°. So much off them, and nothing off the floor: from there, each side has 1 / (1 + cos 45°) of that.
    // Their gap is not one of the height of the print: at 45°, a wall is made of the outlines of its layers.
    const tail = side('tail', extrude([[-10, 0], [10, 0], [5, 5], [5, 9], [-5, 9], [-5, 5]], 30, -15));
    const groove = (off: number) => {
      const k = off * Math.SQRT2;
      return side('groove', extrude([[-20, -10], [20, -10], [20, 5], [5 + k, 5], [10 + k, 0], [-10 - k, 0], [-5 - k, 5], [-20, 5]], 30, -15));
    };
    for (const off of [0.2, 0.35]) {
      const expected = { answer: off > 0.3 ? 'good' : 'too-tight', gapMm: expect.closeTo(off / (1 + Math.SQRT1_2), 2), held: true, remark: null };
      expect(ask('slide', tail, groove(off))).toMatchObject(expected);
      expect(ask('slide', groove(off), tail)).toMatchObject(expected);
    }
  });

  it('is stopped by what is small, also among many faces', () => {
    // 0.2 mm on each side, and a rib of 1 mm on one of them that leaves 0.05: it can move by 0.25 in all.
    const slot = (...more: BufferGeometry[]) => together(fine(10, 30, 80, [-10, 10, 0], 24), fine(10, 30, 80, [10, 10, 0], 24), box(40, 4, 80, [-20, -8.5, -40]), ...more);
    const bar = side('bar', fine(9.6, 20, 60, [0, 10, 0], 24));
    expect(ask('slide', bar, side('slot', slot()))).toMatchObject({ answer: 'good', gapMm: 0.2 });
    expect(ask('slide', bar, side('slot', slot(box(1, 1, 1, [4.85, 11.8, 7.2]))))).toMatchObject({ answer: 'too-tight', gapMm: 0.125 });
  });
});

describe('a part between sides that lean', () => {
  /** Two walls that lean, each so far away: the part is drawn so far beside the middle. */
  const wedge = (leanDeg: number, gap: number, aside: number, floor = 4, lid = 4, long = 30): [PairSide, PairSide] => {
    const lean = (leanDeg * Math.PI) / 180;
    const at = (y: number, more = 0) => 5 + y * Math.tan(lean) + more / Math.cos(lean);
    const sides = (low: number, high: number, more: number): [number, number][] => [[-at(low, more), low], [at(low, more), low], [at(high, more), high], [-at(high, more), high]];
    return [side('wedge', extrude(sides(0, 12, 0), long, -long / 2).translate(aside / 1000, 0, 0)), side('frame', cutThrough([[-24, -10], [24, -10], [24, 22], [-24, 22]], [sides(-floor, 12 + lid, gap)], 20, -10))];
  };

  it('has the same on each side, wherever it is drawn across, and the answer says which way it can go off', () => {
    for (const leanDeg of [6.5, 15, 27]) {
      for (const aside of [0, 0.15]) {
        const answer = ask('slide', ...wedge(leanDeg, 0.2, aside));
        expect([leanDeg, aside, answer]).toEqual([leanDeg, aside, expect.objectContaining({ answer: 'good', gapMm: expect.closeTo(0.2, 2), held: true })]);
        expect(answer.remark).toBe('Nothing holds it along y: that way, it is taken as it is drawn.');
      }
      // From the nearer side only, it looked good.
      expect([leanDeg, ask('slide', ...wedge(leanDeg, 0.45, 0.25))]).toEqual([leanDeg, expect.objectContaining({ answer: 'too-loose', gapMm: expect.closeTo(0.45, 2), held: true })]);
    }
  });

  it('is held as between straight ones when they lean by less than 6°, and has no more room by going up a little', () => {
    for (const leanDeg of [0.3, 2, 4.4, 5.6]) {
      for (const aside of [0, 0.1, 0.19]) {
        for (const floor of [0, 0.3, 4]) expect([leanDeg, aside, floor, ask('slide', ...wedge(leanDeg, 0.2, aside, floor))]).toEqual([leanDeg, aside, floor, expect.objectContaining({ answer: 'good', gapMm: expect.closeTo(0.2, 2), held: true, remark: null })]);
      }
      expect([leanDeg, answers('free', ...wedge(leanDeg, 0.262, 0.2))]).toEqual([leanDeg, 'too-tight']);
    }
  });

  it('is held across when they hardly lean, though what is over it counts a little too', () => {
    // It has the most room 0.1 mm higher up: as much over it as on each side.
    for (const aside of [0, 0.1]) expect(ask('slide', ...wedge(2, 0.2, aside, 0.3, 0.3))).toMatchObject({ answer: 'good', gapMm: expect.closeTo(0.203, 2), held: true, way: [1, expect.closeTo(0, 1), 0] });
  });

  it('may stand on its floor, or a hair over it: it is free to leave it', () => {
    for (const floor of [0, 0.03, 0.4]) for (const aside of [0, 0.15]) expect([floor, aside, ask('slide', ...wedge(15, 0.2, aside, floor))]).toEqual([floor, aside, expect.objectContaining({ answer: 'good', gapMm: expect.closeTo(0.2, 2), held: true, remark: 'Nothing holds it along y: that way, it is taken as it is drawn.' })]);
    // Without sides, it counts.
    expect(ask('slide', ...wedge(40, 0.2, 0, 0.03))).toMatchObject({ answer: 'too-tight', gapMm: 0.03, held: false, way: [0, 1, 0] });
  });

  it('is held the same whether it ends in the frame, right with it, or a hair past it', () => {
    for (const long of [12, 19.82, 20, 20.003, 30]) {
      for (const floor of [0, 0.03]) expect([long, floor, ask('slide', ...wedge(15, 0.2, 0.1, floor, 4, long))]).toEqual([long, floor, expect.objectContaining({ answer: 'good', gapMm: expect.closeTo(0.2, 2), held: true })]);
    }
  });

  it('is over its floor by what is straight under it: what its sides take more on this printer has the floor beside them, and not in front', () => {
    const wide: PrinterErrors = { outsideMm: 0.34, holeMm: -0.38, from: { outside: 'measured', hole: 'measured' } };
    for (const leanDeg of [35, 45]) {
      for (const [floor, answer] of [[0.1, 'too-tight'], [0.2, 'good'], [0.3, 'too-loose'], [0.35, 'too-loose']] as const) {
        for (const pair of [wedge(leanDeg, 1, 0.3, floor), wedge(leanDeg, 1, 0, floor).reverse()] as [PairSide, PairSide][]) {
          expect([leanDeg, floor, ask('slide', ...pair, {}, wide)]).toEqual([leanDeg, floor, expect.objectContaining({ answer, gapMm: expect.closeTo(floor, 3), held: false, way: [0, 1, 0] })]);
        }
      }
    }
  });

  it('does not stay there by force', () => {
    const answer = ask('snug', ...wedge(15, 0.1, 0));
    expect(answer).toMatchObject({ answer: 'unchecked', gapMm: 0.1 });
    expect(answer.why).toBe('nothing holds one in the other along y, and a snug fit takes that to stay');
    // Under 6° it does, as between straight walls.
    expect(ask('snug', ...wedge(4, 0.1, 0))).toMatchObject({ answer: 'good', remark: null });
  });

  it('only lies on them when they lean a lot, as in the corner of two walls: that is as it is drawn', () => {
    const cube = side('cube', box(10, 10, 10, [0, 0, 0]));
    const corner = side('corner', extrude([[-5, -5], [20, -5], [20, -0.9], [-0.2, -0.9], [-0.2, 20], [-5, 20]], 10));
    for (const pair of [[cube, corner], [corner, cube]] as const) {
      const answer = ask('slide', ...pair);
      expect(answer).toMatchObject({ answer: 'good', gapMm: 0.2, held: false });
      expect(answer.remark).toBe('Nothing holds it from the other side: this is the gap as it is drawn.');
    }
  });
});

describe('a point in a pit', () => {
  /** A flat bar with a point at each end, between two pits that are so much wider. It is so far from the bottom of each: under 0, it is too long. */
  const pointed = (pointDeg: number, pitDeg: number, mm: number, high: number): [PairSide, PairSide] => {
    const slope = (deg: number) => Math.tan((deg * Math.PI) / 180);
    const tip = 10 + 2.5 / slope(pointDeg);
    const [bottom, wide] = [tip + mm, 6 * slope(pitDeg)];
    const pit = [[bottom, 0], [bottom - 6, wide], [bottom + 6, wide], [bottom + 6, -wide], [bottom - 6, -wide]] as [number, number][];
    const bar = extrude([[-tip, 0], [-10, -2.5], [10, -2.5], [tip, 0], [10, 2.5], [-10, 2.5]], high, -high / 2);
    return [side('bar', bar), side('pits', together(extrude([...pit].reverse(), 12, -6), extrude(pit.map(([x, y]): [number, number] => [-x, y]), 12, -6)))];
  };
  /** The pits are 12 mm high, and the bar is less, as much or more. */
  const PITS = ([[20, 40], [30, 45], [15, 70]] as const).flatMap(([pointDeg, pitDeg]) => [8, 12, 20].map((high) => ({ pointDeg, pitDeg, high })));
  /** There, no face is straight in front of another one: it is as far from each side of the pit as it is straight out of that. */
  const straight = (pitDeg: number, mm: number) => expect.closeTo(mm * Math.sin((pitDeg * Math.PI) / 180), 2) as number;

  it('has the room that is straight out of the sides of the pit, and as much less than nothing when it is too long', () => {
    for (const { pointDeg, pitDeg, high } of PITS) {
      for (const mm of [0.3, 0.05, -0.02, -0.05]) expect([pointDeg, high, mm, ask('press', ...pointed(pointDeg, pitDeg, mm, high)).gapMm]).toEqual([pointDeg, high, mm, straight(pitDeg, mm)]);
    }
  });

  it('is never good when it is too long for that, nor when it should only touch', () => {
    for (const { pointDeg, pitDeg, high } of PITS) {
      for (const kind of ['press', 'touch'] as const) {
        for (const mm of [-0.1, -0.12, -0.2, -0.5]) {
          const { answer, overlapMm } = ask(kind, ...pointed(pointDeg, pitDeg, mm, high));
          expect([kind, pointDeg, high, mm, answer, overlapMm]).toEqual([kind, pointDeg, high, mm, 'overlap', straight(pitDeg, -mm)]);
        }
      }
    }
  });
});

describe('a fit that is asked about one place', () => {
  const HERE = { atM: [0, 0, 0] } satisfies Partial<Fit>;
  /** 0.6 mm over the rail, and from x = `from` on only `low`. */
  const lever = (from: number, low: number) => side('lever', extrude([[-20, 0.6], [from, 0.6], [from, low], [20, low], [20, 6], [-20, 6]], 8, -4));
  const rail = (each = 1) => side('rail', fine(40, 6, 8, [0, -3, 0], each));

  it('goes by what is within 10 mm of it, and by nothing beside that, whichever part is first and however it is split', () => {
    for (const from of [9.9, 10.05, 10.1, 10.2]) {
      const isIn = from < 10;
      for (const each of [1, 2, 4, 8, 16]) {
        for (const [kind, low, far] of [['touch', 0, 'out-of-reach'], ['slide', 0.2, 'too-loose']] as const) {
          const wanted = expect.objectContaining({ answer: isIn ? 'good' : far, gapMm: isIn ? low : 0.6 });
          const pair = [lever(from, low), rail(each)] as const;
          expect([from, each, kind, ask(kind, ...pair, HERE), ask(kind, pair[1], pair[0], HERE)]).toEqual([from, each, kind, wanted, wanted]);
        }
      }
    }
  });

  it('is never good by what begins a hair beside that', () => {
    for (let i = 0; i < 80; i++) {
      const from = 10.01 + 0.005 * i;
      // At 0.2 mm, they slide. At 0 they touch, and so they do when they are 0.03 mm in each other.
      for (const [kind, low] of [['touch', 0], ['touch', -0.03], ['slide', 0.2]] as const) {
        const pair = [lever(from, low), rail()] as const;
        expect([from, kind, low, answers(kind, pair[i % 2]!, pair[1 - (i % 2)]!, HERE)]).toEqual([from, kind, low, kind === 'touch' ? 'out-of-reach' : 'too-loose']);
      }
    }
  }, 60_000);

  it('takes both ends of a gap to be there', () => {
    // Two faces across x, on both sides of x = 10 mm: 0.2 mm apart, or so near that they touch.
    const faces = (a: number, b: number) => [side('a', box(10, 10, 10, [a - 10, -5, -5])), side('b', box(10, 10, 10, [b, -5, -5]))] as const;
    for (const [kind, gap] of [['slide', 0.2], ['touch', 0.04]] as const) {
      const said = (a: number) => [faces(a, a + gap), [...faces(a, a + gap)].reverse() as [PairSide, PairSide]].map(([one, other]) => ask(kind, one, other, HERE));
      for (const answer of said(10.01 - gap / 2)) expect([kind, answer.answer, answer.notice?.message]).toEqual([kind, 'out-of-reach', expect.stringMatching(/within 10 mm of the place that was given/)]);
      for (const answer of said(9.9 - gap)) expect([kind, answer.answer, answer.gapMm]).toEqual([kind, 'good', gap]);
    }
  });

  it('does not go by an edge that crosses another one beside that', () => {
    // A roof upside down along x, over a ridge that goes across it at x = `at`, 0.2 mm under it. Else, there are 0.6 mm between the two.
    const roof = side('roof', extrude([[0, 0], [4, 4], [-4, 4]], 40, -20).rotateY(Math.PI / 2));
    const ridge = (at: number) => side('ridge', together(extrude([[at, -0.2], [at - 3, -3.2], [at + 3, -3.2]], 8, -4), box(40, 4, 8, [-20, -7.2, -4]), box(10, 2.6, 8, [-5, -3.2, -4])));
    for (const at of [10.05, 10.2, 10.4]) for (const pair of [[roof, ridge(at)], [ridge(at), roof]] as const) expect([at, ask('slide', ...pair, HERE)]).toEqual([at, expect.objectContaining({ answer: expect.not.stringMatching(/^good$/) })]);
    for (const pair of [[roof, ridge(9.8)], [ridge(9.8), roof]] as const) expect(ask('slide', ...pair, HERE)).toMatchObject({ answer: 'good', gapMm: 0.2 });
  });
});

describe('a part that nothing holds from the other side', () => {
  const faces = (gap: number): [PairSide, PairSide] => [side('a', box(16, 16, 16)), side('b', box(16, 16, 16, [16 + gap, 0, 0]))];

  it('has the gap that is drawn, and the answer says so', () => {
    const answer = ask('slide', ...faces(0.2));
    expect(answer).toMatchObject({ answer: 'good', gapMm: 0.2, held: false, way: [1, 0, 0] });
    expect(answer.remark).toMatch(/^Nothing holds it from the other side: this is the gap as it is drawn\.$/);
    const over = [side('a', box(16, 16, 16)), side('b', box(16, 16, 16, [0, 16.2, 0]))] as const;
    expect(ask('slide', ...over).remark).toMatch(/^Nothing holds it .* as it is drawn\. Along the height of the print it has 0\.2 mm: that comes out in steps/);
    expect(ask('slide', ...inSlot(0.2))).toMatchObject({ held: true, remark: null });
    // Around one place, no more is known than what is there: here both sides are, 1 and 9 mm away.
    expect(ask('slide', ...inSlot(0.2), { atM: [0.001, 0.006, 0.015] }).remark).toBeNull();
    const wide = [side('bar', box(29.6, 8, 30, [0.2, 2, 0])), side('rail', extrude([[-10, -10], [40, -10], [40, 20], [30, 20], [30, 0], [0, 0], [0, 20], [-10, 20]], 30))] as const;
    expect(ask('slide', ...wide, { atM: [0, 0.006, 0.015] }).remark).toMatch(/^Nothing holds it from the other side within 10 mm of the place that was given: /);
  });

  it('does not stay where it is pressed: a press or a snug fit takes two sides', () => {
    for (const [kind, gap] of [['press', 0.05], ['snug', 0.1]] as const) {
      const answer = ask(kind, ...faces(gap));
      expect(answer).toMatchObject({ answer: 'unchecked', gapMm: gap, notice: { level: 'unchecked' } });
      expect(answer.why).toMatch(/nothing holds one in the other/);
      expect(ask(kind, ...inSlot(gap))).toMatchObject({ answer: 'good', held: true });
      // Too far is too far all the same.
      expect(ask(kind, ...faces(1)).answer).toBe('too-loose');
    }
  });

  it('is stopped by what it leans on, and not from the side, where its corner is right at the edge of that', () => {
    // Turned as it stands, then tilted about the edge of the block: its underside holds that whole edge, and is stopped straight across itself.
    // This printer adds 0.15 mm on each side, but only along the plate: hardly anything that way. From the side, it would be too tight.
    const wide: PrinterErrors = { outsideMm: 0.3, holeMm: -0.2, from: { outside: 'measured', hole: 'measured' } };
    const turn = (axis: Vector3, deg: number) => new Quaternion().setFromAxisAngle(axis, (deg * Math.PI) / 180);
    const block = side('block', box(20, 12, 12, [-10, -12, -12]));
    for (const yaw of [10, 15]) {
      for (const tilt of [2, 5, 10]) {
        // Its corner is on the block, or so far into it.
        for (const inMm of [0, 1e-4, 3e-4, 9e-4]) {
          const leaning = side('leaning', box(16, 10, 10).applyQuaternion(turn(new Vector3(0, 1, 0), yaw)).applyQuaternion(turn(new Vector3(1, 0, 0), tilt)).translate(0, -inMm / 1000, -inMm / 1000));
          expect([yaw, tilt, inMm, answers('press', block, leaning, {}, wide), answers('press', leaning, block, {}, wide)]).toEqual([yaw, tilt, inMm, 'unchecked', 'unchecked']);
        }
      }
    }
  });
});

describe('what is shown of a fit that is not right', () => {
  it('is the two sides of the gap, and nothing of what is behind them', () => {
    // The walls of the rail are 2 mm thick: their outsides are near the bar too.
    const { notice } = ask('slide', inSlot(0.11)[0], side('rail', extrude([[-2, -2], [12, -2], [12, 10], [10, 10], [10, 0], [0, 0], [0, 10], [-2, 10]], 30)));
    const xOf = (i: number) => notice!.marks[i]!.points!.filter((_, k) => k % 3 === 0);
    for (const x of xOf(0)) expect(Math.min(Math.abs(x - 0.11), Math.abs(x - 9.89))).toBeLessThan(0.01);
    for (const x of xOf(1)) expect(Math.min(Math.abs(x), Math.abs(x - 10))).toBeLessThan(0.01);
    for (const i of [0, 1]) expect(xOf(i).length).toBeGreaterThan(50);
  });
});

/** Three pins of so many sides, a little turned, on a bar 2 mm over the plate that they are in. */
function pinned(corners: number, gap: number): [PairSide, PairSide] {
  const at = [[0, 0], [34.8, 1.37], [69.6, 0]] as const;
  const [cos, sin] = [Math.cos(0.226), Math.sin(0.226)];
  const outline = (toSide: number, [x, y]: readonly [number, number]) => regular(corners, toSide).map(([u, v]): [number, number] => [x + u * cos - v * sin, y + u * sin + v * cos]);
  const pins = at.map((place) => extrude(outline(7.13, place), 9, 1));
  return [side('pins', together(...pins, box(109, 30, 4, [-20, -15, 7.7]))), side('plate', cutThrough([[-30, -25], [100, -25], [100, 25.3], [-30, 25.1]], at.map((place) => outline(7.13 + gap, place)), 5.7))];
}

describe('which of the two goes around the other', () => {
  it('is read on their shapes, and never on which one is named first', () => {
    const [bar, rail] = inSlot(0.1);
    // A bought rail has the slot that was drawn, and a bought bar the size.
    for (const [a, b, answer] of [[bar, { ...rail, bought: true }, 'good'], [{ ...bar, bought: true }, rail, 'too-tight']] as const) expect([answers('slide', a, b), answers('slide', b, a)]).toEqual([answer, answer]);
  });

  it('is not checked when the shapes do not say, and it matters', () => {
    // Two faces, 0.19 mm apart. If the bought one is around the printed one, that is too tight on this printer.
    const printed = side('printed', box(16, 16, 16));
    const bought = (x: number) => side('bought', box(16, 16, 16, [16 + x, 0, 0]), { bought: true });
    const both = (x: number) => [ask('slide', printed, bought(x), {}, MEASURED), ask('slide', bought(x), printed, {}, MEASURED)];
    for (const answer of both(0.19)) {
      expect(answer).toMatchObject({ answer: 'unchecked', gapMm: 0.19, wantedMm: null, notice: { code: 'unchecked-fit', level: 'unchecked' } });
      expect(answer.notice!.message).toMatch(/which of the two goes around the other/);
    }
    // Where it does not matter, there is an answer.
    for (const answer of both(0.25)) expect(answer.answer).toBe('good');
    for (const answer of both(0.05)) expect(answer.answer).toBe('too-tight');
    // Two printed parts come out the same whichever is around the other.
    expect(answers('slide', printed, side('other', box(16, 16, 16, [16.19, 0, 0])))).toBe('good');
  });

  it('is the one that has the other on more of its sides, when each is between two sides of the other', () => {
    // Two pins of 10 mm in two holes, and only 4 mm between them.
    const hole = (x: number, y: number, gap: number): [number, number][] => square(10 + 2 * gap).map(([u, v]) => [u + x, v + y]);
    const plate = (gap: number, more: Partial<PairSide> = {}) => side('plate', cutThrough([[-10, -15], [35, -15], [35, 15.3], [-10, 15.1]], [hole(0, 0, gap), hole(14, 0.7, gap)], 6), more);
    const pins = (more: Partial<PairSide> = {}) => side('pins', together(box(10, 10, 16, [-5, -5, -5]), box(10, 10, 16, [9, -4.3, -5]), box(26, 12, 4, [-6, -6, -8.9])), more);
    const bought = { bought: true };
    for (const [a, b, answer] of [[pins(), plate(0.1, bought), 'good'], [pins(bought), plate(0.1), 'too-tight'], [pins(bought), plate(0.2), 'good'], [pins(), plate(0.2, bought), 'too-loose']] as const) {
      expect([answers('slide', a, b), answers('slide', b, a)]).toEqual([answer, answer]);
    }
    // A bought ring on a printed post, in a printed case: the case is around both of them, and far from the ring.
    const cased = side('case', together(pin(3.9, 12, [0, 2, 0]), box(60, 2.1, 60, [-30, 0, -30]), box(2, 12, 60, [-32, 0, -30]), box(2, 12, 60, [30, 0, -30])));
    const ring = (radius: number) => side('ring', holed(16, 5, 16, radius, 4), bought);
    expect([answers('slide', cased, ring(4)), answers('slide', ring(4), cased)]).toEqual(['good', 'good']);
    expect(answers('slide', cased, ring(4.2))).toBe('too-loose');
  });

  it('is read on the floor of a groove too: it is that of the leaning walls that hold the tail on it', () => {
    // Each wall leans by 35°, and is 0.14 mm away. So is the floor, and over its middle the groove is open.
    const lean = (35 * Math.PI) / 180;
    const [own, over] = [6, 6 * Math.tan(lean)];
    const [k, foot] = [0.14 / Math.cos(lean), 0.14 * Math.tan(lean)];
    const mesh = { tail: extrude([[-9, 0], [9, 0], [9 - over, own], [7 - over, own], [7 - over, 11], [over - 7, 11], [over - 7, own], [over - 9, own]], 30, -15), groove: extrude([[-20, -6], [20, -6], [20, own], [9 - over + k, own], [9 + k + foot, -0.14], [-9 - k - foot, -0.14], [over - 9 - k, own], [-20, own]], 20, -10) };
    const up = new Vector3(0, 0, 1);
    for (const [tail, groove, answer] of [[true, false, 'good'], [false, true, 'too-loose']] as const) {
      const pair = [side('tail', mesh.tail, { up, bought: tail }), side('groove', mesh.groove, { up, bought: groove })] as const;
      expect([answers('snug', ...pair), answers('snug', pair[1], pair[0])]).toEqual([answer, answer]);
    }
    // One flat side each says nothing, however much larger one of them is.
    const flat = [side('a', box(8, 8, 8, [0, 0, 0])), side('b', box(60, 10, 60, [-26, -10.1, -26]), { bought: true })] as const;
    expect([answers('slide', ...flat), answers('slide', flat[1], flat[0])]).toEqual(['unchecked', 'unchecked']);
  });

  it('is the same from a corner as from the middle of a side, however it is turned', () => {
    // Holes come out too small, and pins as they are: too loose in something bought, and good the other way around.
    const TURNS = { 4: [0.15529009199648464, -0.39029550019984455, 0.035031180260024934, 0.9068225991124539], 3: [-0.1113745357377662, 0.07836640815973629, 0.04249483944443614, 0.9897719977257036] };
    for (const corners of [4, 3] as const) {
      const [pins, plate] = pinned(corners, 0.08);
      const turned = ({ part, mesh, up }: PairSide, more: Partial<PairSide> = {}) => side(part.id, mesh.clone().applyQuaternion(new Quaternion(...TURNS[corners])), { up: up.clone().applyQuaternion(new Quaternion(...TURNS[corners])), ...more });
      expect([corners, answers('snug', turned(plate, { bought: true }), turned(pins))]).toEqual([corners, 'too-loose']);
      expect([corners, answers('snug', turned(plate), turned(pins, { bought: true }))]).toEqual([corners, 'good']);
    }
  });

  it('holds also a pressed pin whose end is nearly flush with the other side of the plate', () => {
    // In its corners, the sides of the pin are nearer to the underside of the plate than to the walls that press them.
    for (const [corners, flush] of [[6, 0.042], [4, 0.052]] as const) {
      const pin = side('pin', extrude(regular(corners, 5), 14, flush));
      const plate = side('plate', cutThrough([[-12, -12], [12, -12], [12, 12.3], [-12, 12.1]], [regular(corners, 4.96)], 8.3));
      expect([corners, ask('press', pin, plate)]).toEqual([corners, expect.objectContaining({ answer: 'good', gapMm: -0.04, held: true })]);
    }
  });

  it('is not stopped aside where a face of the plate has a sharp corner', () => {
    // Three pegs of three sides: between the holes the plate has long thin triangles, and right at their corners two edges of these are nearly in one place.
    const corners = (size: number, i: number) => [0.5, 1.5, 2.5].map((third) => (third / 3) * 2 * Math.PI + 0.9135541).map((way): [number, number] => [i * 32.64635 + 2 * size * Math.cos(way), (i % 2) * 1.37 + 2 * size * Math.sin(way)]);
    for (const inMm of [0.0407, 0.049]) {
      const pegs = together(...[0, 1, 2].map((i) => extrude(corners(6.66225, i), 22.65, -2.5)), box(102, 30, 4, [-18, -15, 20.15]));
      const plate = cutThrough([[-26.3232, -25], [91.6159, -25], [91.6159, 25.3], [-26.3232, 25.1]], [0, 1, 2].map((i) => corners(6.66225 - inMm, i)), 5.8722, -2.9361);
      for (const time of [0, 1, 2, 3, 4, 5]) {
        const turn = new Quaternion().setFromAxisAngle(new Vector3(1, time * 0.3, 0.2).normalize(), time * 0.7);
        const [a, b] = [pegs, plate].map((mesh) => side(mesh === pegs ? 'pegs' : 'plate', mesh.clone().applyQuaternion(turn), { up: new Vector3(0, 0, 1).applyQuaternion(turn) })) as [PairSide, PairSide];
        expect([inMm, time, ask('press', a, b)]).toEqual([inMm, time, expect.objectContaining({ answer: 'good', gapMm: expect.closeTo(-inMm, 3) })]);
      }
    }
  });

  it('goes by what is near, and not by what passes over it farther away', () => {
    // Three sides of a pin are pressed by 0.017, and its bar is 2 mm over the plate.
    const [pins, plate] = pinned(3, -0.017);
    expect([answers('snug', pins, side('plate', plate.mesh, { bought: true })), answers('snug', side('pins', pins.mesh, { bought: true }), plate)]).toEqual(['good', 'too-tight']);
    expect([answers('press', pins, side('plate', plate.mesh, { bought: true })), answers('press', side('pins', pins.mesh, { bought: true }), plate)]).toEqual(['too-loose', 'good']);
  });

  it('is not checked where each goes around the other', () => {
    // Two combs: 0.1 mm is enough in the slots of the bought one, and too little in those of the printed one.
    const comb = (x: number, y: number, back: number) => together(...[0, 1, 2].map((i) => box(5, 10, 10, [x + i * 10.2, y, 0])), box(30, 4, 10, [x - 1, back, 0]));
    const printed = side('printed', comb(0, 0, -3.9));
    const other = (bought: boolean) => side('other', comb(5.1, 1.5, 11.4), { bought });
    for (const pair of [[printed, other(true)], [other(true), printed]] as const) expect(ask('slide', ...pair)).toMatchObject({ answer: 'unchecked', notice: { code: 'unchecked-fit' } });
    expect(ask('slide', printed, other(false))).toMatchObject({ answer: 'too-tight', gapMm: 0.1 });
  });

  it('is not checked either where one of them is hardly more around the other', () => {
    // Teeth of 5 mm between teeth of 8: from the middle of one, 11 ways out of 16 lead to the other comb, and 9 from the middle of the other. That says nothing.
    const comb = (x: number, y: number, wide: number, back: number) => together(...[0, 1, 2].map((i) => box(wide, 10, 10, [x + i * 13.2, y, 0])), box(39, 4, 10, [x - 1, back, 0]));
    const narrow = (bought: boolean) => side('narrow', comb(0, 0, 5, -3.9), { bought });
    const wide = (bought: boolean) => side('wide', comb(5.1, 1.5, 8, 11.4), { bought });
    for (const isNarrowBought of [false, true]) {
      const [a, b] = [narrow(isNarrowBought), wide(!isNarrowBought)];
      expect([isNarrowBought, answers('slide', a, b), answers('slide', b, a)]).toEqual([isNarrowBought, 'unchecked', 'unchecked']);
    }
    expect(ask('slide', narrow(false), wide(false))).toMatchObject({ answer: 'too-tight', gapMm: 0.1 });
  });
});

describe('parts that are printed in place, and hardly in each other', () => {
  it('may come out as one, until they are so far in each other that it is an error', () => {
    const beside = (apart: number) => ask('touch', side('a', box(16, 16, 16)), side('b', box(16, 16, 16, [16 + apart, 0, 0])), { printedInPlace: true });
    for (const apart of [0.03, 0, -0.03]) expect(beside(apart)).toMatchObject({ answer: 'good', fuses: { code: 'may-fuse', level: 'warn' } });
    expect(beside(-0.08)).toMatchObject({ answer: 'overlap', fuses: null, notice: { level: 'error' } });
    expect(ask('press', ...inSlot(-0.03), { printedInPlace: true }).fuses).not.toBeNull();
  });

  it('may come out as one far from the place of their fit: the gap is the one there, and the two lie on the plate with all of themselves', () => {
    // 0.4 mm apart up to the middle, and `rest` from there on.
    const rail = (rest: number) => side('rail', extrude([[8.4, -30], [20, -30], [20, 30], [8 + rest, 30], [8 + rest, 0], [8.4, 0]], 16, -8));
    const at = (rest: number) => ask('free', side('block', box(16, 60, 16, [-8, -30, -8])), rail(rest), { printedInPlace: true, atM: [0.008, -0.02, 0] });
    expect(at(0.02)).toMatchObject({ answer: 'good', gapMm: 0.4, fuses: { code: 'may-fuse', level: 'warn', message: expect.stringMatching(/ 0\.02 mm apart where they are the nearest/) } });
    expect(at(0)).toMatchObject({ answer: 'good', gapMm: 0.4, fuses: { code: 'may-fuse' } });
    expect(at(0.5)).toMatchObject({ answer: 'good', gapMm: 0.4, fuses: null });
  });
});
