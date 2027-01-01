/** What may go wrong with a print, for an agent: of an assembly.json, or of an STL as it lies on the plate. */

import { Vector3, type BufferGeometry } from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { isPrinted, parseManifest, PRINTER_IDS, type Manifest, type PrintSpec, type Vec3 } from '../model/assemblySchema';
import { PRINTERS } from '../model/printing';
import { planPlates } from '../model/printPlates';
import { atOnce } from '../model/rayGrid';
import { geometryToStl } from '../model/stlExport';
import { COUPON_FILE, couponGeometry } from '../print/coupon';
import { LEVELS, NOT_SEEN, round, type From, type Notice } from '../print/notices';
import { kindOf, NOZZLE_MM } from '../print/partChecks';
import { judgePrint, readPrint, type PrintModel, type PrintReport } from '../print/printability';
import { DRAWN_MM, errorsOf, problemWithMeasure, type Measures } from '../print/profile';
import { cutTestPieces, describePiece, PIECE_MM, slugOf } from '../print/testPiece';

export type ModelRead = PrintModel & { /** Its places are those of the file: Z up. */ stl?: boolean };
type Cut = { partId?: string; fitId?: string; atMm?: Vec3; sizeMm?: number };
export type PrintAsked = Partial<Pick<PrintSpec, 'printer' | 'filament' | 'supports'>> & { layerMm?: number; measured?: Measures; testPiece?: Cut };

/** What the makers of the usual ones say of theirs, about. */
const DENSITY_KG_M3: Record<string, number> = { PLA: 1240, PETG: 1270, TPU: 1210, ABS: 1040, ASA: 1070 };
const LAYER_MM = { min: 0.04, max: 1 };
const COUNT_AT = 80;
const TRIANGLES_AT = 84;
const TRIANGLE_BYTES = 50;

/** Ours has Y up, and a file for a slicer Z. */
const toFile = ([x, y, z]: Vec3): Vec3 => [x, -z + 0, y];
const fromFile = ([x, y, z]: Vec3): Vec3 => [x, z, -y + 0];

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Throws for what cannot be, before any mesh is read. What comes from an agent has no type yet. */
export function checkAsked({ printer, filament, supports, layerMm, measured, testPiece }: Record<string, unknown>): PrintAsked {
  if (printer !== undefined && !(PRINTER_IDS as readonly unknown[]).includes(printer)) throw new Error(`printer must be one of ${PRINTER_IDS.join(', ')}.`);
  if (filament !== undefined && !(typeof filament === 'string' && Object.hasOwn(DENSITY_KG_M3, kindOf(filament)))) throw new Error(`filament must begin with one of ${Object.keys(DENSITY_KG_M3).join(', ')}.`);
  if (supports !== undefined && typeof supports !== 'boolean') throw new Error('supports must be true or false.');
  if (layerMm !== undefined && !(isNumber(layerMm) && layerMm >= LAYER_MM.min && layerMm <= LAYER_MM.max)) throw new Error(`layerMm must be a number from ${LAYER_MM.min} to ${LAYER_MM.max}.`);
  if (measured !== undefined) {
    const known = Object.keys(DRAWN_MM) as (keyof Measures)[];
    if (!isObject(measured) || Object.keys(measured).some((name) => !(known as string[]).includes(name))) throw new Error(`measured may have ${known.join(' and ')}, what a caliper says of the coupon in millimeters.`);
    for (const which of known) {
      const value = measured[which];
      if (value === undefined) continue;
      if (!isNumber(value)) throw new Error(`measured.${which} must be a number.`);
      const problem = problemWithMeasure(which, value);
      if (problem) throw new Error(`measured.${which}: ${problem}`);
    }
  }
  if (testPiece !== undefined) {
    if (!isObject(testPiece)) throw new Error('testPiece must be an object.');
    const { partId, fitId, atMm, sizeMm } = testPiece;
    for (const [name, value] of Object.entries({ partId, fitId })) if (value !== undefined && typeof value !== 'string') throw new Error(`testPiece.${name} must be a text.`);
    if (atMm !== undefined && !(Array.isArray(atMm) && atMm.length === 3 && atMm.every(isNumber))) throw new Error('testPiece.atMm must be three numbers, in millimeters.');
    if (fitId === undefined && atMm === undefined) throw new Error('testPiece needs a place, `atMm`, or the `fitId` of two parts that go together.');
    if (sizeMm !== undefined && !(isNumber(sizeMm) && sizeMm >= PIECE_MM.least && sizeMm <= PIECE_MM.most)) throw new Error(`testPiece.sizeMm must be a number from ${PIECE_MM.least} to ${PIECE_MM.most}.`);
  }
  return { printer, filament, supports, layerMm, measured, testPiece } as PrintAsked;
}

