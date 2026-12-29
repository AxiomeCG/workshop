/// <reference types="node" />
import { AnimationClip, Box3, BoxGeometry, Group, Mesh, MeshStandardMaterial, Vector3, VectorKeyframeTrack, type Object3D } from 'three';
import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HARDWARE_KINDS, type HardwareKind } from '../../model/assemblySchema';
import { builtInAssembly } from '../../model/loadAssembly';
import { createPartMaterial } from '../../scene/partMaterial';
import { createKitLoader } from '../kitAssets';
import { createHardware, fitHardware, hardwareLibrary, HARDWARE_NODES, mollyAnchor, type HardwareModel } from '../hardwareKit';

const RAD = Math.PI / 180;
const boundsMm = (object: Object3D) => {
  object.updateMatrixWorld(true);
  const { min, max } = new Box3().setFromObject(object, true);
  return { min: min.multiplyScalar(1000).toArray(), max: max.multiplyScalar(1000).toArray() };
};
const node = ({ group }: HardwareModel, name: string) => group.getObjectByName(name)!;
const meshesOf = (object: Object3D) => {
  const meshes: Mesh[] = [];
  object.traverse((one) => one instanceof Mesh && meshes.push(one));
  return meshes;
};

/** The room each takes in the files of the kit, in millimeters: what is drawn here is in the same frame. */
const ROOM: Record<HardwareKind, { min: number[]; max: number[] }> = {
  'drawer-slide-300': { min: [0, -17.5, -150], max: [12.5, 17.5, 150] },
  'cup-hinge-35': { min: [-9.5, -30.5, -64], max: [26.5, 30.5, 18] },
  'butt-hinge-40': { min: [-20, -2.2, -15], max: [20, 2.2, 15] },
  'dowel-8x40': { min: [-4, -20, -4], max: [4, 20, 4] },
  'wood-screw-4x40': { min: [-4, -40, -4], max: [4, 0, 4] },
  'cam-lock-15': { min: [-7.5, -12, -7.5], max: [32.5, 0, 7.5] },
  'corner-bracket-30': { min: [0, 0, -7.5], max: [30, 30, 7.5] },
  'threaded-insert-m4': { min: [-3, -3, -3], max: [3, 3, 3] },
  'magnet-8x3': { min: [-4, -1.5, -4], max: [4, 1.5, 4] },
  'wood-wedge-key': { min: [-7, -22.5, -5], max: [7, 22.5, 5] },
  'drawbore-peg': { min: [-5, -24, -5], max: [5, 24, 5] },
  'molly-anchor-m5': { min: [-7.5, -7.5, -45], max: [7.5, 7.5, 7.4] },
  'fischer-duopower-8': { min: [-4.8, -4.8, -40], max: [4.8, 4.8, 39.2] },
  'lag-bolt-stud': { min: [-9, -9, -70], max: [9, 9, 5.6] },
  'molly-setting-tool': { min: [-10.9, -128, 0], max: [10.9, 13, 108.1] },
};

describe('the fifteen kinds, drawn by the app', () => {
  it('are those of the contract', () => {
    expect(Object.keys(ROOM).sort()).toEqual([...HARDWARE_KINDS].sort());
  });

  it.each(HARDWARE_KINDS)('%s is at full size, in the frame of its file, and gives its memory back', (kind) => {
    const model = createHardware(kind);
    const { min, max } = boundsMm(model.group);
    min.forEach((value, i) => expect(Math.abs(value - ROOM[kind].min[i]!), `min ${'xyz'[i]}`).toBeLessThan(0.5));
    max.forEach((value, i) => expect(Math.abs(value - ROOM[kind].max[i]!), `max ${'xyz'[i]}`).toBeLessThan(0.5));
    const meshes = meshesOf(model.group);
    expect(meshes.length).toBeGreaterThan(0);
    for (const { geometry } of meshes) {
      const { array } = geometry.getAttribute('position');
      expect(array.every(Number.isFinite)).toBe(true);
      expect(geometry.getAttribute('normal')).toBeDefined();
    }
    const kept = new Set<object>([...meshes.map(({ geometry }) => geometry), ...meshes.map(({ material }) => material as MeshStandardMaterial)]);
    for (const one of [...kept] as Mesh['geometry'][]) one.addEventListener('dispose', () => kept.delete(one));
    model.dispose();
    expect(kept.size).toBe(0);
  });
});

