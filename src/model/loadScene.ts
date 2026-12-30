/** A `scene.json` with all it names, ready to be drawn and to be put in Box3D. */

import { BoxGeometry, CapsuleGeometry, CylinderGeometry, Euler, Matrix4, Quaternion, SphereGeometry, Vector3, type BufferGeometry } from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { parseManifest, type Manifest, type Material, type Vec3 } from './assemblySchema';
import { parseGlb, problemWithPart } from './meshLoader';
import { elementFolder, LIMITS, libraryRef, parseElement, parseScene, refsOf, resolveScene, SCENE_FILE, SceneError, type LibraryElement, type ResolvedItem, type ResolvedScene, type SceneFile, type Shape } from './sceneFile';

/** A file by its path from the folder of the scene. `library`: of a version that was named; without it, the path comes from an author, and gives no right to the library. */
export type ReadFile = (path: string, from?: 'library') => Promise<ArrayBuffer>;

/** One solid of an item, its mesh baked where it is in the item, in meters. */
export type Piece = {
  geometry: BufferGeometry;
  seen: boolean;
  touched: boolean;
  /** What it is, for the physics; without it, the mesh tells. Lengths have the scale of the item. */
  shape?: Shape;
  /** Of a part of a model. */
  massKg?: number;
  look: Pick<Shape, 'color' | 'roughness' | 'glow' | 'opacity'> | { material: Material };
};
export type LoadedItem = ResolvedItem & { pieces: Piece[] };
export type LoadedScene = Omit<ResolvedScene, 'items'> & { items: LoadedItem[]; /** The file, to see when it changes. */ text: string };

const RADIANS = Math.PI / 180;
export const turnOf = ([x, y, z]: Vec3): Quaternion => new Quaternion().setFromEuler(new Euler(x * RADIANS, y * RADIANS, z * RADIANS, 'ZYX'));

/** Where a shape is in its item. */
export const placeOf = ({ atM = [0, 0, 0], turnDeg = [0, 0, 0] }: Shape, scale = 1): Matrix4 =>
  new Matrix4().compose(new Vector3(...atM).multiplyScalar(scale), turnOf(turnDeg), new Vector3(1, 1, 1));

/** The mesh of a simple shape, around its own middle. `sides` is for what is round. */
export function meshOf(shape: Shape, sides = 40): BufferGeometry {
  if (shape.box) return shape.roundM ? new RoundedBoxGeometry(...shape.box, 4, shape.roundM) : new BoxGeometry(...shape.box);
  if (shape.ball) return new SphereGeometry(shape.ball, sides, Math.ceil(sides / 2));
  if (shape.cylinder) return new CylinderGeometry(shape.cylinder[0], shape.cylinder[0], shape.cylinder[1], sides);
  if (shape.cone) return new CylinderGeometry(shape.cone[1], shape.cone[0], shape.cone[2], sides);
  const [radius, height] = shape.capsule!;
  return new CapsuleGeometry(radius, Math.max(height - 2 * radius, 1e-6), 8, sides);
}

