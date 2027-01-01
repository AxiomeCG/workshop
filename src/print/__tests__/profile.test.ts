// @vitest-environment node
/** The coupon has the two sizes it says, and what a caliper reads on it becomes the errors of a printer. */
import { Quaternion, Vector3, type BufferGeometry } from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { describe, expect, it } from 'vitest';
import { geometryToStl } from '../../model/stlExport';
import { COUPON_MM, couponGeometry } from '../coupon';
import { checkPart } from '../partChecks';
import { DEFAULT_ERRORS, errorsOf, problemWithMeasure } from '../profile';
import { hullOf, layDown, narrowest, sectionsAt, solidOf } from '../solid';
import { done } from './shapes';

const halfway = (geometry: BufferGeometry) => {
  const lying = layDown(done(solidOf(geometry)), new Quaternion());
  const loops = done(sectionsAt(lying, [lying.box.max.y / 2]))[0]!;
  return { lying, outside: loops.find(({ areaMm2 }) => areaMm2 > 0)!, hole: loops.find(({ areaMm2 }) => areaMm2 < 0)! };
};

describe('the coupon', () => {
  it('is 20 mm wide, with a hole of 10 mm, halfway up', () => {
    const { lying, outside, hole } = halfway(couponGeometry());
    expect(lying.openEdges).toBe(0);
    expect(lying.bodies).toHaveLength(1);
    expect(narrowest(hullOf(outside.corners))).toBeCloseTo(COUPON_MM.outside, 3);
    // Flat to flat, as the jaws of a caliper find it.
    expect(narrowest(hullOf(hole.corners))).toBeCloseTo(COUPON_MM.hole, 3);
    expect([COUPON_MM.outside, COUPON_MM.hole]).toEqual([20, 10]);
  });

  it('has no doubt about which side is the 20 mm one', () => {
    const { x, z } = halfway(couponGeometry()).lying.box.getSize(new Vector3());
    expect(Math.max(x, z) - Math.min(x, z)).toBeGreaterThan(8);
  });

  it('keeps the first layers, which spread, away from the jaws', () => {
    const lying = layDown(done(solidOf(couponGeometry())), new Quaternion());
    const [foot] = done(sectionsAt(lying, [0.1]));
    expect(narrowest(hullOf(foot!.flatMap(({ corners }) => corners)))).toBeLessThan(COUPON_MM.outside - 0.8);
  });

  it('raises nothing by itself', () => {
    const { notices } = done(checkPart({ id: 'coupon', name: 'Coupon' }, couponGeometry(), new Quaternion(), { layerMm: 0.2, supports: false, filament: 'PLA' }));
    expect(notices).toEqual([]);
  });

  it('is the same once it is a file for a slicer, which has Z up', () => {
    const read = new STLLoader().parse(geometryToStl(couponGeometry())).rotateX(-Math.PI / 2).scale(0.001, 0.001, 0.001);
    const { lying, outside, hole } = halfway(read);
    expect(lying.openEdges).toBe(0);
    expect(lying.box.min.y).toBeCloseTo(0, 4);
    expect(narrowest(hullOf(outside.corners))).toBeCloseTo(20, 2);
    expect(narrowest(hullOf(hole.corners))).toBeCloseTo(10, 2);
  });
});

describe('what was read on a caliper', () => {
  it('is how far the printer is off, and says what was measured', () => {
    const errors = errorsOf({ outsideMm: 20.09, holeMm: 9.85 });
    expect(errors.outsideMm).toBeCloseTo(0.09, 9);
    expect(errors.holeMm).toBeCloseTo(-0.15, 9);
    expect(errors.from).toEqual({ outside: 'measured', hole: 'measured' });
  });

  it('leaves the usual value, as such, for what was not measured', () => {
    expect(errorsOf({})).toEqual(DEFAULT_ERRORS);
    expect(errorsOf({ holeMm: 9.9 })).toMatchObject({ outsideMm: DEFAULT_ERRORS.outsideMm, from: { outside: 'default', hole: 'measured' } });
    // Just as it was drawn is a measure too.
    expect(errorsOf({ outsideMm: 20 })).toMatchObject({ outsideMm: 0, from: { outside: 'measured', hole: 'default' } });
  });

  it('is refused when it cannot be that size of the coupon', () => {
    expect(problemWithMeasure('outsideMm', 20.4)).toBeNull();
    expect(problemWithMeasure('holeMm', 9.7)).toBeNull();
    expect(problemWithMeasure('outsideMm', 9.8)).toMatch(/19 to 21 mm/);
    expect(problemWithMeasure('holeMm', 0.15)).toMatch(/9 to 11 mm/);
    expect(problemWithMeasure('holeMm', Number.NaN)).toMatch(/9 to 11 mm/);
  });
});