describe('what moves', () => {
  it('drawer-slide-300: the inner rail goes with the drawer, the middle one half as far', () => {
    const slide = createHardware('drawer-slide-300');
    slide.setValue(0.24);
    expect(node(slide, 'OuterRail').position.z).toBe(0);
    expect(node(slide, 'MiddleRail').position.z).toBeCloseTo(0.12, 9);
    expect(node(slide, 'InnerRail').position.z).toBeCloseTo(0.24, 9);
    // The three still hold on to each other.
    const [middle, inner] = ['MiddleRail', 'InnerRail'].map((name) => boundsMm(node(slide, name)));
    expect(middle!.max[2]! - inner!.min[2]!).toBeGreaterThan(100);
    slide.setValue(0);
    expect(node(slide, 'InnerRail').position.z).toBe(0);
  });

  it('butt-hinge-40: flat at 0, and folded towards +Y as the files say', () => {
    const hinge = createHardware('butt-hinge-40');
    const middleOf = (name: string) => new Box3().setFromObject(node(hinge, name)).getCenter(new Vector3());
    expect(middleOf('FixedLeaf').z).toBeLessThan(-0.004);
    expect(middleOf('MovingLeaf').z).toBeGreaterThan(0.004);
    hinge.setValue(-90 * RAD);
    hinge.group.updateMatrixWorld(true);
    expect(middleOf('MovingLeaf').y).toBeGreaterThan(0.004);
    expect(Math.abs(middleOf('MovingLeaf').z)).toBeLessThan(0.002);
    expect(node(hinge, 'FixedLeaf').rotation.x).toBe(0);
  });

  it('cup-hinge-35: only the arm turns, about Y', () => {
    const hinge = createHardware('cup-hinge-35');
    hinge.setValue(105 * RAD);
    expect(node(hinge, 'Arm').rotation.y).toBeCloseTo(105 * RAD, 9);
    expect(node(hinge, 'Arm').rotation.x).toBe(0);
    expect(node(hinge, 'Cup').rotation.y).toBe(0);
  });

  it('cup-hinge-35: turns back about the pin of the door when that is another one', () => {
    const hinge = createHardware('cup-hinge-35');
    const pin = new Vector3(-0.017, 0, 0.015);
    hinge.setValue(1, pin);
    // The pin itself does not move.
    const arm = node(hinge, 'Arm');
    arm.updateMatrix();
    expect(pin.clone().applyMatrix4(arm.matrix).distanceTo(pin)).toBeLessThan(1e-9);
    hinge.setValue(0, pin);
    expect(arm.position.length()).toBeLessThan(1e-9);
  });

  it('cam-lock-15: from 0 to 1 the cam makes half a turn about -Y, and the bolt stays', () => {
    for (const lock of [createHardware('cam-lock-15'), fitHardware('cam-lock-15', file('Cam', 'Bolt'))!]) {
      const bolt = boundsMm(node(lock, 'Bolt'));
      lock.setValue(1);
      expect(node(lock, 'Cam').rotation.toArray().slice(0, 3)).toEqual([0, expect.closeTo(-Math.PI, 9), 0]);
      expect(boundsMm(node(lock, 'Bolt'))).toEqual(bolt);
      lock.setValue(0.5);
      expect(node(lock, 'Cam').rotation.y).toBeCloseTo(-Math.PI / 2, 9);
      lock.setValue(0);
      expect(node(lock, 'Cam').rotation.y).toBeCloseTo(0, 9);
    }
    expect(meshesOf(node(createHardware('cam-lock-15'), 'Cam')).length).toBeGreaterThan(0);
    expect(boundsMm(node(createHardware('cam-lock-15'), 'Bolt')).max[0]).toBeCloseTo(32.5, 1);
    expect(fitHardware('cam-lock-15', file('Bolt'))).toBeNull();
  });

  it('nothing on the others', () => {
    for (const kind of HARDWARE_KINDS) if (!HARDWARE_NODES[kind]) expect(() => createHardware(kind).setValue(1)).not.toThrow();
  });

  it('is its own on each copy, and shares the memory', () => {
    const slide = createHardware('drawer-slide-300');
    const [a, b] = [slide.copy(), slide.copy()];
    a.setValue(0.2);
    expect(a.group.getObjectByName('InnerRail')!.position.z).toBeCloseTo(0.2, 9);
    expect(b.group.getObjectByName('InnerRail')!.position.z).toBe(0);
    expect(meshesOf(a.group)[0]!.geometry).toBe(meshesOf(b.group)[0]!.geometry);
  });
});

