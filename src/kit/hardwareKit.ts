/**
 * The hardware of the workshop at full size: slides, hinges, dowels, screws, magnets, anchors for a wall. Any agent can put it in any model.
 *
 * A file `kit/hardware/<kind>.glb` is used when the list of the folder names it. Until then the app draws the same thing
 * here, in the same frame: meters, Y up, the origin where the piece is fixed, and the same names for what moves. What is
 * drawn is in millimeters until the end.
 */

import {
  AnimationMixer,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshStandardMaterial,
  Path,
  Shape,
  SphereGeometry,
  Vector2,
  Vector3,
  type AnimationClip,
  type Object3D,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { HARDWARE_KINDS, type HardwareKind } from '../model/assemblySchema';
import { PUSHED_BACK } from '../scene/partMaterial';
import { KitLibrary, type Entry, type Loaders } from './kitAssets';

export type HardwareModel = {
  group: Group;
  /**
   * Moves what moves: meters out for a slide, radians for a hinge, from 0 (open) to 1 (locked) for a cam, from 0 to 1 for an
   * anchor that opens and for the pliers that open it. The others stay as they are. What turns does it about its own origin, or about another point of the piece.
   */
  setValue: (value: number, about?: Vector3) => void;
  /** Another one that moves alone, on the same memory. */
  copy: () => HardwareModel;
  dispose: () => void;
};

/** What moves in a kind, by the names of the files: along Z by a share of the travel, or about an axis by the angle, or by `by` times the value. */
export const HARDWARE_NODES: Partial<Record<HardwareKind, { name: string; slides?: number; turns?: 'x' | 'y'; by?: number }[]>> = {
  'drawer-slide-300': [{ name: 'OuterRail', slides: 0 }, { name: 'MiddleRail', slides: 0.5 }, { name: 'InnerRail', slides: 1 }],
  'cup-hinge-35': [{ name: 'Arm', turns: 'y' }],
  'butt-hinge-40': [{ name: 'FixedLeaf' }, { name: 'MovingLeaf', turns: 'x' }],
  'cam-lock-15': [{ name: 'Cam', turns: 'y', by: -Math.PI }, { name: 'Bolt' }],
};

/** What a file moves with a clip of its own, from its first frame to its last. */
const CLIPS: Partial<Record<HardwareKind, string>> = { 'molly-anchor-m5': 'Expand', 'fischer-duopower-8': 'Expand', 'molly-setting-tool': 'Squeeze' };

const AXIS = { x: new Vector3(1, 0, 0), y: new Vector3(0, 1, 0) };

const FOLDER = 'kit/hardware/';

/** The kinds a list names, however it is written. Where each file is does not depend on it. */
function kindsOf(manifest: unknown): Entry[] {
  const lists = Array.isArray(manifest) ? [manifest] : (Object.values((manifest ?? {}) as object).filter(Array.isArray) as unknown[][]);
  const named = new Set(lists.flat().map((one) => (one as { id?: unknown } | null)?.id));
  return HARDWARE_KINDS.filter((kind) => named.has(kind)).map((id) => ({ id, url: `${FOLDER}${id}.glb`, anchors: {} }));
}

/** The files of the folder. A loader of the kit reads them: a file cannot name anything outside of it. */
export const hardwareLibrary = (loaders: Loaders = {}): KitLibrary => new KitLibrary(loaders, { manifest: `${FOLDER}manifest.json`, entries: kindsOf });

/** Moves the nodes of a copy: what the app draws knows how, and a file brings its clip. */
type PoseControl = ((value: number) => void) | { setValue: (value: number) => void; dispose: () => void };
type Pose = (group: Group) => PoseControl;

function posed(group: Group, pose: Pose, dispose: () => void): HardwareModel {
  const control = pose(group);
  const setValue = typeof control === 'function' ? control : control.setValue;
  const disposePose = typeof control === 'function' ? () => {} : control.dispose;
  return {
    group,
    setValue,
    copy: () => posed(clone(group) as Group, pose, () => {}),
    dispose: () => {
      disposePose();
      dispose();
    },
  };
}

/**
 * When a clip is `value` of the way. The nut of a Molly says it: it comes at its own pace, and the clip goes on after it,
 * to turn the screw back in. At 1 the clip is at its end.
 */
function timeIn({ duration, tracks }: AnimationClip): (value: number) => number {
  const nut = tracks.find(({ name }) => name === 'NutCone.position');
  if (!nut) return (value) => value * duration;
  const along = Array.from(nut.times, (_, i) => nut.values[i * 3 + 2]!);
  const [from, travel] = [along[0]!, along.at(-1)! - along[0]!];
  return (value) => {
    if (value <= 0 || value >= 1) return value * duration;
    const next = along.findIndex((z) => (z - from) / travel >= value);
    const [a, b] = [along[next - 1]!, along[next]!];
    return nut.times[next - 1]! + ((nut.times[next]! - nut.times[next - 1]!) * (from + value * travel - a)) / (b - a);
  };
}

const poseOfClip = (clip: AnimationClip): Pose => (group) => {
  const mixer = new AnimationMixer(group);
  const action = mixer.clipAction(clip).play();
  action.paused = true;
  const at = timeIn(clip);
  return {
    setValue: (value) => {
      action.time = at(Math.min(1, Math.max(0, value)));
      mixer.update(0);
    },
    dispose: () => {
      mixer.stopAllAction();
      mixer.uncacheRoot(group);
    },
  };
};

function modelOf(kind: HardwareKind, group: Group, dispose: () => void): HardwareModel | null {
  const moving = (HARDWARE_NODES[kind] ?? []).map((node) => ({ ...node, object: group.getObjectByName(node.name) }));
  if (moving.some(({ object }) => !object)) return null;
  const rest = moving.map(({ object }) => ({ at: object!.position.clone(), z: object!.position.z, x: object!.rotation.x, y: object!.rotation.y }));
  return {
    group,
    setValue: (value, about) =>
      moving.forEach(({ object, slides, turns, by = 1 }, i) => {
        if (slides !== undefined) object!.position.z = rest[i]!.z + slides * value;
        if (!turns) return;
        object!.rotation[turns] = rest[i]![turns] + by * value;
        if (about) object!.position.copy(rest[i]!.at).sub(about).applyAxisAngle(AXIS[turns], by * value).add(about);
      }),
    // A copy starts where the first one is: at rest, as nobody moves that one.
    copy: () => modelOf(kind, group.clone(), () => {})!,
    dispose,
  };
}

/** A file of the kit; null when it does not have the nodes or the clip to move. Its memory belongs to the library. */
export function fitHardware(kind: HardwareKind, scene: Object3D, clips: AnimationClip[] = []): HardwareModel | null {
  const group = new Group();
  group.add(scene);
  group.traverse(asScenery(kind));
  const name = CLIPS[kind];
  if (name) {
    const clip = clips.find((one) => one.name === name);
    return clip ? posed(group, poseOfClip(clip), () => {}) : null;
  }
  return modelOf(kind, group, () => {});
}

/** What ends up inside of the wood. */
const BURIED: readonly HardwareKind[] = ['wood-screw-4x40', 'dowel-8x40', 'wood-wedge-key', 'drawbore-peg'];

const asScenery = (kind: HardwareKind) => (node: Object3D) => {
  node.castShadow = true;
  node.receiveShadow = true;
  // Hardware never hides a part from a click.
  node.raycast = () => {};
  if (node instanceof Mesh && BURIED.includes(kind)) for (const material of [node.material].flat()) Object.assign(material, PUSHED_BACK);
};

const LOOKS = {
  zinc: { color: '#C2C8D0', roughness: 0.32, metalness: 0.85 },
  steel: { color: '#8F969F', roughness: 0.3, metalness: 0.9 },
  dark: { color: '#23272F', roughness: 0.65, metalness: 0.2 },
  brass: { color: '#C99A3F', roughness: 0.3, metalness: 0.85 },
  nickel: { color: '#D9DCE1', roughness: 0.16, metalness: 0.95 },
  beech: { color: '#D3AE7C', roughness: 0.75, metalness: 0 },
  oak: { color: '#A67646', roughness: 0.6, metalness: 0 },
  nylon: { color: '#C9CDD3', roughness: 0.55, metalness: 0 },
  signal: { color: '#E10600', roughness: 0.45, metalness: 0 },
} as const;
type Look = keyof typeof LOOKS;
type Vec = [number, number, number];

/** Meshes of one look are one mesh: a nightstand has more than thirty screws and dowels. */
class Maker {
  readonly group = new Group();
  private readonly pieces = new Map<Object3D, Map<Look, BufferGeometry[]>>();

  node(name: string, into: Object3D = this.group): Group {
    const node = new Group();
    node.name = name;
    into.add(node);
    return node;
  }

  add(look: Look, geometry: BufferGeometry, { at = [0, 0, 0], turn, into = this.group }: { at?: Vec; turn?: Vec; into?: Object3D } = {}): this {
    if (turn) geometry.rotateX(turn[0]).rotateY(turn[1]).rotateZ(turn[2]);
    geometry.translate(...at).scale(0.001, 0.001, 0.001);
    const plain = geometry.index ? geometry.toNonIndexed() : geometry;
    plain.deleteAttribute('uv');
    if (plain !== geometry) geometry.dispose();
    const looks = this.pieces.get(into) ?? new Map<Look, BufferGeometry[]>();
    looks.set(look, [...(looks.get(look) ?? []), plain]);
    this.pieces.set(into, looks);
    return this;
  }

  done(kind: HardwareKind, pose?: Pose): HardwareModel {
    const materials = new Map<Look, MeshStandardMaterial>();
    const geometries: BufferGeometry[] = [];
    for (const [into, looks] of this.pieces) {
      for (const [look, pieces] of looks) {
        const merged = mergeGeometries(pieces)!;
        for (const piece of pieces) piece.dispose();
        geometries.push(merged);
        if (!materials.has(look)) materials.set(look, new MeshStandardMaterial(LOOKS[look]));
        into.add(new Mesh(merged, materials.get(look)));
      }
    }
    this.group.traverse(asScenery(kind));
    const dispose = () => {
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials.values()) material.dispose();
    };
    return pose ? posed(this.group, pose, dispose) : modelOf(kind, this.group, dispose)!;
  }
}

