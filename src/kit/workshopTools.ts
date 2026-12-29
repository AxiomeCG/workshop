/**
 * The tools of the workshop, drawn at full size: any agent can put them on any model.
 *
 * Every tool has the same frame. Its origin is where it touches the wood, and +Y goes out of the wood: with a point and
 * a normal, the tip of the bit is on the face. What cuts goes below 0. Saws move along +X, with the blade in the XY
 * plane. Everything is drawn in millimeters here, and handed out in meters.
 */

import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Path,
  Shape,
  Vector2,
  type Material,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ToolId } from '../model/assemblySchema';

export type { ToolId } from '../model/assemblySchema';

export type ToolOptions = {
  /** Of the bit or of the cup. */
  diameterMm?: number;
  /** How deep the tool goes: the hole, or the thickness of the board. */
  depthMm?: number;
  /** Between the pads of the clamp, or how far the tape is out. */
  spanMm?: number;
};

export type Tool = {
  group: Group;
  /** What turns while the tool works, and the axis it turns about. */
  spin: { object: Object3D; axis: 'y' | 'z' } | null;
  /** The part that swings down to cut: at 0 it is down, and it lifts as it turns about Z. */
  arm: Object3D | null;
  /** What goes up and down while the tool works. */
  stroke?: Object3D;
  dispose: () => void;
};

const DEFAULTS: Record<ToolId, Required<ToolOptions>> = {
  'circular-saw': { diameterMm: 165, depthMm: 18, spanMm: 0 },
  'miter-saw': { diameterMm: 216, depthMm: 40, spanMm: 0 },
  'drill-driver': { diameterMm: 6, depthMm: 20, spanMm: 0 },
  'hole-saw': { diameterMm: 32, depthMm: 18, spanMm: 0 },
  jigsaw: { diameterMm: 0, depthMm: 18, spanMm: 0 },
  'orbital-sander': { diameterMm: 125, depthMm: 0, spanMm: 0 },
  'bar-clamp': { diameterMm: 0, depthMm: 0, spanMm: 420 },
  'wood-glue': { diameterMm: 0, depthMm: 0, spanMm: 0 },
  mallet: { diameterMm: 0, depthMm: 0, spanMm: 0 },
  'tape-measure': { diameterMm: 0, depthMm: 0, spanMm: 300 },
  'hex-key': { diameterMm: 4, depthMm: 0, spanMm: 0 },
  screwdriver: { diameterMm: 6, depthMm: 0, spanMm: 0 },
};

/** One material of each, made when it is first used and freed with the tool. */
const LOOKS = {
  body: { color: '#2A2F3A', roughness: 0.55, metalness: 0.1 },
  shell: { color: '#D6DBE3', roughness: 0.42, metalness: 0.15 },
  steel: { color: '#D6DBE3', roughness: 0.28, metalness: 0.85 },
  dark: { color: '#5A6272', roughness: 0.35, metalness: 0.8 },
  rubber: { color: '#171A21', roughness: 0.92, metalness: 0 },
  signal: { color: '#E10600', roughness: 0.5, metalness: 0 },
  /** Batteries only. */
  charge: { color: '#84CC16', roughness: 0.4, metalness: 0, emissive: '#84CC16', emissiveIntensity: 0.35 },
  wood: { color: '#C99A5B', roughness: 0.65, metalness: 0 },
  tape: { color: '#F2C230', roughness: 0.45, metalness: 0.05 },
  ink: { color: '#171A21', roughness: 0.8, metalness: 0 },
} as const;
type Look = keyof typeof LOOKS;

type Place = { at?: [number, number, number]; turn?: [number, number, number]; name?: string; into?: Object3D };

class Maker {
  readonly group = new Group();
  private readonly materials = new Map<Look, Material>();
  private readonly geometries: BufferGeometry[] = [];

