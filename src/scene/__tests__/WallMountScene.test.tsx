/// <reference types="node" />
import { act, createRoot, extend, type ReconcilerRoot } from '@react-three/fiber';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { Box3, BoxGeometry, Vector3, type WebGLRenderer } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANCHOR_SIZES, parseManifest, WALL_MATERIAL_IDS, type AnchorSize, type WallMaterialId } from '../../model/assemblySchema';
import type { Assembly } from '../../model/loadAssembly';
import { WALL_S, withWall } from '../../model/wallMount';
import { WALLS } from '../../physics/wallAnchorPhysics';
import { flakeAt } from '../TryWall';
import { blockGeometry, slabGeometry, wallCut } from '../wallGeometry';
import { PUFFS, puffAt, wallShot, WallMountScene } from '../WallMountScene';

extend(THREE as unknown as Parameters<typeof extend>[0]);

const raw = parseManifest(JSON.parse(readFileSync('public/demos/cabinet/assembly.json', 'utf8')));
/** Boxes stand for the meshes of the files. */
const assemblyOn = (wall: WallMaterialId, pick?: { size?: AnchorSize; count?: number }): Assembly => ({
  manifest: withWall(raw, wall, pick),
  geometries: new Map(raw.parts.map(({ id, dimensionsMm: { x, y, z }, assembledCenterM }) => [id, new BoxGeometry(x / 1000, y / 1000, z / 1000).translate(...assembledCenterM)])),
  source: 'bundle',
});

describe('the five walls', () => {
  it.each(WALL_MATERIAL_IDS.flatMap((wall) => ANCHOR_SIZES.map((size) => [wall, size] as const)))('%s, %s: is there from its face to its back, with a hole that takes its anchor', (wall, size) => {
    const { slabs, blocks, depth } = wallCut(wall, size);
    const { anchors, thicknessMm } = WALLS[wall];
    const anchor = anchors[size];
    const bored = slabs.filter((slab) => slab.bored);
    expect(Math.min(...bored.map(({ from }) => from))).toBe(0);
    // What the anchor goes through is bored, and the bit goes that far.
    for (const { from } of bored) expect(from).toBeLessThan(anchor.holeMm);
    expect(Math.max(...bored.map(({ to }) => to))).toBeGreaterThanOrEqual(Math.min(thicknessMm, anchor.holeMm));
    const all = new Box3();
    for (const geometry of [...slabs.map((slab) => slabGeometry(slab, anchor.drillMm / 2, [[-280, 0]])), ...blocks.map(blockGeometry)]) {
      geometry.computeBoundingBox();
      all.union(geometry.boundingBox!);
      expect(geometry.getAttribute('position').array.every(Number.isFinite)).toBe(true);
    }
    // Nothing stands out of the face, or on this side of the cut.
    expect(all.max.z).toBeCloseTo(0, 6);
    expect(all.max.x).toBeCloseTo(0, 6);
    expect(all.min.z).toBeCloseTo(-depth / 1000, 6);
  });

  it.each([2, 3, 4])('no stud and no web stands where one of %i anchors opens', (count) => {
    const others = Array.from({ length: count - 1 }, (_, i): [number, number] => [(-280 * (i + 1)) / (count - 1), 0]);
    for (const [wall, clearMm] of [['placo-ba13', 20], ['placo-double', 20], ['hollow-brick', 5]] as const) {
      // What is right across, as the board on the other side, is not in the way.
      const upright = wallCut(wall, 'medium', others).blocks.filter(({ x: [from, to] }) => to - from < 60);
      expect(upright.length).toBeGreaterThan(0);
      for (const { x: [from, to] } of upright) for (const [x] of [[0, 0], ...others] as [number, number][]) expect(x + clearMm <= from || x - clearMm >= to, `${wall}: ${from} to ${to}, anchor at ${x}`).toBe(true);
    }
  });

  it('a board of BA13 is 12.5 mm of card and gypsum, and leaves 48 mm free behind it', () => {
    const { slabs, blocks } = wallCut('placo-ba13');
    expect(slabs.map(({ look, from, to }) => [look, from, to])).toEqual([['paper', 0, 0.5], ['gypsum', 0.5, 12], ['paper', 12, 12.5]]);
    expect(blocks.find(({ far }) => far)!.z).toEqual([-73, -60.5]);
  });
});

describe('the dust', () => {
  it('comes out of the hole into the room, and has settled when the act ends', () => {
    let seen = 0;
    for (let i = 0; i < PUFFS; i++) {
      expect(puffAt(i, 0.3)).toBeNull();
      expect(puffAt(i, 1 - 1e-4)).toBeNull();
      const puff = puffAt(i, 0.65);
      if (!puff) continue;
      seen++;
      expect(puff.at.z).toBeGreaterThan(0);
      expect(puff.at.length()).toBeLessThan(0.12);
    }
    expect(seen).toBeGreaterThan(20);
  });

  it('bits of plaster fall from the crater to the floor, and stay there', () => {
    const hole = [0.14, 1.61, -0.16] as [number, number, number];
    for (let i = 0; i < 20; i++) {
      expect(flakeAt(i, 0, hole, 0).distanceTo(new Vector3(...hole))).toBeLessThan(0.02);
      expect(flakeAt(i, 3, hole, 0).y).toBeLessThan(0.01);
      expect(flakeAt(i, 3, hole, 0)).toEqual(flakeAt(i, 9, hole, 0));
      expect(flakeAt(i, 3, hole, 0).z).toBeGreaterThan(-0.16);
    }
  });
});

