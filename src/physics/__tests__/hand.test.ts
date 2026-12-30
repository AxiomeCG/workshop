// @vitest-environment node
import { readFileSync } from 'node:fs';
import { Box3, BoxGeometry, CylinderGeometry, LatheGeometry, Mesh, Quaternion, TorusGeometry, Vector2, Vector3, type BufferGeometry } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js';
import { describe, expect, it } from 'vitest';
import { readModel } from '../../cli/checkModel';
import { parseManifest, type TryScenario } from '../../model/assemblySchema';
import { gripsOf, type HandAct, type HandScript } from '../../model/handScript';
import type { Assembly } from '../../model/loadAssembly';
import { handFor, loadGrips, loadPlaces } from '../../model/loadPlace';
import { RayGrid } from '../../model/rayGrid';
import { meshesOf } from '../../scene/HandRig';
import { createWorkshopWorld, loadBox3D, STEP_S } from '../box3dWorld';
import { isInside, piecesOf } from '../contactPieces';
import { inHand } from '../handBody';
import { THROUGH_MM, throughOf } from '../handPlay';
import { createHandProbe, skinOf, surfaceOf } from '../handProbe';
import { PALM, PALM_HULLS, PHALANGES } from '../handShape';
import { HAND_SKIN } from '../handSkin';
import { runScenario } from '../scenarioRunner';
import { HULL_ROOM } from '../soundHull';

const fileOf = (path: string): ArrayBuffer => {
  const file = readFileSync(path);
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
};
const library = async (path: string) => fileOf(path);
const handFile = async () => (await new GLTFLoader().parseAsync(fileOf('public/kit/actors/workshop-hand.glb'), '')).scene;

type Solid = { geometry: BufferGeometry; massKg: number };
const quiet = { id: 'rest', name: 'Rest', description: '', actions: [], assertions: [{ metric: 'remainsStanding', op: '==', value: true, label: 'Stands' }] };
/** Some solids that are one model, and what a hand does to it. */
async function model(solids: Record<string, Solid>, hand: HandScript, environment: unknown = 'grid'): Promise<Assembly> {
  const box = new Box3();
  const parts = Object.entries(solids).map(([id, { geometry, massKg }]) => {
    geometry.computeBoundingBox();
    const [size, center] = [geometry.boundingBox!.getSize(new Vector3()), geometry.boundingBox!.getCenter(new Vector3())];
    box.union(geometry.boundingBox!);
    return { id, name: id, file: `${id}.glb`, materialId: 'oak', dimensionsMm: { x: size.x * 1000, y: size.y * 1000, z: size.z * 1000 }, assembledCenterM: center.toArray(), massKg, volumeCm3: size.x * size.y * size.z * 1e6, explodeOffsetM: [0, 0, 0], insertOffsetM: [0, 0, 0], group: 'carcass' };
  });
  const all = box.getSize(new Vector3()).multiplyScalar(1000);
  const manifest = parseManifest({
    schemaVersion: '1.0', id: 'test', name: 'Test', units: { mesh: 'meters-yup', dimensions: 'mm' }, boundsMm: { width: all.x, height: all.y, depth: all.z },
    materials: { oak: Object.values(JSON.parse(readFileSync('public/demos/nightstand/assembly.json', 'utf8')).materials)[0] },
    parts, joints: [], loadZones: [], steps: [], bom: [], tryIt: { environment, scenarios: [{ ...quiet, hand }] },
  });
  return { manifest, geometries: new Map(Object.entries(solids).map(([id, { geometry }]) => [id, geometry])), places: await loadPlaces(manifest, library), grips: await loadGrips(manifest, library), source: 'local' };
}
const block = (x: number, y: number, z: number, massKg: number): Solid => ({ geometry: new BoxGeometry(x, y, z).translate(0, y / 2, 0), massKg });