  add(look: Look, geometry: BufferGeometry, { at = [0, 0, 0], turn, name, into = this.group }: Place = {}): Mesh {
    if (turn) geometry.rotateX(turn[0]).rotateY(turn[1]).rotateZ(turn[2]);
    geometry.translate(...at).scale(0.001, 0.001, 0.001);
    let material = this.materials.get(look);
    if (!material) this.materials.set(look, (material = new MeshStandardMaterial(LOOKS[look])));
    const mesh = new Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // A tool never hides a part from a click.
    mesh.raycast = () => {};
    if (name) mesh.name = name;
    this.geometries.push(geometry);
    into.add(mesh);
    return mesh;
  }

  /** A group about a point, for what turns there: what goes in it is placed from that point. */
  pivot(x: number, y: number, z: number): Group {
    const pivot = new Group();
    pivot.position.set(x, y, z).multiplyScalar(0.001);
    this.group.add(pivot);
    return pivot;
  }

  done(spin: Tool['spin'] = null, arm: Object3D | null = null): Tool {
    return {
      group: this.group,
      spin,
      arm,
      dispose: () => {
        for (const geometry of this.geometries) geometry.dispose();
        for (const material of this.materials.values()) material.dispose();
      },
    };
  }
}

const HALF_TURN = Math.PI / 2;
/** Turns a cylinder from Y to X, and from Y to Z. */
const TO_X: [number, number, number] = [0, 0, HALF_TURN];
const TO_Z: [number, number, number] = [HALF_TURN, 0, 0];

const box = (x: number, y: number, z: number, radius = 3) =>
  new RoundedBoxGeometry(x, y, z, 3, Math.min(radius, x / 2.01, y / 2.01, z / 2.01));
const rod = (radius: number, length: number, top = radius, sides = 40) => new CylinderGeometry(top, radius, length, sides);
/** Turned on a lathe: pairs of radius and height, from the bottom up. */
const lathe = (profile: [number, number][], sides = 48) => new LatheGeometry(profile.map(([r, y]) => new Vector2(r, y)), sides);

/** A flat outline in the XY plane made `thickness` thick around z = 0, with soft edges. */
function slab(outline: Shape, thickness: number, bevel = 3): BufferGeometry {
  const geometry = new ExtrudeGeometry(outline, {
    depth: thickness - 2 * bevel, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 3, curveSegments: 16,
  });
  return geometry.translate(0, 0, -(thickness - 2 * bevel) / 2);
}

/** A closed outline through points, its corners rounded by `radius`. */
function rounded(points: [number, number][], radius: number, target: Shape | Path = new Shape()): Shape {
  const corner = (i: number) => new Vector2(...points[(i + points.length) % points.length]!);
  points.forEach((_, i) => {
    const [before, here, after] = [corner(i - 1), corner(i), corner(i + 1)];
    const reach = Math.min(radius, before.distanceTo(here) / 2, after.distanceTo(here) / 2);
    const from = here.clone().add(before.sub(here).setLength(reach));
    const to = here.clone().add(after.sub(here).setLength(reach));
    if (i === 0) target.moveTo(from.x, from.y);
    else target.lineTo(from.x, from.y);
    target.quadraticCurveTo(here.x, here.y, to.x, to.y);
  });
  target.closePath();
  return target as Shape;
}

function sawBlade(radius: number, teeth: number): BufferGeometry {
  const outline = new Shape();
  for (let i = 0; i < teeth; i++) {
    const angle = (i / teeth) * Math.PI * 2;
    const step = (Math.PI * 2) / teeth;
    const [root, tip] = [radius - 5, radius];
    const point = (r: number, a: number): [number, number] => [r * Math.cos(a), r * Math.sin(a)];
    if (i === 0) outline.moveTo(...point(root, angle));
    else outline.lineTo(...point(root, angle));
    outline.lineTo(...point(tip, angle + step * 0.12));
    outline.lineTo(...point(tip - 0.6, angle + step * 0.34));
    outline.lineTo(...point(root, angle + step * 0.55));
  }
  outline.closePath();
  return slab(outline, 1.8, 0);
}

/** Part of a ring in the XY plane, from one angle to another. */
function arch(inner: number, outer: number, from: number, to: number): Shape {
  const outline = new Shape();
  outline.absarc(0, 0, outer, from, to, false);
  outline.absarc(0, 0, inner, to, from, true);
  outline.closePath();
  return outline;
}

