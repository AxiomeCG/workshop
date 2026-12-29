import { useEffect, useMemo } from 'react';
import type { Manifest, Part } from '../model/assemblySchema';
import { engravedLines } from '../model/laserCutting';
import { laidOnBed, ribbonGeometry } from '../model/laserPanel';

/** How wide a line is burnt, and what the wood looks like then. */
export const BURN = { widthMm: 0.9, color: '#5A3216' };
/** Over the face, so that both are never at the same depth. */
export const OVER_FACE_M = 0.00015;

/** What the laser engraved on a part, on the face that was up on the bed. Belongs next to the mesh of the part. */
export function Engraved({ manifest, part }: { manifest: Manifest; part: Part }) {
  const layout = manifest.laserSpec?.paths.find(({ partId }) => partId === part.id);
  return layout?.engravings?.length ? <Marks key={part.id} manifest={manifest} part={part} /> : null;
}

function Marks({ manifest: { laserSpec }, part }: { manifest: Manifest; part: Part }) {
  const geometry = useMemo(() => {
    const layout = laserSpec!.paths.find(({ partId }) => partId === part.id)!;
    return ribbonGeometry(engravedLines(layout).map(([from, to]) => ({ from, to })), BURN.widthMm)
      .translate(-layout.wMm / 2000, laserSpec!.thicknessMm / 2000 + OVER_FACE_M, -layout.hMm / 2000)
      .applyQuaternion(laidOnBed(part, layout).invert())
      .translate(...part.assembledCenterM);
  }, [laserSpec, part]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh name="engraving" geometry={geometry} receiveShadow raycast={() => null}>
      <meshStandardMaterial color={BURN.color} roughness={0.9} />
    </mesh>
  );
}
