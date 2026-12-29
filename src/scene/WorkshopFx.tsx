/** The small things that make a workshop: the pencil line along the ruler, the chips around the bit, the dust behind the blade, the scrap board under it all. */

import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Euler,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  TetrahedronGeometry,
  Vector3,
  type Group,
  type InstancedMesh,
  type Material as ThreeMaterial,
  type Mesh,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Material } from '../model/assemblySchema';
import { easeInOutCubic } from '../model/stepAnimation';
import { createPartMaterial } from './partMaterial';
import { SCRAP_M, type SetUp } from './setUp';
import { Tag } from './ToolAtWork';

const MM = 0.001;
const UP = new Vector3(0, 1, 0);
const NEVER = () => null;
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
/** The same number for the same piece on every run: a stopped film is always the same picture. */
const noise = (i: number, salt: number) => {
  const value = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return value - Math.floor(value);
};

/** What a component made for the GPU, freed when it makes another one or goes away. */
function useMade<T extends Record<string, BufferGeometry | ThreeMaterial>>(make: () => T, deps: unknown[]): T {
  const made = useMemo(make, deps);
  useEffect(() => () => Object.values(made).forEach((one) => one.dispose()), [made]);
  return made;
}

// ---- Marking: a steel ruler, and a pencil that leaves its line.

const RULER_MM = { wide: 28, thick: 1, least: 150, most: 1000 };
/** Of the pencil, from the wood. */
const PENCIL_LEAN = (60 * Math.PI) / 180;
const PENCIL = { radius: 3.6, long: 150, cone: 17 };

/** Its edge along X at z = 0, the rest of it behind, a mark every millimeter from the left end. */
function rulerGeometry(lengthMm: number): { steel: BufferGeometry; ink: BufferGeometry } {
  const { wide, thick } = RULER_MM;
  const steel = new BoxGeometry(lengthMm, thick, wide).translate(lengthMm / 2, thick / 2, -wide / 2).scale(MM, MM, MM);
  const marks: BufferGeometry[] = [];
  for (let x = 1; x < lengthMm; x++) {
    const long = x % 10 === 0 ? 9 : x % 5 === 0 ? 6 : 3.5;
    marks.push(new BoxGeometry(x % 10 === 0 ? 0.45 : 0.25, 0.1, long).translate(x, thick + 0.05, -long / 2 - 0.3));
  }
  const ink = mergeGeometries(marks)!.scale(MM, MM, MM);
  for (const mark of marks) mark.dispose();
  return { steel, ink };
}

/** Its tip at the origin, the rest of it along +Y. */
function pencilGeometry(): { body: BufferGeometry; end: BufferGeometry; wood: BufferGeometry; lead: BufferGeometry } {
  const { radius, long, cone } = PENCIL;
  const piece = (top: number, bottom: number, from: number, to: number, sides = 6) => new CylinderGeometry(top, bottom, to - from, sides).translate(0, (from + to) / 2, 0).scale(MM, MM, MM);
  return {
    lead: piece(0.9, 0.15, 0, 4.5, 12),
    wood: piece(radius, 0.9, 4.5, cone, 12),
    body: piece(radius, radius, cone, long),
    end: piece(radius + 0.15, radius + 0.15, long - 16, long + 3, 16),
  };
}

export type Line = { from: Vector3; to: Vector3 };
type MarkingProps = {
  /** On the wood, which looks up. */
  line: Line;
  /** Where to read a measure, as long as the pencil is at work. */
  marks: { at: Vector3; label: string }[];
  clock: RefObject<number>;
  startS: number;
  durationS: number;
  /** How far behind the line the ruler and the pencil are put down; without it, they are taken away. */
  restM?: number | null;
};

/** How far along its line the pencil is, `p` of the way through the marking. */
export const pencilShare = (p: number): number => easeInOutCubic((p - 0.12) / 0.7);

const LEANING = new Quaternion().setFromEuler(new Euler(0.16, 0, PENCIL_LEAN - Math.PI / 2));
const LYING = new Quaternion().setFromEuler(new Euler(0, 0, -Math.PI / 2));

