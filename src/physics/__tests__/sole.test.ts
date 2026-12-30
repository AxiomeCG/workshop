// @vitest-environment node
import { BoxGeometry, BufferAttribute, BufferGeometry, CylinderGeometry, LatheGeometry, Vector2, Vector3 } from 'three';
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js';
import { describe, expect, it } from 'vitest';
import { parseManifest } from '../../model/assemblySchema';
import { loadPlaces } from '../../model/loadPlace';
import { createWorkshopWorld, loadBox3D } from '../box3dWorld';
import { isOver } from '../overHole';
import { checkPlaces } from '../placeCheck';
import { runDesignChecks } from '../scenarioRunner';
import { soleNotes, solesOf } from '../sole';

/** A hollow stand, 60 mm high, as a lathe makes it: it stands on six feet when `archMm` is not 0, and has flutes above. */
function stand(footMm: number, archMm: number): BufferGeometry {
  const sides = 288;
  const profile = [[3.5, 0], [footMm / 2 - 1, 0], [footMm / 2, 1], [footMm / 2, 4], [footMm / 2 - 0.6, 5.3], [24, 6.6], [20, 8], [18, 10], [16, 14], [15, 21], [14.6, 38], [14.6, 53], [14.8, 56], [15.2, 58], [15, 59], [14, 60], [12, 60], [11, 59], [11, 10], [9, 8], [3.5, 6.4]];
  const points: number[] = [];
  const corners: number[] = [];
  profile.forEach(([r, h], j) => {
    for (let i = 0; i < sides; i++) {
      const a = (i * 2 * Math.PI) / sides;
      const radius = r! + (j >= 7 && j <= 11 ? 0.72 * (1 + Math.cos(24 * a)) : 0);
      points.push((radius * Math.cos(a)) / 1000, (h! + (j <= 2 ? archMm * Math.max(0, Math.cos(6 * a)) ** 2 : 0)) / 1000, (radius * Math.sin(a)) / 1000);
      const [k, l] = [(i + 1) % sides, (j + 1) % profile.length];
      corners.push(j * sides + i, l * sides + i, l * sides + k, j * sides + i, l * sides + k, j * sides + k);
    }
  });
  return new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(points), 3)).setIndex(corners).toNonIndexed();
}
/** A box whose lower edges are cut: it stands on less than its bounds. */
function chamfered(halfM: number, cutM: number): BufferGeometry {
  const points = [-1, 1].flatMap((x) => [-1, 1].flatMap((z) => [new Vector3(x * (halfM - cutM), 0, z * (halfM - cutM)), new Vector3(x * halfM, cutM, z * halfM), new Vector3(x * halfM, 2 * halfM, z * halfM)]));
  const faces = new ConvexHull().setFromPoints(points).faces.flatMap((face) => {
    const around: Vector3[] = [];
    let edge = face.edge;
    do {
      around.push(edge.head().point);
      edge = edge.next;
    } while (edge !== face.edge);
    return around;
  });
  return new BufferGeometry().setFromPoints(faces);
}

type Solid = { id: string; geometry: BufferGeometry; massKg?: number };
async function model(solids: Solid[], tryIt?: object) {
  const manifest = parseManifest({
    schemaVersion: '1.0', id: 'stand', name: 'Stand', units: { mesh: 'meters-yup', dimensions: 'mm' }, boundsMm: { width: 60, height: 60, depth: 60 },
    materials: { pla: { name: 'PLA', color: '#ffffff', roughness: 0.5, metalness: 0, densityKgM3: 1240, youngsModulusMPa: 2400, yieldStrengthMPa: 40 } },
    parts: solids.map(({ id, massKg = 0.05 }) => ({ id, name: id, file: `${id}.glb`, materialId: 'pla', dimensionsMm: { x: 60, y: 60, z: 60 }, assembledCenterM: [0, 0.03, 0], massKg, volumeCm3: 40, explodeOffsetM: [0, 0, 0], insertOffsetM: [0, 0, 0], group: 'carcass' })),
    joints: [], loadZones: [], steps: [], bom: [], ...(tryIt && { tryIt }),
  });
  return { manifest, geometries: new Map(solids.map(({ id, geometry }) => [id, geometry])), places: await loadPlaces(manifest, async () => new ArrayBuffer(0)), source: 'local' as const };
}
const table = { environment: { name: 'Table', items: [{ id: 'table', body: 'fixed', shapes: [{ box: [1, 0.7, 1], atM: [0, 0.35, 0] }] }], object: { on: 'table', atM: [0, 0.7, 0] } }, scenarios: [{ id: 'rest', name: 'Rest', description: '', actions: [], assertions: [{ metric: 'maxTiltDeg', op: '<=', value: 1, label: 'Tilt' }] }] };

