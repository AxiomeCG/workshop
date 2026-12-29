import { Line } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import { useMemo } from 'react';
import type { Box3, Plane } from 'three';
import type { Assembly } from '../model/loadAssembly';
import { Engraved } from './Engraved';
import { usePalette } from './palette';
import { PartMesh } from './PartMesh';
import { firstVisiblePart, sectionPlane, type SectionAxis } from './section';

type Props = {
  assembly: Assembly;
  bounds: Box3;
  axis: SectionAxis;
  percent: number;
  selectedId: string | null;
  onSelect: (partId: string | null) => void;
};

export function InspectScene({ assembly, bounds, axis, percent, selectedId, onSelect }: Props) {
  const { manifest, geometries } = assembly;
  const plane = useMemo(() => sectionPlane(axis, percent, bounds), [axis, percent, bounds]);

  const pick = (event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation();
    if (event.delta >= 5) return;
    const hits = event.intersections.flatMap(({ object, point }) =>
      typeof object.userData.partId === 'string' ? [{ partId: object.userData.partId, point }] : [],
    );
    onSelect(firstVisiblePart(hits, plane));
  };

  return (
    <group onClick={pick}>
      {manifest.parts.map((part) => (
        <PartMesh
          key={part.id}
          partId={part.id}
          geometry={geometries.get(part.id)!}
          material={manifest.materials[part.materialId]!}
          look={part.id === selectedId ? 'highlight' : 'solid'}
          plane={plane}
        >
          {!plane && <Engraved manifest={manifest} part={part} />}
        </PartMesh>
      ))}
      {plane && <SectionOutline axis={axis} plane={plane} bounds={bounds} />}
    </group>
  );
}

/** The outline of the cutting plane around the model. */
function SectionOutline({ axis, plane, bounds }: { axis: SectionAxis; plane: Plane; bounds: Box3 }) {
  const { accent } = usePalette();
  const points = useMemo(() => {
    const { min, max } = bounds.clone().expandByScalar(0.03);
    const at = plane.constant;
    const corners: Record<string, [number, number, number][]> = {
      X: [[at, min.y, min.z], [at, max.y, min.z], [at, max.y, max.z], [at, min.y, max.z]],
      Y: [[min.x, at, min.z], [max.x, at, min.z], [max.x, at, max.z], [min.x, at, max.z]],
      Z: [[min.x, min.y, at], [max.x, min.y, at], [max.x, max.y, at], [min.x, max.y, at]],
    };
    const loop = corners[axis]!;
    return [...loop, loop[0]!];
  }, [axis, plane, bounds]);
  return <Line points={points} color={accent} lineWidth={1.5} transparent opacity={0.8} raycast={() => null} />;
}
