// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ANCHOR_SIZES, HARDWARE_KINDS, parseManifest, WALL_MATERIAL_IDS, type AnchorSize, type WallMaterialId } from '../../model/assemblySchema';
import { withWall } from '../../model/wallMount';
import { analyseAnchors, checkWall, wallLoadOf, WALLS } from '../wallAnchorPhysics';

const cabinet = parseManifest(JSON.parse(readFileSync('public/demos/cabinet/assembly.json', 'utf8')));
const shelf = cabinet.loadZones.find(({ id }) => id === 'shelf-load')!;
const OPEN = { 'door-hinge': (95 * Math.PI) / 180 };
const on = (wall: WallMaterialId, loadKg: number, openings = {}) => checkWall(cabinet, wall, { zone: shelf, loadKg, openings });
/** The same with other anchors. */
const withAnchors = (count: number, size: AnchorSize, loadKg = 35, wall: WallMaterialId = 'placo-ba13') => checkWall(withWall(cabinet, wall, { size, count }), wall, { zone: shelf, loadKg });

describe('the five walls', () => {
  it('have three anchors each, with the drills and the capacities of the brief', () => {
    expect(Object.keys(WALLS)).toEqual([...WALL_MATERIAL_IDS]);
    const table = WALL_MATERIAL_IDS.map((id) => [id, WALLS[id].criticalSpacingMm, ...ANCHOR_SIZES.map((size) => WALLS[id].anchors[size]).map(({ name, short, drillMm, pullKg, shearKg }) => [name, short, drillMm, pullKg, shearKg])]);
    expect(table).toEqual([
      ['placo-ba13', 150, ['Molly M4', 'M4', 8, 10, 20], ['Molly M5', 'M5', 10, 15, 25], ['Molly M6', 'M6', 12, 20, 35]],
      ['placo-double', 120, ['Molly M5 long', 'M5', 10, 22, 35], ['Molly M6 long', 'M6', 12, 30, 45], ['Molly M8 long', 'M8', 14, 38, 55]],
      ['hollow-brick', 120, ['DuoPower Ø 6', 'Ø 6', 6, 18, 25], ['DuoPower Ø 8', 'Ø 8', 8, 30, 45], ['DuoPower Ø 10', 'Ø 10', 10, 42, 60]],
      ['concrete', 80, ['DuoPower Ø 6', 'Ø 6', 6, 40, 55], ['DuoPower Ø 8', 'Ø 8', 8, 65, 85], ['DuoPower Ø 10', 'Ø 10', 10, 95, 120]],
      ['wood-studs', 60, ['Wood screw Ø 5 × 60', 'Ø 5', 3, 50, 65], ['Lag bolt Ø 6 × 70', 'Ø 6', 4, 75, 95], ['Lag bolt Ø 8 × 80', 'Ø 8', 5, 110, 140]],
    ]);
    for (const { anchors } of Object.values(WALLS)) for (const { kind } of Object.values(anchors)) expect(HARDWARE_KINDS).toContain(kind);
  });
});

describe('the lever of the load', () => {
  const load = { massKg: 40, cgFromWallM: 0.15, anchorCount: 2, anchorHeightM: 0.46 };

  it('pulls with M / (n h), and shears with m g / n', () => {
    const { momentNm, pullN, shearN, pullKg, shearKg } = analyseAnchors('concrete', load);
    expect(momentNm).toBeCloseTo(40 * 9.81 * 0.15, 9);
    expect(pullN).toBeCloseTo((40 * 9.81 * 0.15) / (2 * 0.46), 9);
    expect(shearN).toBeCloseTo((40 * 9.81) / 2, 9);
    expect(pullKg).toBeCloseTo((40 * 0.15) / 0.92, 9);
    expect(shearKg).toBeCloseTo(20, 9);
  });

  it('puts both together: (pull / R)^1.5 + (shear / R)^1.5, and SF = 1 / that^(2/3)', () => {
    const { utilisation, safetyFactor } = analyseAnchors('concrete', load);
    const expected = (6.52174 / 65) ** 1.5 + (20 / 85) ** 1.5;
    expect(utilisation).toBeCloseTo(expected, 5);
    expect(safetyFactor).toBeCloseTo(expected ** (-2 / 3), 4);
    // An anchor in pure tension, twice as strong as it must be.
    const pure = analyseAnchors('placo-ba13', { massKg: 0.0001, cgFromWallM: (7.5 * 2 * 0.46) / 0.0001, anchorCount: 2, anchorHeightM: 0.46 });
    expect(pure.safetyFactor).toBeCloseTo(2, 3);
    expect(pure.pullRatio).toBeCloseTo(0.5, 4);
    expect(pure.failureMode).toBeNull();
  });

  it('is safe from 2, close to the limit from 1, and gives way below', () => {
    const at = (massKg: number) => analyseAnchors('placo-ba13', { ...load, massKg });
    const one = at(1).safetyFactor;
    // The factor goes with 1 / mass.
    expect([at(one / 2.001), at(one / 1.999), at(one / 1.001), at(one / 0.999)].map(({ status }) => status)).toEqual(['safe', 'warning', 'warning', 'fail']);
  });

  it('carries nothing without a mass, and refuses what has no sense', () => {
    expect(analyseAnchors('concrete', { ...load, massKg: 0 })).toMatchObject({ pullN: 0, shearN: 0, safetyFactor: Infinity, status: 'safe' });
    for (const wrong of [{ massKg: -1 }, { anchorCount: 0 }, { anchorHeightM: 0 }, { cgFromWallM: NaN }]) expect(() => analyseAnchors('concrete', { ...load, ...wrong })).toThrow(RangeError);
  });
});

