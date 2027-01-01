/** On a part that lies on the plate: the place a check is about, and the cube of a test piece. */

import { Line } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { BufferAttribute, BufferGeometry, DataTexture, DoubleSide, LinearFilter, Vector3, type PointsMaterial, type Quaternion } from 'three';
import type { Vec3 } from '../model/assemblySchema';
import type { Mark } from '../print/notices';
import { MarkTag } from './MarkTag';
import { usePalette } from './palette';

const MM = 0.001;
const noHit = () => null;

/** `marks` are in millimeters in the assembled model: `turn` is how the part lies. The place has its name once, however many marks it has. */
export function PartMarks({ marks, title, turn }: { marks: Mark[]; title: string; turn: Quaternion }) {
  return (
    <group quaternion={turn} scale={MM}>
      {marks.map((mark, i) => (
        <MarkOnPart key={i} mark={mark} title={i === 0 ? title : null} />
      ))}
    </group>
  );
}

/** A point of the GPU is a square: this makes it round. */
const DISC = (() => {
  const side = 32;
  const pixels = new Uint8Array(side * side * 4);
  for (let i = 0; i < side * side; i++) {
    const away = Math.hypot((i % side) + 0.5 - side / 2, Math.floor(i / side) + 0.5 - side / 2);
    pixels.set([255, 255, 255, 255 * Math.min(1, Math.max(0, side / 2 - away))], i * 4);
  }
  const disc = new DataTexture(pixels, side, side);
  disc.magFilter = disc.minFilter = LinearFilter;
  disc.needsUpdate = true;
  return disc;
})();

/** Toward the eye by a hair, and not aside: half of a dot would be in the face that it lies on. */
const inFront: PointsMaterial['onBeforeCompile'] = (shader) => {
  shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n\tgl_Position = projectionMatrix * vec4( mvPosition.xyz * 0.997, 1.0 );');
};

/** More numbers than that are an outline at each layer: thick lines would hide the part. */
const MANY = 600;
/** More numbers than that are dots all over a face. Fewer are places, each by itself. */
const FEW = 12;
/** As wide as a dot is on screen: those of a face are small in a small view, or they would cover it. */
const DOT_PX = { place: 10, face: 3.5, ofView: 1 / 210 };
const pointsOf = (numbers: number[]) => new BufferGeometry().setAttribute('position', new BufferAttribute(Float32Array.from(numbers), 3));

/** Strong where it is in sight, and faint through the part. */
function MarkOnPart({ mark: { atMm, faces, lines, points }, title }: { mark: Mark; title: string | null }) {
  const { accent } = usePalette();
  // Points are as large as they are in pixels of the screen, and a phone has more of these.
  const ratio = useThree((state) => state.viewport.dpr);
  const highPx = useThree((state) => state.size.height);
  const skin = useMemo(() => (faces ? pointsOf(faces) : null), [faces]);
  const dots = useMemo(() => pointsOf(points ?? (faces || lines ? [] : atMm)), [points, faces, lines, atMm]);
  const isFace = (points?.length ?? 0) > FEW;
  const dot = { map: DISC, color: accent, size: (isFace ? Math.min(DOT_PX.face, highPx * DOT_PX.ofView) : DOT_PX.place) * ratio, sizeAttenuation: false, transparent: true, depthWrite: false, toneMapped: false };
  useEffect(() => () => skin?.dispose(), [skin]);
  useEffect(() => () => dots.dispose(), [dots]);
  return (
    <>
      {skin && (
        <>
          <mesh name="mark-faces" geometry={skin} raycast={noHit} renderOrder={6}>
            <meshBasicMaterial color={accent} toneMapped={false} side={DoubleSide} transparent opacity={0.35} depthTest={false} depthWrite={false} />
          </mesh>
          <mesh geometry={skin} raycast={noHit} renderOrder={5}>
            <meshBasicMaterial color={accent} toneMapped={false} side={DoubleSide} transparent opacity={0.8} depthWrite={false} polygonOffset polygonOffsetFactor={-4} polygonOffsetUnits={-4} />
          </mesh>
        </>
      )}
      {lines && lines.length > 0 && <Line segments points={lines} color={accent} lineWidth={lines.length > MANY ? 1.8 : 3.5} depthTest={false} transparent toneMapped={false} raycast={noHit} renderOrder={7} />}
      <points geometry={dots} raycast={noHit} renderOrder={7}>
        <pointsMaterial {...dot} opacity={isFace ? 0.16 : 1} depthTest={false} />
      </points>
      {isFace && (
        <points geometry={dots} raycast={noHit} renderOrder={8}>
          <pointsMaterial {...dot} onBeforeCompile={inFront} />
        </points>
      )}
      {title && (
        <group position={atMm}>
          <MarkTag title={title} />
        </group>
      )}
    </>
  );
}

const EDGES: [number, number, number][] = [0, 1, 2].flatMap((axis) =>
  [-0.5, 0.5].flatMap((a) =>
    [-0.5, 0.5].flatMap((b) =>
      [-0.5, 0.5].map((along): [number, number, number] => {
        const corner: [number, number, number] = [0, 0, 0];
        corner[axis] = along;
        corner[(axis + 1) % 3] = a;
        corner[(axis + 2) % 3] = b;
        return corner;
      }),
    ),
  ),
);

/** Its sides run along the plate, as the layers do. */
export function CutCube({ atMm, sizeMm, turn }: { atMm: Vec3; sizeMm: number; turn: Quaternion }) {
  const { accent } = usePalette();
  const at = useMemo(() => new Vector3(...atMm).multiplyScalar(MM).applyQuaternion(turn), [atMm, turn]);
  return (
    <group name="cube" position={at} scale={sizeMm * MM}>
      <mesh raycast={noHit} renderOrder={5}>
        <boxGeometry />
        <meshBasicMaterial color={accent} toneMapped={false} side={DoubleSide} transparent opacity={0.12} depthWrite={false} />
      </mesh>
      <Line segments points={EDGES} color={accent} lineWidth={2} depthTest={false} transparent opacity={0.9} toneMapped={false} raycast={noHit} renderOrder={6} />
    </group>
  );
}
