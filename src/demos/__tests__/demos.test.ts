// @vitest-environment node
/// <reference types="node" />
import { readFile } from 'node:fs/promises';
import { AnimationMixer, Box3, BufferGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { DEMOS } from '..';
import { createKitLoader } from '../../kit/kitAssets';
import { createActor } from '../../kit/proceduralActors';
import { createHardware } from '../../kit/hardwareKit';
import { handOnLid, sidePinch } from '../../kit/sidePinch';
import { isPrinted, parseManifest, printedParts, type HardwareItem, type Joint, type TryActor, type Vec3 } from '../../model/assemblySchema';
import { resolveTimeline } from '../../model/buildTimeline';
import { planCuts } from '../../model/cutPlan';
import { laidOnBed } from '../../model/laserPanel';
import { builtInAssembly, loadAssembly, type Assembly } from '../../model/loadAssembly';
import { parseGlb } from '../../model/meshLoader';
import { STORES } from '../../model/storeCatalog';
import { runDesignChecks } from '../../physics/scenarioRunner';
import { turnOf, valueFor } from '../../scene/HardwareItems';
import { crystalHolder } from '../crystalHolder';
import { laserBox } from '../laserBox';
import { workshopStool } from '../workshopStool';
import { reportOf } from '../../print/__tests__/model';

const demo = (id: string) => DEMOS.find((one) => one.id === id)!;

it('offers five projects, the ClassCAD nightstand first', () => {
  expect(DEMOS.map(({ id, name }) => [id, name])).toEqual([
    ['nightstand', 'Scandinavian Nightstand'],
    ['cabinet', 'Wall Cabinet'],
    ['stool', 'Workshop Stool'],
    ['crystal-holder', 'Crystal Holder (FDM)'],
    ['laser-box', 'Laser Hinged Box'],
  ]);
});

it('loads the nightstand from its bundle, as before', async () => {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url);
    return new Response(await readFile(`public/${url}`, 'utf8').catch(() => '<html>'));
  });
  // The meshes need a browser; the manifest is asked for first.
  await demo('nightstand').load();
  vi.unstubAllGlobals();
  expect(asked.slice(0, 2)).toEqual(['demos/index.json', 'demos/nightstand/assembly.json']);
});

describe.each(['stool', 'crystal-holder', 'laser-box'])('the %s', (id) => {
  it('is a valid model, and each mesh is where and as large as its part says', async () => {
    const { manifest, geometries, source } = await demo(id).load();
    expect(source).toBe('built-in');
    expect(() => parseManifest(structuredClone(manifest))).not.toThrow();
    const all = new Box3();
    for (const { id: partId, dimensionsMm, assembledCenterM } of manifest.parts) {
      const geometry = geometries.get(partId)!;
      geometry.computeBoundingBox();
      const size = geometry.boundingBox!.getSize(new Vector3()).multiplyScalar(1000);
      const center = geometry.boundingBox!.getCenter(new Vector3());
      expect(size.distanceTo(new Vector3(dimensionsMm.x, dimensionsMm.y, dimensionsMm.z)), partId).toBeLessThan(0.05);
      expect(center.distanceTo(new Vector3(...assembledCenterM)), partId).toBeLessThan(0.0001);
      all.union(geometry.boundingBox!);
    }
    expect(all.min.y).toBeCloseTo(0, 6);
    const [width, height, depth] = all.getSize(new Vector3()).multiplyScalar(1000).toArray();
    expect([width, depth, height].map(Math.round)).toEqual([manifest.boundsMm.width, manifest.boundsMm.depth, manifest.boundsMm.height]);
  });

  it('is new each time: a view that closes frees its meshes', async () => {
    const [one, two] = [await demo(id).load(), await demo(id).load()];
    for (const [partId, geometry] of one.geometries) expect(two.geometries.get(partId)).not.toBe(geometry);
  });

  it('passes all its design checks in Box3D', async () => {
    const results = await runDesignChecks(await demo(id).load());
    expect(results.length).toBeGreaterThanOrEqual(2);
    expect(results.map(({ id: scenario, status, cause }) => [scenario, status, cause])).toEqual(results.map(({ id: scenario }) => [scenario, 'PASS', undefined]));
  });

  it('carries no name, logo or monogram of a brand', async () => {
    const { manifest } = await demo(id).load();
    expect(JSON.stringify(manifest)).not.toMatch(/sha[iï]di|monogram|logo/i);
  });
});