const LENGTHS = ['box', 'ball', 'cylinder', 'cone', 'capsule', 'roundM'] as const;
function scaled(shape: Shape, scale: number): Shape {
  if (scale === 1) return shape;
  const result: Record<string, unknown> = { ...shape };
  for (const name of [...LENGTHS, 'atM'] as const) {
    const value = shape[name];
    if (value !== undefined) result[name] = Array.isArray(value) ? value.map((one) => one * scale) : (value as number) * scale;
  }
  return result as Shape;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

const fromOf = ({ folder }: ResolvedItem) => (folder === '' ? undefined : 'library');

/** The `assembly.json` of an item, without its meshes. */
async function modelOf(item: ResolvedItem, at: string, read: ReadFile): Promise<Manifest> {
  try {
    return parseManifest(JSON.parse(new TextDecoder().decode(await read(item.folder + item.model!, fromOf(item)))));
  } catch (error) {
    throw new SceneError([`${at}.model: ${item.model} could not be read. ${error instanceof SyntaxError ? 'It is not valid JSON.' : message(error)}`]);
  }
}

/** What the items are really made of, once their models are opened: before a mesh is read, and before anything is played. */
function checkBudget(items: ResolvedItem[], models: ReadonlyMap<string, Manifest>, within: string, given: Within['given']): void {
  const problems: string[] = [];
  const pieces = items.reduce((sum, { id, shapes }) => sum + (models.get(id)?.parts.length ?? shapes?.length ?? 0), 0);
  if (pieces > LIMITS.allShapes) problems.push(`${within}items: are made of ${pieces} pieces together, with the ${given ? `${given.model.parts.length} parts of ${given.model.name}` : 'parts of the models'}, and ${LIMITS.allShapes} is the most.`);
  items.forEach(({ id, name, body }, i) => {
    const model = models.get(id);
    if (!model || (body !== 'free' && body !== 'held')) return;
    const [least, most] = LIMITS.kg;
    const kg = model.parts.reduce((sum, { massKg }) => sum + massKg, 0);
    if (!(kg >= least && kg <= most)) problems.push(`${id === given?.id ? within.replace(/\.$/, '') : `${within}items[${i}].model`}: ${name} weighs ${Number(kg.toFixed(kg < 1 ? 5 : 1))} kg with all its parts, and ${kg > most ? `${most} kg is the most` : `${least} kg is the least`}.`);
  });
  if (problems.length > 0) throw new SceneError(problems);
}

async function piecesOf(item: ResolvedItem, model: Manifest | undefined, at: string, read: ReadFile): Promise<Piece[]> {
  const scale = item.scale ?? 1;
  const grown = new Matrix4().makeScale(scale, scale, scale);
  const mesh = async (file: string, where: string) => {
    try {
      return (await parseGlb(await read(item.folder + file, fromOf(item)))).applyMatrix4(grown);
    } catch (error) {
      throw new SceneError([`${where}: ${file} could not be read. ${message(error)}`]);
    }
  };
  if (model) {
    const folder = item.model!.slice(0, item.model!.lastIndexOf('/') + 1);
    return Promise.all(
      model.parts.map(async ({ id, file, materialId, massKg }): Promise<Piece> => {
        const where = `${at}.model: the part "${id}"`;
        // Alone too: a path that starts from the root is one no more behind a folder.
        const problem = problemWithPart(file) ?? problemWithPart(folder + file);
        if (problem) throw new SceneError([`${at}.model: the file of the part "${id}" ${problem}`]);
        return { geometry: await mesh(folder + file, where), seen: true, touched: true, massKg, look: { material: model.materials[materialId]! } };
      }),
    );
  }
  return Promise.all(
    item.shapes!.map(async (one, i): Promise<Piece> => {
      const shape = scaled(one, scale);
      const geometry = shape.glb ? await mesh(shape.glb, `${at}.shapes[${i}].glb`) : meshOf(shape);
      const { color, roughness, glow, opacity, only } = shape;
      return { geometry: geometry.applyMatrix4(placeOf(shape)), seen: only !== 'touch', touched: only !== 'seen' && item.body !== 'ghost', ...(!shape.glb && { shape }), look: { color, roughness, glow, opacity } };
    }),
  );
}

/** Frees the meshes. */
export const releaseScene = ({ items }: LoadedScene): void => items.forEach(({ pieces }) => pieces.forEach(({ geometry }) => geometry.dispose()));

/** The element of the library with this name and version. */
export async function readElement(use: string, read: ReadFile, at: string): Promise<LibraryElement> {
  const ref = libraryRef(use)!;
  let element: ArrayBuffer;
  try {
    element = await read(`${elementFolder(ref)}element.json`, 'library');
  } catch {
    throw new SceneError([`${at}: ${use} is not in the library.`]);
  }
  return parseElement(new TextDecoder().decode(element), ref);
}

type Within = {
  /** Where the scene is in its file, for what is wrong with it. */
  within?: string;
  /** Where the meshes that it names itself are, when it comes from the library. */
  folder?: string;
  /** An item that is made elsewhere, of this model: it counts, and gets no mesh. */
  given?: { id: string; model: Manifest };
};

export async function buildScene(file: SceneFile, read: ReadFile, text = '', { within = '', folder = '', given }: Within = {}): Promise<LoadedScene> {
  const library = new Map<string, LibraryElement>();
  const missing: string[] = [];
  for (const use of refsOf(file)) {
    const at = `${within}items[${file.items.findIndex((item) => 'use' in item && item.use === use)}].use`;
    await readElement(use, read, at).then((element) => library.set(use, element), (error: SceneError) => missing.push(...error.problems));
  }
  if (missing.length > 0) throw new SceneError(missing);
  const { items, ...scene } = resolveScene(file, library, within);
  const placed = items.map((item) => (item.folder === '' ? { ...item, folder } : item));
  const models = new Map<string, Manifest>(given && [[given.id, given.model]]);
  for (const [i, item] of placed.entries()) if (item.model && item.id !== given?.id) models.set(item.id, await modelOf(item, `${within}items[${i}]`, read));
  checkBudget(placed, models, within, given);
  // One after the other: the meshes of many items at once would fill the memory of a phone.
  const loaded: LoadedItem[] = [];
  for (const [i, item] of placed.entries()) loaded.push({ ...item, pieces: item.id === given?.id ? [] : await piecesOf(item, models.get(item.id), `${within}items[${i}]`, read) });
  return { ...scene, items: loaded, text };
}

/** Reads `scene.json`, its elements, its meshes and its models. Throws a `SceneError` that says what is wrong, and where. */
export async function loadScene(read: ReadFile): Promise<LoadedScene> {
  const text = new TextDecoder().decode(await read(SCENE_FILE));
  return buildScene(parseScene(text), read, text);
}
