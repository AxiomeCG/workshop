import { act, createRoot, extend, type ReconcilerRoot } from '@react-three/fiber';
import { Suspense } from 'react';
import * as THREE from 'three';
import { Matrix4, Vector3, type InstancedMesh, type Object3D, type WebGLRenderer } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildScene, type LoadedScene } from '../../model/loadScene';
import { parseScene } from '../../model/sceneFile';
import { loadBox3D } from '../../physics/box3dWorld';
import type { SceneReport } from '../../physics/scenePlay';
import { Things } from '../SceneStage';

extend(THREE as unknown as Parameters<typeof extend>[0]);

/** Enough of a renderer for React Three Fiber: jsdom has no WebGL, and nothing is drawn here. */
const canvas = document.createElement('canvas');
const renderer = { domElement: canvas, render() {}, setRenderTarget() {}, setPixelRatio() {}, setSize() {}, dispose() {}, forceContextLoss() {}, shadowMap: {}, xr: { addEventListener() {}, removeEventListener() {} } } as unknown as WebGLRenderer;
const SIZE = 1000;
const POINTER = 3;

const load = (scene: object): Promise<LoadedScene> =>
  buildScene(parseScene(JSON.stringify({ schemaVersion: '1.0', id: 'test', name: 'Test', camera: { fromM: [0, 1, 0.01], lookAtM: [0, 0, 0] }, ...scene })), async () => {
    throw new Error('Nothing to read.');
  });

let root: ReconcilerRoot<HTMLCanvasElement>;
let store: () => ReturnType<typeof root.render>;
let clockS: number;
const onEnd = vi.fn<(report: SceneReport) => void>();
const onTake = vi.fn();

const show = (scene: LoadedScene | null, playing = { run: 0, on: false, slow: false }) =>
  act(async () => {
    await loadBox3D();
    const rendered = root.render(<Suspense fallback={null}>{scene && <Things key={playing.run} scene={scene} playing={playing} onEnd={onEnd} onTake={onTake} viewResetKey={0} onCameraMoved={() => {}} />}</Suspense>);
    store = () => rendered;
  });
const pass = (seconds: number) =>
  act(async () => {
    for (const end = clockS + seconds; clockS < end; ) store().getState().advance((clockS += 1 / 60));
  });
const named = (name: string) => store().getState().scene.getObjectByName(name)!;
/** Where a point of the world is on screen. */
const onScreen = (point: Vector3) => {
  const { camera } = store().getState();
  camera.updateMatrixWorld();
  const { x, y } = point.clone().project(camera);
  return { clientX: ((x + 1) / 2) * SIZE, clientY: ((1 - y) / 2) * SIZE };
};
const press = async (item: string, point: Vector3) => {
  const { handlers } = (named(item) as Object3D & { __r3f: { handlers: { onPointerDown: (event: unknown) => void } } }).__r3f;
  await act(async () => handlers.onPointerDown({ stopPropagation() {}, button: 0, point, nativeEvent: { ...onScreen(point), pointerId: POINTER } }));
};
const say = (type: string, point: Vector3) => act(async () => void canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: POINTER, ...onScreen(point) })));

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  onEnd.mockReset();
  onTake.mockReset();
  clockS = 0;
  Object.assign(canvas, { setPointerCapture() {}, releasePointerCapture() {} });
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: SIZE, height: SIZE } as DOMRect);
  document.body.replaceChildren(document.createElement('div'));
  document.body.firstElementChild!.append(canvas);
  root = createRoot(canvas);
  await root.configure({ gl: renderer, frameloop: 'never', size: { width: SIZE, height: SIZE, top: 0, left: 0 } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a crank taken by hand', () => {
  const crank = {
    items: [
      { id: 'table', body: 'fixed', turnDeg: [0, 90, 0], shapes: [{ box: [0.5, 0.02, 0.5] }] },
      { id: 'crank', body: 'free', massKg: 0.1, atM: [0, 0.1, 0], turnDeg: [0, 30, 0], shapes: [{ box: [0.2, 0.01, 0.02], atM: [0.1, 0, 0] }] },
      { id: 'knob', body: 'free', massKg: 0.02, atM: [0.15, 0.13, -0.05], shapes: [{ cylinder: [0.01, 0.03] }] },
    ],
    // Its axis is given upside down, and the table it is on is turned: neither is to be seen.
    joints: [{ id: 'turn', pivot: 'crank', on: 'table', axis: [0, -1, 0], frictionNm: 0.01, byHand: true }, { id: 'spin', pivot: 'knob', on: 'crank', axis: [0, 1, 0] }],
  };
  /** Around the axis of the crank, as seen from above. */
  const around = (degrees: number) => new Vector3(0.15, 0, 0).applyAxisAngle(new Vector3(0, 1, 0), (degrees * Math.PI) / 180).setY(0.1);
  const angle = () => {
    const along = new Vector3(1, 0, 0).applyQuaternion(named('crank').quaternion);
    return (Math.atan2(-along.z, along.x) * 180) / Math.PI;
  };

  it('goes where the pointer goes, from the start or from the end, and the results say so', async () => {
    const scene = await load(crank);
    await show(scene);
    expect(angle()).toBeCloseTo(30);
    await press('crank', around(30));
    await say('pointermove', around(60));
    expect(onTake).toHaveBeenCalled();
    // The workspace then lets it play.
    await show(scene, { run: 0, on: true, slow: false });
    await pass(1);
    expect(angle()).toBeCloseTo(60, 0);
    await say('pointerup', around(60));
    await pass(3);
    expect(angle()).toBeCloseTo(60, 0);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd.mock.calls[0]![0].byHand).toEqual(['turn']);

    // It is over, and one may still turn it.
    await press('crank', around(60));
    await say('pointermove', around(-20));
    await pass(1);
    expect(angle()).toBeCloseTo(-20, 0);
    await say('pointerup', around(-20));
    await pass(3);
    expect(onEnd).toHaveBeenCalledTimes(2);
  });

  it('is taken by what hangs on it, and nothing else can be taken', async () => {
    const scene = await load(crank);
    await show(scene, { run: 0, on: true, slow: false });
    await press('knob', around(18));
    await say('pointermove', around(78));
    await pass(1);
    expect(angle()).toBeCloseTo(90, 0);
    await say('pointerup', around(78));
    onTake.mockReset();
    await press('table', around(0));
    await say('pointermove', around(50));
    expect(onTake).not.toHaveBeenCalled();
  });
});

