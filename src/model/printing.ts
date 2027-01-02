/** A part as a 3D printer makes it: the plate it stands on, its layers and the outline of each. */

import type { BufferGeometry } from 'three';
import type { PrinterId, PrintSpec } from './assemblySchema';

/** The build volumes their makers give: bambulab.com (A1, P1S, P2S, X1-Carbon, X2D by its main nozzle, and P3C) and prusa3d.com. */
export const PRINTERS: Record<PrinterId, { label: string; widthMm: number; depthMm: number; heightMm: number }> = {
  'bambu-a1': { label: 'Bambu A1 / P1 / P2S / X1', widthMm: 256, depthMm: 256, heightMm: 256 },
  'bambu-x2d': { label: 'Bambu X2D', widthMm: 256, depthMm: 256, heightMm: 260 },
  'bambu-p3c': { label: 'Bambu P3C', widthMm: 256, depthMm: 256, heightMm: 260 },
  'prusa-mk4': { label: 'Prusa MK4', widthMm: 250, depthMm: 210, heightMm: 220 },
  'prusa-core-one': { label: 'Prusa CORE One', widthMm: 250, depthMm: 220, heightMm: 270 },
  'prusa-mini': { label: 'Prusa MINI', widthMm: 180, depthMm: 180, heightMm: 180 },
};

/** How long the whole print takes on screen. */
export const LAYERS_S = 14;

export const layerCount = (heightMm: number, { layerHeightMm }: PrintSpec): number => Math.ceil(heightMm / layerHeightMm - 1e-6);

/** How many layers are down, `clockS` after the print began. */
export const layerAt = (clockS: number, total: number): number => Math.round(total * Math.min(1, Math.max(0, clockS / LAYERS_S)));
export const clockOfLayer = (layer: number, total: number): number => (layer / total) * LAYERS_S;

/** `Layer 142 / 490 · 18 g PLA · 52 min · 0 supports`. With more than one plate, the weight and the time are not those of this one. */
export function printReadout(layer: number, total: number, { grams, filament, printMinutes, supports }: PrintSpec, plates = 1): string {
  const ofAll = plates > 1 ? '' : ` · ${grams} g ${filament.split(' ')[0]} · ${printMinutes} min`;
  return `Layer ${layer} / ${total}${ofAll} · ${supports ? 'with supports' : '0 supports'}`;
}

/** Where a mesh crosses the height `y`: pairs of points, one pair for each triangle that goes through it. */
export function sliceAt(geometry: BufferGeometry, y: number): Float32Array {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const segments: number[] = [];
  for (let i = 0; i < count; i += 3) {
    const corners = [0, 1, 2].map((k) => (index ? index.getX(i + k) : i + k)) as [number, number, number];
    const over = corners.map((corner) => position.getY(corner) > y);
    if (over[0] === over[1] && over[1] === over[2]) continue;
    for (const k of [0, 1, 2]) {
      const [a, b] = [corners[k]!, corners[(k + 1) % 3]!];
      if (over[k] === over[(k + 1) % 3]) continue;
      const share = (y - position.getY(a)) / (position.getY(b) - position.getY(a));
      segments.push(position.getX(a) + share * (position.getX(b) - position.getX(a)), y, position.getZ(a) + share * (position.getZ(b) - position.getZ(a)));
    }
  }
  return Float32Array.from(segments);
}
