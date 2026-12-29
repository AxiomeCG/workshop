import { act, createRoot, extend, type ReconcilerRoot } from '@react-three/fiber';
import * as THREE from 'three';
import { Box3, Mesh, Vector3, type BufferAttribute, type LineSegments, type Material, type Object3D, type WebGLRenderer } from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { crystalHolder } from '../../demos/crystalHolder';
import type { PrinterId } from '../../model/assemblySchema';
import { proceduralAssembly } from '../../model/loadAssembly';
import { clockOfLayer, LAYERS_S } from '../../model/printing';
import { PLATE_TOP_M, PrintScene } from '../PrintScene';

extend(THREE as unknown as Parameters<typeof extend>[0]);

const canvas = document.createElement('canvas');
const renderer = {
  domElement: canvas, render() {}, setPixelRatio() {}, setSize() {}, dispose() {}, forceContextLoss() {},
  shadowMap: {}, xr: { addEventListener() {}, removeEventListener() {} },
} as unknown as WebGLRenderer;

const assembly = proceduralAssembly(crystalHolder);
const clock = { current: 0 };
const onLayer = vi.fn();
let root: ReconcilerRoot<HTMLCanvasElement>;
let scene: Object3D;
let frame: () => Promise<void>;

const show = async (printing: boolean, printer: PrinterId = 'bambu-a1') => {
  await act(async () => {
    const store = root.render(<PrintScene assembly={assembly} printing={printing} clock={clock} printer={printer} onLayer={onLayer} />);
    scene = store.getState().scene;
    let now = 0;
    frame = () => act(async () => store.getState().advance((now += 16)));
  });
  await frame();
};
const at = async (seconds: number) => {
  clock.current = seconds;
  await frame();
  scene.updateMatrixWorld(true);
};
const named = <T extends Object3D>(name: string) => scene.getObjectByName(name) as T;
const sizeMm = (name: string) => new Box3().setFromObject(named(name)).getSize(new Vector3()).multiplyScalar(1000).toArray().map(Math.round);
/** What the printed part keeps: all that is under this height, over the plate. */
const cutMm = () => ((named<Mesh>('printed').material as Material).clippingPlanes![0]!.constant - PLATE_TOP_M) * 1000;
const nozzleMm = () => (named('nozzle').getWorldPosition(new Vector3()).y - PLATE_TOP_M) * 1000;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // jsdom has no 2D canvas, and says so each time.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  clock.current = 0;
  onLayer.mockClear();
  root = createRoot(canvas);
  await root.configure({ gl: renderer, frameloop: 'never', size: { width: 10, height: 10, top: 0, left: 0 } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('has the plate of the printer at full size', async () => {
  await show(false);
  scene.updateMatrixWorld(true);
  expect(sizeMm('sheet')).toEqual([256, 0, 256]);
  await show(false, 'prusa-mk4');
  scene.updateMatrixWorld(true);
  expect(sizeMm('sheet')).toEqual([250, 0, 210]);
});

it('lays the case in the middle of the plate, and leaves the tube out', async () => {
  await show(false);
  await at(3);
  const parts: Mesh[] = [];
  scene.traverse((node) => node instanceof Mesh && [...assembly.geometries.values()].includes(node.geometry) && parts.push(node));
  expect(parts.map(({ geometry }) => geometry)).toEqual([assembly.geometries.get('case')]);
  const box = new Box3().setFromObject(parts[0]!);
  expect(box.min.y).toBeCloseTo(PLATE_TOP_M, 5);
  expect(box.getCenter(new Vector3()).setY(0).length()).toBeLessThan(1e-4);
});

it('grows layer by layer, with the nozzle on the last one', async () => {
  await show(true);
  for (const layer of [10, 142, 300]) {
    await at(clockOfLayer(layer, 490));
    expect(cutMm()).toBeCloseTo(layer * 0.2, 3);
    expect(nozzleMm()).toBeCloseTo(layer * 0.2, 0);
    // The nozzle is over the plastic: on a point of the outline of that layer.
    const { x, z } = named('nozzle').position;
    const line = named<LineSegments>('layer').geometry;
    const points = line.getAttribute('position') as BufferAttribute;
    const nearest = Math.min(...Array.from({ length: line.drawRange.count }, (_, i) => Math.hypot(points.getX(i) - x, points.getZ(i) - z)));
    expect(nearest).toBeLessThan(1e-6);
    expect(onLayer).toHaveBeenLastCalledWith(layer);
  }
});

it('ends with the whole case, and the head goes away from it', async () => {
  await show(true);
  await at(LAYERS_S + 1);
  expect(cutMm()).toBeGreaterThanOrEqual(98);
  expect(nozzleMm()).toBeGreaterThan(98 + 20);
  expect(named<LineSegments>('layer').geometry.drawRange.count).toBe(0);
  expect(onLayer).toHaveBeenLastCalledWith(490);
});
