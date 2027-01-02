import { act, createRoot, extend, type ReconcilerRoot } from '@react-three/fiber';
import * as THREE from 'three';
import { Box3, BoxGeometry, Mesh, Vector3, type BufferAttribute, type LineSegments, type Material, type Object3D, type WebGLRenderer } from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { crystalHolder } from '../../demos/crystalHolder';
import type { PrinterId } from '../../model/assemblySchema';
import { proceduralAssembly, type Assembly } from '../../model/loadAssembly';
import { clockOfLayer, LAYERS_S, PRINTERS } from '../../model/printing';
import { planPlates } from '../../model/printPlates';
import { AT_THE_PLATE, shotOfMarks } from '../stageCamera';
import { assembledAt, PLATE_TOP_M, PrintScene, type PrintShows } from '../PrintScene';

// The labels need a page around the canvas.
vi.mock('../ToolAtWork', () => ({ Tag: ({ title }: { title: string }) => <group name={`tag:${title}`} /> }));
vi.mock('../MarkTag', () => ({ MarkTag: ({ title }: { title: string }) => <group name={`tag:${title}`} /> }));

extend(THREE as unknown as Parameters<typeof extend>[0]);

const canvas = document.createElement('canvas');
const renderer = {
  domElement: canvas, render() {}, setPixelRatio() {}, setSize() {}, dispose() {}, forceContextLoss() {},
  shadowMap: {}, xr: { addEventListener() {}, removeEventListener() {} },
} as unknown as WebGLRenderer;

const holder = proceduralAssembly(crystalHolder);
/** A tray that stands, two plugs and a mast of 300 mm: all of it lies on the plate, but for the mast. */
const kit = ((): Assembly => {
  const sizes = { tray: [120, 90, 6], 'plug-a': [20, 20, 20], 'plug-b': [30, 12, 20], mast: [90, 300, 290] } as const;
  const [part] = holder.manifest.parts;
  return {
    ...holder,
    manifest: { ...holder.manifest, parts: Object.keys(sizes).map((id) => ({ ...part!, id, name: id })) },
    geometries: new Map(Object.entries(sizes).map(([id, [x, y, z]]) => [id, new BoxGeometry(x / 1000, y / 1000, z / 1000).translate(0.4, 0.2, -0.3)])),
  };
})();
let assembly = holder;
const clock = { current: 0 };
const onLayer = vi.fn();
let root: ReconcilerRoot<HTMLCanvasElement>;
let scene: Object3D;
let frame: () => Promise<void>;

