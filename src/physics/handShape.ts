/**
 * The hand of the kit (`public/kit/actors/workshop-hand.glb`) as the physics has it: a right hand 0.185 m long, open. In
 * millimeters from the wrist: fingers to +Z, palm to -Y, thumb to +X. Its shapes go around all of its skin, held by a test:
 * what they do not go through, the skin does not.
 */

import type { Vec3 } from '../model/assemblySchema';

export const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'] as const;
export type Finger = (typeof FINGERS)[number];

/** `at` is its joint; `from` and `to` are the ends of its capsule, from there. A positive angle about `axis` bends it to the palm. */
export type Phalanx = { name: string; parent: string; at: Vec3; axis: Vec3; limitsDeg: [number, number]; from: Vec3; to: Vec3; radius: number };

export const PALM = 'Palm';
export const PHALANGES: readonly Phalanx[] = [
  { name: 'Index1', parent: 'Palm', at: [32.8, 2, 91.5], axis: [0.998, 0, -0.07], limitsDeg: [-15, 90], from: [0, 0, 0], to: [1.8, 0.2, 25.1], radius: 10.3 },
  { name: 'Index2', parent: 'Index1', at: [35.2, 2, 126.4], axis: [0.998, 0, -0.07], limitsDeg: [0, 110], from: [0, 0, 0], to: [1.2, 0, 17.6], radius: 9.4 },
  { name: 'Index3', parent: 'Index2', at: [37.1, 2, 153.3], axis: [0.998, 0, -0.07], limitsDeg: [0, 75], from: [0, 0, 0], to: [0.9, 0, 13.2], radius: 8.4 },
  { name: 'Middle1', parent: 'Palm', at: [10.8, 2, 96], axis: [1, 0, 0], limitsDeg: [-15, 90], from: [0, 0, 0], to: [0, 0, 27.3], radius: 10.5 },
  { name: 'Middle2', parent: 'Middle1', at: [10.8, 2, 133], axis: [1, 0, 0], limitsDeg: [0, 110], from: [0, 0, 0], to: [0, 0.6, 19.2], radius: 9.5 },
  { name: 'Middle3', parent: 'Middle2', at: [10.8, 2, 162.4], axis: [1, 0, 0], limitsDeg: [0, 75], from: [0, 0, 0], to: [0, -0.1, 14.7], radius: 8.5 },
  { name: 'Ring1', parent: 'Palm', at: [-11, 2, 94], axis: [0.999, 0, 0.052], limitsDeg: [-15, 90], from: [0, 0, 0], to: [-1.4, 0, 25.8], radius: 9.8 },
  { name: 'Ring2', parent: 'Ring1', at: [-12.8, 2, 129], axis: [0.999, 0, 0.052], limitsDeg: [0, 110], from: [0, 0, 0], to: [-1, 0.1, 18.3], radius: 9.0 },
  { name: 'Ring3', parent: 'Ring2', at: [-14.3, 2, 156.3], axis: [0.999, 0, 0.052], limitsDeg: [0, 75], from: [0, 0, 0], to: [-0.7, -0.1, 13.7], radius: 8.1 },
  { name: 'Pinky1', parent: 'Palm', at: [-31, 1, 88.5], axis: [0.993, 0, 0.122], limitsDeg: [-15, 90], from: [0, 0, 0], to: [-2.4, 0.4, 19.6], radius: 8.4 },
  { name: 'Pinky2', parent: 'Pinky1', at: [-34.5, 1, 116.9], axis: [0.993, 0, 0.122], limitsDeg: [0, 110], from: [0, 0, 0], to: [-1.6, 0.1, 13.4], radius: 7.7 },
  { name: 'Pinky3', parent: 'Pinky2', at: [-37.1, 1, 138.5], axis: [0.993, 0, 0.122], limitsDeg: [0, 75], from: [0, 0, 0], to: [-1.4, -0.2, 11.6], radius: 6.9 },
  { name: 'Thumb1', parent: 'Palm', at: [21, -9, 17], axis: [0.16, -0.896, -0.415], limitsDeg: [-30, 45], from: [2.9, -1.1, 3.4], to: [17.3, -6.4, 20.5], radius: 16.4 },
  { name: 'Thumb2', parent: 'Thumb1', at: [48, -19, 49], axis: [0.166, -0.9, -0.403], limitsDeg: [-20, 55], from: [0.6, -0.4, 1.2], to: [9, -6.1, 17.4], radius: 11.1 },
  { name: 'Thumb3', parent: 'Thumb2', at: [62, -28.5, 76], axis: [0.166, -0.9, -0.403], limitsDeg: [-15, 75], from: [0, 0, 0], to: [8.5, -5.8, 16.4], radius: 9.6 },
];
/** The thumb also swings from beside the palm to in front of it. */
export const OPPOSE = 'ThumbOppose';
export const OPPOSE_LIMITS_DEG: [number, number] = [-15, 85];