describe('the wall cabinet', () => {
  it('weighs 10.94 kg, and its middle is where its parts say', () => {
    const { massKg, cgFromWallM } = wallLoadOf(cabinet);
    expect(massKg).toBeCloseTo(10.939, 3);
    const byHand = cabinet.parts.reduce((sum, part) => sum + part.massKg * (part.assembledCenterM[2] + 0.16), 0) / massKg;
    expect(cgFromWallM).toBeCloseTo(byHand, 9);
  });

  it('pulls more when the door opens, and shears as before', () => {
    const [shut, open] = [on('placo-ba13', 15), on('placo-ba13', 15, OPEN)];
    // The middle of the door goes 193 mm forward: 2.4635 kg on that lever.
    const forward = 0.194 * Math.sin((95 * Math.PI) / 180);
    expect(open.pullKg - shut.pullKg).toBeCloseTo((2.4635 * forward) / 0.92, 3);
    expect(open.shearN).toBeCloseTo(shut.shearN, 9);
    expect(open.safetyFactor).toBeLessThan(shut.safetyFactor);
  });

  it('pulls more with each kilogram', () => {
    const pulls = [0, 5, 15, 25, 35, 45].map((kg) => on('concrete', kg).pullKg);
    expect(pulls).toEqual([...pulls].sort((a, b) => a - b));
    expect(new Set(pulls).size).toBe(6);
  });

  it('comes off plasterboard with 35 kg, and holds on concrete and in timber with the same', () => {
    const results = (['placo-ba13', 'concrete', 'wood-studs'] as const).map((wall) => on(wall, 35, OPEN));
    expect(results.map(({ status }) => status)).toEqual(['fail', 'safe', 'safe']);
    expect(results[0]!.safetyFactor).toBeLessThan(1);
    for (const { safetyFactor } of results.slice(1)) expect(safetyFactor).toBeGreaterThan(2);
    // Neither the pull nor the weight is too much alone: it is both together.
    expect(results[0]!.failureMode).toBe('combined');
  });

  it('is safe empty on every wall, and says what to do when it is not', () => {
    for (const wall of WALL_MATERIAL_IDS) expect(on(wall, 0).status).toBe('safe');
    expect(on('placo-ba13', 15, OPEN)).toMatchObject({ status: 'warning', advice: expect.stringMatching(/stud|double/i) });
    expect(on('placo-ba13', 35, OPEN).advice).toMatch(/stud|masonry/i);
    expect(on('concrete', 35, OPEN)).toMatchObject({ anchor: { name: 'DuoPower Ø 8', drillMm: 8 }, advice: expect.stringMatching(/Ø 8 mm/) });
  });

  it('only counts on the anchors at the top', () => {
    const low = { ...cabinet, wallMount: { ...cabinet.wallMount!, anchorsM: [...cabinet.wallMount!.anchorsM, [0, 0.05, -0.16] as [number, number, number]] } };
    expect(checkWall(low, 'concrete', { zone: shelf, loadKg: 20 })).toEqual(on('concrete', 20));
  });
});

