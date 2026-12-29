/**
 * The dummy and the hand, drawn by the app itself: they stand in for `kit/actors/*.glb`, and have the same frame, the
 * same bones and the same clips.
 *
 * Meters, Y up. The dummy stands on the floor and looks to +Z. The hand is a right one: its wrist is at the origin, its
 * fingers point to +Z and its palm is down. Each shell is rigid and hangs on one bone, named as in Mixamo.
 */

import {
  AnimationClip,
  CylinderGeometry,
  Euler,
  Group,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  QuaternionKeyframeTrack,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  VectorKeyframeTrack,
  BufferGeometry,
  Float32BufferAttribute,
  type KeyframeTrack,
  type Object3D,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ActorClip, ActorId, Vec3 } from '../model/assemblySchema';
import { easeInOutCubic } from '../model/stepAnimation';
import { sidePinch } from './sidePinch';

export type Actor = { scene: Object3D; clips: AnimationClip[]; dispose: () => void };

const LOOKS = {
  shell: { color: '#F1F2F4', roughness: 0.42, metalness: 0.05 },
  carbon: { color: '#1E232D', roughness: 0.72, metalness: 0.08 },
  signal: { color: '#E10600', roughness: 0.35, metalness: 0.1 },
} as const;
type Look = keyof typeof LOOKS;

const RAD = Math.PI / 180;
const quaternion = ([x, y, z]: Vec3) => new Quaternion().setFromEuler(new Euler(x * RAD, y * RAD, z * RAD));

/** Turns by bone, in degrees. A bone that is not there keeps its turn at rest. */
type Pose = Record<string, Vec3>;
type Frame = { atS: number; pose: Pose; hipsY?: number; hipsZ?: number };

class Rig {
  readonly scene = new Group();
  private readonly bones = new Map<string, Group>();
  private readonly shapes = new Map<Group, Map<Look, BufferGeometry[]>>();

  bone(name: string, parent: string | null, at: Vec3, turn: Vec3 = [0, 0, 0]): this {
    const bone = new Group();
    bone.name = `mixamorig${name}`;
    bone.position.set(...at);
    bone.quaternion.copy(quaternion(turn));
    (parent ? this.bones.get(parent)! : this.scene).add(bone);
    this.bones.set(name, bone);
    return this;
  }

  add(name: string, look: Look, ...geometries: BufferGeometry[]): this {
    const bone = this.bones.get(name)!;
    const looks = this.shapes.get(bone) ?? new Map<Look, BufferGeometry[]>();
    this.shapes.set(bone, looks.set(look, [...(looks.get(look) ?? []), ...geometries]));
    return this;
  }

  /** The turns of every bone that a clip moves, at each of its frames. */
  clip(name: ActorClip, frames: Frame[]): AnimationClip {
    const times = frames.map(({ atS }) => atS);
    const tracks: KeyframeTrack[] = [...this.bones].map(([id, bone]) => {
      const turns = frames.flatMap(({ pose }) => (pose[id] ? quaternion(pose[id]!) : bone.quaternion).toArray());
      return new QuaternionKeyframeTrack(`${bone.name}.quaternion`, times, turns);
    });
    const hips = this.bones.get('Hips');
    if (hips) {
      const { x, y, z } = hips.position;
      tracks.push(new VectorKeyframeTrack(`${hips.name}.position`, times, frames.flatMap(({ hipsY = y, hipsZ = z }) => [x, hipsY, hipsZ])));
    }
    return new AnimationClip(name, -1, tracks);
  }

  done(clips: AnimationClip[]): Actor {
    const materials = new Map((Object.keys(LOOKS) as Look[]).map((look) => [look, new MeshStandardMaterial(LOOKS[look])]));
    const merged: BufferGeometry[] = [];
    for (const [bone, looks] of this.shapes) {
      for (const [look, geometries] of looks) {
        // One mesh per bone and material.
        for (const one of geometries) one.deleteAttribute('uv');
        const geometry = mergeGeometries(geometries)!;
        for (const one of geometries) one.dispose();
        merged.push(geometry);
        bone.add(new Mesh(geometry, materials.get(look)));
      }
    }
    return {
      scene: this.scene,
      clips,
      dispose: () => {
        for (const geometry of merged) geometry.dispose();
        for (const material of materials.values()) material.dispose();
      },
    };
  }
}

