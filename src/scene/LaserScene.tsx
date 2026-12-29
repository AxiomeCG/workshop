/** Laser bed and Engrave & cut: a sheet on the honeycomb at full size, and the head that burns, then cuts, every panel out of it. */

import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import {
  AdditiveBlending, CanvasTexture, DataTexture, RepeatWrapping, SRGBColorSpace,
  type BufferGeometry, type Group, type Mesh, type MeshBasicMaterial, type PointLight,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { LaserSpec, MachineId, Manifest } from '../model/assemblySchema';
import { CUT_SHARE, headAt, MACHINES, panelLoops, progressAt, toolPath, type Point, type Stroke } from '../model/laserCutting';
import { ribbonGeometry, slabOf } from '../model/laserPanel';
import { easeInOutCubic } from '../model/stepAnimation';
import { BURN, OVER_FACE_M } from './Engraved';
import { createPartMaterial } from './partMaterial';

const MM = 0.001;
const noHit = () => null;
/** The honeycomb is this high, and its frame this wide around it. */
const BED_M = 0.022;
const FRAME_MM = 22;
export const BED_TOP_M = BED_M;
/** What is left of the sheet around the panels. */
const SHEET_MARGIN_MM = 4;
/** The sheet comes down on the bed. */
const LAND = { fromM: 0.09, inS: 0.9 };
/** How often the panel hears of the progress. */
const TELL_EVERY_S = 0.1;
/** The lines of the file, as they are seen on the sheet. */
export const LINE_COLORS = { cut: '#E10600', score: '#2563EB', raster: '#111827' } as const;
/** The nozzle stands this far over the sheet: higher than a real one, or the head would hide the beam. */
const FOCUS_M = 0.024;

type Props = {
  manifest: Manifest;
  /** False: the sheet is only laid on the bed. */
  cutting: boolean;
  clock: RefObject<number>;
  machine: MachineId;
  /** From 0 to 1. */
  onProgress: (progress: number) => void;
};

/** Everything in here has the far left corner of the bed at its origin: x to the right, z to the front, as in the file. */
export function LaserScene({ manifest, cutting, clock, machine, onProgress }: Props) {
  const spec = manifest.laserSpec!;
  const [width, depth] = spec.bedMm;
  const landing = useRef<Group>(null);
  useFrame(() => {
    if (landing.current) landing.current.position.y = BED_TOP_M + (cutting ? 0 : LAND.fromM * (1 - easeInOutCubic(clock.current / LAND.inS)));
  });
  return (
    <group name="laser">
      <LaserBed spec={spec} machine={machine} />
      <group position={[(-width / 2) * MM, 0, (-depth / 2) * MM]}>
        <group ref={landing} position={[0, BED_TOP_M, 0]}>
          {spec.paths.length > 0 && <Sheet manifest={manifest} cutting={cutting} clock={clock} />}
        </group>
        {cutting && <Machine spec={spec} machine={machine} clock={clock} onProgress={onProgress} />}
      </group>
    </group>
  );
}

const LOOKS: Record<MachineId, { frame: string; ink: string; body: string; line: string }> = {
  'xtool-s1': { frame: '#B9BEC6', ink: '#14171D', body: '#262A32', line: '#E10600' },
  glowforge: { frame: '#ECEEF1', ink: '#2A2F3A', body: '#F1F2F4', line: '#1F9FB5' },
};

/** The aluminium frame from above: a line every 10 mm, numbers every 50, and the machine. */
function frameTexture({ bedMm: [width, depth] }: LaserSpec, machine: MachineId): CanvasTexture {
  const { frame, ink } = LOOKS[machine];
  const canvas = document.createElement('canvas');
  const scale = 5;
  canvas.width = (width + 2 * FRAME_MM) * scale;
  canvas.height = (depth + 2 * FRAME_MM) * scale;
  const context = canvas.getContext('2d');
  // Without a canvas there is nothing to read, and the bed is still there.
  if (context) {
    context.scale(scale, scale);
    context.fillStyle = frame;
    context.fillRect(0, 0, width + 2 * FRAME_MM, depth + 2 * FRAME_MM);
    context.translate(FRAME_MM, FRAME_MM);
    context.strokeStyle = ink;
    context.fillStyle = ink;
    context.font = '500 6px "JetBrains Mono", monospace';
    context.textBaseline = 'middle';
    const tick = (at: number) => (at % 50 === 0 ? 7 : at % 10 === 0 ? 4.5 : 2.5);
    context.lineWidth = 0.35;
    context.beginPath();
    for (let x = 0; x <= width; x += 5) {
      for (const [y, way] of [[0, -1], [depth, 1]] as const) (context.moveTo(x, y + way), context.lineTo(x, y + way * (1 + tick(x))));
    }
    for (let y = 0; y <= depth; y += 5) {
      for (const [x, way] of [[0, -1], [width, 1]] as const) (context.moveTo(x + way, y), context.lineTo(x + way * (1 + tick(y)), y));
    }
    context.stroke();
    context.textAlign = 'center';
    for (let x = 0; x <= width; x += 50) context.fillText(String(x), x, depth + 13.5);
    context.textAlign = 'right';
    for (let y = 50; y <= depth; y += 50) context.fillText(String(y), -9.5, y);
    context.textAlign = 'left';
    context.font = '600 9px "Barlow Condensed", sans-serif';
    context.fillText(`${MACHINES[machine].label.toUpperCase()}  ·  ${width} × ${depth} MM`, 0, -13.5);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

const CELL_MM = 5;
/** One repeat of the honeycomb: thin aluminium walls over a dark tray. */
function honeycombTexture([width, depth]: LaserSpec['bedMm']): CanvasTexture {
  const canvas = document.createElement('canvas');
  const [w, h] = [3 * CELL_MM, Math.sqrt(3) * CELL_MM];
  canvas.width = 192;
  canvas.height = Math.round((192 * h) / w);
  const context = canvas.getContext('2d');
  if (context) {
    context.scale(canvas.width / w, canvas.height / h);
    context.fillStyle = '#14171C';
    context.fillRect(0, 0, w, h);
    context.lineCap = 'round';
    for (const [color, line] of [['#4A505A', 0.95], ['#9BA2AD', 0.42]] as const) {
      context.strokeStyle = color;
      context.lineWidth = line;
      context.beginPath();
      const s = CELL_MM;
      for (const [x, y] of [[0, 0], [1.5 * s, h / 2], [1.5 * s, -h / 2], [0, h], [3 * s, 0], [3 * s, h]] as const) {
        for (let k = 0; k < 6; k++) {
          const [a, b] = [(k * Math.PI) / 3, ((k + 1) * Math.PI) / 3];
          context.moveTo(x + s * Math.cos(a), y + s * Math.sin(a));
          context.lineTo(x + s * Math.cos(b), y + s * Math.sin(b));
        }
      }
      context.stroke();
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(width / w, depth / h);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 16;
  return texture;
}

function LaserBed({ spec, machine }: { spec: LaserSpec; machine: MachineId }) {
  const frame = useMemo(() => frameTexture(spec, machine), [spec, machine]);
  const honeycomb = useMemo(() => honeycombTexture(spec.bedMm), [spec]);
  useEffect(() => () => frame.dispose(), [frame]);
  useEffect(() => () => honeycomb.dispose(), [honeycomb]);
  const [width, depth] = spec.bedMm.map((side) => side * MM) as [number, number];
  const around = 2 * FRAME_MM * MM;
  return (
    <group name="laser-bed">
      <mesh position={[0, BED_M / 2 - 0.0004, 0]} castShadow receiveShadow raycast={noHit}>
        <boxGeometry args={[width + around, BED_M - 0.0008, depth + around]} />
        <meshStandardMaterial color={LOOKS[machine].frame} roughness={0.42} metalness={0.35} />
      </mesh>
      <mesh position={[0, BED_M - 0.0006, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow raycast={noHit}>
        <planeGeometry args={[width + around, depth + around]} />
        <meshStandardMaterial key={machine} map={frame} roughness={0.5} metalness={0.15} />
      </mesh>
      <mesh name="honeycomb" position={[0, BED_M - 0.0002, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow raycast={noHit}>
        <planeGeometry args={[width, depth]} />
        <meshStandardMaterial map={honeycomb} roughness={0.55} metalness={0.25} />
      </mesh>
    </group>
  );
}

/** The sheet around the panels, no larger than the bed. */
function sheetBox({ bedMm, paths }: LaserSpec): { x0: number; y0: number; x1: number; y1: number } {
  return {
    x0: Math.max(0, Math.min(...paths.map(({ xMm }) => xMm)) - SHEET_MARGIN_MM),
    y0: Math.max(0, Math.min(...paths.map(({ yMm }) => yMm)) - SHEET_MARGIN_MM),
    x1: Math.min(bedMm[0], Math.max(...paths.map(({ xMm, wMm }) => xMm + wMm)) + SHEET_MARGIN_MM),
    y1: Math.min(bedMm[1], Math.max(...paths.map(({ yMm, hMm }) => yMm + hMm)) + SHEET_MARGIN_MM),
  };
}

/** The sheet in the pieces it will be cut into, on one grain, and its lines. The honeycomb is at 0. */
function Sheet({ manifest, cutting, clock }: Pick<Props, 'manifest' | 'cutting' | 'clock'>) {
  const spec = manifest.laserSpec!;
  const path = useMemo(() => toolPath(spec), [spec]);
  const pieces = useMemo(() => {
    const thick = spec.thicknessMm;
    const { x0, y0, x1, y1 } = sheetBox(spec);
    const outlines = spec.paths.map((layout) => panelLoops(layout).map((loop) => loop.map(([x, y]): Point => [x + layout.xMm, y + layout.yMm])));
    const corners: Point[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const up = (geometry: BufferGeometry) => geometry.translate(0, thick * MM, 0);
    const whole = up(slabOf(corners, [], thick));
    const waste = [slabOf(corners, outlines.map(([outside]) => outside!), thick), ...outlines.flatMap(([, ...holes]) => holes.map((hole) => slabOf([...hole].reverse(), [], thick)))];
    const left = up(mergeGeometries(waste)!);
    for (const one of waste) one.dispose();
    const panels = outlines.map(([outside, ...holes]) => up(slabOf(outside!, holes, thick)));
    const material = manifest.materials[manifest.parts.find(({ id }) => id === spec.paths[0]!.partId)!.materialId]!;
    // The grain is the one of the whole sheet, so that the seams only show once they are cut.
    const [wood, wasteWood] = [createPartMaterial(material, whole), createPartMaterial(material, whole)];
    whole.dispose();
    wasteWood.transparent = true;
    return { left, panels, wood, wasteWood, dispose: () => [left, ...panels, wood, wasteWood].forEach((one) => one.dispose()) };
  }, [manifest, spec]);
  useEffect(() => () => pieces.dispose(), [pieces]);

  const lines = useMemo(() => {
    const over = (strokes: readonly Stroke[], widthMm: number, level: number) => ribbonGeometry(strokes, widthMm).translate(0, spec.thicknessMm * MM + OVER_FACE_M * level, 0);
    const rasters = spec.paths.flatMap(({ xMm, yMm, engravings = [] }) =>
      engravings.filter(({ kind }) => kind === 'rect').flatMap(({ linesMm }) => linesMm.map(([[ax, ay], [bx, by]]) => ({ from: [xMm + ax, yMm + (ay + by) / 2] as Point, to: [xMm + bx, yMm + (ay + by) / 2] as Point, tall: Math.abs(by - ay) }))),
    );
    const scores = spec.paths.flatMap(({ xMm, yMm, engravings = [] }) =>
      engravings.filter(({ kind }) => kind !== 'rect').flatMap(({ linesMm }) => linesMm.map(([[ax, ay], [bx, by]]) => ({ from: [xMm + ax, yMm + ay] as Point, to: [xMm + bx, yMm + by] as Point }))),
    );
    const plan = (strokes: { from: Point; to: Point }[], widthMm: number) => ribbonGeometry(strokes, widthMm).translate(0, spec.thicknessMm * MM + OVER_FACE_M, 0);
    // An area that is burnt is a rectangle: a ribbon as wide as it is tall, without what a ribbon adds at its ends.
    const raster = rasters.map(({ from, to, tall }) => plan([{ from: [Math.min(from[0], to[0]) + tall / 2, from[1]], to: [Math.max(from[0], to[0]) - tall / 2, to[1]] }], tall));
    const areas = raster.length > 0 ? mergeGeometries(raster)! : null;
    for (const one of raster) one.dispose();
    const made = { burnt: over(path.engrave, BURN.widthMm, 2), cut: over(path.cut, 0.7, 2), kerf: over(path.cut, 0.5, 1.5), score: plan(scores, 0.55), outline: plan(path.cut, 0.7), areas };
    return { ...made, dispose: () => Object.values(made).forEach((one) => one?.dispose()) };
  }, [spec, path]);
  useEffect(() => () => lines.dispose(), [lines]);

  const waste = useRef<Mesh>(null);
  const glow = useRef<MeshBasicMaterial>(null);
  useFrame(() => {
    const progress = cutting ? progressAt(clock.current) : 0;
    const { engraved, cut } = headAt(path, progress);
    lines.burnt.setDrawRange(0, cutting ? engraved * 6 : 0);
    for (const line of [lines.cut, lines.kerf]) line.setDrawRange(0, cutting ? cut * 6 : 0);
    // Once all is cut, the rest of the sheet goes away, and the lines cool down.
    const over = easeInOutCubic((progress - CUT_SHARE) / (1 - CUT_SHARE));
    pieces.wasteWood.opacity = 1 - over;
    if (waste.current) waste.current.visible = over < 1;
    if (glow.current) glow.current.opacity = 1 - over;
  });

  return (
    <group name="sheet">
      <mesh ref={waste} name="waste" geometry={pieces.left} material={pieces.wasteWood} castShadow receiveShadow raycast={noHit} />
      {pieces.panels.map((geometry, i) => (
        <mesh key={spec.paths[i]!.partId} name={`panel-${spec.paths[i]!.partId}`} geometry={geometry} material={pieces.wood} castShadow receiveShadow raycast={noHit} />
      ))}
      {cutting ? (
        <>
          <Line name="burnt" geometry={lines.burnt} color={BURN.color} />
          <Line name="kerf" geometry={lines.kerf} color="#2B1608" />
          <mesh name="cut" geometry={lines.cut} raycast={noHit}>
            <meshBasicMaterial ref={glow} color={LINE_COLORS.cut} transparent toneMapped={false} />
          </mesh>
        </>
      ) : (
        <>
          {lines.areas && <Line name="plan-raster" geometry={lines.areas} color={LINE_COLORS.raster} />}
          <Line name="plan-score" geometry={lines.score} color={LINE_COLORS.score} />
          <Line name="plan-cut" geometry={lines.outline} color={LINE_COLORS.cut} />
        </>
      )}
    </group>
  );
}

function Line({ name, geometry, color }: { name: string; geometry: BufferGeometry; color: string }) {
  return (
    <mesh name={name} geometry={geometry} raycast={noHit}>
      <meshBasicMaterial color={color} toneMapped={false} />
    </mesh>
  );
}

/** A soft round spot. */
function spotTexture(): DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const r = Math.hypot((i % size) - size / 2 + 0.5, Math.floor(i / size) - size / 2 + 0.5) / (size / 2);
    data.set([255, 255, 255, 255 * Math.max(0, 1 - r) ** 2.4], i * 4);
  }
  const texture = new DataTexture(data, size, size);
  texture.needsUpdate = true;
  return texture;
}

/** The gantry over the bed: its beam goes to the front and back, the head runs along it, and the laser comes down from the head. */
function Machine({ spec, machine, clock, onProgress }: Pick<Props, 'machine' | 'clock' | 'onProgress'> & { spec: LaserSpec }) {
  const path = useMemo(() => toolPath(spec), [spec]);
  const spot = useMemo(spotTexture, []);
  useEffect(() => () => spot.dispose(), [spot]);
  const beam = useRef<Group>(null);
  const bridge = useRef<Group>(null);
  const head = useRef<Group>(null);
  const light = useRef<PointLight>(null);
  const told = useRef({ progress: -1, atS: -1 });
  const { frame, body, line } = LOOKS[machine];
  const [width, depth] = spec.bedMm.map((side) => side * MM) as [number, number];
  const face = BED_TOP_M + spec.thicknessMm * MM;

  useFrame(() => {
    const progress = progressAt(clock.current);
    const at = headAt(path, progress);
    // Once done, the head goes back to its corner.
    const home = easeInOutCubic((progress - CUT_SHARE) / (1 - CUT_SHARE));
    const [x, z] = [at.x * MM * (1 - home), at.y * MM * (1 - home)];
    bridge.current?.position.setZ(z);
    head.current?.position.set(x, face, z);
    if (beam.current) beam.current.visible = at.beam;
    if (light.current) light.current.intensity = at.beam ? 0.05 : 0;
    const state = told.current;
    if (progress !== state.progress && (clock.current < state.atS || clock.current - state.atS >= TELL_EVERY_S || progress >= 1)) {
      told.current = { progress, atS: clock.current };
      onProgress(progress);
    }
  });

  const RAIL_Y = face + 0.056;
  const side = 0.012 + FRAME_MM * MM;
  const steel = <meshStandardMaterial color="#8D949F" roughness={0.35} metalness={0.6} />;
  return (
    <group name="gantry">
      {[-side + 0.008, width + side - 0.008].map((x) => (
        <mesh key={x} position={[x, RAIL_Y - 0.017, depth / 2]} castShadow raycast={noHit}>
          <boxGeometry args={[0.012, 0.012, depth + 0.06]} />
          {steel}
        </mesh>
      ))}
      <group ref={bridge} name="bridge">
        <mesh position={[width / 2, RAIL_Y, -0.03]} castShadow raycast={noHit}>
          <boxGeometry args={[width + 2 * side, 0.014, 0.014]} />
          <meshStandardMaterial color={frame} roughness={0.4} metalness={0.4} />
        </mesh>
        <mesh position={[width / 2, RAIL_Y, -0.0226]} raycast={noHit}>
          <boxGeometry args={[width + 2 * side - 0.03, 0.003, 0.001]} />
          {steel}
        </mesh>
        {[-side + 0.008, width + side - 0.008].map((x) => (
          <mesh key={x} position={[x, RAIL_Y, -0.03]} castShadow raycast={noHit}>
            <boxGeometry args={[0.02, 0.022, 0.034]} />
            <meshStandardMaterial color={body} roughness={0.5} />
          </mesh>
        ))}
      </group>
      <group ref={head} name="laser-head">
        <mesh position={[0, 0.061, -0.004]} castShadow raycast={noHit}>
          <boxGeometry args={[0.028, 0.04, 0.03]} />
          <meshStandardMaterial color={body} roughness={0.45} metalness={0.1} />
        </mesh>
        <mesh position={[0, 0.0455, -0.004]} raycast={noHit}>
          <boxGeometry args={[0.0284, 0.0022, 0.0304]} />
          <meshBasicMaterial color={line} toneMapped={false} />
        </mesh>
        <mesh position={[0, FOCUS_M + 0.0085, 0]} castShadow raycast={noHit}>
          <cylinderGeometry args={[0.0075, 0.003, 0.017, 32]} />
          <meshStandardMaterial color="#C2C8D0" roughness={0.3} metalness={0.8} />
        </mesh>
        <group ref={beam} name="beam">
          <mesh position={[0, FOCUS_M / 2, 0]} raycast={noHit} renderOrder={6}>
            <cylinderGeometry args={[0.0011, 0.0004, FOCUS_M, 16]} />
            <meshBasicMaterial color="#FF2A1A" transparent opacity={0.95} toneMapped={false} />
          </mesh>
          <mesh position={[0, FOCUS_M / 2, 0]} raycast={noHit} renderOrder={6}>
            <cylinderGeometry args={[0.0026, 0.0012, FOCUS_M, 16, 1, true]} />
            <meshBasicMaterial color="#FF2A1A" transparent opacity={0.35} depthWrite={false} toneMapped={false} />
          </mesh>
          <mesh name="spot" position={[0, OVER_FACE_M * 4, 0]} rotation={[-Math.PI / 2, 0, 0]} raycast={noHit} renderOrder={7}>
            <planeGeometry args={[0.034, 0.034]} />
            <meshBasicMaterial map={spot} color="#FF3B1F" transparent depthWrite={false} toneMapped={false} />
          </mesh>
          <mesh position={[0, OVER_FACE_M * 5, 0]} rotation={[-Math.PI / 2, 0, 0]} raycast={noHit} renderOrder={8}>
            <planeGeometry args={[0.008, 0.008]} />
            <meshBasicMaterial map={spot} color="#FFF3D6" transparent blending={AdditiveBlending} depthWrite={false} toneMapped={false} />
          </mesh>
        </group>
        <pointLight ref={light} position={[0, 0.006, 0]} color="#FF4A24" distance={0.12} decay={2} intensity={0} />
      </group>
    </group>
  );
}
