import type { Box3D } from 'box3d-wasm/standard';
import { beforeAll, describe, expect, it } from 'vitest';
import { fallbackNightstand } from '../../demos/fallbackNightstand';
import { totalMassKg, type Vec3 } from '../../model/assemblySchema';
import { builtInAssembly } from '../../model/loadAssembly';
import { createWorkshopWorld, loadBox3D } from '../box3dWorld';
import { colliderFor, computeNudgeImpulse, LOADS_KG, movingPartsAbove, shakePulses, weightLayout } from '../physicsSetup';

const { manifest, createGeometry } = fallbackNightstand;
const [topZone, shelfZone] = manifest.loadZones as [(typeof manifest.loadZones)[0], (typeof manifest.loadZones)[0]];

describe('weightLayout', () => {
  it.each([0.4, 22, 75])('makes one block of %d kg, in the proportions and the density of the others', (loadKg) => {
    const [block, ...others] = weightLayout(loadKg, topZone);
    expect(others).toEqual([]);
    const [x, y, z] = block!.size;
    expect(block!.massKg / (x * y * z)).toBeCloseTo(20 / (0.16 * 0.108 * 0.16), 0);
    expect(block!.position[1] - y / 2).toBeGreaterThan(topZone.surfaceCenterM[1]);
  });

  it('adds up to the chosen load', () => {
    for (const load of LOADS_KG) {
      expect(weightLayout(load, topZone).reduce((sum, weight) => sum + weight.massKg, 0)).toBe(load);
    }
  });

  it('keeps every weight on the panel, above it and clear of the others', () => {
    for (const zone of [topZone, shelfZone]) {
      const weights = weightLayout(80, zone);
      const [cx, surface, cz] = zone.surfaceCenterM;
      for (const { size, position } of weights) {
        expect(Math.abs(position[0] - cx) + size[0] / 2).toBeLessThan(zone.spanMm / 2000);
        expect(Math.abs(position[2] - cz) + size[2] / 2).toBeLessThan(zone.widthMm / 2000);
        expect(position[1] - size[1] / 2).toBeGreaterThan(surface);
      }
      for (const a of weights) {
        for (const b of weights) {
          if (a === b) continue;
          const overlaps = [0, 1, 2].every((i) => Math.abs(a.position[i]! - b.position[i]!) < (a.size[i]! + b.size[i]!) / 2);
          expect(overlaps).toBe(false);
        }
      }
    }
  });

  it('fits the 80 kg pile under the top panel', () => {
    for (const { size, position } of weightLayout(80, shelfZone)) {
      expect(position[1] + size[1] / 2).toBeLessThan(0.502);
    }
  });
});

describe('movingPartsAbove', () => {
  it('finds the drawer in the way of the shelf, and nothing above the top', () => {
    expect([...movingPartsAbove(manifest, shelfZone)].sort()).toEqual([...manifest.joints[0]!.partIds].sort());
    expect(movingPartsAbove(manifest, topZone).size).toBe(0);
  });
});

describe('computeNudgeImpulse', () => {
  it('follows the mass that is there: less without the drawer', () => {
    expect(computeNudgeImpulse(manifest, 'side')[0]).toBeCloseTo(6.41, 2);
    expect(computeNudgeImpulse(manifest, 'side', { excludeGroups: ['drawer'] })[0]).toBeCloseTo(5.12, 2);
  });

  it('leaves out the parts the load test takes out', () => {
    const [x, y, z] = computeNudgeImpulse(manifest, 'front', { excludeParts: movingPartsAbove(manifest, shelfZone) });
    expect([x, y]).toEqual([0, 0]);
    expect(z).toBeCloseTo(5.12, 2);
  });
});

describe('colliderFor', () => {
  it('uses a box for a panel and a hull for a tapered leg', () => {
    const panel = colliderFor(createGeometry('top-panel'));
    expect(panel.kind).toBe('cuboid');
    if (panel.kind === 'cuboid') expect(panel.halfExtents.map((v) => Number(v.toFixed(4)))).toEqual([0.21, 0.009, 0.18]);
    expect(colliderFor(createGeometry('leg-fl')).kind).toBe('hull');
  });
});

describe('the built-in nightstand in Box3D', () => {
  let b3: Box3D;
  beforeAll(async () => {
    b3 = await loadBox3D();
  });

  /** Drops the weights on the nightstand, pushes it, and says how it ends up. */
  function simulate({ loadKg = 0, impulse = [0, 0, 0] as Vec3, seconds = 3 }) {
    const world = createWorkshopWorld(b3, builtInAssembly());
    const weights = weightLayout(loadKg, topZone);
    world.setWeights(weights);
    const run = (duration: number) => {
      for (let i = 0; i < duration * 60; i++) world.step();
    };
    run(1.5);
    world.push(impulse);
    run(seconds);
    const result = {
      mass: world.massKg('frame') + world.massKg(manifest.joints[0]!.id),
      tiltDeg: world.tiltDeg(),
      weightBottoms: world.weightPoses().map(({ position }, i) => position.y - weights[i]!.size[1] / 2),
    };
    world.destroy();
    return result;
  }

  it('weighs what its parts weigh and stands still', () => {
    const { mass, tiltDeg } = simulate({});
    expect(mass).toBeCloseTo(totalMassKg(manifest), 2);
    expect(tiltDeg).toBeLessThan(0.5);
  });

  it('carries 80 kg on its top without moving', () => {
    const { tiltDeg, weightBottoms } = simulate({ loadKg: 80 });
    expect(tiltDeg).toBeLessThan(0.5);
    for (const bottom of weightBottoms) expect(bottom).toBeCloseTo(0.52, 2);
  });

  it('takes the push of the app, and falls when it is pushed three times as hard', () => {
    const push = computeNudgeImpulse(manifest, 'side');
    expect(simulate({ impulse: push }).tiltDeg).toBeLessThan(1);
    expect(simulate({ impulse: push.map((v) => v * 3) as Vec3 }).tiltDeg).toBeGreaterThan(45);
  });
});

describe('shakePulses', () => {
  it('pushes from the left, then from the right and behind, softer than one full push', () => {
    const [first, second, ...others] = shakePulses(manifest);
    expect(others).toEqual([]);
    const [push] = computeNudgeImpulse(manifest, 'side');
    expect(first!.atS).toBe(0);
    expect(first!.impulse[0]).toBeGreaterThan(0);
    expect(first!.impulse[0]).toBeLessThan(push);
    expect(second!.atS).toBeGreaterThan(0.1);
    expect(second!.impulse[0]).toBeLessThan(0);
    expect(second!.impulse[2]).toBeGreaterThan(0);
  });
});