describe('what goes into a wall', () => {
  const inWall = (model: HardwareModel, names: string[]) => names.map((name) => boundsMm(node(model, name)));
  const wings = [0, 1, 2, 3].map((i) => `Wing${i}`);

  it.each([['M5', 12.5], ['M6 long', 25]])('molly %s: its wings fold out behind a board of %f mm, and lock it', (_, board) => {
    const molly = mollyAnchor(board);
    // Shut, it goes through the hole: Ø 10 mm.
    for (const { min, max } of inWall(molly, [...wings, 'NutCone'])) for (const i of [0, 1]) expect(Math.max(-min[i]!, max[i]!)).toBeLessThan(5.2);
    molly.setValue(1);
    const open = inWall(molly, wings);
    for (const { min, max } of open) {
      // No wing goes into the board, and each lies within 2 mm of it.
      expect(max[2]).toBeLessThan(-board);
      expect(max[2]).toBeGreaterThan(-board - 2);
      expect(min[2]).toBeGreaterThan(-board - 7);
    }
    // A star of four, about 38 mm across.
    let reach = 0;
    for (const mesh of wings.flatMap((name) => meshesOf(node(molly, name)))) {
      const position = mesh.geometry.getAttribute('position');
      for (let i = 0; i < position.count; i++) {
        const at = new Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
        reach = Math.max(reach, Math.hypot(at.x, at.y) * 1000);
      }
    }
    expect(reach).toBeGreaterThan(17);
    expect(reach).toBeLessThan(21);
    expect(new Set(open.map(({ min, max }) => `${min[0]! + max[0]! > 0}${min[1]! + max[1]! > 0}`)).size).toBe(4);
    // The nut came 28 mm nearer.
    expect(node(molly, 'NutCone').position.z).toBeCloseTo(0.028, 9);
  });

  it('molly: the two halves of a wing stay joined at the fold, all the way', () => {
    const molly = mollyAnchor();
    for (const value of [0, 0.2, 0.5, 0.8, 1]) {
      molly.setValue(value);
      molly.group.updateMatrixWorld(true);
      for (const i of [0, 1, 2, 3]) {
        const [near, far] = [node(molly, `WingFront${i}`), node(molly, `WingRear${i}`)];
        const fold = near.localToWorld(new Vector3(0, 0, -0.015));
        expect(fold.distanceTo(far.localToWorld(new Vector3(0, 0, 0.015)))).toBeLessThan(1e-6);
      }
    }
  });

  it('duopower: its jaws press on the hole, 1.8 mm each', () => {
    const plug = createHardware('fischer-duopower-8');
    plug.setValue(1);
    expect(['JawA', 'JawB'].map((name) => node(plug, name).position.x)).toEqual([0.0018, -0.0018]);
  });

  it('pliers: the lever closes by 28 degrees towards the handle, and the rod pulls 14 mm', () => {
    const pliers = createHardware('molly-setting-tool');
    const shut = () => boundsMm(node(pliers, 'Lever'));
    const before = shut();
    expect(before.min[2]).toBeGreaterThan(3);
    pliers.setValue(1);
    expect(node(pliers, 'Lever').rotation.x).toBeCloseTo(-28 * RAD, 9);
    expect(node(pliers, 'PullRod').position.z).toBeCloseTo(0.014, 9);
    expect(shut().max[2]).toBeGreaterThan(before.max[2]!);
    // It does not go into the fixed handle.
    expect(shut().max[2]).toBeLessThan(73.6);
  });

  it('its screw comes out with the nut, and is back on its collar at the end', () => {
    const molly = mollyAnchor();
    molly.setValue(0.5);
    expect(node(molly, 'Screw').position.z).toBeCloseTo(0.014, 9);
    molly.setValue(1);
    expect(node(molly, 'Screw').position.z).toBeCloseTo(-0.003, 9);
    const plug = createHardware('fischer-duopower-8');
    expect(node(plug, 'Screw').position.z).toBeCloseTo(0.036, 9);
    plug.setValue(1);
    expect(node(plug, 'Screw').position.z).toBeCloseTo(0, 9);
  });

  it('follows the nut of a file, whatever its pace and what comes after it', () => {
    const times = [0, 0.2, 0.7, 1];
    const clip = new AnimationClip('Expand', 1, [
      new VectorKeyframeTrack('NutCone.position', times, [0, 0, 0, 0, 0, 0.014, 0, 0, 0.028, 0, 0, 0.028]),
      new VectorKeyframeTrack('Screw.position', times, [0, 0, 0, 0, 0, 0.014, 0, 0, 0.028, 0, 0, -0.003]),
    ]);
    const molly = fitHardware('molly-anchor-m5', file('NutCone', 'Screw'), [clip])!;
    for (const value of [0, 0.25, 0.5, 0.75, 0.999]) {
      molly.setValue(value);
      expect(node(molly, 'NutCone').position.z).toBeCloseTo(0.028 * value, 6);
      expect(node(molly, 'Screw').position.z).toBeCloseTo(0.028 * value, 6);
    }
    molly.setValue(1);
    expect([node(molly, 'NutCone').position.z, node(molly, 'Screw').position.z]).toEqual([expect.closeTo(0.028, 6), expect.closeTo(-0.003, 6)]);
  });

  // They come with the kit: a copy of the app without them draws the four itself.
  const KIT = 'public/kit/hardware';
  it.skipIf(!existsSync(`${KIT}/molly-anchor-m5.glb`))('the real files take the same room as what is drawn, and open as far', async () => {
    vi.stubGlobal('document', { baseURI: 'http://localhost/' });
    vi.stubGlobal('self', globalThis);
    for (const kind of ['molly-anchor-m5', 'fischer-duopower-8', 'lag-bolt-stud', 'molly-setting-tool'] as const) {
      const { scene, animations } = await createKitLoader().parseAsync(new Uint8Array(readFileSync(`${KIT}/${kind}.glb`)).buffer as ArrayBuffer, '');
      const real = fitHardware(kind, scene, animations)!;
      expect(real, kind).not.toBeNull();
      const { min, max } = boundsMm(real.group);
      min.forEach((value, i) => expect(Math.abs(value - ROOM[kind].min[i]!), `${kind} min ${'xyz'[i]}`).toBeLessThan(0.5));
      max.forEach((value, i) => expect(Math.abs(value - ROOM[kind].max[i]!), `${kind} max ${'xyz'[i]}`).toBeLessThan(0.5));
      if (kind !== 'molly-anchor-m5') continue;
      real.setValue(0.5);
      expect(node(real, 'NutCone').position.z).toBeCloseTo(0.014, 4);
      real.setValue(1);
      expect(node(real, 'NutCone').position.z).toBeCloseTo(0.028, 4);
    }
    vi.unstubAllGlobals();
  });

  it('is moved by the clip of a file, and drawn by the app when the file has none', () => {
    const clip = new AnimationClip('Expand', 1, [new VectorKeyframeTrack('NutCone.position', [0, 1], [0, 0, 0, 0, 0, 0.028])]);
    const molly = fitHardware('molly-anchor-m5', file('Collar', 'NutCone', 'Screw'), [clip])!;
    const [one, other] = [molly.copy(), molly.copy()];
    one.setValue(0.5);
    expect(node(one, 'NutCone').position.z).toBeCloseTo(0.014, 6);
    one.setValue(1);
    expect(node(one, 'NutCone').position.z).toBeCloseTo(0.028, 6);
    one.setValue(0);
    expect(node(one, 'NutCone').position.z).toBeCloseTo(0, 6);
    expect(node(other, 'NutCone').position.z).toBe(0);
    expect(fitHardware('molly-anchor-m5', file('NutCone'))).toBeNull();
    expect(fitHardware('molly-setting-tool', file('Lever'), [clip])).toBeNull();
    expect(fitHardware('lag-bolt-stud', file('Bolt'))).not.toBeNull();
  });

  it.each(['molly-anchor-m5', 'fischer-duopower-8', 'lag-bolt-stud', 'molly-setting-tool'] as const)('%s: every face looks out', (kind) => {
    const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
    for (const { geometry } of meshesOf(createHardware(kind).group)) {
      const position = geometry.getAttribute('position');
      // What is closed and looks out has a volume above zero.
      let volume = 0;
      for (let i = 0; i < position.count; i += 3) {
        [a, b, c].forEach((corner, k) => corner.fromBufferAttribute(position, i + k));
        volume += a.dot(b.clone().cross(c)) / 6;
      }
      expect(volume * 1e9).toBeGreaterThan(0);
    }
  });

  it('is its own on each copy', () => {
    const molly = mollyAnchor();
    const [a, b] = [molly.copy(), molly.copy()];
    a.setValue(1);
    expect(node(a, 'NutCone').position.z).toBeCloseTo(0.028, 9);
    expect(node(b, 'NutCone').position.z).toBe(0);
    expect(meshesOf(a.group)[0]!.geometry).toBe(meshesOf(b.group)[0]!.geometry);
  });
});

