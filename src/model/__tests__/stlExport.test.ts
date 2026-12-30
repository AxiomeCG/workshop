// @vitest-environment node
import { BoxGeometry, BufferGeometry, Float32BufferAttribute, Quaternion, Vector3 } from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { describe, expect, it } from 'vitest';
import { crystalHolder } from '../../demos/crystalHolder';
import { geometryToStl } from '../stlExport';

const HEADER = 84;
const TRIANGLE = 50;

function read(stl: ArrayBuffer) {
  const view = new DataView(stl);
  const count = view.getUint32(80, true);
  const vector = (at: number) => new Vector3(view.getFloat32(at, true), view.getFloat32(at + 4, true), view.getFloat32(at + 8, true));
  const triangles = Array.from({ length: count }, (_, i) => {
    const at = HEADER + i * TRIANGLE;
    return { normal: vector(at), corners: [vector(at + 12), vector(at + 24), vector(at + 36)] as const, attribute: view.getUint16(at + 48, true) };
  });
  const points = triangles.flatMap(({ corners }) => [...corners]);
  const min = points.reduce((low, point) => low.min(point), new Vector3(Infinity, Infinity, Infinity));
  const max = points.reduce((high, point) => high.max(point), new Vector3(-Infinity, -Infinity, -Infinity));
  /** Volume inside the skin: right only when it is closed and looks outwards. */
  const volumeMm3 = triangles.reduce((sum, { corners: [a, b, c] }) => sum + a.dot(b.clone().cross(c)) / 6, 0);
  return { count, triangles, min, max, volumeMm3 };
}

const box = () => new BoxGeometry(0.01, 0.03, 0.02).translate(0.5, 0.015, -0.2);

describe('a binary STL', () => {
  it('is 84 bytes, then 50 for each triangle', () => {
    const stl = geometryToStl(box());
    expect(stl.byteLength).toBe(HEADER + 12 * TRIANGLE);
    expect(read(stl).count).toBe(12);
    // A slicer takes a file that begins with this word for a text.
    expect(new TextDecoder().decode(new Uint8Array(stl, 0, 5))).not.toBe('solid');
    expect(read(stl).triangles.every(({ attribute }) => attribute === 0)).toBe(true);
  });

  it('is in millimeters with Z up, standing in the middle of the plate', () => {
    const { min, max } = read(geometryToStl(box()));
    expect(min.toArray().map((value) => Number(value.toFixed(3)))).toEqual([-5, -10, 0]);
    expect(max.toArray().map((value) => Number(value.toFixed(3)))).toEqual([5, 10, 30]);
  });

  it('has a normal of one unit out of each triangle, on the side its corners turn around', () => {
    const { triangles, volumeMm3 } = read(geometryToStl(box()));
    for (const { normal, corners: [a, b, c] } of triangles) {
      expect(normal.length()).toBeCloseTo(1, 5);
      expect(b.clone().sub(a).cross(c.clone().sub(a)).normalize().dot(normal)).toBeCloseTo(1, 5);
    }
    expect(volumeMm3).toBeCloseTo(10 * 20 * 30, 1);
  });

  it('is the same with an index and without, and leaves flat triangles out', () => {
    expect(new Uint8Array(geometryToStl(box().toNonIndexed()))).toEqual(new Uint8Array(geometryToStl(box())));
    const flat = new BufferGeometry();
    flat.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 2, 0, 0], 3));
    const stl = geometryToStl(flat);
    expect(stl.byteLength).toBe(HEADER + TRIANGLE);
    expect(read(stl).count).toBe(1);
  });

  it('is turned as the part lies on the plate, and still stands on it', () => {
    const onItsBack = read(geometryToStl(box(), new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2)));
    expect(onItsBack.min.toArray().map((value) => Number(value.toFixed(3)))).toEqual([-5, -15, 0]);
    expect(onItsBack.max.toArray().map((value) => Number(value.toFixed(3)))).toEqual([5, 15, 20]);
    expect(onItsBack.volumeMm3).toBeCloseTo(10 * 20 * 30, 1);
  });

  it('says so when there is nothing to print', () => {
    const empty = new BufferGeometry();
    empty.setAttribute('position', new Float32BufferAttribute([], 3));
    expect(() => geometryToStl(empty)).toThrow(/no triangle/i);
  });

  it('can be read by another program', () => {
    const parsed = new STLLoader().parse(geometryToStl(box()));
    expect(parsed.getAttribute('position').count).toBe(36);
  });
});

describe('the crystal case', () => {
  const stl = read(geometryToStl(crystalHolder.createGeometry('case')));

  it('is 32 × 34 × 98 mm on the plate', () => {
    expect(stl.max.clone().sub(stl.min).toArray().map((value) => Number(value.toFixed(2)))).toEqual([32, 34, 98]);
    expect(stl.min.z).toBeCloseTo(0, 6);
  });

  it('is closed: each edge is shared by two triangles that turn the same way', () => {
    const name = ({ x, y, z }: Vector3) => [x, y, z].map((value) => Math.round(value * 1e3)).join();
    const edges = new Map<string, number>();
    for (const { corners } of stl.triangles) {
      corners.forEach((corner, i) => {
        const key = `${name(corner)}>${name(corners[(i + 1) % 3]!)}`;
        edges.set(key, (edges.get(key) ?? 0) + 1);
      });
    }
    const open = [...edges].filter(([key, count]) => count !== 1 || edges.get(key.split('>').reverse().join('>')) !== 1);
    expect(open).toHaveLength(0);
  });

  it('weighs what the print says', () => {
    const { printSpec, materials, parts } = crystalHolder.manifest;
    const part = parts.find(({ id }) => id === 'case')!;
    const grams = (stl.volumeMm3 / 1000) * (materials[part.materialId]!.densityKgM3 / 1000);
    expect(grams).toBeCloseTo(printSpec!.grams, 0);
    expect(part.massKg * 1000).toBeCloseTo(grams, 1);
    expect(part.volumeCm3).toBeCloseTo(stl.volumeMm3 / 1000, 1);
  });

  it('needs no support: nothing hangs over by more than 45°', () => {
    const steepest = Math.sin((45.5 * Math.PI) / 180);
    const hanging = stl.triangles.filter(({ normal, corners }) => -normal.z > steepest && Math.max(...corners.map(({ z }) => z)) > 0.01);
    expect(hanging).toHaveLength(0);
  });
});