/** Millimeters with Z up, written in bytes or as text. */
function parseStl(data: ArrayBuffer): BufferGeometry {
  const isText = new TextDecoder().decode(data.slice(0, 256)).trimStart().startsWith('solid');
  const inBytes = data.byteLength >= TRIANGLES_AT && TRIANGLES_AT + new DataView(data).getUint32(COUNT_AT, true) * TRIANGLE_BYTES === data.byteLength;
  // Its own count is not to be trusted: room would be made for as many.
  if (!inBytes && !isText) throw new Error('This is no STL file, or a part of it is missing.');
  const geometry = new STLLoader().parse(data);
  const { array } = geometry.getAttribute('position');
  if (array.length === 0) throw new Error('This STL has no triangle.');
  if (!array.every(Number.isFinite)) throw new Error('This STL has a corner that is not a number.');
  return geometry.rotateX(-Math.PI / 2).scale(0.001, 0.001, 0.001);
}

/** One part, as it lies in the file. */
export function modelOfStl(data: ArrayBuffer, name: string, { filament = 'PLA', printer = 'bambu-a1', layerMm = 0.2, supports = false }: PrintAsked): ModelRead {
  const geometry = parseStl(data);
  geometry.computeBoundingBox();
  const [x, y, z] = geometry.boundingBox!.getSize(new Vector3()).multiplyScalar(1000).toArray().map((side) => Math.max(side, 1e-6)) as Vec3;
  const id = slugOf(name);
  const manifest = parseManifest({
    schemaVersion: '1.0', id, name, manufacturing: 'fdm-print',
    printSpec: { printer, filament, grams: 1, printMinutes: 1, layerHeightMm: layerMm, supports },
    units: { mesh: 'meters-yup', dimensions: 'mm' }, boundsMm: { width: x, depth: z, height: y },
    materials: { filament: { name: filament, color: '#CCCCCC', roughness: 0.8, metalness: 0, densityKgM3: DENSITY_KG_M3[kindOf(filament)]!, youngsModulusMPa: 2000, yieldStrengthMPa: 40 } },
    parts: [{
      id, name, group: 'printed', materialId: 'filament', file: `${id}.stl`, dimensionsMm: { x, y, z }, volumeCm3: 1, massKg: 1,
      assembledCenterM: geometry.boundingBox!.getCenter(new Vector3()).toArray(), explodeOffsetM: [0, 0, 0], insertOffsetM: [0, 0, 0], print: { down: [0, -1, 0] },
    }],
    joints: [], loadZones: [], steps: [{ step: 1, title: 'Print it', description: 'As it lies.', partIds: [id] }], bom: [],
  });
  return { manifest, geometries: new Map([[id, geometry]]), stl: true };
}

/** What the page has for the screen stays out. */
const forAgent = ({ stl }: ModelRead) => ({ marks: _, atMm, ...notice }: Notice) => ({ ...notice, ...(atMm && { atMm: stl ? toFile(atMm) : atMm }) });
const inGrams = (value: number) => round(value, 1);

