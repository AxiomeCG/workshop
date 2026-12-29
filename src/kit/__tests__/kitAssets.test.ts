import { AnimationClip, BoxGeometry, Group, Mesh, MeshStandardMaterial, NumberKeyframeTrack, Object3D, Texture, Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createKitLoader, KitLibrary } from '../kitAssets';
import { fitKitTool, KIT_TOOL_IDS } from '../kitTools';

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const MANIFEST = {
  assets: [
    { id: 'workshop-dummy', kind: 'actor', file: 'actors/workshop-dummy.glb' },
    { id: 'drill-driver', kind: 'tool', file: '/kit/tools/drill-driver.glb' },
  ],
};

/** A file of the kit: one box on a named node, and what has been freed of it. */
function fakeFile(node = 'Chuck') {
  const freed: string[] = [];
  const watch = <T extends { addEventListener: (type: 'dispose', call: () => void) => void }>(name: string, one: T) => {
    one.addEventListener('dispose', () => freed.push(name));
    return one;
  };
  const material = watch('material', new MeshStandardMaterial({ map: watch('texture', new Texture()) }));
  const mesh = new Mesh(watch('geometry', new BoxGeometry(0.1, 0.1, 0.1)), material);
  mesh.name = node;
  const scene = new Group().add(mesh);
  return { scene, animations: [new AnimationClip('Idle', 1, [new NumberKeyframeTrack(`${node}.visible`, [0], [1])])], freed };
}

describe('the kit without its files', () => {
  it.each([
    ['nothing there', async () => new Response('Not found', { status: 404 })],
    ['the index page of a host', async () => new Response('<!doctype html><html></html>')],
    ['the empty list of a build without the kit', async () => json({ assets: [] })],
    ['a network that is down', async () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a list that is no list', async () => json(null)],
  ])('with %s, asks once and never for a GLB', async (_, answer) => {
    const fetcher = vi.fn(answer as () => Promise<Response>);
    const loadModel = vi.fn();
    const kit = new KitLibrary({ fetcher, loadModel });
    expect(await kit.open('workshop-dummy')).toBeNull();
    expect(await kit.open('drill-driver')).toBeNull();
    expect(fetcher.mock.calls).toEqual([['kit/manifest.json']]);
    expect(loadModel).not.toHaveBeenCalled();
  });

  it('goes on without a file that cannot be read, and says which one', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const kit = new KitLibrary({ fetcher: async () => json(MANIFEST), loadModel: async () => Promise.reject(new Error('broken')) });
    expect(await kit.open('workshop-dummy')).toBeNull();
    expect(warn.mock.calls.flat().join(' ')).toMatch(/workshop-dummy/);
    warn.mockRestore();
  });
});

describe('the kit with its files', () => {
  const library = () => {
    const files = new Map<string, ReturnType<typeof fakeFile>>();
    const loadModel = vi.fn(async (url: string) => {
      const file = fakeFile();
      files.set(url, file);
      return file;
    });
    return { kit: new KitLibrary({ fetcher: async () => json(MANIFEST), loadModel }), files, loadModel };
  };

  it('loads a file once, and gives each user a copy that moves alone', async () => {
    const { kit, loadModel } = library();
    const [a, b] = await Promise.all([kit.open('workshop-dummy'), kit.open('workshop-dummy')]);
    expect(loadModel.mock.calls).toEqual([['kit/actors/workshop-dummy.glb']]);
    expect(a!.scene).not.toBe(b!.scene);
    a!.scene.getObjectByName('Chuck')!.position.set(1, 2, 3);
    expect(b!.scene.getObjectByName('Chuck')!.position).toEqual(new Vector3());
    expect(a!.clips.map(({ name }) => name)).toEqual(['Idle']);
    // The memory of the GPU is shared.
    expect((a!.scene.getObjectByName('Chuck') as Mesh).geometry).toBe((b!.scene.getObjectByName('Chuck') as Mesh).geometry);
    expect(await kit.open('mallet')).toBeNull();
  });

  it('finds a file whatever the manifest writes before its folder', async () => {
    const { kit, loadModel } = library();
    await kit.open('drill-driver');
    expect(loadModel.mock.calls).toEqual([['kit/tools/drill-driver.glb']]);
  });

  it('gives everything back: meshes, materials and their pictures, and can start again', async () => {
    const { kit, files, loadModel } = library();
    await kit.open('workshop-dummy');
    await kit.open('drill-driver');
    kit.dispose();
    await vi.waitFor(() => expect([...files.values()].map(({ freed }) => [...freed].sort())).toEqual([['geometry', 'material', 'texture'], ['geometry', 'material', 'texture']]));
    kit.dispose();
    expect([...files.values()].every(({ freed }) => freed.length === 3)).toBe(true);
    expect(await kit.open('workshop-dummy')).not.toBeNull();
    expect(loadModel).toHaveBeenCalledTimes(3);
  });

  it('also frees a file that comes in after the end', async () => {
    const file = fakeFile();
    let arrive = () => {};
    const loadModel = vi.fn(() => new Promise<typeof file>((resolve) => (arrive = () => resolve(file))));
    const kit = new KitLibrary({ fetcher: async () => json(MANIFEST), loadModel });
    const opened = kit.open('workshop-dummy');
    await vi.waitFor(() => expect(loadModel).toHaveBeenCalled());
    kit.dispose();
    arrive();
    expect(await opened).toBeNull();
    await vi.waitFor(() => expect([...file.freed].sort()).toEqual(['geometry', 'material', 'texture']));
  });
});

