/** The wall a piece hangs on in Try it, and what an anchor leaves there when it comes out. It is scenery: the wall of the physics is a plane at the same place. */

import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { CanvasTexture, CircleGeometry, Matrix4, MeshStandardMaterial, Quaternion, Shape, ShapeGeometry, SRGBColorSpace, TetrahedronGeometry, Vector3, type InstancedMesh } from 'three';
import type { Vec3, WallMaterialId } from '../model/assemblySchema';
import { groupOf, topRow } from '../physics/wallAnchorPhysics';
import { usePalette } from './palette';
import { Measure } from './ToolAtWork';

const NEVER = () => null;
/** What is shown of the wall. */
export const TRY_WALL_M = { width: 1.7, height: 2.1, depth: 0.09 };
const PIXELS_PER_M = 420;

const noise = (i: number, salt: number) => {
  const value = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return value - Math.floor(value);
};

type Draw = (context: CanvasRenderingContext2D, width: number, height: number) => void;
const mm = (value: number) => (value / 1000) * PIXELS_PER_M;

const fill = (context: CanvasRenderingContext2D, color: string, width: number, height: number) => {
  context.fillStyle = color;
  context.fillRect(0, 0, width, height);
};
/** Painted boards 1.2 m wide: the joint is hardly seen, the screws are filled. */
const boards = (joints: number[], base: string): Draw => (context, width, height) => {
  fill(context, base, width, height);
  context.fillStyle = 'rgba(70, 74, 84, 0.10)';
  for (const x of joints) context.fillRect(width / 2 + mm(x) - 1, 0, 2, height);
  for (const x of joints) for (let y = 120; y < 2100; y += 300) for (const side of [-1, 1]) {
    context.beginPath();
    context.arc(width / 2 + mm(x + side * 14), mm(y), 2.2, 0, Math.PI * 2);
    context.fill();
  }
};
/** Where the timber is behind the board: the studs, 406 mm apart, and the rail that takes the bolts. */
const studs = (railY: number): Draw => (context, width, height) => {
  boards([-590, 610], '#E8E6E1')(context, width, height);
  context.strokeStyle = 'rgba(150, 104, 48, 0.75)';
  context.fillStyle = 'rgba(214, 170, 108, 0.22)';
  context.lineWidth = 1.5;
  context.setLineDash([9, 6]);
  const box = (x: number, y: number, w: number, h: number) => {
    context.fillRect(x, y, w, h);
    context.strokeRect(x, y, w, h);
  };
  for (const x of [-609, -203, 203, 609]) box(width / 2 + mm(x - 22.5), -5, mm(45), height + 10);
  const y = height - (railY * PIXELS_PER_M + mm(47.5));
  for (const x of [-586.5, -180.5, 225.5]) box(width / 2 + mm(x), y, mm(361), mm(95));
};
const bricks: Draw = (context, width, height) => {
  fill(context, '#CFCAC0', width, height);
  const [long, high, joint] = [mm(300), mm(200), mm(10)];
  let i = 0;
  for (let row = 0, y = height - high; y > -high; row++, y -= high + joint) {
    for (let x = (row % 2 ? -long / 2 : 0) - long / 3; x < width; x += long + joint) {
      const light = 50 + 7 * noise(++i, 1);
      context.fillStyle = `hsl(${14 + 5 * noise(i, 2)} 44% ${light}%)`;
      context.fillRect(x, y, long, high);
      // The grooves of a hollow block.
      context.fillStyle = 'rgba(80, 30, 12, 0.10)';
      for (let g = 1; g < 10; g++) context.fillRect(x, y + (g * high) / 10, long, 1.5);
    }
  }
};
/** As it comes out of its forms: a joint, four tie holes, clouds and small bubbles. */
const concrete: Draw = (context, width, height) => {
  fill(context, '#B9BBBD', width, height);
  for (let i = 0; i < 90; i++) {
    const [x, y, r] = [noise(i, 1) * width, noise(i, 2) * height, 40 + 130 * noise(i, 3)];
    const cloud = context.createRadialGradient(x, y, 0, x, y, r);
    const tone = noise(i, 4) > 0.5 ? '255, 255, 255' : '70, 74, 80';
    cloud.addColorStop(0, `rgba(${tone}, 0.07)`);
    cloud.addColorStop(1, `rgba(${tone}, 0)`);
    context.fillStyle = cloud;
    context.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  context.fillStyle = 'rgba(50, 54, 60, 0.35)';
  for (let i = 0; i < 260; i++) {
    context.beginPath();
    context.arc(noise(i, 5) * width, noise(i, 6) * height, 0.5 + 1.3 * noise(i, 7), 0, Math.PI * 2);
    context.fill();
  }
  context.fillStyle = 'rgba(50, 54, 60, 0.28)';
  context.fillRect(width / 2 + mm(420), 0, 2, height);
  context.fillStyle = 'rgba(50, 54, 60, 0.6)';
  for (const x of [-560, 560]) for (const y of [500, 1500]) {
    context.beginPath();
    context.arc(width / 2 + mm(x), mm(y), mm(13), 0, Math.PI * 2);
    context.fill();
  }
};

const drawingOf = (wall: WallMaterialId, railY: number): Draw => {
  switch (wall) {
    case 'placo-ba13':
      return boards([-590, 610], '#ECEAE6');
    case 'placo-double':
      return boards([-290, 310], '#E3E4E2');
    case 'hollow-brick':
      return bricks;
    case 'concrete':
      return concrete;
    case 'wood-studs':
      return studs(railY);
  }
};
const PLAIN: Record<WallMaterialId, string> = { 'placo-ba13': '#ECEAE6', 'placo-double': '#E3E4E2', 'hollow-brick': '#BF7554', concrete: '#B9BBBD', 'wood-studs': '#E8E6E1' };

function useFace(wall: WallMaterialId, railY: number) {
  const face = useMemo(() => {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [TRY_WALL_M.width, TRY_WALL_M.height].map((side) => Math.round(side * PIXELS_PER_M)) as [number, number];
    const context = canvas.getContext('2d');
    const look = new MeshStandardMaterial({ roughness: 0.95 });
    // Without a canvas there is still a wall, of one color.
    if (!context) look.color.set(PLAIN[wall]);
    else {
      drawingOf(wall, railY)(context, canvas.width, canvas.height);
      const texture = new CanvasTexture(canvas);
      texture.colorSpace = SRGBColorSpace;
      texture.anisotropy = 8;
      look.map = texture;
    }
    return look;
  }, [wall, railY]);
  useEffect(() => () => (face.map?.dispose(), face.dispose()), [face]);
  return face;
}

type Props = {
  wall: WallMaterialId;
  wallZ: number;
  /** Where the anchors are in the wall, over the floor of the room. */
  anchors: Vec3[];
  /** Which ones are out. */
  torn: readonly boolean[];
  /** The height of the line that says how far apart they are, over what hides them. */
  sizesY: number;
};

export function TryWall({ wall, wallZ, anchors, torn, sizesY }: Props) {
  const railY = anchors[0]?.[1] ?? 1.6;
  const face = useFace(wall, railY);
  const { width, height, depth } = TRY_WALL_M;
  return (
    <group name="try-wall">
      <mesh position={[0, height / 2, wallZ - depth / 2 - 0.0005]} receiveShadow raycast={NEVER}>
        <boxGeometry args={[width, height, depth]} />
        <meshStandardMaterial color={PLAIN[wall]} roughness={0.95} />
      </mesh>
      {/* Only the front has a picture. */}
      <mesh position={[0, height / 2, wallZ]} receiveShadow material={face} raycast={NEVER}>
        <planeGeometry args={[width, height]} />
      </mesh>
      {anchors.map(([x, y], i) => torn[i] && <Crater key={i} seed={i} at={[x, y, wallZ]} />)}
      {!torn.includes(true) && <Sizes wall={wall} anchors={topRow(anchors)} wallZ={wallZ} y={sizesY} />}
    </group>
  );
}

const TIGHT = '#E0A100';
const LINE_M = 0.0016;

/** How far apart the anchors are, drawn on the wall over the piece as on a plan. Two that are too close are in amber. */
function Sizes({ wall, anchors, wallZ, y }: { wall: WallMaterialId; anchors: Vec3[]; wallZ: number; y: number }) {
  const { edge } = usePalette();
  const [first, last] = [anchors[0]!, anchors.at(-1)!];
  if (anchors.length < 2) return null;
  const line = (width: number, height: number, color: string) => (
    <>
      <planeGeometry args={[width, height]} />
      <meshBasicMaterial color={color} toneMapped={false} />
    </>
  );
  const gaps = anchors.slice(1).map((anchor, i) => ({ x: (anchor[0] + anchors[i]![0]) / 2, mm: Math.round((anchor[0] - anchors[i]![0]) * 1e6) / 1e3 }));
  const isTight = gaps.map(({ mm }) => groupOf(wall, mm).groupFactor < 1);
  const color = isTight.includes(true) ? TIGHT : edge;
  return (
    <group name="anchor-sizes" position={[0, 0, wallZ + 0.0012]}>
      <mesh position={[(first[0] + last[0]) / 2, y, 0]} raycast={NEVER}>
        {line(last[0] - first[0], LINE_M, color)}
      </mesh>
      {anchors.map(([x, from], i) => (
        <group key={i} name="anchor-mark">
          <mesh position={[x, (from + y + 0.012) / 2, 0]} raycast={NEVER}>
            {line(LINE_M, y + 0.012 - from, color)}
          </mesh>
          <mesh position={[x, y, 0.0002]} rotation={[0, 0, -Math.PI / 4]} raycast={NEVER}>
            {line(LINE_M * 2, 0.022, color)}
          </mesh>
        </group>
      ))}
      {gaps.map(({ x, mm }, i) => (
        <group key={i} position={[x, y, 0]}>
          <Measure text={String(Math.floor(mm))} tight={isTight[i]!} />
        </group>
      ))}
    </group>
  );
}

/** A torn edge around a hole: `radius` in meters, the wall sags a little under the screw. */
function tornShape(radius: number, seed: number, rough: number): Shape {
  const corners = 26;
  const shape = new Shape();
  for (let i = 0; i <= corners; i++) {
    const k = i % corners;
    const angle = (k / corners) * Math.PI * 2;
    const r = radius * (1 - rough / 2 + rough * noise(k, seed + 1)) * (Math.sin(angle) > 0 ? 1.18 : 1);
    if (i === 0) shape.moveTo(Math.cos(angle) * r, Math.sin(angle) * r);
    else shape.lineTo(Math.cos(angle) * r, Math.sin(angle) * r);
  }
  return shape;
}

export const FLAKES = 26;
const FALL_G = 9.81;
/** Where a bit of plaster is, `s` seconds after the anchor came out: from the hole, down to the floor. */
export function flakeAt(i: number, s: number, [x, y, z]: Vec3, seed: number): Vector3 {
  const [side, out, up] = [(noise(i, seed + 11) - 0.5) * 1.1, 0.25 + 0.9 * noise(i, seed + 12), (noise(i, seed + 13) - 0.3) * 1.3];
  const lands = (up + Math.sqrt(up * up + 2 * FALL_G * y)) / FALL_G;
  const t = Math.min(s, lands);
  return new Vector3(x + side * t, Math.max(0.002, y + up * t - (FALL_G * t * t) / 2), z + 0.01 + out * t);
}

/** The hole of an anchor that was torn out: the card peels, the gypsum shows, and bits of it fall. */
function Crater({ at, seed }: { at: Vec3; seed: number }) {
  const made = useMemo(
    () => ({
      card: new ShapeGeometry(tornShape(0.036, seed * 7, 0.55)),
      gypsum: new ShapeGeometry(tornShape(0.027, seed * 7 + 3, 0.5)),
      hole: new CircleGeometry(0.0125, 24),
      flake: new TetrahedronGeometry(0.0052),
    }),
    [seed],
  );
  const looks = useMemo(
    () => ({
      card: new MeshStandardMaterial({ color: '#BFA57A', roughness: 1 }),
      gypsum: new MeshStandardMaterial({ color: '#FBFAF6', roughness: 1 }),
      hole: new MeshStandardMaterial({ color: '#23211E', roughness: 1 }),
      flake: new MeshStandardMaterial({ color: '#F1EEE6', roughness: 1 }),
    }),
    [],
  );
  useEffect(() => () => Object.values(made).forEach((one) => one.dispose()), [made]);
  useEffect(() => () => Object.values(looks).forEach((one) => one.dispose()), [looks]);
  const flakes = useRef<InstancedMesh>(null);
  const elapsed = useRef(0);
  const work = useMemo(() => ({ matrix: new Matrix4(), turn: new Quaternion(), axis: new Vector3(), size: new Vector3() }), []);
  useFrame((_, deltaS) => {
    // They fall while the piece does, which asks for the frames.
    elapsed.current += Math.min(deltaS, 0.05);
    for (let i = 0; i < FLAKES; i++) {
      work.axis.set(noise(i, 21) - 0.5, noise(i, 22) - 0.5, noise(i, 23) - 0.5).normalize();
      work.turn.setFromAxisAngle(work.axis, 14 * Math.min(elapsed.current, 0.6) * noise(i, 24));
      flakes.current?.setMatrixAt(i, work.matrix.compose(flakeAt(i, elapsed.current, at, seed), work.turn, work.size.setScalar(0.5 + 1.3 * noise(i, 25))));
    }
    if (flakes.current) flakes.current.instanceMatrix.needsUpdate = true;
  });
  return (
    <>
      <group name="crater" position={at}>
        <mesh position={[0, 0, 0.0008]} geometry={made.card} material={looks.card} receiveShadow raycast={NEVER} />
        <mesh position={[0, 0, 0.0014]} geometry={made.gypsum} material={looks.gypsum} receiveShadow raycast={NEVER} />
        <mesh position={[0, 0.002, 0.002]} geometry={made.hole} material={looks.hole} raycast={NEVER} />
      </group>
      <instancedMesh ref={flakes} name="flakes" args={[made.flake, looks.flake, FLAKES]} castShadow frustumCulled={false} raycast={NEVER} />
    </>
  );
}
