import { useEffect, useMemo } from 'react';
import { CanvasTexture, SRGBColorSpace } from 'three';
import type { Weight } from '../physics/physicsSetup';
import { PALETTES, usePalette } from './palette';

const INK = '#2A2F3A';
const LABEL = { width: 256, height: 96 };

/** The mass, printed on a light plate. */
function labelTexture(massKg: number): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = LABEL.width;
  canvas.height = LABEL.height;
  const context = canvas.getContext('2d')!;
  context.fillStyle = PALETTES.light.background;
  context.fillRect(0, 0, LABEL.width, LABEL.height);
  context.fillStyle = INK;
  context.font = '600 60px "JetBrains Mono", monospace';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(`${massKg} KG`, LABEL.width / 2, LABEL.height / 2 + 4);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** A test weight: matt dark gray, a red band, and its mass on the front and on the top. */
export function WeightBlock({ massKg, size: [width, height, depth] }: Pick<Weight, 'massKg' | 'size'>) {
  const { accent } = usePalette();
  const label = useMemo(() => labelTexture(massKg), [massKg]);
  useEffect(() => () => label.dispose(), [label]);

  const frontWidth = Math.min(width * 0.6, height * 0.5 * (LABEL.width / LABEL.height));
  const topWidth = width * 0.62;
  return (
    <>
      <mesh castShadow receiveShadow>
        <boxGeometry args={[width, height, depth]} />
        {/* A little light of its own: in the shade, this gray would turn black. */}
        <meshStandardMaterial color={INK} emissive={INK} emissiveIntensity={0.45} roughness={0.85} />
      </mesh>
      <mesh position={[0, height * 0.36, 0]}>
        <boxGeometry args={[width + 0.0016, height * 0.12, depth + 0.0016]} />
        <meshStandardMaterial color={accent} roughness={0.7} />
      </mesh>
      <mesh position={[0, -height * 0.08, depth / 2 + 0.0006]}>
        <planeGeometry args={[frontWidth, (frontWidth * LABEL.height) / LABEL.width]} />
        <meshStandardMaterial map={label} roughness={0.8} />
      </mesh>
      <mesh position={[0, height / 2 + 0.0006, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[topWidth, (topWidth * LABEL.height) / LABEL.width]} />
        <meshStandardMaterial map={label} roughness={0.8} />
      </mesh>
    </>
  );
}
