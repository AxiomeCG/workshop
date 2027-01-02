// @vitest-environment node
/** What must hold for any two parts: the answer is that of their shapes, and not of how they were named, turned, or put in the model. */
import { CylinderGeometry, LatheGeometry, Matrix4, Quaternion, SphereGeometry, Vector2, Vector3, type BufferGeometry } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { Fit } from '../../model/assemblySchema';
import { judgeFit, type Answer } from '../fits';
import { readPair, type PairSide } from '../pairs';
import { DEFAULT_ERRORS, type PrinterErrors } from '../profile';
import { modelOf, reportOf, type Piece } from './model';
import { box, cutThrough, done, extrude, fine, holed, insideOut, pin, regular, square, together, without } from './shapes';

// Meshes are measured all over here, while other tests run.
vi.setConfig({ testTimeout: 20_000 });

type Shape = { mesh: BufferGeometry; bought?: boolean; /** What is up while it is printed. */ up?: [number, number, number] };
type Pair = { a: Shape; b: Shape; kind: Fit['kind']; errors?: PrinterErrors; answer: Answer; gapMm?: number; held?: boolean };
const MEASURED: PrinterErrors = { outsideMm: 0.3, holeMm: -0.2, from: { outside: 'measured', hole: 'measured' } };
/** It makes everything too wide, and nothing higher. */
const WIDE: PrinterErrors = { ...MEASURED, outsideMm: 0.4, holeMm: -0.4 };

const bar = { mesh: box(12, 12, 25, [-6, -6, -12.5]) };
const frame = (w: number, h: number) => ({ mesh: cutThrough(square(26), [square(w, h)], 20, -10) });
const slot = { mesh: extrude([[-10, -10], [20, -10], [20, 10], [10, 10], [10, 0], [0, 0], [0, 10], [-10, 10]], 30) };
const hollow = (w: number) => ({ mesh: together(box(30, 30, 30, [-15, -15, -15]), insideOut(box(w, w, w, [-w / 2, -w / 2, -w / 2]))) });
const cube = { mesh: box(16, 16, 16) };
const beside = (x: number, more: Partial<Shape> = {}): Shape => ({ mesh: box(16, 16, 16, [x, 0, 0]), ...more });
/** A tail of 45° in its groove, as far from each of the four faces around it. */
const tail = (gap: number) => {
  const wide = gap * (1 + Math.SQRT2);
  return { a: { mesh: extrude([[-10, 0], [10, 0], [5, 5], [5, 9], [-5, 9], [-5, 5]], 30) }, b: { mesh: extrude([[-20, -10], [20, -10], [20, 5], [5 + wide - gap, 5], [10 + wide, -gap], [-10 - wide, -gap], [-5 - wide + gap, 5], [-20, 5]], 30) } };
};

/** Between two walls that lean, so far from each of them, and drawn so far beside the middle. Nothing is near above it, nor under it unless it is said. */
function wedge(gap: number, aside = 0, { leanDeg = 15, floor = 4 } = {}): Pick<Pair, 'a' | 'b'> {
  const lean = (leanDeg * Math.PI) / 180;
  const at = (y: number, more = 0) => 5 + y * Math.tan(lean) + more / Math.cos(lean);
  const sides = (low: number, high: number, more: number): [number, number][] => [[-at(low, more), low], [at(low, more), low], [at(high, more), high], [-at(high, more), high]];
  return { a: { mesh: extrude(sides(0, 12, 0), 30, -15).translate(aside / 1000, 0, 0) }, b: { mesh: cutThrough([[-26, -10], [26, -10], [26, 22], [-26, 22]], [sides(-floor, 16, gap)], 20, -10) } };
}

/** The same all around: a small plug in its seat. */
function seat(gap: number, aside: number): Pick<Pair, 'a' | 'b'> {
  const lean = (28 * Math.PI) / 180;
  const at = (y: number, more = 0) => 1 + y * Math.tan(lean) + more / Math.cos(lean);
  const ring = [[at(1, gap), 1], [14, 1], [14, 5], [at(5, gap), 5], [at(1, gap), 1]].map(([x, y]) => new Vector2(x, y));
  return { a: { mesh: new CylinderGeometry(at(6), at(0), 6, 64).translate(aside, 3, 0).scale(0.001, 0.001, 0.001) }, b: { mesh: new LatheGeometry(ring, 64).scale(0.001, 0.001, 0.001) } };
}