describe('what a file of the kit may load', () => {
  afterEach(() => vi.unstubAllGlobals());
  /** A triangle whose points are in another file. */
  const gltf = (uri: string) =>
    JSON.stringify({
      asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
      bufferViews: [{ buffer: 0, byteLength: 36 }], buffers: [{ uri, byteLength: 36 }],
    });

  it.each([
    'https://evil.example/points.bin', 'http://evil.example/points.bin', '//evil.example/points.bin', '../../secret.bin', '%2e%2e/%2e%2e/secret.bin',
  ])('is not %s: nothing is asked for', async (uri) => {
    const fetched = vi.fn(async () => new Response(new Uint8Array(36)));
    vi.stubGlobal('fetch', fetched);
    await expect(createKitLoader().parseAsync(gltf(uri), 'kit/actors/')).rejects.toThrow(/outside of the kit/);
    expect(fetched).not.toHaveBeenCalled();
  });

  it('neither is a picture, nor a page of this site that is not in the kit', () => {
    const { manager } = createKitLoader();
    for (const url of ['https://evil.example/wood.png', 'HTTPS://evil.example/wood.png', '\\\\evil.example\\wood.png', '/api/secret', 'demos/index.json', 'kit/../demos/index.json', '/kit/..%2fsecret', '/kitten.png', 'javascript:alert(1)', 'file:///kit/a.png']) {
      expect(() => manager.resolveURL(url), url).toThrow(/outside of the kit/);
    }
  });

  it('is what is in the kit, or in the file itself', async () => {
    const { manager } = createKitLoader();
    for (const url of ['kit/actors/workshop-hand.glb', './kit/actors/skin.png', '/kit/tools/drill-driver.glb', `${location.origin}/kit/tools/wood.png`, 'blob:http://localhost/1234', 'data:image/png;base64,AAAA']) {
      expect(manager.resolveURL(url)).toBe(url);
    }
    const points = btoa(String.fromCharCode(...new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer)));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(Uint8Array.from(atob(points), (c) => c.charCodeAt(0)))));
    const { scene } = await createKitLoader().parseAsync(gltf('points.bin'), `${location.origin}/kit/actors/`);
    expect((scene.children[0] as Mesh).geometry.attributes.position!.count).toBe(3);
  });

  it('holds for the loader the library uses', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetched = vi.fn(async () => new Response(gltf('https://evil.example/points.bin')));
    vi.stubGlobal('fetch', fetched);
    // The page is at the root here; a request needs a whole address in Node.
    vi.stubGlobal('Request', class { constructor(readonly url: string) {} });
    const kit = new KitLibrary({ fetcher: async () => json(MANIFEST) });
    expect(await kit.open('workshop-dummy')).toBeNull();
    expect(fetched.mock.calls.map(([request]: any) => request.url)).toEqual(['kit/actors/workshop-dummy.glb']);
    warn.mockRestore();
  });
});