type Seen = { atS: number; place: Vector3; moved: number; tiltDeg: number; held: boolean; palm: Vector3 };
/** Plays the first scenario, and keeps where the model and the palm are at every step. */
async function play(assembly: Assembly, scenario: TryScenario = assembly.manifest.tryIt!.scenarios[0]!) {
  const track: Seen[] = [];
  const b3 = await loadBox3D();
  const result = runScenario(b3, assembly, scenario, (world, atS) => {
    const { position } = world.framePose();
    track.push({ atS, place: new Vector3().copy(position), moved: Math.hypot(position.x, position.y, position.z), tiltDeg: world.tiltDeg(), held: world.hand!.holds(), palm: new Vector3().copy(world.hand!.pose(PALM).position) });
  });
  const deepestMm = Math.max(0, ...result.hand!.depths.map(({ mm }) => mm));
  return { result, track, deepestMm, at: (seconds: number) => track.find(({ atS }) => atS >= seconds)! };
}

const PUSH: HandAct[] = [
  { atS: 0.3, grip: 'flat-palm@1', atM: [-0.05, 0.1, 0], approach: [1, 0, 0], thumb: [0, 1, 0] },
  { atS: 1.8, moveM: [0.05, 0, 0], mostN: 15 },
  { atS: 3, release: true },
];

describe('the shape of the hand', () => {
  it('goes around all of the skin of the file, and is where its joints are', async () => {
    const scene = await handFile();
    const point = new Vector3();
    for (const [bone, meshes] of meshesOf(scene)) {
      expect(meshes.length, bone).toBeGreaterThan(0);
      const phalanx = PHALANGES.find(({ name }) => name === bone);
      const outMm = phalanx
        ? ((from, to) => (at: Vector3) => {
            const along = to.clone().sub(from);
            const share = Math.min(1, Math.max(0, at.clone().sub(from).dot(along) / along.lengthSq()));
            return at.distanceTo(from.clone().addScaledVector(along, share)) - phalanx.radius;
          })(new Vector3(...phalanx.from), new Vector3(...phalanx.to))
        : ((hulls) => (at: Vector3) => Math.min(...hulls.map(({ faces }) => Math.max(...faces.map((face) => face.normal.dot(at) - face.constant)))))(PALM_HULLS.map((corners) => new ConvexHull().setFromPoints(corners.map((corner) => new Vector3(...corner)))));
      let most = -Infinity;
      for (const mesh of meshes) {
        const { position } = mesh.geometry.attributes;
        for (let i = 0; i < position!.count; i++) most = Math.max(most, outMm(point.fromBufferAttribute(position as never, i).applyMatrix4(mesh.matrix).multiplyScalar(1000)));
      }
      expect(most, bone).toBeLessThan(0.2);
    }
  });

  it('is measured on points that are on the skin of the file', async () => {
    const scene = await handFile();
    const bones = meshesOf(scene);
    expect(Object.keys(HAND_SKIN).sort()).toEqual([...bones.keys()].sort());
    for (const [bone, tenths] of Object.entries(HAND_SKIN)) {
      const box = new Box3();
      for (const mesh of bones.get(bone)!) box.union(new Box3().setFromBufferAttribute(mesh.geometry.attributes.position as never).applyMatrix4(mesh.matrix));
      const own = new Box3();
      for (let i = 0; i < tenths.length; i += 3) own.expandByPoint(new Vector3(tenths[i]!, tenths[i + 1]!, tenths[i + 2]!).multiplyScalar(1e-4));
      expect(own.min.distanceTo(box.min), bone).toBeLessThan(0.003);
      expect(own.max.distanceTo(box.max), bone).toBeLessThan(0.003);
    }
  });

  it('is measured on all of the skin of the file', async () => {
    const bones = meshesOf(await handFile());
    const point = new Vector3();
    for (const [bone, whole] of surfaceOf('right', 1)) {
      const corners = new Set<string>();
      const walk = (patch: typeof whole): void => (patch.corners ? patch.corners.forEach((corner) => corners.add(corner.toArray().map((value) => Math.round(value * 1e5)).join())) : patch.parts!.forEach(walk));
      walk(whole);
      const missing = bones.get(bone)!.flatMap((mesh) => Array.from({ length: mesh.geometry.attributes.position!.count }, (_, i) => point.fromBufferAttribute(mesh.geometry.attributes.position as never, i).applyMatrix4(mesh.matrix).toArray().map((value) => Math.round(value * 1e5)).join()))
        .filter((one) => !corners.has(one));
      expect(missing, bone).toEqual([]);
    }
  });

  it('is the other one in a mirror', () => {
    const [right, left] = [inHand('right', 1), inHand('left', 1)];
    for (const { at, axis } of PHALANGES) {
      const bent = ({ point, axis: about }: typeof right, x: number) => point([10, -5, 30]).applyQuaternion(new Quaternion().setFromAxisAngle(about(axis), 0.7)).setX(0).distanceTo(new Vector3(0, x, 0));
      expect(left.point(at).x).toBeCloseTo(-right.point(at).x, 9);
      expect(bent(left, 1)).toBeCloseTo(bent(right, 1), 3);
    }
  });
});