/** The pack all the cordless tools share: a dark block on a rail, with its charge lights. `up` is out of the tool. */
function battery(maker: Maker, [x, y, z]: [number, number, number], size: [number, number, number], lights: 'x' | 'y', into?: Object3D) {
  maker.add('body', box(...size, 6), { at: [x, y, z], into });
  maker.add('signal', box(size[0] * 0.5, size[1] * 0.18, size[2] + 1.5, 1), { at: [x, y, z], into });
  for (const i of [-1, 0, 1]) {
    const at: [number, number, number] = lights === 'x' ? [x - size[0] / 2, y + i * 7, z] : [x + i * 7, y + size[1] / 2, z];
    maker.add('charge', box(3.4, 3.4, 5, 0.8), { at, into });
  }
}

function circularSaw({ depthMm, diameterMm }: Required<ToolOptions>): Tool {
  const maker = new Maker();
  const radius = diameterMm / 2;
  // The blade comes out 3 mm under the board.
  const hub = radius - depthMm - 3;
  const blade = maker.pivot(0, hub, 0);
  maker.add('steel', sawBlade(radius, 24), { into: blade, name: 'blade' });
  maker.add('signal', rod(17, 2.6), { into: blade, turn: TO_Z });
  maker.add('dark', rod(9, 12, 9, 6), { into: blade, turn: TO_Z, at: [0, 0, -3] });

  // The shoe: two strips, open for the blade.
  maker.add('steel', box(280, 3.5, 34, 1), { at: [5, 1.75, -26] });
  maker.add('steel', box(280, 3.5, 104, 1), { at: [5, 1.75, 60] });
  for (const x of [-125, 135]) maker.add('steel', box(20, 3.5, 30, 1), { at: [x, 1.75, 0] });
  maker.add('signal', box(12, 5, 8, 1), { at: [140, 2.5, 0] });

  maker.add('shell', slab(arch(0, radius + 9, 0.12, Math.PI - 0.05), 30, 4), { at: [0, hub, 6] });
  maker.add('body', slab(arch(radius - 22, radius + 12, 0.35, Math.PI - 0.5), 14, 3), { at: [0, hub, -6] });
  // The motor, and its vents.
  maker.add('body', lathe([[0, 0], [44, 0], [44, 58], [40, 78], [30, 84], [0, 84]]), { turn: TO_Z, at: [6, hub + 14, 20] });
  maker.add('signal', rod(44.8, 5), { turn: TO_Z, at: [6, hub + 14, 34] });
  for (const angle of [0, 1, 2, 3, 4, 5]) {
    const a = (angle / 6) * Math.PI * 2;
    maker.add('rubber', box(5, 14, 3, 1), { turn: [0, 0, a], at: [6 - 24 * Math.sin(a), hub + 14 + 24 * Math.cos(a), 104] });
  }

  // The handle, one closed loop from the guard to the battery.
  const grip = rounded([[-168, hub + 24], [-150, hub + 104], [-60, hub + 146], [36, hub + 122], [40, hub + 70], [-70, hub + 40], [-120, hub + 12]], 22);
  grip.holes.push(rounded([[-134, hub + 46], [-124, hub + 88], [-58, hub + 116], [2, hub + 100], [-20, hub + 80], [-92, hub + 54]], 12, new Path()));
  maker.add('body', slab(grip, 36, 7), { at: [0, 0, 38] });
  maker.add('rubber', box(82, 13, 38, 6), { turn: [0, 0, 0.42], at: [-98, hub + 118, 38] });
  maker.add('signal', box(20, 11, 14, 3), { turn: [0, 0, 0.42], at: [-74, hub + 107, 38] });
  maker.add('rubber', lathe([[0, 0], [11, 0], [14, 18], [19, 34], [15, 46], [0, 50]]), { turn: [0, 0, -0.5], at: [58, hub + 78, 30] });
  battery(maker, [-140, hub + 4, 46], [66, 48, 70], 'y');
  return maker.done({ object: blade, axis: 'z' });
}

