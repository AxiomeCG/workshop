/** A mesh as a binary STL for a slicer: millimeters, Z up, standing in the middle of the plate. */

import { Quaternion, Vector3, type BufferGeometry } from 'three';
import type { Part } from './assemblySchema';
import { downloadFile } from './download';

const HEADER_BYTES = 80;
const COUNT_BYTES = 4;
const TRIANGLE_BYTES = 50;
/** Not `solid`: that is how an STL written as text begins. */
const HEADER = 'Workshop binary STL, millimeters, Z up';

type Triangle = [Vector3, Vector3, Vector3];

/** The triangles of a geometry in meters with Y up. Those without a surface are left out. */
function trianglesOf(geometry: BufferGeometry, turn: Quaternion): { corners: Triangle; normal: Vector3 }[] {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const corner = (i: number) => {
    const at = index ? index.getX(i) : i;
    const { x, y, z } = new Vector3().fromBufferAttribute(position, at).applyQuaternion(turn);
    return new Vector3(x, -z, y).multiplyScalar(1000);
  };
  const triangles: { corners: Triangle; normal: Vector3 }[] = [];
  for (let i = 0; i < count; i += 3) {
    const corners: Triangle = [corner(i), corner(i + 1), corner(i + 2)];
    const normal = corners[1].clone().sub(corners[0]).cross(corners[2].clone().sub(corners[0]));
    if (normal.lengthSq() > 0) triangles.push({ corners, normal: normal.normalize() });
  }
  return triangles;
}

/** `turn` is how the part lies on the plate; without it, it stands as it is assembled. */
export function geometryToStl(geometry: BufferGeometry, turn = new Quaternion()): ArrayBuffer {
  const triangles = trianglesOf(geometry, turn);
  if (triangles.length === 0) throw new Error('There is no triangle to print.');
  const min = new Vector3(Infinity, Infinity, Infinity);
  const max = new Vector3(-Infinity, -Infinity, -Infinity);
  for (const { corners } of triangles) {
    for (const corner of corners) {
      min.min(corner);
      max.max(corner);
    }
  }
  const origin = new Vector3((min.x + max.x) / 2, (min.y + max.y) / 2, min.z);

  const stl = new ArrayBuffer(HEADER_BYTES + COUNT_BYTES + triangles.length * TRIANGLE_BYTES);
  new TextEncoder().encodeInto(HEADER, new Uint8Array(stl, 0, HEADER_BYTES));
  const view = new DataView(stl);
  view.setUint32(HEADER_BYTES, triangles.length, true);
  let at = HEADER_BYTES + COUNT_BYTES;
  for (const { corners, normal } of triangles) {
    for (const { x, y, z } of [normal, ...corners.map((corner) => corner.sub(origin))]) {
      view.setFloat32(at, x, true);
      view.setFloat32(at + 4, y, true);
      view.setFloat32(at + 8, z, true);
      at += 12;
    }
    // No attribute: two bytes left at 0.
    at += 2;
  }
  return stl;
}

export function downloadStl(modelId: string, part: Part, geometry: BufferGeometry, turn?: Quaternion): void {
  downloadFile(`${modelId}-${part.id}.stl`, new Blob([geometryToStl(geometry, turn)], { type: 'model/stl' }));
}