/** `files` are to be written where the agent wants them. */
export function reportPrint(model: ModelRead, { printer, filament, supports, layerMm, measured = {}, testPiece }: PrintAsked): { report: object; files: Map<string, ArrayBuffer> } {
  if (!isPrinted(model.manifest)) throw new Error('This model is not printed: its `manufacturing` is not `fdm-print`.');
  const own = model.manifest.printSpec!;
  const printSpec: PrintSpec = { ...own, printer: printer ?? own.printer, filament: filament ?? own.filament, supports: supports ?? own.supports, layerHeightMm: layerMm ?? own.layerHeightMm };
  const manifest: Manifest = { ...model.manifest, printSpec };
  const fromOf = (given: unknown): From => (given !== undefined ? 'asked' : model.stl ? 'default' : 'written');
  const from = { filament: fromOf(filament), layerMm: fromOf(layerMm), supports: fromOf(supports) };
  const plan = planPlates({ manifest, geometries: model.geometries }, printSpec.printer);
  const errors = errorsOf(measured);
  const result = judgePrint(atOnce(readPrint({ manifest, geometries: model.geometries, from }, plan)), errors);
  const all = forAgent(model);
  const notices = result.notices.filter(({ code }) => !model.stl || code !== 'mass');
  const { label, widthMm, depthMm, heightMm } = PRINTERS[printSpec.printer];
  const files = new Map<string, ArrayBuffer>();
  const report = {
    model: manifest.name,
    printer: { id: printSpec.printer, name: label, takesMm: [widthMm, depthMm, heightMm], from: fromOf(printer) },
    setting: { filament: printSpec.filament, layerMm: printSpec.layerHeightMm, supports: printSpec.supports, nozzleMm: NOZZLE_MM, from: { ...from, nozzleMm: 'default' } },
    errors: { outsideMm: round(errors.outsideMm, 3), holeMm: round(errors.holeMm, 3), from: errors.from },
    found: Object.fromEntries(LEVELS.map((level) => [level, notices.filter((one) => one.level === level).length])),
    notices: notices.map(all),
    fits: result.fits.map(({ notice: _, fuses: __, ...answer }) => answer),
    unsaid: result.unsaid,
    parts: result.parts.map(({ part: { id, name }, sizeMm: [w, h, d], grams }) => ({ id, name, liesMm: [w, d, h].map((side) => round(side, 1)), grams: grams && { low: inGrams(grams.low), high: inGrams(grams.high) } })),
    grams: result.grams && { low: inGrams(result.grams.low), high: inGrams(result.grams.high), solid: inGrams(result.grams.solid), ...(!model.stl && { written: printSpec.grams }) },
    ...(testPiece && { testPieces: cutPieces({ ...model, manifest, from }, result, testPiece, files).map((piece) => ('notices' in piece ? { ...piece, notices: piece.notices.map(all) } : piece)) }),
    ...(result.room && { room: result.room }),
    limits: NOT_SEEN,
  };
  return { report, files };
}

type Piece = { partId: string } & ({ refused: string } | { file: string; says: string; notices: Notice[] });

function cutPieces({ manifest, geometries, stl, from }: ModelRead, { parts, fits }: PrintReport, { partId, fitId, atMm, sizeMm = PIECE_MM.usual }: Cut, files: Map<string, ArrayBuffer>): Piece[] {
  const fit = fits.find(({ id }) => id === fitId);
  if (fitId !== undefined && !fit) throw new Error(`testPiece.fitId: there is no fit “${fitId}”.`);
  const at = atMm ? (stl ? fromFile(atMm) : atMm) : fit!.atMm;
  if (!at) throw new Error(`testPiece: the two parts of “${fitId}” are not near each other. Give a place, \`atMm\`.`);
  // What is bought is not printed, whole or not.
  const ids = fit ? fit.partIds.filter((id) => parts.some(({ part }) => part.id === id)) : [partId ?? (parts.length === 1 ? parts[0]!.part.id : '')];
  const wrong = ids.find((id) => !parts.some(({ part }) => part.id === id));
  if (wrong !== undefined) throw new Error(wrong ? `testPiece.partId: “${wrong}” is no printed part. They are ${parts.map(({ part }) => part.id).join(', ')}.` : 'testPiece.partId: say which part, there are several.');
  return atOnce(cutTestPieces({ manifest, geometries, from }, parts, { partIds: ids, atMm: at, sizeMm })).map(({ part, file, piece }): Piece => {
    if ('refused' in piece) return { partId: part.id, refused: piece.refused };
    files.set(file, geometryToStl(piece.geometry));
    return { partId: part.id, file, says: describePiece(piece, manifest.materials[part.materialId]!.densityKgM3), notices: piece.notices };
  });
}

/** The plate to print once for each plastic, and what it should measure. */
export const makeCoupon = (): { report: object; files: Map<string, ArrayBuffer> } => ({
  report: { coupon: { file: COUPON_FILE, drawnMm: DRAWN_MM, says: 'Print it with your usual settings. Measure its narrow side away from the plate, and the hole from flat to flat. Then give both as `measured`.' } },
  files: new Map([[COUPON_FILE, geometryToStl(couponGeometry())]]),
});