const QUARTER = Math.PI / 2;
const box = (x: number, y: number, z: number, radius = 0.3) => new RoundedBoxGeometry(x, y, z, 2, Math.min(radius, x / 2.01, y / 2.01, z / 2.01));
const rod = (radius: number, length: number, top = radius, sides = 28) => new CylinderGeometry(top, radius, length, sides);
/** Turned about Y: pairs of radius and height, from the bottom up. */
const lathe = (profile: Vec2[], sides = 32) => new LatheGeometry(profile.map(([r, y]) => new Vector2(r, y)), sides);
type Vec2 = [number, number];

/** A flat plate: its outline in X and Y, `thickness` along +Z, and holes through it. */
function plate(outline: Vec2[], thickness: number, holes: Path[] = []): BufferGeometry {
  const shape = new Shape(outline.map(([x, y]) => new Vector2(x, y)));
  shape.holes.push(...holes);
  return new ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: 10 });
}
const rectangle = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const hole = (x: number, y: number, radius: number): Path => new Path().absarc(x, y, radius, 0, Math.PI * 2, true) as Path;
/** A hole longer than it is wide, along X. */
function slot(x: number, y: number, radius: number, length: number): Path {
  const half = length / 2 - radius;
  const path = new Path();
  path.moveTo(x - half, y - radius);
  path.absarc(x - half, y, radius, -QUARTER, QUARTER, true);
  path.absarc(x + half, y, radius, QUARTER, -QUARTER, true);
  path.closePath();
  return path;
}
/** The four arms of a cross recess. */
const cross = (reach: number, half: number): Vec2[] => [
  [-half, -reach], [half, -reach], [half, -half], [reach, -half], [reach, half], [half, half], [half, reach], [-half, reach], [-half, half], [-reach, half], [-reach, -half], [-half, -half],
];