it('stops and says why when a joint cannot be worked out', async () => {
  const wild = { items: [{ id: 'crank', body: 'free', massKg: 0.001, atM: [0, 1, 0], shapes: [{ cylinder: [0.03, 0.01] }] }], joints: [{ id: 'turn', pivot: 'crank', axis: [0, 1, 0] }], events: [{ atS: 0.1, push: 'crank', impulseNs: [0, 0, 100], atM: [0.03, 0, 0] }] };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await show(await load(wild), { run: 0, on: true, slow: false });
  await expect(pass(1)).rejects.toThrow('"turn" goes faster and faster');
  expect(onEnd).not.toHaveBeenCalled();
});

describe('the line that a thing leaves', () => {
  const pen = {
    items: [
      { id: 'paper', body: 'fixed', atM: [0.05, 0, 0], shapes: [{ box: [0.4, 0.01, 0.4], atM: [0, 0.005, 0] }] },
      { id: 'pen', body: 'free', massKg: 0.01, atM: [-0.1, 0.04, 0], shapes: [{ box: [0.004, 0.06, 0.004] }] },
    ],
    joints: [{ id: 'along', slide: 'pen', axis: [1, 0, 0], motor: { mostN: 5, speedMS: 0.1 } }],
    traces: [{ id: 'line', by: 'pen', atM: [0, -0.03, 0], on: 'paper', widthM: 0.002 }],
  };
  /** What is drawn of it: the strips of the line, in the world. The line of a floor is in the room, next to the things. */
  const strips = (on = named('paper')) => {
    const mesh = on.children.find((child) => (child as InstancedMesh).isInstancedMesh) as InstancedMesh;
    return Array.from({ length: mesh.count }, (_, i) => {
      const place = new Matrix4();
      mesh.getMatrixAt(i, place);
      place.premultiply(on.matrix.clone().compose(on.position, on.quaternion, new Vector3(1, 1, 1)));
      return { middle: new Vector3().setFromMatrixPosition(place), sizeM: new Vector3().setFromMatrixScale(place), up: new Vector3().setFromMatrixColumn(place, 2) };
    });
  };

  it('lies on the paper, as long as the way of the pen, and is gone at the next start', async () => {
    const scene = await load({ ...pen, durationS: 2 });
    await show(scene, { run: 0, on: true, slow: false });
    const lengthM = () => strips().reduce((all, { sizeM }) => all + sizeM.x, 0);
    await pass(1);
    expect(lengthM()).toBeCloseTo(0.1, 2);
    for (const { middle, sizeM, up } of strips()) {
      expect(sizeM.y).toBeCloseTo(0.002, 6);
      expect(up.y).toBeCloseTo(1, 6);
      expect(middle.y).toBeCloseTo(0.0101, 4);
      expect(middle.z).toBeCloseTo(0, 4);
      // From where it was set down to where the pen is.
      expect(middle.x).toBeGreaterThan(-0.1005);
      expect(middle.x).toBeLessThan(0.0005);
    }
    await pass(2);
    expect(lengthM()).toBeCloseTo(0.2, 2);
    await show(scene, { run: 1, on: false, slow: false });
    await pass(0.1);
    expect(strips()).toEqual([]);
  });

  it('lies on the floor too, and not in the air over it', async () => {
    const scene = await load({ ...pen, items: [{ ...pen.items[1], atM: [-0.1, 0.0301, 0] }], traces: [{ ...pen.traces[0], on: 'floor' }], durationS: 2 });
    await show(scene, { run: 0, on: true, slow: false });
    await pass(1);
    const drawn = strips(named('pen').parent!);
    expect(drawn.length).toBeGreaterThan(0);
    for (const { middle, up } of drawn) {
      expect(up.y).toBeCloseTo(1, 6);
      expect(middle.y).toBeCloseTo(0.0001, 5);
    }
  });
});
