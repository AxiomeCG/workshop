/** What the scripts of the examples share: meshes in meters, Y up, and the files that hold them. */

import { BufferAttribute, BufferGeometry, ExtrudeGeometry, Path, Shape, Vector2 } from 'three';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

/** Sharper than this, an edge is seen. */
const CREASE = 0.6;
/** What smooths the normals takes points closer than 0.01 for the same one: it works in millimeters. */
const MM = 1000;

const smoothed = (geometry) => {
  for (const name of Object.keys(geometry.attributes)) if (name !== 'position') geometry.deleteAttribute(name);
  return mergeVertices(toCreasedNormals(geometry, CREASE)).scale(1 / MM, 1 / MM, 1 / MM);
};

/** So many points on a circle, as [x, z]. */
export const circle = (radiusM, points = 96, [x, z] = [0, 0]) => Array.from({ length: points }, (_, i) => [x + radiusM * Math.cos((i / points) * 2 * Math.PI), z - radiusM * Math.sin((i / points) * 2 * Math.PI)]);

/** A plate that lies on Y = 0, with its edges broken. Its outline and its holes are [x, z] points, seen from above. */
export function plate(outline, thicknessM, { holes = [], edgeM = 0.0007 } = {}) {
  const flat = ([x, z]) => new Vector2(x * MM, -z * MM);
  const shape = new Shape(outline.map(flat));
  shape.holes = holes.map((hole) => new Path(hole.map(flat)));
  const edge = edgeM * MM;
  const made = new ExtrudeGeometry(shape, { depth: thicknessM * MM - 2 * edge, steps: 1, curveSegments: 1, bevelEnabled: edge > 0, bevelThickness: edge, bevelSize: edge, bevelOffset: -edge, bevelSegments: 1 });
  return smoothed(made.translate(0, 0, edge).rotateX(-Math.PI / 2));
}

/**
 * The outline of a cam, as a milling cutter of the size of its roller leaves it. Seen from above, it turns clockwise, and its roller is
 * at `facesDeg`, counterclockwise from the right. `radiusAt`: from the axis to the middle of the roller, for each angle of the cam.
 */
export function camOutline(radiusAt, facesDeg, rollerM, points = 360) {
  const RAD = Math.PI / 180;
  const way = Array.from({ length: 1440 }, (_, i) => ({ angle: facesDeg + i / 4, radius: radiusAt(i / 4) }));
  return Array.from({ length: points }, (_, i) => {
    const to = (i / points) * 360;
    let nearest = Infinity;
    for (const { angle, radius } of way) {
      const aside = radius * Math.sin((angle - to) * RAD);
      const along = radius * Math.cos((angle - to) * RAD);
      if (along > 0 && Math.abs(aside) < rollerM) nearest = Math.min(nearest, along - Math.sqrt(rollerM ** 2 - aside ** 2));
    }
    return [nearest * Math.cos(to * RAD), -nearest * Math.sin(to * RAD)];
  });
}

/** A ring that lies on Y = 0, as high as `heightAt` says for each angle: a cam for what rides on top of it. */
export function crown(innerM, outerM, heightAt, points = 360) {
  const corners = [];
  const ring = (i) => {
    const angle = (i / points) * 2 * Math.PI;
    const at = (radius, y) => [radius * Math.cos(angle) * MM, y * MM, -radius * Math.sin(angle) * MM];
    const top = heightAt((i / points) * 360);
    return [at(innerM, 0), at(innerM, top), at(outerM, top), at(outerM, 0)];
  };
  for (let i = 0; i < points; i++) {
    const [now, next] = [ring(i), ring((i + 1) % points)];
    for (let k = 0; k < 4; k++) {
      const [a, b, c, d] = [now[k], now[(k + 1) % 4], next[k], next[(k + 1) % 4]];
      corners.push(...a, ...b, ...c, ...b, ...d, ...c);
    }
  }
  return smoothed(new BufferGeometry().setAttribute('position', new BufferAttribute(Float32Array.from(corners), 3)));
}

/** The bytes of a `.glb` with this mesh alone. */
export function glb(geometry, generator) {
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  const [position, normal, index] = [geometry.getAttribute('position'), geometry.getAttribute('normal'), geometry.getIndex()];
  const data = [position, normal, { array: Uint16Array.from(index.array) }].map(({ array }) => Buffer.from(array.buffer, array.byteOffset, array.byteLength));
  if (position.count > 65535) throw new Error('Too many points for one mesh.');
  const padded = data.map((one) => Buffer.concat([one, Buffer.alloc((4 - (one.length % 4)) % 4)]));
  let from = 0;
  const json = {
    asset: { version: '2.0', generator }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: position.count, type: 'VEC3', min: min.toArray().map(Math.fround), max: max.toArray().map(Math.fround) },
      { bufferView: 1, componentType: 5126, count: normal.count, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, count: index.count, type: 'SCALAR' },
    ],
    bufferViews: data.map(({ length }, i) => ({ buffer: 0, byteOffset: (from += i > 0 ? padded[i - 1].length : 0), byteLength: length })),
    buffers: [{ byteLength: padded.reduce((sum, { length }) => sum + length, 0) }],
  };
  const text = Buffer.from(JSON.stringify(json));
  const chunks = [[Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, ' ')]), 0x4e4f534a], [Buffer.concat(padded), 0x004e4942]].map(([body, type]) => {
    const head = Buffer.alloc(8);
    head.writeUInt32LE(body.length, 0);
    head.writeUInt32LE(type, 4);
    return Buffer.concat([head, body]);
  });
  const head = Buffer.alloc(12);
  head.write('glTF', 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + chunks.reduce((sum, { length }) => sum + length, 0), 8);
  return Buffer.concat([head, ...chunks]);
}

/** JSON to be read by people too: what fits goes on one line. */
export function pretty(value, indent = '', width = 190) {
  const inline = (one) => {
    if (Array.isArray(one)) return `[${one.map(inline).join(', ')}]`;
    if (typeof one !== 'object' || one === null) return JSON.stringify(one);
    const entries = Object.entries(one).filter(([, part]) => part !== undefined);
    return entries.length === 0 ? '{}' : `{ ${entries.map(([key, part]) => `${JSON.stringify(key)}: ${inline(part)}`).join(', ')} }`;
  };
  const line = inline(value);
  if (typeof value !== 'object' || value === null || indent.length + line.length <= width) return line;
  const deeper = `${indent}  `;
  if (!Array.isArray(value)) return `{\n${Object.entries(value).filter(([, part]) => part !== undefined).map(([key, part]) => `${deeper}${JSON.stringify(key)}: ${pretty(part, deeper, width)}`).join(',\n')}\n${indent}}`;
  // Long lists of points: as many on a line as there is room for.
  if (value.every((one) => Array.isArray(one) && one.every((part) => typeof part === 'number'))) {
    const lines = [deeper];
    for (const point of value.map(inline)) {
      if (lines.at(-1).length + point.length + 2 > width) lines.push(deeper);
      lines[lines.length - 1] += `${lines.at(-1) === deeper ? '' : ' '}${point},`;
    }
    return `[\n${lines.join('\n').slice(0, -1)}\n${indent}]`;
  }
  return `[\n${value.map((part) => deeper + pretty(part, deeper, width)).join(',\n')}\n${indent}]`;
}