/** Whether a point is in a closed mesh: a ray out of it goes through the skin an odd number of times. */
function inMesh(geometry: BufferGeometry) {
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ side: DoubleSide }));
  geometry.computeBoundingBox();
  const ray = new Raycaster();
  const out = new Vector3(0.31, 0.83, 0.47).normalize();
  return (at: Vector3) => {
    if (!geometry.boundingBox!.containsPoint(at)) return false;
    ray.set(at, out);
    const hits = ray.intersectObject(mesh).map(({ distance }) => distance);
    // An edge between two triangles is hit twice at the same place.
    return hits.filter((distance, i) => i === 0 || distance - hits[i - 1]! > 1e-9).length % 2 === 1;
  };
}

/** The skin of an actor at the end of a clip, where the scenario puts it. */
function skinOf({ assetId, anchorM, rotationYDeg = 0, scale = 1 }: TryActor, clipName: string, { scene, clips }: Pick<ReturnType<typeof createActor>, 'scene' | 'clips'> = createActor(assetId)) {
  const place = new Group().add(scene);
  place.position.set(...anchorM);
  place.rotation.y = (rotationYDeg * Math.PI) / 180;
  scene.scale.setScalar(scale);
  const clip = clips.find(({ name }) => name === clipName)!;
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(clip).play();
  mixer.update(clip.duration - 1e-4);
  place.updateMatrixWorld(true);
  const skin: { bone: string; at: Vector3 }[] = [];
  scene.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    for (let i = 0; i < node.geometry.attributes.position.count; i++) {
      skin.push({ bone: node.parent!.name.replace('mixamorig', ''), at: node.getVertexPosition(i, new Vector3()).applyMatrix4(node.matrixWorld) });
    }
  });
  return skin;
}

describe('the nightstand', () => {
  const read = async (path: string) => {
    const file = await readFile(path);
    return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
  };
  const bundle = async () => {
    const cad = await loadAssembly('public/demos/nightstand/assembly.json', { fetcher: async (path) => new Response(await readFile(path, 'utf8')), loadMesh: async (path) => parseGlb(await read(path)) });
    expect(cad.source).toBe('bundle');
    return cad;
  };

  it.each([['ClassCAD bundle', bundle], ['built-in model', async () => builtInAssembly()]] as const)('hides every screw in the wood, %s: 1 mm at least over each head, and no tip that comes out', async (_, load) => {
    const { manifest, geometries } = await load();
    const wood = [...geometries.values()].map(inMesh);
    const model = createHardware('wood-screw-4x40');
    const points = new Map<string, Vector3>();
    model.group.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      const position = (node as Mesh<BufferGeometry>).geometry.getAttribute('position');
      for (let i = 0; i < position.count; i++) {
        const at = new Vector3().fromBufferAttribute(position, i);
        points.set(at.toArray().map((value) => value.toFixed(4)).join(), at);
      }
    });
    const screws = manifest.hardware!.filter(({ kind }) => kind === 'wood-screw-4x40');
    expect(screws.length).toBeGreaterThan(8);
    const out = screws.flatMap((item) => {
      const place = (at: Vector3) => at.clone().applyQuaternion(turnOf(item)).add(new Vector3(...item.positionM));
      const seen = [...points.values()].filter((at) => ![at, at.clone().setY(at.y + 0.001)].every((one) => wood.some((has) => has(place(one)))));
      return seen.length > 0 ? [`${item.id}: ${seen.length}`] : [];
    });
    expect(out).toEqual([]);
  });
});

