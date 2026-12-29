/** Print bed and Print layers: the plate of the printer at full size, and the part that grows on it under the nozzle. */

import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { BufferAttribute, BufferGeometry, CanvasTexture, Color, DynamicDrawUsage, Plane, SRGBColorSpace, Vector3, type Group, type MeshStandardMaterial } from 'three';
import { printedParts, type Material, type Part, type PrinterId } from '../model/assemblySchema';
import type { Assembly } from '../model/loadAssembly';
import { layerAt, layerCount, PRINTERS, sliceAt } from '../model/printing';
import { easeInOutCubic } from '../model/stepAnimation';
import { usePalette } from './palette';
import { createPartMaterial, opacityOf } from './partMaterial';
import { PartMesh } from './PartMesh';

const MM = 0.001;
const noHit = () => null;
const BED_M = 0.01;
const SHEET_M = 0.0016;
export const PLATE_TOP_M = BED_M + SHEET_M;
const PARTS_GAP_M = 0.012;
/** The part comes down on the plate. */
const LAND = { fromM: 0.07, inS: 0.9 };
/** How often the panel hears of the layers: it does not have to draw each of the 490. */
const TELL_EVERY_S = 0.1;
const TURNS_RADIANS_PER_S = 5.5;

type Props = {
  assembly: Assembly;
  /** False: the part is only laid on the plate. */
  printing: boolean;
  clock: RefObject<number>;
  printer: PrinterId;
  onLayer: (layer: number) => void;
};

type OnPlate = { part: Part; geometry: BufferGeometry; /** From its assembled place to its own on the plate. */ shift: Vector3 };

/** Side by side in the middle of the plate, each on its underside. */
function layOut({ manifest, geometries }: Assembly): OnPlate[] {
  const parts = printedParts(manifest).map((part) => {
    const geometry = geometries.get(part.id)!;
    geometry.computeBoundingBox();
    return { part, geometry, box: geometry.boundingBox! };
  });
  const width = parts.reduce((sum, { box }) => sum + box.max.x - box.min.x, PARTS_GAP_M * (parts.length - 1));
  let x = -width / 2;
  return parts.map(({ part, geometry, box }) => {
    const shift = new Vector3(x - box.min.x, PLATE_TOP_M - box.min.y, -(box.min.z + box.max.z) / 2);
    x += box.max.x - box.min.x + PARTS_GAP_M;
    return { part, geometry, shift };
  });
}

export function PrintScene({ assembly, printing, clock, printer, onLayer }: Props) {
  const { manifest } = assembly;
  const parts = useMemo(() => layOut(assembly), [assembly]);
  const landing = useRef<Group>(null);
  useFrame(() => {
    if (landing.current) landing.current.position.y = printing ? 0 : LAND.fromM * (1 - easeInOutCubic(clock.current / LAND.inS));
  });
  return (
    <group name="printer">
      <PrintPlate printer={printer} />
      {printing ? (
        <Layers assembly={assembly} parts={parts} clock={clock} printer={printer} onLayer={onLayer} />
      ) : (
        <group ref={landing}>
          {parts.map(({ part, geometry, shift }) => (
            <group key={part.id} position={shift}>
              <PartMesh partId={part.id} geometry={geometry} material={manifest.materials[part.materialId]!} />
            </group>
          ))}
        </group>
      )}
    </group>
  );
}

const SHEET = { color: '#3A3F49', line: 'rgba(255,255,255,0.13)', strong: 'rgba(255,255,255,0.34)', ink: '#E9ECF1', red: '#E10600' };
const PIXELS_PER_MM = 6;

