import { BoxGeometry, type BufferGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { parseManifest } from '../../model/assemblySchema';
import { describeConnectionError, listParts, parseConnection, toAssembly, type TreeNode } from '../classcadBridge';

describe('parseConnection', () => {
  it('reads an invite link of a ClassCAD on this machine', () => {
    expect(parseConnection('http://127.0.0.1:9098/?invite=abc%2B12')).toEqual({
      url: 'ws://127.0.0.1:9098/session',
      invite: 'abc+12',
    });
  });

  it('uses the local ClassCAD when the link is a hosted page', () => {
    // A hosted page runs the engine itself; the SDK joins it through the relay on this machine.
    expect(parseConnection('https://modeler.classcad.ch/editor?invite=tok')).toEqual({
      url: 'ws://127.0.0.1:9098/session',
      invite: 'tok',
    });
  });

  it('reads a WebSocket URL, with or without an invite', () => {
    expect(parseConnection('ws://localhost:9094')).toEqual({ url: 'ws://localhost:9094' });
    expect(parseConnection(' wss://cad.example.com/session?invite=tok ')).toEqual({
      url: 'wss://cad.example.com/session',
      invite: 'tok',
    });
  });

  it('says what it needs when it gets something else', () => {
    expect(() => parseConnection('')).toThrow(/paste/i);
    expect(() => parseConnection('hello')).toThrow(/invite/i);
    expect(() => parseConnection('https://example.com/')).toThrow(/invite/i);
    expect(() => parseConnection('javascript:alert(1)?invite=x')).toThrow(/invite/i);
  });
});

describe('describeConnectionError', () => {
  it('turns a failed socket into a sentence', () => {
    expect(describeConnectionError(new Event('error'), 'ws://127.0.0.1:9098/session')).toMatch(
      /could not reach.*127\.0\.0\.1:9098/i,
    );
  });

  it('keeps what the engine said', () => {
    expect(describeConnectionError(new Error('Invite revoked'), 'ws://x')).toContain('Invite revoked');
    expect(describeConnectionError({ messages: [{ text: 'No licence' }] }, 'ws://x')).toContain('No licence');
  });
});

/** An assembly with two instances of one part, one of them in a sub-assembly, and an empty part. */
const tree: Record<number, TreeNode> = {
  1: { id: 1, name: 'Stand', class: 'CC_Assembly', children: [2, 3, 9] },
  2: { id: 2, name: 'Foot', class: 'CC_ProductReference', link: 5, children: [] },
  3: { id: 3, name: 'Group', class: 'CC_ProductReference', link: 6, children: [4] },
  4: { id: 4, name: 'Foot', class: 'CC_ProductReference', link: 5, children: [] },
  5: { id: 5, name: 'Foot', class: 'CC_Part', solids: [7], children: [] },
  6: { id: 6, name: 'Group', class: 'CC_Assembly', children: [4] },
  9: { id: 9, name: 'Empty', class: 'CC_ProductReference', link: 10, children: [] },
  10: { id: 10, name: 'Empty', class: 'CC_Part', solids: [], children: [] },
};

describe('listParts', () => {
  it('lists each placed part once, sub-assemblies included', () => {
    expect(listParts(tree, 1)).toEqual([
      { objectId: 2, name: 'Foot' },
      { objectId: 4, name: 'Foot' },
    ]);
  });

  it('lists a single part', () => {
    expect(listParts(tree, 5)).toEqual([{ objectId: 5, name: 'Foot' }]);
  });

  it('gives an empty list for an empty session', () => {
    expect(listParts({}, 0)).toEqual([]);
  });
});

describe('toAssembly', () => {
  // ClassCAD is in millimeters, Z up: a 100 x 40 x 20 mm plate, and one 60 mm above it.
  const plate = (z: number): BufferGeometry => new BoxGeometry(100, 40, 20).translate(50, 0, z);
  const assembly = toAssembly('My stand', [
    { name: 'Plate', geometry: plate(0) },
    { name: 'Plate', geometry: plate(60) },
  ]);

  it('makes a valid manifest in meters, Y up, on the floor and centered', () => {
    const manifest = parseManifest(structuredClone(assembly.manifest));
    expect(manifest.boundsMm).toEqual({ width: 100, height: 80, depth: 40 });
    const [low, high] = manifest.parts;
    expect(low!.dimensionsMm).toEqual({ x: 100, y: 20, z: 40 });
    expect(low!.assembledCenterM.map((v) => Number(v.toFixed(4)) + 0)).toEqual([0, 0.01, 0]);
    expect(high!.assembledCenterM[1]).toBeCloseTo(0.07);
    expect(new Set(manifest.parts.map((part) => part.id)).size).toBe(2);
  });

  it('measures the volume on the mesh', () => {
    expect(assembly.manifest.parts[0]!.volumeCm3).toBeCloseTo(80, 3);
  });

  it('builds from the bottom up, one step per part, and invents no joint, load or cost', () => {
    const { steps, joints, loadZones, bom } = assembly.manifest;
    expect(steps.map((step) => step.partIds[0])).toEqual(assembly.manifest.parts.map((part) => part.id));
    expect(joints).toEqual([]);
    expect(loadZones).toEqual([]);
    expect(bom).toEqual([]);
    expect(assembly.notice).toMatch(/material/i);
  });
});
