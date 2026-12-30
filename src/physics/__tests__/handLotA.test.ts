// @vitest-environment node
import { readFileSync } from 'node:fs';
import { BoxGeometry, CylinderGeometry, Matrix4, Quaternion, SphereGeometry, TorusGeometry, Triangle, Vector3, type BufferGeometry } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { checkModel, readModel, tryPlaced } from '../../cli/checkModel';
import { parseManifest, type TryScenario } from '../../model/assemblySchema';
import type { HandAct } from '../../model/handScript';
import type { Assembly } from '../../model/loadAssembly';
import { loadGrips, loadPlaces } from '../../model/loadPlace';
import { meshesOf } from '../../scene/HandRig';
import { loadBox3D, type Pose, type WorkshopWorld } from '../box3dWorld';
import { gridOf, isInside, piecesOf } from '../contactPieces';
import { THROUGH_MM } from '../handPlay';
import { runScenario } from '../scenarioRunner';

const DOOR = 'examples/door-handle/assembly.json';
const fileOf = (path: string): ArrayBuffer => {
  const file = readFileSync(path);
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
};
const library = async (path: string) => fileOf(path);
const door = () => readModel(DOOR);
const matrixOf = ({ position, rotation: { x, y, z, w } }: Pose, scale = 1) => new Matrix4().compose(new Vector3().copy(position), new Quaternion(x, y, z, w), new Vector3(scale, scale, scale));
const trianglesOf = (geometry: BufferGeometry) => {
  const { position } = geometry.attributes;
  const index = geometry.index;
  const at = (i: number) => new Vector3().fromBufferAttribute(position as never, index ? index.getX(i) : i);
  return Array.from({ length: (index ? index.count : position!.count) / 3 }, (_, i) => new Triangle(at(3 * i), at(3 * i + 1), at(3 * i + 2)));
};
/** Every corner and the middle of every side of the hand of the file, on each bone. */
const skinOfFile = async () => new Map([...meshesOf((await new GLTFLoader().parseAsync(fileOf('public/kit/actors/workshop-hand.glb'), '')).scene)].map(([bone, meshes]) =>
  [bone, meshes.flatMap((mesh) => trianglesOf(mesh.geometry).flatMap(({ a, b, c }) => [a, b, c, a.clone().add(b).add(c).divideScalar(3)].map((point) => point.applyMatrix4(mesh.matrix))))] as const));
/** How deep the hand of the file is in a mesh, worked out without the measure of the app. */
function deepMm(skin: ReadonlyMap<string, Vector3[]>, hand: { pose: (bone: string) => Pose; scale: number }, geometry: BufferGeometry, pose: Pose): number {
  const back = matrixOf(pose).invert();
  const triangles = trianglesOf(geometry);
  geometry.computeBoundingBox();
  const [at, near] = [new Vector3(), new Vector3()];
  let most = 0;
  for (const [bone, points] of skin) {
    const way = back.clone().multiply(matrixOf(hand.pose(bone), hand.scale));
    for (const point of points) {
      at.copy(point).applyMatrix4(way);
      if (!geometry.boundingBox!.containsPoint(at) || !isInside(gridOf(geometry), at)) continue;
      most = Math.max(most, triangles.reduce((least, one) => Math.min(least, one.closestPointToPoint(at, near).distanceTo(at)), Infinity));
    }
  }
  return most * 1000;
}

const CUP = { id: 'cup', name: 'Cup', body: 'held', massKg: 0.2, shapes: [{ cylinder: [0.03, 0.1] }] };
/** The door of the examples, with a cup that comes to the hand on its handle. */
async function doorWithCup(atM: number[], events: unknown[]): Promise<{ assembly: Assembly; scenario: TryScenario }> {
  const json = JSON.parse(readFileSync(DOOR, 'utf8'));
  json.tryIt.environment = { name: 'At the door', items: [{ ...CUP, atM }], object: { on: 'floor', atM: [0, 0, 0] } };
  delete json.tryIt.neutral;
  json.tryIt.scenarios[0].events = events;
  const manifest = parseManifest(json);
  return { assembly: { ...(await door()), manifest, places: await loadPlaces(manifest, library) }, scenario: manifest.tryIt!.scenarios[0]! };
}

