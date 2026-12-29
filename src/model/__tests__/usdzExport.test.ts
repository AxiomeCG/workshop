// @vitest-environment node
import { BufferGeometry, Material, Mesh } from 'three';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { laserBox } from '../../demos/laserBox';
import { builtInAssembly, proceduralAssembly } from '../loadAssembly';
import { openInRoom, sceneForRoom, toUsdz } from '../usdzExport';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the USDZ of a model', () => {
  it('is an archive that Quick Look opens: a ZIP, nothing packed, its files on 64 bytes, the scene first', async () => {
    const usdz = await toUsdz(builtInAssembly());
    expect(usdz.byteLength).toBeGreaterThan(10_000);
    expect([...usdz.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const files = unzipSync(usdz);
    expect(Object.keys(files)[0]).toMatch(/\.usd[ac]$/);
    const view = new DataView(usdz.buffer, usdz.byteOffset, usdz.byteLength);
    for (let at = 0; view.getUint32(at, true) === 0x04034b50; ) {
      expect(view.getUint16(at + 8, true), 'stored as it is').toBe(0);
      const data = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
      expect(data % 64).toBe(0);
      at = data + view.getUint32(at + 18, true);
    }
  });

  it('stands on the floor in meters, with every part and its hardware', async () => {
    const assembly = builtInAssembly();
    const files = unzipSync(await toUsdz(assembly));
    const scene = new TextDecoder().decode(Object.values(files)[0]);
    expect(scene).toMatch(/metersPerUnit = 1\b/);
    expect(scene).toMatch(/upAxis = "Y"/);
    for (const { id } of assembly.manifest.parts) expect(scene).toContain(`"${id.replaceAll('-', '')}"`);
    expect(scene).toContain('slideleft');
  });

  it('shows the lid as it is now', () => {
    const box = proceduralAssembly(laserBox);
    const heightOf = (openings: Record<string, number>) => {
      const { scene, dispose } = sceneForRoom(box, openings);
      scene.updateMatrixWorld(true);
      const lid = scene.getObjectByName('lid') as Mesh;
      const { max } = lid.geometry.boundingBox!.clone().applyMatrix4(lid.matrixWorld);
      dispose();
      return max.y;
    };
    expect(heightOf({})).toBeCloseTo(0.085, 4);
    expect(heightOf({ 'lid-hinge': Math.PI / 2 })).toBeGreaterThan(0.2);
  });

  it('gives back what it made for the export, and nothing of the model on screen', async () => {
    const assembly = builtInAssembly();
    const own = new Set(assembly.geometries.values());
    const { scene, dispose } = sceneForRoom(assembly);
    const made = new Set<BufferGeometry | Material>();
    scene.traverse((node) => {
      if (node instanceof Mesh) made.add(node.geometry).add(node.material);
    });
    const freed = new Set<unknown>();
    for (const one of made) (one as Material).addEventListener('dispose', () => freed.add(one));
    dispose();
    const kept = [...made].filter((one) => !freed.has(one));
    expect(kept.every((one) => own.has(one as BufferGeometry))).toBe(true);
    expect(freed.size).toBeGreaterThan(3);
  });
});

it('hands the file to Quick Look with a link of its own, and forgets it later', async () => {
  vi.useFakeTimers();
  const clicked: Record<string, unknown>[] = [];
  const element = (tag: string) => {
    const one: Record<string, any> = { tag, children: [], append: (child: unknown) => one.children.push(child) };
    one.click = () => clicked.push({ ...one });
    return one;
  };
  vi.stubGlobal('document', { createElement: element });
  const made = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:workshop');
  const revoked = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  await openInRoom(builtInAssembly(), 'nightstand');
  expect(clicked).toHaveLength(1);
  expect(clicked[0]).toMatchObject({ tag: 'a', rel: 'ar', href: 'blob:workshop', download: 'nightstand.usdz' });
  // Safari only opens the viewer for a link around a picture.
  expect((clicked[0]!.children as { tag: string }[]).map(({ tag }) => tag)).toEqual(['img']);
  expect((made.mock.calls[0]![0] as Blob).type).toBe('model/vnd.usdz+zip');
  expect(revoked).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(revoked).toHaveBeenCalledWith('blob:workshop');
  vi.useRealTimers();
});
