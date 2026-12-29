import { describe, expect, it } from 'vitest';
import { analyseBeam, heatColor, stressProfile, type BeamInput } from '../beamStress';

/** 18 mm birch plywood shelf: 384 mm between the sides, 360 mm deep. */
const shelf: BeamInput = {
  loadKg: 15,
  spanMm: 384,
  widthMm: 360,
  thicknessMm: 18,
  youngsModulusMPa: 9500,
  yieldStrengthMPa: 38,
  supportType: 'simply-supported',
};

describe('analyseBeam', () => {
  it('does not bend without a load', () => {
    const result = analyseBeam({ ...shelf, loadKg: 0 });
    expect(result.deflectionMm).toBe(0);
    expect(result.bendingStressMPa).toBe(0);
    expect(result.safetyFactor).toBe(Infinity);
    expect(result.status).toBe('SAFE');
  });

  it('matches the hand calculation for 15 kg on the birch shelf', () => {
    // F = 147.0998 N, I = 174 960 mm4, M = F L / 4 = 14 121.6 N mm
    const result = analyseBeam(shelf);
    expect(result.deflectionMm).toBeCloseTo(0.1044, 3);
    expect(result.bendingStressMPa).toBeCloseTo(0.7264, 3);
    expect(result.safetyFactor).toBeCloseTo(52.31, 1);
    expect(result.deflectionMm).toBeLessThan(0.5);
    expect(result.safetyFactor).toBeGreaterThan(5);
  });

  it('gets strictly worse with every load the app offers', () => {
    const results = [0, 5, 15, 30, 50, 80].map((loadKg) => analyseBeam({ ...shelf, loadKg }));
    for (let i = 1; i < results.length; i++) {
      expect(results[i]!.deflectionMm).toBeGreaterThan(results[i - 1]!.deflectionMm);
      expect(results[i]!.bendingStressMPa).toBeGreaterThan(results[i - 1]!.bendingStressMPa);
      expect(results[i]!.safetyFactor).toBeLessThan(results[i - 1]!.safetyFactor);
    }
  });

  it('bends 4 times less, at half the stress, when both ends are clamped', () => {
    const free = analyseBeam(shelf);
    const clamped = analyseBeam({ ...shelf, supportType: 'fixed-ends' });
    expect(free.deflectionMm / clamped.deflectionMm).toBeCloseTo(4, 6);
    expect(free.bendingStressMPa / clamped.bendingStressMPa).toBeCloseTo(2, 6);
  });

  it('bends 16 times more, at 4 times the stress, as a cantilever', () => {
    const supported = analyseBeam(shelf);
    const cantilever = analyseBeam({ ...shelf, supportType: 'cantilever' });
    expect(cantilever.deflectionMm / supported.deflectionMm).toBeCloseTo(16, 6);
    expect(cantilever.bendingStressMPa / supported.bendingStressMPa).toBeCloseTo(4, 6);
  });

  it('calls a thin, long panel CAUTION and then OVERLOAD', () => {
    // 6 mm panel, 900 mm span, 300 mm wide: sigma = 1.2258 MPa per kg, limit 38 MPa
    const thin: BeamInput = { ...shelf, thicknessMm: 6, spanMm: 900, widthMm: 300 };
    expect(analyseBeam({ ...thin, loadKg: 5 }).status).toBe('SAFE');
    expect(analyseBeam({ ...thin, loadKg: 20 }).status).toBe('CAUTION');
    expect(analyseBeam({ ...thin, loadKg: 40 }).status).toBe('OVERLOAD');
  });

  it('refuses a panel without a real cross-section', () => {
    expect(() => analyseBeam({ ...shelf, thicknessMm: 0 })).toThrow(/thickness/i);
    expect(() => analyseBeam({ ...shelf, loadKg: -1 })).toThrow(/load/i);
  });
});

describe('stressProfile', () => {
  it('peaks at midspan and vanishes on simple supports', () => {
    expect(stressProfile('simply-supported', 0)).toBe(0);
    expect(stressProfile('simply-supported', 0.25)).toBeCloseTo(0.5);
    expect(stressProfile('simply-supported', 0.5)).toBe(1);
    expect(stressProfile('simply-supported', 1)).toBe(0);
  });

  it('peaks at the clamp of a cantilever', () => {
    expect(stressProfile('cantilever', 0)).toBe(1);
    expect(stressProfile('cantilever', 1)).toBe(0);
  });

  it('peaks at midspan and at both clamps of a fixed panel', () => {
    expect(stressProfile('fixed-ends', 0)).toBe(1);
    expect(stressProfile('fixed-ends', 0.25)).toBe(0);
    expect(stressProfile('fixed-ends', 0.5)).toBe(1);
    expect(stressProfile('fixed-ends', 1)).toBe(1);
  });

  it('stays on the scale outside the supports', () => {
    expect(stressProfile('simply-supported', -0.1)).toBe(0);
    expect(stressProfile('simply-supported', 1.1)).toBe(0);
  });
});

describe('heatColor', () => {
  it('goes green, yellow, orange, red', () => {
    expect(heatColor(0)).toBe('#22c55e');
    expect(heatColor(1 / 3)).toBe('#eab308');
    expect(heatColor(2 / 3)).toBe('#f97316');
    expect(heatColor(1)).toBe('#ef4444');
  });
});