describe('what comes to the hand', () => {
  it('stops a cup that falls on it from far above: neither what is seen nor the measure goes through', async () => {
    const [skin, { assembly, scenario }] = await Promise.all([skinOfFile(), doorWithCup([0.085, 1.3, 0.177], [{ atS: 1.6, drop: 'cup' }])]);
    const { geometry } = assembly.places!.values().next().value!.items.find(({ id }) => id === 'cup')!.pieces[0]!;
    let [most, highest] = [0, 0];
    const result = runScenario(await loadBox3D(), assembly, scenario, (world, atS) => {
      const cup = world.stage!.pose('cup');
      if (atS > 1.9 && atS < 2.3) most = Math.max(most, deepMm(skin, world.hand!, geometry, cup));
      if (atS > 2.1 && atS < 2.2) highest = Math.max(highest, cup.position.y);
    });
    expect(most).toBeLessThanOrEqual(THROUGH_MM);
    // On the hand at that time, or beside it: not under it, as without a hand.
    expect(highest).toBeGreaterThan(0.4);
    expect(result.cause).toBeUndefined();
  }, 60_000);

  it('says so when a thing that nothing stops is carried through it', async () => {
    const { assembly, scenario } = await doorWithCup([0.085, 0.85, 0.177], [{ atS: 1.55, move: 'cup', toM: [0.085, 0.3, 0.177], forS: 0.9 }]);
    const result = runScenario(await loadBox3D(), assembly, scenario);
    expect(result.status).toBe('FAIL');
    expect(result.cause).toMatch(/inside “Cup”/);
  }, 60_000);

  it('goes on feeling and measuring long after its last act', async () => {
    const { assembly, scenario } = await doorWithCup([0.085, 1.3, 0.177], [{ atS: 8, drop: 'cup' }]);
    const still = { ...scenario, hand: { ...scenario.hand!, acts: scenario.hand!.acts.slice(0, 1) } };
    let lowest = Infinity;
    runScenario(await loadBox3D(), assembly, still, (world, atS) => {
      if (atS > 8.3 && atS < 8.45) lowest = Math.min(lowest, world.stage!.pose('cup').position.y);
    });
    expect(lowest).toBeGreaterThan(0.45);
  }, 60_000);
});

describe('the measure between two steps', () => {
  it('keeps the deepest of all parts of a step, and does not say that the hand touched nothing', async () => {
    const json = JSON.parse(readFileSync(DOOR, 'utf8'));
    // It crosses the thumb at 11 m/s, in 0.16 s.
    json.tryIt.environment = { name: 'At the door', items: [{ id: 'tile', name: 'Tile', body: 'held', massKg: 0.008, atM: [0.57, 0.99, 0.15], shapes: [{ glb: 'parts/foot.glb' }], scale: 0.1 }], object: { on: 'floor', atM: [0, 0, 0] } };
    delete json.tryIt.neutral;
    json.tryIt.scenarios[0] = { ...json.tryIt.scenarios[0], hand: { acts: [{ atS: 0, palm: { atM: [0.55, 0.65, 0.15], faces: [0, -1, 0], thumb: [1, 0, 0] } }] }, events: [{ atS: 0.5, move: 'tile', toM: [0.57, 0.29, 0.15], forS: 0.16 }] };
    const manifest = parseManifest(json);
    const places = await loadPlaces(manifest, async (path) => fileOf(path.startsWith('parts/') ? `examples/door-handle/${path}` : path));
    const assembly = { ...(await door()), manifest, places };
    const { geometry } = places.values().next().value!.items.find(({ id }) => id === 'tile')!.pieces[0]!;
    const [skin, b3] = await Promise.all([skinOfFile(), loadBox3D()]);
    let [app, seen] = [null as WorkshopWorld | null, 0];
    /** Looks at the hand of the file each time that Box3D comes back. */
    const watched = {
      World: function (options: never) {
        const world = new b3.World(options);
        const step = world.step.bind(world);
        world.step = (seconds: number, parts: number) => {
          step(seconds, parts);
          if (app && app.stage!.pose('tile').position.y > 0.48 && app.stage!.pose('tile').position.y < 0.7) seen = Math.max(seen, deepMm(skin, app.hand!, geometry, app.stage!.pose('tile')));
        };
        return world;
      },
    } as never;
    const result = runScenario(watched, assembly, manifest.tryIt!.scenarios[0]!, (world) => void (app = world));
    expect(seen).toBeGreaterThan(THROUGH_MM);
    expect(result.hand!.depths.find(({ id }) => id === 'tile')!.mm).toBeGreaterThanOrEqual(seen);
    expect(result.status).toBe('FAIL');
    expect((await tryPlaced(assembly))[0]!.hand).toEqual(['The hand touched “Tile”, and nothing of the model.']);
  }, 60_000);
});