/** Where along the axis, half the width, half the depth, and how far the section is moved in depth. */
type Section = [at: number, width: number, depth: number, shift?: number];

const catmullRom = (a: number, b: number, c: number, d: number, t: number) =>
  b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));

/** A closed shell along +Y through soft rectangles. `power` 2 is an ellipse, more is squarer. */
function loft(sections: Section[], { power = 2.5, sides = 24, steps = 3 } = {}): BufferGeometry {
  const rings: [number, number, number, number][] = [];
  const point = (i: number) => sections[Math.min(sections.length - 1, Math.max(0, i))]!;
  for (let i = 0; i < sections.length - 1; i++) {
    for (let s = 0; s < steps; s++) {
      rings.push([0, 1, 2, 3].map((k) => {
        const [a, b, c, d] = [point(i - 1)[k] ?? 0, point(i)[k] ?? 0, point(i + 1)[k] ?? 0, point(i + 2)[k] ?? 0];
        return k === 0 ? b + (c - b) * (s / steps) : catmullRom(a, b, c, d, s / steps);
      }) as [number, number, number, number]);
    }
  }
  const last = sections.at(-1)!;
  rings.push([last[0], last[1], last[2], last[3] ?? 0]);
  // The ends are rounded over a little, then closed.
  const cap = ([at, w, d, shift]: (typeof rings)[number], out: number): (typeof rings)[number] => {
    const edge = Math.min(w, d) * 0.22;
    return [at + out * edge, w - edge, d - edge, shift];
  };
  rings.unshift(cap(rings[0]!, -1));
  rings.push(cap(rings.at(-1)!, 1));

  const positions: number[] = [];
  const index: number[] = [];
  const soft = (value: number) => Math.sign(value) * Math.abs(value) ** (2 / power);
  for (const [at, w, d, shift] of rings) {
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * Math.PI * 2;
      positions.push(w * soft(Math.cos(a)), at, d * soft(Math.sin(a)) + shift);
    }
  }
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < sides; j++) {
      const [a, b] = [i * sides + j, i * sides + ((j + 1) % sides)];
      index.push(a, a + sides, b, b, a + sides, b + sides);
    }
  }
  for (const [ring, up] of [[0, false], [rings.length - 1, true]] as const) {
    const middle = positions.length / 3;
    positions.push(0, rings[ring]![0], rings[ring]![3]);
    for (let j = 0; j < sides; j++) {
      const [a, b] = [ring * sides + j, ring * sides + ((j + 1) % sides)];
      index.push(...(up ? [a, middle, b] : [b, middle, a]));
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

const ball = (x: number, y: number, z: number, at: Vec3 = [0, 0, 0]) => new SphereGeometry(1, 20, 14).scale(x, y, z).translate(...at);
/** A cylinder along X, as the pin of a hinge. */
const pin = (radius: number, length: number, at: Vec3 = [0, 0, 0], sides = 24) =>
  new CylinderGeometry(radius, radius, length, sides).rotateZ(Math.PI / 2).translate(...at);
/** The red ring on both ends of a pin. */
const rings = (radius: number, x: number, thick = 0.0028, at: Vec3 = [0, 0, 0]) =>
  [-1, 1].map((side) => new TorusGeometry(radius, thick, 6, 24).rotateY(Math.PI / 2).translate(at[0] + side * x, at[1], at[2]));
/** From an axis along +Y to one along +Z, the depth then going down. */
const alongZ = (geometry: BufferGeometry) => geometry.rotateX(Math.PI / 2);
/** Along −Y, for what hangs. */
const hanging = (sections: Section[], options?: Parameters<typeof loft>[1]) =>
  loft([...sections].reverse().map(([at, ...rest]): Section => [-at, ...rest]), options);

const FINGERS = [
  { name: 'Index', x: 0.0305, z: 0.091, scale: 0.93 },
  { name: 'Middle', x: 0.0105, z: 0.095, scale: 1 },
  { name: 'Ring', x: -0.0098, z: 0.0915, scale: 0.93 },
  { name: 'Pinky', x: -0.0292, z: 0.084, scale: 0.75 },
];
const PHALANGES = [0.041, 0.027, 0.022];

/**
 * The bones and the shells of a hand, on a bone that is its wrist. `side` is 1 for a right hand: its thumb is on +X.
 * The hands of the dummy are seen from afar: `coarse` draws them with fewer triangles.
 */
function addHand(rig: Rig, hand: string, side: 1 | -1, coarse = false) {
  const round = coarse ? { sides: 8, steps: 1 } : { sides: 18, steps: 3 };
  const pinSides = coarse ? 8 : 20;
  rig.add(
    hand,
    'shell',
    alongZ(loft([[0.012, 0.025, 0.013], [0.03, 0.033, 0.0155], [0.058, 0.0405, 0.0155], [0.08, 0.0405, 0.0135], [0.089, 0.0375, 0.0105]], { power: 3 })),
    // The base of the thumb, under the palm.
    ball(0.015, 0.0115, 0.026, [side * 0.024, -0.009, 0.034]),
  );
  rig.add(hand, 'carbon', alongZ(loft([[0.078, 0.036, 0.0095], [0.09, 0.0365, 0.0085]], { power: 3 })));
  for (const { name, x, z, scale } of FINGERS) {
    PHALANGES.forEach((full, i) => {
      const length = full * scale;
      const bone = `${hand}${name}${i + 1}`;
      const before = i === 0 ? hand : `${hand}${name}${i}`;
      rig.bone(bone, before, i === 0 ? [side * x, 0, z] : [0, 0, PHALANGES[i - 1]! * scale]);
      const r = (0.0092 - i * 0.0007) * (0.85 + 0.15 * scale);
      rig.add(bone, 'carbon', pin(r * 0.86, r * 1.7, undefined, pinSides));
      if (!coarse) rig.add(bone, 'signal', ...[-1, 1].map((end) => pin(r * 0.28, 0.0006, [end * r * 0.87, 0, 0], 12)));
      rig.add(bone, 'shell', alongZ(loft([[r * 0.75, r * 0.88, r * 0.84], [length * 0.5, r, r * 0.95], [length - r * (i === 2 ? 0.45 : 0.75), r * (i === 2 ? 0.72 : 0.9), r * (i === 2 ? 0.62 : 0.84)]], round)));
    });
  }
  THUMB.forEach(({ length, turn }, i) => {
    const bone = `${hand}Thumb${i + 1}`;
    rig.bone(bone, i === 0 ? hand : `${hand}Thumb${i}`, i === 0 ? [side * 0.03, -0.007, 0.03] : [0, 0, THUMB[i - 1]!.length], mirrored(turn, side));
    const r = 0.0108 - i * 0.0009;
    rig.add(bone, 'carbon', pin(r * 0.86, r * 1.7, undefined, pinSides));
    if (!coarse) rig.add(bone, 'signal', ...[-1, 1].map((end) => pin(r * 0.28, 0.0006, [end * r * 0.87, 0, 0], 12)));
    rig.add(bone, 'shell', alongZ(loft([[r * 0.7, r * 0.9, r * 0.86], [length * 0.5, r * 1.03, r * 0.97], [length - r * (i === 2 ? 0.3 : 0.7), r * (i === 2 ? 0.7 : 0.92), r * (i === 2 ? 0.6 : 0.86)]], round)));
  });
}

const THUMB: { length: number; turn: Vec3 }[] = [
  { length: 0.036, turn: [8, 52, 0] },
  { length: 0.03, turn: [4, -10, 0] },
  { length: 0.026, turn: [4, -8, 0] },
];
/** The other hand is seen in a mirror: its turns about Y and Z go the other way. */
const mirrored = ([x, y, z]: Vec3, side: 1 | -1): Vec3 => [x, side * y, side * z];

/** The curl of each finger, from its root to its tip, and the turns of the thumb. */
function fingers(hand: string, side: 1 | -1, curls: Partial<Record<string, Vec3>> & { all: Vec3 }, thumb: Vec3[] = THUMB.map(({ turn }) => turn)): Pose {
  const pose: Pose = {};
  FINGERS.forEach(({ name }, k) => {
    // Fingers fan out a little when they are straight, and close up in a fist.
    const curl = curls[name] ?? curls.all;
    const fan = side * (1.2 - k) * 3 * Math.max(0, 1 - curl[1] / 45);
    curl.forEach((degrees, i) => (pose[`${hand}${name}${i + 1}`] = [degrees, i === 0 ? fan : 0, 0]));
  });
  thumb.forEach((turn, i) => (pose[`${hand}Thumb${i + 1}`] = mirrored(turn, side)));
  return pose;
}

const HAND = 'RightHand';

function createHand(): Actor {
  const rig = new Rig().bone(HAND, null, [0, 0, 0]);
  addHand(rig, HAND, 1);
  // The wrist, and the start of an arm.
  rig.add(HAND, 'carbon', alongZ(loft([[-0.024, 0.0265, 0.0235], [0.016, 0.0245, 0.0165]], { power: 2.2 })));
  rig.add(HAND, 'signal', alongZ(loft([[-0.0095, 0.0272, 0.0228], [-0.007, 0.0272, 0.0226]], { power: 2.2, steps: 1 })));
  rig.add(HAND, 'shell', alongZ(loft([[-0.125, 0.036, 0.034], [-0.07, 0.034, 0.031], [-0.026, 0.0295, 0.0265]], { power: 2.2 })));

  const open = fingers(HAND, 1, { all: [4, 8, 6] });
  const to = (pose: Pose, bySeconds = 0.35): Frame[] => [{ atS: 0, pose: open }, { atS: bySeconds, pose }];
  return rig.done([
    rig.clip('Open', to(fingers(HAND, 1, { all: [2, 5, 4] }), 0.25)),
    // Over the edge of a drawer or around a handle.
    rig.clip('Grasp', to(fingers(HAND, 1, { all: [10, 74, 34], Pinky: [8, 74, 20] }, [[34, 34, 0], [18, -14, 0], [26, -10, 0]]))),
    // On both sides of a round 22 mm thick, upright, 90 mm ahead of the wrist.
    rig.clip('Pinch', to(fingers(HAND, 1, { all: [24, 34, 22], Index: [48, 50, 20], Middle: [44, 44, 20], Pinky: [14, 26, 18] }, [[46, 26, 0], [10, -18, 0], [8, -8, 0]]))),
    ...sidePinch(rig.scene, 'drawn'),
    // The palm forward, the fingers up.
    rig.clip('Push', to({ ...fingers(HAND, 1, { all: [-6, 4, 3] }), [HAND]: [-78, 0, 0] })),
  ]);
}

/** Joints of the dummy, in meters above the floor and beside its middle. */
const BODY = { hips: 0.93, spine: 1.02, spine1: 1.12, spine2: 1.23, shoulder: 1.415, neck: 1.462, head: 1.545, armX: 0.198, thighX: 0.098 };
const LIMB = { upperArm: 0.285, foreArm: 0.245, thigh: 0.415, shin: 0.4, foot: 0.085 };
/** On a seat 0.45 m high, its middle 0.27 m behind the feet: the same as the dummy of the kit. */
const SEATED = { hipsY: 0.573, hipsZ: -0.36, inS: 1.1 };
/** Arms a little away from the body. */
const ARM_OUT = 11;

function createDummy(): Actor {
  const rig = new Rig()
    .bone('Hips', null, [0, BODY.hips, 0])
    .bone('Spine', 'Hips', [0, BODY.spine - BODY.hips, 0])
    .bone('Spine1', 'Spine', [0, BODY.spine1 - BODY.spine, 0])
    .bone('Spine2', 'Spine1', [0, BODY.spine2 - BODY.spine1, 0])
    .bone('Neck', 'Spine2', [0, BODY.neck - BODY.spine2, -0.008])
    .bone('Head', 'Neck', [0, BODY.head - BODY.neck, 0.008]);

  rig.add('Hips', 'shell', loft([[-0.105, 0.04, 0.052, 0.004], [-0.06, 0.082, 0.082], [-0.01, 0.142, 0.098, -0.004], [0.035, 0.15, 0.098, -0.002], [0.062, 0.138, 0.09]], { power: 2.6, sides: 40 }));
  rig.add('Spine', 'carbon', loft([[-0.05, 0.112, 0.075], [0.04, 0.106, 0.073], [0.115, 0.112, 0.076]], { sides: 36 }));
  // Three plates, each with a gap under it.
  const plate = (at: number, width: number) =>
    loft([[at - 0.019, width - 0.004, 0.028, 0.057], [at, width, 0.031, 0.057], [at + 0.019, width - 0.002, 0.029, 0.057]], { power: 3.2, sides: 32, steps: 3 });
  rig.add('Spine', 'shell', plate(0.0, 0.074), plate(0.05, 0.08));
  rig.add('Spine', 'signal', ...[-1, 1].flatMap((side) => [0.004, 0.054].map((y) => pin(0.0035, 0.003, [side * 0.108, y, 0.03]))));
  rig.add('Spine1', 'carbon', loft([[-0.03, 0.111, 0.076], [0.09, 0.13, 0.085]], { sides: 36 }));
  rig.add('Spine1', 'shell', plate(0.0, 0.086));
  rig.add(
    'Spine2',
    'shell',
    loft([[-0.062, 0.108, 0.082, 0.004], [-0.02, 0.134, 0.099, 0.006], [0.05, 0.164, 0.113, 0.008], [0.115, 0.172, 0.112, 0.004], [0.165, 0.152, 0.095, -0.004], [0.2, 0.1, 0.07, -0.01], [0.215, 0.066, 0.052, -0.01]], { power: 2.7, sides: 44 }),
  );
  rig.add('Neck', 'carbon', loft([[-0.02, 0.066, 0.056], [0.02, 0.049, 0.048, 0.004], [0.1, 0.046, 0.048, 0.008]], { power: 2.1 }), ...[0.012, 0.034, 0.056].map((y) => new TorusGeometry(0.0495, 0.0035, 6, 28).rotateX(Math.PI / 2).translate(0, y, 0.003)));
  rig.add(
    'Head',
    'shell',
    loft([[-0.012, 0.034, 0.038, 0.042], [0.02, 0.055, 0.066, 0.026], [0.075, 0.072, 0.09, 0.008], [0.125, 0.077, 0.099, -0.002], [0.17, 0.066, 0.086, -0.006], [0.193, 0.042, 0.055, -0.007], [0.1985, 0.024, 0.032, -0.007]], { power: 2.15, sides: 40 }),
    pin(0.021, 0.166, [0, 0.092, -0.004]),
  );
  rig.add('Head', 'carbon', pin(0.031, 0.156, [0, 0.092, -0.004]));
  rig.add('Head', 'signal', pin(0.0042, 0.15, [0, 0.137, 0.012]));

  for (const [name, side] of [['Left', 1], ['Right', -1]] as const) {
    const [arm, fore, hand] = [`${name}Arm`, `${name}ForeArm`, `${name}Hand`];
    rig
      .bone(`${name}Shoulder`, 'Spine2', [side * 0.09, BODY.shoulder - BODY.spine2, -0.004])
      .bone(arm, `${name}Shoulder`, [side * (BODY.armX - 0.09), -0.01, 0], [0, 0, side * ARM_OUT])
      .bone(fore, arm, [0, -LIMB.upperArm, 0], [-10, 0, 0])
      // The hand hangs with its palm to the thigh.
      .bone(hand, fore, [0, -LIMB.foreArm, 0], [90, 0, side * 90]);
    rig.add(`${name}Shoulder`, 'carbon', ball(0.052, 0.05, 0.05, [side * 0.082, -0.01, 0]));
    rig.add(arm, 'shell', ball(0.057, 0.076, 0.063, [side * 0.012, -0.012, 0]), hanging([[0.075, 0.041, 0.045], [0.13, 0.045, 0.049], [0.2, 0.04, 0.043], [0.243, 0.034, 0.037]]));
    rig.add(fore, 'carbon', pin(0.034, 0.064), hanging([[-0.05, 0.026, 0.028], [0.05, 0.028, 0.03]]));
    rig.add(fore, 'signal', ...rings(0.024, 0.0325));
    rig.add(fore, 'shell', hanging([[0.038, 0.035, 0.038], [0.085, 0.0395, 0.043], [0.15, 0.034, 0.037], [0.212, 0.027, 0.029]]));
    rig.add(hand, 'carbon', ball(0.023, 0.021, 0.026, [0, 0, -0.004]));
    rig.add(hand, 'signal', new TorusGeometry(0.0225, 0.0022, 6, 20).translate(0, 0, -0.008));
    // Seen from the wrist, the thumb of a right hand is on +X.
    addHand(rig, hand, side === 1 ? -1 : 1, true);

    const [thigh, shin, foot, toe] = [`${name}UpLeg`, `${name}Leg`, `${name}Foot`, `${name}ToeBase`];
    rig
      .bone(thigh, 'Hips', [side * BODY.thighX, LIMB.foot + LIMB.shin + LIMB.thigh - BODY.hips, 0])
      .bone(shin, thigh, [0, -LIMB.thigh, 0])
      .bone(foot, shin, [0, -LIMB.shin, 0])
      .bone(toe, foot, [0, -0.052, 0.112]);
    rig.add(thigh, 'carbon', ball(0.071, 0.072, 0.078, [0, -0.012, 0]));
    rig.add(thigh, 'shell', hanging([[0.05, 0.074, 0.083, 0.004], [0.13, 0.079, 0.087, 0.004], [0.26, 0.066, 0.073, 0.003], [0.362, 0.052, 0.059]], { sides: 36 }));
    rig.add(shin, 'carbon', pin(0.044, 0.1), hanging([[-0.06, 0.042, 0.046], [0.06, 0.042, 0.046]]));
    rig.add(shin, 'signal', ...rings(0.031, 0.0505));
    rig.add(shin, 'shell', hanging([[-0.036, 0.029, 0.016, 0.042], [0, 0.034, 0.02, 0.043], [0.036, 0.03, 0.016, 0.041]], { power: 3 }), hanging([[0.052, 0.05, 0.054, -0.002], [0.125, 0.055, 0.063, -0.01], [0.24, 0.041, 0.046, -0.004], [0.345, 0.031, 0.034]], { sides: 36 }));
    rig.add(foot, 'carbon', pin(0.031, 0.062), hanging([[-0.05, 0.026, 0.028], [0.03, 0.032, 0.036]]));
    rig.add(foot, 'signal', ...rings(0.021, 0.0315));
    // Its depth goes down once it lies along Z: a sole at 0, a back that slopes to the toes.
    rig.add(foot, 'shell', alongZ(loft([[-0.058, 0.032, 0.026, 0.059], [-0.02, 0.04, 0.034, 0.051], [0.05, 0.043, 0.027, 0.058], [0.104, 0.045, 0.0195, 0.0655]], { power: 3, sides: 32 })));
    rig.add(toe, 'carbon', alongZ(loft([[-0.012, 0.0405, 0.0165, 0.0155], [0.008, 0.0405, 0.016, 0.016]], { power: 3 })));
    rig.add(toe, 'shell', alongZ(loft([[0.004, 0.045, 0.019, 0.014], [0.045, 0.042, 0.0155, 0.0175], [0.068, 0.033, 0.0115, 0.0215]], { power: 3, sides: 32 })));
  }

  const hands = (curl: Vec3, thumb?: Vec3[]): Pose => ({ ...fingers('LeftHand', -1, { all: curl }, thumb), ...fingers('RightHand', 1, { all: curl }, thumb) });
  /** The same turns on both sides; those about Y and Z are mirrored. */
  const both = (turns: Record<string, Vec3>): Pose =>
    Object.fromEntries(Object.entries(turns).flatMap(([bone, turn]) => [[`Left${bone}`, turn], [`Right${bone}`, mirrored(turn, -1)]]));

  const stand: Pose = { ...hands([14, 22, 14]), ...both({ Arm: [2, 0, ARM_OUT], ForeArm: [-14, 0, 0] }) };
  const breathe: Pose = {
    ...stand,
    ...both({ Arm: [3.5, 0, ARM_OUT + 1.6], ForeArm: [-17, 0, 0] }),
    Spine: [0.6, 0.8, 0], Spine1: [-1.4, 0.8, 0], Spine2: [-1.6, 0, 0], Neck: [1.2, -0.8, 0], Head: [1.2, -1.6, 0],
  };
  const seated: Pose = { ...stand, ...both({ Arm: [-28, 0, -7], ForeArm: [-16, 0, 0], Hand: [52, 0, 0] }), Spine: [-2, 0, 0], Spine2: [3, 0, 0] };
  /** `t` from standing to seated. The feet stay flat on the floor: the knees bend as much as the hips ask for. */
  const sitting = (t: number): Frame => {
    const [hipsY, hipsZ] = [BODY.hips + (SEATED.hipsY - BODY.hips) * t, SEATED.hipsZ * easeInOutCubic(t)];
    // From the hip joint to the ankle.
    const [down, ahead] = [hipsY - BODY.hips + LIMB.shin + LIMB.thigh, -hipsZ];
    const far = Math.min(LIMB.thigh + LIMB.shin, Math.hypot(down, ahead));
    const angle = (opposite: number, a: number, b: number) => Math.acos(Math.min(1, Math.max(-1, (a * a + b * b - opposite * opposite) / (2 * a * b)))) / RAD;
    const thigh = -Math.atan2(ahead, down) / RAD - angle(LIMB.shin, LIMB.thigh, far);
    const knee = 180 - angle(far, LIMB.thigh, LIMB.shin);
    // Leaning forward keeps the balance on the way down.
    const lean = 26 * Math.sin(Math.PI * t);
    return {
      atS: SEATED.inS * t, hipsY, hipsZ,
      pose: { ...between(stand, seated, t), ...both({ UpLeg: [thigh, 0, 0], Leg: [knee, 0, 0], Foot: [-thigh - knee, 0, 0] }), Spine: [lean - 2 * t, 0, 0], Neck: [-lean * 0.6, 0, 0] },
    };
  };
  const reaching: Pose = {
    ...stand,
    RightArm: [-66, 0, -4], RightForeArm: [-12, 0, 0], ...fingers('RightHand', 1, { all: [10, 18, 12] }),
    LeftArm: [10, 0, ARM_OUT], Spine: [5, 4, 0], Spine1: [5, 6, 0], Spine2: [3, 4, 0], Neck: [4, -4, 0], Head: [6, -6, 0],
  };
  // On one knee, both hands low in front: most of what is made here is lower than the hips.
  const kneeling = (bent: number): Pose => ({
    ...hands([-4, 6, 4]),
    Spine: [20, 0, 0], Spine1: [19, 0, 0], Spine2: [17, 0, 0], Neck: [-16, 0, 0], Head: [-20, 0, 0],
    LeftUpLeg: [-88.8, 0, 3], LeftLeg: [108.8, 0, 0], LeftFoot: [-20, 0, 0], RightUpLeg: [2, 0, -2], RightLeg: [92, 0, 0], RightFoot: [58, 0, 0], RightToeBase: [-60, 0, 0],
    // The palms are upright against the side, the fingers up and a little outwards.
    ...both({ Arm: [-78 + bent * 40, 0, -10], ForeArm: [-8 - bent * 66, 0, 0], Hand: [-60 + bent * 26, 28, 0] }),
  });
  const KNEEL_Y = 0.5;
  return rig.done([
    rig.clip('Idle', [{ atS: 0, pose: stand }, { atS: 0.6, pose: halfway(stand, breathe) }, { atS: 1.2, pose: breathe }, { atS: 1.8, pose: halfway(stand, breathe) }, { atS: 2.4, pose: stand }]),
    rig.clip('Sit', Array.from({ length: 13 }, (_, i) => sitting(i / 12))),
    rig.clip('Reach', [{ atS: 0, pose: stand }, { atS: 0.8, pose: reaching }]),
    rig.clip('Push', [{ atS: 0, pose: stand }, { atS: 0.8, pose: kneeling(1), hipsY: KNEEL_Y }, { atS: 1.1, pose: kneeling(0), hipsY: KNEEL_Y }]),
  ]);
}

const halfway = (a: Pose, b: Pose): Pose => between(a, b, 0.5);
const between = (a: Pose, b: Pose, share: number): Pose =>
  Object.fromEntries(
    [...new Set([...Object.keys(a), ...Object.keys(b)])].map((bone) => {
      const [from, to] = [a[bone] ?? [0, 0, 0], b[bone] ?? [0, 0, 0]];
      return [bone, new Vector3(...from).lerp(new Vector3(...to), share).toArray()];
    }),
  );

/** Whoever makes it calls `dispose` when it is no longer shown. */
export const createActor = (id: ActorId): Actor => (id === 'workshop-hand' ? createHand() : createDummy());
