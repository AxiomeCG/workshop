// @vitest-environment node
/** What is found between two parts is only proposed: that nothing is nearer is worked out by itself, from every pair of triangles. */
import { BoxGeometry, SphereGeometry, Vector3, type BufferGeometry } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { judgeFit, type FitAnswer } from '../fits';
import { inWayOf, readPair, type Meeting, type PairReading, type PairSide } from '../pairs';
import type { PrinterErrors } from '../profile';
import { chanceOf, draw, FAMILY_NAMES, type Drawn } from './randomPairs';
import { box, cutThrough, done, extrude, insideOut, ribbed, together } from './shapes';

vi.setConfig({ testTimeout: 120_000 });

const EACH = 24;
const some = FAMILY_NAMES.flatMap((family, i) => Array.from({ length: EACH }, (_, n) => ({ n: i * EACH + n, family })));
const readingOf = ({ sides, kind }: Drawn): PairReading => done(readPair(sides[0], sides[1], { kind }));
const say = (reading: PairReading, { kind, errors }: Drawn): FitAnswer => judgeFit(reading, { id: 'fit', kind }, errors, 0.2);

describe('pairs drawn by chance', () => {
  it.each(FAMILY_NAMES)('%s: the answer is what was worked out from their corners alone', (family) => {
    for (const { n } of some.filter((one) => one.family === family)) {
      const one = draw(chanceOf(n + 1), family);
      const got = say(readingOf(one), one);
      // Too tight by more than what may be left is in each other.
      const answer = got.answer === 'overlap' && one.answer === 'too-tight' ? 'too-tight' : got.answer;
      expect([n, one.text, answer]).toEqual([n, one.text, one.answer]);
      if (one.gapMm !== null && got.gapMm !== null) expect([n, one.text, got.gapMm]).toEqual([n, one.text, expect.closeTo(one.gapMm, 2)]);
    }
  });

  it('are never said to be good for what was not found', () => {
    for (const { n, family } of some.filter((_, i) => i % 3 === 0)) {
      const chance = chanceOf(n + 1);
      const one = draw(chance, family);
      const reading = readingOf(one);
      if (!reading.meetings || say(reading, one).answer === 'good') continue;
      // By chance half of it, and then all of it.
      for (const left of [reading.meetings.filter(() => chance() < 0.5), []]) expect([n, one.text, say({ ...reading, meetings: left }, one).answer]).not.toEqual([n, one.text, 'good']);
    }
  });
});

describe('a fit that is asked about one place', () => {
  it('goes by nothing that has an end farther than 10 mm from it', () => {
    for (let n = 0; n < 24; n++) {
      const chance = chanceOf(9100 + n);
      const drawn = draw(chance);
      // So far from one of the places that they meet by: right at the 10 mm, on either side of it.
      const spots = readingOf(drawn).meetings?.map(({ ends }) => ends[0]) ?? [];
      if (spots.length === 0) continue;
      const way = new Vector3(chance() - 0.5, chance() - 0.5, chance() - 0.5).normalize();
      const at = spots[Math.floor(chance() * spots.length)]!.clone().addScaledVector(way, 9.5 + chance());
      const { meetings, apart } = done(readPair(drawn.sides[0], drawn.sides[1], { kind: drawn.kind, atM: [at.x / 1000, at.y / 1000, at.z / 1000] }));
      const ends = [...(meetings ?? []).flatMap((one) => one.ends), ...(apart?.ends ?? [])];
      expect([n, drawn.text, ends.map((end) => end.distanceTo(at)).filter((mm) => mm > 10.000001)]).toEqual([n, drawn.text, []]);
    }
  });
});