const show = async (printing: boolean, printer: PrinterId = 'bambu-a1', shows: PrintShows = {}) => {
  await act(async () => {
    const [plate] = planPlates(assembly, printer).plates;
    const store = root.render(<PrintScene assembly={assembly} plate={plate!} printing={printing} clock={clock} printer={printer} onLayer={onLayer} {...shows} />);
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
  assembly = holder;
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

it('names the part that is alone on a plate', async () => {
  await show(false);
  expect(named(`tag:${holder.manifest.parts.find(({ id }) => id === 'case')!.name}`)).toBeTruthy();
});

it('lays several parts apart, on the side they are printed on, with their names, and none over the edge', async () => {
  assembly = kit;
  for (const printer of Object.keys(PRINTERS) as PrinterId[]) {
    await show(false, printer);
    await at(3);
    const sheet = new Box3().setFromObject(named('sheet'));
    const boxes = ['tray', 'plug-a', 'plug-b'].map((id) => {
      const box = new Box3().setFromObject(named(`tag:${id}`).parent!.parent!);
      expect(box.min.y).toBeCloseTo(PLATE_TOP_M, 5);
      for (const axis of ['x', 'z'] as const) {
        expect(box.min[axis]).toBeGreaterThan(sheet.min[axis]);
        expect(box.max[axis]).toBeLessThan(sheet.max[axis]);
      }
      return box;
    });
    expect(boxes[0]!.max.y - boxes[0]!.min.y).toBeCloseTo(0.006, 5);
    boxes.forEach((box, i) => boxes.slice(i + 1).forEach((other) => expect(box.intersectsBox(other)).toBe(false)));
    expect(named('tag:mast')).toBeUndefined();
  }
});

it('turns a part by the least angle too, when it only fits on the plate that way', async () => {
  const part = { ...holder.manifest.parts.find(({ id }) => id === 'case')!, print: { down: [0, -1, 0] as [number, number, number] } };
  for (const degrees of [-0.005, 0.005]) {
    assembly = { ...holder, manifest: { ...holder.manifest, parts: [part] }, geometries: new Map([[part.id, new BoxGeometry(0.256, 0.01, 0.256).rotateY((degrees * Math.PI) / 180)]]) };
    await show(false);
    await at(3);
    const { x, z } = new Box3().setFromObject(named(`tag:${part.name}`).parent!.parent!).getSize(new Vector3()).multiplyScalar(1000);
    expect(Math.max(x, z), `${degrees}°`).toBeLessThan(256.002);
  }
});

it('prints them together, and the nozzle goes from one to the next', async () => {
  assembly = kit;
  await show(true);
  const total = planPlates(kit, 'bambu-a1').plates[0]!.layers;
  const over = new Set<number>();
  for (let s = 0; s < 8; s += 0.4) {
    await at(s);
    const nozzle = named('nozzle').position;
    let which = 0;
    scene.traverse((node) => {
      if (node.name !== 'printed') return;
      const { min, max } = new Box3().setFromObject(node);
      which++;
      if (nozzle.x > min.x - 1e-4 && nozzle.x < max.x + 1e-4 && nozzle.z > min.z - 1e-4 && nozzle.z < max.z + 1e-4) over.add(which);
    });
  }
  expect(over.size).toBeGreaterThan(1);
  // The low parts are finished before the tall one.
  await at(clockOfLayer(total - 1, total));
  const line = named<LineSegments>('layer').geometry;
  const xs = Array.from({ length: line.drawRange.count }, (_, i) => (line.getAttribute('position') as BufferAttribute).getX(i));
  expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(0.0301);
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

/** Some corners of a part, in millimeters where it is assembled. */
const cornersOf = (id: string, which: number[]) => {
  const position = assembly.geometries.get(id)!.getAttribute('position');
  return which.map((i) => new Vector3().fromBufferAttribute(position, i).multiplyScalar(1000));
};
const points = (name: string) => {
  const shown = named<Mesh>(name);
  const position = shown.geometry.getAttribute('position');
  return Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i).applyMatrix4(shown.matrixWorld));
};

it('shows what a check found on the part as it lies, whichever way it was turned', async () => {
  assembly = kit;
  const [plate] = planPlates(kit, 'bambu-a1').plates;
  expect(plate!.parts.filter(({ turn }) => Math.abs(turn.w) < 0.99).length).toBeGreaterThan(0);
  for (const { part: { id } } of plate!.parts) {
    const corners = cornersOf(id, [0, 1, 2]);
    const atMm = corners[0]!.toArray();
    await show(false, 'bambu-a1', { shown: { title: 'Overhang', marks: [{ partId: id, atMm, faces: corners.flatMap((one) => one.toArray()) }, { partId: 'mast', atMm }] } });
    await at(3);
    // The same corners of the part itself, where it is drawn.
    const drawn = named('tag:Overhang').parent!.parent!.parent!.getObjectByProperty('type', 'Mesh') as Mesh;
    const position = drawn.geometry.getAttribute('position');
    const expected = [0, 1, 2].map((i) => new Vector3().fromBufferAttribute(position, i).applyMatrix4(drawn.matrixWorld));
    points('mark-faces').forEach((point, i) => expect(point.distanceTo(expected[i]!)).toBeLessThan(1e-6));
    // Its names would be in the way, and what is on no plate is not shown.
    expect(named(`tag:${id}`)).toBeUndefined();
    // A touch there gives the place back.
    const placed = plate!.parts.find(({ part }) => part.id === id)!;
    const local = expected[0]!.clone().applyMatrix4(drawn.parent!.matrixWorld.clone().invert());
    expect(new Vector3(...assembledAt(local, placed.turn)).distanceTo(corners[0]!)).toBeLessThan(0.006);
  }
});

it('shows nothing of it while the layers go up', async () => {
  const [corner] = cornersOf('case', [0]);
  await show(true, 'bambu-a1', { shown: { title: 'Overhang', marks: [{ partId: 'case', atMm: corner!.toArray() }] }, cube: { partIds: ['case'], atMm: corner!.toArray(), sizeMm: 30 } });
  expect(named('tag:Overhang')).toBeUndefined();
  expect(named('cube')).toBeUndefined();
});

it('draws the cube of a test piece along the axes of the plate', async () => {
  assembly = kit;
  const [corner] = cornersOf('tray', [0]);
  await show(false, 'bambu-a1', { cube: { partIds: ['tray'], atMm: corner!.toArray(), sizeMm: 24 } });
  await at(3);
  expect(sizeMm('cube')).toEqual([24, 24, 24]);
  const drawn = named('cube').parent!.getObjectByProperty('type', 'Mesh') as Mesh;
  const expected = new Vector3().fromBufferAttribute(drawn.geometry.getAttribute('position'), 0).applyMatrix4(drawn.matrixWorld);
  expect(new Box3().setFromObject(named('cube')).getCenter(new Vector3()).distanceTo(expected)).toBeLessThan(1e-6);
});

it('looks at it from its own side, near enough to see it, and far enough to know the part', async () => {
  assembly = kit;
  const [plate] = planPlates(kit, 'bambu-a1').plates;
  await show(false);
  await at(3);
  for (const { part: { id }, sizeMm: [w, h, d] } of plate!.parts) {
    const mesh = named(`tag:${id}`).parent!.parent!.getObjectByProperty('type', 'Mesh') as Mesh;
    const middle = new Box3().setFromObject(mesh).getCenter(new Vector3());
    for (const i of [0, 7, 14, 21]) {
      const [corner] = cornersOf(id, [i]);
      const place = new Vector3().fromBufferAttribute(mesh.geometry.getAttribute('position'), i).applyMatrix4(mesh.matrixWorld);
      const { bounds, direction } = shotOfMarks(kit, plate!, [{ partId: id, atMm: corner!.toArray() }])!;
      expect(bounds!.clone().expandByScalar(1e-6).containsPoint(place)).toBe(true);
      const side = bounds!.getSize(new Vector3());
      expect(Math.max(side.x, side.y, side.z) * 1000).toBeGreaterThanOrEqual(Math.max(w, h, d) / 3 - 0.01);
      // Never from under the plate, and not through the part.
      expect(direction!.y).toBeGreaterThan(0.2);
      expect(direction!.clone().setY(0).dot(place.clone().sub(middle).setY(0))).toBeGreaterThan(0);
    }
  }
  expect(shotOfMarks(kit, plate!, [{ partId: 'mast', atMm: [0, 0, 0] }])).toBeNull();
  // In the middle of a part, no side is better.
  const tray = plate!.parts.find(({ part }) => part.id === 'tray')!;
  const center = new Box3().setFromBufferAttribute(kit.geometries.get('tray')!.getAttribute('position') as BufferAttribute).getCenter(new Vector3()).multiplyScalar(1000);
  expect(shotOfMarks(kit, plate!, [{ partId: tray.part.id, atMm: center.toArray() }])!.direction!.distanceTo(AT_THE_PLATE)).toBeLessThan(1e-6);
});
