import { act, createRoot, extend, type ReconcilerRoot } from '@react-three/fiber';
import * as THREE from 'three';
import { Box3, Mesh, Vector3, type Group, type Object3D, type WebGLRenderer } from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { laserBox } from '../../demos/laserBox';
import type { MachineId } from '../../model/assemblySchema';
import { LASER_S } from '../../model/laserCutting';
import { BED_TOP_M, LaserScene } from '../LaserScene';

extend(THREE as unknown as Parameters<typeof extend>[0]);

const canvas = document.createElement('canvas');
const renderer = {
  domElement: canvas, render() {}, setPixelRatio() {}, setSize() {}, dispose() {}, forceContextLoss() {},
  shadowMap: {}, xr: { addEventListener() {}, removeEventListener() {} },
} as unknown as WebGLRenderer;

const { manifest } = laserBox;
const spec = manifest.laserSpec!;
const clock = { current: 0 };
const onProgress = vi.fn();
let root: ReconcilerRoot<HTMLCanvasElement>;
let scene: Object3D;
let frame: () => Promise<void>;

const show = async (cutting: boolean, machine: MachineId = 'xtool-s1') => {
  await act(async () => {
    const store = root.render(<LaserScene manifest={manifest} cutting={cutting} clock={clock} machine={machine} onProgress={onProgress} />);
    scene = store.getState().scene;
    let now = 0;
    frame = () => act(async () => store.getState().advance((now += 16)));
  });
  await frame();
};
const at = async (progress: number) => {
  clock.current = progress * LASER_S;
  await frame();
  scene.updateMatrixWorld(true);
};
const named = <T extends Object3D>(name: string) => scene.getObjectByName(name) as T;
const drawn = (name: string) => named<Mesh>(name).geometry.drawRange.count;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // jsdom has no 2D canvas, and says so each time.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  clock.current = 0;
  onProgress.mockClear();
  root = createRoot(canvas);
  await root.configure({ gl: renderer, frameloop: 'never', size: { width: 10, height: 10, top: 0, left: 0 } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('has a honeycomb of 498 × 319 mm, with the sheet on it and all its lines', async () => {
  await show(false);
  await at(0.5);
  const size = new Box3().setFromObject(named('honeycomb')).getSize(new Vector3()).multiplyScalar(1000);
  expect([size.x, size.z].map(Math.round)).toEqual([498, 319]);
  const sheet = new Box3().setFromObject(named('waste'));
  expect(sheet.min.y).toBeCloseTo(BED_TOP_M, 5);
  expect((sheet.max.y - sheet.min.y) * 1000).toBeCloseTo(3, 3);
  expect(Math.max(sheet.max.x, -sheet.min.x)).toBeLessThanOrEqual(0.249);
  expect(Math.max(sheet.max.z, -sheet.min.z)).toBeLessThanOrEqual(0.1595);
  for (const line of ['plan-cut', 'plan-score', 'plan-raster']) expect(named(line), line).toBeDefined();
  expect(named('gantry')).toBeUndefined();
});

it('engraves first, then cuts: the head is where it burns, and the marks stay', async () => {
  await show(true);
  await at(0.2);
  const [burnt, cut] = [drawn('burnt'), drawn('cut')];
  expect(burnt).toBeGreaterThan(0);
  expect(cut).toBe(0);
  const lid = spec.paths.find(({ partId }) => partId === 'lid')!;
  const head = named('laser-head').position;
  expect(head.x * 1000).toBeGreaterThan(lid.xMm);
  expect(head.x * 1000).toBeLessThan(lid.xMm + lid.wMm);
  // The bridge carries the head.
  expect(named('bridge').position.z).toBeCloseTo(head.z, 9);
  expect(head.y).toBeCloseTo(BED_TOP_M + 0.003, 9);
  await at(0.7);
  expect(drawn('burnt')).toBeGreaterThan(burnt);
  expect(drawn('cut')).toBeGreaterThan(0);
  expect(onProgress).toHaveBeenLastCalledWith(expect.closeTo(0.7, 6));
});

it('ends with six panels: the rest of the sheet is gone, and the beam is off', async () => {
  await show(true);
  await at(1);
  expect(named('waste').visible).toBe(false);
  expect(named<Group>('beam').visible).toBe(false);
  for (const { partId } of spec.paths) expect(named(`panel-${partId}`).visible).toBe(true);
  expect(onProgress).toHaveBeenLastCalledWith(1);
  // Back to the sheet: the slider also goes the other way.
  await at(0.6);
  expect(named('waste').visible).toBe(true);
});

it('shows an empty bed when there is nothing to cut', async () => {
  const empty = { ...manifest, laserSpec: { ...spec, paths: [] } };
  for (const cutting of [false, true]) {
    await act(async () => void (scene = root.render(<LaserScene manifest={empty} cutting={cutting} clock={clock} machine="xtool-s1" onProgress={onProgress} />).getState().scene));
    expect(named('honeycomb')).toBeDefined();
    expect(named('sheet')).toBeUndefined();
  }
});

it('gives all its memory back', async () => {
  await show(true);
  await at(0.5);
  const kept = new Set<Mesh['geometry']>();
  scene.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    kept.add(node.geometry);
    node.geometry.addEventListener('dispose', () => kept.delete(node.geometry));
  });
  const [ours] = [['waste', 'burnt', 'kerf', 'cut', ...spec.paths.map(({ partId }) => `panel-${partId}`)].map((name) => named<Mesh>(name).geometry)];
  await act(async () => void root.render(null));
  expect(ours.filter((geometry) => kept.has(geometry))).toEqual([]);
});