/** The steel sheet, seen from above: rough, with a line every 10 mm, a stronger one every 50, and its size. */
function sheetTexture(printer: PrinterId): CanvasTexture {
  const { label, widthMm, depthMm } = PRINTERS[printer];
  const canvas = document.createElement('canvas');
  canvas.width = widthMm * PIXELS_PER_MM;
  canvas.height = depthMm * PIXELS_PER_MM;
  const context = canvas.getContext('2d');
  // Without a canvas there is nothing to read, and the plate is still there.
  if (context) {
    context.scale(PIXELS_PER_MM, PIXELS_PER_MM);
    context.fillStyle = SHEET.color;
    context.fillRect(0, 0, widthMm, depthMm);
    // The grain of the powder. The same each time.
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 26000; i++) {
      context.fillStyle = random() > 0.5 ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.11)';
      context.fillRect(random() * widthMm, random() * depthMm, 0.5, 0.5);
    }
    // From the middle: a part stands on a crossing.
    const lines = (length: number, draw: (at: number) => void) => {
      for (let step = -Math.floor(length / 20); step <= Math.floor(length / 20); step++) {
        context.strokeStyle = step % 5 === 0 ? SHEET.strong : SHEET.line;
        context.lineWidth = step % 5 === 0 ? 0.35 : 0.22;
        context.beginPath();
        draw(length / 2 + step * 10);
        context.stroke();
      }
    };
    lines(widthMm, (x) => (context.moveTo(x, 0), context.lineTo(x, depthMm)));
    lines(depthMm, (y) => (context.moveTo(0, y), context.lineTo(widthMm, y)));
    context.fillStyle = SHEET.ink;
    context.font = '500 4.2px "JetBrains Mono", monospace';
    context.textBaseline = 'middle';
    context.textAlign = 'center';
    for (let step = -2; step <= 2; step++) {
      if (step !== 0) context.fillText(String(step * 50), widthMm / 2 + step * 50, depthMm - 4.5);
    }
    context.textAlign = 'left';
    for (let step = -2; step <= 2; step++) {
      if (step !== 0 && Math.abs(step * 50) < depthMm / 2 - 6) context.fillText(String(-step * 50), 3, depthMm / 2 + step * 50 - 3.5);
    }
    context.font = '600 7px "Barlow Condensed", sans-serif';
    context.fillText(label.toUpperCase(), 8, 11);
    context.textAlign = 'right';
    context.font = '500 4.6px "JetBrains Mono", monospace';
    context.fillText(`${widthMm} × ${depthMm} mm`, widthMm - 8, 11);
    // The corner the printer counts from.
    context.strokeStyle = SHEET.red;
    context.lineWidth = 0.9;
    context.beginPath();
    context.moveTo(4, depthMm - 22);
    context.lineTo(4, depthMm - 1.5);
    context.lineTo(24, depthMm - 1.5);
    context.stroke();
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function PrintPlate({ printer }: { printer: PrinterId }) {
  const { room } = usePalette();
  const texture = useMemo(() => sheetTexture(printer), [printer]);
  useEffect(() => () => texture.dispose(), [texture]);
  const [width, depth] = [PRINTERS[printer].widthMm * MM, PRINTERS[printer].depthMm * MM];
  return (
    <group name="print-plate">
      <mesh position={[0, BED_M / 2, 0]} castShadow receiveShadow raycast={noHit}>
        <boxGeometry args={[width + 0.006, BED_M, depth + 0.006]} />
        <meshStandardMaterial color={room.trim} roughness={0.55} metalness={0.2} />
      </mesh>
      <mesh position={[0, BED_M + SHEET_M / 2 - 0.0002, 0]} castShadow raycast={noHit}>
        <boxGeometry args={[width, SHEET_M - 0.0002, depth]} />
        <meshStandardMaterial color={SHEET.color} roughness={0.8} />
      </mesh>
      {/* The tab to bend it by. */}
      <mesh position={[0, BED_M + SHEET_M / 2 - 0.0002, depth / 2 + 0.006]} castShadow raycast={noHit}>
        <boxGeometry args={[0.06, SHEET_M - 0.0002, 0.012]} />
        <meshStandardMaterial color={SHEET.color} roughness={0.8} />
      </mesh>
      <mesh name="sheet" position={[0, PLATE_TOP_M - 0.0001, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow raycast={noHit}>
        <planeGeometry args={[width, depth]} />
        <meshStandardMaterial key={printer} map={texture} roughness={0.86} />
      </mesh>
    </group>
  );
}

/** Room for the outline of one layer. */
const MOST_POINTS = 8192;

function Layers({ assembly, parts, clock, printer, onLayer }: Omit<Props, 'printing'> & { parts: OnPlate[] }) {
  const { accent } = usePalette();
  const { manifest } = assembly;
  const spec = manifest.printSpec!;
  const tallM = Math.max(...parts.map(({ geometry }) => geometry.boundingBox!.max.y - geometry.boundingBox!.min.y));
  const total = layerCount(tallM * 1000, spec);
  /** Keeps what is under it. In the frame of the world, where the plate does not move. */
  const plane = useMemo(() => new Plane(new Vector3(0, -1, 0), 0), []);
  const outline = useMemo(() => {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(MOST_POINTS * 3), 3).setUsage(DynamicDrawUsage));
    return geometry;
  }, []);
  useEffect(() => () => outline.dispose(), [outline]);
  const head = useRef<Group>(null);
  const rail = useRef<Group>(null);
  const shown = useRef({ layer: -1, toldS: -1, told: -1, points: 0 });

  useFrame(() => {
    const layer = layerAt(clock.current, total);
    const state = shown.current;
    // The top of a finished part is not cut.
    const heightM = layer * spec.layerHeightMm * MM;
    plane.constant = PLATE_TOP_M + (layer >= total ? tallM + 0.001 : heightM);
    if (layer !== state.layer) {
      state.layer = layer;
      const position = outline.getAttribute('position') as BufferAttribute;
      state.points = 0;
      for (const { geometry, shift } of parts) {
        // In the middle of the layer that was just laid.
        const points = sliceAt(geometry, geometry.boundingBox!.min.y + Math.max(0.2, layer - 0.5) * spec.layerHeightMm * MM);
        for (let i = 0; i < points.length && state.points < MOST_POINTS; i += 3) {
          position.setXYZ(state.points++, points[i]! + shift.x, PLATE_TOP_M + heightM + 0.0001, points[i + 2]! + shift.z);
        }
      }
      position.needsUpdate = true;
      outline.setDrawRange(0, layer >= total ? 0 : state.points);
    }
    if (head.current && rail.current) {
      const at = nozzleAt(outline.getAttribute('position') as BufferAttribute, state.points, clock.current * TURNS_RADIANS_PER_S);
      // Once done, the head goes up and leaves the part.
      const away = layer >= total ? 0.03 : 0;
      head.current.position.set(at.x, PLATE_TOP_M + heightM + 0.0002 + away, at.z);
      rail.current.position.set(0, head.current.position.y + 0.036, at.z - 0.022);
    }
    if (layer !== state.told && (clock.current < state.toldS || clock.current - state.toldS >= TELL_EVERY_S || layer >= total)) {
      state.told = layer;
      state.toldS = clock.current;
      onLayer(layer);
    }
  });

  return (
    <>
      {parts.map(({ part, geometry, shift }) => (
        <group key={part.id} position={shift}>
          <Growing geometry={geometry} material={manifest.materials[part.materialId]!} plane={plane} />
        </group>
      ))}
      <lineSegments name="layer" geometry={outline} frustumCulled={false} raycast={noHit} renderOrder={4}>
        <lineBasicMaterial color={accent} toneMapped={false} />
      </lineSegments>
      <group ref={head} name="nozzle">
        <PrintHead />
      </group>
      <group ref={rail} name="rail">
        <mesh castShadow raycast={noHit}>
          <boxGeometry args={[PRINTERS[printer].widthMm * MM + 0.06, 0.012, 0.012]} />
          <meshStandardMaterial color="#8D949F" roughness={0.35} metalness={0.6} />
        </mesh>
      </group>
    </>
  );
}

