export type TiltStatus = 'STANDING' | 'TIPPING' | 'TIPPED';

/** From about 30°, the center of mass of the nightstand is past its feet: it does not come back. The design checks and the crowd call it fallen from here on; `stays-upright` of a scene, for any thing, from `TIPPED_DEG` on. */
export const FALLEN_DEG = 30;
export function tiltStatus(degrees: number): TiltStatus {
  if (degrees < 2) return 'STANDING';
  return degrees < FALLEN_DEG ? 'TIPPING' : 'TIPPED';
}