describe('the workshop stool', () => {
  const { manifest } = workshopStool;
  const stool = () => demo('stool').load();

  it('is 380 × 380 × 450 mm in seven parts: a seat of 24 mm birch, four oak legs, two rails', () => {
    expect(manifest.boundsMm).toEqual({ width: 380, depth: 380, height: 450 });
    expect(manifest.parts.map(({ id }) => id).sort()).toEqual(['leg-bl', 'leg-br', 'leg-fl', 'leg-fr', 'rail-left', 'rail-right', 'seat']);
    const seat = manifest.parts.find(({ id }) => id === 'seat')!;
    expect(seat.dimensionsMm).toEqual({ x: 380, y: 24, z: 380 });
    expect(manifest.materials[seat.materialId]!.name).toMatch(/birch/i);
    for (const part of manifest.parts) if (part !== seat) expect(manifest.materials[part.materialId]!.name).toMatch(/oak/i);
  });

  it.each(STORES)('is cut whole from what a store in $country sells', (store) => {
    const plan = planCuts(manifest, store);
    expect(plan.unplaced).toEqual([]);
    expect(plan.panels.map(({ stock, sheetsNeeded }) => [stock.modelMm, sheetsNeeded])).toEqual([[24, 1]]);
    expect(plan.linear!.bars.flatMap(({ pieces }) => pieces)).toHaveLength(6);
  });

  it('goes from the boards to the stool in four phases', () => {
    const phases = resolveTimeline(manifest, planCuts(manifest, STORES[0]!)).map(({ phase }) => phase);
    expect([...new Set(phases)]).toEqual(['stock', 'cut', 'prep', 'assemble']);
  });

  it('is sat on by the dummy: from its feet in front, its weight on the wood at 0.45 m and its soles on the floor', () => {
    const scenario = manifest.tryIt!.scenarios.find(({ id }) => id === 'sit-test')!;
    expect(scenario.name).toBe('Sit test (75 kg)');
    expect(scenario.actions).toContainEqual(expect.objectContaining({ kind: 'set-load', loadKg: 75 }));
    const sits = scenario.actions.find((action) => action.kind === 'actor-clip' && action.clip === 'Sit')!;
    const lands = scenario.actions.find(({ kind }) => kind === 'set-load')!;
    expect(lands.atS).toBeGreaterThan(sits.atS + 0.8);

    const seated = skinOf(scenario.actor!, 'Sit');
    const overSeat = seated.filter(({ at }) => Math.abs(at.x) < 0.19 && Math.abs(at.z) < 0.19);
    // It looks to +X.
    const lowest = Math.min(...overSeat.filter(({ bone }) => /Hips|UpLeg/.test(bone)).map(({ at }) => at.y));
    // The shell is hard: where a real thigh would give, it goes 15 mm into the seat at most, and nowhere floats over it.
    expect(lowest).toBeGreaterThan(0.435);
    expect(lowest).toBeLessThan(0.451);
    const under = (from: number, to: number) => Math.min(...overSeat.filter(({ bone, at }) => /UpLeg/.test(bone) && at.x > from && at.x < to).map(({ at }) => at.y));
    for (const x of [-0.06, 0.02, 0.1]) expect(Math.abs(under(x, x + 0.08) - 0.45)).toBeLessThan(0.015);
    // The middle of the pelvis is over the seat, and the shins are in front of it.
    const pelvis = new Box3().setFromPoints(seated.filter(({ bone }) => bone === 'Hips').map(({ at }) => at)).getCenter(new Vector3());
    expect(Math.hypot(pelvis.x, pelvis.z)).toBeLessThan(0.09);
    const soles = seated.filter(({ bone }) => /Foot|Toe/.test(bone)).map(({ at }) => at);
    expect(Math.min(...soles.map(({ y }) => y))).toBeCloseTo(0, 2);
    expect(Math.min(...seated.filter(({ bone }) => /Leg$/.test(bone) && !/UpLeg/.test(bone)).map(({ at }) => at.x))).toBeGreaterThan(0.19);
    // Its hands lie on its thighs, not in them.
    for (const side of ['Left', 'Right']) {
      const palm = new Box3().setFromPoints(seated.filter(({ bone }) => bone === `${side}Hand`).map(({ at }) => at));
      expect(palm.min.y).toBeGreaterThan(0.53);
      expect(palm.max.y).toBeLessThan(0.68);
    }

    // Before that it stands in front of the stool, not in it.
    const standing = skinOf(scenario.actor!, 'Idle').filter(({ at }) => at.y < 0.46);
    expect(Math.min(...standing.map(({ at }) => at.x))).toBeGreaterThan(0.19);
  });

  it('is rocked by the bump on the side, and comes back', async () => {
    const [sit, bump] = await runDesignChecks(await stool());
    expect(sit!.measures.safetyFactor).toBeGreaterThan(5);
    expect(sit!.measures.safetyFactor).toBeLessThan(60);
    expect(bump!.id).toBe('side-lean');
    expect(bump!.measures.maxTiltDeg).toBeGreaterThan(2);
  });
});

