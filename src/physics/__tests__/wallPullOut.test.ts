// @vitest-environment node
/// <reference types="node" />
import { readFile } from 'node:fs/promises';
import type { Box3D } from 'box3d-wasm/standard';
import { Quaternion, Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { AnchorSize, LoadZone, WallMaterialId } from '../../model/assemblySchema';
import { loadAssembly, type Assembly } from '../../model/loadAssembly';
import { parseGlb } from '../../model/meshLoader';
import { withWall } from '../../model/wallMount';
import { createWorkshopWorld, loadBox3D, type WorkshopWorld } from '../box3dWorld';
import { runCrowdTest } from '../crowdTest';
import { computeNudgeImpulse, weightLayout } from '../physicsSetup';
import { runScenario } from '../scenarioRunner';
import { tiltStatus } from '../tilt';
import { checkWall, HANG_M } from '../wallAnchorPhysics';

let b3: Box3D;
let cabinet: Assembly;
let shelf: LoadZone;
beforeAll(async () => {
  b3 = await loadBox3D();
  cabinet = await loadAssembly('public/demos/cabinet/assembly.json', {
    fetcher: async (path) => new Response(await readFile(path, 'utf8')),
    loadMesh: async (path) => parseGlb(new Uint8Array(await readFile(path)).buffer as ArrayBuffer),
  });
  expect(cabinet.source).toBe('bundle');
  shelf = cabinet.manifest.loadZones.find(({ id }) => id === 'shelf-load')!;
});

const OPEN = { 'door-hinge': (95 * Math.PI) / 180 };
const run = (world: WorkshopWorld, seconds: number) => {
  for (let i = 0; i < seconds * 60; i++) world.step();
};
/** Hung with this load, for as long as `use` needs it. */
const hung = (wall: WallMaterialId, loadKg: number, openings: Record<string, number>, use: (world: WorkshopWorld) => void) => {
  const world = createWorkshopWorld(b3, cabinet, { wall, openings });
  try {
    world.setWeights(weightLayout(loadKg, shelf));
    use(world);
  } finally {
    world.destroy();
  }
};

describe('the cabinet on its wall, in Box3D', () => {
  it('hangs at 1.15 m on concrete with 35 kg, and comes to rest', () => {
    hung('concrete', 35, OPEN, (world) => {
      run(world, 4);
      expect(world.framePose().position.y).toBeCloseTo(HANG_M, 2);
      expect(world.tiltDeg()).toBeLessThan(0.5);
      expect(world.anchorsHeld()).toEqual([true, true]);
      expect(world.isAwake()).toBe(false);
    });
  });

  it.each([[0, {}], [15, {}], [35, OPEN]])('pulls on its anchors as the formula says, with %i kg', (loadKg, openings) => {
    hung('concrete', loadKg, openings, (world) => {
      run(world, 4);
      const said = checkWall(cabinet.manifest, 'concrete', { zone: shelf, loadKg, openings });
      const forces = world.anchorForcesN();
      const sum = (axis: 'y' | 'z') => forces.reduce((total, force) => total + Math.abs(force[axis]), 0) / forces.length;
      expect(sum('y') / said.shearN).toBeCloseTo(1, 1);
      expect(Math.abs(sum('z') / said.pullN - 1)).toBeLessThan(0.12);
      // The masses of the engine and those of the manifest give the same answer.
      expect(world.wallCheck()!.safetyFactor / said.safetyFactor).toBeCloseTo(1, 1);
    });
  });

  it('tears its anchors out of plasterboard with 35 kg: the top leans out first, then it falls to the floor', () => {
    hung('placo-ba13', 35, OPEN, (world) => {
      let steps = 0;
      while (world.anchorsHeld().some(Boolean) && steps++ < 300) world.step();
      expect(world.anchorsHeld()).toEqual([false, false]);
      expect(steps / 60).toBeGreaterThan(0.3);
      expect(steps / 60).toBeLessThan(2);
      expect(world.wallCheck()).toBeNull();
      expect(world.isAwake()).toBe(true);
      // Still in the air, and already leaning to the front.
      run(world, 0.25);
      expect(world.framePose().position.y).toBeGreaterThan(0.4);
      expect(world.framePose().rotation.x).toBeGreaterThan(0.03);
      let most = 0;
      for (let i = 0; i < 180; i++) {
        world.step();
        most = Math.max(most, world.tiltDeg());
      }
      // The open door may well catch it and stand it up again on the floor.
      expect(tiltStatus(most)).toBe('TIPPED');
      expect(world.framePose().position.y).toBeLessThan(0.7);
    });
  });

  it.each([[2, 35], [3, 60], [4, 80]])('with %i anchors and %i kg on the top, it falls all the way: the cabinet lies on the floor, and the load is off it', (count, loadKg) => {
    const manifest = withWall(cabinet.manifest, 'placo-ba13', { count });
    const top = manifest.loadZones.find(({ id }) => id === 'top-load')!;
    const world = createWorkshopWorld(b3, { ...cabinet, manifest }, { wall: 'placo-ba13' });
    try {
      world.setWeights(weightLayout(loadKg, top));
      const startY = world.weightPoses().map(({ position }) => position.y);
      let steps = 0;
      while (world.isAwake() && steps++ < 900) world.step();
      // It has come to rest by itself, and nothing holds it up any more.
      expect(world.isAwake()).toBe(false);
      expect(world.anchorsHeld()).toEqual(Array(count).fill(false));
      expect(tiltStatus(world.tiltDeg())).toBe('TIPPED');
      const { position: at, rotation } = world.framePose();
      const turn = new Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
      const { width, height, depth } = manifest.boundsMm;
      const corners = [-1, 1].flatMap((x) => [0, 1].flatMap((y) => [-1, 1].map((z) => new Vector3((x * width) / 2000, (y * height) / 1000, (z * depth) / 2000).applyQuaternion(turn).y + at.y)));
      expect(Math.min(...corners)).toBeLessThan(0.03);
      expect(Math.min(...corners)).toBeGreaterThan(-0.03);
      // On its face or on its head, and not leaning on the wall: it is no higher than it is tall.
      expect(Math.max(...corners)).toBeLessThan(height / 1000 + 0.03);
      world.weightPoses().forEach(({ position }, i) => {
        expect(startY[i]).toBeGreaterThan(HANG_M + 0.5);
        expect(position.y).toBeLessThan(0.6);
      });
      expect(Math.min(...world.weightPoses().map(({ position }) => position.y))).toBeLessThan(0.12);
    } finally {
      world.destroy();
    }
  });

  it.each<[number, AnchorSize, boolean]>([[2, 'small', false], [2, 'medium', false], [2, 'large', true], [3, 'medium', true], [4, 'medium', true]])('35 kg on %i × %s: it holds, %s', (count, size, holds) => {
    const manifest = withWall(cabinet.manifest, 'placo-ba13', { count, size });
    const world = createWorkshopWorld(b3, { ...cabinet, manifest }, { wall: 'placo-ba13' });
    try {
      world.setWeights(weightLayout(35, shelf));
      run(world, 4);
      expect(world.anchorsHeld()).toEqual(Array(count).fill(holds));
      expect(checkWall(manifest, 'placo-ba13', { zone: shelf, loadKg: 35 }).status === 'fail').toBe(!holds);
    } finally {
      world.destroy();
    }
  });

  it('ends on its face with the door shut', () => {
    hung('placo-ba13', 35, {}, (world) => {
      run(world, 4);
      expect(world.anchorsHeld()).toEqual([false, false]);
      expect(tiltStatus(world.tiltDeg())).toBe('TIPPED');
    });
  });

  it('stays on plasterboard with 15 kg, also when it is shoved', () => {
    hung('placo-ba13', 15, OPEN, (world) => {
      run(world, 2);
      world.push(computeNudgeImpulse(cabinet.manifest, 'side'));
      run(world, 3);
      expect(world.anchorsHeld()).toEqual([true, true]);
      expect(world.framePose().position.y).toBeCloseTo(HANG_M, 1);
    });
  });

  it('gives way when the door opens, if that was what was missing', () => {
    // Just under the limit with the door shut.
    const over = (kg: number, openings = {}) => checkWall(cabinet.manifest, 'placo-ba13', { zone: shelf, loadKg: kg, openings }).safetyFactor < 1;
    let kg = 20;
    while (!over(kg, OPEN)) kg += 0.05;
    kg += 0.3;
    expect(over(kg)).toBe(false);
    hung('placo-ba13', kg, {}, (world) => {
      run(world, 3);
      expect(world.anchorsHeld()).toEqual([true, true]);
      world.setJointValue('door-hinge', OPEN['door-hinge']);
      run(world, 3);
      expect(world.anchorsHeld()).toEqual([false, false]);
    });
  });

  it('has neither wall nor anchors on the floor', () => {
    const world = createWorkshopWorld(b3, cabinet);
    expect(world.anchorsHeld()).toEqual([]);
    expect(world.wallCheck()).toBeNull();
    expect(world.framePose().position.y).toBe(0);
    world.destroy();
  });
});

describe('the wall pull-out test', () => {
  const scenario = () => cabinet.manifest.tryIt!.scenarios.find(({ id }) => id === 'wall-pull-out')!;

  it('falls off plasterboard, and holds the same load on concrete and in timber', () => {
    const heights: [number, number][] = [];
    const result = runScenario(b3, cabinet, scenario(), (world, atS) => void heights.push([atS, world.framePose().position.y]));
    expect(result.assertions.map(({ metric, wall, status }) => [metric, wall, status])).toEqual([
      ['wallAnchorSafety', 'placo-ba13', 'PASS'],
      ['remainsStanding', 'placo-ba13', 'PASS'],
      ['wallAnchorSafety', 'concrete', 'PASS'],
      ['remainsStanding', 'concrete', 'PASS'],
      ['wallAnchorSafety', 'wood-studs', 'PASS'],
      ['remainsStanding', 'wood-studs', 'PASS'],
    ]);
    expect(result.status).toBe('PASS');
    expect(Math.min(...heights.map(([, y]) => y))).toBeLessThan(0.7);
    expect(heights.at(-1)![1]).toBeCloseTo(HANG_M, 2);
  });

  it('fails as a test of safety when it is asked to hold on plasterboard', () => {
    const strict = { ...scenario(), assertions: [{ metric: 'wallAnchorSafety' as const, op: '>=' as const, value: 1, label: 'Holds' }] };
    const result = runScenario(b3, cabinet, strict);
    expect(result.status).toBe('FAIL');
    expect(result.cause).toMatch(/wallAnchorSafety 0\.8× < 1×/);
  });

  it('is played by the crowd on the same walls', async () => {
    const open = cabinet.manifest.tryIt!.scenarios.find(({ id }) => id === 'open-door')!;
    expect(await runCrowdTest(cabinet, open, { total: 5 })).toMatchObject({ passed: 5 });
    expect(await runCrowdTest(cabinet, scenario(), { total: 3 })).toMatchObject({ total: 3, passed: 0 });
  });
});
