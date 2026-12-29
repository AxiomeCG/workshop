/**
 * A grip that the file of the hand does not have. Its `Pinch` closes along the arm: around a flat tab, the arm would have
 * to come from the side. Here the thumb and the index are on both sides of the tab, straight ahead of the arm.
 */

import { AnimationClip, Euler, Matrix4, Quaternion, QuaternionKeyframeTrack, Vector3, type Object3D } from 'three';
import type { ActorClip, Joint, TryActor, Vec3 } from '../model/assemblySchema';

const NAME = 'SidePinch' satisfies ActorClip;
/** Where the two fingers hold the tab, from the wrist. It is as wide as the round of `Pinch`, and their tips need 10.5 mm of it. */
export const SIDE_PINCH_M: Vec3 = [0.054, -0.0503, 0.077];
const CLOSES_IN_S = 0.35;

/** In degrees from the hand at rest, about the axes of the hand. The two hands do not have the same thumb. */
type Turns = Record<string, Vec3>;
const curled = (...curls: [string, number, number, number][]): Turns =>
  Object.fromEntries(curls.flatMap(([finger, ...turns]) => turns.map((turn, i) => [`${finger}${i + 1}`, [turn, 0, 0]])));
const POSES: Record<'file' | 'drawn', Turns> = {
  file: {
    ...curled(['Middle', 1.3, 60.7, 27.3], ['Ring', 4.3, 60.7, 27.3], ['Pinky', 7.3, 60.7, 27.3]),
    Index1: [79, -3, 0], Index2: [63.7, 0, 0], Index3: [27.2, 0, 0],
    Thumb1: [9.5, -1, -0.5], Thumb2: [8.4, 8.8, 0], Thumb3: [6.7, 19, 0],
  },
  drawn: {
    ...curled(['Middle', 7.6, 96.9, 33.3], ['Ring', 10.6, 96.9, 33.3], ['Pinky', 13.6, 96.9, 33.3]),
    Index1: [71.8, 6.8, 0], Index2: [89.5, 0, 0], Index3: [27.1, 0, 0],
    Thumb1: [34.8, -0.4, -2.1], Thumb2: [-8, -14.9, 0], Thumb3: [4.5, -4.2, 0],
  },
};

const turnOf = (degrees: Vec3) => new Quaternion().setFromEuler(new Euler(...(degrees.map((value) => (value * Math.PI) / 180) as Vec3)));

/** The clip for a hand at rest, whatever the axes of its bones are; nothing for what does not have these bones. */
export function sidePinch(hand: Object3D, made: keyof typeof POSES): AnimationClip[] {
  hand.updateWorldMatrix(false, true);
  const tracks = Object.entries(POSES[made]).flatMap(([name, degrees]) => {
    const bone = hand.getObjectByName(`mixamorigRightHand${name}`);
    if (!bone) return [];
    const parent = bone.parent!.getWorldQuaternion(new Quaternion());
    const turned = parent.clone().invert().multiply(turnOf(degrees)).multiply(parent).multiply(bone.quaternion);
    return [new QuaternionKeyframeTrack(`${bone.name}.quaternion`, [0, CLOSES_IN_S], [...bone.quaternion.toArray(), ...turned.toArray()])];
  });
  return tracks.length > 0 ? [new AnimationClip(NAME, -1, tracks)] : [];
}

/** While a lid opens, its tab turns between the two fingers: the hand stays upright, and its wrist only goes down by this share of the angle. */
const WRIST_GOES_DOWN = 0.2;

/** Where a hand is on a lid at `angle`, from where it is on the closed one: in the frame of the lid, about the tab it holds. */
export function handOnLid({ clip, anchorM, rotationYDeg = 0, scale = 1 }: TryActor, { axis }: Joint, angle: number): Matrix4 {
  if (clip !== NAME) return new Matrix4();
  const tab = new Vector3(...SIDE_PINCH_M).multiplyScalar(scale).applyAxisAngle(new Vector3(0, 1, 0), (rotationYDeg * Math.PI) / 180).add(new Vector3(...anchorM));
  const back = new Matrix4().makeRotationAxis(new Vector3(...axis).normalize(), -angle * (1 + WRIST_GOES_DOWN));
  return new Matrix4().makeTranslation(tab).multiply(back).multiply(new Matrix4().makeTranslation(tab.clone().negate()));
}
