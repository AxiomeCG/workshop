// @vitest-environment node
import { BoxGeometry, Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { describe, expect, it } from 'vitest';
import { reportLight } from '../../cli/lightReport';
import type { Manifest, Material } from '../assemblySchema';
import { candidatesFor, compare, MODEL, shownIn, wallsToCompare } from '../compareFilaments';
import { FILAMENTS, OPTICS_STATUSES, type Optics } from '../filaments';
import { shine } from '../lighting';
import { inSlices, readWalls } from '../wallReading';

const MEASURED: Optics = { absorptionPerMm: 0.02, scatteringPerMm: 1, wavelengthNm: 555, status: 'measured', source: 'A lux meter, on our own sample' };
const lamp = (...optics: Material['optics'][]) =>
  ({
    parts: optics.map((_, i) => ({ id: `part-${i}`, materialId: `m${i}` })),
    materials: Object.fromEntries(optics.map((one, i) => [`m${i}`, { name: `Plastic ${i}`, color: '#ffffff', optics: one }])),
    lights: [{ id: 'led', name: 'LED', positionM: [0, 0, 0], kelvin: 2700, lumens: 40 }],
  }) as unknown as Manifest;

describe('the library of filaments', () => {
  it('says for each number where it comes from, in which light and how sure it is, and has none for the others', () => {
    const measured = FILAMENTS.flatMap(({ optics }) => optics ?? []);
    expect(measured.length).toBeGreaterThanOrEqual(2);
    for (const { source, url, wavelengthNm, status, notes, absorptionPerMm, scatteringPerMm } of measured) {
      expect(source.length).toBeGreaterThan(10);
      expect(url).toMatch(/^https:\/\//);
      expect(OPTICS_STATUSES).toContain(status);
      expect(wavelengthNm).toBe(635);
      expect(notes).toBeTruthy();
      expect(absorptionPerMm).toBeGreaterThan(0);
      expect(scatteringPerMm).toBeGreaterThan(absorptionPerMm);
    }
    expect(FILAMENTS.filter(({ id }) => id.startsWith('bambu')).map(({ optics }) => optics)).toEqual([null, null, null]);
    expect(new Set(FILAMENTS.map(({ id }) => id)).size).toBe(FILAMENTS.length);
  });
});

describe('what the walls may be printed in', () => {
  const ids = (manifest: Manifest) => candidatesFor(manifest).map(({ id }) => id);

  it('is the plastic of the model, then the library', () => {
    expect(ids(lamp(MEASURED))).toEqual([MODEL, ...FILAMENTS.map(({ id }) => id)]);
    expect(candidatesFor(lamp(MEASURED))[0]).toEqual({ id: MODEL, name: 'Plastic 0', sources: [MEASURED], choice: {} });
    expect(shownIn(candidatesFor(lamp(MEASURED)))!.id).toBe(MODEL);
    expect(ids(lamp(undefined))).toEqual([]);
    expect(shownIn([])).toBeUndefined();
  });

  it('has no numbers for one that was not measured: the model is then shown in the first one that was', () => {
    for (const optics of ['not measured', 'bambu-pla-translucent']) {
      const candidates = candidatesFor(lamp(optics));
      expect(candidates[0]!.sources).toEqual([]);
      expect(shownIn(candidates)!.id).toBe('pla-natural');
    }
    // With two plastics, it takes the numbers of both.
    expect(candidatesFor(lamp(MEASURED, 'not measured'))[0]).toMatchObject({ name: 'Plastic 0 and Plastic 1', sources: [] });
    expect(candidatesFor(lamp(MEASURED, 'pla-white'))[0]!.sources).toEqual([MEASURED, FILAMENTS[1]!.optics]);
  });

  it('does not say the same thing twice when the model is in a filament of the library', () => {
    const others = [MODEL, ...FILAMENTS.map(({ id }) => id).filter((id) => id !== 'pla-white')];
    expect(ids(lamp('pla-white'))).toEqual(others);
    // In two colors of the same one, too.
    expect(ids(lamp('pla-white', 'pla-white'))).toEqual(others);
    expect(candidatesFor(lamp('pla-white', 'pla-white'))[0]!.sources).toEqual([FILAMENTS[1]!.optics]);
  });

  it('is still each filament alone for a model in two of them: both at once is another lamp', () => {
    const all = [MODEL, ...FILAMENTS.map(({ id }) => id)];
    expect(ids(lamp('pla-natural', 'pla-white'))).toEqual(all);
    expect(ids(lamp('pla-natural', 'not measured'))).toEqual(all);
    const candidates = candidatesFor(lamp('pla-natural', 'pla-white', 'not measured'));
    expect(candidates.map(({ id }) => id)).toEqual(all);
    expect(candidates.map(({ sources }) => sources.length)).toEqual([0, 1, 1, 0, 0, 0]);
  });
});

const crate = (wallMm: number) => {
  const inner = new BoxGeometry(...([1, 1, 1].map(() => (100 - 2 * wallMm) / 1000) as [number, number, number]));
  const index = inner.getIndex()!;
  for (let i = 0; i < index.count; i += 3) index.array.subarray(i, i + 3).reverse();
  inner.getAttribute('normal').array.forEach((value, i, all) => void (all[i] = -value));
  return mergeGeometries([new BoxGeometry(0.1, 0.1, 0.1), inner]);
};

describe('the comparison', () => {
  const reading = async (wallMm: number, manifest = lamp('not measured')) => (await readWalls({ manifest, geometries: new Map([['part-0', crate(wallMm)]]) }))!;

  it('has the wall of the model in place of the nearest usual one', async () => {
    const usual = await reading(2);
    expect(wallsToCompare(usual).map((mm) => Number(mm.toFixed(2)))).toEqual([0.8, 1.2, 2, 2.4, 3]);
    expect(wallsToCompare(await reading(6)).map((mm) => Number(mm.toFixed(2)))).toEqual([0.8, 1.2, 1.8, 2.4, 6]);
    expect(wallsToCompare({ ...usual, wallsMm: null })).toEqual([]);
  });

  it('gives what comes out for each filament and each wall, less through the thick ones and through the white one', async () => {
    const read = await reading(1.8);
    const candidates = candidatesFor(lamp('not measured'));
    const walls = wallsToCompare(read);
    const rows = (await inSlices(compare(read, candidates, walls), () => false))!;
    expect(rows.map((row) => row.length)).toEqual(candidates.map(({ sources }) => (sources.length > 0 ? walls.length : 0)));
    const [natural, white] = ['pla-natural', 'pla-white'].map((id) => rows[candidates.findIndex((one) => one.id === id)]!) as [(typeof rows)[number], (typeof rows)[number]];
    for (const row of [natural, white]) row.slice(1).forEach(({ walls }, i) => expect(walls).toBeLessThan(row[i]!.walls));
    natural.forEach(({ walls }, i) => expect(walls).toBeGreaterThan(white[i]!.walls * 1.5));
    // One of them, asked for alone.
    const { walls: share, open, contrast, straight, lost, doubt } = shine(read, { ...candidates[1]!.choice, wallMm: 3 });
    expect(natural.at(-1)).toEqual({ walls: share, open, contrast, straight, lost, doubt });
  });
});

describe('what an agent is told', () => {
  const told = async (manifest: Manifest) => (await reportLight({ manifest, geometries: new Map([['part-0', crate(2)]]) }, [2]))!;

  it('never calls a number measured that is not: its status is one thing, the color of the light behind it another', async () => {
    const { filaments, limits } = await told(lamp({ ...MEASURED, status: 'assumed', source: 'A guess' }));
    expect(filaments.map(({ numbers }) => (typeof numbers === 'string' ? numbers : numbers[0]!.status))).toEqual(['assumed', 'extrapolated', 'extrapolated', 'not measured', 'not measured', 'not measured']);
    expect(limits.join(' ')).not.toMatch(/each number was measured/i);
    const about = (word: string) => limits.filter((text) => text.includes(word));
    const [[status], [wavelength]] = [about('`status`'), about('`wavelengthNm`')];
    expect([about('`status`').length, about('`wavelengthNm`').length, status === wavelength]).toEqual([1, 1, false]);
    expect(status).toContain('None of the results is a measurement');
    for (const word of OPTICS_STATUSES) expect(status).toContain(`\`${word}\``);
    expect(about('flat wall')).toHaveLength(2);
  });

  it('has no number for a lamp whose light cannot be followed, and says why', async () => {
    const manifest = lamp('pla-natural');
    manifest.lights![0]!.positionM = [0, 0.049, 0];
    const { problems, filaments } = await told(manifest);
    expect(problems).toEqual([expect.stringMatching(/^The light of “LED” does not add up: 100 % of it ends inside a wall, so no number is given\./)]);
    // No wall is around a lamp that is in one: there is nothing to compare.
    expect(filaments).toEqual([]);
  });

  it('has the numbers that add up, and says which do not, wall by wall and plastic by plastic', async () => {
    // A hole of 20 mm in the outer face: how much light ends in it goes with how high the lamp is, and with how thick the wall is.
    const outer = new BoxGeometry(0.1, 0.1, 0.1, 10, 1, 10);
    const [index, position] = [outer.getIndex()!, outer.getAttribute('position')];
    const middle = (corners: number[]) => corners.reduce((sum, i) => sum.add(new Vector3().fromBufferAttribute(position, i)), new Vector3()).divideScalar(3);
    const faces = Array.from({ length: index.count / 3 }, (_, i) => [0, 1, 2].map((k) => index.getX(i * 3 + k)));
    outer.setIndex(faces.filter((corners) => {
      const { x, y, z } = middle(corners);
      return !(y > 0.04999 && Math.abs(x) < 0.01 && Math.abs(z) < 0.01);
    }).flat());
    const inner = new BoxGeometry(0.096, 0.096, 0.096);
    for (let i = 0; i < inner.getIndex()!.count; i += 3) inner.getIndex()!.array.subarray(i, i + 3).reverse();
    const box = mergeGeometries([outer, inner]);
    const at = async (mm: number) => {
      const manifest = lamp('pla-natural');
      manifest.lights![0]!.positionM = [0, mm / 1000, 0];
      const { problems, filaments } = (await reportLight({ manifest, geometries: new Map([['part-0', box]]) }, [0.8, 2, 3]))!;
      return { problems, sure: filaments.filter(({ results }) => results.length > 0).map(({ results }) => results.map((one) => 'outPercent' in one)), last: filaments[0]!.results.at(-1)! };
    };

    const low = await at(5);
    expect(low.sure[0]).toEqual([true, true, false]);
    // 2.04 %: not “2 %”, which would be allowed.
    expect(low.last).toEqual({ wallMm: 3, unsure: [expect.stringContaining('more than 2 % of it ends inside a wall, so no number is given.')] });
    expect(low.problems).toEqual([expect.stringMatching(/does not add up: more than 2 % of it ends inside a wall, so some numbers are not given\./)]);
    // Higher up, the model as it is does not add up either. A thinner wall still does.
    expect((await at(7)).sure[0]).toEqual([true, false, false]);
  });
});