/** A square bar on its edge in a guide: so far from its two walls, and so far under and over two ribs that go across its edges aslant, drawn aside by so much. */
function ribbed(wall: number, rib: number, aside = 0): Pick<Pair, 'a' | 'b'> {
  const up: [number, number, number] = [1, 0, 0];
  const out = Math.sqrt(18);
  const [x, y] = [out + wall, out + rib];
  const guide = cutThrough([[-8, -13], [8, -13], [8, 13], [-8, 13]], [[[x, 9], [0, y], [-x, 9], [-x, -9], [0, -y], [x, -9]]], 22, -11);
  const at = guide.getAttribute('position');
  for (let i = 0; i < at.count; i++) if (at.getX(i) === 0) at.setX(i, aside / 1000 + at.getZ(i) * Math.tan((12 * Math.PI) / 180));
  return { a: { mesh: box(6, 6, 30, [-3, -3, -15]).rotateZ(Math.PI / 4), up }, b: { mesh: guide, up } };
}
/** Along z. Its highest and its lowest line are edges, 4 mm from its middle. */
const lying = (sides: number) => new CylinderGeometry(4, 4, 24, sides).rotateX(Math.PI / 2).scale(0.001, 0.001, 0.001);
/** Two round bars, one over the other and across it: nothing is on the other side. */
const across = (gap: number, sides = 64, deg = 90): Pick<Pair, 'a' | 'b'> => ({ a: { mesh: lying(sides).rotateY((deg * Math.PI) / 180).translate(0, (8 + gap) / 1000, 0), up: [0, 0, 1] }, b: { mesh: lying(sides), up: [0, 0, 1] } });
/** Seen from above, from y = `low` up. */
const flat = (outline: [number, number][], tall: number, low: number) => extrude(outline, tall).rotateX(-Math.PI / 2).translate(0, low / 1000, 0);
/** A bar that lies on the floor of its rail, 0.2 mm from each wall, over a slit that goes across this floor aslant. */
function overSlit(deg: number, over = 0): Pick<Pair, 'a' | 'b'> {
  const rise = Math.tan((deg * Math.PI) / 180);
  const long = 9 * rise + 8;
  const halves = ([-1, 1] as const).map((side) => flat(side < 0 ? [[-9, -long], [9, -long], [9, 9 * rise - 1.5], [-9, -9 * rise - 1.5]] : [[-9, 1.5 - 9 * rise], [9, 1.5 + 9 * rise], [9, long], [-9, long]], 4, -4));
  const walls = [5.2, -9].map((x) => box(3.8, 6, 2 * long, [x, -0.5, -long]));
  return { a: { mesh: box(10, 6, 2 * long + 4, [-5, over, -long - 2]) }, b: { mesh: together(...halves, box(18, 3, 2 * long, [-9, -6.5, -long]), ...walls) } };
}