describe('a thin sheet', () => {
  const SHEET = [0.096, 0.00045, 0.04] as const;

  it('is felt where it is, whichever way it is turned', () => {
    for (let i = 0; i < 60; i++) {
      const y = 1 - (2 * i + 1) / 60;
      const turn = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), new Vector3(Math.cos(i * 2.4) * Math.sqrt(1 - y * y), y, Math.sin(i * 2.4) * Math.sqrt(1 - y * y))).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), i));
      const back = turn.clone().invert();
      const points = piecesOf(new BoxGeometry(...SHEET).applyQuaternion(turn)).flat().map(({ x, y, z }) => new Vector3(x, y, z).applyQuaternion(back));
      for (const [axis, size] of [['x', SHEET[0]], ['y', SHEET[1]], ['z', SHEET[2]]] as const) {
        const reach = Math.max(...points.map((point) => Math.abs(point[axis]))) - size / 2;
        expect(reach, `${axis}, turned the way ${i}`).toBeLessThan(0.0002);
        expect(reach, `${axis}, turned the way ${i}`).toBeGreaterThan(-0.0005);
      }
    }
  });

  it('stops the hand no more when its mesh is turned than when it is itself', async () => {
    const run = async (item: number, mesh: number) => {
      const json = JSON.parse(readFileSync(DOOR, 'utf8'));
      json.tryIt.environment = { name: 'At the door', items: [{ id: 'sheet', name: 'Sheet', body: 'fixed', turnDeg: [0, 0, item], atM: [0.137, 0.465, 0.151], shapes: [{ glb: 'parts/foot.glb' }] }], object: { on: 'floor', atM: [0, 0, 0] } };
      delete json.tryIt.neutral;
      json.tryIt.scenarios[0].hand.acts = [json.tryIt.scenarios[0].hand.acts[0], { atS: 2.6, release: true }];
      const manifest = parseManifest(json);
      const places = await loadPlaces(manifest, async (path) => fileOf(path.startsWith('parts/') ? `examples/door-handle/${path}` : path));
      const [piece] = places.values().next().value!.items.find(({ id }) => id === 'sheet')!.pieces;
      piece!.geometry = new BoxGeometry(...SHEET).rotateZ((mesh * Math.PI) / 180);
      return runScenario(await loadBox3D(), { ...(await door()), manifest, places }, manifest.tryIt!.scenarios[0]!);
    };
    expect((await run(45, 0)).cause).toBeUndefined();
    expect((await run(0, 45)).cause).toBeUndefined();
  }, 60_000);
});

describe('the measure of the hand', () => {
  it('never says less than what the skin of the file shows, at the size where it did', async () => {
    const [skin, assembly] = await Promise.all([skinOfFile(), door()]);
    const [scenario] = structuredClone(assembly.manifest.tryIt!.scenarios) as [TryScenario];
    scenario.hand!.scale = 0.87;
    // Fingers that press harder than the grip of the library: they go in by more.
    const grip = structuredClone(assembly.grips!.get('lever-handle@1')!);
    grip.mostN = 6;
    for (const { deg } of grip.close) for (const finger of ['index', 'middle', 'ring', 'pinky'] as const) if (deg[finger]) deg[finger] = [88, 108, 72];
    const lever = assembly.geometries.get('lever')!;
    let seen = 0;
    const look = (world: WorkshopWorld, atS: number) => {
      if (Math.round(atS * 60) % 6 === 0 && atS > 1.7 && atS < 5) seen = Math.max(seen, deepMm(skin, world.hand!, lever, world.jointPose('lever')));
    };
    const { hand } = runScenario(await loadBox3D(), { ...assembly, grips: new Map([['lever-handle@1', grip]]) }, scenario, look);
    expect(seen).toBeGreaterThan(0.5);
    expect(hand!.depths[0]!.mm).toBeGreaterThanOrEqual(seen);
  }, 120_000);

  it.each([0.75, 0.87, 0.95, 1, 1.1])('keeps the grip of a handle under 1 mm for a hand of size %s', async (scale) => {
    const assembly = await door();
    const [scenario] = structuredClone(assembly.manifest.tryIt!.scenarios) as [TryScenario];
    scenario.hand!.scale = scale;
    const result = runScenario(await loadBox3D(), assembly, scenario);
    expect(result.cause).toBeUndefined();
    expect(Math.max(0, ...result.hand!.depths.map(({ mm }) => mm))).toBeLessThanOrEqual(THROUGH_MM);
  }, 60_000);
});