/** Three rails of folded steel that run in each other on balls. The outer one is screwed on at X = 0, the drawer hangs at X = 12.5. */
function drawerSlide(): HardwareModel {
  const maker = new Maker();
  const LENGTH = 300;
  /** A rail: its web, and a lip at the top and at the bottom that reaches towards the next one. */
  const rail = (name: string, look: Look, { x, half, lips, length }: { x: number; half: number; lips: [number, number]; length: number }, holes: Path[]) => {
    const node = maker.node(name);
    const sheet = 1.1;
    // The web is cut in Z and Y, and turned to stand across X.
    maker.add(look, plate(rectangle(-length / 2, -half, length / 2, half), sheet, holes), { turn: [0, QUARTER, 0], at: [x, 0, 0], into: node });
    for (const side of [1, -1]) {
      maker.add(look, box(lips[1] - lips[0], sheet, length, 0.4), { at: [(lips[0] + lips[1]) / 2, side * (half - sheet / 2), 0], into: node });
    }
    return node;
  };
  const slots = [-120, -56, 56, 120].map((z) => slot(z, 0, 2.3, 11));
  const outer = rail('OuterRail', 'zinc', { x: 0, half: 17.5, lips: [0, 9.6], length: LENGTH }, slots);
  // The lips of the outer rail turn in again, around the balls.
  for (const side of [1, -1]) maker.add('zinc', box(1.1, 3.2, LENGTH, 0.4), { at: [9.05, side * 15.9, 0], into: outer });
  const middle = rail('MiddleRail', 'steel', { x: 5.2, half: 12.6, lips: [2.4, 8.4], length: LENGTH - 6 }, [-108, 0, 108].map((z) => slot(z, 0, 3.2, 16)));
  rail('InnerRail', 'zinc', { x: 11.4, half: 8.6, lips: [4.6, 12.5], length: LENGTH - 2 }, [-126, -72, 0, 72, 126].map((z) => (Math.abs(z) === 72 ? slot(z, 0, 2.3, 9) : hole(z, 0, 2.3))));
  // Black cages with the balls, in front where they are seen when the drawer is out.
  for (const side of [1, -1]) {
    maker.add('dark', box(3, 0.9, 96, 0.3), { at: [5.6, side * 14.6, 88], into: middle });
    for (let i = 0; i < 9; i++) maker.add('nickel', new SphereGeometry(1.45, 10, 8), { at: [5.6, side * 14.6, 46 + i * 10.5], into: middle });
  }
  // The lever that frees the drawer.
  maker.add('dark', box(1.4, 5, 30, 0.6), { at: [10.4, 3.2, 92], into: maker.group.getObjectByName('InnerRail')! });
  return maker.done('drawer-slide-300');
}

