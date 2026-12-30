/// <reference types="node" />
import { act, createRoot, extend, type ReconcilerRoot } from '@react-three/fiber';
import { readFileSync } from 'node:fs';
import { StrictMode, Suspense } from 'react';
import * as THREE from 'three';
import { PerspectiveCamera, Vector3, type WebGLRenderer } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { laserBox } from '../../demos/laserBox';
import { workshopStool } from '../../demos/workshopStool';
import { parseManifest } from '../../model/assemblySchema';
import { FILAMENTS, STAND_IN } from '../../model/filaments';
import { shine } from '../../model/lighting';
import { builtInAssembly, proceduralAssembly, type Assembly } from '../../model/loadAssembly';
import { withWall } from '../../model/wallMount';
import { readWalls } from '../../model/wallReading';
import * as physics from '../../physics/box3dWorld';
import { movingPartsAbove } from '../../physics/physicsSetup';
import { layoutPins } from '../pinLayout';
import { VIEW_DIRECTION } from '../cameraHome';
import type { LampView } from '../Lamps';
import TryScene, { type TrySceneProps } from '../TryScene';

extend(THREE as unknown as Parameters<typeof extend>[0]);

/** Enough of a renderer for React Three Fiber: jsdom has no WebGL, and nothing is drawn here. */
const canvas = document.createElement('canvas');
const renderer = {
  domElement: canvas,
  render() {},
  setRenderTarget() {},
  setPixelRatio() {},
  setSize() {},
  dispose() {},
  forceContextLoss() {},
  shadowMap: {},
  xr: { addEventListener() {}, removeEventListener() {} },
} as unknown as WebGLRenderer;

const assembly = builtInAssembly();
const [topZone, shelfZone] = assembly.manifest.loadZones;
const NONE = new Set<string>();
const props: TrySceneProps = {
  assembly,
  resetKey: 0,
  loadKg: 0,
  zone: topZone,
  heatmap: false,
  removed: NONE,
  openings: {},
  push: null,
  pins: false,
  room: false,
  onToggleJoint() {},
  onToggleLoad() {},
  onPushFromSide() {},
  onTilt() {},
};

let root: ReconcilerRoot<HTMLCanvasElement>;
let alive: Set<physics.WorkshopWorld>;
let made: number;
let store: () => ReturnType<typeof root.render>;

const show = (shown: TrySceneProps | null) =>
  act(async () => {
    await physics.loadBox3D();
    const rendered = root.render(
      <StrictMode>
        <Suspense fallback={null}>{shown && <TryScene {...shown} />}</Suspense>
      </StrictMode>,
    );
    store = () => rendered;
  });

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  alive = new Set();
  made = 0;
  const create = physics.createWorkshopWorld;
  vi.spyOn(physics, 'createWorkshopWorld').mockImplementation((...args) => {
    const world = create(...args);
    made++;
    alive.add(world);
    return { ...world, destroy: () => (alive.delete(world), world.destroy()) };
  });
  document.body.replaceChildren(document.createElement('div'));
  document.body.firstElementChild!.append(canvas);
  root = createRoot(canvas);
  await root.configure({ gl: renderer, frameloop: 'never', size: { width: 10, height: 10, top: 0, left: 0 } });
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('never holds more than one physics world, and gives the last one back when it goes away', async () => {
  await show(props);
  expect(alive.size).toBe(1);
  for (let resetKey = 1; resetKey <= 3; resetKey++) {
    const before = made;
    await show({ ...props, resetKey });
    expect(made).toBeGreaterThan(before);
    expect(alive.size).toBe(1);
  }

  const before = made;
  await show({ ...props, resetKey: 3, zone: shelfZone, removed: movingPartsAbove(assembly.manifest, shelfZone!) });
  expect(made).toBeGreaterThan(before);
  expect(alive.size).toBe(1);

  await show(null);
  expect(alive.size).toBe(0);
});