describe('what a finger feels of a mesh', () => {
  const inPieces = (geometry: BufferGeometry) => {
    const hulls = piecesOf(geometry).map((points) => new ConvexHull().setFromPoints(points.map(({ x, y, z }) => new Vector3(x, y, z).multiplyScalar(1000))));
    return { count: hulls.length, has: (x: number, y: number, z: number) => hulls.some(({ faces }) => faces.every((face) => face.normal.dot(new Vector3(x, y, z).multiplyScalar(1000)) - face.constant < 0.15)) };
  };

  // Pieces that touch bulge a little: less than 0.15 mm apart is nothing.
  it('leaves the hole of a ring open, and the ring solid', () => {
    const { count, has } = inPieces(new TorusGeometry(0.03, 0.006, 16, 48));
    expect(count).toBeGreaterThan(6);
    expect(count).toBeLessThanOrEqual(160);
    for (let turn = 0; turn < 360; turn += 5) {
      const [x, y] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
      expect(has(0.03 * x, 0.03 * y, 0), `ring at ${turn}°`).toBe(true);
      expect(has(0.0225 * x, 0.0225 * y, 0), `hole at ${turn}°`).toBe(false);
    }
  });

  it('keeps a plain board in one piece', () => {
    expect(inPieces(new BoxGeometry(0.4, 0.02, 0.3)).count).toBe(1);
  });

  it('knows the inside of a mesh, also of one that is modeled inside out', () => {
    const outside = new BoxGeometry(0.1, 0.1, 0.1);
    const inverted = outside.clone().toNonIndexed();
    const { array } = inverted.attributes.position!;
    for (let i = 0; i < array.length; i += 9) for (let k = 0; k < 3; k++) [array[i + 3 + k], array[i + 6 + k]] = [array[i + 6 + k]!, array[i + 3 + k]!];
    for (const geometry of [outside, inverted]) {
      const grid = new RayGrid(geometry);
      expect(isInside(grid, new Vector3(0.01, 0.02, 0.03))).toBe(true);
      expect(isInside(grid, new Vector3(0.06, 0.02, 0.03))).toBe(false);
    }
  });

  it('gives Box3D hulls that it takes, and comes back from', async () => {
    const b3 = await loadBox3D();
    const world = new b3.World({ gravity: { x: 0, y: 0, z: 0 } });
    const body = world.createBody({ type: 'static' });
    const parts = [new TorusGeometry(0.03, 0.006, 16, 48), new CylinderGeometry(0.04, 0.02, 0.1, 64, 1, true), (await readModel('public/demos/nightstand/assembly.json')).geometries.get('drawer-front')!];
    for (const points of parts.flatMap((geometry) => piecesOf(geometry))) expect((body.createHull({ points, maxVertices: HULL_ROOM, density: 1 }) as unknown as { isValid(): boolean }).isValid()).toBe(true);
    world.destroy();
  });
});