describe('a fit that is judged', () => {
  it('is held against every triangle there, whatever was found before', () => {
    // 0.19 mm from its two walls is enough along the height of the print. Across the plate, this printer takes 0.3 mm, and there are 0.21 up to the ribs.
    const wide: PrinterErrors = { outsideMm: 0.3, holeMm: -0.2, from: { outside: 'measured', hole: 'measured' } };
    const { a, b } = ribbed(0.19, 0.21);
    const [bar, guide] = [a, b].map(({ mesh, up }, i): PairSide => ({ part: { id: 'ab'[i]!, name: 'ab'[i]! }, mesh, bought: false, up: new Vector3(...up) })) as [PairSide, PairSide];
    for (const [one, other] of [[bar, guide], [guide, bar]] as const) {
      const reading = done(readPair(one, other, { kind: 'slide' }));
      const walls = reading.meetings!.filter(({ way }) => Math.abs(way.x) > 0.99);
      expect(walls.length).toBeGreaterThan(1);
      for (const meetings of [walls, []]) expect(judgeFit({ ...reading, meetings }, { id: 'fit', kind: 'slide' }, wide, 0.2)).toMatchObject({ answer: 'too-tight', gapMm: 0.21 });
    }
  });
});

describe('what is held against every triangle', () => {
  const inMeters = (shape: BufferGeometry) => shape.scale(0.001, 0.001, 0.001);
  const side = (id: string, mesh: BufferGeometry): PairSide => ({ part: { id, name: id }, mesh, bought: false, up: new Vector3(0, 0, 1) });
  const reading = done(readPair(side('pin', box(10, 10, 20, [-5, -5, -10])), side('plate', cutThrough([[-12, -12], [12, -12], [12, 12], [-12, 12]], [[[-5, -5], [5, -5], [5, 5], [-5, 5]]], 8, -4)), { kind: 'press' }));
  const inWay = (mm: number, roomMm: number): Meeting[] => done(inWayOf(reading, new Vector3(0, mm, 0), () => roomMm, {}));

  it('is found however deep it is, also where the two may be in each other a little', () => {
    expect(inWay(0.02, -0.03)).toEqual([]);
    for (const mm of [0.05, 0.12, 0.3, 1.5]) expect([mm, inWay(mm, -0.03)]).toEqual([mm, expect.arrayContaining([expect.objectContaining({ mm: expect.closeTo(0, 3), way: expect.objectContaining({ y: expect.closeTo(1, 3) }) })])]);
  });

  it('is found by what is all in the other part as well, and goes through none of its faces', () => {
    const alone = (one: BufferGeometry, other: BufferGeometry): number[] => done(inWayOf(done(readPair(side('one', one), side('other', other), { kind: 'press' })), new Vector3(), () => -0.001, {})).map(({ mm }) => mm);
    for (const mm of [0.02, 0.04]) {
      const plates = together(box(20, 4, 20, [-10, 5 - mm, -10]), box(20, 4, 20, [-10, mm - 9, -10]));
      expect([mm, 'a ball', Math.min(...alone(inMeters(new SphereGeometry(5, 96, 64)), plates))]).toEqual([mm, 'a ball', expect.closeTo(-mm, 3)]);
      for (const each of [1, 4]) {
        const size = 10 + 2 * mm;
        const closed = together(inMeters(new BoxGeometry(20, 20, 20)), insideOut(inMeters(new BoxGeometry(10, 10, 10))));
        expect([mm, each, Math.min(...alone(inMeters(new BoxGeometry(size, size, size, each, each, each)), closed))]).toEqual([mm, each, expect.closeTo(-mm, 3)]);
      }
    }
  });

  it('is not the end of one body where another one goes on', () => {
    for (const inMm of [0.02, 0.04]) {
      // A blade with a sharp edge up and down, between plates that are each made of two bodies side by side.
      const blade = side('blade', extrude([[0, 5 + inMm], [-1.2, 0], [0, -5 - inMm], [1.2, 0]], 12, -6).rotateY(Math.PI / 2));
      for (const joint of [0, 0.03, 0.2]) {
        const plate = (y: number) => [box(20, 4, 10 + joint, [-10, y, -10]), box(20, 4, 10 - joint, [-10, y, joint])];
        const found = done(inWayOf(done(readPair(blade, side('plates', together(...plate(5), ...plate(-9))), { kind: 'press' })), new Vector3(), () => -0.001, {}));
        expect([inMm, joint, found.length > 0, found.filter(({ way }) => Math.abs(way.y) < 0.999).map(({ way, mm }) => [...way.toArray(), mm])]).toEqual([inMm, joint, true, []]);
      }
    }
  });
});
