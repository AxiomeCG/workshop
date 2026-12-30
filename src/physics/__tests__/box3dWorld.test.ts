// @vitest-environment node
/// <reference types="node" />
import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Vec3 } from '../../model/assemblySchema';
import { loadAssembly, type Assembly } from '../../model/loadAssembly';
import { parseGlb } from '../../model/meshLoader';
import { createWorkshopWorld, hullOf, loadBox3D, type WorkshopWorld } from '../box3dWorld';
import type { Box3D } from 'box3d-wasm/standard';
import { colliderFor, computeNudgeImpulse, movingPartsAbove, shakePulses, weightLayout } from '../physicsSetup';
import { tiltStatus } from '../tilt';

const BUNDLE = 'public/demos/nightstand/assembly.json';

/** The ClassCAD bundle that ships with the app, read from disk. */
const classCadNightstand = () =>
  loadAssembly(BUNDLE, {
    fetcher: async (path) => new Response(await readFile(path, 'utf8')),
    loadMesh: async (path) => {
      const file = await readFile(path);
      return parseGlb(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
    },
  });

let b3: Box3D;
beforeAll(async () => {
  b3 = await loadBox3D();
});

const run = (world: WorkshopWorld, seconds: number) => {
  for (let i = 0; i < seconds * 60; i++) world.step();
};
const times = (impulse: Vec3, factor: number) => impulse.map((value) => value * factor) as Vec3;

describe('tiltStatus', () => {
  it('names the three states', () => {
    expect([0, 1.9].map(tiltStatus)).toEqual(['STANDING', 'STANDING']);
    expect([2, 12, 29.9].map(tiltStatus)).toEqual(['TIPPING', 'TIPPING', 'TIPPING']);
    expect([30, 90, 180].map(tiltStatus)).toEqual(['TIPPED', 'TIPPED', 'TIPPED']);
  });
});

describe('the bundle on disk', () => {
  it('is the ClassCAD one, not the built-in stand-in', async () => {
    const assembly = await classCadNightstand();
    expect(assembly.source).toBe('bundle');
    expect(assembly.geometries.size).toBe(15);
    expect(assembly.manifest.source?.engine).toBe('classcad');
  });
});

describe('the ClassCAD nightstand in Box3D', () => {
  let assembly: Assembly;
  let topZone: Assembly['manifest']['loadZones'][number];
  let shelfZone: typeof topZone;
  let slide: Assembly['manifest']['joints'][number];
  beforeAll(async () => {
    assembly = await classCadNightstand();
    // Without this, a bundle that fails to load would leave these tests on the built-in stand-in.
    expect(assembly.source).toBe('bundle');
    [topZone, shelfZone] = assembly.manifest.loadZones as [typeof topZone, typeof topZone];
    slide = assembly.manifest.joints[0]!;
  });

  /** Runs `scene` in a world of its own, which is always destroyed. */
  const inWorld = <T>(options: Partial<Parameters<typeof createWorkshopWorld>[2]>, scene: (world: WorkshopWorld) => T): T => {
    const world = createWorkshopWorld(b3, assembly, options);
    try {
      return scene(world);
    } finally {
      world.destroy();
    }
  };

  it('gives each tapered leg its own hull, not a box around it', () => {
    const world = new b3.World({ gravity: { x: 0, y: 0, z: 0 } });
    const body = world.createBody({ type: 'dynamic' });
    for (const id of ['leg-fl', 'leg-fr', 'leg-bl', 'leg-br']) {
      const collider = colliderFor(assembly.geometries.get(id)!);
      if (collider.kind !== 'hull') throw new Error(`${id} is a ${collider.kind}.`);
      expect(body.createHull(hullOf(collider.vertices)).isValid()).toBe(true);
    }
    world.destroy();
  });

  it('weighs exactly what its parts weigh', () => {
    const mass = (moving: boolean) =>
      assembly.manifest.parts
        .filter((part) => slide.partIds.includes(part.id) === moving)
        .reduce((sum, part) => sum + part.massKg, 0);
    inWorld({}, (world) => {
      expect(world.massKg('frame')).toBeCloseTo(mass(false), 3);
      expect(world.massKg(slide.id)).toBeCloseTo(mass(true), 3);
    });
  });

  it('stands still on the floor, and goes to sleep', () => {
    inWorld({}, (world) => {
      run(world, 3);
      expect(world.tiltDeg()).toBeLessThan(0.3);
      expect(Math.abs(world.pose('frame').position.y)).toBeLessThan(0.002);
      expect(world.isAwake()).toBe(false);
    });
  });

  it('carries 80 kg on its top without moving', () => {
    inWorld({}, (world) => {
      const weights = weightLayout(80, topZone);
      world.setWeights(weights);
      run(world, 4);
      expect(world.tiltDeg()).toBeLessThan(0.5);
      const poses = world.weightPoses();
      expect(poses).toHaveLength(weights.length);
      poses.forEach(({ position }, i) => {
        const bottom = position.y - weights[i]!.size[1] / 2;
        expect(Math.abs(bottom - topZone.surfaceCenterM[1])).toBeLessThan(0.003);
      });
      // At rest, nothing is drawn any more.
      expect(world.isAwake()).toBe(false);
    });
  });

  it('carries 80 kg on its shelf once the drawer is out', () => {
    const removed = movingPartsAbove(assembly.manifest, shelfZone);
    inWorld({ removed }, (world) => {
      const weights = weightLayout(80, shelfZone);
      world.setWeights(weights);
      run(world, 4);
      expect(world.tiltDeg()).toBeLessThan(0.5);
      world.weightPoses().forEach(({ position }, i) => {
        const bottom = position.y - weights[i]!.size[1] / 2;
        expect(Math.abs(bottom - shelfZone.surfaceCenterM[1])).toBeLessThan(0.003);
      });
      expect(computeNudgeImpulse(assembly.manifest, 'side', { excludeParts: removed })[0]).toBeCloseTo(5.12, 2);
    });
  });

  it.each(['side', 'front'] as const)('takes one push from the %s', (direction) => {
    inWorld({}, (world) => {
      run(world, 1);
      world.push(computeNudgeImpulse(assembly.manifest, direction));
      expect(world.isAwake()).toBe(true);
      run(world, 4);
      expect(world.tiltDeg()).toBeLessThan(1);
      expect(tiltStatus(world.tiltDeg())).toBe('STANDING');
    });
  });

  it('tips over when it is pushed three times as hard, and takes its drawer along', () => {
    inWorld({}, (world) => {
      run(world, 1);
      world.push(times(computeNudgeImpulse(assembly.manifest, 'side'), 3));
      const seen = new Set<string>([tiltStatus(world.tiltDeg())]);
      for (let i = 0; i < 240; i++) {
        world.step();
        seen.add(tiltStatus(world.tiltDeg()));
      }
      expect([...seen]).toEqual(['STANDING', 'TIPPING', 'TIPPED']);
      expect(world.tiltDeg()).toBeGreaterThan(45);
      // On its side the slide is level, and the drawer still follows the frame.
      expect(world.jointValue(slide.id)).toBeGreaterThan(-0.01);
      expect(world.jointValue(slide.id)).toBeLessThan(0.05);
      const [frame, drawer] = [world.pose('frame'), world.pose(slide.id)];
      const dot = (['x', 'y', 'z', 'w'] as const).reduce((sum, k) => sum + frame.rotation[k] * drawer.rotation[k], 0);
      expect(Math.abs(dot)).toBeGreaterThan(0.999);
    });
  });

  it('slides the drawer along its joint, up to its limits, without moving the frame', () => {
    inWorld({}, (world) => {
      run(world, 1);
      world.setJointValue(slide.id, 0.24);
      run(world, 2);
      expect(world.jointValue(slide.id)).toBeCloseTo(0.24, 2);
      const { position } = world.pose(slide.id);
      expect(position.z).toBeCloseTo(0.24, 2);
      expect(world.tiltDeg()).toBeLessThan(0.5);
      expect(Math.abs(world.pose('frame').position.z)).toBeLessThan(0.005);

      world.setJointValue(slide.id, 5);
      run(world, 2);
      expect(world.jointValue(slide.id)).toBeCloseTo(slide.maxM, 2);
      world.setJointValue(slide.id, 0);
      run(world, 2);
      expect(world.jointValue(slide.id)).toBeCloseTo(0, 2);
    });
  });

  it('starts with the drawer where it was left', () => {
    inWorld({ openings: { [slide.id]: 0.24 } }, (world) => {
      expect(world.jointValue(slide.id)).toBeCloseTo(0.24, 4);
    });
  });

  it('replaces the weights, and wakes up for it', () => {
    inWorld({}, (world) => {
      run(world, 3);
      world.setWeights(weightLayout(30, topZone));
      expect(world.isAwake()).toBe(true);
      expect(world.weightPoses()).toHaveLength(2);
      world.setWeights([]);
      expect(world.weightPoses()).toHaveLength(0);
    });
  });

  it.each(['createBody', 'createBox'] as const)('frees the weights that are there when %s fails on the second one', (broken) => {
    /** What happens to each body made while `watching`. */
    const bodies: { destroyed: number; deleted: number }[] = [];
    let watching = false;
    class WatchedWorld {
      constructor(options: ConstructorParameters<Box3D['World']>[0]) {
        const world = new b3.World(options);
        const createBody = world.createBody.bind(world);
        world.createBody = (made) => {
          if (!watching) return createBody(made);
          if (broken === 'createBody' && bodies.length === 1) throw new Error('no memory left');
          const body = createBody(made);
          const seen = { destroyed: 0, deleted: 0 };
          bodies.push(seen);
          const [destroy, free] = [body.destroy.bind(body), body.delete.bind(body)];
          body.destroy = () => (seen.destroyed++, destroy());
          body.delete = () => (seen.deleted++, free());
          if (broken === 'createBox' && bodies.length === 2) body.createBox = () => { throw new Error('no memory left'); };
          return body;
        };
        return world as unknown as WatchedWorld;
      }
    }
    const world = createWorkshopWorld({ World: WatchedWorld, HEAPU8: b3.HEAPU8 } as unknown as Box3D, assembly, {});
    watching = true;
    expect(() => world.setWeights(weightLayout(30, topZone))).toThrow('no memory left');
    const freed = Array.from({ length: broken === 'createBody' ? 1 : 2 }, () => ({ destroyed: 1, deleted: 1 }));
    expect(bodies).toEqual(freed);
    expect(world.weightPoses()).toEqual([]);
    // The world is still of use, and frees nothing twice.
    watching = false;
    world.setWeights(weightLayout(30, topZone));
    expect(world.weightPoses()).toHaveLength(2);
    world.destroy();
    expect(bodies).toEqual(freed);
  });

  it('frees the shape of a part, and the world, when its density cannot be set', () => {
    const deleted: ReturnType<typeof vi.fn>[] = [];
    let worldFreed = 0;
    class BrokenWorld {
      constructor(options: ConstructorParameters<Box3D['World']>[0]) {
        const world = new b3.World(options);
        const [createBody, freeWorld] = [world.createBody.bind(world), world.delete.bind(world)];
        world.delete = () => (worldFreed++, freeWorld());
        world.createBody = (made) => {
          const body = createBody(made);
          if (made.type === 'static') return body;
          for (const create of ['createBox', 'createHull'] as const) {
            const make = body[create].bind(body) as (options: never) => ReturnType<typeof body.createBox>;
            body[create] = (options: never) => {
              const shape = make(options);
              const free = vi.fn(shape.delete.bind(shape));
              deleted.push(free);
              return Object.assign(shape, { delete: free, setDensity: () => { throw new Error('no memory left'); } });
            };
          }
          return body;
        };
        return world as unknown as BrokenWorld;
      }
    }
    expect(() => createWorkshopWorld({ World: BrokenWorld, HEAPU8: b3.HEAPU8 } as unknown as Box3D, assembly, {})).toThrow('no memory left');
    // The leg, and the wedges of its sole.
    expect(deleted.length).toBeGreaterThan(0);
    for (const free of deleted) expect(free).toHaveBeenCalledTimes(1);
    expect(worldFreed).toBe(1);
  });

  it('gives everything back: 200 worlds use no more memory than the first ones', () => {
    const live = () => {
      const world = createWorkshopWorld(b3, assembly, {});
      world.setWeights(weightLayout(80, topZone));
      run(world, 0.05);
      world.destroy();
      world.destroy();
    };
    for (let i = 0; i < 20; i++) live();
    const before = b3.HEAPU8.length;
    // Box3D holds 128 worlds at most: without a real destroy, it would stop long before the end.
    for (let i = 0; i < 200; i++) live();
    expect(b3.HEAPU8.length).toBe(before);
  });
});

describe('a shake', () => {
  it.each([
    [0, 0], [0, 0.24], [15, 0], [30, 0.24], [80, 0],
  ])('rocks the nightstand and leaves it standing, with %d kg and the drawer open by %d m', async (loadKg, opening) => {
    const { manifest, geometries } = await classCadNightstand();
    const world = createWorkshopWorld(b3, { manifest, geometries }, { openings: { 'drawer-slide': opening } });
    world.setWeights(weightLayout(loadKg, manifest.loadZones[0]!));
    run(world, 2);
    const pulses = shakePulses(manifest, loadKg);
    let rock = 0;
    for (let i = 0; i < 5 * 60; i++) {
      for (const { atS, impulse } of pulses) if (i === Math.round(atS * 60)) world.push(impulse);
      world.step();
      rock = Math.max(rock, world.tiltDeg());
    }
    expect(rock).toBeGreaterThan(3);
    expect(rock).toBeLessThan(15);
    expect(world.tiltDeg()).toBeLessThan(0.1);
    for (const { position } of world.weightPoses()) expect(position.y).toBeGreaterThan(0.5);
    world.destroy();
  });
});