describe('the sole that a model stands on', () => {
  it.each([[54, 2.6], [54, 0], [72, 2.6]])('holds up a stand with a foot of %i mm and arches of %f mm, whatever is above', async (foot, arch) => {
    const b3 = await loadBox3D();
    const assembly = await model([{ id: 'stand', geometry: stand(foot, arch) }], table);
    expect(() => checkPlaces(b3, assembly)).not.toThrow();
  });

  it('is the real one, to 1 mm or 2 %, on every side', async () => {
    const b3 = await loadBox3D();
    const shapes: Record<string, BufferGeometry> = { feet: stand(54, 2.6), flat: stand(54, 0), wide: stand(72, 2.6), chamfered: chamfered(0.1, 0.004), box: new BoxGeometry(0.1, 0.1, 0.1), can: new CylinderGeometry(0.05, 0.05, 0.1, 200), coaster: new CylinderGeometry(0.05, 0.05, 0.004, 200), foot: new CylinderGeometry(0.056, 0.056, 0.008, 200), long: new BoxGeometry(0.018, 0.4, 0.32) };
    for (const [id, geometry] of Object.entries(shapes)) {
      const [sole] = solesOf(b3, await model([{ id, geometry }]));
      expect(sole!.gapM, id).toBeLessThanOrEqual(sole!.allowedM);
      expect(soleNotes(b3, await model([{ id, geometry }])), id).toEqual([]);
    }
  });

  it('holds as much on every side: a round one leans by the same whichever way it is pushed, and by what the formula says', async () => {
    const b3 = await loadBox3D();
    // 6 cm wide, 10 cm high. The push turns it about the edge of its sole, and it climbs until that speed is spent.
    const [r, half, h] = [0.03, 0.05, 0.1];
    const speed = 0.2;
    const edge = r ** 2 / 4 + h ** 2 / 12 + r ** 2 + half ** 2;
    const top = Math.atan2(r, half);
    const byHandDeg = ((top - Math.acos(Math.cos(top) + ((speed * h) ** 2 / (2 * edge)) / (9.81 * Math.hypot(r, half)))) * 180) / Math.PI;
    const assembly = await model([{ id: 'can', geometry: new CylinderGeometry(r, r, h, 200).translate(0, half, 0), massKg: 0.2 }]);
    assembly.manifest.boundsMm.height = 1000 * h;
    for (let way = 0; way < 360; way += 15) {
      const [c, s] = [Math.cos((way * Math.PI) / 180), Math.sin((way * Math.PI) / 180)];
      const world = createWorkshopWorld(b3, assembly);
      let tiltDeg = 0;
      for (let step = 0; step < 90; step++) {
        if (step === 15) world.push([0.2 * speed * c, 0, 0.2 * speed * s]);
        world.step();
        tiltDeg = Math.max(tiltDeg, world.tiltDeg());
      }
      world.destroy();
      expect(Math.abs(tiltDeg - byHandDeg), `${way}°: ${tiltDeg.toFixed(1)}° for ${byHandDeg.toFixed(1)}°`).toBeLessThan(2);
    }
  });

  it('weighs nothing, and is only that of the parts on the ground', async () => {
    const b3 = await loadBox3D();
    const above = { id: 'above', geometry: stand(54, 0).translate(0, 0.06, 0), massKg: 0.2 };
    const assembly = await model([{ id: 'below', geometry: stand(54, 0) }, above]);
    expect(solesOf(b3, assembly).map(({ name }) => name)).toEqual(['below']);
    const world = createWorkshopWorld(b3, assembly);
    expect(world.frameMassKg()).toBeCloseTo(0.25, 5);
    world.destroy();
  });

  it.each([1, 2, 5, 20])('does not hide what it stands on: a thin shelf is found under a round foot of %i parts, turned or not', async (count) => {
    const b3 = await loadBox3D();
    // Each part goes down to the ground, right in the middle.
    const parts = Array.from({ length: count }, (_, i) => ({ id: `ring${i}`, geometry: new CylinderGeometry(0.056 - i * 0.001, 0.056 - i * 0.001, 0.02 + i * 0.002, 96).translate(0, 0.01 + i * 0.001, 0) }));
    for (const [y, turn] of [[0.5, 0], [1.1, 25], [0.47, -40]] as const) {
      const shelf = { id: 'shelf', body: 'fixed', atM: [0.2, y, -0.3], shapes: [{ box: [0.4, 0.03, 0.2], atM: [0, -0.015, 0] }] };
      const nudge = { id: 'nudge', name: 'Nudge', description: '', actions: [{ atS: 0.6, kind: 'push', direction: 'side', multiplier: 0.3 }], assertions: [], expect: [{ item: 'object', check: 'stays-on', on: 'shelf' }, { item: 'object', check: 'ends-on', on: 'shelf' }] };
      const assembly = await model(parts, { environment: { name: 'Shelf', items: [shelf], object: { on: 'shelf', atM: [0.2, y, -0.3], turnDeg: [0, turn, 0] } }, scenarios: [nudge] });
      expect(() => checkPlaces(b3, assembly), `${y} m`).not.toThrow();
      const [result] = await runDesignChecks(assembly);
      expect(result!.expected.map(({ status, measured }) => `${status} ${measured}`)).toEqual(['PASS From 0.5 s, the gap stayed within 3 cm.', 'PASS ends on Shelf']);
    }
  });

  it('sees the hollow of either of the two', () => {
    const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } };
    const tube = new LatheGeometry(([[0.02, 0], [0.03, 0], [0.03, 0.1], [0.02, 0.1], [0.02, 0]] as [number, number][]).map((at) => new Vector2(...at)), 96);
    const onTube = (radius: number, x = 0) => isOver({ meshes: [{ geometry: new CylinderGeometry(radius, radius, 0.05, 48).translate(x, 0.125, 0), pose }], lowM: 0.1 }, { meshes: [{ geometry: tube, pose }], topM: 0.1 }, 0.03);
    expect([onTube(0.01), onTube(0.01, 0.015), onTube(0.025)]).toEqual([false, true, true]);
  });

  it('is not sure of what stands on nothing but a hole', async () => {
    const b3 = await loadBox3D();
    /** A tube of 60 mm with a hole of 40 mm. With `floorM`, its hole is closed that far from its lower end. */
    const tube = (floorM?: number) => new LatheGeometry(([[0.02, 0], [0.03, 0], [0.03, 0.1], [0.02, 0.1], [0.02, floorM ?? 0], ...(floorM === undefined ? [] : [[0, floorM]])] as [number, number][]).map((at) => new Vector2(...at)), 96);
    const box = (id: string, size: [number, number, number], x = 0) => ({ id, body: 'fixed', atM: [x, 0.5, 0], shapes: [{ box: size, atM: [0, -size[1] / 2, 0] }] });
    const cup = { id: 'jar', body: 'fixed', atM: [0, 0.4, 0], shapes: [{ cylinder: [0.04, 0.1], atM: [0, 0.05, 0] }] };
    const played = async (geometry: BufferGeometry, item: { id: string }) => {
      const quiet = { id: 'quiet', name: 'Quiet', description: '', actions: [], assertions: [], expect: ['stays-on', 'ends-on'].map((check) => ({ item: 'object', check, on: item.id })) };
      const alone = { ...quiet, id: 'alone', expect: [], assertions: [{ metric: 'remainsStanding', op: '==', value: true, label: 'Stands' }] };
      const assembly = await model([{ id: 'thing', geometry }], { environment: { name: 'Trial', items: [item], object: { on: item.id, atM: [0, 0.5, 0] } }, scenarios: [quiet, alone] });
      return { notes: checkPlaces(b3, assembly), results: await runDesignChecks(assembly) };
    };
    const sure = async (geometry: BufferGeometry, item: { id: string }) => {
      const { notes, results } = await played(geometry, item);
      expect(notes).toEqual([]);
      expect(results.map(({ status }) => status)).toEqual(['PASS', 'PASS']);
    };
    const { notes, results } = await played(tube(), box('peg', [0.02, 0.5, 0.02]));
    expect(notes).toEqual([expect.stringMatching(/“Stand” does not touch “Peg”.*a hole or a hollow.*not sure/)]);
    expect(results.map(({ status }) => status)).toEqual(['UNSURE', 'UNSURE']);
    expect(results[0]!.expected.map(({ status }) => status)).toEqual(['UNSURE', 'UNSURE']);
    for (const { cause } of results) expect(cause).toMatch(/does not touch “Peg”/);
    // The same peg under a full one, under a cup whose bottom is a little higher than its rim, and the same tube on a desk.
    await sure(new CylinderGeometry(0.03, 0.03, 0.1, 96).translate(0, 0.05, 0), box('peg', [0.02, 0.5, 0.02]));
    await sure(tube(0.003), box('peg', [0.02, 0.5, 0.02]));
    await sure(tube(), box('desk', [0.4, 0.02, 0.4]));
    await sure(tube(), cup);
    // A bar that goes across the hole does carry it.
    await sure(tube(), box('bar', [0.2, 0.02, 0.01]));
  });

  it('is not said to be bad when it stands across two things: that is a limit of Workshop', async () => {
    const b3 = await loadBox3D();
    const desk = (id: string, x: number) => ({ id, body: 'fixed', atM: [x, 0.5, 0], shapes: [{ box: [0.2, 0.02, 0.2], atM: [0, -0.01, 0] }] });
    const across = async (x: number, geometry = new CylinderGeometry(0.03, 0.03, 0.1, 96).translate(0, 0.05, 0)) => {
      const assembly = await model([{ id: 'can', geometry }], { environment: { name: 'Gap', items: [desk('desk', -0.105), desk('side', 0.105)], object: { on: 'desk', atM: [x, 0.5, 0] } }, scenarios: [{ id: 'rest', name: 'Rest', description: '', actions: [], assertions: [{ metric: 'maxTiltDeg', op: '<=', value: 1, label: 'Tilt' }] }] });
      return () => checkPlaces(b3, assembly);
    };
    expect(await across(0)).toThrow(/right under.*limit of Workshop, not a fault of the model/);
    // Its middle is not over its origin: it does not fall either.
    expect(await across(-0.008, new CylinderGeometry(0.03, 0.03, 0.1, 96).translate(0.008, 0.05, 0))).toThrow(/limit of Workshop, not a fault of the model/);
    expect(await across(-0.008, new CylinderGeometry(0.03, 0.03, 0.1, 96).translate(0.008, 0.05, 0))).not.toThrow(/it falls/);
    expect(await across(-0.03)).not.toThrow();
  });

  it('is told when it cannot be made: a fall is not put down to the model alone', async () => {
    const b3 = await loadBox3D();
    // No thickness: Box3D cannot make a solid of it, and its bounds stand in for it.
    const flat = { id: 'plate', geometry: new BufferGeometry().setFromPoints([new Vector3(-0.03, 0, -0.03), new Vector3(0.03, 0, -0.03), new Vector3(-0.03, 0, 0.03)]) };
    const heavy = { id: 'arm', geometry: new BoxGeometry(0.02, 0.02, 0.02).translate(0.06, 0.02, 0), massKg: 2 };
    const assembly = await model([flat, heavy], table);
    expect(soleNotes(b3, assembly)).toEqual([expect.stringMatching(/^The physics does not stand “plate” on its real sole: it is up to [\d.]+ mm off/)]);
    expect(() => checkPlaces(b3, assembly)).toThrow(/with nobody near it\..*It may not be the model.*“plate”.* mm off/);
  });
});