function miterSaw({ depthMm, diameterMm }: Required<ToolOptions>): Tool {
  const maker = new Maker();
  const radius = diameterMm / 2;
  const table = -depthMm;
  // The bar lies on the table along Z, against the fence.
  maker.add('body', box(250, 34, 330, 8), { at: [-10, table - 17.5, 0] });
  maker.add('steel', rod(112, 5), { at: [0, table - 2.6, 0] });
  maker.add('rubber', box(240, 1.2, 5, 0.4), { at: [0, table - 0.4, 0] });
  maker.add('steel', box(12, 62, 130, 2), { at: [-62, table + 31, 92] });
  maker.add('steel', box(12, 62, 130, 2), { at: [-62, table + 31, -92] });
  maker.add('signal', slab(arch(104, 111, -0.7, 0.7), 1.4, 0), { turn: [-HALF_TURN, 0, 0], at: [0, table + 0.6, 0] });
  maker.add('body', box(60, 24, 40, 8), { at: [128, table - 18, 0] });
  maker.add('signal', rod(12, 26), { turn: TO_X, at: [165, table - 16, 0] });

  // The head swings about a hinge at the back. Drawn down, at the end of its cut.
  const hub = radius - depthMm - 2;
  const hinge: [number, number] = [-178, hub + 30];
  maker.add('body', box(80, 34, 120, 8), { at: [-170, table - 17.5, 0] });
  maker.add('body', box(38, hinge[1] - table + 14, 58, 8), { at: [hinge[0], (hinge[1] + table) / 2, 0] });
  maker.add('signal', rod(11, 64), { turn: TO_Z, at: [hinge[0], hinge[1], 0] });
  const arm = maker.pivot(hinge[0], hinge[1], 0);
  const into = new Group();
  into.position.copy(arm.position).negate();
  arm.add(into);

  const blade = maker.pivot(0, hub, 0);
  into.add(blade);
  maker.add('steel', sawBlade(radius, 40), { into: blade, name: 'blade' });
  maker.add('signal', rod(20, 2.6), { into: blade, turn: TO_Z });
  maker.add('shell', slab(arch(0, radius + 9, 0.05, Math.PI + 0.25), 32, 4), { into, at: [0, hub, 6] });
  maker.add('body', lathe([[0, 0], [42, 0], [42, 78], [34, 96], [0, 98]]), { into, turn: TO_Z, at: [0, hub + 26, 20] });
  maker.add('signal', rod(42.8, 5), { into, turn: TO_Z, at: [0, hub + 26, 36] });
  const beam = rounded([[-196, hub + 14], [-196, hub + 48], [-128, hub + 96], [-40, hub + 70], [-70, hub + 24], [-150, hub + 10]], 14);
  maker.add('body', slab(beam, 40, 6), { into, at: [0, 0, 6] });
  const grip = rounded([[40, hub + 74], [60, hub + 128], [150, hub + 98], [140, hub + 40], [96, hub + 34]], 18);
  grip.holes.push(rounded([[70, hub + 78], [78, hub + 104], [128, hub + 86], [122, hub + 58], [98, hub + 54]], 9, new Path()));
  maker.add('rubber', slab(grip, 34, 7), { into, at: [0, 0, 6] });
  battery(maker, [-104, hub + 104, 6], [76, 44, 66], 'y', into);
  return maker.done({ object: blade, axis: 'z' }, arm);
}