const PAIRS: Record<string, Pair> = {
  'a bar in a slot': { a: { mesh: box(9.6, 8, 30, [0.2, 2, 0]) }, b: slot, kind: 'slide', answer: 'good', gapMm: 0.2 },
  'a bar that rests in its slot': { a: { mesh: box(9.6, 8, 30, [0, 0, 0]) }, b: slot, kind: 'slide', answer: 'good', gapMm: 0.2 },
  'a bar in a frame that is narrow one way': { a: bar, b: frame(12.4, 12.2), kind: 'slide', answer: 'too-tight', gapMm: 0.1 },
  'the same once the printer was measured': { a: bar, b: frame(12.4, 12.33), kind: 'slide', errors: MEASURED, answer: 'too-tight', gapMm: 0.2 },
  'a pin in its hole': { a: { mesh: pin(9.8, 20, [0, -5, 0]) }, b: { mesh: holed(40, 10, 40, 10) }, kind: 'slide', answer: 'good', gapMm: 0.2 },
  'a pin aside in its hole': { a: { mesh: pin(9.6, 20, [0.3, -5, 0.1]) }, b: { mesh: holed(40, 10, 40, 10) }, kind: 'free', answer: 'good', gapMm: 0.4 },
  'a bought pin in a printed hole': { a: { mesh: pin(4.9, 20, [0, -5, 0], 96), bought: true }, b: { mesh: holed(24, 10, 24, 5, 0, 96) }, kind: 'slide', answer: 'too-tight', gapMm: 0.1 },
  'a printed pin in a bought ring': { a: { mesh: pin(4.9, 20, [0, -5, 0], 96) }, b: { mesh: holed(24, 10, 24, 5, 0, 96), bought: true }, kind: 'slide', answer: 'good', gapMm: 0.1 },
  'three sides': { a: { mesh: cutThrough(regular(3, 8, [0.06, 0.02]), [], 20, -4) }, b: { mesh: cutThrough(square(50), [regular(3, 8.13)], 12) }, kind: 'slide', answer: 'too-tight', gapMm: 0.13 },
  'a dovetail': { ...tail(0.2), kind: 'slide', answer: 'good', gapMm: 0.2 },
  'a tight dovetail': { ...tail(0.1), kind: 'slide', answer: 'too-tight', gapMm: 0.1 },
  'a cube in a hollow': { a: { mesh: box(10, 10, 10, [-5, -5, -5]) }, b: hollow(10.4), kind: 'slide', answer: 'good', gapMm: 0.2 },
  'a press fit': { a: { mesh: box(10.06, 8, 30, [-0.03, 2, 0]) }, b: slot, kind: 'press', answer: 'good', gapMm: -0.03 },
  // It goes up from there, and is free a little more with each step. Across that, it is between the sides of the ring.
  'a ball in a ring': { a: { mesh: holed(60, 2.4, 60, 18.6, 8, 96) }, b: { mesh: new SphereGeometry(0.02, 96, 64) }, kind: 'slide', answer: 'good', gapMm: 0.25, held: true },
  'a ball beside the middle of a ring': { a: { mesh: holed(60, 2.4, 60, 18.6, 8, 96) }, b: { mesh: new SphereGeometry(0.02, 96, 64).translate(0.0001, 0, 0.0001) }, kind: 'slide', answer: 'good', gapMm: 0.25, held: true },
  // The ring is around, though where its sides look there is nothing of it.
  'a ball in a bought ring': { a: { mesh: holed(60, 2.4, 60, 18.6, 8, 96), bought: true }, b: { mesh: new SphereGeometry(0.02, 96, 64) }, kind: 'slide', answer: 'too-loose', gapMm: 0.25, held: true },
  'a bought ball in a ring': { a: { mesh: holed(60, 2.4, 60, 18.6, 8, 96) }, b: { mesh: new SphereGeometry(0.02, 96, 64), bought: true }, kind: 'slide', answer: 'good', gapMm: 0.25, held: true },
  // 0.2 mm on one side, and 0.7 on the other.
  'a wedge beside the middle': { ...wedge(0.45, 0.25), kind: 'slide', answer: 'too-loose', gapMm: 0.45, held: true },
  'a wedge that stands on its floor': { ...wedge(0.2, 0.1, { floor: 0 }), kind: 'slide', answer: 'good', gapMm: 0.2, held: true },
  'a wedge between bought walls that hardly lean': (({ a, b }) => ({ a, b: { ...b, bought: true }, kind: 'slide', answer: 'too-loose', gapMm: 0.2, held: true }))(wedge(0.2, 0.05, { leanDeg: 1.8, floor: 0.35 })),
  // Its sides are too flat to hold it, and only reach over the floor beside it.
  'a flat wedge over its floor': { ...wedge(1, 0.3, { leanDeg: 45, floor: 0.3 }), kind: 'slide', errors: WIDE, answer: 'too-loose', gapMm: 0.3, held: false },
  'a plug beside the middle of its seat': { ...seat(0.48, 0.25), kind: 'free', answer: 'good', gapMm: 0.48, held: true },
  // Its seat is around it, though where the sides of the plug look there is nothing more of it.
  'a plug in a bought seat': (({ a, b }) => ({ a, b: { ...b, bought: true }, kind: 'slide', answer: 'too-loose', gapMm: 0.25, held: true }))(seat(0.25, 0.24)),
  'two faces': { a: cube, b: beside(16.2), kind: 'slide', answer: 'good', gapMm: 0.2 },
  'two faces, one bought': { a: cube, b: beside(16.19, { bought: true }), kind: 'slide', errors: MEASURED, answer: 'unchecked', gapMm: 0.19 },
  'two faces that meet': { a: cube, b: beside(16), kind: 'touch', answer: 'good', gapMm: 0 },
  'two edges that meet': { a: cube, b: { mesh: box(16, 16, 16, [16, 16, 0]) }, kind: 'touch', answer: 'good', gapMm: 0 },
  'a corner short of a face': { a: { mesh: box(8, 8, 8, [-4, -4, -4]).applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(1, 1, 1).normalize(), new Vector3(1, 0, 0))) }, b: { mesh: box(4, 30, 30, [4 * Math.sqrt(3) + 0.4, -15, -15]) }, kind: 'touch', answer: 'out-of-reach', gapMm: 0.4 },
  'the same solid': { a: cube, b: beside(0.02), kind: 'touch', answer: 'overlap' },
  'a little in each other': { a: cube, b: beside(15.58), kind: 'touch', answer: 'overlap' },
  'many faces against few': { a: { mesh: fine(16, 16, 16, [8, 8, 8], 7) }, b: beside(16.2), kind: 'slide', answer: 'good', gapMm: 0.2 },
  // The printer takes 0.3 mm from the ribs, and nothing from the walls: that way, it is up while it is printed.
  'a bar between walls, and under ribs that go aslant': { ...ribbed(0.19, 0.21), kind: 'slide', errors: MEASURED, answer: 'too-tight', gapMm: 0.21, held: true },
  'the same, with the ribs drawn a little aside': { ...ribbed(0.19, 0.21, 0.233), kind: 'slide', errors: MEASURED, answer: 'too-tight', gapMm: 0.21, held: true },
  'the same, with room under the ribs': { ...ribbed(0.19, 0.35, 0.233), kind: 'slide', errors: MEASURED, answer: 'good', gapMm: 0.19, held: true },
  'a bar that only ribs hold': { ...ribbed(1.4, 0.2, 0.1), kind: 'slide', answer: 'good', gapMm: 0.2, held: true },
  'round bars across each other, too near': { ...across(0.13), kind: 'slide', answer: 'too-tight', gapMm: 0.13, held: false },
  'round bars across each other, as far as they should be': { ...across(0.2), kind: 'slide', answer: 'good', gapMm: 0.2, held: false },
  'round bars across each other, that should move freely': { ...across(0.2), kind: 'free', answer: 'too-tight', gapMm: 0.2, held: false },
  'eight-sided bars that nearly touch, nearly along each other': { ...across(0.045, 8, 12), kind: 'touch', answer: 'good', gapMm: 0.045 },
  'a bar on its edge, over a ridge that goes aslant': { a: { mesh: extrude([[0, -5], [5, 0], [0, 5], [-5, 0]], 20, -10).rotateY((105 * Math.PI) / 180) }, b: { mesh: extrude([[0, -5.1], [-3, -9.1], [3, -9.1]], 24, -12).rotateY(Math.PI / 2) }, kind: 'slide', answer: 'too-tight', gapMm: 0.1, held: false },
  'blocks that touch, edge across edge': { a: { mesh: box(24, 16, 16, [-12, -16, -16]) }, b: { mesh: box(24, 16, 16, [-12, 0, 0]).applyQuaternion(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 1).normalize(), Math.PI / 12)) }, kind: 'free', answer: 'too-tight', gapMm: 0, held: false },
  // The floor that it lies on does not count, nor does the edge of the slit in it.
  'a bar that lies over a slit': { ...overSlit(10), kind: 'slide', answer: 'good', gapMm: 0.2, held: true },
  'a bar that lies over a slit that goes more aslant': { ...overSlit(30), kind: 'slide', answer: 'good', gapMm: 0.2, held: true },
  'a bar a hair over such a slit': { ...overSlit(20, 0.0003), kind: 'slide', answer: 'good', gapMm: 0.2, held: true },
  'too far': { a: cube, b: beside(20), kind: 'slide', answer: 'out-of-reach' },
  'an open mesh': { a: cube, b: { mesh: without(beside(16).mesh, 4) }, kind: 'touch', answer: 'unchecked' },
};

