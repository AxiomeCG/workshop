import { describe, expect, it } from 'vitest';
import { fallbackNightstand } from '../../demos/fallbackNightstand';
import {
  easeInOutCubic,
  explodeOffset,
  floorLift,
  INSERT_DURATION_S,
  insertOffset,
  partStepIndex,
  stateAtStep,
} from '../stepAnimation';

const steps = fallbackNightstand.manifest.steps;

describe('which parts a step shows', () => {
  it('assembles earlier steps, plays the current one and hides the rest', () => {
    const shelf = partStepIndex(steps, 'mid-shelf');
    expect(shelf).toBe(2);
    expect(stateAtStep(shelf, 1)).toBe('upcoming');
    expect(stateAtStep(shelf, 2)).toBe('active');
    expect(stateAtStep(shelf, 3)).toBe('assembled');
  });

  it('always shows a part that no step mentions', () => {
    expect(stateAtStep(partStepIndex(steps, 'not-in-a-step'), 0)).toBe('assembled');
  });

  it('shows the whole nightstand at the last step', () => {
    const last = steps.length - 1;
    for (const part of fallbackNightstand.manifest.parts) {
      expect(stateAtStep(partStepIndex(steps, part.id), last)).not.toBe('upcoming');
    }
  });
});

describe('insertOffset', () => {
  it('starts at the full offset and ends exactly in place', () => {
    expect(insertOffset([0, 0.2, -0.4], 0)).toEqual([0, 0.2, -0.4]);
    expect(insertOffset([0, 0.2, -0.4], INSERT_DURATION_S)).toEqual([0, 0, 0]);
    expect(insertOffset([0, 0.2, -0.4], 60)).toEqual([0, 0, 0]);
  });

  it('is half way at half time, and slower at both ends', () => {
    expect(insertOffset([0, 0.2, 0], INSERT_DURATION_S / 2)[1]).toBeCloseTo(0.1);
    expect(insertOffset([0, 0.2, 0], INSERT_DURATION_S * 0.1)[1]).toBeGreaterThan(0.199);
    expect(insertOffset([0, 0.2, 0], INSERT_DURATION_S * 0.9)[1]).toBeLessThan(0.001);
  });

  it('only ever moves towards its seat', () => {
    let previous = Infinity;
    for (let t = 0; t <= INSERT_DURATION_S; t += 0.05) {
      const [, y] = insertOffset([0, 0.2, 0], t);
      expect(y).toBeLessThanOrEqual(previous);
      previous = y;
    }
  });
});

describe('explodeOffset', () => {
  it('scales with the slider and stays on its range', () => {
    expect(explodeOffset([0.2, 0, -0.1], 0)).toEqual([0, 0, 0]);
    expect(explodeOffset([0.2, 0, -0.1], 50)).toEqual([0.1, 0, -0.05]);
    expect(explodeOffset([0.2, 0, -0.1], 100)).toEqual([0.2, 0, -0.1]);
    expect(explodeOffset([0.2, 0, -0.1], 140)).toEqual([0.2, 0, -0.1]);
  });
});

describe('floorLift', () => {
  it('raises the model just enough to keep every part above the floor', () => {
    expect(floorLift([0, 0.12, -0.1])).toBeCloseTo(0.1);
    expect(floorLift([0, 0.5])).toBe(0);
    expect(floorLift([])).toBe(0);
  });
});

describe('easeInOutCubic', () => {
  it('runs from 0 to 1', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.5)).toBe(0.5);
    expect(easeInOutCubic(1)).toBe(1);
  });
});