describe('the crystal holder', () => {
  const { manifest } = crystalHolder;
  const part = (id: string) => manifest.parts.find((one) => one.id === id)!;

  it('is printed in one piece around a tube that is not', () => {
    expect(isPrinted(manifest)).toBe(true);
    expect(manifest.boundsMm).toEqual({ width: 32, depth: 34, height: 98 });
    expect(printedParts(manifest).map(({ id }) => id)).toEqual(['case']);
    expect(part('tube').dimensionsMm).toEqual({ x: 22.5, y: 76, z: 22.5 });
    expect(manifest.materials[part('case').materialId]!.name).toBe('PLA Crystal');
    expect(manifest.printSpec).toEqual({ printer: 'bambu-a1', filament: 'PLA Crystal', grams: 18, printMinutes: 52, layerHeightMm: 0.2, supports: false });
    expect(manifest.fits).toEqual([{ id: 'tube-in-case', partIds: ['tube', 'case'], kind: 'free' }]);
  });

  it('has room around its tube, and two high sides that bend across their layers', async () => {
    const { notices, fits } = reportOf((await demo('crystal-holder').load()) as Assembly);
    expect(fits).toMatchObject([{ id: 'tube-in-case', answer: 'good', gapMm: 0.35 }]);
    // Its 18 g are those of a case printed solid: the file does not say so.
    expect(notices.map(({ code, level }) => [code, level])).toEqual([['tongue', 'warn'], ['mass', 'note']]);
    expect(notices[1]!.message).toMatch(/18 g if it is all solid/);
  });

  it('leaves the tube a little room, and never lets it out by itself', async () => {
    const { geometries } = (await demo('crystal-holder').load()) as Assembly;
    const wall = geometries.get('case')!.getAttribute('position');
    const tube = new Box3().setFromBufferAttribute(geometries.get('tube')!.getAttribute('position') as never);
    const inHeight = Array.from({ length: wall.count }, (_, i) => new Vector3().fromBufferAttribute(wall, i)).filter(({ y }) => y > tube.min.y + 0.001);
    const nearest = Math.min(...inHeight.map(({ x, z }) => Math.hypot(x, z))) * 1000 - 22.5 / 2;
    expect(nearest).toBeGreaterThan(0.2);
    expect(nearest).toBeLessThan(0.6);
    const slide = manifest.joints.find(({ id }) => id === 'tube-slide')!;
    expect(slide).toMatchObject({ type: 'slider', partIds: ['tube'], axis: [0, 1, 0], minM: 0 });
    expect(slide.maxM).toBeLessThan(0.076);
  });

  it('is held at full size: the thumb and the index touch the tube from both sides, and no finger is in it', () => {
    const { actor } = manifest.tryIt!.scenarios[0]!;
    expect(actor).toMatchObject({ assetId: 'workshop-hand', followJointId: 'tube-slide' });
    expect(actor!.scale ?? 1).toBe(1);
    const skin = skinOf(actor!, 'Pinch');
    const [low, high] = [part('tube').assembledCenterM[1] - 0.038, part('tube').assembledCenterM[1] + 0.038];
    /** From the skin of the tube, in millimeters; negative is inside. */
    const away = (bone: RegExp) =>
      Math.min(...skin.filter((one) => bone.test(one.bone) && one.at.y > low && one.at.y < high).map(({ at }) => Math.hypot(at.x, at.z) * 1000 - 11.25));
    for (const finger of [/Thumb3/, /Index3/]) {
      expect(away(finger), String(finger)).toBeGreaterThan(-0.6);
      expect(away(finger), String(finger)).toBeLessThan(1.2);
    }
    expect(away(/./)).toBeGreaterThan(-0.6);
  });

  it('is held over the low sides of the rim: no finger is in the case, with the tube down', async () => {
    const { actor } = manifest.tryIt!.scenarios[0]!;
    const wall = new Mesh(crystalHolder.createGeometry('case'), new MeshBasicMaterial({ side: DoubleSide }));
    wall.geometry.computeBoundingBox();
    const ray = new Raycaster();
    const out = new Vector3(0.31, 0.83, 0.47).normalize();
    const inside = skinOf(actor!, 'Pinch').filter(({ at }) => {
      if (!wall.geometry.boundingBox!.containsPoint(at)) return false;
      ray.set(at, out);
      const hits = ray.intersectObject(wall).map(({ distance }) => distance);
      return hits.filter((distance, i) => i === 0 || distance - hits[i - 1]! > 1e-7).length % 2 === 1;
    });
    expect(inside.map(({ bone }) => bone)).toEqual([]);
  });
});