const askAll = ({ a, b, kind }: Omit<Pair, 'answer'>, all: PrinterErrors[], { turn = new Quaternion(), by = new Vector3(), swapped = false } = {}) => {
  const place = new Matrix4().compose(by.clone().divideScalar(1000), turn, new Vector3(1, 1, 1));
  const sides = [a, b].map(({ mesh, bought = false, up = [0, 1, 0] }, i): PairSide => ({ part: { id: `${i}`, name: `${i}` }, mesh: mesh.clone().applyMatrix4(place), bought, up: new Vector3(...up).applyQuaternion(turn) })) as [PairSide, PairSide];
  const [first, second] = swapped ? [sides[1], sides[0]] : sides;
  const reading = done(readPair(first, second, { kind }));
  return all.map((errors) => judgeFit(reading, { id: 'fit', kind }, errors, 0.2));
};
const ask = ({ errors = DEFAULT_ERRORS, ...pair }: Pair, how?: Parameters<typeof askAll>[2]) => askAll(pair, [errors], how)[0]!;

describe('the answer of two parts', () => {
  it.each(Object.entries(PAIRS))('%s: does not hang on their order, nor on how the model is turned and where it is', (_, pair) => {
    const ways = [
      {},
      { swapped: true },
      { turn: new Quaternion().setFromAxisAngle(new Vector3(1, 2, 3).normalize(), 0.65), by: new Vector3(31, -17, 12) },
      { turn: new Quaternion().setFromAxisAngle(new Vector3(-2, 1, 0.3).normalize(), 2.1), by: new Vector3(-240, 55, 180), swapped: true },
      { turn: new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2) },
    ];
    for (const way of ways) {
      const { answer, gapMm, held } = ask(pair, way);
      expect(answer).toBe(pair.answer);
      if (pair.held !== undefined) expect(held).toBe(pair.held);
      // A hole of 64 flats is a hair narrower than its corners.
      if (pair.gapMm !== undefined) expect(Math.abs(gapMm! - pair.gapMm)).toBeLessThan(0.014);
    }
  });

  it('is the same whichever way two walls stand, with nothing else near to tell up from down', () => {
    // A hair of lean is the worst: it still tells no way out.
    for (const leanDeg of [0, 0.05, 1.1]) {
      const pair: Pair = { ...wedge(0.2, 0.05, { leanDeg }), kind: 'slide', answer: 'too-loose' };
      pair.b = { ...pair.b, bought: true };
      for (let k = 0; k < 12; k++) {
        const turn = new Quaternion(Math.sin(k * 2.3 + 1), Math.cos(k * 1.7), Math.sin(k * 0.9 + 2), Math.cos(k * 3.1 + 0.5)).normalize();
        expect([leanDeg, k, ask(pair, { turn, swapped: k % 2 > 0 })]).toEqual([leanDeg, k, expect.objectContaining({ answer: 'too-loose', gapMm: expect.closeTo(0.2, 2), held: true })]);
      }
    }
  });

  it('never gets tighter when there is more room', () => {
    const order: Answer[] = ['overlap', 'too-tight', 'good', 'too-loose', 'out-of-reach'];
    const gaps = [-0.4, -0.1, 0.02, 0.06, 0.12, 0.2, 0.26, 0.31, 0.45, 0.8, 1.6, 2.9, 3.4];
    const families: Record<string, (gap: number) => Pick<Pair, 'a' | 'b'>> = {
      'a bar in a frame': (gap) => ({ a: bar, b: frame(12 + 2 * gap, 12.6 + 2 * gap) }),
      'three sides': (gap) => ({ a: { mesh: cutThrough(regular(3, 8), [], 20, -4) }, b: { mesh: cutThrough(square(60), [regular(3, 8 + gap)], 12) } }),
      'a dovetail': tail,
      'two faces': (gap) => ({ a: cube, b: beside(16 + gap) }),
      'one bought': (gap) => ({ a: { ...bar, bought: true }, b: frame(12 + 2 * gap, 12.6 + 2 * gap) }),
    };
    for (const [name, family] of Object.entries(families)) {
      const answers = gaps.map((gap) => askAll({ ...family(gap), kind: 'slide' }, [DEFAULT_ERRORS, MEASURED]));
      for (const printer of [0, 1]) {
        const ranks = answers.map((own) => order.indexOf(own[printer]!.answer));
        expect(ranks, name).toEqual([...ranks].sort((a, b) => a - b));
        expect(ranks[0], name).toBe(0);
        expect(ranks.at(-1), name).toBe(4);
      }
    }
  }, 20_000);

  it('is the same whatever else is in the model', () => {
    const fits: Fit[] = [{ id: 'fit', partIds: ['a', 'b'], kind: 'slide' }];
    const printed = (mesh: BufferGeometry): Piece => ({ mesh, print: { down: [0, -1, 0] } });
    const own = { a: printed(bar.mesh), b: printed(frame(12.4, 12.4).mesh) };
    const answerOf = (pieces: Record<string, Piece>) => reportOf(modelOf(pieces, { fits })).fits[0];
    const alone = answerOf(own);
    expect(alone).toMatchObject({ answer: 'good', gapMm: 0.2 });
    expect(answerOf({ far: printed(box(20, 20, 20, [150, 0, 0])), ...own, bolt: { mesh: pin(3, 20, [-90, 0, 0]), bought: true } })).toEqual(alone);
  });
});
