import type { Step, Vec3 } from './assemblySchema';

export const INSERT_DURATION_S = 0.7;
/** In the timeline, a piece first comes from where it was sawn. */
export const FLY_DURATION_S = 0.8;
export const AUTOPLAY_INTERVAL_MS = 2200;

export type PartState = 'assembled' | 'active' | 'upcoming';

/** Index of the step that adds a part; -1 when no step does, so that the part is always there. */
export function partStepIndex(steps: Step[], partId: string): number {
  return steps.findIndex((step) => step.partIds.includes(partId));
}

export function stateAtStep(stepIndex: number, currentIndex: number): PartState {
  if (stepIndex === currentIndex) return 'active';
  return stepIndex < currentIndex ? 'assembled' : 'upcoming';
}

export function easeInOutCubic(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x ** 3 : 1 - (2 - 2 * x) ** 3 / 2;
}

// Adding 0 turns -0 into 0.
const scale = (vector: Vec3, factor: number) => vector.map((value) => value * factor + 0) as Vec3;

/** Where a part of the current step is, relative to its seat, `elapsedS` after the step began. */
export function insertOffset(insertOffsetM: Vec3, elapsedS: number): Vec3 {
  return scale(insertOffsetM, 1 - easeInOutCubic(elapsedS / INSERT_DURATION_S));
}

export function explodeOffset(explodeOffsetM: Vec3, percent: number): Vec3 {
  return scale(explodeOffsetM, Math.min(100, Math.max(0, percent)) / 100);
}

/** How far to raise the model so that its lowest part (by the bottom of each) does not sink into the floor. */
export function floorLift(bottomsM: number[]): number {
  return Math.max(0, -Math.min(0, ...bottomsM));
}