describe('the laser box', () => {
  const { manifest } = laserBox;
  const box = () => demo('laser-box').load();

  it('is six panels of 3 mm birch around a box of 200 × 140 × 85 mm, on two hinges and two magnets', () => {
    expect(manifest.manufacturing).toBe('laser-cut');
    expect(manifest.boundsMm).toEqual({ width: 200, depth: 140, height: 85 });
    expect(manifest.parts.map(({ id }) => id).sort()).toEqual(['back', 'bottom', 'front', 'left', 'lid', 'right']);
    for (const { dimensionsMm: { x, y, z } } of manifest.parts) expect(Math.min(x, y, z)).toBe(3);
    expect(manifest.joints).toEqual([expect.objectContaining({ id: 'lid-hinge', type: 'revolute', partIds: ['lid'], pivotM: [0, 0.085, -0.07], minDeg: 0, maxDeg: 105 })]);
    const lid = manifest.laserSpec!.paths.find(({ partId }) => partId === 'lid')!;
    expect(lid.engravings!.map(({ kind, label }) => [kind, label])).toContainEqual(['text', 'WORKSHOP · TOOLS']);
  });

  it('is cut on the real bed of an xTool S1: 498 × 319 mm, 5 mm at least between two panels and around them', () => {
    const { bedMm, machine, paths } = manifest.laserSpec!;
    expect([machine, ...bedMm]).toEqual(['xtool-s1', 498, 319]);
    for (const [i, a] of paths.entries()) {
      expect(Math.min(a.xMm, a.yMm, bedMm[0] - a.xMm - a.wMm, bedMm[1] - a.yMm - a.hMm), a.partId).toBeGreaterThanOrEqual(5);
      for (const b of paths.slice(i + 1)) {
        const [dx, dy] = [Math.max(b.xMm - a.xMm - a.wMm, a.xMm - b.xMm - b.wMm), Math.max(b.yMm - a.yMm - a.hMm, a.yMm - b.yMm - b.hMm)];
        expect(Math.max(dx, dy), `${a.partId} and ${b.partId}`).toBeGreaterThanOrEqual(5);
      }
    }
    expect(manifest.bom.find(({ name }) => name === 'Panels')!.spec).toMatch(/498 × 319 mm/);
  });

  it('goes together: in every corner, each bit of wood belongs to one panel and only one', async () => {
    const panels = [...(await box()).geometries].filter(([id]) => id !== 'lid').map(([, geometry]) => inMesh(geometry));
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const owners = new Set<number>();
    for (let i = 0; i < 3000; i++) {
      // Through the thickness of the bottom, of a side, or of the front and the back.
      const thick = 0.0015 + (random() - 0.5) * 0.0028;
      const at = new Vector3((random() - 0.5) * 0.1998, random() * 0.0818, -0.0699 + random() * 0.1238);
      if (i % 3 === 0) at.y = thick;
      if (i % 3 === 1) at.x = random() > 0.5 ? 0.1 - thick : thick - 0.1;
      if (i % 3 === 2) at.z = random() > 0.5 ? 0.054 - thick : thick - 0.07;
      owners.add(panels.filter((has) => has(at)).length);
    }
    expect([...owners]).toEqual([1]);
  });

  it('is engraved on the outside of the lid, to be read from the front', () => {
    const lid = manifest.laserSpec!.paths.find(({ partId }) => partId === 'lid')!;
    const turn = laidOnBed(manifest.parts.find(({ id }) => id === 'lid')!, lid);
    expect(new Vector3(0, 1, 0).applyQuaternion(turn).toArray().map(Math.round)).toEqual([0, 1, 0]);
    expect(new Vector3(1, 0, 0).applyQuaternion(turn).toArray().map(Math.round)).toEqual([1, 0, 0]);
  });

  it('has its hinges on the pin of the joint, one leaf down the back and one on the lid', () => {
    const items = manifest.hardware!.filter(({ kind }) => kind === 'butt-hinge-40');
    expect(items).toHaveLength(2);
    for (const item of items) {
      const leaf = (name: string, angle: number) => {
        const model = createHardware('butt-hinge-40');
        model.setValue(valueFor(item, manifest.joints[0], angle));
        const place = new Group().add(model.group);
        place.position.set(...item.positionM);
        place.quaternion.copy(turnOf(item));
        place.updateMatrixWorld(true);
        return new Box3().setFromObject(model.group.getObjectByName(name)!, true).getCenter(new Vector3());
      };
      const fixed = leaf('FixedLeaf', 0);
      expect(fixed.y).toBeLessThan(0.08);
      expect(fixed.z).toBeLessThan(-0.069);
      // On the lid when it is closed, and up along it at 90 degrees.
      const closed = leaf('MovingLeaf', 0);
      expect(closed.z).toBeGreaterThan(-0.066);
      expect(closed.y).toBeGreaterThan(0.084);
      const open = leaf('MovingLeaf', Math.PI / 2);
      expect(open.y).toBeGreaterThan(0.089);
      expect(open.z).toBeLessThan(-0.069);
      expect(leaf('FixedLeaf', Math.PI / 2).distanceTo(fixed)).toBeLessThan(1e-9);
    }
  });

  it('could have cup hinges: their arm stays on the cabinet while the cup goes with the door', () => {
    // A door that opens about -Y, as in the file of the hinge.
    const door: Joint = { id: 'door', name: 'Door', type: 'revolute', classcadConstraint: '', partIds: ['door'], axis: [0, -1, 0], pivotM: [0, 0, 0], minM: 0, maxM: 1.8, defaultM: 0 };
    for (const mirrorX of [false, true]) {
      const axis: Vec3 = [0, mirrorX ? 1 : -1, 0];
      const item: HardwareItem = { id: 'h', kind: 'cup-hinge-35', name: 'Hinge', positionM: [0, 0, 0], attachToPartId: 'door', jointId: 'door', mirrorX };
      const middleOf = (name: string, angle: number) => {
        const model = createHardware('cup-hinge-35');
        model.setValue(valueFor(item, { ...door, axis }, angle));
        const own = new Group().add(model.group);
        own.scale.x = mirrorX ? -1 : 1;
        const onDoor = new Group().add(own);
        onDoor.quaternion.setFromAxisAngle(new Vector3(...axis), angle);
        onDoor.updateMatrixWorld(true);
        const mesh = model.group.getObjectByName(name)!.children[0] as Mesh;
        return new Vector3().fromBufferAttribute(mesh.geometry.getAttribute('position'), 0).applyMatrix4(mesh.matrixWorld);
      };
      expect(middleOf('Arm', 1.5).distanceTo(middleOf('Arm', 0))).toBeLessThan(1e-6);
      expect(middleOf('Cup', 1.5).distanceTo(middleOf('Cup', 0))).toBeGreaterThan(0.005);
    }
  });

  const handOf = async (name: string) => {
    if (name === 'drawn by the app') return createActor('workshop-hand');
    const file = await readFile('public/kit/actors/workshop-hand.glb');
    vi.stubGlobal('document', { baseURI: 'http://localhost/' });
    vi.stubGlobal('self', globalThis);
    const { scene } = await createKitLoader().parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer, '');
    vi.unstubAllGlobals();
    return { scene, clips: sidePinch(scene, 'file') };
  };

  it.each(['of the kit', 'drawn by the app'])('is opened by the hand %s from the front: it holds the tab on both sides, is in no wood, and never turns over', async (name) => {
    const { actor } = manifest.tryIt!.scenarios[0]!;
    expect(actor).toMatchObject({ assetId: 'workshop-hand', clip: 'SidePinch', followJointId: 'lid-hinge' });
    const [joint] = manifest.joints;
    const hand = await handOf(name);
    const closed = skinOf(actor!, 'SidePinch', hand);
    expect(closed.length).toBeGreaterThan(4000);
    const parts = [...(await box()).geometries].map(([id, geometry]) => ({ id, has: inMesh(geometry) }));
    const pin = new Vector3(...joint!.pivotM!);
    for (const degrees of [0, 10, 25, 40, 55, 70, 85, 95, 105]) {
      const angle = (degrees * Math.PI) / 180;
      const held = handOnLid(actor!, joint!, angle);
      // In the frame of the lid, and in the one of the box.
      const onLid = closed.map(({ at }) => at.clone().applyMatrix4(held));
      const onBox = onLid.map((at) => at.clone().sub(pin).applyAxisAngle(new Vector3(...joint!.axis), angle).add(pin));
      const inWood = parts.flatMap(({ id, has }) => ((id === 'lid' ? onLid : onBox).some(has) ? [id] : []));
      expect(inWood, `in the wood at ${degrees}°`).toEqual([]);
      expect(Math.min(...onBox.map(({ y }) => y)), `over the bench at ${degrees}°`).toBeGreaterThan(0);
      // From the sides of the tab outwards: the thumb and the index are less than 1 mm away.
      const back = held.clone().invert();
      for (const side of [1, -1]) {
        // Where the fingers hold it, and 2 mm around.
        const gaps = [-1, 0, 1].flatMap((up) => [-2, -1, 0, 1, 2].flatMap((ahead) => {
          const from = new Vector3(side * 0.01125, 0.0835 + up / 1000, 0.0647 + ahead / 1000).applyMatrix4(back);
          return new Raycaster(from, new Vector3(side, 0, 0).transformDirection(back), 0, 0.02).intersectObject(hand.scene, true).map(({ distance }) => distance * 1000);
        }));
        expect(Math.min(...gaps), `beside the tab at ${degrees}°`).toBeLessThan(1);
      }
    }
  });
});

