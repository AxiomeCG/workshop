import type { ReactNode } from 'react';
import type { Box3 } from 'three';
import { usePalette } from './palette';

const noHit = () => null;
const WALL = { width: 3.6, height: 1.8, behind: 0.05 };
const FLOOR_DEPTH = 2.2;
const SKIRTING = { height: 0.08, depth: 0.012 };

type BoxProps = { name?: string; size: [number, number, number]; at: [number, number, number]; color: string; children?: ReactNode };

function Block({ name, size, at, color }: BoxProps) {
  return (
    <mesh name={name} position={at} castShadow receiveShadow raycast={noHit}>
      <boxGeometry args={size} />
      <meshStandardMaterial color={color} roughness={0.9} />
    </mesh>
  );
}

/**
 * A corner of a bedroom, at the scale of the model: a wall, a bedside lamp on it and two books on the floor. It is
 * scenery, nothing collides with it: the books are to the left and the lamp is high, because a push comes from the
 * left and tips the piece to the right.
 */
export function Room({ bounds }: { bounds: Box3 }) {
  const { room, light } = usePalette();
  const wallZ = bounds.min.z - WALL.behind;
  const left = bounds.min.x;
  return (
    <group name="room">
      {/* Planes have one side: from behind, the wall does not hide the model. */}
      <mesh name="wall" position={[0, WALL.height / 2, wallZ]} receiveShadow raycast={noHit}>
        <planeGeometry args={[WALL.width, WALL.height]} />
        <meshStandardMaterial color={room.wall} roughness={1} />
      </mesh>
      <Block
        name="skirting"
        size={[WALL.width, SKIRTING.height, SKIRTING.depth]}
        at={[0, SKIRTING.height / 2, wallZ + SKIRTING.depth / 2]}
        color={room.trim}
      />
      <mesh name="floor" rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.001, wallZ + FLOOR_DEPTH / 2]} receiveShadow raycast={noHit}>
        <planeGeometry args={[WALL.width, FLOOR_DEPTH]} />
        <meshStandardMaterial color={room.floor} roughness={1} />
      </mesh>
      <group name="lamp" position={[bounds.max.x + 0.27, 0.76, wallZ]}>
        <mesh position={[0, 0, 0.006]} rotation={[Math.PI / 2, 0, 0]} castShadow raycast={noHit}>
          <cylinderGeometry args={[0.035, 0.035, 0.012, 48]} />
          <meshStandardMaterial color={room.ink} roughness={0.6} />
        </mesh>
        <mesh position={[0, 0, 0.035]} rotation={[Math.PI / 2, 0, 0]} castShadow raycast={noHit}>
          <cylinderGeometry args={[0.006, 0.006, 0.06, 16]} />
          <meshStandardMaterial color={room.ink} roughness={0.6} />
        </mesh>
        <mesh position={[0, 0, 0.11]} castShadow raycast={noHit}>
          <sphereGeometry args={[0.055, 48, 32]} />
          <meshStandardMaterial color={room.glass} emissive={room.glass} emissiveIntensity={0.35 * light} roughness={0.5} />
        </mesh>
      </group>
      <group name="books" position={[left - 0.19, 0, wallZ + 0.42]} rotation={[0, 0.22, 0]}>
        <Book y={0} size={[0.24, 0.034, 0.17]} cover={room.ink} pages={room.paper} />
        <group rotation={[0, -0.3, 0]}>
          <Book y={0.034} size={[0.21, 0.024, 0.14]} cover={room.cover} pages={room.paper} />
        </group>
      </group>
    </group>
  );
}

const TOP_M = 0.045;

/** The top of a workbench under the piece, its upper face at the floor of the model: for what is held in one hand. */
export function WorkTop({ bounds }: { bounds: Box3 }) {
  const { room } = usePalette();
  const [width, depth] = [bounds.max.x - bounds.min.x, bounds.max.z - bounds.min.z];
  return (
    <group name="worktop" position={[(bounds.min.x + bounds.max.x) / 2, 0, (bounds.min.z + bounds.max.z) / 2]}>
      <Block name="top" size={[width * 1.6 + 0.12, TOP_M, depth * 1.6 + 0.12]} at={[0, -TOP_M / 2 - 0.0005, 0]} color={room.trim} />
    </group>
  );
}

const COVER_M = 0.0025;

/** Lying flat, its spine to the left. */
function Book({ y, size: [length, height, width], cover, pages }: { y: number; size: [number, number, number]; cover: string; pages: string }) {
  return (
    <group position={[0, y, 0]}>
      <Block size={[length, COVER_M, width]} at={[0, COVER_M / 2, 0]} color={cover} />
      <Block size={[length - 0.006, height - 2 * COVER_M, width - 0.008]} at={[0, height / 2, 0]} color={pages} />
      <Block size={[length, COVER_M, width]} at={[0, height - COVER_M / 2, 0]} color={cover} />
      <Block size={[COVER_M, height, width]} at={[-length / 2, height / 2, 0]} color={cover} />
    </group>
  );
}