/** Leaves of 40 × 15 mm: the pin is along X at the origin, the wood side of both is at Y = 0. */
function buttHinge(): HardwareModel {
  const maker = new Maker();
  const [length, width, sheet, knuckle] = [40, 15, 1.5, 2.2];
  const leaf = (name: string, side: 1 | -1, barrels: [number, number][]) => {
    const node = maker.node(name);
    const holes = [-12, 12].map((x) => hole(x, side * 9.4, 3));
    // From the edge of the knuckle to the edge of the leaf; turned from X and Y to X and Z.
    const outline = side > 0 ? rectangle(-length / 2, 1.4, length / 2, width) : rectangle(-length / 2, -width, length / 2, -1.4);
    maker.add('brass', plate(outline, sheet, holes), { turn: [QUARTER, 0, 0], into: node });
    // Countersunk: each hole gets narrower towards the wood, away from the heads of the screws.
    for (const x of [-12, 12]) maker.add('brass', lathe([[1.6, 0], [3, -sheet]], 24), { at: [x, 0, side * 9.4], into: node });
    for (const [from, to] of barrels) maker.add('brass', rod(knuckle, to - from - 0.25), { turn: [0, 0, QUARTER], at: [(from + to) / 2, 0, 0], into: node });
  };
  leaf('FixedLeaf', -1, [[-20, -12], [-4, 4], [12, 20]]);
  leaf('MovingLeaf', 1, [[-12, -4], [4, 12]]);
  maker.add('zinc', rod(1.1, length - 0.1), { turn: [0, 0, QUARTER] });
  return maker.done('butt-hinge-40');
}

/**
 * As on a closed door that looks to +Z: the cup goes into the door, 6 mm in front of the pin, and the arm goes back along
 * the side of the cabinet, at X = -5. The pin is along Y at the origin.
 */
function cupHinge(): HardwareModel {
  const maker = new Maker();
  const cup = maker.node('Cup');
  const [radius, x, face] = [17.5, 9, 6];
  maker.add('nickel', lathe([[0, -12], [radius, -12], [radius, 0], [radius - 1.4, 0], [radius - 1.4, -10.6], [0, -10.6]], 48), { turn: [-QUARTER, 0, 0], at: [x, 0, face], into: cup });
  maker.add('nickel', plate(rectangle(x - 9, -30.5, x + 9, 30.5), 1.2, [hole(x, 0, radius - 9), hole(x, -24, 2.2), hole(x, 24, 2.2)]), { at: [0, 0, face - 1.2], into: cup });
  const arm = maker.node('Arm');
  maker.add('nickel', rod(2, 18), { into: arm });
  maker.add('zinc', box(5, 13, 66, 1.6), { at: [2, 0, -31], into: arm });
  maker.add('zinc', box(2.4, 52, 14, 0.8), { at: [-3.8, 0, -44], into: arm });
  maker.add('zinc', box(6, 16, 40, 1), { at: [-1.5, 0, -42], into: arm });
  // Its screws, in the side of the cabinet.
  for (const y of [-20, 20]) maker.add('steel', rod(2, 6), { turn: [0, 0, QUARTER], at: [-6.5, y, -44], into: arm });
  return maker.done('cup-hinge-35');
}