describe('a push with the flat hand', () => {
  it('comes, touches, pushes once and goes back: the model moves only once it is touched', async () => {
    const { result, track, deepestMm, at } = await play(await model({ box: block(0.1, 0.2, 0.15, 1) }, { acts: PUSH }));
    expect(result.cause).toBeUndefined();
    expect(result.status).toBe('PASS');
    expect(deepestMm).toBeLessThanOrEqual(THROUGH_MM);
    // A push holds nothing.
    expect(track.some(({ held }) => held)).toBe(false);
    // On its way, nothing moves.
    expect(at(0.9).moved).toBeLessThan(1e-4);
    const pushed = at(3).moved;
    expect(pushed).toBeGreaterThan(0.03);
    // Never a second time, and the hand is away in the end.
    expect(Math.abs(track.at(-1)!.moved - pushed)).toBeLessThan(0.002);
    expect(track.at(-1)!.palm.x).toBeLessThan(at(3).palm.x - 0.05);
  });

  it('does the same each time', async () => {
    const runs = [];
    for (let i = 0; i < 2; i++) runs.push((await play(await model({ box: block(0.1, 0.2, 0.15, 1) }, { acts: PUSH }))).track.map(({ moved, palm }) => [moved, ...palm.toArray()]));
    expect(runs[0]).toEqual(runs[1]);
  });

  it('is stopped by what is too heavy, and says so instead of going through', async () => {
    const { result, track, deepestMm } = await play(await model({ box: block(0.1, 0.2, 0.15, 40) }, { acts: PUSH }));
    expect(track.at(-1)!.moved).toBeLessThan(0.002);
    expect(deepestMm).toBeLessThanOrEqual(THROUGH_MM);
    expect(result.status).toBe('PASS');
    expect(result.hand!.notes[0]).toMatch(/15 N is not enough/);
  });

  it('pushes the other way with the left hand, as with the right one', async () => {
    const mirrored: HandAct[] = [{ atS: 0.3, grip: 'flat-palm@1', atM: [0.05, 0.1, 0], approach: [-1, 0, 0], thumb: [0, 1, 0] }, { atS: 1.8, moveM: [-0.05, 0, 0], mostN: 15 }, { atS: 3, release: true }];
    const { result, at } = await play(await model({ box: block(0.1, 0.2, 0.15, 1) }, { side: 'left', acts: mirrored }));
    expect(result.status).toBe('PASS');
    expect(at(3).moved).toBeGreaterThan(0.03);
  });

  it('fails when there is nothing to push, or when something is in the way', async () => {
    const beside: HandAct[] = [{ ...PUSH[0]!, atM: [-0.2, 0.1, 0] } as HandAct];
    expect((await play(await model({ box: block(0.1, 0.2, 0.15, 1) }, { acts: beside }))).result.cause).toMatch(/The palm touches nothing at \[-0\.2, 0\.1, 0\]/);
    // A wall before the point.
    const behind: HandAct[] = [{ ...PUSH[0]!, atM: [0, 0.1, 0] } as HandAct];
    const { result, deepestMm } = await play(await model({ box: block(0.1, 0.2, 0.15, 40) }, { acts: behind }));
    expect(result.status).toBe('FAIL');
    expect(result.cause).toMatch(/The hand stopped [\d.]+ cm before \[0, 0\.1, 0\], against “box”/);
    expect(deepestMm).toBeLessThanOrEqual(THROUGH_MM);
  });

  it('does not go through the furniture of the place either', async () => {
    const table = { id: 'table', name: 'Table', body: 'fixed', shapes: [{ box: [0.8, 0.5, 0.5], atM: [0, 0.25, 0] }] };
    const place = { name: 'Test room', items: [table], object: { on: 'table', atM: [0.2, 0.5, 0] } };
    // Down on the table next to the model, and on: the table is 0.5 m high, and the model stands on it.
    const acts: HandAct[] = [{ atS: 0.3, palm: { atM: [-0.25, 0.08, 0], faces: [0, -1, 0], thumb: [1, 0, 0] } }, { atS: 1.5, moveM: [0, -0.2, 0], mostN: 15 }];
    const { result, track, deepestMm } = await play(await model({ box: block(0.1, 0.1, 0.1, 1) }, { acts }, place));
    expect(deepestMm).toBeLessThanOrEqual(THROUGH_MM);
    expect(track.at(-1)!.palm.y).toBeGreaterThan(0);
    expect(result.hand!.notes[0]).toMatch(/is not enough/);
  });
});

