// @vitest-environment node
import type { Box3D } from 'box3d-wasm/standard';
import { Quaternion, Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { laserBox } from '../../demos/laserBox';
import type { Joint } from '../../model/assemblySchema';
import { proceduralAssembly, type Assembly } from '../../model/loadAssembly';
import { createWorkshopWorld, loadBox3D, type Pose, type WorkshopWorld } from '../box3dWorld';
import { crowdVariations, runCrowdTest } from '../crowdTest';
import { runDesignChecks } from '../scenarioRunner';
import { tiltStatus } from '../tilt';

const RAD = Math.PI / 180;
let b3: Box3D;
let assembly: Assembly;
let hinge: Joint;
beforeAll(async () => {
  b3 = await loadBox3D();
  assembly = proceduralAssembly(laserBox);
  hinge = assembly.manifest.joints[0]!;
});

const run = (world: WorkshopWorld, seconds: number, each?: () => void) => {
  for (let i = 0; i < seconds * 60; i++) {
    world.step();
    each?.();
  }
};
const inWorld = <T>(options: Parameters<typeof createWorkshopWorld>[2], scene: (world: WorkshopWorld) => T): T => {
  const world = createWorkshopWorld(b3, assembly, options);
  try {
    return scene(world);
  } finally {
    world.destroy();
  }
};
/** Where a point of the assembled model is, once it has moved with a body. */
const moved = ({ position, rotation }: Pose, point: Vector3) =>
  point.clone().applyQuaternion(new Quaternion(rotation.x, rotation.y, rotation.z, rotation.w)).add(new Vector3(position.x, position.y, position.z));

describe('the lid of the laser box, on a real revolute joint of Box3D', () => {
  it('is made with createRevoluteJoint, its Z along the axis and its origin on the pin', () => {
    const made: { localFrameA: { position: { y: number; z: number }; rotation: { x: number; y: number; z: number; w: number } }; lowerAngle: number; upperAngle: number }[] = [];
    class WatchedWorld {
      constructor(options: ConstructorParameters<Box3D['World']>[0]) {
        const world = new b3.World(options);
        const create = world.createRevoluteJoint.bind(world);
        world.createRevoluteJoint = (a, c, settings) => (made.push(settings), create(a, c, settings));
        return world as unknown as WatchedWorld;
      }
    }
    createWorkshopWorld({ World: WatchedWorld, HEAPU8: b3.HEAPU8 } as unknown as Box3D, assembly).destroy();
    expect(made).toHaveLength(1);
    const { localFrameA, lowerAngle, upperAngle } = made[0]!;
    expect([localFrameA.position.y, localFrameA.position.z]).toEqual([0.085, -0.07]);
    const { x, y, z, w } = localFrameA.rotation;
    expect(new Vector3(0, 0, 1).applyQuaternion(new Quaternion(x, y, z, w)).distanceTo(new Vector3(...hinge.axis))).toBeLessThan(1e-6);
    expect([lowerAngle, upperAngle].map((angle) => angle / RAD)).toEqual([expect.closeTo(0, 6), expect.closeTo(105, 6)]);
  });

  it('opens from 0° to 95° and stays there, with the box standing on the bench', () => {
    inWorld({}, (world) => {
      run(world, 1);
      expect(world.jointValue(hinge.id) / RAD).toBeCloseTo(0, 0);
      world.setJointValue(hinge.id, 95 * RAD);
      let tilt = 0;
      let fastest = 0;
      let before = world.jointValue(hinge.id);
      run(world, 3, () => {
        tilt = Math.max(tilt, world.tiltDeg());
        fastest = Math.max(fastest, (world.jointValue(hinge.id) - before) * 60);
        before = world.jointValue(hinge.id);
      });
      expect(world.jointValue(hinge.id) / RAD).toBeCloseTo(95, 0);
      expect(tilt).toBeLessThan(6);
      expect(tiltStatus(world.tiltDeg())).toBe('STANDING');
      // As fast as a hand, not as a spring that is let go.
      expect(fastest).toBeLessThan(5);
      // Open and at rest, nothing is computed any more.
      expect(world.isAwake()).toBe(false);
    });
  });

  it('turns about the pin: the pin stays where it is, and the front edge goes up', () => {
    inWorld({}, (world) => {
      world.setJointValue(hinge.id, 90 * RAD);
      run(world, 3);
      const pin = new Vector3(0, 0.085, -0.07);
      expect(moved(world.jointPose(hinge.id), pin).distanceTo(moved(world.framePose(), pin))).toBeLessThan(0.0005);
      const front = moved(world.jointPose(hinge.id), new Vector3(0, 0.085, 0.07));
      expect(front.y).toBeCloseTo(0.085 + 0.14, 2);
      expect(front.z).toBeCloseTo(-0.07, 2);
    });
  });

  it('never goes past 105°, nor through the box, whatever is asked', () => {
    inWorld({}, (world) => {
      world.setJointValue(hinge.id, 300 * RAD);
      let widest = 0;
      run(world, 3, () => (widest = Math.max(widest, world.jointValue(hinge.id))));
      expect(widest / RAD).toBeLessThan(105.5);
      expect(world.jointValue(hinge.id) / RAD).toBeCloseTo(105, 0);
      world.setJointValue(hinge.id, -1);
      let lowest = Infinity;
      run(world, 3, () => (lowest = Math.min(lowest, world.jointValue(hinge.id))));
      expect(lowest / RAD).toBeGreaterThan(-0.5);
      expect(world.jointValue(hinge.id) / RAD).toBeCloseTo(0, 0);
    });
  });

  it('starts with the lid where it was left', () => {
    inWorld({ openings: { [hinge.id]: 95 * RAD } }, (world) => {
      expect(world.jointValue(hinge.id) / RAD).toBeCloseTo(95, 1);
      run(world, 2);
      expect(world.jointValue(hinge.id) / RAD).toBeCloseTo(95, 0);
      expect(world.tiltDeg()).toBeLessThan(0.5);
    });
  });

  it('starts within its limits, whatever it is told', () => {
    for (const [asked, starts] of [[300, 105], [-40, 0]] as const) {
      inWorld({ openings: { [hinge.id]: asked * RAD } }, (world) => {
        expect(world.jointValue(hinge.id) / RAD).toBeCloseTo(starts, 1);
        run(world, 1);
        expect(world.jointValue(hinge.id) / RAD).toBeCloseTo(starts, 0);
      });
    }
    // The same for the angle of the manifest.
    const wide = { ...assembly, manifest: { ...assembly.manifest, joints: [{ ...hinge, defaultM: 200 * RAD }] } };
    const world = createWorkshopWorld(b3, wide);
    expect(world.jointValue(hinge.id) / RAD).toBeCloseTo(105, 1);
    world.destroy();
  });

  it('weighs what its parts weigh, on both sides of the hinge', () => {
    const mass = (moving: boolean) => assembly.manifest.parts.filter(({ id }) => hinge.partIds.includes(id) === moving).reduce((sum, { massKg }) => sum + massKg, 0);
    inWorld({}, (world) => {
      expect(world.jointMassKg(hinge.id)).toBeCloseTo(mass(true), 4);
      expect(world.frameMassKg()).toBeCloseTo(mass(false), 4);
    });
  });

  it('gives every handle back, also when the joint cannot be made', () => {
    const joints: { deleted: number }[] = [];
    let bodies = 0;
    const watched = (broken: boolean) =>
      class {
        constructor(options: ConstructorParameters<Box3D['World']>[0]) {
          const world = new b3.World(options);
          const [createBody, createJoint, free] = [world.createBody.bind(world), world.createRevoluteJoint.bind(world), world.delete.bind(world)];
          bodies++;
          world.delete = () => (bodies--, free());
          world.createBody = (made) => {
            const body = createBody(made);
            const release = body.delete.bind(body);
            bodies++;
            body.delete = () => (bodies--, release());
            return body;
          };
          world.createRevoluteJoint = (...args) => {
            if (broken) throw new Error('no memory left');
            const joint = createJoint(...args);
            const seen = { deleted: 0 };
            joints.push(seen);
            const release = joint.delete.bind(joint);
            joint.delete = () => (seen.deleted++, release());
            return joint;
          };
          return world as object;
        }
      };
    const engine = (broken: boolean) => ({ World: watched(broken), HEAPU8: b3.HEAPU8 }) as unknown as Box3D;
    const world = createWorkshopWorld(engine(false), assembly);
    world.destroy();
    world.destroy();
    expect(joints).toEqual([{ deleted: 1 }]);
    expect(bodies).toBe(0);
    expect(() => createWorkshopWorld(engine(true), assembly)).toThrow('no memory left');
    expect(bodies).toBe(0);
    // Two joints of the same id would share one place: the first would never be given back.
    const twice = { ...assembly, manifest: { ...assembly.manifest, joints: [hinge, { ...hinge }] } };
    joints.length = 0;
    expect(() => createWorkshopWorld(engine(false), twice)).toThrow(/lid-hinge.*twice/);
    expect(joints).toEqual([{ deleted: 1 }]);
    expect(bodies).toBe(0);
  });

  it('leaks nothing: 200 worlds use no more memory than the first ones', () => {
    const live = () =>
      inWorld({}, (world) => {
        world.setJointValue(hinge.id, 1);
        run(world, 0.05);
      });
    for (let i = 0; i < 20; i++) live();
    const before = b3.HEAPU8.length;
    for (let i = 0; i < 200; i++) live();
    expect(b3.HEAPU8.length).toBe(before);
  });
});

describe('the scenarios of a hinge', () => {
  it('open the lid to the angle of the action, and pass', async () => {
    const results = await runDesignChecks(assembly);
    expect(results.map(({ id, status, cause }) => [id, status, cause])).toEqual([['open-lid', 'PASS', undefined], ['desk-bump', 'PASS', undefined]]);
    const [open, bump] = results;
    expect(open!.measures.maxTiltDeg).toBeLessThanOrEqual(6);
    // A push that does nothing would prove nothing.
    expect(bump!.measures.maxTiltDeg).toBeGreaterThan(1);
  });

  it('are played by the crowd too, each with a lid that is opened a little less', async () => {
    const [, bump] = assembly.manifest.tryIt!.scenarios;
    const travels = crowdVariations(assembly.manifest, bump!).map(({ travel }) => travel[hinge.id]!);
    expect(new Set(travels.map(({ open }) => open)).size).toBe(50);
    for (const { open, closed } of travels) {
      expect(open).toBeGreaterThanOrEqual(0.8 * hinge.maxM - 1e-9);
      expect(open).toBeLessThanOrEqual(hinge.maxM);
      expect(closed).toBeGreaterThanOrEqual(0);
    }
    const { total, passed } = await runCrowdTest(assembly, bump!);
    expect([total, passed]).toEqual([50, 50]);
  });
});