/** The point of the outline in this direction from its middle: once around the outside, then once around the bore. */
function nozzleAt(points: BufferAttribute, count: number, turned: number): { x: number; z: number } {
  let [x, z] = [0, 0];
  for (let i = 0; i < count; i++) {
    x += points.getX(i) / count;
    z += points.getZ(i) / count;
  }
  const middle = { x, z };
  let mean = 0;
  for (let i = 0; i < count; i++) mean += Math.hypot(points.getX(i) - x, points.getZ(i) - z) / count;
  const outside = Math.floor(turned / (Math.PI * 2)) % 2 === 0;
  let best = Infinity;
  let found = middle;
  for (let i = 0; i < count; i++) {
    const [dx, dz] = [points.getX(i) - x, points.getZ(i) - z];
    const gap = 1 - Math.cos(Math.atan2(dz, dx) - turned) + (Math.hypot(dx, dz) >= mean === outside ? 0 : 0.05);
    if (gap < best) {
      best = gap;
      found = { x: points.getX(i), z: points.getZ(i) };
    }
  }
  return found;
}

/** The part up to the last layer. Its faces go first and hide what is behind; what is still seen of the inside is the fresh layer. */
function Growing({ geometry, material, plane }: { geometry: BufferGeometry; material: Material; plane: Plane }) {
  const planes = useMemo(() => [plane], [plane]);
  const skin = useMemo((): MeshStandardMaterial => {
    const made = createPartMaterial(material, geometry);
    made.opacity = Math.min(1, opacityOf(material) + 0.3);
    made.transparent = made.opacity < 1;
    made.clippingPlanes = planes;
    made.clipShadows = true;
    return made;
  }, [material, geometry, planes]);
  useEffect(() => () => skin.dispose(), [skin]);
  const fresh = useMemo(() => new Color(material.color).lerp(new Color('#FFFFFF'), 0.55), [material]);
  return (
    <>
      <mesh name="printed" geometry={geometry} material={skin} castShadow receiveShadow renderOrder={1} raycast={noHit} />
      <mesh geometry={geometry} renderOrder={2} raycast={noHit}>
        <meshBasicMaterial color={fresh} side={1} clippingPlanes={planes} transparent />
      </mesh>
    </>
  );
}