describe('the size and the number of the anchors, on BA13 with 35 kg', () => {
  it('2 × M5 fail together, though neither the pull nor the shear is over its own limit', () => {
    const check = withAnchors(2, 'medium');
    expect(check).toMatchObject({ status: 'fail', failureMode: 'combined', anchorCount: 2, minSpacingMm: 280, groupFactor: 1, spacingWarning: null });
    expect(check.pullRatio).toBeLessThan(1);
    expect(check.shearRatio).toBeLessThan(1);
    expect(check.utilisation).toBeGreaterThan(1);
    expect(check.safetyFactor).toBeLessThan(1);
  });

  it('2 × M4 shear, and 2 × M6 hold', () => {
    const [m4, m5, m6] = (['small', 'medium', 'large'] as const).map((size) => withAnchors(2, size));
    expect(m4).toMatchObject({ status: 'fail', failureMode: 'shear' });
    expect(m6).toMatchObject({ status: 'warning', failureMode: null, maxPullKg: 20, maxShearKg: 35 });
    expect(m6!.safetyFactor).toBeGreaterThan(m5!.safetyFactor * 1.2);
    expect(m5!.safetyFactor).toBeGreaterThan(m4!.safetyFactor);
  });

  it('3 and 4 × M5 are too close: each holds less, all of them hold more', () => {
    const [two, three, four] = [2, 3, 4].map((count) => withAnchors(count, 'medium'));
    expect(three!.minSpacingMm).toBeCloseTo(140, 3);
    expect(three!.groupFactor).toBeCloseTo(0.5 + (0.5 * 140) / 150, 6);
    expect(four!.minSpacingMm).toBeCloseTo(280 / 3, 2);
    expect(four!.groupFactor).toBeCloseTo(0.8111, 3);
    expect(four!.spacingWarning).toBe('Spacing 93 mm < 150 mm on BA13 — group reduction ×0.81');
    expect(three!.spacingWarning).toBe('Spacing 140 mm < 150 mm on BA13 — group reduction ×0.97');
    // What is said to hold is what is counted with.
    expect(four!.maxPullKg).toBeCloseTo(15 * four!.groupFactor, 9);
    expect(four!.maxShearKg).toBeCloseTo(25 * four!.groupFactor, 9);
    expect(four!.shearRatio).toBeCloseTo(four!.shearKg / four!.maxShearKg, 9);
    expect([two, three, four].map((check) => check!.status)).toEqual(['fail', 'warning', 'warning']);
    expect(three!.safetyFactor).toBeGreaterThan(two!.safetyFactor);
    // Twice as many anchors do not hold twice as much.
    expect(four!.safetyFactor).toBeGreaterThan(three!.safetyFactor);
    expect(four!.safetyFactor).toBeLessThan(2 * two!.safetyFactor);
  });

  it('the same 93 mm are enough in concrete and in timber', () => {
    for (const wall of ['concrete', 'wood-studs'] as const) expect(withAnchors(4, 'medium', 35, wall)).toMatchObject({ groupFactor: 1, spacingWarning: null });
    expect(withAnchors(4, 'medium', 35, 'hollow-brick').groupFactor).toBeCloseTo(0.5 + (0.5 * 280) / 3 / 120, 4);
  });

  it('goes from half to all of the capacity, and changes nothing from the critical spacing on', () => {
    const at = (minSpacingMm?: number) => analyseAnchors('placo-ba13', { massKg: 20, cgFromWallM: 0.15, anchorCount: 2, anchorHeightM: 0.46, minSpacingMm });
    expect([at(75), at(149), at(150), at(400), at()].map(({ groupFactor }) => Number(groupFactor.toFixed(4)))).toEqual([0.75, 0.9967, 1, 1, 1]);
    expect(at(149).spacingWarning).not.toBeNull();
    expect(at(150).spacingWarning).toBeNull();
    expect(() => at(NaN)).toThrow(RangeError);
  });
});

describe('what breaks', () => {
  /** On one anchor of BA13, 1 m over the edge: the pull is the mass times the distance. */
  const broken = (massKg: number, cgFromWallM: number) => analyseAnchors('placo-ba13', { massKg, cgFromWallM, anchorCount: 1, anchorHeightM: 1 });

  it('says which one of the three it is', () => {
    expect(broken(26, 0.1)).toMatchObject({ status: 'fail', failureMode: 'shear' });
    expect(broken(10, 1.6)).toMatchObject({ status: 'fail', failureMode: 'pullout' });
    expect(broken(20, 0.6)).toMatchObject({ status: 'fail', failureMode: 'combined' });
    // Both are over: the one that is farther over breaks it, and the pull when they are even.
    expect(broken(30, 0.55)).toMatchObject({ failureMode: 'shear' });
    expect(broken(30, 0.7)).toMatchObject({ failureMode: 'pullout' });
    expect(broken(50, 0.6)).toMatchObject({ failureMode: 'pullout' });
  });

  it('says nothing while it holds', () => {
    expect(broken(10, 0.2).failureMode).toBeNull();
    expect(broken(15, 0.5)).toMatchObject({ status: 'warning', failureMode: null });
  });
});