/** The corners of what the palm and the wrist are made of. */
export const PALM_HULLS: readonly (readonly Vec3[])[] = [
  [[-28.5, -7.8, -43], [-27.3, -9, -44.2], [-28.5, -7.8, -13.3], [-27.3, -9, -12], [-13.9, -22.4, -44.2], [-13.9, -22.4, -12], [-28.5, 7.8, -43], [-27.3, 9, -44.2], [-28.5, 7.8, -13.3], [-27.3, 9, -12], [-13.9, 22.4, -44.2], [-13.9, 22.4, -12], [13.9, -22.4, -44.2], [13.9, -22.4, -12], [13.9, 22.4, -44.2], [27.3, -9, -44.2], [27.3, 9, -44.2], [13.9, 22.4, -12], [27.3, -9, -12], [27.3, 9, -12], [28.5, -7.8, -43], [28.5, -7.8, -13.3], [28.5, 7.8, -43], [28.5, 7.8, -13.3]],
  [[-30.1, -7.7, -12.2], [-26.2, -11.5, -16], [-30.1, -7.7, 21.1], [-29.2, -8.6, 22], [-19.2, -18.6, -16], [-19.2, -18.6, 22], [-30.1, 14, -12.2], [-26.2, 17.8, -16], [-30.1, 14, 21.1], [-29.2, 14.8, 22], [-22.4, 21.7, -16], [-22.4, 21.7, 22], [19.1, -18.6, -16], [19.1, -18.6, 22], [24.5, 21.7, -16], [26.2, -11.4, -16], [26.2, 19.9, -16], [24.5, 21.7, 22], [31.4, -6.3, 22], [31.4, 14.8, 22], [31.4, -6.2, -10.8], [31.4, 14.7, -10.8]],
  [[-39.3, -7.7, 29], [-30.7, -16.3, 20.4], [-39.3, -7.7, 57.8], [-39.1, -7.9, 58], [-30.7, -16.3, 58], [-39.3, 11.8, 29], [-29.5, 21.7, 19.1], [-28.4, -16.3, 18], [-28.4, 21.7, 18], [-39.3, 11.8, 57.8], [-39.1, 12, 58], [-29.5, 21.7, 58], [29.9, -16.3, 18], [30.2, -16.3, 58], [30.2, -16.3, 18.4], [29.9, 21.7, 18], [31.7, 21.7, 58], [40.6, -5.9, 58], [40.6, 12.7, 58], [31.7, 21.7, 19.8], [40.6, -5.9, 28.8], [40.6, 12.7, 28.8]],
  [[-39.9, -8.1, 56.1], [-37.8, -10.2, 54], [-39.9, -8.1, 77.8], [-31.5, -16.5, 86.1], [-31.5, -16.5, 54], [-39.9, 11.8, 56.1], [-37.8, 13.9, 54], [-39.9, 11.8, 77.8], [-30.2, 21.5, 87.5], [-26, -16.5, 91.7], [-26, 21.5, 91.7], [-30.2, 21.5, 54], [35.3, -16.5, 54], [33.2, -16.5, 91.7], [35.3, -16.5, 89.6], [34.1, 21.5, 54], [39.2, -12.6, 54], [39.2, 16.4, 54], [33.2, 21.5, 91.7], [34.1, 21.5, 90.8], [43.7, -8, 58.6], [43.7, -8, 81.2], [43.7, 11.8, 58.6], [43.7, 11.8, 81.2]],
];

/** The joints of a finger, from the palm to its tip. The thumb has one more. */
export const JOINTS_OF: Record<Finger, readonly string[]> = {
  thumb: [OPPOSE, 'Thumb1', 'Thumb2', 'Thumb3'],
  index: ['Index1', 'Index2', 'Index3'],
  middle: ['Middle1', 'Middle2', 'Middle3'],
  ring: ['Ring1', 'Ring2', 'Ring3'],
  pinky: ['Pinky1', 'Pinky2', 'Pinky3'],
};

/** What a finger that is all curled up asks of its joints. */
export const FIST_DEG: Record<Finger, readonly number[]> = { thumb: [70, 30, 40, 50], index: [80, 100, 65], middle: [80, 100, 65], ring: [80, 100, 65], pinky: [80, 100, 65] };

const NAMES: Record<string, string> = { Palm: 'palm', Thumb: 'thumb', Index: 'index finger', Middle: 'middle finger', Ring: 'ring finger', Pinky: 'little finger' };
/** `Index3` is a part of the index finger. */
export const nameOfBone = (bone: string): string => NAMES[bone.replace(/\d$/, '')]!;
