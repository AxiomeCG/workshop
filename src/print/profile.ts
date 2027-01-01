/** How far what a printer makes is from what was drawn: usual values, until somebody puts a caliper on its coupon. */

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