export function Marking({ line: { from, to }, marks, clock, startS, durationS, restM = null }: MarkingProps) {
  const lengthM = from.distanceTo(to);
  const rulerMm = Math.round(Math.min(RULER_MM.most, Math.max(RULER_MM.least, lengthM * 1000 + 30)));
  const tools = useMade(() => ({ ...rulerGeometry(rulerMm), ...pencilGeometry(), line: new BoxGeometry(1, 0.0002, 0.0011).translate(0.5, 0, 0) }), [rulerMm]);
  const looks = useMade(
    () => ({
      steel: new MeshStandardMaterial({ color: '#C9CED6', roughness: 0.26, metalness: 0.9 }),
      ink: new MeshStandardMaterial({ color: '#1B1E25', roughness: 0.8 }),
      yellow: new MeshStandardMaterial({ color: '#F2B705', roughness: 0.45 }),
      red: new MeshStandardMaterial({ color: '#D3160C', roughness: 0.5 }),
      wood: new MeshStandardMaterial({ color: '#E0BC8A', roughness: 0.75 }),
      graphite: new MeshStandardMaterial({ color: '#2B2C31', roughness: 0.55, metalness: 0.25 }),
    }),
    [],
  );
  const held = useRef<Group>(null);
  const pencil = useRef<Group>(null);
  const ruler = useRef<Group>(null);
  const rest = useMemo(() => new Vector3(), []);
  const drawn = useRef<Mesh>(null);
  const [marking, setMarking] = useState(false);
  const turn = useMemo(() => new Quaternion().setFromUnitVectors(new Vector3(1, 0, 0), to.clone().sub(from).normalize()), [from, to]);

  useFrame(() => {
    const p = (clock.current - startS) / durationS;
    const share = pencilShare(p);
    const done = easeInOutCubic((p - 0.86) / 0.14);
    const away = 1 - easeInOutCubic(p / 0.12) + (restM === null ? done : 0);
    const down = restM === null ? 0 : done;
    ruler.current?.position.setZ(-0.0009 - (restM ?? 0) * down);
    if (held.current) {
      held.current.visible = away < 1;
      held.current.position.set(0, 0.05 * away, -0.09 * away);
    }
    // The hand trembles a little with the grain.
    pencil.current?.position.set(lengthM * share, 0.0004 + 0.0003 * Math.abs(Math.sin(share * 90)), 0.0004);
    if (down > 0) pencil.current?.position.lerp(rest.set(lengthM / 2 - (PENCIL.long * MM) / 2, PENCIL.radius * MM, -(restM! + (RULER_MM.wide + 8) * MM)), down);
    pencil.current?.quaternion.slerpQuaternions(LEANING, LYING, down);
    if (drawn.current) {
      drawn.current.visible = share > 0;
      drawn.current.scale.x = Math.max(1e-5, lengthM * share);
    }
    const now = p > 0.02 && p < 0.98;
    if (now !== marking) setMarking(now);
  });

  return (
    <group name="marking" position={from} quaternion={turn}>
      <mesh ref={drawn} name="graphite" geometry={tools.line} material={looks.graphite} position={[0, 0.0011, 0]} visible={false} raycast={NEVER} />
      <group ref={held} visible={false}>
        <group ref={ruler} name="ruler" position={[(lengthM - rulerMm * MM) / 2, 0.0002, -0.0009]}>
          <mesh geometry={tools.steel} material={looks.steel} castShadow receiveShadow raycast={NEVER} />
          <mesh geometry={tools.ink} material={looks.ink} raycast={NEVER} />
        </group>
        <group ref={pencil} name="pencil">
          <mesh geometry={tools.lead} material={looks.graphite} castShadow raycast={NEVER} />
          <mesh geometry={tools.wood} material={looks.wood} castShadow raycast={NEVER} />
          <mesh geometry={tools.body} material={looks.yellow} castShadow raycast={NEVER} />
          <mesh geometry={tools.end} material={looks.red} castShadow raycast={NEVER} />
        </group>
      </group>
      {marking &&
        marks.map(({ at, label }, i) => (
          <group key={i} position={at.clone().sub(from).applyQuaternion(turn.clone().invert())}>
            <Tag title={label} quiet />
          </group>
        ))}
    </group>
  );
}

// ---- Drilling: chips that fly up around the bit, and stay around the hole.

export const CHIPS = 24;
/** What a real one takes to fall from there, in seconds. The last one is down before the act of the drill ends: the clock may stop there. */
const CHIP_FLIGHT_S = 0.14;
const CHIP_TURNS = 1.7;