describe('a drawer taken by hand', () => {
  const POINTER = 7;
  const setCapture = vi.fn();
  const releaseCapture = vi.fn();
  const controls = () => ({ enabled: true, enableDamping: true, target: new Vector3(), object: { position: new Vector3() }, update() {} });
  let turning: ReturnType<typeof controls>;
  const seen = { onDragJoint: vi.fn(), onSnapJoint: vi.fn(), onDragging: vi.fn() };

  beforeEach(() => {
    for (const mock of [setCapture, releaseCapture, ...Object.values(seen)]) mock.mockReset();
    Object.assign(canvas, { setPointerCapture: setCapture, releasePointerCapture: releaseCapture });
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
  });

  const say = (type: string, x: number, pointerId = POINTER) =>
    act(async () => void canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId, clientX: x, clientY: 50 })));
  /** Pressed on the front of the drawer, and moved far enough not to be a click. */
  const drag = async () => {
    await show({ ...props, ...seen });
    turning = controls();
    await act(async () => store().getState().set({ controls: turning as never }));
    let group: THREE.Object3D | null = null;
    store().getState().scene.traverse((node) => node.userData.partId === 'drawer-front' && (group = node));
    type Handled = { __r3f?: { handlers: { onPointerDown?: (event: unknown) => void } } };
    while (group && !(group as Handled).__r3f?.handlers.onPointerDown) group = (group as THREE.Object3D).parent;
    await act(async () => (group as Handled).__r3f!.handlers.onPointerDown!({ stopPropagation() {}, button: 0, point: new Vector3(0, 0.4, 0.17), nativeEvent: { clientX: 50, clientY: 50, pointerId: POINTER } }));
    expect(setCapture).toHaveBeenCalledWith(POINTER);
    await say('pointermove', 70);
    expect(turning.enabled).toBe(false);
    expect(seen.onDragging.mock.calls).toEqual([[true]]);
  };
  const letGo = () => {
    expect(turning.enabled).toBe(true);
    expect(seen.onDragging.mock.calls).toEqual([[true], [false]]);
    expect(releaseCapture.mock.calls).toEqual([[POINTER]]);
  };

  it('gives the pointer back when it is let go', async () => {
    await drag();
    await say('pointerup', 70);
    letGo();
  });

  it('is let go when the pointer is lost, and does not close by itself', async () => {
    await drag();
    await say('lostpointercapture', 70, POINTER + 1);
    expect(turning.enabled).toBe(false);
    await say('lostpointercapture', 70);
    letGo();
    expect(seen.onSnapJoint).not.toHaveBeenCalled();
    const moves = seen.onDragJoint.mock.calls.length;
    await say('pointermove', 90);
    expect(seen.onDragJoint).toHaveBeenCalledTimes(moves);
  });

  it('is let go when the scene goes away, also when the pointer has already gone', async () => {
    await drag();
    releaseCapture.mockImplementation(() => {
      throw new DOMException('No such pointer', 'NotFoundError');
    });
    await show(null);
    letGo();
    await say('pointermove', 90);
    await say('pointerup', 90);
    letGo();
  });
});

describe('the pins', () => {
  const pins = () => [...document.querySelectorAll('.pin button')].map((button) => button.textContent).sort();
  const press = (label: string) =>
    act(async () => [...document.querySelectorAll<HTMLButtonElement>('.pin button')].find((b) => b.textContent === label)!.click());

  it('are three, and each one does what it says', async () => {
    const onToggleJoint = vi.fn();
    const onToggleLoad = vi.fn();
    const onPushFromSide = vi.fn();
    await show({ ...props, pins: true, onToggleJoint, onToggleLoad, onPushFromSide });
    expect(pins()).toEqual(['Drop 30 kg', 'Pull drawer', 'Push from side']);
    await press('Push from side');
    await press('Pull drawer');
    await press('Drop 30 kg');
    expect(onPushFromSide).toHaveBeenCalledTimes(1);
    expect(onToggleJoint).toHaveBeenCalledWith('drawer-slide');
    expect(onToggleLoad).toHaveBeenCalledTimes(1);
    await show({ ...props, pins: true, openings: { 'drawer-slide': 0.24 } });
    expect(pins()).toContain('Close drawer');
  });

  it('leave with the button of the dock, and the drawer one with the drawer', async () => {
    await show({ ...props, pins: true, zone: shelfZone, removed: movingPartsAbove(assembly.manifest, shelfZone!) });
    expect(pins()).toEqual(['Drop 30 kg', 'Push from side']);
    await show(props);
    expect(pins()).toEqual([]);
  });

  it('are fixed to what they name: the drawer one is in the group of the drawer', async () => {
    await show({ ...props, pins: true });
    const pin = store().getState().scene.getObjectByName('pin-joint:drawer-slide')!;
    const siblings: string[] = [];
    pin.parent!.traverse((node) => node.userData.partId && siblings.push(node.userData.partId));
    expect(siblings).toContain('drawer-front');
    expect(siblings).not.toContain('top-panel');
  });
});