/** Beech with flutes for the glue, and a chamfer at both ends. */
function dowel(): HardwareModel {
  const [radius, half, flutes, chamfer] = [4, 20, 16, 1.2];
  const outline = Array.from({ length: flutes * 4 }, (_, i): Vec2 => {
    const angle = (i / (flutes * 4)) * Math.PI * 2;
    const r = i % 4 === 0 ? radius : i % 4 === 2 ? radius - 0.45 : radius - 0.12;
    return [r * Math.cos(angle), r * Math.sin(angle)];
  });
  // From the bottom up: an end, the chamfer, the length, the chamfer and the other end.
  const rings: [number, number][] = [[1 - chamfer / radius, -half], [1, -half + chamfer], [1, half - chamfer], [1 - chamfer / radius, half]];
  const positions: number[] = [];
  const corner = (ring: number, i: number): Vec => {
    const [scale, y] = rings[ring]!;
    const [x, z] = outline[i % outline.length]!;
    return [x * scale, y, z * scale];
  };
  outline.forEach((_, i) => {
    for (let ring = 0; ring < rings.length - 1; ring++) {
      const [a, b, c, d] = [corner(ring, i), corner(ring, i + 1), corner(ring + 1, i + 1), corner(ring + 1, i)];
      positions.push(...a, ...d, ...b, ...b, ...d, ...c);
    }
    positions.push(...corner(0, i), ...corner(0, i + 1), 0, -half, 0, ...corner(3, i + 1), ...corner(3, i), 0, half, 0);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.computeVertexNormals();
  return new Maker().add('beech', geometry).done('dowel-8x40');
}

/** Flush at Y = 0, its tip at Y = −40. */
function woodScrew(): HardwareModel {
  const maker = new Maker();
  // A disc with the recess through it, on the cone of the head.
  const rim = Array.from({ length: 40 }, (_, i): Vec2 => [4 * Math.cos((i / 40) * Math.PI * 2), 4 * Math.sin((i / 40) * Math.PI * 2)]);
  maker.add('zinc', plate(rim, 0.7, [new Path(cross(2.5, 0.55).map(([x, y]) => new Vector2(x, y)))]), { turn: [QUARTER, 0, 0] });
  maker.add('dark', plate(cross(2.6, 0.65), 0.2), { turn: [QUARTER, 0, 0], at: [0, -0.62, 0] });
  const thread: Vec2[] = [];
  const [first, last, pitch] = [-37, -14, 1.9];
  for (let y = first; y < last; y += pitch) {
    const root = y < -34 ? 0.9 : 1.25;
    thread.push([root, y], [y < -35 ? 1.5 : 2, y + pitch * 0.45], [root, y + pitch * 0.8]);
  }
  maker.add('zinc', lathe([[0, -40], [0.7, -38], ...thread, [1.45, -12], [1.45, -3.4], [3.95, -0.7]], 20));
  return maker.done('wood-screw-4x40');
}

/** The cam in its housing, flush with the panel at Y = 0, and the bolt that goes into the other panel along +X. */
function camLock(): HardwareModel {
  const maker = new Maker();
  const [cam, bolt, boltY] = [maker.node('Cam'), maker.node('Bolt'), -8];
  maker.add('zinc', lathe([[0, -12], [7.5, -12], [7.5, -0.4], [7.1, 0], [0, 0]], 40), { into: cam });
  maker.add('dark', plate(cross(4.2, 0.9), 0.1), { turn: [-QUARTER, 0, 0], at: [0, -0.08, 0], into: cam });
  // An arrow to the bolt: that way round, it takes it in.
  maker.add('dark', plate([[5.1, -1.2], [6.9, 0], [5.1, 1.2]], 0.1), { turn: [-QUARTER, 0, 0], at: [0, -0.08, 0], into: cam });
  maker.add('steel', rod(3, 34), { turn: [0, 0, QUARTER], at: [15.5, boltY, 0], into: bolt });
  maker.add('dark', rod(3.05, 1.2), { turn: [0, 0, QUARTER], at: [14, boltY, 0], into: bolt });
  return maker.done('cam-lock-15');
}

/** Its wings lie on the two boards of an inner corner, along +X and +Y. */
function cornerBracket(): HardwareModel {
  const maker = new Maker();
  const [size, wide, sheet] = [30, 15, 2.5];
  const wing = () => plate(rectangle(0, -wide / 2, size, wide / 2), sheet, [hole(12, 0, 2.2), hole(23, 0, 2.2)]);
  maker.add('zinc', wing(), { turn: [-QUARTER, 0, 0] });
  // The same, stood up on the other board.
  maker.add('zinc', wing(), { turn: [QUARTER, 0, QUARTER] });
  maker.add('zinc', plate([[sheet, sheet], [9, sheet], [sheet, 9]], 2), { at: [0, 0, -wide / 2] });
  maker.add('zinc', plate([[sheet, sheet], [9, sheet], [sheet, 9]], 2), { at: [0, 0, wide / 2 - 2] });
  return maker.done('corner-bracket-30');
}

/** Brass, with two knurled bands that melt into the plastic. */
function threadedInsert(): HardwareModel {
  const maker = new Maker();
  maker.add('brass', lathe([[2, -3], [2.6, -3], [2.6, 3], [2, 3], [2, -3]], 36));
  for (const y of [-1.75, 1.75]) {
    const teeth = Array.from({ length: 48 }, (_, i): Vec2 => {
      const [angle, r] = [(i / 48) * Math.PI * 2, i % 2 === 0 ? 3 : 2.65];
      return [r * Math.cos(angle), r * Math.sin(angle)];
    });
    maker.add('brass', plate(teeth, 2.5, [hole(0, 0, 2.2)]), { turn: [QUARTER, 0, 0], at: [0, y + 1.25, 0] });
  }
  return maker.done('threaded-insert-m4');
}

const magnet = (): HardwareModel =>
  new Maker().add('nickel', lathe([[0, -1.5], [3.7, -1.5], [4, -1.2], [4, 1.2], [3.7, 1.5], [0, 1.5]], 48)).done('magnet-8x3');

/** Oak, 14 mm wide at its head: the face at X = -7 is plumb, the other one leans by 5 degrees. It is driven towards -Y. */
function wedgeKey(): HardwareModel {
  const [half, thick] = [22.5, 10];
  const tip = 7 - 2 * half * Math.tan((5 * Math.PI) / 180);
  const outline: Vec2[] = [[-6.2, -half], [tip - 0.8, -half], [tip, -half + 0.8], [7, half - 0.8], [6.2, half], [-6.2, half], [-7, half - 0.8], [-7, -half + 0.8]];
  return new Maker().add('oak', plate(outline, thick), { at: [0, 0, -thick / 2] }).done('wood-wedge-key');
}

/** Oak with eight sides, 10 mm across its corners, thinner towards the tip. It is driven towards -Y. */
function drawborePeg(): HardwareModel {
  const flat = lathe([[0, -24], [2.4, -24], [4.3, -17], [5, 6], [5, 23], [4.2, 24], [0, 24]], 8).toNonIndexed();
  flat.computeVertexNormals();
  return new Maker().add('oak', flat).done('drawbore-peg');
}

// ---- For a wall: its face is at Z = 0, the anchor goes to -Z and its head is at +Z.

/** A profile of radius and depth, turned about Z: a positive depth is in the wall. */
const bored = (profile: Vec2[], sides = 32) => lathe(profile, sides).rotateX(-QUARTER);
/** The thread of a screw between two depths. */
function threadOf(radius: number, from: number, to: number, pitch: number): Vec2[] {
  const teeth: Vec2[] = [];
  for (let z = from; z < to; z += pitch) teeth.push([radius * 0.78, z], [radius, z + pitch * 0.45], [radius * 0.78, z + pitch * 0.85]);
  return teeth;
}
const CROSS_MM = [2.6, 0.55] as const;
/** A round head with a cross in it, `at` in front of the wall. */
function roundHead(maker: Maker, into: Object3D, radius: number, at: number) {
  maker.add('zinc', bored([[0, -at - 2.9], [radius * 0.62, -at - 2.8], [radius * 0.92, -at - 1.7], [radius, -at], [0, -at]]), { into });
  maker.add('dark', plate(cross(...CROSS_MM), 0.25), { at: [0, 0, at + 2.75], into });
}

/** Each wing is a strip of the sleeve with a fold in the middle. Its two halves are this long, and it starts this far from the axis. */
const WING = { half: 15, from: 3.9, wide: 5.6, sheet: 0.9 };
const WINGS = [0, 1, 2, 3];
/** The nut comes this much nearer. The screw starts a little out of its collar, for the pliers to take its head. */
const NUT_TRAVEL = 28;
const BACKED_OUT = 3;

/**
 * A metal anchor for a hollow wall: the screw draws the nut to the board, and the four wings of the sleeve fold out behind
 * it like an umbrella. `gripMm` is the board it goes through. At 0 it goes into its hole; at 1 it holds, with its screw
 * back in.
 */
export function mollyAnchor(gripMm = 12.5): HardwareModel {
  const maker = new Maker();
  const front = gripMm + 0.5;
  const back = front + 2 * WING.half;
  const long = back + 2;
  const collar = maker.node('Collar');
  maker.add('zinc', bored([[2.9, -1.2], [7.1, -1.2], [7.5, -0.8], [7.5, 0], [4.6, 0], [4.6, front], [3.9, front], [3.9, 0.4], [2.9, -1.2]], 40), { into: collar });
  // Two claws bite the board, so that the anchor does not turn with its screw.
  for (const side of [1, -1]) maker.add('zinc', plate([[-1.4, 0], [1.4, 0], [0, 4]], 0.8), { turn: [-QUARTER, 0, 0], at: [0, side * 5.8 + 0.4, 0], into: collar });
  const nut = maker.node('NutCone');
  maker.add('steel', bored([[2.4, back - 2], [3.6, back - 2], [4.5, back], [4.5, long], [2.4, long]], 40), { into: nut });
  const screw = maker.node('Screw');
  roundHead(maker, screw, 4.8, 1.2 + BACKED_OUT);
  maker.add('steel', bored([[0, -1.2 - BACKED_OUT], [2.4, -1.2 - BACKED_OUT], ...threadOf(2.5, 0, long - 1.5 - BACKED_OUT, 0.8), [0, long - BACKED_OUT]], 18), { into: screw });
  for (const i of WINGS) {
    const wing = maker.node(`Wing${i}`);
    wing.rotation.z = QUARTER * (i + 0.5);
    for (const [name, way] of [['Front', -1], ['Rear', 1]] as const) {
      const arm = maker.node(`Wing${name}${i}`, wing);
      arm.position.x = WING.from / 1000;
      maker.add('zinc', box(WING.sheet, WING.wide, WING.half + 0.6, 0.25), { at: [0, 0, (way * WING.half) / 2], into: arm });
    }
  }
  return maker.done('molly-anchor-m5', (group) => {
    const at = (name: string) => group.getObjectByName(name)!;
    const [cone, bolt, arms] = [at('NutCone'), at('Screw'), WINGS.map((i) => [at(`WingFront${i}`), at(`WingRear${i}`)] as const)];
    const pose = (value: number) => {
      const drawn = NUT_TRAVEL * Math.min(1, Math.max(0, value));
      cone.position.z = drawn / 1000;
      bolt.position.z = (value >= 1 ? -BACKED_OUT : drawn) / 1000;
      // The ends of a strip come together, so its fold goes out.
      const angle = Math.acos((WING.half - drawn / 2) / WING.half);
      for (const [near, far] of arms) {
        near.position.z = -front / 1000;
        near.rotation.y = -angle;
        far.position.z = (drawn - back) / 1000;
        far.rotation.y = angle;
      }
    };
    pose(0);
    return pose;
  });
}

/** How far out the screw of a plug starts. */
const PLUG_SCREW = { out: 36, long: 50 };
/** Grey nylon with a red core, and its screw. The two jaws go apart as it comes in: at 1 by 1.8 mm on each side, with the head on the rim. */
function wallPlug(): HardwareModel {
  const maker = new Maker();
  const [radius, neck, long] = [4, 11, 40];
  maker.add('nylon', bored([[2.6, -0.3], [4.8, -0.3], [4.8, 0], [radius, 0.8], [radius, neck], [2.6, neck], [2.6, -0.3]], 40));
  const ribs: Vec2[] = [];
  for (let z = neck; z < long - 5; z += 4) ribs.push([radius - 0.7, z], [radius, z + 2.6], [radius, z + 3.2]);
  const jaws = (['JawA', 'JawB'] as const).map((name, i) => {
    const jaw = maker.node(name);
    const way = i === 0 ? 1 : -1;
    // Half of the round, closed along the slit by its red core.
    maker.add('nylon', new LatheGeometry([...ribs, [radius - 0.8, long - 3], [2.2, long], [0, long]].map(([r, z]) => new Vector2(r, z)), 20, i === 0 ? 0 : Math.PI, Math.PI).rotateX(-QUARTER), { into: jaw });
    maker.add('signal', box(1.1, 2 * radius - 1, long - neck - 2, 0.3), { at: [way * 0.75, 0, -(neck + long) / 2], into: jaw });
    // Wings against turning.
    maker.add('signal', box(1.4, 1.2, 9, 0.4), { at: [way * (radius - 0.2), 0, -neck - 6], into: jaw });
    return [name, way] as const;
  });
  const screw = maker.node('Screw');
  roundHead(maker, screw, 4.6, 0.3);
  maker.add('zinc', bored([[0, -0.3], [2, -0.3], [2, 12], ...threadOf(2.5, 12, PLUG_SCREW.long - 5, 2.2), [1.6, PLUG_SCREW.long - 4], [0, PLUG_SCREW.long]], 20), { into: screw });
  return maker.done('fischer-duopower-8', (group) => {
    const moving = jaws.map(([name, way]) => ({ jaw: group.getObjectByName(name)!, way }));
    const driven = group.getObjectByName('Screw')!;
    const pose = (value: number) => {
      const share = Math.min(1, Math.max(0, value));
      for (const { jaw, way } of moving) jaw.position.x = way * 0.0018 * share;
      driven.position.z = (PLUG_SCREW.out * (1 - share)) / 1000;
    };
    pose(0);
    return pose;
  });
}

/** Its washer lies on the wall, or on what it holds. */
function lagBolt(): HardwareModel {
  const maker = new Maker();
  maker.add('zinc', bored([[3.2, -1.6], [8.8, -1.6], [9, -1.4], [9, 0], [3.2, 0], [3.2, -1.6]], 40));
  // 10 mm across the flats.
  const head = rod(5.77, 4, 5.77, 6).toNonIndexed();
  head.computeVertexNormals();
  maker.add('zinc', head, { turn: [QUARTER, 0, 0], at: [0, 0, 3.6] });
  maker.add('zinc', bored([[0, -1.6], [2.5, -1.6], [2.5, 20], ...threadOf(3, 20, 63, 2.6), [2.2, 64], [0, 70]], 22));
  return maker.done('lag-bolt-stud');
}

/** From the open hand to the closed one. */
const LEVER_RADIANS = (28 * Math.PI) / 180;

/** Pliers that pull on the screw of a Molly: their nose lies on its collar, at the origin. At 1 the hand is closed, and the rod is 14 mm out. */
function settingTool(): HardwareModel {
  const maker = new Maker();
  // Dark jaws with a slot for the head of the screw.
  maker.add('dark', bored([[5.4, -30], [8.6, -30], [8.6, -16], [7, 0], [5.4, 0], [5.4, -30]], 40));
  maker.add('nylon', bored([[0, -94], [9, -94], [10.6, -91], [10.6, -33], [9.6, -30], [0, -30]], 40));
  maker.add('signal', bored([[10.5, -41], [10.9, -41], [10.9, -37], [10.5, -37], [10.5, -41]], 40));
  maker.add('nylon', box(12, 5, 40, 2), { at: [0, 10.5, 64] });
  maker.add('nylon', box(17, 124, 17, 5), { at: [0, -66, 82] });
  maker.add('dark', box(17.8, 80, 17.8, 5), { at: [0, -87.6, 82] });
  maker.add('steel', rod(3, 19), { turn: [0, 0, QUARTER], at: [0, -10, 54] });
  const rodNode = maker.node('PullRod');
  maker.add('steel', bored([[0, -108], [6.6, -108], [6.6, -104], [4, -104], [4, -90], [0, -90]], 32), { into: rodNode });
  const lever = maker.node('Lever');
  lever.position.set(0, -0.01, 0.054);
  // It hangs from its pin, open towards the wall.
  const open = 22;
  const lean = (open * Math.PI) / 180;
  maker.add('nylon', box(14, 114, 11, 4), { turn: [lean, 0, 0], at: [0, -57 * Math.cos(lean), -57 * Math.sin(lean)], into: lever });
  return maker.done('molly-setting-tool', (group) => {
    const [pulled, held] = [group.getObjectByName('PullRod')!, group.getObjectByName('Lever')!];
    return (value) => {
      const share = Math.min(1, Math.max(0, value));
      held.rotation.x = -LEVER_RADIANS * share;
      pulled.position.z = 0.014 * share;
    };
  });
}

const DRAWN: Record<HardwareKind, () => HardwareModel> = {
  'drawer-slide-300': drawerSlide,
  'cup-hinge-35': cupHinge,
  'butt-hinge-40': buttHinge,
  'dowel-8x40': dowel,
  'wood-screw-4x40': woodScrew,
  'cam-lock-15': camLock,
  'corner-bracket-30': cornerBracket,
  'threaded-insert-m4': threadedInsert,
  'magnet-8x3': magnet,
  'wood-wedge-key': wedgeKey,
  'drawbore-peg': drawborePeg,
  'molly-anchor-m5': mollyAnchor,
  'fischer-duopower-8': wallPlug,
  'lag-bolt-stud': lagBolt,
  'molly-setting-tool': settingTool,
};

/** Drawn by the app. Whoever makes one frees it, once its copies are gone. */
export const createHardware = (kind: HardwareKind): HardwareModel => DRAWN[kind]();