/** A curl of wood: a ribbon wound on 2 mm. */
function curlGeometry(): BufferGeometry {
  const [steps, radius, pitch, wide] = [16, 1.7, 1.5, 1.5];
  const points: number[] = [];
  const at = (k: number, side: number) => {
    const angle = (k / steps) * CHIP_TURNS * Math.PI * 2;
    const r = radius * (1 - 0.3 * (k / steps));
    return [r * Math.cos(angle), (k / steps) * CHIP_TURNS * pitch + side * wide - 2, r * Math.sin(angle)];
  };
  for (let k = 0; k < steps; k++) points.push(...at(k, 0), ...at(k + 1, 0), ...at(k + 1, 1), ...at(k, 0), ...at(k + 1, 1), ...at(k, 1));
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(points), 3));
  geometry.computeVertexNormals();
  return geometry.scale(MM, MM, MM);
}

/** What the chips can fall on: how high the wood is under a point, from the hole; null where a chip would hang over an edge. */
export type Ground = (x: number, z: number) => number | null;

const chipScale = (diameterMm: number) => Math.min(2.1, 1.3 * Math.sqrt(Math.max(4, diameterMm) / 8));
/** From the middle of the largest chip of a bit to its end. */
export const chipReachM = (diameterMm: number): number => 0.0027 * 1.4 * chipScale(diameterMm);

/** The piece on the bench, and the scrap board around it. */
export function groundAround({ center, size }: Pick<SetUp, 'center' | 'size'>, hole: Vector3, diameterMm: number): Ground {
  const chip = chipReachM(diameterMm);
  const [scrapX, scrapZ] = scrapHalf(size);
  return (x, z) => {
    const [fromX, fromZ] = [Math.abs(hole.x + x - center.x), Math.abs(hole.z + z - center.z)];
    const past = Math.max(fromX - size.x / 2, fromZ - size.z / 2);
    if (past <= -chip) return 0;
    return past >= chip && fromX <= scrapX - chip && fromZ <= scrapZ - chip ? -size.y : null;
  };
}

/** Where a chip ends: another place is tried until it lies whole on the wood. */
const TRIES = 48;
function landingOf(i: number, radiusM: number, ground: Ground): { angle: number; reach: number; y: number } | null {
  for (let k = 0; k < TRIES; k++) {
    const angle = noise(i, 1 + 10 * k) * Math.PI * 2 + CHIP_SWEEP;
    const reach = 0.007 + 0.024 * noise(i, 2 + 10 * k);
    const from = radiusM + CHIP_START_M + reach;
    const y = ground(from * Math.cos(angle), from * Math.sin(angle));
    if (y !== null) return { angle, reach, y: y + CHIP_REST_M };
  }
  return null;
}
/** How far a chip turns around the bit as it flies, where it starts, and how high its middle is once it lies. */
const CHIP_SWEEP = 2.4;
const CHIP_START_M = 0.0025;
const CHIP_REST_M = 0.0016;

/**
 * Where a chip is, `sinceS` after the bit went into the wood for `cutS`: null before it is cut, or when nothing can hold it.
 * It leaves on a spiral around the bit, and ends where it falls.
 */
export function chipAt(i: number, sinceS: number, cutS: number, radiusM: number, ground: Ground): { at: Vector3; spin: number } | null {
  const age = sinceS - (i / CHIPS) * cutS;
  const landing = age < 0 ? null : landingOf(i, radiusM, ground);
  if (!landing) return null;
  const t = clamp01(age / CHIP_FLIGHT_S);
  const angle = landing.angle - CHIP_SWEEP * (1 - easeOut(t));
  const reach = radiusM + CHIP_START_M + landing.reach * easeOut(t);
  const top = 0.018 + 0.022 * noise(i, 3);
  // Up from the hole, then down to what is there. It is past the edge of the piece before it falls beside it.
  return { at: new Vector3(reach * Math.cos(angle), landing.y * t * t + 4 * top * t * (1 - t), reach * Math.sin(angle)), spin: (1 + noise(i, 4)) * 5 * easeOut(t) };
}
const easeOut = (t: number) => 1 - (1 - t) ** 2;

type ChipsProps = { material: Material; diameterMm: number; ground: Ground; /** Seconds since the bit of this hole went into the wood, and how long it goes down. */ since: () => number; cutS: number };