/** The body of the drill, its chuck starting `y` above the wood. The grip goes to −X. */
function drillBody(maker: Maker, y: number): void {
  maker.add('dark', lathe([[0, 0], [9, 0], [15, 10], [20, 14], [20, 40], [17, 44], [0, 44]]), { at: [0, y, 0] });
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    maker.add('rubber', box(2.4, 20, 2.4, 0.8), { at: [20 * Math.cos(a), y + 27, 20 * Math.sin(a)] });
  }
  maker.add('signal', lathe([[0, 0], [24, 0], [27, 4], [27, 16], [0, 16]]), { at: [0, y + 45, 0] });
  maker.add('body', lathe([[0, 0], [30, 0], [34, 6], [34, 74], [30, 96], [22, 104], [0, 105]]), { at: [0, y + 61, 0] });
  maker.add('shell', lathe([[34.8, 0], [35.6, 2], [35.6, 30], [34.8, 32]]), { at: [0, y + 78, 0] });
  for (const side of [-1, 1]) {
    for (const i of [0, 1, 2]) maker.add('rubber', box(26, 3, 3, 1), { at: [0, y + 124 + i * 8, side * 32] });
  }
  const grip = rounded([[-10, y + 66], [-14, y + 126], [-60, y + 128], [-122, y + 144], [-128, y + 98], [-64, y + 84], [-40, y + 66]], 12);
  maker.add('body', slab(grip, 34, 9));
  maker.add('rubber', box(66, 40, 36, 9), { turn: [0, 0, -0.14], at: [-80, y + 112, 0] });
  maker.add('signal', box(24, 13, 14, 4), { at: [-48, y + 76, 0] });
  maker.add('body', box(16, 84, 62, 6), { at: [-128, y + 116, 0] });
  battery(maker, [-156, y + 116, 0], [44, 88, 66], 'x');
}

function drillDriver({ diameterMm, depthMm }: Required<ToolOptions>): Tool {
  const maker = new Maker();
  const radius = diameterMm / 2;
  const chuck = depthMm + 26;
  const point = Math.min(radius * 0.7, 4);
  const bit = maker.pivot(0, 0, 0);
  maker.add('steel', lathe([[0, 0], [radius, point], [radius, chuck + 8], [0, chuck + 8]], 48), { into: bit, name: 'bit' });
  // The flutes: a dark line that winds around the bit, so that its turning shows.
  const turns = Math.max(2, Math.round((chuck - 8) / (diameterMm * 2.2)));
  const flutes: BufferGeometry[] = [];
  const steps = turns * 14;
  for (let i = 0; i < steps; i++) {
    const y = point + (i / steps) * (chuck - point - 6);
    const a = (i / steps) * turns * Math.PI * 2;
    const height = (chuck - point) / steps + radius * 0.35;
    flutes.push(new BoxGeometry(radius * 0.18, height, radius * 0.75).translate(radius * 0.92, 0, 0).rotateY(a).translate(0, y + height / 2, 0));
  }
  const wound = mergeGeometries(flutes)!;
  for (const flute of flutes) flute.dispose();
  maker.add('body', wound, { into: bit });
  drillBody(maker, chuck);
  return maker.done({ object: bit, axis: 'y' });
}

function holeSaw({ diameterMm, depthMm }: Required<ToolOptions>): Tool {
  const maker = new Maker();
  const radius = diameterMm / 2;
  const height = depthMm + 14;
  const cup = maker.pivot(0, 0, 0);
  const wall = 1.8;
  maker.add(
    'signal',
    lathe([[radius - wall, 4], [radius, 4], [radius, height], [6, height], [6, height - 3], [radius - wall, height - 3], [radius - wall, 4]], 64),
    { into: cup },
  );
  const teeth = Math.max(12, Math.round((Math.PI * diameterMm) / 5));
  const outline = Array.from({ length: teeth }, (_, i) => {
    const a = (i / teeth) * Math.PI * 2;
    return new BoxGeometry(wall, 5, ((Math.PI * diameterMm) / teeth) * 0.62).translate(radius - wall / 2, 2.5, 0).rotateY(a);
  });
  const rim = mergeGeometries(outline)!;
  for (const tooth of outline) tooth.dispose();
  maker.add('steel', rim, { into: cup, name: 'cup-teeth' });
  // A thin sleeve over the teeth and the cup gives the exact diameter, and shows the slots of a real one.
  maker.add('steel', lathe([[radius - 0.4, 3.2], [radius, 3.2], [radius, 6], [radius - 0.4, 6]], 64), { into: cup });
  maker.add('steel', lathe([[0, 0], [3, 4], [3, height], [0, height]], 24), { into: cup });
  maker.add('dark', rod(8, 20, 8, 6), { into: cup, at: [0, height + 8, 0] });
  cup.name = 'cup';
  drillBody(maker, height + 14);
  return maker.done({ object: cup, axis: 'y' });
}