describe('the wall cabinet', () => {
  const open = () => loadAssembly('public/demos/cabinet/assembly.json', { fetcher: async (path) => new Response(await readFile(path, 'utf8')), loadMesh: async (path) => parseGlb(new Uint8Array(await readFile(path)).buffer as ArrayBuffer) });

  it('stands where its CAD says: every part, the pin of the door and its hinges', async () => {
    const { manifest, source, geometries } = await open();
    expect(source).toBe('bundle');
    const spec = JSON.parse(await readFile('public/demos/cabinet/geometry-spec.json', 'utf8'));
    expect(manifest.parts.map(({ id }) => id).sort()).toEqual(spec.parts.map(({ id }: { id: string }) => id).sort());
    for (const { id, assembledCenterM, dimensionsMm } of spec.parts) {
      expect(manifest.parts.find((part) => part.id === id)).toMatchObject({ assembledCenterM, dimensionsMm });
      geometries.get(id)!.computeBoundingBox();
      const box = geometries.get(id)!.boundingBox!;
      expect((box.max.x - box.min.x) * 1000, id).toBeCloseTo(dimensionsMm.x, 0);
    }
    const [door] = manifest.joints;
    expect(door).toMatchObject({ type: 'revolute', pivotM: [-0.194, 0.26, 0.151], axis: [0, -1, 0], minM: 0, partIds: ['door'] });
    expect(door!.maxM).toBeCloseTo((105 * Math.PI) / 180, 9);
    expect(manifest.hardware!.filter(({ kind }) => kind === 'cup-hinge-35').map(({ attachToPartId, jointId, positionM }) => [attachToPartId, jointId, positionM[1]])).toEqual([['door', door!.id, 0.11], ['door', door!.id, 0.41]]);
  });

  it('passes its design checks', async () => {
    const results = await runDesignChecks(await open());
    expect(results.map(({ name, status }) => [name, status])).toEqual([['Open cabinet door', 'PASS'], ['Side bump', 'PASS'], ['Wall pull-out test', 'PASS']]);
  });
});
