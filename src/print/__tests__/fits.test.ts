// @vitest-environment node
/** Pairs whose gap is drawn by hand: what is measured must be that gap, and the answer must follow the printer. */
import { Quaternion, Vector3, type BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import type { Fit } from '../../model/assemblySchema';
import { judgeFit, readPair, type FitAnswer, type PairSide } from '../fits';
import { DEFAULT_ERRORS, type PrinterErrors } from '../profile';
import { box, done, extrude, holed, pin, together, without } from './shapes';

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

describe('a part with an open mesh', () => {
  it('is not checked, and never good', () => {
    const [bar, rail] = inSlot(0.2);
    const answer = ask('slide', { ...bar, mesh: without(bar.mesh, 2) }, rail);
    expect(answer).toMatchObject({ answer: 'unchecked', gapMm: null });
    expect(answer.notice).toMatchObject({ code: 'unchecked-fit', level: 'unchecked' });
  });
});