describe('the pin of the push, from where the camera looks at first', () => {
  const SIZE = { width: 1100, height: 870 };
  const camera = new PerspectiveCamera(32, SIZE.width / SIZE.height, 0.02, 40);
  camera.position.set(0, 0.26, 0).addScaledVector(VIEW_DIRECTION, 1.9);
  camera.lookAt(0, 0.26, 0);
  camera.updateMatrixWorld();
  const onScreen = (point: Vector3) => {
    const { x, y } = point.clone().project(camera);
    return { x: ((x + 1) / 2) * SIZE.width, y: ((1 - y) / 2) * SIZE.height };
  };
  const dot = (name: string) => {
    const { scene } = store().getState();
    scene.updateMatrixWorld(true);
    return onScreen(scene.getObjectByName(name)!.getWorldPosition(new Vector3()));
  };

  it('is on the left edge of the side, not over the top', async () => {
    await show({ ...props, pins: true });
    const at = store().getState().scene.getObjectByName('pin-action:push')!.position;
    const side = assembly.geometries.get('side-left')!.boundingBox!;
    expect(side.clone().expandByScalar(0.002).containsPoint(at)).toBe(true);
    const push = dot('pin-action:push');
    const top = assembly.geometries.get('top-panel')!.boundingBox!;
    const corners = [0, 1, 2, 3].map((i) => onScreen(new Vector3(i & 1 ? top.max.x : top.min.x, top.max.y, i & 2 ? top.max.z : top.min.z)));
    expect(push.x).toBeLessThanOrEqual(Math.min(...corners.map(({ x }) => x)) + 2);
  });

  it.each([0, 0.24])('has a line that crosses no other, with the drawer open by %d m', async (opening) => {
    await show({ ...props, pins: true, openings: { 'drawer-slide': opening } });
    const drawer = store().getState().scene.getObjectByName('pin-joint:drawer-slide')!.parent!;
    drawer.position.z = opening;
    const pins = (['pin-action:push', 'pin-action:load', 'pin-joint:drawer-slide'] as const).map((name, i) => ({ ...dot(name), width: 170, height: 44, prefer: (['left', 'up', 'down'] as const)[i]! }));
    const boxes = layoutPins(pins, { x: 8, y: 8, width: SIZE.width - 16, height: SIZE.height - 16 });
    type Point = { x: number; y: number };
    const lines = pins.map((pin, i): [Point, Point] => {
      const box = boxes[i]!;
      return [pin, { x: Math.min(Math.max(pin.x, box.x), box.x + box.width), y: Math.min(Math.max(pin.y, box.y), box.y + box.height) }];
    });
    const turn = (a: Point, b: Point, c: Point) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
    const cross = ([a, b]: [Point, Point], [c, d]: [Point, Point]) => turn(a, b, c) !== turn(a, b, d) && turn(c, d, a) !== turn(c, d, b);
    for (const [i, j] of [[0, 1], [0, 2], [1, 2]] as const) expect(cross(lines[i]!, lines[j]!)).toBe(false);
  });
});