it('takes nothing from what is said of a model on a hole: still not sure, and a failure of the hand goes first', async () => {
  const tube = () => ({ geometry: new LatheGeometry(([[0.02, 0], [0.03, 0], [0.03, 0.1], [0.02, 0.1], [0.02, 0]] as [number, number][]).map((at) => new Vector2(...at)), 96), massKg: 0.3 });
  const place = { name: 'Trial', items: [{ id: 'peg', body: 'fixed', atM: [0, 0.5, 0], shapes: [{ box: [0.02, 0.5, 0.02], atM: [0, -0.25, 0] }] }], object: { on: 'peg', atM: [0, 0.5, 0] } };
  const away: HandAct[] = [{ atS: 0.3, palm: { atM: [0.4, 0.3, 0], faces: [-1, 0, 0], thumb: [0, 1, 0] } }];
  const { result } = await play(await model({ tube: tube() }, { acts: away }, place));
  expect(result.status).toBe('UNSURE');
  expect(result.cause).toMatch(/^UNSURE: .*does not touch “Peg”/);
  expect(result.failedAtS).toBeUndefined();
  const { result: failed } = await play(await model({ tube: tube() }, { acts: [{ atS: 0.3, grip: 'flat-palm@1', atM: [0.4, 0.3, 0], approach: [-1, 0, 0], thumb: [0, 1, 0] }] }, place));
  expect(failed.status).toBe('FAIL');
  expect(failed.cause).toMatch(/^FAIL at t = .*The palm touches nothing/);
});

describe('the measure of how deep a hand is', () => {
  it('finds a hand that is in a solid, to a tenth of a millimeter, and says it in words', () => {
    const geometry = new BoxGeometry(1, 1, 1);
    const still = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } };
    // The tip of the index alone, from above: its lowest point is 2.5 mm under the top.
    const tip = HAND_SKIN.Index3!;
    const lowestM = Math.min(...tip.filter((_, i) => i % 3 === 1)) * 1e-4;
    const pose = () => ({ ...still, position: { x: 0.013, y: 0.5 - lowestM - 0.0025, z: 0.017 } });
    const deepest = createHandProbe({ pose }, [{ id: 'box', name: 'Box', geometry, pose: () => still }], skinOf('right', 1, { Index3: tip }), () => surfaceOf('right', 1)).deepest()!;
    expect(deepest).toMatchObject({ bone: 'Index3', name: 'Box' });
    expect(deepest.mm).toBeGreaterThan(2.4);
    expect(deepest.mm).toBeLessThan(2.7);
    expect(throughOf({ depths: [{ ...deepest, mm: 2.5, atS: 1.25 }, { ...deepest, mm: 0.9, atS: 2 }] })).toEqual(['The index finger of the hand is 2.5 mm inside “Box” at 1.25 s, and 1 mm is the most']);
  });
});