describe('the pieces for Box3D', () => {
  /** Of the handle of a night light, for a hand that came to it by [-0.5, -0.866, 0]: Box3D never came back from it. */
  const NINE = [
    [0.053965269702533666, 0.01583514296110065, 0.005491373628060331], [0.05574822890692146, 0.014016721109112099, 0.005490134612815334], [0.05395150839618424, 0.014009205253502303, 0.005898224358110896],
    [0.055111652260430785, 0.014009205033608713, 0.005670146837335989], [0.053950002684320666, 0.014617569471839675, 0.005801956699357513], [0.05454995715495575, 0.014007154601443545, 0.005802257080632093],
    [0.053957405845936876, 0.015445963944780903, 0.005612607344529582], [0.053951246598080996, 0.014008999549855088, 0.005487232729730287], [0.05535520716583692, 0.014011373467016674, 0.005612388263404453],
  ].map(([x, y, z]) => ({ x: x!, y: y!, z: z! }));

  it('are never of those that it does not come back from', async () => {
    const [{ comesBack, HULL_ROOM }, { hullAround, soundOf }] = await Promise.all([import('../soundHull'), import('../contactPieces')]);
    expect(comesBack(NINE)).toBe(false);
    const sound = soundOf(hullAround(NINE.map(({ x, y, z }) => new Vector3(x, y, z)))!).points;
    expect(comesBack(sound)).toBe(true);
    const all = [sound, ...[new TorusGeometry(0.026, 0.0035, 24, 96), new SphereGeometry(0.004, 24, 16), new CylinderGeometry(0.002, 0.002, 0.03, 48)].flatMap((geometry) => piecesOf(geometry))];
    const world = new (await loadBox3D()).World({ gravity: { x: 0, y: 0, z: 0 } });
    const body = world.createBody({ type: 'static' });
    for (const points of all) {
      expect(comesBack(points)).toBe(true);
      expect(body.createHull({ points, maxVertices: HULL_ROOM, density: 1 }).isValid()).toBe(true);
    }
    world.destroy();
  });

  it('knows that a side under 0.06 mm² has no direction for Box3D', async () => {
    const { comesBack } = await import('../soundHull');
    const wedge = (m: number) => [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]].map(([x, y, z]) => ({ x: x! * m, y: y! * m, z: z! * m }));
    expect(comesBack(wedge(0.0002))).toBe(false);
    expect(comesBack(wedge(0.001))).toBe(true);
  });
});

describe('a grip and what comes next', () => {
  /** Of the door, with its grip somewhere, then other acts. */
  async function grips(change: object, next: object[]) {
    const assembly = await door();
    const [scenario] = structuredClone(assembly.manifest.tryIt!.scenarios) as [TryScenario];
    scenario.hand!.acts = [{ ...scenario.hand!.acts[0]!, ...change } as HandAct, ...(next as HandAct[])];
    return runScenario(await loadBox3D(), assembly, scenario);
  }
  /** Beside the door: it takes hold of nothing. */
  const BESIDE = { atM: [0.55, 0.45, 0.08] };

  it.each([1.12, 1.204])('fails on nothing whenever the next act is asked for, when it takes %s s to get there', async (forS) => {
    for (const lateS of [0, 0.01, 0.026, 0.5, 1.1]) {
      const atS = 0.3 + forS + lateS;
      for (const next of [{ release: true }, { moveM: [0, -0.04, 0] }, { curl: { index: 0 } }, { palm: { ...BESIDE, faces: [0, -1, 0], thumb: [-1, 0, 0] } }]) {
        const { status, cause } = await grips({ ...BESIDE, forS }, [{ atS, ...next }]);
        expect([status, cause], `${Object.keys(next).join()} at ${atS} s`).toEqual(['FAIL', expect.stringMatching(/The fingers closed on nothing/)]);
      }
    }
  }, 120_000);

  it('judges each of many grips, also when they are asked for faster than they can be done', async () => {
    const again = Array.from({ length: 9 }, (_, i) => ({ atS: 0.4 + (i + 1) * 0.1, forS: 0.1, grip: 'lever-handle@1', ...BESIDE, approach: [0, -1, 0], thumb: [-1, 0, 0] }));
    const { hand, durationS } = await grips({ ...BESIDE, forS: 0.1 }, again);
    expect(hand!.problems).toHaveLength(10);
    // The last of them is written at 1.3 s.
    expect(durationS).toBeGreaterThan(10);
  }, 60_000);

  it('waits for the fingers to close on a handle before it goes on, and says so', async () => {
    const { cause, hand } = await grips({}, [{ atS: 1.6, follow: 'lever', toDeg: 30 }, { atS: 2.8, release: true }]);
    expect(cause).toBeUndefined();
    expect(hand!.notes.join()).toMatch(/What is at 1\.6 s waited until 2\.\d+ s: the act before it was not over/);
  }, 60_000);
});