describe('the lamps of a model', () => {
  const led = { id: 'led', name: 'LED', positionM: [0, 0.06, 0], kelvin: 2700, lumens: 400 };
  /** The nightstand with a lamp between its feet, one of which lets light through. */
  const lit = (light: object = {}) => {
    const manifest = structuredClone(assembly.manifest) as any;
    manifest.lights = [{ ...led, ...light }];
    const leg = manifest.parts.find(({ id }: { id: string }) => id === 'leg-fl');
    manifest.materials.resin = { ...manifest.materials[leg.materialId], optics: 'not measured' };
    leg.materialId = 'resin';
    return { ...assembly, geometries: new Map(assembly.geometries), manifest: parseManifest(manifest) };
  };
  const on: LampView = { dark: true, off: NONE, percent: 100, walls: false, light: null };
  const named = <T extends THREE.Object3D>(name: string) => store().getState().scene.getObjectByName(name) as T | undefined;
  const count = (name: string) => {
    let found = 0;
    store().getState().scene.traverse((node) => void (node.name === name && found++));
    return found;
  };
  const meshOf = (partId: string) => {
    let found: THREE.Mesh | undefined;
    store().getState().scene.traverse((node) => void (node instanceof THREE.Mesh && node.userData.partId === partId && (found ??= node)));
    return found!;
  };
  /** With its walls read, as clear as natural PLA or as asked. */
  const lightOf = async (model: Assembly, optics = STAND_IN.optics!) => {
    const reading = (await readWalls(model))!;
    return { reading, now: shine(reading, { optics }), most: shine(reading, { optics: STAND_IN.optics! }) };
  };
  const showRead = async (shown: TrySceneProps) => {
    const light = await lightOf(shown.assembly);
    await show({ ...shown, lamps: { ...shown.lamps!, light } });
    return light;
  };
  let ms = 0;
  const frame = () => act(async () => void store().getState().advance((ms += 1000 / 60) / 1000));

  it('are not there for a model without any', async () => {
    await show(props);
    for (const name of ['lamp-light', 'walls-light', 'lamp-dot']) expect(named(name)).toBeUndefined();
  });

  it('shine as they are set: off, half way, in a lit room', async () => {
    const model = lit();
    const light = await lightOf(model);
    const power = async (lamps: object) => {
      await show({ ...props, assembly: model, lamps: { ...on, light, ...lamps } });
      return [named<THREE.PointLight>('lamp-light')!.intensity, named<THREE.PointLight>('walls-light')!.intensity, count('lamp-dot')] as const;
    };
    const full = await power({});
    expect(full[0]).toBeGreaterThan(0);
    expect(full[1]).toBeGreaterThan(0);
    expect(full[2]).toBe(1);
    const half = await power({ percent: 50 });
    expect(half[0] / full[0]).toBeCloseTo(0.5, 6);
    expect(half[1] / full[1]).toBeCloseTo(0.5, 6);
    expect(await power({ off: new Set(['led']) })).toEqual([0, 0, 0]);
    // 400 lm on the scale of a room of 400 lux.
    expect((await power({ dark: false }))[0]).toBeCloseTo((400 * 0.01) / (4 * Math.PI), 6);
  });

  it('light nothing behind them when they look one way, and twice as much ahead', async () => {
    const model = lit({ aim: [0, 1, 0], partId: 'drawer-front' });
    await show({ ...props, assembly: lit(), lamps: { ...on, dark: false } });
    const { intensity } = named<THREE.PointLight>('lamp-light')!;
    expect(named('lamp-shade')).toBeUndefined();
    await show({ ...props, assembly: model, lamps: { ...on, dark: false } });
    await frame();
    expect(named<THREE.PointLight>('lamp-light')!.intensity).toBeCloseTo(intensity * 2, 6);
    // Half of a ball, behind the lamp, that only its own shadows see.
    const shade = named<THREE.Mesh>('lamp-shade')!;
    const { y } = shade.getWorldPosition(new THREE.Vector3());
    const box = new THREE.Box3().setFromObject(shade);
    expect(box.max.y).toBeCloseTo(y, 4);
    // Far enough to be seen in the corners of the pictures of the shadow as well.
    expect(box.max.y - box.min.y).toBeGreaterThan(named<THREE.PointLight>('lamp-light')!.shadow.camera.near * Math.sqrt(3));
    const { shadow } = named<THREE.PointLight>('lamp-light')!;
    expect([shadow.camera.layers, named<THREE.PointLight>('walls-light')!.shadow.camera.layers, store().getState().camera.layers].map((layers) => shade.layers.test(layers))).toEqual([true, false, false]);
  });

  it('show what another filament makes of them: a white one is dimmer, on the walls and around, and the old mesh is freed', async () => {
    const model = lit();
    const [natural, white] = [await lightOf(model), await lightOf(model, FILAMENTS.find(({ id }) => id === 'pla-white')!.optics!)];
    const shown = async (light: LampView['light']) => {
      await show({ ...props, assembly: model, lamps: { ...on, light } });
      const { geometry } = meshOf('leg-fl');
      return { geometry, bright: (geometry.getAttribute('glow').array as Float32Array).reduce((sum, one) => sum + one, 0), around: named<THREE.PointLight>('walls-light')!.intensity, lamp: named<THREE.PointLight>('lamp-light')!.intensity };
    };
    const before = await shown(natural);
    const freed = vi.fn();
    before.geometry.addEventListener('dispose', freed);
    const after = await shown(white);
    expect(after.bright).toBeLessThan(before.bright * 0.9);
    expect(white!.now.walls).toBeLessThan(natural!.now.walls * 0.9);
    expect(after.around / before.around).toBeCloseTo(white!.now.walls / natural!.now.walls, 6);
    // The view is not set again for it.
    expect(after.lamp).toBe(before.lamp);
    expect(freed).toHaveBeenCalled();
  });

  it('go along with the drawer they are in', async () => {
    await show({ ...props, assembly: lit({ partId: 'drawer-front' }), lamps: on });
    const around: string[] = [];
    named('lamp-light')!.parent!.parent!.traverse((node) => node.userData.partId && around.push(node.userData.partId));
    expect(around).toContain('drawer-front');
    expect(around).not.toContain('top-panel');
  });

  it('are stopped by what is opaque, but not by the part they are in, nor twice by a wall that shines', async () => {
    const model = lit({ partId: 'drawer-front' });
    await showRead({ ...props, assembly: model, lamps: on });
    await frame();
    const [lamp, walls] = ['lamp-light', 'walls-light'].map((name) => named<THREE.PointLight>(name)!.shadow.camera.layers);
    const inTheWay = (partId: string) => [lamp, walls].map((one) => meshOf(partId).layers.test(one!));
    expect(inTheWay('drawer-front')).toEqual([false, true]);
    expect(inTheWay('leg-fl')).toEqual([true, false]);
    expect(inTheWay('top-panel')).toEqual([true, true]);
    // The camera still sees all of them.
    for (const { id } of model.manifest.parts) expect(meshOf(id).layers.test(store().getState().camera.layers)).toBe(true);
  });

  it('draw their shadows again when something moves, and only then: a phone rests while nothing does', async () => {
    const model = lit();
    await showRead({ ...props, assembly: model, lamps: on });
    // It comes to rest first.
    for (let i = 0; i < 90; i++) await frame();
    const { shadow } = named<THREE.PointLight>('lamp-light')!;
    expect(shadow.autoUpdate).toBe(false);
    shadow.needsUpdate = false;
    await frame();
    await frame();
    expect(shadow.needsUpdate).toBe(false);
    meshOf('top-panel').position.x += 0.01;
    meshOf('top-panel').updateMatrixWorld();
    await frame();
    expect(shadow.needsUpdate).toBe(true);
  });

  it('leave their place to the colors of the walls, with how thick these are', async () => {
    const { reading } = await showRead({ ...props, assembly: lit(), lamps: { ...on, dark: false, percent: 0, walls: true } });
    expect(reading.walls.map(({ solid }) => solid.id)).toEqual(['leg-fl']);
    expect(count('wall-colors')).toBe(1);
    expect(count('lamp-dot')).toBe(0);
    const { geometry } = named<THREE.Mesh>('wall-colors')!;
    expect(geometry.getAttribute('color').count).toBe(geometry.getAttribute('position').count);
  });
});