function jigsaw({ depthMm }: Required<ToolOptions>): Tool {
  const maker = new Maker();
  const blade = rounded([[-3.5, 40], [-3.5, -depthMm - 8], [1, -depthMm - 10], [3.5, -depthMm - 4], [3.5, 40]], 0.8);
  maker.add('steel', slab(blade, 1.4, 0), { name: 'blade' });
  maker.add('steel', box(150, 3, 26, 1), { at: [-40, 1.5, -22] });
  maker.add('steel', box(150, 3, 26, 1), { at: [-40, 1.5, 22] });
  maker.add('steel', box(100, 3, 20, 1), { at: [-64, 1.5, 0] });
  maker.add('dark', box(20, 34, 18, 3), { at: [0, 36, 0] });
  const body = rounded([[24, 34], [30, 112], [8, 150], [-60, 172], [-150, 160], [-168, 96], [-150, 66], [-112, 66], [-96, 34]], 18);
  body.holes.push(rounded([[-28, 104], [-38, 134], [-70, 144], [-128, 134], [-136, 98], [-60, 92]], 12, new Path()));
  maker.add('body', slab(body, 52, 12));
  maker.add('shell', box(58, 30, 54, 6), { at: [-8, 66, 0] });
  maker.add('signal', box(60, 4, 55, 1), { at: [-8, 86, 0] });
  maker.add('rubber', box(88, 17, 42, 8), { turn: [0, 0, 0.06], at: [-96, 158, 0] });
  maker.add('signal', box(18, 10, 16, 3), { at: [-52, 140, 0] });
  battery(maker, [-172, 104, 0], [44, 70, 60], 'x');
  return maker.done();
}

function orbitalSander({ diameterMm }: Required<ToolOptions>): Tool {
  const maker = new Maker();
  const radius = diameterMm / 2;
  const pad = maker.pivot(0, 0, 0);
  maker.add('wood', rod(radius, 1.6, radius, 64), { into: pad, at: [0, 0.8, 0], name: 'disc' });
  maker.add('rubber', rod(radius - 0.5, 9, radius - 3, 64), { into: pad, at: [0, 6.2, 0] });
  // Marks on the edge of the pad: a plain disc would not seem to turn.
  for (const i of [0, 1, 2, 3]) {
    const a = (i / 4) * Math.PI * 2;
    maker.add('signal', box(3, 4, 9, 1), { into: pad, turn: [0, -a, 0], at: [(radius - 1.6) * Math.cos(a), 5.5, (radius - 1.6) * Math.sin(a)] });
  }
  maker.add('body', lathe([[0, 0], [54, 0], [57, 5], [55, 20], [42, 32], [36, 48], [36, 74], [0, 74]], 64), { at: [0, 13, 0] });
  maker.add('signal', rod(37, 4, 37, 64), { at: [0, 66, 0] });
  maker.add('shell', lathe([[36, 0], [38, 6], [38, 22], [0, 22]], 64), { at: [0, 70, 0] });
  maker.add('rubber', lathe([[0, 0], [42, 0], [50, 10], [50, 22], [40, 36], [20, 43], [0, 45]], 64), { at: [0, 90, 0] });
  maker.add('body', box(46, 16, 24, 6), { turn: [0, 0, 0.16], at: [-60, 40, 0] });
  maker.add('shell', lathe([[0, 0], [20, 0], [24, 5], [24, 58], [19, 66], [0, 67]]), { turn: [0, 0, HALF_TURN - 0.16], at: [-76, 42, 0] });
  battery(maker, [-56, 104, 0], [34, 40, 56], 'x');
  return maker.done({ object: pad, axis: 'y' });
}

/** Where the bar of a clamp is, from the middle of its pads. */
export const CLAMP_REACH_MM = 96;

