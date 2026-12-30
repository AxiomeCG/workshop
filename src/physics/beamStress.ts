/**
 * Euler-Bernoulli bending of a rectangular panel under a single point load.
 *
 * The load is taken at midspan between two supports, or at the free end of a cantilever. With clamped ends midspan is
 * not the worst spot (the moment peaks at the ends as much as in the middle, and more so for a load off center), so
 * the numbers describe this load, not a limit.
 */

export type SupportType = 'simply-supported' | 'fixed-ends' | 'cantilever';

export type BeamInput = {
  loadKg: number;
  spanMm: number;
  widthMm: number;
  thicknessMm: number;
  youngsModulusMPa: number;
  yieldStrengthMPa: number;
  supportType: SupportType;
};

export type BeamStatus = 'SAFE' | 'CAUTION' | 'OVERLOAD';

export type BeamResult = {
  deflectionMm: number;
  bendingStressMPa: number;
  /** Yield strength over peak stress; `Infinity` without a load. */
  safetyFactor: number;
  status: BeamStatus;
};

export const GRAVITY = 9.81;

/** Deflection = F L³ / (k E I) and peak moment = F L / m, by support. */
const SUPPORT_FACTORS: Record<SupportType, { deflection: number; moment: number }> = {
  'simply-supported': { deflection: 48, moment: 4 },
  'fixed-ends': { deflection: 192, moment: 8 },
  cantilever: { deflection: 3, moment: 1 },
};

const SAFE_FACTOR = 3;

function statusFor(safetyFactor: number): BeamStatus {
  if (safetyFactor >= SAFE_FACTOR) return 'SAFE';
  return safetyFactor >= 1 ? 'CAUTION' : 'OVERLOAD';
}

export function analyseBeam(input: BeamInput): BeamResult {
  const { loadKg, spanMm, widthMm, thicknessMm, youngsModulusMPa, yieldStrengthMPa } = input;
  if (!(loadKg >= 0)) throw new RangeError('The load must be zero or more.');
  for (const [name, value] of Object.entries({ spanMm, widthMm, thicknessMm, youngsModulusMPa, yieldStrengthMPa })) {
    if (!(value > 0)) throw new RangeError(`${name} must be more than zero (thickness, width, span and material).`);
  }

  const { deflection, moment } = SUPPORT_FACTORS[input.supportType];
  const forceN = loadKg * GRAVITY;
  const inertiaMm4 = (widthMm * thicknessMm ** 3) / 12;
  const deflectionMm = (forceN * spanMm ** 3) / (deflection * youngsModulusMPa * inertiaMm4);
  const momentNmm = (forceN * spanMm) / moment;
  const bendingStressMPa = (momentNmm * (thicknessMm / 2)) / inertiaMm4;
  const safetyFactor = bendingStressMPa > 0 ? yieldStrengthMPa / bendingStressMPa : Infinity;

  return { deflectionMm, bendingStressMPa, safetyFactor, status: statusFor(safetyFactor) };
}

/** Stress at `u` along the span (0 to 1), as a share of the peak: the shape of the bending moment. */
export function stressProfile(supportType: SupportType, u: number): number {
  const x = Math.min(1, Math.max(0, u));
  switch (supportType) {
    case 'simply-supported':
      return 1 - Math.abs(2 * x - 1);
    case 'fixed-ends':
      return Math.abs(1 - 4 * Math.min(x, 1 - x));
    case 'cantilever':
      return 1 - x;
  }
}

const HEAT_STOPS: [number, number, number][] = [
  [0x22, 0xc5, 0x5e],
  [0xea, 0xb3, 0x08],
  [0xf9, 0x73, 0x16],
  [0xef, 0x44, 0x44],
];

export const HEAT_STOPS_CSS = ['#22c55e', '#eab308', '#f97316', '#ef4444'] as const;

/** Heatmap color for a share of the peak stress (0 to 1), as an sRGB hex string; or for a share of something else, with other stops. */
export function heatColor(share: number, stops: readonly (readonly [number, number, number])[] = HEAT_STOPS): string {
  const position = Math.min(1, Math.max(0, share)) * (stops.length - 1);
  const index = Math.min(stops.length - 2, Math.floor(position));
  const from = stops[index]!;
  const to = stops[index + 1]!;
  const t = position - index;
  const channels = from.map((value, i) => Math.round(value + (to[i]! - value) * t));
  return `#${channels.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}