describe('the actor of the scenario', () => {
  const [daily, , scale] = assembly.manifest.tryIt!.scenarios;
  const actor = () => store().getState().scene.getObjectByName('actor');

  it('goes with the drawer it holds, and leaves with it', async () => {
    await show({ ...props, actor: daily!.actor });
    const siblings: string[] = [];
    actor()!.parent!.traverse((node) => node.userData.partId && siblings.push(node.userData.partId));
    expect(siblings).toContain('drawer-front');
    await show({ ...props, actor: daily!.actor, zone: shelfZone, removed: movingPartsAbove(assembly.manifest, shelfZone!) });
    expect(actor()).toBeUndefined();
  });

  it('stands on the floor, not on the piece, with the two heights to compare', async () => {
    await show({ ...props, actor: scale!.actor });
    expect(actor()!.position.toArray()).toEqual(scale!.actor!.anchorM);
    expect([...document.querySelectorAll('.stage-tag strong')].map(({ textContent }) => textContent).sort()).toEqual(['1.75 m', '520 mm']);
    await show({ ...props, actor: null });
    expect(actor()).toBeUndefined();
  });

  it('is hit by nothing: the physics world is the same with it', async () => {
    await show({ ...props, actor: scale!.actor });
    expect(alive.size).toBe(1);
    expect([...alive][0]!.frameMassKg()).toBeCloseTo(assembly.manifest.parts.filter(({ group }) => group !== 'drawer').reduce((sum, { massKg }) => sum + massKg, 0), 3);
  });
});

/** jsdom has no 2D canvas either: the label of a weight and the face of a wall are drawn on nothing. */
const drawLabelsOnNothing = () =>
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(new Proxy({}, { get: () => () => ({ width: 0, addColorStop() {} }), set: () => true }) as never);

it('shows the dummy on the stool as its load: the blocks weigh, and are not seen in it', async () => {
  drawLabelsOnNothing();
  const stool = proceduralAssembly(workshopStool);
  const [sit] = stool.manifest.tryIt!.scenarios;
  const seen = () => {
    const blocks: boolean[] = [];
    store().getState().scene.traverse((node) => {
      if (node.name === 'weight') blocks.push(node.visible);
    });
    return blocks;
  };
  const seated: TrySceneProps = { ...props, assembly: stool, zone: stool.manifest.loadZones[0], loadKg: 75, actor: sit!.actor, clip: 'Sit' };
  await show({ ...seated, clip: 'Idle' });
  expect(seen().length).toBeGreaterThan(0);
  expect(seen().every(Boolean)).toBe(true);
  await show(seated);
  expect(seen().length).toBeGreaterThan(0);
  expect(seen().some(Boolean)).toBe(false);
});