describe('what the hand touches', () => {
  /** A ball on a wide foot, as a night light in its saucer. */
  async function ballOnFoot(acts: HandAct[]): Promise<Assembly> {
    const geometries = new Map<string, BufferGeometry>([['foot', new CylinderGeometry(0.06, 0.06, 0.04, 64).translate(0, 0.02, 0)], ['ball', new SphereGeometry(0.05, 48, 32).translate(0, 0.08, 0)]]);
    const { joints: _joints, ...rest } = JSON.parse(readFileSync(DOOR, 'utf8'));
    const [part] = rest.parts;
    const manifest = parseManifest({
      ...rest, joints: [], boundsMm: { width: 150, height: 130, depth: 150 }, loadZones: [], steps: [], bom: [],
      parts: [...geometries].map(([id, geometry]) => {
        geometry.computeBoundingBox();
        const [size, center] = [geometry.boundingBox!.getSize(new Vector3()), geometry.boundingBox!.getCenter(new Vector3())];
        return { ...part, id, name: id === 'foot' ? 'Wide foot' : 'Ball', file: `parts/${id}.glb`, dimensionsMm: { x: size.x * 1000, y: size.y * 1000, z: size.z * 1000 }, assembledCenterM: center.toArray(), massKg: 0.4 };
      }),
      tryIt: { environment: 'grid', scenarios: [{ id: 'push', name: 'Push', description: '', actions: [], assertions: [{ metric: 'remainsStanding', op: '==', value: true, label: 'Stands' }], hand: { scale: 0.65, acts } }] },
    });
    return { manifest, geometries, grips: await loadGrips(manifest, library), source: 'local' };
  }
  const push = async (acts: HandAct[]) => {
    const assembly = await ballOnFoot(acts);
    return runScenario(await loadBox3D(), assembly, assembly.manifest.tryIt!.scenarios[0]!).hand!;
  };

  it('is told with its height, and that it is not what the hand was sent to', async () => {
    // At the ball, 90 mm high: the foot is in the way, 40 mm high at most.
    const hand = await push([{ atS: 0.3, grip: 'flat-palm@1', atM: [0, 0.09, -0.049], approach: [0, 0, 1], thumb: [1, 0, 0] }]);
    expect(hand.first).toMatchObject({ id: 'foot', name: 'Wide foot' });
    expect(hand.first!.atM[1]).toBeLessThan(0.041);
    expect(hand.notes.join()).toMatch(/leans on “Wide foot”, \d+ mm high, [\d.]+ cm from the point it was sent to, \[0, 0\.09, -0\.049\]/);
  }, 30_000);

  it('is the top when the fingers are level and the palm looks into the ball, as docs/hands.md says', async () => {
    const [up, flat] = [0.5, Math.sqrt(0.75)];
    const hand = await push([{ atS: 0.3, grip: 'flat-palm@1', atM: [0, 0.08 + 0.05 * up, -0.05 * flat], approach: [0, -up, flat], thumb: [0, flat, up] }]);
    expect(hand.first).toMatchObject({ id: 'ball', bone: 'Palm' });
    expect(hand.first!.atM[1]).toBeGreaterThan(0.1);
    expect(hand.notes).toEqual([]);
    expect(hand.problems).toEqual([]);
  }, 30_000);

  it('is in what the check prints', async () => {
    const lines: string[] = [];
    await checkModel(DOOR, (line) => void lines.push(line));
    expect(lines.join('\n')).toMatch(/Turn the handle: The hand first touched “Lever” with its .* finger, \d+ mm high, at 1\.\d\d s\./);
  }, 30_000);
});
