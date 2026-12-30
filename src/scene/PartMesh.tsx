import { useEffect, useMemo, type ReactNode } from 'react';
import { FrontSide, type BufferGeometry, type Plane } from 'three';
import type { Material } from '../model/assemblySchema';
import { edgesOf } from './modelGeometry';
import { usePalette } from './palette';
import { createPartMaterial, opacityOf, setSectioned, type LampColors } from './partMaterial';

type Props = {
  partId: string;
  geometry: BufferGeometry;
  material: Material;
  look?: 'solid' | 'highlight' | 'ghost';
  plane?: Plane | null;
  /** For a part that the lamps shine through: its mesh with a `glow`, and how bright each lamp is. */
  shines?: { geometry: BufferGeometry; lamps: LampColors };
  children?: ReactNode;
};

/** One part, at its assembled place. */
export function PartMesh({ partId, geometry, material, look = 'solid', plane = null, shines, children }: Props) {
  const { accent, edge, ghost } = usePalette();
  const surface = useMemo(() => createPartMaterial(material, geometry, shines?.lamps), [material, geometry, shines?.lamps]);
  useEffect(() => () => surface.dispose(), [surface]);
  const planes = useMemo(() => (plane ? [plane] : null), [plane]);

  useEffect(() => {
    const opacity = look === 'ghost' ? 0.12 : opacityOf(material);
    surface.transparent = opacity < 1;
    surface.opacity = opacity;
    // What is behind a clear wall is drawn too, whatever comes first.
    surface.depthWrite = opacity === 1;
    surface.emissive.set(look === 'highlight' ? accent : '#000000');
    surface.emissiveIntensity = look === 'highlight' ? 0.12 : 0;
    surface.side = FrontSide;
    setSectioned(surface, planes);
  }, [surface, material, look, planes, accent]);

  const line = look === 'highlight' ? accent : look === 'ghost' ? ghost : edge;
  const lineOpacity = look === 'highlight' ? 1 : look === 'ghost' ? 0.28 : 0.35;

  return (
    <>
      <mesh
        geometry={shines?.geometry ?? geometry}
        material={surface}
        castShadow={look !== 'ghost'}
        receiveShadow={look !== 'ghost'}
        userData={{ partId, clear: shines !== undefined }}
      />
      {/* On what shines, they would look like cracks. */}
      {!shines && (
        <lineSegments geometry={edgesOf(geometry)} raycast={() => null}>
          <lineBasicMaterial color={line} transparent opacity={lineOpacity} clippingPlanes={planes} depthWrite={false} />
        </lineSegments>
      )}
      {children}
    </>
  );
}