it('pushes when the load has come to rest, however late the page is', async () => {
  const pushedAt: number[] = [];
  let steps = 0;
  // In place of the count of the worlds.
  vi.restoreAllMocks();
  drawLabelsOnNothing();
  const create = physics.createWorkshopWorld;
  vi.spyOn(physics, 'createWorkshopWorld').mockImplementation((...args) => {
    const world = create(...args);
    return { ...world, step: () => (steps++, world.step()), push: (impulse) => (pushedAt.push(steps), world.push(impulse)) };
  });
  let now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const run = (seconds: number) =>
    act(async () => {
      for (let i = 0; i < seconds * 60; i++) store().getState().advance((now += 1000 / 60) / 1000);
    });
  await show(props);
  // Both timers of the scenario come in the same frame: the push is 1.9 s after the load in the manifest.
  await show({ ...props, loadKg: 30 });
  steps = 0;
  await show({ ...props, loadKg: 30, push: { id: 1, direction: 'side', multiplier: 4, afterLoadS: 1.9 } });
  await run(1.5);
  expect(pushedAt).toEqual([]);
  await run(1.5);
  expect(pushedAt).toHaveLength(1);
  expect(pushedAt[0]! * physics.STEP_S).toBeCloseTo(1.9, 1);
});

describe('the hardware', () => {
  let now = 5000;
  const run = (seconds: number) =>
    act(async () => {
      for (let i = 0; i < seconds * 60; i++) store().getState().advance((now += 1000 / 60) / 1000);
    });
  const find = (name: string, from: THREE.Object3D = store().getState().scene) => from.getObjectByName(name)!;
  const partsWith = (name: string) => {
    const ids: string[] = [];
    // The group of the body: the item, its place, and what holds them.
    let group = find(name).parent!;
    while (!group.children.some((child) => child.userData.partId)) group = group.parent!;
    group.traverse((node) => node.userData.partId && ids.push(node.userData.partId));
    return ids;
  };

  it('slides out with the drawer: the outer rail stays, the inner one goes all the way', async () => {
    await show(props);
    expect(partsWith('hardware-slide-left')).toContain('side-left');
    expect(partsWith('hardware-screw-drawer-left-1')).toContain('drawer-left');
    await show({ ...props, openings: { 'drawer-slide': 0.24 } });
    await run(2);
    for (const side of ['left', 'right']) {
      const slide = find(`hardware-slide-${side}`);
      expect(find('InnerRail', slide).position.z).toBeCloseTo(0.24, 2);
      expect(find('MiddleRail', slide).position.z).toBeCloseTo(0.12, 2);
      expect(find('OuterRail', slide).position.z).toBe(0);
    }
  });

  it('turns with the lid, whose pin says what it does', async () => {
    const box = proceduralAssembly(laserBox);
    const onToggleJoint = vi.fn();
    const boxProps: TrySceneProps = { ...props, assembly: box, zone: undefined, pins: true, onToggleJoint };
    await show(boxProps);
    const labels = () => [...document.querySelectorAll('.pin button')].map((button) => button.textContent);
    expect(labels()).toContain('Open lid');
    await act(async () => ([...document.querySelectorAll('.pin button')] as HTMLButtonElement[]).find(({ textContent }) => textContent === 'Open lid')!.click());
    expect(onToggleJoint).toHaveBeenCalledWith('lid-hinge');
    const angle = (95 * Math.PI) / 180;
    await show({ ...boxProps, openings: { 'lid-hinge': angle } });
    expect(labels()).toContain('Close lid');
    await run(3);
    const hinge = find('hardware-hinge-left');
    expect(find('MovingLeaf', hinge).rotation.x).toBeCloseTo(angle - Math.PI / 2, 1);
    expect(find('FixedLeaf', hinge).rotation.x).toBeCloseTo(0, 9);
    // The engraving goes with the lid, the hinge stays on the back.
    expect(partsWith('engraving')).toEqual(['lid']);
    expect(partsWith('hardware-hinge-left')).toContain('back');
  });
});

