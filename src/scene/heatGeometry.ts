import { Color, Float32BufferAttribute, type BufferGeometry } from 'three';
import { TessellateModifier } from 'three/examples/jsm/modifiers/TessellateModifier.js';
import type { LoadZone } from '../model/assemblySchema';
import { heatColor, stressProfile } from '../physics/beamStress';

const MAX_EDGE_M = 0.02;

/** The panel bends along its side that is not its width: compares both horizontal sides with `widthMm`. */
function spanAxis(sizeX: number, sizeZ: number, zone: LoadZone): 'x' | 'z' {
  const width = zone.widthMm / 1000;
  return Math.abs(sizeZ - width) <= Math.abs(sizeX - width) ? 'x' : 'z';
}

/** A copy of a panel, cut into small triangles and colored by its bending stress along the span. */
export function heatGeometry(panel: BufferGeometry, zone: LoadZone): BufferGeometry {
  const plain = panel.getIndex() ? panel.toNonIndexed() : panel.clone();
  // CAD meshes have no vertex inside a flat face, and a color needs one to show.
  const geometry = new TessellateModifier(MAX_EDGE_M, 10).modify(plain);
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  const axis = spanAxis(max.x - min.x, max.z - min.z, zone);
  const span = zone.spanMm / 1000;
  const start = (min[axis] + max[axis]) / 2 - span / 2;

  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  const color = new Color();
  for (let i = 0; i < position.count; i++) {
    const along = axis === 'x' ? position.getX(i) : position.getZ(i);
    color.set(heatColor(stressProfile(zone.supportType, (along - start) / span))).toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return geometry;
}