describe('a tool of the kit', () => {
  /** The nodes the files of the kit have, where they are in them. */
  const model = (id: string) => {
    const scene = new Group();
    const node = (name: string, x = 0, y = 0, into: Object3D = scene) => {
      const made = new Mesh(new BoxGeometry(0.01, 0.01, 0.01));
      made.name = name;
      made.position.set(x, y, 0);
      into.add(made);
      return made;
    };
    if (id === 'drill-driver') node('Bit', 0, 0, node('Chuck'));
    if (id === 'circular-saw') node('Blade', 0, 0.0825);
    if (id === 'miter-saw') node('Blade', 0.1, 0, node('Arm', -0.17, 0.2)).parent!.rotation.z = 0.53;
    if (id === 'orbital-sander') node('Pad');
    if (id === 'jigsaw') node('Blade');
    if (id === 'bar-clamp') {
      node('MovingJaw');
      node('Rail', -0.036, -0.06);
    }
    return { scene, clips: [], anchors: {} };
  };
  const place = (root: Object3D, name: string) => {
    root.updateWorldMatrix(true, true);
    return root.getObjectByName(name)!.getWorldPosition(new Vector3());
  };

  it('is one of the six of the sheet', () => {
    expect([...KIT_TOOL_IDS].sort()).toEqual(['bar-clamp', 'circular-saw', 'drill-driver', 'jigsaw', 'miter-saw', 'orbital-sander']);
  });

  it('turns, swings and saws by its named nodes', () => {
    expect(fitKitTool('drill-driver', model('drill-driver'), {})!.spin).toMatchObject({ object: { name: 'Chuck' }, axis: 'y' })!;
    expect(fitKitTool('circular-saw', model('circular-saw'), {})!.spin).toMatchObject({ object: { name: 'Blade' }, axis: 'z' })!;
    expect(fitKitTool('orbital-sander', model('orbital-sander'), {})!.spin).toMatchObject({ object: { name: 'Pad' }, axis: 'y' })!;
    const miter = fitKitTool('miter-saw', model('miter-saw'), {})!;
    expect([miter.arm?.name, miter.spin?.object.name]).toEqual(['Arm', 'Blade']);
    const jigsaw = fitKitTool('jigsaw', model('jigsaw'), {})!;
    expect([jigsaw.spin, jigsaw.stroke?.name]).toEqual([null, 'Blade']);
  });

  it('lies on the wood: the file has the lowest tooth at its origin, the scene has the face of the board', () => {
    const saw = fitKitTool('circular-saw', model('circular-saw'), { depthMm: 18 })!;
    // The sole is 49 mm above the lowest tooth.
    expect(place(saw.group, 'Blade').y).toBeCloseTo(0.0825 - 0.049, 6);
    const other = fitKitTool('circular-saw', { ...model('circular-saw'), anchors: { sole: [0, 0.04, 0] } }, { depthMm: 18 })!;
    expect(place(other.group, 'Blade').y).toBeCloseTo(0.0425, 6);
  });

  it('has the bit of the hole', () => {
    const drill = fitKitTool('drill-driver', model('drill-driver'), { diameterMm: 4 })!;
    expect(drill.group.getObjectByName('Bit')!.scale.toArray()).toEqual([0.5, 1, 0.5]);
  });

  it.each([180, 420, 900])('closes the clamp on %d mm, its bar where the other clamp has it', (spanMm) => {
    const clamp = fitKitTool('bar-clamp', model('bar-clamp'), { spanMm })!;
    // Pads are 20 mm on each side of the origin of the file: the fixed one at 0, the moving one at the span.
    expect(place(clamp.group, 'MovingJaw').y).toBeCloseTo(spanMm / 1000 - 0.02, 6);
    expect(place(clamp.group, 'Rail').x).toBeCloseTo(-0.096, 2);
    const rail = clamp.group.getObjectByName('Rail')!;
    expect(rail.scale.x).toBeGreaterThanOrEqual(1);
    expect(rail.scale.x * 0.256).toBeGreaterThan(spanMm / 1000);
  });

  it('leaves the shared memory to the library', () => {
    const { scene, ...rest } = model('jigsaw');
    const freed = vi.fn();
    (scene.children[0] as Mesh).geometry.addEventListener('dispose', freed);
    fitKitTool('jigsaw', { scene, ...rest }, {})!.dispose()!;
    expect(freed).not.toHaveBeenCalled();
  });

  it('is not used when a node it needs is missing', () => {
    expect(fitKitTool('drill-driver', { scene: new Group(), clips: [], anchors: {} }, {})).toBeNull();
  });
});
