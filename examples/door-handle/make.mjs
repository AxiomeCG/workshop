/** Writes the meshes of this test piece, in meters, Y up: `node examples/door-handle/make.mjs`. A leaf on a foot, and a lever that a hand turns. */

import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BoxGeometry, BufferAttribute, BufferGeometry, CylinderGeometry, QuadraticBezierCurve3, Vector3 } from 'three';

const SIDES = 32;
const at = (x, y, z) => new Vector3(x, y, z);

/** A round bar along a way, closed at both ends: one solid, with no face inside of it. */
function bar(way, radius) {
  const rings = way.map((point, i) => {
    const along = way[Math.min(i + 1, way.length - 1)].clone().sub(way[Math.max(i - 1, 0)]).normalize();
    const up = at(0, 1, 0);
    const side = along.clone().cross(up).normalize();
    return Array.from({ length: SIDES }, (_, k) => {
      const turn = (k / SIDES) * Math.PI * 2;
      return point.clone().addScaledVector(up, Math.cos(turn) * radius(i)).addScaledVector(side, Math.sin(turn) * radius(i));
    });
  });
  const corners = [];
  for (let i = 0; i + 1 < rings.length; i++) {
    for (let k = 0; k < SIDES; k++) {
      const [a, b, c, d] = [rings[i][k], rings[i][(k + 1) % SIDES], rings[i + 1][k], rings[i + 1][(k + 1) % SIDES]];
      corners.push(a, b, c, b, d, c);
    }
  }
  for (let k = 0; k < SIDES; k++) {
    corners.push(way[0], rings[0][(k + 1) % SIDES], rings[0][k]);
    corners.push(way.at(-1), rings.at(-1)[k], rings.at(-1)[(k + 1) % SIDES]);
  }
  return new BufferGeometry().setFromPoints(corners);
}

/** Out of the leaf, round a bend, then along it. */
function lever() {
  const [y, front] = [0.45, 0.02];
  const out = [at(0.17, y, front), at(0.17, y, front + 0.04)];
  const bend = new QuadraticBezierCurve3(at(0.17, y, front + 0.042), at(0.17, y, front + 0.06), at(0.15, y, front + 0.06)).getPoints(10);
  const grip = Array.from({ length: 10 }, (_, i) => at(0.148 - (i * 0.118) / 9, y, front + 0.06));
  const round = Array.from({ length: 6 }, (_, i) => 0.0098 * Math.sin(((i + 1) * Math.PI) / 14));
  const way = [...out, ...bend, ...grip, ...round.map((by) => at(0.03 - by, y, front + 0.06))];
  return bar(way, (i) => (i < way.length - round.length ? 0.01 : 0.01 * Math.cos(((i - (way.length - round.length) + 1) * Math.PI) / 14)));
}

const PARTS = {
  leaf: new BoxGeometry(0.44, 0.7, 0.04).translate(0, 0.39, 0),
  foot: new BoxGeometry(0.5, 0.04, 0.4).translate(0, 0.02, 0),
  rose: new CylinderGeometry(0.026, 0.026, 0.008, 48).rotateX(Math.PI / 2).translate(0.17, 0.45, 0.024),
  lever: lever(),
};

function glb(geometry) {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  flat.computeVertexNormals();
  flat.computeBoundingBox();
  const position = flat.getAttribute('position');
  const data = [position, flat.getAttribute('normal')].map(({ array }) => Buffer.from(new BufferAttribute(Float32Array.from(array), 3).array.buffer));
  const { min, max } = flat.boundingBox;
  const json = {
    asset: { version: '2.0', generator: 'examples/door-handle/make.mjs' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 } }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: position.count, type: 'VEC3', min: min.toArray().map(Math.fround), max: max.toArray().map(Math.fround) },
      { bufferView: 1, componentType: 5126, count: position.count, type: 'VEC3' },
    ],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: data[0].length }, { buffer: 0, byteOffset: data[0].length, byteLength: data[1].length }],
    buffers: [{ byteLength: data[0].length + data[1].length }],
  };
  const text = Buffer.from(JSON.stringify(json));
  const chunks = [[Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, ' ')]), 0x4e4f534a], [Buffer.concat(data), 0x004e4942]].map(([body, type]) => {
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

const folder = fileURLToPath(new URL('./parts/', import.meta.url));
mkdirSync(folder, { recursive: true });
for (const [name, geometry] of Object.entries(PARTS)) {
  writeFileSync(`${folder}${name}.glb`, glb(geometry));
  geometry.computeBoundingBox();
  const size = geometry.boundingBox.getSize(at(0, 0, 0)).multiplyScalar(1000);
  console.log(name, 'mm', size.toArray().map((side) => side.toFixed(2)).join(' '), 'center', geometry.boundingBox.getCenter(at(0, 0, 0)).toArray().map((side) => side.toFixed(4)).join(' '));
}