describe('a cup by its handle', () => {
  it('is held by the index that goes through it, and follows the hand', async () => {
    const cup: Record<string, Solid> = {
      cup: { geometry: new CylinderGeometry(0.045, 0.045, 0.09, 48).translate(0, 0.045, 0), massKg: 0.2 },
      handle: { geometry: new TorusGeometry(0.026, 0.0055, 16, 48).translate(0.066, 0.05, 0), massKg: 0.02 },
    };
    const { result, track, deepestMm, at } = await play(await model(cup, {
      scale: 0.8,
      acts: [{ atS: 0.3, grip: 'cup-handle@1', atM: [0.066, 0.05, 0], approach: [-0.57, -0.82, 0], thumb: [-0.82, 0.57, 0] }, { atS: 3, moveM: [0.06, 0.01, 0], forS: 1.2, mostN: 8 }],
    }));
    expect(result.hand!.problems).toEqual([]);
    expect(deepestMm).toBeLessThanOrEqual(THROUGH_MM);
    expect(track.at(-1)!.moved - at(2.9).moved).toBeGreaterThan(0.02);
  });

  it('is let go: the finger comes out of the handle and leaves the cup there, on its foot', async () => {
    const cup: Record<string, Solid> = {
      cup: { geometry: new CylinderGeometry(0.045, 0.045, 0.09, 48).translate(0, 0.045, 0), massKg: 0.2 },
      handle: { geometry: new TorusGeometry(0.026, 0.0055, 16, 48).translate(0.066, 0.05, 0), massKg: 0.02 },
    };
    const { result, track, deepestMm, at } = await play(await model(cup, {
      scale: 0.8,
      acts: [{ atS: 0.3, grip: 'cup-handle@1', atM: [0.066, 0.05, 0], approach: [-0.57, -0.82, 0], thumb: [-0.82, 0.57, 0] }, { atS: 3, moveM: [0.04, 0, 0], forS: 1.2, mostN: 8 }, { atS: 4.6, release: true }],
    }));
    expect(result.cause).toBeUndefined();
    expect(deepestMm).toBeLessThanOrEqual(THROUGH_MM);
    // It may slide a little as it is let go, and does not go along with the hand.
    expect(Math.abs(track.at(-1)!.moved - at(4.5).moved)).toBeLessThan(0.02);
    expect(track.at(-1)!.palm.y).toBeGreaterThan(at(4.5).palm.y + 0.04);
    expect(track.at(-1)!.tiltDeg).toBeLessThan(1);
    // Held from the time it is taken until it is let go: neither on the way there, nor after.
    expect([at(1), at(2.9), at(4.5), at(4.7), track.at(-1)!].map(({ held }) => held)).toEqual([false, true, true, false, false]);
  });

  it('is not run after while the fingers open: a cup that slides off is let go, and the hand goes its own way', async () => {
    const cup: Record<string, Solid> = {
      cup: { geometry: new CylinderGeometry(0.045, 0.045, 0.09, 48).translate(0, 0.045, 0), massKg: 0.2 },
      handle: { geometry: new TorusGeometry(0.026, 0.0055, 16, 48).translate(0.066, 0.05, 0), massKg: 0.02 },
    };
    const assembly = await model(cup, {
      scale: 0.8,
      acts: [{ atS: 0.3, grip: 'cup-handle@1', atM: [0.066, 0.05, 0], approach: [-0.57, -0.82, 0], thumb: [-0.82, 0.57, 0] }, { atS: 3, release: true }],
    });
    const [scenario] = assembly.manifest.tryIt!.scenarios;
    const still = (await play(assembly)).at(3.4);
    // Along the finger, which goes through the handle: nothing holds the cup that way.
    const { at } = await play(assembly, { ...scenario!, actions: [{ atS: 3.05, kind: 'push', direction: 'front', multiplier: 1.2 }] });
    expect(at(3.4).place.distanceTo(still.place)).toBeGreaterThan(0.01);
    // The hand opens on the same way, wherever the cup goes.
    expect(at(3.4).palm.distanceTo(still.palm)).toBeLessThan(0.005);
  });

  it('says that the fingers closed on nothing', async () => {
    const acts: HandAct[] = [{ atS: 0.3, grip: 'cup-handle@1', atM: [0.2, 0.2, 0], approach: [-0.57, -0.82, 0], thumb: [-0.82, 0.57, 0] }];
    const { result, track } = await play(await model({ box: block(0.05, 0.05, 0.05, 1) }, { acts }));
    expect(track.some(({ held }) => held)).toBe(false);
    expect(result.status).toBe('FAIL');
    expect(result.cause).toMatch(/fingers closed on nothing/);
  });
});

describe('the handle of a door', () => {
  it('turns with the hand, comes back, and is let go', async () => {
    const assembly = await readModel('examples/door-handle/assembly.json');
    const angles: { atS: number; deg: number }[] = [];
    const result = runScenario(await loadBox3D(), assembly, assembly.manifest.tryIt!.scenarios[0]!, (world, atS) => void angles.push({ atS, deg: (world.jointValue('lever') * 180) / Math.PI }));
    expect(result.cause).toBeUndefined();
    expect(Math.max(...result.hand!.depths.map(({ mm }) => mm))).toBeLessThanOrEqual(THROUGH_MM);
    expect(Math.max(...angles.map(({ deg }) => deg))).toBeGreaterThan(30);
    // Not before it is held, and closed again once it is let go.
    expect(Math.max(...angles.filter(({ atS }) => atS < 1).map(({ deg }) => Math.abs(deg)))).toBeLessThan(0.5);
    expect(Math.abs(angles.at(-1)!.deg)).toBeLessThan(1);
  });

  it('says when the handle did not follow', async () => {
    const assembly = await readModel('examples/door-handle/assembly.json');
    const [scenario] = structuredClone(assembly.manifest.tryIt!.scenarios) as [TryScenario];
    scenario.hand!.acts = [scenario.hand!.acts[0]!, { atS: 2.6, follow: 'lever', toDeg: 35, mostN: 0.5 }];
    expect(runScenario(await loadBox3D(), assembly, scenario).cause).toMatch(/“Lever” is at \d+°, and the hand was to take it to 35°/);
    // All of the skin is measured near the handle, at each step.
  }, 30_000);
});