it('keeps the hand the right way up on the side of the user, however far the lid is open', async () => {
  const box = proceduralAssembly(laserBox);
  const { actor } = box.manifest.tryIt!.scenarios[0]!;
  const bone = (name: string) => store().getState().scene.getObjectByName(`mixamorigRightHand${name}`)!.getWorldPosition(new THREE.Vector3());
  let now = 9000;
  for (const degrees of [0, 45, 95]) {
    await show({ ...props, assembly: box, zone: undefined, actor, clip: actor!.clip, openings: { 'lid-hinge': (degrees * Math.PI) / 180 } });
    await act(async () => {
      for (let i = 0; i < 240; i++) store().getState().advance((now += 1000 / 60) / 1000);
    });
    const hand = store().getState().scene.getObjectByName('actor')!;
    hand.updateWorldMatrix(true, false);
    const direction = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).transformDirection(hand.matrixWorld);
    // The back of the hand is up, and its fingers point away from the user, who is at +Z.
    expect(direction(0, 1, 0).y, `back of the hand at ${degrees}°`).toBeGreaterThan(0.85);
    expect(direction(0, 0, 1).z, `fingers at ${degrees}°`).toBeLessThan(-0.85);
    const [wrist, knuckle, tip] = [bone(''), bone('Middle1'), bone('Index3')];
    expect(wrist.z - tip.z).toBeGreaterThan(0.06);
    expect(wrist.y).toBeLessThan(knuckle.y + 0.005);
  }
});

describe('the hand of a scenario', () => {
  const box = new THREE.BoxGeometry(0.1, 0.2, 0.15).translate(0, 0.1, 0);
  const base = JSON.parse(readFileSync('examples/door-handle/assembly.json', 'utf8'));
  const block: Assembly = {
    manifest: parseManifest({ ...base, joints: [], tryIt: undefined, steps: [], parts: [{ ...base.parts[1], id: 'box', massKg: 1, dimensionsMm: { x: 100, y: 200, z: 150 }, assembledCenterM: [0, 0.1, 0] }] }),
    geometries: new Map([['box', box]]), source: 'local',
  };
  const { grip } = JSON.parse(readFileSync('library/flat-palm/1/element.json', 'utf8'));
  const hand = {
    script: { acts: [{ atS: 0.1, grip: 'flat-palm@1', atM: [-0.05, 0.1, 0], approach: [1, 0, 0], thumb: [0, 1, 0] }, { atS: 1.5, moveM: [0.05, 0, 0], mostN: 15 }, { atS: 2.6, release: true }] },
    grips: new Map([['flat-palm@1', grip]]),
  } as unknown as NonNullable<TrySceneProps['hand']>;
  const palm = () => store().getState().scene.getObjectByName('hand:Palm');
  const advance = async (frames: number, from: number) => {
    await act(async () => {
      for (let i = 0; i < frames; i++) store().getState().advance((from + (i * 1000) / 60) / 1000);
    });
  };

  it('is drawn where the physics has it, once its scenario plays', async () => {
    box.computeBoundingBox();
    await show({ ...props, assembly: block, zone: undefined, hand });
    expect(palm()).toBeUndefined();
    await show({ ...props, assembly: block, zone: undefined, hand, script: {}, resetKey: 1 });
    await advance(30, 20_000);
    const [world] = alive;
    const start = world!.hand!.pose('Palm').position;
    expect(palm()!.position.distanceTo(new Vector3().copy(start))).toBeLessThan(1e-6);
    expect(palm()!.children.length).toBeGreaterThan(0);
    await advance(120, 21_000);
    expect(palm()!.position.x).toBeGreaterThan(start.x + 0.05);
    for (const bone of world!.hand!.bones) expect(store().getState().scene.getObjectByName(`hand:${bone}`), bone).toBeTruthy();
  });

  it('is shown at its end to who wants no movement', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    await show({ ...props, assembly: block, zone: undefined, hand, script: {}, resetKey: 2 });
    const [world] = alive;
    expect(world!.hand!.busy()).toBe(false);
    expect(world!.framePose().position.x).toBeGreaterThan(0.03);
    vi.unstubAllGlobals();
  });
});

