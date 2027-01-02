/** How far what a printer makes is from what was drawn: usual values, until somebody puts a caliper on its coupon. */

import { COUPON_MM } from './coupon';
import type { From } from './notices';

/** Of a printer with one plastic. */
export type PrinterErrors = {
  /** How much wider than drawn an outside comes out. */
  outsideMm: number;
  /** The same for a hole: under 0, it is narrower. */
  holeMm: number;
  from: { outside: Extract<From, 'measured' | 'default'>; hole: Extract<From, 'measured' | 'default'> };
};

/** As one study found on one printer: doi.org/10.3390/pr11102810. The gaps of `fits.ts` are made for it. */
export const DEFAULT_ERRORS: PrinterErrors = { outsideMm: 0, holeMm: -0.2, from: { outside: 'default', hole: 'default' } };

/** What the caliper says of the coupon, in millimeters. One that is left out was not measured. */
export type Measures = { outsideMm?: number; holeMm?: number };
export const DRAWN_MM: Record<keyof Measures, number> = { outsideMm: COUPON_MM.outside, holeMm: COUPON_MM.hole };
/** A printer that is farther off than that has another problem, or this is not that side of the coupon. */
const MOST_OFF_MM = 1;

/** Why this cannot be what was asked for; null when it can. */
export function problemWithMeasure(which: keyof Measures, mm: number): string | null {
  const drawn = DRAWN_MM[which];
  if (Math.abs(mm - drawn) <= MOST_OFF_MM) return null;
  return `${which === 'outsideMm' ? 'The side' : 'The hole'} was drawn ${drawn.toFixed(2)} mm wide: this must be ${drawn - MOST_OFF_MM} to ${drawn + MOST_OFF_MM} mm.`;
}

export function errorsOf({ outsideMm, holeMm }: Measures): PrinterErrors {
  return {
    outsideMm: outsideMm === undefined ? DEFAULT_ERRORS.outsideMm : outsideMm - DRAWN_MM.outsideMm,
    holeMm: holeMm === undefined ? DEFAULT_ERRORS.holeMm : holeMm - DRAWN_MM.holeMm,
    from: { outside: outsideMm === undefined ? 'default' : 'measured', hole: holeMm === undefined ? 'default' : 'measured' },
  };
}