/** The hot end, its tip at the origin. */
function PrintHead() {
  const { accent } = usePalette();
  return (
    <>
      <mesh position={[0, 0.0022, 0]} castShadow raycast={noHit}>
        <cylinderGeometry args={[0.0032, 0.0005, 0.0044, 24]} />
        <meshStandardMaterial color="#C79A4B" roughness={0.3} metalness={0.8} />
      </mesh>
      <mesh position={[0, 0.0084, 0]} castShadow raycast={noHit}>
        <boxGeometry args={[0.014, 0.008, 0.012]} />
        <meshStandardMaterial color="#8D949F" roughness={0.4} metalness={0.6} />
      </mesh>
      <mesh position={[0, 0.0165, 0]} castShadow raycast={noHit}>
        <cylinderGeometry args={[0.0045, 0.0045, 0.009, 24]} />
        <meshStandardMaterial color="#5A616D" roughness={0.45} metalness={0.5} />
      </mesh>
      <mesh position={[0, 0.0355, -0.003]} castShadow raycast={noHit}>
        <boxGeometry args={[0.028, 0.03, 0.026]} />
        <meshStandardMaterial color="#F1F2F4" roughness={0.45} />
      </mesh>
      <mesh position={[0, 0.0365, 0.0101]} rotation={[Math.PI / 2, 0, 0]} raycast={noHit}>
        <cylinderGeometry args={[0.0105, 0.0105, 0.0008, 40]} />
        <meshStandardMaterial color="#1B1F27" roughness={0.7} />
      </mesh>
      <mesh position={[0, 0.0225, 0.0102]} raycast={noHit}>
        <boxGeometry args={[0.028, 0.0016, 0.0006]} />
        <meshBasicMaterial color={accent} toneMapped={false} />
      </mesh>
    </>
  );
}
