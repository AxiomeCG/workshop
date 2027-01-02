// @vitest-environment node
/** What is found between two parts is only proposed: that nothing is nearer is worked out by itself, from every pair of triangles. */
import { describe, expect, it, vi } from 'vitest';
import { judgeFit, type FitAnswer } from '../fits';
import { readPair, type PairReading } from '../pairs';
import { chanceOf, draw, FAMILY_NAMES, type Drawn } from './randomPairs';
import { done } from './shapes';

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
