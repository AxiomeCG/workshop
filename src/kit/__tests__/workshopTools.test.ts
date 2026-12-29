import { Box3, Mesh, Vector3, type BufferGeometry, type Material, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { TOOL_IDS } from '../../model/assemblySchema';
import { createTool, type ToolId } from '../workshopTools';

const KIT: ToolId[] = [
  'circular-saw', 'miter-saw', 'drill-driver', 'hole-saw', 'jigsaw', 'orbital-sander', 'bar-clamp', 'wood-glue', 'mallet', 'tape-measure',
];

const boxMm = (object: Object3D) => {
  object.updateWorldMatrix(true, true);
  const box = new Box3().setFromObject(object, true);
  return { min: box.min.multiplyScalar(1000), max: box.max.multiplyScalar(1000), size: box.getSize(new Vector3()) };
};
const resources = (object: Object3D) => {
  const found = new Set<BufferGeometry | Material>();
  object.traverse((node) => {
    if (node instanceof Mesh) found.add(node.geometry).add(node.material);
  });
  return found;
};

describe('the kit', () => {
  it('has the ten tools of the workshop, and the two keys a manifest may ask for', () => {
    expect([...TOOL_IDS].sort()).toEqual([...KIT, 'hex-key', 'screwdriver'].sort());
  });

  /** Longest side of each tool, in millimeters: what the real one measures. */
  const LONGEST: Record<ToolId, [number, number]> = {
    'circular-saw': [220, 380],
    'miter-saw': [350, 700],
    'drill-driver': [170, 320],
    'hole-saw': [170, 320],
    jigsaw: [180, 320],
    'orbital-sander': [130, 260],
    'bar-clamp': [400, 700],
    'wood-glue': [150, 260],
    mallet: [250, 380],
    'tape-measure': [250, 700],
    'hex-key': [50, 130],
    screwdriver: [90, 130],
  };

  it.each(TOOL_IDS)('%s is as large as the real one, and gives everything back', (id) => {
    const tool = createTool(id);
    const { size } = boxMm(tool.group);
    const longest = Math.max(size.x, size.y, size.z);
    expect(longest).toBeGreaterThan(LONGEST[id][0]);
    expect(longest).toBeLessThan(LONGEST[id][1]);
    const all = resources(tool.group);
    expect(all.size).toBeGreaterThan(2);
    const freed = new Set<unknown>();
    for (const one of all) (one as Material).addEventListener('dispose', () => freed.add(one));
    tool.dispose();
    expect(freed.size).toBe(all.size);
  });

  it.each(TOOL_IDS)('%s acts at its origin and stays above it, but for what enters the wood', (id) => {
    const depthMm = 18;
    const { min, max } = boxMm(createTool(id, { depthMm, spanMm: 300 }).group);
    const enters = ['circular-saw', 'jigsaw'].includes(id) ? depthMm + 12 : ['bar-clamp', 'miter-saw'].includes(id) ? 90 : 0.5;
    expect(min.y).toBeGreaterThanOrEqual(-enters);
    expect(min.y).toBeLessThanOrEqual(0.01);
    expect(max.y).toBeGreaterThan(20);
  });
});

describe('the sizes asked for', () => {
  const named = (id: ToolId, name: string, options: Parameters<typeof createTool>[1]) =>
    boxMm(createTool(id, options).group.getObjectByName(name)!);

  it.each([3, 8, 12])('the bit of the drill is Ø %d mm, and long enough for the hole', (diameterMm) => {
    const { min, max } = named('drill-driver', 'bit', { diameterMm, depthMm: 40 });
    expect(max.x - min.x).toBeCloseTo(diameterMm, 1);
    expect(min.y).toBeCloseTo(0, 3);
    expect(max.y).toBeGreaterThan(40);
  });

  it.each([32, 68])('the cup of the hole saw is Ø %d mm, hollow and deep enough', (diameterMm) => {
    const { min, max } = named('hole-saw', 'cup', { diameterMm, depthMm: 18 });
    expect(max.x - min.x).toBeCloseTo(diameterMm, 0);
    expect(min.y).toBeCloseTo(0, 3);
    expect(max.y).toBeGreaterThan(18);
  });

  it.each([180, 420, 900])('the pads of the clamp are %d mm apart', (spanMm) => {
    const fixed = named('bar-clamp', 'pad-fixed', { spanMm });
    const moving = named('bar-clamp', 'pad-moving', { spanMm });
    expect(moving.min.y - fixed.max.y).toBeCloseTo(spanMm, 2);
  });

  it.each([120, 600])('the tape is pulled out to %d mm', (spanMm) => {
    const { min, max } = named('tape-measure', 'tape', { spanMm });
    expect(max.x - min.x).toBeCloseTo(spanMm, 2);
  });

  it('the circular saw cuts just through the board', () => {
    expect(named('circular-saw', 'blade', { depthMm: 18 }).min.y).toBeCloseTo(-21, 0);
  });
});