function barClamp({ spanMm }: Required<ToolOptions>): Tool {
  const maker = new Maker();
  const [low, high] = [-44, spanMm + 86];
  maker.add('steel', box(24, high - low, 7, 1), { at: [-CLAMP_REACH_MM, (low + high) / 2, 0] });
  const notches = Array.from({ length: Math.floor((high - low - 20) / 9) }, (_, i) =>
    new BoxGeometry(1.2, 2.4, 7.4).translate(-CLAMP_REACH_MM - 11.8, low + 10 + i * 9, 0),
  );
  const teeth = mergeGeometries(notches)!;
  for (const notch of notches) notch.dispose();
  maker.add('dark', teeth);

  const jaw = (out: 1 | -1, y: number) =>
    slab(
      rounded(
        [[-CLAMP_REACH_MM - 24, y + out * 2], [-CLAMP_REACH_MM - 24, y + out * 46], [-CLAMP_REACH_MM + 26, y + out * 48], [14, y + out * 30], [16, y + out * 10], [-20, y + out * 10], [-CLAMP_REACH_MM + 30, y + out * 2]],
        8,
      ),
      24, 4,
    );
  maker.add('body', jaw(-1, 0));
  maker.add('signal', rod(17, 10), { at: [0, -5, 0], name: 'pad-fixed' });
  maker.add('body', jaw(1, spanMm));
  maker.add('signal', rod(17, 10), { at: [0, spanMm + 5, 0], name: 'pad-moving' });
  // The pistol grip that closes it, away from the work.
  const grip = rounded([[-CLAMP_REACH_MM - 14, spanMm + 8], [-CLAMP_REACH_MM - 62, spanMm - 40], [-CLAMP_REACH_MM - 84, spanMm - 30], [-CLAMP_REACH_MM - 58, spanMm + 42], [-CLAMP_REACH_MM - 14, spanMm + 44]], 9);
  maker.add('rubber', slab(grip, 22, 6));
  maker.add('signal', box(9, 46, 10, 3), { turn: [0, 0, -0.42], at: [-CLAMP_REACH_MM - 34, spanMm - 22, 0] });
  return maker.done();
}

function woodGlue(): Tool {
  const maker = new Maker();
  // Upside down, the tip on the wood.
  maker.add('signal', lathe([[0, 0], [2, 0], [3.4, 14], [8, 38], [9, 40], [0, 40]]), { name: 'nozzle' });
  maker.add('signal', lathe([[0, 0], [17, 0], [18, 3], [18, 16], [0, 16]]), { at: [0, 40, 0] });
  maker.add('shell', lathe([[0, 0], [15, 0], [27, 14], [31, 26], [31, 120], [28, 130], [0, 132]]), { at: [0, 56, 0] });
  maker.add('body', rod(31.5, 62, 31.5, 48), { at: [0, 124, 0] });
  maker.add('signal', rod(31.8, 6, 31.8, 48), { at: [0, 104, 0] });
  return maker.done();
}

function mallet(): Tool {
  const maker = new Maker();
  // It strikes with the end of its head; the shaft goes to −X.
  maker.add('rubber', lathe([[0, 0], [29, 0], [33, 4], [33, 98], [29, 102], [0, 102]]), { name: 'head' });
  for (const y of [14, 88]) maker.add('signal', rod(33.6, 4), { at: [0, y, 0] });
  maker.add('wood', rod(11, 290, 14), { turn: TO_X, at: [-130, 51, 0], name: 'shaft' });
  maker.add('rubber', rod(15.5, 96, 16.5), { turn: TO_X, at: [-226, 51, 0] });
  maker.add('wood', rod(12, 6), { turn: TO_X, at: [34, 51, 0] });
  return maker.done();
}