describe('a cabinet on a wall', () => {
  const raw = parseManifest(JSON.parse(readFileSync('public/demos/cabinet/assembly.json', 'utf8')));
  const manifest = withWall(raw, 'placo-ba13');
  /** Boxes stand for the meshes of the files. */
  const cabinet: TrySceneProps['assembly'] = {
    manifest,
    geometries: new Map(manifest.parts.map(({ id, dimensionsMm: { x, y, z }, assembledCenterM }) => [id, new THREE.BoxGeometry(x / 1000, y / 1000, z / 1000).translate(...assembledCenterM)])),
    source: 'bundle',
  };
  const shelf = manifest.loadZones.find(({ id }) => id === 'shelf-load');
  let now = 20_000;
  const run = (seconds: number) =>
    act(async () => {
      for (let i = 0; i < seconds * 60; i++) store().getState().advance((now += 1000 / 60) / 1000);
    });
  const count = (name: string) => {
    let found = 0;
    store().getState().scene.traverse((node) => void (node.name === name && found++));
    return found;
  };

  it('tears out of BA13 once, leaves two craters, and is whole again on concrete', async () => {
    drawLabelsOnNothing();
    const onPullOut = vi.fn();
    const hung: TrySceneProps = { ...props, assembly: cabinet, zone: shelf, wall: 'placo-ba13', onPullOut };
    await show(hung);
    await run(1);
    expect([count('try-wall'), count('crater')]).toEqual([1, 0]);
    expect(onPullOut).not.toHaveBeenCalled();
    await show({ ...hung, loadKg: 35 });
    await run(3);
    expect(onPullOut).toHaveBeenCalledTimes(1);
    expect(count('crater')).toBe(2);
    await show({ ...hung, loadKg: 35, wall: 'concrete' });
    await run(3);
    expect(count('crater')).toBe(0);
    expect(onPullOut).toHaveBeenCalledTimes(1);
    expect(alive.size).toBe(1);
  });

  it('has as many anchors as there are, says how far apart they are, and leaves as many craters', async () => {
    drawLabelsOnNothing();
    const four: TrySceneProps['assembly'] = { ...cabinet, manifest: withWall(raw, 'placo-ba13', { size: 'small', count: 4 }) };
    const top = manifest.loadZones.find(({ id }) => id === 'top-load');
    const hung: TrySceneProps = { ...props, assembly: four, zone: top, wall: 'placo-ba13', pins: true };
    await show(hung);
    await run(1);
    expect([count('hardware-wall-anchor-4'), count('anchor-mark'), count('crater')]).toEqual([1, 4, 0]);
    expect([...document.querySelectorAll('.stage-measure')].map(({ textContent }) => textContent)).toEqual(['93', '93', '93']);
    expect(document.querySelectorAll('.stage-measure.tight')).toHaveLength(3);
    expect(document.querySelectorAll('.pin').length).toBeGreaterThan(1);

    await show({ ...hung, loadKg: 80, heatmap: true });
    await act(async () => store().getState().advance((now += 1000 / 60) / 1000));
    expect(count('heat-panel')).toBe(1);
    await run(4);
    expect(count('crater')).toBe(4);
    // What was said of a piece on the wall is no longer true: neither the pins, nor the stress of its top, nor the sizes.
    expect(document.querySelectorAll('.pin')).toHaveLength(0);
    expect([count('heat-panel'), count('anchor-mark')]).toEqual([0, 0]);
    expect(document.querySelectorAll('.stage-measure')).toHaveLength(0);
  });

  it('is hung again with its load when the anchors change', async () => {
    drawLabelsOnNothing();
    const onPullOut = vi.fn();
    const use = (size: 'medium' | 'large', count?: number): TrySceneProps => ({ ...props, assembly: { ...cabinet, manifest: withWall(raw, 'placo-ba13', { size, count }) }, zone: shelf, wall: 'placo-ba13', loadKg: 35, onPullOut });
    await show(use('large'));
    await run(3);
    expect([count('weight') > 0, onPullOut.mock.calls.length]).toEqual([true, 0]);
    // The load is still there on the smaller ones, and is too much for them.
    await show(use('medium'));
    await run(3);
    expect([count('crater'), onPullOut.mock.calls.length]).toEqual([2, 1]);
    await show(use('medium', 3));
    await run(3);
    expect([count('crater'), onPullOut.mock.calls.length]).toEqual([0, 1]);
  });

  it('has no wall and no anchor on the floor', async () => {
    await show({ ...props, assembly: cabinet, zone: shelf });
    expect(count('try-wall')).toBe(0);
    expect(count('hardware-wall-anchor-1')).toBe(0);
    await show({ ...props, assembly: cabinet, zone: shelf, wall: 'placo-ba13' });
    expect(count('hardware-wall-anchor-1')).toBe(1);
  });
});

it('puts the piece on a workbench when the manifest asks for one', async () => {
  const named = (name: string) => store().getState().scene.getObjectByName(name);
  await show({ ...props, room: true, environment: 'workbench' });
  expect([named('worktop'), named('room')].map(Boolean)).toEqual([true, false]);
});

it('adds the room to scale, and takes it away', async () => {
  const room = () => store().getState().scene.getObjectByName('room');
  await show(props);
  expect(room()).toBeUndefined();
  await show({ ...props, room: true });
  const names = room()!.children.map((child) => child.name).filter(Boolean);
  expect(names).toEqual(['wall', 'skirting', 'floor', 'lamp', 'books']);
  await show(props);
  expect(room()).toBeUndefined();
});