it('is looked at from behind the board while the anchor opens, then as a whole', () => {
  const manifest = withWall(raw, 'placo-ba13');
  const shots = [0, 1, 2, 3].map((group) => wallShot(manifest, group));
  expect(shots.map(({ direction }) => Math.sign(direction.z))).toEqual([1, 1, -1, 1]);
  const [, , opens, whole] = shots.map(({ bounds }) => bounds.getSize(new Vector3()).length());
  expect(opens).toBeLessThan(0.25);
  expect(whole).toBeGreaterThan(0.6);
});

describe('the step in the 3D view', () => {
  const canvas = document.createElement('canvas');
  const renderer = {
    domElement: canvas, render() {}, setRenderTarget() {}, setPixelRatio() {}, setSize() {}, dispose() {}, forceContextLoss() {}, shadowMap: {},
    xr: { addEventListener() {}, removeEventListener() {} },
  } as unknown as WebGLRenderer;
  let root: ReconcilerRoot<HTMLCanvasElement>;
  let store: ReturnType<typeof root.render>;
  const clock = { current: 0 };
  const onProgress = vi.fn();

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    document.body.replaceChildren(document.createElement('div'));
    document.body.firstElementChild!.append(canvas);
    root = createRoot(canvas);
    onProgress.mockReset();
    await root.configure({ gl: renderer, frameloop: 'never', size: { width: 10, height: 10, top: 0, left: 0 } });
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const at = async (percent: number) => {
    clock.current = (percent / 100) * WALL_S;
    await act(async () => store.getState().advance(performance.now()));
    const { scene } = store.getState();
    scene.updateMatrixWorld(true);
    return scene;
  };
  const show = async (wall: WallMaterialId, pick?: { size?: AnchorSize; count?: number }) => {
    await act(async () => void (store = root.render(<WallMountScene assembly={assemblyOn(wall, pick)} clock={clock} onProgress={onProgress} />)));
  };
  const seen = (scene: THREE.Object3D, name: string) => scene.getObjectByName(name)?.visible ?? false;

  it('shows each thing in its act, and the wings against the board at the end', async () => {
    await show('placo-ba13');
    let scene = await at(14);
    expect(['drill', 'dust', 'anchor', 'pliers', 'piece'].map((name) => seen(scene, name))).toEqual([true, true, false, false, false]);
    scene = await at(49);
    expect(['drill', 'dust', 'anchor', 'pliers', 'piece'].map((name) => seen(scene, name))).toEqual([false, false, true, false, false]);
    scene = await at(75);
    expect(['anchor', 'pliers', 'piece'].map((name) => seen(scene, name))).toEqual([true, true, false]);
    const wing = new Box3().setFromObject(scene.getObjectByName('Wing0')!, true);
    // In the frame of the model, the back of the board is at -0.16 - 0.0125.
    expect(wing.max.z).toBeLessThan(-0.1725);
    expect(wing.max.z).toBeGreaterThan(-0.1745);
    scene = await at(100);
    expect(seen(scene, 'piece')).toBe(true);
    expect(scene.getObjectByName('piece')!.position.z).toBe(0);
    expect(onProgress).toHaveBeenLastCalledWith(1);
  });

  it('sets every anchor that was asked for, in its own size', async () => {
    const widthOf = (scene: THREE.Object3D) => new Box3().setFromObject(scene.getObjectByName('Collar')!, true).getSize(new Vector3()).x;
    await show('placo-ba13', { size: 'medium', count: 2 });
    const medium = widthOf(await at(49));
    await show('placo-ba13', { size: 'large', count: 4 });
    const scene = await at(49);
    let anchors = 0;
    scene.traverse(({ name }) => void (name === 'anchor' && anchors++));
    expect(anchors).toBe(4);
    expect(widthOf(scene) / medium).toBeCloseTo(1.2, 3);
    // The tools work at one of them.
    expect(scene.getObjectsByProperty('name', 'pliers')).toHaveLength(1);
  });

  it.each(WALL_MATERIAL_IDS)('%s: is made and freed without a trace', async (wall) => {
    const live = new Set<unknown>();
    const [make, free] = [vi.spyOn(THREE.BufferGeometry.prototype, 'setAttribute'), vi.spyOn(THREE.BufferGeometry.prototype, 'dispose')];
    await show(wall);
    const scene = await at(90);
    scene.getObjectByName('wall')!.traverse((node) => node instanceof THREE.Mesh && live.add(node.geometry));
    expect(live.size).toBeGreaterThan(1);
    await act(async () => void root.render(null));
    const freed = new Set(free.mock.contexts);
    for (const geometry of live) expect(freed.has(geometry as THREE.BufferGeometry)).toBe(true);
    make.mockRestore();
  });
});
