import { describe, expect, it } from 'vitest';
import { FILAMENTS } from '../filaments';
import { plasticOf, type Numbers } from '../wallOptics';

const numbersOf = (id: string): Numbers => FILAMENTS.find((one) => one.id === id)!.optics!;
const [NATURAL, WHITE] = [numbersOf('pla-natural'), numbersOf('pla-white')];
const LOSSLESS: Numbers = { absorptionPerMm: 0, scatteringPerMm: 1 };
const WAYS_IN = ['straight', 'around'] as const;

/** Always the same numbers, spread as chance would. */
function chance() {
  let seed = 7;
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Another way to the same result: grains of light, each followed from one face to the next until it is out. */
function grains({ absorptionPerMm, scatteringPerMm }: Numbers, mm: number, from: (typeof WAYS_IN)[number], count = 20000) {
  const random = chance();
  const thrownBack = (cos: number, n: number, m: number) => {
    const sin = (n / m) * Math.sqrt(1 - cos * cos);
    if (sin >= 1) return 1;
    const out = Math.sqrt(1 - sin * sin);
    return (((n * cos - m * out) / (n * cos + m * out)) ** 2 + ((n * out - m * cos) / (n * out + m * cos)) ** 2) / 2;
  };
  let [through, back] = [0, 0];
  for (let i = 0; i < count; i++) {
    const comes = from === 'straight' ? 1 : Math.sqrt(random());
    if (random() < thrownBack(comes, 1, 1.46)) {
      back++;
      continue;
    }
    let cos = Math.sqrt(1 - (1 - comes * comes) / 1.46 ** 2);
    let [depth, left] = [0, 1];
    for (;;) {
      const toFace = (cos > 0 ? mm - depth : -depth) / cos;
      const toNext = -Math.log(1 - random()) / scatteringPerMm;
      const way = Math.min(toFace, toNext);
      left *= Math.exp(-absorptionPerMm * way);
      depth = Math.min(mm, Math.max(0, depth + cos * way));
      if (toNext < toFace) cos = 2 * random() - 1 || 1;
      else if (random() < thrownBack(Math.abs(cos), 1.46, 1)) cos = -cos;
      else {
        if (cos > 0) through += left;
        else back += left;
        break;
      }
      if (left < 1e-3) break;
    }
  }
  return { through: through / count, back: back / count };
}

describe('a wall', () => {
  it('loses no light when its plastic takes none: what does not come through is thrown back', () => {
    for (const mm of [0.1, 0.8, 1.7, 3, 30]) for (const from of WAYS_IN) {
      const { through, back } = plasticOf(LOSSLESS)(mm)[from];
      expect(through + back).toBeCloseTo(1, 3);
    }
  });

  it('lets less light through when it is thicker, and when its plastic takes or turns more of it', () => {
    const through = (numbers: Numbers, mm: number) => WAYS_IN.map((from) => plasticOf(numbers)(mm)[from].through);
    const walls = [0.4, 0.8, 1.2, 1.8, 2.4, 3, 8, 20];
    for (const numbers of [NATURAL, WHITE, LOSSLESS]) walls.slice(1).forEach((mm, i) => through(numbers, mm).forEach((share, from) => expect(share).toBeLessThan(through(numbers, walls[i]!)[from]!)));
    for (const mm of walls) {
      const usual = through(NATURAL, mm);
      through({ ...NATURAL, absorptionPerMm: 0.05 }, mm).forEach((share, from) => expect(share).toBeLessThan(usual[from]!));
      through({ ...NATURAL, scatteringPerMm: 1 }, mm).forEach((share, from) => expect(share).toBeLessThan(usual[from]!));
    }
  });

  it('gives the same as grains of light followed one by one', () => {
    for (const [numbers, mm] of [[NATURAL, 1.8], [WHITE, 0.8], [WHITE, 1.8], [LOSSLESS, 3]] as const) for (const from of WAYS_IN) {
      const [wall, counted] = [plasticOf(numbers)(mm)[from], grains(numbers, mm, from)];
      // Chance alone moves 20000 grains by 0.4 % of the light.
      expect(Math.abs(wall.through - counted.through)).toBeLessThan(0.015);
      expect(Math.abs(wall.back - counted.back)).toBeLessThan(0.015);
    }
  });

  it('lets natural PLA through as it was measured on prints of other brands, in white light', () => {
    // 1 mm of clear PLA: 194 to 263 lux out of 300, by how it was printed (Polymers 16, 2862). 0.8 mm of colorless PLA: over 85 % (BioResources 18, 1545).
    expect(plasticOf(NATURAL)(1).straight.through).toBeGreaterThan(0.65);
    expect(plasticOf(NATURAL)(1).straight.through).toBeLessThan(0.88);
    expect(plasticOf(NATURAL)(0.8).straight.through).toBeCloseTo(0.85, 1);
  });

  it('turns all the light when it is thick or white: the lamp is then no more to be seen in it', () => {
    expect(plasticOf(NATURAL)(0.8).unturned).toBeGreaterThan(0.6);
    expect(plasticOf(WHITE)(1.8).unturned).toBeLessThan(0.01);
    // What is not turned is a part of what comes through.
    for (const numbers of [NATURAL, WHITE, LOSSLESS]) for (const mm of [0.1, 1, 5]) expect(plasticOf(numbers)(mm).unturned).toBeLessThan(plasticOf(numbers)(mm).straight.through);
  });

  it('is still a wall when it is a thick block, and is worked out once', () => {
    for (const numbers of [NATURAL, WHITE, LOSSLESS]) {
      const { through, back } = plasticOf(numbers)(200).around;
      expect(through).toBeGreaterThanOrEqual(0);
      expect(through).toBeLessThan(0.05);
      expect(back).toBeLessThanOrEqual(1);
    }
    expect(plasticOf(NATURAL)).toBe(plasticOf(NATURAL));
  });
});