export function Chips({ material, diameterMm, ground, since, cutS }: ChipsProps) {
  const mesh = useRef<InstancedMesh>(null);
  const { curl, wood } = useMade(
    () => ({ curl: curlGeometry(), wood: new MeshStandardMaterial({ color: new Color(material.color).offsetHSL(0, 0.06, -0.07), roughness: 0.8, side: DoubleSide }) }),
    [material],
  );
  const pose = useMemo(() => ({ matrix: new Matrix4(), turn: new Quaternion(), size: new Vector3(), euler: new Euler() }), []);
  useFrame(() => {
    if (!mesh.current) return;
    const at = since();
    const { matrix, turn, size, euler } = pose;
    const large = chipScale(diameterMm);
    for (let i = 0; i < CHIPS; i++) {
      const chip = chipAt(i, at, cutS, diameterMm / 2000, ground);
      size.setScalar(chip ? large * (0.6 + 0.8 * noise(i, 5)) : 0);
      euler.set(noise(i, 6) * 6.3 + (chip?.spin ?? 0), noise(i, 7) * 6.3, Math.PI / 2 + noise(i, 8) - 0.5);
      mesh.current.setMatrixAt(i, matrix.compose(chip?.at ?? ORIGIN, turn.setFromEuler(euler), size));
    }
    mesh.current.instanceMatrix.needsUpdate = true;
  });
  return <instancedMesh ref={mesh} name="chips" args={[curl, wood, CHIPS]} castShadow frustumCulled={false} raycast={NEVER} />;
}
const ORIGIN = new Vector3();

const SCRAP_MORE_M = 0.05;
/** Darker than any part, not to be taken for one. */
const SCRAP: Material = { name: 'Walnut scrap', color: '#6B4A2E', roughness: 0.8, metalness: 0, densityKgM3: 0, youngsModulusMPa: 0, yieldStrengthMPa: 0 };
/** How far the board goes from the middle of a piece of this size. */
export const scrapHalf = (size: Vector3): [number, number] => [size.x / 2 + SCRAP_MORE_M, Math.max(size.z / 2 + SCRAP_MORE_M, 0.06)];

/** Under what is drilled, its top at y = 0. */
export function ScrapBoard({ size }: { size: Vector3 }) {
  const [x, z] = scrapHalf(size);
  const { board, wood } = useMade(() => {
    const board = new BoxGeometry(2 * x, SCRAP_M, 2 * z).translate(0, -SCRAP_M / 2, 0);
    return { board, wood: createPartMaterial(SCRAP, board) };
  }, [x, z]);
  return (
    <group name="scrap-board">
      <mesh geometry={board} material={wood} castShadow receiveShadow raycast={NEVER} />
      <group position={[x, 0, z * 0.6]}>
        <Tag title="Scrap board" quiet />
      </group>
    </group>
  );
}

// ---- Sawing: fine dust behind the blade.

export const GRAINS = 64;
const GRAIN_S = 0.55;

/** Where a grain is, in the frame of a saw that runs along +X, and how much of it is left. */
export function grainAt(i: number, clockS: number): { at: Vector3; size: number } {
  const age = clockS / GRAIN_S + noise(i, 1);
  const t = age - Math.floor(age);
  const round = Math.floor(age);
  const fast = 0.6 + 0.8 * noise(i, round + 2);
  return {
    at: new Vector3(-0.055 - 0.17 * fast * t, Math.max(0.0015, 0.004 + 0.085 * fast * t - 0.1 * t * t), 0.034 * (noise(i, round + 3) - 0.5) * (0.4 + 2 * t)),
    size: (1 - t) * (0.5 + 0.9 * noise(i, 4)),
  };
}

export function Sawdust({ clock, sawing }: { clock: RefObject<number>; sawing: RefObject<boolean> }) {
  const mesh = useRef<InstancedMesh>(null);
  const { grain, wood } = useMade(() => ({ grain: new TetrahedronGeometry(0.0021), wood: new MeshStandardMaterial({ color: '#E6C993', roughness: 0.95 }) }), []);
  const pose = useMemo(() => ({ matrix: new Matrix4(), turn: new Quaternion(), size: new Vector3() }), []);
  useFrame(() => {
    if (!mesh.current) return;
    mesh.current.visible = sawing.current;
    if (!sawing.current) return;
    for (let i = 0; i < GRAINS; i++) {
      const { at, size } = grainAt(i, clock.current);
      mesh.current.setMatrixAt(i, pose.matrix.compose(at, pose.turn.setFromAxisAngle(UP, i), pose.size.setScalar(Math.max(1e-4, size))));
    }
    mesh.current.instanceMatrix.needsUpdate = true;
  });
  return <instancedMesh ref={mesh} name="sawdust" args={[grain, wood, GRAINS]} visible={false} frustumCulled={false} raycast={NEVER} />;
}
