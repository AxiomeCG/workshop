// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadGlb, parseGlb } from '../meshLoader';

const POINTS = new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
const INSIDE = `data:application/octet-stream;base64,${Buffer.from(POINTS).toString('base64')}`;

/** A triangle whose points are at `uri`, and its picture at `picture`. */
const gltf = (uri: string, picture?: string) =>
  JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, ...(picture && { material: 0 }) }] }],
    ...(picture && { materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }], textures: [{ source: 0 }], images: [{ uri: picture }] }),
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
    bufferViews: [{ buffer: 0, byteLength: 36 }], buffers: [{ uri, byteLength: 36 }],
  });
const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;

const URL_OF_MESH = 'https://workshop.example/demos/one/parts/top.gltf';
let mesh: string;
let asked: string[];
beforeEach(() => {
  asked = [];
  // Of the browser: three tells its progress with it.
  vi.stubGlobal('ProgressEvent', Event);
  vi.stubGlobal('fetch', async ({ url }: Request) => {
    asked.push(url);
    return new Response(url === URL_OF_MESH ? mesh : POINTS);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const OUTSIDE = [
  'http://evil.example/points.bin', 'https://evil.example/points.bin', 'HTTPS://evil.example/points.bin', '//evil.example/points.bin',
  '../points.bin', 'a/../../points.bin', '%2e%2e/points.bin', '..\\points.bin', '/points.bin', 'file:///etc/passwd',
];

describe('what a mesh of a bundle may load', () => {
  it.each(OUTSIDE)('is not %s: nothing is asked for', async (uri) => {
    await expect(parseGlb(bytes(gltf(uri)))).rejects.toThrow(/outside of the bundle/);
    expect(asked).toEqual([]);
    mesh = gltf(uri);
    await expect(loadGlb(URL_OF_MESH)).rejects.toThrow(/outside of the bundle/);
    expect(asked).toEqual([URL_OF_MESH]);
  });

  it('neither is a picture: the mesh comes without it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // What three needs to try.
    vi.stubGlobal('self', globalThis);
    vi.stubGlobal('createImageBitmap', async () => ({}));
    mesh = gltf(INSIDE, 'https://evil.example/pixel.png');
    expect((await loadGlb(URL_OF_MESH)).getAttribute('position').count).toBe(3);
    expect(asked.filter((url) => !url.startsWith('data:'))).toEqual([URL_OF_MESH]);
  });

  it('is what the file carries, or what lies next to it', async () => {
    expect((await parseGlb(bytes(gltf(INSIDE)))).getAttribute('position').count).toBe(3);
    mesh = gltf('points.bin');
    expect((await loadGlb(URL_OF_MESH)).getAttribute('position').count).toBe(3);
    expect(asked.at(-1)).toBe('https://workshop.example/demos/one/parts/points.bin');
  });

  it('is nothing else for a file picked from disk, which has no folder here', async () => {
    await expect(parseGlb(bytes(gltf('points.bin')))).rejects.toThrow(/outside of the bundle/);
    expect(asked).toEqual([]);
  });
});