/** A file of the hardware kit, with the nodes its sheet names. */
const file = (...names: string[]) => {
  const scene = new Group();
  for (const name of names) {
    const mesh = new Mesh(new BoxGeometry(0.01, 0.01, 0.01), new MeshStandardMaterial());
    mesh.name = name;
    scene.add(mesh);
  }
  return scene;
};

describe('the files of the kit', () => {
  afterEach(() => vi.unstubAllGlobals());
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

  it('take the place of the drawing when they have the nodes to move', () => {
    const slide = fitHardware('drawer-slide-300', file('OuterRail', 'MiddleRail', 'InnerRail'))!;
    slide.setValue(0.1);
    expect(slide.group.getObjectByName('InnerRail')!.position.z).toBeCloseTo(0.1, 9);
    expect(fitHardware('drawer-slide-300', file('OuterRail'))).toBeNull();
    expect(fitHardware('butt-hinge-40', file('FixedLeaf'))).toBeNull();
    expect(fitHardware('magnet-8x3', file('Magnet'))).not.toBeNull();
  });

  it('keep the place their nodes have in the file', () => {
    const scene = file('OuterRail', 'MiddleRail', 'InnerRail');
    scene.getObjectByName('InnerRail')!.position.z = 0.003;
    const slide = fitHardware('drawer-slide-300', scene)!;
    slide.setValue(0.1);
    expect(slide.group.getObjectByName('InnerRail')!.position.z).toBeCloseTo(0.103, 9);
  });

  it('are pushed back as far as the wood when they are inside of it, or they would show through', () => {
    const wood = createPartMaterial(Object.values(builtInAssembly().manifest.materials)[0]!, new BoxGeometry(1, 1, 1));
    const offsets = ({ polygonOffset, polygonOffsetFactor, polygonOffsetUnits }: MeshStandardMaterial) => [polygonOffset, polygonOffsetFactor, polygonOffsetUnits];
    const all = (model: HardwareModel) => meshesOf(model.group).map(({ material }) => offsets(material as MeshStandardMaterial));
    for (const kind of ['wood-screw-4x40', 'dowel-8x40', 'wood-wedge-key', 'drawbore-peg'] as const) {
      for (const model of [createHardware(kind), fitHardware(kind, file('Body'))!]) for (const one of all(model)) expect(one).toEqual(offsets(wood));
    }
    expect(all(createHardware('butt-hinge-40'))[0]![0]).toBe(false);
  });

  it('leave their memory to the library', () => {
    const scene = file('Magnet');
    const freed = vi.fn();
    (scene.children[0] as Mesh).geometry.addEventListener('dispose', freed);
    fitHardware('magnet-8x3', scene)!.dispose();
    expect(freed).not.toHaveBeenCalled();
  });

  it.each([
    ['nothing there', async () => new Response('Not found', { status: 404 })],
    ['the index page of a host', async () => new Response('<!doctype html><html></html>')],
    ['an empty list', async () => json({ assets: [] })],
    ['a network that is down', async () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('with %s, are asked for once, and never one by one', async (_, answer) => {
    const fetcher = vi.fn(answer as () => Promise<Response>);
    const loadModel = vi.fn();
    const library = hardwareLibrary({ fetcher, loadModel });
    for (const kind of HARDWARE_KINDS) expect(await library.open(kind)).toBeNull();
    expect(fetcher.mock.calls).toEqual([['kit/hardware/manifest.json']]);
    expect(loadModel).not.toHaveBeenCalled();
  });

  it('are kit/hardware/<id>.glb, however the list is written, and nothing else', async () => {
    const lists = [
      { assets: [{ id: 'magnet-8x3', file: 'https://evil.example/magnet-8x3.glb' }, { id: '../../secret' }, { id: 'rocket' }] },
      { hardware: [{ id: 'magnet-8x3', file: 'magnet-8x3.glb' }] },
      [{ id: 'magnet-8x3' }],
    ];
    for (const list of lists) {
      const loadModel = vi.fn(async (_url: string) => ({ scene: file('Magnet'), animations: [] }));
      const library = hardwareLibrary({ fetcher: async () => json(list), loadModel });
      expect(await library.open('magnet-8x3')).not.toBeNull();
      expect(await library.open('../../secret')).toBeNull();
      expect(await library.open('rocket')).toBeNull();
      expect(loadModel.mock.calls).toEqual([['kit/hardware/magnet-8x3.glb']]);
    }
  });

  it('are freed with the library', async () => {
    const scene = file('Magnet');
    const freed: string[] = [];
    const mesh = scene.children[0] as Mesh;
    mesh.geometry.addEventListener('dispose', () => freed.push('geometry'));
    (mesh.material as MeshStandardMaterial).addEventListener('dispose', () => freed.push('material'));
    const library = hardwareLibrary({ fetcher: async () => json([{ id: 'magnet-8x3' }]), loadModel: async () => ({ scene, animations: [] }) });
    await library.open('magnet-8x3');
    library.dispose();
    await vi.waitFor(() => expect(freed.sort()).toEqual(['geometry', 'material']));
  });

  it.each(['https://evil.example/points.bin', '//evil.example/points.bin', '../../../secret.bin', '%2e%2e/%2e%2e/%2e%2e/secret.bin'])('may not name %s: it is not asked for', async (uri) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const gltf = JSON.stringify({
      asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
      bufferViews: [{ buffer: 0, byteLength: 36 }], buffers: [{ uri, byteLength: 36 }],
    });
    const fetched = vi.fn(async () => new Response(gltf));
    vi.stubGlobal('fetch', fetched);
    // The page is at the root here; a request needs a whole address in Node.
    vi.stubGlobal('Request', class { constructor(readonly url: string) {} });
    const library = hardwareLibrary({ fetcher: async () => json([{ id: 'magnet-8x3' }]) });
    expect(await library.open('magnet-8x3')).toBeNull();
    expect(fetched.mock.calls.map(([request]: any) => request.url)).toEqual(['kit/hardware/magnet-8x3.glb']);
    expect(warn.mock.calls.flat().join(' ')).toMatch(/magnet-8x3/);
    warn.mockRestore();
  });
});
