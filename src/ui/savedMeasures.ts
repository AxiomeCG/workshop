/** What a caliper said of the coupon, for each printer with each plastic. It stays in this browser. */

import type { PrinterId } from '../model/assemblySchema';
import { kindOf } from '../print/partChecks';
import { DRAWN_MM, problemWithMeasure, type Measures } from '../print/profile';

const STORAGE_KEY = 'workshop-printers';
export const MEASURED = Object.keys(DRAWN_MM) as (keyof Measures)[];
export type Measured = Record<string, Measures>;

export const profileOf = (printer: PrinterId, filament: string): string => `${printer} ${kindOf(filament)}`;

/** Anyone may have written there: only what can be is taken. */
export function loadMeasured(): Measured {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return Object.fromEntries(
      Object.entries((stored ?? {}) as Record<string, Partial<Record<string, unknown>> | null>).map(([profile, found]) => [
        profile,
        Object.fromEntries(MEASURED.flatMap((which) => {
          const mm = found?.[which];
          return typeof mm === 'number' && problemWithMeasure(which, mm) === null ? [[which, mm]] : [];
        })),
      ]),
    );
  } catch {
    return {};
  }
}

export function saveMeasured(measured: Measured): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(measured));
  } catch {
    // Some frames have no storage: it then lasts as long as the page.
  }
}