it('measures at once a hand that is far inside of something', () => {
  // A palm 6 to 20 cm under each face: there is no end to what may be cut finer.
  const block = new BoxGeometry(0.4, 0.4, 0.4);
  const still = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } };
  const surface = surfaceOf('right', 1);
  const probe = createHandProbe({ pose: () => still }, [{ id: 'block', name: 'Block', geometry: block, pose: () => still }], skinOf('right', 1), () => surface);
  expect(probe.deepest()!.mm).toBeCloseTo(50, 0);
  type Tree = { parts: Tree[] | null };
  const count = (one: Tree): number => 1 + (one.parts ?? []).reduce((sum, part) => sum + count(part), 0);
  const before = [...surfaceOf('right', 1).values()].reduce((sum, one) => sum + count(one), 0);
  expect([...surface.values()].reduce((sum, one) => sum + count(one), 0)).toBeLessThan(before * 1.1);
});

it('does not say any more that it holds what has slipped out of its fingers', async () => {
  const cup: Record<string, Solid> = {
    cup: { geometry: new CylinderGeometry(0.045, 0.045, 0.09, 48).translate(0, 0.045, 0), massKg: 40 },
    handle: { geometry: new TorusGeometry(0.026, 0.0055, 16, 48).translate(0.066, 0.05, 0), massKg: 0.02 },
  };
  // Too heavy to follow: the fingers open, without letting go, and the hand goes away.
  const { track, at } = await play(await model(cup, {
    scale: 0.8,
    acts: [{ atS: 0.3, grip: 'cup-handle@1', atM: [0.066, 0.05, 0], approach: [-0.57, -0.82, 0], thumb: [-0.82, 0.57, 0] }, { atS: 3, curl: { thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0 } }, { atS: 3.6, moveM: [0.06, 0.09, 0], mostN: 8 }],
  }));
  expect(at(2.9).held).toBe(true);
  expect(track.at(-1)!.palm.y).toBeGreaterThan(at(2.9).palm.y + 0.05);
  expect(track.at(-1)!.held).toBe(false);
});

it('closes a drawer that was opened, and leaves it closed', async () => {
  const assembly = await readModel('public/demos/nightstand/assembly.json');
  const hand: HandScript = { acts: [{ atS: 1.5, grip: 'flat-palm@1', atM: [0, 0.415, 0.42], approach: [0, 0, -1], thumb: [-1, 0, 0] }, { atS: 2.9, moveM: [0, 0, -0.25], forS: 1.2, mostN: 15 }, { atS: 4.4, release: true }] };
  assembly.grips = await loadGrips({ tryIt: { scenarios: [{ hand }] } } as never, library);
  const scenario = { ...quiet, environment: 'grid', actions: [{ atS: 0, kind: 'open-joint', jointId: 'drawer-slide' }], hand } as unknown as TryScenario;
  const values = new Map<number, number>();
  const result = runScenario(await loadBox3D(), assembly, scenario, (world, atS) => void values.set(Math.round(atS / STEP_S), world.jointValue('drawer-slide')));
  expect(result.cause).toBeUndefined();
  expect(values.get(Math.round(1.4 / STEP_S))).toBeGreaterThan(0.22);
  expect([...values.values()].at(-1)).toBeLessThan(0.003);
  expect(Math.max(0, ...result.hand!.depths.map(({ mm }) => mm))).toBeLessThanOrEqual(THROUGH_MM);
});

it('changes nothing for a model without a hand', async () => {
  const assembly = await model({ box: block(0.1, 0.2, 0.15, 1) }, { acts: PUSH });
  const [scenario] = assembly.manifest.tryIt!.scenarios;
  expect(gripsOf(scenario!.hand!)).toEqual(['flat-palm@1']);
  expect(handFor(assembly, { ...scenario!, hand: undefined })).toBeNull();
  const world = createWorkshopWorld(await loadBox3D(), assembly);
  expect(world.hand).toBeNull();
  world.destroy();
});

it('draws the hand from meshes of the file, none left out', async () => {
  const scene = await handFile();
  let count = 0;
  scene.traverse((node) => void (node instanceof Mesh && count++));
  expect([...meshesOf(scene).values()].flat()).toHaveLength(count);
});