function tapeMeasure({ spanMm }: Required<ToolOptions>): Tool {
  const maker = new Maker();
  maker.add('tape', new BoxGeometry(spanMm, 0.5, 19).translate(spanMm / 2, 0.25, 0), { name: 'tape' });
  const marks: BufferGeometry[] = [];
  for (let x = 10; x < spanMm; x += 10) {
    const long = x % 100 === 0 ? 19 : x % 50 === 0 ? 11 : 6;
    marks.push(new BoxGeometry(x % 100 === 0 ? 2 : 0.9, 0.3, long).translate(x, 0.6, (19 - long) / 2));
  }
  const ruler = mergeGeometries(marks)!;
  for (const mark of marks) mark.dispose();
  maker.add('ink', ruler);
  maker.add('steel', box(2, 7, 19, 0.5), { at: [-1, 3.5, 0] });
  const [left, width] = [spanMm, 74];
  const shell = rounded([[left, 0], [left, 34], [left + 26, 66], [left + width, 66], [left + width, 0]], 16);
  maker.add('body', slab(shell, 38, 6));
  maker.add('rubber', slab(rounded([[left + 12, 60], [left + 26, 69], [left + width + 2, 69], [left + width + 2, 6], [left + width - 10, 6], [left + width - 10, 56]], 8), 40, 5));
  maker.add('signal', rod(20, 39.5), { turn: TO_Z, at: [left + 40, 32, 0] });
  maker.add('shell', rod(13, 40.5), { turn: TO_Z, at: [left + 40, 32, 0] });
  maker.add('signal', box(14, 7, 16, 2), { turn: [0, 0, 0.9], at: [left + 11, 50, 0] });
  return maker.done();
}

function hexKey({ diameterMm }: Required<ToolOptions>): Tool {
  const maker = new Maker();
  const radius = diameterMm / Math.sqrt(3);
  const key = maker.pivot(0, 0, 0);
  maker.add('dark', rod(radius, 32, radius, 6), { into: key, at: [0, 16, 0] });
  maker.add('dark', rod(radius, 78, radius, 6), { into: key, turn: TO_X, at: [-39 + radius, 32, 0] });
  maker.add('signal', rod(radius + 1.6, 46, radius + 1.6, 20), { into: key, turn: TO_X, at: [-52, 32, 0] });
  return maker.done({ object: key, axis: 'y' });
}

/** A short one, that fits between two shelves. The groove of its grip and the red bar on top show how far it has turned. */
function screwdriver({ diameterMm }: Required<ToolOptions>): Tool {
  const maker = new Maker();
  const radius = diameterMm / 2;
  // A cross point, as wide as the shaft.
  for (const turn of [0, HALF_TURN]) maker.add('dark', slab(new Shape([[-0.8, 0], [0.8, 0], [radius, 7], [-radius, 7]].map(([x, y]) => new Vector2(x, y))), 1.5, 0), { turn: [0, turn, 0] });
  maker.add('steel', rod(radius, 42), { at: [0, 27, 0], name: 'shaft' });
  maker.add('signal', lathe([[0, 0], [9, 0], [12, 4], [12, 8], [0, 8]]), { at: [0, 46, 0] });
  maker.add('body', lathe([[0, 0], [12, 0], [15.5, 14], [15.5, 38], [12, 50], [6, 54], [0, 54]]), { at: [0, 53, 0] });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    maker.add('rubber', box(3.4, 30, 3.4, 1), { at: [15 * Math.cos(a), 79, 15 * Math.sin(a)] });
  }
  maker.add('signal', box(20, 2.4, 4, 0.8), { at: [0, 107, 0], name: 'mark' });
  return maker.done();
}

const MAKERS: Record<ToolId, (options: Required<ToolOptions>) => Tool> = {
  'circular-saw': circularSaw,
  'miter-saw': miterSaw,
  'drill-driver': drillDriver,
  'hole-saw': holeSaw,
  jigsaw,
  'orbital-sander': orbitalSander,
  'bar-clamp': barClamp,
  'wood-glue': woodGlue,
  mallet,
  'tape-measure': tapeMeasure,
  'hex-key': hexKey,
  screwdriver,
};

/** A tool at full size, in meters. Whoever makes it calls `dispose` when it is no longer shown. */
export function createTool(id: ToolId, options: ToolOptions = {}): Tool {
  const given = Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined));
  const tool = MAKERS[id]({ ...DEFAULTS[id], ...given });
  tool.group.name = `tool-${id}`;
  return tool;
}
