/** A printed model made of a few meshes, as the app has it. */

import { Vector3, type BufferGeometry } from 'three';
import { parseManifest, type Fit, type Part, type PartPrint, type PrintSpec, type Space, type Vec3 } from '../../model/assemblySchema';
import type { Assembly } from '../../model/loadAssembly';
import { planPlates } from '../../model/printPlates';
import { judgePrint, readPrint, type PrintReport } from '../printability';
import { DEFAULT_ERRORS, type PrinterErrors } from '../profile';
import { done } from './shapes';

export type Piece = { mesh: BufferGeometry; bought?: boolean; print?: PartPrint };
export type Model = Pick<Assembly, 'manifest' | 'geometries'>;
/** Without it, Workshop lays a part on its best side. */
export const AS_DRAWN: PartPrint = { down: [0, -1, 0] };

export function modelOf(pieces: Record<string, BufferGeometry | Piece>, { fits, space, ...spec }: Partial<PrintSpec> & { fits?: Fit[]; space?: Space } = {}): Model {
  const entries = Object.entries(pieces).map(([id, piece]): [string, Piece] => [id, 'mesh' in piece ? piece : { mesh: piece, print: AS_DRAWN }]);
  const parts = entries.map(([id, { mesh, bought = false, print }]): Part => {
    mesh.computeBoundingBox();
    const [x, y, z] = mesh.boundingBox!.getSize(new Vector3()).multiplyScalar(1000).toArray();
    const assembledCenterM = mesh.boundingBox!.getCenter(new Vector3()).toArray() as Vec3;
    return { id, name: id, group: bought ? 'hardware' : 'printed', materialId: 'pla', file: `${id}.glb`, dimensionsMm: { x, y, z }, volumeCm3: 1, massKg: 0.01, assembledCenterM, explodeOffsetM: [0, 0, 0], insertOffsetM: [0, 0, 0], ...(print && !bought && { print }) };
  });
  const manifest = parseManifest({
    schemaVersion: '1.0', id: 'model', name: 'Model', manufacturing: 'fdm-print',
    printSpec: { printer: 'bambu-a1', filament: 'PLA', grams: 10, printMinutes: 60, layerHeightMm: 0.2, supports: false, ...spec },
    units: { mesh: 'meters-yup', dimensions: 'mm' }, boundsMm: { width: 1, depth: 1, height: 1 },
    materials: { pla: { name: 'PLA', color: '#DE8790', roughness: 0.8, metalness: 0, densityKgM3: 1240, youngsModulusMPa: 2600, yieldStrengthMPa: 45 } },
    parts, joints: [], loadZones: [], steps: [{ step: 1, title: 'Put it together', description: 'All of it.', partIds: parts.map(({ id }) => id) }], bom: [],
    ...(fits && { fits }), ...(space && { space }),
  });
  return { manifest, geometries: new Map(entries.map(([id, { mesh }]) => [id, mesh])) };
}

export const reportOf = (model: Model, errors: PrinterErrors = DEFAULT_ERRORS): PrintReport =>
  judgePrint(done(readPrint(model, planPlates(model, model.manifest.printSpec!.printer))), errors);
/** The same model, with a weight in its file that the meshes agree with. */
export function weighed(model: Model): Model {
  const { low, high } = reportOf(model).grams!;
  return { ...model, manifest: { ...model.manifest, printSpec: { ...model.manifest.printSpec!, grams: (low + high) / 2 } } };
}
/** What is said, without the weight, which has its own tests. */
export const saidOf = (model: Model, errors?: PrinterErrors): string[] => reportOf(model, errors).notices.filter(({ code }) => code !== 'mass').map(({ level, code, partIds }) => `${level} ${code}: ${partIds.join(', ')}`);
