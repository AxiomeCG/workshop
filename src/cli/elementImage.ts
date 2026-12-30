/// <reference types="node" />
/** A small picture of an element for the library, drawn without a graphics card: what is seen of it, on white. */

import { deflateSync, crc32 } from 'node:zlib';
import { Box3, Color, Vector3 } from 'three';
import type { Piece } from '../model/loadScene';

const SIZE = 360;
/** Drawn larger, then made smaller: smooth edges. */
const FINE = 2;
const FROM = new Vector3(0.72, 0.42, 1).normalize();
const LIGHT = new Vector3(0.2, 0.85, 0.5).normalize();
const PLAIN = '#C9CCD2';

export function pictureOf(pieces: Piece[]): Buffer {
  const seen = pieces.filter((piece) => piece.seen);
  const right = new Vector3(0, 1, 0).cross(FROM).normalize();
  const up = FROM.clone().cross(right);
  const point = new Vector3();
  const flat = seen.map(({ geometry }) => {
    const plain = geometry.getIndex() ? geometry.toNonIndexed() : geometry;
    const { array, count } = plain.getAttribute('position');
    const result = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      point.fromArray(array, i * 3);
      result.set([point.dot(right), point.dot(up), point.dot(FROM)], i * 3);
    }
    return result;
  });
  const bounds = new Box3();
  for (const points of flat) for (let i = 0; i < points.length; i += 3) bounds.expandByPoint(point.fromArray(points, i));
  const size = SIZE * FINE;
  const center = bounds.getCenter(new Vector3());
  const span = bounds.getSize(new Vector3());
  const zoom = (size * 0.86) / Math.max(span.x, span.y, 1e-6);

  const depth = new Float32Array(size * size).fill(-Infinity);
  const pixels = new Uint8Array(size * size * 3).fill(255);
  const [a, b, c, normal, rgb] = [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Color()];
  const light = new Vector3(LIGHT.dot(right), LIGHT.dot(up), LIGHT.dot(FROM));
  seen.forEach(({ look }, k) => {
    rgb.setStyle('material' in look ? look.material.color : (look.color ?? PLAIN));
    // As it is written, and not in linear light: the shade is only there to read the form.
    const [r, g, bl] = [...rgb.convertLinearToSRGB()] as [number, number, number];
    const points = flat[k]!;
    for (let i = 0; i + 8 < points.length; i += 9) {
      const corners = [a, b, c].map((corner, j) => {
        corner.fromArray(points, i + j * 3).sub(center);
        return corner.set(corner.x * zoom + size / 2, size / 2 - corner.y * zoom, corner.z * zoom);
      });
      normal.fromArray(points, i + 3).sub(point.fromArray(points, i)).cross(new Vector3().fromArray(points, i + 6).sub(point)).normalize();
      const shade = 0.62 + 0.38 * Math.abs(normal.dot(light));
      const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      if (Math.abs(area) < 1e-9) continue;
      const [x0, x1] = [Math.max(0, Math.floor(Math.min(...corners.map(({ x }) => x)))), Math.min(size - 1, Math.ceil(Math.max(...corners.map(({ x }) => x))))];
      const [y0, y1] = [Math.max(0, Math.floor(Math.min(...corners.map(({ y }) => y)))), Math.min(size - 1, Math.ceil(Math.max(...corners.map(({ y }) => y))))];
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const [px, py] = [x + 0.5, y + 0.5];
          const u = ((c.x - b.x) * (py - b.y) - (c.y - b.y) * (px - b.x)) / area;
          const v = ((a.x - c.x) * (py - c.y) - (a.y - c.y) * (px - c.x)) / area;
          const w = 1 - u - v;
          if (u < 0 || v < 0 || w < 0) continue;
          const z = u * a.z + v * b.z + w * c.z;
          const at = y * size + x;
          if (z <= depth[at]!) continue;
          depth[at] = z;
          pixels.set([r * shade * 255, g * shade * 255, bl * shade * 255], at * 3);
        }
      }
    }
  });

  const rows = Buffer.alloc(SIZE * (SIZE * 3 + 1));
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      for (let k = 0; k < 3; k++) {
        let sum = 0;
        for (let j = 0; j < FINE * FINE; j++) sum += pixels[((y * FINE + Math.floor(j / FINE)) * size + x * FINE + (j % FINE)) * 3 + k]!;
        rows[y * (SIZE * 3 + 1) + 1 + x * 3 + k] = Math.round(sum / (FINE * FINE));
      }
    }
  }
  return png(SIZE, SIZE, rows);
}

function png(width: number, height: number, rows: Buffer): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  // 8 bits for each of red, green and blue.
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
