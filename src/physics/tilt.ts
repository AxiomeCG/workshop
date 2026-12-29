export type TiltStatus = 'STANDING' | 'TIPPING' | 'TIPPED';

/** From about 30°, the center of mass of the nightstand is past its feet: it does not come back. */
export function tiltStatus(degrees: number): TiltStatus {
  if (degrees < 2) return 'STANDING';
  return degrees < 30 ? 'TIPPING' : 'TIPPED';
}
