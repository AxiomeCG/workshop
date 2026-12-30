import { BufferGeometry, LoadingManager, Mesh, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Bakes every mesh below `root` into one plain geometry (positions and normals) in world coordinates. */
export function flattenMeshes(root: Object3D): BufferGeometry {
  root.updateMatrixWorld(true);
  const pieces: BufferGeometry[] = [];
  root.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    const source = node.geometry as BufferGeometry;
    const piece = new BufferGeometry();
    piece.setAttribute('position', source.getAttribute('position').clone());
    const normal = source.getAttribute('normal');
    if (normal) piece.setAttribute('normal', normal.clone());
    piece.setIndex(source.getIndex());
    const plain = piece.getIndex() ? piece.toNonIndexed() : piece;
    if (!normal) plain.computeVertexNormals();
    pieces.push(plain.applyMatrix4(node.matrixWorld));
  });
  const merged = pieces.length > 0 ? mergeGeometries(pieces) : null;
  if (!merged) throw new Error('The GLB holds no mesh.');
  return merged;
}

/** Whether a path of a bundle stays in the folder it starts from: no address, no path from the root, no `..` in any spelling. */
export function staysInFolder(path: string): boolean {
  // An address loses these before it is read: `.\t./` is `../`.
  const plain = path.replace(/[\0-\x1f]/g, '').trim().replace(/%2e/gi, '.').replace(/%2f/gi, '/').replaceAll('\\', '/').replace(/%5c/gi, '/');
  return !/^([a-z][a-z\d+.-]*:|\/)/i.test(plain) && !plain.split(/[/?#]/).includes('..');
}

/** The folder of the elements of the library, in a build and for whoever reads one: only a version that is named leads there. */
export const LIBRARY = 'library/';
export const inLibrary = (path: string): boolean => path.replaceAll('\\', '/').split('/').find((name) => name !== '' && name !== '.')?.toLowerCase() === 'library';
export const NOT_IN_LIBRARY = 'must not be in `library`: that folder is for the things of the library, which are named with their version, as "cat@1".';

/** What is wrong with the file of a part of a model, by its path from the folder that is published. Null when it is right. */
export function problemWithPart(path: string): string | null {
  if (!/\.glb$/i.test(path) || path.includes('\0')) return 'must be a .glb file.';
  if (!staysInFolder(path)) return `must stay in the folder of the manifest ("${path}" does not).`;
  return inLibrary(path) ? NOT_IN_LIBRARY : null;
}

/** A mesh may name other files, for its points or its pictures: only those of its own folder, or what it carries itself. */
function createMeshLoader(folder: string | null): GLTFLoader {
  const onlyFromBundle = (url: string) => {
    const inside = /^(blob|data):/i.test(url) || (folder !== null && url.startsWith(folder) && staysInFolder(url.slice(folder.length)));
    if (!inside) throw new Error(`${url} is outside of the bundle, and is not loaded.`);
    return url;
  };
  return new GLTFLoader(new LoadingManager().setURLModifier(onlyFromBundle));
}

export async function loadGlb(url: string): Promise<BufferGeometry> {
  const gltf = await createMeshLoader(url.slice(0, url.lastIndexOf('/') + 1)).loadAsync(url);
  return flattenMeshes(gltf.scene);
}

/** For a file already read. It has no folder here, so it has to carry all that it needs. */
export async function parseGlb(data: ArrayBuffer): Promise<BufferGeometry> {
  const gltf = await createMeshLoader(null).parseAsync(data, '');
  return flattenMeshes(gltf.scene);
}
